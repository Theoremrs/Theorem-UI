# Unified Agent Experience: Gate 0 ownership map and contract mapping

**Companion to:** [SPEC-UNIFIED-AGENT-EXPERIENCE-1.0](../SPEC-UNIFIED-AGENT-EXPERIENCE-1.0.md), Section 13, Gate 0.
**Source read:** Theorem-UI `main` at `c1a0e4b26acb4beb7e6595fcd47b9fc89c20f3cd` (the commit the spec pins). `origin/main` was still that commit on 2026-11-26, so there is no drift between the pinned baseline and current main.
**SDK read:** `vendor/theoremharness-sdk-0.6.0-alpha.10.tgz` (its `.d.ts` files and `package/fern/openapi.json`), the version `package.json` installs.
**Not read:** the Theorem backend repository, any deployed host, and any running application. Every statement below is source inspection of this repository and the vendored SDK. A row that says "exists" means the code path exists; it does not mean the deployed product behaves that way (spec Section 5.2, last paragraph).
**Inferred** marks a statement taken from the absence of a code path or from a comment rather than from code that was read.

This file is the Gate 0 deliverable. Its four parts answer the Gate 0 exit: one ownership map (section 2), an explicit contract mapping (sections 3 and 4), the agent-profile authority (section 5), and the gaps that the later gates must close (section 6). The acceptance cases are in [`acceptance-cases.json`](../acceptance-cases.json) as `UAE-AC-01` to `UAE-AC-24`. The placement amendment is recorded in the [workbench specification](../SPEC-THEO-WEB-TERMINAL-WORKBENCH-1.0.md) (Sections 0, 2 and 4.1) and in [ARCHITECTURE.md](../ARCHITECTURE.md) (Sections 1 and 11, item 3).

## 1. Layout authority after the amendment

| Rectangle | Layout owner | Source |
|---|---|---|
| Application composition: the sheet, its conversation, side panels for artifacts, notes, files, delegations and reviews | Dockview (`dockview-react`) through `DockShell` | `src/components/shell/dock.tsx:770-843` (openers installed), `:544-560` (restore), `:769-781` (save) |
| Where the workbench sits relative to the sheet: closed, full, side (drawer or docked) or bottom | `placement.ts` rules, drawn by `WorkbenchDock` | `src/components/workbench/placement.ts:5-45`, `src/components/workbench/workbench-dock.tsx:462-500`, `src/components/shell/chat-shell.tsx:458-535` |
| Panes inside the workbench | Rust `workbench-dock` over `workbench-layout` | `terminal/crates/workbench-dock/src/doc.rs:11-25`, `terminal/crates/workbench-core/src/model.rs:891-914` |

What the checkout already does: the workbench is a sibling of the Dockview sheet in the same flex row, never a replacement of the chat interior inside Dockview (`chat-shell.tsx:458-462`, `:516-535`). In full placement the sheet is hidden but stays mounted (`chat-shell.tsx:474`, `:380-381`); in side and bottom placement the core hides the workbench's own Theo group because the sheet beside it shows the conversation (`model.rs:715-752`). So ARCHITECTURE Section 1 ("mounts as one React component, `Workbench`, in place of `SheetSplit`") and Section 11 item 3 ("inside chat mode the Rust dock replaces dockview") had already stopped describing the code before this spec. The amendment brings the documents to what the code does and makes it the rule.

The two saved layouts are already independent and separately versioned, which UX-01 and OW-03 need:

- Workbench: account record `WorkbenchRecord{workspaceId, revision, schema, current?, namedLayouts?}` at `/api/workbench/v1/{workspaceId}`, saved with `If-Match` and no last-write-wins (`src/lib/workbench/layout/layout.ts:137-230`). Nested versions: record schema `theoremweb.workspace/1` (`layout.ts:22-23`), `theorem.workbench` v1 (`model.rs:33-34`), `theorem.workbench.dock` v1 (`doc.rs:11-25`), arrangements v1 (`terminal/crates/workbench-core/src/arrangement.rs:28-29`). A device checkpoint in `@rustyreddb/browser` serves only when the account record is unreachable (`layout.ts:94-167`).
- Dockview: local only, inside the zustand store `theorem-ui:shell` at store version 10 (`src/components/shell/shell-state.ts:306`, `:323-347`). The Dockview JSON has no schema field of its own, and most migrations drop saved layouts (`shell-state.ts:367-387`).
- Terminal bindings are kept apart from both, per browser tab in `sessionStorage` (`src/components/workbench/workbench.tsx:622-680`), which already matches OW-04's "input ownership and temporary focus remain local".

Gap for Gate 2: the Dockview layout has no versioned schema or account copy, so "independent saved layout versions" (spec 5.2, first row) holds only for the workbench half.

## 2. Owner operations inventory

Each row names the operation Gate 0 asked about, its current owner, what exists, and what the later gates must add. Spec IDs are the requirements the gap blocks.

### 2.1 Run listing

| | |
|---|---|
| Owner today | Theorem chat runs, reached through the SDK. No owner lists runs. |
| What exists | Per-run reads only: `GET /api/chat/v1/runs/{runId}`, `/events`, `/cancel`, `/delegations`, `/delegations/{id}/content` (openapi paths). `RunSnapshot{runId, threadId, status (string, no enum), terminal, actor, events, nextAfterSeq, hasMore, ...}` (openapi `RunSnapshot`). Per thread, `Thread.activeRunId`, `activeRunCursor` and `lastRun` on `GET /api/chat/v1/projects/{projectId}/threads` (openapi `Thread`), used at `src/lib/workbench/threads/threads.ts:124`. The session graph (`src/lib/theorem/sessions.ts:105-124`) gives `activeRunId` per node by polling. Delegations: polled with `chat.runs.delegations({runId: parentRunId})` every 2 s while live (`src/lib/theorem/delegations.ts:166-187`). |
| Page-local correlation | `createSessionWatch` keeps a `Map<session, {runId, what, last}>` in memory (`src/lib/workbench/agent/sessions.ts:29-47`). A later run that acts on the same session overwrites `runId` (`sessions.ts:42-47`). It is cleared when the adapter retires (`src/lib/workbench/adapter.ts:1425-1426`, `:1588-1589`). `useLiveRuns` is another in-memory thread-to-run map (`src/lib/theorem/runtime.tsx:154-159`). |
| Not a run | `RunHandle`, `RunSummary` and `IdeRunList` are host program runs (`run.list`), not agent runs (SDK `src/run.d.ts:8-31`). The word "run" is overloaded; Gate 1 should name them apart. |
| Gap | No project- or workspace-scoped run inventory exists in SDK alpha.10. One run per thread is visible; delegation child runs, side-chat runs and terminal sessions are not. **Blocks OW-02, AC listing in UAE-AC-01 and UAE-AC-02.** The inventory endpoint belongs to the Theorem backend; this repository can only consume it. |

### 2.2 Resource reads

| | |
|---|---|
| Owner today | Each resource's owner, through the adapter (`ARCHITECTURE.md` Section 5); the agent reads the workbench through `workbench.read`. |
| What exists | `workbench.read` returns the semantic tree (`SemanticTree{root, nodes}`, `terminal/crates/workbench-core/src/semantics.rs:152-265`; `src/lib/workbench/wire/Node.ts`) or the action catalog, bounded to 40,000 bytes with paging (`src/lib/workbench/agent/operations.ts:19`, `:223-287`). Each node carries `binding: ResourceRef` and `revision?`. A terminal node carries the last 60 screen rows as text and the cursor cell in its description (`terminal/crates/workbench-process/src/semantics.rs:1-9`, `:169`, `:225-245`). Results carry `ReadAt{workspaceId, version?, epoch?, generation}` (`terminal/crates/workbench-core/src/results.rs:53-63`). |
| Gap | Layout structure and resource content are one read (the tree), which API-02 asks to separate where snapshots get expensive. The terminal read has no distinction between emulated screen and raw output log (API-03), and no observation time. `workbench.read` needs the mounted workbench: when it is closed the answer is `{shown:false, hint}` (`operations.ts:385-394`), so headless inspection (API-04) is absent. |

### 2.3 Reveal and open beside

