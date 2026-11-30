# Theorem Simulation Studio

**Specification:** SPEC-THEOREM-SIMULATION-STUDIO-0.1  
**Revision:** 0.2 — Nushell integration first.  
**Status:** Proposed implementation specification  
**Date:** November 29, 2026  
**Depends on:** [Theorem Application SDK](SPEC-THEOREM-APPLICATION-SDK-0.1.md) and [Theorem IDE](SPEC-THEOREM-IDE-0.1.md)

**Revision 0.2:** Nushell becomes the first workbench integration, beginning with structured inspection of existing Studio results and then a bounded operation through the existing run owner. The browser Studio, graph, rendering, and presence requirements remain release gates. The existing filenames are retained so saved references remain valid; this revision specifies work to implement, not an already integrated runtime.

## 1. Product intent

Simulation Studio is an application inside Theorem’s terminal workspace for building, inspecting, running, and extending computational environments. A person can change a parameter, edit source, connect a graph, observe a result, and preserve an experiment. An agent can perform those same domain operations through the SDK. Both see the same acknowledged state and durable results.

The first experience should be immediate: open an experiment and see its output filling the pane. Adjust a parameter and see the consequence. Open the source when the computation needs to change. Open the graph when relationships matter. Record a run when its history matters. Additional controls appear in the context of that work.

The studio supports procedural generation, numerical exploration, visual simulations, and bounded agent experiments. It is not limited to fractals or a particular rendering engine. It also does not require every application to become a node graph. A code-defined simulation, a parameterized procedural domain, and a graph-defined experiment are valid entry points into the same run and artifact system.

This specification describes intended behavior. It does not claim that the studio, adapters, browser integrations, or performance targets have been implemented or tested.

## 2. Relationship to existing Theorem work

The supplied generalized procedural-engine handoff establishes a domain-neutral inverse/forward loop: evidence becomes parameters with confidence; parameters and domain priors generate form through a domain-defined fidelity ladder. It specifies content-addressed glTF by reference, SceneOS as an interactive consumer, and headless Blender as a tool-path renderer. These decisions remain authoritative for that engine. [S1]

Studio becomes an authoring and observation surface for that capability. It must not create a parallel procedural engine, a second provenance system, or a competing canonical scene format. A procedural domain is one execution provider that Studio can host.

The broader studio also handles non-spatial computation. Metrics, tables, time series, state machines, and agent traces retain their own typed artifact formats. They are not encoded into glTF. Conversely, a terminal wireframe is a derived presentation of scene geometry; it does not replace the glTF output or its provenance.

The SDK defines the bindings and common contracts for application identity, capabilities, operation envelopes, host access, storage profiles, search contributions, view lifecycle, theming, and animation integration; the existing domain owners retain their authority. The IDE owns source-editing and language-intelligence presentation, build/test navigation, and Git presentation. Studio owns experiment semantics, simulation-provider adapters, run controls, and comparison views. Existing backend owners remain authoritative beneath those surfaces.

The inspected `theorem-apps` implementation already defines durable run/result records and persistence under `theorem.artifact-runtime/1`. `AppService` and `GraphAppsStore` own Apps lifecycle/storage; source revisions remain with the document or admitted Git owner, and long-running work remains with its existing handle owner. Studio extends and consumes those contracts. It does not introduce a parallel simulation database or substitute its own journal. The source explicitly identifies retention/sampling and an engine that implements checkpoints as work still to be built. [S6]

## 3. Workspace and interaction rules

The immersive workspace remains the approved Rex-like arrangement: the left application rail and tightly adjacent working panes. Studio adds no global title, app tab bar, shared composer, avatar roster, or attention dashboard.

Inside a Studio pane:

- The viewport occupies the available working area by default.
- A compact local strip identifies the experiment and exposes relevant run controls. It may share the pane’s title area where the host supports that integration.
- Parameters open as a local inspector or small contextual control surface. The inspector can be closed without affecting the experiment.
- The graph, source, metrics, and recording views open on request. They can replace the pane content, split within the application, or open as sibling workspace panes through the host.
- A small status line shows acknowledged state, simulation time or progress where meaningful, and the active rendering mode.
- Errors appear at the affected parameter, node, operation, or run. Detailed receipts are available on request.

The layout must remain intelligible with only one view open. A user does not need to arrange a dashboard before changing a parameter or starting a run. Large empty regions inside the viewport remain legitimate simulation space.

Keyboard and pointer interaction are equally supported. The application registers commands with Search Everywhere and displays shortcuts in contextual menus. Numeric fields support typing, increment/decrement, and constrained dragging when appropriate. No modal editor knowledge is required.

Direct terminal entry remains local to the active application or its attached shell. If a simulation exposes a command prompt, that prompt is part of the simulation application and invokes its typed commands. Studio does not add a conversation composer underneath every pane.

Theo remains an independent expressive presence near relevant work, able to move through the workspace. Presence cannot obscure active inputs, intercept graph drags, change simulation state, or substitute for a run-status indicator.

## 4. Representative workflows

### 4.1 Explore and preserve a fractal experiment

A user opens the Fractal Explorer template. The viewport displays a computed result using the available cell renderer. The inspector exposes family, center, scale, iteration limit, and palette. Changing family, mathematical center/scale, or iteration limit produces a new revision-bound computation request. A temporary resampled preview is explicitly provisional. A palette-only change may reuse the computed scalar field when the selected algorithm declares that dependency separation. A preview can refine progressively, but each visible frame identifies the parameter revision that produced it.

The user opens the source in the IDE, modifies the coloring function, builds a new version, and runs it alongside the earlier version. A comparison retains both parameter sets and build identities. Saving the experiment preserves source references, parameters, renderer choices, and result references. Exporting an image preserves its dimensions and renderer metadata without changing the simulation’s numerical definition.

Fractouille is a useful interaction reference: its published application supports several fractal families, interactive navigation, image/video export, and an optional Sixel mode. These features inform the template; they do not imply that the native application already runs in Ratzilla. [S2]

### 4.2 Inspect a procedural reconstruction

A user opens a reconstruction produced by the generalized procedural engine. The coarse form appears first. Selecting a feature reveals its parameter values, supporting evidence, confidence, prior contributions, and outstanding fidelity obligations. A richer tier may arrive later without moving the user’s camera or replacing their selection.

