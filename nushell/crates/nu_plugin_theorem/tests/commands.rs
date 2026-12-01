//! The plugin inside a real Nushell 0.116.1 engine (`nu-plugin-test-support`), against a scripted
//! host. These prove the projection and the outcome mapping; they are not evidence of a live host.

#![expect(
    clippy::result_large_err,
    reason = "ShellError is the test-support API's own error type; boxing it would only add noise"
)]
use std::sync::Arc;

use nu_plugin_test_support::PluginTest;
use nu_plugin_theorem::TheoremPlugin;
use nu_protocol::{ShellError, Value};
use serde_json::{Value as Json, json};
use theorem_bridge::outcome::Reply;
use theorem_bridge::transport::Scripted;

fn row(op: &str) -> Json {
    json!({"operation": op, "implemented": true, "ready": true, "granted": true})
}

/// A row with the host's declared descriptor beside it, the shape the bridge reads for effect
/// classification and generated signatures.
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

fn eval(host: &Arc<Scripted>, source: &str) -> Result<Value, ShellError> {
    let plugin = TheoremPlugin::with_transport(Arc::clone(host) as _);
    PluginTest::new("theorem", plugin.into())?
        .eval(source)?
        .into_value(nu_protocol::Span::test_data())
}

fn first(v: Value) -> Result<Value, ShellError> {
    Ok(v.into_list()?.into_iter().next().expect("one row"))
}

fn text(v: &Value) -> String {
    v.coerce_string().unwrap_or_else(|_| format!("{v:?}"))
}

#[test]
fn without_an_admitted_context_every_family_is_unavailable_and_nothing_is_sent()
-> Result<(), ShellError> {
    let mut test = PluginTest::new("theorem", TheoremPlugin::from_environment().into())?;
    let status = test
        .eval("theorem status")?
        .into_value(nu_protocol::Span::test_data())?;
    assert_eq!(
        text(&status.get_data_by_key("context").expect("context")),
        "no_execution_context"
    );
    let families = status
        .get_data_by_key("families")
        .expect("families")
        .into_list()?;
    assert!(families.iter().all(|f| {
        !f.get_data_by_key("available")
            .expect("available")
            .as_bool()
            .expect("bool")
    }));
    let err = test.eval("theorem runs list").expect_err("no context");
    assert!(
        format!("{err:?}").contains("no_execution_context"),
        "{err:?}"
    );
    Ok(())
}

#[test]
fn status_projects_the_hosts_listing() -> Result<(), ShellError> {
    let h = Arc::new(host(vec![row("run.list"), row("run.subscribe")]));
    let families = eval(&h, "theorem status")?
        .get_data_by_key("families")
        .expect("families")
        .into_list()?;
    let field = |f: &Value, k: &str| f.get_data_by_key(k).expect(k);
    let names: Vec<String> = families
        .iter()
        .filter(|f| field(f, "available").as_bool().expect("bool"))
        .map(|f| text(&field(f, "command")))
        .collect();
    assert_eq!(names, ["theorem runs list", "theorem runs show"]);
    let apps = families
        .iter()
        .find(|f| text(&field(f, "command")) == "theorem apps list")
        .expect("apps");
    assert_eq!(text(&field(apps, "cause")), "no_owner_operation");
    Ok(())
}

#[test]
fn an_unlisted_family_is_refused_before_sending() -> Result<(), ShellError> {
    let h = Arc::new(host(vec![row("run.list")]));
    let err = eval(&h, "theorem runs stop r1").expect_err("run.stop is not listed");
    assert!(format!("{err:?}").contains("unlisted"), "{err:?}");
    assert!(
        h.sent().iter().all(|s| s.operation == "capabilities"),
        "only the listing was read"
    );
    Ok(())
}

