//! Whether a result read earlier still describes the host, decided from stamps alone.
//!
//! The host route this bridge uses offers no cursor-based event feed for runs: `run.list` is a
//! snapshot and `run.subscribe` answers the cumulative state of one run. So there is nothing to
//! replay across an interval, and a refresh cannot splice new events onto an old page. Following
//! the browser's activity projection (a newer epoch starts over, a sequence gap waits for the
//! owner's snapshot), any change the bridge cannot account for marks the earlier result
//! [`Stale`] and asks for a reload; it never merges.

/// What a result was read under: the workspace and the host's epoch and cursor at that time.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Stamp {
    /// The workspace the result is from.
    pub workspace: String,
    /// The host epoch it was read under.
    pub epoch: String,
    /// The host's cursor when it was read.
    pub cursor: String,
}

/// Why an earlier result can no longer be trusted as current.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Stale {
    /// The host restarted or was replaced: nothing from the old epoch carries over.
    EpochChanged {
        /// The epoch the result was read under.
        was: String,
        /// The epoch now.
        now: String,
    },
    /// The host's cursor moved and no event feed accounts for the interval, so it is a gap.
    CursorGap {
        /// The cursor the result was read at.
        was: String,
        /// The cursor now.
        now: String,
    },
    /// Cumulative output is no longer an extension of what was held (truncated or rewritten).
    OutputRewound,
    /// The output no longer fits the bounded resident size; it is not held partly.
    Overflow {
        /// The bound, in bytes.
        limit: usize,
    },
}

impl Stale {
    /// The stable word a table shows and a script matches.
    #[must_use]
    pub const fn word(&self) -> &'static str {
        match self {
            Self::EpochChanged { .. } => "epoch_changed",
            Self::CursorGap { .. } => "cursor_gap",
            Self::OutputRewound => "output_rewound",
            Self::Overflow { .. } => "output_overflow",
        }
    }
}

impl std::fmt::Display for Stale {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::EpochChanged { was, now } => {
                write!(f, "the host epoch changed from {was} to {now}")
            }
            Self::CursorGap { was, now } => write!(
                f,
                "the host cursor moved from {was} to {now} with no event feed to account for it"
            ),
            Self::OutputRewound => f.write_str("the run's output no longer extends what was held"),
            Self::Overflow { limit } => {
                write!(
                    f,
                    "the run's output exceeds the {limit}-byte resident bound"
                )
            }
        }
    }
}

/// What a saved analysis value says about the read it came from.
///
/// A saved value is a snapshot of one read, never a live view. It names when it was read, which
/// host answered, the host generation (epoch) and cursor, and the digest of the rows as read, so
/// a value edited since (or filtered in a pipeline) is told apart from the one the host gave.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Snapshot {
    /// When the host was read, in Unix milliseconds.
    pub read_at_ms: u64,
    /// The host that answered.
    pub host: String,
    /// The workspace, host generation and cursor it was read under.
    pub stamp: Stamp,
    /// `sha256:` digest of the rows' canonical JSON.
    pub digest: String,
}

impl Snapshot {
    /// Whether `digest`, computed now from the rows in hand, is the one sealed at read time.
    #[must_use]
    pub fn is_intact(&self, digest: &str) -> bool {
        self.digest == digest
    }
}

/// How the bridge may recover when a held snapshot cannot be extended. Every way is a fresh read
/// of the owner's authoritative state; none replays, splices or reruns anything.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Resolution {
    /// The host generation changed: start over under the new generation.
    Restart,
    /// The cursor moved or the output was rewritten: take a new owner snapshot.
    Resnapshot,
}

impl Resolution {
    /// The stable word a table shows and a script matches.
    #[must_use]
    pub const fn word(self) -> &'static str {
        match self {
            Self::Restart => "restart",
            Self::Resnapshot => "resnapshot",
        }
    }
}

impl Stale {
    /// The way out, or `None` when only a smaller request helps (output past the resident bound).
    #[must_use]
    pub const fn resolution(&self) -> Option<Resolution> {
        match self {
            Self::EpochChanged { .. } => Some(Resolution::Restart),
            Self::CursorGap { .. } | Self::OutputRewound => Some(Resolution::Resnapshot),
            Self::Overflow { .. } => None,
        }
    }
}

/// A stamp from another workspace: not stale, simply not this shell's result.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ForeignWorkspace {
    /// The workspace the result names.
    pub named: String,
    /// The workspace this shell is bound to.
    pub bound: String,
}