Changing a parameter creates an explicit override in a new experiment revision. The original inferred value and evidence remain inspectable. The user can compare the generated form with the previous revision and open the same glTF artifact in SceneOS or request a headless rendered image. All representations refer to the same output identity; presentation differences do not create competing geometric truth. [S1]

### 4.3 Run a bounded agent experiment

A user opens an evaluation template with a defined environment, initial conditions, available actions, stop conditions, and metrics. They choose an agent/configuration and a storage profile through the existing capability configuration surface. The studio presents the environment and the actual run trace.

The user pauses at a decision boundary, inspects the observation and selected action, then forks from a supported checkpoint with one changed variable. An agent can request the same fork or parameter sweep through the SDK. Results show per-run provenance and aggregate statistics with sample counts; one attractive animation is not evidence of a successful evaluation.

Live external calls make an experiment potentially nondeterministic. Their recorded observations and outcomes can be replayed; re-invoking an external model or service is a new run. The studio does not silently treat that new execution as the same experiment result.

### 4.4 Inspect results from the first Nushell integration

Before the full Studio ships, a user can open the first-party Nushell profile in a workspace terminal and inspect existing experiment/run/result records through the SDK's Theorem command bridge. Nushell supplies structured pipelines and script execution; the proposed bridge supplies authorized Theorem data and operations. Neither this command bridge nor its Studio bindings are claimed as existing Nushell features. [S9]

The first useful flow is read-only: query a bounded set of runs, select metrics, compare their declared units and sample counts, and open an exact result through its existing artifact/view target. A saved `.nu` script preserves that inspection as editable source. A table or optional local `tui` view can present the same data. The user types directly into the terminal; the flow introduces no shared composer, workspace heading, or permanent dashboard.

The next flow submits a bounded experiment through the admitted run owner, receives its run identity, and observes the result from Nu or Studio. A shell loop is not the durable sweep scheduler. Closing the inspection, interrupting its observation stream, or exiting a local TUI does not cancel an independently owned experiment. An explicit Stop operation targets that run and reports the actual owner outcome.

This first profile runs Nu as a supervised native or remote process under the existing terminal/execution owner. Its output can be displayed in the browser terminal. That topology establishes no claim that the Nu engine or `nu-tui` runs inside Ratzilla/WASM. The embedded browser Studio remains required by M0c and SIM-002.

## 5. Identity and durable data model

The SDK’s application package, installed version, instance, view, resource, run, and agent identities remain distinct. Studio adds the following domain records.

| Record | Meaning and ownership |
| --- | --- |
| Experiment definition | Durable source of configuration: engine/provider, parameter schema, source/build references, graph definition if any, inputs, outputs, and reproducibility policy. Authored through the document/App owners; an experiment adapter validates its domain meaning. |
| Experiment revision | Immutable committed definition. A mutable editor draft is not a runnable revision until validation succeeds. |
| Build | Executable or provider-resolved implementation plus content digest, toolchain/lock references, target, and compatibility declarations. Owned by the existing build service or provider. |
| Run manifest | Existing `ArtifactRun` plus versioned, referenced experiment inputs: exact source, engine, input digests, time domains/axes, and parent references. Extra domain inputs describe limits, numerical profile, and random streams without silently changing the core schema. |
| Run | Existing run identity and handle-owned lifecycle, independent of how many views are attached. |
| Checkpoint | Existing `CheckpointRef` and verified blob at a recorded moment, bound to the engine kind/version/executable and checkpoint codec. |
| Recording | Existing ordered `TraceChunk` records and verified blobs, with referenced observations/results sufficient for the declared playback mode. |
| Result artifact | Existing `ResultRef`, with computed/captured provenance distinguished; exact subject, selection, and presentation binding use `SubjectRef`, `SelectionRef`, and `ContextBinding`. |
| View state | Camera, pan/zoom, selection, inspector visibility, graph placement, and timeline position. Normally local to a view. |
| Comparison | Durable selection of run/result identities and comparison settings. It references results rather than copying their authority. |

An experiment can save an intentional graph arrangement as authored presentation metadata. Moving a node in an ordinary view does not modify computational semantics or invalidate a run. Parameters that affect computation, such as a domain’s physical camera sensor, are explicitly part of the experiment schema; ordinary viewport camera movement is not.

A persisted run manifest includes the actual resolved inputs, not merely a mutable reference to “latest.” It records missing or unpinned dependencies as an explicit reproducibility limitation. Source secrets, access tokens, and host-specific credential material never enter portable bundles.

Preserve the existing canonical wire rules: counts, observation indices, and times cross JSON as `IntegerText`; physical time declares an axis with exact rational scale; content IDs use the shared Rust/TypeScript canonical JSON and digest implementation. Do not introduce ordinary JavaScript numbers for large counters or a second hashing convention. A document-backed run need not be installed or released as an application merely to be recorded. [S6]

## 6. Execution-provider contract

Each execution provider declares a versioned capability descriptor. Logical operation names below describe the required behavior; implementation must bind them through existing SDK and backend contracts rather than invent a second command bus.

The descriptor states supported parameter and result schemas, available target profiles, execution kind, numerical profile, checkpoint support, replay modes, input boundaries, pause/cancel semantics, and resource requirements. A provider must distinguish a one-shot transform, a stepped simulation, and an external asynchronous job. Reuse existing artifact `OperationDescriptor` fields and recovery vocabulary (`rerun`, `input-replay`, `checkpoint-restore`, `reopen`, qualified `x-…` extensions), together with the engine's declared `reset`, `step`, `run-until`, `inspect`, `schedule-input`, `checkpoint`, `restore`, and `replay` capabilities. An absent claim means unsupported. [S6][S7]

| Operation | Required behavior |
| --- | --- |
| Validate definition | Return structured diagnostics tied to source spans, graph elements, or parameter paths. No execution side effects. |
| Prepare run | Resolve immutable inputs and build/provider versions; return a runnable manifest or actionable capability diagnostics. |
| Start run | Accept a manifest once under the SDK’s idempotency rules and return the authoritative run identity. |
| Submit input | Validate a typed input against the current run state and report the accepted boundary or rejection. |
| Pause / resume | Act only where the provider supports it; acknowledge the actual resulting state. |
| Step | Advance a paused stepped provider by an explicit bounded number of ticks/events. |
| Checkpoint | Produce a resumable snapshot when supported, with its exact boundary and compatibility requirements. |
| Cancel | Request termination; distinguish request acceptance from confirmed termination and any uncertain external effects. |
| Observe | Subscribe to ordered lifecycle, input, diagnostic, metric, and artifact events. |
| Replay / fork | Open a declared playback mode or create a new run from a compatible checkpoint and new manifest. |

