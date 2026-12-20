//! How something came to be what it is, as its owner reads it from what is
//! recorded.
//!
//! The owner reads the commits, the recorded edits, the disk and the receipts
//! again for every question, and keeps none of it. A view holds one answer and
//! the change somebody picked in it, by its id.
//!
//! One change comes after another only when something says so. Two that nothing
//! connects are in no known order, whatever their clocks say.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::ids::{PanelInstanceId, ResourceRef};
use crate::model::Model;
use crate::panel::OpenTarget;
use crate::table::DERIVED;

/// The host tells how things got to be what they are.
pub const LINEAGE: &str = "changes.of";

/// The kind of the pane that shows it.
pub const LINEAGE_KIND: &str = "lineage";

/// Shows what changed since somebody last looked.
pub const SINCE_ACTION: &str = "lineage.open";

/// What [`LineageTarget::what`] is when it is about everything that changed
/// since somebody last looked.
pub const NEWS: &str = "workspace";

const FILE: &str = "file:";
const LEDGER: &str = "ledger:";
const TABLE: &str = "table:";

// ---- what is asked ----

/// What somebody wants the history of.
#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LineageTarget {
    /// `file:<path>`, `ledger:<path>` for a history somebody exported,
    /// `table:<table>` for one that was brought back, or [`NEWS`].
    pub what: String,
    /// Only what explains these lines of a file, from 1, both included.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub lines: Option<(u32, u32)>,
    /// Only what explains this object of a history file, and what it led to.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub object: Option<String>,
}

impl LineageTarget {
    /// Everything that changed since somebody last looked.
    #[must_use]
    pub fn news() -> Self {
        Self::of(NEWS.to_owned())
    }

    #[must_use]
    pub fn file(path: &str) -> Self {
        Self::of(format!("{FILE}{path}"))
    }

    /// A history somebody exported, by the path of its file.
    #[must_use]
    pub fn ledger(path: &str) -> Self {
        Self::of(format!("{LEDGER}{path}"))
    }

    /// A table that was brought back from another program.
    #[must_use]
    pub fn table(table: &str) -> Self {
        Self::of(format!("{TABLE}{table}"))
    }

    fn of(what: String) -> Self {
        Self {
            what,
            lines: None,
            object: None,
        }
    }

    #[must_use]
    pub fn is_news(&self) -> bool {
        self.what == NEWS || self.what.is_empty()
    }

    /// The file of the workspace it is about, or is read from.
    #[must_use]
    pub fn path(&self) -> Option<&str> {
        self.what
            .strip_prefix(FILE)
            .or_else(|| self.what.strip_prefix(LEDGER))
    }

    /// The same without the lines or the object it was narrowed to.
    #[must_use]
    pub fn whole(&self) -> Self {
        Self::of(self.what.clone())
    }
}

/// One change of a history.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LineageOne {
    pub target: LineageTarget,
    pub change: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LineageTwo {
    pub target: LineageTarget,
    pub from: String,
    pub to: String,
}

/// Which of two texts to have where they disagree.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum LineageChoice {
    /// What is there now.
    Now,
    /// What was there before the change.
    Before,
}

/// What would be, without some changes.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LineageWithout {
    pub target: LineageTarget,
    pub without: Vec<String>,
    /// For each place where the texts disagree, in their order. The ones after
    /// the last are not decided yet.
    #[serde(default)]
    pub choices: Vec<LineageChoice>,
}

/// Put what was previewed into the file.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LineageApply {
    pub target: LineageTarget,
    pub without: Vec<String>,
    #[serde(default)]
    pub choices: Vec<LineageChoice>,
    /// The text it was previewed over, and the one it would become.
    pub from: String,
    pub to: String,
    /// The same one for every try of the same change: asked twice, it happens
    /// once.
    pub request: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LineageSeen {
    /// [`Lineage::cursor`] of the answer that was seen.
    pub cursor: String,
}

// ---- what is answered ----

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum LineageKind {
    Set,
    /// Worked out from something else.
    Derive,
    /// Something went out, and that cannot be taken back.
    Receipt,
    /// Nothing is known here but that something is missing.
    Gap,
}

/// What a change is known from. These are never the same thing: a commit says
/// what was before and after, not how it was typed.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum LineageHow {
    Committed,
    /// Its owner recorded the operation when it happened.
    Recorded,
    /// Only the result was seen, on disk.
    Seen,
    /// A history file says so.
    Listed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum LineageStanding {
    Sound,
    /// Its record does not hold together, so nothing is built on it.
    Disputed,
    /// Its source has started over since.
    Superseded,
    Missing,
}

