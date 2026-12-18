//! Generic invocation (SDK §4.3, §6.1–6.3): any operation the host lists, through the same
//! canonical envelope, with its effect read from the host's declaration rather than its name.
//!
//! These prove the bridge's behavior over the scripted host double. They are not evidence of a
//! live host: no host sends a `declaration` today, so every operation this file lists is
//! classified conservatively as a write unless the fixture says otherwise.

#![expect(
    clippy::result_large_err,
    reason = "ShellError is the test-support API's own error type; boxing it would only add noise"
)]
use std::sync::Arc;

use nu_plugin_test_support::PluginTest;
use nu_plugin_theorem::TheoremPlugin;
use nu_protocol::{PipelineData, ShellError, Span, Value};
use serde_json::{Value as Json, json};
use theorem_bridge::outcome::Reply;
use theorem_bridge::transport::Scripted;

fn row(op: &str) -> Json {
    json!({"operation": op, "implemented": true, "ready": true, "granted": true})
}

/// A row that declares what it does, in the canonical registry's words.
fn declared(op: &str, declaration: Json) -> Json {
    json!({"operation": op, "implemented": true, "ready": true, "granted": true,
           "declaration": declaration})
}

fn host(operations: Vec<Json>) -> Scripted {
    Scripted::new(json!({
        "schema": "theorem-workspace-capabilities/1", "workspace_id": "w1", "version": "0.9.0",
        "epoch": "12", "cursor": "c7", "granted_by": "theorem-ide-host", "operations": operations,
    }))
}

fn ok(body: Json) -> Reply {
    Reply::Status {
        status: 200,
        body: Some(body),
    }
}

fn status(code: u16, body: Json) -> Reply {
    Reply::Status {
        status: code,
        body: Some(body),
    }
}

fn lost() -> Reply {
    Reply::Lost {
        why: "reset".into(),
    }
}

fn eval(h: &Arc<Scripted>, source: &str) -> Result<Value, nu_protocol::ShellError> {
    let plugin = TheoremPlugin::with_transport(Arc::clone(h) as _);
    PluginTest::new("theorem", plugin.into())?
        .eval(source)?
        .into_value(Span::test_data())
}

fn eval_with(
    h: &Arc<Scripted>,
    source: &str,
    input: Value,
) -> Result<Value, nu_protocol::ShellError> {
    let plugin = TheoremPlugin::with_transport(Arc::clone(h) as _);
    PluginTest::new("theorem", plugin.into())?
        .eval_with(source, PipelineData::value(input, None))?
        .into_value(Span::test_data())
}

fn field(v: &Value, key: &str) -> Value {
    v.as_record()
        .expect("a record")
        .get(key)
        .unwrap_or_else(|| panic!("{key} is missing from {v:?}"))
        .clone()
}

fn text(v: &Value) -> String {
    v.coerce_string().unwrap_or_else(|_| format!("{v:?}"))
}

/// The last thing the host was sent, with its key.
fn last_sent(h: &Scripted) -> theorem_bridge::transport::Sent {
    h.sent().pop().expect("something was sent")
}

fn only_listing_read(h: &Scripted) -> bool {
    h.sent().iter().all(|s| s.operation == "capabilities")
}

// ---- the admission gate -----------------------------------------------------------------------

#[test]
fn an_operation_the_host_does_not_list_is_refused_before_anything_is_sent() {
    let h = Arc::new(host(vec![row("run.list")]));
    let err = eval(&h, "theorem invoke absent.op {}").expect_err("not listed");
    let message = format!("{err:?}");
    assert!(message.contains("unlisted"), "{message}");
    assert!(
        only_listing_read(&h),
        "discovery alone never dispatches: {:?}",
        h.sent()
    );
}

#[test]
fn an_ungranted_or_unready_operation_keeps_the_hosts_reason_and_sends_nothing() {
    let h = Arc::new(host(vec![
        json!({"operation": "scm.push", "implemented": true, "ready": false, "granted": false,
               "reason": "the remote is draining"}),
    ]));
    let err = eval(&h, "theorem invoke scm.push {remote: \"origin\"}").expect_err("not granted");
    let message = format!("{err:?}");
    assert!(message.contains("not_granted"), "{message}");
    assert!(
        message.contains("the remote is draining"),
        "the host's own words: {message}"
    );
    assert!(only_listing_read(&h), "{:?}", h.sent());
}