SDK operation outcomes use `completed`, `accepted`, `rejected`, `conflict`, `cancelled`, `failed`, and `uncertain`. A successful `accepted` response to `start` is not a completed simulation. These operation outcomes are separate from the run lifecycle.

The existing authoritative run owner, or its explicit simulation-provider adapter, serializes accepted state changes for that run. Studio adds no competing run-controller state machine. The client does not assign its own trusted actor or capabilities. Every mutation includes the relevant expected revision or run generation. Duplicate requests resolve to the existing operation result where the SDK promises idempotency; provider-specific external side effects cannot be claimed exactly once without corresponding backend support.

Runtime discovery and invocation need an actual admitted connection to the domain owner. An Apps descriptor existing in a registry is not proof that every agent gateway can call it. The existing page/client operation bridge is limited to read and presentation operations; Studio must use the domain owner for execution or external mutations rather than widen that bridge. [S6][S8]

## 7. Run lifecycle and input boundaries

Run states are `preparing`, `running`, `pause_requested`, `paused`, `resume_requested`, `cancel_requested`, `completed`, `cancelled`, `failed`, and `unknown`. Providers may expose a local `waiting_for_input` condition without introducing a global “Needs you” queue. `unknown` means the host cannot establish the execution outcome; it must not be displayed as successfully stopped.

A provider declares which state transitions it can perform. An asynchronous render job may support cancel without step or pause. An in-process numerical engine may support pausing only between ticks. A remote simulation may take time to acknowledge a boundary. Controls reflect these capabilities and pending states honestly.

Runtime parameter changes enter a scheduled input stream. The owner validates them, assigns a sequence, and reports the effective tick or event boundary. The preview inspector can show a pending value, but it must also show the acknowledged value until the change takes effect. Several rapid slider updates may coalesce before acceptance; accepted recorded inputs cannot disappear from history.

Pause stops advancement at a safe boundary. Rendering and inspecting the paused state remain possible. Resume continues from that state. Cancel stops future work when the backend confirms termination; it does not imply rollback of an external action already committed. A run cannot enter `completed` merely because its pane closed or a presentation effect finished.

On reconnect, a view fetches an authoritative snapshot and resumes events from a cursor. Missing events trigger resynchronization. The view must not infer that elapsed wall time means ticks executed. If the runtime died, restart and resume are distinct operations; only a compatible checkpoint allows resume.

## 8. Clocks and reproducibility

Studio maintains three distinct clocks:

| Clock | Authority and use |
| --- | --- |
| Simulation clock | Provider-owned logical ticks, event sequence, or modeled time. Determines computational state. |
| Presentation clock | View-owned frame cadence and interpolation. Determines how acknowledged state is displayed. |
| Interface-effects clock | Host-provided time for finite transitions and highlights; the ongoing presence/behavior host retains ownership of its animation. Determines decorative feedback without a second presence scheduler. |

Wall-clock timestamps are additional observations used for latency, external-event capture, and scheduling metadata. They are not an implicit replacement for simulation time.

Pausing decorative animation must not pause a numerical experiment. Hiding a pane must not change the simulation’s outcomes. Lowering viewport frame rate must not change the step count. A simulation that deliberately consumes elapsed wall time must declare that dependency and record sufficient timing inputs for its claimed replay mode.

Reproducibility is a declared, tested capability with three supported claims:

1. **Recorded playback:** replay stored events/snapshots without re-running their external effects. It reproduces the recorded history within the available recording fidelity.
2. **Deterministic recomputation:** identical pinned inputs and compatible execution profile produce identical defined outputs. The provider specifies the comparison boundary, such as state digest or canonical artifact bytes.
3. **Statistical repetition:** repeat a stochastic or externally dependent experiment under recorded configuration and report the distribution. It does not promise byte-identical output.

These product claims map onto the existing `ArtifactRun` reproducibility vocabulary: `deterministic`, `recorded`, and `nondeterministic`. The adapter preserves the canonical field and uses `deterministic` only for a qualified recomputation claim; recorded inputs/results support `recorded` as the engine contract permits. Statistical repetition is an evaluation policy over the relevant runs, stored in referenced experiment/evaluation configuration, not a new value silently added to `ArtifactRun`. Sampling a stochastic model with a pinned pseudorandom stream can still qualify for deterministic recomputation of that specific run; sampling policy and repeatability are separate properties. [S6]

Deterministic recomputation must pin random algorithm/stream allocation, seed, engine/build version, input ordering, numerical precision, and relevant parallelism rules. A seed alone is insufficient. CPU and GPU targets may have different reproducibility profiles. Cross-platform equivalence is tested only for the profiles that claim it.

The procedural-engine handoff’s identical-input glTF byte identity remains a specific requirement for that engine’s canonical output. Canonical ordering and serialization belong at its output boundary; terminal frame buffers and lossy wireframe derivatives are not the comparison target. [S1]

## 9. Rataflow graph integration

Rataflow is the preferred candidate for the SDK’s interactive graph view. Studio consumes that adapter for graph layout and input; it owns the meaning of nodes, ports, edges, and execution. Rataflow’s documented features include node interaction and backend-independent input, with a Ratzilla browser example. Integration still requires the SDK’s dependency, theme, input, and accessibility checks. [S3]

The graph schema defines stable element IDs, node kind/version, typed input/output ports, parameter schemas, edge compatibility, explicit execution dependencies, and diagnostics. A renderer position is not an execution order. Connecting two nodes creates an edge only after the owner validates the current graph revision and port types.

The first executable graph profile is a directed acyclic dataflow graph with explicit inputs and outputs. Cycles are invalid in that profile. Bind operation graphs through existing Apps composition validation and invocation where the supported contracts match. Its program projection is not evidence of universal graph execution, and its parked Jobs have specific resume limitations. A simulation-specific scheduler belongs to a declared execution provider when those contracts do not match. Later profiles may support stateful feedback only through explicit delay/state nodes with specified scheduling and initialization. A visually connected loop never acquires accidental semantics from paint order. [S6]

