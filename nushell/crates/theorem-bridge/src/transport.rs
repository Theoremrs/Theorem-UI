//! The one seam between the bridge and the host's operation route.
//!
//! A transport sends exactly what it is given, once. It does not retry, so a lost write reaches
//! [`crate::outcome::interpret`] as [`Reply::Lost`] and becomes `uncertain`.

use crate::outcome::Reply;

/// Sends requests to one workspace host.
pub trait Transport {
    /// The host this transport sends to, as a snapshot names it.
    fn host(&self) -> String;

    /// `GET /api/environment/v1/workspaces/:id/capabilities`.
    fn capabilities(&self) -> Reply;

    /// `POST /api/environment/v1/workspaces/:id/operations/:operation` with `body`, carrying
    /// `idempotency_key` as the `Idempotency-Key` header.
    fn operation(&self, operation: &str, body: &serde_json::Value, idempotency_key: &str) -> Reply;
}

/// A transport for a shell with no admitted context: every request is refused before sending.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Unadmitted {
    /// Why there is no context.
    pub reason: String,
}

/// A recorded request, for tests and for `theorem status --explain`.
#[derive(Debug, Clone, PartialEq)]
pub struct Sent {
    /// The operation, or `capabilities`.
    pub operation: String,
    /// The body sent.
    pub body: serde_json::Value,
    /// The idempotency key sent.
    pub idempotency_key: Option<String>,
}

/// The host name a [`Scripted`] double reports.
pub const SCRIPTED_HOST: &str = "scripted-host";

/// A host double that answers from a script and records what was sent. Used by the plugin tests;
/// it is not a fixture standing in for a live host in any evidence.
#[derive(Debug, Default)]
pub struct Scripted {
    capabilities: Option<serde_json::Value>,
    answers: std::sync::Mutex<std::collections::VecDeque<(String, Reply)>>,
    sent: std::sync::Mutex<Vec<Sent>>,
}

impl Scripted {
    /// A host whose capabilities reply is `capabilities`.
    #[must_use]
    pub fn new(capabilities: serde_json::Value) -> Self {
        Self {
            capabilities: Some(capabilities),
            ..Self::default()
        }
    }

    /// Queues the reply for the next request to `operation`.
    #[must_use]
    pub fn answer(self, operation: &str, reply: Reply) -> Self {
        self.answers
            .lock()
            .expect("lock poisoned")
            .push_back((operation.to_owned(), reply));
        self
    }

    /// Everything sent so far.
    #[must_use]
    pub fn sent(&self) -> Vec<Sent> {
        self.sent.lock().expect("lock poisoned").clone()
    }
}

impl Transport for Scripted {
    fn host(&self) -> String {
        SCRIPTED_HOST.to_owned()
    }

    fn capabilities(&self) -> Reply {
        self.sent.lock().expect("lock poisoned").push(Sent {
            operation: "capabilities".into(),
            body: serde_json::Value::Null,
            idempotency_key: None,
        });
        Reply::Status {
            status: 200,
            body: self.capabilities.clone(),
        }
    }

    fn operation(&self, operation: &str, body: &serde_json::Value, idempotency_key: &str) -> Reply {
        self.sent.lock().expect("lock poisoned").push(Sent {
            operation: operation.to_owned(),
            body: body.clone(),
            idempotency_key: Some(idempotency_key.to_owned()),
        });
        let mut answers = self.answers.lock().expect("lock poisoned");
        match answers.iter().position(|(op, _)| op == operation) {
            Some(i) => answers
                .remove(i)
                .map_or_else(unscripted, |(_, reply)| reply),
            None => unscripted(),
        }
    }
}

fn unscripted() -> Reply {
    Reply::Lost {
        why: "the test host has no answer scripted for this request".into(),
    }
}
