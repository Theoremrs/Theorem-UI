//! The real transport: the workspace host's operation route, authenticated by an admitted context.
//!
//! Unverified against a live host from this repository (no host is reachable here). The headers
//! follow the SDK's route: `Authorization: Bearer`, `X-CSRF-Token` from
//! `GET /api/environment/v1/bootstrap`, and `Idempotency-Key`.

use std::sync::OnceLock;
use std::time::Duration;

use theorem_bridge::context::Context;
use theorem_bridge::outcome::Reply;
use theorem_bridge::transport::{Admission, Transport};

/// The header names and placeholders this transport sets, in the order it sets them. A value is
/// never named: the bearer goes out on the wire and nowhere else.
const SENDS: [&str; 3] = [
    "Authorization: Bearer <withheld>",
    "X-CSRF-Token: <withheld>",
    "Idempotency-Key: <per request>",
];

/// Sends to the host the context names. One request per call; no retries.
pub struct HttpTransport {
    context: Context,
    agent: ureq::Agent,
    csrf: OnceLock<Result<String, String>>,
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
        Self {
            context,
            agent,
            csrf: OnceLock::new(),
        }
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

    fn csrf(&self) -> Result<&str, &str> {
        self.csrf
            .get_or_init(|| {
                let reply = self
                    .agent
                    .get(self.url("/bootstrap"))
                    .header("Authorization", self.bearer())
                    .call();
                match reply {
                    Ok(mut r) if r.status().is_success() => r
                        .body_mut()
                        .read_json::<serde_json::Value>()
                        .ok()
                        .and_then(|b| {
                            b.get("csrfToken")
                                .and_then(|t| t.as_str())
                                .map(str::to_owned)
                        })
                        .ok_or_else(|| "the host's bootstrap named no CSRF token".to_owned()),
                    Ok(r) => Err(format!(
                        "the host's bootstrap answered HTTP {}",
                        r.status().as_u16()
                    )),
                    Err(e) => Err(e.to_string()),
                }
            })
            .as_deref()
            .map_err(String::as_str)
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
        // Without a CSRF token nothing is sent, so nothing can have been applied: a refusal, with
        // its own code (a lost bootstrap is not proof of being signed out).
        let csrf = match self.csrf() {
            Ok(token) => token.to_owned(),
            Err(why) => {
                return Reply::Status {
                    status: 400,
                    body: Some(serde_json::json!({
                        "code": "csrf_unavailable",
                        "detail": format!("Not sent: the host's bootstrap gave no CSRF token ({why})"),
                    })),
                };
            }
        };
        let url = self.url(&format!("{}/operations/{operation}", self.workspace()));
        reply(
            self.agent
                .post(url)
                .header("Authorization", self.bearer())
                .header("X-CSRF-Token", csrf)
                .header("Idempotency-Key", idempotency_key)
                .send_json(body),
        )
    }
}