A graph edit is a transaction against an expected definition revision. A failed or stale edit remains a visible draft with diagnostics; it cannot silently change the running experiment. Deleting a node explains the affected connections and returns a reversible authored-state operation where available. Existing runs retain their original graph revision.

Keyboard users can enumerate nodes, inspect ports, select a compatible target, connect/disconnect, and open diagnostics through semantic controls. Pointer dragging is an alternative. Auto-arrange is an explicit command and preserves the user’s selection. Live execution cannot rearrange the graph underneath someone editing it.

Execution overlays show observed events with run identity and sequence. Edge pulses may indicate recorded data movement, but their duration and speed are presentation choices. No pulse is evidence of an operation that has not occurred. A quiet static mode provides identical state information without motion.

Node graphs are also useful for inspecting procedural dependencies and evaluation flows. The studio does not turn unrelated agents into a collaboration graph merely because they share a workspace.

## 10. Rendering profiles and portable outputs

The execution provider emits typed state or artifacts. Renderers consume those outputs through adapters. The studio chooses a supported renderer for the current view and shows the selected mode. A renderer failure can leave the run alive with its logs, metrics, and artifacts accessible.

| Rendering profile | Intended use | Required boundary |
| --- | --- | --- |
| Cell / Braille | Portable terminal plots, fractals, fields, lightweight geometry | Ratatui buffers; semantic descriptions and inspectable values alongside pixels/cells. |
| Wireframe | Lightweight spatial inspection | Derived vertices/edges and camera state; canonical scene artifact remains referenced. |
| SceneOS | Rich interactive inspection of generated scene IR | Existing glTF-by-reference consumer contract. |
| Headless image/video | Durable exports and agent-readable visual results | Existing artifact/job contract; renderer version and export settings recorded. |
| Bevy camera adapter | Optional scenes or simulations already using Bevy | Explicit engine and GPU/runtime profile; no mandatory Bevy dependency for ordinary Studio use. |
| Terminal graphics protocol | Optional richer output in compatible PTY terminals | Capability detection and explicit fallback; no unsupported escape sequences sent to ordinary views. |

`ratatui-wireframe` is a candidate for the lightweight projection path. Its current manifest uses Ratatui 0.30; its README describes Braille projection and a separate optional graphics-protocol path. The glTF-to-wireframe conversion is our adapter work, not a documented feature of that library. [S4]

`bevy_ratatui_camera` renders Bevy camera frames into character-based Ratatui widgets and documents GPU-backed image/depth readback. Its inspected manifest uses Bevy 0.17 and Ratatui 0.29. That dependency boundary must be resolved before in-process reuse; a worker/process adapter may be preferable. Browser compatibility is a separate qualification. [S5]

Sixel or another native terminal graphics protocol is not the browser rendering contract. Ratzilla renders the embedded application through its browser backend. Native PTY applications, embedded WASM applications, SceneOS views, and headless jobs have different runtime capabilities even when the user opens them in adjacent panes.

## 11. Animation and expressive feedback

Studio uses the SDK’s animation abstraction for focused transitions, selected-node emphasis, short result feedback, and optional ambient expression. It does not embed a second global animation scheduler.

Effects receive bounded, read-only render inputs and produce presentation changes. They cannot invoke a tool, change a simulation parameter, advance a tick, consume an agent budget, or mark an operation successful. A completion effect starts only after the corresponding authoritative completion event.

The library-selection decision belongs to the SDK. A portable Ratatui-buffer implementation can back browser and native targets. Glyphfx may be offered as an optional qualified effect pack; its native dependencies must not become a prerequisite for the browser studio. An effect unavailable on one target falls back to a static state or supported implementation without losing information.

Reduced motion disables decorative movement and animated graph edges. Scientific motion is separately controllable because it can be the subject of the experiment. The user can pause visual playback, inspect a frame, or choose static telemetry while computation continues. This distinction must be understandable in the local controls.

Effects have bounded duration, clipping, frame budget, and cancellation. They cannot animate the insertion point, obscure a selected value, take keyboard focus, or move a control during a drag. Color comes from the resolved application theme; simulation palettes are explicit content settings and remain user-editable.

## 12. Source, graph, and parameter authoring

The IDE opens source associated with an experiment using the existing document authority. Studio never holds a second editable copy of that source. A run references an acknowledged source/build revision, and its inspector can navigate back to the exact version.

For the first release, graph-defined and code-defined experiments have explicit ownership:

- A graph-defined experiment stores the graph as canonical authored data and may generate code as a derived build input.
- A code-defined experiment stores source as canonical and may publish an inspectable graph projection.
- Parameter schemas can be shared between both.

Arbitrary bidirectional code-to-graph round-tripping is not promised. If a projection is read-only, the interface says so. Editing derived generated code requires an explicit conversion to a code-owned experiment or an override mechanism supported by that generator.

A successful build is retained or registered as an immutable development build/revision. Release or publication remains an explicit action through its existing owner. Hot replacement is provider-qualified: a provider must declare whether it can preserve state across that particular schema/build transition. Otherwise, applying new code starts a new run from initial inputs or a checkpoint compatible with the existing engine pins. A future migration path must publish explicit new provenance and cannot weaken the existing restore compatibility check. Failed builds leave the last successful run and its provenance intact.

### 12.1 Nushell scripts, result views, and bounded experiments

The SDK owns the Nu command bridge, type conversion, capability discovery, authorization binding, invocation receipts, and execution profiles. Studio contributes its domain schema and actual owner-backed operations through those shared contracts. A command name or a Nu record is not a new authority. Ordinary Nu external commands retain their admitted process permissions; the first shell profile is not a capability-only sandbox. Automated Code Mode use follows the SDK's separate qualification gates.

Use the following contract for Studio integrations:

| Surface | Required behavior |
| --- | --- |
| Structured query | Return exact run/result/resource references, revisions, units, sample counts, inclusion policy, missing-value meaning, and provenance. Paging and query scope are explicit. Filtering display columns must not turn a selected row into an unidentifiable text fragment. |
| Value conversion | Follow the SDK's loss-aware mapping. Preserve `IntegerText`, exact time axes, large counters, content digests, and identifiers through filtering and export; never silently coerce them into an inexact numeric representation. |
| Saved analysis | Preserve acknowledged `.nu` source and module/plugin/runtime identities with resolvable input references. Saving a script is source authoring; durable execution, application registration, and publication use their existing owners when requested. |
| Bounded sweep | Resolve an immutable experiment revision, inputs, source/build and provider versions, parameter combinations, random-stream policy, individual iteration identities, concurrency/output/time budgets, and declared external effects before admission. Existing run owners enforce execution and limits. |
| Observation | Distinguish a query snapshot from refresh or subscription. Qualify the pinned Nu version's stream behavior; define ordering, cursor/resynchronization, bounded buffering, partial rows, and producer cancellation. Presentation refresh does not re-execute the experiment. |
| Local TUI | Compose optional widgets within the shell application's pane. The first integration uses Nu's command surface; its internal Rust TUI crate is not assumed to be a stable SDK widget API or a Ratzilla backend. Host pane management remains with Theorem. |
| Headless inspection | Treat `tui debug` as execution that may consume input and run a hook, not as a pure screenshot operation. Use bounded recorded fixtures and admitted read-only hooks for tests. A layout dump proves neither resource identity nor live owner state. |

Nushell documents composable TUI builders, terminal execution, streaming input, and a headless inspection command. Its documented behavior can stop an upstream producer when the TUI closes; therefore an experiment that must survive the view is first admitted to the real run owner, and only its observation stream feeds the TUI. A completion status comes from that owner, never from a successful terminal exit or a finished animation. Version-specific stream limits and lifecycle behavior are qualification inputs, not Theorem's durable recording policy. [S10]

For a recorded experiment, retain the script/runtime/module versions and resolved input set in the manifest's existing references or versioned extension. Native command effects, external model calls, and provider responses retain their real provenance and effect boundaries. Replaying captured rows can reproduce a recorded analysis view; rerunning the Nu script may issue new effects and is a new execution. Existing deterministic, recorded, and statistical claims in §8 still apply.

A Nu pipeline may be shown as a source-linked inspection graph when the adapter can prove its relationships. Arbitrary scripts, closures, loops, and external processes do not become a validated Rataflow execution graph automatically. Authoritative graph/code ownership remains as defined above.

## 13. Agent access and human control

Agents discover Studio through the same operation and resource descriptors used by the interface. They can inspect schemas, change definitions, request runs, subscribe to metrics, checkpoint, compare, and publish result artifacts according to their granted capabilities. Terminal scraping is not the primary integration path for these first-party operations.

Agent mutations include expected revisions. A human edit that changes the same experiment before an agent applies a proposal produces a conflict or revalidation, not silent overwrite. Input arbitration and write fencing follow the SDK and existing workspace policy; selecting or inspecting a graph does not by itself cancel a running agent.

The studio distinguishes observation, simulation of an action, and execution of an external action. An evaluation environment can use mock providers or recorded fixtures, clearly identified in the run manifest. Enabling a live service uses the normal Theorem capability and authorization boundary. A simulated “send” event must never be mistaken for a real external message.

Agents can build new experiment packages through the IDE and SDK scaffold. Generated code runs in the appropriate isolated host with scoped services and enforced limits. Appearance, persona, and animation configuration never grant execution capabilities.

### 13.1 Presence redesign and agent interaction

Studio integrates with the agent-presence redesign underway; it does not replace Theo's expression engine or define a new presence runtime. The app contributes stable semantic targets for nodes, ports, parameter paths, source spans, result subjects, run identities, and exact recorded moments. Targets are derived from acknowledged resource IDs and revisions, not transient screen coordinates.

Each attached view resolves visible target bounds through its current scroll, zoom, pan, split, and viewport transforms. The presence layer can highlight an intended parameter edit or graph connection and display the agent's actual proposed action. A target outside the visible region remains a semantic reference; the system does not invent an on-screen location, steal focus, or pan the user's view to it. Following an agent is opt-in and can be stopped immediately by ordinary view interaction.

The intent record can carry existing goal, task, and criterion references when they exist. This allows a user to inspect why an agent is changing a parameter, which evaluation it is trying to improve, and what result would satisfy the criterion. Intent/progress phases such as proposed or applying remain separate from the SDK's logical operation outcomes: `completed`, `accepted`, `rejected`, `conflict`, `cancelled`, `failed`, and `uncertain`. Presence reflects actual owner events and preserves richer owner-specific details. A visible pre-action highlight may precede an admitted operation, but it is not an approval and its animation does not authorize or complete the action.

Human input into the same controlled target or branch fences subsequent conflicting agent writes according to the SDK's interaction policy. Reading a different run, moving a camera, or selecting an unrelated node does not stop all agents. In-flight atomic work follows its owner-defined boundary; the interface does not claim that a decorative pause rolled back a committed effect. Success effects wait for the owner receipt.

A goal/criterion graph can be opened as an optional inspection view when actual typed relationships exist. It must identify the underlying relationship types and run context. Merely sharing a terminal workspace never creates an asserted dependency, shared goal, or collaboration relationship.

Nu-backed views participate through the same presence contract. A qualified adapter binds selected rows and widgets to actual run/result/resource identities, acknowledged revisions, goal/task/criterion references, and the current pane geometry. Display row numbers and `tui debug` rectangles alone cannot establish those bindings. If no semantic adapter is available, presence may indicate the terminal and known operation while reporting finer targets unavailable. It does not infer success, invent a resource target from screen text, or start a second expression/movement host. Human input retains the same target-scoped fencing and protected-input regions.

## 14. Storage and portable experiments

RustyRed is the default intended storage provider where the host supports the required features. Studio requests typed storage capabilities from the SDK rather than opening an arbitrary database directly from a renderer. Configurable storage profiles may support evaluation across different setups, but each profile declares its actual consistency, query, snapshot, and export capabilities.

A storage comparison pins provider configuration, schema/migration version, dataset snapshot, workload, and measured environment. Switching a profile creates a distinct experiment configuration. It does not silently move an active run’s state or claim equivalent semantics across databases.

A portable experiment bundle contains definition revisions, source/build references and lock information, declared capabilities, input snapshots or resolvable content references, graph schema, parameter schemas, run manifests, results, and provenance. It states whether it is self-contained or requires external artifacts. Import validates versions and references before offering execution.

Large artifacts remain referenced with content hash, byte size, media/schema type, and access information resolved by the host. Portable export includes the authorized bytes when a self-contained bundle is requested. Credentials and machine-specific paths are replaced with unresolved capability requirements. A missing artifact is shown as missing, not silently regenerated under different inputs.