impl std::fmt::Display for ForeignWorkspace {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "the result is from workspace {}, this shell is bound to {}",
            self.named, self.bound
        )
    }
}

impl std::error::Error for ForeignWorkspace {}

/// Whether a result stamped `was` is still current under `now`.
///
/// # Errors
///
/// [`ForeignWorkspace`] when the stamps name different workspaces.
pub fn compare(was: &Stamp, now: &Stamp) -> Result<Option<Stale>, ForeignWorkspace> {
    if was.workspace != now.workspace {
        return Err(ForeignWorkspace {
            named: was.workspace.clone(),
            bound: now.workspace.clone(),
        });
    }
    Ok(if was.epoch != now.epoch {
        Some(Stale::EpochChanged {
            was: was.epoch.clone(),
            now: now.epoch.clone(),
        })
    } else if was.cursor != now.cursor {
        Some(Stale::CursorGap {
            was: was.cursor.clone(),
            now: now.cursor.clone(),
        })
    } else {
        None
    })
}

/// How cumulative output moved between two reads.
///
/// Returns the number of bytes appended.
///
/// # Errors
///
/// [`Stale::Overflow`] when `now` exceeds `limit` bytes, and [`Stale::OutputRewound`] when it does
/// not start with `previous`.
pub fn output_continuity(previous: &str, now: &str, limit: usize) -> Result<usize, Stale> {
    if now.len() > limit {
        return Err(Stale::Overflow { limit });
    }
    if !now.starts_with(previous) {
        return Err(Stale::OutputRewound);
    }
    Ok(now.len() - previous.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn stamp(epoch: &str, cursor: &str) -> Stamp {
        Stamp {
            workspace: "w1".into(),
            epoch: epoch.into(),
            cursor: cursor.into(),
        }
    }

    #[test]
    fn identical_stamps_are_current() {
        assert_eq!(compare(&stamp("1", "c"), &stamp("1", "c")), Ok(None));
    }

    #[test]
    fn a_new_epoch_wins_over_a_moved_cursor() {
        let stale = compare(&stamp("1", "c1"), &stamp("2", "c2")).expect("same workspace");
        assert_eq!(stale.map(|s| s.word()), Some("epoch_changed"));
    }

    #[test]
    fn a_moved_cursor_is_a_gap_not_something_to_splice() {
        let stale = compare(&stamp("1", "c1"), &stamp("1", "c2")).expect("same workspace");
        assert_eq!(stale.map(|s| s.word()), Some("cursor_gap"));
    }

    #[test]
    fn a_gap_resolves_by_a_new_snapshot_and_a_new_epoch_by_a_restart() {
        let word = |s: Stale| s.resolution().map(Resolution::word);
        assert_eq!(
            word(Stale::CursorGap {
                was: "a".into(),
                now: "b".into()
            }),
            Some("resnapshot")
        );
        assert_eq!(
            word(Stale::EpochChanged {
                was: "1".into(),
                now: "2".into()
            }),
            Some("restart")
        );
        assert_eq!(word(Stale::OutputRewound), Some("resnapshot"));
        assert_eq!(
            word(Stale::Overflow { limit: 1 }),
            None,
            "nothing partial is kept"
        );
    }

    #[test]
    fn a_snapshot_is_intact_only_for_the_digest_sealed_at_read() {
        let snapshot = Snapshot {
            read_at_ms: 1,
            host: "h".into(),
            stamp: stamp("1", "c"),
            digest: "sha256:aa".into(),
        };
        assert!(snapshot.is_intact("sha256:aa"));
        assert!(!snapshot.is_intact("sha256:bb"));
    }

    #[test]
    fn another_workspace_is_refused_not_called_stale() {
        let mut other = stamp("1", "c");
        other.workspace = "w2".into();
        assert!(compare(&other, &stamp("1", "c")).is_err());
    }

    #[test]
    fn output_extends_rewinds_or_overflows() {
        assert_eq!(output_continuity("ab", "abcd", 16), Ok(2));
        assert_eq!(output_continuity("ab", "ab", 16), Ok(0));
        assert_eq!(
            output_continuity("abc", "ab", 16),
            Err(Stale::OutputRewound)
        );
        assert_eq!(
            output_continuity("ab", "xbcd", 16),
            Err(Stale::OutputRewound)
        );
        assert_eq!(
            output_continuity("ab", "abcdef", 4),
            Err(Stale::Overflow { limit: 4 })
        );
    }
}
