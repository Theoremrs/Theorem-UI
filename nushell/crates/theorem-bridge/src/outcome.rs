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

/// The owner's own codes that confirm it terminated the requested remaining work (SDK §6.3).
/// A cancellation *request* is not one of these: only a reply carrying the owner's word is.
const CANCELLATION_CODES: [&str; 2] = ["cancelled", "canceled"];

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
        // An expiry decides before any code word: §6.3 says a presentation-request expiry is not
        // proof that an external mutation failed, and it is no more proof that one was cancelled.
        408 => lost(effect, reason()),
        // 409 is this API's conflict status whatever the body calls itself: reporting a revision
        // conflict as a confirmed termination would claim something about the world the owner did
        // not say.
        409 => Outcome::Conflict {
            code: problem("code").unwrap_or_else(|| "conflict".into()),
            reason: reason(),
        },
        400..=499 => {
            let code = problem("code");
            if code
                .as_deref()
                .is_some_and(|c| CANCELLATION_CODES.contains(&c))
            {
                // The owner says it terminated the requested remaining work. That is its own
                // outcome, distinct from a refusal: whatever already happened stays recorded.
                Outcome::Cancelled { reason: reason() }
            } else if code.as_deref() == Some("stale_revision") {
                // A refusal the owner names as stale state is a conflict, not a rejection: the
                // inspected revision moved, and §6.3 asks for refresh or reconciliation.
                Outcome::Conflict {
                    code: "stale_revision".into(),
                    reason: reason(),
                }
            } else {
                Outcome::Rejected {
                    code: code.unwrap_or_else(|| {
                        if status == 404 {
                            "not_found".into()
                        } else {
                            format!("http_{status}")
                        }
                    }),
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

/// Promotes a completed dispatch that answered with a non-empty `handle` to `accepted`, keeping
/// the owner's whole answer.
///
/// Unlike [`accepted_if_running`] this never downgrades an answer with no handle: an operation
/// chosen by name may legitimately complete without returning work, and reporting `uncertain` for
/// it would claim an unknown effect where the owner confirmed one.
#[must_use]
pub fn accepted_with_handle(outcome: Outcome) -> Outcome {
    let Outcome::Completed(value) = outcome else {
        return outcome;
    };
    match value.field("handle").and_then(Exact::as_str) {
        Some(handle) if !handle.is_empty() => Outcome::Accepted {
            handle: handle.to_owned(),
            value,
        },
        _ => Outcome::Completed(value),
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
    fn the_owner_word_cancelled_is_a_cancellation_and_not_a_refusal() {
        // SDK §6.3: "Cancelled — Owner confirms termination of the requested remaining work" and
        // "a cancellation request is not a cancelled outcome". Only the owner's own word decides.
        for code_status in [400u16, 422, 499] {
            assert_eq!(
                interpret(
                    status(
                        code_status,
                        json!({"code": "cancelled", "detail": "the owner stopped it"})
                    ),
                    Effect::Write
                ),
                Outcome::Cancelled {
                    reason: "the owner stopped it".into()
                },
                "HTTP {code_status}"
            );
        }
        // A status the host never documents as a cancellation is still whatever its own code said.
        assert_eq!(
            interpret(status(499, json!({})), Effect::Write),
            Outcome::Rejected {
                code: "http_499".into(),
                reason: "The host answered HTTP 499".into()
            }
        );
        // Asking to cancel is not the same as being cancelled: a refusal that names no
        // cancellation stays a refusal.
        assert_eq!(
            interpret(
                status(
                    403,
                    json!({"code": "cancel_not_permitted", "detail": "no scope"})
                ),
                Effect::Read
            )
            .word(),
            "rejected"
        );
    }

    #[test]
    fn an_expiry_is_never_a_cancellation_or_a_confirmation() {
        // §6.3: "presentation-request expiry is not proof that an external mutation failed". The
        // 408 arm decides before any code word, so a host that answers 408 with `cancelled` still
        // leaves a write uncertain rather than confirming it stopped.
        assert_eq!(
            interpret(status(408, json!({"code": "cancelled"})), Effect::Write).word(),
            "uncertain"
        );
        // Where the owner's word is explicit, it decides: a 409 is the status a conflict usually
        // carries, and `stale_revision` is the code that names one.
        assert_eq!(
            interpret(
                status(409, json!({"code": "stale_revision", "detail": "moved"})),
                Effect::Write
            )
            .word(),
            "conflict"
        );
        // A 409 stays a conflict even when its body says `cancelled`: reporting a revision conflict
        // as a confirmed termination would claim more than the owner said.
        assert_eq!(
            interpret(
                status(409, json!({"code": "cancelled", "detail": "moved"})),
                Effect::Write
            )
            .word(),
            "conflict"
        );
        // A 409 that names nothing is still a conflict, with the default code kept.
        assert_eq!(
            interpret(status(409, json!({})), Effect::Write),
            Outcome::Conflict {
                code: "conflict".into(),
                reason: "The host answered HTTP 409".into()
            }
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
            ),
            Outcome::Conflict {
                code: "stale_revision".into(),
                reason: "The host answered HTTP 400".into()
            },
            "a 400 the owner names stale is still a conflict, with the host's code kept"
        );
    }

    #[test]
    fn a_generic_dispatch_is_promoted_only_when_the_owner_handed_back_work() {
        let with = interpret(status(200, json!({"handle": "j1"})), Effect::Write);
        assert!(matches!(
            accepted_with_handle(with.clone()),
            Outcome::Accepted { handle, .. } if handle == "j1"
        ));
        // An answer with no handle stays completed: the owner confirmed an outcome, and nothing
        // here may invent an unknown one.
        let without = interpret(status(200, json!({"state": "committed"})), Effect::Write);
        assert_eq!(accepted_with_handle(without.clone()), without);
        // A refusal is not promoted whatever it carries.
        let refused = interpret(status(409, json!({"handle": "j1"})), Effect::Write);
        assert_eq!(accepted_with_handle(refused).word(), "conflict");
        // The run-owner rule is stricter on purpose: a start that returned no handle leaves work
        // nobody can stop.
        assert_eq!(accepted_if_running(with).word(), "accepted");
        assert_eq!(accepted_if_running(without).word(), "uncertain");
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