#[test]
fn an_operation_listed_but_not_implemented_is_refused_even_though_it_declares_a_read() {
    // Declaration answers "what does it do"; admission answers "may it be sent". One never
    // supplies the other.
    let h = Arc::new(host(vec![json!({
        "operation": "a.b", "implemented": false, "ready": true, "granted": true,
        "declaration": {"effects": ["read"], "mutates_state": false}
    })]));
    let err = eval(&h, "theorem invoke a.b {}").expect_err("not implemented");
    assert!(format!("{err:?}").contains("not_implemented"), "{err:?}");
    assert!(only_listing_read(&h), "{:?}", h.sent());
}

// ---- effects come from the declaration, never the name --------------------------------------

#[test]
fn a_read_sounding_name_that_declares_a_write_is_classified_as_a_write() {
    let h = Arc::new(
        host(vec![declared(
            "run.inspect",
            json!({"kind": "mutation", "effects": ["write"],
                                                  "mutates_state": true}),
        )])
        .answer("run.inspect", lost()),
    );
    let v =
        eval(&h, "theorem invoke run.inspect {} --request-id k1").expect("a lost write answers");
    // A lost write may have affected the world: `uncertain`, never `failed`.
    assert_eq!(text(&field(&v, "outcome")), "uncertain", "{v:?}");
    assert_eq!(text(&field(&v, "effect")), "write", "{v:?}");
    assert_eq!(text(&field(&v, "effect_source")), "declared:write", "{v:?}");
    assert_eq!(
        h.sent()
            .iter()
            .filter(|s| s.operation == "run.inspect")
            .count(),
        1,
        "an uncertain write is never retried here"
    );
}

#[test]
fn a_write_sounding_name_that_declares_a_read_is_classified_as_a_read() {
    let h = Arc::new(
        host(vec![declared(
            "scm.destroy",
            json!({"kind": "query", "effects": ["read"],
                                                 "mutates_state": false}),
        )])
        .answer("scm.destroy", lost()),
    );
    let v = eval(&h, "theorem invoke scm.destroy {}").expect("a lost read answers");
    assert_eq!(
        text(&field(&v, "outcome")),
        "failed",
        "a lost read is not uncertain: {v:?}"
    );
    assert_eq!(text(&field(&v, "effect")), "read", "{v:?}");
}

#[test]
fn a_journaled_query_whose_route_writes_is_a_write_whatever_it_calls_itself() {
    // SDK §6.1: "A computation being mathematically pure does not mean the chosen journaled
    // invocation route performs no storage write."
    let h = Arc::new(
        host(vec![declared(
            "apps.invoke",
            json!({"kind": "composite", "effects": ["read"],
                                                 "mutates_state": true}),
        )])
        .answer("apps.invoke", lost()),
    );
    let v = eval(&h, "theorem invoke apps.invoke {}").expect("answers");
    assert_eq!(text(&field(&v, "outcome")), "uncertain", "{v:?}");
    assert_eq!(
        text(&field(&v, "effect_source")),
        "declared:write(journaled route)",
        "{v:?}"
    );
}

#[test]
fn an_undeclared_operation_is_a_write_and_says_that_it_was_not_told() {
    let h = Arc::new(host(vec![row("run.list")]).answer("run.list", lost()));
    let v = eval(&h, "theorem invoke run.list {}").expect("answers");
    assert_eq!(text(&field(&v, "outcome")), "uncertain", "{v:?}");
    assert_eq!(text(&field(&v, "effect")), "write", "{v:?}");
    // Every host listing today is of this shape, so this is the ordinary path, not a corner.
    assert_eq!(text(&field(&v, "effect_source")), "undeclared", "{v:?}");
}

#[test]
fn an_unknown_declared_effect_word_is_a_write_not_a_guess() {
    let h = Arc::new(
        host(vec![declared(
            "a.b",
            json!({"effects": ["teleport"], "mutates_state": false}),
        )])
        .answer("a.b", lost()),
    );
    let v = eval(&h, "theorem invoke a.b {}").expect("answers");
    assert_eq!(text(&field(&v, "effect")), "write", "{v:?}");
    assert_eq!(text(&field(&v, "effect_source")), "unknown_effect", "{v:?}");
    assert_eq!(text(&field(&v, "outcome")), "uncertain", "{v:?}");
}

