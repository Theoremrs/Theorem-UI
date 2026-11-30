//! Studio F: a bounded sweep from Nu (SIM-046) and saved analysis that stays a snapshot (SIM-047),
//! in a real Nushell 0.116.1 engine (`nu-plugin-test-support`) against a scripted host. These
//! prove the bridge's behavior; they are not evidence of a live host or of a simulation owner.

#![expect(
    clippy::result_large_err,
    reason = "ShellError is the test-support API's own error type; boxing it would only add noise"
)]
use std::sync::Arc;

use nu_plugin_test_support::PluginTest;
use nu_plugin_theorem::TheoremPlugin;
use nu_protocol::{PipelineData, ShellError, Span, Value};
use serde_json::{Value as Json, json};
use theorem_bridge::catalog::SWEEP_OPERATION;
use theorem_bridge::exact::Exact;
use theorem_bridge::outcome::Reply;
use theorem_bridge::sweep;
use theorem_bridge::transport::{SCRIPTED_HOST, Scripted};

fn row(op: &str) -> Json {
    json!({"operation": op, "implemented": true, "ready": true, "granted": true})
}

fn host_at(epoch: &str, cursor: &str, operations: Vec<Json>) -> Scripted {
    Scripted::new(json!({
        "schema": "theorem-workspace-capabilities/1", "workspace_id": "w1", "version": "0.9.0",
        "epoch": epoch, "cursor": cursor, "granted_by": "theorem-ide-host", "operations": operations,
    }))
}

fn host(operations: Vec<Json>) -> Scripted {
    host_at("12", "c7", operations)
}

fn ok(body: Json) -> Reply {
    Reply::Status {
        status: 200,
        body: Some(body),
    }
}

fn lost() -> Reply {
    Reply::Lost {
        why: "connection reset".into(),
    }
}

fn field(v: &Value, key: &str) -> Value {
    v.get_data_by_key(key)
        .unwrap_or_else(|| panic!("no field {key} in {v:?}"))
}

fn text(v: &Value) -> String {
    v.coerce_string().unwrap_or_else(|_| format!("{v:?}"))
}

fn eval(h: &Arc<Scripted>, source: &str) -> Result<Value, ShellError> {
    let plugin = TheoremPlugin::with_transport(Arc::clone(h) as _);
    PluginTest::new("theorem", plugin.into())?
        .eval(source)?
        .into_value(Span::test_data())
}

fn eval_with(h: &Arc<Scripted>, source: &str, input: Value) -> Result<Value, ShellError> {
    let plugin = TheoremPlugin::with_transport(Arc::clone(h) as _);
    PluginTest::new("theorem", plugin.into())?
        .eval_with(source, PipelineData::value(input, None))?
        .into_value(Span::test_data())
}

/// `value` with `key` set, as a pipeline stage would leave it.
fn with(value: &Value, key: &str, new: Value) -> Result<Value, ShellError> {
    let mut record = value.clone().into_record()?;
    record.insert(key, new);
    Ok(Value::record(record, Span::test_data()))
}

fn sent_operations(h: &Scripted) -> Vec<String> {
    h.sent().into_iter().map(|s| s.operation).collect()
}

// ---- SIM-046: a bounded sweep from Nu ----------------------------------------------------------

const PLAN: &str = r#"{
    definition: {id: "exp-1", revision: "r4"}
    source: {build: "b9"}
    dependency: {lock: "l1"}
    input: {dataset: "d1"}
    parameters: [{lr: "1"}, {lr: "2"}]
    bounds: {concurrency: 2, output_bytes: 1048576, time_ms: 60000}
    effects: []
}"#;

fn plan_json() -> Json {
    json!({
        "definition": {"id": "exp-1", "revision": "r4"},
        "source": {"build": "b9"},
        "dependency": {"lock": "l1"},
        "input": {"dataset": "d1"},
        "parameters": [{"lr": "1"}, {"lr": "2"}],
        "bounds": {"concurrency": 2, "output_bytes": 1_048_576, "time_ms": 60_000},
        "effects": [],
    })
}

/// What an owner would answer for [`PLAN`]: a sweep handle and one run reference per iteration.
fn owner_answer() -> Json {
    let prepared =
        sweep::prepare(&Exact::from_json(&plan_json()).expect("exact"), None).expect("a good plan");
    let iterations: Vec<Json> = prepared
        .iterations
        .iter()
        .enumerate()
        .map(|(i, it)| {
            json!({"index": it.index, "digest": it.digest, "run": {"handle": format!("r{}", i + 1)}})
        })
        .collect();
    json!({"handle": "s1", "iterations": iterations})
}