| | |
|---|---|
| Owner today | Two separate mechanisms, one per layout owner. |
| What exists | Dockview side: six opener stores, each with its own id prefix and helper, all installed by `DockShell` (`dock.tsx:85-106`, `:568-589`, `:770-843`): `useArtifactView`, `useNoteView`, `useWorkspaceFileView`/`openWorkspaceFile`, `useFileDock`, `useDelegationDock`, `useReviewDock`. None reaches the Rust workbench. Workbench side: focus-intent actions (`files.focus`, `theo.focus`, `changes.open`, `cabinet.open`, and others, `terminal/crates/workbench-core/src/builtin.rs:89-340`), layout actions (`workbench.focus.*`, `workbench.move.*`, `workbench.maximize`, `workbench.layout.*`, `builtin.rs:450-527`), the page's `workbench.open` with `placement: side | bottom | full` (`operations.ts:97-109`, `:397-410`), and follow-the-agent, which shows edited documents for followed runs without taking the keyboard (`terminal/crates/workbench-core/src/update.rs:1854-1890`). |
| Gap | No typed reveal command takes a resource reference and a client. `workbench.act` takes an action id and a panel node id (`terminal/crates/workbench-core/src/agent.rs:31-42`); the actor carries only `run_id` (`terminal/crates/workbench-core/src/ids.rs:269-275`). **Blocks CP-02, CP-03, API-10, UAE-AC-03 and UAE-AC-08.** The six Dockview openers and the workbench focus actions should resolve through one reveal entry point; Gate 2 owns that. |

### 2.4 Terminal detach, kill and control

| | |
|---|---|
| Owner today | The workspace host's terminal provider (Herdr Core or native), through SDK `TerminalChannel` and `ide.terminal.*` (`ARCHITECTURE.md` Section 7). |
| What exists | `open` with an `operation_id` reused on retry (`src/lib/workbench/terminal/session.ts:291-373`), `attach` (`:379-397`), `input`/`inputBytes` with a 256-entry input-id ledger (`:24-25`, `:409-455`), `resize` (`:498-520`), `detach`, which closes the view's attachment and leaves the program running (`:540-555`), and `kill`, refused unless the host advertises `terminal.kill` (`:557-584`). Closing a process pane emits `TerminalDetach`, never a kill (`terminal/crates/workbench-process/src/panel.rs:1314-1323`); ending is `shell.end`, and its confirmation is human-only (`terminal/crates/workbench-process/src/lib.rs:77-79`). Three version fields are kept apart: stream epoch, binding epoch and program generation (`session.ts:30-47`; `src/lib/workbench/wire/TerminalOpened.ts`). |
| Control today | No input-control claim. The lease was removed on 2026-11-16 (`ARCHITECTURE.md` Section 7): "Every view may type, paste and resize, so no role is asked for" (`src/lib/workbench/terminal/host.ts:80-85`). Fencing that remains: binding epoch, attachment-name supersession (`session.ts:611-634`, `:907-921`) and input-id dedupe. A host refusal other than `stale_epoch` is flattened to `failed` (`src/lib/workbench/terminal/wire.ts:257-268`). PTY size follows the most recently focused view (`terminal/crates/workbench-process/src/panel.rs:1185-1195`; `bound.rs:596-625`). |
| SDK still has the lease | `IdeTerminalAttach.role` (`controller | observer`) with `generation`, `IdeTerminalControl{role: controller | observer | unleased, generation, epoch}`, and `IdeTerminalListRow.controlled` (SDK `IdeTerminalAttach.d.ts:15-33`, `IdeTerminalControl.d.ts:1-16`, `src/terminal.d.ts:13-50`). Inferred: the UI acts as an unleased client. |
| Gap | IN-02, IN-03 and API-05 need exactly the controller claim with fencing that was removed nine days earlier. This conflicted with R28. **Decided 2026-11-26 (section 7, decision 1): no lease.** R28 stands for the person's own views; the claim that remains to build is the agent's, arbitrated against the person's input. The SDK's controller role may carry that agent claim (inferred from the SDK types; the host was not read). Also: the adapter ignores the claim payload on `terminalDetach` (`adapter.ts:1042-1043`). |

### 2.5 Side-chat lifetime

| | |
|---|---|
| Owner today | A second assistant-ui runtime per side chat, mounted as a React `Host` inside the workbench's `Hosts` (`src/lib/workbench/conversation/side-chats.tsx:19-50`). |
| What exists | The runtime lives above the panel, in `Hosts`, not in the pane. Closing the side-chat panel in the core does not touch the run: the Theo panel has no `teardown` (`terminal/crates/workbench-core/src/panel.rs:825` is the default no-op), and `ConversationSideClose` is declared (`terminal/crates/workbench-core/src/effect.rs:291`) but no panel emits it outside tests (inferred from the search). The core's own rule is that stopping a run is destroying and closing a view must never do it (`builtin.rs:131-133`). |
| Where cancel happens | Unmounting the `Host` cancels a running turn: `return () => { if (runtime.thread.getState().isRunning) runtime.thread.cancelRun() }` (`side-chats.tsx:45-50`). That fires on `SideChat.close` through the port's `conversationSideClose` (`src/lib/workbench/conversation/port.ts:168-178`, `conversation.ts:1674-1681`), on `Conversation.dispose` (`conversation.ts:1840`), on a project change (`workbench.tsx:507-517`, `:783-790`), and when `Workbench` re-keys on `route.projectId` (`chat-shell.tsx:526-531`). Hiding the workbench does not unmount it (`chat-shell.tsx:430-436`). |
| Identifiers | `SideChatInfo{conversationId, scope, from?, threadId?}` (`conversation.ts:406-413`). A fresh side chat starts as a local `side-<uuid>` until its first turn (`side-chats.tsx:102-109`). The list is session-local and empty after reload (`conversation.ts:329-334`). Streaming resumes by re-reading from `after_seq: 0` (`runtime.tsx:262-283`); only delegations resume after the last seen sequence (`delegations.ts:194-223`). |
| Gap | The spec's 5.2 row ("side-chat cleanup currently cancels a running turn") is correct for the `Host` unmount, and the Close-view path is safe only because it is never wired. Two defects follow: a project switch cancels running side chats (violates UX-02, IN-06), and a closed side-chat panel leaves a running chat with nothing to reopen it after reload (violates OW-02). **Gate 1 fix:** move the side-chat run under an owner that survives `Hosts` (the harness run itself, reached by run id), make the `Host` cleanup detach instead of cancel, and keep `theo.stop` as the only cancel. |

### 2.6 Artifact resolution

| | |
|---|---|
| Owner today | The mounted thread's messages. |
| What exists | `TheoremArtifact{partId, artifactId, revision, patchSequence, lifecycle, runId?, sourceTool?, payloadRef?, documentId?, documentPosition?}` (`src/components/artifacts/artifact-model.ts:16-107`). Content comes from `useAuiState(s => s.thread.messages)` (`artifact-model.ts:191-231`); the panel returns nothing without it (`artifact-panel.tsx:49`, `:67-68`) and the dock removes every artifact panel when the thread changes (`dock.tsx:846-861`). The cabinet fetches one named thread and scans its parts (`src/components/cabinet/catalog.ts:158-187`). The project outputs index `GET /api/chat/v1/projects/{projectId}/outputs` returns `ChatProjectOutput{outputId, kind, threadId (required), artifactId?, revision (untyped), revisionCount, ...}` (openapi; `src/lib/theorem/organization.ts:159-181`, `:870-906`). An App's source is a document resolvable by `documentId` without a thread (`src/lib/theorem/apps.ts:37-148`, `:221-228`). |
| Existing plan that owns this | [PLAN-DURABLE-ARTIFACTS-CPU-WORKSPACE-2026-11-18](../../durable-artifacts/PLAN-DURABLE-ARTIFACTS-CPU-WORKSPACE-2026-11-18.md), decision 1: "Thread messages reference the artifact; they do not own its identity", and decision 3: "Do not introduce a second artifact registry". Its checklist items `rd-reuse-reopen-transfer` and `r19-single-owner` are `partial` (`../../durable-artifacts/checklist.json`). AR-01 and AR-02 should be delivered as that plan's items, not as a new mechanism. |
| Gap | No `(workspace or project, artifactId, revision selector)` to content read exists in the UI or SDK. The outputs index has an untyped `revision` and requires a thread. No parent revision, and the per-part `runId`/`sourceTool` provenance is read but unused (inferred from the search). **Blocks AR-01 to AR-03, UAE-AC-13.** Backend work. |

