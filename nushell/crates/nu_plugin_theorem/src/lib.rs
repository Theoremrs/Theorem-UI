//! Theorem commands for Nushell 0.116.1.
//!
//! Every command is a projection of the workspace host's own `WorkspaceCapabilities` listing: a
//! family is offered while the host lists, implements, grants and readies every operation it needs,
//! and otherwise fails with the host's reason before anything is sent. Rows carry a `ref` (what the
//! row is) and a `query` (how and when it was read), so `theorem open` acts on identity, never on a
//! label. Writes return the owner's outcome as a record; a lost write is `uncertain` and the same
//! `--request-id` must be used to resend it.

mod http;
mod values;

use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use nu_plugin::{EngineInterface, EvaluatedCall, Plugin, PluginCommand, SimplePluginCommand};
use nu_protocol::{Category, LabeledError, Record, Signature, Span, SyntaxShape, Type, Value};
use serde_json::json;
use theorem_bridge::catalog::{Availability, Capabilities, Family};
use theorem_bridge::context::{CONTEXT_VARIABLE, Context, ContextError};
use theorem_bridge::exact::Exact;
use theorem_bridge::outcome::{Effect, Outcome, accepted_if_running, interpret};
use theorem_bridge::transport::Transport;

pub use http::HttpTransport;

type SharedTransport = Arc<dyn Transport + Send + Sync>;

/// Where a command's transport comes from.
enum Connector {
    /// The admitted context named by [`CONTEXT_VARIABLE`] in the calling shell's environment.
    Environment,
    /// A given transport (tests).
    Fixed(SharedTransport),
}

/// The plugin.
pub struct TheoremPlugin {
    connector: Connector,
}

impl TheoremPlugin {
    /// The plugin as `plugin add` runs it: each call reads the shell's admitted context.
    #[must_use]
    pub const fn from_environment() -> Self {
        Self {
            connector: Connector::Environment,
        }
    }

    /// A plugin that sends through `transport` (tests and embedding).
    #[must_use]
    pub fn with_transport(transport: SharedTransport) -> Self {
        Self {
            connector: Connector::Fixed(transport),
        }
    }

    fn connect(&self, engine: &EngineInterface) -> Result<SharedTransport, ContextError> {
        match &self.connector {
            Connector::Fixed(t) => Ok(Arc::clone(t)),
            Connector::Environment => {
                let variable = engine
                    .get_env_var(CONTEXT_VARIABLE)
                    .map_err(|e| {
                        ContextError::Malformed(format!("cannot read {CONTEXT_VARIABLE}: {e}"))
                    })?
                    .map(|v| {
                        v.coerce_into_string().map_err(|e| {
                            ContextError::Malformed(format!("{CONTEXT_VARIABLE} is not text: {e}"))
                        })
                    })
                    .transpose()?;
                let context = Context::from_variable(
                    variable.as_deref().map(std::ffi::OsStr::new),
                    now_ms(),
                )?;
                Ok(Arc::new(HttpTransport::new(context)))
            }
        }
    }
}

impl Plugin for TheoremPlugin {
    fn version(&self) -> String {
        env!("CARGO_PKG_VERSION").into()
    }

    fn commands(&self) -> Vec<Box<dyn PluginCommand<Plugin = Self>>> {
        Kind::ALL
            .iter()
            .map(|&kind| Box::new(Command(kind)) as Box<dyn PluginCommand<Plugin = Self>>)
            .collect()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    Status,
    CapabilitySearch,
    RunsList,
    RunsShow,
    RunsStart,
    RunsStop,
    IdeDiagnostics,
    AppsList,
    AgentsList,
    SimulationRuns,
    Open,
}

impl Kind {
    const ALL: [Self; 11] = [
        Self::Status,
        Self::CapabilitySearch,
        Self::RunsList,
        Self::RunsShow,
        Self::RunsStart,
        Self::RunsStop,
        Self::IdeDiagnostics,
        Self::AppsList,
        Self::AgentsList,
        Self::SimulationRuns,
        Self::Open,
    ];

