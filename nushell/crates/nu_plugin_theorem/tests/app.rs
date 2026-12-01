//! End to end: the real `nu` 0.116.1 binary, this plugin over its real HTTP transport, and the saved
//! run-inspector app, against a local stub host on 127.0.0.1. The stub stands in for the workspace
//! host's wire shapes; it is not evidence of a live host.
//!
//! Needs a Nushell 0.116.1 binary: `THEOREM_TEST_NU=/path/to/nu cargo test -- --ignored`.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use serde_json::{Value, json};

/// What a request arrived with, as the stub saw it.
#[derive(Debug, Clone)]
struct Seen {
    path: String,
    authorization: Option<String>,
    /// Recorded so a test can assert it is absent. The transport sends no CSRF token: the
    /// execution-context bearer is the admission for this non-browser caller.
    csrf: Option<String>,
    idempotency: Option<String>,
    body: Value,
}

/// Asserts a set of requests carries the bearer alone: no CSRF header on any of them, and no
/// bootstrap request in front of them.
fn bearer_only(seen: &[Seen]) {
    for request in seen {
        assert_eq!(
            request.csrf, None,
            "no CSRF header reaches the host ({}): {seen:?}",
            request.path
        );
    }
    assert!(
        seen.iter().all(|s| !s.path.contains("bootstrap")),
        "the bearer is the admission, so no bootstrap pre-flight is asked for: {seen:?}"
    );
}

struct Stub {
    origin: String,
    seen: Arc<Mutex<Vec<Seen>>>,
    /// The host cursor the listing reports; a test moves it to make a gap.
    cursor: Arc<AtomicUsize>,
    /// How many distinct sweeps the fake owner admitted (a replayed key is not another one).
    sweeps: Arc<AtomicUsize>,
}

/// The fake simulation owner's concurrency limit. It lives in the stub, not in the plugin.
const OWNER_CONCURRENCY_LIMIT: u64 = 2;

fn op(name: &str) -> Value {
    json!({"operation": name, "implemented": true, "ready": true, "granted": true})
}

/// A row with the host's declared descriptor beside it, the shape the bridge reads for effect
/// classification and generated signatures.
fn declared(name: &str, declaration: Value) -> Value {
    json!({"operation": name, "implemented": true, "ready": true, "granted": true,
           "declaration": declaration})
}

/// A host that lists the run owner's operations, holds one running run, and stops it once.
fn stub() -> Stub {
    stub_with(false)
}

/// The same host, optionally with a FAKE simulation owner operation added to its listing only.
/// The real host lists none; this exists to exercise the plugin's sweep path and is no evidence
/// that an owner exists. The fake enforces the concurrency limit and idempotency itself.
fn stub_with(owner: bool) -> Stub {
    stub_declaring(owner, false)
}