#[test]
fn run_rows_keep_exact_values_and_carry_ref_and_query() -> Result<(), ShellError> {
    let h = Arc::new(host(vec![row("run.list")]).answer(
        "run.list",
        ok(json!({"configurations": [], "runs": [
            {"handle": "r1", "configuration": "lint", "kind": "shell", "argv": ["nu", "lint.nu"],
             "state": "running", "exit_code": null, "started_at_ms": 1_764_460_800_000_i64},
        ]})),
    ));
    let v = first(eval(&h, "theorem runs list")?)?;
    assert_eq!(
        v.get_data_by_key("started_at_ms").expect("ms").as_int()?,
        1_764_460_800_000
    );
    assert!(
        v.get_data_by_key("exit_code")
            .expect("null stays")
            .is_nothing()
    );
    let r = v.get_data_by_key("ref").expect("ref");
    assert_eq!(text(&r.get_data_by_key("handle").expect("handle")), "r1");
    let q = v.get_data_by_key("query").expect("query");
    assert_eq!(
        text(&q.get_data_by_key("coverage").expect("coverage")),
        "snapshot"
    );
    assert_eq!(text(&q.get_data_by_key("epoch").expect("epoch")), "12");
    Ok(())
}

#[test]
fn a_run_list_without_runs_is_not_an_empty_table() -> Result<(), ShellError> {
    let h =
        Arc::new(host(vec![row("run.list")]).answer("run.list", ok(json!({"configurations": []}))));
    let err = eval(&h, "theorem runs list").expect_err("older host");
    assert!(format!("{err:?}").contains("runs_not_listed"), "{err:?}");
    Ok(())
}

#[test]
fn an_integer_beyond_i64_fails_rather_than_rounding() -> Result<(), ShellError> {
    let h = Arc::new(host(vec![row("run.subscribe")]).answer(
        "run.subscribe",
        ok(json!({"state": "running", "stdout": "", "stderr": "", "bytes": u64::MAX})),
    ));
    let err = eval(&h, "theorem runs show r1").expect_err("inexact");
    assert!(
        format!("{err:?}").contains("cannot be shown exactly"),
        "{err:?}"
    );
    Ok(())
}

#[test]
fn start_configures_then_starts_with_derived_idempotency_keys() -> Result<(), ShellError> {
    let h = Arc::new(
        host(vec![row("run.configure"), row("run.start")])
            .answer("run.configure", ok(json!({})))
            .answer("run.start", ok(json!({"handle": "r9"}))),
    );
    let v = eval(
        &h,
        "theorem runs start lint --argv [nu lint.nu] --request-id k1",
    )?;
    assert_eq!(
        text(&v.get_data_by_key("outcome").expect("outcome")),
        "accepted"
    );
    assert_eq!(text(&v.get_data_by_key("handle").expect("handle")), "r9");
    let sent = h.sent();
    let keys: Vec<_> = sent
        .iter()
        .filter_map(|s| s.idempotency_key.clone())
        .collect();
    assert_eq!(keys, ["k1.configure", "k1.start"]);
    assert_eq!(
        sent[1].body,
        json!({"name": "lint", "argv": ["nu", "lint.nu"]})
    );
    assert_eq!(sent[2].body, json!({"name": "lint", "wait": false}));
    Ok(())
}

#[test]
fn a_lost_stop_is_uncertain_and_not_resent() -> Result<(), ShellError> {
    let h = Arc::new(host(vec![row("run.stop")]).answer(
        "run.stop",
        Reply::Lost {
            why: "reset".into(),
        },
    ));
    let v = eval(&h, "theorem runs stop r1 --request-id k2")?;
    assert_eq!(
        text(&v.get_data_by_key("outcome").expect("outcome")),
        "uncertain"
    );
    assert_eq!(text(&v.get_data_by_key("request_id").expect("id")), "k2");
    assert_eq!(
        h.sent()
            .iter()
            .filter(|s| s.operation == "run.stop")
            .count(),
        1
    );
    Ok(())
}

#[test]
fn a_refused_start_keeps_the_owners_code() -> Result<(), ShellError> {
    let h = Arc::new(host(vec![row("run.start")]).answer(
        "run.start",
        Reply::Status {
            status: 404,
            body: Some(json!({"code": "unknown_configuration", "detail": "no lint"})),
        },
    ));
    let v = eval(&h, "theorem runs start lint")?;
    assert_eq!(
        text(&v.get_data_by_key("outcome").expect("outcome")),
        "rejected"
    );
    assert_eq!(
        text(&v.get_data_by_key("code").expect("code")),
        "unknown_configuration"
    );
    Ok(())
}

