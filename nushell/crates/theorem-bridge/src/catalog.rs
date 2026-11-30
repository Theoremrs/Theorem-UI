//! The host's operation listing and the command families projected from it.
//!
//! The listing is `GET /api/environment/v1/workspaces/:id/capabilities`
//! (`WorkspaceCapabilities`, schema `theorem-workspace-capabilities/1`). A family is offered only
//! while every operation it needs is listed, implemented, granted and ready; otherwise it reports
//! the first reason it cannot run. A family with no host operation at all stays unavailable rather
//! than being served from a second, bridge-owned catalog.

use serde::Deserialize;

/// The schema word this bridge reads. Another word is refused, not guessed at.
pub const CAPABILITIES_SCHEMA: &str = "theorem-workspace-capabilities/1";

/// The proposed owner operation that admits a bounded sweep. No host lists it yet.
pub const SWEEP_OPERATION: &str = "simulation.sweep.submit";

/// One row of the host's listing (`WorkspaceOperationCapability`).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct OperationEntry {
    /// The host's operation word, such as `run.start`.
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
