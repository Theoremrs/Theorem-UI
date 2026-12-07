//! Context hygiene (SDK §4.3: "Bind the actual caller, workspace and allowed scope through the
//! existing authenticated execution context"). The admitted context reaches the wire as a bearer
//! header and never appears in a value, an error, or `theorem status --explain`; the listing a
//! shell reads is checked against the workspace that context admitted.
//!
//! These prove the plugin's own redaction and binding rules over a scripted host double and a real
//! [`HttpTransport`] pointed at a closed port. None of it is evidence of a live host.

#![expect(
    clippy::result_large_err,
    reason = "ShellError is the test-support API's own error type; boxing it would only add noise"
)]
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};

use nu_plugin_test_support::PluginTest;
use nu_plugin_theorem::{HttpTransport, TheoremPlugin};
use serde_json::{Value as Json, json};
use theorem_bridge::context::Context;
use theorem_bridge::outcome::{Effect, Reply, interpret};
use theorem_bridge::transport::{Admission, Scripted, Transport};

/// The credential a fixture holds. No output of the plugin may contain it.
const SENTINEL: &str = "s3ntinel-bearer-do-not-print";

fn row(op: &str) -> Json {
    json!({"operation": op, "implemented": true, "ready": true, "granted": true})
}

fn listing_at(workspace: &str, operations: Vec<Json>) -> Scripted {
    Scripted::new(json!({
        "schema": "theorem-workspace-capabilities/1", "workspace_id": workspace, "version": "0.9.0",
        "epoch": "12", "cursor": "c7", "granted_by": "theorem-ide-host", "operations": operations,
    }))
}

/// An admitted context whose bearer is [`SENTINEL`], redacted to the face a shell may be shown.
/// The real [`Context`] is the source: `view()` is the only way to make a [`ContextView`], and it
/// has no field able to hold the token.
fn admitted_context(workspace: &str, expires_at_ms: u64) -> theorem_bridge::context::ContextView {
    let text = format!(
        r#"{{"schema":"theorem-execution-context/1","host":"https://host.example","workspace_id":"{workspace}","token":"{SENTINEL}","epoch":"12","expires_at_ms":{expires_at_ms}}}"#
    );
    Context::from_text(&text, 0)
        .expect("a well-formed context")
        .view()
}

fn eval(host: &Arc<Scripted>, source: &str) -> Result<nu_protocol::Value, nu_protocol::ShellError> {
    let plugin = TheoremPlugin::with_transport(Arc::clone(host) as _);
    PluginTest::new("theorem", plugin.into())?
        .eval(source)?
        .into_value(nu_protocol::Span::test_data())
}

/// Everything a `Value` can print: its debug form, which is how a string could reach a table.
fn printable(v: &nu_protocol::Value) -> String {
    format!("{v:?}")
}

fn now_ms() -> u64 {
    u64::try_from(
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("the clock is after 1970")
            .as_millis(),
    )
    .unwrap_or(u64::MAX)
}

#[test]
fn explain_names_the_admitted_authority_and_withholds_the_bearer()
-> Result<(), nu_protocol::ShellError> {
    let h = Arc::new(
        listing_at("w1", vec![row("run.list")]).admitting(Admission::Admitted {
            context: admitted_context("w1", now_ms() + 60_000),
        }),
    );
    let status = eval(&h, "theorem status --explain")?;
    let admission = status
        .get_data_by_key("admission")
        .expect("--explain adds an admission record");
    let flag = |key: &str, want: &str| {
        assert_eq!(
            admission
                .get_data_by_key(key)
                .unwrap_or_else(|| panic!("{key} is in the admission record"))
                .coerce_string()
                .expect("text"),
            want,
            "{key}"
        );
    };
    assert!(
        admission
            .get_data_by_key("admitted")
            .expect("admitted")
            .as_bool()
            .expect("bool")
    );
    flag("workspace", "w1");
    flag("schema", "theorem-execution-context/1");
    flag("bearer", "<withheld>");
    assert!(
        admission
            .get_data_by_key("sends")
            .expect("sends")
            .into_list()?
            .iter()
            .any(|header| printable(header).contains("Authorization")),
        "explain says what the transport sets: {admission:?}"
    );
    assert!(!printable(&status).contains(SENTINEL), "{status:?}");
    Ok(())
}

#[test]
fn explain_says_honestly_when_there_is_no_context() -> Result<(), nu_protocol::ShellError> {
    let h = Arc::new(listing_at("w1", vec![row("run.list")]));
    let admission = eval(&h, "theorem status --explain")?
        .get_data_by_key("admission")
        .expect("admission");
    assert!(
        !admission
            .get_data_by_key("admitted")
            .expect("admitted")
            .as_bool()
            .expect("bool"),
        "the scripted double carries no context"
    );
    assert!(
        admission
            .get_data_by_key("why")
            .expect("why")
            .coerce_string()
            .expect("text")
            .contains("no execution context")
    );
    // Status without the flag is unchanged: no admission record, nothing new claimed.
    let plain = eval(&h, "theorem status")?;
    assert!(plain.get_data_by_key("admission").is_none());
    Ok(())
}