    const fn family(self) -> Option<Family> {
        match self {
            Self::RunsList => Some(Family::RunsList),
            Self::RunsShow => Some(Family::RunsShow),
            Self::RunsStart => Some(Family::RunsStart),
            Self::RunsStop => Some(Family::RunsStop),
            Self::IdeDiagnostics => Some(Family::IdeDiagnostics),
            Self::AppsList => Some(Family::AppsList),
            Self::AgentsList => Some(Family::AgentsList),
            Self::SimulationRuns => Some(Family::SimulationRuns),
            Self::Status | Self::CapabilitySearch | Self::Open => None,
        }
    }

    const fn name(self) -> &'static str {
        match self.family() {
            Some(f) => f.command(),
            None => match self {
                Self::Status => "theorem status",
                Self::CapabilitySearch => "theorem capability search",
                _ => "theorem open",
            },
        }
    }

    const fn description(self) -> &'static str {
        match self {
            Self::Status => {
                "Whether this shell has an admitted Theorem context, and which command families the host serves now"
            }
            Self::CapabilitySearch => {
                "The operations the workspace host lists, with whether each can be sent now"
            }
            Self::RunsList => "The runs the workspace's run owner holds (a snapshot)",
            Self::RunsShow => "One run's state and output so far",
            Self::RunsStart => "Start a run through the run owner; returns the owner's outcome",
            Self::RunsStop => "Stop a run by handle; returns the owner's outcome",
            Self::IdeDiagnostics => "Diagnostics for one document revision",
            Self::AppsList => {
                "Saved Theorem applications (no workspace-host operation serves this yet)"
            }
            Self::AgentsList => {
                "Agents, sessions and tasks (no workspace-host operation serves this yet)"
            }
            Self::SimulationRuns => "Simulation runs (no workspace-host operation serves this yet)",
            Self::Open => {
                "Re-read the item a row's `ref` names; refuses a ref the owner no longer holds"
            }
        }
    }

    fn signature(self) -> Signature {
        let base = Signature::build(self.name()).category(Category::Custom("theorem".into()));
        let request_id = |s: Signature| {
            s.named(
                "request-id",
                SyntaxShape::String,
                "Idempotency key; resend an uncertain write with the same one",
                None,
            )
        };
        match self {
            Self::Status => base.input_output_type(Type::Nothing, Type::record()),
            Self::CapabilitySearch => base
                .optional(
                    "term",
                    SyntaxShape::String,
                    "Only operations whose name contains this",
                )
                .input_output_type(Type::Nothing, Type::table()),
            Self::RunsList | Self::AppsList | Self::AgentsList | Self::SimulationRuns => {
                base.input_output_type(Type::Nothing, Type::table())
            }
            Self::RunsShow => base
                .required("handle", SyntaxShape::String, "The run's handle")
                .input_output_type(Type::Nothing, Type::record()),
            Self::RunsStart => request_id(
                base.required("name", SyntaxShape::String, "The run configuration's name")
                    .named(
                        "argv",
                        SyntaxShape::List(Box::new(SyntaxShape::String)),
                        "Configure the run with this command first",
                        None,
                    ),
            )
            .input_output_type(Type::Nothing, Type::record()),
            Self::RunsStop => {
                request_id(base.required("handle", SyntaxShape::String, "The run's handle"))
                    .input_output_type(Type::Nothing, Type::record())
            }
            Self::IdeDiagnostics => base
                .required(
                    "resource",
                    SyntaxShape::String,
                    "The document's resource id",
                )
                .required(
                    "revision",
                    SyntaxShape::Any,
                    "The document revision the diagnostics are for",
                )
                .input_output_type(Type::Nothing, Type::table()),
            Self::Open => base.input_output_types(vec![(Type::record(), Type::record())]),
        }
    }
}

struct Command(Kind);

impl SimplePluginCommand for Command {
    type Plugin = TheoremPlugin;

    fn name(&self) -> &str {
        self.0.name()
    }

    fn description(&self) -> &str {
        self.0.description()
    }

    fn signature(&self) -> Signature {
        self.0.signature()
    }

    fn search_terms(&self) -> Vec<&str> {
        vec!["theorem"]
    }

