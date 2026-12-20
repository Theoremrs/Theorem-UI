//! The history panel of the Theo Web terminal workbench (kind `lineage`).
//!
//! It begins with something somebody looks at: the lines of a file, a table that was brought
//! back, an object of a history that was exported, or everything that changed since they last
//! looked. Its owner reads what is recorded of it and says what came after what. A change that
//! nothing connects to the one above it is shown so, and a clock never decides.
//!
//! What would be without a change is worked out beside what is there. Only the person puts it
//! into the file, with one request that happens once however often it is sent. What went out
//! already is shown as it was recorded, and nothing is sent from here.

mod panel;

pub use panel::LineagePanel;

use theorem_workbench_core::effect::EffectKind;
use theorem_workbench_core::ids::{Capability, PanelKind, ResourceKind};
use theorem_workbench_core::lineage::{LINEAGE, LINEAGE_KIND, SINCE_ACTION};
use theorem_workbench_core::registry::{
    ActionDescriptor,
    ActionIntent::{Focus, Start},
    BodyKind, CellSize, PanelDescriptor, Placement, Registry, RegistryError,
};
use theorem_workbench_core::semantics::Role;
use theorem_workbench_core::{OpenTarget, PanelFactories};

/// The kind the panel registers under.
pub const KIND: &str = LINEAGE_KIND;

/// The panel's actions, by id. An `option` is what an agent gives; a person picks it in the
/// pane.
pub mod actions {
    use super::SINCE_ACTION;

    pub const OPEN: &str = SINCE_ACTION;
    /// `option`: the id of the change.
    pub const PICK: &str = "lineage.pick";
    pub const NEXT: &str = "lineage.next";
    pub const BACK: &str = "lineage.back";
    pub const CAUSE: &str = "lineage.cause";
    pub const RESULT: &str = "lineage.result";
    pub const DETAILS: &str = "lineage.details";
    /// `option`: the id of the other change.
    pub const COMPARE: &str = "lineage.compare";
    /// `option`: the id of the change; the picked one when absent.
    pub const LEAVE_OUT: &str = "lineage.leave-out";
    pub const WITHOUT: &str = "lineage.without";
    pub const KEEP_NOW: &str = "lineage.keep-now";
    pub const TAKE_BEFORE: &str = "lineage.take-before";
    pub const UNDECIDE: &str = "lineage.undecide";
    pub const APPLY: &str = "lineage.apply";
    pub const RECOMPUTE: &str = "lineage.recompute";
    pub const LINKS: &str = "lineage.links";
    pub const OBJECTS: &str = "lineage.objects";
    /// `option`: its name; the one of the picked change when absent.
    pub const OBJECT: &str = "lineage.object";
    pub const WHOLE: &str = "lineage.whole";
    pub const ABOUT: &str = "lineage.about";
    pub const REFER: &str = "lineage.add-to-theo";
    pub const FILE: &str = "lineage.file";
    pub const REVISION: &str = "lineage.revision";
    pub const HISTORY: &str = "lineage.history";
    pub const AGAIN: &str = "lineage.read-again";
    pub const SEEN: &str = "lineage.seen";
}

/// The registry entry for the panel, for a host that has an owner for histories.
#[must_use]
pub fn descriptor() -> PanelDescriptor {
    use actions as a;
    let local = |id: &str, title: &str| ActionDescriptor::local(id, title);
    let asks = |id: &str, title: &str, kind: EffectKind| {
        ActionDescriptor::new(id, title, Start).emits(kind)
    };
    let goes = |id: &str, title: &str| asks(id, title, EffectKind::LineageShow);
    let tries = |id: &str, title: &str| asks(id, title, EffectKind::LineageWithout);
    let reads = |id: &str, title: &str| asks(id, title, EffectKind::LineageOpen);
    PanelDescriptor {
        kind: PanelKind::new(KIND),
        version: 1,
        title: "How it got here".to_owned(),
        icon: "history".to_owned(),
        body: BodyKind::Drawn,
        binding: ResourceKind::Lineage,
        actions: vec![
            ActionDescriptor::new(a::OPEN, "What changed while I was away?", Focus)
                .more()
                .glyph("\u{25f7}"),
            goes(a::PICK, "Pick a change by its id"),
            goes(a::NEXT, "Step to the next change"),
            goes(a::BACK, "Step back to the change before"),
            goes(a::CAUSE, "Go to what this change came from"),
            goes(a::RESULT, "Go to what came of this change"),
            local(a::DETAILS, "Show all that is known of this change"),
            asks(
                a::COMPARE,
                "Compare two changes",
                EffectKind::LineageCompare,
            ),
            local(
                a::LEAVE_OUT,
                "Leave this change out of the preview, or take it back in",
            ),
            tries(a::WITHOUT, "Show what would be without this change"),
            tries(
                a::KEEP_NOW,
                "Where the texts disagree, keep what is there now",
            ),
            tries(
                a::TAKE_BEFORE,
                "Where the texts disagree, take what was there before",
            ),
            tries(a::UNDECIDE, "Decide the last disagreement again"),
            asks(
                a::APPLY,
                "Write the previewed text into the file",
                EffectKind::LineageApply,
            )
            .human_only(),
            asks(
                a::RECOMPUTE,
                "Work this result out again",
                EffectKind::LineageRecompute,
            ),
            local(a::LINKS, "Show what this change is connected to"),
            local(a::OBJECTS, "Show how everything in this history ended up"),
            reads(a::OBJECT, "Only the history of this object"),
            reads(a::WHOLE, "The whole history again"),
            local(a::ABOUT, "Where this history is read from"),
            local(a::REFER, "Add this to the message to Theo"),
            local(a::FILE, "Open the file"),
            local(a::REVISION, "Open the file as it was at this commit"),
            local(a::HISTORY, "How did this file get here?"),
            reads(a::AGAIN, "Read the history again"),
            asks(a::SEEN, "I have seen these", EffectKind::LineageSeen).human_only(),
        ],
        requires: vec![Capability::new(LINEAGE)],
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

/// Registers the panel's constructor, and as what opens a history.
pub fn register(factories: &mut PanelFactories) {
    factories.register(KIND, |state, _version| {
        Box::new(LineagePanel::restore(state))
    });
    factories.register_opener(KIND, |target| matches!(target, OpenTarget::Lineage { .. }));
}