The inspected Apps artifact-blob writer accepts blobs up to 1 MiB and verifies bytes before accepting the record. Studio cannot send an unbounded video or checkpoint through that path. M0 must qualify the bounded first-slice artifacts and report the size limit. Before enabling larger assets, select a supported large-artifact owner or implement a versioned chunk/index representation whose referenced bytes are all verified before publication. The existing limit must not be bypassed or silently treated as unlimited. Retention and sampling need an explicit owner policy; a run cannot advertise exact replay for data that was never retained. [S6]

## 15. Recording, replay, comparison, and forks

Recording starts with a run manifest and an initial snapshot where available. The event stream includes accepted inputs, observed external responses, lifecycle transitions, diagnostics, metrics, artifact publication, and checkpoint references. Presentation-only pointer movement and effect frames are omitted unless the user explicitly records a presentation video.

Use existing append validation: trace chunks are contiguous and immutable; retrying an identical chunk is idempotent, while a different chunk at the same sequence is a conflict. The host stores and verifies bytes before referencing them. Checkpoint publication requires a recorded moment and the declared codec. A fork that restores a checkpoint preserves the existing kind/version/executable/codec compatibility check and requires the restore capability. [S6]

The timeline identifies whether it is inspecting live state, recorded playback, or a paused run. Scrubbing playback never issues historical external actions. Selecting a historical point does not move the live run backward. Resolve exact recorded moments through the existing subject/observation resolver; if the moment is not held, show that reason rather than substituting the latest state. Returning to live state is explicit and preserves the user's selected historical comparison. [S6]

A fork creates a new run identity and records its parent checkpoint, definition/build compatibility, changed parameters, and new seed policy. It does not mutate the parent recording. If a checkpoint cannot support the requested change, the provider explains whether a fresh run is required.

Comparisons expose units, sample counts, missing data, run status, numerical profile, and input differences. Aggregates exclude incomplete runs only under an explicit stated rule. Exported tables preserve that rule and raw result references. A parameter sweep is a bounded set of individually identified runs, with concurrency and resource budgets owned by the host.

## 16. Performance, responsiveness, and failure behavior

The implementation records a reference machine, browser/runtime, and fixture for performance qualification. Initial targets are local input acknowledgement/feedback within 50 ms at the 95th percentile, matching the SDK, and a 33.3 ms active-view frame budget for the selected 30 fps baseline. Hosts selecting 60 Hz use the SDK's 16.7 ms frame budget. Computation and remote-result latency have separate measured budgets; local acknowledgement must not wait for them. Producers outpacing renderers must not create unbounded queues. These are release targets, not measured claims.

The renderer may coalesce intermediate presentation snapshots. It may not discard accepted inputs, lifecycle outcomes, or artifact publication receipts. Metrics can use a declared sampling/aggregation policy; exports state its resolution. Large traces and graphs require viewport culling, paged retrieval, and bounded caches.

Background views stop decorative animation and reduce presentation work. Their runs continue according to the run owner’s policy. CPU/GPU quotas, wall-time budgets, output-size limits, and maximum concurrent runs are enforced outside the view. A task that exceeds a budget yields a truthful stopped/failed state with the artifacts retained according to policy.

A disconnected view, crashed renderer, failed build, unavailable GPU, incompatible checkpoint, corrupt recording, and exhausted storage each have distinct recoverable states. Recovery never invents missing measurements. A fallback renderer identifies its limitation while keeping parameters, metrics, source navigation, and available artifacts usable.

## 17. Implementation sequence

### M0a — Nushell shell and structured result inspection first

Start with the SDK's supervised native/remote Nushell profile in the existing terminal workspace. Bind one real, admitted read operation to existing run/result records and prove a bounded query, exact result opening, saved analysis source, and an explicit snapshot state. Preserve supported shell choices. A small local Nu TUI follows once its input, theme, stream, and lifecycle behavior is qualified. This deliverable has useful behavior before the full visual Studio is complete; it is identified as a shell integration.

### M0b — One owner-backed bounded operation

Submit one bounded experiment through the real domain/run owner and retain the source, dependency, input, parameter, and iteration identities. Observe it from Nu, stop observation, then reopen the authoritative result. Confirm that an explicit run cancellation is distinct from interrupting the shell pipeline. Start with an already admitted operation; if the required provider is absent, implement that owner binding before enabling submission. A raw shell loop does not substitute for missing durable execution.

Complete the shared M0b demonstration with a saved `.nu` run/result inspector and a qualified local TUI that retains exact source/result bindings. Its explicit snapshot or observation state, theme, input and producer lifecycle must meet the SDK gate before the broader interface work. Closing it is not proof that every producer has already terminated; process-owner confirmation supplies any stronger guarantee.

### M0c — Shared contracts and browser/headless Studio proof

Bind Studio to the SDK lifecycle, operations, theme, storage, and search contracts. Map experiment schemas onto the existing run/checkpoint records and versioned extensions. Prove one bounded computation through the Ratzilla browser path and a headless host path. Record dependency versions and target-specific limitations. The native Nu deliverable does not satisfy or remove this browser gate; it does not require porting Nu or `nu-tui` to WASM to complete it.

### M1 — Fractal Explorer vertical slice

Ship one real template with typed parameters, viewport, cancellation, source navigation, immutable run manifests, an image artifact, save/reopen, and a bounded parameter sweep. Reuse qualified computational code where appropriate; avoid making the native Fractouille executable the embedded runtime. This slice proves that a person and an agent can operate the same useful application.

### M2 — Procedural engine integration

Connect an existing generalized-engine domain through the established backend capability. Show its fidelity tiers, evidence/confidence, overrides, canonical glTF reference, and provenance. Open the same artifact in SceneOS and the headless rendering path. Preserve the engine’s own acceptance gates for the building domain and a second domain. [S1]

### M3 — Graph authoring and durable replay

Add the Rataflow adapter, typed DAG profile, keyboard equivalents, validation, definition transactions, recorded playback, checkpoints, and forks for a provider that supports them. Demonstrate a graph-to-build-to-run flow without code/graph ownership ambiguity.

### M4 — Bounded evaluation environments

Add one controlled environment with explicit actions, observations, stop conditions, metrics, and recorded external-input behavior. Support reproducible sweeps and storage-profile comparisons only for qualified providers. Integrate existing harness evaluation machinery; do not build a separate agent policy/training system inside Studio.

