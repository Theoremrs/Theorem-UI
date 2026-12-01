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
