//! The Changes panel's model: the change list, the selection, each file's expanded diff,
//! the commit draft, the log, and the state of every request in flight.
//!
//! Translated from ELY-Open-Source/ELYTerminal at fbb536ec8f6e1466fa8c736967671ebf99a34080
//! (MIT, see `LICENSE-ELY`): `src/git/panel.rs` (blob 26133bcffa1a2de18dcb50d169fb55b959be0369),
//! the `GitPanel` state (`State`, `Diff`, `error`, `amend`, `discarding`, `acting`) and its
//! actions (`row_action`, `all`, `discard`, `commit`, `open`), and from
//! ELY-Open-Source/Ely-GPUI-Components at 294a8323c08a06bd8e7782d16acee43b6bb0c5eb
//! `src/git/changes.rs` (blob 9591530a7aadc9f88b726afd97d81a1079ecc795): the commit
//! subject limits (`SUBJECT`) and when the commit button is ready.
//!
//! Changed: the donor spawns a task per action that runs `git` and then reads again; here
//! every action returns an [`Intent`] and every answer is applied by [`Changes::complete`].
//! The donor finds a row by its path string only (`row_action`); here an intent carries
//! the repository generation it was decided against, and an answer decided against an
//! older generation is dropped and counted. The donor's one confirmation dialog for a
//! discard is a step of this model that selection and focus never reach. The donor had no
//! uncertain, refused or stale state: an unknown mutation result blocks the next mutation
//! until the state is read, and an open diff whose file changed is marked out of date, not
//! replaced.

use std::cell::Cell;
use std::collections::{BTreeMap, BTreeSet, VecDeque};

use theorem_workbench_core::completion::{
    BranchInfo, CompletionPayload, LogEntry, Outcome, RepoState, ScmDiffResult, ScmStatus,
};

mod amend;
mod read;

pub use read::{Caret, Field, Prompt, PromptKind, ReadBody, ReadKind, ReadView};

use crate::diff::{Hunk, Parsed, parse};
use crate::documents::{Landed, OpenDocument, Receipt};
use crate::intent::{ActionKind, Intent, IntentId, IntentKind, Refusal, Side};
use crate::review::{ReviewState, View};
use crate::status::{Basis, Change, Groups, Head, RowKey, Section, is_folder, loss, shown};
use crate::text::Withheld;
use theorem_workbench_text::visible::visible;

/// A subject's comfortable length, and its most (donor `SUBJECT`).
pub const SUBJECT: (usize, usize) = (50, 72);
/// The newest commits asked for (donor `RECENT`).
pub const RECENT: u32 = 50;

/// How a diff is laid out.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DiffLayout {
    #[default]
    Unified,
    Split,
}

/// What the owner said when it did not accept.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Problem {
    /// The owner said no, with its own word for it.
    Refused {
        code: String,
        reason: String,
    },
    /// The result is unknown. Shown as unknown, never as done, never retried.
    Uncertain {
        reason: String,
    },
    Failed {
        reason: String,
    },
    /// The owner accepted the request and the work stopped half way: a merge that met
    /// conflicts. Not a refusal and not a failure; the files in conflict are listed.
    Stopped {
        reason: String,
    },
}

impl Problem {
    /// In words, with any control or hidden character of the owner's reason spelled out.
    pub fn text(&self) -> String {
        visible(&match self {
            Self::Stopped { reason } => format!("stopped: {reason}"),
            Self::Refused { code, reason } => format!("refused ({code}): {reason}"),
            Self::Uncertain { reason } => format!("unknown result: {reason}"),
            Self::Failed { reason } => format!("failed: {reason}"),
        })
    }

    fn of(outcome: &Outcome) -> Option<Self> {
        match outcome {
            Outcome::Accepted => None,
            Outcome::Refused { code, reason } => Some(Self::Refused {
                code: code.clone(),
                reason: reason.clone(),
            }),
            Outcome::Uncertain { reason } => Some(Self::Uncertain {
                reason: reason.clone(),
            }),
            Outcome::Failed { reason } => Some(Self::Failed {
                reason: reason.clone(),
            }),
        }
    }
}

/// A problem with the action that had it and what it was about (donor `error`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Notice {
    pub action: ActionKind,
    pub subject: Option<String>,
    pub problem: Problem,
}

impl Notice {
    pub fn text(&self) -> String {
        match &self.subject {
            Some(subject) => format!(
                "{} {}: {}",
                self.action.label(),
                shown(subject),
                self.problem.text()
            ),
            None => format!("{}: {}", self.action.label(), self.problem.text()),
        }
    }
}

/// What the whole panel shows (donor `State`, widened).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PanelState {
    /// Nothing has been read yet, or the first read is running.
    Loading,
    /// A read gave no change at all: "No changes". Not the same as the owner being
    /// unreachable.
    Empty,
    Ready,
    /// The owner refused the read, with its code (no repository, no capability, ...).
    Refused {
        code: String,
        reason: String,
    },
    Uncertain {
        reason: String,
    },
    Failed {
        reason: String,
    },
}

/// One file's expanded diff.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum DiffState {
    Loading,
    Hunks(Vec<Hunk>),
    Binary,
    NoLines,
    /// Git keeps an untracked folder whole, so it has no lines (donor).
    Folder,
    /// A row whose status the host did not report has nothing to compare.
    NoStatus,
    Problem(Problem),
    /// The answer could not be read as a unified diff.
    Unreadable(String),
    /// An answer arrived for a state the repository has left; nothing was kept.
    Outdated,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DiffView {
    pub state: DiffState,
    /// The file changed after these lines were read. The lines stay until the user
    /// reloads; they are not replaced under the cursor.
    pub stale: bool,
    pub(crate) basis: Option<Basis>,
    pub(crate) request: Option<IntentId>,
    /// The hunk hunk-navigation is on.
    pub hunk: usize,
    pub folded: BTreeSet<usize>,
}

impl DiffView {
    pub(crate) fn new(state: DiffState, basis: Option<Basis>, request: Option<IntentId>) -> Self {
        Self {
            state,
            stale: false,
            basis,
            request,
            hunk: 0,
            folded: BTreeSet::new(),
        }
    }

    pub fn hunks(&self) -> &[Hunk] {
        match &self.state {
            DiffState::Hunks(hunks) => hunks,
            _ => &[],
        }
    }
}

/// The log list.
#[derive(Clone, PartialEq, Eq)]
pub enum LogState {
    /// Not asked for.
    Idle,
    Loading,
    /// Git refuses a log before the first commit (donor).
    NoCommits,
    Ready(Vec<LogEntry>),
    Problem(Problem),
}

// A commit's subject and author are the person's words: `Debug` counts the entries.
impl std::fmt::Debug for LogState {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Idle => f.write_str("Idle"),
            Self::Loading => f.write_str("Loading"),
            Self::NoCommits => f.write_str("NoCommits"),
            Self::Ready(entries) => write!(f, "Ready({} commits withheld)", entries.len()),
            Self::Problem(problem) => f.debug_tuple("Problem").field(problem).finish(),
        }
    }
}

/// The branch list, for switching.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum BranchList {
    Idle,
    Loading,
    Ready(Vec<BranchInfo>),
    Problem(Problem),
    Outdated,
}

/// Which part of the panel the keys belong to.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Focus {
    #[default]
    Files,
    Message,
    Log,
}

/// What the middle of the panel lists.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Mode {
    #[default]
    Changes,
    Branches,
    /// One file's blame, a version of it, or its history.
    Read,
}

/// What a confirmation is about.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Confirm {
    /// Discard these rows as they were when asked, and the paths among them whose editor
    /// holds an unsaved draft (the draft is not part of the discard, and not saved).
    Discard(Vec<(RowKey, Change)>, Vec<String>),
    /// Bring a discarded change back over edits made since.
    Restore { path: String, restore_id: String },
    /// Take one side of a conflicted file whole, losing the other side's lines.
    Take {
        path: String,
        side: Side,
        /// The file is binary: its sides are not lines.
        binary: bool,
    },
}

