//! The host's operation listing and the command families projected from it.
//!
//! The listing is `GET /api/environment/v1/workspaces/:id/capabilities`
//! (`WorkspaceCapabilities`, schema `theorem-workspace-capabilities/1`). A family is offered only
//! while every operation it needs is listed, implemented, granted and ready; otherwise it reports
//! the first reason it cannot run. A family with no host operation at all stays unavailable rather
//! than being served from a second, bridge-owned catalog.

//! A row may also carry a `declaration`: the canonical descriptor's kind, effects, idempotency
//! and input schema, as the host admits them ([`Declaration`]). Effects are read only from there,
//! never from an operation's name, and a row that declares nothing is classified as a write
//! ([`Capabilities::effect_class`]) — the environment contract's own rule that a descriptor without
//! effects reads as a write. Reading a declaration is additive: a host that sends none, or one the
//! bridge cannot parse, changes admission not at all.

use serde::Deserialize;

/// The schema word this bridge reads. Another word is refused, not guessed at.
pub const CAPABILITIES_SCHEMA: &str = "theorem-workspace-capabilities/1";

/// The proposed owner operation that admits a bounded sweep. No host lists it yet.
pub const SWEEP_OPERATION: &str = "simulation.sweep.submit";

/// One row of the host's listing (`WorkspaceOperationCapability`).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct OperationEntry {
    /// The host's operation word, such as `run.list`.
    pub operation: String,
    /// Whether this host build implements it.
    pub implemented: bool,
    /// Whether it can serve now.
    pub ready: bool,
    /// Whether the signed-in principal may call it.
    pub granted: bool,
    /// The host's own words for why it cannot serve, when it gives any.
    #[serde(default)]
    pub reason: Option<String>,
    /// What the host declares the operation does, projected from its canonical descriptor
    /// (SDK §6.1). Held raw so one unreadable declaration cannot invalidate the host's whole
    /// listing; read it through [`Capabilities::declaration`] or [`Capabilities::effect_source`].
    /// A host that declares nothing sends no `declaration`, and the bridge then refuses to guess:
    /// see [`Capabilities::effect_class`].
    #[serde(default)]
    pub declaration: Option<serde_json::Value>,
}

/// The part of a canonical `CapabilityDescriptor` a workspace host can admit alongside an
/// operation row: its declared kind, effects, idempotency behavior, required scopes and input
/// schema.
///
/// Every field is optional and every word is the registry's own (`OperationKind`, `EffectClass`,
/// `Idempotency`, `AccessContract`). This is not a second catalog: it is what the host says
/// about an operation it already lists, read exactly when the host says it.
#[derive(Debug, Clone, PartialEq, Eq, Default, Deserialize)]
pub struct Declaration {
    /// `query`, `mutation`, `subscription`, `ambient` or `composite`.
    #[serde(default)]
    pub kind: Option<String>,
    /// The declared effects, in the registry's words: `read`, `compute`, `modify_properties`,
    /// `write`, `destructive`.
    #[serde(default)]
    pub effects: Vec<String>,
    /// Whether the operation's own route changes owner state. A computation that is
    /// mathematically pure still counts when its journaled invocation writes a record
    /// (SDK §6.1), so an absent answer is treated as mutating.
    #[serde(default)]
    pub mutates_state: Option<bool>,
    /// `idempotent`, `idempotent_with_key` or `non_idempotent`.
    #[serde(default)]
    pub idempotency: Option<String>,
    /// The scopes the canonical descriptor requires of the caller. Admission is the host's;
    /// these are its words, carried for a person or an agent to read before sending.
    #[serde(default)]
    pub required_principal_scopes: Vec<String>,
    /// The descriptor's input schema, resolved by the host. A registry `input_schema_ref`
    /// alone names a type and cannot produce a typed flag, so only an inline schema is used
    /// for generated signatures; the reference is carried for the help text.
    #[serde(default)]
    pub input_schema: Option<serde_json::Value>,
    /// The descriptor's `input_schema_ref`, when the host names one.
    #[serde(default)]
    pub input_schema_ref: Option<String>,
    /// The descriptor's `output_schema_ref`, when the host names one.
    #[serde(default)]
    pub output_schema_ref: Option<String>,
}

