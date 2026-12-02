# The visible half of an act — interaction feedback, and the pendulum that uses it

Status: implemented in `src/lib/blocks/sdk/feedback/` (five primitives) and
`src/stories/fixtures/{reference-pendulum.tsx,reference/pendulum-*}` (the
reference experience). This record is the contract those primitives offer, how
each one PROJECTS over an authority that already exists (`PLAN-IMMERSIVE-
ARTIFACT-FRAMEWORK-1.0.md`, DR-01), and what the pendulum proves with them.

## Why this layer exists

The framework had identities, effects, operations, dispatch, gestures, runs,
ports, adapters and persistence. An author who wanted to build an artifact still
reached for a button, because the shared library said nothing about what happens
VISIBLY around an operation: what an object looks like when a hand takes it, how
a relationship is revealed and refused, where a number came from, how two
outcomes are held side by side, what an edit will change before it changes.

That gap is what makes an artifact feel like a form. The redirect that produced
this work: make the central activity apparent in the OBJECTS, not a toolbar.

So the rule of this layer is the framework's own rule, applied one level down:
a primitive here is a PROJECTION over an authority that already decides. None of
them opens a second operation, a second state, a second history or a second
graph. Each answers a LOOK — phases, words, candidates, readings — and a
renderer draws it.

| Primitive    | Projects over                                                                                                                                           | What a view gets                                                                                                                                                                                                                                 | Extension                       |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------- |
| `grabbable`  | the gesture transaction (`gesture.ts`, opened by `input.ts`) and the semantic node (`semantics.ts`)                                                     | `phase` (idle / invited / held / constrained / released / cancelled), `invitation` (derived from the act's EFFECT), the `preview` state to draw, the one `announcement` a live region says at the boundary, and the `constraint` the scene names | `x-grab`                        |
| `connection` | `port.ts`'s `connectionVerdict`/`writerConflicts`, and the scene's own `construction.connect` act (validated by `Construction`'s relationship verdicts) | every point the scene offers with `ok` + every `refusal` at once, the relationship a drop would add, and one commit through the act                                                                                                              | `x-connect`                     |
| `measure`    | a run's own observations (`run.ts`, an `ExecutionAdapter`'s samples) and the annotation layer's evidence binding (`annotate/evidence.ts`)               | subject, sampling state, readings; each reading names its `at` (run, step, time, digest), keeps the state as canonical JSON, and carries an evidence binding; `binding()` adds the derivation for a claim                                        | `x-instrument`, `x-measurement` |
| `compare`    | readings, and nothing else                                                                                                                              | two sides, each with its construction revision and the runs it read, the difference in the instrument's unit, a `kept` baseline that survives the other side being replaced                                                                      | `x-compare`                     |
| `edit`       | `Construction.preview`/`dispatch`/`undo` and the effects table (`EFFECTS`)                                                                              | what the edit would change (in the object's own words and units) before it is made, one commit through the one path, and what an undo put back — a new revision, never a rewind                                                                  | `x-edit`                        |

Two decisions worth naming, because they shape what the next author gets:

- **An instrument reads a moment or a stretch, never both.** A `read` sees one
  observation (an angle, a pressure); a `series` sees the run (a period is the
  time between two crossings and is a fact about neither of them alone). Each
  reading a series answers names the moment it rests on, so a stretch-measured
  number is as traceable as a state-measured one. `MeasurementInstrument.check`
  refuses a declaration that does both or neither.
- **A measurement is data; the derivation is the instrument's.** `Measurement.
evidence` holds the moment, the state and the assumption's words — JSON an
  agent can be handed. `instrument.binding(reading)` adds the derivation and the
  assumption the annotation layer reads. That is why `Comparison.hold` can clone
  a measurement, and why "a structured observation for an agent" is true rather
  than aspirational.
- **Two instruments can measure one quantity different ways.** A predicted period
  and a measured one declare the same `key` (`'period'`), which is what
  `compare` pairs them by — so the discrepancy between a formula and a run is
  the same comparison primitive as two runs against each other.

## The pendulum experience

`reference-pendulum.tsx` is the reference that teaches this. There is no
construction toolbar. The objects carry the activity:

1. **Grab and release.** The bob is redrawn each frame from the run's own
   observation. Pointing at it invites a hand ("Pull and release", from
   `grabbable`, whose words come from the act's EFFECT — `intervention`), a
   press takes it (phase `constrained`: the rod still says where it may go, and
   the scene's own `physical-constraint` is what says so), the run pauses while
   a hand is on it, and letting go starts the swing from the state the release
   made. Escape, a lost pointer or leaving the surface cancels cleanly (the
   gesture's own endings).
2. **Measure.** A gate is drawn at each pivot: the equilibrium line a bob
   crosses twice a swing, with a tick per pass. The period is the time between
   two passes the SAME way, interpolated between samples (`Gate`, feeding each
   observation as it arrives). The number is placed at the crossing it rests on
   (annotate's `Claim`, over `instrument.binding(...)`), beside the prediction
   `2π√(L/g)` — itself an instrument over the ROD, so it moves when the length
   does — with the assumption in the open: _small angle: the formula is exact
   only as the swing approaches 0°_.
3. **Change construction.** A support object owns two points. Hauling the spare
   arm reveals which points are free (`connection`, over the scene's own
   verdicts and `construction.connect`); a taken one is refused by name. A press
   on a rod picks it out and shows its ends; dragging the lower end previews a
   length (the gesture's own preview, read through `edit`'s vocabulary) and
   commits ONE construction edit, which starts the run again. The undo is a
   button on the rod and says what it put back ("rod.length undone: Rod length:
   1.60 metres, at revision 2").
4. **Compare.** "Hold this swing to compare" keeps the measured outcome
   (`Comparison.keep('left')`); releasing the bob from a different angle
   measures the next one; the difference is shown with each side's construction
   revision and run. The kept side survives the other being replaced.
5. **Ask, then continue.** Selecting the discrepancy and asking in the glass
   composer reaches the conversation; the scripted turn answers about THOSE
   observations (the release angle, the rod, the assumption) and the scene keeps
   its instruments, its checkpoints and the person's construction.
6. **Close and reopen.** The assemblies, instruments and observations live in
   the construction and the run: `planOf` derives every pendulum from the
   scene's objects and relationships, so a scene read back from the store is the
   same scene (`durable.ts`'s `reopenConstruction` is what the fixture's own
   tests exercise; the shell owns the store).

Discrete commands stay reachable and secondary, in one row at the stage's foot:
Pause/Play, Reset, Checkpoint, Restore, Rod length (a precise `role=slider`),
Another pendulum. The scene's clock is its own: it swings as it is built.

### The measured-vs-predicted receipt

The instrument's number is not the formula's, and the difference is the
approximation's limit — measured on the real Rapier world at 60 Hz:

| Released at      | Measure time                               | Predicted 2π√(L/g) | Difference     |
| ---------------- | ------------------------------------------ | ------------------ | -------------- |
| 0.90 rad (51.6°) | 2.672 s (unit); 2.69–2.73 s (browser runs) | 2.538 s            | +5.3% to +7.5% |
| 0.15 rad (8.6°)  | 2.543 s                                    | 2.538 s            | +0.2%          |
| 0.06 rad (3.4°)  | 2.540 s                                    | 2.538 s            | +0.1%          |

`pendulum-measure.test.ts` asserts the large-amplitude leg (>3% apart) and the
small-amplitude leg (<1% apart); the browser run asserts it again with the real
mouse: `2.727 s vs 2.537 s (+7.5%)`.

Two physics defects were found BY building the instrument, and fixed in the
world (both are the same rule: a bob's radius is its rod's length):

- The bob's body was created (and re-placed) with no rotation, so its joint
  anchor did not point at the pivot and the solver dragged it onto its arc on
  the first step — the swing lost 15% of its amplitude before the person saw it,
  and every measurement inherited the loss. The body now gets the rotation that
  makes the joint consistent (`hangingAngle`).
- A place handed to the world now keeps its ANGLE and takes the rod's reach
  (`onArc`), so shortening a rod moves its bob outward on the same line instead
  of leaving the joint over-stretched.

## Evidence

| Command                                                                                                                                                                   | Result                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `bun test src/lib/blocks/sdk/feedback`                                                                                                                                    | 35 tests, 0 failures                                                                                           |
| `bun test src/stories/fixtures/reference/pendulum-scene.test.ts src/stories/fixtures/reference/pendulum-measure.test.ts src/stories/fixtures/reference-pendulum.test.tsx` | 20 tests, 0 failures                                                                                           |
| `bun test src/lib/blocks/sdk src/stories/fixtures src/stories`                                                                                                            | 471 pass; 1 unrelated failure in `cpu-gpu.test.ts` (a Python fixture that passes alone and fails in the batch) |
| `bun run typecheck`                                                                                                                                                       | no errors from the feedback layer or the pendulum files                                                        |
| `npx eslint` / `npx prettier --check` on the touched files                                                                                                                | clean                                                                                                          |
| `E2E_UI_PORT=3475 node scripts/e2e/immersive-pendulum.mjs`                                                                                                                | 22/22 checks, exit 0, real Chrome, real mouse                                                                  |

Test-bites (each was made to fail deliberately, then reverted): dropping the
`constrained` phase, the preview state, `connectionVerdict`, the writer-conflict
preview, the evidence state, the construction revision in a comparison's words,
and making `preview()` apply — each fails the test that claims it. In the
browser the same is true of the defects above: the world-opening bug failed
"built from outside", the invitation label failed "a press takes it".

Screenshots: `docs/plans/evidence/immersive-1.0/pendulum-1-invited.png` …
`pendulum-7-asked.png`, `pendulum-6b-refused.png`.

## Files

New: `src/lib/blocks/sdk/feedback/{index,grabbable,connection,measure,compare,edit}.ts`
(+ a test per primitive), `src/stories/fixtures/reference/pendulum-measure.ts`
(+ test), `scripts/e2e/immersive-pendulum.mjs`, this record.

Changed: `src/stories/fixtures/reference/pendulum-scene.ts` (a support object, a
plan the world binds, `hangArm`, `onArc`, the joint-consistent rotation),
`src/stories/fixtures/reference/pendulum-draw.ts` (gates, ticks, points, ends,
held rings), `src/stories/fixtures/reference-pendulum.tsx` (+ test),
`src/stories/reference-pendulum-story.tsx` (the scripted turn answers about the
observations), `src/stories/immersive-journey-story.tsx` (+ test — the agent's
build now makes support + rod + bob through `hangArm`), and `src/lib/blocks/sdk/
input.ts` (an optional `watch` on a drag, so a view can project the transaction
it was already making).

## Forks and follow-ups

- `construction.connect`/`disconnect` landed in `construction-ops.ts` from a
  concurrent work package while this was being built; the connection point
  commits through it rather than calling `relate` directly, so adding a
  relationship is one validated act with one undo. If that act is ever removed,
  the fallback is `Construction.relate` plus the same verdicts.
- The five primitives are not yet on `@theorem/sdk`'s entry: WP-PublicSurface
  owns `index.ts` and will publish them (they are served as source like every
  other SDK module, so `app-library-sources.ts` needs `feedback/*.ts` too).
- Not covered here: touch and screen-reader recordings of the grab (the phases
  and the words are ready and unit-tested; no device receipt); a durable store
  in the fixture (the shell owns it — `reopenConstruction` is tested in
  `durable.test.ts`); damping (a construction parameter the world would read,
  and the scripted turn says so rather than pretending).

## A drag is bound to the scene's shape, not to what was there at mount (2026-12-02)

The five primitives above project over a gesture; this layer's own bindings had
the defect those projections cannot have. A drag was attached per bob inside an
effect that read `planOf(construction).arms` once, keyed on
`[construction, grabOf, picked]`: a bob an agent hung after the page loaded was
drawn, invited, and never takeable, while the bob the page was built with was. The
same mistake, one seam over, kept the world shut.

The fix is `sdk/participation.ts`: `bindMembers({ construction, shape,
signature, bind })` binds a drag (or a key handler, or a look) to every object the
scene's SHAPE names, takes the binding off an object that leaves, and rebinds when
the shape moves or when `signature()` — which rod a person picked out, which
surface it is drawn on — changes. `reference-pendulum.tsx` now declares its three
shapes (`PENDULUM_WORLD`, `PENDULUM_BOBS`, `PENDULUM_RODS`) beside the plan it
already reads them from, and binds its world and both drags through them.

The contract that follows, for a primitive or a page built on this layer: an
object's LOOK is decided by the gesture and the scene (always was), and its
BINDING is decided by the scene's shape (now also always). The SDK contract
record carries the rule, what a shape is made of, the five entries
`participation.test.ts` holds to one result, and what it does not claim.