impl Confirm {
    /// The title and cost, in the donor's words.
    pub fn text(&self) -> (String, String) {
        match self {
            Self::Discard(items, drafts) => {
                let title = match items.as_slice() {
                    [(key, _)] => format!("Discard {}?", shown(&key.path)),
                    many => format!("Discard {} files?", many.len()),
                };
                let cost = items
                    .iter()
                    .map(|(key, change)| loss(key.section, change).text())
                    .collect::<BTreeSet<_>>()
                    .into_iter()
                    .collect::<Vec<_>>()
                    .join(" ");
                let cost = if drafts.is_empty() {
                    cost
                } else {
                    let named = drafts
                        .iter()
                        .map(|p| shown(p))
                        .collect::<Vec<_>>()
                        .join(", ");
                    format!(
                        "{cost} The editor's unsaved draft of {named} is not discarded or saved: the file changes on disk under it."
                    )
                };
                (title, cost)
            }
            Self::Take { path, side, binary } => (
                format!("Take {} for {}?", side.label(), shown(path)),
                if *binary {
                    format!(
                        "The file becomes {} side whole. The other side's version of this binary file is lost.",
                        side.owner()
                    )
                } else {
                    format!(
                        "The file becomes {} side whole. The lines only the other side has are lost.",
                        side.owner()
                    )
                },
            ),
            Self::Restore { path, .. } => (
                format!("Restore {}?", shown(path)),
                "The discarded change is brought back over the edits made since.".into(),
            ),
        }
    }
}

/// Counts of answers that no longer applied.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Counters {
    /// Decided against an older generation, superseded, or for a target that is gone.
    pub stale_dropped: u32,
    /// For an intent the model does not hold.
    pub unknown: u32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Snapshot {
    pub groups: Groups,
    pub head: Head,
    pub state: Option<RepoState>,
    pub oid: Option<String>,
}

#[derive(Clone, Debug)]
struct Sent {
    subject: String,
    body: String,
    amend: bool,
}

fn message_of(subject: &str, body: &str) -> String {
    match body.trim() {
        "" => subject.trim().to_owned(),
        body => format!("{}\n\n{body}", subject.trim()),
    }
}

#[derive(Clone, Debug)]
struct Pending {
    action: ActionKind,
    generation: u64,
    subject: Option<String>,
    key: Option<RowKey>,
    sent: Option<Sent>,
    /// A commit to make once this stage is accepted.
    then_commit: Option<(String, Sent)>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Uncertain {
    pub action: ActionKind,
    pub reason: String,
    /// A status intent with this id or later reads the repository after the action.
    pub marked_at: u64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Undo {
    pub path: String,
    pub restore_id: String,
}

/// The Changes model.
#[derive(Clone)]
pub struct Changes {
    pub(crate) next_intent: u64,
    pub(crate) generation: u64,
    pub(crate) snapshot: Option<Snapshot>,
    pub(crate) status_problem: Option<Problem>,
    last_status: u64,
    /// The status read the list shows, and the first one that can show the last accepted
    /// change: an earlier read may have been made before it.
    read_at: u64,
    changed_at: u64,
    /// A commit asked for while the list did not show the last accepted change yet.
    held: Option<Sent>,
    pending: BTreeMap<IntentId, Pending>,
    /// Mutations waiting for the one before them (donor `acting`).
    queue: VecDeque<(IntentKind, Pending)>,
    pub(crate) notices: Vec<Notice>,
    pub(crate) uncertain: Vec<Uncertain>,
    pub(crate) cursor: Option<RowKey>,
    pub(crate) anchor: Option<RowKey>,
    pub(crate) selected: BTreeSet<RowKey>,
    pub(crate) diffs: BTreeMap<RowKey, DiffView>,
    /// Which of the two views the panel shows.
    pub(crate) view: View,
    /// What the Review view keeps: its own diffs, its tree and its scroll.
    pub(crate) review: ReviewState,
    pub(crate) layout: DiffLayout,
    pub(crate) subject: String,
    pub(crate) body: String,
    pub(crate) amend: bool,
    /// Whether the host offers amend. A cell so the panel can take it from the view
    /// context, which only lends `&self`.
    amend_available: Cell<bool>,
    pub(crate) focus: Focus,
    pub(crate) mode: Mode,
    pub(crate) log: LogState,
    pub(crate) log_cursor: usize,
    want_log: bool,
    pub(crate) branches: BranchList,
    pub(crate) branch_cursor: usize,
    /// The branch read whose answer is the one still wanted.
    pub(crate) branches_request: Option<IntentId>,
    /// The log was asked for so the last commit's message can fill an amend.
    pub(crate) amend_wanted: bool,
    /// The message an amend loaded, so turning amend off can take it back out.
    pub(crate) amend_loaded: Option<(String, String)>,
    /// The last commit's body was not in the log (an older host), so the draft holds the
    /// subject only and says so.
    pub(crate) amend_body_unread: bool,
    /// Earlier read views, for Escape: a commit opened from a history goes back to it.
    pub(crate) read_back: Vec<ReadView>,
    pub(crate) confirm: Option<Confirm>,
    pub(crate) undo: Vec<Undo>,
    pub(crate) scroll: usize,
    pub(crate) width: u16,
    pub(crate) height: u16,
    pub(crate) counters: Counters,
    /// Diffs a restored view had open, asked for when the first status arrives.
    pub(crate) restored_open: BTreeSet<RowKey>,
    pub(crate) read: Option<ReadView>,
    pub(crate) prompt: Option<Prompt>,
    pub(crate) caret: Option<Caret>,
    /// The documents the editor has open, by path.
    documents: BTreeMap<String, OpenDocument>,
    /// What the last stage, unstage and commit acted on.
    receipts: Vec<Receipt>,
}

// The commit message being typed, the diffs and the log are the person's content: `Debug`
// says where the panel stands and how much it holds, never what the files say.
impl std::fmt::Debug for Changes {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Changes")
            .field("generation", &self.generation)
            .field("state", &self.state())
            .field("mode", &self.mode)
            .field("view", &self.view)
            .field("focus", &self.focus)
            .field("subject", &Withheld(self.subject.len()))
            .field("body", &Withheld(self.body.len()))
            .field("amend", &self.amend)
            .field("diffs", &self.diffs.len())
            .field("log", &self.log)
            .field("notices", &self.notices)
            .field("receipts", &self.receipts)
            .field("counters", &self.counters)
            .finish_non_exhaustive()
    }
}

impl Default for Changes {
    fn default() -> Self {
        Self::new()
    }
}

impl Changes {
    pub fn new() -> Self {
        Self {
            next_intent: 1,
            generation: 0,
            snapshot: None,
            status_problem: None,
            last_status: 0,
            read_at: 0,
            changed_at: 0,
            held: None,
            pending: BTreeMap::new(),
            queue: VecDeque::new(),
            notices: Vec::new(),
            uncertain: Vec::new(),
            cursor: None,
            anchor: None,
            selected: BTreeSet::new(),
            diffs: BTreeMap::new(),
            // A bare model starts on the Stage view; the mounted panel opens on the Review
            // unless its saved state says otherwise (see `ChangesPanel::restore`).
            view: View::Stage,
            review: ReviewState::default(),
            layout: DiffLayout::Unified,
            subject: String::new(),
            body: String::new(),
            amend: false,
            amend_available: Cell::new(false),
            focus: Focus::Files,
            mode: Mode::Changes,
            log: LogState::Idle,
            log_cursor: 0,
            want_log: true,
            branches: BranchList::Idle,
            branch_cursor: 0,
            branches_request: None,
            amend_wanted: false,
            amend_loaded: None,
            amend_body_unread: false,
            read_back: Vec::new(),
            confirm: None,
            undo: Vec::new(),
            scroll: 0,
            width: 60,
            height: 24,
            counters: Counters::default(),
            restored_open: BTreeSet::new(),
            read: None,
            prompt: None,
            caret: None,
            documents: BTreeMap::new(),
            receipts: Vec::new(),
        }
    }

    // ---- reading the model -------------------------------------------------

    pub fn generation(&self) -> u64 {
        self.generation
    }

    pub fn counters(&self) -> Counters {
        self.counters
    }

    pub fn groups(&self) -> Option<&Groups> {
        self.snapshot.as_ref().map(|s| &s.groups)
    }

    pub fn head(&self) -> Option<&Head> {
        self.snapshot.as_ref().map(|s| &s.head)
    }

    pub fn state(&self) -> PanelState {
        match (&self.snapshot, &self.status_problem) {
            (None, Some(Problem::Refused { code, reason })) => PanelState::Refused {
                code: code.clone(),
                reason: reason.clone(),
            },
            (None, Some(Problem::Uncertain { reason })) => PanelState::Uncertain {
                reason: reason.clone(),
            },
            (None, Some(Problem::Failed { reason } | Problem::Stopped { reason })) => {
                PanelState::Failed {
                    reason: reason.clone(),
                }
            }
            (None, None) => PanelState::Loading,
            (Some(snapshot), _) if snapshot.groups.is_empty() => PanelState::Empty,
            (Some(_), _) => PanelState::Ready,
        }
    }

