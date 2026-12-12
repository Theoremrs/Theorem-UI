// SOURCING: `cadrs_sketch` (`netrondev/cadrs` at `ac77606c3d56cc7627e1b77b8af6b73ee9eb49ec`, MIT
// License; see `spatial/LICENSE-cadrs.md`): its sketch model, its edits (`SketchOp`, which it
// serializes as data so an assistant can make any edit the engine makes), its constraint solver
// and drag, its inference, the Dimension tool's proposals and its dimension layouts. This module
// is the session the canvas talks to: an edit goes in, the solved sketch and what to draw come
// out. It also turns a sketch into the curves a FeatureScript part draws from.
//
// A part's drawn sketch is stored with the part, beside its script. A dimension may be typed as
// a formula of the part's parameters (`#width / 2`, cadrs's own variable syntax), so the
// parameter drives the sketch: every run solves it again with the parameters it is given.

use std::collections::HashSet;

use cadrs_sketch::dimension::{self, LayoutStyle};
use cadrs_sketch::infer::{self, ToolContext};
use cadrs_sketch::solve::{self, Drag, Status};
use cadrs_sketch::units::{Quantity, Units, VarValue, Variables};
use cadrs_sketch::{
    ConstraintOf, CurveId, CurveKind, CurveRef, DimensionId, PointId, PointRef, Sketch,
    SketchEntity, SketchOp, Vec2,
};
use serde::{Deserialize, Serialize};

use crate::featurescript::ScriptParameter;

/// What a drag pulls.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DragInput {
    /// These points follow the hand.
    Points(Vec<(PointId, Vec2)>),
    /// A circle or arc is pulled through this point.
    Rim(CurveId, Vec2),
}

/// What a person picked for a dimension, and where its label goes.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DimensionInput {
    #[serde(default)]
    pub points: Vec<PointId>,
    #[serde(default)]
    pub curves: Vec<CurveId>,
    /// The origin is one of the picks.
    #[serde(default)]
    pub origin: bool,
    pub cursor: Vec2,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SketchEdit {
    #[serde(default)]
    pub sketch: Option<Sketch>,
    /// Edits, in order; the sketch is solved after them.
    #[serde(default)]
    pub ops: Vec<SketchOp>,
    #[serde(default)]
    pub drag: Option<DragInput>,
    /// A new driving dimension on what was picked.
    #[serde(default)]
    pub dimension: Option<DimensionInput>,
    /// Gives a dimension a value: a number of mm (degrees for an angle) or a formula of the
    /// part's parameters, `#width / 2`.
    #[serde(default)]
    pub set_value: Option<(DimensionId, String)>,
    /// The part's parameters, for formulas.
    #[serde(default)]
    pub parameters: Vec<ScriptParameter>,
    /// How many pixels a millimetre is drawn at, for dimension layouts and snapping.
    #[serde(default = "one")]
    pub px_per_mm: f64,
    /// Where the hand is while drawing, and the point the piece being drawn starts from: the
    /// answer says where it snaps.
    #[serde(default)]
    pub snap: Option<(Vec2, Option<Vec2>)>,
    /// Where the hand is, mm: the answer says what is under it.
    #[serde(default)]
    pub hit: Option<Vec2>,
}

/// What is under the hand.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind", content = "id")]
pub enum ViewHit {
    Point(PointId),
    Curve(CurveId),
    Origin,
}

