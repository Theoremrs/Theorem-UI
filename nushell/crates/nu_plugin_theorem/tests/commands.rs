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
    let err = eval(&h, "theorem ide diagnostics doc1 0x[ff]").expect_err("binary has no schema");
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
