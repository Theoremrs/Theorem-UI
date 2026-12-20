//! The table panel of the Theo Web terminal workbench (kind `table`).
//!
//! A table is a delimited file of the workspace, or a result somebody brought back from
//! another program. Its owner reads it, sorts and filters all of it and works out what is
//! pinned to it; the panel holds a few pages of rows ([`rows`]) and the row somebody picked,
//! by its key, so the same row stays picked in every order and is said to be hidden when a
//! filter leaves it out.
//!
//! Nothing that came with a file is ever run. A view file is read by the owner as data, and
//! what another program made is previewed, with what its rows are, before it is brought in.

mod panel;
mod rows;
mod text;

pub use panel::TablePanel;

use theorem_workbench_core::effect::EffectKind;
use theorem_workbench_core::ids::{Capability, PanelKind, ResourceKind};
use theorem_workbench_core::registry::{
    ActionDescriptor,
    ActionIntent::{self, Destroy, Focus, Start},
    BodyKind, CellSize, PanelDescriptor, Placement, Registry, RegistryError,
};
use theorem_workbench_core::semantics::Role;
use theorem_workbench_core::table::{LIST_ACTION, TABLE_KIND, TABLES, VIEW_ACTION};
use theorem_workbench_core::{OpenTarget, PanelFactories};

/// The kind the panel registers under.
pub const KIND: &str = TABLE_KIND;

/// The panel's actions, by id. `input` and `option` are what an agent gives; a person is
/// asked for them in the pane.
pub mod actions {
    use super::{LIST_ACTION, VIEW_ACTION};

    pub const OPEN: &str = LIST_ACTION;
    /// `option`: the key of the row.
    pub const PICK: &str = "table.pick";
    /// `input`: which rows, such as `peri_au < 0.5`.
    pub const FILTER: &str = "table.filter";
    pub const ALL_ROWS: &str = "table.all-rows";
    /// `option`: the column; the one the cursor is on when absent. `input`: `up`, `down` or
    /// `off`; the next of them when absent.
    pub const SORT: &str = "table.sort";
    /// `input`: `name = computation`.
    pub const PIN: &str = "table.pin";
    /// `option`: its name.
    pub const UNPIN: &str = "table.unpin";
    /// `input`: `name = number`, several with commas between them.
    pub const VALUES: &str = "table.values";
    pub const REVEAL: &str = "table.reveal";
    pub const INSPECT: &str = "table.inspect";
    pub const COMPARE: &str = "table.compare";
    pub const ABOUT: &str = "table.about";
    /// `input`: the exported file. `option`: the view file of the program that made it.
    pub const BRING: &str = "table.bring-back";
    pub const IMPORT: &str = "table.import";
    pub const FORGET: &str = "table.forget";
    pub const VIEWS: &str = "table.views";
    /// `option`: the id of the view.
    pub const VIEW: &str = VIEW_ACTION;
    /// `input`: its name.
    pub const SAVE_VIEW: &str = "table.save-view";
    /// `input`: the file.
    pub const LOAD_VIEW: &str = "table.load-view";
    /// `option`: the id of the view. `input`: the new file.
    pub const EXPORT_VIEW: &str = "table.export-view";
    pub const FORGET_VIEW: &str = "table.forget-view";
    /// `option`: the column that tells the rows apart.
    pub const KEY: &str = "table.key";
    /// `option`: the column.
    pub const HIDE: &str = "table.hide";
    pub const SHOW_ALL: &str = "table.show-columns";
    pub const WIDER: &str = "table.wider";
    pub const NARROWER: &str = "table.narrower";
    pub const REFER: &str = "table.add-to-theo";
    pub const FILE: &str = "table.file";
}

/// The registry entry for the panel, for a host that has an owner for tables.
#[must_use]
pub fn descriptor() -> PanelDescriptor {
    use actions as a;
    let local = |id: &str, title: &str| ActionDescriptor::local(id, title);
    let asks = |id: &str, title: &str, intent: ActionIntent, kind: EffectKind| {
        ActionDescriptor::new(id, title, intent).emits(kind)
    };
    let page = |id: &str, title: &str| asks(id, title, Start, EffectKind::TablePage);
    PanelDescriptor {
        kind: PanelKind::new(KIND),
        version: 1,
        title: "Table".to_owned(),
        icon: "table".to_owned(),
        body: BodyKind::Drawn,
        binding: ResourceKind::Table,
        actions: vec![
            ActionDescriptor::new(a::OPEN, "Tables brought back", Focus)
                .more()
                .glyph("\u{25a6}"),
            page(a::PICK, "Pick a row of the table by its key"),
            page(a::FILTER, "Filter the table"),
            page(a::ALL_ROWS, "Show every row of the table"),
            page(a::SORT, "Sort the table by this column"),
            page(a::PIN, "Pin a computation to the table"),
            page(a::UNPIN, "Remove a pinned computation"),
            page(a::VALUES, "Change the values the table's filter uses"),
            page(a::REVEAL, "Show the picked row"),
            local(a::INSPECT, "Show the whole of the picked row"),
            local(a::COMPARE, "Compare two rows of the table"),
            local(a::ABOUT, "Where this table comes from"),
            asks(
                a::BRING,
                "Bring a result back from another program",
                Start,
                EffectKind::TableImportPreview,
            ),
            asks(
                a::IMPORT,
                "Bring in the result that is previewed",
                Start,
                EffectKind::TableImport,
            ),
            asks(
                a::FORGET,
                "Forget a table that was brought back",
                Destroy,
                EffectKind::TableForget,
            )
            .human_only(),
            asks(
                a::VIEWS,
                "List the saved table views",
                Start,
                EffectKind::TableViewList,
            ),
            asks(
                a::VIEW,
                "Use a saved table view",
                Start,
                EffectKind::TableViewOpen,
            ),
            asks(
                a::SAVE_VIEW,
                "Save what the table shows as a view",
                Start,
                EffectKind::TableViewSave,
            ),
            asks(
                a::LOAD_VIEW,
                "Read a table view from a file",
                Start,
                EffectKind::TableViewLoad,
            ),
            asks(
                a::EXPORT_VIEW,
                "Write a table view to a file",
                Start,
                EffectKind::TableViewExport,
            ),
            asks(
                a::FORGET_VIEW,
                "Forget a saved table view",
                Destroy,
                EffectKind::TableViewForget,
            )
            .human_only(),
            asks(
                a::KEY,
                "Tell the rows apart by this column",
                Start,
                EffectKind::TableOpen,
            ),
            local(a::HIDE, "Hide this column"),
            local(a::SHOW_ALL, "Show every column"),
            local(a::WIDER, "Make this column wider"),
            local(a::NARROWER, "Make this column narrower"),
            local(a::REFER, "Add the picked row to the message to Theo"),
            local(a::FILE, "Open the table's file"),
        ],
        requires: vec![Capability::new(TABLES)],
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

/// Registers the panel's constructor, and as what opens a table.
pub fn register(factories: &mut PanelFactories) {
    factories.register(KIND, |state, _version| Box::new(TablePanel::restore(state)));
    factories.register_opener(KIND, |target| matches!(target, OpenTarget::Table { .. }));
}
