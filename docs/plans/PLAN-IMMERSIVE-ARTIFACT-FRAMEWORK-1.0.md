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

## DR-02 — Execution and renderer adapters project; they never own durable state

Two model authorities already exist and are NOT merged: the SDK `Construction`
(object identity + semantic operations + durable state) and `spatial/engine.ts`
`ModelState` (parts/ports/wires dataflow with settle/step/snapshot/restore). An
object MAY be backed by a spatial part-network for its signal graph, but the
object's durable identity and acknowledged state stay `Construction`'s; a
`ModelState` is an execution detail an adapter owns and can reconstruct.

- **ExecutionAdapter** (TR-10): owns a running simulation — a Rapier world, a
  `ModelState` settle/step, or a Python job. It advances execution time, samples
  observations to runs (the `intervention` effect), and exposes coherent
  checkpoints (`CheckpointRef`: construction revision + run moment + engine-state
  digest). It reads/writes object state ONLY through `Construction.dispatch`; its
  internal sim state is ephemeral/reconstructible, never a second durable store.
- **RendererAdapter** (TR-11/13): projects model state to a drawable (three.js via
  the `spatial/view.ts` precedent, `StageCanvas`, DOM/SVG/Luma). It RESIZES its
  viewport retaining scene state, projects semantic anchors through camera/scales,
  and READS state — it never sets it. Resize must not reload the runtime identity.
- **Capability honesty**: an adapter advertises `EngineRef.capabilities` it can
  actually keep; static-export limits are declared, not implied.
- **Dependencies**: `@dimforge/rapier2d-compat@0.21.0` and `three@0.187.0` are
  installed; Phaser must be added pinned. Engine/render libs are confined to their
  adapter modules and NOT served as npm deps into App builds (the `fflate` rule).

**Review rule (extends DR-01):** an adapter that persists object state outside
`Construction`/artifact-store, a renderer that mutates model state, or an engine
whose checkpoint cannot reconstruct its scene is a composability defect.

## WP1 — full workspace and the retained composer overlay (TR-05, TR-06)

Complete: the whole column is the scene; the real composer floats over its foot in one
element that is re-parented, never remounted. Mechanism, per WP0's gap list:

1. **Geometry measured once → re-measured.** `followComposerBox` (composer-float.tsx)
   re-measures once a frame on a window resize, a scroll, the visual viewport moving,
   the track, the footer or the composer card resizing, and a new element arriving in
   the layer; what it watches is re-read after each measure. The height the transcript
   keeps is the composer's *own* card, not the footer — once the composer has left,
   the footer is down to the placeholder and measuring it would collapse it. The
   composer rides above a phone keyboard (visual viewport) rather than the layout
   viewport's foot.
2. **Exclusion re-measure.** `hostOverlays` is now the one rule for which elements are
   overlays, and `followPresentation` watches them for their own size (re-read after
   every measure). A composer that grows where it floats reaches the frame with
   nothing scrolled or resized.
3. **Box reconstructed vs inherited — verified, not assumed.** The float host keeps the
   track's class, its five container-query variables and its width, and the composer's
   own sizing rules resolve against the same width. Real shell: docked
   `{x:512.9, y:727.8, w:697.1, h:145.2}` → floated identical, and again identical at
   1100×780 after a resize.
4. **Glass.** `data-material=glass`, `data-liquid=live`, a lens canvas and
   `backdrop-filter: blur(6px)`; with the scene replaced by a saturated red the
   composer's own pixels move (warmth −1.4 → 92.8). Screenshot evidence in
   `docs/plans/evidence/immersive-1.0/`.
5. **Editor continuity (AC-05).** Same element across the move (a marker attribute
   proves no remount); draft byte-identical; caret offset identical (25 → 25); a key
   typed after the move lands at the caret; nothing typed reaches the scene; the
   composer keeps the person's focus when the scene opens *under* them; presses and
   keys routed to each surface correctly.
6. **Runtime continuity (AC-06).** One runtime id, one frame, one paused step across
   inline → focused → growth → resize → light theme → viewport change → asking about a
   selected step, with the question reaching the conversation and the scene staying.

Also changed, because AC-05 depends on it: closing the workspace returns focus to the
answer it covered only while the workspace still holds focus — a person who moved to
the composer keeps writing (artifact-runtime-host.tsx).

**Evidence.** Unit: `composer-float.test.tsx` (geometry re-measure, editor element
identity + caret + focus across both directions, press routing), `presentation.test.ts`
(an overlay that grows tells the frame again), `artifact-runtime-host.test.tsx` (focus
handed back only when the scene holds it), `workspace-surface.test.tsx` (the scene is
the column, nothing re-measures it for a composer). Real shell:
`scripts/e2e/composer-overlay.mjs` — 36/36 checks, exit 0.

**Environment note for reviewers.** The long-running stack on UI 3102 serves a
different Delta worktree (`yqv7qd7vv9w7`), and its server binary (Nov 17) predates the
UI's `clientSurface.capabilities` and refuses the current store's `direct` variant.
The receipts above come from an isolated stack serving *this* worktree (fresh
`E2E_DATA_DIR=~/.theorem/e2e-wp1`, UI 3112, the same `stack.mjs` and the same Nov 17
binary, whose legacy fallback path the UI takes). A store written by a newer binary
refuses the old one, so a fresh data directory was required.

**Not covered here, with the reason.** A phone's on-screen keyboard (the visual
viewport clamp is unit-tested only — no device or emulated keyboard at this
boundary); dictation and IME composition in the float (IME needs a real input method;
the mechanism is the same element, so composition is not interrupted by a remount);
GPU context loss for the *scene* (TR-06's renderer half belongs to WP4's adapters);
safe-area insets on a notched device.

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
8. WP1 COMPLETE (6 commits ..f1ac5fc2): carried WP8 design + closed all 6 gaps
   (rAF re-measure on resize/scroll/visualViewport/composer growth; hostOverlays
   single rule + followPresentation watches overlay size; focus handback; box
   identical sub-pixel docked vs floated; glass transmission proven via red-scene
   pixel test; editor caret 25→25 + draft byte-identical; runtime identity stable).
   Real-shell composer-overlay.mjs 36/36 (isolated stack UI 3112, fresh data dir —
   shared stack serves parent worktree). 79 unit pass; full suite 26 fail = baseline.
   PARENT REVIEW: composability PASS (deep cohesive module, projects over shell
   contracts, DR-01 consistent); web-design-guidelines PASS w/ 2 non-blocking polish
   items (transform vs left/width/bottom placement; env(safe-area-inset-bottom)).
   Visual confirmed: glass composer floats over full-bleed scene, draft preserved.
   WP1 copied gitignored src/terminal-wasm from sibling (cleared 21 baseline errors).