    /// The problem the last status read had, when a list is still shown from before it.
    pub fn status_problem(&self) -> Option<&Problem> {
        self.status_problem.as_ref()
    }

    pub fn notices(&self) -> &[Notice] {
        &self.notices
    }

    pub fn dismiss_notices(&mut self) {
        self.receipts.clear();
        self.notices.clear();
    }

    /// Replaces what the model knows of the documents open in the editor. The host
    /// sends the whole list each time, so a document that was saved or closed is
    /// simply not in it, and its mark goes.
    pub fn set_documents(&mut self, documents: impl IntoIterator<Item = OpenDocument>) {
        self.documents = documents.into_iter().map(|d| (d.path.clone(), d)).collect();
    }

    /// Whether the editor holds unsaved changes to `path`, or to a file under it when
    /// it names a folder.
    pub fn unsaved(&self, path: &str) -> Option<&OpenDocument> {
        let folder = is_folder(path).then_some(path);
        self.documents.values().find(|d| {
            d.unsaved && (d.path == path || folder.is_some_and(|f| d.path.starts_with(f)))
        })
    }

    /// What the last stage, unstage and commit acted on, oldest first.
    pub fn receipts(&self) -> &[Receipt] {
        &self.receipts
    }

    /// Starts the receipt of a request that changes the index: the files it names, the
    /// saved revision the editor has of each, and the drafts that are not part of it.
    fn begin_receipt(&mut self, id: IntentId, kind: &IntentKind) {
        let (action, paths) = match kind {
            IntentKind::Stage { paths } => (ActionKind::Stage, paths.clone()),
            IntentKind::Unstage { paths } => (ActionKind::Unstage, paths.clone()),
            IntentKind::Commit { .. } => (
                ActionKind::Commit,
                self.snapshot
                    .as_ref()
                    .map(|s| s.groups.staged.iter().map(|c| c.path.clone()).collect())
                    .unwrap_or_default(),
            ),
            _ => return,
        };
        let saved = paths
            .iter()
            .filter_map(|p| {
                let revision = self.documents.get(p)?.saved_revision?;
                Some((p.clone(), revision))
            })
            .collect();
        let unsaved = if action == ActionKind::Unstage {
            vec![]
        } else {
            paths
                .iter()
                .filter(|p| self.unsaved(p).is_some())
                .cloned()
                .collect()
        };
        self.receipts.push(Receipt {
            id,
            action,
            paths,
            saved,
            unsaved,
            landed: None,
        });
        let over = self.receipts.len().saturating_sub(2);
        self.receipts.drain(..over);
    }

    /// The owner answered a request that has a receipt: accepted, it says where the
    /// repository stood; anything else drops it, so nothing reads as done.
    fn settle_receipt(&mut self, id: IntentId, landed: Option<Landed>) {
        match landed {
            Some(landed) => {
                if let Some(r) = self.receipts.iter_mut().find(|r| r.id == id) {
                    r.landed = Some(landed);
                }
            }
            None => self.receipts.retain(|r| r.id != id),
        }
    }

    /// The actions that have been asked for and not answered.
    pub fn in_flight(&self) -> BTreeSet<ActionKind> {
        self.pending
            .values()
            .map(|p| p.action)
            .chain(self.queue.iter().map(|(_, p)| p.action))
            .chain(self.held.iter().map(|_| ActionKind::Commit))
            .collect()
    }

    pub fn is_busy(&self, action: ActionKind) -> bool {
        self.in_flight().contains(&action)
    }

    /// Mutations whose result is unknown and whose state has not been read since.
    pub fn unreconciled(&self) -> Vec<ActionKind> {
        self.uncertain.iter().map(|u| u.action).collect()
    }

    pub fn cursor(&self) -> Option<&RowKey> {
        self.cursor.as_ref()
    }

    pub fn selected(&self) -> &BTreeSet<RowKey> {
        &self.selected
    }

    pub fn diff(&self, key: &RowKey) -> Option<&DiffView> {
        self.diffs.get(key)
    }

    pub fn expanded(&self) -> impl Iterator<Item = &RowKey> {
        self.diffs.keys()
    }

    pub fn focus(&self) -> Focus {
        self.focus
    }

    pub fn mode(&self) -> Mode {
        self.mode
    }

    pub fn log(&self) -> &LogState {
        &self.log
    }

    pub fn branches(&self) -> &BranchList {
        &self.branches
    }

    pub fn confirm_pending(&self) -> Option<&Confirm> {
        self.confirm.as_ref()
    }

    pub fn layout(&self) -> DiffLayout {
        self.layout
    }

    pub fn subject(&self) -> &str {
        &self.subject
    }

    pub fn body(&self) -> &str {
        &self.body
    }

    pub fn amend(&self) -> bool {
        self.amend
    }

    pub fn amend_available(&self) -> bool {
        self.amend_available.get()
    }

    /// The message a commit sends: the subject, and the body after a blank line when
    /// there is one (donor `commit`).
    pub fn message(&self) -> String {
        message_of(&self.subject, &self.body)
    }

    /// The path of the file the cursor is on, for opening it.
    pub fn cursor_path(&self) -> Option<&str> {
        self.cursor.as_ref().map(|k| k.path.as_str())
    }

    // ---- inputs that are not requests --------------------------------------

    /// The size the panel is drawn at, so scrolling knows its page.
    pub fn set_area(&mut self, width: u16, height: u16) {
        self.width = width;
        self.height = height;
        self.reveal_cursor();
        self.review_clamp();
    }

    pub fn set_subject(&mut self, subject: impl Into<String>) {
        self.subject = subject.into();
    }

    pub fn set_body(&mut self, body: impl Into<String>) {
        self.body = body.into();
    }

    /// Whether the host offers `scm.commit.amend` (the owner refuses amend without it).
    /// What the view context says the host offers now, for drawing and the semantic tree.
    /// It changes what is shown, not what the draft holds: `set_amend_available` does that.
    pub fn show_amend_available(&self, available: bool) {
        self.amend_available.set(available);
    }

    /// Takes what the host offers. Withdrawing amend also turns amend off.
    pub fn set_amend_available(&mut self, available: bool) {
        self.amend_available.set(available);
        if !available {
            self.amend = false;
            self.amend_wanted = false;
        }
    }

    pub fn set_amend(&mut self, amend: bool) -> Result<(), Refusal> {
        if amend && !self.amend_available.get() {
            return self.refuse(ActionKind::Commit, Refusal::AmendUnavailable);
        }
        self.amend = amend;
        Ok(())
    }

    pub fn set_focus(&mut self, focus: Focus) {
        self.focus = focus;
    }

    /// Files, then the message, then the log; a key press moves between them.
    pub fn focus_next(&mut self) {
        self.focus = match self.focus {
            Focus::Files => Focus::Message,
            Focus::Message => Focus::Log,
            Focus::Log => Focus::Files,
        };
    }

    pub fn toggle_layout(&mut self) {
        self.layout = match self.layout {
            DiffLayout::Unified => DiffLayout::Split,
            DiffLayout::Split => DiffLayout::Unified,
        };
    }

    // ---- selection ---------------------------------------------------------

    pub(crate) fn keys(&self) -> Vec<RowKey> {
        self.snapshot
            .as_ref()
            .map(|s| s.groups.keys().collect())
            .unwrap_or_default()
    }

    fn position(keys: &[RowKey], key: &RowKey) -> Option<usize> {
        keys.iter().position(|k| k == key)
    }

    /// Moves the cursor by `delta` rows of what the focus holds. Selection and focus
    /// never make a request and never open a confirmation. With `extend`, the rows
    /// from the anchor to the cursor are selected.
    pub fn move_cursor(&mut self, delta: isize, extend: bool) {
        match (self.mode, self.focus) {
            (Mode::Branches, _) => {
                let shown = self.candidates().len();
                self.branch_cursor = step(self.branch_cursor, delta, shown);
            }
            (_, Focus::Log) => {
                if let LogState::Ready(entries) = &self.log {
                    self.log_cursor = step(self.log_cursor, delta, entries.len());
                }
            }
            (_, Focus::Message) => {}
            (_, Focus::Files) => {
                let keys = self.keys();
                if keys.is_empty() {
                    return;
                }
                let at = self
                    .cursor
                    .as_ref()
                    .and_then(|k| Self::position(&keys, k))
                    .map(|i| step(i, delta, keys.len()))
                    .unwrap_or(if delta >= 0 { 0 } else { keys.len() - 1 });
                self.place_cursor(&keys, at, extend);
            }
        }
        self.reveal_cursor();
    }

