//! A rebuilt Part Studio as the canvas draws and picks it: each part's display mesh with the
//! persistent name of every face and edge (CADrs's own `Solid`), in the shape the canvas reads
//! a FeatureScript part's bodies (spatial/src/featurescript.rs `ScriptBody`), and the features
//! with how each built.

use cadrs_core::document::{Element, FeatureKind};
use cadrs_core::rebuild::Build;
use serde::Serialize;
use serde_json::Value;

/// A face of a part, as the canvas's `PartFace` reads it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioFace {
    pub index: u32,
    pub surface: String,
    pub area: f64,
    pub center: [f64; 3],
    pub normal: Option<[f64; 3]>,
    pub axis: Option<[[f64; 3]; 2]>,
    pub radius: Option<f64>,
    /// CADrs's `FaceName`, as JSON text: its 64-bit numbers would round as JavaScript numbers.
    pub name: String,
    pub describe: String,
}

/// An edge of a part: its `EdgeName` (JSON text) and its polyline.
#[derive(Debug, Clone, Serialize)]
pub struct StudioEdge {
    pub name: String,
    pub points: Vec<f32>,
}

/// A part, as the canvas's `PartBody` reads it, with what a reference to it needs.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioBody {
    pub positions: Vec<f32>,
    pub normals: Vec<f32>,
    pub indices: Vec<u32>,
    pub triangle_faces: Vec<u32>,
    /// Every edge's segments, end to end, for drawing.
    pub edges: Vec<f32>,
    pub faces: Vec<StudioFace>,
    pub aliases: Vec<[String; 2]>,
    pub volume: f64,
    pub surface_area: f64,
    pub min: [f64; 3],
    pub max: [f64; 3],
    /// CADrs's `PartId`, as JSON text.
    pub part: String,
    pub part_name: String,
    /// Every edge by name, for picking.
    pub edge_list: Vec<StudioEdge>,
}

/// A number of a feature as CADrs's dialogs show it (`cadrs_core::variables::slots`): its
/// label, the text it was typed as, and its value (mm, degrees or a count).
#[derive(Debug, Clone, Serialize)]
pub struct StudioNumber {
    pub label: &'static str,
    pub expr: String,
    pub value: f64,
    /// "length", "angle" or "count".
    pub quantity: &'static str,
}

pub(crate) fn quantity_name(q: cadrs_sketch::units::Quantity) -> &'static str {
    use cadrs_sketch::units::Quantity;
    match q {
        Quantity::Length => "length",
        Quantity::Angle => "angle",
        Quantity::Count => "count",
    }
}

/// A feature's numbers, as CADrs visits them.
pub(crate) fn numbers_of(kind: &FeatureKind) -> Vec<StudioNumber> {
    let mut kind = kind.clone();
    let mut out = Vec::new();
    cadrs_core::variables::slots(&mut kind, &mut |slot| {
        out.push(StudioNumber {
            label: slot.label,
            expr: slot.expr.clone(),
            value: *slot.value,
            quantity: quantity_name(slot.quantity),
        })
    });
    out
}

/// A feature of the Part Studio, as the dossier lists and edits it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioFeature {
    pub id: String,
    pub name: String,
    /// What CADrs calls its type ("Fillet", "Linear pattern").
    pub label: String,
    /// The [`FeatureKind`] variant ("Fillet", "Pattern").
    pub kind: String,
    /// Its parameters, as CADrs serializes them.
    pub params: Value,
    pub error: Option<String>,
    pub warning: Option<String>,
    pub suppressed: bool,
    /// Below the rollback bar: in the list, not built.
    pub rolled_back: bool,
    /// What its parameters take beyond their JSON: choices, and what is picked on the solid.
    pub hints: Vec<crate::Hint>,
    /// Its numbers, as CADrs's dialog for it shows them.
    pub numbers: Vec<StudioNumber>,
}

#[derive(Debug, Clone, Serialize)]
pub struct StudioProblem {
    pub line: Option<u32>,
    pub message: String,
}

/// The Part Studio rebuilt, in the shape of the canvas's `PartRun`, with its features.
#[derive(Debug, Clone, Serialize)]
pub struct StudioRun {
    pub bodies: Vec<StudioBody>,
    pub value: String,
    pub output: Vec<String>,
    pub problem: Option<StudioProblem>,
    pub kernel: String,
    pub features: Vec<StudioFeature>,
}

fn json(value: &impl Serialize) -> String {
    serde_json::to_string(value).unwrap_or_default()
}

fn variant(kind: &FeatureKind) -> (String, Value) {
    match serde_json::to_value(kind) {
        Ok(Value::Object(map)) => map
            .into_iter()
            .next()
            .unwrap_or((String::new(), Value::Null)),
        Ok(Value::String(name)) => (name, Value::Null),
        _ => (String::new(), Value::Null),
    }
}