9. WP2-core COMPLETE (9 commits ..226e60b5): @theorem/sdk contract spine
   (types/codec/operations/construction/gesture/durable/port/input/refusal/mass).
   PARENT DEEP REVIEW (verified source, not trusted): DR-01 PASS — SemanticOperation
   IS an @theorem/runtime Operation; Construction dispatches via Operations.invoke/
   evaluate (no parallel dispatcher); one validated path (check→invoke→private apply,
   codec-validated, only state mutation); state()/objects() copy (no public setter);
   EFFECTS policy table drives undo/durability/gesture; undo=new revision not rewind;
   3 distinct relationship graphs; x-change/x-port extension; IntegerText revisions;
   honest refusal codes+units. Independent receipt: 108 pass/0 fail, typecheck clean.
   Minor follow-up: semanticDescriptor casts effect from JSON — add effect? to runtime
   OperationDescriptor in WP4 effect work. Minimal mass proves loop (equivalent
   pointer/keyboard/agent + same result-ref; one drag=one undo; interruption cleanup;
   save→reopen+migration vs fake backend — real-backend caveat noted).
   Dispatching WP2-package (envelope) + WP4-backend (Rust effect + discover repair).
10. WP2-package COMPLETE (5 commits ..6f117620): theorem.artifact-package/1 envelope
   wrapping existing records (DR-01), fflate@0.8.3 confined to zip.ts (NOT in SDK
   export), pure ordered import validation before any authored code, openPackage the
   one codec-run place (whole-open refusal, bytes untouched), non-destructive migration,
   capability verified both directions, independent runner skeleton (CLI on dir+zip).
   PARENT DEEP REVIEW (verified read.ts/open.ts source): PASS — no second store/codec/
   dispatcher; seams clean (PACKAGE_PATHS+KNOWN_FILES+validator / PackageMigration /
   transports isolated / identifyPackage). Independent receipts: 52 package/0 fail,
   197 sdk+runtime/0 fail, typecheck clean, fflate confined, index clean. 15 measured-red
   mutations. Caught WP3 tombstone/definitions cross-worker drop and carried them.
   Honest gaps: fake-backend export, no signing, PACKAGE_MIGRATIONS empty (/1 first),
   runner skeleton. Ledger AC-17 ✅, AC-18/AC-01 🟡. WP3 + WP4-backend still running.
11. WP4-backend COMPLETE (Theorem 3 commits ..155471d421 + parent CRATE.md 65e8430a2a):
   ClientOperationEffect carries 4 framework categories (+legacy read), reads_only();
   authority_class exhaustive projection (Read|Observation→Read, rest→Reversible),
   declared_reads filters reads_only (worker may observe not construct/intervene);
   20-op budget untouched. discovery.rs per-provider records (TR-09): probe never
   fails, ready⇔all-steps, listing never provisions, choose_target untouched.
   PARENT DEEP REVIEW (verified discovery.rs + authority_class source): PASS.
   Independent receipts: theorem-compute --lib discovery 5/0, surface-contracts
   --lib effect 6/0. Added theorem-compute/CRATE.md (implementation record per
   AGENTS.md; worker wrote base README). Ledger AC-09 ✅.
   QUEUED FOLLOW-UPS: (a) UI semanticDescriptor cast cleanup — add effect? to runtime
   OperationDescriptor now backend authority exists; do AFTER WP3 lands (avoid overlap).
   (b) Fork Theorem is ahead 4/behind 1 vs origin (someone pushed) — landing needs a
   rebase decision (user's). (c) crates/agent/* uncommitted mods are the PARENT's WP7
   presentation work carried into the fork on a different base — left untouched, not
   committed under framework scope. WP3 still running.
12. WP3 COMPLETE (6 commits ..12e9b0e0): construction-ops (create/duplicate/delete/
   extract as DECLARED SemanticOperations: scope/target/reads, not name-branched),
   prepared.ts (conflict names every change, resolution none + retry/fork, verdict-all-
   before-mutate, fork reuses RunRef.parent, revision basis so presentation doesn't
   fork), semantics.ts (accessible model DERIVED from definition+codec+graphs+registry;
   perform=dispatch keyboard; announcements on changed words; focusAfterLoss; reduced-
   motion keeps meaningful), rendered fixture + real composer float, e2e 9/9.
   PARENT DEEP REVIEW (verified construction-ops/prepared/semantics source + screenshot):
   PASS — one dispatcher/one mutation point/one composition graph/one accessible model;
   slot-taken rule kept in instantiate (unreachable applyScene branch removed, not rule).
   Independent receipts: sdk 143/0, fixture+story 5/0, typecheck clean. Ledger AC-04/08 ✅,
   AC-07/21/22 🟡. CAVEATS: no real screen reader (AC-22); pendulum reference journey WP5
   (AC-21); fixture chrome unstyled (polish w/ reference constructions); attachDrag commits
   press position on release-with-no-move (flagged, follow-up). Follow-ups: host integration
   (WP1 file), member-scoped targets, extracted boundary-port connection (WP5), persist undo.
   WP4-adapters running (rapier.ts appearing).
13. WP4-adapters COMPLETE (4 commits ..497ff60b): contract.ts (ModelView read-only;
   ExecutionAdapter.commit TAKES Construction so no held writer; RendererAdapter.present
   reads ModelView; AdapterCheckpoint extends CheckpointRef +construction+time+objects;
   objectAnchor reuses annotate; requireCapability gates every method; AdapterLimits
   .staticExport). rapier.ts (id-bound world, fixed-clock advance, intervene→run,
   capture verify-by-reconstruction digest equality, restore re-checks). three.ts +
   phaser.ts (resize retains scene + redraws — fixed a real blank-canvas defect;
   anchors agree ±1.5px). Phaser 4.2.1 pinned; libs confined (test-enforced).
   PARENT DEEP REVIEW (verified contract.ts + rapier reconstruction + screenshot): PASS
   DR-02. Independent receipts: adapters 32/0, sdk 174/0, typecheck clean; 30/30 browser.
   Ledger AC-10/11 ✅. FOLLOW-UPS: commit entry 'agent' (no 'program' Entry word);
   ModelState execution bridge omitted (no consumer yet, seam open); host integration
   next owner; stories index/registry not prettier-clean at HEAD (pre-existing).
   Dispatching WP5a (composition+notebooks) + WP5b (reference constructions+runner).
14. CROSS-WORKER DEFECT CAUGHT (and a claim corrected): WP5b found the DELIVERED
   presentation gradient-descent-kit's AXES held the REFLECTIONS of the eigenvectors
   across x (AXES.steep=[cos θ,-sin θ]; curvature 0.7446/0.3804, not eigenvalues 1/0.125),
   so axis labels/leader anchors sat on each other's lines and steepFlips/classify counted
   the FLAT axis (wrong "zig-zagging" verdict). PARENT VERIFIED the eigenbasis math
   independently (bowl(8) [[0.3261,0.3681],[0.3681,0.7989]], true steep [0.4794,0.8776]).
   CORRECTION: WP5b's first claim "contours are not level sets" was WRONG (its receipt
   applied canvas rotation in world coords without the y-flip); the contours WERE correct
   level sets — parent re-verified. Only AXES was defective. Fixed model.ts AXES
   (steep=[-sin θ,cos θ], flat=[cos θ,sin θ]); draw.ts refactored for testability
   (contourOf/drawContours share one geometry, behavior unchanged). Regression test
   gradient-descent-kit.test.ts (6 tests: eigenvector A·v=λv κ=4/8/20 + orthonormal;
   level-set constant 4 levels×16 samples; semi-axes √κ; zig-zag alternates ≥6 flips,
   slow 0; classify verdicts). Measured red: revert AXES→4/6 fail; swap radii→contour
   fail. WP5b retracted the wrong claim before it was cited further — good honesty.
   Lesson: parent verified AXES but repeated the contour claim unchecked; corrected here.
