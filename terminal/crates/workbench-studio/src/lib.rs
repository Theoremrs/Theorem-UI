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

pub mod explorer;
pub mod fixed;
mod panel;

pub use panel::StudioPanel;

use theorem_workbench_core::ids::{Capability, PanelKind, ResourceKind};
use theorem_workbench_core::registry::{
    ActionDescriptor, ActionIntent::Focus, BodyKind, CellSize, KeyScope, PanelDescriptor,
    Placement, Registry, RegistryError,
};
use theorem_workbench_core::semantics::Role;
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

/// Registers the panel's kind in `registry`. Call it before building the `Model`.
pub fn extend_registry(registry: &mut Registry) -> Result<(), RegistryError> {
    registry.register(descriptor())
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
