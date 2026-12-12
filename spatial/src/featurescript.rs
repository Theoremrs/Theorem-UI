// SOURCING: `cadrs_featurescript` (`netrondev/cadrs` at `ac77606c3d56cc7627e1b77b8af6b73ee9eb49ec`,
// MIT License, Copyright (c) 2026 Rouan van der Ende; see `spatial/LICENSE-cadrs.md`): Onshape's
// FeatureScript run on cadrs's B-rep kernel. This module only hands a script its parameters and
// turns the bodies it leaves into meshes the canvas draws.
//
// A part is a script and the parameters it reads. The script is the function Onshape's
// `evalFeatureScript` takes, `function(context is Context, definition) { ... }`; Theorem calls it
// with the parameters as `definition`, so `definition.width` is the Width a person sets.

use std::collections::BTreeMap;
use std::rc::Rc;

use cadrs_featurescript::syntax;
use cadrs_featurescript::value::{Dim, Key, Value};
use cadrs_featurescript::{Error, Interp};
use cadrs_kernel::{Kernel, TessQuality, Tessellation};

use crate::sketch;
use serde::{Deserialize, Serialize};

/// One value a script reads from `definition`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptParameter {
    pub name: String,
    /// `length` (millimetres), `angle` (degrees), `number`, `count` or `boolean`; anything
    /// else is passed as it is.
    #[serde(default)]
    pub kind: String,
    pub value: serde_json::Value,
}

