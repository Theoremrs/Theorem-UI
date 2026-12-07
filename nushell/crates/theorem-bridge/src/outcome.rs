//! The seven logical outcomes (SDK §5) and how a host reply maps onto them.
//!
//! The mapping keeps the browser owner's rules (`src/lib/workbench/environment/result.ts`): a 4xx
//! is the host's decision and nothing was applied; a lost answer, a 408 or a 5xx leaves a write
//! `uncertain` and is never retried here, while a read simply `failed`.

use crate::exact::Exact;

/// Whether a call can change owner state. A write's lost answer is uncertain, a read's is a failure.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Effect {
    /// Only reads.
    Read,
    /// May change owner state.
    Write,
}

/// What the owner said, kept distinct so a script can branch on it.
#[derive(Debug, Clone, PartialEq)]
pub enum Outcome {
    /// The owner finished and answered with this value.
    Completed(Exact),
    /// The owner took the work and it continues under `handle`.
    Accepted {
        /// The owner's handle for the work.
        handle: String,
        /// The whole answer.
        value: Exact,
    },
    /// The owner refused; nothing was applied.
    Rejected {
        /// The owner's (or the bridge's pre-send) code.
        code: String,
        /// Words for a person.
        reason: String,
    },
    /// The owner refused because the state moved (`409`, `stale_revision`).
    Conflict {
        /// The owner's code.
        code: String,
        /// Words for a person.
        reason: String,
    },
    /// The work was cancelled before it finished.
    Cancelled {
        /// Words for a person.
        reason: String,
    },
    /// A read did not get an answer.
    Failed {
        /// Words for a person.
        reason: String,
    },
    /// A write may or may not have been applied; nothing is retried.
    Uncertain {
        /// Words for a person.
        reason: String,
    },
}

impl Outcome {
    /// The stable word a table shows and a script matches.
    #[must_use]
    pub const fn word(&self) -> &'static str {
        match self {
            Self::Completed(_) => "completed",
            Self::Accepted { .. } => "accepted",
            Self::Rejected { .. } => "rejected",
            Self::Conflict { .. } => "conflict",
            Self::Cancelled { .. } => "cancelled",
            Self::Failed { .. } => "failed",
            Self::Uncertain { .. } => "uncertain",
        }
    }

    /// A refusal decided before anything was sent.
    #[must_use]
    pub fn refused(code: &str, reason: impl Into<String>) -> Self {
        Self::Rejected {
            code: code.to_owned(),
            reason: reason.into(),
        }
    }
}

/// What came back from one request, before interpretation.
#[derive(Debug, Clone, PartialEq)]
pub enum Reply {
    /// An HTTP status and its body, when there was one.
    Status {
        /// The status code.
        status: u16,
        /// The parsed body, if it was JSON.
        body: Option<serde_json::Value>,
    },
    /// No answer at all: the connection dropped, timed out or was aborted.
    Lost {
        /// What the transport saw.
        why: String,
    },
}

/// Maps a reply onto an outcome. A 2xx is `completed`; the caller promotes a write that returned
/// a running handle to `accepted` (see [`accepted_if_running`]).
#[must_use]
pub fn interpret(reply: Reply, effect: Effect) -> Outcome {
    let (status, body) = match reply {
        Reply::Lost { why } => return lost(effect, why),
        Reply::Status { status, body } => (status, body),
    };
    let problem = |key: &str| {
        body.as_ref()
            .and_then(|b| b.get(key))
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned)
    };
    let reason = || {
        problem("detail")
            .or_else(|| problem("title"))
            .unwrap_or_else(|| format!("The host answered HTTP {status}"))
    };
    match status {
        200..=299 => match body.as_ref().map(Exact::from_json).transpose() {
            Ok(value) => Outcome::Completed(value.unwrap_or(Exact::Nothing)),
            // The owner answered, but not in a form the shell can carry exactly.
            Err(e) => match effect {
                Effect::Read => Outcome::Failed {
                    reason: format!("The answer cannot be shown exactly: {e}"),
                },
                Effect::Write => Outcome::Uncertain {
                    reason: format!(
                        "The host applied the request but its answer cannot be read exactly: {e}"
                    ),
                },
            },
        },
        401 => Outcome::Rejected {
            code: "signed_out".into(),
            reason: reason(),
        },
        403 => Outcome::Rejected {
            code: "forbidden".into(),
            reason: reason(),
        },
        409 => Outcome::Conflict {
            code: problem("code").unwrap_or_else(|| "conflict".into()),
            reason: reason(),
        },
        408 => lost(effect, reason()),
        400..=499 => {
            let code = problem("code").unwrap_or_else(|| {
                if status == 404 {
                    "not_found".into()
                } else {
                    format!("http_{status}")
                }
            });
            if code == "stale_revision" {
                Outcome::Conflict {
                    code,
                    reason: reason(),
                }
            } else {
                Outcome::Rejected {
                    code,
                    reason: reason(),
                }
            }
        }
        _ => lost(effect, reason()),
    }
}

