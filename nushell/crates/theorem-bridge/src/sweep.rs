//! A bounded sweep as the bridge sends it: a plan checked and pinned, never run.
//!
//! The bridge only prepares the request. Every iteration carries the pinned identity (definition,
//! source, dependency, input and its own parameters) and a digest of that identity in the shared
//! canonical form. Concurrency, output and time bounds are declared in the request and enforced by
//! the owner that admits it; nothing here schedules, loops over or starts an iteration. The
//! owner's answer, not this module, supplies each iteration's authoritative run reference.

use crate::exact::{Exact, IntegerText};

/// The schema word of the request body. Proposed here; no owner registers it yet.
pub const REQUEST_SCHEMA: &str = "theorem.simulation-sweep-request/0";

/// The most iterations one plan may declare. A bound on the request, not on the owner's own limits.
pub const MAX_ITERATIONS: usize = 1000;

const PINS: [&str; 4] = ["definition", "source", "dependency", "input"];
const PLAN_KEYS: [&str; 8] = [
    "definition",
    "source",
    "dependency",
    "input",
    "parameters",
    "bounds",
    "effects",
    "random_stream",
];
const BOUND_KEYS: [&str; 3] = ["concurrency", "output_bytes", "time_ms"];

/// Why a plan cannot be sent. The code is stable; the reason is for a person.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlanError {
    /// The stable word.
    pub code: &'static str,
    /// What to fix.
    pub reason: String,
}

impl PlanError {
    fn new(code: &'static str, reason: impl Into<String>) -> Self {
        Self {
            code,
            reason: reason.into(),
        }
    }
}

impl std::fmt::Display for PlanError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.reason)
    }
}

impl std::error::Error for PlanError {}

/// One iteration as sent, with the digest of its pinned identity.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Iteration {
    /// Its position in the plan, as decimal text.
    pub index: String,
    /// `sha256:` digest of its pinned identity.
    pub digest: String,
}

/// A request ready to send once.
#[derive(Debug, Clone, PartialEq)]
pub struct Prepared {
    /// The body to send, including `request_digest`.
    pub body: serde_json::Value,
    /// `sha256:` digest of the body without `request_digest`. The same plan always has the same
    /// digest, so an idempotency key can be bound to it.
    pub request_digest: String,
    /// The iterations in order, for checking the owner's answer against.
    pub iterations: Vec<Iteration>,
}

/// Checks `plan` and builds the request for the owner.
///
/// `rerun_of` names an earlier sweep when this is a deliberate new execution of it.
///
/// # Errors
///
/// A [`PlanError`] when a pin, a bound or the effect declaration is missing or malformed, a field
/// is unknown, or a value has no canonical form (a float, an integer beyond JavaScript's exact
/// range, a reserved key).
pub fn prepare(plan: &Exact, rerun_of: Option<&str>) -> Result<Prepared, PlanError> {
    let Exact::Record(fields) = plan else {
        return Err(PlanError::new(
            "invalid_plan",
            "a sweep plan is a record of pins, parameters, bounds and effects",
        ));
    };
    if let Some((unknown, _)) = fields
        .iter()
        .find(|(k, _)| !PLAN_KEYS.contains(&k.as_str()))
    {
        return Err(PlanError::new(
            "invalid_plan",
            format!("`{unknown}` is not a plan field; fields are never silently dropped"),
        ));
    }
    let mut pins = Vec::new();
    for key in PINS {
        match plan.field(key) {
            Some(value) if is_pinned(value) => pins.push((key.to_owned(), value.clone())),
            _ => {
                return Err(PlanError::new(
                    "unpinned_identity",
                    format!("`{key}` must be given and non-empty: every iteration pins it"),
                ));
            }
        }
    }
    let Some(Exact::List(parameters)) = plan.field("parameters") else {
        return Err(PlanError::new(
            "invalid_plan",
            "`parameters` is a list with one record per iteration",
        ));
    };
    if parameters.is_empty() || parameters.len() > MAX_ITERATIONS {
        return Err(PlanError::new(
            "unbounded_sweep",
            format!(
                "a sweep has 1 to {MAX_ITERATIONS} iterations, this plan has {}",
                parameters.len()
            ),
        ));
    }
    if parameters.iter().any(|p| !matches!(p, Exact::Record(_))) {
        return Err(PlanError::new(
            "invalid_plan",
            "each iteration's parameters are a record",
        ));
    }
    let bounds = bounds(plan.field("bounds"))?;
    let Some(Exact::List(effects)) = plan.field("effects") else {
        return Err(PlanError::new(
            "effects_undeclared",
            "`effects` must be given, as an empty list when the sweep has no external effects",
        ));
    };
    if effects.iter().any(|e| e.as_str().is_none_or(str::is_empty)) {
        return Err(PlanError::new(
            "invalid_plan",
            "each declared effect is a non-empty word",
        ));
    }
    let mut common = pins;
    if let Some(stream) = plan.field("random_stream") {
        common.push(("random_stream".to_owned(), stream.clone()));
    }
    let (iterations, listed) = iterations(&common, parameters)?;
    let mut body = vec![
        (
            "schema".to_owned(),
            Exact::String(REQUEST_SCHEMA.to_owned()),
        ),
        ("bounds".to_owned(), bounds),
        ("effects".to_owned(), Exact::List(effects.clone())),
        ("execution".to_owned(), Exact::String("new".to_owned())),
        ("iterations".to_owned(), Exact::List(listed)),
    ];
    if let Some(earlier) = rerun_of {
        body.push(("rerun_of".to_owned(), Exact::String(earlier.to_owned())));
    }
    let request_digest = Exact::Record(body.clone()).digest().map_err(canonical)?;
    body.push((
        "request_digest".to_owned(),
        Exact::String(request_digest.clone()),
    ));
    let body = Exact::Record(body).to_json().map_err(canonical)?;
    Ok(Prepared {
        body,
        request_digest,
        iterations,
    })
}