    fn run(
        &self,
        plugin: &TheoremPlugin,
        engine: &EngineInterface,
        call: &EvaluatedCall,
        input: &Value,
    ) -> Result<Value, LabeledError> {
        let span = call.head;
        let transport = match plugin.connect(engine) {
            Ok(t) => t,
            Err(e) if self.0 == Kind::Status => return Ok(status_without_context(&e, span)),
            Err(e) => return Err(refusal(e.code(), &e.to_string(), span)),
        };
        let session = Session::connect(transport, span)?;
        match self.0 {
            Kind::Status => Ok(session.status()),
            Kind::CapabilitySearch => {
                Ok(session.capability_search(call.opt::<String>(0)?.as_deref()))
            }
            Kind::Open => session.reopen(input),
            kind => {
                let family = kind.family().expect("every other command is a family");
                let configures =
                    kind == Kind::RunsStart && call.get_flag::<Vec<String>>("argv")?.is_some();
                session.require(family, configures)?;
                match kind {
                    Kind::RunsList => session.runs_list(),
                    Kind::RunsShow => session.runs_show(&call.req::<String>(0)?),
                    Kind::RunsStart => session.runs_start(call),
                    Kind::RunsStop => session.runs_stop(call),
                    Kind::IdeDiagnostics => session.diagnostics(call),
                    _ => unreachable!("families with no host operation are refused by `require`"),
                }
            }
        }
    }
}

/// One command's view of the host: the listing it read and when.
struct Session {
    transport: SharedTransport,
    capabilities: Capabilities,
    read_at_ms: u64,
    span: Span,
}

impl Session {
    fn connect(transport: SharedTransport, span: Span) -> Result<Self, LabeledError> {
        let read_at_ms = now_ms();
        let body = match interpret(transport.capabilities(), Effect::Read) {
            Outcome::Completed(value) => value
                .to_json()
                .map_err(|e| refusal("capabilities_inexact", &e.to_string(), span))?,
            other => return Err(outcome_error(&other, "the host's capabilities", span)),
        };
        let capabilities = Capabilities::from_json(&body)
            .map_err(|e| refusal("capabilities_unreadable", &e.to_string(), span))?;
        Ok(Self {
            transport,
            capabilities,
            read_at_ms,
            span,
        })
    }

    /// Refuses before sending when `family` cannot run. `runs start` needs `run.configure` only
    /// when it configures (`configures`).
    fn require(&self, family: Family, configures: bool) -> Result<(), LabeledError> {
        let availability = if family == Family::RunsStart && !configures {
            self.capabilities.availability("run.start")
        } else {
            self.capabilities.family(family)
        };
        match availability {
            Availability::Available => Ok(()),
            Availability::Unavailable { cause, reason } => Err(refusal(
                cause.word(),
                &format!("{} is unavailable: {reason}", family.command()),
                self.span,
            )),
        }
    }

    fn query(&self, request_id: &str, operation: &str, coverage: &str) -> Value {
        let s = self.span;
        let c = &self.capabilities;
        record(
            s,
            [
                ("id", Value::string(request_id, s)),
                ("operation", Value::string(operation, s)),
                ("coverage", Value::string(coverage, s)),
                ("read_at_ms", int(self.read_at_ms, s)),
                ("workspace", Value::string(&c.workspace_id, s)),
                ("epoch", Value::string(&c.epoch, s)),
                ("cursor", Value::string(&c.cursor, s)),
            ],
        )
    }

    fn read(
        &self,
        operation: &str,
        body: &serde_json::Value,
        request_id: &str,
    ) -> Result<Exact, LabeledError> {
        match interpret(
            self.transport.operation(operation, body, request_id),
            Effect::Read,
        ) {
            Outcome::Completed(value) => Ok(value),
            other => Err(outcome_error(&other, operation, self.span)),
        }
    }

    fn write(&self, operation: &str, body: &serde_json::Value, request_id: &str) -> Outcome {
        interpret(
            self.transport.operation(operation, body, request_id),
            Effect::Write,
        )
    }