    /// Puts the cursor on `key` (a click), with no request.
    pub fn select(&mut self, key: &RowKey, extend: bool) {
        let keys = self.keys();
        if let Some(at) = Self::position(&keys, key) {
            self.focus = Focus::Files;
            self.place_cursor(&keys, at, extend);
            self.reveal_cursor();
        }
    }

    fn place_cursor(&mut self, keys: &[RowKey], at: usize, extend: bool) {
        let key = keys[at].clone();
        if extend {
            let anchor = self.anchor.clone().unwrap_or_else(|| key.clone());
            let from = Self::position(keys, &anchor).unwrap_or(at);
            let (lo, hi) = (from.min(at), from.max(at));
            self.selected = keys[lo..=hi].iter().cloned().collect();
            self.anchor = Some(anchor);
        } else {
            self.selected = BTreeSet::from([key.clone()]);
            self.anchor = Some(key.clone());
        }
        self.cursor = Some(key);
    }

    /// Adds the cursor row to the selection, or takes it out, keeping the rest.
    pub fn toggle_selected(&mut self) {
        if let Some(key) = self.cursor.clone()
            && !self.selected.remove(&key)
        {
            self.selected.insert(key);
        }
    }

    pub fn select_all(&mut self) {
        self.selected = self.keys().into_iter().collect();
    }

    /// The rows an action applies to: the selection, or the cursor row.
    fn targets(&self) -> Vec<RowKey> {
        let keys = self.keys();
        let mut rows: Vec<RowKey> = keys
            .into_iter()
            .filter(|k| self.selected.contains(k))
            .collect();
        if rows.is_empty()
            && let Some(cursor) = &self.cursor
        {
            rows.push(cursor.clone());
        }
        rows
    }

    // ---- requests ----------------------------------------------------------

    fn issue(&mut self, kind: IntentKind, pending: Pending) -> Intent {
        let id = IntentId(self.next_intent);
        self.next_intent += 1;
        let pending = Pending {
            generation: self.generation,
            ..pending
        };
        self.pending.insert(id, pending);
        self.begin_receipt(id, &kind);
        Intent {
            id,
            generation: self.generation,
            kind,
        }
    }

    fn plain(&mut self, kind: IntentKind) -> Intent {
        let pending = Pending {
            action: kind.action(),
            generation: 0,
            subject: None,
            key: None,
            sent: None,
            then_commit: None,
        };
        self.issue(kind, pending)
    }

    fn refuse<T>(&mut self, action: ActionKind, refusal: Refusal) -> Result<T, Refusal> {
        self.push_notice(Notice {
            action,
            subject: None,
            problem: Problem::Refused {
                code: refusal.code().to_owned(),
                reason: refusal.reason(),
            },
        });
        Err(refusal)
    }

    /// A copy or cut the host did not take: said as a notice, like any refused request.
    pub fn clipboard_not_taken(&mut self, outcome: &Outcome) {
        if let Some(problem) = Problem::of(outcome) {
            self.push_notice(Notice {
                action: ActionKind::Clipboard,
                subject: None,
                problem,
            });
        }
    }

    fn push_notice(&mut self, notice: Notice) {
        self.notices.push(notice);
        let over = self.notices.len().saturating_sub(3);
        self.notices.drain(..over);
    }

    /// The first read, or a read the user asked for: status, with the log and any
    /// restored open diffs asked for once it is applied. Never repeats an action whose
    /// result is unknown; this is the read that reconciles it.
    pub fn refresh(&mut self) -> Intent {
        if !self.uncertain.is_empty() {
            self.want_log = true;
        }
        self.status_problem = None;
        self.plain(IntentKind::Status)
    }

    /// Asks for the log, now.
    pub fn request_log(&mut self) -> Option<Intent> {
        let head = self.snapshot.as_ref()?.oid.is_some();
        if !head {
            self.log = LogState::NoCommits;
            return None;
        }
        self.log = LogState::Loading;
        Some(self.plain(IntentKind::Log { max_count: RECENT }))
    }

    /// Opens the branch list and asks for it.
    pub fn open_branches(&mut self) -> Intent {
        self.mode = Mode::Branches;
        self.branches = BranchList::Loading;
        self.branch_cursor = 0;
        let intent = self.plain(IntentKind::Branches);
        self.branches_request = Some(intent.id);
        intent
    }

    pub fn close_branches(&mut self) {
        self.mode = Mode::Changes;
        self.branches_request = None;
    }

    fn loaded(&mut self, action: ActionKind) -> Result<(), Refusal> {
        if self.snapshot.is_none() {
            return self.refuse(action, Refusal::NotLoaded);
        }
        Ok(())
    }

    /// Why a mutation cannot be asked for now, if it cannot: nothing read yet, one still
    /// running, or an unknown result not read since.
    pub fn mutation_block(&self) -> Option<Refusal> {
        if self.snapshot.is_none() {
            return Some(Refusal::NotLoaded);
        }
        let busy = self
            .pending
            .values()
            .map(|p| p.action)
            .chain(self.queue.iter().map(|(_, p)| p.action))
            .chain(self.held.iter().map(|_| ActionKind::Commit))
            .find(|a| a.mutates());
        if let Some(busy) = busy {
            return Some(Refusal::Busy(busy));
        }
        self.uncertain.first().map(|u| Refusal::Reconcile(u.action))
    }

    /// The open documents with unsaved drafts, by path. A branch switch or a merge rewrites
    /// files the host decides on, so every draft is named, not only ones known to differ.
    pub(crate) fn drafts(&self) -> Vec<String> {
        self.documents
            .values()
            .filter(|d| d.unsaved)
            .map(|d| d.path.clone())
            .collect()
    }

    /// Refuses a repository-wide rewrite of the working tree while the editor holds unsaved
    /// drafts. The drafts are never saved or dropped for the person.
    pub(crate) fn no_drafts_under(&mut self, action: ActionKind) -> Result<(), Refusal> {
        let drafts = self.drafts();
        if drafts.is_empty() {
            return Ok(());
        }
        self.refuse(action, Refusal::UnsavedDrafts(drafts))
    }

    /// A mutation waits for the one before it and for an unknown result to be read.
    fn may_mutate(&mut self, action: ActionKind) -> Result<(), Refusal> {
        match self.mutation_block() {
            Some(refusal) => self.refuse(action, refusal),
            None => Ok(()),
        }
    }

    /// Opens or closes the cursor file's diff. Opening asks the owner; closing drops
    /// what was read.
    pub fn toggle_diff(&mut self) -> Result<Option<Intent>, Refusal> {
        match self.cursor.clone() {
            Some(key) => self.toggle_diff_of(&key),
            None => Ok(None),
        }
    }

    pub fn toggle_diff_of(&mut self, key: &RowKey) -> Result<Option<Intent>, Refusal> {
        if self.diffs.remove(key).is_some() {
            return Ok(None);
        }
        self.open_diff(key)
    }

    /// Asks again for a diff that is out of date, or one whose answer was dropped. The
    /// only way a stale diff is replaced.
    pub fn reload_diff(&mut self, key: &RowKey) -> Result<Option<Intent>, Refusal> {
        if !self.diffs.contains_key(key) {
            return Ok(None);
        }
        self.open_diff(key)
    }

    fn open_diff(&mut self, key: &RowKey) -> Result<Option<Intent>, Refusal> {
        self.loaded(ActionKind::Diff)?;
        let snapshot = self.snapshot.as_ref().expect("loaded");
        let Some(change) = snapshot.groups.find(key) else {
            return Ok(None);
        };
        let basis = Basis {
            state: snapshot.state.clone(),
            head: snapshot.oid.clone(),
            change: change.clone(),
        };
        if !key.section.can_diff() {
            self.diffs.insert(
                key.clone(),
                DiffView::new(DiffState::NoStatus, Some(basis), None),
            );
            return Ok(None);
        }
        // Git keeps an untracked folder whole, so it has no lines.
        if key.section == Section::Untracked && is_folder(&key.path) {
            self.diffs.insert(
                key.clone(),
                DiffView::new(DiffState::Folder, Some(basis), None),
            );
            return Ok(None);
        }
        let kind = IntentKind::Diff {
            path: key.path.clone(),
            staged: key.section.diff_staged(),
        };
        let pending = Pending {
            action: ActionKind::Diff,
            generation: 0,
            subject: Some(key.path.clone()),
            key: Some(key.clone()),
            sent: None,
            then_commit: None,
        };
        let intent = self.issue(kind, pending);
        let mut view = DiffView::new(DiffState::Loading, Some(basis), Some(intent.id));
        if let Some(old) = self.diffs.get(key) {
            view.layout_from(old);
        }
        self.diffs.insert(key.clone(), view);
        Ok(Some(intent))
    }