/// The effect words the canonical registry defines, strongest last.
const EFFECT_ORDER: [&str; 5] = [
    "read",
    "compute",
    "modify_properties",
    "write",
    "destructive",
];

impl Declaration {
    /// Reads a row's raw declaration. `None` for a row that sent none, and for one this bridge
    /// cannot read; [`Capabilities::effect_source`] tells those two cases apart.
    fn parse(raw: Option<&serde_json::Value>) -> Option<Self> {
        raw.and_then(|r| serde_json::from_value::<Self>(r.clone()).ok())
    }

    /// The declared effects, in the words the host used.
    #[must_use]
    pub fn effects(&self) -> &[String] {
        &self.effects
    }

    /// The declared effects ranked weakest to strongest, so a generated signature does not
    /// depend on the order the host happened to list them in.
    #[must_use]
    pub fn ranked_effects(&self) -> Vec<&str> {
        let mut ranked: Vec<&str> = self.effects.iter().map(String::as_str).collect();
        ranked.sort_by_key(|e| {
            (
                EFFECT_ORDER
                    .iter()
                    .position(|w| w == e)
                    .unwrap_or(EFFECT_ORDER.len()),
                *e,
            )
        });
        ranked
    }

    /// The strongest declared effect, as the registry ranks them.
    ///
    /// `None` when the host named no effect at all *or* named one this bridge does not read, even
    /// alongside recognised words. An unrecognised word may mean anything, so a declaration
    /// carrying one cannot be vouched for as a read: ranking by `filter_map` alone let
    /// `["read", "teleport"]` with `mutates_state: false` classify as a read, and a lost
    /// invocation of one then reports `failed` — a claim that nothing was affected — where
    /// `uncertain` is the honest answer.
    fn strongest(&self) -> Option<usize> {
        if self
            .effects
            .iter()
            .any(|e| !EFFECT_ORDER.contains(&e.as_str()))
        {
            return None;
        }
        self.effects
            .iter()
            .filter_map(|e| EFFECT_ORDER.iter().position(|w| w == e))
            .max()
    }

    /// Whether the declaration says its own route writes nothing. Absent is not "no": a
    /// declaration that does not say is treated as mutating.
    fn states_no_write(&self) -> bool {
        self.mutates_state == Some(false)
    }
}

/// The host's capabilities reply (`WorkspaceCapabilities`).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Capabilities {
    /// Must be [`CAPABILITIES_SCHEMA`].
    pub schema: String,
    /// The workspace this listing describes.
    pub workspace_id: String,
    /// The host's version text.
    pub version: String,
    /// The host epoch; a row read under one epoch is not proof of anything under another.
    pub epoch: String,
    /// The listing's cursor, carried into each row's query record.
    pub cursor: String,
    /// Who granted the listing (the host's word).
    pub granted_by: String,
    /// Every operation the host lists.
    pub operations: Vec<OperationEntry>,
}

/// Why a listing could not be read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CatalogError {
    /// The body was not a capabilities reply.
    Malformed(String),
    /// The body named a schema this bridge does not read.
    UnknownSchema(String),
}

impl std::fmt::Display for CatalogError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Malformed(why) => write!(f, "the host's capabilities reply is malformed: {why}"),
            Self::UnknownSchema(word) => {
                write!(
                    f,
                    "the host's capabilities use schema {word}, which this bridge does not read"
                )
            }
        }
    }
}

impl std::error::Error for CatalogError {}

impl Capabilities {
    /// Reads a capabilities body, refusing any schema but [`CAPABILITIES_SCHEMA`].
    ///
    /// # Errors
    ///
    /// [`CatalogError::Malformed`] when the body does not have the reply's shape, and
    /// [`CatalogError::UnknownSchema`] when it names another schema.
    pub fn from_json(body: &serde_json::Value) -> Result<Self, CatalogError> {
        let caps = Self::deserialize(body).map_err(|e| CatalogError::Malformed(e.to_string()))?;
        if caps.schema != CAPABILITIES_SCHEMA {
            return Err(CatalogError::UnknownSchema(caps.schema));
        }
        Ok(caps)
    }