fn lost(effect: Effect, reason: String) -> Outcome {
    match effect {
        Effect::Read => Outcome::Failed { reason },
        Effect::Write => Outcome::Uncertain { reason },
    }
}

/// Promotes a completed write whose answer carries a non-empty `handle` to `accepted`. A write that
/// should have returned one and did not leaves work nobody can stop: `uncertain`.
#[must_use]
pub fn accepted_if_running(outcome: Outcome) -> Outcome {
    let Outcome::Completed(value) = outcome else {
        return outcome;
    };
    match value.field("handle").and_then(Exact::as_str) {
        Some(handle) if !handle.is_empty() => Outcome::Accepted {
            handle: handle.to_owned(),
            value,
        },
        _ => Outcome::Uncertain {
            reason: "The host started the work but returned no handle".into(),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn status(status: u16, body: serde_json::Value) -> Reply {
        Reply::Status {
            status,
            body: Some(body),
        }
    }

    #[test]
    fn a_lost_write_is_uncertain_and_a_lost_read_failed() {
        let lost = || Reply::Lost {
            why: "reset".into(),
        };
        assert_eq!(interpret(lost(), Effect::Write).word(), "uncertain");
        assert_eq!(interpret(lost(), Effect::Read).word(), "failed");
        assert_eq!(
            interpret(status(503, json!({})), Effect::Write).word(),
            "uncertain"
        );
        assert_eq!(
            interpret(status(408, json!({})), Effect::Write).word(),
            "uncertain"
        );
    }

    #[test]
    fn four_hundreds_keep_the_hosts_code() {
        let o = interpret(
            status(422, json!({"code": "empty_command", "detail": "no argv"})),
            Effect::Write,
        );
        assert_eq!(
            o,
            Outcome::Rejected {
                code: "empty_command".into(),
                reason: "no argv".into()
            }
        );
        assert_eq!(
            interpret(status(404, json!({})), Effect::Read),
            Outcome::Rejected {
                code: "not_found".into(),
                reason: "The host answered HTTP 404".into()
            }
        );
        assert!(
            matches!(interpret(status(401, json!({})), Effect::Read), Outcome::Rejected { code, .. } if code == "signed_out")
        );
    }

    #[test]
    fn stale_state_is_a_conflict_not_a_refusal() {
        assert_eq!(
            interpret(
                status(409, json!({"code": "already_exists"})),
                Effect::Write
            )
            .word(),
            "conflict"
        );
        assert_eq!(
            interpret(
                status(400, json!({"code": "stale_revision"})),
                Effect::Write
            )
            .word(),
            "conflict"
        );
    }

    #[test]
    fn a_start_without_a_handle_is_uncertain() {
        let ok = interpret(status(200, json!({"handle": "r1"})), Effect::Write);
        assert!(
            matches!(accepted_if_running(ok), Outcome::Accepted { handle, .. } if handle == "r1")
        );
        let none = interpret(status(200, json!({})), Effect::Write);
        assert_eq!(accepted_if_running(none).word(), "uncertain");
    }

    #[test]
    fn an_answer_that_cannot_be_carried_exactly_is_not_shown_rounded() {
        let o = interpret(status(200, json!({"bytes": u64::MAX})), Effect::Read);
        assert_eq!(o.word(), "failed");
    }
}
