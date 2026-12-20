//! Linked work: what was asked for, who does it, what was written, built and
//! put somewhere, and whether anybody was ever seen using it.
//!
//! The owner reads it again for every question and keeps none of it. A task is
//! the one its plan has, under the plan's own id, so a link to it and the list
//! it is in mean the same task. A build, a deployment, a check and a call belong
//! together only when they name the same digest.
//!
//! Where a thing is drawn is the view's own business. What it is linked to is
//! not: that is a relation in a file, and only the person writes one, over
//! exactly the text it was previewed over.

use serde::{Deserialize, Serialize};

use crate::ids::{PanelInstanceId, ResourceRef};
use crate::lineage::LineageLine;
use crate::model::Model;
use crate::panel::OpenTarget;

/// The host tells what work is linked to what.
pub const WORK: &str = "work.open";

/// The kind of the pane that shows it.
pub const WORK_KIND: &str = "work";

/// Opens the list of the linked work there is.
pub const LIST_ACTION: &str = "work.open";

/// How the name of a file that lists linked work ends.
pub const WORK_FILE: &str = ".work.json";

const FILE: &str = "file:";

// ---- what is asked ----

/// Which linked work.
#[derive(Clone, Debug, Default, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct WorkTarget {
    /// `file:<path>` of a list, or `plan:<id>`. Empty for the list of what
    /// there is.
    pub what: String,
}

impl WorkTarget {
    /// The list of what there is.
    #[must_use]
    pub fn all() -> Self {
        Self::default()
    }

    #[must_use]
    pub fn file(path: &str) -> Self {
        Self {
            what: format!("{FILE}{path}"),
        }
    }

    /// By the plan's own id, which begins with `plan:`.
    #[must_use]
    pub fn plan(plan: &str) -> Self {
        Self {
            what: plan.to_owned(),
        }
    }

    #[must_use]
    pub fn is_all(&self) -> bool {
        self.what.is_empty()
    }

    /// The file of the workspace it is read from.
    #[must_use]
    pub fn path(&self) -> Option<&str> {
        self.what.strip_prefix(FILE)
    }
}

/// One thing of some linked work.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct WorkOne {
    pub target: WorkTarget,
    pub node: String,
}

/// That one thing leads to another, or that it does not any longer.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct WorkRelation {
    pub target: WorkTarget,
    pub from: String,
    pub to: String,
    #[serde(default)]
    pub remove: bool,
}

/// Write the relation that was previewed.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct WorkWrite {
    pub target: WorkTarget,
    pub from: String,
    pub to: String,
    #[serde(default)]
    pub remove: bool,
    /// The file the preview named, the text it was previewed over and the one
    /// it becomes.
    pub file: String,
    pub before: String,
    pub after: String,
}

// ---- what is answered ----

/// What a thing is, in the order in which one leads to the next.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum WorkKind {
    Requirement,
    Task,
    Implementation,
    /// What was built of it: one exact binary.
    Artifact,
    Deployment,
    Check,
    Call,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum WorkHow {
    /// A requirement by a task.
    ServedBy,
    /// A task for another.
    WaitsFor,
    ImplementedBy,
    BuiltInto,
    DeployedAs,
    CheckedBy,
    CalledIn,
}

/// Whose word it is.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum WorkBy {
    /// The owner of the plan.
    Plan,
    /// The file with the linked work.
    File,
    /// They name the same digest.
    Digest,
}

/// Whether anybody verified was seen to call what came of something.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum WorkCalled {
    /// Every build that came of it.
    All,
    /// One build that came of it, and another not.
    Partly,
    Never,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct WorkNode {
    /// The id its owner knows it by.
    pub id: String,
    pub kind: WorkKind,
    pub by: WorkBy,
    pub title: String,
    /// How it is, in the words of whoever says so.
    #[serde(default)]
    pub status: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub line: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub revision: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub sha256: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(type = "number", optional))]
    pub at_ms: Option<u64>,
    /// None where nothing was built of it yet, so that there is nothing to be
    /// called.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub called: Option<WorkCalled>,
    /// Of a call: whether who made it was verified.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub verified: Option<bool>,
    /// What does not fit, or is not known.
    #[serde(default)]
    pub note: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct WorkLink {
    pub from: String,
    pub to: String,
    pub how: WorkHow,
    pub by: WorkBy,
}