#[test]
fn open_refuses_a_ref_the_owner_no_longer_holds() -> Result<(), ShellError> {
    let listed = json!({"configurations": [], "runs": [{"handle": "r1", "state": "running"}]});
    let h = Arc::new(
        host(vec![row("run.list"), row("run.subscribe")])
            .answer("run.list", ok(listed))
            .answer("run.list", ok(json!({"configurations": [], "runs": []}))),
    );
    let row = first(eval(&h, "theorem runs list")?)?;
    let plugin = TheoremPlugin::with_transport(Arc::clone(&h) as _);
    let err = PluginTest::new("theorem", plugin.into())?
        .eval_with("theorem open", nu_protocol::PipelineData::value(row, None))
        .expect_err("removed");
    assert!(format!("{err:?}").contains("ref_removed"), "{err:?}");
    Ok(())
}

#[test]
fn open_refuses_a_ref_from_another_workspace() -> Result<(), ShellError> {
    let h = Arc::new(host(vec![row("run.list"), row("run.subscribe")]));
    let err = eval(&h, "{kind: run, workspace: w2, handle: r1} | theorem open")
        .expect_err("other workspace");
    assert!(format!("{err:?}").contains("other_workspace"), "{err:?}");
    Ok(())
}

#[test]
fn values_with_no_declared_schema_are_not_sent() -> Result<(), ShellError> {
    let h = Arc::new(host(vec![row("diagnostics.subscribe")]));
    let err =
        eval(&h, "theorem ide diagnostics doc1 2024-01-01").expect_err("dates have no schema");
    assert!(format!("{err:?}").contains("invalid_args"), "{err:?}");
    assert!(h.sent().iter().all(|s| s.operation == "capabilities"));
    Ok(())
}

#[test]
fn capability_search_filters_the_listing_only() -> Result<(), ShellError> {
    let h = Arc::new(host(vec![
        row("run.list"),
        json!({"operation": "run.stop", "implemented": true, "ready": false, "granted": true, "reason": "draining"}),
        row("search.query"),
    ]));
    let v = eval(&h, "theorem capability search run")?;
    let rows = v.into_list()?;
    assert_eq!(rows.len(), 2);
    assert_eq!(
        text(&rows[1].get_data_by_key("reason").expect("reason")),
        "draining"
    );
    Ok(())
}

#[test]
fn discovery_shows_what_the_host_declared_before_anything_is_dispatched() -> Result<(), ShellError>
{
    // SDK §6.1: discovery projects the canonical descriptor's "operation kind, declared effects",
    // and "a command name is not evidence that its backend has been implemented". A row's declared
    // effects and the rule that classified them are columns here, so an agent can read what an
    // operation does without sending it, and a read-sounding name declaring a write is not
    // mistaken for a read on the strength of its name.
    let h = Arc::new(host(vec![
        declared(
            "run.inspect",
            json!({"kind": "mutation", "effects": ["write"], "mutates_state": true}),
        ),
        declared(
            "scm.destroy",
            json!({"kind": "query", "effects": ["read"], "mutates_state": false}),
        ),
        row("workbench.status"),
    ]));
    let rows = eval(&h, "theorem capability search")?.into_list()?;
    let column = |operation: &str, key: &str| {
        let row = rows
            .iter()
            .find(|r| text(&r.get_data_by_key("operation").expect("operation")) == operation)
            .unwrap_or_else(|| panic!("{operation} is listed"));
        row.get_data_by_key(key)
            .unwrap_or_else(|| panic!("{key} is a column of {operation}"))
    };
    assert_eq!(text(&column("run.inspect", "effect")), "write");
    assert_eq!(
        text(&column("run.inspect", "effect_source")),
        "declared:write"
    );
    assert_eq!(text(&column("run.inspect", "kind")), "mutation");
    assert_eq!(text(&column("scm.destroy", "effect")), "read");
    assert_eq!(
        text(&column("scm.destroy", "effect_source")),
        "declared:read"
    );
    // An undeclared row is a write here and says that nothing was declared, rather than being
    // classified from its name.
    assert_eq!(text(&column("workbench.status", "effect")), "write");
    assert_eq!(
        text(&column("workbench.status", "effect_source")),
        "undeclared"
    );
    assert!(column("workbench.status", "kind").is_nothing());
    // Discovery reads the listing and nothing else.
    assert!(h.sent().iter().all(|s| s.operation == "capabilities"));
    Ok(())
}

// ---- SDK-034: exact values, bytes, refs and identity that a pipeline dropped -----------------