fn iterations(
    common: &[(String, Exact)],
    parameters: &[Exact],
) -> Result<(Vec<Iteration>, Vec<Exact>), PlanError> {
    let mut digests = Vec::with_capacity(parameters.len());
    let mut listed = Vec::with_capacity(parameters.len());
    for (i, parameters) in parameters.iter().enumerate() {
        let mut identity = common.to_vec();
        identity.push(("parameters".to_owned(), parameters.clone()));
        let identity = Exact::Record(identity);
        let digest = identity.digest().map_err(canonical)?;
        let index = i.to_string();
        listed.push(Exact::Record(vec![
            ("index".to_owned(), Exact::String(index.clone())),
            ("digest".to_owned(), Exact::String(digest.clone())),
            ("identity".to_owned(), identity),
        ]));
        digests.push(Iteration { index, digest });
    }
    Ok((digests, listed))
}

fn is_pinned(value: &Exact) -> bool {
    match value {
        Exact::Nothing => false,
        Exact::String(s) => !s.is_empty(),
        Exact::List(items) => !items.is_empty(),
        Exact::Record(fields) => !fields.is_empty(),
        Exact::Bool(_) | Exact::Int(_) | Exact::Float(_) | Exact::Bytes(_) => true,
    }
}

/// The declared bounds as `IntegerText`, each at least one.
fn bounds(given: Option<&Exact>) -> Result<Exact, PlanError> {
    let Some(Exact::Record(fields)) = given else {
        return Err(PlanError::new(
            "unbounded_sweep",
            "`bounds` must give concurrency, output_bytes and time_ms",
        ));
    };
    if let Some((unknown, _)) = fields
        .iter()
        .find(|(k, _)| !BOUND_KEYS.contains(&k.as_str()))
    {
        return Err(PlanError::new(
            "invalid_plan",
            format!("`{unknown}` is not a declared bound"),
        ));
    }
    let mut out = Vec::new();
    for key in BOUND_KEYS {
        let text = match given.and_then(|g| g.field(key)) {
            Some(Exact::Int(n)) if *n >= 1 => n.to_string(),
            Some(Exact::String(s)) if s.parse::<IntegerText>().is_ok_and(|t| t.as_str() != "0") => {
                s.clone()
            }
            _ => {
                return Err(PlanError::new(
                    "unbounded_sweep",
                    format!("bound `{key}` must be a positive integer"),
                ));
            }
        };
        out.push((key.to_owned(), Exact::String(text)));
    }
    Ok(Exact::Record(out))
}

fn canonical(e: crate::exact::InexactError) -> PlanError {
    PlanError::new(
        "no_canonical_form",
        format!("{e}; identity is digested in canonical form, so nothing is rounded to fit"),
    )
}

/// What the owner returned for one iteration.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Referenced {
    /// The iteration's index, as the owner echoed it.
    pub index: String,
    /// The digest the owner holds for it.
    pub digest: String,
    /// The owner's run handle.
    pub run: String,
}

