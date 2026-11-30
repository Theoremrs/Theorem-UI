//! End to end: the real `nu` 0.116.1 binary, this plugin over its real HTTP transport, and the saved
//! run-inspector app, against a local stub host on 127.0.0.1. The stub stands in for the workspace
//! host's wire shapes; it is not evidence of a live host.
//!
//! Needs a Nushell 0.116.1 binary: `THEOREM_TEST_NU=/path/to/nu cargo test -- --ignored`.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};

use serde_json::{Value, json};

#[derive(Debug, Clone)]
struct Seen {
    path: String,
    authorization: Option<String>,
    csrf: Option<String>,
    idempotency: Option<String>,
    body: Value,
}

struct Stub {
    origin: String,
    seen: Arc<Mutex<Vec<Seen>>>,
}

fn op(name: &str) -> Value {
    json!({"operation": name, "implemented": true, "ready": true, "granted": true})
}

/// A host that lists the run owner's operations, holds one running run, and stops it once.
fn stub() -> Stub {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
    let origin = format!("http://{}", listener.local_addr().expect("addr"));
    let seen = Arc::new(Mutex::new(Vec::new()));
    let log = Arc::clone(&seen);
    std::thread::spawn(move || {
        let mut stopped = false;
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
            log.lock().expect("lock").push(Seen {
                path: path.clone(),
                authorization,
                csrf,
                idempotency,
                body,
            });
            let state = if stopped { "stopped" } else { "running" };
            let (status, answer) = match path.rsplit('/').next().unwrap_or("") {
                "bootstrap" => (200, json!({"csrfToken": "csrf-1"})),
                "capabilities" => (
                    200,
                    json!({
                        "schema": "theorem-workspace-capabilities/1", "workspace_id": "w1", "version": "stub",
                        "epoch": "3", "cursor": "c1", "granted_by": "stub",
                        "operations": [op("run.list"), op("run.subscribe"), op("run.stop")],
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
    Stub { origin, seen }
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
            &format!("plugin add {plugin}"),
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
fn stop_goes_to_the_run_owner_once_with_csrf_and_the_request_id() {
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
    assert_eq!(stops[0].csrf.as_deref(), Some("csrf-1"));
    assert_eq!(stops[0].body, json!({"handle": "r1"}));
}