/// The same host, additionally sending a `declaration` beside each operation row it knows one for:
/// `run.list` as a declared read, `run.stop` as a declared mutation with a required `handle`, and
/// `run.inspect`, whose name sounds like a read and which declares a write. The declarations are
/// the fixture's, written by this test, not a host's: they prove the plugin reads what it is told
/// and classifies from that, not from a name.
fn stub_declaring(owner: bool, declare: bool) -> Stub {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
    let origin = format!("http://{}", listener.local_addr().expect("addr"));
    let seen = Arc::new(Mutex::new(Vec::new()));
    let log = Arc::clone(&seen);
    let cursor = Arc::new(AtomicUsize::new(1));
    let cursor_now = Arc::clone(&cursor);
    let sweeps = Arc::new(AtomicUsize::new(0));
    let admitted = Arc::clone(&sweeps);
    std::thread::spawn(move || {
        let mut stopped = false;
        let mut keys: HashMap<String, (String, Value)> = HashMap::new();
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { continue };
            let mut reader = BufReader::new(stream.try_clone().expect("clone"));
            let mut line = String::new();
            if reader.read_line(&mut line).is_err() {
                continue;
            }
            let path = line.split_whitespace().nth(1).unwrap_or("").to_owned();
            let (mut length, mut authorization, mut csrf, mut idempotency) = (0, None, None, None);
            loop {
                let mut header = String::new();
                if reader.read_line(&mut header).is_err() || header.trim().is_empty() {
                    break;
                }
                let (name, value) = header.split_once(':').unwrap_or((&header, ""));
                let value = value.trim().to_owned();
                match name.to_ascii_lowercase().as_str() {
                    "content-length" => length = value.parse().unwrap_or(0),
                    "authorization" => authorization = Some(value),
                    "x-csrf-token" => csrf = Some(value),
                    "idempotency-key" => idempotency = Some(value),
                    _ => {}
                }
            }
            let mut raw = vec![0; length];
            let _ = reader.read_exact(&mut raw);
            let body = serde_json::from_slice(&raw).unwrap_or(Value::Null);
            let idempotency_key = idempotency.clone();
            let body_seen = body.clone();
            log.lock().expect("lock").push(Seen {
                path: path.clone(),
                authorization,
                csrf,
                idempotency,
                body,
            });
            let mut operations = vec![op("run.list"), op("run.subscribe"), op("run.stop")];
            if declare {
                operations = operations
                    .into_iter()
                    .map(|row| {
                        let operation = row["operation"].as_str().unwrap_or("");
                        match operation {
                            "run.list" => declared(
                                operation,
                                json!({"kind": "query", "effects": ["read"],
                                       "mutates_state": false, "idempotency": "idempotent",
                                       "input_schema_ref": "run.list.args.v1"}),
                            ),
                            "run.stop" => declared(
                                operation,
                                json!({"kind": "mutation", "effects": ["write"],
                                       "mutates_state": true, "idempotency": "idempotent_with_key",
                                       "input_schema": {"type": "object",
                                                         "properties": {"handle": {"type": "string"}},
                                                         "required": ["handle"]}}),
                            ),
                            _ => row,
                        }
                    })
                    .chain(std::iter::once(declared(
                        "run.inspect",
                        json!({"kind": "mutation", "effects": ["write"],
                               "mutates_state": true, "idempotency": "idempotent_with_key"}),
                    )))
                    .chain(std::iter::once(json!({
                        "operation": "search.query", "implemented": true, "ready": false,
                        "granted": true, "reason": "the search owner is draining",
                    })))
                    .collect();
            }
            if owner {
                operations.push(op("simulation.sweep.submit"));
            }
            let state = if stopped { "stopped" } else { "running" };
            let (status, answer) = match path.rsplit('/').next().unwrap_or("") {
                // No `/bootstrap` route: the transport presents the admitted bearer as the whole
                // admission and never asks for a CSRF token, so a request for one would land here
                // as a 404 and show up in the recorded traffic.
                "capabilities" => (
                    200,
                    json!({
                        "schema": "theorem-workspace-capabilities/1", "workspace_id": "w1", "version": "stub",
                        "epoch": "3", "cursor": format!("c{}", cursor_now.load(Ordering::SeqCst)),
                        "granted_by": "stub", "operations": operations,
                    }),
                ),
                "run.list" => (
                    200,
                    json!({"configurations": [], "runs": [
                        {"handle": "r1", "configuration": "lint", "kind": "shell", "argv": ["nu", "lint.nu"],
                         "state": state, "exit_code": null, "started_at_ms": 1_764_460_800_000_i64},
                    ]}),
                ),
                "run.subscribe" => (
                    200,
                    json!({"state": state, "stdout": "checked 3 files\n", "stderr": ""}),
                ),
                "run.stop" => {
                    stopped = true;
                    (200, json!({}))
                }
                // A run-sounding read that the listing declares as a write: the stub answers it,
                // and the plugin must treat the answer as a mutation's because the declaration said
                // so, whatever the name suggests.
                "run.inspect" => (
                    200,
                    json!({"handle": "r1", "state": "running", "bytes": "18446744073709551616"}),
                ),
                "simulation.sweep.submit" if owner => {
                    let key = idempotency_key.clone().unwrap_or_default();
                    let request_digest = body_seen["request_digest"]
                        .as_str()
                        .unwrap_or("")
                        .to_owned();
                    let concurrency: u64 = body_seen["bounds"]["concurrency"]
                        .as_str()
                        .and_then(|c| c.parse().ok())
                        .unwrap_or(u64::MAX);
                    match keys.get(&key) {
                        Some((first, _)) if *first != request_digest => (
                            409,
                            json!({"code": "idempotency_key_reused", "detail": "different request"}),
                        ),
                        Some((_, answer)) => (200, answer.clone()),
                        None if concurrency > OWNER_CONCURRENCY_LIMIT => (
                            422,
                            json!({"code": "concurrency_exceeds_owner_limit",
                                   "detail": format!("limit is {OWNER_CONCURRENCY_LIMIT}")}),
                        ),
                        None => {
                            let n = admitted.fetch_add(1, Ordering::SeqCst) + 1;
                            let iterations: Vec<Value> = body_seen["iterations"]
                                .as_array()
                                .map(Vec::as_slice)
                                .unwrap_or_default()
                                .iter()
                                .enumerate()
                                .map(|(i, it)| {
                                    json!({"index": it["index"], "digest": it["digest"],
                                           "run": {"handle": format!("sweep{n}-run{i}")}})
                                })
                                .collect();
                            let answer =
                                json!({"handle": format!("sweep{n}"), "iterations": iterations});
                            keys.insert(key, (request_digest, answer.clone()));
                            (200, answer)
                        }
                    }
                }
                _ => (404, json!({"code": "not_found"})),
            };
            let text = answer.to_string();
            let _ = write!(
                stream,
                "HTTP/1.1 {status} X\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{text}",
                text.len()
            );
        }
    });
    Stub {
        origin,
        seen,
        cursor,
        sweeps,
    }
}