fn eval_with_input(h: &Arc<Scripted>, source: &str, input: Value) -> Result<Value, ShellError> {
    let plugin = TheoremPlugin::with_transport(Arc::clone(h) as _);
    PluginTest::new("theorem", plugin.into())?
        .eval_with(source, nu_protocol::PipelineData::value(input, None))?
        .into_value(nu_protocol::Span::test_data())
}

fn field(v: &Value, key: &str) -> Value {
    v.as_record()
        .expect("a record")
        .get(key)
        .unwrap_or_else(|| panic!("{key} is missing"))
        .clone()
}

fn has(v: &Value, key: &str) -> bool {
    v.as_record().expect("a record").contains(key)
}

/// A run row as `theorem runs list` returns it, for tests to take identity fields out of.
fn listed_row() -> Result<Value, ShellError> {
    let h = Arc::new(host(vec![row("run.list")]).answer(
        "run.list",
        ok(json!({"configurations": [], "runs": [
            {"handle": "r1", "configuration": "lint", "state": "running", "exit_code": null},
        ]})),
    ));
    first(eval(&h, "theorem runs list")?)
}

/// `row` with `path` (a key, or a key inside a record) removed, as `reject` would do.
fn without(row: &Value, path: &[&str]) -> Value {
    let span = nu_protocol::Span::test_data();
    let mut record = row.as_record().expect("a record").clone();
    match path {
        [key] => {
            record.remove(*key);
        }
        [outer, inner] => {
            let mut nested = field(row, outer).as_record().expect("nested").clone();
            nested.remove(*inner);
            record.insert(*outer, Value::record(nested, span));
        }
        _ => unreachable!("tests name one or two keys"),
    }
    Value::record(record, span)
}

#[test]
fn counters_beyond_i64_arrive_as_integer_text_and_stay_text() -> Result<(), ShellError> {
    let h = Arc::new(host(vec![row("run.subscribe")]).answer(
        "run.subscribe",
        ok(
            json!({"state": "running", "stdout": "", "stderr": "", "seq": "18446744073709551616",
                  "bytes": "9007199254740993", "small": "7"}),
        ),
    ));
    let v = eval(&h, "theorem runs show r1")?;
    for (key, want) in [
        ("seq", "18446744073709551616"),
        ("bytes", "9007199254740993"),
        ("small", "7"),
    ] {
        let got = field(&v, key);
        assert!(
            matches!(got, Value::String { .. }),
            "{key} must stay text, got {got:?}"
        );
        assert_eq!(text(&got), want, "{key}");
    }
    Ok(())
}

#[test]
fn a_raw_number_wider_than_u64_is_refused_never_rounded() -> Result<(), ShellError> {
    // Without source-text numbers this would be read as a float and shown as 1.8446744073709552e19.
    let body: Json = serde_json::from_str(
        r#"{"state":"running","stdout":"","stderr":"","bytes":18446744073709551616}"#,
    )
    .expect("json");
    let h = Arc::new(host(vec![row("run.subscribe")]).answer("run.subscribe", ok(body)));
    let err = eval(&h, "theorem runs show r1").expect_err("inexact");
    assert!(
        format!("{err:?}").contains("cannot be shown exactly"),
        "{err:?}"
    );
    Ok(())
}

#[test]
fn null_and_missing_stay_distinct() -> Result<(), ShellError> {
    let row = listed_row()?;
    assert!(has(&row, "exit_code"));
    assert!(field(&row, "exit_code").is_nothing(), "null stays null");
    assert!(
        !has(&row, "reason"),
        "a key the host never sent is not invented"
    );
    Ok(())
}

#[test]
fn bytes_are_the_explicit_encoding_in_both_directions() -> Result<(), ShellError> {
    let h = Arc::new(host(vec![row("run.subscribe")]).answer(
        "run.subscribe",
        ok(json!({"state": "running", "stdout": "", "stderr": "",
                  "blob": {"$bytes": "00ff10", "type": "Uint8Array"}})),
    ));
    let v = eval(&h, "theorem runs show r1")?;
    assert_eq!(
        field(&v, "blob"),
        Value::binary(vec![0x00, 0xff, 0x10], nu_protocol::Span::test_data())
    );

    let h = Arc::new(host(vec![row("diagnostics.subscribe")]).answer(
        "diagnostics.subscribe",
        ok(json!({"diagnostics": [], "revision": 1})),
    ));
    eval(&h, "theorem ide diagnostics doc1 0x[00ff]")?;
    let sent = h.sent();
    let body = &sent.last().expect("sent").body;
    assert_eq!(
        body["revision"],
        json!({"$bytes": "00ff", "type": "Uint8Array"}),
        "binary is never stringified"
    );
    Ok(())
}

