//! What a new feature starts as, and what each of a feature's parameters takes, so that the
//! dossier can make and edit any feature CADrs has without a form written for each.
//!
//! A feature's parameters are its JSON (`serde_json` of its [`FeatureKind`]); numbers, switches
//! and text show as they are. What the JSON alone does not say is asked of CADrs's own types,
//! by reading a changed copy back as CADrs reads a document:
//!
//! - a choice (an enum's variant) is given a name no variant has, and serde's refusal lists the
//!   variants there are ("unknown variant …, expected one of …");
//! - a list, or an empty option, is offered a face, an edge and a part of the solid, and keeps
//!   the ones that read back: that is what a person picks for it.

use cadrs_core::document::FeatureKind;
use serde::Serialize;
use serde_json::{Map, Value};

use crate::Step;

/// A new feature of the [`FeatureKind`] variant `kind`, with CADrs's defaults.
pub fn template(kind: &str) -> Result<FeatureKind, String> {
    macro_rules! defaults {
        ($($variant:ident),* $(,)?) => {
            match kind {
                $(stringify!($variant) => Ok(FeatureKind::$variant(Default::default())),)*
                other => Err(format!("a {other} cannot be added from the dossier")),
            }
        };
    }
    defaults!(
        Extrude, Boolean, Revolve, Fillet, Chamfer, Shell, Hole, Plane, Sweep, Loft, Split,
        Pattern, Mirror, Draft, Transform, Thicken, Helix, Thread, Rib, Gear, Dome, Wrap,
    )
}

/// The [`FeatureKind`] variants [`template`] makes, in the order the dossier offers them.
pub const ADDABLE: &[&str] = &[
    "Extrude", "Revolve", "Sweep", "Loft", "Fillet", "Chamfer", "Shell", "Draft", "Hole",
    "Pattern", "Mirror", "Boolean", "Split", "Transform", "Plane", "Thicken", "Helix", "Thread",
    "Rib", "Gear", "Dome", "Wrap",
];

/// `[{ kind, label }]`: the features the dossier can add.
pub fn addable_json() -> Result<String, String> {
    let list: Vec<Value> = ADDABLE
        .iter()
        .map(|kind| {
            let label = template(kind)
                .map(|k| cadrs_core::feature_list::type_label(&k))
                .unwrap_or_default();
            serde_json::json!({ "kind": kind, "label": label })
        })
        .collect();
    serde_json::to_string(&list).map_err(|e| e.to_string())
}

/// Something a person can pick on the solid, as a feature's JSON holds it.
#[derive(Debug, Clone)]
pub struct Pickable {
    /// "face", "edge", "part".
    pub what: &'static str,
    /// The variant wrapping it in the feature (`{"Edge": …}`), if any.
    pub wrap: Option<&'static str>,
    pub sample: Value,
}

/// What can be picked on the solid now, as samples to offer a parameter: from one face, edge
/// and part of a rebuilt part (their names as CADrs serialized them).
pub fn pickables(part: &Value, face: &Value, edge: &Value) -> Vec<Pickable> {
    let seed = serde_json::json!([0.0, 0.0, 0.0]);
    let face_ref = serde_json::json!({ "part": part, "face": face, "seed": seed });
    let edge_ref = serde_json::json!({ "part": part, "edge": edge, "seed": seed });
    vec![
        Pickable { what: "face", wrap: None, sample: face_ref.clone() },
        Pickable { what: "edge", wrap: None, sample: edge_ref.clone() },
        Pickable { what: "face", wrap: Some("Face"), sample: serde_json::json!({ "Face": face_ref }) },
        Pickable { what: "edge", wrap: Some("Edge"), sample: serde_json::json!({ "Edge": edge_ref }) },
        Pickable { what: "part", wrap: None, sample: part.clone() },
    ]
}

/// What a parameter at `path` takes, beyond what its JSON shows.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Hint {
    /// One of an enum's variants: `current` is the one it is.
    Choice { path: Vec<Step>, current: String, options: Vec<String> },
    /// Picked on the solid: a list of them, or one (`single`).
    Pick { path: Vec<Step>, single: bool, takes: Vec<Take> },
}

#[derive(Debug, Clone, Serialize)]
pub struct Take {
    pub what: &'static str,
    pub wrap: Option<&'static str>,
}

const PROBE: &str = "\u{1}probe";

/// The variants serde's refusal of [`PROBE`] lists, if it refused it as a variant.
fn variants_in(message: &str) -> Option<Vec<String>> {
    let at = message.find(&format!("unknown variant `{PROBE}`"))?;
    let rest = &message[at + PROBE.len() + 18..];
    let list = &rest[rest.find("expected")?..];
    let mut out = Vec::new();
    let mut parts = list.split('`');
    parts.next();
    while let Some(name) = parts.next() {
        out.push(name.to_string());
        match parts.next() {
            Some(sep) if sep.starts_with(", ") || sep.starts_with(" or ") => {}
            _ => break,
        }
    }
    Some(out)
}

