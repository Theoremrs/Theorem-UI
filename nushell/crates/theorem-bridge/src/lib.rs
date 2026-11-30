//! The structured Theorem bridge's core, shared by `nu_plugin_theorem` and its tests.
//!
//! Nothing here owns Theorem state. The catalog is a projection of the workspace host's own
//! `WorkspaceCapabilities` listing, every call goes through the host's operation route, and
//! every answer keeps the owner's outcome instead of being flattened into "ok" or "error".
//!
//! - [`catalog`]: which command families the host can serve right now, and why not.
//! - [`exact`]: loss-aware conversion between host JSON and shell values.
//! - [`freshness`]: whether an earlier result is still current, stale, or needs a reload.
//! - [`outcome`]: the seven logical outcomes and how a host reply maps onto them.
//! - [`context`]: the admitted execution context a shell process needs, or why there is none.
//! - [`sweep`]: a bounded sweep's request, pinned per iteration, never run by the bridge.
//! - [`transport`]: the one seam a real client or a test double implements.

pub mod catalog;
pub mod context;
pub mod exact;
pub mod freshness;
pub mod outcome;
pub mod sweep;
pub mod transport;