struct Shell {
    nu: PathBuf,
    empty: PathBuf,
    plugins: PathBuf,
    context: PathBuf,
    app: PathBuf,
}

impl Shell {
    fn new(origin: &str, scratch: &Path) -> Self {
        let nu = PathBuf::from(
            std::env::var_os("THEOREM_TEST_NU").expect("THEOREM_TEST_NU names a nu 0.116.1 binary"),
        );
        std::fs::create_dir_all(scratch).expect("scratch");
        let plugins = scratch.join("plugins.msgpackz");
        // Empty configs keep the user's own out of the test; `--no-config-file` would also drop the plugin registry.
        let empty = scratch.join("empty.nu");
        std::fs::write(&empty, "").expect("empty config");
        let context = scratch.join("context.json");
        std::fs::write(
            &context,
            json!({"schema": "theorem-execution-context/1", "host": origin, "workspace_id": "w1",
                   "token": "tok-1", "epoch": "3", "expires_at_ms": 4_102_444_800_000_u64})
            .to_string(),
        )
        .expect("context");
        let app = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apps/run-inspector");
        let shell = Self {
            nu,
            empty,
            plugins,
            context,
            app,
        };
        let version = shell.nu(&["--version"]);
        assert_eq!(version.trim(), "0.116.1", "the qualified pin");
        let plugin = env!("CARGO_BIN_EXE_nu_plugin_theorem");
        shell.nu(&[
            "--plugin-config",
            shell.plugins.to_str().expect("utf-8"),
            "-c",
            // Quoted: the built plugin's path can contain spaces (a cargo target on a volume
            // named with one), and `plugin add` takes the filename as one positional.
            &format!("plugin add '{}'", plugin.replace('\'', "\\'")),
        ]);
        shell
    }