fn one() -> f64 {
    1.0
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewPoint {
    pub id: PointId,
    pub pos: Vec2,
    pub status: &'static str,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewCurve {
    pub id: CurveId,
    /// `line`, `circle`, `arc`, `ellipse`, `spline`.
    pub kind: &'static str,
    /// The curve as a polyline, mm.
    pub path: Vec<Vec2>,
    /// Its points (ends, center).
    pub points: Vec<PointId>,
    pub construction: bool,
    pub status: &'static str,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewDimension {
    pub id: DimensionId,
    pub value: f64,
    /// `length`, `angle` or `count`.
    pub quantity: &'static str,
    /// The formula it was typed as.
    pub expr: Option<String>,
    pub driven: bool,
    /// Extension and dimension lines, arcs as polylines, arrowheads (tip, direction), mm.
    pub lines: Vec<(Vec2, Vec2)>,
    pub arcs: Vec<Vec<Vec2>>,
    pub arrows: Vec<(Vec2, Vec2)>,
    pub label: Vec2,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewConstraint {
    pub id: cadrs_sketch::ConstraintId,
    pub kind: &'static str,
    /// Where its glyph sits, mm.
    pub at: Vec2,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SketchView {
    pub sketch: Sketch,
    pub points: Vec<ViewPoint>,
    pub curves: Vec<ViewCurve>,
    pub dimensions: Vec<ViewDimension>,
    pub constraints: Vec<ViewConstraint>,
    /// Closed regions: what an extrude of the sketch makes.
    pub regions: Vec<Vec<Vec2>>,
    /// Degrees of freedom left.
    pub dof: usize,
    /// Where the hand snaps, when asked.
    pub snapped: Option<Vec2>,
    /// What is under the hand, when asked.
    pub hit: Option<ViewHit>,
    pub problem: Option<String>,
}

/// The part's parameters, as cadrs's variables: lengths in mm, angles in degrees.
struct Parameters<'a>(&'a [ScriptParameter]);

impl Variables for Parameters<'_> {
    fn variable(&self, name: &str) -> Option<VarValue> {
        let p = self.0.iter().find(|p| p.name == name)?;
        let value = p.value.as_f64()?;
        let quantity = match p.kind.as_str() {
            "length" => Quantity::Length,
            "angle" => Quantity::Angle,
            "count" | "number" => Quantity::Count,
            _ => return None,
        };
        Some(VarValue { value, quantity })
    }
}

fn status(s: Option<&Status>) -> &'static str {
    match s {
        Some(Status::Full) => "full",
        Some(Status::Over) => "over",
        _ => "under",
    }
}

fn units() -> Units {
    Units::new(cadrs_sketch::units::LengthUnit::Millimeter, 3)
}

/// Sets every dimension typed as a formula to what the formula is with these parameters.
fn bind(s: &mut Sketch, parameters: &[ScriptParameter]) -> Result<(), String> {
    let units = units();
    let vars = Parameters(parameters);
    for (id, expr) in s.expressions.clone() {
        let Some(d) = s.dimensions.get(id) else { continue };
        let value = units
            .eval_vars(&expr, d.kind.quantity(), &vars)
            .map_err(|e| format!("`{expr}`: {e:?}"))?;
        s.dimensions[id].value = value;
    }
    Ok(())
}

/// Solves the sketch with the part's parameters in its formulas.
pub fn solved(mut s: Sketch, parameters: &[ScriptParameter]) -> Result<Sketch, String> {
    bind(&mut s, parameters)?;
    let report = solve::solve(&mut s);
    if report.conflicting.is_empty() {
        Ok(s)
    } else {
        Err(format!("{} of the sketch's constraints conflict", report.conflicting.len()))
    }
}

fn quantity_name(q: Quantity) -> &'static str {
    match q {
        Quantity::Angle => "angle",
        Quantity::Count => "count",
        _ => "length",
    }
}

fn curve_points(kind: &CurveKind) -> Vec<PointId> {
    match *kind {
        CurveKind::Line { a, b } => vec![a, b],
        CurveKind::Circle { center, .. } => vec![center],
        CurveKind::Arc { center, start, end } => vec![start, end, center],
        CurveKind::Ellipse { center, major, .. } => vec![center, major],
        _ => Vec::new(),
    }
}

fn kind_name(kind: &CurveKind) -> &'static str {
    match kind {
        CurveKind::Line { .. } => "line",
        CurveKind::Circle { .. } => "circle",
        CurveKind::Arc { .. } => "arc",
        CurveKind::Ellipse { .. } => "ellipse",
        _ => "spline",
    }
}

fn constraint_name<P, C>(c: &ConstraintOf<P, C>) -> &'static str {
    match c {
        ConstraintOf::Coincident(..) => "coincident",
        ConstraintOf::PointOnCurve(..) => "on curve",
        ConstraintOf::Midpoint(..) => "midpoint",
        ConstraintOf::Horizontal(..) => "horizontal",
        ConstraintOf::Vertical(..) => "vertical",
        ConstraintOf::Parallel(..) => "parallel",
        ConstraintOf::Perpendicular(..) => "perpendicular",
        ConstraintOf::Tangent(..) => "tangent",
        ConstraintOf::Equal(..) => "equal",
        ConstraintOf::Normal(..) => "normal",
        ConstraintOf::Concentric(..) => "concentric",
        ConstraintOf::FixPoint(..) | ConstraintOf::FixCurve(..) => "fix",
        ConstraintOf::SymmetricPoints(..) | ConstraintOf::SymmetricCurves(..) => "symmetric",
        _ => "constraint",
    }
}

