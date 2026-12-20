//! The linked-work panel of the Theo Web terminal workbench (kind `work`).
//!
//! It shows what was asked for, the tasks that serve it, the code they wrote, the exact builds
//! that came of it, where those run, and who was seen calling them: as a graph, or as a list of
//! the same things under the same ids. A build that runs and was never called is shown so,
//! however healthy it is.
//!
//! Where a box is drawn is only this view's business, and moving one asks nobody for anything.
//! That one thing leads to another is a relation in a file. It is previewed first, and only the
//! person writes it.

mod panel;

pub use panel::WorkPanel;

use theorem_workbench_core::effect::EffectKind;
use theorem_workbench_core::ids::{Capability, PanelKind, ResourceKind};
use theorem_workbench_core::registry::{
    ActionDescriptor,
    ActionIntent::{Focus, Start},
    BodyKind, CellSize, PanelDescriptor, Placement, Registry, RegistryError,
};
use theorem_workbench_core::semantics::Role;
use theorem_workbench_core::work::{LIST_ACTION, WORK, WORK_KIND};
use theorem_workbench_core::{OpenTarget, PanelFactories};

/// The kind the panel registers under.
pub const KIND: &str = WORK_KIND;

/// The panel's actions, by id. An `option` is what an agent gives; a person picks it in the
/// pane.
pub mod actions {
    use super::LIST_ACTION;

    pub const OPEN: &str = LIST_ACTION;
    /// `option`: the id of the thing.
    pub const PICK: &str = "work.pick";
    pub const OPEN_ONE: &str = "work.open-one";
    pub const DETAILS: &str = "work.details";
    pub const LINKS: &str = "work.links";
    pub const CALL: &str = "work.first-call";
    pub const BACK: &str = "work.back";
    pub const LIST: &str = "work.as-list";
    /// `option`: words that each have to be in it. None shows everything.
    pub const FILTER: &str = "work.filter";
    /// `option`: `left`, `right`, `up` or `down`.
    pub const MOVE: &str = "work.move";
    pub const PUT_BACK: &str = "work.put-back";
    pub const FILE: &str = "work.file";
    pub const REVISION: &str = "work.revision";
    pub const HISTORY: &str = "work.history";
    /// `option`: the id of the other thing.
    pub const RELATE: &str = "work.relate";
    pub const WRITE: &str = "work.write";
    pub const REFER: &str = "work.add-to-theo";
    pub const ABOUT: &str = "work.about";
    pub const AGAIN: &str = "work.read-again";
}

/// The registry entry for the panel, for a host that has an owner for linked work.
#[must_use]
pub fn descriptor() -> PanelDescriptor {
    use actions as a;
    let local = |id: &str, title: &str| ActionDescriptor::local(id, title);
    let asks = |id: &str, title: &str, kind: EffectKind| {
        ActionDescriptor::new(id, title, Start).emits(kind)
    };
    let goes = |id: &str, title: &str| asks(id, title, EffectKind::WorkShow);
    PanelDescriptor {
        kind: PanelKind::new(KIND),
        version: 1,
        title: "Linked work".to_owned(),
        icon: "workflow".to_owned(),
        body: BodyKind::Drawn,
        binding: ResourceKind::Work,
        actions: vec![
            ActionDescriptor::new(a::OPEN, "Linked work", Focus)
                .more()
                .glyph("\u{25eb}"),
            goes(a::PICK, "Pick something by its id"),
            local(a::OPEN_ONE, "Open this linked work"),
            local(a::DETAILS, "Show all that is known of this"),
            local(a::LINKS, "Show what this is linked to"),
            goes(a::CALL, "Go to the first verified call of this build"),
            goes(a::BACK, "Go back to what this was reached from"),
            local(a::LIST, "Show linked work as a list, or as a graph"),
            goes(a::FILTER, "Filter linked work"),
            local(a::MOVE, "Move this box, in this view only"),
            local(a::PUT_BACK, "Put every box back where it was"),
            local(a::FILE, "Open the file of this"),
            local(a::REVISION, "Open the file as it was at this revision"),
            local(a::HISTORY, "How did the file of this get here?"),
            asks(
                a::RELATE,
                "Preview that this leads to something else, or no longer does",
                EffectKind::WorkRelate,
            ),
            asks(
                a::WRITE,
                "Write the previewed relation into its file",
                EffectKind::WorkWrite,
            )
            .human_only(),
            local(a::REFER, "Add this to the message to Theo"),
            local(a::ABOUT, "Where linked work is read from"),
            asks(a::AGAIN, "Read linked work again", EffectKind::WorkOpen)
                .emits(EffectKind::WorkList),
        ],
        requires: vec![Capability::new(WORK)],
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
///
/// # Errors
///
/// The kind, or one of its actions, is registered already.
pub fn extend_registry(registry: &mut Registry) -> Result<(), RegistryError> {
    registry.register(descriptor())
}

/// Registers the panel's constructor, and as what opens linked work.
pub fn register(factories: &mut PanelFactories) {
    factories.register(KIND, |state, _version| Box::new(WorkPanel::restore(state)));
    factories.register_opener(KIND, |target| matches!(target, OpenTarget::Work { .. }));
}
