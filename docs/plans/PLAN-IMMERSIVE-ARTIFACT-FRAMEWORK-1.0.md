# Plan: Theorem Immersive Artifact Framework 1.0

Source spec: `THEOREM-IMMERSIVE-ARTIFACT-FRAMEWORK-1.0.zip` (SPEC + TECHNICAL-REQUIREMENTS
TR-01…24 / AC-01…24 + SOURCES-AND-BASELINE). This fork carries the presentation-contract
work (UI HEAD 2a938662, ahead 66) plus WP8's in-flight composer-float. Backend Theorem
at 43d2b00b71. The framework EXTENDS the existing artifact-runtime owners; it does not
create a parallel artifact database, operation system, or compute path.

## Role split (Travis's instruction)

DeepSeek agents implement. The parent agent (me) owns the architecture spine and spends
most effort REVIEWING for (a) composability/extensibility — this is a framework others
build on and change over time — and (b) full spec coverage (every TR/AC). UI review also
applies the `web-design-guidelines` skill (fetch Vercel web-interface-guidelines fresh
before each UI review). ub-mode governs: TDD, small ordered commits, action log, push to
mainline at the end.

## The composability spine (data shape first)

The existing `src/lib/blocks/artifact-runtime/types.ts` (`theorem.artifact-runtime/1`)
already provides: exact `IntegerText`, immutable `ArtifactSourceRef`/`BuildRef`/`RunRef`,
`EngineRef`+`EngineCapability` (with `x-` extension), distinct `TimeDomain`+rational
`TimeAxis`, `Reproducibility`, `ObservationRef`, coherent `CheckpointRef`
(codec/version/inputHistory/verified), `SignalDescriptor`/`SignalValue`, `DecisionRecord`,
`ObservedFact`. The SDK is a PROJECTION over these, adding the object/interaction layer:

1. **Component & instance** (TR-01/03/04, §4.1). `ComponentDefinition` {id, version,
   state schema+codec, operations, ports, dependency closure} is distinct from
   `ObjectInstance` {stable id, definition ref, codec state}. Durable identity is NEVER a
   renderer/engine index. Visual containment, physical constraint, and signal connection
   are THREE separate relationship graphs sharing object refs — not one tree (§3.3).
   Duplicate / linked-instance / independent-fork have explicit semantics (TR-04).
2. **Semantic operation** (TR-02, §4.2) extends the existing `OperationDescriptor` with
   `effect: 'presentation'|'construction'|'intervention'|'observation'`, stable target,
   typed args+units, preconditions, `expectedRevision` (conditional update), and explicit
   `accepted|rejected|cancelled|superseded` outcome. Pointer/touch/keyboard/precision/agent
   ALL reach this one validated path; no private arbitrary-state setter. Reuse the existing
   operation dispatcher/authorization/receipts/discovery (operations.ts).
3. **Gesture transaction** (TR-02, §4.3): begin/update/commit/cancel; a construction drag
   is ONE undoable edit with transient preview; a running intervention records ordered
   input samples (compact record only if its sampling rule reconstructs the input).
   Undo-edit ≠ seek-run; cancel cannot erase applied physical input.
4. **Port & connection** (TR-15, §9.1): `PortDescriptor` {direction, value|event, schema,
   shape, units, frame, clock domain, sampling, single-writer ownership}. Connections
   validate these; conversions are explicit components. Three modes: async-data (immutable
   input rev + job/result refs + stale policy), ordered-event (stable ordering/causality),
   scheduled-sample (declared period/delay, sample/hold, single ownership, step ordering).
   Zero-delay cycles rejected with explanation; no implied algebraic-loop solver.
5. **State codec** (TR-04/16): {name, version, encode/decode, versioned recoverable
   migrate}. Authored code + explicit codecs are the continuation mechanism; closures are
   not serialized.
6. **Execution adapter** (TR-07/11/12): projects `EngineRef`; declares clock/step/input
   order/random state/observation boundary; supports only claimed capabilities; capture
   coherent state; dispose subscriptions/timers/workers. Rapier (isolated world, units,
   versioned codec) and Phaser (real engine, clock ownership, no second uncontrolled clock).
7. **Renderer adapter** (TR-13): projects model observations; picking/anchors → stable
   subjects + explicit transforms; sizing/dpr/lifecycle; reconstructible from retained
   state; disposal never destroys the only domain state. One component shown in two
   renderers without identity/operation change.