    /// The row the host lists for `operation`, if any.
    #[must_use]
    pub fn entry(&self, operation: &str) -> Option<&OperationEntry> {
        self.operations.iter().find(|e| e.operation == operation)
    }

    /// What the host declares `operation` does, when this bridge can read the declaration.
    ///
    /// `None` means either silence or an unreadable declaration — never a guess, and never filled
    /// in from the operation's name. [`Capabilities::effect_source`] says which one it was.
    #[must_use]
    pub fn declaration(&self, operation: &str) -> Option<Declaration> {
        Declaration::parse(self.entry(operation)?.declaration.as_ref())
    }

    /// Whether `operation`'s dispatch may change owner state, and the words for where that came
    /// from.
    ///
    /// One rule, and it never looks at the operation's name:
    ///
    /// - `Read` only when the host declared effects whose strongest is `read` or `compute` *and*
    ///   did not say the route mutates state. A journaled query that writes its record mutates.
    /// - `Mutation` for anything else: a stronger declared effect, a mutation route, an unknown
    ///   effect word, no declaration at all, or an unlisted operation.
    ///
    /// The conservative default is the environment contract's own: a descriptor without effects
    /// reads as a write. The source string names which case applied, so a shell can show it
    /// instead of implying the classification was certain.
    #[must_use]
    pub fn effect_class(&self, operation: &str) -> EffectClass {
        match self.declaration(operation) {
            Some(d) if d.strongest().is_some_and(|i| i <= 1) && d.states_no_write() => {
                EffectClass::Read
            }
            _ => EffectClass::Mutation,
        }
    }

    /// Where [`Capabilities::effect_class`] got its answer.
    #[must_use]
    pub fn effect_source(&self, operation: &str) -> &'static str {
        let Some(entry) = self.entry(operation) else {
            return "unlisted";
        };
        let Some(raw) = &entry.declaration else {
            return "undeclared";
        };
        let Some(d) = Declaration::parse(Some(raw)) else {
            return "declaration_unreadable";
        };
        match d.strongest() {
            Some(0) if d.states_no_write() => "declared:read",
            Some(1) if d.states_no_write() => "declared:compute",
            // A computation that is mathematically pure is still a write when its journaled
            // invocation route states no bound on writing (SDK §6.1).
            Some(0) | Some(1) => "declared:write(journaled route)",
            Some(2) => "declared:modify_properties",
            Some(3) => "declared:write",
            Some(_) => "declared:destructive",
            // No recognized effect word was declared: either the list is empty, or it names a
            // word this bridge does not read. Both are refused as a guess, not filled in.
            None if d.effects.is_empty() => "undeclared",
            None => "unknown_effect",
        }
    }

    /// Whether `operation` can be sent now, and if not, why.
    #[must_use]
    pub fn availability(&self, operation: &str) -> Availability {
        let Some(entry) = self.entry(operation) else {
            return Availability::Unavailable {
                cause: Cause::Unlisted,
                reason: format!("The host does not list {operation}"),
            };
        };
        let because = |cause, fallback: &str| Availability::Unavailable {
            cause,
            reason: entry
                .reason
                .clone()
                .unwrap_or_else(|| format!("{operation}: {fallback}")),
        };
        if !entry.implemented {
            because(Cause::NotImplemented, "this host does not implement it")
        } else if !entry.granted {
            because(Cause::NotGranted, "it is not granted to this account")
        } else if !entry.ready {
            because(Cause::NotReady, "it is not ready yet")
        } else {
            Availability::Available
        }
    }

    /// Whether every operation `family` needs can be sent now; the first one that cannot decides.
    #[must_use]
    pub fn family(&self, family: Family) -> Availability {
        let needs = family.operations();
        // A proposed owner operation that the host does not list at all is "no owner", not a
        // listing fault: nothing on this route serves the family yet.
        if needs.is_empty()
            || (family.owner_proposed() && needs.iter().all(|op| self.entry(op).is_none()))
        {
            return Availability::Unavailable {
                cause: Cause::NoOwnerOperation,
                reason: format!(
                    "The workspace host lists no operation for `{}`; it stays unavailable until one exists",
                    family.command()
                ),
            };
        }
        needs
            .iter()
            .map(|op| self.availability(op))
            .find(|a| !a.is_available())
            .unwrap_or(Availability::Available)
    }
}