    fn status(&self) -> Value {
        let s = self.span;
        let families = Family::ALL
            .iter()
            .map(|&f| {
                let (available, cause, reason) = match self.capabilities.family(f) {
                    Availability::Available => (true, Value::nothing(s), Value::nothing(s)),
                    Availability::Unavailable { cause, reason } => (
                        false,
                        Value::string(cause.word(), s),
                        Value::string(reason, s),
                    ),
                };
                record(
                    s,
                    [
                        ("command", Value::string(f.command(), s)),
                        (
                            "operations",
                            Value::list(
                                f.operations()
                                    .iter()
                                    .map(|o| Value::string(*o, s))
                                    .collect(),
                                s,
                            ),
                        ),
                        ("available", Value::bool(available, s)),
                        ("cause", cause),
                        ("reason", reason),
                    ],
                )
            })
            .collect();
        record(
            s,
            [
                ("context", Value::string("admitted", s)),
                ("reason", Value::nothing(s)),
                ("host_version", Value::string(&self.capabilities.version, s)),
                (
                    "query",
                    self.query(&request_id(), "capabilities", "snapshot"),
                ),
                ("families", Value::list(families, s)),
            ],
        )
    }

    fn capability_search(&self, term: Option<&str>) -> Value {
        let s = self.span;
        let id = request_id();
        let rows = self
            .capabilities
            .operations
            .iter()
            .filter(|e| term.is_none_or(|t| e.operation.contains(t)))
            .map(|e| {
                let (available, reason) = match self.capabilities.availability(&e.operation) {
                    Availability::Available => (true, Value::nothing(s)),
                    Availability::Unavailable { reason, .. } => (false, Value::string(reason, s)),
                };
                record(
                    s,
                    [
                        ("operation", Value::string(&e.operation, s)),
                        ("implemented", Value::bool(e.implemented, s)),
                        ("granted", Value::bool(e.granted, s)),
                        ("ready", Value::bool(e.ready, s)),
                        ("available", Value::bool(available, s)),
                        ("reason", reason),
                        ("query", self.query(&id, "capabilities", "snapshot")),
                    ],
                )
            })
            .collect();
        Value::list(rows, s)
    }

    fn run_ref(&self, handle: &str) -> Value {
        let s = self.span;
        record(
            s,
            [
                ("kind", Value::string("run", s)),
                (
                    "workspace",
                    Value::string(&self.capabilities.workspace_id, s),
                ),
                ("handle", Value::string(handle, s)),
            ],
        )
    }

    fn runs_list(&self) -> Result<Value, LabeledError> {
        let id = request_id();
        let answer = self.read("run.list", &json!({}), &id)?;
        // An answer with no `runs` is an older host that lists only configurations: not "no runs".
        let Some(Exact::List(runs)) = answer.field("runs") else {
            return Err(refusal(
                "runs_not_listed",
                "The host's run.list names no runs; it may list only configurations",
                self.span,
            ));
        };
        let query = self.query(&id, "run.list", "snapshot");
        let rows = runs
            .iter()
            .filter_map(|run| {
                let handle = run
                    .field("handle")
                    .and_then(Exact::as_str)
                    .filter(|h| !h.is_empty())?;
                let mut row = values::to_record(run, self.span);
                row.push("ref", self.run_ref(handle));
                row.push("query", query.clone());
                Some(Value::record(row, self.span))
            })
            .collect();
        Ok(Value::list(rows, self.span))
    }

    fn runs_show(&self, handle: &str) -> Result<Value, LabeledError> {
        let id = request_id();
        let answer = self.read("run.subscribe", &json!({ "handle": handle }), &id)?;
        let mut row = values::to_record(&answer, self.span);
        row.insert("handle", Value::string(handle, self.span));
        row.push("ref", self.run_ref(handle));
        // stdout and stderr are everything so far, not a delta: a snapshot of a live run.
        row.push("query", self.query(&id, "run.subscribe", "snapshot"));
        Ok(Value::record(row, self.span))
    }

