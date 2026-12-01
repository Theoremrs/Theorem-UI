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
3. **Zero-delay cycles.** Port-to-port validation and single-writer ownership
   are here; cycle rejection over the _composition_ graph belongs to the
   composition projection (WP5), where delays and schedules exist.
4. **State slots.** `ObjectInstance.slot` names the `ApplicationInstance` state
   slot the object's state belongs to; binding a slot owner (an engine world, a
   database) is the physics/engine adapter's (WP4). The live state here is the
   scene's working copy and the durable state is the construction log.