fn point_at(s: &Sketch, p: PointRef) -> Option<Vec2> {
    dimension::point_pos(s, p)
}

fn curve_middle(s: &Sketch, c: CurveRef) -> Option<Vec2> {
    match c {
        CurveRef::Curve(id) => {
            let path = cadrs_sketch::hit::curve_polyline(s, id);
            path.get(path.len() / 2).copied()
        }
        _ => Some(Vec2::ZERO),
    }
}

/// Where a constraint's glyph goes: by the first thing it holds.
fn glyph_at(s: &Sketch, c: &cadrs_sketch::Constraint) -> Option<Vec2> {
    use cadrs_sketch::Orient;
    match *c {
        ConstraintOf::Coincident(p, _)
        | ConstraintOf::PointOnCurve(p, _)
        | ConstraintOf::Midpoint(p, _)
        | ConstraintOf::FixPoint(p)
        | ConstraintOf::SymmetricPoints(p, _, _) => point_at(s, p),
        ConstraintOf::Horizontal(Orient::Points(a, b)) | ConstraintOf::Vertical(Orient::Points(a, b)) => {
            Some((point_at(s, a)? + point_at(s, b)?) * 0.5)
        }
        ConstraintOf::Horizontal(Orient::Line(c))
        | ConstraintOf::Vertical(Orient::Line(c))
        | ConstraintOf::Parallel(c, _)
        | ConstraintOf::Perpendicular(c, _)
        | ConstraintOf::Tangent(c, _)
        | ConstraintOf::Equal(c, _)
        | ConstraintOf::Normal(c, _)
        | ConstraintOf::Concentric(c, _)
        | ConstraintOf::FixCurve(c)
        | ConstraintOf::SymmetricCurves(c, _, _) => curve_middle(s, c),
        _ => None,
    }
}

/// Points along an arc, for drawing.
fn arc_path(a: &cadrs_sketch::ArcGeom) -> Vec<Vec2> {
    let steps = 24;
    (0..=steps)
        .map(|i| {
            a.point_at(a.start_angle + a.sweep * (i as f64 / steps as f64))
        })
        .collect()
}

pub fn view(
    s: Sketch,
    px_per_mm: f64,
    snapped: Option<Vec2>,
    hit: Option<ViewHit>,
    problem: Option<String>,
) -> SketchView {
    let analysis = solve::analyze(&s);
    let points = s
        .points
        .iter()
        .map(|(id, p)| ViewPoint { id, pos: p.pos, status: status(analysis.points.get(&id)) })
        .collect();
    let curves = s
        .curves
        .iter()
        .map(|(id, c)| ViewCurve {
            id,
            kind: kind_name(&c.kind),
            path: cadrs_sketch::hit::curve_polyline(&s, id),
            points: curve_points(&c.kind),
            construction: c.construction,
            status: status(analysis.curves.get(&id)),
        })
        .collect();
    let style = LayoutStyle {
        px_per_mm,
        label_half: (18.0, 8.0),
        label_gap: 3.0,
        ext_gap: 3.0,
        ext_over: 4.0,
        leader: 16.0,
    };
    let dimensions = s
        .dimensions
        .iter()
        .filter_map(|(id, d)| {
            let layout = dimension::layout(&s, d, style)?;
            Some(ViewDimension {
                id,
                value: if d.driven { dimension::measured_value(&s, d).unwrap_or(d.value) } else { d.value },
                quantity: quantity_name(d.kind.quantity()),
                expr: s.expressions.iter().find(|(k, _)| *k == id).map(|(_, e)| e.clone()),
                driven: d.driven,
                lines: layout.lines,
                arcs: layout.arcs.iter().map(arc_path).collect(),
                arrows: layout.arrows,
                label: layout.label,
            })
        })
        .collect();
    let constraints = s
        .constraints
        .iter()
        .filter(|(id, _)| !s.quiet.constraints.contains(id))
        .filter_map(|(id, c)| {
            Some(ViewConstraint { id, kind: constraint_name(c), at: glyph_at(&s, c)? })
        })
        .collect();
    let regions = cadrs_sketch::region::regions(&s).into_iter().map(|r| r.outer).collect();
    SketchView {
        points,
        curves,
        dimensions,
        constraints,
        regions,
        dof: analysis.dof,
        snapped,
        hit,
        problem,
        sketch: s,
    }
}