fn owner_host() -> Scripted {
    host(vec![row(SWEEP_OPERATION), row("run.start")])
}

fn sweep_command(id: &str) -> String {
    format!("theorem simulation sweep {PLAN} --request-id {id}")
}

#[test]
fn with_no_owner_operation_in_the_listing_a_sweep_is_unavailable_and_nothing_is_sent()
-> Result<(), ShellError> {
    // The host lists the run owner's operations and nothing for simulation.
    let h = Arc::new(host(vec![row("run.start"), row("run.list")]));
    let err = eval(&h, &sweep_command("k0")).expect_err("no simulation owner");
    assert!(format!("{err:?}").contains("no_owner_operation"), "{err:?}");
    assert_eq!(
        sent_operations(&h),
        ["capabilities"],
        "only the listing was read"
    );
    Ok(())
}

#[test]
fn a_sweep_is_submitted_once_with_pinned_iterations_and_the_owners_run_references()
-> Result<(), ShellError> {
    let h = Arc::new(owner_host().answer(SWEEP_OPERATION, ok(owner_answer())));
    let v = eval(&h, &sweep_command("k1"))?;
    assert_eq!(text(&field(&v, "outcome")), "accepted");
    assert_eq!(text(&field(&field(&v, "ref"), "kind")), "sweep");
    let iterations = field(&v, "iterations").into_list()?;
    assert_eq!(iterations.len(), 2);
    let run = |i: usize| text(&field(&field(&iterations[i], "ref"), "handle"));
    assert_eq!(
        (run(0), run(1)),
        ("r1".into(), "r2".into()),
        "the owner's references"
    );
    assert_eq!(text(&field(&field(&iterations[0], "ref"), "kind")), "run");

    let sent = h.sent();
    assert_eq!(
        sent.iter()
            .map(|s| s.operation.as_str())
            .collect::<Vec<_>>(),
        ["capabilities", SWEEP_OPERATION],
        "one submission, and the plugin started no run itself"
    );
    assert_eq!(sent[1].idempotency_key.as_deref(), Some("k1"));
    let body = &sent[1].body;
    assert_eq!(
        body["bounds"],
        json!({"concurrency": "2", "output_bytes": "1048576", "time_ms": "60000"}),
        "the declared bounds travel to the owner as IntegerText"
    );
    for (i, expected) in ["1", "2"].iter().enumerate() {
        let identity = &body["iterations"][i]["identity"];
        for pin in ["definition", "source", "dependency", "input"] {
            assert_eq!(identity[pin], plan_json()[pin], "iteration {i} pins {pin}");
        }
        assert_eq!(identity["parameters"], json!({"lr": expected}));
        let digest = Exact::from_json(identity)
            .expect("exact")
            .digest()
            .expect("digest");
        assert_eq!(body["iterations"][i]["digest"], digest, "canonical digest");
        assert_eq!(text(&field(&iterations[i], "digest")), digest);
    }
    Ok(())
}

#[test]
fn the_owner_enforces_the_bounds_and_its_refusal_is_reported_as_it_gave_it()
-> Result<(), ShellError> {
    let refusal = Reply::Status {
        status: 422,
        body: Some(json!({"code": "concurrency_exceeds_owner_limit", "detail": "limit is 1"})),
    };
    let h = Arc::new(owner_host().answer(SWEEP_OPERATION, refusal));
    let v = eval(&h, &sweep_command("k3"))?;
    assert_eq!(text(&field(&v, "outcome")), "rejected");
    assert_eq!(text(&field(&v, "code")), "concurrency_exceeds_owner_limit");
    assert_eq!(
        sent_operations(&h),
        ["capabilities", SWEEP_OPERATION],
        "no iteration was started or retried by the plugin"
    );
    Ok(())
}