#[test]
fn a_listing_that_is_not_the_admitted_workspace_is_refused_before_anything_else() {
    let h = Arc::new(
        listing_at("w2", vec![row("run.list")]).admitting(Admission::Admitted {
            context: admitted_context("w1", u64::MAX),
        }),
    );
    let err = eval(&h, "theorem runs list").expect_err("the listing is another workspace's");
    let message = format!("{err:?}");
    assert!(message.contains("context_workspace_mismatch"), "{message}");
    assert!(
        h.sent().iter().all(|s| s.operation == "capabilities"),
        "nothing was sent beyond the listing: {:?}",
        h.sent()
    );
    // Status refuses the same way rather than reporting another workspace as this shell's.
    let err = eval(&h, "theorem status").expect_err("no admitted workspace to report");
    assert!(format!("{err:?}").contains("context_workspace_mismatch"));
}

#[test]
fn the_real_transport_prints_nothing_of_the_bearer_when_no_host_answers() {
    // A port nobody is listening on: the request cannot reach a host, so all this proves is what
    // the transport does with the credential when it fails.
    let closed = std::net::TcpListener::bind("127.0.0.1:0").expect("bind");
    let origin = format!("http://{}", closed.local_addr().expect("addr"));
    drop(closed);
    let transport = HttpTransport::new(context_at(&origin));

    // What goes out on the wire is named as withheld, and the header list is names only. Two
    // headers, not three: no CSRF token, because the bearer is the whole admission here.
    let sends = transport.sends().join("\n");
    assert!(
        sends.contains("Authorization: Bearer <withheld>"),
        "{sends}"
    );
    assert!(sends.contains("Idempotency-Key: <per request>"), "{sends}");
    assert!(
        !sends.to_ascii_lowercase().contains("csrf"),
        "a transport with no CSRF path must not claim one: {sends}"
    );
    assert!(!sends.contains(SENTINEL), "{sends}");
    assert!(
        !format!("{transport:?}").contains(SENTINEL),
        "{transport:?}"
    );
    match transport.admission() {
        Admission::Admitted { context } => {
            assert!(!format!("{context:?}").contains(SENTINEL), "{context:?}");
            assert_eq!(context.workspace_id, "w1");
        }
        Admission::NoContext { why } => panic!("this transport has a context: {why}"),
    }

    // A request that cannot arrive reports what the transport saw, never what it sent.
    let lost = match transport.capabilities() {
        Reply::Lost { why } => why,
        other => panic!("a closed port answers nothing: {other:?}"),
    };
    assert!(
        !lost.contains(SENTINEL),
        "the transport's own words leaked the bearer: {lost}"
    );
    assert!(
        !lost.contains("Bearer"),
        "a header value is quoted back: {lost}"
    );

    // With no pre-flight in front of it, the operation request really leaves the process. A closed
    // port never answers, so the write may or may not have been applied: `uncertain`, and the
    // words that say so name no credential.
    let outcome = interpret(
        transport.operation("run.stop", &json!({"handle": "r1"}), "k1"),
        Effect::Write,
    );
    let words = format!("{outcome:?}");
    assert!(!words.contains(SENTINEL), "{words}");
    assert_eq!(
        outcome.word(),
        "uncertain",
        "a write that left and lost its answer is uncertain, never a silent retry: {words}"
    );
    assert!(
        !words.to_ascii_lowercase().contains("csrf"),
        "no CSRF refusal exists on this route any more: {words}"
    );
}

/// The headers one request arrived with, as the stub saw them.
#[derive(Debug, Clone)]
struct Wire {
    path: String,
    authorization: Option<String>,
    csrf: Option<String>,
    idempotency: Option<String>,
}