    /// Asks for one row's diff for the Review view. A diff that has gone stale keeps its
    /// lines until the new ones arrive. A row with nothing to compare, or an untracked
    /// folder, gets its answer at once and sends nothing.
    pub(crate) fn review_open(&mut self, key: &RowKey) -> Option<Intent> {
        let snapshot = self.snapshot.as_ref()?;
        let change = snapshot.groups.find(key)?;
        let basis = Basis {
            state: snapshot.state.clone(),
            head: snapshot.oid.clone(),
            change: change.clone(),
        };
        let settled = if !key.section.can_diff() {
            Some(DiffState::NoStatus)
        } else if key.section == Section::Untracked && is_folder(&key.path) {
            Some(DiffState::Folder)
        } else {
            None
        };
        if let Some(state) = settled {
            self.review
                .diffs
                .insert(key.clone(), DiffView::new(state, Some(basis), None));
            return None;
        }
        let kind = IntentKind::Diff {
            path: key.path.clone(),
            staged: key.section.diff_staged(),
        };
        let pending = Pending {
            action: ActionKind::Diff,
            generation: 0,
            subject: Some(key.path.clone()),
            key: Some(key.clone()),
            sent: None,
            then_commit: None,
        };
        let intent = self.issue(kind, pending);
        let view = match self.review.diffs.remove(key) {
            Some(mut old) if matches!(old.state, DiffState::Hunks(_)) => {
                old.request = Some(intent.id);
                old.basis = Some(basis);
                old.stale = true;
                old
            }
            _ => DiffView::new(DiffState::Loading, Some(basis), Some(intent.id)),
        };
        self.review.diffs.insert(key.clone(), view);
        Some(intent)
    }

    /// Moves to the next or previous hunk of the cursor file's open diff.
    pub fn move_hunk(&mut self, delta: isize) {
        let Some(key) = self.cursor.clone() else {
            return;
        };
        if let Some(view) = self.diffs.get_mut(&key) {
            let count = view.hunks().len();
            if count > 0 {
                view.hunk = step(view.hunk, delta, count);
            }
        }
    }

    /// Puts the cursor on a file and its open diff's current hunk on `index` (a click on
    /// a hunk), with no request.
    pub fn select_hunk(&mut self, key: &RowKey, index: usize) {
        self.select(key, false);
        if let Some(view) = self.diffs.get_mut(key)
            && index < view.hunks().len()
        {
            view.hunk = index;
        }
    }

    /// Puts the log's cursor on a commit (a click), with no request.
    pub fn select_log(&mut self, index: usize) {
        if index < self.log_len() {
            self.focus = Focus::Log;
            self.log_cursor = index;
        }
    }

    /// The commit under the log's cursor.
    pub fn log_cursor(&self) -> usize {
        self.log_cursor
    }

    /// Folds or unfolds the current hunk of the cursor file's open diff.
    pub fn toggle_fold(&mut self) {
        let Some(key) = self.cursor.clone() else {
            return;
        };
        if let Some(view) = self.diffs.get_mut(&key) {
            let hunk = view.hunk;
            if hunk < view.hunks().len() && !view.folded.remove(&hunk) {
                view.folded.insert(hunk);
            }
        }
    }

    fn paths_of(&self, rows: &[RowKey], allowed: fn(Section) -> bool) -> Vec<String> {
        let mut paths: Vec<String> = Vec::new();
        for key in rows.iter().filter(|k| allowed(k.section)) {
            if !paths.contains(&key.path) {
                paths.push(key.path.clone());
            }
        }
        paths
    }

    /// Stages the selected unstaged and untracked files.
    pub fn stage(&mut self) -> Result<Intent, Refusal> {
        self.may_mutate(ActionKind::Stage)?;
        let paths = self.paths_of(&self.targets(), Section::can_stage);
        self.stage_paths(paths)
    }

    /// Stages every unstaged change (donor `all(true)`).
    pub fn stage_all(&mut self) -> Result<Intent, Refusal> {
        self.may_mutate(ActionKind::Stage)?;
        let paths = self.section_paths(Section::Unstaged);
        self.stage_paths(paths)
    }

    fn section_paths(&self, section: Section) -> Vec<String> {
        self.snapshot
            .as_ref()
            .map(|s| {
                s.groups
                    .section(section)
                    .iter()
                    .map(|c| c.path.clone())
                    .collect()
            })
            .unwrap_or_default()
    }

    fn stage_paths(&mut self, paths: Vec<String>) -> Result<Intent, Refusal> {
        if paths.is_empty() {
            return self.refuse(ActionKind::Stage, Refusal::Nothing("staged"));
        }
        Ok(self.plain(IntentKind::Stage { paths }))
    }

    /// Unstages the selected staged files.
    pub fn unstage(&mut self) -> Result<Intent, Refusal> {
        self.may_mutate(ActionKind::Unstage)?;
        let paths = self.paths_of(&self.targets(), Section::can_unstage);
        self.unstage_paths(paths)
    }

    /// Unstages every staged change (donor `all(false)`).
    pub fn unstage_all(&mut self) -> Result<Intent, Refusal> {
        self.may_mutate(ActionKind::Unstage)?;
        let paths = self.section_paths(Section::Staged);
        self.unstage_paths(paths)
    }

    fn unstage_paths(&mut self, paths: Vec<String>) -> Result<Intent, Refusal> {
        if paths.is_empty() {
            return self.refuse(ActionKind::Unstage, Refusal::Nothing("unstaged"));
        }
        Ok(self.plain(IntentKind::Unstage { paths }))
    }

    /// Asks what a discard of the selected rows would cost. Nothing is sent until
    /// [`confirm`](Self::confirm).
    pub fn request_discard(&mut self) -> Result<(), Refusal> {
        self.may_mutate(ActionKind::Discard)?;
        let groups = &self.snapshot.as_ref().expect("loaded").groups;
        let items: Vec<(RowKey, Change)> = self
            .targets()
            .into_iter()
            .filter(|k| k.section.can_discard())
            .filter_map(|k| groups.find(&k).map(|c| (k.clone(), c.clone())))
            .collect();
        if items.is_empty() {
            return self.refuse(ActionKind::Discard, Refusal::Nothing("discarded"));
        }
        let drafts: Vec<String> = items
            .iter()
            .filter(|(key, _)| self.unsaved(&key.path).is_some())
            .map(|(key, _)| key.path.clone())
            .collect();
        self.confirm = Some(Confirm::Discard(items, drafts));
        Ok(())
    }

    /// Brings back the last discarded change. Asks first when the file has edits now.
    pub fn restore_last(&mut self) -> Result<Option<Intent>, Refusal> {
        self.may_mutate(ActionKind::Restore)?;
        let Some(undo) = self.undo.last().cloned() else {
            return self.refuse(ActionKind::Restore, Refusal::NoRestorePoint);
        };
        let groups = &self.snapshot.as_ref().expect("loaded").groups;
        let edited = [Section::Unstaged, Section::Untracked, Section::Conflicted]
            .iter()
            .any(|s| groups.section(*s).iter().any(|c| c.path == undo.path));
        if edited {
            self.confirm = Some(Confirm::Restore {
                path: undo.path,
                restore_id: undo.restore_id,
            });
            return Ok(None);
        }
        Ok(Some(self.restore_intent(undo.path, undo.restore_id)))
    }

    fn restore_intent(&mut self, path: String, restore_id: String) -> Intent {
        let pending = Pending {
            action: ActionKind::Restore,
            generation: 0,
            subject: Some(path),
            key: None,
            sent: None,
            then_commit: None,
        };
        self.issue(IntentKind::Restore { restore_id }, pending)
    }

    pub fn cancel_confirm(&mut self) {
        self.confirm = None;
    }

