# Theorem Application SDK

**Specification:** SPEC-THEOREM-APPLICATION-SDK-0.1  
**Revision:** 0.2 — Nushell integration first; the document identifier and filename remain stable.  
**Date:** November 29, 2026  
**Status:** Proposed implementation specification; source-informed, not an implementation or compatibility certification.  
**Companions:** [IDE](SPEC-THEOREM-IDE-0.1.md) · [Simulation Studio](SPEC-THEOREM-SIMULATION-STUDIO-0.1.md) · [Delivery guide](README.md)

## 1. Purpose and product decision

Theorem shall provide an application SDK through which people and agents can create, inspect, operate, revise, and retain applications. An application can present a terminal interface, a web interface, or both, while using the same authoritative resources and operations. Nushell is the first integration: a first-party shell profile and structured command bridge that make the existing platform useful immediately in the terminal workspace. The IDE and Simulation Studio are the first substantial graphical terminal applications of the same contract.

This SDK extends the existing Theorem SDK, Apps lifecycle, capability registry, artifact runtime, and Rust workbench. It does not establish a parallel application catalog, execution journal, permission model, document store, or agent runtime. Proposed names in this document describe logical interfaces; implementation must map them onto current canonical types and generate bindings from those owners.

The terminal is a useful place to build and use applications in its own right. A user should be able to open a project, modify its source, inspect a graph, run an experiment, review a result, and save the application as something they and their agents can use again. The main theorem.rs surface and terminal surface remain connected through resources, capabilities, and context references.

### Required product proof

A user asks an agent to build a small parameterized application. The agent creates editable source and declared operations in an authorized workspace. The user opens the application in the browser terminal workspace, changes a parameter, inspects the source in the IDE, and watches a bounded run. The agent reads the same resulting state through a typed operation, evaluates an explicit criterion, and revises the application. The saved version can reopen in another compatible host with its source, state bindings, and requirements intact. Closing its view does not terminate a backend-owned run.

An application need not implement every possible frontend. Portability means explicit requirements, reusable models, preserved identities, and compatible adapters; it does not mean translating arbitrary React or native UI code into Ratatui.

### Revision 0.2 decision

Deliver the Nushell shell profile and a narrow structured Theorem bridge before the broader IDE and Studio interface work. Follow with one saved Nu application and one bounded owner-backed operation. A separately qualified Nushell Code Mode profile can reuse that bridge. This changes delivery order and adds an authoring route; it preserves the browser Ratzilla requirement, existing owner boundaries, and ongoing presence redesign.

## 2. Governing constraints