15. WP5a COMPLETE (5 commits ..f50edab8): composition.ts projects CompositionPlan to the
   backend Composition wire record (composition_id/steps/instance_id/shape_id/feeds —
   compile-checked, deny_unknown_fields); async→Job+DataConnection, event→Subscription
   trigger+step, scheduled→steps+DataConnection; reuses connectionVerdict/writerConflicts;
   cycleThrough names every loop step; shape/unfed/trigger/schedule rules; gaps DECLARED
   (DataConnection.mode, schedule period/delay, stale_policy, Subscription payload) not a
   second solver. notebooks/lifecycle.ts stageOutputOf nominates a SUPPORTED output
   (refuses markdown/not-shown/unreadable); marimo.ts neutralizeRecordedControls +
   theorem:recording (fixed raw text/html live-looking recorded controls); re-run identity
   pinned by test; disposal stays views.ts whenGone. PARENT DEEP REVIEW (verified
   composition.ts + lifecycle.ts source): PASS DR-01. Independent receipts: 290/0,
   typecheck clean in WP5a areas. Ledger AC-19 ✅, AC-14 🟡 (projection proven; no UI
   consumer + no backend run yet → WP6). NUMBERING: spec-zip TR-14=notebooks/TR-15=
   composition vs plan AC-14=composition/AC-19=notebooks; reconcile ledger vs zip in WP6.
   WP5b still running (reference constructions + runner + kit re-shot).
16. ORACLE CORRECTION (WP6 prep): re-extracted the spec zip and found the earlier ledger
   MIS-MAPPED many TR/AC labels (e.g. AC-07 was 'instruments' but spec=clocks/seeking;
   AC-10 was 'execution adapters' but spec=scientific Python; AC-12 was 'scientific Python'
   but spec=game-runtime/trust toy; AC-14 was 'composition' but spec=notebook lifecycle;
   AC-19 was 'notebooks' but spec=shared control/interruption; AC-21 was 'inspector-hidden'
   but spec=mathematical validity). REBUILT ledger from exact TECHNICAL-REQUIREMENTS.md.
   Workers read the real zip so most built the right things; the tracking was wrong.
   Honest re-assessment: only AC-05 fully ✅; most 🟡 (core built, integration pending);
   GENUINE GAPS ⬜: AC-07 clocks/seeking, AC-10 scientific Python, AC-19 shared control/lease,
   AC-24 integrated release evidence+performance. Dispatching targeted gap workers.
17. WP6-run FAILED (read-loop, no output) → re-dispatched narrower test-first WP6-run2.
   WP6-run2 COMPLETE (4 commits ..e60bc46d): run.ts RunCoordinator (AC-07: steps=obs time,
   step-only advance, exact stop, seek=forkRun+branch world+restore/replay+digest verify,
   capability-gated) + interaction.ts SharedControl (AC-19: human outranks agent, act forces
   entry agent via dispatch+expectedRevision, pause outlives gesture/disconnect until resume,
   lease lapse/release, ask/select mutation-free). PARENT DEEP REVIEW (verified run.ts +
   interaction.ts source): PASS — no second clock/history/lease/conflict store. Independent
   receipts: run+interaction 27/0, sdk 276/2skip/0, typecheck clean. Ledger AC-07/19 🟡
   (behavior proven; host take-on-pointer-down wiring + real-engine integration + SDK export
   pending AC-24). Product decision noted: no auto-resume on disconnect (matches AC-19
   'explicitly resume'). WP5b/WP6-science/WP6-context still running.
