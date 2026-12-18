Attempt 2 (2026-12-06), server RUSTY_RED_DEPLOYMENT_ID unset (default local:rustyred-thg-server).

The trigger answered scheduled 2, but the standing scheduler never ran either topic: it enumerates
materialized RedCore tenants (state.iter_redcore_tenants) and asks due_topic_runs(tenant) for topics
whose tenant_slug equals that tenant. Topics live in the deployment store, whose tenant id is the
deployment id, while their tenant_slug is the signed-in account (claude-e2e). The two never match, so
no automatic acquisition happened and both explicit runs committed receipts over zero acquired
documents (worker.dispatched false, "no row needs semantic work"). The journey reported those checks
as failures rather than passing them.

Owner source (read-only here): rustyred-thg-server/src/standing_scheduler.rs collect_due_topics and
tenant_stores; api/src/topic.rs due_topic_runs. The backend's own live test sets
mcp_default_tenant = deployment_id, so it never sees this. Restarting the stack with
RUSTY_RED_DEPLOYMENT_ID=claude-e2e made the scheduler acquire 3 documents and commit an automatic
LOTUS run on its next tick (see ../journey).