/// The mixed declaration the review found: a recognisable read beside a word this bridge does not
/// read. Ranking by strongest recognised word alone made it a read, so a lost invocation reported
/// `failed` — a claim that nothing was affected — when the unrecognised word may well have.
#[test]
fn a_known_read_declared_beside_an_unrecognised_word_is_not_a_read() {
    for effects in [["read", "teleport"], ["teleport", "read"]] {
        let h = Arc::new(
            host(vec![declared(
                "a.b",
                json!({"effects": effects, "mutates_state": false}),
            )])
            .answer("a.b", lost()),
        );
        let v = eval(&h, "theorem invoke a.b {}").expect("answers");
        let shown = format!("{v:?}");
        assert_eq!(text(&field(&v, "effect")), "write", "{shown}");
        assert_eq!(
            text(&field(&v, "effect_source")),
            "unknown_effect",
            "{shown}"
        );
        // The consequence the finding is about: a lost write is `uncertain`, never `failed`.
        assert_eq!(text(&field(&v, "outcome")), "uncertain", "{shown}");
    }
}

// ---- the envelope: body, idempotency key, outcomes --------------------------------------------

#[test]
fn the_input_record_is_the_body_sent_and_the_key_is_passed_through_verbatim() {
    let h = Arc::new(
        host(vec![declared(
            "scm.commit",
            json!({"effects": ["write"], "mutates_state": true,
                                                "idempotency": "idempotent_with_key"}),
        )])
        .answer("scm.commit", ok(json!({"state": "committed"}))),
    );
    let v = eval(
        &h,
        r#"theorem invoke scm.commit {message: "land it", expected_head: "a1b2"} --request-id mine-1"#,
    )
    .expect("completed");
    let sent = last_sent(&h);
    assert_eq!(sent.operation, "scm.commit");
    assert_eq!(
        sent.body,
        json!({"message": "land it", "expected_head": "a1b2"}),
        "no field is added, renamed or dropped on the way out"
    );
    assert_eq!(sent.idempotency_key.as_deref(), Some("mine-1"));
    assert_eq!(text(&field(&v, "outcome")), "completed");
    assert_eq!(
        text(&field(&v, "request_id")),
        "mine-1",
        "the receipt names the key used"
    );
    assert_eq!(
        field(&field(&v, "answer"), "state"),
        Value::string("committed", Span::test_data())
    );
}

#[test]
fn an_absent_key_is_generated_and_printed_so_an_uncertain_write_can_be_resent() {
    let h = Arc::new(host(vec![row("run.stop")]).answer(
        "run.stop",
        Reply::Lost {
            why: "reset".into(),
        },
    ));
    let v = eval(&h, "theorem invoke run.stop {handle: \"r1\"}").expect("answers");
    let key = text(&field(&v, "request_id"));
    assert!(
        !key.is_empty(),
        "a generated key is printed, not hidden: {v:?}"
    );
    assert_eq!(last_sent(&h).idempotency_key.as_deref(), Some(key.as_str()));
    assert_eq!(text(&field(&v, "outcome")), "uncertain");
    // The same command with that key sends the same request again under the same key.
    let h2 =
        Arc::new(host(vec![row("run.stop")]).answer("run.stop", ok(json!({"state": "stopped"}))));
    eval(
        &h2,
        &format!("theorem invoke run.stop {{handle: \"r1\"}} --request-id {key}"),
    )
    .expect("ok");
    assert_eq!(
        last_sent(&h2).idempotency_key.as_deref(),
        Some(key.as_str())
    );
}

