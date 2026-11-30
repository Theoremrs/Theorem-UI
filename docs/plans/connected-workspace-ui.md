# Connected workspace: UI implementation record

Governing spec: SPEC-THEOREM-EXTENSIBLE-CONNECTED-WORKSPACE-1.0, §§8–12, §14 and §15
(CW-07, CW-08). This record covers the UI half of the remaining work packages on
branch `feat/motion-ufbutu`. The backend contracts were read from the Theorem
substrate checkout (`/home/user/theorem`), which this branch does not change.

**Status, honestly.** Every item below is *source implemented and locally tested*
with Bun unit and happy-dom component tests. None of it has been run against a
live backend, integrated in a deployed bundle or observed in deployment. Where the
UI expects a field or route that the substrate does not yet serve, it says so
under **Backend dependencies**, and the UI degrades as stated instead of claiming
the property.

| Field | Value |
| --- | --- |
| `oracle_class` | unit + component (happy-dom) |
| `implementation_mode` | source |
| `evidence_class` | locally tested |
| `substitution_allowed` | fakes for the Work, run and reference owners in tests only |
| `live_oracle_required` | yes for AGENT-04 assign/cancel and ART-02 provenance; not run |

The checks used were `bunx tsc --noEmit` (clean) and focused `bun test` runs of each
file listed below. Generated App declarations were refreshed with
`bun scripts/app-declarations.ts`, and `src/lib/blocks/app-check.test.ts` passes.

## DATA-02: saved views use one presentation contract

- Paths: `src/lib/resources/saved-view.ts`, `src/components/work/view-state.ts`,
  `src/components/work/items-screen.tsx`, `src/components/work/filter.ts`,
  `src/components/index/index-surface.tsx`, `src/components/views/saved-view-notice.tsx`.
- Behavior:
  - If a filter, sort or group cannot be applied, the query is blocked and the
    source is never asked. The stored definition is not rewritten.
  - A layout this build cannot draw is shown as an announced list.
  - The Index no longer quietly drops an item-query key or binding kind it does
    not know.
- Tests: `src/lib/resources/saved-view.test.ts`, `src/components/work/items-screen.test.tsx`.
- Limits: only Work and the Index are wired. Other view owners still apply their own rules.

## DATA-03: viewer-scoped cache, revalidation, selection semantics

- Paths: `src/lib/views/viewer.ts`, `src/lib/views/selection.ts`,
  `src/components/work/{source,cache,events,queries,work-list}.ts(x)`.
- Behavior:
  - Query keys name the viewer (tenant:principal from session bootstrap).
  - Changing account drops the previous viewer's rows.
  - The event stream reconnects when the browser comes back online. A page that
    returns to the front after a minute away reads everything again.
  - The list says when it shows one page of the server's result.
  - Bulk edits apply to the selected ids, not to every match. An edit to
    several items is one `POST /api/work/v1/items/bulk` (`work.items.updateInBulk`)
    per distinct change, with each item's revision; it is applied optimistically,
    and the items the owner did not update are rolled back and named. A refused
    selection (`work_bulk_selection_changed`, or a stale `expectedCount`) rolls
    everything back with "Nothing was changed: …".
- Tests: `src/lib/views/viewer.test.ts`, `src/lib/views/selection.test.ts`,
  `src/components/work/source.test.ts`, `src/components/work/bulk.test.tsx`,
  `src/components/work/api.test.ts`.
- Limits:
  - "Every match" bulk edits and exports are named (the saved-query form) but not
    offered. The bulk route takes a saved `view` or a `filter` with
    `expectedCount`, and the client (`updateInBulk`, `bulkSelectionOf`) sends
    them, but no surface offers an every-match edit yet.

## DATA-04: forms keep drafts and reuse one idempotency key per intent

- Paths: `src/lib/forms/submission.ts`, `src/components/capabilities/capability-record.tsx`,
  `src/components/work/item-detail.tsx`.
- Behavior:
  - Each set of submitted values gets one invocation key, so a retry is
    deduplicated by the owner.
  - A refused or stale save keeps the edit. A successful save clears only the
    fields that were sent and have not changed since.
  - The Work item title and body keep what was typed when a save is refused.
- Tests: `src/lib/forms/submission.test.ts`, `src/components/capabilities/capability-record.test.tsx`.
- Limits: the Work title/body behavior has no component test, because it needs the
  router harness. It is covered by reading the source only.

## AUTO-01/02/03: rules, runs and dependencies

- Paths: `src/lib/capabilities/rules.ts`, `src/components/capabilities/{rules,runs}.tsx`,
  `src/lib/dependencies/dependency.ts`, `src/components/views/dependency-list.tsx`.