/// Reads the owner's per-iteration answer against what was sent.
///
/// # Errors
///
/// A reason when the owner's answer cannot vouch for every iteration: a different count, an index
/// or digest that is not the one sent, or a missing run handle. The bridge never fills a gap.
pub fn reference(sent: &[Iteration], answer: &Exact) -> Result<Vec<Referenced>, String> {
    let Some(Exact::List(items)) = answer.field("iterations") else {
        return Err("the owner's answer lists no iterations".into());
    };
    if items.len() != sent.len() {
        return Err(format!(
            "the owner answered for {} of {} iterations",
            items.len(),
            sent.len()
        ));
    }
    sent.iter()
        .zip(items)
        .map(|(sent, item)| {
            let text = |key: &str| item.field(key).and_then(Exact::as_str).unwrap_or_default();
            let run = item
                .field("run")
                .and_then(|r| r.field("handle"))
                .and_then(Exact::as_str)
                .unwrap_or_default();
            if text("index") != sent.index || text("digest") != sent.digest {
                return Err(format!(
                    "the owner's iteration {} is not the one sent",
                    sent.index
                ));
            }
            if run.is_empty() {
                return Err(format!(
                    "the owner gave iteration {} no run reference",
                    sent.index
                ));
            }
            Ok(Referenced {
                index: sent.index.clone(),
                digest: sent.digest.clone(),
                run: run.to_owned(),
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn plan(value: &serde_json::Value) -> Exact {
        Exact::from_json(value).expect("exact")
    }

    fn good() -> serde_json::Value {
        json!({
            "definition": {"id": "exp-1", "revision": "r4"},
            "source": {"build": "b9"},
            "dependency": {"lock": "sha256:aa"},
            "input": {"dataset": "d1"},
            "parameters": [{"lr": "1"}, {"lr": "2"}],
            "bounds": {"concurrency": 2, "output_bytes": "1048576", "time_ms": 60000},
            "effects": [],
        })
    }

    #[test]
    fn every_iteration_carries_its_pinned_identity_and_a_canonical_digest() {
        let prepared = prepare(&plan(&good()), None).expect("a good plan");
        assert_eq!(prepared.iterations.len(), 2);
        let first = &prepared.body["iterations"][0];
        for pin in ["definition", "source", "dependency", "input", "parameters"] {
            assert!(first["identity"].get(pin).is_some(), "{pin}");
        }
        let identity = Exact::from_json(&first["identity"]).expect("exact");
        assert_eq!(first["digest"], identity.digest().expect("digest"));
        assert_ne!(prepared.iterations[0].digest, prepared.iterations[1].digest);
        assert_eq!(prepared.body["bounds"]["concurrency"], "2", "IntegerText");
    }

    #[test]
    fn one_plan_has_one_digest_whatever_the_field_order() {
        let a = prepare(&plan(&good()), None).expect("a");
        let mut shuffled = good();
        let map = shuffled.as_object_mut().expect("object");
        let bounds = map.remove("bounds").expect("bounds");
        map.insert("bounds".into(), bounds);
        let b = prepare(&plan(&shuffled), None).expect("b");
        assert_eq!(a.request_digest, b.request_digest);
        let mut changed = good();
        changed["parameters"][1]["lr"] = json!("3");
        let c = prepare(&plan(&changed), None).expect("c");
        assert_ne!(a.request_digest, c.request_digest);
    }

    #[test]
    fn a_plan_missing_a_pin_a_bound_or_an_effect_declaration_is_refused() {
        for (key, code) in [
            ("source", "unpinned_identity"),
            ("dependency", "unpinned_identity"),
            ("bounds", "unbounded_sweep"),
            ("effects", "effects_undeclared"),
            ("parameters", "invalid_plan"),
        ] {
            let mut p = good();
            p.as_object_mut().expect("object").remove(key);
            assert_eq!(prepare(&plan(&p), None).expect_err(key).code, code, "{key}");
        }
        let mut zero = good();
        zero["bounds"]["time_ms"] = json!(0);
        assert_eq!(
            prepare(&plan(&zero), None).expect_err("zero").code,
            "unbounded_sweep"
        );
        let mut many = good();
        many["parameters"] = json!(vec![json!({}); MAX_ITERATIONS + 1]);
        assert_eq!(
            prepare(&plan(&many), None).expect_err("many").code,
            "unbounded_sweep"
        );
        let mut extra = good();
        extra["retries"] = json!(3);
        assert_eq!(
            prepare(&plan(&extra), None).expect_err("extra").code,
            "invalid_plan"
        );
    }

    #[test]
    fn a_float_parameter_has_no_identity_to_digest() {
        let mut p = good();
        p["parameters"][0]["lr"] = json!(0.5);
        assert_eq!(
            prepare(&plan(&p), None).expect_err("float").code,
            "no_canonical_form"
        );
    }

    #[test]
    fn the_owners_answer_must_vouch_for_every_iteration() {
        let sent = prepare(&plan(&good()), None).expect("plan").iterations;
        let answer = |runs: [&str; 2], digest1: &str| {
            plan(&json!({"handle": "s1", "iterations": [
                {"index": "0", "digest": sent[0].digest, "run": {"handle": runs[0]}},
                {"index": "1", "digest": digest1, "run": {"handle": runs[1]}},
            ]}))
        };
        let ok = reference(&sent, &answer(["r1", "r2"], &sent[1].digest)).expect("vouched");
        assert_eq!(ok[1].run, "r2");
        assert!(reference(&sent, &answer(["r1", ""], &sent[1].digest)).is_err());
        assert!(reference(&sent, &answer(["r1", "r2"], "sha256:other")).is_err());
        assert!(reference(&sent, &plan(&json!({"handle": "s1"}))).is_err());
    }
}
