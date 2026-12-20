//! The pane's stages and the small types they share.

use theorem_workbench_core::effect::TerminalBackend;
use theorem_workbench_core::ids::EffectId;

use crate::bound::Bound;

/// A profile row, copied at the moment it was chosen.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Choice {
    pub id: String,
    pub label: String,
    pub backend: TerminalBackend,
    pub argv: Option<Vec<String>>,
}

/// What a failed stage can be tried again as, by a person's explicit choice.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Intent {
    Open(Choice),
    Attach {
        session: String,
        backend: TerminalBackend,
    },
}

/// An open in flight. Its answer is the only thing that says whether a
/// process started, so an unknown one stays unknown.
pub(crate) struct Opening {
    pub choice: Choice,
    pub effect: EffectId,
    pub uncertain: Option<String>,
    /// The program this one follows, named so it is never read as continuation.
    pub follows: Option<String>,
    /// What the answer's attachment falls back to, and the id prefix of the
    /// binding this open starts.
    pub prefix: String,
    pub attachment: String,
    /// The id of the launch this open is an attempt of.
    pub operation: String,
    /// The agent run whose `code.start` asked for this open: it is issued an
    /// input claim once the terminal is bound (IN-02). It lives on the open
    /// itself, so an open that never starts, or that the person leaves, grants
    /// no one, and a later open in the pane cannot inherit it.
    pub grant: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum FailureKind {
    Unavailable,
    NotFound,
    Refused,
    Failed,
}

/// A host reason as a person reads it: a reason the host left empty is said
/// to be missing instead of drawn as a blank.
pub(crate) fn reason_text(reason: &str) -> &str {
    if reason.trim().is_empty() {
        "The host gave no reason."
    } else {
        reason
    }
}

pub(crate) struct Failure {
    pub kind: FailureKind,
    pub reason: String,
    pub code: Option<String>,
    pub intent: Intent,
}

/// A saved binding waiting for the first call that may start work.
#[derive(Clone, Debug)]
pub(crate) struct Saved {
    pub workspace: String,
    pub session: String,
    pub backend: TerminalBackend,
    /// What this pane showed until its host restarted.
    pub before: Option<Before>,
}

/// The program a pane was bound to, to tell the same one from another.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Before {
    pub program: u64,
    pub epoch: u64,
}

pub(crate) enum Stage {
    Choosing,
    Restoring(Saved),
    Opening(Opening),
    Bound(Box<Bound>),
    Failed(Failure),
}