- Behavior:
  - A rule's details show trigger, scope, runs-as, target, inputs, definition,
    budget and enabled state. The budget names the attempt and chain limits
    served by `GET /api/capabilities/v1/rules/limits` (`capabilities.rules.limits`),
    the schedule interval and that a missed slot is not made up. While the limits
    are read it says so, and when they cannot be read it says they are not known;
    no number is shown in either case. The form checks the schedule minimum only
    against served limits and otherwise leaves it to the server.
  - Rule runs are listed, read, started and retried through the SDK
    (`capabilities.rules.listRuns`, `getRun`, `run`, `retryRun`).
  - Dependencies are the action, the module export and the background grant.
    Each is available, partial, unavailable or unknown, and nothing unknown is
    shown as available.
  - A failed or dead run whose last attempt never finished is marked "effect
    unknown". The UI says it is not retried and must be reconciled by hand.
- Tests: `src/lib/capabilities/rules.test.ts`, `src/lib/dependencies/dependency.test.ts`,
  `src/components/capabilities/rules.test.tsx`, `src/components/capabilities/runs.test.tsx`.
- Limits:
  - There is no reconcile action. The note is the whole UI.

## ART-01: opening a retained artifact never starts its live session

- Paths: `src/lib/artifacts/live.ts`, `src/components/artifacts/{artifact-message,artifact-renderers}.tsx`,
  `src/lib/blocks/document-app.tsx`.