The approved full terminal workspace has a left rail and tightly divided working surfaces. It has no global composer, workspace heading, application tab strip above the terminals, or avatar roster. Terminal prompts receive text directly. Local IDE controls and document tabs may appear inside an IDE surface when they serve that application; they do not create a second global shell. The approved [Paper workspace](https://app.paper.design/file/01M8K43SST47ADEKBR68QF25FT/p-2-1) is the visual reference.

Theorem's existing appearance system supplies colors, highlighting, typography, and motion preferences. All supported appearance choices remain user-editable. Reference-library palettes are never the product theme authority.

The agent-presence redesign is already underway. This SDK must supply useful interaction information to that system, preserve its open-ended behavior/form authoring, and integrate its existing session and surface contracts. It must not create another presence runtime or a fixed list of facial expressions. Theo is the expressive face; Kit is the fox. A presence belongs to an agent/session, not to each pane that happens to show that agent.

Agent activity must be intelligible without constant decisions. Status, intent, results, and genuine authorization requests remain local to the relevant work. No new global attention queue or mandatory Needs You workflow is introduced.

## 3. Existing owners and integration boundaries

The following reuse map is based on source inspection and the current master specification. A source contract establishes an integration seam; it does not prove that a deployment exposes it or that a proposed adapter works. [S1–S8]

| Concern | Existing owner or seam | SDK responsibility |
| --- | --- | --- |
| Package identity, shapes, modules, grants, installation | `theorem-blocks`, `AppManifest`, `GraphAppInstaller` | Add versioned terminal presentation requirements and preserve installation semantics. |
| Definitions, instances, releases, compositions, invocation records | `theorem-apps`, `AppService`, `GraphAppsStore` | Expose appropriate authoring and invocation adapters; retain one lifecycle owner. |
| Operation discovery and access/effect descriptions | `theorem-capability-registry` and generated catalogs | Project existing descriptors into UI, agent, CLI, and code-mode discovery. |
| Resources and locations | `theorem-surface-contracts`, resource-reference owners | Reuse stable identities, revisions, and locations across surfaces. |
| Document, language, Git, run, terminal services | Current IDE/workspace/session owners | Resolve services through admitted host bindings; preserve their receipts and errors. |
| Artifact results, observations, runs, criteria | `@theorem/runtime` and Apps artifact records | Reuse source/result/selection/moment identities and independent evaluation contracts. |
| Presentation matching | `ArtifactContribution`, mounted renderer table | Register terminal presentations in the existing selection path. |
| Terminal interaction | `workbench-core` and its Update → Effect → Completion architecture | Add reusable application adapters and widgets without moving I/O into the render loop. |
| Accessible and agent-readable controls | `workbench-core::semantics` | Extend the same semantic tree used by accessibility and `workbench.read`. |
| Presence and authored forms | Current face/behavior host and ongoing session redesign | Supply targets, signals, context and verified outcomes; consume host policy. |

Two existing operation concepts must remain distinct. An artifact's authored `OperationDescriptor` describes its source behavior, reproducibility and recovery. A canonical `CapabilityDescriptor` describes an admitted callable owner, authority, effects and invocation requirements. Registering authored code does not manufacture execution permission. Likewise, the existing page client-operation bridge permits page-local read/presentation effects; document writes, Git operations and external work must use their actual owners. [S3, S6, S7]

## 4. Execution and presentation profiles

| Profile | Presentation | Execution and services | Required behavior |
| --- | --- | --- | --- |
| Browser terminal | Rust/WASM UI through Ratatui/Ratzilla | Pure UI state in browser; host effects through existing TS/SDK bindings; bounded local compute or supervised service | Required for the first IDE and Studio slice. No assumption of native processes, native clipboard, or unrestricted filesystem access. |
| Native terminal | Ratatui with a terminal backend | Native process with explicitly bound services | Reuse the application model and contracts; native dependencies are feature-gated. |
| Existing PTY application | Terminal emulator renders program bytes | Existing terminal/process owner | First Nushell delivery profile. Native or remote Nu runs here and is usable from the browser workspace. Structured operations and semantic controls require explicit adapters, never inference from ANSI output. |
| Web artifact | Existing TSX/React/artifact runtime | Existing host bridge and backend owners | Open the same resource/result where a web representation is appropriate. |
| Headless | No interactive view | Same admitted domain operations and run owner | Available operations must work without simulating clicks or mounting a GUI. |

The host resolves capabilities per application version, execution environment, and current caller. Rendering support, operation availability, authorization, and deployment readiness are separate facts. The SDK reports a missing renderer, missing service, denied scope, unsupported input feature, or unavailable execution environment distinctly.

A manifest declaration alone is insufficient to select a renderer. Preserve the existing representation ladder and actual mount-table check. A useful static result should remain viewable when its interactive runtime is unavailable. A live presentation consumes its declared live slot; merely displaying a stored result does not start execution. [S4]

The host need not support in-browser Rust compilation to satisfy the first slice. A build provider may compile an exact source revision for the required target and return a digest-pinned artifact. Browser execution, compilation location, storage location, and publication are independent choices.

### 4.1 Nushell integration priorities

Provide an optional first-party Nushell profile through the existing terminal session and process owners. Preserve each user's shell choice, existing Bash tasks, and declared script interpreters. Enabling this profile does not change the operating system's login shell. A browser terminal may render a native or remote Nu process; that is a supported browser experience without claiming that the Nu interpreter itself runs in browser WASM.

Nushell combines a shell with its own programming language. Its internal commands operate on structured values, while external programs retain their stdout/stderr and process behavior. Bash/POSIX source is not generally Nu source. These are useful integration properties, not reasons to translate existing shell tasks automatically. [N1, N2]

The first vertical slice is concrete: open Nu in an existing workspace pane, invoke a scoped Theorem query, filter the returned records, open the exact selected resource through an admitted operation, and save the pipeline as editable `.nu` source. Then show the same records in a small local terminal UI. The shell remains useful when the TUI command family or an optional Theorem provider is unavailable.

### 4.2 Three distinct Nu execution profiles

| Profile | Initial role | Qualification boundary |
| --- | --- | --- |
| Interactive shell | First delivery; native/remote Nu attached to an existing PTY, with a declared user configuration profile | Ordinary shell process authority applies. Direct input, selection, resize, reconnect and interruption use the existing terminal contract. |
| Managed Nu program / Code Mode | Follow-on admitted execution of pinned source, structured inputs and declared dependencies | Existing execution owner must enforce its advertised isolation, budgets, process lifecycle and capability binding. A shell binary or plugin alone supplies none of those guarantees. |
| Embedded interpreter or browser WASM | Optional research and separate future provider | Prove compilation, evaluator dependencies, available commands, cancellation, limits and host-call admission. Disabling an `os` feature is not evidence of a sandbox or a working browser runtime. |

A source package declares which profiles it supports. A program using `tui run` needs an interactive presentation; a headless operation must have a separate data-producing entry point. The same source module may share computation and domain commands across profiles, but compatibility is demonstrated per entry point.

### 4.3 Structured Theorem command bridge

Prefer a thin, version-pinned `nu_plugin_theorem` adapter using Nushell's documented plugin protocol. Generate command signatures, help and typed bindings from admitted canonical capability descriptors. Ship and qualify the Nu/plugin pair together; upstream plugin protocol compatibility is version-dependent. An existing machine-readable CLI can provide a bootstrap transport where available, with an explicit serializer/parser and the same authorization path. Neither route may scrape human-formatted tables or introduce an independent operation catalog. [N3]

The following are proposed command families, not claims about current installed commands:

| Family | Initial useful projection | Required binding |
| --- | --- | --- |
| `theorem agents list` | Participants and scoped activity records | Actual agent/session/task identities; co-location does not imply collaboration. |
| `theorem runs list` | Existing work and outcome references | Real run owner, cursor/freshness and resource scope. |
| `theorem ide diagnostics` | File/range/severity/message records | Existing language provider, document revision and source location. |
| `theorem apps list` | Available definitions/instances and supported operations | Existing Apps lifecycle and callable capability availability. |
| `theorem simulation runs` | Inputs, metrics and retained result references | Existing artifact/run owner and declared query coverage. |
| `theorem capability search` | Discoverable operations, schemas and effect descriptions | Canonical registry; discovery alone never dispatches. |

Start with the query families whose real owner routes are available. Unsupported families report unavailable; a command name is not evidence that its backend has been implemented. Add invocation through the same canonical operation envelope in section 6, retaining exact outcomes, revision conflicts, idempotency limits, observation handles and receipts.

Structured conversion must be loss-aware. Preserve resource identity, revision, exact integer/counter representation, binary data, timestamp conventions, missing versus null, and domain error details. Preserve each field's canonical encoding and digest rules, including `IntegerText` even when its numeric value fits in Nu; numerical equivalence does not permit a schema-changing conversion. Values outside the Nu or transport representation need an explicit lossless encoding or rejection. Display strings are not substitute IDs, and converting a reference to a record does not grant access. If a transformation drops a field required for a later operation, that operation must reject the incomplete input or explicitly resolve a fresh reference; it cannot invent identity from a row label. Closures and opaque custom values are not silently serialized as portable domain values.

A query exposes whether it is a complete snapshot, one page, resident rows, or a subscription. Nu filtering over a page is local to that page; server-wide filters must be passed to the provider. Pagination, cancellation, freshness and permitted result size remain explicit. Preserve operation and provenance references independently of presentation metadata that a pipeline transformation may drop.

Bind the actual caller, workspace and allowed scope through the existing authenticated execution context. An agent cannot acquire another identity by setting a Nu variable, choosing a display name, or editing a record. Expired or revoked authority is checked at the owner even in a long-running shell. Shell aliases may customize human interaction; managed profiles pin imports and resolution so a same-named local command cannot masquerade as the admitted bridge.

### 4.4 Small applications through `tui`

Use the public `tui` command family as an early application authoring route in qualified Nu distributions. Upstream documents composable tables, previews, search, trees, inputs and splits, plus `tui debug` for headless rendering and scripted interaction. The inspected `nu-tui` crate is explicitly internal and uses OS features/Crossterm; it is not a stable embeddable Ratzilla widget SDK. Prefer the process/command boundary first and pin the selected distribution and feature availability. [N4, N5]

A Nu TUI owns the terminal contents inside its pane, including any alternate-screen use. Its splits are internal layout. Theorem continues to own workspace panes, focus and the left rail. Map resolved Theorem theme roles into the supported Nu theme configuration without overwriting personal configuration; qualify exact features per version and preserve readable fallbacks. No global composer or permanent monitoring dashboard is added.

The first sample is a saved run/result inspector: query actual records, select a row, reveal its exact artifact or source, and return to the preserved shell. A static query is a snapshot. Live behavior requires an explicit subscription, streaming producer or refresh hook, with bounded resident data and visible freshness. Qualify stream collection, buffering, ordering, overflow, EOF and refresh behavior against the pinned Nu version instead of assuming that every pipeline stays live.

The current TUI documentation states that closing a view stops a still-running external producer. Therefore a live producer used for Theorem observation must only observe work already owned by a backend service. Closing the TUI may release that observer; it must not kill a durable simulation or agent job by making the job an incidental pipeline child. The underlying Nu process and ordinary foreground children still obey the existing terminal owner contract. Preserve the distinction between detaching the browser pane, quitting the TUI, cancelling a foreground process and explicitly stopping an owner-backed run. [N4]

Producer shutdown timing depends on the pipeline and execution mode: some producers stop on a subsequent write, and a Nu stream closure may finish its current row. TUI exit is not proof that every producer or current side effect has stopped. Any stronger cancellation/deadline guarantee must come from the actual process owner, with outcome confirmation.

`tui debug` can inspect a rendered screen, layout and focus and can replay keys, but its hooks may execute and it may consume input streams. Treat debug/preview as execution of supplied code under the same admitted profile. Fixtures should use recorded or read-only data unless effects are explicitly part of the test. Debug geometry is evidence for that captured layout; it does not establish live Theorem semantic targets or authorization. [N5]

### 4.5 Managed Nu Code Mode

Add Nushell as a candidate provider alongside the existing Code Mode runtimes after the shell and bridge slice. A Nu program is especially useful for selecting records, composing admitted operations, shaping results and retaining a reusable workflow. It is not automatically a durable job, a transaction, a deterministic replay, or a capability-only evaluator.

Managed execution retains the exact source revision/digest, Nu binary version, plugin/module identities, startup flags, experimental options, working directory, declared environment and input references. Use a controlled startup profile such as `--no-config-file`, with explicitly loaded approved modules/plugins where required. That flag controls startup files; it does not isolate the filesystem, network, environment or subprocesses. Interactive user configuration remains a separately chosen profile. [N2, N6]

Submit source and data separately through an execution-owner request. Launch the declared program with an argument vector; do not splice untrusted values into a shell command or Nu source string. Define a versioned structured result channel separate from logs. Default terminal display from `nu -c` is not that protocol. When using a serialization route, preserve the conversion rules in section 4.3, enforce output bounds and retain serialization failures. Declared stdin is explicit when the chosen invocation requires it.

The process owner enforces supported wall-time, memory, output, child-process, concurrency and service-call limits. If the profile claims capability-only access, filesystem/network built-ins, external dispatch, plugins, imports and host calls must all be constrained by an actually verified boundary. Removing one external-command entry point does not establish that property. The first profile can instead truthfully expose the same admitted workspace process authority as existing agent execution.

Record each owner-backed effect and recovery handle. A pipeline can complete an early effect and fail later; Nu error handling does not roll it back. Test exit handling for failures at the start, middle and end of pipelines against the selected version/options. Keep parser/type errors, Nu runtime errors, external exit status, transport errors and domain-operation outcomes distinguishable. Bounded `complete`-style process capture may be useful, but full buffering cannot be the unlimited-output strategy. Cancellation stops remaining local work and asks the relevant owners to stop only where that is the explicit operation; uncertain effects require reconciliation rather than rerunning the entire script. [N2]

Nushell's built-in MCP server is an optional future transport integration. Its documented evaluator can run external commands with the process user's permissions; its HTTP transport does not itself provide authentication. It is not the admission boundary for Theorem Code Mode. If adopted, place it inside the existing authenticated, scoped execution path and preserve that path's lifecycle and receipts. The first Nu integration does not require a new MCP endpoint. [N7]

## 5. Identity, authority, and state

| Identity | Meaning | Lifetime rule |
| --- | --- | --- |
| Package/version | Immutable source, components, declarations and resolved dependency identities | Retained independently of an installed instance. |
| Definition | Executable application contract pinned to its package/source | Revising behavior creates a new definition or revision under the existing owner. |
| Instance | An application bound to concrete workspace and state slots | Multiple views may observe it. |
| Resource/revision | Document, graph, dataset, result, parameter set or other owned object | Edits use the relevant owner's concurrency protocol. |
| View/panel | A presentation with focus, geometry, scroll, local selection and draft interaction | Closing detaches this presentation. |
| Run/work handle | One authoritative execution with source/input/environment pins | Stop and recovery belong to its owner. |
| Agent identity/session | Durable participant and current interaction context | Appearance, view placement and capabilities do not replace identity. |
| Goal/task/criterion reference | Why work is being done and how its outcome will be judged | Bound explicitly; never guessed from pane proximity or an animation. |

Keep authoritative domain state, recoverable local drafts, and presentation state separate. A graph edge, document edit or simulation parameter change is domain state. Camera position, hover and selection are normally presentation state. A deliberately saved layout is a versioned presentation resource, not evidence that the domain model changed.

The shared AppSession/SurfaceSession direction from the ongoing presence work is compatible with this separation: session objects retain context and editor continuity above changing views. Adapters must preserve that continuity without requiring a specific native shell implementation. [S8]

### Concurrent changes

Mutations identify the resource revision they inspected, or use a documented owner-supported merge protocol. A failed precondition returns the current revision and a recoverable conflict description. It must not silently apply a stale semantic edit to newer state.

Optimistic UI is permitted when visibly pending and reversible. Confirmation requires the owner's acknowledgement. Late completions carry request, resource, binding and generation identity; a completion from an obsolete view may update its original durable operation record, but cannot overwrite a new view's draft or target.

Undo is owner-specific. Document undo, graph transaction inversion, Git restore and simulation branch creation are different operations. The SDK may present them consistently but cannot promise global undo or cross-owner atomicity.

## 6. Operations, outcomes, and observations

### 6.1 Canonical discovery

The SDK projects the existing canonical descriptor rather than maintaining an independently authored list. Each operation exposes its stable target identity, semantic version, owner, input/output schemas, operation kind, declared effects, idempotency behavior, required scopes, revision preconditions, recovery options, and examples where available. Large inputs and results travel by reference.

Read-only calculation, journaled query, mutation, external action, long-running job and subscription retain their actual meanings. A computation being mathematically pure does not mean the chosen journaled invocation route performs no storage write. Descriptor effect classification must preserve the actual owner route.

### 6.2 Invocation envelope

The following are logical fields, not a new parallel wire protocol. Existing owner-specific request types remain authoritative.

| Field group | Required meaning |
| --- | --- |
| Target | Canonical operation target, application instance where relevant, pinned definition/version. |
| Request identity | Unique request ID; caller-supplied idempotency key when the owner requires it. |
| Context | Workspace/project, resource references, optional goal/task/run linkage; admitted actor and tenant supplied by the host. |
| Preconditions | Expected revisions, preview/plan identity where applicable, supported environment and dependency pins. |
| Arguments | Validated typed values with exact integer, byte, missing/null and timestamp conventions. |
| Execution controls | Deadline/cancellation and the budgets actually enforceable by the owner. |
| Observation | Event cursor or result handle sufficient to reconnect to accepted work. |

Caller-provided actor labels cannot select another tenant or grant a capability. Adapters retain native error codes and receipts alongside the normalized presentation.

### 6.3 Outcome model

| Logical outcome | Meaning and UI consequence |
| --- | --- |
| Completed | Owner confirms the outcome; show affected references/revisions and receipt. |
| Accepted | Work exists and is still running; retain the actual work handle. |
| Rejected | Operation was refused before the relevant effect; show the owner's reason. |
| Conflict | The inspected revision or plan no longer applies; offer refresh or explicit reconciliation. |
| Cancelled | Owner confirms termination of the requested remaining work; completed effects remain recorded. |
| Failed | Owner reports a known failure and its effect/recovery information. |
| Uncertain | Dispatch may have affected the world; observe/reconcile before considering another dispatch. |

Existing richer outcomes are preserved, not flattened away. In particular, presentation-request expiry is not proof that an external mutation failed. A cancellation request is not a cancelled outcome. The host must not report success because an effect animation ended.

Owners claiming durable keyed invocation reserve before dispatch. Exact retries recover the same operation; key reuse with different input/context refuses. A legacy owner without that guarantee must report the limitation; a client-only deduplication cache cannot manufacture durable dispatch guarantees. After reconnect, recover by operation identity and event cursor. Do not silently repeat a Git push, process launch, database write or deployment when its outcome is unknown. [S1]

### 6.4 Events and backpressure

Events include owner, resource/run, generation, sequence or cursor, event type, and relevant revision/receipt references. Streams can coalesce transient progress but cannot discard acknowledged state transitions. A sequence gap requires snapshot/resync. Subscribers state their scope and release subscriptions when detached. Hidden views may stop drawing while the run continues according to its owner's lifetime.

No event or UI control can imply a cross-owner transaction that does not exist. A workflow spanning an app, Git, a database and a deployment records each completed stage and its recovery path.

## 7. Application packaging and live authoring

Extend `AppManifest`/`ApplicationDefinition` with versioned components or presentation contributions rather than adding unrelated terminal metadata stores. A package declares:

- Source and exact project/document revision; build outputs and dependency locks where relevant.
- Compatible SDK/schema/runtime ranges and exact resolved component digests.
- Available presentation entry points and target requirements.
- Typed operations and the authoritative owner bindings they require.
- State slots, storage capabilities, migration versions and export rules.
- Theme roles, semantic control support, keyboard/input capabilities and motion support.
- Optional search providers, commands, inspectors, graph node types, result renderers and simulation engines.
- Test fixtures, examples, evaluations, license/notice records and provenance.

Package fields must distinguish authoring dependencies from runtime assets and remote services. A referenced API cannot be bundled by copying its credentials. Editable source is retained even when the distributed runtime is a compiled artifact.

A saved Nu application uses this same package path. Retain `.nu` source and imported modules, exact source revisions, Nu/plugin compatibility, declared interactive and headless entry points, parameter schemas, effects, state bindings and result representations. Small scripts need no Rust compilation or separate installation catalog. A saved script becomes an admitted callable application only through the existing definition/registration path; saving source alone does not grant capabilities or make a process durable. Do not infer an editable Rataflow graph from arbitrary Nu control flow.

The supported live-authoring lifecycle is draft → checked → registered in an allowed scope → invoked → observed → revised → optionally published. Local registration and ordinary iteration within already granted authority do not require a repeated approval ceremony. Wider distribution or expanded effects follow the existing policy. [S9]

Development reload binds a new UI build to the existing instance and state where compatible. It must not duplicate jobs, submit drafts twice, replay retained expressions as tool actions, or lose the last good build. A failed build leaves source editable and labels the older running build accurately. A schema migration is explicit and recoverable; a visual reload is not a data migration.

### Suggested implementation modules

Implement thin adapters near current owners. Logical areas are application presentation, host services, semantic controls, graph, data grid, effects, and presence integration. Whether these become crates or existing module extensions is a repository decision. A new crate must justify its dependency or target boundary; this spec does not require seven new crates simply because seven responsibilities exist.

The first implementation adds the shell-profile binding, canonical descriptor-to-Nu command adapter and exact-value conversion near their existing owners. It should not begin by forking Nu, embedding the internal `nu-tui` crate or replacing Theorem's execution runtime.

## 8. Host services and storage

Required SDK services are discovered, bound and inspected; they are not ambient globals available to generated code. An interactive Nu process may also have ordinary operating-system access under its admitted process profile. Do not describe that shell as capability-only simply because its Theorem command bridge is scoped.

| Service | Initial required capabilities |
| --- | --- |
| Documents and resources | Read exact revision, observe, apply admitted edit/transaction, save, open exact location. |
| Language | Declared language support, diagnostics, completion, navigation, structure, refactor plans. |
| Git | Repository identity/status/diff/stage/commit/branch operations through the existing SCM owner. |
| Execution | Build/run/test jobs, output streams, cancellation, environment and readiness. |
| Artifact store | Store referenced bytes/results, runs, observations and evaluations through current contracts. |
| Search | Provider discovery, cancellable queries, typed results and explicit open/execute. |
| Appearance and input | Resolved roles/fonts, shortcuts, clipboard/IME, focus and semantic accessibility. |
| Agent interaction | Goal/task context, semantic target discovery, intent/receipt projection and interruption routing. |
| Optional compute/render | Simulation engines, remote workers, GPU/native renderers and export jobs with declared support. |

RustyRed is the default embedded state substrate where that profile is supported. Applications may declare alternative storage profiles for evaluation or specialized use. Profiles must report transactions, compare-and-set, query semantics, snapshot/export, size limits, durability, encryption/key handling, and offline behavior. An unavailable feature yields a compatibility result rather than an imitation guarantee.

Changing a database binding is an explicit export/import or migration operation with validation and a stable instance/state-slot identity. Arbitrary databases cannot be swapped transparently simply because their connection strings fit the same field. Preserve each engine's supported semantics and record the selected engine/version/configuration in evaluations.

Agent memory homes, application instance state, project documents, transient caches and run traces remain separate scopes. Installing an application must not read or include all private agent memory. A portable package carries schema/data versions and permitted snapshots; credentials and host-specific bindings are resolved at the destination. Copying a closed agent home preserves identity; making a distinct agent is a separate lifecycle operation.

## 9. Shared interaction and widget adapters

Nu's composable TUI provides the first small inspection applications. The adapters below remain the path for the richer embedded IDE and Studio: source editing, custom graphs, simulation viewports and shared semantic controls. A native Nu TUI and a browser Ratatui/Ratzilla application are separately qualified presentations over shared resources.

### 9.1 GraphCanvas with Rataflow

Rataflow is the preferred interactive graph widget. It provides terminal graph interaction and an explicit Ratzilla/WASM path. Its local graph is a presentation projection of the actual application model. [L1]

`GraphCanvas` accepts stable node/port/edge IDs, revisioned domain content, layout positions, selection, capability availability and host theme roles. It emits semantic intents such as connect, disconnect, change node content, move layout, inspect, reveal source and invoke registered operation. The adapter supplies keyboard equivalents and accessible node/edge/port descriptions.

Owner validation decides port type compatibility, permissions, cardinality, cycle semantics, operation bindings and whether an edge starts work. A visually connected line never establishes executable meaning. Dependency, provenance, attention and execution edges are distinct kinds; unrelated agent panes do not create collaboration edges.

Some widget actions mutate its local graph. Intercept or reconcile those actions against a disposable projection. Only accepted owner transactions become authoritative. A stale deletion or connection proposal must restore the correct model without losing unrelated selection or layout. Undo records acknowledged domain transactions separately from view navigation.

Map world positions through pan/zoom and clipping into terminal cell geometry, then into host coordinates for accessibility and agent attention. Do not persist pixel coordinates as durable target identities. Large graphs need bounded visible-node rendering, an inspectable list/tree alternative and explicit limits, not endless work in one UI frame.

### 9.2 Editor, Markdown, data grid and inspectors

Retain the current document owner and editor integration. Evaluate `ratatui-code-editor` for folding, marks, syntax and diff presentation behind an adapter; it is not permission to replace revision synchronization. Markdown rendering extends the current workbench Markdown path. Rich Markdown is general-purpose; Rustlens is a Rust AST inspection reference and may support a Rust-specific structure adapter. General structure comes from language providers. [L2–L4]

`DataGrid` consumes typed columns, stable row keys, query generations, sort/filter descriptors, pages and selection. The application owns fetch, validation, edits and persistence. External sorting and filtering apply to the full provider query, not just the resident page; a deliberately local transformation is labeled as such. A stale page must not replace results for a newer query. Display formatting is separate from original values used for export and evaluation. Export declares whether it includes the current page, resident rows, or the complete query. Ratagrid is a candidate implementation; its current toolchain and native input dependencies must pass the browser gate before adoption. [L5]

`Inspector` is a semantic property/control projection over a selected resource. It displays units, constraints, defaults, unknown values and source/authority. A proposed value may be previewed locally; submission invokes the same typed command that an agent would use. Validation messages are readable in text and address the actual field.

### 9.3 Motion and terminal effects

Expose a portable effect interface with a versioned effect definition, seed when applicable, duration, region/semantic target, clock source, theme roles, priority, reduced-motion behavior, lifecycle owner and cancellation. Each provider declares whether it supports seeking, reverse playback, looping and time remapping; the common interface does not imply those capabilities. Glyphfx's inspected pull interface advances forward on a virtual 1/60-second frame clock, so arbitrary seeking would require explicit bounded caching or another implementation. The application asks for an effect; the host resolves a compatible backend and schedules it.

TachyonFX is the preferred first portable candidate because it applies effects to Ratatui buffers and documents WASM support. Glyphfx remains an optional effect provider for its terminal text animations. Its current C17/POSIX implementation and ANSI-frame output require a bounded native adapter; browser execution has not been established. Selecting the adapter keeps the user's interest in those effects without making native C support a prerequisite for the whole SDK. [L6, L7]

Render ordinary widget content first, apply clipped effects to a separate or bounded region, restore/protect active caret, selection and essential status as appropriate, then let the host present/diff the buffer. No effect provider writes directly to terminal stdout behind Ratatui. If ANSI frames are imported, accept only the adapter's documented safe text/style subset into bounded buffers; do not execute arbitrary terminal control commands.

Separate simulation time, playback time, interaction time and decorative time. A slow renderer can skip decorative frames; it cannot advance or skip domain simulation steps silently. Reduced motion removes optional motion while preserving logical completion, exact state, input and meaningful feedback. Disabling animation must never disable an operation or its receipt.

The presence system consumes these effects as optional expressive material. It retains behavior ownership, movement, performance composition and open-ended authored forms. A widget library does not decide Theo's identity, attention or emotional vocabulary.

## 10. Search Everywhere

Search Everywhere is a shared host service with application-contributed providers, informed by OpenIDEA's navigation model. [L8]

Initial providers cover files, symbols, text, registered actions, open views, applications and results. Studio adds experiments, nodes, runs and recorded moments; the IDE adds repositories, branches and diagnostics where useful. Agent/task search respects the caller's scope and uses actual identities.

Requests contain query, provider/category filters, workspace/scope, query generation, result limit, optional cursor and cancellation. Providers return stable IDs, kind, label, relevant context, match ranges, score information, revision/freshness and a typed target. Targets are a resource/location, a view, or a registered operation requiring explicit execution.

Search cannot perform mutation merely by generating a result, loading a preview or changing selection. Opening and executing are distinct. Private data is filtered at the provider/owner, not hidden after an unscoped result arrives. A slow or failed provider reports partial availability without blocking useful results from others.

Ranking is deterministic for identical inputs and provider snapshots. Normalize provider scores or rank within clearly labeled groups; do not directly compare incomparable arbitrary scores. Preserve the selected stable result while late results arrive unless it disappears. Discard stale query generations and return focus/draft/caret when the picker closes.

Offer remappable keyboard and pointer access. Double Shift can be an optional host-supported binding; the browser and terminal must have a reliable alternative. The search overlay is invoked when needed and does not occupy permanent workspace chrome.

## 11. Agent interaction and presence integration

### 11.1 Interaction goals

An agent should be able to understand what is on a surface, indicate what it is attending to, communicate a concise intent, operate authorized controls/resources, receive a human correction, observe the actual result, and continue from fresh state. The user should be able to inspect, steer, take over and return control without losing the work or learning a second interface.

This participation must survive moving between a compact presence, a terminal pane, an IDE view, a simulation and an existing web artifact. Context is explicit: agent/session, goal/task, workspace, resource/revision, selection or run moment. Sharing a window is insufficient to establish that two agents share a goal or authority.

The ongoing presence redesign owns appearance, movement, choreography, authored behavior and form transformations. The SDK owns accurate application participation in that design. The following are projections and additions to existing semantics and face-target contracts, not a competing coordinator. [S5, S8, S10]

### 11.2 Application participation contract

| Projection | Required content and behavior |
| --- | --- |
| Semantic target | Stable semantic NodeId plus resource binding, optional exact revision/location, available actions, visibility and disabled reason. |
| Geometry | Optional cell/world/host bounds, coordinate transform, clipping and layout epoch. No actionable on-screen highlight bounds when an object is offscreen or absent; model/world bounds may remain available for inspection or explicit Reveal. |
| Work context | Existing agent/session/task/goal/run references and any relevant criterion/version. Brief purpose is supplied by the work owner, not inferred from animation. |
| Intent | Proposed action identity, target/revision, concise present-tense explanation when available, current stage and expiry/generation. |
| Interaction result | Owner receipt, actual affected revisions/results, known failure or uncertainty and recovery action. |
| Control event | User intervention, claimed input target, pending action invalidation, pause/stop/resume routed to the real owner. |
| Presence signals | Namespaced activity/attention/measurements tied to a lifecycle owner; open-ended payload schemas with declared support. |

The semantic tree must remain the common basis for assistive technology and agent inspection. Extend existing `NodeId`, `NodeAction`, `ResourceRef`, `Revision` and `CellRect` rather than inventing a second control index. The current face target bridge can consume those nodes through named targets and measured geometry. Long or shortened display labels are not authority-bearing IDs.

The existing terminal perch is an integration example, not a requirement to reserve an avatar cell permanently. Publish preferred safe adjacency regions and exclusion regions; the presence owner may place Theo nearby, move elsewhere or reduce the visual treatment. Protected regions include active text, selection, IME preedit, important controls and resize handles.

For Nu applications, terminal-session attribution is available first. Richer targets require a live adapter binding widget IDs to real resource/revision references and current layout epochs. `tui debug` snapshots alone cannot establish a live target, and an arbitrary third-party TUI may offer only terminal-level presence. A command's actual operation receipt and goal context can drive the existing presence system without scraping ANSI output. No Nu-specific face, attention coordinator or parallel control lease is introduced.

### 11.3 Intent, action and interruption

For visible paired work, show a small target highlight or local intent before a meaningful edit. The operation may execute only through its owner under existing authority; a telegraph is not authorization. Background/headless work need not invent an on-screen cursor or wait for a cosmetic dwell. The operation record still captures its actual target and purpose where supplied.

User typing, paste, direct manipulation or an explicit takeover on the same interactive target fences further agent input to that target. Selection/copy alone does not cancel work. An already dispatched atomic operation may finish; report its result and fence subsequent steps. The application must document that boundary rather than claiming instantaneous reversal of an in-flight external effect.

Resume obtains fresh state and revalidates revisions and authority. Releasing a mouse button is not implicit handback. Unrelated agents and independent runs continue. Human views are not assigned an artificial expiring exclusive lease; existing same-user multi-view input/resize semantics remain available.

Foreground input arbitration and domain-operation concurrency are different. Typed background work on an independent branch may continue while the user edits elsewhere. The SDK must not serialize all agency behind whichever pane currently has keyboard focus.

Follow-agent is opt-in and scoped. Without it, agent attention cannot scroll the user's editor, open a new split or take focus. A hidden target is described as hidden; it is not highlighted at old coordinates. Explicit Reveal may open/focus it, preserving the prior return context. A layout change invalidates geometry before another highlight or spatial action.

### 11.4 Enhanced forms and meaningful expression

Rataflow can show an inspectable plan, dependency graph or experiment when the user opens that view. A data grid can inspect observations and evaluation comparisons. An editor/diff can show a proposed change. Effects can mark a transition, connect a presence to an attended object or acknowledge a verified result. These are optional representations of actual state, not permanent dashboard furniture.

The agent may author or select new visual behavior using the existing behavior host. A retained behavior keeps source/version, dependencies, runtime requirements, relevant signals and optional replay inputs. No fixed emotion enum, separate face per pane, per-frame model call, or hardcoded set of transformable forms is required by this SDK.

A presence may remain available while no task is running. Cosmetic variation cannot invent progress, claim evaluation success, or conceal a blocked operation. Human-readable state and actions remain accessible when motion is disabled or no compatible expressive renderer is mounted.

Voice/dictation and presence gestures route to the current registered input target or an explicit selected destination. The terminal workspace must not recreate a global composer solely because an older presence hook assumes one. Before committing text, confirm the target/generation is still the one selected; a focus change must not send dictated text into another terminal.

### 11.5 Joint integration gate with the redesign

The presence implementation and SDK implementation jointly demonstrate one agent continuing across IDE and Studio, accurate target highlighting after a resize, a human interruption, fresh-state resume, a result-driven reaction, and unchanged functionality under reduced motion. Multi-agent expression arbitration is owned by the redesign and must be exercised; the current single-page face implementation is not assumed to already solve it.

## 12. Isolation, portability and resource limits

Generated code runs through the existing admitted execution profile. Browser WASM, a Web Worker and a native process have different isolation properties; none is automatically a complete permission system. Host calls validate scope and schema, bind the actual caller, and preserve existing approval and recovery semantics.

The UI thread must not run unbounded analysis, solver loops or blocking I/O. Pure computation uses a worker or supervised execution service. Hosts enforce supported limits on memory, CPU/work units, output bytes, trace storage, graph size, concurrency, model/host calls and paid resources. A declared budget is labeled unsupported when no owner enforces it.

An export includes source, definitions, resolved dependency identities, supported target profiles, data/schema versions, permitted snapshots/results and an environment requirements report. It excludes credentials and unrelated private state. Import checks compatible versions, validates content hashes, resolves authorized bindings and explains unavailable services. It never labels an incomplete import as a runnable application.

Use the current exact-counter and canonical-digest contracts for cross-language artifacts; do not pass large counters through lossy JavaScript numbers. Rendered pixels, glTF or terminal screenshots are outputs; they are not substitutes for editable project source or a restorable native engine checkpoint. [S2]

## 13. Delivery order and measurable gates

| Slice | Deliverable | Gate |
| --- | --- | --- |
| M0a — Nushell first | Optional supported Nu shell profile, version-paired command bridge and real structured queries in the existing terminal workspace | Browser client attaches to native/remote Nu; direct input/resize/reconnect and Bash coexistence work; query results preserve scope, identity and exact values. No native execution is mislabeled as browser WASM. |
| M0b — First Nu application | Saved source-backed run/result inspector with local `tui` presentation, plus one bounded operation routed to its actual owner | Snapshot/live distinction, theme mapping, owner receipts, revision/conflict handling and view/observer/run lifetimes pass. This is the first integrated SDK example before broader interface work. |
| A — Contracts and hosts | Existing owner map, manifest presentation extension, admitted service bindings, semantic targets and simple sample app | Browser terminal sample and headless operation agree on a resource revision; native profile builds separately. |
| B — IDE proof | Open/edit/save, Search Everywhere, language diagnostics, run/test output, and the IDE's initial Git client including branches, fetch/push and conflict resolution | Complete IDE slices A–C against the same document/SCM owners; no direct-UI bypass. An earlier edit/commit demonstration is a milestone, not the complete IDE release gate. |
| C — Studio proof | Rataflow adapter, deterministic parameterized template, worker execution, exact result and replay | Graph and control edits produce the same canonical state via UI and typed calls. |
| D — Presence integration | Semantic targets, intent, protected regions, scoped takeover, opt-in follow and optional effect adapters | Joint scenario in section 11.5 passes with the ongoing redesign. |
| E — Portability | Export/import, target reports, state binding and exact version recovery | Clean compatible host reopens an editable app and stored result without credentials embedded. |
| F — Qualified Nu Code Mode | Managed Nu entry point over the already admitted command bridge | Exact source/configuration, structured results, effects, subprocess/limit handling, cancellation and recovery pass against the selected runtime. Optional provider; may qualify after M0b without blocking the browser IDE/Studio slices. |

M0a and M0b precede the broader interface implementation; the other slices reuse their proven bindings. Common contracts are implemented only as needed for those working slices. Nushell's native process route does not satisfy or remove slice A's browser Ratzilla gate. The first sample should exercise the real SDK without requiring a complete extension marketplace, every language server, arbitrary native plugins, a browser Nu port or the Bevy renderer. Add optional packages only when a named scenario needs them.

Initial responsiveness targets are engineering budgets, not measured results: local input-to-visible feedback p95 at or below 50 ms on a recorded reference device; active UI presentation within a 16.7 ms frame budget when 60 Hz is selected; first local Search Everywhere results within 150 ms for the documented warm indexed fixture shared with the IDE; no busy render loop for a static idle app. Slow remote operations show local acknowledgement promptly and report their real timing separately. Record device, browser, resolution, graph/document sizes and cold/warm conditions before enforcing a performance gate.

## 14. Acceptance cases

All cases are required behavioral oracles with status **not run**. Implementation evidence must attach exact build/version, environment, fixture and result; this specification supplies no passing test claim.

Applicability follows the advertised profile and delivery slice. SDK-039–042 gate managed Nu Code Mode in slice F; they do not block M0a/M0b's interactive shell/bridge release. Optional embedded-browser Nu, specialized renderers and other optional providers require their own relevant cases before being advertised. Core authority, value, availability and lifecycle contracts apply wherever that behavior is exposed.

| ID | Exercise | Expected result |
| --- | --- | --- |
| SDK-001 | Mount two views of one application instance, then close one. | Same state/instance identity; remaining view and owner-run continue. |
| SDK-002 | Call one operation through UI and an admitted agent using equivalent input. | Same validation, owner semantics and revision/receipt vocabulary. |
| SDK-003 | Retry a keyed mutation after a lost response. | Same recorded outcome or explicit uncertain state; no duplicate dispatch. |
| SDK-004 | Reuse an invocation key with changed arguments. | Refused; original operation remains unchanged. |
| SDK-005 | Submit an edit against an obsolete resource revision. | Conflict or documented owner merge, never silent overwrite. |
| SDK-006 | Receive an old completion after switching project/view generation. | Original receipt retained; current view/draft unaffected. |
| SDK-007 | Attempt an external mutation through a page-local presentation operation. | Refused or explicitly routed through admitted domain owner; no authority expansion. |
| SDK-008 | Open an artifact whose live renderer is unavailable but stored preview is valid. | Available fallback appears with truthful availability; no new run starts. |
| SDK-009 | Delete/connect through Rataflow while a concurrent domain edit changes the revision. | Domain owner decides; widget projection reconciles without losing unrelated view state. |
| SDK-010 | Query data, change filter, then receive the older page. | Older result cannot replace the current query. |
| SDK-011 | Trigger an effect then disable motion or hide the view. | Correct final logical state, bounded resource use, no lost receipt/input. |
| SDK-012 | Import a native-only effect/library into the browser profile. | Declared supported fallback when available; otherwise explicit unavailability with editable source and stored results preserved. No unsupported feature claim. |
| SDK-013 | Discover/search a mutating command and preview it. | Nothing executes until explicit invocation. |
| SDK-014 | Change Search Everywhere query with several providers in flight. | Stale results discarded; useful partial results and focus remain stable. |
| SDK-015 | Agent targets a node; user resizes, scrolls or hides its pane. | Geometry is refreshed or absent; no highlight/action at stale coordinates. |
| SDK-016 | User types into a target with queued agent input. | Further conflicting input fenced; no global pause or artificial human lease. |
| SDK-017 | User selects/copies text while another authorized task runs. | Selection does not imply cancellation or handback. |
| SDK-018 | Resume after human intervention changed target state. | Fresh observation and revision checks precede further action. |
| SDK-019 | Agent changes attention with follow disabled. | Focus, layout, draft and scroll remain under user control. |
| SDK-020 | Move the same agent between IDE, Studio and compact presence. | Same session/work context and one presence; no duplicate agent or restarted job. |
| SDK-021 | Author and retain a new expressive form using the compatible behavior host. | Loaded through existing versioned path; no added product emotion enum. |
| SDK-022 | Dictation target changes before text is committed. | No text reaches the unintended terminal; destination is revalidated. |
| SDK-023 | Check semantic tree with keyboard and assistive access and `workbench.read`. | Same named targets, availability and resource bindings; critical controls reachable. |
| SDK-024 | Change theme, syntax roles and motion settings during active work. | Shared widgets/presence consume updates; no draft, focus or run reset. |
| SDK-025 | Export/import to a clean compatible host. | Exact permitted source/state/result references preserved; missing bindings reported; no secrets bundled. |
| SDK-026 | Switch a storage profile missing compare-and-set or snapshot support. | Explicit migration/compatibility decision; semantics never silently weakened. |
| SDK-027 | Cancel a slow task after one atomic effect completed. | Completed effect recorded; remaining work and uncertain outcomes reported accurately. |
| SDK-028 | Deliver an event cursor gap or duplicate. | Owner snapshot/resync or idempotent replay; no invented intermediate state. |
| SDK-029 | Reload a failed application build. | Last good build labeled correctly; source editable; no duplicate job or submitted input. |
| SDK-030 | Run input, graph, search and idle-load fixtures. | Recorded measurements meet the chosen budgets or produce an explicit unresolved gate. |
| SDK-031 | Open the Nu profile in the browser terminal, then use a Bash profile and reconnect both sessions. | Existing process/session owners preserve interpreter, input, resize and lifetime; host login configuration is unchanged; no browser-WASM claim. |
| SDK-032 | Start with an incompatible Nu/plugin pair or without the optional `tui` command family. | Version/feature mismatch is explicit; supported shell and query functions remain available where compatible; no silent protocol fallback or automatic unsafe update. |
| SDK-033 | Invoke the same admitted query/operation through a Nu binding and the normal SDK route. | Same canonical target, caller scope, revisions, result and receipt semantics; no independently maintained authorization catalog. |
| SDK-034 | Round-trip exact counters, null/missing, bytes and references, then remove required identity fields in a pipeline. | Values retain the canonical representation; incomplete operation inputs reject or explicitly resolve fresh identity without guessing from labels. |
| SDK-035 | Forge actor/context fields or revoke a scope while a shell stays open. | Owner binds the actual caller and rejects unavailable authority; cached signatures or Nu variables cannot grant access. |
| SDK-036 | Filter one query page, then switch to a refresh/subscription with overflow or an event gap. | Query coverage/freshness stays explicit; bounded stream handling and owner resync apply; local page filtering is not reported as a complete result. |
| SDK-037 | Open a saved Nu TUI, adjust its internal split and change the Theorem theme. | Layout remains inside its pane; supported theme roles update without replacing user configuration, workspace layout or input target. |
| SDK-038 | Close the TUI's live observer, detach its browser pane, and separately stop an owner-backed run. | Each action obeys its own lifecycle and confirmed shutdown timing; disposable observation can stop while the durable run continues; explicit Stop receives the real owner outcome. |
| SDK-039 | Run identical pinned Nu source under a managed profile while changing ambient user startup files and aliases. | Managed imports, resolution, cwd and configuration remain declared and reproducible; interactive user customization is unaffected. |
| SDK-040 | Mix typed results, raw external stdout/stderr, logs and serialization failure in managed Nu execution. | Machine results use the declared protocol; logs are separate; external text is parsed only explicitly; size/conversion errors stay visible. |
| SDK-041 | Fail commands at the beginning, middle and end of a pipeline after one owner mutation, then cancel or retry. | Pinned-version exit behavior is recorded; partial effects retain receipts; no rollback claim or blind whole-script redispatch after uncertainty. |
| SDK-042 | Exceed advertised runtime/output/child-process limits and attempt filesystem/network access outside the managed profile. | Existing execution owner enforces the actual boundary or the profile is unavailable; a normal shell is never labeled capability-only. |
| SDK-043 | Headlessly inspect a Nu TUI with hooks and replayed keys, including a proposed mutating action. | Execution uses declared fixtures/authority and bounded streams; mere preview cannot bypass admission; snapshot geometry is not published as a current live target. |
| SDK-044 | Save/export/reopen a Nu application with separate interactive and headless entry points. | Exact source/modules/runtime requirements and permitted resource bindings survive; missing dependencies are explicit; no inferred graph, credentials or automatic job restart. |

## 15. Sources, decisions and adoption gates

Source links were inspected on November 29, 2026. Repository main/default branches can move; implementation must record the exact adopted commit and lockfile. These links establish architecture and candidate capabilities, not compiled or live verification.

### Existing Theorem sources

- **S1:** [Theorem Apps owner record](https://github.com/Theoremrs/Theorem/blob/main/docs/records/2026-11-04-theorem-apps-lifecycle-owner.md) and [current CRATE.md](https://github.com/Theoremrs/Theorem/blob/main/rustyredcore_THG/crates/theorem-apps/CRATE.md). The newer crate record supplies current limitations; older provider-placeholder statements are historical.
- **S2:** [Apps artifact records and limits](https://github.com/Theoremrs/Theorem/blob/main/rustyredcore_THG/crates/theorem-apps/CRATE.md), including exact counters, canonical digests, immutable trace/checkpoint/result records and current 1 MiB blob record bound. Larger traces/assets require supported chunking/content-store integration.
- **S3:** [Artifact runtime exports](https://github.com/Theoremrs/Theorem-UI/blob/main/src/lib/blocks/artifact-runtime/index.ts) and [authored operations](https://github.com/Theoremrs/Theorem-UI/blob/main/src/lib/blocks/artifact-runtime/operations.ts).
- **S4:** [Canonical artifact contributions](https://github.com/Theoremrs/Theorem/blob/main/rustyredcore_THG/crates/theorem-surface-contracts/src/artifact.rs) and [UI contribution resolver](https://github.com/Theoremrs/Theorem-UI/blob/main/src/lib/artifacts/contributions.ts).
- **S5:** [Workbench core](https://github.com/Theoremrs/Theorem-UI/blob/main/terminal/crates/workbench-core/src/lib.rs) and [shared semantic tree](https://github.com/Theoremrs/Theorem-UI/blob/main/terminal/crates/workbench-core/src/semantics.rs).
- **S6:** [Page-local operation contract](https://github.com/Theoremrs/Theorem/blob/main/rustyredcore_THG/crates/theorem-surface-contracts/src/client_operation.rs).
- **S7:** THEOREM-MASTER-SPEC.md, November 29, 2026, sections 6 and 12. [Source document](https://chatgpt.com/library?file_id=libfile_fde3_f-29d49c3b900481918dddf9be2f299e4b_6878dc7caa4481919060e74e27ae75e5&account_id=personal).
- **S8:** Theo in Rune: Unified Product and Implementation Plan, version 1, sections 2.4 and 4–5. Its interfaces are proposed integration direction, not a claim that the redesign has shipped. [Source document](https://chatgpt.com/library?file_id=libfile_fde3_f-2cc6f84928fc8191b57294f1a3260c59_6878dc7caa4481919060e74e27ae75e5&account_id=personal).
- **S9:** THEOREM-MASTER-SPEC.md, section 5, live authoring and execution requirements; same source as S7.
- **S10:** [Face targets](https://github.com/Theoremrs/Theorem-UI/blob/main/src/lib/face/things.ts) and [terminal perch](https://github.com/Theoremrs/Theorem-UI/blob/main/src/components/face/terminal-face-perch.tsx). Existing seams, not the final multi-agent architecture.

### Library decisions

| Source | SDK decision | Adoption gate |
| --- | --- | --- |
| **L1:** [Rataflow](https://github.com/furkankly/rataflow) | Preferred interactive graph adapter. | Pin compatible Ratatui/Ratzilla versions; exercise domain mutation reconciliation, keyboard access, graph limits and semantic geometry. |
| **L2:** [ratatui-code-editor](https://github.com/vipmax/ratatui-code-editor) | Evaluate useful editing/diff features behind current editor seam. | Check clipboard/native dependencies, Tree-sitter WASM strategy, text units and owner edit protocol. |
| **L3:** [ratatui-markdown](https://github.com/celestia-island/ratatui-markdown) | Feature reference or optional renderer. | Its Synthetic Source License differs from MIT/Apache; resolve distribution obligations before code adoption. Existing Markdown implementation remains viable. |
| **L4:** [Rustlens](https://github.com/yashksaini-coder/Rustlens) | Rust-specific structure/reference adapter. | Do not claim general-language analysis or replace the authoritative language service. |
| **L5:** [Ratagrid](https://crates.io/crates/ratagrid) | Candidate typed-grid implementation. | Current 0.5.1 manifest reports Rust 1.99 and native Crossterm dependency; verify pinned toolchain and browser compilation/input adapter before reuse. |
| **L6:** [TachyonFX](https://github.com/ratatui/tachyonfx) | First portable effect candidate. | Pin compatible release, prove browser composition, protected regions and reduced-motion semantics. |
| **L7:** [Glyphfx](https://github.com/blackopsrepl/glyphfx) | Optional native text-effect provider. | Current 0.7 C17/POSIX engine and bounded ANSI-frame bridge; browser support unproven. |
| **L8:** [OpenIDEA](https://openidea.sh/en) | Design/feature oracle for search, IDE organization and navigation. | No assumption that React/CodeMirror/Tauri UI can be rendered by Ratzilla without a new frontend. |
| **L9:** [Nushell](https://github.com/nushell/nushell) | First shell and structured application-authoring integration; public process/plugin boundary first. | Pin distribution, features and plugin protocol; prove canonical bridge, lifecycle, exact-value conversion and current theme/input behavior. Browser embedding and managed Code Mode have separate gates. |

### Nushell sources for revision 0.2

- **N1:** [Thinking in Nu](https://www.nushell.sh/book/thinking_in_nu.html), [running external commands](https://www.nushell.sh/book/running_externals.html) and [pipeline value types](https://github.com/nushell/nushell/blob/main/crates/nu-protocol/src/pipeline/pipeline_data.rs). Shell/language distinction, external process resolution and structured-versus-byte pipeline boundaries.
- **N2:** [Scripts](https://www.nushell.sh/book/scripts.html) and [stdout, stderr and exit codes](https://www.nushell.sh/book/stdout_stderr_exit_codes.html). Script invocation, output and failure behavior. Pin runtime/options and qualify all pipeline positions; tutorials for older versions are not the compatibility contract.
- **N3:** [Plugins](https://www.nushell.sh/book/plugins.html). Supported extension protocol and version compatibility; the proposed Theorem plugin has not been implemented or tested.
- **N4:** [TUI command family](https://www.nushell.sh/commands/docs/tui.html), [`nu-tui` README](https://github.com/nushell/nushell/blob/main/crates/nu-tui/README.md), [manifest](https://github.com/nushell/nushell/blob/main/crates/nu-tui/Cargo.toml) and [runtime description](https://github.com/nushell/nushell/blob/main/crates/nu-tui/src/lib.rs). The inspected README and manifest blobs are `69df3c3d2fb606fb0d6bf6ff6c3302a5302f0108` and `2b1c7d12b9118e4a94b2b4ac832bc0a4b6db5c83`; these identify inspected files, not an adopted release or successful build.
- **N5:** [`tui debug`](https://www.nushell.sh/commands/docs/tui_debug.html). Headless screen/layout/focus inspection, scripted keys, input consumption and hook execution. Actual selected-version behavior remains a qualification gate.
- **N6:** [Configuration](https://www.nushell.sh/book/configuration.html), [language server](https://www.nushell.sh/book/language_server.html) and [`nu-engine` features](https://github.com/nushell/nushell/blob/main/crates/nu-engine/Cargo.toml). Controlled startup and OS feature boundaries; no embedded runtime certification.
- **N7:** [MCP server](https://www.nushell.sh/book/mcp.html). Discovery/evaluation transport and its native process authority; not a replacement for Theorem admission or execution ownership.

The IDE and Studio specs specify their own functional slices. The shared SDK is ready only when those slices use these contracts successfully; a collection of standalone widget demos is insufficient.
