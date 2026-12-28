// SOURCING: Shared Rust/WebAssembly core for Theorem Spatial Surface & Xanadu 1.0
// (`SSX10-R03..10`, `SSX10-R22`, `SSX10-A11`), backed by `cadrs_kernel` and adapted
// `cadrs_app` camera & ground-grid mathematics (`netrondev/cadrs` at
// `ac77606c3d56cc7627e1b77b8af6b73ee9eb49ec`; see `THIRD_PARTY_NOTICES.md`).

pub mod camera;
pub mod featurescript;
pub mod features;
pub mod sketch;

use camera::{CadrsViewState, StandardView, convert_basis, step_for_with_spacing};
use glam::{Vec2, Vec3};
use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum SharedCoreFixtureInput {
    ConvertBasis {
        point: [f64; 3],
        from: String,
        to: String,
    },
    GridStep {
        scale: f32,
        min_spacing_px: f32,
    },
    CameraProjectAndRay {
        view: CadrsViewState,
        world_point: [f32; 3],
        cursor_offset_px: [f32; 2],
    },
    CameraZoomAt {
        view: CadrsViewState,
        factor: f32,
        cursor_offset_px: [f32; 2],
    },
    /// A part: its FeatureScript and parameters, run on the kernel.
    RunPart {
        request: featurescript::ScriptRequest,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedCoreFixtureOutput {
    pub converted_point: Option<[f64; 3]>,
    pub grid_step: Option<f32>,
    pub projected_offset_px: Option<[f32; 2]>,
    pub ray_origin: Option<[f32; 3]>,
    pub ray_dir: Option<[f32; 3]>,
    pub next_view: Option<CadrsViewState>,
    pub analytical_volume: Option<f64>,
    pub triangle_count: Option<usize>,
    /// A part's faces, by the surface each lies on.
    pub selectors: Option<Vec<String>>,
}

pub fn run_shared_core_fixture(input: SharedCoreFixtureInput) -> Result<SharedCoreFixtureOutput, String> {
    match input {
        SharedCoreFixtureInput::ConvertBasis { point, from, to } => Ok(SharedCoreFixtureOutput {
            converted_point: Some(convert_basis(point, &from, &to)),
            grid_step: None,
            projected_offset_px: None,
            ray_origin: None,
            ray_dir: None,
            next_view: None,
            analytical_volume: None,
            triangle_count: None,
            selectors: None,
        }),
        SharedCoreFixtureInput::GridStep {
            scale,
            min_spacing_px,
        } => Ok(SharedCoreFixtureOutput {
            converted_point: None,
            grid_step: Some(step_for_with_spacing(scale, min_spacing_px)),
            projected_offset_px: None,
            ray_origin: None,
            ray_dir: None,
            next_view: None,
            analytical_volume: None,
            triangle_count: None,
            selectors: None,
        }),
        SharedCoreFixtureInput::CameraProjectAndRay {
            view,
            world_point,
            cursor_offset_px,
        } => {
            let proj = view.project(Vec3::from_array(world_point));
            let (orig, dir) = view.ray(Vec2::from_array(cursor_offset_px));
            Ok(SharedCoreFixtureOutput {
                converted_point: None,
                grid_step: None,
                projected_offset_px: Some(proj.to_array()),
                ray_origin: Some(orig.to_array()),
                ray_dir: Some(dir.to_array()),
                next_view: None,
                analytical_volume: None,
                triangle_count: None,
                selectors: None,
            })
        }
        SharedCoreFixtureInput::CameraZoomAt {
            mut view,
            factor,
            cursor_offset_px,
        } => {
            view.zoom_at(factor, Vec2::from_array(cursor_offset_px));
            Ok(SharedCoreFixtureOutput {
                converted_point: None,
                grid_step: None,
                projected_offset_px: None,
                ray_origin: None,
                ray_dir: None,
                next_view: Some(view),
                analytical_volume: None,
                triangle_count: None,
                selectors: None,
            })
        }
        SharedCoreFixtureInput::RunPart { request } => {
            let run = featurescript::run_script(&request);
            if let Some(problem) = run.problem {
                return Err(problem.message);
            }
            Ok(SharedCoreFixtureOutput {
                converted_point: None,
                grid_step: None,
                projected_offset_px: None,
                ray_origin: None,
                ray_dir: None,
                next_view: None,
                analytical_volume: Some(run.bodies.iter().map(|b| b.volume).sum()),
                triangle_count: Some(run.bodies.iter().map(|b| b.indices.len() / 3).sum()),
                selectors: Some(
                    run.bodies
                        .iter()
                        .flat_map(|b| b.faces.iter().map(|f| f.surface.clone()))
                        .collect(),
                ),
            })
        }
    }
}

/// Runs a FeatureScript part with its parameters (see `featurescript`). A mistake in the
/// script is part of the answer (`problem`, with its line), not a thrown error.
#[wasm_bindgen]
pub fn cadrs_run_featurescript_json(request_json: &str) -> Result<String, JsValue> {
    let request: featurescript::ScriptRequest =
        serde_json::from_str(request_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
    serde_json::to_string(&featurescript::run_script(&request))
        .map_err(|e| JsValue::from_str(&e.to_string()))
}

/// Finds a face picked on a part again in a fresh run of it (see `featurescript::resolve_face`):
/// `{ index, match }`, `match` one of `exact`, `renamed`, `geometric` or `lost` (index null).
#[wasm_bindgen]
pub fn cadrs_resolve_face_json(request_json: &str) -> Result<String, JsValue> {
    let request: featurescript::ResolveRequest =
        serde_json::from_str(request_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let result = featurescript::resolve_face(&request).map_err(|e| JsValue::from_str(&e))?;
    serde_json::to_string(&result).map_err(|e| JsValue::from_str(&e.to_string()))
}

/// One edit of a part's drawn sketch (see `sketch`): the solved sketch and what to draw.
/// The part a script makes, as the STEP file the CADrs app imports.
#[wasm_bindgen]
pub fn cadrs_featurescript_step(request_json: &str) -> Result<Vec<u8>, JsValue> {
    let request: featurescript::ScriptRequest =
        serde_json::from_str(request_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
    featurescript::script_step(&request).map_err(|e| JsValue::from_str(&e))
}

/// A STEP file's bodies, meshed as `cadrs_run_featurescript_json` meshes a script's.
#[wasm_bindgen]
pub fn cadrs_read_step_json(bytes: &[u8]) -> Result<String, JsValue> {
    serde_json::to_string(&featurescript::read_step(bytes))
        .map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn cadrs_sketch_edit_json(request_json: &str) -> Result<String, JsValue> {
    let request: sketch::SketchEdit =
        serde_json::from_str(request_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
    serde_json::to_string(&sketch::edit(request)).map_err(|e| JsValue::from_str(&e.to_string()))
}

/// Reads a FeatureScript part's features (see `features`): each modelling call, the
/// entries of its map, where each is in the script and what it reads.
#[wasm_bindgen]
pub fn cadrs_read_features_json(script: &str) -> Result<String, JsValue> {
    serde_json::to_string(&features::read_features(script))
        .map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn cadrs_standard_view_json(preset: &str) -> Result<String, JsValue> {
    let sv = match preset {
        "front" => StandardView::Front,
        "back" => StandardView::Back,
        "left" => StandardView::Left,
        "right" | "side" => StandardView::Right,
        "top" => StandardView::Top,
        "bottom" => StandardView::Bottom,
        "isometric" | "home" => StandardView::Isometric,
        _ => StandardView::Default,
    };
    let view = CadrsViewState::standard(sv);
    serde_json::to_string(&view).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn cadrs_camera_orbit_json(
    view_json: &str,
    delta_x_px: f32,
    delta_y_px: f32,
    turntable: bool,
) -> Result<String, JsValue> {
    let mut view: CadrsViewState =
        serde_json::from_str(view_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
    if turntable {
        view.orbit_turntable(Vec2::new(delta_x_px, delta_y_px));
    } else {
        view.orbit(Vec2::new(delta_x_px, delta_y_px));
    }
    serde_json::to_string(&view).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn cadrs_camera_pan_json(view_json: &str, delta_x_px: f32, delta_y_px: f32) -> Result<String, JsValue> {
    let mut view: CadrsViewState =
        serde_json::from_str(view_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
    view.pan(Vec2::new(delta_x_px, delta_y_px));
    serde_json::to_string(&view).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn cadrs_camera_zoom_at_json(
    view_json: &str,
    factor: f32,
    cursor_offset_x_px: f32,
    cursor_offset_y_px: f32,
) -> Result<String, JsValue> {
    let mut view: CadrsViewState =
        serde_json::from_str(view_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
    view.zoom_at(factor, Vec2::new(cursor_offset_x_px, cursor_offset_y_px));
    serde_json::to_string(&view).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn cadrs_grid_step_for(scale: f32, min_spacing_px: f32) -> f32 {
    step_for_with_spacing(scale, min_spacing_px)
}

#[wasm_bindgen]
pub fn cadrs_run_fixture_json(input_json: &str) -> Result<String, JsValue> {
    let input: SharedCoreFixtureInput =
        serde_json::from_str(input_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let out = run_shared_core_fixture(input).map_err(|e| JsValue::from_str(&e))?;
    serde_json::to_string(&out).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ssx10_a11_shared_core_fixture_corpus() {
        if let (Ok(in_path), Ok(out_path)) = (
            std::env::var("THEOREM_SSX10_A11_CORPUS_IN"),
            std::env::var("THEOREM_SSX10_A11_CORPUS_OUT"),
        ) {
            let raw = std::fs::read_to_string(&in_path).expect("read fixture corpus");
            let inputs: Vec<SharedCoreFixtureInput> =
                serde_json::from_str(&raw).expect("parse fixture corpus");
            let outputs: Vec<SharedCoreFixtureOutput> = inputs
                .into_iter()
                .map(|inp| run_shared_core_fixture(inp).expect("execute fixture"))
                .collect();
            let serialized =
                serde_json::to_string_pretty(&outputs).expect("serialize fixture outputs");
            std::fs::write(&out_path, serialized).expect("write fixture outputs");
        } else {
            let out = run_shared_core_fixture(SharedCoreFixtureInput::GridStep {
                scale: 12.5,
                min_spacing_px: 36.0,
            })
            .expect("default grid step fixture");
            assert_eq!(out.grid_step, Some(500.0));
        }
    }
}