- Behavior:
  - An App autostarts only while its answer is producing it, or after the person
    pressed Run App in this session.
  - A retained App shows the live session as a dependency ("Not started. Run App
    starts it; opening this never does."). The session is declared by this
    client; it is listed after the dependencies the App's owner reports through
    the resource Preview route, and an owner entry with the same id replaces it.
- Tests: `src/components/artifacts/inline-app.test.tsx`, `artifact-message.test.tsx`,
  `app-revision.test.tsx`.
  - These tests' expectations were changed on purpose: they now press Run App.
    The one-runtime properties are still asserted.
- Limits:
  - The older-revision preview frame still executes App code, in a sandbox that
    cannot operate.
  - Page App modules still autostart, because the person placed them.

## ART-02: provenance, both directions

- Paths: `src/lib/resources/{provider,backend-http,references,relationships}.ts`,
  `src/components/resources/{references-panel,resource-preview}.tsx`,
  `src/components/work/item-detail.tsx` (`ProducedRow`).
- Behavior:
  - Incoming `citation` references show their relation type (PRODUCED_BY,
    COMPUTED_FROM, CAPTURED_BY).
  - Runs, documents, graph objects, work items and files get a "Produced" panel.
  - Partial coverage is shown as a "Partial: …" note.
  - Empty preview fields read "Not recorded".
  - A preview lists the dependencies its owner reports
    (`ResourcePreview.dependencies`: connected, failing, disabled), also when the
    resource is unavailable. A state this client does not know reads "Not known".
  - Every kind shows them. Where the Preview route makes the preview, its answer
    carries them. Where a provider here makes it (documents, records, Work items,
    threads, runs, files), the owner's list is read from the same route only
    while the preview is on screen, through the shared query cache keyed by
    viewer and resource identity (five minutes stale), and merged with the
    provider's own entries, the owner's winning on an id. A listed chip reads
    nothing. A 404, a 405 or no route adds no row; any other failure is one
    "What its owner says it needs: Not known" row, never "nothing".
- Tests: `src/lib/resources/backend-http.test.ts`, `src/components/resources/resources.test.tsx`,
  `src/lib/dependencies/dependency.test.ts`, `src/components/blocks/document-app.test.tsx`.
- Limits: work-item and document incoming provenance depends on the occurrence
  projection linking them, which may legitimately be empty today.

## AGENT-01: agent identity apart from conversation, work item and run

- Paths: `src/lib/agents/runtime.ts`, `src/components/work/contract.ts` (`WorkAgent.identity`),
  `src/components/work/agent-row.tsx` (`agentChoiceLabel`), `src/lib/blocks/sandbox/protocol.ts`.
- Behavior:
  - `AgentIdentity` keeps the catalog id, the persistent agent id, the
    configuration id and the revision. Conversation, work item and run
    identities are separate types.
  - The assign picker shows the configured name and revision.
  - Each action is offered only where the agent lists its operation
    (`WorkAgent.operations`): the picker holds the available agents that list
    `assign`; a run an assignment started shows its state only for `observe` and
    a Stop only for `cancel` of that agent. A run no assignment started keeps the
    run owner's observe and cancel.
- Tests: `src/lib/agents/runtime.test.ts`, `src/components/work/agent-row.test.tsx`.

## AGENT-04: a module reaches the agent runtime only as granted

- Paths:
  - `src/lib/blocks/bridge.ts` (`AppAgents`, `lentAgents`)
  - `src/lib/blocks/sandbox/app-bridge.ts` (`theorem.agents`)
  - `src/lib/modules/agent-host.ts` (`moduleAgents`)
  - `src/lib/modules/{contract,grants,sandbox}.ts`
  - `src/lib/releases/activation.ts`
  - `src/components/pages/sandboxed-module.tsx`
- Behavior:
  - The manifest asks for `requestedCapabilities.agents` (operations from
    assign/observe/cancel/outputs; assign must name its agents).
  - Each operation and agent is its own permission line, and only what is ticked
    is granted. A release that asks for more asks again.
  - The bridge refuses an operation or agent that was not lent before any owner is
    reached.
  - Assign reads the item revision first and sends it.
  - Observe, describe and outputs only read. Opening a run or its conversation
    never creates an agent or a run.
  - Pause and resume are reported as unsupported. A granted operation that no
    catalog agent lists is unsupported too, and the bridge refuses it with
    `agent_operation_not_offered` before the owner is reached.
  - Release previews are lent observe/outputs only.
- Tests: `src/lib/agents/runtime.test.ts`; regression boundaries
  `src/lib/blocks/bridge.test.ts`, `capability-bridge.test.ts`,
  `src/lib/modules/sandbox.test.ts`, `capability-access.test.ts`,
  `src/lib/releases/activation.test.ts`, `src/lib/blocks/app-check.test.ts`.
- Limits:
  - No end-to-end test runs a real module frame against a live Work owner.
  - Outputs are the run's incoming `citation` references, so they inherit ART-02's
    coverage limits.

## HOST-02: the web host describes itself (CW-09)

- Paths: `src/lib/shell/host.ts` (`describeHost`, `HOST_DESCRIBE_COMMAND`),
  `src/components/shell/command-palette.tsx` (registers it).
- Behavior:
  - `theorem.host.describe` returns the `theorem.host/1` description to agents,
    extensions and code by command id. It reads and changes nothing.
  - Platform commands come from the live registry.
  - Unsupported targets are declared, not left out.
- Tests: `src/lib/shell/host.test.ts`, with 45 tests passing across `src/lib/shell`
  and `src/lib/contributions/registry.test.ts`.
- The cross-host matrix, with claimed and observed evidence for each host, is
  `docs/plans/connected-workspace/hosts.md` in the Theorem substrate repository.
  Only this web host and headless clients claim support.

## Backend dependencies (expected from the substrate)

1. **Supported agent operations.** Served as `WorkAgent.operations` and used
   (AGENT-01, AGENT-04).
2. **Run pause and resume.** No such operation exists in the run owner. The UI
   reports both as unsupported.
3. **Work-item and document provenance coverage.** The occurrence projection may
   not link these, so their "Produced" panels can be empty.
4. **Artifact `Size`.** The preview field is empty when `bytes` is absent. The UI
   shows "Not recorded".
5. **Owner-reported dependencies.** Served as `ResourcePreview.dependencies` and
   used (ART-01, ART-02). An App's live session stays client-declared.
6. **Rule limits.** Served by `GET /api/capabilities/v1/rules/limits` and used
   (AUTO-01/02/03). Nothing is mirrored from `capabilities_api.rs` any more.
7. **Query-scoped bulk edits.** Served by `POST /api/work/v1/items/bulk` and used
   for id selections (DATA-03). View and filter selections are sent by the
   client but not offered in the UI.

Backend status: `@theoremharness/sdk` 0.6.0-alpha.15 is vendored (b753fa11) and
the UI calls its typed clients:

- 1: `work.agents.list` with `operations`.
- 3: a work item's incoming provenance is served (`relationType: work.result`, the
  results its runs produced). Documents already had it.
- 5: `ResourcePreview.dependencies` reaches every preview (ART-02): carried
  by the route's own preview, or read lazily beside a provider's preview, so a
  mirrored Work item's chip preview shows its GitHub connector. A stopped App
  reads its owner's list from the same route and adds its session.
- 6: `capabilities.rules.limits`; rule runs through `capabilities.rules`.
- 7: `work.items.updateInBulk`.
- Connections and connectors: `connections.*` and `chat.connectors.*` in place
  of the raw requests.
- 2 and 4 are unchanged.
- The resource resolve, preview and references requests still go through
  `theoremJson` as POST read queries without CSRF.

Present and used: incoming provenance with `relationType`, the artifact
`Content`/`Size`/`Media type`/`Reproducibility` fields, coverage limitations,
`WorkAgent.identity`, and the session bootstrap tenant and principal.