    /// The user said yes. A discard is sent for each row still as it was when asked, one
    /// after the other; a row that changed since is left alone and said so.
    pub fn confirm(&mut self) -> Result<Vec<Intent>, Refusal> {
        if self.confirm.is_none() {
            return self.refuse(ActionKind::Discard, Refusal::NothingToConfirm);
        }
        // A refusal to start leaves the question open.
        let action = match &self.confirm {
            Some(Confirm::Restore { .. }) => ActionKind::Restore,
            Some(Confirm::Take { .. }) => ActionKind::Resolve,
            _ => ActionKind::Discard,
        };
        self.may_mutate(action)?;
        let confirm = self.confirm.take().expect("checked");
        match confirm {
            Confirm::Restore { path, restore_id } => {
                Ok(vec![self.restore_intent(path, restore_id)])
            }
            Confirm::Take { path, side, .. } => {
                let pending = Pending {
                    action: ActionKind::Resolve,
                    generation: 0,
                    subject: Some(path.clone()),
                    key: None,
                    sent: None,
                    then_commit: None,
                };
                Ok(vec![
                    self.issue(IntentKind::Resolve { path, side }, pending),
                ])
            }
            Confirm::Discard(items, _) => {
                let mut paths = Vec::new();
                for (key, asked) in items {
                    let now = self
                        .snapshot
                        .as_ref()
                        .and_then(|s| s.groups.find(&key).cloned());
                    if now.as_ref() == Some(&asked) {
                        paths.push(key.path);
                    } else {
                        self.push_notice(Notice {
                            action: ActionKind::Discard,
                            subject: Some(key.path),
                            problem: Problem::Refused {
                                code: "changed_since_asked".into(),
                                reason: "The file changed after the question was asked; nothing was discarded".into(),
                            },
                        });
                    }
                }
                let mut sends = paths.into_iter().map(|path| {
                    let kind = IntentKind::Discard { path: path.clone() };
                    let pending = Pending {
                        action: ActionKind::Discard,
                        generation: 0,
                        subject: Some(path),
                        key: None,
                        sent: None,
                        then_commit: None,
                    };
                    (kind, pending)
                });
                let Some((first, first_pending)) = sends.next() else {
                    return Ok(vec![]);
                };
                self.queue.extend(sends);
                Ok(vec![self.issue(first, first_pending)])
            }
        }
    }

    /// Commits what is staged with the typed message (donor `commit`).
    pub fn commit(&mut self) -> Result<Intent, Refusal> {
        self.may_mutate(ActionKind::Commit)?;
        let (_, sent) = self.commit_message()?;
        let staged = self.snapshot.as_ref().expect("loaded").groups.staged.len();
        if staged == 0 && !self.amend {
            return self.refuse(ActionKind::Commit, Refusal::NothingStaged);
        }
        Ok(self.issue_commit(sent))
    }

    /// Keeps a commit for the status read that shows the last stage or unstage, where the
    /// list does not show it yet: what is staged cannot be told from that list, and neither
    /// can whether to stage all. It then takes what is staged and stages nothing itself.
    /// Answers what to send meanwhile; `None` when the list is current and the commit can be
    /// decided now.
    pub fn hold_commit(&mut self) -> Result<Option<Vec<Intent>>, Refusal> {
        if self.read_at >= self.changed_at {
            return Ok(None);
        }
        self.may_mutate(ActionKind::Commit)?;
        let (_, sent) = self.commit_message()?;
        self.held = Some(sent);
        let read = !self.reads_after(self.changed_at);
        Ok(Some(read.then(|| self.refresh()).into_iter().collect()))
    }

    /// Whether a status read asked for at `at` or later is still out.
    fn reads_after(&self, at: u64) -> bool {
        let mut later = self.pending.range(IntentId(at)..);
        later.any(|(_, p)| p.action == ActionKind::Status)
    }

    /// The commit that waited for the list, now that the list is current.
    fn commit_held(&mut self) -> Option<Intent> {
        if self.read_at < self.changed_at {
            return None;
        }
        let sent = self.held.take()?;
        let staged = &self.snapshot.as_ref()?.groups.staged;
        if staged.is_empty() && !sent.amend {
            let _ = self.refuse::<()>(ActionKind::Commit, Refusal::NothingStaged);
            return None;
        }
        Some(self.issue_commit(sent))
    }

    fn issue_commit(&mut self, sent: Sent) -> Intent {
        let (message, amend) = (message_of(&sent.subject, &sent.body), sent.amend);
        let pending = Pending {
            action: ActionKind::Commit,
            generation: 0,
            subject: None,
            key: None,
            sent: Some(sent),
            then_commit: None,
        };
        self.issue(IntentKind::Commit { message, amend }, pending)
    }

    /// With nothing staged: stages every unstaged change, then commits (the Theia
    /// view's "Stage All and Commit"). The commit is decided once the stage is accepted.
    pub fn commit_staging_all(&mut self) -> Result<Intent, Refusal> {
        self.may_mutate(ActionKind::Commit)?;
        let (message, sent) = self.commit_message()?;
        let paths = self.section_paths(Section::Unstaged);
        if paths.is_empty() {
            return self.refuse(ActionKind::Commit, Refusal::NothingStaged);
        }
        let pending = Pending {
            action: ActionKind::Stage,
            generation: 0,
            subject: None,
            key: None,
            sent: None,
            then_commit: Some((message, sent)),
        };
        Ok(self.issue(IntentKind::Stage { paths }, pending))
    }

    fn commit_message(&mut self) -> Result<(String, Sent), Refusal> {
        if self.subject.trim().is_empty() {
            return self.refuse(ActionKind::Commit, Refusal::EmptyMessage);
        }
        let sent = Sent {
            subject: self.subject.clone(),
            body: self.body.clone(),
            amend: self.amend,
        };
        Ok((self.message(), sent))
    }

    /// Switches to the branch under the branch list's cursor.
    pub fn pick_branch(&mut self) -> Result<Intent, Refusal> {
        let name = self
            .candidates()
            .get(self.branch_cursor)
            .map(|b| b.name.clone());
        match name {
            Some(name) => self.switch_branch(&name),
            None => self.refuse(ActionKind::SwitchBranch, Refusal::EmptyBranchName),
        }
    }

    pub fn switch_branch(&mut self, name: &str) -> Result<Intent, Refusal> {
        self.may_mutate(ActionKind::SwitchBranch)?;
        if name.trim().is_empty() {
            return self.refuse(ActionKind::SwitchBranch, Refusal::EmptyBranchName);
        }
        self.no_drafts_under(ActionKind::SwitchBranch)?;
        let pending = Pending {
            action: ActionKind::SwitchBranch,
            generation: 0,
            subject: Some(name.to_owned()),
            key: None,
            sent: None,
            then_commit: None,
        };
        Ok(self.issue(
            IntentKind::SwitchBranch {
                name: name.to_owned(),
            },
            pending,
        ))
    }

    pub fn create_branch(&mut self, name: &str) -> Result<Intent, Refusal> {
        self.may_mutate(ActionKind::CreateBranch)?;
        if name.trim().is_empty() {
            return self.refuse(ActionKind::CreateBranch, Refusal::EmptyBranchName);
        }
        let pending = Pending {
            action: ActionKind::CreateBranch,
            generation: 0,
            subject: Some(name.to_owned()),
            key: None,
            sent: None,
            then_commit: None,
        };
        Ok(self.issue(
            IntentKind::CreateBranch {
                name: name.to_owned(),
            },
            pending,
        ))
    }

    pub fn fetch(&mut self) -> Result<Intent, Refusal> {
        self.may_mutate(ActionKind::Fetch)?;
        Ok(self.plain(IntentKind::Fetch))
    }

    pub fn push(&mut self) -> Result<Intent, Refusal> {
        self.may_mutate(ActionKind::Push)?;
        Ok(self.plain(IntentKind::Push))
    }

    // ---- results -----------------------------------------------------------

    /// Applies the owner's answer to one request and returns the reads or the queued
    /// mutation that follow it. A mutation is never repeated here: after an unknown
    /// result nothing follows and the state waits to be read by the user.
    pub fn complete(
        &mut self,
        id: IntentId,
        outcome: &Outcome,
        payload: Option<&CompletionPayload>,
    ) -> Vec<Intent> {
        let Some(pending) = self.pending.remove(&id) else {
            self.counters.unknown += 1;
            return vec![];
        };
        match pending.action {
            ActionKind::Status => self.status_done(id, outcome, payload),
            ActionKind::Diff => {
                self.diff_done(id, &pending, outcome, payload);
                vec![]
            }
            ActionKind::Log => self.log_done(&pending, outcome, payload),
            ActionKind::Branches => {
                self.branches_done(id, &pending, outcome, payload);
                vec![]
            }
            ActionKind::Blame
            | ActionKind::Show
            | ActionKind::History
            | ActionKind::CommitDiff
            | ActionKind::ShowRevision
            | ActionKind::Conflict => {
                self.read_done(id, &pending, outcome, payload);
                vec![]
            }
            _ => self.mutation_done(id, &pending, outcome, payload),
        }
    }