fn at<'a>(root: &'a mut Value, path: &[Step]) -> Option<&'a mut Value> {
    let mut here = root;
    for step in path {
        here = match step {
            Step::Field(k) => here.get_mut(k.as_str())?,
            Step::Index(i) => here.get_mut(*i)?,
        };
    }
    Some(here)
}

/// Whether the feature reads back with the value at `path` (in its parameters) changed.
fn reads(kind: &str, params: &Value, path: &[Step], change: impl FnOnce(&mut Value)) -> Result<(), String> {
    let mut whole = Value::Object(Map::from_iter([(kind.to_string(), params.clone())]));
    let mut inner = vec![Step::Field(kind.to_string())];
    inner.extend_from_slice(path);
    let Some(slot) = at(&mut whole, &inner) else {
        return Err("no such parameter".into());
    };
    change(slot);
    serde_json::from_value::<FeatureKind>(whole).map(|_| ()).map_err(|e| e.to_string())
}

fn is_ref(value: &Value) -> bool {
    value.get("part").is_some()
        && (value.get("face").is_some() || value.get("edge").is_some())
        && value.get("seed").is_some()
}

/// What each parameter of a feature of `kind` with `params` takes, beyond its JSON.
pub fn hints(kind: &str, params: &Value, picks: &[Pickable]) -> Vec<Hint> {
    let mut out = Vec::new();
    walk(kind, params, params, &mut Vec::new(), picks, &mut out);
    out
}

fn takes_of(kind: &str, params: &Value, path: &[Step], picks: &[Pickable], list: bool) -> Vec<Take> {
    picks
        .iter()
        .filter(|p| {
            let sample = p.sample.clone();
            reads(kind, params, path, |slot| {
                *slot = if list { Value::Array(vec![sample]) } else { sample };
            })
            .is_ok()
        })
        .map(|p| Take { what: p.what, wrap: p.wrap })
        .collect()
}

fn walk(
    kind: &str,
    params: &Value,
    here: &Value,
    path: &mut Vec<Step>,
    picks: &[Pickable],
    out: &mut Vec<Hint>,
) {
    match here {
        Value::String(current) => {
            if let Err(e) = reads(kind, params, path, |slot| *slot = Value::String(PROBE.into())) {
                if let Some(options) = variants_in(&e) {
                    out.push(Hint::Choice { path: path.clone(), current: current.clone(), options });
                }
            }
        }
        Value::Null => {
            let takes = takes_of(kind, params, path, picks, false);
            if !takes.is_empty() {
                out.push(Hint::Pick { path: path.clone(), single: true, takes });
            }
        }
        Value::Array(items) => {
            let takes = takes_of(kind, params, path, picks, true);
            if !takes.is_empty() {
                out.push(Hint::Pick { path: path.clone(), single: false, takes });
                return;
            }
            for (i, item) in items.iter().enumerate() {
                path.push(Step::Index(i));
                walk(kind, params, item, path, picks, out);
                path.pop();
            }
        }
        Value::Object(map) => {
            if is_ref(here) {
                let takes = takes_of(kind, params, path, picks, false);
                out.push(Hint::Pick { path: path.clone(), single: true, takes });
                return;
            }
            // An enum's data variant, `{"Variant": …}`: its choices, then what it holds.
            if map.len() == 1 {
                let (name, inner) = map.iter().next().expect("one entry");
                if name.chars().next().is_some_and(char::is_uppercase) {
                    let probe = Value::Object(Map::from_iter([(PROBE.to_string(), Value::Null)]));
                    if let Err(e) = reads(kind, params, path, |slot| *slot = probe) {
                        if let Some(options) = variants_in(&e) {
                            out.push(Hint::Choice { path: path.clone(), current: name.clone(), options });
                        }
                    }
                    path.push(Step::Field(name.clone()));
                    walk(kind, params, inner, path, picks, out);
                    path.pop();
                    return;
                }
            }
            for (key, value) in map {
                path.push(Step::Field(key.clone()));
                walk(kind, params, value, path, picks, out);
                path.pop();
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serdes_refusal_lists_the_variants() {
        let one = format!("unknown variant `{PROBE}`, expected one of `Blind`, `UpTo`, `Through` at line 1");
        assert_eq!(variants_in(&one).unwrap(), ["Blind", "UpTo", "Through"]);
        let two = format!("unknown variant `{PROBE}`, expected `Edge` or `Face`");
        assert_eq!(variants_in(&two).unwrap(), ["Edge", "Face"]);
        assert!(variants_in("missing field `part`").is_none());
    }

    #[test]
    fn a_fillets_choices_are_found() {
        let kind = template("Fillet").unwrap();
        let value = serde_json::to_value(&kind).unwrap();
        let found = hints("Fillet", &value["Fillet"], &[]);
        assert!(
            found.iter().any(|h| matches!(h, Hint::Choice { options, .. } if options.len() > 1)),
            "{found:?}"
        );
    }
}