8. **Package** (TR-17/18, §10.2): `theorem.artifact-package/1` versioned directory (ZIP):
   manifest, definitions+source, state, runs+observations, assets, dependency locks,
   continuation guide, validation fixtures. Reuse runtime records inside. No transcript
   dependency; no credentials; digest-without-bytes ≠ offline dependency. Import validates
   envelope/paths/size/checksums/schema BEFORE running code; migrations versioned,
   non-destructive, preserve original; unknown extension data round-trips.

**Review lens (composability/extensibility):** deep modules with small orthogonal seams;
`x-` extension points preserved; the six ownership boundaries (§3.1) observable/testable;
no parallel systems; distinct relationship graphs kept distinct; capability honesty
(unsupported → precise result, not fake); SDK names are projections, not new authorities.

## Work packages (spec §15) and sequence

| WP | Scope | TRs | Depends |
| --- | --- | --- | --- |
| WP0 | Ownership inventory, seams, pinned versions, failing journeys (scout running) | all | — |
| WP1 | Full workspace + composer overlay + runtime continuity (carry/complete WP8) | 05,06 | WP0 |
| WP2 | Object/operation/codec/gesture + durable commit + FIRST package + one minimal manipulable object reopened outside the page | 02,03,16,17,18 | WP0 |
| WP3 | Handles/connectors/probes/duplication/extraction/inspection/annotations; prepared revisions+conflict; inspector-hidden journey; a11y projections | 01,04,08,19,20,22 | WP2 |
| WP4 | Rapier+Phaser adapters; provider discovery repair; scientific Python via compute; clocks/inputs/checkpoints/cancellation/stale-result/recovery | 07,09,10,11,12 | WP2 |
| WP5 | Typed ports+dependency closure; async/scheduled composition; marimo/Observable lifecycle; cross-renderer/cross-artifact; independent runner+package guide | 04,13,14,15,17,23 | WP3,WP4 |
| WP6 | First-party migration; model checks; full AC ledger; rollout/rollback | 21,24 + all AC | WP5 |

Shell (WP1) and provider-discovery repair (WP4 part) can proceed in parallel after WP0.
Interaction/persistence/engine adapters converge on the SAME state+operation contracts
before examples proliferate. The smallest complete construction (WP2 exit) is the first
decisive proof: one meaningful object, shared pointer/keyboard/agent action, durable edit,
save/reopen, editable package, independent inspection.

## Review method (my primary effort)

For each worker delivery:
1. **Spec coverage** — map changed behavior to TR/AC IDs; flag any required capability
   faked (canned frames, disconnected script computation, registration-name-only tests).
2. **Composability/extensibility** — deep modules? orthogonal seams? `x-` extension?
   ownership boundaries observable? parallel system introduced? distinct graphs merged?
   capability honesty? SDK projection vs new authority? Could another author build on
   this and change it over time without breaking consumers?
3. **web-design-guidelines** — fetch fresh Vercel guidelines; review UI files; output
   `file:line` findings.
4. **Correctness/failure behavior** — TDD evidence (test fails when behavior broken);
   gesture cancel/lease cleanup; stale-result association; migration failure preserves
   last-good; import safety.
5. **Evidence discipline** — distinguish inspection/build/story/real-shell/provider/
   scientific/continuation; AC records name revision+entry+fixture+result+evidence.

## Verification infra

- Unit: `bun test` (happy-dom). Real shell: `scripts/e2e/stack.mjs` with
  `E2E_SERVER_BIN=~/.theorem/e2e/bin/rustyred-thg-server` (UI 3102, real composer).
- Performance (AC-24): M1-class 8GB/60Hz 1440×900 + 390×844 touch; 100 bodies/100
  constraints/10 annotations/1 trace; input→feedback p95≤50ms/p99≤100ms, frame p95≤25ms;
  durable ack p95≤2s (≤1MiB, RTT≤100ms); 30-min run, 100 create/dispose cycles → baseline.
- Independent continuation (AC-17/23): network-disabled runner opens reference package;
  agent B extends from package+public SDK only.

## DR-01 — The SDK is a projection layer, not a parallel system

WP0 found the backend already owns most of the durable authority. The framework SDK
(`@theorem/sdk`, UI layer) PROJECTS over these; it does not reimplement them. This is
the composability contract every worker is reviewed against.