#[test]
fn a_malformed_bytes_encoding_from_the_host_is_refused() -> Result<(), ShellError> {
    let h = Arc::new(host(vec![row("run.subscribe")]).answer(
        "run.subscribe",
        ok(json!({"state": "running", "blob": {"$bytes": "0g", "type": "Uint8Array"}})),
    ));
    let err = eval(&h, "theorem runs show r1").expect_err("not hex");
    assert!(
        format!("{err:?}").contains("cannot be shown exactly"),
        "{err:?}"
    );
    Ok(())
}

#[test]
fn a_ref_keeps_kind_workspace_and_handle_exactly() -> Result<(), ShellError> {
    let reference = field(&listed_row()?, "ref");
    assert_eq!(text(&field(&reference, "kind")), "run");
    assert_eq!(text(&field(&reference, "workspace")), "w1");
    assert_eq!(text(&field(&reference, "handle")), "r1");
    Ok(())
}

#[test]
fn dropping_identity_fields_rejects_open_stop_and_show_with_a_named_code() -> Result<(), ShellError>
{
    let listed = listed_row()?;
    let cases: [(&[&str], &str); 6] = [
        (&["ref", "kind"], "incomplete_ref"),
        (&["ref", "workspace"], "incomplete_ref"),
        (&["ref", "handle"], "incomplete_ref"),
        // The row still carries `handle` and `configuration` columns: they are labels, not identity.
        (&["ref"], "incomplete_ref"),
        (&["query", "id"], "incomplete_query"),
        (&["query"], "incomplete_query"),
    ];
    for command in [
        "theorem open",
        "theorem runs stop --request-id k1",
        "theorem runs show",
    ] {
        for (path, code) in cases {
            let h = Arc::new(host(vec![
                row("run.list"),
                row("run.subscribe"),
                row("run.stop"),
            ]));
            let err = eval_with_input(&h, command, without(&listed, path))
                .expect_err(&format!("{command} without {path:?}"));
            assert!(
                format!("{err:?}").contains(code),
                "{command} without {path:?}: {err:?}"
            );
            assert!(
                h.sent().iter().all(|s| s.operation == "capabilities"),
                "{command} without {path:?} sent {:?}",
                h.sent()
            );
        }
    }
    Ok(())
}

#[test]
fn a_complete_row_stops_the_run_it_names() -> Result<(), ShellError> {
    let h =
        Arc::new(host(vec![row("run.stop")]).answer("run.stop", ok(json!({"state": "stopped"}))));
    let v = eval_with_input(&h, "theorem runs stop --request-id k1", listed_row()?)?;
    assert_eq!(text(&field(&v, "outcome")), "completed");
    let sent = h.sent();
    let stop = sent
        .iter()
        .find(|s| s.operation == "run.stop")
        .expect("stop sent");
    assert_eq!(stop.body, json!({"handle": "r1"}));
    Ok(())
}

#[test]
fn a_handle_and_a_piped_row_together_are_ambiguous() -> Result<(), ShellError> {
    let h = Arc::new(host(vec![row("run.stop")]));
    let err = eval_with_input(&h, "theorem runs stop r2", listed_row()?).expect_err("both");
    assert!(format!("{err:?}").contains("invalid_args"), "{err:?}");
    Ok(())
}

// ---- SDK-036: page coverage, refresh and stale detection -------------------------------------

fn host_at(epoch: &str, cursor: &str, operations: Vec<Json>) -> Scripted {
    Scripted::new(json!({
        "schema": "theorem-workspace-capabilities/1", "workspace_id": "w1", "version": "0.9.0",
        "epoch": epoch, "cursor": cursor, "granted_by": "theorem-ide-host", "operations": operations,
    }))
}

fn two_runs() -> Json {
    json!({"configurations": [], "runs": [
        {"handle": "r1", "state": "running"}, {"handle": "r2", "state": "running"},
    ]})
}