    fn runs_start(&self, call: &EvaluatedCall) -> Result<Value, LabeledError> {
        let name: String = call.req(0)?;
        let id = call
            .get_flag::<String>("request-id")?
            .unwrap_or_else(request_id);
        if name.trim().is_empty() {
            return Ok(self.outcome(
                &Outcome::refused("empty_name", "A run needs a configuration name"),
                &id,
                "start",
            ));
        }
        if let Some(argv) = call.get_flag::<Vec<String>>("argv")? {
            if argv.first().is_none_or(String::is_empty) {
                return Ok(self.outcome(
                    &Outcome::refused("empty_command", "A configuration needs a command"),
                    &id,
                    "configure",
                ));
            }
            let configured = self.write(
                "run.configure",
                &json!({ "name": name.trim(), "argv": argv }),
                &format!("{id}.configure"),
            );
            if !matches!(configured, Outcome::Completed(_)) {
                return Ok(self.outcome(&configured, &id, "configure"));
            }
        }
        let started = accepted_if_running(self.write(
            "run.start",
            &json!({ "name": name.trim(), "wait": false }),
            &format!("{id}.start"),
        ));
        Ok(self.outcome(&started, &id, "start"))
    }

    fn runs_stop(&self, call: &EvaluatedCall) -> Result<Value, LabeledError> {
        let handle: String = call.req(0)?;
        let id = call
            .get_flag::<String>("request-id")?
            .unwrap_or_else(request_id);
        if handle.is_empty() {
            return Ok(self.outcome(
                &Outcome::refused("no_handle", "A stop needs the run handle"),
                &id,
                "stop",
            ));
        }
        let stopped = self.write("run.stop", &json!({ "handle": handle }), &id);
        Ok(self.outcome(&stopped, &id, "stop"))
    }

    fn diagnostics(&self, call: &EvaluatedCall) -> Result<Value, LabeledError> {
        let resource: String = call.req(0)?;
        let revision = values::to_exact(&call.req::<Value>(1)?)?
            .to_json()
            .map_err(|e| refusal("invalid_args", &e.to_string(), self.span))?;
        let id = request_id();
        let answer = self.read(
            "diagnostics.subscribe",
            &json!({ "resource_id": resource, "revision": revision }),
            &id,
        )?;
        let Some(Exact::List(items)) = answer.field("diagnostics") else {
            return Err(refusal(
                "diagnostics_not_listed",
                "The host's answer names no diagnostics",
                self.span,
            ));
        };
        let s = self.span;
        let answered_revision = answer
            .field("revision")
            .map_or_else(|| Value::nothing(s), |r| values::to_value(r, s));
        let query = self.query(&id, "diagnostics.subscribe", "revision");
        let rows = items
            .iter()
            .map(|d| {
                let mut row = values::to_record(d, s);
                row.push(
                    "ref",
                    record(
                        s,
                        [
                            ("kind", Value::string("diagnostic", s)),
                            (
                                "workspace",
                                Value::string(&self.capabilities.workspace_id, s),
                            ),
                            ("resource", Value::string(&resource, s)),
                            ("revision", answered_revision.clone()),
                            (
                                "id",
                                d.field("id")
                                    .map_or_else(|| Value::nothing(s), |v| values::to_value(v, s)),
                            ),
                        ],
                    ),
                );
                row.push("query", query.clone());
                Value::record(row, s)
            })
            .collect();
        Ok(Value::list(rows, s))
    }

    /// Re-reads what a row's `ref` names. Only run refs are reopened; a ref from another workspace,
    /// or one the run owner no longer lists, is refused rather than matched by label.
    fn reopen(&self, input: &Value) -> Result<Value, LabeledError> {
        let s = self.span;
        let target = match input {
            Value::Record { val, .. } => val
                .get("ref")
                .and_then(|r| r.as_record().ok())
                .unwrap_or(val),
            _ => {
                return Err(refusal(
                    "invalid_args",
                    "Pipe a row with a `ref`, or a ref record, into theorem open",
                    s,
                ));
            }
        };
        let text = |key: &str| {
            target
                .get(key)
                .and_then(|v| v.as_str().ok())
                .map(str::to_owned)
        };
        if text("kind").as_deref() != Some("run") {
            return Err(refusal(
                "unsupported_ref",
                "theorem open reopens run refs only so far",
                s,
            ));
        }
        if text("workspace").as_deref() != Some(self.capabilities.workspace_id.as_str()) {
            return Err(refusal(
                "other_workspace",
                "The ref names another workspace than this shell's",
                s,
            ));
        }
        let Some(handle) = text("handle") else {
            return Err(refusal("invalid_args", "The ref names no handle", s));
        };
        self.require(Family::RunsList, false)?;
        let listed = self.read("run.list", &json!({}), &request_id())?;
        let present = matches!(listed.field("runs"), Some(Exact::List(runs))
            if runs.iter().any(|r| r.field("handle").and_then(Exact::as_str) == Some(handle.as_str())));
        if !present {
            return Err(refusal(
                "ref_removed",
                &format!("The run owner no longer holds run {handle}"),
                s,
            ));
        }
        self.require(Family::RunsShow, false)?;
        self.runs_show(&handle)
    }