/// Why something cannot run.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Cause {
    /// The host does not list the operation.
    Unlisted,
    /// The host lists it but does not implement it.
    NotImplemented,
    /// The principal may not call it.
    NotGranted,
    /// It exists but cannot serve yet.
    NotReady,
    /// No host operation serves this family at all.
    NoOwnerOperation,
}

impl Cause {
    /// The stable word shown in tables and matched by scripts.
    #[must_use]
    pub const fn word(self) -> &'static str {
        match self {
            Self::Unlisted => "unlisted",
            Self::NotImplemented => "not_implemented",
            Self::NotGranted => "not_granted",
            Self::NotReady => "not_ready",
            Self::NoOwnerOperation => "no_owner_operation",
        }
    }
}

/// Whether something can run now.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Availability {
    /// It can be sent.
    Available,
    /// It cannot, with the cause and the host's (or the bridge's) reason.
    Unavailable {
        /// The machine-readable cause.
        cause: Cause,
        /// Words for a person.
        reason: String,
    },
}

impl Availability {
    /// True when it can be sent.
    #[must_use]
    pub const fn is_available(&self) -> bool {
        matches!(self, Self::Available)
    }
}

/// Whether a dispatch may change owner state, as the host's declaration says.
///
/// This is the catalog's word, distinct from [`crate::outcome::Effect`], which is what the outcome
/// mapper needs: the mapping asks only "read or write?", this asks "what did the host declare, and
/// can it be trusted to be a read?".
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EffectClass {
    /// The host declared a read or a computation whose route states no write.
    Read,
    /// The host declared a write, a mutation route, an unknown effect, or nothing at all.
    Mutation,
}

impl EffectClass {
    /// The word a shell branches on.
    #[must_use]
    pub const fn word(self) -> &'static str {
        match self {
            Self::Read => "read",
            Self::Mutation => "write",
        }
    }
}

/// The command families the bridge offers. Each names the host operations it needs.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Family {
    /// `theorem runs list`
    RunsList,
    /// `theorem runs start`
    RunsStart,
    /// `theorem runs stop`
    RunsStop,
    /// `theorem runs show`
    RunsShow,
    /// `theorem ide diagnostics`
    IdeDiagnostics,
    /// `theorem apps list`
    AppsList,
    /// `theorem agents list`
    AgentsList,
    /// `theorem simulation runs`
    SimulationRuns,
    /// `theorem simulation sweep`
    SimulationSweep,
}

impl Family {
    /// Every family, in the order `theorem status` shows them.
    pub const ALL: [Self; 9] = [
        Self::RunsList,
        Self::RunsStart,
        Self::RunsStop,
        Self::RunsShow,
        Self::IdeDiagnostics,
        Self::AppsList,
        Self::AgentsList,
        Self::SimulationRuns,
        Self::SimulationSweep,
    ];