### 2.7 Artifact runtime attachment

| | |
|---|---|
| Owner today | The assistant message's React subtree. |
| What exists | The live App runs in the answer: `ArtifactMessage` to `InlineArtifact` (a `<dialog>` that becomes modal for expansion without remounting, `src/components/artifacts/inline-artifact.tsx:48-111`) to `DocumentApp` to a `BlockFrame` iframe (`src/components/blocks/document-app.tsx:211-345`, `:541-556`; `src/components/blocks/block-frame.tsx:152`). The docked panel refers back rather than starting a second runtime (`artifact-panel.tsx:75-77`, `:131-135`, guard from PR #128); `ArtifactReferrer` focuses the inline dialog by DOM query or switches to chat and polls for it (`src/components/artifacts/artifact-referrer.tsx:19-56`). The cabinet's Open latest uses the same guard (`src/components/cabinet/original-view.tsx:134-135`). |
| Other frames | A pinned older revision runs its own `PinnedAppFrame` by design (`artifact-panel.tsx:137-145`); the landmark preview mounts one non-interactive (`app-revision-frame.tsx:202-230`), and the referrer's own comment says a preview frame re-runs App startup (`artifact-referrer.tsx:10-11`); scenes mount a sandbox in the reply and another in the panel, and declare no live session, so the guard does not cover them (inferred, `artifact-renderers.tsx:181-210`, `artifact-registry.tsx:154-158`). |
| Gap (as read at Gate 0) | No runtime owner with attach and detach. The dock cannot host the live App, only refer to it. **Blocks AR-08 to AR-12, UAE-AC-14.** Keep the referral guard until a runtime host above the message exists (spec 5.2, fifth row). |
| Built (branch `claude/unified-agent-runtime-host`) | **Owner:** `ArtifactRuntimeHost`, mounted once in `SignedInChat` inside the conversation's runtime provider (`src/components/artifacts/artifact-runtime-host.tsx`), over the records in `artifact-runtime.ts`. **AR-08:** each runtime's subtree (for an App, one `DocumentAppView`) renders by portal into an element the host creates and appends to its stage once; a view renders only a slot, and the host lays the element over the holder's slot each frame, clipped to clipping ancestors and to what is marked `data-runtime-occluder` (the composer). The element is never reparented, so the frame is never reloaded by a move. Expanding from the answer opens the host's own expanded view inside the stage, switched to modal with the same `close()`/`showModal()` the inline dialog used. Tab order is bridged by focus guards and the slot carries `aria-owns`. **AR-09:** one holder per runtime; another view is passive and offers Move here, Show where it runs, and Start a separate copy (a non-primary runtime with `lineage {from, revision}`); a renderer may declare `shared` views (implemented and tested with a fake renderer; no shipped renderer declares it). **AR-10:** `DocumentAppView` reports committed, running, building, failed, stopped and editing; each view states them (`artifact-runtime-revisions.ts`), names the running revision as itself, and a newest part still being written keeps the previous runtime. **AR-11:** a What's saved list with three receipts: content (the document store's acknowledgement), running state (not checkpointed), this view (panel layout on this device, which does not save the App's state). **AR-12:** closing a view detaches it and never stops the runtime; a runtime with no view keeps running hidden (`visibility: hidden`, inert) and the three most recent such runtimes are kept, older ones released and marked as started again when reopened. Dockview hosts only slots, so its `always` renderer and hidden tabs change only whether a slot is visible. |
| Still on the referral guard | The cabinet's Open latest (`original-view.tsx`): it is a Base UI modal dialog above the stage, so a hosted App could not show there. Scenes: they declare no live session and still mount a sandbox in the reply and the panel. A pinned older revision (`PinnedAppFrame`) and the landmark preview keep their own frames by design. Without a mounted host (stories, fixtures, any surface outside the signed-in shell) the App runs in its answer and the panel refers, as before. |
| Needs a real browser | That a frame keeps its document across the stage's non-modal to modal switch, under `visibility: hidden`, and while its slot moves between the answer, a Dockview panel (including hidden and maximized groups) and the expanded view; clipping while the conversation scrolls under the composer; screen reader order through `aria-owns`; z-order against Dockview floating groups, which can sit under a hosted App. The happy-dom tests cannot load the App's frame. |

## 3. Contract mapping: Section 6 entities

| Spec entity | Existing identifier | Where | Status |
|---|---|---|---|
| Agent | None in the UI. Server-side candidates not consumed by the UI: `Organization{organization_id, agent_id, revision, front_role, content_hash, roles[]}` at `GET /v1/theorem/organization`; `OrganizationRole{role_id, purpose, capabilities, lifecycle, model, ...}`; `AcpAgent{agentId, label, available}`; `DelegationRecord.role_id` and `organization_revision` | openapi schemas; nothing in `src/` calls them (inferred from the search) | **Gap.** See section 5 |
| Run | `runId` string: `Actor.agent.runId` (`ids.rs:262-275`), message metadata `theoremRunId` (`operations.ts:133-145`), `DelegationPart.childRunId`/`parentRunId` | wire `Actor.ts`; SDK `DelegationPart.d.ts` | Partial. No agent or configuration revision on a run in the UI's wire; no lifecycle enum (`RunSnapshot.status` is a string); `RunEnding` = `completed | failed | stopped | ended` and `DelegationState` (nine values) are the only enums |
| Work session | No unified type. Fragments: `ResourceRef.project`, terminal `session`, side-chat `conversationId`, `SessionNotice{runId, session}` (client only), server `AcpSession{agentId, sessionId, projectId, workspaceId, threadId, activeRunId}` (unused) | `ids.rs:84-145`; `sessions.ts:12-21` | Reuse the project/workspace scope, as the spec allows. No new type needed for the first release |
| Resource | `ResourceRef`, 12 variants: none, workspace, document, repository, terminal, conversation, project, directory, commit, revision, untitled, delegation | `terminal/crates/workbench-core/src/ids.rs:84-164`; `src/lib/workbench/wire/ResourceRef.ts` | Mostly present. **Missing: an artifact variant.** A document is keyed by path (`ids.rs:90`), so a move changes the reference. `delegation` carries no workspace |
| Artifact revision | `TheoremArtifact.revision` and `patchSequence` (UI only); `Revision::Opaque` is reserved for it (`ids.rs:204-223`); App source `DocumentRevision{position, contentDigest}` (`apps.ts`); reviews carry `{artifactId, artifactRevision}` (`src/lib/theorem/reviews.ts:20`) | as listed | Partial. The workbench's artifact wire types `ArtifactEntry{key}`, `ArtifactRead{key}`, `ArtifactContent{key, text}` carry no revision (`terminal/crates/workbench-core/src/completion.rs:955`). No parent revision or author provenance |
| Runtime instance | Terminal: `program` incarnation plus `streamEpoch` and binding `epoch` (`TerminalOpened.ts`). Host: `ReadAt` and `WorkspaceIdentity.generation` (`ids.rs:244-251`). Artifact: none | as listed | Present for terminals only. **Gap for artifacts** |
| View instance | `PanelInstanceId` (`p{n}`, minted by the core and never reused, `model.rs:801-812`); dock `PanelId` and `GroupId` (`workbench-dock/src/types.rs:7-14`); pane rebinding `Generation` (`ids.rs:225-237`) | as listed | Present in the workbench. `PanelInstanceId` has no generated TS type; it reaches TS only as `AgentOutcome.panel?: string`. Dockview panel ids are string prefixes with no generation. The comment at `ids.rs:37-38` says the dock mints it; the code shows the core does |
| Client | None. Nearest: the terminal attachment name `{load_nonce}.{panelInstanceId}.{binds}.a` (`workbench-process/src/panel.rs:230-245`; `catalog.rs:41-50`), `LayoutSource 'device'`, the per-tab `sessionStorage` key | as listed | **Gap.** API-04 and API-10 need a client identity on requests and effects |

### 3.1 Section 8.2 command classes

| Command class | Existing command | Gap |
|---|---|---|
| List / inspect / subscribe | `workbench.read` (tree, catalog); terminal `list` gated on `canList` (`host.ts:117-122`) | No run list; no subscription for agents |
| Reveal / open beside / expand / restore | Focus actions, `workbench.maximize`, `workbench.open {placement}` | No resource-targeted reveal, no client target |
| Create view / close view | Panel open and close in the core; close detaches for terminals (R29) | Close of a side chat is unwired (2.5) |
| Start assignment / start terminal / run artifact | `terminalOpen` with `operation` (`effect.rs:855`); `code.start` with `theorem`, `claude`, `codex` (`terminal/crates/workbench-core/src/panels.rs:36-52`) | No artifact run command; no operation id on assignment start in this repo |
| Message agent | `ConversationSend.clientMessageId` | Recipient is the conversation, not an agent; no visible per-target draft store beyond the conversation's own (IN-01) |
| Take / release terminal control | None (lease removed) | Agent claim only, no view lease (decision 1) |
| Terminal input / resize | `terminalInput`, `terminalResize` with epoch and attachment | No owner-issued claim |
| Edit / commit artifact | App `saveSource` through the document with a revision guard (`apps.ts`) | Apps only |
| Pause / resume / stop | `theo.stop` emits `ConversationCancel` (`builtin.rs:131-133`); `chat.runs.cancel` | No declared child scope, no list of affected run ids (IN-06) |
| Envelope (API-05, API-07) | `Effect{id, kind, resource, revision?, generation?, payload}` and `Completion{..., outcome: Accepted | Refused | Uncertain | Failed}` (`ARCHITECTURE.md` Section 3); refusal codes `unknown_action | human_only | unavailable | unknown_panel | empty_run | invalid_args` (`agent.rs:17-27`) | Closest match in the repo. Add client identity and an `ambiguous_target` outcome with candidates (API-06) |

## 4. Registries

There are two registries today and the spec forbids a third (spec 9.3, durable-artifacts decision 3):

- **Artifact contribution registry** (TypeScript, a projection of `theorem-surface-contracts`' `artifact.rs`): `ArtifactContribution{id, provider, label, matches, presentations[], locators[], caption, followsTheme}`, presentations by distance with `session` and `cost` (`src/lib/artifacts/contributions.ts:11-74`). Actions, minimum size and lifecycle live in side tables: renderer flags (`artifact-registry.tsx:216-267`), `SOURCES` (`:301-384`), a hard-coded check in `save-as-page.tsx:80-81`, and the dock's `minimumWidth: 400` (`dock.tsx:582`). `readContribution` exists but nothing calls it (`contributions.ts:302-307`).
- **Workbench panel registry** (Rust): `PanelDescriptor{kind, version, title, icon, body, binding, actions[], requires, min_size, default_placement, theme_roles, semantic_role}` and `Presentation{kind, shows, extensions, default}` with "Show as" (`terminal/crates/workbench-core/src/registry.rs:323-401`, `presentation.rs:1-200`). Only editor and Markdown presentations are declared, both for documents (`terminal/src/workbench.rs:92-108`), and a revision-pinned document is excluded (`presentation.rs:44-46`).

Recommended direction for Gate 3: extend the contribution registry with actions, minimum size, attachment mode and lifecycle (spec 9.3), and let the workbench's `Presentation` declare an artifact resource kind that resolves through it. The workbench registry stays the placement and action owner; the contribution registry stays the renderer owner. Neither is duplicated.

## 5. Durable agent definition and profile authority

**Finding: no durable agent profile authority exists in this repository, and none is consumed from the SDK.** Gate 3 cannot assume one.

What exists, by kind:

- Durable server records with an API, none used by the UI: `Organization` (revisioned and hashed roles under one `agent_id`, no name, description, representation or instructions), `AcpAgent` (an external-agent catalogue entry with a label), and the life agent's `{agent_name, user_display_name}` (`src/components/program/life-panel.tsx:49`, `:195-204`).
- Client-side settings: the Theo face is a code constant (`src/lib/face/identity.ts:5-32`) with performances in `localStorage` (`src/lib/face/book.ts:734-908`); model picks are per person, synced to account preferences (`src/lib/theorem/models.ts:238-305`).
- Run-scoped labels: a specialist's name is `DelegationPart.roleLabel`, shown as text and never used as a key; `roleId` exists on the wire and the UI ignores it (`delegations.ts:35`; `src/components/shell/dock.tsx:232-234`; `src/lib/workbench/threads/threads.ts:129`). Terminal execution profiles key on a display title (`src/lib/workbench/terminal/terminal-profile.ts:16-36`) and are not agents (ID-01).
- The page-local session watch (`sessions.ts`) is not an authority, as the spec says.

**Proposed owner:** the Theorem backend's organization service, by extending the existing `Organization` record rather than adding a parallel registry. It already has the properties AG-01 and ID-02 need at the record level: a durable `agent_id`, a `revision` and `content_hash`, and roles with capabilities and model bindings, and `DelegationRecord` already pins runs to `role_id` and `organization_revision`, which is ID-02's "run records retain the profile/config revision under which they started". What it lacks is the profile itself (name, description, representation reference, user-authored characteristics, working preferences, instruction references), a per-agent identity for more than one agent per organization, and copy with lineage. Storage follows DB-01 and DB-02: the definition role in the host's Rusty Red store, separate from the execution journal. This repository's part is a typed client and a profile read, never an owner of the record. The face constant and the `localStorage` book stay presentation; a representation reference in the profile points at them.

**Decided 2026-11-26 (section 7, decision 2): extend `Organization`.** The backend was not read, so whether the record can carry more than one agent per organization is the first thing Gate 3 checks; if it cannot, that is a backend change to the record, not a separate agents resource.

## 6. Top gaps, in the order the gates meet them

1. **No project-level run inventory** (2.1). Backend endpoint needed before OW-02 or any "All work" scope. Gate 1.
2. **Input-control claim removed** (2.4). Conflicts with IN-02, IN-03 and API-05. Gate 1; decision 1 settled it as an agent claim with no lease.
3. **Side-chat cancel on `Host` unmount; closed side chats orphaned** (2.5). UI-only fix. Gate 1.
4. **No client identity and no resource-targeted reveal** (2.3, 3). Gate 2.
5. **Artifacts resolve only from a thread; no runtime owner** (2.6, 2.7). Backend read plus a UI runtime host; tracked by the durable-artifacts plan. Gate 3.
6. **No durable agent profile** (5). Backend. Gate 3, on the extended `Organization` record (decision 2).
7. **Dockview layout unversioned and device-only** (1). Gate 2.
8. **Acceptance ID collision.** The workbench already uses `AC-01` to `AC-62` and `R01` to `R48`. The companion's cases are recorded as `UAE-AC-01` to `UAE-AC-24`; the companion's own requirement IDs (UX-, CP-, DR-, WS-, IN-, ID-, OW-, ST-, EV-, RC-, API-, AR-, AG-, DB-, PT-, UI-) do not collide and are kept.

Smaller source inconsistencies found on the way, left for the owning gate: `session.ts:1161-1165` says the host has no list or adopt operation, which `host.ts:117-122` and `adapter.ts:572-650` contradict; `ids.rs:37-38` says the dock mints `PanelInstanceId`, which `model.rs:801-812` contradicts; test fixtures still use the removed `role: 'controller'` (`src/lib/workbench/terminal/fixtures/herdr-wire.ts:48-51`).

## 7. Decisions (settled 2026-11-26 by the owner)

The question each decision answered is kept so later readers see what was weighed.

1. **Terminal control: no lease.** The question was whether to restore the controller lease the workbench removed on 2026-11-16, or amend the companion. The owner chose no lease because leases have caused too many problems. R28 stands; the companion's IN-02 and IN-03 are amended (spec Section 4, the decision paragraph after IN-03) so that control is arbitrated between the person and agents, with an owner-issued agent claim and no timed expiry. `UAE-AC-07` is restated to match.
2. **Agent profile owner: extend `Organization`.** The alternative was a separate agents resource in the backend. Gate 3 first confirms the record can hold more than one agent per organization.
3. **Acceptance IDs: keep the `UAE-` prefix.** The alternative was renumbering as `AC-63` onward.

## 7a. Gate 1 status (2026-11-26)

| Gap | What Gate 1 built | Still open |
| --- | --- | --- |
| 2.4 input control | `workbench-process/src/control.rs`: one agent claim per terminal (`code.claim`, `code.release`), granted to the run that `code.start`s it; the person's key or paste stops agent input until `shell.hand_back` (human only); a rebind fences old claims by epoch; a claim ends when its run leaves the page's working runs. No lease, no timed expiry (decision 1). Agent actions that name no panel are refused as `AmbiguousTarget` when more than one panel fits, and Create, Start and Destroy honour `on`. | Only one browser client is modelled: claims live in the page, not with the terminal host, so a second client does not see them. Host-side claims need the terminal host. |
| 2.5 side-chat lifetime | Close, a project switch and a `Hosts` unmount detach (stop reading, never cancel). Only the side chat's own Stop cancels. A closed side chat with a stored thread is kept in session storage and listed as detached; the picker reopens it on its own thread (`SideChatOpen.reopen`), resuming a live run through history. | The record is per browser tab session. A thread-level "side chat of" mark in Theorem would let any client list them. |
| 2.1 run inventory | `src/lib/workbench/activity/`: a read model with per-resource ordering, dedupe by source, resource, epoch and seq, gap handling that waits for a snapshot, stale observation, and view generations against late results; an inventory from the organization read, terminal listings, side chats and delegations that always states its gaps. | Theorem has no project-wide run list (backend). Nothing mounts the activity view yet; Gate 2's drawer is its first surface. |

## 7b. Gate 2 status (2026-11-26)

| Gap | What Gate 2 built | Still open |
| --- | --- | --- |
| 2.3 reveal and surfaces | `src/components/activity/activity-view.tsx`: one arrangement shown as a compact preview above the composer, a bottom or right drawer, and an expanded full view, opened from the command palette (Agent activity). Open work navigates to an existing thread or shows the workspace; it never launches. The view sits inside the sheet frame, ends above the measured composer, goes inert with the sheet, and returns focus to its opener on close. | The compact entry is TSX, not the spec's Ratatui component. Expand shows the view's own full layout, not the Rust workbench with the same selection. No agent-initiated reveal, pinning or comparison split yet. |
| 2.1 run inventory, mounted | `use-activity.ts` reads the organization always and, while the view is open, the workspace's own terminal listing and side-chat record, lent through `sources.ts` while the workbench is mounted. `arrangement.ts` keeps insertion order, saved manual order and removals per project and scope, leaves finished work in place marked as no longer listed, and never moves the selection on an owner event. | Delegated runs are not listed (they are read per run). Without the workbench mounted, terminals and side chats are absent, and the view says so. |

## 7c. Gate 3 status (2026-11-26)

| Gap | What Gate 3 built | Still open |
| --- | --- | --- |
| 5 profile authority | Theorem (Theoremrs/Theorem#1176): `OrganizationDefinition` gains an optional `profile` (name, representation, description, characteristics, working preferences, instruction references), validated and bounded, saved through `PUT /v1/theorem/organization/profile` with an expected revision and a 409 on a stale save. Changing it bumps the organization revision and leaves roles and models alone, so running work keeps the version it started with (AG-04). Here: `src/lib/theorem/agent-profile.ts` reads and saves it, `agent-profile-dialog.tsx` edits it (command palette, and the agent's name in the activity drawer). | Closed in Gate 4 (section 7e): further agents, copies with lineage, and runs that read working preferences. |
| 2.6 artifact view state | `artifact-view.ts` records each panel's view as separate choices: follow the newest, the revision shown when not following, and keep open across chats. A chosen revision stays fixed while newer ones arrive, with a quiet "Newer version" action. | One view per artifact (the panel id is the artifact id); two views of the same artifact side by side are not possible. |
| 2.6 reopen after changing chats | A kept panel survives a chat change and a saved layout, records its origin conversation on the panel, and reads revisions from it (`readArtifactVersions`). A live App there refers to its answer and goes to that chat. | Superseded by the runtime host (section 2.7): a kept panel now attaches to the App's runtime, which asks nothing of the conversation on screen when it is not its own. |

## 7d. Gates 4 and 5: what they waited on (2026-11-26)

Recorded before the work started. The owner settled the open choice: an organization may hold several agents when its own setting allows it. Section 7e is what was built.

| Gate | Needed |
| --- | --- |
| 4 template export | A package format and an export route on the organization. |
| 4 import as a copy | A second agent identity to mint (PT-03). |
| 4 selected memory | Memory scoping per agent (DB-04), and an export that names payloads as dependencies (PT-02). |
| 4 host-supplied store and standalone embedded Rusty Red | Provider resolution in the DB-03 order, with a failed explicit binding kept and shown. |
| 5 second knowledge provider and evaluation forks | A materially different provider declaring its capabilities (DB-05), and isolated candidate forks from one snapshot (11.3). |
| 5 advanced arrangements | Two views of one artifact, remote handoff, cross-window presentation. |

## 7e. Gates 4 and 5 status (2026-11-26)

Backend: Theoremrs/Theorem, branch `claude/unified-agent-portability`, stacked on #1176. UI: this branch.

| Gap | What was built | Still open |
| --- | --- | --- |
| Several agents | `OrganizationSettings.multiple_agents` (off by default). With it on, `OrganizationDefinition.agents` holds further agents, each with its own profile, knowledge binding and lineage; the existing fields stay the primary agent. Roles, tools, models and policy stay the organization's. Turning the setting off with further agents present is refused. A send may name `agent`; the turn is seated on that agent's profile and memory, and an unknown agent is refused. Here: the Agents dialog (command palette) lists, adds, edits and removes agents, and "Talk to" makes the composer send as one; the identity chip then names it. | Agents share the organization's roles; per-agent roles are not modelled. |
| Working preferences | A seated turn's front role context carries the agent's profile layer: name, description, characteristics and working preferences, marked as manner only, never authority. | Instruction references are saved but not resolved into the prompt. |
| Memory scope (DB-04) | The `agent_scope` metadata key carries a memory's agent; unscoped memories belong to the primary. Writes, lists, recall in the personal context and the context bridge, and export filter by scope. | Section 14 records the later native tool and code-mode scope wiring. |
| Knowledge binding (DB-03) | Each agent binds a provider: explicit, else the host-supplied one (`THEOREM_HOST_KNOWLEDGE_PROVIDER`), else `rustyred.embedded`. A failed explicit binding is kept, shown in the dialog, and refuses that agent's turns (`chat_agent_knowledge_unavailable`) rather than falling back. | Only shipped providers resolve; a host provider is named by configuration, not registered at run time. |
| Template and selected memory (PT-01 to PT-04) | `theorem.agent-package`: a content hash, the mode, the agent's identity, profile and lineage, role and model requirements, knowledge binding, and dependencies. Selected memories carry their links as optional dependencies. An import check reports what the host is missing; an import is always a copy with a new id and the source in its lineage, and is rolled back if its memories cannot be written. A tampered or foreign package is refused. Here: export downloads a template or ticked memories; import reads a file, shows the check, then imports. | Checkpoint packages are refused. A model the host cannot route is reported and does not block. |
| Second provider and evaluation (DB-05, 11.3) | `theorem.lexical` beside `rustyred.embedded`, each declaring its retrieval features. An evaluation copies the agent's memories into one fixed snapshot, runs each candidate in its own store, and reports recall, time, the snapshot hash and differences, with the source memory and organization revision checked unchanged. Here: "Try another knowledge provider" compares and shows the result. | An evaluation is storage only; it does not adopt the winner. |
| Advanced arrangements | The runtime host (section 2.7): a live App can be shown in its answer, a dock panel or the expanded view without starting again, with one interactive view and passive others, and a separate copy with lineage. | Two dock panels of one artifact are still not possible (the panel id is the artifact id). Remote handoff and cross-window presentation are not built; a runtime lives in one page. |

## 8. Overlap note

A separate local working session titled "Extensible connected workspace spec" may cover some of the same ground. It was not readable from here; compare before Gate 1 starts.

## 9. Continuation record, 2026-11-27

The inspected UI heads were #178, #179, #182 and #183. #176 is in main and #180 was integrated into #179's branch. The UI continuation starts from #183 at `096cf8da`. The backend continuation starts from #1178 at `6e794f929` and incorporates main through `62e887c265`.

| Work | Evidence |
| --- | --- |
| Open work targets the registered terminal or side chat | The terminal is resolved in the current host list and attaches by session ID. Side chats use the conversation owner's ID and ask that owner to reattach the stored thread when detached. Both open or focus the existing Rust workbench presentation. The Rust suite passed 277 tests, including one attach per terminal, one reopen per stored side chat, and no new launch or send. React tests exercise duplicate labels and a delayed reveal losing to a newer request. |
| Terminal host build and behavior | The locked host build required regenerating one missing dependency edge. On `ab95d95b48`, `two_views_of_one_terminal_both_type_and_resize_with_no_refusal` passed against the HTTP host with a real native PTY. This establishes the multiple-human-view behavior the agent-claim implementation must preserve. |
| Composer and visual evidence | The RTL/CJK reading and editor tracks align while retaining the wider composer shell. Chromium reflow and touch/rhythm checks passed. The response-style conflict assertion now checks the explanation independently of the random request UUID. Composer CI captures the four existing activity stories and runs the App continuity story in Chromium and Firefox. |
| App runtime transfer | The `agent-artifact-runtime` fixture executes one real sandboxed iframe. The startup token, runtime ID and incremented counter persisted through attach, expansion, source inspection, restore and closing/reopening every view in Chromium 156 and Firefox 157. [UAE-AC-14](../acceptance-cases.json) records the fixture evidence and the remaining Dockview integration check. |
| External checks | Backend `c36bbb02b1` provisions the exact PDFium binary the locked reader expects and verifies the archive digest. Workflow lint and archive extraction passed. The Cloudflare log for `137fe225-e06f-457c-8723-17a3ad552be6` shows the preview trigger ran `npx wrangler preview` without a build-generated configuration. The source already emits a `previews` block when the Cloudflare build runs. The Workers Builds trigger still needs to run that build and pass its generated config to the preview command. |

The first full Composer unit run exposed two citation tests that matched links outside their source entry. Both now scope the check to the rendered entry, and the full suite passed all 1,279 tests. Chromium interaction, continuity, runtime, composition, reflow and touch/rhythm checks passed. Hosted checks have not run on these local continuation branches. The acceptance ledger still records all 24 cases as `not_run` for their full required scenarios.

The remaining release work starts at the owners. Move the page-local agent claim into the terminal registry's serialized input path and fence agent writes there by the binding epoch and acknowledged grant. The run owner must release that grant on terminal outcome, including when nobody is watching. Feed the mounted activity projection from authoritative project runs, delegation and terminal events before promoting the drawer's selected pane to an operational surface. The compact Ratatui component, conversation-bound recipients and drafts, memory admission before ranking and traversal, and durable artifact view identity remain open. The App retention policy and concurrent copy persistence also need their own acceptance evidence.


## 10. Host terminal claims and project run inventory, 2026-11-27

The PTY registry issues the agent grant for the exact terminal and binding
epoch. The workbench keeps the acknowledged grant as a receipt. Agent writes
carry that receipt and the original input ID to the host. The human views
retain independent input and resize. A human key or paste revokes the agent
grant until hand-back. The product relay ties requests to a durable run and
the authenticated conversation project. The run owner sends settlement without
a mounted browser, and a competing claim checks durable status if settlement
delivery was missed.

Activity reads the project run inventory independently of the active thread
and the mounted workbench. A specialist inherits its parent conversation's
access and project. The signed-in owner can also see their headless runs
recorded against a product project. The cursor names an authorized row and
the response declares scope and completeness. The current workspace's terminal
owner is queried observationally, including when only a tab elsewhere has it
open. Side-chat view state comes from the mounted conversation port.

The host HTTP suite passed all four tests on the host claim change, including
a real PTY, two human views, explicit release, stale-claim refusals and
settlement without killing the shell. The host also passed 18 terminal unit
tests. The core and process suites passed 575 tests on the pinned Rust
toolchain. The focused frontend suite passed 303 tests, and TypeScript,
WebAssembly and generated wire checks passed. Chromium showed a project lead, its specialist
and an external terminal from fixture owner responses. Both tested mutations
of the current-run deduplication predicate were caught. Selection showed the
human takeover state. These tests exercised the boundaries individually.
The checked-in ledger retains the full-case live criteria for UAE-AC-02,
UAE-AC-06 and UAE-AC-07. The frontend still labels the scope of terminal and
side-chat observations in All work.


The authenticated server inventory test covers the authorized cursor, a lead
and its specialist, earlier attempts, private-run exclusion and the exact
terminal workspace. Its executable build was stopped as the shared Cargo
volume reached 9.8 GiB free. Another checkout held the pool lock while the
volume fell to 7.2 GiB free, so the queued test-target compile check was also
stopped. An earlier server package check passed before the final changes.
The wider UI run reported 14 failures and one error outside the focused
activity, adapter and terminal suites. The combined signed-in acceptance
scenarios remain pending.

The `agent-activity-inventory` story feeds the same project inventory and
terminal observation hooks used by the product. Its fixture shows a current
lead, the lead's specialist, an earlier completed run and a terminal under
human control. It provides a UI preview while the signed-in checks run.

The Linux Sprite `theorem-ide-host-build` ran all four
`theorem-ide-host` HTTP integration tests from backend commit
`1d7e9dfed3` with Rust 1.100.0. All four passed, including the real PTY
claim and settlement test and the independent two-view input and resize
test.

## 11. Ratatui Activity surfaces, 2026-11-27

The existing terminal renderer and WASM loader under `src/components/terminal`
remain the presentation path. The drawer uses the existing workbench to show a
selected shell or side chat. It reveals a terminal by workspace and session ID.
The workbench mounts once, moves into the drawer, and returns to its previous
placement on close. It waits for the owner to resolve the work before showing
the pane. Regular threads and runs use the established Ratatui transcript with
authorized history and no prompt. Open work navigates to the existing thread.

The compact list draws its observed rows through the terminal crate's shared
Ratzilla screen. Its browser buttons provide the semantic actions. The preview
consumes inventory observations and never attaches to a session or takes input
control. The fixture drawer replays recorded shell output in the same renderer.

The WASM build and TypeScript check passed. The 87 focused Bun tests passed,
including moving the mounted workspace between the drawer and dock, waiting for
the host to resolve the exact terminal, and preserving Escape inside work
content. Chromium showed the shell through expand and restore, the compact
Ratatui rows, and the specialist's own transcript. These browser checks used
fixture data.

## 12. The full Activity drawer is a terminal surface, 2026-11-27

The existing Ratatui/Ratzilla terminal now draws the Activity header and scope
controls, work index, selected work title and actions, and visibility footer.
The same renderer draws the compact Activity disclosure. Rust chooses the
layout, scrolls the index, and returns the selected work rectangle and named
control bounds. The browser positions accessible controls at those bounds and
mounts the already-owned workspace or read-only transcript into the selected
rectangle. The native grid also displays inventory scope, unavailable work,
and the selected owner's loading state.

The focused TypeScript check, WASM build, and all 87 focused Bun tests passed.
Chromium exercised the complete grid, visibility disclosure, shell mount
through expand and restore, thread transcript, and compact rows with fixture
inventory and terminal observations. The Linux PTY host suite result from
section 10 still applies. The combined signed-in inventory and claim relay
checks remain open. The Sprite backend build initially failed on Rust 2024
syntax in an edition 2021 crate. Backend commit `c6484e3a50` corrects the
syntax. The retry on `theorem-ide-host-build` stalled in the Sprite's ext4
filesystem before producing the authenticated test or server executable.

## 13. Fresh Sprite acceptance run, 2026-11-28

The isolated `theorem-activity-acceptance-20261128` Sprite staged backend
`c6484e3a50` and UI `4deb9eba` from verified archives. Rust 1.100.0 built the
PTY host on Linux and all four `environment_http` tests passed. Chromium
156.0.8078.4 launched successfully. Herdr 0.1.17 and PDFium 7897 matched
their pinned checksums.

The long-running build made substantially more progress with a foreground
Sprite session attached. The build retry included the ALSA development files
required by the product server's audio dependency. This run uses the product
server, UI, and Herdr host with a test OpenID issuer and scripted model.

The server library compiled. Linking the executable stalled in kernel
filesystem reads on the Sprite. After 85 minutes the primary linker had read
15.5 GB and written no executable. LLD, using the same Rust objects, reached
the same filesystem wait. Its termination signal remained pending in the
kernel. The primary link and signed-in runner were preserved under
`/home/sprite/activity-acceptance` on the Sprite. The signed-in inventory and
claim relay scenarios did not run. The authenticated server library tests
also remain pending.


## 14. Conversation recipients and memory scope, 2026-11-28

The main composer has a visible recipient from its conversation binding.
The organization roster opens for inspection without moving the recipient.
Only **Message agent** changes the binding. The previous target keeps its
text, quote, completed attachments and context references. A refused replay
returns its text to the original recipient. Undelivered run input can only
become a new turn under its original recipient. A local thread keeps its binding
when the conversation owner assigns the durable ID.

The Ratatui conversation pane draws its own address and stores inactive
drafts against the host's conversation and recipient key. Its send carries
that key. The conversation owner refuses a stale key before submitting
words or attachments. Side chats address the primary agent on their own
runtime. The signed-in UI and Ratatui workbench share the recipient authority.

The pinned organization seat now reaches native memory tools, context recall
and code mode. Records are admitted before ranking or graph traversal.
Writes use the seat, guard explicit IDs and tag derived document records.
The scoped native pipeline withholds tenant-only retrieval lanes and checks
scope on deferred tool results. The existing provider binding still governs
which knowledge provider answers.

The mounted UI test sent one addressed message with the expected agent ID,
with separate drafts in two conversations. The Ratatui render test showed
the named recipient and restored its actual text after a switch. The
workbench-port test refused a stale recipient. The focused Bun suites passed
259 tests, all 278 Ratatui tests passed, TypeScript passed, and wire types
regenerated successfully. The 22 native memory pipeline tests passed,
including addressed writes, exact opens, and a cross-agent write refusal.
The 16 focused Rust owner tests passed, covering cross-agent edges, write
collisions, scoped document projections, and archive and generated ID
isolation. The rebuilt WebAssembly rendered the recipient in the Ratatui
composer browser fixture.

The recorded browser and provider scenarios for UAE-AC-05 and UAE-AC-22
remain open. They require a signed-in stack with concurrent runs, recipient
and focus observation during background output, and an injected provider
failure. The Sprite link stall described above still blocks that stack run.

### Local authenticated backend verification

The local executable test passed on backend `653deafcea`.

```sh
cargo test --locked --manifest-path rustyredcore_THG/Cargo.toml -p rustyred-thg-server --lib project_inventory_uses_durable_runs_and_conversation_ownership_without_a_mount
```

The authenticated Axum fixture returned the owned lead, delegated child,
and earlier run with a working page cursor and no private run or private
child. The terminal authorization helper admitted the owned run for the
project workspace and refused a different workspace and the private child.
The same binary also passed the native graph read isolation, native memory
admission, and settlement relay operation tests. The signed-in browser check
still needs the local product stack on the Sprite with the actual PTY relay.


## 15. Fixed artifact revisions, 2026-11-28

The artifact panel previously clamped a missing revision index to the first
available entry, so a fixed view opened the wrong revision. It now shows an
unavailable state, retains the pin, and switches to the current revision when
the person chooses **Show current revision**. The regression reproduced the
wrong rendered artifact, then passed alongside the focused view and runtime
checks. This addresses the missing-revision behavior for UAE-AC-15. Its full
browser scenario remains open.

Saved HTML App revisions now show source before an explicit **Run this
revision** action. The action starts an isolated, read-only preview of the
pinned source. Existing posters remain available to historical previews
without running their source. Tests verify that opening history leaves the
current App's one live runtime intact and starts the saved App only when
asked. This covers the HTML App viewer behavior in AR-06.

Revision navigation now selects an exact committed revision, including the
newest entry. **Follow current work** is an explicit action. The viewer can
compare two revisions whose source it has, using the existing text diff.
Both sides keep their selected revision IDs if another revision arrives.
The comparison reads saved source and does not open an execution surface.
Reference-only revisions without available source do not get a comparison
option. The mounted regression steps to the newest revision, compares it to
an earlier one, simulates a new commit, and then explicitly follows it.
The focused artifact suite passed 28 cases. Chromium 156 kept the same
iframe, startup token, and counter state through fixing and following the
revision, expanding, restoring, and reopening the fixture App.

## 16. Independent artifact panels, 2026-11-28

An artifact can now have multiple dock panels. Opening an exact revision or
current work focuses a suitable existing panel when available. If the
existing panel stays fixed, stays open across chats, or belongs to another
conversation, the second opening creates a separate view. **Open beside**
creates an independent panel with the same starting revision. Dockview
preserves its view ID and the artifact's resource ID on restore. A revision
change, follow action, or close operates on the selected panel only.
Fixing the latest HTML App revision shows that revision's saved source and
leaves its live runtime mounted.

A second live App panel attaches to the existing runtime as a passive view.
In the Chromium and Firefox fixtures, moving the interactive attachment to
that panel and closing it preserved the same iframe, startup token, and
counter. The fixture uses the product runtime host and artifact panel with
controlled placement. The signed-in Dockview layout and cross-window
transfer remain open acceptance work. The focused viewer, runtime host, and
responsive Dockview suites passed 46 tests.

## 17. Terminal readability across the workspace, 2026-11-28

The continuation merged Theorem-UI main `4d56356b` at `d04c99a8`.
`WorkbenchSurface` and the compact, bottom and right Activity mounts now
consume the same terminal type recipe, font probe and palette loader as
`TerminalScreen`. The CSS rule reaches both Ratzilla's measurement probe and
its rendered rows. Workbench pointer geometry and PTY resize requests now
derive from the Ratzilla frame instead of an additional host-size observer.
Theo continues to render its conversation through the shared Rust `Session`.

Chromium 156 captured the standalone `terminal-reading` story, the full
`workbench-terminal-readability` story, the expanded compact Activity
preview, and both placements of `agent-activity-readability`. The transcript
views replayed the parser fixture from terminal-readability-v2. With Vitesse
dark and Paper Mono at 100% code scale, the grid advances were 7.5625 px
wide and 17.5 px high, with 12.5 px type, weight 450, bold 600, and kerning
and ligatures off. The standalone image differed from the approved
`c1a0e4b26` reference by 326 of 2,304,000 pixels at the original Pixelmatch
threshold of 0.2. The differences were confined to code tokens inside the
diff block. The transcript canvas was `#121212`.

At 125% code scale, the mounted grids remeasured to 9.453125 × 21.875 px.
Pointer clicks changed the Activity placement at both scales and a
double-click on the painted workbench chooser attached the intended
fixture terminal. The fixture host received one resize after the scale
change, from a 43 × 48 screen to 34 × 38, matching the rendered viewport.
A live switch to Menlo remeasured the standalone terminal, workbench and
both grids inside the Activity drawer with the same new cell advance.
The PTY observations cover the workbench request sent to the fixture owner.
The signed-in external host scenarios keep their existing acceptance status.

TypeScript, the rebuilt WebAssembly, 298 focused Bun tests and 278 native
terminal tests passed. The Chromium runtime fixture also passed the
artifact-pane continuity checks after the merge.

## 18. Signed-in workspace and host checks, 2026-11-28

The local stack ran Theorem backend `653deafcea`, the matching IDE host,
Herdr Core 0.1.17, and Theorem-UI `d634c66c`. The UI used its product
OpenID sign-in, and a local streaming model sent synthetic responses
through the product model path. The non-streaming model path refused its
response before publication in the first attempt. Its request worker sets
the step's stop flag on successful receipt and the publication check reads
the same flag.

Two Chromium contexts shared one signed-in credential. The project inventory
returned two active runs and one completed run with the workbench closed.
Paging at one row preserved that membership. A different project's run
stayed outside the result, and an anonymous request returned 401. The signed-in
Activity drawer showed the completed run before Theo mounted. A separately
issued OpenID credential for the same test account could not read the first
credential's conversation-owned runs.

The live Herdr host accepted a claim for the active run's exact session and
refused a cross-project claim. Attaching to a second terminal with the same
display label did not redirect the command. Input for its deleted ID returned
404. A second run could not take the held claim. Human input stopped agent
input, explicit hand-back allowed a new claim, and the old grant stayed
fenced. The product API refused a client settlement request. Cancelling the
owning run released its claim while the workbench was closed, and the other
run then acquired it.

In the two-browser check, the second view clicked into the duplicate shell
while the host delivered the agent's command to the first. The painted
marker and both owner transcripts confirmed exact routing. The second view
then opened the first shell, selected the marker in the painted terminal,
and copied it to the browser clipboard while the claim stayed active.
Both views typed into the same process. Closing and disconnecting the
second view preserved the process and epoch, and the first view confirmed
hand-back, grant replacement and release on cancellation. The acceptance
ledger records UAE-AC-06 and UAE-AC-07 as passed in this environment.

The live drawer exposed a Ratatui panic when the tab strip occupied the
final row and left a running process with a zero-row body. The process pane
now omits its End process control when there is no header area. The regression
reproduced the out-of-bounds write before the fix and confirmed the same
process output and control return as space is restored. All 137 process-pane
tests passed and the WebAssembly build completed. The in-app browser kept the
same workbench mount and Herdr epoch visible after resizing the bottom drawer
through a zero-height terminal body and restoring it.

Chromium 156 captured the full Theo workbench, compact Activity, and the
bottom and right drawers inside the signed-in conversation. Vitesse dark and
Paper Mono at 100% code scale matched the approved terminal's 12.5 px type
at weight 450, 7.5625 × 17.5 px cell geometry, and settings for kerning,
ligatures, and stylistic sets. Pointer clicks on the painted shell accepted
keyboard input in both drawers. The bottom drawer's 65 × 16 resize request
and right drawer's 51 × 13 request matched the visible terminal geometry
and `stty size` in the live Herdr process. Both placements, expansion, and
restore retained the same workbench mount, terminal session, and binding
epoch.

## 19. Fresh sign-in and compact Activity, 2026-11-28

Two separate OpenID sign-ins resolved to the same verified account and
different credential keys. Before the backend fix the second credential
lost the previous credential's project inventory. The upgraded server
loaded the same persisted graph and returned the completed run after a
fresh sign-in. The signed-in project Activity view opened the correct
history and rendered the saved response. A separate signed-in account
could read neither the run nor its history and did not see the inventory
row. The new session rejected a CSRF token from the earlier session with
403. This covers read recovery from a matching saved turn admission. The
run and terminal mutation checks retain their credential scope.

In Chromium, a compact Activity row for a live native conversation opened
its drawer using double-click, Enter on Open work, and a touch-equivalent
tap. Expansion and restore kept the selected conversation. The underlying
page and the owner-reported run ID were unchanged. No browser request
launched work or sent another message. The compact button and double-click
now share the same drawer action. This passes UAE-AC-03.

Revealing an active Herdr terminal from Activity with Theo initially
closed now keeps the requested terminal focused through the first paint.
The normal startup path still opens the standard tabs. The signed-in
browser showed the exact existing terminal after opening it from the
drawer.

Compact Activity also listed the active Herdr session before any
workbench mounted. It queries the same owner at a lower cadence while
the drawer is closed. No attach, launch or resize was requested until
an explicit open.

Closing a bound side-chat tab now tells the conversation owner to detach
when the workbench has no other view of that conversation. Before the
fix, the owner still considered it open and the chooser offered Join.
The signed-in browser used the close control, verified the server run
remained active without a cancel request, and reopened the original
thread through Reopen without sending another turn. Explicit Stop
displayed its pending state while the owner request was held. The
workspace then received one receipt naming the original run, whose
durable state became cancelled. A second side chat saved new output
after its view detached and showed it on reopen. A live Herdr process
also produced output after its drawer closed. The reopened pane painted
it under the same terminal ID and binding epoch. The child cancellation scope
and affected IDs remain required for UAE-AC-04.

## 20. Live terminal observation

The signed-in browser's workspace live request was interrupted while
the Herdr process and the terminal owner's read endpoints kept working.
Activity marked its listing as reconnecting. The same terminal binding
produced output during the fault, and the drawer recovered that output
after reconnecting. On a second fault, the host stopped listing the
test terminal. The drawer now keeps the already-revealed pane selected,
so it can report the terminal's loss without inventing an exit status
or attaching a replacement. This passes UAE-AC-11.

In the isolated live IDE-host restart, the first build detached the
selected terminal as though the workspace had changed. Reattach was then
fenced by an old detach that raced the new binding. A same-account,
same-workspace Herdr pane now reattaches by its exact saved session ID
after an environment epoch change. It drops its old input claim and
waits for the owner to admit the new binding. The browser showed the
next epoch and a new shell command returned the original PID and a
variable set before the restart. A separate browser refresh recovered
the same session at the same epoch and accepted a command in the
original process. An explicit reveal or pane click now returns the
keyboard from the tool picker, while automatic startup focus changes
preserve a picker the person opened. The replacement assertion and
other providers remain open in UAE-AC-12.

The two-browser host claim checks also passed on the updated stack.
Exact input routing, clipboard selection, human takeover, hand-back,
and claim release on cancellation were verified again with disposable
Herdr sessions and signed-in native runs.

## 21. Live agent profile revision

The signed-in Chromium workbench exposed a stacking conflict. An already
visible terminal drawer intercepted the Activity profile control at the same
layer. Activity now opens above that drawer using its existing overlay.

The profile dialog saved a new name, characteristics and working preference
while an admitted conversation run was at the test model. The durable
organization kept the same agent ID and role bindings. The active run's
actor and admission scope remained identical. After restarting Chromium,
the dialog read back the saved profile and a new run completed with the
same actor and the new organization revision and hash. UAE-AC-21 passed on
the signed-in local candidate using the native owners and a scripted model.

## 22. Three owners in one Activity view

Signed-in Chromium sent a turn through a native workbench side chat. The
scripted model recorded an intent and delegated one child through the native
organization owner. Activity read the active parent and child from the durable
project inventory. An independent Herdr PTY ran under the real workspace host.
The expanded Ratatui Activity showed both native runs as working and the Herdr
row as running by its own report. The generic thread row seen before Activity
learned it was a side chat stayed in the arrangement as unlisted. UAE-AC-02
passed for simultaneous visibility and source attribution.

## 23. Live knowledge provider evaluation

The signed-in native memory owner stored a test decision. Embedded and lexical
candidates both retrieved it from the same hashed snapshot. Reversing candidate
order preserved the hash and the reported provider and retrieval differences.
Each candidate learned one probe in its own copy. The source memory listing
and organization record read back unchanged. The Agents dialog showed both
candidate results for the same snapshot. UAE-AC-24 passed.

## 24. Live agent package round trips

Signed-in Chromium downloaded and imported a template and a selected-memory
package without workspace geometry. The receiving host reported the optional
linked memory and refused a missing required role and an incomplete package
whose package hash was valid. Both imports minted separate agent IDs with
the source and package hash in their lineage. The imported memories stayed
in their respective copies and the source listing was unchanged.

The exported optional dependency omitted the content hash for a linked
memory readable in the source scope. UAE-AC-23 remains open on the external
payload identity requirement.

## 25. Explicit knowledge provider failure

The signed-in conversation owner held two primary-agent runs while a second
agent's configured lexical provider failed its required vector capability.
Scoped retrieval found a test decision for the primary agent only, and the
second agent retained its imported memory separately. A send to the failed
agent was refused before a third run appeared. Its memory and explicit binding
read back intact, and the Agents dialog displayed the missing capability.
UAE-AC-22 passed for an explicitly incompatible provider configuration.

## 26. Scoped Stop with a live delegated child

The signed-in workbench reproduced a 400 refusal of the explicit Stop scope
on the prior build. It now sends `run_and_delegated_children`. The native
owner records the targeted run IDs in the durable cancellation event.
Delegation admission and Stop compete for the same parent journal position.
A child that has yet to start can settle without calling its model.

On the rebuilt candidate, the workbench stopped a side chat while its child
was at the scripted provider and an unrelated run was active. The receipt
named exactly the two target runs and replayed unchanged for the same key.
Their journals reported cancelled and the unrelated run remained active.
The singleton signed-in request also passed. With the earlier live detach
and reopen checks, this completes UAE-AC-04.

The rebuilt stack also preserved a completed run and its transcript after a
fresh OpenID sign-in to the same account. The two-browser Herdr rerun confirmed
exact terminal input routing, selection and copy, human takeover, hand-back,
and host claim release after Stop. It kept the same terminal process alive.

On the native build, five focused Rust checks passed, including the active
delegation, the fresh credential, and Stop during an active provider call
or a keepalive-only stream. The separate late research usage check failed
before its second provider request and before its Stop command. Two test
binaries built before the change reproduced that same failure.