/// Whether what a change made can be made again.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum LineageAgain {
    /// The result was kept.
    Snapshot,
    /// What was replaced was kept with what replaced it.
    Patch,
    /// It can be worked out again from its inputs.
    Computation,
    /// It happened, and that is all there is.
    Observed,
    Missing,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LineageReplay {
    pub class: LineageAgain,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub engine: Option<String>,
    pub why: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LineageField {
    pub name: String,
    /// Null where there was none, or nobody knows.
    #[serde(default)]
    #[cfg_attr(feature = "ts", ts(type = "unknown"))]
    pub before: Value,
    #[serde(default)]
    #[cfg_attr(feature = "ts", ts(type = "unknown"))]
    pub after: Value,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LineageChange {
    pub id: String,
    pub source: String,
    #[serde(default)]
    pub epoch: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub cursor: Option<String>,
    pub object: String,
    pub kind: LineageKind,
    pub how: LineageHow,
    pub standing: LineageStanding,
    pub title: String,
    #[serde(default)]
    pub op: String,
    #[serde(default)]
    pub actor: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(type = "number", optional))]
    pub at_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub before: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub after: Option<String>,
    /// What it continues.
    pub parents: Vec<String>,
    /// What it was made from.
    pub inputs: Vec<String>,
    pub fields: Vec<LineageField>,
    #[serde(default)]
    pub evidence: String,
    pub replay: LineageReplay,
    #[serde(default)]
    pub note: String,
    /// Known to come after the one listed before it.
    pub follows: bool,
    /// Its clock is before that of something it depends on.
    pub early: bool,
    /// How many records it stands for.
    pub records: u32,
}

/// How an object is after everything that is known of it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LineageObject {
    pub name: String,
    /// The change it is at.
    pub change: String,
    pub fields: Vec<LineageField>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LineageSource {
    pub name: String,
    pub how: LineageHow,
    /// How far it was read.
    #[serde(default)]
    pub through: String,
}

/// `lineageOpen`, and `lineageSince`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct Lineage {
    pub target: LineageTarget,
    pub title: String,
    #[serde(default)]
    pub scope: String,
    /// Each after everything it is known to come after.
    pub changes: Vec<LineageChange>,
    #[serde(default)]
    pub objects: Vec<LineageObject>,
    #[serde(default)]
    pub sources: Vec<LineageSource>,
    #[serde(default)]
    pub notes: Vec<String>,
    /// Whether a change can be taken out of what is there now.
    #[serde(default)]
    pub applies: bool,
    /// What is said back when this answer was seen. Only `lineageSince` has it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub cursor: Option<String>,
    /// When somebody last said so.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(type = "number", optional))]
    pub since_ms: Option<u64>,
}

impl Lineage {
    /// What an owner answers to what is new, in which the history is beside
    /// what it was read since.
    ///
    /// # Errors
    ///
    /// The answer is not one.
    pub fn since(answer: Value) -> Result<Self, serde_json::Error> {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Since {
            history: Lineage,
            cursor: String,
            since_ms: Option<u64>,
        }
        let since: Since = serde_json::from_value(answer)?;
        Ok(Self {
            cursor: Some(since.cursor),
            since_ms: since.since_ms,
            ..since.history
        })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum LineageMark {
    /// Where the lines after it are.
    Place,
    Same,
    Added,
    Removed,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LineageLine {
    pub mark: LineageMark,
    /// Its number in the text it is from, from 1.
    pub number: u32,
    pub text: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LineageDifference {
    pub object: String,
    pub field: String,
    #[serde(default)]
    #[cfg_attr(feature = "ts", ts(type = "unknown"))]
    pub from: Value,
    #[serde(default)]
    #[cfg_attr(feature = "ts", ts(type = "unknown"))]
    pub to: Value,
}

/// `lineageShow`: what a change did. `lineageCompare`: what differs.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LineageShown {
    #[serde(default)]
    pub fields: Vec<LineageDifference>,
    #[serde(default)]
    pub lines: Vec<LineageLine>,
    /// How many lines were left out.
    #[serde(default)]
    pub more: u32,
    #[serde(default)]
    pub notes: Vec<String>,
}

/// What became of a value when a change is taken out.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum LineageBecame {
    Same,
    /// What it was before the change that is left out.
    Restored,
    /// It has the value of the input it was taken from.
    Follows,
    /// It was worked out again.
    Recomputed,
    Gone,
    /// What it would be is not known.
    Unresolved,
    /// It happened, and stays as it was recorded.
    Recorded,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LineageWould {
    pub object: String,
    pub field: String,
    #[serde(default)]
    #[cfg_attr(feature = "ts", ts(type = "unknown"))]
    pub now: Value,
    #[serde(default)]
    #[cfg_attr(feature = "ts", ts(type = "unknown"))]
    pub without: Value,
    pub became: LineageBecame,
    #[serde(default)]
    pub why: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LineageTouched {
    pub change: String,
    pub became: LineageBecame,
}

/// Something that went out and would not be true any more.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LineageCorrection {
    pub object: String,
    pub change: String,
    pub receipt: String,
    pub why: String,
}

/// A place where what is there now was written over the change that is taken
/// out.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LineageClash {
    /// Its line in the text as it is now, from 1.
    pub line: u32,
    pub now: String,
    pub before: String,
    pub choice: Option<LineageChoice>,
}

/// The text of a file without the changes.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LineageMerged {
    /// The text that is there now.
    pub from: String,
    /// What it would become. None while something is not decided.
    pub to: Option<String>,
    pub lines: Vec<LineageLine>,
    #[serde(default)]
    pub more: u32,
    pub clashes: Vec<LineageClash>,
}

/// `lineageWithout`. It is kept nowhere.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LineagePreview {
    pub without: Vec<String>,
    pub values: Vec<LineageWould>,
    /// What depends on the changes that were left out, in their order.
    pub touched: Vec<LineageTouched>,
    pub corrections: Vec<LineageCorrection>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub text: Option<LineageMerged>,
    #[serde(default)]
    pub notes: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LineageResult {
    pub field: String,
    #[cfg_attr(feature = "ts", ts(type = "unknown"))]
    pub recorded: Value,
    #[cfg_attr(feature = "ts", ts(type = "unknown"))]
    pub computed: Value,
    pub same: bool,
}

/// `lineageRecompute`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LineageWorked {
    pub change: String,
    pub results: Vec<LineageResult>,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub at_ms: u64,
}