Bevy scenes, richer terminal graphics, feedback graph profiles, generalized hot reload, distributed simulation, and broad domain catalogs follow these proofs. Their capability declarations keep incomplete features out of ordinary working flows.

## 18. Acceptance cases

These are release-gate scenarios. They should become targeted integration tests, fixtures, and interaction checks rather than tests that merely mirror implementation details.

| ID | Scenario and required result |
| --- | --- |
| SIM-001 | Open Studio in the approved workspace: viewport fills its pane; no global composer, title, tab strip, or avatar roster is introduced. |
| SIM-002 | Open the Fractal Explorer in Ratzilla: parameter changes produce real computed output through the supported browser runtime. |
| SIM-003 | Open the same experiment headlessly: a typed operation produces a real result artifact without UI automation. |
| SIM-004 | Change a parameter rapidly: pending values are distinguishable, accepted inputs retain ordered history, and every frame is associated with its producing revision. |
| SIM-005 | Run one experiment with two views: closing either view leaves the authoritative run and remaining view intact. |
| SIM-006 | Hide a view or disable animation: deterministic simulation outputs and step count are unchanged. |
| SIM-007 | Pause a stepped provider: state changes to paused only after the declared safe boundary is acknowledged; step advances exactly the requested bounded amount. |
| SIM-008 | Cancel a remote job: pending cancellation, confirmed cancellation, and uncertain outcome remain distinguishable. |
| SIM-009 | Disconnect and reconnect: a snapshot plus event cursor restores authoritative state; a gap triggers resynchronization. |
| SIM-010 | Recompute a deterministic fixture under its declared profile: canonical state/artifact comparison passes. Change an unqualified profile and the UI withdraws the equivalence claim. |
| SIM-011 | Replay a recording containing external actions: no live external action executes during playback. |
| SIM-012 | Fork a supported checkpoint: a new run references its parent and modifications; the parent history remains immutable. |
| SIM-013 | Load an incompatible checkpoint: the provider returns a specific compatibility diagnostic without attempting a silent resume. |
| SIM-014 | Edit a graph edge with a stale revision: the owner returns a conflict and preserves the acknowledged graph. |
| SIM-015 | Connect incompatible ports or introduce a cycle in the DAG profile: validation identifies the elements and prevents execution of the invalid revision. |
| SIM-016 | Move graph nodes or pan the graph: computation semantics and the active run manifest remain unchanged. |
| SIM-017 | Use only keyboard/semantic controls: select nodes, inspect ports, connect a valid edge, and navigate a graph diagnostic. |
| SIM-018 | Observe execution overlays: every semantic pulse is tied to an observed run event; reduced motion conveys the same state without pulses. |
| SIM-019 | Open a procedural result: parameter evidence, confidence, prior contributions, conflicts, and fidelity obligations remain inspectable. |
| SIM-020 | Open one procedural glTF in multiple renderers: all refer to the same canonical artifact; a wireframe derivative does not replace it. |
| SIM-021 | Export a headless image/video: artifact metadata includes renderer version, settings, dimensions, and source run/result references. |
| SIM-022 | Remove GPU or graphics-protocol support: a qualified fallback or precise capability explanation appears without corrupting the run. |
| SIM-023 | Edit source in the IDE and rebuild: Studio runs a pinned acknowledged version; an unsuccessful build preserves the previous run. |
| SIM-024 | Request unsupported hot replacement: Studio offers the provider-supported new-run/checkpoint path instead of pretending state migrated. |
| SIM-025 | Human and agent edit the same definition: revision checking prevents silent overwrite and returns an actionable conflict. |
| SIM-026 | Execute a simulated external action: the run explicitly identifies the mock/recorded provider and causes no live side effect. |
| SIM-027 | Export and import a self-contained experiment: definitions, source references/bytes, artifacts, and provenance validate; no credential material is included. |
| SIM-028 | Switch a storage profile for an evaluation: the new run records the profile and dataset snapshot; an active run is not silently migrated. |
| SIM-029 | Compare completed, failed, and partial runs: sample counts, inclusion rules, units, and missing results are visible and preserved in export. |
| SIM-030 | Producer outpaces renderer: presentation updates coalesce within bounds; accepted inputs and terminal outcomes are not lost. |
| SIM-031 | Exceed a declared resource budget: host enforcement terminates or suspends as specified, retains truthful outcome, and keeps useful artifacts available. |
| SIM-032 | Enable an effect on completion: it starts after authoritative completion, never changes state or focus, and has a static reduced-motion equivalent. |
| SIM-033 | Search Everywhere for an experiment, source, run, or artifact: each result opens the exact intended resource or reports that it is unavailable. |
| SIM-034 | Reopen a saved experiment with missing external references: the missing dependencies are identified; execution does not silently use replacements. |
| SIM-035 | Round-trip a counter above JavaScript's exact integer range: `IntegerText` and the shared canonical digest vectors remain identical across Rust/TypeScript. |
| SIM-036 | Publish an oversized result/checkpoint: the existing blob boundary is respected; a qualified large-artifact path or explicit unsupported result appears. |
| SIM-037 | Resolve a missing historical moment: the exact resolver reports unavailable without replacing it with current state. |
| SIM-038 | An agent targets a parameter/node/recorded moment: presence resolves the correct semantic target through view transforms and carries the actual task/criterion references. |
| SIM-039 | The agent's target is offscreen or another view: no focus theft or unsolicited pan occurs; explicit Follow reveals it and ordinary interaction stops following. |
| SIM-040 | The user interrupts the same controlled branch: subsequent conflicting writes are fenced; unrelated agents/runs continue, and committed effects remain truthfully represented. |
| SIM-041 | A proposed action is rejected or conflicts: the intent/effect state follows the owner outcome, and no success animation runs. |
| SIM-042 | Open a goal graph: every displayed edge has a real relationship source; pane co-location creates no relationship. |
| SIM-043 | Open the first Nu result workflow in a browser terminal backed by a native/remote shell: a real authorized query returns existing records and opens the selected exact result; the runtime is identified truthfully and is not advertised as in-browser Nu/WASM. |
| SIM-044 | Filter and export a Nu result set containing large `IntegerText` counters, revisions, missing metrics, and mixed units: exact values and resource references survive, and comparison inclusion/unit rules remain explicit. |
| SIM-045 | Observe a run through a Nu pipeline or local TUI, then interrupt/close that observation: the producer stops under its declared contract, the independently admitted run remains owned by its backend, and a later explicit Stop receives the actual cancellation outcome. |
| SIM-046 | Submit a bounded sweep from Nu: each iteration has pinned definition/source/dependency/input/parameter identity and an authoritative run reference; the owner enforces concurrency and budgets, and a retry cannot silently create duplicate effects outside its declared idempotency guarantee. |
| SIM-047 | Reopen saved Nu analysis: a snapshot remains identified as a snapshot; explicit refresh/subscription reports currentness and handles cursor gaps without rerunning the experiment. Re-executing effectful source creates a new execution with the correct reproducibility claim. |
| SIM-048 | Inspect a Nu TUI headlessly with recorded data and an effectful hook fixture: the hook is treated as executable work and denied or admitted by the actual host policy; geometry is bound to real semantic targets only through a qualified adapter, and absence of that adapter yields an honest terminal-level presence target. |
| SIM-049 | Complete M0a/M0b and assess the Studio release: browser Ratzilla computation and headless operation still require SIM-002/SIM-003 evidence; native Nu output, local TUI rendering, and a Nu pipeline graph cannot substitute for those gates or canonical graph validation. |