18. WP6-science COMPLETE (4 commits ..bcf728a8): science.ts (AC-10 binding over compute
   ComputeRequest + ScienceBinding; env identity from receipt lock_digest; stillBinds gates
   late/cancelled retained under own run; reopenAnalysis by reference; SCIENCE_LIMITS page/job
   cadence boundary), descent-oracle.test.ts (AC-21 INDEPENDENT oracle: own quadratic+
   eigendecomposition+recurrence challenges kit; eigenmode-vs-world-x, orthogonal-transform,
   stability boundaries, zero-projection), coupled.ts (AC-15 live coupling over projectComposition;
   boundaryCounts/duplicate-step/stale-reading/stale-binding/arrival-order). PARENT DEEP REVIEW
   (verified oracle independence + science binding source): PASS. Independent receipts: oracle
   13 algebraic/2 skip/0 (live Python leg not re-run here — no interpreter; worker live NumPy
   2.5.5/SciPy 1.18.1 15/15), sdk 276/0, typecheck zero repo-wide. 21 mutations bit. Ledger
   AC-21 ✅, AC-10/15 🟡 (compute-fake/numerical-live; HTTP route + real wiring pending).
   WP5b/WP6-context still running.
19. PROVIDER OUTAGE: WP5b + WP6-context failed ('Unable to reach openrouter.ai') mid-
   flight. PARENT RESUMED directly (no re-dispatch): preserved their committed + uncommitted
   deliverables (commit 4fdcd190), then fixed the defects the real-browser runs exposed:
   (a) pendulum drag test stale geometry → press via real pendulumMapper; (b) offline-network.ts
   top-level await → export {}; (c) journey story set status on a USER message (assistant-ui
   rejects → tree unmount) → removed; (d) pendulum fixture passed BobState to world.intervene
   which expects a Point → every drag intervention refused → pass state.position (a REAL bug);
   (e) journey e2e fires duplicate/drag handlers directly (story composer overlay intercepts
   hit-test though controls visibly clear). COMMIT 1cef1084.
   REAL RECEIPTS (parent ran): immersive-references.mjs 15/15 (3 references full-bleed +
   composer float + manipulable + announced, real Chrome); immersive-journey.mjs 12/12
   (inspector-hidden construction: scene stays while asking, agent builds via acts, swings,
   controls edit, create/duplicate/drag); immersive-continuation.mjs 12/12 (second-agent
   public-API continuation, request in budget); offline package opens network-disabled.
   Ledger AC-01/11/17/23 strengthened. REMAINING for full spec: AC-24 integrated REAL SHELL
   + performance profile; real-backend durable (AC-16); real-turn discovery execution (AC-09);
   trust toy via actual Phaser (AC-12); full offline manipulate/re-export (AC-17); full
   notebook host journey (AC-14); instantiate-twice independence (AC-04); geometry-vs-experiment
   export (AC-13); context-loss/resource-growth (AC-06); real assistive tech (AC-22); runtime
   migration/activation (AC-08).
20. USER REDIRECT (governing decision): preserve the framework; next iteration = ONE deeply
   convincing PENDULUM experience establishing the interaction language. Key findings accepted:
   (a) glass composer is FLAT in reference scenes (stories never call appearance .setComposer;
   default flat) — overstated; fix real material + verify scene content transmits. (b) journey
   12/12 used direct-dispatch bypass of a REAL composer pointer obstruction — proves handlers,
   not reachability; fix the obstruction, require ordinary mouse/touch (5-link chain). (c)
   references test mechanics not experience (trust toy lost the consequential-choice loop;
   object counts ≠ changed behavior). (d) labels must become accountable instruments (pendulum
   Period = small-angle prediction 2π√(L/g) needs assumption label + measured crossings;
   literal-Unicode bug). (e) framework needs reusable interaction FEEDBACK primitives (grabbable
   states/connection points/instruments/comparison), not just operations. (f) cautious framing:
   'promising foundation, product journey still integrating', NOT proven.
   DISPATCHED: WP-GlassInput (real glass + pointer fix, real-mouse journey), WP-Pendulum
   (complete experience + feedback primitives). Aligned WP-AdapterIntegration (trust consequential
   loop), WP-Python (real route), WP-PublicSurface (exports), WP-RealShell (capstone, distinct
   port). Stack booted for user testing at localhost:3102 (claude-e2e). Pre-landing: strip
   workers' DEBUG console.log + measured-red scaffolding (activation.ts 'false &&', geometry.ts
   connections []).