fn listed_page() -> Result<Value, ShellError> {
    let h = Arc::new(host(vec![row("run.list")]).answer("run.list", ok(two_runs())));
    eval(&h, "theorem runs list")
}

/// The page as a pipeline would leave it after `where handle == r1`: the first row only.
fn filtered_page() -> Result<Value, ShellError> {
    let rows = listed_page()?.into_list()?;
    Ok(Value::list(
        vec![rows[0].clone()],
        nu_protocol::Span::test_data(),
    ))
}

#[test]
fn a_query_page_says_it_is_a_snapshot_and_how_many_rows_it_read() -> Result<(), ShellError> {
    let rows = listed_page()?.into_list()?;
    let query = field(&rows[0], "query");
    assert_eq!(text(&field(&query, "coverage")), "snapshot");
    assert_eq!(field(&query, "rows_read").as_int()?, 2);
    Ok(())
}

#[test]
fn a_locally_filtered_page_is_not_reported_as_complete() -> Result<(), ShellError> {
    let h = Arc::new(host(vec![row("run.list")]).answer("run.list", ok(two_runs())));
    let v = eval_with_input(&h, "theorem refresh", filtered_page()?)?;
    assert_eq!(text(&field(&v, "freshness")), "current");
    assert_eq!(text(&field(&v, "coverage")), "resident");
    assert!(
        !field(&v, "complete").as_bool()?,
        "one of two host runs is not the result"
    );
    assert_eq!(field(&v, "page_rows").as_int()?, 1);
    assert_eq!(field(&v, "rows_read").as_int()?, 2);
    assert_eq!(field(&v, "host_runs_not_in_page").as_int()?, 1);
    assert_eq!(field(&v, "rows").into_list()?.len(), 1);
    Ok(())
}

#[test]
fn refreshing_the_whole_page_is_complete() -> Result<(), ShellError> {
    let h = Arc::new(host(vec![row("run.list")]).answer("run.list", ok(two_runs())));
    let v = eval_with_input(&h, "theorem refresh", listed_page()?)?;
    assert!(field(&v, "complete").as_bool()?);
    assert_eq!(field(&v, "rows").into_list()?.len(), 2);
    Ok(())
}

#[test]
fn a_run_the_owner_dropped_is_reported_removed_not_kept() -> Result<(), ShellError> {
    let gone = json!({"configurations": [], "runs": [{"handle": "r2", "state": "running"}]});
    let h = Arc::new(host(vec![row("run.list")]).answer("run.list", ok(gone)));
    let v = eval_with_input(&h, "theorem refresh", listed_page()?)?;
    assert_eq!(field(&v, "rows").into_list()?.len(), 1);
    let removed = field(&v, "removed").into_list()?;
    assert_eq!(text(&field(&removed[0], "handle")), "r1");
    Ok(())
}

#[test]
fn a_new_epoch_marks_the_page_stale_and_reads_nothing() -> Result<(), ShellError> {
    let h = Arc::new(host_at("13", "c7", vec![row("run.list")]).answer("run.list", ok(two_runs())));
    let v = eval_with_input(&h, "theorem refresh", listed_page()?)?;
    assert_eq!(text(&field(&v, "freshness")), "stale");
    assert!(field(&v, "needs_reload").as_bool()?);
    assert_eq!(text(&field(&v, "reason")), "epoch_changed");
    assert!(
        field(&v, "rows").into_list()?.is_empty(),
        "nothing is spliced"
    );
    assert!(h.sent().iter().all(|s| s.operation == "capabilities"));
    Ok(())
}

#[test]
fn a_cursor_gap_marks_the_page_stale_too() -> Result<(), ShellError> {
    let h = Arc::new(host_at("12", "c9", vec![row("run.list")]).answer("run.list", ok(two_runs())));
    let v = eval_with_input(&h, "theorem refresh", listed_page()?)?;
    assert_eq!(text(&field(&v, "reason")), "cursor_gap");
    assert!(field(&v, "needs_reload").as_bool()?);
    assert!(field(&v, "rows").into_list()?.is_empty());
    Ok(())
}