    /// The Nu command that serves the family.
    #[must_use]
    pub const fn command(self) -> &'static str {
        match self {
            Self::RunsList => "theorem runs list",
            Self::RunsStart => "theorem runs start",
            Self::RunsStop => "theorem runs stop",
            Self::RunsShow => "theorem runs show",
            Self::IdeDiagnostics => "theorem ide diagnostics",
            Self::AppsList => "theorem apps list",
            Self::AgentsList => "theorem agents list",
            Self::SimulationRuns => "theorem simulation runs",
            Self::SimulationSweep => "theorem simulation sweep",
        }
    }

    /// True when the operation this family sends is this repository's proposal: no host lists it
    /// today, so an absent listing means there is no owner, and the bridge never stands in for one.
    #[must_use]
    pub const fn owner_proposed(self) -> bool {
        matches!(self, Self::SimulationSweep)
    }

    /// The host operations the family sends. Empty means the workspace host has none (apps,
    /// agents and simulation have owners elsewhere, none of them on this route yet).
    #[must_use]
    pub const fn operations(self) -> &'static [&'static str] {
        match self {
            Self::RunsList => &["run.list"],
            // A saved script is configured, then started; both are the run owner's.
            Self::RunsStart => &["run.configure", "run.start"],
            Self::RunsStop => &["run.stop"],
            Self::RunsShow => &["run.subscribe"],
            Self::IdeDiagnostics => &["diagnostics.subscribe"],
            Self::AppsList | Self::AgentsList | Self::SimulationRuns => &[],
            // Proposed, not registered by any owner: it is offered only if a host lists it.
            Self::SimulationSweep => &[SWEEP_OPERATION],
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn caps(operations: serde_json::Value) -> Capabilities {
        Capabilities::from_json(&json!({
            "schema": CAPABILITIES_SCHEMA, "workspace_id": "w1", "version": "0.9",
            "epoch": "7", "cursor": "c1", "granted_by": "host", "operations": operations,
        }))
        .expect("a well-formed listing")
    }

    fn row(op: &str) -> serde_json::Value {
        json!({"operation": op, "implemented": true, "ready": true, "granted": true})
    }

    // ---- SDK §6.1: what the host declares an operation does ----------------------------------

    #[test]
    fn a_row_that_declares_nothing_declares_nothing() {
        // Every host listing today is of this shape: the workspace capabilities schema carries
        // admission flags only. Absence is reported as absence, never filled in from the name.
        let c = caps(json!([row("run.inspect")]));
        assert_eq!(c.declaration("run.inspect"), None);
        assert_eq!(c.declaration("absent.op"), None);
    }

    #[test]
    fn declared_effects_are_read_in_the_canonical_words() {
        let c = caps(json!([
            {"operation": "scm.push", "implemented": true, "ready": true, "granted": true,
             "declaration": {"kind": "mutation", "effects": ["write"], "mutates_state": true,
                              "idempotency": "idempotent_with_key",
                              "required_principal_scopes": ["tenant:write"],
                              "input_schema_ref": "scm.push.args.v1",
                              "input_schema": {"type": "object", "properties": {
                                  "remote": {"type": "string"},
                                  "expected_head": {"type": "string"}}}}},
        ]));
        let d = c.declaration("scm.push").expect("declared");
        assert_eq!(d.effects(), &["write"]);
        assert_eq!(d.kind.as_deref(), Some("mutation"));
        assert_eq!(d.idempotency.as_deref(), Some("idempotent_with_key"));
        assert_eq!(d.mutates_state, Some(true));
        assert_eq!(d.required_principal_scopes, ["tenant:write".to_owned()]);
        assert_eq!(
            d.input_schema
                .as_ref()
                .and_then(|s| s.get("properties"))
                .and_then(serde_json::Value::as_object)
                .map(|p| p.keys().cloned().collect::<Vec<_>>()),
            Some(vec!["remote".to_owned(), "expected_head".to_owned()])
        );
    }

    #[test]
    fn effect_classification_comes_from_the_declaration_never_the_name() {
        // `run.inspect` sounds like a read and declares a mutation: it is a mutation. `scm.destroy`
        // sounds like a write and declares a read: it is a read. One rule decides both.
        let c = caps(json!([
            {"operation": "run.inspect", "implemented": true, "ready": true, "granted": true,
             "declaration": {"effects": ["write"], "mutates_state": true}},
            {"operation": "scm.destroy", "implemented": true, "ready": true, "granted": true,
             "declaration": {"kind": "query", "effects": ["read"], "mutates_state": false}},
            {"operation": "graph.rank", "implemented": true, "ready": true, "granted": true,
             "declaration": {"kind": "query", "effects": ["compute"], "mutates_state": false}},
            // A pure computation whose journaled route still writes stays a write (§6.1).
            {"operation": "apps.invoke", "implemented": true, "ready": true, "granted": true,
             "declaration": {"kind": "composite", "effects": ["read"], "mutates_state": true}},
            {"operation": "undeclared.op", "implemented": true, "ready": true, "granted": true},
        ]));
        let classified = |op: &str| (c.effect_class(op), c.effect_source(op));
        assert_eq!(
            classified("run.inspect"),
            (EffectClass::Mutation, "declared:write")
        );
        assert_eq!(
            classified("scm.destroy"),
            (EffectClass::Read, "declared:read")
        );
        assert_eq!(
            classified("graph.rank"),
            (EffectClass::Read, "declared:compute")
        );
        assert_eq!(
            classified("apps.invoke"),
            (EffectClass::Mutation, "declared:write(journaled route)")
        );
        assert_eq!(
            classified("undeclared.op"),
            (EffectClass::Mutation, "undeclared")
        );
        // An operation the host does not list at all is not classified: there is nothing to send.
        assert_eq!(classified("absent.op"), (EffectClass::Mutation, "unlisted"));
    }

    #[test]
    fn a_declaration_naming_an_unknown_effect_word_is_a_write_and_says_so() {
        let c = caps(json!([
            {"operation": "a.b", "implemented": true, "ready": true, "granted": true,
             "declaration": {"effects": ["teleport"]}},
            {"operation": "c.d", "implemented": true, "ready": true, "granted": true,
             "declaration": {"effects": ["read", "destructive"]}},
            {"operation": "e.f", "implemented": true, "ready": true, "granted": true,
             "declaration": {"effects": []}},
        ]));
        assert_eq!(c.effect_source("a.b"), "unknown_effect");
        // The strongest declared effect decides; a read alongside a destructive write is a write.
        assert_eq!(c.effect_source("c.d"), "declared:destructive");
        // A declaration with no effects at all says nothing about effects: conservative, and the
        // environment contract's own rule ("a descriptor without effects reads as a write").
        assert_eq!(c.effect_source("e.f"), "undeclared");
    }

    #[test]
    fn an_unknown_effect_word_beside_a_known_one_is_still_not_a_read() {
        // `strongest` must not drop what it cannot read. `filter_map` did: a declaration of
        // ["read", "teleport"] with `mutates_state: false` ranked as `read`, so a lost invocation
        // reported `failed` — a claim that nothing was affected — when `teleport` may well have
        // affected something. Any word outside the registry's set makes the whole declaration
        // unvouchable, in either order, and the source says so.
        for effects in [["read", "teleport"], ["teleport", "read"]] {
            let c = caps(json!([
                {"operation": "a.b", "implemented": true, "ready": true, "granted": true,
                 "declaration": {"effects": effects, "mutates_state": false}},
            ]));
            assert_eq!(c.effect_class("a.b"), EffectClass::Mutation, "{effects:?}");
            assert_eq!(c.effect_source("a.b"), "unknown_effect", "{effects:?}");
        }
        // A known-strong word beside a known-weak one is still ranked by the registry: `destructive`
        // is read here, so this is not the unknown-word case.
        let c = caps(json!([
            {"operation": "a.b", "implemented": true, "ready": true, "granted": true,
             "declaration": {"effects": ["read", "write"], "mutates_state": false}},
        ]));
        assert_eq!(c.effect_class("a.b"), EffectClass::Mutation);
        assert_eq!(c.effect_source("a.b"), "declared:write");
        // The empty declaration is the other conservative case, and it stays distinct: nothing was
        // said, rather than something unreadable was.
        let empty = caps(json!([
            {"operation": "a.b", "implemented": true, "ready": true, "granted": true,
             "declaration": {"effects": [], "mutates_state": false}},
        ]));
        assert_eq!(empty.effect_class("a.b"), EffectClass::Mutation);
        assert_eq!(empty.effect_source("a.b"), "undeclared");
    }

    #[test]
    fn a_declaration_this_bridge_cannot_read_does_not_invalidate_the_listing() {
        // `effects` is not a list of words here. The row still admits its operation, and the
        // listing as a whole still reads: one bad declaration is the host's to fix, not a reason
        // to lose every other command. The bridge classifies as a write and says why.
        let c = caps(json!([
            {"operation": "a.b", "implemented": true, "ready": true, "granted": true,
             "declaration": {"effects": "write"}},
            row("run.list"),
        ]));
        assert!(c.availability("a.b").is_available(), "still admitted");
        assert_eq!(c.declaration("a.b"), None);
        assert_eq!(c.effect_class("a.b"), EffectClass::Mutation);
        assert_eq!(c.effect_source("a.b"), "declaration_unreadable");
        // An unreadable declaration on one row says nothing about another row's.
        assert_eq!(c.effect_source("run.list"), "undeclared");
    }

    #[test]
    fn an_unadmitted_operation_is_still_classified_by_what_it_declares() {
        // `availability` is the admission gate generic invocation uses; a declared effect never
        // makes an unimplemented, ungranted or unready operation sendable. Declaration and
        // admission stay separate questions.
        let c = caps(json!([
            {"operation": "a.b", "implemented": false, "ready": true, "granted": true,
             "declaration": {"effects": ["read"], "mutates_state": false}},
        ]));
        let Availability::Unavailable { cause, .. } = c.availability("a.b") else {
            panic!("not implemented");
        };
        assert_eq!(cause, Cause::NotImplemented);
        assert_eq!(c.effect_source("a.b"), "declared:read");
        // Being classified does not make it sendable: `effect_class` never answers admission.
        assert!(!c.availability("a.b").is_available());
    }

    #[test]
    fn a_family_is_available_only_when_every_operation_is() {
        let c = caps(json!([
            row("run.configure"),
            row("run.start"),
            row("run.list")
        ]));
        assert!(c.family(Family::RunsStart).is_available());
        assert!(c.family(Family::RunsList).is_available());
        let Availability::Unavailable { cause, .. } = c.family(Family::RunsStop) else {
            panic!("run.stop is not listed");
        };
        assert_eq!(cause, Cause::Unlisted);
    }

    #[test]
    fn the_hosts_reason_wins_and_the_first_failing_check_decides() {
        let c = caps(json!([
            {"operation": "run.configure", "implemented": true, "ready": false, "granted": false,
             "reason": "run owner is starting"},
            row("run.start"),
        ]));
        assert_eq!(
            c.family(Family::RunsStart),
            Availability::Unavailable {
                cause: Cause::NotGranted,
                reason: "run owner is starting".into()
            }
        );
    }

    #[test]
    fn families_without_a_host_operation_never_claim_availability() {
        let c = caps(json!([row("run.list")]));
        for family in [Family::AppsList, Family::AgentsList, Family::SimulationRuns] {
            let Availability::Unavailable { cause, .. } = c.family(family) else {
                panic!("{} has no host operation", family.command());
            };
            assert_eq!(cause, Cause::NoOwnerOperation);
        }
    }

    #[test]
    fn a_sweep_is_no_owner_until_the_host_lists_its_operation() {
        let none = caps(json!([row("run.list")]));
        let Availability::Unavailable { cause, .. } = none.family(Family::SimulationSweep) else {
            panic!("no host lists the sweep operation");
        };
        assert_eq!(cause, Cause::NoOwnerOperation);
        let listed = caps(json!([row(SWEEP_OPERATION)]));
        assert!(listed.family(Family::SimulationSweep).is_available());
        let unready = caps(json!([
            {"operation": SWEEP_OPERATION, "implemented": true, "ready": false, "granted": true}
        ]));
        let Availability::Unavailable { cause, .. } = unready.family(Family::SimulationSweep)
        else {
            panic!("listed but not ready");
        };
        assert_eq!(cause, Cause::NotReady);
    }

    #[test]
    fn another_schema_is_refused() {
        let err = Capabilities::from_json(&json!({
            "schema": "theorem-workspace-capabilities/2", "workspace_id": "w", "version": "v",
            "epoch": "1", "cursor": "c", "granted_by": "g", "operations": [],
        }))
        .expect_err("schema 2 is not read");
        assert_eq!(
            err,
            CatalogError::UnknownSchema("theorem-workspace-capabilities/2".into())
        );
    }

    #[test]
    fn a_reply_missing_its_epoch_is_malformed() {
        let err =
            Capabilities::from_json(&json!({"schema": CAPABILITIES_SCHEMA, "operations": []}))
                .expect_err("no epoch");
        assert!(matches!(err, CatalogError::Malformed(_)));
    }
}
