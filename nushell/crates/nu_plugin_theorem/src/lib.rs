//! Theorem commands for Nushell 0.116.1.
//!
//! Every command is a projection of the workspace host's own `WorkspaceCapabilities` listing: a
//! family is offered while the host lists, implements, grants and readies every operation it needs,
//! and otherwise fails with the host's reason before anything is sent. Rows carry a `ref` (what the
//! row is) and a `query` (how and when it was read), so `theorem open` acts on identity, never on a
//! label. Writes return the owner's outcome as a record; a lost write is `uncertain` and the same
//! `--request-id` must be used to resend it.
//!
//! Two commands make the bridge general-purpose rather than a fixed command set. `theorem invoke`
//! sends any operation the host lists through the canonical envelope, classifying its effect from
//! the descriptor the host declared and never from the operation's name. `theorem adapters` prints
//! a Nu module with one first-class command per listed operation, each dispatching through
//! `theorem invoke`, so a newly registered capability needs a regenerated module and no plugin
//! change. See `nushell/README.md` for what both preserve and what they do not claim.
//!

pub mod adapters;
mod http;
mod values;

use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use nu_plugin::{EngineInterface, EvaluatedCall, Plugin, PluginCommand, SimplePluginCommand};
use nu_protocol::{Category, LabeledError, Record, Signature, Span, SyntaxShape, Type, Value};
use serde_json::json;
use theorem_bridge::catalog::{self, Availability, Capabilities, Family, SWEEP_OPERATION};
use theorem_bridge::context::{CONTEXT_VARIABLE, Context, ContextError};
use theorem_bridge::exact::Exact;
use theorem_bridge::freshness::{self, Snapshot, Stamp};
use theorem_bridge::outcome::{
    Effect, Outcome, Reply, accepted_if_running, accepted_with_handle, interpret,
};
use theorem_bridge::sweep;
use theorem_bridge::transport::{Admission, KeyBook, Transport};

pub use http::HttpTransport;

/// The plugin's own version, recorded in a generated module so a saved file says what made it.
pub const PLUGIN_VERSION: &str = env!("CARGO_PKG_VERSION");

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
    /// Which request each idempotency key was first used with, for as long as this plugin process
    /// lives. Every keyed dispatch shares it, so a key handed to one operation cannot silently
    /// become a second request on another. It catches a reused key before anything is sent; the
    /// owner, which sees the request, is the authority across processes, and this cache manufactures
    /// no durable dispatch guarantee (SDK §6.3).
    keys: Mutex<KeyBook>,
}

impl TheoremPlugin {
    /// The plugin as `plugin add` runs it: each call reads the shell's admitted context.
    #[must_use]
    pub fn from_environment() -> Self {
        Self {
            connector: Connector::Environment,
            keys: Mutex::new(KeyBook::default()),
        }
    }

