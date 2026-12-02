# `@theorem/sdk` — the authoring contract (WP2-core)

Status: implemented in `src/lib/blocks/sdk/`; library `@theorem/sdk`. This record is
the contract the layer offers, and how each part PROJECTS over an authority that
already exists (`docs/plans/PLAN-IMMERSIVE-ARTIFACT-FRAMEWORK-1.0.md`, DR-01).

Source spec: `THEOREM-IMMERSIVE-ARTIFACT-FRAMEWORK-1.0.zip`, SPEC §4.1–4.3 and
§9.1, ledger TR-02/03/04/15/16. Baseline: UI `5b8ad464` here, backend Theorem
`43d2b00b71`.

## What this layer is

One component of an artifact, as an object a person can act on, plus the one
path an act takes. The layer adds the object/interaction/codec/gesture parts;
everything durable it uses was already there.

| Concern             | Existing authority                                                                                                                                 | What the SDK adds                                                                                                                                                                                                                                              |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Definition          | `theorem-apps/definition.rs` `ApplicationDefinition` (id, version, state slots, exported operations, ports)                                        | `ComponentDefinition`: the same identity and version, plus the authored state codec, its operation names (their descriptors live once, in the artifact's operation registry), its ports and its dependency closure                                             |
| Instance / identity | `theorem-apps/instance.rs` `ApplicationInstance` + `StateOwnerRef` (one owner per state slot)                                                      | `ObjectInstance`: a durable id assigned once, its definition ref+version, the state slot its domain state belongs to, its revision, and its state                                                                                                              |
| Operation           | `theorem-apps/operation.rs` `ExportedOperation`/`OperationKind`; dispatch, receipts and discovery in `artifact-runtime/operations.ts` `Operations` | `SemanticOperation` is an `Operation` — registered in `Operations.define`, invoked by `Operations.invoke` — with `effect`, stable target definition, argument units and preconditions. `dispatch` adds validation, `expectedRevision`, and an explicit outcome |
| Port                | `programmable-graph/model.rs` `ProgramPort` + `ScalarContract` (`value_type`/`unit`/`clock`/`rate`)                                                | `PortDescriptor`: direction, `value`/`event`, coordinate frame, sampling, single-writer ownership                                                                                                                                                              |
| Connections         | `theorem-apps/composition.rs` `DataConnection`/`Conversion`                                                                                        | The scene's own graph only: `SignalConnection` between port addresses, validated port-to-port. Cross-artifact composition stays composition.rs (WP5)                                                                                                           |
| Durable state       | `theorem/artifact-store.ts` (runs, chunks, blobs, idempotent ack) through the App bridge `artifacts.record`/`run`/`resolve`                        | A construction log: one run whose observations are whole-scene snapshots, appended at edit boundaries                                                                                                                                                          |
| Context             | `artifact-runtime/context.ts` `SubjectRef`                                                                                                         | A fourth subject kind, `object`: durable id + definition + the revision it names, with the state it showed                                                                                                                                                     |
| Codec               | none                                                                                                                                               | `StateCodec`: name, version, `encode`/`decode`, versioned recoverable migrations. Closures are never serialized                                                                                                                                                |
| Gesture             | none                                                                                                                                               | `Gesture`: begin/update/commit/cancel, one construction edit per drag, ordered samples for an intervention, capture released once, termination on Escape/focus loss/disconnection/surface removal                                                              |
| Port validation     | none (composition.rs validates its own graph)                                                                                                      | `connectionVerdict`/`writerConflicts`: identity-only agreement, every disagreement named at once, one writer per quantity                                                                                                                                      |
| Input               | none                                                                                                                                               | `attachDrag` (pointer capture, screen→model conversion, cancellation), `arrowNudge` (one operation per key)                                                                                                                                                    |

**The review rule, applied:** there is no second operation dispatcher (the
validated path calls `Operations.invoke`), no second object store (durable state
is an artifact run; the live state is the scene's working copy, as
`spatial/view.ts` holds model state), no second composition graph (the scene's
three relationship graphs are distinct and intra-scene), and no second port
vocabulary (`PortDescriptor` carries `shapeId`/`scalar` in `ProgramPort`'s own
terms).

## The four effect categories, and what each one decides

`EFFECTS` (`sdk/types.ts`) is the single table. `effect` decides persistence,
undo, scheduling and conflict behaviour, so no caller branches on an operation
name.

| effect         | changes          | undo                                    | durable                         | a gesture                                           |
| -------------- | ---------------- | --------------------------------------- | ------------------------------- | --------------------------------------------------- |
| `presentation` | the view         | no                                      | session only                    | commits once                                        |
| `construction` | the construction | **one completed drag = one undo entry** | the construction log            | commits once (preview is transient)                 |
| `intervention` | a run            | no (undo-edit ≠ seek-run)               | the run's ordered input samples | samples every update; cancel keeps what was applied |
| `observation`  | history          | no                                      | a stored result                 | commits once                                        |

## The one path every act takes

```
pointer drag ─┐
arrow key   ─┼─▶ Construction.dispatch(name, request) ─▶ validate ─▶ Operations.invoke ─▶ apply ─▶ Receipt
agent call  ─┘        │                                      │
                      │ target exists, is the definition       │ existing exact-key reuse, receipts,
                      │ the operation names, definition        │ result refs, determinism
                      │ version unchanged, expectedRevision,
                      │ preconditions (units, range)
                      ▼
              accepted | rejected | cancelled | superseded
```

- **No arbitrary-state setter.** `Construction` exposes `dispatch` and
  `preview`; the only public way a state changes is a registered, validated
  operation. `state(id)` returns a copy.
- **Stable target.** A request names `{id, definition}`. A call whose target no
  longer exists, or now carries another definition version, is refused
  (`unknown-target`, `target-moved`) — it never lands on whatever is there now.
- **Conditional update.** `expectedRevision` is compared with the target's
  revision; a mismatch is `superseded` with `stale-revision`, carrying both
  revisions.
- **Deduplication.** A repeated call (same operation, version, prior state and
  args) is one edit while the target has not changed since it was accepted;
  once the target has changed, the same call is a new edit. The signal is
  `Operations.invoke`'s own `reused`.
- **State is checked by the codec on the way in.** An accepted change is
  encoded, then decoded, so what is stored is exactly what a later read gets;
  a state with no JSON form (a closure, a class instance) is refused
  `state-invalid` and nothing is applied.

## Durability: what an acknowledged save promises

`DurableConstruction.commit()` appends one observation to the construction log
(a `RunRef` of `EngineRef.kind: 'theorem.construction-log'`, domain
`x-construction`) at an edit boundary: the whole scene as canonical JSON
(`theorem.construction/1`), its digest as `stateDigest`, `index` the ordinal,
`time` the construction revision. `record` answers only after the store has
taken the chunk. `status` is `pending` between an edit and its ack, `committed`
when the store answered, `failed` when it refused or the transport dropped — the
last acknowledged revision stays named either way, and a later `commit`
retries.

`reopenConstruction({store, runId, definitions})` reads a _new_ construction
from the store alone: `run` re-checks every chunk's bytes, its place and each
state's digest against the reference the chunk records; each object's state is
read by its codec, migrated from older versions where the codec declares how,
and refused (as a whole, with reasons) when any object cannot be read. Nothing
of the original page is consulted, and the store is never written by a read.

## Action log and evidence (WP2-core)

1. Read the plan (DR-01, the spine), `artifact-runtime/{types,operations,context}`,
   the spec ledger (TR-02/03/04/15/16, §4.1–4.3) and the backend authorities
   (`theorem-apps/{definition,instance,operation,composition}.rs`,
   `programmable-graph/model.rs`) before writing a shape.
2. Wrote this contract (commit 1) so every name could be checked against the
   authority it projects.
3. Built, test first, one module at a time: codec → object/operation/construction
   → gesture + pointer/keyboard adapters + the reference mass → construction log
   → library registration and the port contract.

Evidence, all run in this worktree:

| Command                                                                               | Result                                                      |
| ------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `bun test src/lib/blocks/sdk src/lib/blocks/artifact-runtime`                         | 108 tests, 0 failures                                       |
| `bun test src/lib/blocks/app-check.test.ts`                                           | 7 tests, 0 failures (includes the regenerated declarations) |
| `bun test src/lib/blocks/app-dependencies.test.ts`                                    | 33 tests, 0 failures (library registration)                 |
| `bun run typecheck`                                                                   | no errors                                                   |
| `bunx eslint src/lib/blocks/sdk src/stories/fixtures/immersive-artifact.ts`           | clean                                                       |
| `bunx prettier --check src/lib/blocks/sdk src/stories/fixtures/immersive-artifact.ts` | clean                                                       |

Each behaviour test was also run against a deliberately broken implementation
(recorded in each commit message): dropping the definition-version check, the
range check, the effect table's construction row, the state copy, the dedup, the
retire delete, committing every gesture update, releasing the capture twice,
cancelling by committing, never sampling an intervention, dropping the begin
revision, removing the key listener, ignoring a removed surface, grabbing every
press, reading the oldest observation, skipping the digest check, writing
unchanged state, disabling the edit's own save and claiming a failed revision
each turn the matching test red.

What this work package does NOT establish, and must not be read as: no rendered
surface (the fixture is data and adapters; the workspace that draws it is WP1's),
no engine/physics/game adapter (WP4), no package (WP3), no composition graph
validation beyond one pair of ports (WP5), and no deployment or real-backend run
— the durable tests run against the repository's fake of the backend routes.

## Seams another author builds on

- Another object: a `ComponentDefinition` + its operations registered in the
  same `Operations`, nothing else.
- Another effect: add to `Effect` and to `EFFECTS`; nothing branches on names.
- Another gesture: `Gesture` takes any operation name; `attachDrag` takes the
  screen→model conversion and the hit test, so a new view or renderer plugs in.
- Another codec/version: `StateCodec.migrations` is a chain of `from`/`to`
  steps; an unknown future version is refused, never guessed.
- `x-` extension points are kept wherever the runtime already has one
  (`PortDescriptor['x-port']`, `Effect`-independent `Change`).

## Forks and follow-ups

1. **Agent-facing effect category (backend, WP4).** `ExportedOperation` has no
   `ClientOperationEffect`; the SDK defines the four-category type now and
   projects it over `OperationKind` locally (construction/intervention →
   `Mutation`, observation → `Query`/`Action`, presentation → `Action`). The
   backend gains the field, and the agent's tool surface reads it, in WP4 with a
   migration of the projection — not here.
2. **Object subjects in `resolve`.** The backend's `resolve` knows source,
   result and moment subjects. An object subject is self-resolving locally (it
   carries the encoded state it names); a server-side resolution record is WP3.
3. **Zero-delay cycles.** Delivered in WP5's composition projection
   (`sdk/composition.ts`): a cycle over the projected steps is refused
   `composition-cycle`, naming every step in it. Delayed feedback is NOT
   exempt: `composition.rs` refuses every cycle, and the record has no field
   that would carry a boundary delay — see the WP5 section below.
4. **State slots.** `ObjectInstance.slot` names the `ApplicationInstance` state
   slot the object's state belongs to; binding a slot owner (an engine world, a
   database) is the physics/engine adapter's (WP4). The live state here is the
   scene's working copy and the durable state is the construction log.

## WP3 — construction as acts, prepared revisions, the accessible model (TR-04/08/22)

Status: implemented; this section is the record the next author reads.

### The composition projection (SPEC 9.1, TR-15 of the spec zip)

`composition.ts`. A connection between two components is projected onto
`theorem-apps/composition.rs`'s own record — `steps`, `DataConnection`s, an
explicit `Conversion`, one `CompositionTrigger` — in that file's wire names, so
nothing rides along unread (`Composition` parses with `deny_unknown_fields`).
It schedules nothing and solves nothing: the record is what the backend's own
`Composition::validate` then reads.

| Spec 9.1 mode      | What it projects                                                                                                                                                                                                       |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Saved/asynchronous | the producer as a `Job` step (its durable work reference is what makes it asynchronous) + a `DataConnection` carrying the result                                                                                       |
| Ordered events     | the event source as the trigger (`CompositionTrigger::Subscription` — a subscription is never callable, so never a step) + the step it starts; what the event carries arrives as a `CompositionInput` the run supplies |
| Scheduled sampled  | two steps + a `DataConnection`; the declared period and delay are reported as a gap (below), not invented as a field                                                                                                   |

Refusals reuse the port contract (`connectionVerdict` for direction, kind, type,
unit, clock, frame and sampling; `writerConflicts` for one writer per quantity)
and add what the record has its own rule for: `shapes_compatible` (equal scalar
contract and equal `shapeId`; the tabular exception does not apply, because this
layer declares no column contract), `composition-cycle` (every step in the loop
named — no implied algebraic-loop solver), `composition-port-unfed`,
`composition-trigger-conflict` and `composition-schedule-conflict` (one trigger,
one period; two of either are two compositions), and a per-mode kind check
(`composition-async-source-not-job`, `composition-event-source-not-subscription`,
`composition-operation-not-callable`). A kind nothing knows is refused
(`composition-operation-kind-unknown`), never guessed.

**Identity.** A step is `(instance_id, operation)` and its record id is
`<object id>#<operation>`; a port is a named port of that object. No renderer
index, array position or DOM path appears in the record, and a cross-artifact
connection names the two objects' own durable ids. The scene's `SignalConnection`
id is the connection's id, so the dataflow graph and the composition graph name
one relationship rather than two.

**What it could not carry** — each entry names the field `composition.rs` would
need, and none is smuggled into a side table (`CompositionProjection.gaps`):

| Gap code                              | Field it needs                                               | Why                                                                                             |
| ------------------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| `composition-connection-mode-missing` | `DataConnection.mode`                                        | the record keeps steps and ports, not which of the three modes composed them                    |
| `composition-step-schedule-missing`   | `CompositionStep.schedule { period_ns, delay_ns }`           | a scheduled sample's period and boundary delay have no field                                    |
| `composition-stale-policy-missing`    | `DataConnection.stale_policy`                                | an async result's stale-result policy is a connection semantic the record lacks                 |
| `composition-trigger-payload-missing` | `CompositionTrigger.Subscription` (the event's payload port) | the trigger names the event, not what it carries, so the run supplies it as a composition input |

Two rules are not checkable here and are declared rather than faked: an
operation's own input/output ports are `ProgramPort`s on `ExportedOperation`,
which `SemanticOperationDescriptor` does not carry, so coverage is checked
against the _definition's_ ports (an input whose `writer` is `connection` must be
fed exactly once); and a conversion's shape bridging is checked through the
adapter definition's ports for the same reason. Adding `ports` to the SDK's
operation descriptor is the follow-up that removes both caveats.

### The notebook lifecycle (SPEC 8.4, TR-14 of the spec zip)

`lib/notebooks/lifecycle.ts` owns the stage nomination. A cell's `theorem.stage`
mark is read as a nomination of an OUTPUT, and the output must be one the stage
can hold: a drawn cell (`autodisplay`, or `view(...)`) is; a Markdown cell
(`stage-markdown`), a cell that only names a value (`stage-not-shown`) and a cell
that does not compile (`stage-unreadable`) are refused, with one sentence the
surface shows. `observable-document.ts` passes `stage` only for a supported
nomination, so a marked prose cell leaves the notebook a document at every size
instead of claiming an empty stage.

`marimo.ts`'s recorded page declares itself (`<meta name="theorem:recording">`)
and makes the controls inside its outputs inert as it parses:
`neutralizeRecordedControls` sets `disabled`, `aria-disabled` and
`tabindex="-1"` on inputs, selects, textareas, buttons and slider/checkbox/switch
roles. Values, charts and prose stay readable and selectable — reading a
recording is the point of keeping one. The page runs that function's own source,
so the rule the test exercises and the rule the page runs are one function.

What the existing notebook boundary already guarantees, now pinned by a test
through the host: a cell that runs again keeps its view instance and revision,
keeps the first observation it reported (an old result cannot overwrite what the
receipt names) and builds no second frame; a control's registration is disposed
when the element a re-run replaced leaves the page (`sandbox/views.ts`'s
`whenGone`, proven in `sandbox/views.test.ts`) — a second, framework-owned
disposal path was NOT added, because two owners of one lifetime is the defect
this record exists to avoid.

### Evidence (all run in this worktree)

| Command                                                                                                | Result                      |
| ------------------------------------------------------------------------------------------------------ | --------------------------- |
| `bun test src/lib/blocks/sdk/composition.test.ts`                                                      | 23 tests, 0 failures        |
| `bun test src/lib/notebooks`                                                                           | 63 tests, 0 failures        |
| `bun test src/lib/blocks/sdk src/lib/notebooks src/components/artifacts/notebook-artifact.test.tsx`    | 285 tests, 0 failures       |
| `bun test src/lib/blocks/sdk src/lib/blocks/app-check.test.ts src/lib/blocks/app-dependencies.test.ts` | 237 tests, 0 failures       |
| `bun run typecheck`                                                                                    | no errors in the files here |
| `bunx eslint` on every file here                                                                       | clean                       |

Every behaviour test was run against a deliberately broken implementation; the
commits record which mutation turned which test red (composition: the Job rule,
the cycle walk, the rate comparison, the single-writer check, the unfed rule, the
trigger conflict, two gap fields, an identity shortened to a local name, a
duplicated event payload; lifecycle: the Markdown refusal, the neutralizer's
`aria-disabled`).

### What this does not establish

- **No real backend run.** The projection produces the record; nothing here
  posts it to `composition.rs` or runs it, so a run receipt, a parked `Job` and
  `validate_run_receipt` are the backend's own tests' evidence, not ours.
- **The three modes are not distinguishable in the record.** Only the trigger
  (ordered events) and the steps' kinds differ; the gap above is the honest
  statement, and the field is a backend change.
- **No delay is honoured anywhere.** A scheduled connection's period and delay
  are declared, and a cycle is refused whether or not a delay was declared.
- **No screen reader ran** on the stage refusal line or on a neutralized
  recording.
- **A recorded output's controls are disabled, not removed**: a marimo recording
  can still _look_ like it has widgets, dimmed, where a host that renders its own
  static export might omit them.

Status: implemented; this section is the record the next author reads.

### The four acts, on the path that already existed

`construction-ops.ts` registers four semantic operations beside the
definitions' own: `construction.create`, `construction.duplicate`,
`construction.delete`, `construction.extract`. They are `SemanticOperation`s,
registered in the artifact's `Operations`, invoked by `Operations.invoke` and
applied by `Construction.apply` — no second dispatcher (DR-01).

What differs is **declared, not named**, so `check` has one rule for all of them:

| Declaration                   | What it decides                                                                                                                                                                                                                        |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scope: 'new-object'`         | the request names an identity that is **not here yet**: it must be absent, must not be a tombstone, and its definition version must be here (`create`, `duplicate`)                                                                    |
| `scope: 'object'` (default)   | the request names an object that **is** here: same ref, same revision, as before (`delete`, `extract`, `mass.move`)                                                                                                                    |
| `target: CONSTRUCTION_TARGET` | the act is artifact-level: the object's definition need not declare it, and the operation is discovered beside the definitions' own (`/theorem/sdk#construction-ops`)                                                                  |
| `reads: 'scene'`              | the act is given the scene as JSON (`SceneView`: identities, three graphs, each definition's JSON header): what it read is part of the call, so it is part of the result key, and a second call at a changed scene is a different call |

`Change` grew `scene?: SceneEdit` (relationships to add, objects to retire,
definitions to save, relationships declared-not-carried); `Change.state` on a
`new-object` act is the state the object is **created** with, its definition's
`initial` for the arguments. `apply` is still the only place a scene changes: it
validates everything first (identity free, definition here, state written by the
codec, relationships port-to-port with one writer per input, declarations not
cyclic) and mutates only if all of it holds. A receipt now carries
`scene?: AppliedScene` — what the act added, retired, related, removed and
declared — so nothing an act did is inferred afterwards.

| Act       | Undo entry                                                | Durable               | Refusals it owns                                                                    |
| --------- | --------------------------------------------------------- | --------------------- | ----------------------------------------------------------------------------------- |
| create    | the object, which undo takes out as a tombstone           | the object            | `object-exists` (here, or taken out), `unknown-definition-version`, `state-invalid` |
| duplicate | the copy, and the wires it added                          | the copy              | `wrong-target` (not the definition it copies), `target-moved`, `writer-conflict`    |
| delete    | the object, its state and the relationships that named it | nothing + a tombstone | `deleted-target`, `stale-revision`, `target-moved`                                  |
| extract   | the declaration                                           | the declaration       | `empty-selection`, `wrong-target`, `dependency-cycle`, `definition-exists`          |

**Duplicate** copies the state and the wires the source _reads_ (one writer still),
and **declares** — with a code and a sentence — every relationship it could not
carry: an output wire (a second writer), a constraint (it names bodies a copy is
not), a containment (the copy is not that child). Nothing is invented to fill the
gap. **Extract** writes the selection's closure and every relationship that
touched it, each as a boundary port (`offered-output`/`required-input`) or as a
declaration with its reason (`interior-wire`, `interior-constraint`,
`constraint-names-outside-body`, `contained-outside`, …). The definition it saves
is **composed** from the members' own codecs and dependencies
(`composedDefinition`), never from a copy of their shapes; the record is what a
save writes, and a reopen derives the same definition from it.

`resolve(id)` answers held / `deleted` (with the tombstone) / `unknown`, so a
reference to a taken-out object is never rebound onto whatever holds its place.
`impact(next)` names a definition update's dependents and whether the states
already written can be read by the new codec (schema, codec name, declared
migration steps). `fork()` copies identities, states, tombstones and saved
definitions without sharing anything.

### Prepared edits and conflict (TR-08)

`prepared.ts`. `prepare` names the target identities, the revision each was at,
the definitions the edit relies on and the class of the whole (the widest of its
acts), and refuses — before anything runs — a deleted target (`deleted-target`),
one that is not here (`missing-target`), an identity already taken
(`identity-taken`), a definition version this construction does not have
(`incompatible-version`), a revision that already moved (`stale-revision`), one
identity named twice (`overlapping-targets`) and an empty edit.

`applyPrepared` checks every act through `Construction.verdict` (the read-only
twin of dispatch's checks) before any changes anything, then dispatches them in
order through the one path. `conflictOf` names **every** change at once with
`resolution: 'none'` and two honest alternatives, `retry` and `fork`; nothing is
merged and a newer accepted revision is never overwritten.

The basis of an edit is the **construction revision** it was prepared at, plus the
identities it names — which is what makes one requirement true without a second
per-object counter: _a presentation change does not fork construction_. While the
construction revision is the one in force, a selection or a camera change since
preparation is not a change to the model, so each act's conditional revision is
read again as it stands (`requestAt`); once the model has moved, the revision the
edit saw is the one it names and anything else is a conflict.

A fork is `artifact-runtime`'s own branch record: `forkRun` writes a `RunRef`
whose `parent` is the run and the moment it forked at, and `forkOf` branches the
scene as it stands (the caller registers the artifact's operations on it, as
`reopenConstruction` takes a `register` — an operation's `run` is code, so a
descriptor cannot carry it).

### The accessible model (TR-22)

`semantics.ts`. A definition declares what it is to a person who cannot see it
(`AccessibilityDescriptor`: role, its own word for what it is, label, summary,
the sentence its state is spoken as, decorative-or-meaningful motion, how a
change is announced). `projectSemantics` derives a node per object — identity,
`domId` from the identity (never the order), revision, role, label, spoken state,
relationships by identity with what the object is in each, operations, focus
target, live policy, motion — and one node for the scene. A definition that
declares nothing is still projected honestly: its definition's name, its state as
the codec writes it, and no operations.

- **Operations are discovery's own.** The node's list is the registry's
  descriptors filtered by what the act names; `perform` is `dispatch` with the
  keyboard as its entry, at the revision the node described. There is no second
  action registry.
- **Live regions.** `announcements(was, now)` says one line per object that
  appears, goes, or has different spoken words — never a line for an edit that
  changed no words, never a line for a definition that asked to be silent. Frames
  are not edits and are never projected.
- **Focus.** `tabIndex` 0 where a node is actable; `focusAfterLoss` walks out to
  the container that survives and then to the scene.
- **Reduced motion** suppresses `motion: 'decorative'` and keeps
  `motion: 'meaningful'`: a mass moving is the simulation, and its value and
  operations are identical either way.

### The rendered surface (TR-05)

`src/stories/fixtures/immersive-construction.tsx` draws a running construction on
the presentation work's `Stage`/`StageCanvas` (its conventions are `MASS_SCENE`'s:
100 px/m, origin centred, what a pointer means), binds one `attachDrag` per object
on that canvas, binds the arrow keys only while a node has focus (nothing typed
into the composer can move a mass), and renders the projection's nodes, a
`role="status" aria-live="polite"` line and the acts (add, duplicate, delete,
undo). `immersive-construction-story.tsx` mounts it as the workspace column with
the real `Thread` told the scene covers it (`concealed`) and the real
`ComposerFloatHost`, so the one composer element floats over the scene's foot.
Story `immersive-construction`; `scripts/e2e/immersive-construction.mjs` drives it
in Chrome.

### Evidence (all run in this worktree)

| Command                                                                                                           | Result                                                                  |
| ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `bun test src/lib/blocks/sdk`                                                                                     | 142 tests, 0 failures (31 new)                                          |
| `bun test src/stories/fixtures/immersive-construction.test.tsx src/stories/immersive-construction-story.test.tsx` | 5 tests, 0 failures                                                     |
| `bun test src/lib/blocks/app-check.test.ts src/lib/blocks/app-dependencies.test.ts`                               | 40 tests, 0 failures (new modules registered, declarations regenerated) |
| `bun run typecheck`                                                                                               | no errors                                                               |
| `bunx eslint` / `bunx prettier --check` on every file here                                                        | clean                                                                   |
| `E2E_UI_PORT=3457 node scripts/e2e/immersive-construction.mjs`                                                    | 9/9 checks, screenshot written                                          |

Each behaviour test was also run against a deliberately broken implementation:
not retiring a deleted object (4 red), not carrying a duplicate's input wire (1
red), dropping an interior constraint from an extract (1 red), removing the
model-revision guard from a prepared edit (1 red), announcing an edit that
changed no words (3 red), never focusing the surviving container (1 red), and not
refusing an identity already taken (red at `apply`'s invariant instead of
`check`'s validation — the rule holds in both places by design).

The browser run: the scene fills 1280×900, both objects are `figure`/`Mass` nodes
with their spoken state and `tabIndex` 0, the real composer is inside
`[data-composer-float]` at `{x:291.4, y:755.6, w:697.1}` (the same 697.1 width
WP1's real-shell receipt measured), a mouse drag moves `mass/a` from −2 m to +1 m
and nothing else moves, the live line reads `Mass: at 1 m right, 0 m up`, and no
uncaught error reached the page. Screenshot:
`docs/plans/evidence/immersive-1.0/immersive-construction-wp3.png`.

### What this does not establish

- **No screen reader ran.** The model a DOM adapter draws from is tested; NVDA,
  JAWS and VoiceOver against a rendered page are not, and no conformance is
  claimed. The fixture renders the nodes and a live region, which is what such a
  test would need.
- **The compound object has no operations of its own.** An extracted
  sub-construction instantiates (its state composes its members'), and acting on
  one member of a compound needs a member-scoped target — a later package's.
  Declared in the record rather than faked.
- **Ports of an extracted definition are declarations.** They say what a
  connection from outside may reach; nothing yet connects to them, and the
  composition graph is WP5's.
- **Undo of a scene act is in-memory.** A save writes the scene after it; the
  undo entry itself is not persisted (the log keeps the revisions, not the
  reverse edits).
- **`attachDrag` commits its last sampled update.** A release with no intervening
  move commits the position of the press (what a browser sends); a pointer is not
  re-sampled at `pointerup`.
- **The story is a fixture, not the shell.** It draws into its own column with
  the shell's composer float; wiring it into `ArtifactRuntimeHost` (so the same
  scene opens from a reply) is a follow-up for that owner.

### Composability notes

- One dispatcher: acts are `SemanticOperation`s on `Operations`; the prepared
  layer calls `verdict` + `dispatch`; the accessible layer calls `dispatch`;
  nothing has its own invoke path.
- One scene authority: only `apply` mutates. `applyScene` validates before it
  mutates, and the "identity is never reused" rule is enforced both as
  validation (`check`) and as the invariant at the mutation point.
- One composition graph: `closure`/`cycleThrough` walk the definitions this
  construction holds, including saved declarations; a cycle is refused with the
  path. No second dependency graph is stored.
- One accessible model: derived per projection from the scene, its codecs, its
  graphs and its registry.
- Removed rather than kept: a slot-uniqueness branch in `applyScene` no act could
  reach (an act's slot is `object/<id>` and identities are unique); the rule
  lives where a slot can be named (`instantiate`).

## WP6-science — the numerical model, the oracle, and the live coupling (AC-10/AC-21/AC-15)

Status: implemented in `src/lib/blocks/sdk/science.ts`, `src/lib/blocks/sdk/coupled.ts`
and `src/lib/blocks/sdk/descent-oracle.test.ts`; not exported from `@theorem/sdk`'s
entry point yet. Source spec: SPEC §4.4 and §9.1, ledger TR-10 (scientific Python),
TR-21 (mathematical validity) and TR-15 (bounded composition, the live half); the
plan's DR-01/DR-02. Baseline: UI `a50a9e91` in this fork.

### The projection (DR-01): what the binding adds to the compute authority

| Concern          | Existing authority (unchanged)                                                                | What the binding adds                                                                              |
| ---------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Analysis call    | `theorem-compute/{ops,env,job}.rs` through `theorem/app-compute.ts`'s `/api/compute/v1/calls` | `AnalysisRequest`: the interface's own request, bound to one object, revision and run moment       |
| Environment      | `env.rs` `EnvironmentSpec`; the receipt's `EnvironmentReceipt` (`lock_digest`, interpreter)   | `EnvironmentIdentity`: id, lock and interpreter taken from the receipt, never from the request     |
| Inputs           | `ComputeRequest.inputs` (`InputRef`, the `value` origin)                                      | Named inputs read from `ModelView.state`, and the digest of the set                                |
| Run and revision | `artifact-runtime` `RunRef`/`ObservationRef`; `Construction`/`ObjectInstance` revisions       | `ScienceBinding`: run, object, revision, moment, inputs, digest                                    |
| Results          | `result.json` and outputs by reference (`job_view`'s `ref`)                                   | `OutputRef`s kept beside the binding; bytes are read, never copied into the receipt                |
| Cancellation     | the `cancel` action (local job process trees) / the page worker's `stop`                      | `Science.cancel`, per target, with the state the target answers                                    |
| Page Python      | `python/runner.ts` `runInBrowser` (Pyodide in the page's worker)                              | the same worker, submitted through the same binding, and honest about keeping only the page's life |

Rules the layer owns:

- **A binding is one object at one revision.** `stillBinds` compares the object, its
  definition version and its revision. A completion whose binding no longer holds is
  retained under its own run and changes nothing; the caller applies a reading through
  `Construction.dispatch`, so the model's own conditional update is not bypassed.
- **A receipt always keeps the binding, the inputs, the outputs by reference and a
  recipe** (source, params, seed, environment spec). A cancelled or failed run keeps
  its state and its error instead of a value.
- **An unknown job state is refused** (`state-unknown`), never mapped to a guess.
- **Reopening is a read of the target.** `reopenAnalysis(receipt, compute)` re-reads the
  job's result and every output by reference and refuses when the host's environment
  lock is not the one the numbers were produced with (`environment-moved`). A page run
  has nothing to reopen and says so (`reopen-unavailable`, with the recipe to re-run).
- **The two targets keep different things**, said in `SCIENCE_LIMITS` rather than
  inferred: a page run is `durability: 'page'` (its interruption takes the heap, and what
  remains is the acknowledgement and the recipe), a computation is `durability: 'job'`
  (its state is read by id after a reconnect, and a job whose server stopped reads
  `interrupted`). Both declare `cadence: 'boundary'`: an analysis is submitted at a
  declared boundary, never per frame.

### The coupling (TR-15, the live half)

`coupled.ts` drives a composition plan that `composition.ts` projects. It holds no port
rule and no record of its own: `projectComposition` is the constructor's first act, so an
incompatible unit, a mismatched frame, a second writer or an undeclared instantaneous
cycle is refused before anything steps. A pair that does not agree is projected when the
plan declares a conversion, and the record carries the adapter (`input_port`/`output_port`)
as the backend's own field.

- **A boundary is the plan's period, counted in the run's own steps.**
  `boundaryCounts` divides the declared `periodNs` by one count of the run's
  `physical-time` axis and refuses a period that is not a whole number of counts
  (`boundary-not-integral`), or a plan with no scheduled sample at all
  (`boundary-undeclared`). The schedule the composition record cannot carry (WP5a's
  `CompositionStep.schedule` gap) is honoured here, and only here.
- **One boundary is stepped once.** The driver steps through a `CoupledStepper`
  (`RunCoordinator` satisfies it structurally: `steps`, `step(count)`, `latest()`) and
  refuses with `duplicate-step`, naming both counts, when the run stands somewhere other
  than where the coupling left it. A renderer is handed `ModelView` and cannot step at
  all; a game runtime that steps on its own is what the count check catches.
- **A reading is written through the instrument's own operation** (`dispatch`, entry
  `agent`), and the analysis is submitted with a binding of the instrument at the revision
  that write made.
- **Association is the boundary's.** `settle` looks the completion up by the submission
  it was given, and applies it only when the receipt succeeded, the boundary is not older
  than the one already applied (`stale-reading`), and the binding still holds
  (`stale-binding`). Everything else is retained, in arrival order, with the boundary it
  was computed for: a delayed completion, a reordered one and a cancelled one all keep
  their own inputs. The write itself uses no `expectedRevision`: the binding check is the
  same comparison, with no await between the check and the dispatch.

### The oracle (TR-21), and why it is independent

`descent-oracle.test.ts` builds the model from its DECLARED data (eigenvalues 1 and 1/8,
the declared turn) with its own rotation and matrix multiplication, decomposes a symmetric
2×2 from its trace and determinant, steps its own recurrence, and counts reversals on its
own eigenvector. The kit is then asked the same questions and must agree:

- the kit's `bowl(κ)` is the oracle's `R diag(1/κ, 1) Rᵀ`, entry by entry (κ = 2, 4, 8, 20);
- its eigenvalues are exactly 1 and 1/8, and the curvature along `AXES.steep`/`AXES.flat`
  is 1 and 1/8 — a reflected axis is parallel to neither and reads a value between them,
  which is the bug WP5b fixed, so the sign is not free here;
- η = 0.35 keeps **0.65 / 0.95625** and η = 1.6 keeps **−0.6 / 0.8**, as three
  independent readings of one fact: `1 − ηλ` from the declared eigenvalues, the kit's
  `multipliers`, and the ratio the kit's own `advance` measures along each eigenvector;
- **the oscillation is the model's, not the picture's.** The steep error reverses at every
  step while world x reverses nowhere over the same twelve steps (the flat mode still
  dominates it); rotating the view changes the screen-axis count (0 → 10 over the angles
  tried) and changes the eigenmode count not at all;
- **an orthogonal change of coordinates, applied to all three at once** (the quadratic
  `QᵀAQ`, the gradient `Qᵀ∇L`, the start `Qᵀw`): the trajectory maps back onto the
  original to 1e-12, and the eigenmode classification is identical in the turned frame;
- **stability is per axis.** The steep axis crosses at η = 2 and the flat at η = 16; at
  η = 2 the error alternates with a constant magnitude for 40 steps; at η = 3 the worst
  case is out (steep multiplier −2, `diverges: true`) while a start with **no projection
  on the unstable axis** converges monotonically, and a start a thousandth of a unit onto
  that axis diverges past the kit's own loss ceiling. The kit's `diverges` is therefore a
  bound, not a claim about every trajectory, and the test says so.

The numerical leg runs the DECLARED analysis source — the same string the science layer
submits, which reads `theorem.input('state')` and answers `theorem.result(...)` — under
NumPy and SciPy, against declared expectations: `numpy.linalg.eigvalsh` and
`scipy.linalg.eigh` both give [1/8, 1], both multipliers pairs are exact, and
`scipy.optimize.minimize` (CG) reaches the minimum at (0, 0) with loss 0. It is opt-in
(`THEOREM_TEST_PYTHON=<interpreter with numpy and scipy>`) and says when it was skipped.

### Evidence, all run in this worktree

| Command                                                                                                | Result                                                                       |
| ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| `bun test src/lib/blocks/sdk`                                                                          | 278 tests, 276 pass, 2 skipped (the NumPy/SciPy leg), 0 fail                 |
| `THEOREM_TEST_PYTHON=…/scientific/.venv/bin/python bun test src/lib/blocks/sdk/descent-oracle.test.ts` | 15 tests, 15 pass — the numerical leg ran live on NumPy 2.5.5 / SciPy 1.18.1 |
| `bun run typecheck`                                                                                    | no errors in these files                                                     |
| `bunx eslint` / `bunx prettier --check` on the three files' five paths                                 | clean                                                                        |
| 21 mutations, one at a time (below)                                                                    | every one turned at least one test red                                       |

| Mutation                                               | Red tests |
| ------------------------------------------------------ | --------- |
| `stillBinds` ignores the revision                      | 2         |
| the request drops the declared outputs                 | 1         |
| reopen ignores the environment lock                    | 1         |
| `cancel` asks the target for nothing                   | 2         |
| a stopped page run claims it answered                  | 1         |
| a page run is read before it answers                   | 1         |
| an unknown job state is guessed                        | 8         |
| an output is claimed for a page run                    | 1         |
| a binding's digest is a marker                         | 1         |
| a boundary is stepped whatever the run stands at       | 1         |
| a late completion overwrites a newer reading           | 1         |
| a result for a state the model left is written         | 1         |
| a cancelled analysis is applied                        | 1         |
| the physical output never reaches the instrument       | 3         |
| a period that is not whole counts is rounded           | 1         |
| a completion is associated with the newest boundary    | 1         |
| a boundary is read whether the sample holds its source | 1         |
| the kit's steep axis is the reflected one              | 2         |
| the kit's multipliers belong to the other axis         | 3         |
| the kit steps uphill                                   | 2         |
| the kit counts alternation on world x                  | 1         |

### What this does not establish

- **No live `/api/compute/v1` receipt.** No signed-in Theorem deployment was running in
  this worktree, so every interface call here is against a fake that keeps the backend's
  job rules (start-once, answer-by-id, cancel-only-running, outputs by reference, the
  environment receipt). The numbers ARE live — from the pinned environment's own
  interpreter — but the HTTP route was not exercised. The fake is named as a fake in the
  tests' own header comments, and no test claims a live receipt it did not get.
- **The page target ran as a double.** Pyodide was not loaded; `BrowserPython`'s contract
  is exercised, the worker is not.
- **Not wired into a story or the shell.** Nothing here registers a `Coupling` with a
  workspace, a renderer or a game loop; `RunCoordinator` is satisfied STRUCTURALLY (the
  coupling's own tests use a double of it), and Rapier was not put behind it. That wiring,
  and exporting these modules from `@theorem/sdk`, is the workspace owner's.
- **A conversion is projected, not run by the coupling.** The adapter is carried in the
  record; invoking it is the run's step machinery's job.
- **Momentum is not challenged by the oracle**, because the acceptance criterion states
  zero momentum; `multipliers`' momentum recurrence (the update matrix's roots) is
  untouched here.
- **No performance measurement**; an analysis is submitted per declared boundary, and what
  that costs a long run was not profiled.

### Composability notes

- **One compute interface.** Every call is `AppCompute.call`'s own action; there is no
  second job store, no shell and no bespoke probe. `appCompute` was not modified.
- **One environment vocabulary.** The spec is `env.rs`'s; the identity is the receipt's.
- **One composition record.** `projectComposition` produces it; the coupling consumes it
  and adds a driver, not a second graph.
- **One stepper.** `CoupledStepper` is `RunCoordinator`'s surface, so the coupling cannot
  become a second run clock.
- **One write path.** The instrument is written by `Construction.dispatch`, entry `agent`.

## WP6-context — a note's evidence, and the second agent's continuation (AC-20/AC-23)

Status: implemented in `src/lib/blocks/annotate/{evidence,claim}.ts(x)`,
`src/lib/artifacts/capabilities/{records,continuation}.ts` and
`scripts/e2e/immersive-continuation.mjs`. Source spec: SPEC §4.1 and §4.3, ledger
TR-20 (annotations bound to evidence) and TR-23 (another agent continues the
construction); the plan's DR-01. Baseline: UI `dbe1e132` in this fork.

### What a note is about, and on what it rests (TR-20)

| Concern        | Existing authority (unchanged)                                                                                                         | What the annotation layer adds                                                                               |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Subject        | `artifact-runtime/context.ts` `SubjectRef` — an object by durable id, definition and revision; one moment of a run; a source; a result | Nothing new: a claim holds the runtime's own reference                                                       |
| Evidence       | `artifact-runtime` `ObservationRef` (run, step, domain, run time, state digest)                                                        | `Evidence`: that moment plus the state it showed, as canonical JSON, kept with the claim                     |
| Placement      | `annotate/anchors.ts` `AnchorStore` — where a renderer drew something this frame                                                       | `subjectAnchor(subject)`: `object:<id>` or `moment:<run>#<step>`, so placement is a projection of identity   |
| Claim state    | none                                                                                                                                   | `evaluateClaim` → `current` / `updated` / `historical` / `invalid` / `unresolved`, with the revision it read |
| Derived values | none                                                                                                                                   | `Derivation` (`deriveOf(name, version, read)`), reading the state as the codec wrote it                      |
| Assumptions    | none                                                                                                                                   | `Assumption` (`assumptionOf(statement, holds)`), read from the state the subject shows                       |

The rules the layer owns:

- **Identity, not position.** An anchor is what a renderer wrote this frame; a
  subject is what the claim is about. `subjectAnchor` gives an object's own
  durable identity (`object:<id>`, the name `@theorem/sdk`'s renderer adapters
  already write) or a run's moment, so a camera move, a reorder, a host
  exclusion or a resize changes where a note is and never what it says. A
  deleted identity is never answered as whatever was drawn where it was: the
  anchor is still the deleted object's, and nothing is drawn there.
- **A state-specific claim names the moment it read.** `bindingProblems` refuses
  a claim that reads a value or rests on an assumption without evidence, and
  refuses evidence whose revision is not the revision its subject names. The
  moment's state is kept with the claim, so the claim is still readable after
  the scene moves on or the subject is gone.
- **The supporting state either re-reads or says it is historical.** The same
  state → `current`. A different state and a declared derivation → `updated`,
  with the value read and the revision it was read at. A different state and no
  derivation → `historical`, naming the revision it read and the one the subject
  is at. A deleted subject → `historical`, naming the revision that took it out.
  An assumption that stopped holding → `invalid`. A subject the scene never had
  → `unresolved`. Nothing is inferred silently in any of these.
- **Human words are never rewritten.** `evaluateClaim` returns no prose at all;
  `<Claim prose verdict>` renders the person's words byte for byte and puts the
  reading (and the reason it is not current) in their own lines. A label, a note,
  a highlight and a brace of one subject may carry one binding: the binding is
  what they share, and what is drawn is the App's choice.
- **A derivation is code, not data.** Like a codec's functions it is declared
  where the claim is written and named by version; a package that carried claims
  would carry the name and the version, not the closure. Nothing serializes a
  claim yet (see below).

### What a continuing agent is given (TR-23)

`continuationContext({ manifest, state, definitions, discovered })` is the
request one continuation turn carries, assembled only from owners that already
say it:

| Part                               | Where it comes from                                                                                                                                |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| artifact, objects, revision, entry | the package's `theorem-package.json` and `state/construction.json`                                                                                 |
| primitives                         | the package's `definitions.json` — its operations as discovery answered them, not a second list                                                    |
| providers                          | theorem-compute's `discover` answer, provider by provider: ready, or why not with what is ready instead                                            |
| documentation                      | this build's capability records, in a declared order: `@theorem/sdk`, `@theorem/runtime`, `@theorem/annotate`, then the libraries the package pins |
| examples                           | the selected records' own worked examples                                                                                                          |
| obligations                        | the codec each definition names, the runtimes the package pins, the one path an operation is added through, and the revision rule                  |
| budget                             | what the request weighs against its limit, and everything left out, named by record or by section                                                  |

`continuationText` is the request as an agent reads it. The budget
(`CONTINUATION_BUDGET`, 24 KiB) is set just above the three records a
continuation needs (~21 KiB), so everything fits; a smaller limit drops the
documentation from the end of the declared order, names what it dropped _inside
the text_, and — if the request's own body does not fit — says the request is
over budget instead of silently sending part of it.

`library:@theorem/sdk` is published as a capability record so an agent can find
it at all ("extend a saved artifact", "semantic operation", "state codec", …),
and the annotation record now describes claims. The SDK's entry point is
unchanged: it already exported what an extension needs (`Construction`,
`dispatch`, the acts, discovery, codecs, prepared edits, the accessible
projection). The package reader/writer is deliberately _not_ on `@theorem/sdk`'s
served entry: it is the host's job to open a package, and `fflate` and
`node:fs` must not reach an App build.

### Evidence (all run in this worktree)

| Command                                                                              | Result                                                                                                     |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `bun test src/lib/blocks/annotate src/lib/artifacts/capabilities src/lib/blocks/sdk` | 340 pass, 2 skipped, 0 fail (annotate: 16 new; capabilities: 10 new)                                       |
| `bun run typecheck`                                                                  | no errors                                                                                                  |
| `bunx eslint` / `bunx prettier --check` on every file here                           | clean                                                                                                      |
| `bun scripts/e2e/immersive-continuation.mjs`                                         | 12/12 checks, exit 0; receipt `docs/plans/evidence/immersive-1.0/immersive-continuation.{json,request.md}` |
| `bun test src/lib/blocks/app-check.test.ts src/lib/blocks/app-dependencies.test.ts`  | 40 pass (library sources and declarations regenerated)                                                     |

Each behaviour test was also run against a deliberately broken implementation:
an anchor by position instead of identity (7 red), a moved state counted as the
one it read (5 red), an assumption never read (2 red), a deleted subject
answered as unresolved (2 red), the reading written into the words (2 red), a
value stated without the moment it read (1 red), a step answered as historical
(1 red); and, for the continuation, an unbounded selection (1 red), every
provider counted ready (2 red), the annotation layer read first (2 red), a
reported size that is not the text (3 red), a missing record passed over
(1 red), and the SDK's documentation left out of the selection (the e2e's
coverage check goes red).

The e2e run: agent A builds a two-mass scene through `@theorem/sdk` and saves it
as a package; agent B receives only the package's bytes, opens it into a
construction, and adds and places a third mass — 2/2 operations accepted, three
objects readable by identity and revision, saved again under the same codecs.
Every import either agent wrote is `@theorem/sdk` and a symbol the entry
exports. The request was 23,152 bytes of 24,576, nothing dropped; the
unavailable provider (`local`: no Theorem Python) was named with `sprite` ready
instead.

### What this does not establish

- **No model was called.** Both agents are scripted: what is proven is the
  discovery/request assembly and the extension path a model would consume, not a
  model's behaviour, and not a measured improvement over free-form authoring.
  The comparison is informational coverage of one extension: the package alone
  states the objects, codecs, runtimes, entry and how to create an object; the
  request adds the effects, the revision rule and the act names.
- **The note is not drawn in a real scene yet.** The binding and the component
  are tested in happy-dom against the SDK's own construction; no fixture or story
  renders a `<Claim>` in the reference journeys, and no screenshot exists.
- **A claim is not serialized.** A package does not carry annotations, so nothing
  migrates a claim across a save; `Derivation`/`Assumption` are closures and
  would have to be declared and versioned before that could be honest.
- **Provider availability was a recorded answer.** The e2e passes one recorded
  `discover` response (a host with no local Python and a bound sprite); no
  provider ran, and no job was submitted through the request.
- **The continuation opens with the reader's definitions.** `openPackage` takes
  the codecs and operations from the caller; the e2e supplies the same ones agent
  A declared. An artifact whose definition code does not travel still needs its
  author's package for that code — the package's `definitions.json` names it but
  does not carry it.

### Composability notes

- **One subject vocabulary.** `EvidenceBinding.subject` is the runtime's
  `SubjectRef`; nothing in the annotation layer defines a second reference, and
  `subjectAnchor` agrees with the renderer adapter's `objectAnchor` (a test holds
  the two to one rule).
- **One scene read.** `ClaimScene` is structural: `@theorem/sdk`'s `Construction`
  satisfies it as it stands (`subject(id)`, `resolve(id)`), so the layer has no
  adapter, no store and no second notion of "now".
- **One documentation source.** The continuation request reads the capability
  records the index publishes; it does not restate them.
- **One provider vocabulary.** `providersOf` reads theorem-compute's `discover`
  fields (`targets`, `state`, `unavailable.reason/recovery`, `alternatives`) and
  invents nothing when the answer is empty.
- **Refused:** a new "annotation store" beside the anchors (the anchor store is
  still the renderer's write and the layer's read); a claim type of its own
  instead of `SubjectRef`; a second SDK entry for the package reader (the host
  opens packages, Apps do not); and a prompt-building module of its own for the
  continuation (the records already are the documentation).

## WP-PublicSurface — the entry an App imports (AC-23/TR-23)

Status: implemented in `src/lib/blocks/sdk/{index,ports,run,interaction,coupled,science}.ts`,
`src/lib/blocks/sdk/adapters/contract.ts`, `src/lib/blocks/app-library-sources.ts`,
`src/lib/blocks/export.ts`, `scripts/app-declarations.ts` and
`src/lib/artifacts/capabilities/{records,continuation}.ts`. Source spec: SPEC §4.4
and §9.1, ledger TR-07/10/13/15/19/23 (AC-07, AC-10, AC-13, AC-15, AC-19, AC-23).
Closes the "SDK export" gap those rows named.

The framework is built on `@theorem/sdk`, so its public API has to be complete and
stable before anything is built on it. This is that surface: the orchestration the
framework's workers implemented is now on the entry an App and another agent import,
and it still costs an App nothing it did not ask for.

### What the entry publishes

| Module                      | Values                                                                                       | Types                                                                                                          |
| --------------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `adapters/contract.ts`      | `ADAPTER_SCHEMA`, `modelView`, `objectAnchor`, `keeps`, `requireCapability`                    | `ExecutionAdapter`, `RendererAdapter`, `ModelView`, `Checkpoint`, `AdapterCheckpoint`, `Sample`, `SampledState`, `Intervention`, `AdapterLimits`, `Shape` |
| `run.ts`                    | `RunCoordinator`                                                                              | `RunOptions`, `RunSupport`, `Continuation`, `SeekOptions`                                                        |
| `interaction.ts`            | `SharedControl`                                                                               | `InteractionHolder`, `InteractionLease`, `InteractionEnd`, `Interruption`, `AgentStep`, `StepOutcome`, `Answer`   |
| `coupled.ts`                | `COUPLING_SCHEMA`, `Coupling`, `boundaryCounts`                                                | `CoupledStepper`, `CoupledReading`, `Boundary`, `SettledReading`, `CoupledInstrument`, `CouplingOptions`         |
| `science.ts`                | `SCIENCE_SCHEMA`, `SCIENCE_LIMITS`, `DEFAULT_TIMEOUT_MS`, `Science`, `bindingOf`, `stillBinds`, `computeRequestOf`, `reopenAnalysis` | `AnalysisRequest`, `AnalysisReceipt`, `ScienceBinding`, `ScienceInput`, `ScienceLimits`, `ScienceState`, `ScienceTarget`, `Submission`, `EnvironmentSpec`, `EnvironmentIdentity`, `ComputeRequestRecord`, `ComputeReceiptView`, `OutputRef`, `JobView`, `BrowserPython`, `ScienceOptions` |
| `ports.ts`                  | —                                                                                             | `ComputePort`, `ComputeOutput`, `PythonRequest`, `PythonOutcome`                                                 |

`index.ts` had already published the authoring layer (`Construction`, the acts,
derivation, gestures, prepared edits, the accessible projection, durable saves, the
mass reference); nothing in it was removed or renamed.

### The rule that keeps an App's dependencies its own

`@theorem/sdk` is served to an App build as SOURCE (`app-library-sources.ts`), so
every module on the entry *is* the App's code. The rule is therefore about imports,
not about exports: **a served module may name only itself, its sibling libraries
(`@theorem/annotate`, which `RendererAdapter.anchors` is typed by) and
`@theorem/runtime`.** An engine library or an app-internal `@/lib/...` path in a
served module would be every App's dependency, and the second would not resolve
outside this repository at all.

What that costs, and what it refused:

- **The concrete adapters are not served and not exported.** `adapters/rapier.ts`,
  `adapters/three.ts` and `adapters/phaser.ts` each name an engine
  (`@dimforge/rapier2d-compat`, `three`, `phaser`); the CONTRACT they implement
  names none, so the contract is served (`adapters/contract.ts`) and the three are
  not. This is the `fflate` rule the package reader already follows.
- **The package reader is still the host's.** `package/*` stays off the entry
  (`fflate`, `node:fs`): an App does not open packages, a host does.
- **`science.ts` names the SDK's own ports, not the app's types.**
  `theorem/app-compute.ts`'s `AppCompute`, `python/runtime.ts`'s `PythonRequest`
  and `python/runner.ts`'s `BrowserPythonOutcome` are app-internal, so
  `ports.ts` declares `ComputePort`/`ComputeOutput`/`PythonRequest`/`PythonOutcome`
  and the app's own satisfy them structurally — the same inversion `coupled.ts`
  already uses for `CoupledStepper` (structural, not `RunCoordinator`) and
  `ClaimScene` uses for `Construction`. `ports.test.ts` holds the two sides
  together: `appCompute()` is a `ComputePort`, `runInBrowser` is a
  `BrowserPython`'s `run`, and `new Science({ browser })` takes one.
- **`adapters/contract.ts` names `@theorem/annotate`, not a path into it.** A
  library's declarations are read as `node_modules/@theorem/<name>`; a relative
  import into a sibling's folder cannot survive being served or being read that
  way, which is why `annotate` already names `@theorem/ui` and `spatial` names
  `@theorem/annotate`.

Two mechanisms had to follow the surface:

- **Served modules keep their paths.** `librarySources` keys a module by the path
  it has in the repository, `export.ts` resolves `./` and `../` inside a library as
  the file on disk would (and refuses a path that leaves its own library), and
  `implementationDigest` reads a nested module's source for the same reason. A
  library that keeps `adapters/` where it belongs no longer has to be flat.
- **Declarations are named by their path, not their basename.**
  `scripts/app-declarations.ts` keys each emitted `.d.ts` by its path under the
  entry (`index.d.ts`, `adapters/contract.d.ts`), so the SDK's declarations name
  each other exactly as the source does and an App is checked against the real
  shape. `@theorem/sdk`'s declarations now include `adapters/contract.d.ts`,
  `run.d.ts`, `interaction.d.ts`, `coupled.d.ts`, `science.d.ts` and `ports.d.ts`.

### What a continuing agent is told (TR-23)

The SDK's capability record is the documentation one continuation turn carries.
Its summary and affordances now name the orchestration (so a search for "steer a
run", "take control", "execution adapter", "renderer adapter", "couple motion and
measurement" or "analyse artifact state" finds it), and five sections were added:
`run`, `control`, `coupling`, `adapters`, `science` — each naming the symbols,
what the module refuses and what it must not be (a second clock, a second store, a
second write path). `readState`/`writeState` are named in `objects` and
`SCIENCE_LIMITS` in `science`, because a name a request does not carry is a name a
second agent guesses at.

The budget is honest about the growth: the three records a continuation needs come
to **28,541 bytes** of sections with a minimal artifact body (it was ~21 KiB before
the surface was documented), so `CONTINUATION_BUDGET` is **32 KiB** — just above
the records plus an artifact's own objects, primitives and obligations. A smaller
limit still drops documentation from the end of the declared order and names each
dropped record and section inside the text; the request never silently sends part
of itself.

### Evidence (all run in this worktree)

| Command                                                                             | Result                                                                                                                                        |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun test src/lib/blocks/sdk/index.test.ts`                                          | 6 pass: the exported values, the contract served and the engines not, every exported module served, every served module resolved, no engine/app-internal import |
| `bun test src/lib/blocks/sdk/ports.test.ts`                                          | 3 pass: `appCompute()` is the compute port, `runInBrowser` the browser port, a page outcome's value |
| `bun test src/lib/blocks/sdk/adapters/contract.test.ts`                               | 5 pass: the contract is served, the three engine adapters are not                                                                             |
| `bun test src/lib/blocks/app-check.test.ts`                                           | an App that steers a run, takes control, couples and analyses is checked clean; `RunCoordiantor` is TS2724 "Did you mean 'RunCoordinator'?"   |
| `bun test src/lib/blocks/app-dependencies.test.ts`                                    | the orchestration surface bundles with **0** remote requests; every library's `./` and `../` import resolves                                  |
| `bun test src/lib/artifacts/capabilities`                                             | 27 pass: the record's bounds and words, the request carrying the whole surface, nothing dropped at the budget                                  |
| `bun run typecheck`                                                                   | no errors in any file this change touches (the failures present are another worker's in-flight `sdk/feedback/*`)                              |
| `bunx eslint` / `bunx prettier --check` on every file here                            | clean (the three files that were already unformatted at the base revision keep their own style: `export.ts`, `app-declarations.ts`, `app-dependencies.test.ts`) |
| `bun scripts/app-declarations.ts`                                                     | wrote `theorem-app.generated.ts`; the SDK gained `adapters/contract.d.ts`, `run.d.ts`, `interaction.d.ts`, `coupled.d.ts`, `science.d.ts`, `ports.d.ts` |

Each rule was also run against a deliberately broken implementation: the entry
without the science values (the App check goes red), `adapters/rapier.ts` added to
the served map (3 red: the entry rule, the path lookup and the contract's engine
rule), the budget back at 24 KiB (2 red: the request drops documentation and names
it), and an app-internal import left in `science.ts` (the served-module rule).

### What this does not establish

- **No App has run it.** The check proves the declarations type-check and the
  build proves the modules resolve with no network; no reference App executes a
  `RunCoordinator` over a real engine through this entry yet (AC-24).
- **The ports are structural, not nominal.** `appCompute()` and `runInBrowser`
  are held to `ports.ts` by a compile-time assignment in a test, not by the app
  importing the SDK's types; a side that changes shape fails that test, not the
  build.
- **A served SDK is not tree-shaken per import.** An App importing one value
  still bundles the modules that value's module reaches; the entry is broad by
  design and the modules are small, but nothing measures the cost.
- **The continuation's size is measured, not budgeted by a host.** 32 KiB is this
  record's own number; no model request was made with it here (see the AC-23
  receipt for the scripted continuation).

### Composability notes

- **One contract, two adapters.** The interfaces the engines implement are the
  entry's; the engines are the App's choice, so a physics world and a renderer can
  come from different libraries without either becoming a dependency of the SDK.
- **One stepper.** `CoupledStepper` is `RunCoordinator`'s surface, structurally;
  `Coupling` never advances a run another way.
- **One write path.** Every value on this surface that changes the model does it
  through `Construction.dispatch` (`ExecutionAdapter.commit`, `Coupling`'s
  instrument, `stillBinds`' guard); nothing here holds a state setter.
- **One vocabulary per authority.** `ModelView` is the read side of
  `Construction`; `ScienceBinding` is the runtime's `RunRef`/`ObservationRef` plus
  the object's own revision; `objectAnchor` is the annotation layer's anchor name.
  None of them is a second reference.
- **Refused:** exporting the engine adapters (an engine in every App), exporting
  the package reader (a host's job), a second SDK entry for the orchestration (one
  import for everyone), and a nominal dependency from the SDK on
  `theorem/app-compute.ts` or `python/runner.ts` (which the declaration generator
  cannot resolve and an App could not either).

## WP-ExplanatoryContract — the requirement an explorable artifact is held to (2026-12-02)

Status: implemented in Theorem-UI
`src/lib/artifacts/capabilities/{records,records.test,continuation}.ts`, and
written (not yet compiled or served) in Theorem's
`crates/agent/src/operations/conversation_app{,.md}/*.md` and
`crates/agent/CRATE.md`. Source: the plan's REDIRECT 2026-12 (explanatory
coherence + meaningful agency), where the user named the requirement in one
sentence.

The contract permitted inline scrolling Apps, called the kits optional, and
advertised Stage, Dock and conventional controls as what an artifact has. A
model could follow it and produce a chart beside a parameter panel whose
strongest invitation was "operate this control panel". The fix is a
requirement, not a template:

> Give the person a way to investigate the claim the explanation makes.

An artifact that asks for action connects, in this order and before any
control or layout: the question; the representation that makes the relevant
relationship visible; what the person changes in the **subject**; the
consequence that follows, traced through the model; and the explanation tied to
that consequence. A control is an input to an operation on the subject, never
the interaction model — a slider, numeric field or timeline scrubber stays a
valid input to a meaningful operation, and a composition that asks nothing of
the person stays a valid artifact.

Where it is said, and to whom:

- Theorem `operations/conversation_app.md` — the standing guidance every
  writing turn reads, so the requirement arrives every turn and points at the
  section that carries it.
- Theorem `operations/conversation_app/explorable.md` — the new first
  `format:html-app` section: the five decisions in order, then the parts that
  carry an investigation (selection and manipulation with pointer, keyboard and
  typed/stepped entry; undoable acts on authoritative state; annotations
  anchored to an object, a run moment, a saved result, a source revision or a
  place inside them; probes whose readings name their moment and assumption;
  comparisons that keep each side's construction and runs; a lifecycle no entry
  owns; persistence that keeps its meaning), and the SDK's feedback layer
  (`grabbable`, `connection`, `measure`, `compare`, `edit`).
- Theorem `operations/conversation_app/source.md` — "a kit is optional" became
  "a kit is a starting point, not the shape of the artifact", and what an App is
  for decides how it is shown.
- `library:@theorem/sdk` here — a leading section (`investigate`) with the
  requirement and one part per decision; the summary says what the layer is
  *for* (investigated rather than operated); affordances add `investigate a
  claim`, `measure a run`, `compare two runs`, `annotate an object or a moment`.
- `library:@theorem/ui` here — the controls are named as inputs to an operation
  on the subject, the Stage as the room the subject is drawn in and the Dock as
  the few controls that are always there; `parameter panel` and `controls over a
  canvas` leave the searched fields.
- `format:observable` here — the summary asks for a relationship the reader can
  test, and `investigate a claim` / `what follows a change` join its affordances.

Coverage. `records.test.ts` (bun test, 29 pass in
`src/lib/artifacts/capabilities/`) holds: the requirement's words are in the
fields a turn's search reads for all three records; no record's searched fields
carry `parameter panel`; the SDK section states the decisions in order before
the controls, keeps the simpler form valid, and names exactly the five modules
`src/lib/blocks/sdk/feedback/index.ts` exports. `continuation.test.ts` pins
that the requirement's section now travels in a continuing agent's request and
still fits the 32 KiB budget with nothing dropped (725 B of slack).

Not proven here: the Theorem side has not been compiled or served. A backend
rebuild needs a free Cargo slot (the user's decision), so
`an_explorable_app_is_held_to_the_claim_the_person_can_investigate` — the
guidance, the record's searched words and its two queries, the section's order
— is written and unrun. Whether a real turn then authors a coherent artifact is
the new milestone's evidence, not this change's.

## Participation — the entry does not decide (2026-12-02)

Status: implemented in `src/lib/blocks/sdk/participation.ts` (with
`participation.test.ts`), served on the SDK's entry, and adopted by the
reference bench (`stories/fixtures/reference-pendulum.tsx` and its own
`PENDULUM_WORLD`/`PENDULUM_BOBS`/`PENDULUM_RODS` declarations), which is the
regression fixture that found the defect. Source: the plan's WP-Pendulum, where
building the pendulum exposed two defects that were never about the pendulum.

The rule, in one sentence: **the way an object entered the artifact — the
initial program, a person, an agent, an import, a later revision — must not
decide whether it takes part.**

### The two defects that named it

1. **The world never opened for a construction built from outside.** The
   pendulum's open-effect keyed on the object ids and the rod lengths it could
   see. `construction.connect` — the act that joins a bob to a rod — changes no
   identity, so an agent hanging an arm one act at a time never re-opened the
   world. A page that built its scene at mount worked; a page whose scene was
   BUILT FOR IT did not.
2. **The drag never bound for a bob hung after page load.** The drag effects
   keyed on `[construction, grabOf, picked]` — the scene's objects were read
   inside the effect, so an object that arrived later had no binding, and
   nothing in the keys said one had arrived.

Both were the same mistake at two seams: a binding made once, from what existed
when the page mounted. `worldKey` was the fixture's patch; this module is the
rule.

### What a shape is

`sceneShape(construction, options?)` answers a `SceneShape` — a `key` and the
`objects` that take part — from the scene as it stands NOW, never from a list
kept at mount. The key is built from three things:

| Part | Where it comes from | Why |
| --- | --- | --- |
| Identity and definition | every object | an object arriving or leaving is a different scene |
| Relationships | all three graphs (`containment`, `constraints`, `connections`), each with its kind, identity, ends and declared parameters | joining two objects that already exist changes no identity, and is exactly the act an agent performs |
| Structural state | per definition, declared by the author (`structure`) | a rod's length and a support's place are what a joint reads when it is made; a bob's position is what the RUN writes, and re-opening a world on every step of the world would be the same defect reversed |

The key is the SCENE's, not the caller's: `include` says which objects a
particular world takes (a world that binds masses, a renderer that draws
everything), and does not change the key. A change anywhere in the scene
re-reads every binding, which is what keeps none of them stale.

Determinism: parts and edges are sorted, so two pages that build one scene in
different orders have one key. `stateDigest`-style digests are not involved; the
key is a comparison, not a record.

### The two reconcilers

- **`bindWorld({construction, shape?, when?, open, close?, opened?, refused?})`**
  opens a world for the shape, opens a NEW one when the shape moves (closing the
  old one first), closes it when `when` says the shape cannot be opened, and
  closes a world that finishes opening after the page let go. It answers
  `current()`, `shape()` (the shape the open world was opened for), `settle()`
  and `dispose()`. `settle` calls are serialized, so two shapes arriving while a
  world is opening cannot leave two worlds behind; an open that failed is
  reported through `refused` and is not retried for the same shape.
- **`bindMembers({construction, shape?, signature?, bind, refused?})`** binds
  each object the shape names (a drag, a key handler, a look), takes the binding
  off an object that left, and rebinds every member when the shape moves or
  `signature()` changes. `signature` is for what the binding itself reads and
  the shape does not: which rod a person picked out, which surface it is drawn
  on. It answers `bound()`, `settle()` and `dispose()`.

Neither holds a state, a world or a copy of the scene; the construction stays
the authority, and both follow it through `Construction.subscribe`.

### How an author relies on it

```ts
const world = bindWorld<ExecutionAdapter>({
  construction,
  shape: { structure: { [ROD]: (state) => (state as RodState).length } },
  when: () => readyToSwing(construction),
  open: () => scene.open(),
  close: () => {},
  opened: (opened) => { ref.current = opened },
  refused: (reason) => setProblem(reason.message),
})
// and, for what a hand takes:
const drags = bindMembers({
  construction,
  shape: { include: (one) => one.definition.id === BOB },
  bind: ({ object }) => attachDrag({ /* ... */ }).stop,
})
```

Five habits make an artifact entry-independent, and the second also keeps the run
cheap:

1. **Never key an effect on the ids you saw.** Bind through these reconcilers,
   or re-read the scene on every notification; a dependency array is not a
   subscription.
2. **Declare structural state for every definition whose state a binding reads.**
   Left out, a state change re-binds nothing — which is right for the state the
   run writes and wrong for a length, a place or a reach a joint was made from.
3. **Give an object that arrives a name before it arrives.** Bindings are per
   durable identity, so a drag exists before the object does and is bound when
   it does; nothing needs to know which entry created it.
4. **Let an act bring what arrives.** A shape is read on the scene's own
   notifications, which are what an accepted act, an undo, `relate` and `retire`
   raise. `instantiate` is the author's build-time edit and notifies nobody, so a
   page that builds at runtime (rather than in its program) calls `settle()` on
   its bindings after it — the same call the reconcilers make on every
   notification.
5. **Register the scene's operations on whichever construction a page binds** —
   a built one and a read-back one alike (`reopenConstruction`/`openPackage`
   take `register`). An unregistered scene is inspectable and not actable on, by
   design; the SDK says so rather than pretending.

### What was also fixed, because the rule reached it

- **A save and a fork now carry the scene's three graphs.** `snapshotOf` writes
  `relationships` when the scene has any (and writes exactly what it always did
  when it has none), `reopenConstruction` restores them through the new
  `ConstructionOptions.related`, and `fork` carries them. Before this, an arm a
  person or an agent joined persisted as two loose objects: participation that
  survived the page and stopped at the save. `package/write.ts` reads the graphs
  from one snapshot and `package/open.ts` restores them with the scene, so the
  package's `state.relationships` and the durable record cannot disagree.

### Evidence

`participation.test.ts` (bun test, 13 tests) measures ONE `Participation` — is
it in the world and moving, is a real pointer drag bound to it, what does a grab
say, is it a selectable subject, what does the accessible projection speak, and
where is a note about it placed — and then requires it to be **identical** for
an object present at mount and for the same object arriving by each entry:

| Entry | Path in the test |
| --- | --- |
| initial | the author's own program, before the page binds |
| person | `construction.create` + `construction.connect` at `entry: 'pointer'`/`'touch'` |
| agent | the same acts through `SharedControl.act` (`entry: 'agent'`) |
| import | a scene saved by another session and reopened; the page swaps the construction it is bound to |
| revision | one prepared edit that creates and joins, applied whole |

The persistence half runs each entry's scene through `DurableConstruction` and
`reopenConstruction` and requires `{saved, restored, sameShape}` — the reopened
scene's shape key equal to the live one, which is what "the import is the same
world" means. Two further tests hold the rule itself: a relationship joined after
both its objects changes the key (defect 1), and a run's own motion does not
(reversing it would re-open a world every frame). The bench is two masses in a
Rapier world — not the pendulum — so the rule is proven general.

Two further tests hold the member reconciler itself: a member is bound when an act
brings it (and the members already bound are bound again, because the shape they
were bound to is not the shape they are in), it is let go when an act takes it out,
and a `signature` — what the binding reads and the shape does not — rebinds without
a scene change.

TDD receipt: with the reconcilers' subscription removed (bound once, as the old
effects were), the entry test and the shape-following tests fail; with it
restored they pass (13/13). The pendulum's own page test still passes (8/8),
including "a construction built from outside — an agent's acts — runs by
itself" and "the moving bob invites a hand, and a press takes it".

### What this does not claim

- **Not a diff.** A binding is remade for the whole shape; there is no
  per-object delta to get wrong, and nothing to merge.
- **Not a world that adopts objects mid-run.** A `RapierWorld` still binds the
  model when it opens; the rule is that it is opened again for the shape, not
  that a running world grows. A world that could adopt a body mid-run would need
  its own statement of what a mid-run join means physically.
- **Not the renderer's rule.** `three.ts` and `phaser.ts` already project the
  model on every `present`, so an object added later is drawn without a rebuild.
- **Not a measurement.** `feedback/measure.ts` reads a run's observations, which
  name objects by identity; an object that arrives has no earlier moment to have
  been measured at, which is a fact about the run, not an entry.
- **Not a subtle rebind.** When the shape moves, every member binding is remade,
  so a gesture open at that moment ends as a cancellation
  (`gesture.ts`'s own `surface-removed` discipline). That is the conservative
  side of the trade: a hand that was swinging a bob while the scene was
  re-arranged under it is asked to take hold again, rather than swinging a bob
  through a stale arc.