#[test]
fn a_lost_submission_is_uncertain_and_a_retry_reuses_the_key_and_the_body() -> Result<(), ShellError>
{
    let h = Arc::new(
        owner_host()
            .answer(SWEEP_OPERATION, lost())
            .answer(SWEEP_OPERATION, ok(owner_answer())),
    );
    let plugin = TheoremPlugin::with_transport(Arc::clone(&h) as _);
    let mut test = PluginTest::new("theorem", plugin.into())?;
    let first = test
        .eval(&sweep_command("k2"))?
        .into_value(Span::test_data())?;
    assert_eq!(text(&field(&first, "outcome")), "uncertain");
    assert_eq!(
        text(&field(&first, "request_id")),
        "k2",
        "the key to resend with"
    );
    assert_eq!(
        h.sent()
            .iter()
            .filter(|s| s.operation == SWEEP_OPERATION)
            .count(),
        1,
        "the plugin does not resend on its own"
    );
    let again = test
        .eval(&sweep_command("k2"))?
        .into_value(Span::test_data())?;
    assert_eq!(text(&field(&again, "outcome")), "accepted");
    let sends: Vec<_> = h
        .sent()
        .into_iter()
        .filter(|s| s.operation == SWEEP_OPERATION)
        .collect();
    assert_eq!(sends.len(), 2);
    assert_eq!(sends[0].idempotency_key, sends[1].idempotency_key);
    assert_eq!(
        sends[0].body, sends[1].body,
        "the same request, not a new one"
    );
    Ok(())
}