/// `workOpen`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct Work {
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub plan: Option<String>,
    /// The file relations are written in, when there is one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub file: Option<String>,
    pub nodes: Vec<WorkNode>,
    pub links: Vec<WorkLink>,
    /// What could not be read, or did not fit.
    #[serde(default)]
    pub gaps: Vec<String>,
}

/// A list of linked work among the files of the workspace.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct WorkFile {
    pub path: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub plan: Option<String>,
    /// Why it cannot be shown.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub problem: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct WorkPlan {
    pub id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub status: String,
}

/// `workList`.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct WorkAll {
    pub files: Vec<WorkFile>,
    pub plans: Vec<WorkPlan>,
    #[serde(default)]
    pub gaps: Vec<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum WorkHolds {
    Yes,
    No,
    /// Somebody says so, and nothing here shows it.
    Said,
    Unknown,
}

/// One thing that is known of a build, apart from the others: built, deployed,
/// called or checked.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct WorkStanding {
    pub what: String,
    pub holds: WorkHolds,
    pub words: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct WorkFact {
    pub name: String,
    pub value: String,
}

/// Whether the file that is there is the build that is listed.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum WorkBinaryIs {
    Same,
    Other,
    /// No digest is listed, so there is no telling which build the file is.
    Unnamed,
    Missing,
    Unreadable,
}

/// A section of a binary, or a function in it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct WorkPart {
    pub name: String,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub size: u64,
    /// What a section holds, or where a function is.
    #[serde(default)]
    pub detail: String,
}

/// What was read from the file of a build.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct WorkBinary {
    pub state: WorkBinaryIs,
    /// The digest of the file that is there.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub sha256: Option<String>,
    #[serde(default)]
    pub words: String,
    #[serde(default)]
    pub facts: Vec<WorkFact>,
    #[serde(default)]
    pub sections: Vec<WorkPart>,
    /// How many there are, listed or not.
    #[serde(default)]
    pub all_sections: u32,
    /// The functions it defines, the largest first.
    #[serde(default)]
    pub symbols: Vec<WorkPart>,
    #[serde(default)]
    pub all_symbols: u32,
}

/// `workShow`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct WorkShown {
    pub node: String,
    #[serde(default)]
    pub facts: Vec<WorkFact>,
    /// Each by itself: none stands for another.
    #[serde(default)]
    pub standing: Vec<WorkStanding>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub binary: Option<WorkBinary>,
    #[serde(default)]
    pub notes: Vec<String>,
}

/// `workRelate`: what would be written. It is kept nowhere.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct WorkProposed {
    pub file: String,
    pub words: String,
    /// What it is written over, and what that becomes.
    pub before: String,
    pub after: String,
    pub lines: Vec<LineageLine>,
    /// How many lines were left out.
    #[serde(default)]
    pub more: u32,
}

/// `workWrite`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct WorkWritten {
    pub path: String,
    /// It was there already: nothing was written now.
    #[serde(default)]
    pub again: bool,
}

/// Whether a file lists linked work, by its name.
#[must_use]
pub fn is_work_file(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or(path);
    let at = name.len().checked_sub(WORK_FILE.len());
    at.and_then(|at| name.get(at..))
        .is_some_and(|end| end.eq_ignore_ascii_case(WORK_FILE))
}

impl Model {
    /// The linked work in the file the panel shows, or why there is none.
    pub(crate) fn work_file(&self, panel: Option<&PanelInstanceId>) -> Result<OpenTarget, String> {
        let bound = panel
            .and_then(|id| self.panels.get(id))
            .map(|entry| entry.binding().resource);
        match bound {
            Some(ResourceRef::Document {
                workspace,
                resource_id,
            }) if is_work_file(&resource_id) => Ok(OpenTarget::Work {
                workspace,
                target: WorkTarget::file(&resource_id),
                node: None,
            }),
            _ => Err(format!(
                "Focus an open file whose name ends in {WORK_FILE} first."
            )),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_target_says_what_it_is_of() {
        assert_eq!(
            WorkTarget::file("docs/orbit.work.json").path(),
            Some("docs/orbit.work.json")
        );
        assert_eq!(WorkTarget::plan("plan:1f").path(), None);
        assert!(WorkTarget::all().is_all());
        assert!(is_work_file("docs/Orbit.Work.JSON"));
        for other in ["orbit.json", "work.json", "docs.work.json/notes", "é.json"] {
            assert!(!is_work_file(other), "{other}");
        }
    }
}