#[test]
fn a_completed_write_that_returned_a_handle_is_accepted_and_keeps_the_owners_answer() {
    let h = Arc::new(
        host(vec![declared(
            "tests.run",
            json!({"kind": "mutation", "effects": ["write"],
                                               "mutates_state": true}),
        )])
        .answer("tests.run", ok(json!({"handle": "t7", "cursor": "c9"}))),
    );
    let v = eval(&h, "theorem invoke tests.run {} --request-id k9").expect("accepted");
    assert_eq!(text(&field(&v, "outcome")), "accepted", "{v:?}");
    assert_eq!(
        text(&field(&v, "handle")),
        "t7",
        "the work handle is retained"
    );
    assert_eq!(
        text(&field(&field(&v, "answer"), "cursor")),
        "c9",
        "the owner's whole answer survives the promotion to accepted"
    );
    // No `ref` is invented: only a command that knows the owner's resource kind can build one, and
    // a display handle is not an identity the bridge may assert.
    assert!(
        !has(&v, "ref"),
        "the generic route keeps the handle and names no resource kind: {v:?}"
    );
}

/// A declared read that answers with a handle stays `completed`: a read's answer is its answer,
/// and promoting it would rename an outcome the owner already confirmed.
#[test]
fn a_declared_read_answering_with_a_handle_stays_completed() {
    let h = Arc::new(
        host(vec![declared(
            "a.subscribe",
            json!({"kind": "subscription", "effects": ["read"], "mutates_state": false}),
        )])
        .answer("a.subscribe", ok(json!({"handle": "s1"}))),
    );
    let v = eval(&h, "theorem invoke a.subscribe {}").expect("completed");
    assert_eq!(text(&field(&v, "outcome")), "completed", "{v:?}");
    assert_eq!(text(&field(&field(&v, "answer"), "handle")), "s1");
}

fn has(v: &Value, key: &str) -> bool {
    v.as_record().expect("a record").contains(key)
}

#[test]
fn every_outcome_class_is_reachable_and_keeps_the_owners_words() {
    let cases: [(Reply, &str, Option<&str>); 7] = [
        (ok(json!({"state": "ok"})), "completed", None),
        (ok(json!({"handle": "r5"})), "accepted", Some("r5")),
        (
            status(422, json!({"code": "bad_plan", "detail": "no pins"})),
            "rejected",
            None,
        ),
        (
            status(
                409,
                json!({"code": "already_exists", "detail": "there is one"}),
            ),
            "conflict",
            None,
        ),
        (
            status(
                400,
                json!({"code": "stale_revision", "detail": "it moved", "currentRevision": 12}),
            ),
            "conflict",
            None,
        ),
        (
            status(
                499,
                json!({"code": "cancelled", "detail": "the owner stopped it"}),
            ),
            "cancelled",
            None,
        ),
        (lost(), "uncertain", None),
    ];
    for (reply, word, handle) in cases {
        let described = format!("{reply:?}");
        let h = Arc::new(
            host(vec![declared(
                "a.b",
                json!({"effects": ["write"], "mutates_state": true}),
            )])
            .answer("a.b", reply),
        );
        let v = eval(&h, "theorem invoke a.b {}").expect("a write always answers");
        assert_eq!(text(&field(&v, "outcome")), word, "{described} -> {v:?}");
        if let Some(want) = handle {
            assert_eq!(text(&field(&v, "handle")), want, "{described}");
        }
    }
}

#[test]
fn a_read_that_did_not_answer_is_failed_and_a_cancelled_read_stays_cancelled() {
    // The same reply words mean different things per declared effect, and the classification is
    // the host's: `mutates_state: false` with `effects: [read]`.
    let h = Arc::new(
        host(vec![declared(
            "a.b",
            json!({"effects": ["read"], "mutates_state": false}),
        )])
        .answer("a.b", lost()),
    );
    let v = eval(&h, "theorem invoke a.b {}").expect("answers");
    assert_eq!(text(&field(&v, "outcome")), "failed", "{v:?}");

    let h = Arc::new(
        host(vec![declared(
            "a.b",
            json!({"effects": ["read"], "mutates_state": false}),
        )])
        .answer(
            "a.b",
            status(499, json!({"code": "cancelled", "detail": "stopped"})),
        ),
    );
    let v = eval(&h, "theorem invoke a.b {}").expect("answers");
    assert_eq!(text(&field(&v, "outcome")), "cancelled", "{v:?}");
    assert_eq!(
        text(&field(&v, "reason")),
        "stopped",
        "the owner's words, not ours"
    );
}