/// A host that answers the listing and drops an operation without replying. It is a socket, not a
/// Theorem host: it records what the transport put on the wire, including whether it asked for a
/// bootstrap it should never ask for, and whether a CSRF header arrived when none should.
fn stub() -> (String, Arc<Mutex<Vec<Wire>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
    let origin = format!("http://{}", listener.local_addr().expect("addr"));
    let seen = Arc::new(Mutex::new(Vec::new()));
    let log = Arc::clone(&seen);
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { continue };
            let mut reader = BufReader::new(stream.try_clone().expect("clone"));
            let mut line = String::new();
            if reader.read_line(&mut line).is_err() {
                continue;
            }
            let path = line.split_whitespace().nth(1).unwrap_or("").to_owned();
            let (mut length, mut authorization, mut csrf) = (0, None, None);
            let mut idempotency = None;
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
            let mut body = vec![0; length];
            let _ = reader.read_exact(&mut body);
            // The listing is answered; an operation is dropped without a reply, which is the only
            // way to show a real transport calls a lost write `uncertain`.
            let answer = path.ends_with("capabilities").then(|| {
                json!({
                    "schema": "theorem-workspace-capabilities/1", "workspace_id": "w1",
                    "version": "stub", "epoch": "3", "cursor": "c1", "granted_by": "stub",
                    "operations": []
                })
            });
            log.lock().expect("lock").push(Wire {
                path,
                authorization,
                csrf,
                idempotency,
            });
            let Some(answer) = answer else {
                drop(stream);
                continue;
            };
            let text = answer.to_string();
            let _ = write!(
                stream,
                "HTTP/1.1 200 X\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{text}",
                text.len()
            );
        }
    });
    (origin, seen)
}

/// The bearer is the whole admission, so an operation is the first and only request one call makes.
/// There is no bootstrap pre-flight in front of it: the route it would have asked for is never
/// requested at all, and no CSRF header arrives on the request that does.
#[test]
fn an_operation_is_sent_directly_with_no_bootstrap_pre_flight() {
    let (origin, seen) = stub();
    let transport = HttpTransport::new(context_at(&origin));

    let outcome = interpret(
        transport.operation("run.stop", &json!({"handle": "r1"}), "k1"),
        Effect::Write,
    );
    let requests = seen.lock().expect("lock").clone();
    assert_eq!(
        requests.len(),
        1,
        "exactly one request reached the host, so nothing pre-sided it: {requests:?}"
    );
    let wire = requests.first().expect("one request");
    assert!(
        wire.path.ends_with("/operations/run.stop"),
        "and it is the operation itself: {}",
        wire.path
    );
    assert!(
        !requests.iter().any(|r| r.path.contains("bootstrap")),
        "the transport never asked for a bootstrap: {requests:?}"
    );
    assert_eq!(
        wire.authorization.as_deref(),
        Some(&format!("Bearer {SENTINEL}")[..]),
        "the admitted bearer alone is the admission"
    );
    assert_eq!(
        wire.csrf, None,
        "no CSRF header: this caller is not a browser attaching cookie credentials"
    );
    assert_eq!(wire.idempotency.as_deref(), Some("k1"));
    // The stub dropped the answer, so the write may or may not have been applied.
    assert_eq!(outcome.word(), "uncertain", "{outcome:?}");
}

#[test]
fn the_bearer_reaches_the_wire_and_the_dropped_write_is_uncertain() {
    let (origin, seen) = stub();
    let transport = HttpTransport::new(context_at(&origin));

    let listing = match transport.capabilities() {
        Reply::Status { status, body } => {
            assert_eq!(status, 200, "the stub answers the listing");
            body
        }
        Reply::Lost { why } => panic!("the stub answers: {why}"),
    };
    let wire = seen.lock().expect("lock").pop().expect("one request");
    assert!(wire.path.ends_with("/capabilities"), "{}", wire.path);
    assert_eq!(
        wire.authorization.as_deref(),
        Some(&format!("Bearer {SENTINEL}")[..]),
        "the admitted bearer is what the host receives, in the header and not in a value"
    );
    assert!(
        listing.is_some(),
        "the listing came back as JSON the bridge can read"
    );

    let outcome = interpret(
        transport.operation("run.stop", &json!({"handle": "r1"}), "k1"),
        Effect::Write,
    );
    let words = format!("{outcome:?}");
    assert_eq!(outcome.word(), "uncertain", "a dropped write: {words}");
    assert!(
        !words.contains(SENTINEL),
        "the outcome named the loss without printing the credential: {words}"
    );
    let wire = seen
        .lock()
        .expect("lock")
        .pop()
        .expect("the operation arrived");
    assert!(wire.path.ends_with("operations/run.stop"), "{}", wire.path);
    assert_eq!(
        wire.authorization.as_deref(),
        Some(&format!("Bearer {SENTINEL}")[..]),
        "an operation carries the same admitted bearer"
    );
    assert_eq!(
        wire.csrf, None,
        "and no CSRF token: the bearer is the admission for this transport"
    );
    assert_eq!(
        wire.idempotency.as_deref(),
        Some("k1"),
        "and the request's own key"
    );
}

fn context_at(host: &str) -> Context {
    let text = format!(
        r#"{{"schema":"theorem-execution-context/1","host":"{host}","workspace_id":"w1","token":"{SENTINEL}","epoch":"4","expires_at_ms":4102444800000}}"#
    );
    let context = Context::from_text(&text, 0).expect("a valid context");
    assert_eq!(
        context.bearer(),
        SENTINEL,
        "the fixture really holds the credential"
    );
    context
}
