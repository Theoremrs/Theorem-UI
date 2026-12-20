//! A table as its owner reports it, a page at a time.
//!
//! The owner reads the file, keeps what it computed and decides what a filter
//! or a computation means. A view holds a few pages of rows and the row
//! somebody picked, by its key, so the same row is picked whatever the order.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::agent::ActionArgs;
use crate::effect::Effect;
use crate::ids::{ActionId, Actor, PanelInstanceId, PanelKind, ResourceRef};
use crate::model::Model;
use crate::panel::OpenTarget;
use crate::registry::{ActionIntent, Availability, Chooses, PickerRow};

/// Tables that were brought back from another program are called this and an
/// id. Every other table is called by its path in the workspace.
pub const DERIVED: &str = "derived:";

/// The host reads tables.
pub const TABLES: &str = "tables.open";

/// The action that uses a saved view, by its id after this.
pub(crate) const VIEW_USE: &str = "table.view/";

/// Shows the tables that were brought back, beside any that is open.
pub const LIST_ACTION: &str = "table.open";

/// The table panel's own action for it: `option` is the id.
pub const VIEW_ACTION: &str = "table.view";

/// The kind of the pane that shows a table.
pub const TABLE_KIND: &str = "table";

/// Whether the file at `path` is one the owner reads as a table.
#[must_use]
pub fn is_table_file(path: &str) -> bool {
    let extension = std::path::Path::new(path)
        .extension()
        .and_then(|it| it.to_str());
    extension.is_some_and(|it| it.eq_ignore_ascii_case("csv") || it.eq_ignore_ascii_case("tsv"))
}

// ---- what is asked ----

/// A table, and the column somebody chose to tell its rows apart.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TableRef {
    pub table: String,
    /// Absent: the column the owner finds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub key: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TableSort {
    /// A column of the table, or a pinned computation.
    pub column: String,
    #[serde(default)]
    pub descending: bool,
}

/// A computation shown as a column. What is kept is the expression; the owner
/// works its values out again when a row it reads changes.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TablePin {
    pub name: String,
    pub expression: String,
}

/// Which rows, in what order, with which computations.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TableQuery {
    /// In the owner's own words: `peri_au < 0.5 and days > 300`. Empty: every row.
    #[serde(default)]
    pub filter: String,
    /// The values of the `$names` in the filter and the computations.
    #[serde(default)]
    pub parameters: BTreeMap<String, f64>,
    #[serde(default)]
    pub sort: Vec<TableSort>,
    #[serde(default)]
    pub pins: Vec<TablePin>,
}