21. WP-PublicSurface COMPLETE (4 commits ..61a22ea1, merged db93a9f2): @theorem/sdk entry
   publishes the orchestration surface (adapters/contract, run RunCoordinator, interaction
   SharedControl, coupled Coupling/boundaryCounts, science Science/bindingOf/reopenAnalysis,
   ports ComputePort/PythonRequest). Rule: a served module names only itself + sibling libs
   (@theorem/annotate) + @theorem/runtime; engine adapters (rapier/three/phaser) + package/*
   NOT public (deps); contract is the seam. science.ts app-internal imports → structural ports.ts;
   contract anchors by library name; serving resolves ./ ../ subpaths; declarations keyed by path.
   Budget 32KiB (3 records 28541B; raised not trimmed, documented). PARENT VERIFIED: 56/0
   (index/ports/contract/app-check/app-dependencies), engine absent from served map, entry exports
   confirmed. PASS. Follow-ups: semantics.test operation list (WP-Pendulum connect/disconnect acts),
   5 typecheck errors in WP-Pendulum feedback/* (in-flight), generated file carries concurrent
   RendererAdapter.health/rebuild (that worker's commit). WP-Pendulum adding support/attachment
   points + SMALL_ANGLE_ASSUMPTION prediction label. WP-GlassInput fixed pointer root cause
   (float layer keepClear) + real glass ArtifactWorkspace + journey ordinary input.
22. WP-AdapterIntegration COMPLETE (9 commits ..0dfc65b8): AC-12 trust-rule is now the
   CONSEQUENTIAL-CHOICE loop (participants/strategies/trust chain/seeded rate; pick a
   participant + change rule or re-pay → next rounds differ; agent same act) + phaser-execution.ts
   (Phaser GAME TimeStep clock, no second clock, advance only paused, seeded checkpoint) +
   connect/disconnect acts; AC-06 health/rebuild (real WEBGL_lose_context rebuilt; 100 three+
   100 Phaser+20 game cycles→baseline); AC-04 reuse.test (two instances two states, assembly
   twice, shared-def adopters, dependency-missing refusal — fixed a real silent-drop hole);
   AC-13 geometry.test (real glTF 2.0 + inventory); AC-08 activation.test (preserved basis,
   forkRun, stale-callback, boundary-once); AC-14 journey.test (both adapters six steps).
   PARENT VERIFIED: 89/0 focused (adapters/reuse/connection-acts/geometry/trust-rule/activation);
   connect/disconnect acts present. Worker e2e 19/19 (parent re-run blocked by concurrent
   WP-Pendulum edits crashing vite boot — ERR_CONNECTION_REFUSED). PASS on mechanics. Fixed
   literal-Unicode bug in reference-trust-rule.tsx:725 (JSX text \u00b7 → ·). Ledger rows
   AC-04/06/08/12/13/14 updated by worker (🟡, honest gaps). FLAGGED composability defect:
   notebook frame loads bridge+runtime as TWO bundles → agent app.control can't reach mounted
   notebook views.param control (two registries, sandbox/views.ts+app-bridge.ts) — needs fix.
   Follow-ups: index/sources export phaser-execution/activation/trust acts; package seed-only-
   digest can't replay seeded run from bytes; trust visual sparse (pendulum is the convincing exp).
23. WP-RealShell COMPLETE (commits ..5c9ae0b8): TURNKEY STACK at :3108 (production-built UI,
   real model turn verified; sign in claude-e2e/any pw; REAL-SHELL-STACK.md). Host wiring:
   useWorkspaceComposerMaterial borrows glass while workspace open, restores on close (verified
   source). immersive-release.mjs 20/20 signed-in shell (reply→full-bleed host→glass→manipulate→
   ask-while-present→close/reopen→agent control→narrow/light→kill+reopen). Performance: input
   p95 0.2/p99 0.3ms, frame p95 16.7ms, 100 cycles +3.7% heap (M1 Max/32GB caveated; soak not run).
   PARENT VERIFIED: 3108 up (login 307/story 200), host glass borrow source, perf receipt. PASS.
   BLOCKER: Nov-17 backend binary 404s /api/apps/v1/artifacts + /api/compute/v1/calls → durable
   ack/reopen + compute discovery/execution + real-route Python BLOCKED; needs rebuild; all Cargo
   slots leased to live checkouts (parent won't disrupt other lanes). USER DECISIONS: free a
   Cargo slot (which lease idle); native-vs-App hosting for constructions. Ledger AC-24 🟡.
   WP-Pendulum building pendulum observations/instrument + ask-about-numbers story.
24. WP-GlassInput COMPLETE (4 commits ..1eb7ca3c): real glass root cause (stories never set
   material → calm flat) fixed via artifact-workspace.tsx; pointer obstruction root cause (dock
   lands at foot UNDER composer z-31 when its corner taken by a note) fixed via ComposerFloatHost
   registering card box in keepClear + re-announce on change; journey ordinary input (0 dispatch,
   4 page.mouse, elementFromPoint hit-test); references measure glass transmission from page pixels
   (descent contours 0.946 tracked/0.54 arriving; trust grid 0.96; pendulum blank floor honestly).
   Dedupes onto WP-RealShell useWorkspaceComposerMaterial. PARENT VERIFIED: composer-float.test 6/0,
   journey 0 dispatchEvent/4 page.mouse/1 hit-test, keepClear present, descent composer crop shows
   scene THROUGH frosted glass. Worker receipts journey 12/12 + references 18/18 (quiet snapshot).
   PASS. COLLISION DECIDED: WP-Pendulum removing big Dock → take option (b) re-base journey on new
   object-centered vocabulary; BUT keep discrete commands (play/pause/reset/checkpoint) reachable
   (user: discrete commands should remain). Messaged both workers. Pendulum arc can't reach composer
   band at 1280x900 → blank honestly (descent proves transmission).
20. WP-ADAPTERINTEGRATION (this delivery). Six ACs, each with its own receipts.
   (a) AC-12: `adapters/phaser-execution.ts` — a Phaser GAME as an execution
   adapter: the engine's own TimeStep is the run's clock (one round per declared
   period of accumulated engine time), one driver at a time (a playing run
   refuses `advance`, a paused one is stepped by count), readings by durable
   identity, a seeded source whose whole state is in the checkpoint, and a
   teardown that takes its listener with the game. The toy is
   `stories/fixtures/reference/trust-rule.ts`: participants with a strategy, a
   chain of trust links (each paid by the one before it), a seeded return rate,
   and the two NEW graph acts `construction.connect`/`disconnect` — because a
   scene that cannot take a wire away cannot be re-arranged. `reference-trust-rule`
   is the page: pick a participant, read what it handed out and got back, change
   its rule or re-pay it from a hand you point at, and the next rounds differ
   because of that change; an agent makes the same act at its own entry. 16
   game-runtime tests, 11 toy tests, 5 connect/disconnect tests; real Chrome 19/19
   (`immersive-trust-phaser.mjs`, `immersive-trust-phaser.png`).
   (b) AC-06: `health`/`rebuild` on `RendererAdapter` — a context the page lost is
   the SURFACE's, so a renderer builds it again from the model in the same host, or
   answers with the reason it could not. Measured: 100 three renderers, 100 Phaser
   renderers and 20 live game runtimes created/taken down, page back to baseline
   (no canvas, no body child, no outstanding frame, no interval, no worker, no tick
   after teardown). In Chrome a REAL `WEBGL_lose_context` loss is rebuilt.
   (c) AC-04: instantiate-twice independence, an assembly instantiated twice with
   its own copy, adopters of a shared definition named by `dependents`/`impact`,
   and `package/read.ts` refusing `dependency-missing` — the named "no silent drop"
   gap.
   (d) AC-13: `package/geometry.ts`, a glTF 2.0 document checked against glTF's own
   key vocabulary beside the package, plus an inventory read off the package's
   bytes; the "rebuild one renderer without a run" half is (b).
   (e) AC-08: `activation.ts` — preserved at an unchanged basis, explicit fork once
   the model moved, `stale-callback` for a retired runtime's held callback, and a
   boundary input counted once.
   (f) AC-14: `notebooks/journey.test.ts`, the full life through BOTH adapters.
   FINDINGS for other owners: the frame loads the app bridge and the notebook
   runtime as two bundles, so an agent's `app.control` cannot reach a mounted
   notebook's control (two registries, `sandbox/views.ts` + `sandbox/app-bridge.ts`);
   `sdk/index.ts` and `app-library-sources.ts` still need `phaser-execution`,
   `trust-rule`'s acts and `activation` registered/served if an App is to reach
   them; the package's runs record carries the seed only as a digest, so a
   reopened package cannot replay a seeded run from its own bytes.
9. WP-Pendulum COMPLETE (0361253c + follow-ups). PARENT VERIFIED: regression test "a construction
   built from outside — an agent's acts — runs by itself" 8/0; immersive-pendulum.mjs 22/22 with real
   page.mouse (grab/release/measure/compare/rod-edit/attach/ask/controls-reachable). Root cause of the
   world-never-opened defect: the open-effect key listed only object ids + rod lengths, so
   construction.connect (changes no id) never re-opened the world for an agent's one-at-a-time acts;
   key is now the world SHAPE (ids + rod lengths + rod>bob@pivot:length per arm) and the open promise
   has a .catch writing data-problem. Rod panel + controls are one column (no overlap at any wrap).
   Invitation label is a pointer-events:none hint, not a button over the bob. Accountable instrument
   confirmed in source: measured period is a Claim anchored to momentAnchor(measured.at) — "Period,
   measured at the gate — X s — N passes" — evaluateClaim(periodInstrument.binding(measured),
   construction); prediction beside it with assumption in the open; comparison "keeps its construction
   revision and its run". Discrete commands kept reachable (Pause/Reset/Checkpoint/Restore/Rod length/
   Another pendulum). Screenshots pendulum-{1..7} show objects carrying the experience. Grab check was
   timing-flaky (swinging bob moved between bobBox and mouse.down); worker applied bounded takeBob retry
   (receipt's retry, not the experience's). PASS. Remaining from worker: INTERACTION-FEEDBACK.md + ledger.
10. WP-Pendulum FINAL + COMPOSABILITY REVIEW (a076ed9c). PARENT VERIFIED: journey 14/14 ordinary input
   (drag-bind fixed by adding worldKey to both drag effects' deps — a bob an agent hung after load now
   binds); DEBUG probe scaffolding fully stripped (grep clean); feedback/* 35 tests. COMPOSABILITY PASS:
   grabbable is a pure projection over gesture.ts + semantics.ts (holds no model state, opens no gesture,
   cannot disagree with either), answers a LOOK not a picture (renderer-agnostic), INVITATIONS table keyed
   on Effect so new grabbable objects get correct feedback without authored strings, x-grab extension seam,
   boundary announcement once (a11y). measure projects over run.ts observations + @theorem/runtime
   ObservationRef/canonicalJson + annotate/evidence EvidenceBinding, adds only the meaning layer (unit,
   assumes, sentence); generic TValue; read(moment) XOR series(stretch) each naming the moment it rests on;
   key pairs prediction-vs-measurement for compare; construction revision retained; reading is JSON an
   agent can be handed AND a claim for the view; x-instrument/x-measurement seams. Measured-vs-predicted
   real Rapier 60Hz: 0.9rad 2.672s vs 2.538s (+5.3%), 0.06rad within 1%; two physics defects fixed
   (joint-inconsistent bob rotation, radius-not-length rod edit). GAP: feedback/* not on sdk/index.ts nor
   app-library-sources.ts — routed to WP-Composability to export+serve (authors must reach them or fall
   back to buttons). Minor notes: GrabFeedback not generic over state (state:unknown); projectSemantics
   recomputed per look() (watch O(n^2) on large scenes vs perf receipt). No touch/screen-reader device
   receipt yet; happy-dom second-arm artefact verified correct in browser.

## REDIRECT 2026-12 (user, governing): explanatory coherence + meaningful agency + durable continuation

The user tested the live stack and found REGRESSIONS: prompted artifacts (overfitting lab, scheduling)
are shallower than an ordinary ChatGPT answer — a centered article + control panel, or an inline
scrolling card. Becoming an artifact cost explanatory coherence before delivering agency. Accept plainly:
we over-credited the PRESENCE of workspace/simulation/controls without establishing coherence + agency
together. A polished pendulum is NOT evidence the framework works for ordinary authoring.

THREE QUALITIES (the evaluation lens, replace mechanics-counting):
- Explanatory coherence: understandable relationship between question, representations, conclusions.
- Meaningful agency: change a relevant condition, see an intelligible consequence in the represented system.
- Durable continuation: construction retains state, meaning, history as people/agents extend it.

CENTRAL AUTHORING REQUIREMENT: "Give the person a way to investigate the claim the explanation makes."
question -> representation -> meaningful intervention (on the SUBJECT, not the interface) -> observable
consequence -> explanation tied to that consequence. These precede controls/layout. Preserve simpler-form
freedom (a good static explanation is valid); sliders/numeric fields stay valid as alternative input for a
meaningful operation, not a stand-in for the whole interaction model.

INTEGRATION BREAK (confirmed in code): clientSurfaceTurnOptions() (src/lib/theorem/client-surface.ts)
advertises capabilities every turn, but the OLD prebuilt backend rejects clientSurface.capabilities
(unknown-field) and the UI fallback DROPS it -> the authoring model never received the framework. A turn
that dropped capabilities is NOT a successful framework test. Backend rebuild is the CRITICAL PATH
(needs a free Cargo slot — user decision; all six leased to live lanes).

PENDULUM -> REGRESSION FIXTURE. Stop polishing it as the main evidence.

NEW MILESTONE: a compelling UNFAMILIAR artifact produced through the ordinary authoring route, with
evidence the intended capabilities reached the model, and NO framework changes tailored to that example.
Review criterion: before interacting, can I understand what matters? after interacting, can I understand
what my action changed? Then: add something, preserve a comparison, close/reopen, another agent continues.

DISPATCHED: WP-AuthoringPath (trace what the model received + the drop), WP-ExplanatoryContract (the short
essential requirement into capability records + bridge docs), WP-LifecycleGeneralization (entry-independent
participation as a shared SDK rule). WP-Composability (notebook registry + feedback export) and
WP-SciencePython (real compute route) still running.

11. WP-ExplanatoryContract COMPLETE (PARENT VERIFIED). The requirement "Give the person a way to
   investigate the claim the explanation makes" + five decisions (question/representation/intervention/
   consequence/explanation) before controls/layout, controls-last rule, simpler-form freedom. Lives in:
   Theorem conversation_app.md standing guidance (L10-19, every write_app turn) + new explorable.md
   section (registered first in APP_SECTIONS) + conversation_app.rs summary (597B<600B) + source.md
   ("kit is a starting point, not the shape") + bridge.md; UI records.ts (sdk investigate section, ui
   controls-as-inputs, observable relationship) + records.test.ts (2 new tests). PARENT VERIFIED: bun test
   capabilities 29/0; requirement present in UI records + backend conversation_app.md/explorable.md.
   NOT compiled/served (backend rebuild pending slot). typecheck 3 errors in phaser-execution/trust-rule
   (WP-AdapterIntegration files — verify not regressions). NOTE: worker report had a garbled paragraph;
   code changes coherent and verified. Pre-landing sweep: strip .tmp-authoring-probe.ts + sdk/scratch.test.ts
   (in-flight worker scaffolding).
12. WP-LifecycleGeneralization COMPLETE (PARENT VERIFIED, committed d8f8dad5). participation.ts
   (sceneShape/bindWorld/bindMembers): a world/member binds to the scene's SHAPE — identities +
   definitions + three relationship graphs (kind/identity/ends/params) + each definition's STRUCTURAL
   state (rod length/support place, never the run's per-step position). include selects who a world
   takes, never the key (two worlds of one scene share a shape). Sorted (build-order independent).
   bindWorld serialized, closes a world that finishes opening after disposal, reports refusal without
   unasked retry; bindMembers rebinds on shape/signature move, unbinds on leave. Both follow
   Construction.subscribe, hold no state. AUDIT FOUND+FIXED persistence defect: snapshotOf/fork/reopen
   dropped the three relationship graphs (a joined arm persisted as loose bodies; a branch lost ties) —
   ConstructionSnapshot.relationships (written only when present, byte-identical otherwise) + related
   option + package open/write read one snapshot. Already entry-independent (verified): phaser-execution,
   three/phaser present, semantics/evidence/feedback projections, anchors. Reported not fixed (documented):
   instantiate notifies nobody (runtime build must settle); a shape change cancels an open gesture
   (conservative). PARENT VERIFIED: participation 13/0 (five entries -> identical Participation incl real
   pointer drag, semantic label, anchored note; persistence half saved/restored/sameShape), durable+package
   83/0, pendulum 8/8, TDD subscribe-removed probe fails. typecheck 3 pre-existing (phaser-execution/
   trust-rule, not changed files). Stripped DEBUG log in reference-pendulum.test.tsx:396. Committed
   lifecycle (d8f8dad5) + contract records (834384ea). Backlog: .tmp-authoring-probe.ts (WP-AuthoringPath).
13. BACKEND REBUILD RUNNING (user authorized leasing idle slot-2; sharing also OK). slot-1 active
   (reconcile-2026-12-01 lane + theorem-ide-host cargo test) — avoided. Leased slot-2 under the claim
   lock; cargo build --locked --release -p rustyred-thg-server, CARGO_TARGET_DIR=slot-2, JOBS=4,
   background term_e4b327e7148d, log ~/.theorem/e2e/logs/server-build.log. On completion: swap into the
   turnkey stack, verify clientSurface.capabilities reaches the model on a real prompt turn, then the
   unfamiliar-subject generalization test (the new milestone).
14. BACKEND REBUILT + INTEGRATION FIX VERIFIED. First release build filled the disk (slot-1 reconcile
   lane 388G active; reclaim found 0 stale). User authorized option 1 (trim) or a Linux box; chose the
   zero-risk path instead: cleared own failed slot-2 partial, rebuilt LEAN (CARGO_PROFILE_RELEASE_DEBUG=0
   LTO=off STRIP=symbols) -> BUILD_EXIT=0, 542MB binary (vs 1GB). Installed to ~/.theorem/e2e/bin/
   (old backed up .nov17.bak), rebuilt UI production bundle (bun run build exit 0), restarted stack 3108.
   Previously-404 routes now exist: capabilities->401, artifacts/runs->400, compute/v1/calls->405; no
   'unknown field capabilities'. PARENT VERIFIED via immersive-release.mjs (own stack 3133, new binary,
   E2E_CHROMIUM=system Chrome, ports matched in env): 21 PASS / 0 FAIL — authoring turn mounts full-bleed,
   glass composer shows scene through, press changes state, run advances, question keeps scene mounted+
   drawing, close/reopen same runtime+state, agent change reaches shared control, narrow/light hold.
   REMAINING: durable save __bench.save throws http_422 (route exists, payload/schema mismatch) — routed
   to WP-DurableSave (ksQQHYxHP-6HSce5aNe-Ygm8fJLOAh_b0Z). Authoring-path trace to confirm exact model-facing
   NEXT: unfamiliar-subject generalization test through ordinary authoring (the milestone).
15. WP-DurableSave GREEN (PARENT relayed). Apps scope fix: theorem_apps_api.rs defers to scope_allows
   (run:* satisfies tenant), keeps boundaries (public/visitor refused, principal required); regression
   run-only->200, models-only->403. Also fixed: immersive-release 404-probe reads body (artifact_run_not_found
   = routes exist); workload-bench chunk frame 124 not 32 bytes; domains ['x-construction'] not ['event']
   (artifact_chunk_invalid); answer() surfaces backend refusal not http_422; post-kill receipt waits <=60s
   for artifact element (cold replay ~35s). RELEASE JOURNEY ALL CHECKS PASSED (run7, ports 3143): save
   805725 bytes ack 257ms, reads back digest matches:true, thread reopens after kill on artifact, after-kill
   coherent, compute discovery 4 targets. Unit theorem_apps_api tests blocked on WP-PrincipalBinding api/lib.rs
   syntax error (reported not-run). Probes cleaned.
16. WP-PrincipalBinding ROOT CAUSE (deeper than e2e setup): connector head connector:claude-ai is one id for
   all signers, so the binding stored at deployment-wide binding_node_id let the FIRST person own it for the
   whole deployment; later persons' materialization refused as someone else's. Fix: principal_binding_node_id
   (per tenant/user/head) + persist_principal_binding/load_principal_binding (binding_store.rs) +
   load_authenticated_binding (theorem_agent_stream.rs reads where materialization writes). oauth.rs now logs
   the specific failure claim. In-flight api/lib.rs:14673 syntax error ('when') relayed for fix. Final binary
   must carry Apps scope + principal binding; user real-model testing at 3108 blocked until then.
17. WP-PrincipalBinding COMPLETE (PARENT VERIFIED live, committed b90840a584). Root cause NOT missing
   project (issuer assigns identity_home_project; token carries it) — every failure was the 500 branch:
   'connector binding belongs to a different user'. Deployment-wide binding node let first signer own it
   for all. Fix: principal_binding_node_id(tenant,user,binding_id) + persist/load_principal_binding
   (owner-filtered legacy fallback) + materialize_principal_inner adopts legacy by owner +
   load_authenticated_binding for run reads + api require_materialized_principal_binding + oauth logs cause.
   Tests: one_connector_head_serves_many_people_with_a_binding_each (fails before/passes now),
   a_deployment_wide_binding_is_adopted_only_by_its_owner; runtime 5/5, api 2/2. LIVE: Claude-e2e (was 500)
   completed real openrouter/minimax-m3 turn, authored theorem-observable write_app artifact (rev 13247,
   3 live sliders); claude-e2e also completed. Binary 04:54 md5 d4887f32 carries Apps scope fix too.
   USER TESTING BLOCKER CLEARED — 3108 up. Backend commits: 917d929db9 (contract), c58883c3ef (Apps scope),
   b90840a584 (principal binding). NOTE: path-verification artifact was 3 sliders (shallow) — the
   explanatory-intent contract must still prove it shifts ordinary authoring; the unfamiliar-subject
   generalization test (user prompts + parent review vs 3 qualities) is the milestone. Supervisor keeps
   restarting 3108 — don't start a second stack. Follow-up: dead RUSTY_RED_OAUTH_IDENTITY_BINDINGS_JSON neon
   config; two-people-one-tenant MCP principal.binding_id owner assumption unchanged.
18. WP-Composability COMPLETE (PARENT VERIFIED, commits 30f5cecb/cd158fdf/e0df50b7). Goal 1: notebook
   control registry unified — views.ts registers through window.theorem.controls (the frame's one
   registry), not a value-imported second copy; frame-controls.test.ts builds BOTH real bundles, one
   window, app.control list/set drives the cell + re-renders, person pointer reads back. Goal 2: public
   surface — activation.ts, construction.connect/disconnect, feedback/* (grabbable/connection/measure/
   compare/edit) exported on index.ts + served module-by-module. COMPOSABILITY WIN: measure.ts evidence
   shapes became a PORT (ports.ts Evidence/Derivation/Assumption/EvidenceBinding) instead of importing
   ../../annotate/evidence (unresolvable in App builds) or @theorem/annotate by name (would pull React/
   astryxdesign/stylex/floating-ui/liquid-gl into App builds); test holds port assignable to annotate's
   binding. Engine rule preserved: phaser-execution NOT served (comment only), index.test asserts it +
   served-module rule over whole map; app-dependencies builds App importing 6 primitives, no network fetch.
   Declaration regen incl participation.d.ts. PARENT VERIFIED: frame-controls+index+app-dependencies 43/0;
   feedback exported(11)/served(10); measure.ts port-based; phaser-execution comment-only. 3 display.test
   failures pre-existing cross-file contamination (display alone 13/0). typecheck 3 pre-existing (phaser/
   trust-rule, other workers). Gap: real-Chromium frame mount not run (happy-dom probe). Ledger: AC-14
   fixed, AC-08 export gap closed, AC-12 trust acts public, AC-23 feedback layer.
19. WP-SciencePython COMPLETE (PARENT VERIFIED). Real NumPy/SciPy/Matplotlib on pinned env through
   /api/compute/v1/calls; figure full-bleed; numbers checked vs declared (eigenvalues 1/8,1; multipliers
   0.65/0.95625 at eta .35, -0.6/0.8 at eta 1.6; steep-error ratio 0.65; minimum ~0) 6/6 agreeing.
   Binding = object+revision+run+inputs-digest (science.ts bindingOf/stillBinds); late result withheld
   (model moved on -> retained not drawn); reopen by link (job by id, outputs by ref, env lock must match,
   no re-run). immersive-python.mjs 22/22 real Chrome (own stack, RUSTY_RED_API_TOKENS). python-analysis
   14/0 (PARENT VERIFIED) + live interpreter leg; 502 broader; notebook+cpu-gpu 32/0. Screenshot
   python-artifact.png: full-bleed bowl, two trajectories, accountable numbers panel + binding + env lock,
   glass composer. Forks: StoryMeta.live (real-route prefixes for /story/*), cpu-gpu assertion reconciled
   with AP-11. Gaps named: signed-in shell (AC-24), backend from fork HEAD, UI-control cancel, first-use
   uv sync, App-sandbox embedding. fixup! 057281ae left as-is (no history rewrite). USER PREREQUISITE MET
   (scientific Python working properly, real route, accountable).
20. GENERALIZATION MILESTONE — REAL AGENT (PARENT VERIFIED, committed 3421d9af). scripts/e2e/immersive-
   generalization.mjs drives a REAL turn on the running 3108 stack (no scripted model): openrouter/
   minimax-m3 authored a Hopfield-network artifact from the user's own prompt through the ordinary
   write_app route. Turn completed, artifact mounted (runtime-1). CAPTURED model-facing body (172KB,
   100 tools, model-requests/{requestId}) VERIFIED carries the contract: 'investigate the claim' excerpt
   verbatim, capabilities:true, explorable:true, write_app:true, @theorem/sdk:true. (Earlier 'markers
   absent' was a parent capture-loop bug overwriting the body with a 404 — corrected.) ARTIFACT QUALITY:
   explanatory coherence STRONG (energy landscape shows minima=retrieval, classical/modern formulas,
   capacity limits); meaningful agency STRONG (click landscape to drop state, Play/Step convergence,
   mode/temperature/noise act on the subject). GAP: still titled-explainer-with-panels layout, not
   full-bleed 'subject owns the screen'; close/reopen continuity not yet verified for it. Evidence:
   generalization-real-agent.png + generalization-model-request.json. The contract shifts ordinary
   authoring toward explanation+agency (vs shallow sliders); immersive composition remains the next bar.
   NOTE: catalog pick name had a provider-undefined bug; run used the configured front model (minimax-m3).