    fn nu(&self, args: &[&str]) -> String {
        let out = Command::new(&self.nu)
            .args([
                "--config",
                self.empty.to_str().expect("utf-8"),
                "--env-config",
                self.empty.to_str().expect("utf-8"),
            ])
            .args(args)
            .current_dir(&self.app)
            .env("THEOREM_EXECUTION_CONTEXT", &self.context)
            .output()
            .expect("nu runs");
        assert!(
            out.status.success(),
            "nu {args:?} failed: {}",
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8(out.stdout).expect("utf-8")
    }

    fn eval(&self, source: &str) -> Value {
        let plugins = self.plugins.to_str().expect("utf-8");
        let text = self.nu(&[
            "--plugin-config",
            plugins,
            "-c",
            &format!("plugin use theorem; {source} | to json -r"),
        ]);
        serde_json::from_str(&text).unwrap_or_else(|e| panic!("{e}: {text}"))
    }
}

fn scratch(name: &str) -> PathBuf {
    std::env::temp_dir().join(format!("nu-plugin-theorem-{name}-{}", std::process::id()))
}

#[test]
#[ignore = "needs THEOREM_TEST_NU pointing at a Nushell 0.116.1 binary"]
fn headless_entry_reads_the_run_owner_over_http() {
    let host = stub();
    let shell = Shell::new(&host.origin, &scratch("headless"));
    let out = shell.eval("source main.nu; main headless");
    assert_eq!(out["coverage"], "snapshot");
    assert_eq!(out["runs"][0]["handle"], "r1");
    assert_eq!(
        out["runs"][0]["started_at_ms"], 1_764_460_800_000_i64,
        "exact integer"
    );
    assert_eq!(
        out["runs"][0]["ref"],
        json!({"kind": "run", "workspace": "w1", "handle": "r1"})
    );
    assert_eq!(out["runs"][0]["query"]["epoch"], "3");
    let seen = host.seen.lock().expect("lock").clone();
    assert!(
        seen.iter()
            .all(|s| s.authorization.as_deref() == Some("Bearer tok-1"))
    );
    assert!(
        seen.iter()
            .any(|s| s.path == "/api/environment/v1/workspaces/w1/operations/run.list")
    );
    assert!(
        seen.iter().all(|s| !s.path.ends_with("run.stop")),
        "a read sends no write"
    );
}

#[test]
#[ignore = "needs THEOREM_TEST_NU pointing at a Nushell 0.116.1 binary"]
fn the_interactive_view_renders_headlessly_and_only_proposes_a_stop() {
    let host = stub();
    let shell = Shell::new(&host.origin, &scratch("view"));
    let out = shell.eval(
        "use inspector.nu; inspector view (inspector runs) | tui debug --size [100 14] --keys [x] | reject widgets",
    );
    assert_eq!(out["action"], "submit");
    assert_eq!(out["selected"], json!({"intent": "stop", "handle": "r1"}));
    let screen = out["screen"].as_str().expect("screen");
    assert!(screen.contains("snapshot read at"), "{screen}");
    assert!(
        screen.contains("checked 3 files"),
        "the preview shows the owner's output: {screen}"
    );
    let seen = host.seen.lock().expect("lock").clone();
    assert!(
        seen.iter().all(|s| !s.path.ends_with("run.stop")),
        "the view sent nothing"
    );
}

#[test]
#[ignore = "needs THEOREM_TEST_NU pointing at a Nushell 0.116.1 binary"]
fn stop_goes_to_the_run_owner_once_with_the_bearer_and_the_request_id() {
    let host = stub();
    let shell = Shell::new(&host.origin, &scratch("stop"));
    let out = shell.eval("use inspector.nu; inspector stop r1 --request-id stop-1");
    assert_eq!(out["outcome"], "completed");
    assert_eq!(out["request_id"], "stop-1");
    let after = shell.eval("source main.nu; main headless --handle r1");
    assert_eq!(after["run"]["state"], "stopped");
    let seen = host.seen.lock().expect("lock").clone();
    let stops: Vec<_> = seen
        .iter()
        .filter(|s| s.path.ends_with("run.stop"))
        .collect();
    assert_eq!(stops.len(), 1);
    assert_eq!(stops[0].idempotency.as_deref(), Some("stop-1"));
    assert_eq!(
        stops[0].authorization.as_deref(),
        Some("Bearer tok-1"),
        "the admitted bearer is the whole admission"
    );
    assert_eq!(stops[0].body, json!({"handle": "r1"}));
    bearer_only(&seen);
}

// ---- Studio F: a sweep against a FAKE owner operation, and a saved snapshot reopened ----------

const SWEEP_PLAN: &str = r#"{
    definition: {id: "exp-1", revision: "r4"}
    source: {build: "b9"}
    dependency: {lock: "l1"}
    input: {dataset: "d1"}
    parameters: [{lr: "1"}, {lr: "2"}, {lr: "3"}]
    bounds: {concurrency: 2, output_bytes: 1048576, time_ms: 60000}
    effects: []
}"#;