/// Applies an edit and solves: the session's one call.
pub fn edit(request: SketchEdit) -> SketchView {
    let SketchEdit {
        sketch,
        ops,
        drag,
        dimension: picked,
        set_value,
        parameters,
        px_per_mm,
        snap,
        hit,
    } = request;
    let mut s = sketch.unwrap_or_default();
    let mut problem = None;
    let mut fail = |e: String| problem.get_or_insert(e).clone();

    // A snap is a question about where the hand is, not an edit.
    let snapped = snap.map(|(cursor, anchor)| {
        let ctx = ToolContext {
            anchor,
            hv_from_anchor: anchor.is_some(),
            ..ToolContext::default()
        };
        infer::infer(cursor, px_per_mm, &s, &ctx)
            .first()
            .map(|c| c.pos)
            .unwrap_or(cursor)
    });

    let hit = hit.and_then(|cursor| {
        let to_screen = |p: Vec2| p * px_per_mm;
        match cadrs_sketch::hit::hit_test(&s, to_screen(cursor), to_screen)?.entity {
            SketchEntity::Point(p) => Some(ViewHit::Point(p)),
            SketchEntity::Curve(c) => Some(ViewHit::Curve(c)),
            SketchEntity::Origin => Some(ViewHit::Origin),
            _ => None,
        }
    });

    for op in &ops {
        if let Err(e) = op.apply(&mut s) {
            fail(e);
        }
    }
    if let Some(picked) = picked {
        let mut picks: Vec<SketchEntity> =
            picked.points.iter().map(|&p| SketchEntity::Point(p)).collect();
        picks.extend(picked.curves.iter().map(|&c| SketchEntity::Curve(c)));
        if picked.origin {
            picks.push(SketchEntity::Origin);
        }
        match dimension::propose(&s, &picks, picked.cursor) {
            Some(mut d) => {
                d.driven = dimension::over_defines(&s, &d);
                let op = SketchOp::SetDimension { dimension: d, moves: Vec::new(), radii: Vec::new() };
                if let Err(e) = op.apply(&mut s) {
                    fail(e);
                }
            }
            None => {
                fail("those cannot be dimensioned together".into());
            }
        }
    }
    if let Some((id, text)) = set_value {
        match s.dimensions.get(id).map(|d| d.kind.quantity()) {
            None => {
                fail("that dimension is gone".into());
            }
            Some(q) => {
                let text = text.trim().to_string();
                let formula = text.contains('#');
                match units().eval_vars(&text, q, &Parameters(&parameters)) {
                    Ok(value) => {
                        let ops = [
                            SketchOp::SetDimensionValue { id, value },
                            SketchOp::SetDimensionExpr { id, expr: formula.then_some(text) },
                        ];
                        for op in ops {
                            if let Err(e) = op.apply(&mut s) {
                                fail(e);
                            }
                        }
                    }
                    Err(e) => {
                        fail(format!("`{text}` is not a value: {e:?}"));
                    }
                }
            }
        }
    }
    if let Err(e) = bind(&mut s, &parameters) {
        fail(e);
    }
    match drag {
        Some(DragInput::Points(moves)) => {
            solve::drag(&mut s, &Drag::Points(moves), &HashSet::new());
        }
        Some(DragInput::Rim(curve, at)) => {
            solve::drag(&mut s, &Drag::Rim(curve, at), &HashSet::new());
        }
        None => {
            let report = solve::solve(&mut s);
            if !report.conflicting.is_empty() {
                fail(format!("{} of the sketch's constraints conflict", report.conflicting.len()));
            }
        }
    }
    view(s, px_per_mm, snapped, hit, problem)
}

/// One curve of a solved sketch, the way a FeatureScript part draws it (mm).
#[derive(Debug, Clone, PartialEq)]
pub enum DrawnCurve {
    Line { start: Vec2, end: Vec2 },
    Circle { center: Vec2, radius: f64 },
    Arc { start: Vec2, mid: Vec2, end: Vec2 },
}

