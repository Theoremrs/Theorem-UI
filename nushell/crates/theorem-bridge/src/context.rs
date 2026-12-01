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
//!
//! Reading a context names fields and never values. A derived deserializer would quote whatever
//! value failed to match its declared type, and one of those values is the bearer, so [`Context`]`
//! ::from_text` reads the object by hand and refuses by field name.

use std::path::{Path, PathBuf};

/// The environment variable that names the context file.
pub const CONTEXT_VARIABLE: &str = "THEOREM_EXECUTION_CONTEXT";

/// The schema word of the context file.
pub const CONTEXT_SCHEMA: &str = "theorem-execution-context/1";

/// What a shell may be told about an admitted context.
///
/// This type has no field able to hold a bearer: [`Context::view`] is the only way to make one,
/// and it copies every field but the token. An explain record built from it cannot leak a
/// credential, whatever else a later change adds to it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ContextView {
    /// The schema word of the context file this view came from.
    pub schema: String,
    /// The host origin, such as `https://host.example`.
    pub host: String,
    /// The workspace the context admits.
    pub workspace_id: String,
    /// The host epoch the context was issued under.
    pub epoch: String,
    /// When the context stops being valid, in Unix milliseconds.
    pub expires_at_ms: u64,
}

/// An admitted context. `Debug` withholds the token.
#[derive(Clone, PartialEq, Eq)]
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
    /// Every refusal names the field that failed and what it should have held, and never a value
    /// from the file: a value that fails its own type check could be the bearer.
    ///
    /// # Errors
    ///
    /// [`ContextError::Malformed`] or [`ContextError::Expired`].
    pub fn from_text(text: &str, now_ms: u64) -> Result<Self, ContextError> {
        let body: serde_json::Value = serde_json::from_str(text).map_err(|e| {
            ContextError::Malformed(format!(
                "the context file is not JSON (line {}, column {})",
                e.line(),
                e.column()
            ))
        })?;
        let Some(object) = body.as_object() else {
            return Err(ContextError::Malformed(
                "the context file is not an object".into(),
            ));
        };
        let text_of = |field: &str| -> Result<String, ContextError> {
            object
                .get(field)
                .and_then(serde_json::Value::as_str)
                .filter(|v| !v.is_empty())
                .map(str::to_owned)
                .ok_or_else(|| {
                    ContextError::Malformed(format!("`{field}` is missing, empty, or not text"))
                })
        };
        let schema = text_of("schema")?;
        if schema != CONTEXT_SCHEMA {
            return Err(ContextError::Malformed(format!(
                "`schema` does not say {CONTEXT_SCHEMA}"
            )));
        }
        let expires_at_ms = object
            .get("expires_at_ms")
            .and_then(serde_json::Value::as_u64)
            .ok_or_else(|| {
                ContextError::Malformed("`expires_at_ms` is missing or not an integer".into())
            })?;
        if expires_at_ms <= now_ms {
            return Err(ContextError::Expired);
        }
        Ok(Self {
            schema,
            host: text_of("host")?,
            workspace_id: text_of("workspace_id")?,
            token: text_of("token")?,
            epoch: text_of("epoch")?,
            expires_at_ms,
        })
    }

    /// The bearer to send; only a transport calls this.
    #[must_use]
    pub fn bearer(&self) -> &str {
        &self.token
    }

    /// The redacted face of this context: every field but the bearer, which no `ContextView`
    /// can carry.
    #[must_use]
    pub fn view(&self) -> ContextView {
        ContextView {
            schema: self.schema.clone(),
            host: self.host.clone(),
            workspace_id: self.workspace_id.clone(),
            epoch: self.epoch.clone(),
            expires_at_ms: self.expires_at_ms,
        }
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

    #[test]
    fn a_value_that_fails_its_type_check_is_named_by_field_never_printed() {
        // The wrong-typed field here holds the bearer text. A derived deserializer would have
        // quoted it: `invalid type: string "s3cret", expected u64`.
        let leaky = GOOD.replace(r#""expires_at_ms":2000"#, r#""expires_at_ms":"s3cret""#);
        let err = Context::from_text(&leaky, 1000).expect_err("a wrong-typed expiry");
        assert!(matches!(err, ContextError::Malformed(_)), "{err:?}");
        assert!(!err.to_string().contains("s3cret"), "{err}");
        assert!(err.to_string().contains("expires_at_ms"), "{err}");

        // The same for the bearer field itself, and for a file that is not JSON at all.
        let token_number = GOOD.replace(r#""token":"s3cret""#, r#""token":90210"#);
        let err = Context::from_text(&token_number, 1000).expect_err("a wrong-typed token");
        assert!(!err.to_string().contains("90210"), "{err}");
        assert!(err.to_string().contains("token"), "{err}");
        let err = Context::from_text("{oops", 0).expect_err("not JSON");
        assert!(matches!(err, ContextError::Malformed(_)), "{err:?}");
    }

    #[test]
    fn the_view_carries_every_field_but_the_bearer() {
        let c = Context::from_text(GOOD, 1000).expect("valid");
        let view = c.view();
        assert_eq!(view.workspace_id, "w1");
        assert_eq!(view.expires_at_ms, 2000);
        assert_eq!(view.schema, CONTEXT_SCHEMA);
        // `ContextView` has no bearer field, so there is nothing to assert the absence of; the
        // debug output is the only way a value could appear, and it holds no token.
        assert!(!format!("{view:?}").contains("s3cret"));
    }
}