#[test]
fn a_revision_conflict_keeps_the_owners_code_and_the_detail_it_answered_with() {
    let h = Arc::new(
        host(vec![declared(
            "documents.edit",
            json!({"effects": ["write"], "mutates_state": true}),
        )])
        .answer(
            "documents.edit",
            status(
                400,
                json!({"code": "stale_revision", "detail": "the document moved",
                                    "currentRevision": 41, "receiptId": "rcpt-9"}),
            ),
        ),
    );
    let v = eval(&h, "theorem invoke documents.edit {revision: 40}").expect("conflict");
    assert_eq!(text(&field(&v, "outcome")), "conflict", "{v:?}");
    assert_eq!(text(&field(&v, "code")), "stale_revision", "{v:?}");
    assert_eq!(text(&field(&v, "reason")), "the document moved");
    // The owner's whole problem record is retained, not just its code: a revision number and a
    // receipt are information a script needs and words alone would drop.
    let detail = field(&v, "problem");
    assert_eq!(
        field(&detail, "currentRevision"),
        Value::int(41, Span::test_data())
    );
    assert_eq!(text(&field(&detail, "receiptId")), "rcpt-9");
    assert_eq!(text(&field(&detail, "code")), "stale_revision");
}

#[test]
fn a_signed_out_or_forbidden_answer_is_a_refusal_with_the_hosts_code() {
    for (code, status_code) in [("signed_out", 401u16), ("forbidden", 403)] {
        let h = Arc::new(
            host(vec![row("run.stop")]).answer("run.stop", status(status_code, json!({}))),
        );
        let v = eval(&h, "theorem invoke run.stop {handle: \"r1\"}").expect("answers");
        assert_eq!(text(&field(&v, "outcome")), "rejected", "{code}");
        assert_eq!(text(&field(&v, "code")), code, "{v:?}");
    }
}

// ---- exact values in and out ------------------------------------------------------------------

#[test]
fn integer_text_bytes_and_null_cross_the_generic_path_without_changing_form() {
    let h = Arc::new(
        host(vec![declared(
            "a.b",
            json!({"effects": ["read"], "mutates_state": false}),
        )])
        .answer(
            "a.b",
            ok(json!({"seq": "18446744073709551616", "small": "7",
                      "blob": {"$bytes": "00ff10", "type": "Uint8Array"},
                      "exit_code": null})),
        ),
    );
    let v = eval(&h, "theorem invoke a.b {}").expect("completed");
    let answer = field(&v, "answer");
    for key in ["seq", "small"] {
        let got = field(&answer, key);
        assert!(
            matches!(got, Value::String { .. }),
            "{key} must stay text: {got:?}"
        );
    }
    assert_eq!(text(&field(&answer, "seq")), "18446744073709551616");
    assert_eq!(
        field(&answer, "blob"),
        Value::binary(vec![0x00, 0xff, 0x10], Span::test_data())
    );
    assert!(field(&answer, "exit_code").is_nothing(), "null stays null");
    assert!(
        !answer.as_record().expect("record").contains("absent"),
        "a key the host never sent is not invented"
    );
}