    fn older(&mut self, pending: &Pending) -> bool {
        let older = pending.generation < self.generation;
        if older {
            self.counters.stale_dropped += 1;
        }
        older
    }

    fn status_done(
        &mut self,
        id: IntentId,
        outcome: &Outcome,
        payload: Option<&CompletionPayload>,
    ) -> Vec<Intent> {
        if id.0 < self.last_status {
            self.counters.stale_dropped += 1;
            return vec![];
        }
        self.last_status = id.0;
        if id.0 < self.changed_at && self.reads_after(self.changed_at) {
            // It may have been read before the last change, and the read after it is out.
            self.counters.stale_dropped += 1;
            return vec![];
        }
        let shown = matches!(
            (outcome, payload),
            (Outcome::Accepted, Some(CompletionPayload::Scm(_)))
        );
        if !shown && self.held.take().is_some() {
            let _ = self.refuse::<()>(ActionKind::Commit, Refusal::NotRead);
        }
        match (outcome, payload) {
            (Outcome::Accepted, Some(CompletionPayload::Scm(status))) => {
                self.status_problem = None;
                self.read_at = id.0;
                self.apply_status(status);
                // A read asked for after an unknown result reconciles it.
                self.uncertain.retain(|u| id.0 < u.marked_at);
                let mut next: Vec<Intent> = self.commit_held().into_iter().collect();
                // A commit moves the log: it is read after it.
                if self.want_log && next.is_empty() {
                    self.want_log = false;
                    next.extend(self.request_log());
                }
                next.extend(self.ask_restored());
                next
            }
            (Outcome::Accepted, _) => {
                self.status_problem = Some(Problem::Failed {
                    reason: "the owner's answer was not a status".into(),
                });
                vec![]
            }
            (other, _) => {
                self.status_problem = Problem::of(other);
                vec![]
            }
        }
    }

    fn ask_restored(&mut self) -> Vec<Intent> {
        let wanted = std::mem::take(&mut self.restored_open);
        let mut intents = Vec::new();
        for key in wanted {
            if let Ok(Some(intent)) = self.open_diff(&key) {
                intents.push(intent);
            }
        }
        intents
    }

    fn apply_status(&mut self, status: &ScmStatus) {
        let next = Snapshot {
            groups: Groups::classify(&status.changes),
            head: Head::of(status),
            state: status.state.clone(),
            oid: status.head.clone(),
        };
        let old_keys = self.keys();
        if self.snapshot.as_ref() != Some(&next) {
            self.generation += 1;
        }
        self.snapshot = Some(next);
        let keys = self.keys();
        self.selected.retain(|k| keys.contains(k));
        self.cursor = self.nearest(&old_keys, &keys, self.cursor.clone());
        self.anchor = self.nearest(&old_keys, &keys, self.anchor.clone());
        if self.selected.is_empty()
            && let Some(cursor) = self.cursor.clone()
        {
            self.selected.insert(cursor);
        }
        self.diffs.retain(|k, _| keys.contains(k));
        let snapshot = self.snapshot.as_ref().expect("just set");
        for (key, view) in &mut self.diffs {
            let now = snapshot.groups.find(key).map(|change| Basis {
                state: snapshot.state.clone(),
                head: snapshot.oid.clone(),
                change: change.clone(),
            });
            if view.basis != now && view.basis.is_some() && view.state != DiffState::Loading {
                view.stale = true;
            }
        }
        if self.log_cursor >= self.log_len() {
            self.log_cursor = 0;
        }
        self.review_after_status();
        self.reveal_cursor();
    }

    /// The key to put the cursor on after the list changed: itself; else the next row
    /// of its own section that is still listed, or the one before it (so staging one
    /// file after another walks down the unstaged files and never lands on a staged
    /// one); else, with its section gone, the row now where it was.
    fn nearest(&self, old: &[RowKey], new: &[RowKey], key: Option<RowKey>) -> Option<RowKey> {
        let key = key?;
        if new.contains(&key) {
            return Some(key);
        }
        if new.is_empty() {
            return None;
        }
        let at = old.iter().position(|k| *k == key).unwrap_or(0);
        let kept = |k: &&RowKey| k.section == key.section && new.contains(k);
        let after = old.iter().skip(at + 1).find(kept);
        let before = || old.iter().take(at).rev().find(kept);
        if let Some(neighbour) = after.or_else(before) {
            return Some(neighbour.clone());
        }
        Some(new[at.min(new.len() - 1)].clone())
    }

    fn log_len(&self) -> usize {
        match &self.log {
            LogState::Ready(entries) => entries.len(),
            _ => 0,
        }
    }

    fn diff_done(
        &mut self,
        id: IntentId,
        pending: &Pending,
        outcome: &Outcome,
        payload: Option<&CompletionPayload>,
    ) {
        let Some(key) = pending.key.clone() else {
            self.counters.stale_dropped += 1;
            return;
        };
        let in_review = self.review.diffs.get(&key).and_then(|v| v.request) == Some(id);
        let current = in_review || self.diffs.get(&key).and_then(|v| v.request) == Some(id);
        if !current {
            // Closed, or asked for again since: this answer no longer applies.
            self.counters.stale_dropped += 1;
            return;
        }
        if self.older(pending) {
            if in_review {
                // The Review asks again, at the new generation, once the file is in view.
                self.review.diffs.remove(&key);
            } else if let Some(view) = self.diffs.get_mut(&key) {
                view.state = DiffState::Outdated;
            }
            return;
        }
        let anchor = in_review.then(|| self.review_anchor()).flatten();
        let state = match (outcome, payload) {
            (Outcome::Accepted, Some(CompletionPayload::ScmDiff(result))) => {
                if self.state_moved(result.state.as_ref()) {
                    self.counters.stale_dropped += 1;
                    DiffState::Outdated
                } else {
                    Self::read_diff(result)
                }
            }
            (Outcome::Accepted, _) => {
                DiffState::Unreadable("the owner's answer was not a diff".into())
            }
            (other, _) => DiffState::Problem(Problem::of(other).expect("not accepted")),
        };
        let diffs = if in_review {
            &mut self.review.diffs
        } else {
            &mut self.diffs
        };
        if let Some(view) = diffs.get_mut(&key) {
            view.state = state;
            view.stale = false;
            view.hunk = 0;
            view.folded.clear();
            view.request = None;
        }
        if in_review {
            self.review_restore(anchor);
        }
    }

    fn read_diff(result: &ScmDiffResult) -> DiffState {
        match parse(&result.text) {
            Ok(Parsed::Hunks(hunks)) => DiffState::Hunks(hunks),
            Ok(Parsed::Binary) => DiffState::Binary,
            Ok(Parsed::NoLines) => DiffState::NoLines,
            Err(error) => DiffState::Unreadable(error.to_string()),
        }
    }

    /// Whether an answer says it was read at a repository state other than the one the
    /// list shows: a field both name that differs.
    fn state_moved(&self, answer: Option<&RepoState>) -> bool {
        let (Some(answer), Some(shown)) = (
            answer,
            self.snapshot.as_ref().and_then(|s| s.state.as_ref()),
        ) else {
            return false;
        };
        fn differs<T: PartialEq>(a: &Option<T>, b: &Option<T>) -> bool {
            matches!((a, b), (Some(a), Some(b)) if a != b)
        }
        differs(&answer.head, &shown.head)
            || differs(&answer.index_generation, &shown.index_generation)
            || differs(&answer.worktree_generation, &shown.worktree_generation)
    }

    fn log_done(
        &mut self,
        pending: &Pending,
        outcome: &Outcome,
        payload: Option<&CompletionPayload>,
    ) -> Vec<Intent> {
        if !self.shows_the_head(payload) && self.older(pending) {
            let waited_for = self.log == LogState::Loading
                && !self.pending.values().any(|p| p.action == ActionKind::Log);
            return waited_for
                .then(|| self.request_log())
                .flatten()
                .into_iter()
                .collect();
        }
        self.log = match (outcome, payload) {
            (Outcome::Accepted, Some(CompletionPayload::ScmLog(result))) => {
                self.log_cursor = 0;
                LogState::Ready(result.commits.clone())
            }
            (Outcome::Accepted, _) => LogState::Problem(Problem::Failed {
                reason: "the owner's answer was not a log".into(),
            }),
            (other, _) => LogState::Problem(Problem::of(other).expect("not accepted")),
        };
        self.log_read_for_amend();
        vec![]
    }