/// `lineageApply`: the receipt.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LineageApplied {
    /// The change it is in the history of the file.
    pub change: String,
    pub request: String,
    pub path: String,
    /// The answer to an earlier try: nothing was written now.
    #[serde(default)]
    pub again: bool,
}

impl Model {
    /// What the panel shows, to ask how it got there, or why that cannot be
    /// asked.
    pub(crate) fn lineage_of(&self, panel: Option<&PanelInstanceId>) -> Result<OpenTarget, String> {
        let entry = panel.and_then(|id| self.panels.get(id));
        let (workspace, target) = match entry.map(|entry| entry.binding().resource) {
            Some(ResourceRef::Document {
                workspace,
                resource_id,
            }) => {
                let mut target = LineageTarget::file(&resource_id);
                target.lines = entry.and_then(|entry| entry.panel.picked_lines());
                (workspace, target)
            }
            Some(ResourceRef::Revision {
                workspace, path, ..
            }) => (workspace, LineageTarget::file(&path)),
            Some(ResourceRef::Table { workspace, table }) if !table.is_empty() => {
                let target = if table.starts_with(DERIVED) {
                    LineageTarget::table(&table)
                } else {
                    LineageTarget::file(&table)
                };
                (workspace, target)
            }
            Some(ResourceRef::Untitled { .. }) => {
                return Err("This page was never saved, so nothing is recorded of it.".to_owned());
            }
            _ => return Err("Focus an open file or table first.".to_owned()),
        };
        Ok(OpenTarget::Lineage { workspace, target })
    }

    /// The history in the file the panel shows, or why there is none.
    pub(crate) fn ledger_file(
        &self,
        panel: Option<&PanelInstanceId>,
    ) -> Result<OpenTarget, String> {
        let bound = panel
            .and_then(|id| self.panels.get(id))
            .map(|entry| entry.binding().resource);
        match bound {
            Some(ResourceRef::Document {
                workspace,
                resource_id,
            }) if is_ledger_file(&resource_id) => Ok(OpenTarget::Lineage {
                workspace,
                target: LineageTarget::ledger(&resource_id),
            }),
            Some(ResourceRef::Document { .. }) => {
                Err("A history that was exported is a JSON file.".to_owned())
            }
            _ => Err("Focus the open JSON file of a history first.".to_owned()),
        }
    }
}

fn is_ledger_file(path: &str) -> bool {
    let extension = std::path::Path::new(path)
        .extension()
        .and_then(|it| it.to_str());
    extension.is_some_and(|it| it.eq_ignore_ascii_case("json"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_target_says_what_it_is_of() {
        let mut target = LineageTarget::file("src/orbit.rs");
        assert_eq!(target.path(), Some("src/orbit.rs"));
        target.lines = Some((3, 9));
        assert_eq!(
            serde_json::to_value(&target).expect("plain"),
            serde_json::json!({"what": "file:src/orbit.rs", "lines": [3, 9]})
        );
        assert_eq!(target.whole(), LineageTarget::file("src/orbit.rs"));
        assert!(LineageTarget::news().is_news());
        assert_eq!(LineageTarget::table("derived:t-1").path(), None);
    }
}