fn sweep_paths(host: &Stub) -> Vec<Seen> {
    host.seen
        .lock()
        .expect("lock")
        .iter()
        .filter(|s| s.path.ends_with("simulation.sweep.submit"))
        .cloned()
        .collect()
}

#[test]
#[ignore = "needs THEOREM_TEST_NU pointing at a Nushell 0.116.1 binary"]
fn a_sweep_reports_no_owner_operation_when_the_host_lists_none() {
    let host = stub();
    let shell = Shell::new(&host.origin, &scratch("sweep-none"));
    let out = shell.eval(
        "theorem status | get families | where command == 'theorem simulation sweep' | first | select available cause",
    );
    assert_eq!(
        out,
        json!({"available": false, "cause": "no_owner_operation"})
    );
    assert!(sweep_paths(&host).is_empty());
}

#[test]
#[ignore = "needs THEOREM_TEST_NU pointing at a Nushell 0.116.1 binary"]
fn a_sweep_reaches_the_owner_once_and_a_retry_reuses_its_key_and_cannot_change() {
    let host = stub_with(true);
    let shell = Shell::new(&host.origin, &scratch("sweep"));
    let source = format!(
        r#"let plan = {SWEEP_PLAN}
let first = (theorem simulation sweep $plan --request-id e1)
let retry = (theorem simulation sweep $plan --request-id e1)
let changed = (theorem simulation sweep ($plan | update parameters [{{lr: "9"}}]) --request-id e1)
let over = (theorem simulation sweep ($plan | update bounds.concurrency 5) --request-id e2)
{{first: $first, retry: $retry, changed: $changed, over: $over}}"#
    );
    let out = shell.eval(&source);
    assert_eq!(out["first"]["outcome"], "accepted");
    assert_eq!(out["first"]["handle"], "sweep1");
    let runs: Vec<_> = out["first"]["iterations"]
        .as_array()
        .expect("iterations")
        .iter()
        .map(|i| i["ref"]["handle"].as_str().expect("run").to_owned())
        .collect();
    assert_eq!(
        runs,
        ["sweep1-run0", "sweep1-run1", "sweep1-run2"],
        "the owner's references"
    );
    assert_eq!(
        out["retry"]["handle"], "sweep1",
        "the owner replays the same sweep"
    );
    assert_eq!(out["changed"]["code"], "idempotency_key_reused");
    assert_eq!(out["over"]["outcome"], "rejected");
    assert_eq!(
        out["over"]["code"], "concurrency_exceeds_owner_limit",
        "the owner enforces it"
    );

    assert_eq!(
        host.sweeps.load(Ordering::SeqCst),
        1,
        "one sweep admitted, not three"
    );
    let sends = sweep_paths(&host);
    let keys: Vec<_> = sends.iter().map(|s| s.idempotency.as_deref()).collect();
    assert_eq!(
        keys,
        [Some("e1"), Some("e1"), Some("e2")],
        "the changed request never left the plugin"
    );
    assert_eq!(
        sends[0].body, sends[1].body,
        "the retry is the same request"
    );
    assert_eq!(
        sends[0].body["iterations"].as_array().map(Vec::len),
        Some(3)
    );
    let seen = host.seen.lock().expect("lock").clone();
    bearer_only(&seen);
    assert!(
        seen.iter()
            .all(|s| !s.path.ends_with("run.start") && !s.path.ends_with("run.stop")),
        "the plugin started and stopped no run itself"
    );
}