fn cross(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

fn unit(a: [f64; 3]) -> [f64; 3] {
    let l = (a[0] * a[0] + a[1] * a[1] + a[2] * a[2]).sqrt();
    if l > 0.0 { [a[0] / l, a[1] / l, a[2] / l] } else { a }
}

fn body_of(part: &cadrs_core::parts::Part) -> Option<StudioBody> {
    let solid = &*part.solid;
    if solid.indices.is_empty() {
        return None;
    }
    let mut min = [f64::INFINITY; 3];
    let mut max = [f64::NEG_INFINITY; 3];
    let mut positions = Vec::with_capacity(solid.positions.len() * 3);
    for p in &solid.positions {
        for axis in 0..3 {
            min[axis] = min[axis].min(p[axis]);
            max[axis] = max[axis].max(p[axis]);
            positions.push(p[axis] as f32);
        }
    }
    let normals = solid.normals.iter().flat_map(|n| n.map(|v| v as f32)).collect();
    let mut triangle_faces = vec![0u32; solid.indices.len() / 3];
    for (i, face) in solid.faces.iter().enumerate() {
        for t in face.first_triangle..face.first_triangle + face.triangle_count {
            if let Some(slot) = triangle_faces.get_mut(t) {
                *slot = i as u32;
            }
        }
    }
    let mut edges = Vec::new();
    let mut edge_list = Vec::new();
    for edge in solid.edges.iter().filter(|e| !e.smooth) {
        for pair in edge.points.windows(2) {
            for p in pair {
                edges.extend(p.map(|v| v as f32));
            }
        }
        edge_list.push(StudioEdge {
            name: json(&edge.name),
            points: edge.points.iter().flat_map(|p| p.map(|v| v as f32)).collect(),
        });
    }
    let faces = solid
        .faces
        .iter()
        .enumerate()
        .map(|(i, f)| {
            let center = f.center.unwrap_or_else(|| {
                // A prism's face: the middle of its first loop.
                let pts = f.loops.first().map(Vec::as_slice).unwrap_or_default();
                let n = pts.len().max(1) as f64;
                pts.iter().fold([0.0; 3], |a, p| [a[0] + p[0] / n, a[1] + p[1] / n, a[2] + p[2] / n])
            });
            StudioFace {
                index: i as u32,
                surface: f.kind.map(|k| format!("{k:?}")).unwrap_or_else(|| {
                    if f.plane.is_some() { "Plane".into() } else { "Other".into() }
                }),
                area: f.area.unwrap_or_default(),
                center,
                normal: f.plane.map(|pl| unit(cross(pl.u, pl.v))),
                axis: f.axis.map(|(o, d)| [o, d]),
                radius: f.radius,
                name: json(&f.name),
                describe: part.name.clone(),
            }
        })
        .collect();
    let aliases = solid
        .face_aliases
        .iter()
        .map(|a| [json(&a.name), json(&a.face)])
        .collect();
    let (volume, surface_area) = part
        .mass
        .as_ref()
        .map(|m| (m.volume, m.surface_area))
        .unwrap_or((solid.volume(), 0.0));
    Some(StudioBody {
        positions,
        normals,
        indices: solid.indices.clone(),
        triangle_faces,
        edges,
        faces,
        aliases,
        volume,
        surface_area,
        min,
        max,
        part: json(&part.id),
        part_name: part.name.clone(),
        edge_list,
    })
}

/// What the canvas is given of a rebuild of `studio`.
pub fn run_of(studio: &Element, build: &Build) -> StudioRun {
    // A face, an edge and a part to offer the features' parameters, from the first part.
    let picks = build
        .parts
        .first()
        .and_then(|p| {
            let part = serde_json::to_value(p.id).ok()?;
            let face = serde_json::to_value(p.solid.faces.first()?.name).ok()?;
            let edge = serde_json::to_value(p.solid.edges.first()?.name).ok()?;
            Some(crate::formats::pickables(&part, &face, &edge))
        })
        .unwrap_or_default();
    let bar = studio.rollback_index();
    let suppressed = studio.suppressed();
    let message = |list: &[(cadrs_core::ids::FeatureId, String)], id| {
        list.iter().find(|(f, _)| *f == id).map(|(_, m)| m.clone())
    };
    let features = studio
        .features()
        .iter()
        .enumerate()
        .map(|(i, f)| {
            let (kind, params) = variant(&f.kind);
            let hints = crate::hints(&kind, &params, &picks);
            StudioFeature {
                id: f.id.0.to_string(),
                name: f.name.clone(),
                label: cadrs_core::feature_list::type_label(&f.kind).to_string(),
                kind,
                params,
                error: message(&build.errors, f.id),
                warning: message(&build.warnings, f.id),
                suppressed: suppressed.contains(&f.id),
                rolled_back: i >= bar,
                hints,
                numbers: numbers_of(&f.kind),
            }
        })
        .collect();
    let bodies: Vec<StudioBody> = build.parts.iter().filter_map(body_of).collect();
    let problem = if bodies.is_empty() {
        build.errors.first().map(|(_, m)| StudioProblem { line: None, message: m.clone() })
    } else {
        None
    };
    StudioRun {
        bodies,
        value: String::new(),
        output: Vec::new(),
        problem,
        kernel: "cadrs_core".into(),
        features,
    }
}
