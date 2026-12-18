//! The real transport: the workspace host's operation route, authenticated by an admitted context.
//!
//! Two headers go out on every request: `Authorization: Bearer <the context's binding>` and, on an
//! operation, `Idempotency-Key`. There is no `X-CSRF-Token` and no bootstrap pre-flight.
//!
//! The rule, from the workbench 0.3 review of SDK §4.3: **the execution-context bearer *is* the
//! admission for this transport.** A CSRF token defends a browser that attaches ambient cookie
//! credentials automatically, so that a cross-site page can make the user's origin send an
//! authenticated request. A shell process is not that caller. Its binding lives in a host-owned
//! file a cross-site page cannot read, it is presented as an explicit `Authorization` header on
//! every request, and no cross-origin page can attach that header without the host's CORS consent.
//! The browser SDK client keeps its own CSRF path; this transport never uses cookies, so it never
//! needs a token.
//!
//! The practical consequence for a caller: an operation request leaves the process on the first
//! attempt, so a write whose answer never arrives is `uncertain` (§6.3) rather than a pre-send
//! refusal. Nothing here retries it.

use std::time::Duration;

use theorem_bridge::context::Context;
use theorem_bridge::outcome::Reply;
use theorem_bridge::transport::{Admission, Transport};

/// The header names and placeholders this transport sets, in the order it sets them. A value is
/// never named: the bearer goes out on the wire and nowhere else.
const SENDS: [&str; 2] = [
    "Authorization: Bearer <withheld>",
    "Idempotency-Key: <per request>",
];

/// Sends to the host the context names. One request per call; no retries.
pub struct HttpTransport {
    context: Context,
    agent: ureq::Agent,
}

impl std::fmt::Debug for HttpTransport {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("HttpTransport")
            .field("context", &self.context)
            .finish_non_exhaustive()
    }
}

impl HttpTransport {
    /// A transport for `context`.
    #[must_use]
    pub fn new(context: Context) -> Self {
        let agent = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .timeout_global(Some(Duration::from_secs(30)))
            .build()
            .into();
        Self { context, agent }
    }

    fn url(&self, tail: &str) -> String {
        format!(
            "{}/api/environment/v1{tail}",
            self.context.host.trim_end_matches('/')
        )
    }

    fn workspace(&self) -> String {
        format!("/workspaces/{}", self.context.workspace_id)
    }

    fn bearer(&self) -> String {
        format!("Bearer {}", self.context.bearer())
    }
}

fn reply(result: Result<ureq::http::Response<ureq::Body>, ureq::Error>) -> Reply {
    match result {
        Ok(mut r) => Reply::Status {
            status: r.status().as_u16(),
            body: r.body_mut().read_json::<serde_json::Value>().ok(),
        },
        Err(e) => Reply::Lost { why: e.to_string() },
    }
}

impl Transport for HttpTransport {
    fn host(&self) -> String {
        self.context.host.trim_end_matches('/').to_owned()
    }

    fn admission(&self) -> Admission {
        Admission::Admitted {
            context: self.context.view(),
        }
    }

    fn sends(&self) -> Vec<String> {
        SENDS.iter().map(|s| (*s).to_owned()).collect()
    }

    fn capabilities(&self) -> Reply {
        let url = self.url(&format!("{}/capabilities", self.workspace()));
        reply(
            self.agent
                .get(url)
                .header("Authorization", self.bearer())
                .call(),
        )
    }

    fn operation(&self, operation: &str, body: &serde_json::Value, idempotency_key: &str) -> Reply {
        // The bearer is the whole admission, so the operation request is the first request this
        // call makes: no pre-flight stands between a caller and the owner, and a lost answer means
        // the request may have been applied (`Reply::Lost`, which `interpret` reports as
        // `uncertain` for a write) rather than never having left.
        let url = self.url(&format!("{}/operations/{operation}", self.workspace()));
        reply(
            self.agent
                .post(url)
                .header("Authorization", self.bearer())
                .header("Idempotency-Key", idempotency_key)
                .send_json(body),
        )
    }
}