    /// Whether a log starts at the commit the list shows as the last one, which makes it
    /// current however many statuses were read meanwhile. A status may name the commit by
    /// the start of its id.
    fn shows_the_head(&self, log: Option<&CompletionPayload>) -> bool {
        let head = self.snapshot.as_ref().and_then(|s| s.oid.as_deref());
        match (log, head) {
            (Some(CompletionPayload::ScmLog(log)), Some(head)) if !head.is_empty() => log
                .commits
                .first()
                .is_some_and(|last| last.commit.starts_with(head)),
            _ => false,
        }
    }

    fn branches_done(
        &mut self,
        id: IntentId,
        pending: &Pending,
        outcome: &Outcome,
        payload: Option<&CompletionPayload>,
    ) {
        if self.branches_request != Some(id) {
            // The list was closed or asked for again since: this answer no longer applies.
            self.counters.stale_dropped += 1;
            return;
        }
        if self.older(pending) {
            self.branches = BranchList::Outdated;
            return;
        }
        self.branches = match (outcome, payload) {
            (Outcome::Accepted, Some(CompletionPayload::ScmBranches(result))) => {
                self.branch_cursor = if self.prompt.is_some() {
                    0
                } else {
                    result.branches.iter().position(|b| b.current).unwrap_or(0)
                };
                BranchList::Ready(result.branches.clone())
            }
            (Outcome::Accepted, _) => BranchList::Problem(Problem::Failed {
                reason: "the owner's answer was not a branch list".into(),
            }),
            (other, _) => BranchList::Problem(Problem::of(other).expect("not accepted")),
        };
    }

    fn mutation_done(
        &mut self,
        id: IntentId,
        pending: &Pending,
        outcome: &Outcome,
        payload: Option<&CompletionPayload>,
    ) -> Vec<Intent> {
        match outcome {
            Outcome::Accepted => {
                self.generation += 1;
                self.changed_at = self.next_intent;
                self.settle_receipt(
                    id,
                    Some(match payload {
                        Some(CompletionPayload::ScmState(state)) => Landed::of(state),
                        _ => Landed {
                            head: None,
                            index_generation: None,
                        },
                    }),
                );
                if let Some(CompletionPayload::ScmDiscarded(done)) = payload {
                    self.undo.push(Undo {
                        path: done.path.clone(),
                        restore_id: done.restore_id.clone(),
                    });
                }
                if pending.action == ActionKind::Restore {
                    self.undo.pop();
                }
                if let Some(sent) = &pending.sent {
                    self.draft_sent(sent);
                    self.want_log = true;
                }
                if let Some((message, sent)) = &pending.then_commit {
                    let commit = Pending {
                        action: ActionKind::Commit,
                        generation: 0,
                        subject: None,
                        key: None,
                        sent: Some(sent.clone()),
                        then_commit: None,
                    };
                    let amend = sent.amend;
                    // The files it commits are the ones just staged and the ones that
                    // were already staged.
                    let staged: Vec<String> = self
                        .receipts
                        .iter()
                        .find(|r| r.id == id)
                        .map(|r| r.paths.clone())
                        .unwrap_or_default();
                    let intent = self.issue(
                        IntentKind::Commit {
                            message: message.clone(),
                            amend,
                        },
                        commit,
                    );
                    if let Some(r) = self.receipts.iter_mut().find(|r| r.id == intent.id) {
                        for path in staged {
                            if !r.paths.contains(&path) {
                                r.unsaved.extend(
                                    self.documents
                                        .get(&path)
                                        .filter(|d| d.unsaved)
                                        .map(|d| d.path.clone()),
                                );
                                if let Some(revision) =
                                    self.documents.get(&path).and_then(|d| d.saved_revision)
                                {
                                    r.saved.push((path.clone(), revision));
                                }
                                r.paths.push(path);
                            }
                        }
                    }
                    return vec![intent];
                }
                if let Some((kind, next)) = self.queue.pop_front() {
                    return vec![self.issue(kind, next)];
                }
                if pending.action == ActionKind::Resolve {
                    // The file is settled: the conflict view has nothing left to show.
                    self.read = None;
                    self.read_back.clear();
                    if self.mode == Mode::Read {
                        self.mode = Mode::Changes;
                    }
                }
                if matches!(
                    pending.action,
                    ActionKind::SwitchBranch | ActionKind::CreateBranch | ActionKind::Merge
                ) {
                    if self.mode == Mode::Branches {
                        self.mode = Mode::Changes;
                    }
                    self.want_log = true;
                }
                if let Some(CompletionPayload::ScmMerged(merged)) = payload
                    && !merged.merged
                {
                    self.push_notice(Notice {
                        action: pending.action,
                        subject: pending.subject.clone(),
                        problem: Problem::Stopped {
                            reason: "the merge stopped on conflicts; the files are listed under Conflicted"
                                .into(),
                        },
                    });
                }
                self.status_problem = None;
                vec![self.plain(IntentKind::Status)]
            }
            other => {
                // The rest of a batch is not sent after one that did not succeed.
                self.queue.clear();
                self.settle_receipt(id, None);
                let problem = Problem::of(other).expect("not accepted");
                // A commit refused because the index moved since it was reviewed: read it again.
                let moved = matches!(
                    other,
                    Outcome::Refused { code, .. } if code == "index_changed"
                );
                if let Problem::Uncertain { reason } = &problem {
                    // The state is read again, and the log with it, when the user asks.
                    self.want_log = true;
                    self.uncertain.push(Uncertain {
                        action: pending.action,
                        reason: reason.clone(),
                        marked_at: self.next_intent,
                    });
                }
                self.push_notice(Notice {
                    action: pending.action,
                    subject: pending.subject.clone(),
                    problem,
                });
                if moved {
                    vec![self.plain(IntentKind::Status)]
                } else {
                    vec![]
                }
            }
        }
    }

    /// What a commit sent leaves of the draft: a field typed in while it ran stays, and
    /// so does a box ticked (donor `commit`'s `then`).
    fn draft_sent(&mut self, sent: &Sent) {
        if self.subject == sent.subject {
            self.subject.clear();
        }
        if self.body == sent.body {
            self.body.clear();
        }
        if self.amend == sent.amend {
            self.amend = false;
            self.amend_loaded = None;
            self.amend_body_unread = false;
        }
    }

    // ---- scrolling ---------------------------------------------------------

    pub fn scroll_by(&mut self, delta: isize) {
        let rows = self.row_count();
        let page = self.page();
        let max = rows.saturating_sub(page);
        match (&mut self.read, self.mode) {
            (Some(read), Mode::Read) => read.scroll = step_clamped(read.scroll, delta, max),
            _ => self.scroll = step_clamped(self.scroll, delta, max),
        }
    }

    /// The first row the list shows.
    pub fn scroll(&self) -> usize {
        match (&self.read, self.mode) {
            (Some(read), Mode::Read) => read.scroll,
            _ => self.scroll,
        }
    }

    fn reveal_cursor(&mut self) {
        let Some(cursor) = self.cursor.clone() else {
            return;
        };
        let at = {
            let rows = crate::layout::rows(self, false, self.width);
            rows.iter().position(|row| row.is_file(&cursor))
        };
        if let Some(at) = at {
            self.reveal(at);
        }
    }

    pub(crate) fn reveal(&mut self, row: usize) {
        let page = self.page().max(1);
        if row < self.scroll {
            self.scroll = row;
        } else if row >= self.scroll + page {
            self.scroll = row + 1 - page;
        }
    }

    pub(crate) fn page(&self) -> usize {
        crate::layout::regions(
            self,
            ratatui::layout::Rect::new(0, 0, self.width, self.height),
        )
        .list
        .height as usize
    }

    pub(crate) fn row_count(&self) -> usize {
        crate::layout::rows(self, false, self.width).len()
    }
}

impl DiffView {
    /// A diff asked for again keeps the hunk the reader was on and what they folded.
    fn layout_from(&mut self, old: &DiffView) {
        self.hunk = old.hunk;
        self.folded = old.folded.clone();
    }
}

/// `at` moved by `delta` within `len` rows, stopping at the ends.
fn step(at: usize, delta: isize, len: usize) -> usize {
    if len == 0 {
        return 0;
    }
    step_clamped(at, delta, len - 1)
}

fn step_clamped(at: usize, delta: isize, max: usize) -> usize {
    (at as isize + delta).clamp(0, max as isize) as usize
}