    /// A plugin that sends through `transport` (tests and embedding).
    #[must_use]
    pub fn with_transport(transport: SharedTransport) -> Self {
        Self {
            connector: Connector::Fixed(transport),
            keys: Mutex::new(KeyBook::default()),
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
    Invoke,
    Adapters,
    RunsList,
    RunsShow,
    RunsStart,
    RunsStop,
    IdeDiagnostics,
    AppsList,
    AgentsList,
    SimulationRuns,
    SimulationSweep,
    Open,
    Snapshot,
    Refresh,
}

impl Kind {
    const ALL: [Self; 16] = [
        Self::Status,
        Self::CapabilitySearch,
        Self::Invoke,
        Self::Adapters,
        Self::RunsList,
        Self::RunsShow,
        Self::RunsStart,
        Self::RunsStop,
        Self::IdeDiagnostics,
        Self::AppsList,
        Self::AgentsList,
        Self::SimulationRuns,
        Self::SimulationSweep,
        Self::Open,
        Self::Snapshot,
        Self::Refresh,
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
            Self::SimulationSweep => Some(Family::SimulationSweep),
            Self::Status
            | Self::CapabilitySearch
            | Self::Invoke
            | Self::Adapters
            | Self::Open
            | Self::Snapshot
            | Self::Refresh => None,
        }
    }

    const fn name(self) -> &'static str {
        match self.family() {
            Some(f) => f.command(),
            None => match self {
                Self::Status => "theorem status",
                Self::CapabilitySearch => "theorem capability search",
                Self::Invoke => "theorem invoke",
                Self::Adapters => "theorem adapters",
                Self::Refresh => "theorem refresh",
                Self::Snapshot => "theorem snapshot",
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
            Self::Invoke => {
                "Send any operation the host lists, through the canonical envelope, with its declared effect"
            }
            Self::Adapters => {
                "Generate a Nu module of first-class commands, one per operation the host lists"
            }
            Self::RunsList => {
                "The runs the workspace's run owner holds (a snapshot; filtering the table in Nu is local to it)"
            }
            Self::RunsShow => {
                "One run's state and output so far, by handle or from a piped row's complete `ref` and `query`"
            }
            Self::RunsStart => "Start a run through the run owner; returns the owner's outcome",
            Self::RunsStop => {
                "Stop a run by handle or from a piped row's complete `ref` and `query`; returns the owner's outcome"
            }
            Self::IdeDiagnostics => "Diagnostics for one document revision",
            Self::AppsList => {
                "Saved Theorem applications (no workspace-host operation serves this yet)"
            }
            Self::AgentsList => {
                "Agents, sessions and tasks (no workspace-host operation serves this yet)"
            }
            Self::SimulationRuns => "Simulation runs (no workspace-host operation serves this yet)",
            Self::SimulationSweep => {
                "Submit a bounded sweep to the simulation owner: pinned per-iteration identity out, the owner's run references back (the owner enforces the bounds; nothing here runs an iteration)"
            }
            Self::Open => {
                "Re-read the item a row's `ref` names; refuses a ref the owner no longer holds"
            }
            Self::Snapshot => {
                "Seal piped run rows as a snapshot: when they were read, from which host and generation, and their digest"
            }
            Self::Refresh => {
                "Re-read piped run rows or a saved snapshot by identity and say whether they are current or stale (a re-read, not a live subscription; it never reruns anything)"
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
            Self::Status => base
                .switch(
                    "explain",
                    "Also say what authority this shell sends: the admitted context's redacted face, and the headers it sets",
                    None,
                )
                .input_output_type(Type::Nothing, Type::record()),
            Self::CapabilitySearch => base
                .optional(
                    "term",
                    SyntaxShape::String,
                    "Only operations whose name contains this",
                )
                .input_output_type(Type::Nothing, Type::table()),
            Self::Invoke => base
                .required("operation", SyntaxShape::String, "The host's operation word, such as `run.list`")
                .optional(
                    "arguments",
                    SyntaxShape::Any,
                    "The input record, exactly as the owner's declared schema names its fields; \
                     `{}` for none. Omit it to pipe one record in.",
                )
                .named(
                    "request-id",
                    SyntaxShape::String,
                    "Idempotency key; resend an uncertain write with the same one",
                    None,
                )
                .input_output_types(vec![
                    (Type::Nothing, Type::record()),
                    (Type::record(), Type::record()),
                ]),
            Self::Adapters => base
                .named(
                    "operation",
                    SyntaxShape::String,
                    "Only operations whose name contains this",
                    None,
                )
                .input_output_type(Type::Nothing, Type::String),
            Self::RunsList | Self::AppsList | Self::AgentsList | Self::SimulationRuns => {
                base.input_output_type(Type::Nothing, Type::table())
            }
            Self::RunsShow => base
                .optional(
                    "handle",
                    SyntaxShape::String,
                    "The run's handle; omit it to use a piped row",
                )
                .input_output_types(vec![
                    (Type::Nothing, Type::record()),
                    (Type::record(), Type::record()),
                ]),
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
            Self::RunsStop => request_id(base.optional(
                "handle",
                SyntaxShape::String,
                "The run's handle; omit it to use a piped row",
            ))
            .input_output_types(vec![
                (Type::Nothing, Type::record()),
                (Type::record(), Type::record()),
            ]),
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
            Self::SimulationSweep => request_id(
                base.required(
                    "plan",
                    SyntaxShape::Any,
                    "Pins (definition, source, dependency, input), `parameters` (one record per iteration), `bounds`, `effects`",
                )
                .named(
                    "rerun-of",
                    SyntaxShape::String,
                    "The earlier sweep this deliberately executes again as a new execution",
                    None,
                )
                .switch(
                    "confirm",
                    "Confirm the new execution that --rerun-of asks for",
                    None,
                ),
            )
            .input_output_type(Type::Nothing, Type::record()),
            Self::Open => base.input_output_types(vec![(Type::record(), Type::record())]),
            Self::Snapshot => base.input_output_types(vec![
                (Type::record(), Type::record()),
                (Type::table(), Type::record()),
            ]),
            Self::Refresh => base
                .switch(
                    "resync",
                    "When the rows cannot be extended (cursor gap, new epoch), take a new owner snapshot instead of asking for a reload",
                    None,
                )
                .input_output_types(vec![
                    (Type::record(), Type::record()),
                    (Type::table(), Type::record()),
                ]),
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
            Err(e) if self.0 == Kind::Status => {
                return Ok(status_without_context(&e, span, call.has_flag("explain")?));
            }
            Err(e) => return Err(refusal(e.code(), &e.to_string(), span)),
        };
        let session = Session::connect(transport, span)?;
        match self.0 {
            Kind::Status => Ok(session.status(call.has_flag("explain")?)),
            Kind::CapabilitySearch => {
                Ok(session.capability_search(call.opt::<String>(0)?.as_deref()))
            }
            Kind::Invoke => session.invoke(call, input, &plugin.keys),
            Kind::Adapters => session.adapters(call.get_flag::<String>("operation")?.as_deref()),
            Kind::Open => session.reopen(input),
            Kind::Snapshot => session.snapshot(input),
            Kind::Refresh => session.refresh(input, call.has_flag("resync")?),
            kind => {
                let family = kind.family().expect("every other command is a family");
                let configures =
                    kind == Kind::RunsStart && call.get_flag::<Vec<String>>("argv")?.is_some();
                session.require(family, configures)?;
                match kind {
                    Kind::RunsList => session.runs_list(),
                    Kind::RunsShow => {
                        let handle = session.run_handle(call.opt::<String>(0)?, input)?;
                        session.runs_show(&handle)
                    }
                    Kind::RunsStart => session.runs_start(call, &plugin.keys),
                    Kind::RunsStop => session.runs_stop(call, input, &plugin.keys),
                    Kind::IdeDiagnostics => session.diagnostics(call),
                    Kind::SimulationSweep => session.sweep(call, &plugin.keys),
                    _ => unreachable!("families with no host operation are refused by `require`"),
                }
            }
        }
    }
}

/// How much of a row's identity a command needs proven.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Needs {
    /// A complete `ref`, and `query.id` when the input is a row.
    Ref,
    /// A complete `ref` and a fully stamped `query` (a refresh needs both).
    Stamped,
}

/// A row's or ref's proven identity.
struct Identity {
    handle: String,
    query: Option<RowQuery>,
}

/// What a row says about the read it came from.
#[derive(Debug, PartialEq)]
struct RowQuery {
    operation: String,
    stamp: Stamp,
    /// The host that answered, when the row says (rows read before it was recorded do not).
    host: Option<String>,
    /// When it was read, in Unix milliseconds, when the row says.
    read_at_ms: Option<u64>,
    /// How many rows the host read answered with, when the row says.
    rows_read: Option<usize>,
}

/// A saved snapshot whose digest, host and rows have been proven.
struct Held {
    snapshot: Snapshot,
    rows: Vec<Value>,
}

/// The most cumulative run output a refresh will hold (1 MiB); more is `output_overflow`, never a
/// partly kept tail.
const MAX_RESIDENT_OUTPUT: usize = 1024 * 1024;

/// One command's view of the host: the listing it read and when.
struct Session {
    transport: SharedTransport,
    host: String,
    admission: Admission,
    capabilities: Capabilities,
    read_at_ms: u64,
    span: Span,
}

impl Session {
    fn connect(transport: SharedTransport, span: Span) -> Result<Self, LabeledError> {
        let read_at_ms = now_ms();
        let admission = transport.admission();
        let body = match interpret(transport.capabilities(), Effect::Read) {
            Outcome::Completed(value) => value
                .to_json()
                .map_err(|e| refusal("capabilities_inexact", &e.to_string(), span))?,
            other => return Err(outcome_error(&other, "the host's capabilities", span)),
        };
        let capabilities = Capabilities::from_json(&body)
            .map_err(|e| refusal("capabilities_unreadable", &e.to_string(), span))?;
        // The context, not the listing, decides which workspace this shell may act in. A host that
        // answers for another workspace than the one it admitted is refused before anything else is
        // read, so no row, ref or receipt is ever built from someone else's workspace.
        if let Some(admitted) = admission.workspace()
            && admitted != capabilities.workspace_id
        {
            return Err(refusal(
                "context_workspace_mismatch",
                &format!(
                    "The admitted context binds workspace {admitted}, but the listing it fetched describes workspace {}; nothing was sent beyond the listing",
                    capabilities.workspace_id
                ),
                span,
            ));
        }
        Ok(Self {
            host: transport.host(),
            admission,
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

    /// How a read was made. `coverage` describes the host read, not the table a pipeline later
    /// makes of it: `where` in Nu is local to the page, which `rows_read` lets a consumer see.
    fn query(&self, request_id: &str, operation: &str, coverage: &str) -> Value {
        self.query_of(request_id, operation, coverage, None)
    }

    fn query_of(
        &self,
        request_id: &str,
        operation: &str,
        coverage: &str,
        rows_read: Option<usize>,
    ) -> Value {
        let s = self.span;
        let c = &self.capabilities;
        let mut q = Record::new();
        q.push("id", Value::string(request_id, s));
        q.push("operation", Value::string(operation, s));
        q.push("coverage", Value::string(coverage, s));
        q.push("read_at_ms", int(self.read_at_ms, s));
        q.push("host", Value::string(&self.host, s));
        q.push("workspace", Value::string(&c.workspace_id, s));
        q.push("epoch", Value::string(&c.epoch, s));
        q.push("cursor", Value::string(&c.cursor, s));
        if let Some(n) = rows_read {
            q.push("rows_read", int_of(n, s));
        }
        Value::record(q, s)
    }

    fn stamp(&self) -> Stamp {
        Stamp {
            workspace: self.capabilities.workspace_id.clone(),
            epoch: self.capabilities.epoch.clone(),
            cursor: self.capabilities.cursor.clone(),
        }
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

    fn status(&self, explain: bool) -> Value {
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
        let mut row = Record::new();
        row.push("context", Value::string("admitted", s));
        row.push("reason", Value::nothing(s));
        row.push("host_version", Value::string(&self.capabilities.version, s));
        row.push(
            "query",
            self.query(&request_id(), "capabilities", "snapshot"),
        );
        row.push("families", Value::list(families, s));
        if explain {
            row.push("admission", self.admission_record(s));
        }
        Value::record(row, s)
    }

    /// What this shell sends as authority, with nothing a credential can sit in. The bearer is
    /// named as withheld; [`Transport::sends`] supplies header names and placeholders only.
    fn admission_record(&self, s: Span) -> Value {
        match &self.admission {
            Admission::Admitted { context } => record(
                s,
                [
                    ("admitted", Value::bool(true, s)),
                    ("why", Value::nothing(s)),
                    ("schema", Value::string(&context.schema, s)),
                    ("host", Value::string(&context.host, s)),
                    ("workspace", Value::string(&context.workspace_id, s)),
                    ("epoch", Value::string(&context.epoch, s)),
                    ("expires_at_ms", int(context.expires_at_ms, s)),
                    (
                        "remaining_ms",
                        int(context.expires_at_ms.saturating_sub(self.read_at_ms), s),
                    ),
                    ("bearer", Value::string("<withheld>", s)),
                    ("sends", strings(&self.transport.sends(), s)),
                ],
            ),
            Admission::NoContext { why } => record(
                s,
                [
                    ("admitted", Value::bool(false, s)),
                    ("why", Value::string(why, s)),
                    ("schema", Value::nothing(s)),
                    ("host", Value::string(self.transport.host(), s)),
                    ("workspace", Value::nothing(s)),
                    ("epoch", Value::nothing(s)),
                    ("expires_at_ms", Value::nothing(s)),
                    ("remaining_ms", Value::nothing(s)),
                    ("bearer", Value::string("<none>", s)),
                    ("sends", strings(&self.transport.sends(), s)),
                ],
            ),
        }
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
                        // What the host declared the operation does, and which rule decided. An
                        // agent reads these before dispatching: discovery alone never dispatches,
                        // and a name is not evidence of an effect (SDK §6.1).
                        (
                            "effect",
                            Value::string(self.capabilities.effect_class(&e.operation).word(), s),
                        ),
                        (
                            "effect_source",
                            Value::string(self.capabilities.effect_source(&e.operation), s),
                        ),
                        (
                            "kind",
                            self.capabilities
                                .declaration(&e.operation)
                                .and_then(|d| d.kind)
                                .map_or_else(|| Value::nothing(s), |k| Value::string(k, s)),
                        ),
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
        let query = self.query_of(&id, "run.list", "snapshot", Some(runs.len()));
        let rows = runs
            .iter()
            .filter_map(|run| self.run_row(run, &query))
            .collect();
        Ok(Value::list(rows, self.span))
    }

    /// One listed run as a row; a run with no handle has no identity and no row.
    fn run_row(&self, run: &Exact, query: &Value) -> Option<Value> {
        let handle = run
            .field("handle")
            .and_then(Exact::as_str)
            .filter(|h| !h.is_empty())?;
        let mut row = values::to_record(run, self.span);
        row.push("ref", self.run_ref(handle));
        row.push("query", query.clone());
        Some(Value::record(row, self.span))
    }

    fn runs_show(&self, handle: &str) -> Result<Value, LabeledError> {
        let id = request_id();
        let answer = self.read("run.subscribe", &json!({ "handle": handle }), &id)?;
        Ok(self.show_row(
            handle,
            &answer,
            &self.query(&id, "run.subscribe", "snapshot"),
        ))
    }

    /// A run's cumulative state as a row. stdout and stderr are everything so far, not a delta.
    fn show_row(&self, handle: &str, answer: &Exact, query: &Value) -> Value {
        let mut row = values::to_record(answer, self.span);
        row.insert("handle", Value::string(handle, self.span));
        row.push("ref", self.run_ref(handle));
        row.push("query", query.clone());
        Value::record(row, self.span)
    }

    fn runs_start(
        &self,
        call: &EvaluatedCall,
        keys: &Mutex<KeyBook>,
    ) -> Result<Value, LabeledError> {
        let name: String = call.req(0)?;
        let supplied = call.get_flag::<String>("request-id")?;
        let id = supplied.clone().unwrap_or_else(request_id);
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
        let body = json!({ "name": name.trim(), "wait": false });
        // One key, one composed request: a changed name or argv under the same `--request-id` is
        // refused before the start leaves the shell, exactly as a bare resend of the same request
        // is permitted to reach the owner.
        if let Some((code, reason)) = self.reused(supplied.as_deref(), &body, keys) {
            return Ok(self.outcome(&Outcome::refused(code, reason), &id, "start"));
        }
        let started = accepted_if_running(self.write("run.start", &body, &format!("{id}.start")));
        Ok(self.outcome(&started, &id, "start"))
    }

    /// Binds a caller-supplied idempotency key to the digest of `body`, returning the refusal if
    /// the key is already bound to a request it cannot be shown to match.
    ///
    /// The rule is one rule for every keyed dispatch in this plugin. A key the bridge generated is
    /// never recorded: it cannot reach a second command, so storing it would grow a long-running
    /// shell's book for no protection. A request with no canonical form is sent unbound — the
    /// bridge cannot compare it, and refusing a legitimate call because its own cache is unsure
    /// would be worse than letting the owner, which sees the request, decide.
    fn reused(
        &self,
        supplied: Option<&str>,
        body: &serde_json::Value,
        keys: &Mutex<KeyBook>,
    ) -> Option<(&'static str, String)> {
        let key = supplied?;
        let digest = Exact::from_json(body).and_then(|exact| exact.digest()).ok();
        let mut keys = keys
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        keys.bind(key, digest.as_deref()).err()
    }

    fn runs_stop(
        &self,
        call: &EvaluatedCall,
        input: &Value,
        keys: &Mutex<KeyBook>,
    ) -> Result<Value, LabeledError> {
        let handle = self.run_handle(call.opt::<String>(0)?, input)?;
        let supplied = call.get_flag::<String>("request-id")?;
        let id = supplied.clone().unwrap_or_else(request_id);
        if handle.is_empty() {
            return Ok(self.outcome(
                &Outcome::refused("no_handle", "A stop needs the run handle"),
                &id,
                "stop",
            ));
        }
        let body = json!({ "handle": handle });
        if let Some((code, reason)) = self.reused(supplied.as_deref(), &body, keys) {
            return Ok(self.outcome(&Outcome::refused(code, reason), &id, "stop"));
        }
        let stopped = self.write("run.stop", &body, &id);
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

    /// What a piped row or ref names, once every identity field is proven present.
    ///
    /// A row is a record with `ref` and `query`; a bare ref is a record of `kind`, `workspace` and
    /// `handle`. Whatever a pipeline dropped is named in the refusal: identity is never rebuilt
    /// from a label, from a sibling column, or from the row's own fields.
    fn identity(&self, input: &Value, needs: Needs) -> Result<Identity, LabeledError> {
        let s = self.span;
        let Value::Record { val, .. } = input else {
            return Err(refusal(
                "invalid_args",
                "Pipe one row with a `ref`, or a ref record",
                s,
            ));
        };
        let (reference, query) = if let Some(reference) = val.get("ref") {
            let Ok(reference) = reference.as_record() else {
                return Err(refusal(
                    "incomplete_ref",
                    "The row's `ref` is not a record",
                    s,
                ));
            };
            let Some(query) = val.get("query").and_then(|q| q.as_record().ok()) else {
                return Err(refusal(
                    "incomplete_query",
                    "The row has no `query` record; read it again rather than guessing which read it came from",
                    s,
                ));
            };
            (reference, Some(query))
        } else if val.contains("query") {
            return Err(refusal(
                "incomplete_ref",
                "The row has a `query` but no `ref`: its identity was dropped in the pipeline",
                s,
            ));
        } else if needs == Needs::Stamped {
            return Err(refusal(
                "incomplete_query",
                "A bare ref has no `query`: pipe the row the read returned",
                s,
            ));
        } else {
            (&**val, None)
        };
        let [kind, workspace, handle] = self.texts(
            reference,
            ["kind", "workspace", "handle"],
            "incomplete_ref",
            "The ref",
        )?;
        if kind != "run" {
            return Err(refusal(
                "unsupported_ref",
                "Only run refs are supported so far",
                s,
            ));
        }
        if workspace != self.capabilities.workspace_id {
            return Err(refusal(
                "other_workspace",
                "The ref names another workspace than this shell's",
                s,
            ));
        }
        let query = match (query, needs) {
            (None, _) => None,
            (Some(q), Needs::Ref) => {
                self.texts(q, ["id"], "incomplete_query", "The row's query")?;
                None
            }
            (Some(q), Needs::Stamped) => {
                let [_, operation, workspace, epoch, cursor] = self.texts(
                    q,
                    ["id", "operation", "workspace", "epoch", "cursor"],
                    "incomplete_query",
                    "The row's query",
                )?;
                Some(RowQuery {
                    operation,
                    stamp: Stamp {
                        workspace,
                        epoch,
                        cursor,
                    },
                    host: q
                        .get("host")
                        .and_then(|v| v.as_str().ok())
                        .map(str::to_owned),
                    read_at_ms: q
                        .get("read_at_ms")
                        .and_then(|v| v.as_int().ok())
                        .and_then(|n| u64::try_from(n).ok()),
                    rows_read: q
                        .get("rows_read")
                        .and_then(|v| v.as_int().ok())
                        .and_then(|n| usize::try_from(n).ok()),
                })
            }
        };
        Ok(Identity { handle, query })
    }

    /// The named fields as non-empty text, or a refusal naming every one that is missing.
    fn texts<const N: usize>(
        &self,
        record: &Record,
        keys: [&str; N],
        code: &str,
        what: &str,
    ) -> Result<[String; N], LabeledError> {
        let found = keys.map(|key| {
            record
                .get(key)
                .and_then(|v| v.as_str().ok())
                .filter(|t| !t.is_empty())
                .map(str::to_owned)
        });
        let missing: Vec<&str> = keys
            .iter()
            .zip(&found)
            .filter(|(_, f)| f.is_none())
            .map(|(k, _)| *k)
            .collect();
        if !missing.is_empty() {
            return Err(refusal(
                code,
                &format!(
                    "{what} lacks {}; identity is never guessed from labels. Read the row again with the command that made it",
                    missing.join(", ")
                ),
                self.span,
            ));
        }
        Ok(found.map(Option::unwrap_or_default))
    }

    /// The input record an operation acts on: the positional argument, or a piped one, never both.
    ///
    /// Nothing is defaulted. An operation with no arguments is called with `{}`, written by the
    /// caller, because an omitted record is not the same claim as an empty one and the owner's
    /// validation cannot be pre-empted from the shell.
    fn arguments(&self, given: Option<Value>, input: &Value) -> Result<Value, LabeledError> {
        let s = self.span;
        match (given, input) {
            (Some(arguments), Value::Nothing { .. }) => Ok(arguments),
            (Some(_), _) => Err(refusal(
                "invalid_args",
                "Give an input record or pipe one, not both",
                s,
            )),
            (None, Value::Nothing { .. }) => Err(refusal(
                "invalid_args",
                "Give the input record (`{}` for no arguments) or pipe one",
                s,
            )),
            (None, piped) => Ok(piped.clone()),
        }
    }

    /// The handle an operation acts on: the positional argument, or a piped row's proven identity.
    fn run_handle(&self, given: Option<String>, input: &Value) -> Result<String, LabeledError> {
        let s = self.span;
        match (given, input) {
            (Some(handle), Value::Nothing { .. }) => Ok(handle),
            (Some(_), _) => Err(refusal(
                "invalid_args",
                "Give a run handle or pipe a row, not both",
                s,
            )),
            (None, Value::Nothing { .. }) => Err(refusal(
                "invalid_args",
                "Give a run handle or pipe one row with its `ref` and `query`",
                s,
            )),
            (None, Value::List { .. }) => Err(refusal(
                "several_rows",
                "Pipe exactly one row; a table names several runs",
                s,
            )),
            (None, row) => Ok(self.identity(row, Needs::Ref)?.handle),
        }
    }

    /// Sends `operation` through the canonical envelope, once, and reports the owner's outcome.
    ///
    /// Three rules decide everything here, and none of them looks at the operation's name:
    ///
    /// - Admission comes from the host's listing, read for this command. An unlisted, ungranted,
    ///   unimplemented or unready operation is refused before anything is sent, with the host's own
    ///   cause word and reason. Discovery alone never dispatches.
    /// - The effect class comes from what the host declared ([`Capabilities::effect_class`]). That
    ///   decides whether a lost answer is `failed` or `uncertain`, and whether an answer carrying a
    ///   handle is `accepted`. A host that declared nothing is treated as a write, so nothing that
    ///   may have affected the world is ever reported as a harmless failure.
    /// - The owner's answer is retained, not flattened: the whole value on `completed` and
    ///   `accepted`, the whole problem record on `rejected`, `conflict` and `cancelled`, so a
    ///   revision number or a receipt the owner named survives however the presentation drops it.
    ///
    /// No `ref` is invented: only the curated commands know what kind of resource a handle names,
    /// and a display string is not a substitute identity.
    fn invoke(
        &self,
        call: &EvaluatedCall,
        input: &Value,
        keys: &Mutex<KeyBook>,
    ) -> Result<Value, LabeledError> {
        let s = self.span;
        let operation: String = call.req(0)?;
        if operation.trim().is_empty() {
            return Err(refusal(
                "invalid_args",
                "`theorem invoke` needs the host's operation word",
                s,
            ));
        }
        let supplied = call.get_flag::<String>("request-id")?;
        let arguments = self.arguments(call.opt::<Value>(1)?, input)?;
        // The arguments are the owner's input, exactly as the caller wrote it: field order, explicit
        // nulls, IntegerText and the `$bytes` encoding all cross unchanged, and anything with no
        // declared representation is refused before sending rather than approximated.
        let arguments = values::to_exact(&arguments)?;
        if !matches!(arguments, Exact::Record(_)) {
            return Err(refusal(
                "invalid_args",
                &format!(
                    "the input to an operation is a record of the owner's declared fields (`{{}}` for none); a {} is not one",
                    arguments_kind(&arguments)
                ),
                s,
            ));
        }
        let body = arguments
            .to_json()
            .map_err(|e| refusal("invalid_args", &e.to_string(), s))?;
        // Admission, from this host's listing, at call time.
        match self.capabilities.availability(&operation) {
            Availability::Available => {}
            Availability::Unavailable { cause, reason } => {
                return Err(refusal(cause.word(), &format!("{operation}: {reason}"), s));
            }
        }
        let class = self.capabilities.effect_class(&operation);
        let effect = match class {
            catalog::EffectClass::Read => Effect::Read,
            catalog::EffectClass::Mutation => Effect::Write,
        };
        let id = supplied.clone().unwrap_or_else(request_id);
        // The same rule as every keyed dispatch here, surfaced as an error because a reused key is
        // the caller's misuse of the command rather than an outcome the owner reported — the shape
        // `invoke` already gives an admission refusal.
        if let Some((code, reason)) = self.reused(supplied.as_deref(), &body, keys) {
            return Err(refusal(code, &reason, s));
        }
        let reply = self.transport.operation(&operation, &body, &id);
        // The owner's whole problem record, kept before `interpret` reduces it to a code and words.
        let problem = match &reply {
            Reply::Status {
                status: 400..=499,
                body: Some(body),
            } => Some(
                Exact::from_json(body)
                    .map_err(|e| refusal("problem_inexact", &e.to_string(), s))?,
            ),
            _ => None,
        };
        let outcome = match effect {
            // A declared write that handed back work is `accepted`; a read's answer is its answer.
            Effect::Write => accepted_with_handle(interpret(reply, effect)),
            Effect::Read => interpret(reply, effect),
        };
        Ok(self.dispatched(&outcome, &operation, &id, class, problem.as_ref()))
    }

    /// One generic dispatch as a record: the owner's outcome, what it answered, and what decided
    /// the effect class.
    fn dispatched(
        &self,
        outcome: &Outcome,
        operation: &str,
        request_id: &str,
        class: catalog::EffectClass,
        problem: Option<&Exact>,
    ) -> Value {
        let s = self.span;
        let mut row = Record::new();
        row.push("outcome", Value::string(outcome.word(), s));
        row.push("operation", Value::string(operation, s));
        row.push("stage", Value::string("dispatch", s));
        row.push("request_id", Value::string(request_id, s));
        row.push("effect", Value::string(class.word(), s));
        row.push(
            "effect_source",
            Value::string(self.capabilities.effect_source(operation), s),
        );
        match outcome {
            Outcome::Completed(value) => {
                row.push("answer", values::to_value(value, s));
                if class == catalog::EffectClass::Read {
                    row.push("query", self.query(request_id, operation, "undeclared"));
                }
            }
            Outcome::Accepted { handle, value } => {
                row.push("handle", Value::string(handle, s));
                row.push("answer", values::to_value(value, s));
            }
            Outcome::Rejected { code, reason } | Outcome::Conflict { code, reason } => {
                row.push("code", Value::string(code, s));
                row.push("reason", Value::string(reason, s));
                if let Some(problem) = problem {
                    row.push("problem", values::to_value(problem, s));
                }
            }
            // A cancellation is the owner's own confirmation, not a refusal: it carries its words
            // and its problem record, and no refusal code.
            Outcome::Cancelled { reason } => {
                row.push("reason", Value::string(reason, s));
                if let Some(problem) = problem {
                    row.push("problem", values::to_value(problem, s));
                }
            }
            Outcome::Failed { reason } | Outcome::Uncertain { reason } => {
                row.push("reason", Value::string(reason, s));
                if let Some(problem) = problem {
                    row.push("problem", values::to_value(problem, s));
                }
            }
        }
        Value::record(row, s)
    }

    /// The generated adapter module for this host's current listing.
    ///
    /// The projection is of the listing this command read, so the module's header carries the same
    /// workspace, generation and cursor the shell's own reads did. A filter narrows which
    /// operations become commands; it never narrows what the host said about the listing.
    fn adapters(&self, filter: Option<&str>) -> Result<Value, LabeledError> {
        let mut filtered = self.capabilities.clone();
        if let Some(term) = filter {
            filtered.operations.retain(|e| e.operation.contains(term));
        }
        Ok(Value::string(
            adapters::module_source(&filtered, PLUGIN_VERSION),
            self.span,
        ))
    }

    /// Re-reads what a row's `ref` names.
    fn reopen(&self, input: &Value) -> Result<Value, LabeledError> {
        let handle = self.identity(input, Needs::Ref)?.handle;
        self.require(Family::RunsList, false)?;
        let listed = self.read("run.list", &json!({}), &request_id())?;
        let present = matches!(listed.field("runs"), Some(Exact::List(runs))
            if runs.iter().any(|r| r.field("handle").and_then(Exact::as_str) == Some(handle.as_str())));
        if !present {
            return Err(refusal(
                "ref_removed",
                &format!("The run owner no longer holds run {handle}"),
                self.span,
            ));
        }
        self.require(Family::RunsShow, false)?;
        self.runs_show(&handle)
    }

    /// Re-reads piped run rows, or a saved snapshot, by identity and says whether they still
    /// describe the host.
    ///
    /// This is a re-read, not a subscription: the host route has no cursor feed for runs, so an
    /// epoch change or a cursor that moved since the rows were read marks them stale and asks for
    /// a reload, and cumulative output that is no longer an extension of what the row held (or no
    /// longer fits the resident bound) does the same. Nothing is ever spliced onto the old rows.
    /// With `resync` a gap is answered by a new owner snapshot instead (`restart` under a new
    /// epoch, `resnapshot` otherwise), reported as such and never as an extension of the old one.
    /// Only reads are sent: a refresh never reruns the experiment.
    fn refresh(&self, input: &Value, resync: bool) -> Result<Value, LabeledError> {
        let s = self.span;
        if let Value::Record { val, .. } = input
            && val.contains("outcome")
            && val.contains("stage")
        {
            return Err(refusal(
                "effectful_not_refreshable",
                "That is a write's outcome. Refreshing re-reads state and never repeats a write; execute it again only as a new, explicitly confirmed invocation",
                s,
            ));
        }
        let held = self.unseal(input)?;
        let rows: Vec<&Value> = match (&held, input) {
            (Some(held), _) => held.rows.iter().collect(),
            (None, Value::List { vals, .. }) => vals.iter().collect(),
            (None, Value::Record { .. }) => vec![input],
            _ => {
                return Err(refusal(
                    "invalid_args",
                    "Pipe run rows or a saved snapshot, with their `ref` and `query`, into theorem refresh",
                    s,
                ));
            }
        };
        if rows.is_empty() {
            return Err(refusal(
                "empty_page",
                "An empty table names no query to refresh; reload it with the command that made it",
                s,
            ));
        }
        let mut handles = Vec::with_capacity(rows.len());
        let mut queries = Vec::with_capacity(rows.len());
        for row in &rows {
            let identity = self.identity(row, Needs::Stamped)?;
            let query = identity
                .query
                .ok_or_else(|| refusal("incomplete_query", "The row has no stamped query", s))?;
            if query.host.as_ref().is_some_and(|h| *h != self.host) {
                return Err(refusal(
                    "other_host",
                    "The row was read from another host than this shell's",
                    s,
                ));
            }
            handles.push(identity.handle);
            queries.push(query);
        }
        let operation = queries[0].operation.clone();
        if queries.iter().any(|q| q.operation != operation) {
            return Err(refusal(
                "mixed_queries",
                "The rows come from different reads; refresh one read's rows at a time",
                s,
            ));
        }
        let now = self.stamp();
        let mut gap = None;
        for q in &queries {
            gap = freshness::compare(&q.stamp, &now)
                .map_err(|e| refusal("other_workspace", &e.to_string(), s))?;
            if gap.is_some() {
                break;
            }
        }
        let current = match gap {
            Some(stale) => Err(stale),
            None => self.refresh_current(&operation, &handles, &rows)?,
        };
        let held_digest = held.as_ref().map(|h| h.snapshot.digest.as_str());
        match current {
            Ok(value) => Ok(match &held {
                Some(held) => self.holding(value, &held.snapshot),
                None => value,
            }),
            Err(stale) => match stale.resolution() {
                Some(resolution) if resync => {
                    self.resynced(&operation, &handles, &stale, resolution, held_digest)
                }
                _ => Ok(self.stale(&stale)),
            },
        }
    }

    /// The rows re-read and checked to extend what was held, or why they do not.
    fn refresh_current(
        &self,
        operation: &str,
        handles: &[String],
        rows: &[&Value],
    ) -> Result<Result<Value, freshness::Stale>, LabeledError> {
        match operation {
            "run.list" => {
                self.require(Family::RunsList, false)?;
                self.refresh_list(handles).map(Ok)
            }
            "run.subscribe" => {
                self.require(Family::RunsShow, false)?;
                match (rows, handles) {
                    ([Value::Record { val, .. }], [handle]) => self.refresh_show(val, handle),
                    _ => Err(refusal(
                        "several_rows",
                        "A run's output is refreshed one run at a time",
                        self.span,
                    )),
                }
            }
            other => Err(refusal(
                "unsupported_query",
                &format!("Rows read by {other} cannot be refreshed"),
                self.span,
            )),
        }
    }

    /// The result of a refresh that cannot vouch for what it was given: no rows, a named reason.
    fn stale(&self, stale: &freshness::Stale) -> Value {
        let s = self.span;
        record(
            s,
            [
                ("freshness", Value::string("stale", s)),
                ("needs_reload", Value::bool(true, s)),
                ("reason", Value::string(stale.word(), s)),
                ("detail", Value::string(stale.to_string(), s)),
                (
                    "resolution",
                    stale
                        .resolution()
                        .map_or_else(|| Value::nothing(s), |r| Value::string(r.word(), s)),
                ),
                ("experiment_rerun", Value::bool(false, s)),
                ("rows", Value::list(vec![], s)),
                (
                    "query",
                    self.query(&request_id(), "capabilities", "snapshot"),
                ),
            ],
        )
    }

    /// A gap answered by a fresh owner read, sealed as a new snapshot that supersedes the held one.
    fn resynced(
        &self,
        operation: &str,
        handles: &[String],
        stale: &freshness::Stale,
        resolution: freshness::Resolution,
        superseded: Option<&str>,
    ) -> Result<Value, LabeledError> {
        let s = self.span;
        let fresh = match (operation, handles) {
            ("run.list", _) => {
                self.require(Family::RunsList, false)?;
                self.refresh_list(handles)?
            }
            ("run.subscribe", [handle]) => {
                self.require(Family::RunsShow, false)?;
                let id = request_id();
                let answer = self.read("run.subscribe", &json!({ "handle": handle }), &id)?;
                let query = self.query(&id, "run.subscribe", "snapshot");
                let row = self.show_row(handle, &answer, &query);
                record(
                    s,
                    [
                        ("coverage", Value::string("snapshot", s)),
                        ("rows", Value::list(vec![row], s)),
                        ("query", query),
                    ],
                )
            }
            _ => {
                return Err(refusal(
                    "unsupported_query",
                    &format!("Rows read by {operation} cannot be refreshed"),
                    s,
                ));
            }
        };
        let mut fresh = fresh
            .into_record()
            .map_err(|e| refusal("unexpected", &e.to_string(), s))?;
        let rows = match fresh.get("rows") {
            Some(Value::List { vals, .. }) => vals.to_vec(),
            _ => Vec::new(),
        };
        let sealed = self.sealed(
            operation,
            self.read_at_ms,
            &self.host,
            &self.stamp(),
            rows,
            None,
        )?;
        fresh.insert("freshness", Value::string("resynced", s));
        fresh.insert("needs_reload", Value::bool(false, s));
        fresh.insert("reason", Value::string(stale.word(), s));
        fresh.insert("detail", Value::string(stale.to_string(), s));
        fresh.insert("resolution", Value::string(resolution.word(), s));
        fresh.insert("experiment_rerun", Value::bool(false, s));
        fresh.insert(
            "supersedes",
            superseded.map_or_else(|| Value::nothing(s), |d| Value::string(d, s)),
        );
        fresh.insert("snapshot", sealed);
        Ok(Value::record(fresh, s))
    }

    fn refresh_list(&self, handles: &[String]) -> Result<Value, LabeledError> {
        let s = self.span;
        let id = request_id();
        let answer = self.read("run.list", &json!({}), &id)?;
        let Some(Exact::List(runs)) = answer.field("runs") else {
            return Err(refusal(
                "runs_not_listed",
                "The host's run.list names no runs; it may list only configurations",
                s,
            ));
        };
        let query = self.query_of(&id, "run.list", "resident", Some(runs.len()));
        let mut rows = Vec::new();
        let mut removed = Vec::new();
        for handle in handles {
            match runs.iter().find(|r| listed(r) == Some(handle.as_str())) {
                Some(run) => rows.extend(self.run_row(run, &query)),
                None => removed.push(self.run_ref(handle)),
            }
        }
        let outside = runs
            .iter()
            .filter(|r| listed(r).is_none_or(|h| !handles.iter().any(|w| w == h)))
            .count();
        Ok(record(
            s,
            [
                ("freshness", Value::string("current", s)),
                ("needs_reload", Value::bool(false, s)),
                ("reason", Value::nothing(s)),
                ("experiment_rerun", Value::bool(false, s)),
                ("coverage", Value::string("resident", s)),
                // Only the rows that were piped in are re-read: complete means they were all of it.
                ("complete", Value::bool(outside == 0, s)),
                ("page_rows", int_of(handles.len(), s)),
                ("rows_read", int_of(runs.len(), s)),
                ("host_runs_not_in_page", int_of(outside, s)),
                ("removed", Value::list(removed, s)),
                ("rows", Value::list(rows, s)),
                ("query", query),
            ],
        ))
    }

    fn refresh_show(
        &self,
        held: &Record,
        handle: &str,
    ) -> Result<Result<Value, freshness::Stale>, LabeledError> {
        let s = self.span;
        let id = request_id();
        let answer = self.read("run.subscribe", &json!({ "handle": handle }), &id)?;
        let mut appended = Record::new();
        for key in ["stdout", "stderr"] {
            let Some(now) = answer.field(key).and_then(Exact::as_str) else {
                continue;
            };
            let Some(before) = held.get(key).and_then(|v| v.as_str().ok()) else {
                return Err(refusal(
                    "incomplete_row",
                    &format!(
                        "The row lacks {key}, so its continuity cannot be checked; reload it with theorem runs show"
                    ),
                    s,
                ));
            };
            match freshness::output_continuity(before, now, MAX_RESIDENT_OUTPUT) {
                Ok(n) => appended.push(key, int_of(n, s)),
                Err(stale) => return Ok(Err(stale)),
            }
        }
        let query = self.query(&id, "run.subscribe", "snapshot");
        let row = self.show_row(handle, &answer, &query);
        Ok(Ok(record(
            s,
            [
                ("freshness", Value::string("current", s)),
                ("needs_reload", Value::bool(false, s)),
                ("reason", Value::nothing(s)),
                ("experiment_rerun", Value::bool(false, s)),
                ("coverage", Value::string("snapshot", s)),
                ("appended", Value::record(appended, s)),
                ("rows", Value::list(vec![row], s)),
                ("query", query),
            ],
        )))
    }

    /// Seals piped rows as a snapshot of the read they came from.
    fn snapshot(&self, input: &Value) -> Result<Value, LabeledError> {
        let s = self.span;
        let rows: Vec<Value> = match input {
            Value::List { vals, .. } => vals.to_vec(),
            Value::Record { .. } => vec![input.clone()],
            _ => {
                return Err(refusal(
                    "invalid_args",
                    "Pipe run rows with their `ref` and `query` into theorem snapshot",
                    s,
                ));
            }
        };
        if rows.is_empty() {
            return Err(refusal(
                "empty_page",
                "An empty table names no read to seal; reload it with the command that made it",
                s,
            ));
        }
        let mut seen: Option<RowQuery> = None;
        for row in &rows {
            let query = self
                .identity(row, Needs::Stamped)?
                .query
                .ok_or_else(|| refusal("incomplete_query", "The row has no stamped query", s))?;
            if query.host.is_none() || query.read_at_ms.is_none() {
                return Err(refusal(
                    "incomplete_query",
                    "The row's query lacks `host` or `read_at_ms`; read it again with the command that made it",
                    s,
                ));
            }
            match &seen {
                Some(first) if *first != query => {
                    return Err(refusal(
                        "mixed_queries",
                        "The rows come from different reads; seal one read's rows at a time",
                        s,
                    ));
                }
                _ => seen = Some(query),
            }
        }
        let Some(RowQuery {
            operation,
            stamp,
            host: Some(host),
            read_at_ms: Some(read_at_ms),
            rows_read,
        }) = seen
        else {
            return Err(refusal(
                "incomplete_query",
                "The rows carry no stamped query to seal",
                s,
            ));
        };
        self.sealed(&operation, read_at_ms, &host, &stamp, rows, rows_read)
    }

    /// Rows and what they were read under, with the digest that identifies them. Saving this value
    /// keeps it a snapshot: a later reader can tell when, where and under which generation it was
    /// read, and whether its rows are still the ones the host gave.
    fn sealed(
        &self,
        operation: &str,
        read_at_ms: u64,
        host: &str,
        stamp: &Stamp,
        rows: Vec<Value>,
        rows_read: Option<usize>,
    ) -> Result<Value, LabeledError> {
        let s = self.span;
        let digest = self.rows_digest(&rows)?;
        let count = rows.len();
        let mut r = Record::new();
        r.push("kind", Value::string("snapshot", s));
        r.push("coverage", Value::string("snapshot", s));
        r.push("operation", Value::string(operation, s));
        r.push("read_at_ms", int(read_at_ms, s));
        r.push("host", Value::string(host, s));
        r.push("workspace", Value::string(&stamp.workspace, s));
        r.push("generation", Value::string(&stamp.epoch, s));
        r.push("cursor", Value::string(&stamp.cursor, s));
        r.push("digest", Value::string(digest, s));
        r.push("row_count", int_of(count, s));
        if let Some(read) = rows_read {
            r.push("rows_read", int_of(read, s));
            r.push("complete", Value::bool(read == count, s));
        }
        r.push("rows", Value::list(rows, s));
        Ok(Value::record(r, s))
    }

    fn rows_digest(&self, rows: &[Value]) -> Result<String, LabeledError> {
        let exact = rows
            .iter()
            .map(values::to_exact)
            .collect::<Result<Vec<_>, _>>()?;
        Exact::List(exact).digest().map_err(|e| {
            refusal(
                "snapshot_inexact",
                &format!("the rows have no canonical form to digest: {e}"),
                self.span,
            )
        })
    }

    /// A saved snapshot's rows, once its digest, host and shape are proven; `None` for bare rows.
    fn unseal(&self, input: &Value) -> Result<Option<Held>, LabeledError> {
        let s = self.span;
        let Value::Record { val, .. } = input else {
            return Ok(None);
        };
        if val.get("kind").and_then(|k| k.as_str().ok()) != Some("snapshot") {
            return Ok(None);
        }
        let [host, workspace, generation, cursor, digest] = self.texts(
            val,
            ["host", "workspace", "generation", "cursor", "digest"],
            "incomplete_snapshot",
            "The snapshot",
        )?;
        let read_at_ms = val
            .get("read_at_ms")
            .and_then(|v| v.as_int().ok())
            .and_then(|n| u64::try_from(n).ok())
            .ok_or_else(|| refusal("incomplete_snapshot", "The snapshot lacks `read_at_ms`", s))?;
        let Some(Value::List { vals, .. }) = val.get("rows") else {
            return Err(refusal(
                "incomplete_snapshot",
                "The snapshot lacks its `rows`",
                s,
            ));
        };
        let snapshot = Snapshot {
            read_at_ms,
            host,
            stamp: Stamp {
                workspace,
                epoch: generation,
                cursor,
            },
            digest,
        };
        if !snapshot.is_intact(&self.rows_digest(vals)?) {
            return Err(refusal(
                "snapshot_altered",
                "The rows are no longer the ones sealed at read time (edited or filtered since). Refresh the bare rows, or seal them again",
                s,
            ));
        }
        if snapshot.host != self.host {
            return Err(refusal(
                "other_host",
                "The snapshot was read from another host than this shell's",
                s,
            ));
        }
        Ok(Some(Held {
            snapshot,
            rows: vals.to_vec(),
        }))
    }

    /// A current refresh that names the saved snapshot it was made from.
    fn holding(&self, value: Value, held: &Snapshot) -> Value {
        let s = self.span;
        // A refresh result is always a record; were it not, it is returned as it is.
        let Ok(mut r) = value.clone().into_record() else {
            return value;
        };
        r.insert(
            "held",
            record(
                s,
                [
                    ("kind", Value::string("snapshot", s)),
                    ("read_at_ms", int(held.read_at_ms, s)),
                    ("host", Value::string(&held.host, s)),
                    ("generation", Value::string(&held.stamp.epoch, s)),
                    ("cursor", Value::string(&held.stamp.cursor, s)),
                    ("digest", Value::string(&held.digest, s)),
                ],
            ),
        );
        Value::record(r, s)
    }

    /// Submits a bounded sweep once, under one idempotency key bound to one request.
    ///
    /// The plugin sends the declared bounds and the pinned iterations and nothing else: no
    /// iteration is started here, and no retry is sent. A lost answer is `uncertain`; resend it
    /// with the same `--request-id` and the same plan.
    fn sweep(&self, call: &EvaluatedCall, keys: &Mutex<KeyBook>) -> Result<Value, LabeledError> {
        let supplied = call.get_flag::<String>("request-id")?;
        let id = supplied.clone().unwrap_or_else(request_id);
        let rerun_of = call.get_flag::<String>("rerun-of")?;
        let refused =
            |code: &str, reason: String| self.outcome(&Outcome::refused(code, reason), &id, "plan");
        if let Some(earlier) = &rerun_of {
            if earlier.is_empty() {
                return Ok(refused("invalid_args", "--rerun-of names no sweep".into()));
            }
            if !call.has_flag("confirm")? {
                return Ok(refused(
                    "confirmation_required",
                    format!(
                        "Executing sweep {earlier} again is a new execution with new effects. Confirm it with --confirm, under a new --request-id"
                    ),
                ));
            }
        }
        let plan = values::to_exact(&call.req::<Value>(0)?)?;
        let prepared = match sweep::prepare(&plan, rerun_of.as_deref()) {
            Ok(prepared) => prepared,
            Err(e) => return Ok(refused(e.code, e.reason)),
        };
        // The same rule as every keyed dispatch here, surfaced as an outcome record because a sweep
        // reports its own pre-send refusals in the same shape the owner's would take.
        if let Some((code, reason)) = self.reused(supplied.as_deref(), &prepared.body, keys) {
            return Ok(refused(code, reason));
        }
        let answered = accepted_if_running(self.write(SWEEP_OPERATION, &prepared.body, &id));
        let s = self.span;
        let outcome = match answered {
            Outcome::Accepted { handle, value } => {
                match sweep::reference(&prepared.iterations, &value) {
                    Ok(referenced) => {
                        let iterations = referenced
                            .iter()
                            .map(|r| {
                                record(
                                    s,
                                    [
                                        ("index", Value::string(&r.index, s)),
                                        ("digest", Value::string(&r.digest, s)),
                                        ("ref", self.run_ref(&r.run)),
                                    ],
                                )
                            })
                            .collect();
                        let mut row = Record::new();
                        row.push("outcome", Value::string("accepted", s));
                        row.push("stage", Value::string("sweep", s));
                        row.push("request_id", Value::string(&id, s));
                        row.push("request_digest", Value::string(&prepared.request_digest, s));
                        row.push("handle", Value::string(&handle, s));
                        row.push(
                            "ref",
                            record(
                                s,
                                [
                                    ("kind", Value::string("sweep", s)),
                                    (
                                        "workspace",
                                        Value::string(&self.capabilities.workspace_id, s),
                                    ),
                                    ("handle", Value::string(&handle, s)),
                                ],
                            ),
                        );
                        row.push("iterations", Value::list(iterations, s));
                        return Ok(Value::record(row, s));
                    }
                    Err(why) => Outcome::Uncertain {
                        reason: format!(
                            "The owner accepted sweep {handle} but {why}; nothing is filled in. Look the sweep up by that handle, and resend only with --request-id {id}"
                        ),
                    },
                }
            }
            other => other,
        };
        let shown = self.outcome(&outcome, &id, "sweep");
        let Ok(mut row) = shown.clone().into_record() else {
            return Ok(shown);
        };
        row.push("request_digest", Value::string(&prepared.request_digest, s));
        Ok(Value::record(row, s))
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

/// The kind of an [`Exact`] for a refusal that has to name what it was given instead of a record.
fn arguments_kind(exact: &Exact) -> &'static str {
    match exact {
        Exact::Nothing => "nothing",
        Exact::Bool(_) => "bool",
        Exact::Int(_) | Exact::Float(_) => "number",
        Exact::String(_) => "string",
        Exact::Bytes(_) => "binary",
        Exact::List(_) => "list",
        Exact::Record(_) => "record",
    }
}

fn status_without_context(error: &ContextError, s: Span, explain: bool) -> Value {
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
    let mut row = Record::new();
    row.push("context", Value::string(error.code(), s));
    row.push("reason", Value::string(error.to_string(), s));
    row.push("host_version", Value::nothing(s));
    row.push("query", Value::nothing(s));
    row.push("families", Value::list(families, s));
    if explain {
        // There is no context to describe, so there is nothing a token could be printed from.
        // The reason is the context's own words, which name fields and never values.
        row.push(
            "admission",
            record(
                s,
                [
                    ("admitted", Value::bool(false, s)),
                    ("why", Value::string(error.to_string(), s)),
                    ("schema", Value::nothing(s)),
                    ("host", Value::nothing(s)),
                    ("workspace", Value::nothing(s)),
                    ("epoch", Value::nothing(s)),
                    ("expires_at_ms", Value::nothing(s)),
                    ("remaining_ms", Value::nothing(s)),
                    ("bearer", Value::string("<none>", s)),
                    ("sends", Value::list(vec![], s)),
                ],
            ),
        );
    }
    Value::record(row, s)
}

fn strings(values: &[String], s: Span) -> Value {
    Value::list(values.iter().map(|v| Value::string(v, s)).collect(), s)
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

fn listed(run: &Exact) -> Option<&str> {
    run.field("handle").and_then(Exact::as_str)
}

fn int_of(n: usize, span: Span) -> Value {
    int(u64::try_from(n).unwrap_or(u64::MAX), span)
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