#[test]
#[ignore = "needs THEOREM_TEST_NU pointing at a Nushell 0.116.1 binary"]
fn a_saved_snapshot_reopens_as_a_snapshot_and_a_gap_is_resynced_without_a_rerun() {
    let host = stub_with(true);
    let scratch = scratch("snapshot");
    let shell = Shell::new(&host.origin, &scratch);
    let saved = scratch.join("analysis.nuon");
    let saved = saved.to_str().expect("utf-8");
    shell.eval(&format!(
        "theorem runs list | theorem snapshot | save --force '{saved}'; 'saved'"
    ));
    let now = shell.eval(&format!(
        "open '{saved}' | theorem refresh | reject rows query"
    ));
    assert_eq!(now["freshness"], "current");
    assert_eq!(now["held"]["host"], host.origin.as_str());
    assert_eq!(now["held"]["generation"], "3");
    assert_eq!(now["experiment_rerun"], false);
    let digest = now["held"]["digest"].as_str().expect("digest").to_owned();
    assert!(digest.starts_with("sha256:"));

    host.cursor.store(7, Ordering::SeqCst);
    let gap = shell.eval(&format!(
        "open '{saved}' | theorem refresh | reject rows query"
    ));
    assert_eq!(gap["freshness"], "stale");
    assert_eq!(gap["reason"], "cursor_gap");
    assert_eq!(gap["resolution"], "resnapshot");
    let resynced = shell.eval(&format!(
        "open '{saved}' | theorem refresh --resync | reject rows query"
    ));
    assert_eq!(resynced["freshness"], "resynced");
    assert_eq!(resynced["supersedes"], digest.as_str());
    assert_eq!(resynced["snapshot"]["cursor"], "c7");

    let seen = host.seen.lock().expect("lock").clone();
    let operations: Vec<_> = seen
        .iter()
        .filter_map(|s| s.path.rsplit('/').next())
        .filter(|p| p.contains('.'))
        .collect();
    assert!(
        operations
            .iter()
            .all(|p| matches!(*p, "run.list" | "run.subscribe")),
        "only reads reached the owner: {operations:?}"
    );
    assert_eq!(host.sweeps.load(Ordering::SeqCst), 0);
}

// ---- The general-purpose bridge: generic invoke and a generated module, in the real shell ------

