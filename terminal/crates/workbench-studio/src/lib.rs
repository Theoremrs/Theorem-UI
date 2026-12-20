//! The Simulation Studio panel of the Theo Web terminal workbench.
//!
//! Studio is one panel kind, `studio`, in the workbench's own panel registry: it opens as
//! a pane in the approved workspace (`OpenTarget::Studio`, or the picker's Studio row) and
//! its viewport is that pane's whole body. It introduces no shell, layout system,
//! composer, title, tab strip or roster of its own.
//!
//! The first view is the Fractal Explorer ([`explorer`]): an escape-time Mandelbrot or
//! Julia computation in fixed-point integer arithmetic ([`fixed`]), so a native build and
//! the wasm build compute the same bits, drawn to half-block cells.
//!
//! The second is the orbit (kind `orbit`, [`OrbitPanel`]): a run of two bodies whose
//! conditions and clock an owner keeps, drawn in Braille dots with its numbers beside it
//! ([`orbit`]). It is a kind of its own because it needs that owner, which the explorer
//! does not.

pub mod explorer;
pub mod fixed;
pub mod orbit;
mod orbit_panel;
mod panel;

pub use orbit_panel::OrbitPanel;
pub use panel::StudioPanel;

use theorem_workbench_core::effect::EffectKind;
use theorem_workbench_core::ids::{Capability, PanelKind, ResourceKind};
use theorem_workbench_core::registry::{
    ActionDescriptor,
    ActionIntent::{self, Destroy, Focus, Start},
    BodyKind, CellSize, KeyScope, PanelDescriptor, Placement, Registry, RegistryError,
};
use theorem_workbench_core::semantics::Role;
use theorem_workbench_core::studio::run_of;
use theorem_workbench_core::{OpenTarget, PanelFactories};

/// The kind the panel registers under.
pub const KIND: &str = "studio";
/// The view the Fractal Explorer is named by in an `OpenTarget` and a saved layout.
pub const VIEW: &str = "fractal";

/// The panel's actions, by id. Each is delivered to it as `PanelMsg::Action`.
pub mod actions {
    pub const OPEN: &str = "studio.open";
    pub const PAN_LEFT: &str = "studio.pan-left";
    pub const PAN_RIGHT: &str = "studio.pan-right";
    pub const PAN_UP: &str = "studio.pan-up";
    pub const PAN_DOWN: &str = "studio.pan-down";
    pub const ZOOM_IN: &str = "studio.zoom-in";
    pub const ZOOM_OUT: &str = "studio.zoom-out";
    pub const ITERATIONS_UP: &str = "studio.iterations-up";
    pub const ITERATIONS_DOWN: &str = "studio.iterations-down";
    pub const FAMILY: &str = "studio.family";
    pub const PALETTE: &str = "studio.palette";
    pub const RESET: &str = "studio.reset";
}

/// The registry entry for the panel kind. It needs nothing of the host: the
/// computation is its own, and it emits no effect.
pub fn descriptor() -> PanelDescriptor {
    use actions::*;
    let local = |id: &str, title: &str| ActionDescriptor::local(id, title);
    PanelDescriptor {
        kind: PanelKind::new(KIND),
        version: 1,
        title: "Studio".to_owned(),
        icon: "flask".to_owned(),
        body: BodyKind::Drawn,
        binding: ResourceKind::Studio,
        actions: vec![
            ActionDescriptor::new(OPEN, "Studio", Focus)
                .more()
                .glyph("\u{25c8}")
                .key("Mod+Alt+U", KeyScope::Global),
            local(PAN_LEFT, "Move the view left"),
            local(PAN_RIGHT, "Move the view right"),
            local(PAN_UP, "Move the view up"),
            local(PAN_DOWN, "Move the view down"),
            local(ZOOM_IN, "Zoom in"),
            local(ZOOM_OUT, "Zoom out"),
            local(ITERATIONS_UP, "Double the iteration limit"),
            local(ITERATIONS_DOWN, "Halve the iteration limit"),
            local(FAMILY, "Switch between Mandelbrot and Julia"),
            local(PALETTE, "Next palette"),
            local(RESET, "Return to the family's home view"),
        ],
        requires: Vec::<Capability>::new(),
        min_size: CellSize { cols: 24, rows: 6 },
        default_placement: Placement::Main,
        theme_roles: ["chrome.bg", "chrome.text"]
            .iter()
            .map(|r| (*r).to_owned())
            .collect(),
        semantic_role: Role::Region,
    }
}

/// The kind the orbit registers under. Its views are `orbit`, the workspace's own run,
/// and `orbit/<run id>`.
pub const ORBIT_KIND: &str = "orbit";

/// The orbit's actions, by id.
pub mod orbit_actions {
    pub const OPEN: &str = "orbit.open";
    pub const PLAY: &str = "orbit.play";
    pub const PAUSE: &str = "orbit.pause";
    pub const STEP: &str = "orbit.step";
    pub const RESET: &str = "orbit.reset";
    /// `input`: the new eccentricity. Asked for in the pane when a person gives none.
    pub const BRANCH: &str = "orbit.branch";
    pub const RUNS: &str = "orbit.runs";
    /// `option`: the run's id; the one it was made from when absent.
    pub const COMPARE: &str = "orbit.compare";
    /// `input`: the name. What the run has different from the one compared
    /// with, or the one it was made from, is saved under it.
    pub const SAVE: &str = "orbit.transformation.save";
    /// `option`: the saved transformation to preview; they are listed when
    /// absent.
    pub const TRANSFORMATION: &str = theorem_workbench_core::studio::TRANSFORMATION_ACTION;
    pub const APPLY: &str = "orbit.transformation.apply";
    pub const FORGET: &str = "orbit.transformation.forget";
    pub const END: &str = "orbit.end";
    pub const ANOTHER: &str = "orbit.another-view";
    /// `option`: the case's name; the next one when absent.
    pub const CASE: &str = "orbit.case";
    pub const BODY: &str = "orbit.body";
    pub const ALL: &str = "orbit.one-or-all";
    pub const NUMBERS: &str = "orbit.numbers";
    pub const TURN_LEFT: &str = "orbit.turn-left";
    pub const TURN_RIGHT: &str = "orbit.turn-right";
    pub const TILT_UP: &str = "orbit.tilt-up";
    pub const TILT_DOWN: &str = "orbit.tilt-down";
    pub const ZOOM_IN: &str = "orbit.zoom-in";
    pub const ZOOM_OUT: &str = "orbit.zoom-out";
    pub const HOME: &str = "orbit.home";
    pub const BACK: &str = "orbit.look-back";
    pub const FORWARD: &str = "orbit.look-forward";
    pub const NOW: &str = "orbit.now";
}