## 19. Decisions fixed by this specification

Studio is an SDK application inside the immersive workspace. Nushell is the first integration, beginning with structured result inspection in the existing native/remote terminal host, then one owner-backed bounded operation. Theorem’s existing services own durable resources and execution. Rataflow presents and edits graphs; domain providers define execution. The generalized procedural engine retains its inverse/forward loop and glTF boundary. Ratzilla remains required for the initial Studio vertical slice, independently of the early Nu shell deliverable. Bevy and native graphics protocols are optional qualified adapters. Source, graph, and parameters have explicit ownership. View closure detaches. Recorded playback, deterministic recomputation, and statistical repetition are different capabilities. Animation communicates state and never becomes state authority.

Implementation must resolve the exact current backend method bindings, provider inventory, dependency versions, native/browser build configurations, and measured performance limits during M0. Those checks determine what is enabled; they do not reopen the approved product anatomy.

## Sources and evidence

**[S1] Supplied project handoff:** `HANDOFF-GENERALIZED-PROCEDURAL-ENGINE.md`, read from the attached project files on November 29, 2026. Establishes domain-neutral parameters/priors/evidence, inverse and forward stages, fidelity tiers, content-addressed glTF by reference, SceneOS, headless Blender, and provenance. This is an architectural handoff, not evidence that every item has shipped.

**[S2] Fractouille primary sources:** [Repository and README](https://github.com/PottierLoic/Fractouille), [manifest](https://github.com/PottierLoic/Fractouille/blob/main/Cargo.toml). Read November 29, 2026. Manifest inspected: version 0.1.0, MIT, Ratatui 0.29 and native dependencies. No compilation or browser integration was performed for this specification.

**[S3] Rataflow primary sources:** [Repository and README](https://github.com/furkankly/rataflow), [browser demonstration](https://rataflow.furkankly.dev). SDK dependency review owns the exact package/target selection and integration gates. Documented capabilities are not a substitute for Theorem integration testing.

**[S4] ratatui-wireframe primary sources:** [README](https://github.com/Vaishnav-Sabari-Girish/ComChan/blob/main/crates/ratatui-wireframe/README.md), [manifest](https://github.com/Vaishnav-Sabari-Girish/ComChan/blob/main/crates/ratatui-wireframe/Cargo.toml). Read November 29, 2026. Manifest inspected: version 0.7.0, MIT, Ratatui 0.30. The optional protocol path remains subject to capability and implementation verification.

**[S5] bevy_ratatui_camera primary sources:** [README](https://github.com/cxreiff/bevy_ratatui_camera), [manifest](https://github.com/cxreiff/bevy_ratatui_camera/blob/main/Cargo.toml). Read November 29, 2026. Manifest inspected: version 0.16.0, MIT or Apache-2.0, Bevy 0.17, Ratatui 0.29. No compatibility, GPU, or browser benchmark was performed for this specification.

**[S6] Existing Theorem Apps contracts:** [CRATE.md](https://github.com/Theoremrs/Theorem/blob/main/rustyredcore_THG/crates/theorem-apps/CRATE.md), [artifact_run.rs](https://github.com/Theoremrs/Theorem/blob/main/rustyredcore_THG/crates/theorem-apps/src/artifact_run.rs). Read November 29, 2026. These sources establish current model/storage contracts and explicitly documented gaps; this specification did not execute their tests or verify a deployed provider.

**[S7] Existing artifact operations:** [operations.ts](https://github.com/Theoremrs/Theorem-UI/blob/main/src/lib/blocks/artifact-runtime/operations.ts). Read November 29, 2026. Operation description, recovery modes, source/implementation-keyed result reuse, and computed provenance are existing contracts to reuse.

**[S8] Existing client/page-operation boundary:** [theorem-surface-contracts/src/client_operation.rs](https://github.com/Theoremrs/Theorem/blob/main/rustyredcore_THG/crates/theorem-surface-contracts/src/client_operation.rs), read November 29, 2026. Declarations allow page-local read/presentation effects and revisioned receipts. The SDK specification records the source mapping and host-integration work.

**[S9] Nushell language documentation:** [Pipelines](https://www.nushell.sh/book/pipelines.html) and [Scripts](https://www.nushell.sh/book/scripts.html), read November 29, 2026. Establish structured pipelines and `.nu` script execution. Theorem command bindings, durable experiment orchestration, source registration, and typed resource conversion in this specification are proposed integration work.

**[S10] Nushell TUI documentation and runtime boundary:** [tui](https://www.nushell.sh/commands/docs/tui.html), [tui debug](https://www.nushell.sh/commands/docs/tui_debug.html), [nu-tui README](https://github.com/nushell/nushell/blob/main/crates/nu-tui/README.md), and [manifest](https://github.com/nushell/nushell/blob/main/crates/nu-tui/Cargo.toml), reviewed November 29, 2026. The command documentation describes builders, stream consumption, producer shutdown, and headless hooks/layout inspection. The source review identifies an internal crate with OS/Crossterm dependencies; this is not evidence of an embedded browser build. Pin and qualify the selected revision before enabling its adapter. No Nu binary, TUI integration, or Studio operation was executed for this revision.