#[test]
fn a_raw_number_wider_than_i64_in_a_generic_answer_is_not_shown_rounded() {
    let body: Json = serde_json::from_str(r#"{"bytes":18446744073709551616}"#).expect("json");
    let h = Arc::new(
        host(vec![declared(
            "a.b",
            json!({"effects": ["read"], "mutates_state": false}),
        )])
        .answer("a.b", ok(body)),
    );
    let v = eval(&h, "theorem invoke a.b {}").expect("a read answers failed, not a rounded value");
    assert_eq!(text(&field(&v, "outcome")), "failed", "{v:?}");
    assert!(
        text(&field(&v, "reason")).contains("exactly"),
        "the refusal says why: {:?}",
        field(&v, "reason")
    );
}

#[test]
fn a_binary_argument_is_sent_in_the_explicit_encoding_never_as_text() {
    let h = Arc::new(host(vec![row("a.b")]).answer("a.b", ok(json!({"state": "ok"}))));
    eval(&h, "theorem invoke a.b {blob: 0x[00ff]}").expect("completed");
    assert_eq!(
        last_sent(&h).body,
        json!({"blob": {"$bytes": "00ff", "type": "Uint8Array"}})
    );
}

#[test]
fn a_value_with_no_declared_schema_is_refused_before_sending() {
    let h = Arc::new(host(vec![row("a.b")]));
    let err =
        eval(&h, "theorem invoke a.b {when: 2024-01-01}").expect_err("dates are not sendable");
    assert!(format!("{err:?}").contains("invalid_args"), "{err:?}");
    assert!(only_listing_read(&h), "{:?}", h.sent());
}

#[test]
fn an_argument_that_is_not_a_record_is_refused() {
    let h = Arc::new(host(vec![row("a.b")]));
    for source in [
        "theorem invoke a.b 5",
        "theorem invoke a.b [a b]",
        "theorem invoke a.b \"text\"",
    ] {
        let err = eval(&h, source).expect_err(source);
        assert!(
            format!("{err:?}").contains("invalid_args"),
            "{source}: {err:?}"
        );
    }
    assert!(only_listing_read(&h), "{:?}", h.sent());
}

// ---- the provenance a row needs to be acted on again -----------------------------------------

#[test]
fn a_generic_read_carries_the_query_it_was_made_under() {
    let h = Arc::new(
        host(vec![declared(
            "a.b",
            json!({"effects": ["read"], "mutates_state": false}),
        )])
        .answer("a.b", ok(json!({"state": "ok"}))),
    );
    let v = eval(&h, "theorem invoke a.b {} --request-id k5").expect("completed");
    let query = field(&v, "query");
    assert_eq!(text(&field(&query, "operation")), "a.b");
    assert_eq!(text(&field(&query, "workspace")), "w1");
    assert_eq!(
        text(&field(&query, "epoch")),
        "12",
        "the generation the read happened under"
    );
    assert_eq!(text(&field(&query, "cursor")), "c7");
    // The generic route does not know a query's coverage — the descriptor declares effects and
    // scopes, not whether the host answered a whole snapshot or one page — so it says so rather
    // than claiming "snapshot" the curated commands can actually vouch for.
    assert_eq!(text(&field(&query, "coverage")), "undeclared");
    assert_eq!(text(&field(&query, "id")), "k5");
    assert!(field(&query, "read_at_ms").as_int().is_ok());
}

#[test]
fn a_piped_record_is_the_input_and_a_positional_and_a_pipe_together_are_ambiguous() {
    let h = Arc::new(host(vec![row("a.b")]).answer("a.b", ok(json!({"state": "ok"}))));
    let piped = Value::record(
        {
            let mut r = nu_protocol::Record::new();
            r.push("handle", Value::string("r1", Span::test_data()));
            r
        },
        Span::test_data(),
    );
    let v =
        eval_with(&h, "theorem invoke a.b", piped.clone()).expect("the piped record is the body");
    assert_eq!(text(&field(&v, "outcome")), "completed");
    assert_eq!(last_sent(&h).body, json!({"handle": "r1"}));

    // A fresh double: the refusal must not be reached after anything was already sent.
    let fresh = Arc::new(host(vec![row("a.b")]));
    let err = eval_with(&fresh, "theorem invoke a.b {handle: \"r2\"}", piped).expect_err("both");
    assert!(format!("{err:?}").contains("invalid_args"), "{err:?}");
    assert!(
        only_listing_read(&fresh),
        "the ambiguity was refused before the operation was sent: {:?}",
        fresh.sent()
    );
}

#[test]
fn invoke_refuses_an_empty_operation_name_without_reading_anything_new() {
    let h = Arc::new(host(vec![row("a.b")]));
    let err = eval(&h, "theorem invoke \"\" {}").expect_err("no name");
    assert!(format!("{err:?}").contains("invalid_args"), "{err:?}");
    assert!(only_listing_read(&h), "{:?}", h.sent());
}

// ---- idempotency: one key, one request, inside one shell --------------------------------------

/// Two dispatches through one plugin, so the shell's key book is the same for both. A fresh
/// `PluginTest` per call would reset it, which is why the curated sweep tests reuse one engine too.
/// The second may be refused before sending, so its result is returned whole.
fn twice(host: &Arc<Scripted>, first: &str, second: &str) -> (Value, Result<Value, ShellError>) {
    let plugin = TheoremPlugin::with_transport(Arc::clone(host) as _);
    let mut test = PluginTest::new("theorem", plugin.into()).expect("an engine");
    let a = test
        .eval(first)
        .and_then(|pipeline| pipeline.into_value(Span::test_data()))
        .expect("the first dispatch answers");
    let b = test
        .eval(second)
        .and_then(|pipeline| pipeline.into_value(Span::test_data()));
    (a, b)
}

#[test]
fn one_key_reused_with_a_changed_request_is_refused_before_it_leaves_the_plugin() {
    let h = Arc::new(
        host(vec![row("run.stop")])
            .answer("run.stop", ok(json!({"state": "stopped"})))
            .answer("run.stop", ok(json!({"state": "stopped"}))),
    );
    let (first, second) = twice(
        &h,
        r#"theorem invoke run.stop {handle: "r1"} --request-id k1"#,
        r#"theorem invoke run.stop {handle: "r2"} --request-id k1"#,
    );
    assert_eq!(text(&field(&first, "outcome")), "completed");
    // A reused key is the caller's misuse of the command, decided before anything was sent, so it
    // is an error with its own code — the same shape `invoke` gives an admission refusal. An
    // `outcome` record is reserved for what the owner said.
    let message = format!("{:?}", second.expect_err("the changed request is refused"));
    assert!(message.contains("idempotency_key_reused"), "{message}");
    assert!(
        message.contains("k1"),
        "the refusal names the key: {message}"
    );
    let sent = h.sent();
    let stops: Vec<_> = sent.iter().filter(|s| s.operation == "run.stop").collect();
    assert_eq!(
        stops.len(),
        1,
        "the changed request never reached the host: {stops:?}"
    );
    assert_eq!(stops[0].body, json!({"handle": "r1"}));
}

#[test]
fn the_same_key_and_the_same_request_are_a_permitted_exact_retry() {
    let h = Arc::new(
        host(vec![row("run.stop")])
            .answer("run.stop", ok(json!({"state": "stopped"})))
            .answer("run.stop", ok(json!({"state": "stopped"}))),
    );
    let (first, retry) = twice(
        &h,
        r#"theorem invoke run.stop {handle: "r1"} --request-id k1"#,
        r#"theorem invoke run.stop {handle: "r1"} --request-id k1"#,
    );
    assert_eq!(text(&field(&first, "outcome")), "completed");
    assert_eq!(
        text(&field(&retry.expect("an exact retry is sent"), "outcome")),
        "completed"
    );
    // An exact retry is allowed to go out: the owner is the one that replays the reservation.
    assert_eq!(
        h.sent()
            .iter()
            .filter(|s| s.operation == "run.stop")
            .count(),
        2
    );
}

#[test]
fn field_order_does_not_make_two_identical_requests_look_different() {
    // The canonical digest sorts keys, so `{a: 1, b: 2}` and `{b: 2, a: 1}` are the same request
    // and one key legitimately covers both.
    let h = Arc::new(
        host(vec![row("a.b")])
            .answer("a.b", ok(json!({"state": "ok"})))
            .answer("a.b", ok(json!({"state": "ok"}))),
    );
    let (_, second) = twice(
        &h,
        r#"theorem invoke a.b {a: 1, b: 2} --request-id k1"#,
        r#"theorem invoke a.b {b: 2, a: 1} --request-id k1"#,
    );
    assert_eq!(
        text(&field(
            &second.expect("reordered fields are the same request"),
            "outcome"
        )),
        "completed"
    );
}

#[test]
fn a_key_already_used_for_a_curated_command_is_not_silently_reusable_by_the_generic_one() {
    // One book, shared by every keyed dispatch in this shell: a `--request-id` first used by the
    // curated `runs stop` cannot be taken by a generic invoke of a different request, whichever
    // command came first.
    let h = Arc::new(
        host(vec![row("run.stop")])
            .answer("run.stop", ok(json!({"state": "stopped"})))
            .answer("run.stop", ok(json!({"state": "stopped"}))),
    );
    let (first, second) = twice(
        &h,
        r#"theorem runs stop r1 --request-id k1"#,
        r#"theorem invoke run.stop {handle: "r2"} --request-id k1"#,
    );
    assert_eq!(text(&field(&first, "outcome")), "completed", "{first:?}");
    let message = format!(
        "{:?}",
        second.expect_err("the reuse is refused before sending")
    );
    assert!(message.contains("idempotency_key_reused"), "{message}");
    assert_eq!(
        h.sent()
            .iter()
            .filter(|s| s.operation == "run.stop")
            .count(),
        1,
        "the generic reuse never reached the host"
    );
}

/// The same key across a curated and a generic command is a permitted exact retry when the request
/// is identical: sharing one book must not break the resend the spec asks for.
#[test]
fn the_same_key_across_a_curated_and_a_generic_command_is_a_permitted_exact_retry() {
    let h = Arc::new(
        host(vec![row("run.stop")])
            .answer("run.stop", ok(json!({"state": "stopped"})))
            .answer("run.stop", ok(json!({"state": "stopped"}))),
    );
    let (first, second) = twice(
        &h,
        r#"theorem runs stop r1 --request-id k1"#,
        r#"theorem invoke run.stop {handle: "r1"} --request-id k1"#,
    );
    assert_eq!(text(&field(&first, "outcome")), "completed");
    assert_eq!(
        text(&field(
            &second.expect("an identical request is the same key's retry"),
            "outcome"
        )),
        "completed"
    );
    let stops = h.sent();
    let stops: Vec<_> = stops.iter().filter(|s| s.operation == "run.stop").collect();
    assert_eq!(stops.len(), 2, "the retry was allowed to reach the owner");
    assert_eq!(stops[0].body, stops[1].body);
    assert_eq!(stops[0].idempotency_key, stops[1].idempotency_key);
}

#[test]
fn a_generated_key_is_never_recorded_so_the_book_cannot_grow_without_bound() {
    // A key the bridge generated for one command cannot be handed to another, so recording it would
    // grow a long-running shell's book for no protection.
    let h = Arc::new(
        host(vec![row("run.stop")])
            .answer("run.stop", ok(json!({"state": "stopped"})))
            .answer("run.stop", ok(json!({"state": "stopped"}))),
    );
    let (first, second) = twice(
        &h,
        r#"theorem invoke run.stop {handle: "r1"}"#,
        r#"theorem invoke run.stop {handle: "r1"}"#,
    );
    let second = second.expect("a generated key is never a reuse");
    assert_eq!(text(&field(&first, "outcome")), "completed");
    assert_eq!(text(&field(&second, "outcome")), "completed");
    assert_ne!(
        text(&field(&first, "request_id")),
        text(&field(&second, "request_id")),
        "each command generated its own key"
    );
    let sent = h.sent();
    let keys: Vec<_> = sent
        .iter()
        .filter(|s| s.operation == "run.stop")
        .map(|s| s.idempotency_key.clone())
        .collect();
    assert_eq!(keys.len(), 2, "both went out: {sent:?}");
    assert_ne!(keys[0], keys[1], "under distinct generated keys");
}

#[test]
fn a_request_with_no_canonical_form_is_sent_unbound_rather_than_refused() {
    // An integer beyond JavaScript's exact range has no canonical digest, so the plugin cannot
    // compare a later use of the key against this one. It sends the request the owner asked for,
    // unbound, rather than refusing a legitimate call because its own cache is unsure; the owner
    // is the authority on a reused key. (A *string* carrying that integer does have a canonical
    // form, and is covered by the reuse test above.)
    let h = Arc::new(
        host(vec![row("a.b")])
            .answer("a.b", ok(json!({"state": "ok"})))
            .answer("a.b", ok(json!({"state": "ok"}))),
    );
    let (first, second) = twice(
        &h,
        r#"theorem invoke a.b {seq: 9007199254740993} --request-id k1"#,
        r#"theorem invoke a.b {seq: 9007199254740994} --request-id k1"#,
    );
    assert_eq!(text(&field(&first, "outcome")), "completed", "{first:?}");
    assert_eq!(
        text(&field(
            &second.expect("an unprovable request is sent, not refused"),
            "outcome"
        )),
        "completed"
    );
    assert_eq!(
        h.sent().iter().filter(|s| s.operation == "a.b").count(),
        2,
        "both went out; the owner is the authority on a reused key"
    );
}