/// The curves a part's script draws the sketch with: every curve that is not construction.
pub fn drawn(s: &Sketch) -> Vec<DrawnCurve> {
    let at = |p: PointId| s.points.get(p).map(|p| p.pos);
    s.curves
        .values()
        .filter(|c| !c.construction)
        .filter_map(|c| match c.kind {
            CurveKind::Line { a, b } => Some(DrawnCurve::Line { start: at(a)?, end: at(b)? }),
            CurveKind::Circle { center, radius } => {
                Some(DrawnCurve::Circle { center: at(center)?, radius })
            }
            CurveKind::Arc { center, start, end } => {
                let (c, a, b) = (at(center)?, at(start)?, at(end)?);
                let r = a.distance(c);
                let sa = (a.y - c.y).atan2(a.x - c.x);
                let ea = (b.y - c.y).atan2(b.x - c.x);
                // Counter-clockwise from start to end, as cadrs draws an arc.
                let sweep = (ea - sa).rem_euclid(std::f64::consts::TAU);
                let m = sa + sweep / 2.0;
                Some(DrawnCurve::Arc { start: a, mid: c + Vec2::new(m.cos(), m.sin()) * r, end: b })
            }
            _ => None,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn length(name: &str, mm: f64) -> ScriptParameter {
        ScriptParameter { name: name.into(), kind: "length".into(), value: json!(mm) }
    }

    fn rectangle() -> SketchView {
        edit(
            serde_json::from_value(json!({
                "ops": [{
                    "type": "add_polyline",
                    "points": [{"x": 0, "y": 0}, {"x": 40, "y": 0}, {"x": 40, "y": 20}, {"x": 0, "y": 20}],
                    "closed": true,
                    "construction": false
                }],
                "pxPerMm": 4.0
            }))
            .unwrap(),
        )
    }

    #[test]
    fn a_closed_polyline_is_four_lines_round_one_region() {
        let v = rectangle();
        assert_eq!(v.problem, None);
        assert_eq!(v.curves.len(), 4);
        assert_eq!(v.points.len(), 4);
        assert_eq!(v.regions.len(), 1);
        assert_eq!(drawn(&v.sketch).len(), 4);
    }

    #[test]
    fn a_dimension_typed_as_a_parameter_follows_the_parameter() {
        let v = rectangle();
        let bottom = v.curves.iter().find(|c| c.path.iter().all(|p| p.y.abs() < 1e-9)).unwrap().id;
        // Dimension the bottom line, then give it `#width`.
        let v = edit(SketchEdit {
            sketch: Some(v.sketch),
            ops: Vec::new(),
            drag: None,
            dimension: Some(DimensionInput {
                points: Vec::new(),
                curves: vec![bottom],
                origin: false,
                cursor: Vec2::new(20.0, -8.0),
            }),
            set_value: None,
            parameters: Vec::new(),
            px_per_mm: 4.0,
            snap: None,
            hit: None,
        });
        assert_eq!(v.problem, None);
        assert_eq!(v.dimensions.len(), 1);
        let id = v.dimensions[0].id;
        let v = edit(SketchEdit {
            sketch: Some(v.sketch),
            ops: Vec::new(),
            drag: None,
            dimension: None,
            set_value: Some((id, "#width".into())),
            parameters: vec![length("width", 60.0)],
            px_per_mm: 4.0,
            snap: None,
            hit: None,
        });
        assert_eq!(v.problem, None);
        assert_eq!(v.dimensions[0].expr.as_deref(), Some("#width"));
        let width = |s: &Sketch| {
            let xs: Vec<f64> = s.points.values().map(|p| p.pos.x).collect();
            xs.iter().cloned().fold(f64::MIN, f64::max) - xs.iter().cloned().fold(f64::MAX, f64::min)
        };
        // The bottom line is 60 now, and solving it again with another width moves it.
        let bottom_length = |s: &Sketch| match drawn(s).into_iter().find_map(|c| match c {
            DrawnCurve::Line { start, end } if start.y.abs() < 1e-6 && end.y.abs() < 1e-6 => {
                Some(start.distance(end))
            }
            _ => None,
        }) {
            Some(l) => l,
            None => width(s),
        };
        assert!((bottom_length(&v.sketch) - 60.0).abs() < 1e-6);
        let again = solved(v.sketch, &[length("width", 25.0)]).unwrap();
        assert!((bottom_length(&again) - 25.0).abs() < 1e-6);
    }
}