#[test]
#[ignore = "needs THEOREM_TEST_NU pointing at a Nushell 0.116.1 binary"]
fn generic_invoke_reaches_the_owner_and_reports_the_outcome_it_gave() {
    let host = stub_declaring(false, true);
    let shell = Shell::new(&host.origin, &scratch("invoke"));
    let out = shell.eval(r#"theorem invoke run.list {}"#);
    assert_eq!(out["outcome"], "completed");
    assert_eq!(out["operation"], "run.list");
    // The declared read is classified as a read, and the answer is the owner's whole value.
    assert_eq!(out["effect"], "read");
    assert_eq!(out["effect_source"], "declared:read");
    assert_eq!(out["answer"]["runs"][0]["handle"], "r1");
    assert_eq!(
        out["answer"]["runs"][0]["started_at_ms"],
        1_764_460_800_000_i64
    );
    // The read's provenance rides along, so a later command can act on identity, not a label.
    assert_eq!(out["query"]["coverage"], "undeclared");
    assert_eq!(out["query"]["epoch"], "3");
    let seen = host.seen.lock().expect("lock").clone();
    assert!(
        seen.iter()
            .any(|s| s.path.ends_with("/operations/run.list")),
        "the generic route reached the owner's own operation route"
    );
    assert!(
        seen.iter()
            .all(|s| s.authorization.as_deref() == Some("Bearer tok-1"))
    );
    // The client-side refusal is gone: no bootstrap pre-flight and no CSRF header stand between
    // the shell and the owner, so the listing and the operation are the only requests this call
    // made, each carrying the admitted bearer.
    bearer_only(&seen);
    assert_eq!(
        seen.len(),
        2,
        "one listing read and one operation, nothing else: {seen:?}"
    );
    assert!(seen[0].path.ends_with("capabilities"), "{:?}", seen[0]);
    assert!(
        seen[1].path.ends_with("operations/run.list"),
        "{:?}",
        seen[1]
    );
}

#[test]
#[ignore = "needs THEOREM_TEST_NU pointing at a Nushell 0.116.1 binary"]
fn an_unlisted_operation_is_refused_by_the_real_plugin_and_never_reaches_the_stub() {
    let host = stub_declaring(false, true);
    let shell = Shell::new(&host.origin, &scratch("invoke-unlisted"));
    // A refusal's code sits in the error record's `details`, which is what a script branches on.
    let out = shell.eval(
        r#"(try { theorem invoke absent.op {} } catch {|e| {refused: true, code: $e.details.code, msg: $e.msg}})"#,
    );
    assert_eq!(out["refused"], true);
    assert_eq!(out["code"], "theorem::unlisted", "{out}");
    assert!(
        out["msg"].as_str().is_some_and(|m| m.contains("absent.op")),
        "the refusal names the operation: {out}"
    );
    let seen = host.seen.lock().expect("lock").clone();
    assert!(
        seen.iter().all(|s| !s.path.contains("absent.op")),
        "discovery alone never dispatches: nothing was sent for an unlisted operation"
    );
    assert!(
        seen.iter().all(|s| s.path.ends_with("capabilities")),
        "only the listing was read: {seen:?}"
    );
    assert_eq!(
        seen.len(),
        1,
        "one listing read and no pre-flight before the refusal: {seen:?}"
    );
    bearer_only(&seen);
}

#[test]
#[ignore = "needs THEOREM_TEST_NU pointing at a Nushell 0.116.1 binary"]
fn an_unready_operation_keeps_the_hosts_reason_in_the_real_shell() {
    // The stub lists `search.query` as not ready; the refusal must carry the host's words, not a
    // generic failure, and must send nothing.
    let host = stub_declaring(false, true);
    let shell = Shell::new(&host.origin, &scratch("invoke-unready"));
    let out = shell.eval(
        r#"(try { theorem invoke search.query {} } catch {|e| {code: $e.details.code, msg: $e.msg}})"#,
    );
    assert_eq!(out["code"], "theorem::not_ready", "{out}");
    assert!(
        out["msg"].as_str().is_some_and(|m| m.contains("draining")),
        "the host's own reason survived: {out}"
    );
    let seen = host.seen.lock().expect("lock").clone();
    assert!(seen.iter().all(|s| !s.path.contains("search.query")));
}

#[test]
#[ignore = "needs THEOREM_TEST_NU pointing at a Nushell 0.116.1 binary"]
fn a_declared_mutation_with_a_read_sounding_name_is_classified_from_the_declaration() {
    let host = stub_declaring(false, true);
    let shell = Shell::new(&host.origin, &scratch("invoke-effect"));
    let out = shell.eval(r#"theorem invoke run.inspect {handle: "r1"} --request-id inspect-1"#);
    assert_eq!(
        out["effect"], "write",
        "the name says inspect, the host said write"
    );
    assert_eq!(out["effect_source"], "declared:write");
    // It answered with a handle, so the write is `accepted` and the handle is retained.
    assert_eq!(out["outcome"], "accepted");
    assert_eq!(out["handle"], "r1");
    assert_eq!(
        out["answer"]["bytes"], "18446744073709551616",
        "IntegerText stays text"
    );
    let seen = host.seen.lock().expect("lock").clone();
    let inspect: Vec<_> = seen
        .iter()
        .filter(|s| s.path.ends_with("run.inspect"))
        .collect();
    assert_eq!(inspect.len(), 1);
    assert_eq!(inspect[0].idempotency.as_deref(), Some("inspect-1"));
    assert_eq!(inspect[0].body, json!({"handle": "r1"}));
    let seen = host.seen.lock().expect("lock").clone();
    bearer_only(&seen);
}

#[test]
#[ignore = "needs THEOREM_TEST_NU pointing at a Nushell 0.116.1 binary"]
fn the_generated_module_makes_every_listed_operation_a_first_class_nu_command() {
    let host = stub_declaring(false, true);
    let scratch = scratch("adapters");
    let shell = Shell::new(&host.origin, &scratch);
    let module = scratch.join("theorem-adapters.nu");
    let path = module.to_str().expect("utf-8");
    // The module is generated by the plugin itself, from the live listing, and saved by Nu.
    let written = shell.eval(&format!(
        "theorem adapters | save --force '{path}'; (open '{path}' | str length)"
    ));
    assert!(written.as_i64().expect("a length") > 0);
    let source = std::fs::read_to_string(&module).expect("the module was written");
    assert!(source.contains("theorem.nu-adapters/0"), "{source}");
    assert!(
        source.contains(r##"export def "theorem run.list""##),
        "one command per listed operation: {source}"
    );
    assert!(source.contains(r##"export def "theorem run.inspect""##));
    assert!(
        source.contains("--handle: string"),
        "the declared schema became a flag"
    );
    assert!(
        source.contains("\"handle\""),
        "required arguments are checked before sending"
    );

    // `use` it and call the capability as a first-class command: no plugin code was involved.
    let listed = shell.eval(&format!("use '{path}' *; theorem run.list"));
    assert_eq!(listed["outcome"], "completed");
    assert_eq!(listed["answer"]["runs"][0]["handle"], "r1");
    assert_eq!(listed["query"]["coverage"], "undeclared");

    // A generated command passes the idempotency key through to the same envelope. A mutation's
    // outcome carries no `query`: provenance belongs to a read, and the write keeps its request id
    // so an uncertain answer can be resent under the same key.
    let stopped = shell.eval(&format!(
        "use '{path}' *; theorem run.stop --handle r1 --request-id stop-7"
    ));
    assert_eq!(stopped["outcome"], "completed");
    assert_eq!(stopped["request_id"], "stop-7");
    assert_eq!(stopped["effect"], "write");
    assert_eq!(stopped["effect_source"], "declared:write");
    let seen = host.seen.lock().expect("lock").clone();
    let stops: Vec<_> = seen
        .iter()
        .filter(|s| s.path.ends_with("run.stop"))
        .collect();
    assert_eq!(
        stops.len(),
        1,
        "the generated command sent exactly one request"
    );
    assert_eq!(stops[0].idempotency.as_deref(), Some("stop-7"));
    assert_eq!(stops[0].body, json!({"handle": "r1"}));

    // The generated module prints no bearer, however the shell shapes it.
    assert!(
        !source.contains("tok-1"),
        "a generated file must never carry the credential"
    );
    let explained = shell.eval(&format!(
        "use '{path}' *; theorem status --explain | to json -r"
    ));
    // `to json -r` of a record is JSON text; the eval parses it back, so the string form is what a
    // shell would print and what a log would carry.
    let explained = explained
        .as_str()
        .map(str::to_owned)
        .unwrap_or_else(|| explained.to_string());
    assert!(!explained.contains("tok-1"), "{explained}");
    assert!(explained.contains("<withheld>"), "{explained}");
}