    fn outcome(&self, outcome: &Outcome, request_id: &str, stage: &str) -> Value {
        let s = self.span;
        let mut row = Record::new();
        row.push("outcome", Value::string(outcome.word(), s));
        row.push("stage", Value::string(stage, s));
        row.push("request_id", Value::string(request_id, s));
        match outcome {
            Outcome::Accepted { handle, .. } => {
                row.push("handle", Value::string(handle, s));
                row.push("ref", self.run_ref(handle));
            }
            Outcome::Rejected { code, reason } | Outcome::Conflict { code, reason } => {
                row.push("code", Value::string(code, s));
                row.push("reason", Value::string(reason, s));
            }
            Outcome::Cancelled { reason }
            | Outcome::Failed { reason }
            | Outcome::Uncertain { reason } => {
                row.push("reason", Value::string(reason, s));
            }
            Outcome::Completed(_) => {}
        }
        Value::record(row, s)
    }
}

fn status_without_context(error: &ContextError, s: Span) -> Value {
    let families = Family::ALL
        .iter()
        .map(|f| {
            record(
                s,
                [
                    ("command", Value::string(f.command(), s)),
                    (
                        "operations",
                        Value::list(
                            f.operations()
                                .iter()
                                .map(|o| Value::string(*o, s))
                                .collect(),
                            s,
                        ),
                    ),
                    ("available", Value::bool(false, s)),
                    ("cause", Value::string(error.code(), s)),
                    ("reason", Value::string(error.to_string(), s)),
                ],
            )
        })
        .collect();
    record(
        s,
        [
            ("context", Value::string(error.code(), s)),
            ("reason", Value::string(error.to_string(), s)),
            ("host_version", Value::nothing(s)),
            ("query", Value::nothing(s)),
            ("families", Value::list(families, s)),
        ],
    )
}

fn outcome_error(outcome: &Outcome, what: &str, span: Span) -> LabeledError {
    match outcome {
        Outcome::Rejected { code, reason } | Outcome::Conflict { code, reason } => {
            refusal(code, &format!("{what}: {reason}"), span)
        }
        Outcome::Cancelled { reason }
        | Outcome::Failed { reason }
        | Outcome::Uncertain { reason } => {
            refusal(outcome.word(), &format!("{what}: {reason}"), span)
        }
        Outcome::Completed(_) | Outcome::Accepted { .. } => refusal("unexpected", what, span),
    }
}

fn refusal(code: &str, message: &str, span: Span) -> LabeledError {
    LabeledError::new(message.to_owned())
        .with_code(format!("theorem::{code}"))
        .with_label(code.to_owned(), span)
}

fn record<const N: usize>(span: Span, fields: [(&str, Value); N]) -> Value {
    let mut r = Record::new();
    for (k, v) in fields {
        r.push(k, v);
    }
    Value::record(r, span)
}

fn int(n: u64, span: Span) -> Value {
    // Milliseconds since 1970 fit i64 for the next 292 million years.
    Value::int(i64::try_from(n).unwrap_or(i64::MAX), span)
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

/// A fresh request id for one command. Writes print it so a person can resend with `--request-id`.
fn request_id() -> String {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    format!("nu-{}-{}-{n}", std::process::id(), now_ms())
}
