// SOURCING: Uses `cadrs_kernel` (`netrondev/cadrs` at `ac77606c3d56cc7627e1b77b8af6b73ee9eb49ec`,
// MIT License, Copyright (c) 2026 Rouan van der Ende; see `spatial/LICENSE-cadrs.md`) for real
// pure-Rust B-rep solid construction, booleans, chamfers, face splits, exact mass properties,
// tessellation, and persistent topological naming (`cadrs_kernel::naming`).

use cadrs_kernel::naming::{self, BodyNames, FaceName, FaceOrigin, Match};
use cadrs_kernel::{
    Axis, BoolOp, ChamferSpec, Curve2, DefaultKernel, Extent, FaceId, Kernel, Loop, Plane, Profile,
    Region, SplitTool, TessQuality, Tessellation,
};
use nalgebra::{Point2, Point3, Vector3};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

const OP_BASE_EXTRUDE: Uuid = Uuid::from_u128(0x0cad_0001);
const OP_FLANGE_EXTRUDE: Uuid = Uuid::from_u128(0x0cad_0002);
const OP_FLANGE_UNION: Uuid = Uuid::from_u128(0x0cad_0003);
const OP_BORE_EXTRUDE: Uuid = Uuid::from_u128(0x0cad_0004);
const OP_BORE_SUBTRACT: Uuid = Uuid::from_u128(0x0cad_0005);
const OP_CHAMFER: Uuid = Uuid::from_u128(0x0cad_0006);
const OP_RIB_EXTRUDE: Uuid = Uuid::from_u128(0x0cad_0007);
const OP_RIB_UNION: Uuid = Uuid::from_u128(0x0cad_0008);
const OP_SPLIT_TOP: Uuid = Uuid::from_u128(0x0cad_0009);
const OP_SPOOL_REVOLVE: Uuid = Uuid::from_u128(0x0cad_0010);
const OP_MERGE_SECONDARY: Uuid = Uuid::from_u128(0x0cad_0011);
const OP_MERGE_UNION: Uuid = Uuid::from_u128(0x0cad_0012);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CadSolidSpec {
    pub solid_kind: String,
    pub width: f64,
    pub depth: f64,
    pub height: f64,
    pub bore_radius: f64,
    pub chamfer: bool,
    pub stiffener_rib: bool,
    #[serde(default)]
    pub split_top_face: bool,
    #[serde(default)]
    pub scale_factor: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EvaluatedSubentity {
    pub selector: String,
    pub face_name: FaceName,
    pub semantic_alias: String,
    pub kind: String,
    pub label: String,
    pub feature_origin: String,
    pub normal_approx: [f64; 3],
    pub area_approx: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EvaluatedBrepSolid {
    pub kernel: String,
    pub analytical_volume: f64,
    pub surface_area: f64,
    pub aabb_local_min: [f64; 3],
    pub aabb_local_max: [f64; 3],
    pub positions: Vec<f32>,
    pub normals: Vec<f32>,
    pub indices: Vec<u32>,
    pub triangle_subentity_index: Vec<u16>,
    pub triangle_selectors: Vec<String>,
    pub crease_segment_positions: Vec<f32>,
    pub triangle_count: usize,
    pub subentities: Vec<EvaluatedSubentity>,
    /// Features requested by the spec that the kernel could not build (empty when complete).
    #[serde(default)]
    pub diagnostics: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectorResolution {
    pub status: String,
    pub resolved_selector: Option<String>,
    pub candidates: Vec<String>,
    pub match_kind: Option<String>,
}

fn rect_profile(
    plane: Plane,
    x0: f64,
    y0: f64,
    x1: f64,
    y1: f64,
    curve_base: u64,
    region_source: u64,
) -> Profile {
    let c = [
        Point2::new(x0, y0),
        Point2::new(x1, y0),
        Point2::new(x1, y1),
        Point2::new(x0, y1),
    ];
    let curves = (0..4)
        .map(|i| Curve2::Line {
            a: c[i],
            b: c[(i + 1) % 4],
            source: Some(curve_base + i as u64),
        })
        .collect();
    Profile::new(
        plane,
        vec![Region {
            outer: Loop { curves },
            holes: vec![],
            source: Some(region_source),
        }],
    )
}

fn circle_profile(plane: Plane, cx: f64, cy: f64, r: f64, curve_id: u64, region_id: u64) -> Profile {
    let curves = vec![Curve2::Circle {
        center: Point2::new(cx, cy),
        radius: r,
        source: Some(curve_id),
    }];
    Profile::new(
        plane,
        vec![Region {
            outer: Loop { curves },
            holes: vec![],
            source: Some(region_id),
        }],
    )
}

pub fn format_face_selector(name: &FaceName) -> String {
    let op_low = (name.op.as_u128() & 0xffff_ffff) as u32;
    let origin_tag = match name.origin {
        FaceOrigin::Cap { region, end } => {
            format!("cap:r{}:{}", region, if end { "end" } else { "start" })
        }
        FaceOrigin::Side { region, curve } => format!("side:r{}:c{}", region, curve),
        FaceOrigin::FromEdge { edge } => format!("edge:{:016x}", edge),
        FaceOrigin::FromVertex { vertex } => format!("vertex:{:016x}", vertex),
        FaceOrigin::Unnamed { index } => format!("unnamed:{}", index),
        FaceOrigin::Instance { of, face, instance } => format!(
            "inst:{:08x}:{:016x}:{}",
            (of.as_u128() & 0xffff_ffff) as u32,
            face,
            instance
        ),
        FaceOrigin::Imported { body, face } => format!("import:{}:{}", body, face),
    };
    if name.split > 0 {
        format!("face:cadrs:{:08x}:{}:s{}", op_low, origin_tag, name.split)
    } else {
        format!("face:cadrs:{:08x}:{}", op_low, origin_tag)
    }
}

fn semantic_alias_for(name: &FaceName, normal: [f64; 3], split_top: bool) -> (String, String, String) {
    let op = name.op;
    if op == OP_BASE_EXTRUDE {
        match name.origin {
            FaceOrigin::Cap { end: true, .. } => {
                if split_top && name.split == 1 {
                    return (
                        "face:base-top-left".into(),
                        "Top face (left split)".into(),
                        "extrude:base+split".into(),
                    );
                }
                if split_top && name.split >= 2 {
                    return (
                        "face:base-top-right".into(),
                        "Top face (right split)".into(),
                        "extrude:base+split".into(),
                    );
                }
                return (
                    "face:base-top".into(),
                    "Base top planar face".into(),
                    "extrude:base".into(),
                );
            }
            FaceOrigin::Cap { end: false, .. } => {
                return (
                    "face:base-bottom".into(),
                    "Base bottom datum face".into(),
                    "extrude:base".into(),
                );
            }
            FaceOrigin::Side { curve: 100, .. } => {
                return (
                    "face:base-front".into(),
                    "Front wall face".into(),
                    "extrude:base".into(),
                );
            }
            FaceOrigin::Side { curve: 101, .. } => {
                return (
                    "face:base-right".into(),
                    "Right wall face".into(),
                    "extrude:base".into(),
                );
            }
            FaceOrigin::Side { curve: 102, .. } => {
                return (
                    "face:base-back".into(),
                    "Back wall face".into(),
                    "extrude:base".into(),
                );
            }
            FaceOrigin::Side { curve: 103, .. } => {
                return (
                    "face:base-left".into(),
                    "Left wall face".into(),
                    "extrude:base".into(),
                );
            }
            _ => {}
        }
    }
    if op == OP_CHAMFER {
        return (
            "face:chamfer-bevel".into(),
            "Top edge 45° chamfer bevel".into(),
            "chamfer:top-perimeter".into(),
        );
    }
    if op == OP_BORE_EXTRUDE || op == OP_BORE_SUBTRACT {
        return (
            "face:bore-cyl".into(),
            "Cylindrical bore inner surface".into(),
            "cut:bore".into(),
        );
    }
    if op == OP_RIB_EXTRUDE || op == OP_RIB_UNION {
        return (
            "face:rib-web".into(),
            "Diagonal stiffener rib face".into(),
            "extrude:rib".into(),
        );
    }
    if op == OP_FLANGE_EXTRUDE || op == OP_FLANGE_UNION {
        if normal[2] > 0.7 {
            return (
                "face:flange-top".into(),
                "Upright flange top face".into(),
                "extrude:flange".into(),
            );
        }
        return (
            "face:flange-wall".into(),
            "Upright flange wall face".into(),
            "extrude:flange".into(),
        );
    }
    (
        format_face_selector(name),
        name.describe(),
        format!("cadrs:op:{:08x}", (op.as_u128() & 0xffff_ffff) as u32),
    )
}

type FeatureStep = Result<(cadrs_kernel::BodyId, BodyNames), String>;

/// Applies one optional feature step, or records why it was dropped.
fn apply_feature(
    feature: &str,
    step: FeatureStep,
    body: &mut cadrs_kernel::BodyId,
    names: &mut BodyNames,
    diagnostics: &mut Vec<String>,
) {
    match step {
        Ok((next_body, next_names)) => {
            *body = next_body;
            *names = next_names;
        }
        Err(reason) => diagnostics.push(format!("{feature} dropped: {reason}")),
    }
}

pub fn evaluate_brep_solid(spec: &CadSolidSpec) -> Result<EvaluatedBrepSolid, String> {
    let mut k = DefaultKernel::new();
    let scale = spec.scale_factor.unwrap_or(1.0).max(0.05);
    let w = (spec.width * scale).max(1.0);
    let d = (spec.depth * scale).max(1.0);
    let h = (spec.height * scale).max(1.0);
    let hw = w * 0.5;
    let hd = d * 0.5;

    // A feature the kernel could not build is left off the solid and named here, so the
    // caller knows the solid is missing it instead of reading it as complete.
    let mut diagnostics: Vec<String> = Vec::new();
    let (cur_body, cur_names): (cadrs_kernel::BodyId, BodyNames) =
        if spec.solid_kind == "threaded-spool" {
            // Revolved stepped cylindrical spool around +Z on XZ plane.
            let xz_plane = Plane {
                origin: Point3::origin(),
                x_dir: Vector3::x_axis(),
                normal: nalgebra::Unit::new_normalize(-Vector3::y_axis().into_inner()),
            };
            let outer_r = (w.min(d) * 0.5).max(1.5);
            let inner_r = (spec.bore_radius * scale).clamp(0.2, outer_r * 0.6);
            let hub_r = (inner_r + (outer_r - inner_r) * 0.55).min(outer_r - 0.1);
            let fl_t = (h * 0.18).max(0.3);
            let pts = [
                Point2::new(inner_r, 0.0),
                Point2::new(outer_r, 0.0),
                Point2::new(outer_r, fl_t),
                Point2::new(hub_r, fl_t),
                Point2::new(hub_r, (h - fl_t).max(fl_t + 0.2)),
                Point2::new(outer_r, (h - fl_t).max(fl_t + 0.2)),
                Point2::new(outer_r, h),
                Point2::new(inner_r, h),
            ];
            let curves = (0..pts.len())
                .map(|i| Curve2::Line {
                    a: pts[i],
                    b: pts[(i + 1) % pts.len()],
                    source: Some(200 + i as u64),
                })
                .collect();
            let prof = Profile::new(
                xz_plane,
                vec![Region {
                    outer: Loop { curves },
                    holes: vec![],
                    source: Some(2),
                }],
            );
            let axis = Axis {
                origin: Point3::origin(),
                dir: Vector3::z_axis(),
            };
            let r = k
                .revolve(&prof, axis, std::f64::consts::TAU)
                .map_err(|e| e.to_string())?;
            let b = r.bodies[0];
            let names =
                naming::name_body(&k, b, OP_SPOOL_REVOLVE, &r.history, &[]).map_err(|e| e.to_string())?;
            (b, names)
        } else {
            // Base L-bracket / block extrusion on XY plane (`z: 0..base_h`).
            let has_flange = spec.solid_kind == "flange-bracket" && h > 4.0 && d > 4.0;
            let base_h = if has_flange { (h * 0.42).max(1.0) } else { h };
            let base_prof = rect_profile(Plane::top(), -hw, -hd, hw, hd, 100, 1);
            let r_base = k
                .extrude(&base_prof, Extent::Blind(base_h))
                .map_err(|e| e.to_string())?;
            let mut body = r_base.bodies[0];
            let mut names = naming::name_body(&k, body, OP_BASE_EXTRUDE, &r_base.history, &[])
                .map_err(|e| e.to_string())?;

            if has_flange {
                let wall_t = (d * 0.28).clamp(0.8, d * 0.6);
                let flange_plane = Plane {
                    origin: Point3::new(0.0, 0.0, base_h - 0.05),
                    x_dir: Vector3::x_axis(),
                    normal: Vector3::z_axis(),
                };
                let flange_prof =
                    rect_profile(flange_plane, -hw, hd - wall_t, hw, hd, 110, 11);
                let r_fl = k
                    .extrude(&flange_prof, Extent::Blind((h - base_h) + 0.05))
                    .map_err(|e| e.to_string())?;
                let bf = r_fl.bodies[0];
                let nf = naming::name_body(&k, bf, OP_FLANGE_EXTRUDE, &r_fl.history, &[])
                    .map_err(|e| e.to_string())?;
                let step = (|| -> FeatureStep {
                    let r_u = k.boolean(BoolOp::Union, body, &[bf]).map_err(|e| e.to_string())?;
                    let bu = r_u.bodies[0];
                    let nu = naming::name_body(
                        &k,
                        bu,
                        OP_FLANGE_UNION,
                        &r_u.history,
                        &[(body, &names), (bf, &nf)],
                    )
                    .map_err(|e| e.to_string())?;
                    Ok((bu, nu))
                })();
                apply_feature("flange union", step, &mut body, &mut names, &mut diagnostics);
            }

            if spec.solid_kind == "boolean-merge" {
                // Intersecting perpendicular cross-beam united via real B-rep boolean union.
                let cross_plane = Plane {
                    origin: Point3::new(0.0, 0.0, h * 0.15),
                    x_dir: Vector3::x_axis(),
                    normal: Vector3::z_axis(),
                };
                let cross_prof = rect_profile(
                    cross_plane,
                    -hw * 0.45,
                    -hd * 1.25,
                    hw * 0.45,
                    hd * 1.25,
                    120,
                    12,
                );
                let step = (|| -> FeatureStep {
                    let r_c = k
                        .extrude(&cross_prof, Extent::Blind(h * 0.7))
                        .map_err(|e| e.to_string())?;
                    let bc = r_c.bodies[0];
                    let nc = naming::name_body(&k, bc, OP_MERGE_SECONDARY, &r_c.history, &[])
                        .map_err(|e| e.to_string())?;
                    let r_u = k.boolean(BoolOp::Union, body, &[bc]).map_err(|e| e.to_string())?;
                    let bu = r_u.bodies[0];
                    let nu = naming::name_body(
                        &k,
                        bu,
                        OP_MERGE_UNION,
                        &r_u.history,
                        &[(body, &names), (bc, &nc)],
                    )
                    .map_err(|e| e.to_string())?;
                    Ok((bu, nu))
                })();
                apply_feature("merge union", step, &mut body, &mut names, &mut diagnostics);
            }

            let bore_r = spec.bore_radius * scale;
            let max_bore = (w.min(d) * 0.32).max(0.0);
            if bore_r > 0.12 && max_bore > 0.2 {
                let actual_r = bore_r.min(max_bore);
                let bore_y = if has_flange { -hd * 0.2 } else { 0.0 };
                let bore_plane = Plane {
                    origin: Point3::new(0.0, 0.0, -0.5),
                    x_dir: Vector3::x_axis(),
                    normal: Vector3::z_axis(),
                };
                let bore_prof = circle_profile(bore_plane, 0.0, bore_y, actual_r, 130, 13);
                let step = (|| -> FeatureStep {
                    let r_b = k
                        .extrude(&bore_prof, Extent::Blind(h + 1.0))
                        .map_err(|e| e.to_string())?;
                    let bb = r_b.bodies[0];
                    let nb = naming::name_body(&k, bb, OP_BORE_EXTRUDE, &r_b.history, &[])
                        .map_err(|e| e.to_string())?;
                    let r_cut = k
                        .boolean(BoolOp::Subtract, body, &[bb])
                        .map_err(|e| e.to_string())?;
                    let bc = r_cut.bodies[0];
                    let nc = naming::name_body(
                        &k,
                        bc,
                        OP_BORE_SUBTRACT,
                        &r_cut.history,
                        &[(body, &names), (bb, &nb)],
                    )
                    .map_err(|e| e.to_string())?;
                    Ok((bc, nc))
                })();
                apply_feature("bore subtract", step, &mut body, &mut names, &mut diagnostics);
            }

            if spec.stiffener_rib && has_flange {
                let rib_w = (w * 0.16).clamp(0.6, w * 0.35);
                let rib_plane = Plane {
                    origin: Point3::new(0.0, 0.0, base_h - 0.1),
                    x_dir: Vector3::x_axis(),
                    normal: Vector3::z_axis(),
                };
                let rib_prof = rect_profile(
                    rib_plane,
                    -rib_w * 0.5,
                    0.0,
                    rib_w * 0.5,
                    hd * 0.78,
                    140,
                    14,
                );
                let step = (|| -> FeatureStep {
                    let r_rib = k
                        .extrude(&rib_prof, Extent::Blind((h - base_h) * 0.72))
                        .map_err(|e| e.to_string())?;
                    let br = r_rib.bodies[0];
                    let nr = naming::name_body(&k, br, OP_RIB_EXTRUDE, &r_rib.history, &[])
                        .map_err(|e| e.to_string())?;
                    let r_u = k.boolean(BoolOp::Union, body, &[br]).map_err(|e| e.to_string())?;
                    let bu = r_u.bodies[0];
                    let nu = naming::name_body(
                        &k,
                        bu,
                        OP_RIB_UNION,
                        &r_u.history,
                        &[(body, &names), (br, &nr)],
                    )
                    .map_err(|e| e.to_string())?;
                    Ok((bu, nu))
                })();
                apply_feature("stiffener rib union", step, &mut body, &mut names, &mut diagnostics);
            }

            if spec.chamfer {
                // Chamfer the front top straight edge of the base slab (`y` near `-hd`, `z` near `base_h`).
                let ch_dist = (base_h.min(w).min(d) * 0.12).clamp(0.15, 2.5);
                let step = (|| -> FeatureStep {
                    let edges = k.edges(body).map_err(|e| e.to_string())?;
                    let edge = edges
                        .iter()
                        .find(|e| (e.mid.z - base_h).abs() < 0.25 && (e.mid.y + hd).abs() < 0.25)
                        .ok_or_else(|| "no front top edge to chamfer".to_string())?;
                    let r_ch = k
                        .chamfer(body, &[edge.id], ChamferSpec::EqualDistance(ch_dist))
                        .map_err(|e| e.to_string())?;
                    let bch = r_ch.bodies[0];
                    let nch =
                        naming::name_body(&k, bch, OP_CHAMFER, &r_ch.history, &[(body, &names)])
                            .map_err(|e| e.to_string())?;
                    Ok((bch, nch))
                })();
                apply_feature("chamfer", step, &mut body, &mut names, &mut diagnostics);
            }

            if spec.split_top_face {
                // Split the base top planar face along X = 0 into two topological pieces (`split: 1`, `split: 2`).
                let step = (|| -> FeatureStep {
                    let faces = k.faces(body).map_err(|e| e.to_string())?;
                    let top_faces: Vec<FaceId> = faces
                        .iter()
                        .filter(|f| {
                            names.face(f.id).is_some_and(|fnm| {
                                fnm.op == OP_BASE_EXTRUDE
                                    && matches!(fnm.origin, FaceOrigin::Cap { end: true, .. })
                            })
                        })
                        .map(|f| f.id)
                        .collect();
                    if top_faces.is_empty() {
                        return Err("no base top face to split".to_string());
                    }
                    let split_plane = Plane {
                        origin: Point3::origin(),
                        x_dir: Vector3::y_axis(),
                        normal: Vector3::x_axis(),
                    };
                    let r_sp = k
                        .split_faces(body, &top_faces, &SplitTool::Plane(split_plane))
                        .map_err(|e| e.to_string())?;
                    let bsp = r_sp.bodies[0];
                    let nsp =
                        naming::name_body(&k, bsp, OP_SPLIT_TOP, &r_sp.history, &[(body, &names)])
                            .map_err(|e| e.to_string())?;
                    Ok((bsp, nsp))
                })();
                apply_feature("split top face", step, &mut body, &mut names, &mut diagnostics);
            }

            (body, names)
        };

    let mass = k.mass_properties(cur_body).map_err(|e| e.to_string())?;
    let faces = k.faces(cur_body).map_err(|e| e.to_string())?;
    let tess = Tessellation {
        deflection: (w.max(d).max(h) * 0.004).clamp(0.01, 0.25),
        angle: std::f64::consts::PI / 36.0,
    };
    let mesh = k
        .tessellate_quality(cur_body, tess, TessQuality::Fast)
        .map_err(|e| e.to_string())?;

    let mut min_pt = [f64::INFINITY; 3];
    let mut max_pt = [f64::NEG_INFINITY; 3];
    let mut positions = Vec::with_capacity(mesh.positions.len() * 3);
    for p in &mesh.positions {
        min_pt[0] = min_pt[0].min(p.x);
        min_pt[1] = min_pt[1].min(p.y);
        min_pt[2] = min_pt[2].min(p.z);
        max_pt[0] = max_pt[0].max(p.x);
        max_pt[1] = max_pt[1].max(p.y);
        max_pt[2] = max_pt[2].max(p.z);
        positions.push(p.x as f32);
        positions.push(p.y as f32);
        positions.push(p.z as f32);
    }
    if mesh.positions.is_empty() {
        min_pt = [0.0; 3];
        max_pt = [0.0; 3];
    }

    let mut normals = Vec::with_capacity(mesh.normals.len() * 3);
    for n in &mesh.normals {
        normals.push(n.x as f32);
        normals.push(n.y as f32);
        normals.push(n.z as f32);
    }

    let mut subentities = Vec::with_capacity(faces.len());
    let mut face_id_to_sub_idx = std::collections::HashMap::new();
    let mut triangle_selectors = Vec::with_capacity(faces.len());

    // Deterministic sorting / registration of faces with persistent CADrs FaceName.
    for (idx, fi) in faces.iter().enumerate() {
        let face_name = cur_names.face(fi.id).unwrap_or(FaceName::new(
            OP_BASE_EXTRUDE,
            FaceOrigin::Unnamed { index: idx as u32 },
        ));
        let normal = fi
            .plane
            .map(|pl| [pl.normal.x, pl.normal.y, pl.normal.z])
            .unwrap_or([0.0, 0.0, 1.0]);
        let (alias, label, feature_origin) =
            semantic_alias_for(&face_name, normal, spec.split_top_face);
        // Use stable semantic alias where uniquely assigned, else full `face:cadrs:...` persistent selector.
        let selector = if triangle_selectors.contains(&alias) {
            format_face_selector(&face_name)
        } else {
            alias.clone()
        };
        let sub_index = subentities.len() as u16;
        face_id_to_sub_idx.insert(fi.id, sub_index);
        triangle_selectors.push(selector.clone());
        subentities.push(EvaluatedSubentity {
            selector,
            face_name,
            semantic_alias: alias,
            kind: "face".into(),
            label,
            feature_origin,
            normal_approx: normal,
            area_approx: fi.area,
        });
    }

    let mut indices = Vec::with_capacity(mesh.indices.len() * 3);
    let mut triangle_subentity_index = Vec::with_capacity(mesh.indices.len());
    for (tri_i, tri) in mesh.indices.iter().enumerate() {
        indices.push(tri[0]);
        indices.push(tri[1]);
        indices.push(tri[2]);
        let fid = mesh.triangle_faces.get(tri_i).copied().unwrap_or(FaceId(0));
        let sub_i = face_id_to_sub_idx.get(&fid).copied().unwrap_or(0);
        triangle_subentity_index.push(sub_i);
    }

    let mut crease_segment_positions = Vec::new();
    for (_eid, poly) in &mesh.edges {
        for pair in poly.windows(2) {
            crease_segment_positions.push(pair[0].x as f32);
            crease_segment_positions.push(pair[0].y as f32);
            crease_segment_positions.push(pair[0].z as f32);
            crease_segment_positions.push(pair[1].x as f32);
            crease_segment_positions.push(pair[1].y as f32);
            crease_segment_positions.push(pair[1].z as f32);
        }
    }

    k.release(cur_body);

    Ok(EvaluatedBrepSolid {
        kernel: format!("cadrs_kernel/{}", k.name()),
        analytical_volume: mass.volume,
        surface_area: mass.surface_area,
        aabb_local_min: min_pt,
        aabb_local_max: max_pt,
        positions,
        normals,
        indices,
        triangle_subentity_index,
        triangle_selectors,
        crease_segment_positions,
        triangle_count: mesh.indices.len(),
        subentities,
        diagnostics,
    })
}

/// Resolves a stored subentity selector or `FaceName` against a rebuilt B-rep solid using
/// `cadrs_kernel::naming::resolve` WITHOUT nearest-geometry guessing (`|_| None`), returning
/// `exact`, `remapped`, `ambiguous` (when split into >1 topological pieces), or `missing`.
pub fn resolve_subentity_selector(
    target_selector: &str,
    previous_face_name: Option<FaceName>,
    current_subentities: &[EvaluatedSubentity],
) -> SelectorResolution {
    if let Some(exact) = current_subentities
        .iter()
        .find(|s| s.selector == target_selector)
    {
        return SelectorResolution {
            status: "exact".into(),
            resolved_selector: Some(exact.selector.clone()),
            candidates: vec![exact.selector.clone()],
            match_kind: Some("Exact".into()),
        };
    }

    let Some(prev_name) = previous_face_name else {
        // Fallback check for semantic base top split when only string selector was stored
        if target_selector == "face:base-top" {
            let split_cands: Vec<String> = current_subentities
                .iter()
                .filter(|s| {
                    s.face_name.op == OP_BASE_EXTRUDE
                        && matches!(s.face_name.origin, FaceOrigin::Cap { end: true, .. })
                })
                .map(|s| s.selector.clone())
                .collect();
            if split_cands.len() > 1 {
                return SelectorResolution {
                    status: "ambiguous".into(),
                    resolved_selector: None,
                    candidates: split_cands,
                    match_kind: None,
                };
            }
        }
        return SelectorResolution {
            status: "missing".into(),
            resolved_selector: None,
            candidates: vec![],
            match_kind: None,
        };
    };

    let candidate_names: Vec<FaceName> = current_subentities.iter().map(|s| s.face_name).collect();
    match naming::resolve(&prev_name, &candidate_names, |_| None, 0.0) {
        Ok((idx, Match::Exact)) => SelectorResolution {
            status: "exact".into(),
            resolved_selector: Some(current_subentities[idx].selector.clone()),
            candidates: vec![current_subentities[idx].selector.clone()],
            match_kind: Some("Exact".into()),
        },
        Ok((idx, Match::Renamed)) => SelectorResolution {
            status: "remapped".into(),
            resolved_selector: Some(current_subentities[idx].selector.clone()),
            candidates: vec![current_subentities[idx].selector.clone()],
            match_kind: Some("Renamed".into()),
        },
        Ok((_idx, Match::Geometric)) => {
            // Never accept geometric-only substitution as durable semantic identity (SSX10-R09).
            SelectorResolution {
                status: "missing".into(),
                resolved_selector: None,
                candidates: vec![],
                match_kind: None,
            }
        }
        Err(_lost) => {
            let base = prev_name.base();
            let same_base: Vec<String> = current_subentities
                .iter()
                .filter(|s| s.face_name.base() == base)
                .map(|s| s.selector.clone())
                .collect();
            if same_base.len() > 1 {
                SelectorResolution {
                    status: "ambiguous".into(),
                    resolved_selector: None,
                    candidates: same_base,
                    match_kind: None,
                }
            } else {
                SelectorResolution {
                    status: "missing".into(),
                    resolved_selector: None,
                    candidates: vec![],
                    match_kind: None,
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flange_bracket_builds_real_brep_with_chamfer_and_bore() {
        let spec = CadSolidSpec {
            solid_kind: "flange-bracket".into(),
            width: 10.0,
            depth: 8.0,
            height: 6.0,
            bore_radius: 1.1,
            chamfer: true,
            stiffener_rib: true,
            split_top_face: false,
            scale_factor: None,
        };
        let solid = evaluate_brep_solid(&spec).expect("B-rep solid builds");
        assert!(solid.analytical_volume > 150.0);
        assert!(solid.triangle_count >= 24);
        assert!(solid.subentities.iter().any(|s| s.selector == "face:chamfer-bevel"));
        assert!(solid.subentities.iter().any(|s| s.selector == "face:base-top"));
        // Every requested feature landed, so nothing is reported missing.
        assert!(solid.diagnostics.is_empty(), "{:?}", solid.diagnostics);

        // Removing chamfer makes `face:chamfer-bevel` genuinely missing (never nearest-face substituted).
        let chamfer_sub = solid
            .subentities
            .iter()
            .find(|s| s.selector == "face:chamfer-bevel")
            .cloned()
            .unwrap();
        let no_chamfer = evaluate_brep_solid(&CadSolidSpec {
            chamfer: false,
            ..spec.clone()
        })
        .expect("no-chamfer rebuild");
        let res = resolve_subentity_selector(
            &chamfer_sub.selector,
            Some(chamfer_sub.face_name),
            &no_chamfer.subentities,
        );
        assert_eq!(res.status, "missing");
        assert_eq!(res.resolved_selector, None);

        // Splitting top face makes `face:base-top` genuinely ambiguous with 2 split candidates.
        let top_sub = solid
            .subentities
            .iter()
            .find(|s| s.selector == "face:base-top")
            .cloned()
            .unwrap();
        let split_solid = evaluate_brep_solid(&CadSolidSpec {
            split_top_face: true,
            ..spec
        })
        .expect("split-top rebuild");
        let split_res = resolve_subentity_selector(
            &top_sub.selector,
            Some(top_sub.face_name),
            &split_solid.subentities,
        );
        assert_eq!(split_res.status, "ambiguous");
        assert_eq!(split_res.resolved_selector, None);
        assert_eq!(split_res.candidates.len(), 2);
    }
}