/// One row: by its key, or in a table without one by its place in the revision
/// somebody saw it in.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(untagged)]
pub enum TablePick {
    Key { key: String },
    Place { row: u32, revision: String },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TablePageAsk {
    pub table: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub key: Option<String>,
    #[serde(default)]
    pub query: TableQuery,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub offset: u64,
    pub limit: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub selected: Option<TablePick>,
    /// Answer the rows around the picked one, when it is among them.
    #[serde(default)]
    pub reveal: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TableImportAsk {
    /// The exported file, by its path in the workspace.
    pub file: String,
    /// The table it was made from.
    pub from: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub from_key: Option<String>,
    /// The revision of that table somebody was looking at.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub seen: Option<String>,
    /// A view file of the program that made it, by its path. It is kept and
    /// described, never run.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub recipe: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub title: Option<String>,
    /// What the preview was of. An import without it is refused.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub previewed: Option<TablePreviewed>,
}

/// The revisions of the two files a preview compared.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TablePreviewed {
    pub export: String,
    pub source: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TableViewUse {
    pub view: String,
    pub table: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub key: Option<String>,
    #[serde(default)]
    pub parameters: BTreeMap<String, f64>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TableViewSave {
    pub name: String,
    pub table: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub key: Option<String>,
    pub query: TableQuery,
    #[serde(default)]
    pub hidden: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TableViewLoad {
    pub file: String,
    pub table: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub key: Option<String>,
    /// Keep what a file from before views had a version would become.
    #[serde(default)]
    pub migrate: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TableViewExport {
    pub view: String,
    /// A file of the workspace that is not there yet.
    pub file: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TableViewRef {
    pub view: String,
}

// ---- what is answered ----

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum TableValueKind {
    Integer,
    Number,
    Flag,
    Text,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TableColumn {
    pub name: String,
    pub kind: TableValueKind,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TableInfo {
    pub table: String,
    pub title: String,
    pub revision: String,
    pub columns: Vec<TableColumn>,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub rows: u64,
    /// The column that tells the rows apart.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub key: Option<String>,
    /// Why there is none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub key_problem: Option<String>,
    /// Where it came from, for one that was brought back.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub derived: Option<TableDerived>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TableRow {
    /// Its place in the file, from 0.
    pub row: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub key: Option<String>,
    /// As the file has them, then the pinned computations.
    pub cells: Vec<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum TablePickState {
    Shown,
    /// It is there, and the filter leaves it out.
    Filtered,
    /// No row has that key any more.
    Gone,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TablePicked {
    pub state: TablePickState,
    /// Where it is among the rows the filter leaves.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional, type = "number"))]
    pub place: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub row: Option<TableRow>,
}

/// How many of a computation's values this page needed worked out, and how many
/// were known.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TableReceipt {
    pub name: String,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub evaluated: u64,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub reused: u64,
}

/// What the owner holds of every table, and the most it may, in bytes.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TableMemory {
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub bytes: u64,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub limit: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TablePage {
    pub table: String,
    pub revision: String,
    /// Rows in the table, and rows the filter leaves.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub total: u64,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub matched: u64,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub offset: u64,
    pub rows: Vec<TableRow>,
    #[serde(default)]
    pub receipts: Vec<TableReceipt>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub selected: Option<TablePicked>,
    pub memory: TableMemory,
}

/// What the rows of a table that was brought back are.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum TableLink {
    /// Rows of the table it was made from, by their key.
    Rows,
    /// Each stands for several rows, or lost its key.
    Aggregate,
    /// Rows with keys that are not that table's.
    Unlinked,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TableSource {
    pub table: String,
    pub title: String,
    pub revision: String,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub rows: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub key: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TableExport {
    pub file: String,
    pub revision: String,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub rows: u64,
    pub columns: Vec<TableColumn>,
}

/// A view file of the program that made a result: described, never run.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TableRecipe {
    pub file: String,
    pub name: String,
    pub steps: Vec<String>,
    /// Whether the file is known not to hold all that was done.
    pub incomplete: bool,
    pub why: String,
}

/// A result somebody brought back from another program, or would.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TableDerived {
    pub table: String,
    pub title: String,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub made_at_ms: u64,
    pub source: TableSource,
    pub export: TableExport,
    pub link: TableLink,
    pub why: String,
    pub coverage: String,
    pub notes: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub recipe: Option<TableRecipe>,
}

/// The tables that were brought back, the newest first.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TableList {
    pub tables: Vec<TableDerived>,
    /// The ids of those that are there and cannot be read.
    #[serde(default)]
    pub unreadable: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TableParameter {
    pub name: String,
    pub value: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub least: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub most: Option<f64>,
}

/// A saved view: data that the owner reads, never code.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TableView {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub parameters: Vec<TableParameter>,
    #[serde(default)]
    pub filter: String,
    #[serde(default)]
    pub sort: Vec<TableSort>,
    #[serde(default)]
    pub pins: Vec<TablePin>,
    #[serde(default)]
    pub hidden: Vec<String>,
    /// What it shows, in words.
    #[serde(default)]
    pub fallback: String,
    /// Why it cannot be used on the table it was listed for.
    #[serde(default)]
    pub unfit: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TableViews {
    pub views: Vec<TableView>,
    #[serde(default)]
    pub unreadable: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TableViewAnswer {
    pub view: TableView,
    /// What the view asks of the table, with the values it was given.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub query: Option<TableQuery>,
    /// It was read from a file older than versions, and this is what it would
    /// be, or is when it was kept.
    #[serde(default)]
    pub migrated: bool,
    #[serde(default)]
    pub kept: bool,
}

impl Model {
    /// The table in the file the panel shows, or why there is none.
    pub(crate) fn table_file(&self, panel: Option<&PanelInstanceId>) -> Result<OpenTarget, String> {
        let bound = panel
            .and_then(|id| self.panels.get(id))
            .map(|entry| entry.binding().resource);
        match bound {
            Some(ResourceRef::Document {
                workspace,
                resource_id,
            }) if is_table_file(&resource_id) => Ok(OpenTarget::Table {
                workspace,
                table: resource_id,
            }),
            Some(ResourceRef::Document { .. }) => {
                Err("Theorem reads CSV and TSV files as tables.".to_owned())
            }
            _ => Err("Focus an open CSV or TSV file first.".to_owned()),
        }
    }

    /// The saved views by their names, for the panel the command list is about.
    pub(crate) fn table_view_rows(&self, target: Option<&PanelInstanceId>) -> Vec<PickerRow> {
        let on_table = target
            .and_then(|id| self.panels.get(id))
            .is_some_and(|entry| entry.kind.as_str() == TABLE_KIND && entry.available);
        let kind = PanelKind::new(TABLE_KIND);
        if !on_table || self.registry.get(&kind).is_none() {
            return vec![];
        }
        self.table_views
            .iter()
            .map(|(id, name)| PickerRow {
                action: ActionId::new(format!("{VIEW_USE}{id}")),
                panel: kind.clone(),
                title: format!("Table view: {name}"),
                intent: ActionIntent::Local,
                availability: Availability::Available,
                pinned: false,
                chooses: Chooses::Opens,
                pinnable: false,
                shortcut: None,
                glyph: None,
            })
            .collect()
    }

    /// Use a saved view on the table that is shown, for whoever asked.
    pub(crate) fn use_table_view(
        &mut self,
        view: &str,
        actor: &Actor,
        on: Option<PanelInstanceId>,
    ) -> Vec<Effect> {
        let args = ActionArgs {
            input: None,
            option: Some(view.to_owned()),
        };
        let before = std::mem::replace(&mut self.acting_args, args);
        let effects = self.run_action(ActionId::new(VIEW_ACTION), actor.clone(), on);
        self.acting_args = before;
        effects
    }
}