/// The registry entry for the orbit, for a host that has an owner for its runs.
pub fn orbit_descriptor() -> PanelDescriptor {
    use orbit_actions::*;
    let local = |id: &str, title: &str| ActionDescriptor::local(id, title);
    let active = |id: &str, title: &str, intent: ActionIntent, kind: EffectKind| {
        ActionDescriptor::new(id, title, intent).emits(kind)
    };
    let control = |id: &str, title: &str| active(id, title, Start, EffectKind::StudioRunControl);
    PanelDescriptor {
        kind: PanelKind::new(ORBIT_KIND),
        version: 1,
        title: "Orbit".to_owned(),
        icon: "flask".to_owned(),
        body: BodyKind::Drawn,
        binding: ResourceKind::Studio,
        actions: vec![
            ActionDescriptor::new(OPEN, "Orbit", Focus)
                .more()
                .glyph("\u{25cc}"),
            control(PLAY, "Play the orbit run"),
            control(PAUSE, "Pause the orbit run"),
            control(STEP, "Take one step of the orbit run"),
            control(RESET, "Return the orbit run to its start"),
            active(
                BRANCH,
                "Branch the orbit run with another eccentricity",
                Start,
                EffectKind::StudioRunBranch,
            ),
            active(
                RUNS,
                "List the orbit runs",
                Start,
                EffectKind::StudioRunList,
            ),
            active(
                COMPARE,
                "Compare the orbit run with the one it was made from",
                Start,
                EffectKind::StudioRunList,
            ),
            active(
                SAVE,
                "Save what the orbit run has different as a transformation",
                Start,
                EffectKind::StudioTransformationSave,
            ),
            active(
                TRANSFORMATION,
                "Preview a saved transformation on the orbit run",
                Start,
                EffectKind::StudioTransformationPreview,
            )
            .emits(EffectKind::StudioTransformationList),
            active(
                APPLY,
                "Make the orbit run that is previewed",
                Start,
                EffectKind::StudioTransformationApply,
            ),
            active(
                FORGET,
                "Forget a saved transformation",
                Destroy,
                EffectKind::StudioTransformationRemove,
            )
            .human_only(),
            active(
                END,
                "End the orbit run for good",
                Destroy,
                EffectKind::StudioRunEnd,
            )
            .human_only(),
            local(ANOTHER, "Open another view of the orbit run"),
            local(CASE, "Next orbit case"),
            local(BODY, "Show the other body's values"),
            local(ALL, "Show one orbit case or all"),
            local(NUMBERS, "Show the orbit as numbers only"),
            local(TURN_LEFT, "Turn the orbit left"),
            local(TURN_RIGHT, "Turn the orbit right"),
            local(TILT_UP, "See the orbit from higher up"),
            local(TILT_DOWN, "See the orbit from lower down"),
            local(ZOOM_IN, "Zoom into the orbit"),
            local(ZOOM_OUT, "Zoom out of the orbit"),
            local(HOME, "Return to the orbit's first view"),
            local(BACK, "Look back one step"),
            local(FORWARD, "Look forward one step"),
            local(NOW, "Stop looking back"),
        ],
        requires: vec![Capability::new("studio.run.open")],
        min_size: CellSize { cols: 24, rows: 6 },
        default_placement: Placement::Main,
        theme_roles: ["chrome.bg", "chrome.text", "chrome.muted"]
            .iter()
            .map(|r| (*r).to_owned())
            .collect(),
        semantic_role: Role::Region,
    }
}

/// Registers the panel's kind in `registry`. Call it before building the `Model`.
pub fn extend_registry(registry: &mut Registry) -> Result<(), RegistryError> {
    registry.register(descriptor())
}

/// Registers the orbit's kind in `registry`.
pub fn extend_registry_with_orbit(registry: &mut Registry) -> Result<(), RegistryError> {
    registry.register(orbit_descriptor())
}

/// Registers the orbit's constructor, and as what opens its Studio views.
pub fn register_orbit(factories: &mut PanelFactories) {
    factories.register(ORBIT_KIND, |state, _version| {
        Box::new(OrbitPanel::restore(state))
    });
    factories.register_opener(ORBIT_KIND, |target| {
        matches!(
            target,
            OpenTarget::Studio { view, .. } | OpenTarget::StudioView { view, .. }
                if run_of(view).is_some()
        )
    });
}

/// Whether `target` is a Studio view this build serves.
fn serves(target: &OpenTarget) -> bool {
    matches!(target, OpenTarget::Studio { view, .. } if view == VIEW)
}

/// Registers the panel's constructor, and as what opens a Studio target.
pub fn register(factories: &mut PanelFactories) {
    factories.register(KIND, |state, _version| {
        Box::new(StudioPanel::restore(state))
    });
    factories.register_opener(KIND, serves);
}