/// A sketch a person drew for the part, by the name the script reads it by.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NamedSketch {
    pub name: String,
    pub sketch: cadrs_sketch::Sketch,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptRequest {
    pub script: String,
    #[serde(default)]
    pub parameters: Vec<ScriptParameter>,
    /// Solved with the parameters and handed to the script as `definition.sketches.<name>`:
    /// a list of curves, each a map with its `kind` (`line`, `circle`, `arc`), an `id`, and
    /// `start`/`end`, `center`/`radius` or `start`/`mid`/`end`, as `skLineSegment`,
    /// `skCircle` and `skArc` take them.
    #[serde(default)]
    pub sketches: Vec<NamedSketch>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptFace {
    /// The face's index in its body's face list.
    pub index: u32,
    pub surface: String,
    /// Exact area, mm².
    pub area: f64,
    /// Area centroid, mm.
    pub center: [f64; 3],
    /// Outward normal of a planar face.
    pub normal: Option<[f64; 3]>,
    /// A point on, and the direction of, the axis of a cylinder, cone, sphere, torus or
    /// surface of revolution.
    pub axis: Option<[[f64; 3]; 2]>,
    /// The radius of a cylinder or sphere (a cone's reference radius, a torus's major one), mm.
    pub radius: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptBody {
    pub positions: Vec<f32>,
    pub normals: Vec<f32>,
    pub indices: Vec<u32>,
    /// For each triangle, the index of the face it lies on.
    pub triangle_faces: Vec<u32>,
    /// Edge polylines as segment pairs, for crease lines.
    pub edges: Vec<f32>,
    pub faces: Vec<ScriptFace>,
    /// mm³.
    pub volume: f64,
    /// mm².
    pub surface_area: f64,
    pub min: [f64; 3],
    pub max: [f64; 3],
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptProblem {
    /// 1-based line in the script, when the interpreter knows it.
    pub line: Option<usize>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptResult {
    pub bodies: Vec<ScriptBody>,
    /// What the script returned, as FeatureScript prints it (empty when nothing).
    pub value: String,
    /// What it printed with `println`.
    pub output: Vec<String>,
    pub problem: Option<ScriptProblem>,
    pub kernel: String,
}

fn parameter_value(p: &ScriptParameter) -> Value {
    let number = p.value.as_f64();
    match (p.kind.as_str(), &p.value) {
        ("length", _) if number.is_some() => Value::Qty(number.unwrap() / 1000.0, Dim::LENGTH),
        ("angle", _) if number.is_some() => {
            Value::Qty(number.unwrap().to_radians(), Dim::ANGLE)
        }
        (_, serde_json::Value::Bool(b)) => Value::Bool(*b),
        (_, serde_json::Value::Number(n)) => Value::Num(n.as_f64().unwrap_or(0.0)),
        (_, serde_json::Value::String(s)) => Value::str(s),
        _ => Value::Undefined,
    }
}

fn key(name: &str) -> Key {
    Key::Str(Rc::from(name))
}

fn point(p: cadrs_sketch::Vec2) -> Value {
    Value::vector(&[p.x / 1000.0, p.y / 1000.0], Dim::LENGTH)
}

/// A drawn sketch's curves, as FeatureScript values.
fn sketch_value(curves: &[sketch::DrawnCurve]) -> Value {
    let items = curves
        .iter()
        .enumerate()
        .map(|(i, c)| {
            let mut m = BTreeMap::new();
            m.insert(key("id"), Value::str(format!("c{i}")));
            match *c {
                sketch::DrawnCurve::Line { start, end } => {
                    m.insert(key("kind"), Value::str("line"));
                    m.insert(key("start"), point(start));
                    m.insert(key("end"), point(end));
                }
                sketch::DrawnCurve::Circle { center, radius } => {
                    m.insert(key("kind"), Value::str("circle"));
                    m.insert(key("center"), point(center));
                    m.insert(key("radius"), Value::Qty(radius / 1000.0, Dim::LENGTH));
                }
                sketch::DrawnCurve::Arc { start, mid, end } => {
                    m.insert(key("kind"), Value::str("arc"));
                    m.insert(key("start"), point(start));
                    m.insert(key("mid"), point(mid));
                    m.insert(key("end"), point(end));
                }
            }
            Value::Map(Rc::new(m), None)
        })
        .collect();
    Value::array(items)
}

fn definition(request: &ScriptRequest) -> Result<Value, String> {
    let mut map: BTreeMap<Key, Value> = request
        .parameters
        .iter()
        .map(|p| (key(&p.name), parameter_value(p)))
        .collect();
    if !request.sketches.is_empty() {
        let mut sketches = BTreeMap::new();
        for named in &request.sketches {
            let solved = sketch::solved(named.sketch.clone(), &request.parameters)
                .map_err(|e| format!("sketch `{}`: {e}", named.name))?;
            sketches.insert(key(&named.name), sketch_value(&sketch::drawn(&solved)));
        }
        map.insert(key("sketches"), Value::Map(Rc::new(sketches), None));
    }
    Ok(Value::Map(Rc::new(map), None))
}

fn problem(error: Error) -> ScriptProblem {
    match error {
        Error::Syntax(e) => ScriptProblem {
            line: Some(e.line),
            message: e.message.to_string(),
        },
        Error::Run(e) => ScriptProblem {
            line: (e.line > 0).then_some(e.line),
            message: e.value.to_string(),
        },
    }
}

fn empty_result() -> ScriptResult {
    ScriptResult {
        bodies: Vec::new(),
        value: String::new(),
        output: Vec::new(),
        problem: None,
        kernel: String::new(),
    }
}

/// Runs the script with its parameters into `result` (its value, output and problem), and
/// hands back the interpreter holding the bodies it left; `None` when it never ran.
fn interpret(request: &ScriptRequest, result: &mut ScriptResult) -> Option<Interp> {
    let parsed = match syntax::parse(&request.script) {
        Ok(parsed) => parsed,
        Err(e) => {
            result.problem = Some(problem(Error::Syntax(e)));
            return None;
        }
    };
    let definition = match definition(request) {
        Ok(d) => d,
        Err(message) => {
            result.problem = Some(ScriptProblem { line: None, message });
            return None;
        }
    };
    let mut interp = Interp::new();
    let ran = interp.load(&parsed).and_then(|loaded| match loaded {
        f @ Value::Function(_) => interp.call(&f, vec![Value::Context, definition], 0),
        other => Ok(other),
    });
    match ran {
        Ok(Value::Undefined) => {}
        Ok(value) => result.value = value.to_string(),
        Err(e) => result.problem = Some(problem(Error::Run(e))),
    }
    result.output = std::mem::take(&mut interp.output);
    Some(interp)
}

/// Meshes `bodies` of `kernel` into `result`, the first one that cannot be drawn its problem
/// when it has none yet.
fn mesh_into<K: Kernel>(kernel: &K, bodies: Vec<cadrs_kernel::BodyId>, result: &mut ScriptResult) {
    result.kernel = format!("cadrs_kernel/{}", kernel.name());
    for body in bodies {
        match mesh_body(kernel, body) {
            Ok(Some(meshed)) => result.bodies.push(meshed),
            Ok(None) => {}
            Err(message) if result.problem.is_none() => {
                result.problem = Some(ScriptProblem {
                    line: None,
                    message: format!("a body could not be drawn: {message}"),
                })
            }
            Err(_) => {}
        }
    }
}

/// Runs the script with its parameters and meshes every body it leaves.
pub fn run_script(request: &ScriptRequest) -> ScriptResult {
    let mut result = empty_result();
    if let Some(interp) = interpret(request, &mut result) {
        let bodies = interp.context.bodies_left();
        mesh_into(&interp.context.kernel, bodies, &mut result);
    }
    result
}

/// Runs the script and writes the bodies it leaves as one STEP file (AP214, millimetres): the
/// part as the CADrs app imports it. A script that stops early still hands over what it built;
/// one that builds nothing is an error.
pub fn script_step(request: &ScriptRequest) -> Result<Vec<u8>, String> {
    let mut result = empty_result();
    let interp = interpret(request, &mut result);
    let problem = result.problem.map(|p| match p.line {
        Some(line) => format!("line {line}: {}", p.message),
        None => p.message,
    });
    let Some(interp) = interp else {
        return Err(problem.unwrap_or_else(|| "the script did not run".into()));
    };
    let bodies = interp.context.bodies_left();
    if bodies.is_empty() {
        return Err(problem.unwrap_or_else(|| "the script leaves no bodies".into()));
    }
    interp.context.kernel.export_step(&bodies).map_err(|e| e.to_string())
}

/// Reads a STEP file (what the CADrs app made of a part) and meshes its bodies as a script's
/// would be.
pub fn read_step(bytes: &[u8]) -> ScriptResult {
    let mut result = empty_result();
    let mut kernel = cadrs_kernel::DefaultKernel::new();
    match kernel.import_step(bytes) {
        Ok(bodies) => mesh_into(&kernel, bodies, &mut result),
        Err(e) => {
            result.problem = Some(ScriptProblem {
                line: None,
                message: format!("the CADrs model could not be read: {e}"),
            })
        }
    }
    result
}

fn mesh_body<K: Kernel>(kernel: &K, body: cadrs_kernel::BodyId) -> Result<Option<ScriptBody>, String> {
    let faces = kernel.faces(body).map_err(|e| e.to_string())?;
    if faces.is_empty() {
        return Ok(None);
    }
    let mass = kernel.mass_properties(body).map_err(|e| e.to_string())?;
    let mut min = [f64::INFINITY; 3];
    let mut max = [f64::NEG_INFINITY; 3];
    for f in &faces {
        for axis in 0..3 {
            min[axis] = min[axis].min(f.center[axis]);
            max[axis] = max[axis].max(f.center[axis]);
        }
    }
    let size = (0..3).map(|a| max[a] - min[a]).fold(1.0_f64, f64::max);
    let mesh = kernel
        .tessellate_quality(
            body,
            Tessellation {
                deflection: (size * 0.004).clamp(0.01, 0.5),
                angle: std::f64::consts::PI / 36.0,
            },
            TessQuality::Fast,
        )
        .map_err(|e| e.to_string())?;

    let mut positions = Vec::with_capacity(mesh.positions.len() * 3);
    min = [f64::INFINITY; 3];
    max = [f64::NEG_INFINITY; 3];
    for p in &mesh.positions {
        for (axis, v) in [p.x, p.y, p.z].into_iter().enumerate() {
            min[axis] = min[axis].min(v);
            max[axis] = max[axis].max(v);
            positions.push(v as f32);
        }
    }
    if mesh.positions.is_empty() {
        return Ok(None);
    }
    let normals = mesh
        .normals
        .iter()
        .flat_map(|n| [n.x as f32, n.y as f32, n.z as f32])
        .collect();
    let index_of: std::collections::HashMap<_, u32> = faces
        .iter()
        .enumerate()
        .map(|(i, f)| (f.id, i as u32))
        .collect();
    let indices = mesh.indices.iter().flat_map(|t| [t[0], t[1], t[2]]).collect();
    let triangle_faces = (0..mesh.indices.len())
        .map(|t| {
            mesh.triangle_faces
                .get(t)
                .and_then(|id| index_of.get(id).copied())
                .unwrap_or(0)
        })
        .collect();
    let mut edges = Vec::new();
    for (_edge, poly) in &mesh.edges {
        for pair in poly.windows(2) {
            for p in pair {
                edges.extend([p.x as f32, p.y as f32, p.z as f32]);
            }
        }
    }
    let faces = faces
        .iter()
        .enumerate()
        .map(|(i, f)| ScriptFace {
            index: i as u32,
            surface: format!("{:?}", f.kind),
            area: f.area,
            center: [f.center.x, f.center.y, f.center.z],
            normal: f.plane.map(|pl| [pl.normal.x, pl.normal.y, pl.normal.z]),
            axis: f.axis.map(|a| {
                [[a.origin.x, a.origin.y, a.origin.z], [a.dir.x, a.dir.y, a.dir.z]]
            }),
            radius: f.radius,
        })
        .collect();
    Ok(Some(ScriptBody {
        positions,
        normals,
        indices,
        triangle_faces,
        edges,
        faces,
        volume: mass.volume,
        surface_area: mass.surface_area,
        min,
        max,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn length(name: &str, mm: f64) -> ScriptParameter {
        ScriptParameter {
            name: name.into(),
            kind: "length".into(),
            value: serde_json::json!(mm),
        }
    }

    const PLATE: &str = r#"function(context is Context, definition) {
        fCuboid(context, makeId("plate"), {
            "corner1" : vector(0, 0, 0) * meter,
            "corner2" : vector(definition.width, definition.depth, definition.height)
        });
    }"#;

    #[test]
    fn a_script_reads_its_parameters_and_leaves_a_meshed_body() {
        let result = run_script(&ScriptRequest {
            script: PLATE.into(),
            parameters: vec![length("width", 40.0), length("depth", 20.0), length("height", 5.0)],
            sketches: Vec::new(),
        });
        assert!(result.problem.is_none(), "{:?}", result.problem);
        assert_eq!(result.bodies.len(), 1);
        let body = &result.bodies[0];
        assert!((body.volume - 4000.0).abs() < 1e-6, "{}", body.volume);
        assert_eq!(body.faces.len(), 6);
        assert!(!body.indices.is_empty());
        assert_eq!(body.indices.len() / 3, body.triangle_faces.len());
        assert!((body.max[0] - 40.0).abs() < 1e-6);
    }

    #[test]
    fn a_hole_through_a_sketched_profile_is_cut() {
        let script = r#"function(context is Context, definition) {
            var sketch = newSketchOnPlane(context, makeId("sketch"), { "sketchPlane" : plane(vector(0, 0, 0) * meter, vector(0, 0, 1)) });
            skCircle(sketch, "outer", { "center" : vector(0, 0) * meter, "radius" : definition.radius });
            skCircle(sketch, "hole", { "center" : vector(0, 0) * meter, "radius" : definition.radius / 2 });
            skSolve(sketch);
            opExtrude(context, makeId("disc"), {
                "entities" : qSketchRegion(makeId("sketch"), true),
                "direction" : vector(0, 0, 1),
                "endBound" : BoundingType.BLIND,
                "endDepth" : definition.thickness
            });
            return evVolume(context, { "entities" : qCreatedBy(makeId("disc"), EntityType.BODY) }) / millimeter ^ 3;
        }"#;
        let result = run_script(&ScriptRequest {
            script: script.into(),
            parameters: vec![length("radius", 10.0), length("thickness", 4.0)],
            sketches: Vec::new(),
        });
        assert!(result.problem.is_none(), "{:?}", result.problem);
        assert_eq!(result.bodies.len(), 1);
        let ring = std::f64::consts::PI * (100.0 - 25.0) * 4.0;
        let mut radii: Vec<f64> = result.bodies[0].faces.iter().filter_map(|f| f.radius).collect();
        radii.sort_by(f64::total_cmp);
        assert_eq!(radii.len(), 2, "{radii:?}");
        assert!((radii[0] - 5.0).abs() < 1e-6 && (radii[1] - 10.0).abs() < 1e-6, "{radii:?}");
        let axis = result.bodies[0].faces.iter().find_map(|f| f.axis).expect("an axis");
        assert!((axis[1][2].abs() - 1.0).abs() < 1e-9, "{axis:?}");
        assert!((result.bodies[0].volume - ring).abs() / ring < 1e-3, "{}", result.bodies[0].volume);
        assert!(!result.value.is_empty());
    }

    #[test]
    fn a_mistake_names_its_line_and_keeps_what_was_built() {
        let script = "function(context is Context, definition) {\n  fCuboid(context, makeId(\"a\"), { \"corner1\" : vector(0, 0, 0) * meter, \"corner2\" : vector(1, 1, 1) * centimeter });\n  undefinedThing(context);\n}";
        let result = run_script(&ScriptRequest {
            script: script.into(),
            parameters: vec![],
            sketches: Vec::new(),
        });
        let problem = result.problem.expect("a problem");
        assert_eq!(problem.line, Some(3), "{}", problem.message);
        assert_eq!(result.bodies.len(), 1);
    }

    #[test]
    fn a_script_goes_to_step_and_back_with_its_volume() {
        let request = ScriptRequest {
            script: PLATE.into(),
            parameters: vec![length("width", 40.0), length("depth", 20.0), length("height", 5.0)],
            sketches: Vec::new(),
        };
        let step = script_step(&request).expect("a STEP file");
        assert!(String::from_utf8_lossy(&step[..64]).contains("ISO-10303-21"));
        let read = read_step(&step);
        assert!(read.problem.is_none(), "{:?}", read.problem);
        assert_eq!(read.bodies.len(), 1);
        assert!((read.bodies[0].volume - 4000.0).abs() < 1e-3, "{}", read.bodies[0].volume);
        assert_eq!(read.bodies[0].faces.len(), 6);
    }

    #[test]
    fn a_script_that_builds_nothing_has_no_step() {
        let error = script_step(&ScriptRequest {
            script: "function(context is Context, definition) {\n}".into(),
            parameters: vec![],
            sketches: Vec::new(),
        })
        .expect_err("no bodies");
        assert!(error.contains("no bodies"), "{error}");
    }

    #[test]
    fn a_syntax_error_names_its_line() {
        let result = run_script(&ScriptRequest {
            script: "function(context is Context, definition) {\n  var x = ;\n}".into(),
            parameters: vec![],
            sketches: Vec::new(),
        });
        assert_eq!(result.problem.expect("a problem").line, Some(2));
        assert!(result.bodies.is_empty());
    }

    #[test]
    fn a_drawn_sketch_is_read_from_definition_and_follows_its_parameter() {
        let drawn = crate::sketch::edit(
            serde_json::from_value(serde_json::json!({
                "ops": [{
                    "type": "add_polyline",
                    "points": [{"x": 0, "y": 0}, {"x": 40, "y": 0}, {"x": 40, "y": 20}, {"x": 0, "y": 20}],
                    "closed": true,
                    "construction": false
                }]
            }))
            .unwrap(),
        );
        let script = r#"function(context is Context, definition) {
  var sketch1 = newSketchOnPlane(context, makeId("sketch1"), { "sketchPlane" : plane(vector(0, 0, 0) * meter, vector(0, 0, 1), vector(1, 0, 0)) });
  for (var c in definition.sketches.sketch1) {
    if (c.kind == "line") skLineSegment(sketch1, c.id, { "start" : c.start, "end" : c.end });
    if (c.kind == "circle") skCircle(sketch1, c.id, { "center" : c.center, "radius" : c.radius });
    if (c.kind == "arc") skArc(sketch1, c.id, { "start" : c.start, "mid" : c.mid, "end" : c.end });
  }
  skSolve(sketch1);
  opExtrude(context, makeId("extrude1"), { "entities" : qSketchRegion(makeId("sketch1")), "direction" : vector(0, 0, 1), "endDepth" : definition.depth });
}"#;
        let result = run_script(&ScriptRequest {
            script: script.into(),
            parameters: vec![length("depth", 10.0)],
            sketches: vec![NamedSketch { name: "sketch1".into(), sketch: drawn.sketch }],
        });
        assert!(result.problem.is_none(), "{:?}", result.problem);
        assert_eq!(result.bodies.len(), 1);
        assert!((result.bodies[0].volume - 8000.0).abs() < 1e-6);
    }
}