| Concern | Existing authority (do not fork) | SDK projection / genuinely-new part |
| --- | --- | --- |
| App definition / version | `theorem-apps/definition.rs` ApplicationDefinition (operations, state_slots, requirements, views) | ComponentDefinition maps to it + SDK behavior modules; versioned |
| Instance / reuse / state ownership | `theorem-apps/instance.rs` ApplicationInstance + StateOwnerRef (slots bound to concrete owners; reuse never shares private state) | ObjectInstance stable id; durable state binds to instance state slots via App bridge. Duplicate/linked/fork = instance semantics (TR-04) |
| Operation authority | `theorem-apps/operation.rs` ExportedOperation + OperationKind (Query/Mutation/Action/Job/Subscription) + OperationBinding | SemanticOperation projects to ExportedOperation; adds `effect` (presentation/construction/intervention/observation) for UI persistence/undo/scheduling. Agent-facing effect needs Rust ClientOperationEffect extension (WP4) |
| Operation dispatch/reuse | `artifact-runtime/operations.ts` Operations (exact-key reuse, receipts, discovery) | SDK gesture/semantic ops dispatch through it; no private arbitrary-state setter |
| Port shape + scalar semantics | `programmable-graph/model.rs` ProgramPort + ScalarContract (value_type/unit/clock/rate) + ColumnContract | PortDescriptor extends ProgramPort with direction, value\|event, coordinate frame, sampling/interpolation, single-writer ownership (TR-15) |
| Composition / connections | `theorem-apps/composition.rs` DataConnection/Conversion/CompositionTrigger/CompositionStep/CompositionWorld + run receipts | SDK connections project over these. async-data→Job+DataConnection; ordered-event→Subscription trigger+Step; scheduled-sample→Step with declared period/delay. Zero-delay cycle rejection uses composition validate. Intra-scene visual/physical/signal graphs are SDK-owned and kept DISTINCT (TR-04/§3.3) |
| Durable identity / runs / results | `artifact-runtime/types.ts` refs + `theorem/artifact-store.ts` + backend artifact_{runs,results,blobs} (idempotent ack, content-addressed) | Object/observation persistence reuses these; checkpoints coherent (TR-16) |
| Context / questions | `artifact-runtime/context.ts` ContextBinding/SubjectRef/SelectionRef | Add an object subject kind; questions bind rendered revision+selection+moment (TR-20) |
| Compute / Python | `theorem-compute/{ops,env}.rs` + `app-compute.ts` + `python/operations.ts` | Typed bindings artifact-state↔job inputs/results; discover() repair (WP4, TR-09) |
| Physics / game | `lib/world.ts` (figure-specific, NOT the experiment world) | NEW isolated Rapier adapter + Phaser adapter projecting EngineRef (TR-11/12) |
| Render | `lib/blocks/spatial/view.ts` precedent | NEW RendererAdapter interface; DOM/SVG/Canvas/Luma project model state (TR-13) |
| Package | none (no envelope, no zip dep) | NEW theorem.artifact-package/1 wrapping definition+instance+runtime refs+source+assets+locks+composition; validated before code runs (TR-17/18) |

**Review rule:** any worker introducing a type/store/graph that duplicates an authority
above is a composability defect — require a projection or a reviewed replacement with a
named successor + migration. New parts (object interaction, gestures, codecs, adapters,
package) must be deep modules with orthogonal seams and `x-` extension points.

## Master action log

1. Extracted spec zip; read README/SOURCES/SPEC/TECHNICAL-REQUIREMENTS in full.
2. Confirmed fork worktrees (UI 2a938662 ahead 66 + WP8 uncommitted; Theorem 43d2b00b71).
3. Read artifact-runtime/types.ts — the foundation the SDK projects over.
4. Dispatched WP0 scout (DeepSeek): ownership map, versions, Phaser presence, compute
   discovery gap, WP8 composer-float assessment, package envelope, test infra.
5. Wrote this plan: composability spine, WP sequence, review method.
6. WP0 scout returned: ownership map, pinned versions (Rapier 0.21.0, Luma 9.3.6,
   Pyodide 314.0.7, three 0.187.0; Phaser ABSENT; no zip dep), compute discover()
   gap confirmed (ops.rs:322-324), package envelope absent, WP8 composer-float
   assessed (correct approach, incomplete geometry/exclusion-remeasure, unverified).
   Installed deps in fork (node_modules was empty).
7. Inspected backend authorities: ApplicationDefinition/Instance/StateOwnerRef,
   ExportedOperation/OperationKind/OperationBinding, ProgramPort/ScalarContract,
   composition.rs (DataConnection/Conversion/Trigger/Step/run receipts). Wrote DR-01:
   SDK is a projection layer over these, not a parallel system. The composability
   review rule. Dispatching WP1 (composer) + WP2-core (SDK contracts + minimal object).