#[test]
fn a_key_is_never_reused_with_changed_arguments() -> Result<(), ShellError> {
    let h = Arc::new(owner_host().answer(SWEEP_OPERATION, lost()));
    let plugin = TheoremPlugin::with_transport(Arc::clone(&h) as _);
    let mut test = PluginTest::new("theorem", plugin.into())?;
    test.eval(&sweep_command("k4"))?
        .into_value(Span::test_data())?;
    let changed = sweep_command("k4").replace(r#"{lr: "2"}"#, r#"{lr: "3"}"#);
    let v = test.eval(&changed)?.into_value(Span::test_data())?;
    assert_eq!(text(&field(&v, "outcome")), "rejected");
    assert_eq!(text(&field(&v, "code")), "idempotency_key_reused");
    assert_eq!(
        h.sent()
            .iter()
            .filter(|s| s.operation == SWEEP_OPERATION)
            .count(),
        1,
        "the changed request was refused before sending"
    );
    Ok(())
}

#[test]
fn an_answer_that_cannot_vouch_for_every_iteration_is_uncertain_and_invents_no_reference()
-> Result<(), ShellError> {
    let mut answer = owner_answer();
    answer["iterations"][1]["run"] = json!({"handle": ""});
    let h = Arc::new(owner_host().answer(SWEEP_OPERATION, ok(answer)));
    let v = eval(&h, &sweep_command("k5"))?;
    assert_eq!(text(&field(&v, "outcome")), "uncertain");
    assert!(
        text(&field(&v, "reason")).contains("s1"),
        "the sweep handle is kept"
    );
    assert!(
        v.get_data_by_key("iterations").is_none(),
        "no table of invented runs"
    );
    Ok(())
}

#[test]
fn a_plan_with_a_missing_pin_bound_or_effect_declaration_is_refused_before_sending()
-> Result<(), ShellError> {
    for (needle, replacement, code) in [
        ("source: {build: \"b9\"}", "", "unpinned_identity"),
        (
            "bounds: {concurrency: 2, output_bytes: 1048576, time_ms: 60000}",
            "",
            "unbounded_sweep",
        ),
        ("effects: []", "", "effects_undeclared"),
        ("lr: \"1\"", "lr: 0.5", "no_canonical_form"),
    ] {
        let h = Arc::new(owner_host());
        let command = sweep_command("k6").replace(needle, replacement);
        let v = eval(&h, &command)?;
        assert_eq!(text(&field(&v, "outcome")), "rejected", "{needle}");
        assert_eq!(text(&field(&v, "code")), code, "{needle}");
        assert_eq!(sent_operations(&h), ["capabilities"], "{needle}");
    }
    Ok(())
}

#[test]
fn executing_a_sweep_again_is_a_confirmed_new_invocation() -> Result<(), ShellError> {
    let h = Arc::new(owner_host().answer(SWEEP_OPERATION, ok(owner_answer())));
    let unconfirmed = eval(&h, &format!("{} --rerun-of s1", sweep_command("k7")))?;
    assert_eq!(text(&field(&unconfirmed, "code")), "confirmation_required");
    assert_eq!(sent_operations(&h), ["capabilities"]);
    let confirmed = eval(
        &h,
        &format!("{} --rerun-of s1 --confirm", sweep_command("k8")),
    )?;
    assert_eq!(text(&field(&confirmed, "outcome")), "accepted");
    let sent = h.sent();
    assert_eq!(sent[2].body["rerun_of"], "s1");
    assert_eq!(
        sent[2].body["execution"], "new",
        "a new execution, not a replay"
    );
    assert_eq!(sent[2].idempotency_key.as_deref(), Some("k8"));
    Ok(())
}

// ---- SIM-047: saved analysis stays a snapshot --------------------------------------------------

fn two_runs() -> Json {
    json!({"configurations": [], "runs": [
        {"handle": "r1", "state": "running"}, {"handle": "r2", "state": "running"},
    ]})
}

fn read_host() -> Scripted {
    host(vec![
        row("run.list"),
        row("run.subscribe"),
        row("run.start"),
    ])
}

/// A saved analysis: the run page read once and sealed.
fn saved_snapshot() -> Result<Value, ShellError> {
    let h = Arc::new(read_host().answer("run.list", ok(two_runs())));
    eval(&h, "theorem runs list | theorem snapshot")
}

#[test]
fn a_saved_value_names_its_read_time_host_generation_and_digest() -> Result<(), ShellError> {
    let snapshot = saved_snapshot()?;
    assert_eq!(text(&field(&snapshot, "kind")), "snapshot");
    assert_eq!(text(&field(&snapshot, "host")), SCRIPTED_HOST);
    assert_eq!(text(&field(&snapshot, "generation")), "12");
    assert_eq!(text(&field(&snapshot, "cursor")), "c7");
    assert_eq!(text(&field(&snapshot, "operation")), "run.list");
    assert!(field(&snapshot, "read_at_ms").as_int()? > 0);
    assert!(text(&field(&snapshot, "digest")).starts_with("sha256:"));
    assert!(field(&snapshot, "complete").as_bool()?);
    assert_eq!(field(&snapshot, "rows").into_list()?.len(), 2);
    Ok(())
}

#[test]
fn refreshing_a_current_snapshot_reports_currentness_and_only_reads() -> Result<(), ShellError> {
    let h = Arc::new(read_host().answer("run.list", ok(two_runs())));
    let snapshot = saved_snapshot()?;
    let v = eval_with(&h, "theorem refresh", snapshot.clone())?;
    assert_eq!(text(&field(&v, "freshness")), "current");
    assert!(!field(&v, "experiment_rerun").as_bool()?);
    assert_eq!(
        text(&field(&field(&v, "held"), "digest")),
        text(&field(&snapshot, "digest")),
        "the result names the snapshot it was made from"
    );
    assert_eq!(
        sent_operations(&h),
        ["capabilities", "run.list"],
        "no run.start, no write"
    );
    Ok(())
}

#[test]
fn a_snapshot_edited_since_it_was_read_is_not_refreshed_as_if_it_were_the_hosts()
-> Result<(), ShellError> {
    let h = Arc::new(read_host());
    let snapshot = saved_snapshot()?;
    let first = field(&snapshot, "rows").into_list()?.remove(0);
    let filtered = with(
        &snapshot,
        "rows",
        Value::list(vec![first], Span::test_data()),
    )?;
    let err = eval_with(&h, "theorem refresh", filtered)
        .expect_err("filtered rows no longer match the sealed digest");
    assert!(format!("{err:?}").contains("snapshot_altered"), "{err:?}");
    assert_eq!(sent_operations(&h), ["capabilities"]);
    Ok(())
}

#[test]
fn a_snapshot_from_another_host_is_refused() -> Result<(), ShellError> {
    let h = Arc::new(read_host());
    let elsewhere = with(
        &saved_snapshot()?,
        "host",
        Value::string("other", Span::test_data()),
    )?;
    let err = eval_with(&h, "theorem refresh", elsewhere).expect_err("another host");
    assert!(format!("{err:?}").contains("other_host"), "{err:?}");
    Ok(())
}

#[test]
fn a_cursor_gap_asks_for_a_resnapshot_and_invents_no_rows() -> Result<(), ShellError> {
    let h = Arc::new(host_at("12", "c9", vec![row("run.list")]).answer("run.list", ok(two_runs())));
    let v = eval_with(&h, "theorem refresh", saved_snapshot()?)?;
    assert_eq!(text(&field(&v, "freshness")), "stale");
    assert_eq!(text(&field(&v, "reason")), "cursor_gap");
    assert_eq!(text(&field(&v, "resolution")), "resnapshot");
    assert!(field(&v, "rows").into_list()?.is_empty());
    assert_eq!(sent_operations(&h), ["capabilities"]);
    Ok(())
}

#[test]
fn resync_answers_a_gap_with_a_new_owner_snapshot_that_supersedes_the_old_one()
-> Result<(), ShellError> {
    let h = Arc::new(
        host_at("12", "c9", vec![row("run.list"), row("run.start")])
            .answer("run.list", ok(two_runs())),
    );
    let old = saved_snapshot()?;
    let v = eval_with(&h, "theorem refresh --resync", old.clone())?;
    assert_eq!(text(&field(&v, "freshness")), "resynced");
    assert_eq!(text(&field(&v, "resolution")), "resnapshot");
    assert_eq!(text(&field(&v, "reason")), "cursor_gap");
    assert_eq!(text(&field(&v, "supersedes")), text(&field(&old, "digest")));
    let new = field(&v, "snapshot");
    assert_eq!(text(&field(&new, "kind")), "snapshot");
    assert_eq!(
        text(&field(&new, "cursor")),
        "c9",
        "read under the new cursor"
    );
    assert_ne!(text(&field(&new, "digest")), text(&field(&old, "digest")));
    assert!(!field(&v, "experiment_rerun").as_bool()?);
    assert_eq!(
        sent_operations(&h),
        ["capabilities", "run.list"],
        "a read, never a rerun"
    );
    Ok(())
}

#[test]
fn a_new_epoch_restarts_rather_than_extends() -> Result<(), ShellError> {
    let h = Arc::new(host_at("13", "c1", vec![row("run.list")]).answer("run.list", ok(two_runs())));
    let v = eval_with(&h, "theorem refresh --resync", saved_snapshot()?)?;
    assert_eq!(text(&field(&v, "freshness")), "resynced");
    assert_eq!(text(&field(&v, "resolution")), "restart");
    assert_eq!(text(&field(&field(&v, "snapshot"), "generation")), "13");
    Ok(())
}

#[test]
fn output_that_no_longer_extends_what_was_held_resnapshots_only_on_request()
-> Result<(), ShellError> {
    let first = Arc::new(read_host().answer(
        "run.subscribe",
        ok(json!({"state": "running", "stdout": "abc\n", "stderr": ""})),
    ));
    let snapshot = eval(&first, "theorem runs show r1 | theorem snapshot")?;
    let rewritten = || {
        Arc::new(read_host().answer(
            "run.subscribe",
            ok(json!({"state": "running", "stdout": "xyz\n", "stderr": ""})),
        ))
    };
    let stale = eval_with(&rewritten(), "theorem refresh", snapshot.clone())?;
    assert_eq!(text(&field(&stale, "reason")), "output_rewound");
    // The refresh reads once to find the rewrite and once more to take the new snapshot.
    let h = Arc::new(
        read_host()
            .answer(
                "run.subscribe",
                ok(json!({"state": "running", "stdout": "xyz\n", "stderr": ""})),
            )
            .answer(
                "run.subscribe",
                ok(json!({"state": "running", "stdout": "xyz\n", "stderr": ""})),
            ),
    );
    let resynced = eval_with(&h, "theorem refresh --resync", snapshot)?;
    assert_eq!(text(&field(&resynced, "freshness")), "resynced");
    let rows = field(&resynced, "rows").into_list()?;
    assert_eq!(
        text(&field(&rows[0], "stdout")),
        "xyz\n",
        "the owner's output, not a merge"
    );
    assert!(h.sent().iter().all(|s| s.operation != "run.start"));
    Ok(())
}

#[test]
fn a_writes_outcome_is_never_refreshed_because_that_would_repeat_the_write()
-> Result<(), ShellError> {
    let h = Arc::new(owner_host().answer(SWEEP_OPERATION, ok(owner_answer())));
    let outcome = eval(&h, &sweep_command("k9"))?;
    let again = Arc::new(owner_host());
    let err = eval_with(&again, "theorem refresh", outcome).expect_err("an outcome");
    assert!(
        format!("{err:?}").contains("effectful_not_refreshable"),
        "{err:?}"
    );
    assert_eq!(
        sent_operations(&again),
        ["capabilities"],
        "nothing was re-executed"
    );
    Ok(())
}

#[test]
fn rows_dropped_of_their_host_or_read_time_cannot_be_sealed() -> Result<(), ShellError> {
    let h = Arc::new(read_host().answer("run.list", ok(two_runs())));
    let page = eval(&h, "theorem runs list")?;
    for path in ["host", "read_at_ms"] {
        let mut row = page.clone().into_list()?.remove(0);
        let mut query = field(&row, "query").into_record()?;
        query.remove(path);
        row = with(&row, "query", Value::record(query, Span::test_data()))?;
        let err = eval_with(&Arc::new(read_host()), "theorem snapshot", row).expect_err(path);
        assert!(
            format!("{err:?}").contains("incomplete_query"),
            "{path}: {err:?}"
        );
    }
    Ok(())
}