#[test]
fn a_page_from_another_workspace_is_refused_not_refreshed() -> Result<(), ShellError> {
    let other = Arc::new(Scripted::new(json!({
        "schema": "theorem-workspace-capabilities/1", "workspace_id": "w2", "version": "0.9.0",
        "epoch": "12", "cursor": "c7", "granted_by": "theorem-ide-host", "operations": [row("run.list")],
    })));
    let err =
        eval_with_input(&other, "theorem refresh", listed_page()?).expect_err("other workspace");
    assert!(format!("{err:?}").contains("other_workspace"), "{err:?}");
    Ok(())
}

#[test]
fn refresh_needs_the_stamped_query_a_pipeline_may_have_dropped() -> Result<(), ShellError> {
    let page = listed_page()?.into_list()?;
    for path in [
        &["query", "epoch"][..],
        &["query", "cursor"],
        &["query"],
        &["ref"],
    ] {
        let h = Arc::new(host(vec![row("run.list")]));
        let err = eval_with_input(&h, "theorem refresh", without(&page[0], path))
            .expect_err(&format!("{path:?}"));
        let message = format!("{err:?}");
        assert!(
            message.contains("incomplete_query") || message.contains("incomplete_ref"),
            "{path:?}: {message}"
        );
        assert!(h.sent().iter().all(|s| s.operation == "capabilities"));
    }
    let h = Arc::new(host(vec![row("run.list")]));
    let err = eval_with_input(
        &h,
        "theorem refresh",
        Value::list(vec![], nu_protocol::Span::test_data()),
    )
    .expect_err("an empty page names no query");
    assert!(format!("{err:?}").contains("empty_page"), "{err:?}");
    Ok(())
}

fn shown(stdout: &str) -> Result<Value, ShellError> {
    let h = Arc::new(host(vec![row("run.subscribe")]).answer(
        "run.subscribe",
        ok(json!({"state": "running", "stdout": stdout, "stderr": ""})),
    ));
    eval(&h, "theorem runs show r1")
}

fn refresh_show(next_stdout: &str, held: &str) -> Result<Value, ShellError> {
    let h = Arc::new(host(vec![row("run.subscribe")]).answer(
        "run.subscribe",
        ok(json!({"state": "running", "stdout": next_stdout, "stderr": ""})),
    ));
    eval_with_input(&h, "theorem refresh", shown(held)?)
}

#[test]
fn output_that_extends_what_was_held_refreshes_and_reports_the_growth() -> Result<(), ShellError> {
    let v = refresh_show("hello world", "hello")?;
    assert_eq!(text(&field(&v, "freshness")), "current");
    assert_eq!(field(&field(&v, "appended"), "stdout").as_int()?, 6);
    let rows = field(&v, "rows").into_list()?;
    assert_eq!(
        text(&field(&rows[0], "stdout")),
        "hello world",
        "the owner's whole answer, never a splice"
    );
    Ok(())
}

#[test]
fn output_that_no_longer_extends_what_was_held_needs_a_reload() -> Result<(), ShellError> {
    let v = refresh_show("goodbye", "hello")?;
    assert_eq!(text(&field(&v, "freshness")), "stale");
    assert_eq!(text(&field(&v, "reason")), "output_rewound");
    assert!(field(&v, "needs_reload").as_bool()?);
    assert!(field(&v, "rows").into_list()?.is_empty());
    Ok(())
}

#[test]
fn output_past_the_resident_bound_is_an_overflow_not_a_partial_tail() -> Result<(), ShellError> {
    let big = "x".repeat(1024 * 1024 + 1);
    let v = refresh_show(&big, "x")?;
    assert_eq!(text(&field(&v, "reason")), "output_overflow");
    assert!(field(&v, "needs_reload").as_bool()?);
    assert!(field(&v, "rows").into_list()?.is_empty());
    Ok(())
}

#[test]
fn a_show_row_without_its_held_output_cannot_vouch_for_continuity() -> Result<(), ShellError> {
    let h = Arc::new(host(vec![row("run.subscribe")]).answer(
        "run.subscribe",
        ok(json!({"state": "running", "stdout": "a", "stderr": ""})),
    ));
    let err = eval_with_input(&h, "theorem refresh", without(&shown("a")?, &["stdout"]))
        .expect_err("no held stdout");
    assert!(format!("{err:?}").contains("incomplete_row"), "{err:?}");
    Ok(())
}
