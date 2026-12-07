//! The admitted execution context a shell process needs before it may call the host.
//!
//! **No host issues one today.** `terminal.open` carries no env, token or socket, and the workspace
//! host passes no credential to terminal children (see `docs/plans/theorem-workbench-0.2/
//! PLAN-AND-PROGRESS.md`, "Execution context"). The bridge therefore defines the smallest context it
//! would accept and reports [`ContextError::NotAdmitted`] when none is present, rather than reading
//! a browser cookie, a deployment token or an ambient MCP configuration.
//!
//! The proposed contract: the host (not the user) sets `THEOREM_EXECUTION_CONTEXT` in the child's
//! environment to the path of a file it owns, holding
//! `{"schema": "theorem-execution-context/1", "host": <origin>, "workspace_id": ..., "token": ...,
//! "epoch": ..., "expires_at_ms": <integer>}`. The token never appears in the environment itself,
//! in argv or in any value the bridge prints.

use serde::Deserialize;
use std::path::{Path, PathBuf};

/// The environment variable that names the context file.
pub const CONTEXT_VARIABLE: &str = "THEOREM_EXECUTION_CONTEXT";

/// The schema word of the context file.
pub const CONTEXT_SCHEMA: &str = "theorem-execution-context/1";

/// An admitted context. `Debug` withholds the token.
#[derive(Clone, PartialEq, Eq, Deserialize)]
pub struct Context {
    schema: String,
    /// The host origin, such as `https://host.example`.
    pub host: String,
    /// The workspace the context admits.
    pub workspace_id: String,
    token: String,
    /// The host epoch the context was issued under.
    pub epoch: String,
    /// When the context stops being valid, in Unix milliseconds.
    pub expires_at_ms: u64,
}

impl std::fmt::Debug for Context {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Context")
            .field("host", &self.host)
            .field("workspace_id", &self.workspace_id)
            .field("token", &"<withheld>")
            .field("epoch", &self.epoch)
            .field("expires_at_ms", &self.expires_at_ms)
            .finish_non_exhaustive()
    }
}

/// Why there is no usable context.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ContextError {
    /// The host admitted no context to this process.
    NotAdmitted,
    /// The named file could not be read.
    Unreadable {
        /// The file.
        path: PathBuf,
        /// What reading it said.
        why: String,
    },
    /// The file is not a context of the known schema.
    Malformed(String),
    /// The context has expired.
    Expired,
}

impl ContextError {
    /// The refusal code a command reports.
    #[must_use]
    pub const fn code(&self) -> &'static str {
        match self {
            Self::NotAdmitted => "no_execution_context",
            Self::Unreadable { .. } | Self::Malformed(_) => "execution_context_invalid",
            Self::Expired => "execution_context_expired",
        }
    }
}

impl std::fmt::Display for ContextError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotAdmitted => write!(
                f,
                "no admitted Theorem execution context: the workspace host did not set {CONTEXT_VARIABLE} for this shell"
            ),
            Self::Unreadable { path, why } => write!(f, "cannot read {}: {why}", path.display()),
            Self::Malformed(why) => write!(f, "the execution context is malformed: {why}"),
            Self::Expired => write!(f, "the execution context has expired; open a new terminal"),
        }
    }
}

impl std::error::Error for ContextError {}

impl Context {
    /// Reads the context the host named in `variable`'s value (normally `std::env::var_os(CONTEXT_VARIABLE)`).
    ///
    /// # Errors
    ///
    /// [`ContextError`] when no context was admitted, the file cannot be read or parsed, or it expired.
    pub fn from_variable(
        variable: Option<&std::ffi::OsStr>,
        now_ms: u64,
    ) -> Result<Self, ContextError> {
        let Some(path) = variable.filter(|v| !v.is_empty()) else {
            return Err(ContextError::NotAdmitted);
        };
        Self::from_file(Path::new(path), now_ms)
    }

    /// Reads a context file.
    ///
    /// # Errors
    ///
    /// As [`Context::from_variable`], apart from [`ContextError::NotAdmitted`].
    pub fn from_file(path: &Path, now_ms: u64) -> Result<Self, ContextError> {
        let text = std::fs::read_to_string(path).map_err(|e| ContextError::Unreadable {
            path: path.to_owned(),
            why: e.to_string(),
        })?;
        Self::from_text(&text, now_ms)
    }

    /// Parses a context.
    ///
    /// # Errors
    ///
    /// [`ContextError::Malformed`] or [`ContextError::Expired`].
    pub fn from_text(text: &str, now_ms: u64) -> Result<Self, ContextError> {
        let context: Self =
            serde_json::from_str(text).map_err(|e| ContextError::Malformed(e.to_string()))?;
        if context.schema != CONTEXT_SCHEMA {
            return Err(ContextError::Malformed(format!(
                "schema {} is not {CONTEXT_SCHEMA}",
                context.schema
            )));
        }
        if context.host.is_empty() || context.workspace_id.is_empty() || context.token.is_empty() {
            return Err(ContextError::Malformed(
                "host, workspace_id and token must be present".into(),
            ));
        }
        if context.expires_at_ms <= now_ms {
            return Err(ContextError::Expired);
        }
        Ok(context)
    }

    /// The bearer to send; only a transport calls this.
    #[must_use]
    pub fn bearer(&self) -> &str {
        &self.token
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const GOOD: &str = r#"{"schema":"theorem-execution-context/1","host":"https://h","workspace_id":"w1","token":"s3cret","epoch":"4","expires_at_ms":2000}"#;

    #[test]
    fn no_variable_means_not_admitted() {
        assert_eq!(
            Context::from_variable(None, 0),
            Err(ContextError::NotAdmitted)
        );
        assert_eq!(
            Context::from_variable(Some("".as_ref()), 0),
            Err(ContextError::NotAdmitted)
        );
    }

    #[test]
    fn debug_never_prints_the_token() {
        let c = Context::from_text(GOOD, 1000).expect("valid");
        assert!(!format!("{c:?}").contains("s3cret"));
        assert_eq!(c.bearer(), "s3cret");
    }

    #[test]
    fn expired_and_foreign_contexts_are_refused() {
        assert_eq!(Context::from_text(GOOD, 2000), Err(ContextError::Expired));
        let other = GOOD.replace("context/1", "context/2");
        assert!(matches!(
            Context::from_text(&other, 0),
            Err(ContextError::Malformed(_))
        ));
    }
}
