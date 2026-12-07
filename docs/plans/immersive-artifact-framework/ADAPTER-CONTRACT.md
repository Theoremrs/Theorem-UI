# `@theorem/sdk` adapters — execution and rendering (WP4-adapters)

Status: implemented in `src/lib/blocks/sdk/adapters/`; not exported from
`@theorem/sdk`'s entry point. This is the record the next author reads: what the
two interfaces are, what each adapter PROJECTS over, what each one honestly
keeps, and what is not established.

Source spec: TR-10 (execution adapters), TR-11 (renderer adapters), TR-13
(picking and anchors); the plan's DR-02. Baseline: UI `a2fbc9eb` in this fork.

## The two interfaces

Both are in `adapters/contract.ts`, and both are five methods plus what they
declare. Neither can store state: `ExecutionAdapter` is handed a `ModelView` to
read and a `Construction` only at the moment a write is asked for; `RendererAdapter`
is handed a `ModelView` and nothing else.

| Interface                    | It owns                                                                                                                                                                            | It may not                                                                                                                                                                                                        |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ExecutionAdapter` (TR-10)   | a running simulation — a Rapier world — its clock, the observations it samples into its run, the inputs applied inside that run in order, and a checkpoint of its own engine bytes | keep object state anywhere but the model. `commit` is `Construction.dispatch`, with the model passed in for that one call, so the adapter holds no way to write                                                   |
| `RendererAdapter` (TR-11/13) | a surface, a scene, a camera, and the anchors it projects through them                                                                                                             | set a state. It is given `ModelView` — `revision`, `objects`, `object`, `state`, `definition`, `subscribe` — which is `Construction`'s own read side, so there is no setter to call, by convention or by accident. `rebuild` builds the SURFACE again from that view after the page lost its context; it never touches a state |

### What each one projects over (DR-01/02)

| Concern                        | Existing authority (unchanged)                                                                             | What the adapters add                                                                                                       |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Object identity, durable state | `sdk/construction.ts` (`ObjectInstance`, `dispatch`)                                                       | `ModelView`/`modelView`: the read side, narrowed, for adapters                                                              |
| Run, moment, checkpoint        | `artifact-runtime/types.ts` (`RunRef`, `ObservationRef`, `CheckpointRef`, `EngineRef`, `EngineCapability`) | `Sample`, `AdapterCheckpoint` (the runtime's reference plus the construction revision and the run's `time`), `Intervention` |
| Anchors                        | `annotate/anchors.ts` (`Anchor`, `AnchorStore`)                                                            | `objectAnchor(id)` — one name, `object:<id>`, in every renderer                                                             |
| Physics                        | nothing in the product (`lib/world.ts` is the figure's own, not an experiment world)                       | `rapier.ts`: an isolated world, bound to identities                                                                         |
| Render                         | `spatial/view.ts` (three, resize, anchors)                                                                 | `three.ts`: the same scene and camera, narrowed to the interface; `phaser.ts`: a second engine over the same interface      |

No second object store, no second operation dispatcher, no second anchor
vocabulary, and no new run/observation vocabulary: the runtime's references are
used as they are.

## `rapier.ts` — a Rapier2d world as an execution adapter

`rapierExecution({ model, run, bindings, scene })` opens a world and samples where
it starts.

- **Bound by identity.** Each object gets a body keyed by its durable id, in id
  order; `sampled` labels states from the same map, so an array reordering, an
  object arriving or one being taken out never moves a reading onto another
  body. A reference whose definition version moved is refused `target-moved`; one
  that is not bound is refused `unbound-object`.
- **Its own time.** `advance(count)` steps the world `count` fixed steps and
  samples ONE observation; `time` is the count of steps and the run's axis says
  one count is `1/hertz` of a second (`{'s', 1/60}` by default). The run is
  claimed `deterministic`: a fixed step over declared inputs and one engine
  version.
- **Interventions are the run's.** `intervene(object, {x, y})` places the body at
  the run's current moment, records the input in order, and samples the
  observation it made. It raises no construction revision and leaves no undo
  entry: undo-edit is not seek-run.
- **Checkpoints are real.** `capture(model)` takes `world.takeSnapshot()`, and
  before answering it rebuilds a world from those bytes and requires the sampled
  digest to equal the last observation's — `verified: 'restored'` is that
  reconstruction, not an assertion. The reference names the engine, the codec
  (`theorem.rapier2d-snapshot/1`), the blob digest and length, the run and its
  moment, the input history digest, the construction revision, and the objects
  the bytes reconstruct. The bytes travel with the reference: the reference alone
  reconstructs nothing.
- **Restore is checked.** The bytes must digest to `ref.blob`
  (`checkpoint-mismatch`), the objects must be exactly the ones bound
  (`checkpoint-incompatible`), and every body must be in the restored world
  (`checkpoint-incomplete`). It answers the moment the checkpoint named,
  re-sampled: equal digest is the proof.
- **One write path.** `commit(model, object)` dispatches the object's declared
  write operation (`mass.move` for the reference mass) with the model's current
  revision. A run state the model refuses — a mass below the workspace's floor —
  comes back `rejected` with `out-of-range`, and the model is untouched.

### Capability honesty

`RAPIER_ENGINE.capabilities` is `RAPIER_CAPABILITIES`, and every entry has a
method that asks `requireCapability` before it runs — so taking one off the list
stops its method instead of leaving it working and unadvertised:

| Capability       | Method                                                         |
| ---------------- | -------------------------------------------------------------- |
| `reset`          | `reset()` rebuilds the world from where the objects were bound |
| `step`           | `advance(count)`                                               |
| `inspect`        | `observations()`                                               |
| `schedule-input` | `intervene(object, input)`                                     |
| `checkpoint`     | `capture(model)`                                               |
| `restore`        | `restore(checkpoint)`                                          |

`replay` and `run-until` are NOT claimed and are refused by name
(`unsupported-capability`) rather than faked. `RAPIER_LIMITS.staticExport` says
in one sentence what an export cannot carry: observations, not a world — a resume
needs a checkpoint and a checkpoint needs its bytes.

The reference mass is `rapierMass`: a dynamic body at its state's position, a
0.25 m collider, `state` reading the translation back into `{ position }`, and
`write` naming `mass.move`. A definition with no binding is refused
(`unknown-binding`) rather than guessed at.

## `three.ts` — a three scene as a renderer adapter

`threeRenderer({ shapes, height, surface })`.

- One `THREE.Scene`, one `THREE.OrthographicCamera` framed in METRES (12 m tall
  by default), and one node per durable identity, kept for the life of the
  adapter. `present(view)` reads the model, creates a node the first time an
  identity is seen, moves it to where its state says, removes the nodes of
  objects the model no longer holds, re-projects the anchors, and draws.
- `resize(w, h)` moves the frustum only — the surface's size, the camera's
  aspect, and then the scene it already has is drawn again (a resized surface is
  a cleared one; see the evidence below) — so a resize never rebuilds the scene,
  and the objects keep their node identity.
- `anchors` is an `AnchorStore` keyed `object:<id>`; `pick(x, y)` answers the
  object under a point from those anchors. Both are reads.
- The one seam is `ThreeSurface` (`domElement`, `setSize`, `setPixelRatio`,
  `render`, `dispose`): everything above it is three's own scene, camera and
  projection; everything below it is pixels. `webglSurface()` is what a page
  uses (with `preserveDrawingBuffer`, because this renderer draws when the model
  changes rather than every frame).

`THREE_CAPABILITIES` = `x-resize`, `x-anchors`, `x-pick`. A renderer resumes
nothing, so `checkpoint`/`restore` are absent from its capabilities AND its
`EngineRef` names no checkpoint codec. `RENDER_LIMITS.staticExport`: a picture
carries no camera, no anchors and no picking — a reopened artifact draws again
from the model.

## `phaser-execution.ts` — a game runtime as an execution adapter (TR-12)

`await phaserExecution({ model, run, bindings, rules, seed, periodMs, renderer,
  paused, onSample, phaser })`.

- **One clock, one driver at a time.** The rules run on Phaser's own
  `TimeStep`: the scene listens to the engine's `UPDATE` event, accumulates the
  time the engine reports, and plays one round per `periodMs` (250 ms by
  default). While the engine plays, `advance` refuses (`engine-running`, naming
  `pause`); while the run is paused, `advance(count)` calls
  `game.loop.step()` itself with the clock moved on by exactly one round. There
  is no second timer anywhere, and a round is never applied by both.
- **The rules are the caller's.** `GameRules.tick` is a pure function of the
  model, the engine's readings, the inputs applied since the last round and the
  run's seeded source; a binding says how one definition's state opens, reads
  back and is written. The adapter knows a round from a tick and nothing about
  what a participant, a strategy or a trust amount is — which is why the toy in
  `stories/fixtures/reference/trust-rule.ts` needs no engine library, and the
  engine library stays in the adapter (`phaser-game.ts`).
- **Identity, not index.** Readings are kept by durable object id; an object the
  model gained opens its reading from its own state at the next round, and one
  the model lost leaves the round. A checkpoint that names a different set of
  objects is refused (`checkpoint-incompatible`).
- **Checkpoints are the engine's own state**: the seed, the seeded source's
  whole state, the round, and one reading per identity, as JSON whose digest is
  the blob. `capture` reconstructs that state from the bytes and compares the
  ENGINE digest — never the composed sample, whose model-read half a commit may
  have moved since the moment the checkpoint names. `restore` puts the bytes back
  and answers the moment the checkpoint names, re-sampled.
- **The run records its seed** (`run.inputs.seed`, the digest of it) and its
  cadence (the axis), and claims `deterministic`: two runs from one seed over one
  set of rules draw the same numbers in the same order. That is what
  `reference-trust-rule`'s *Compare seeds* button shows, round for round.
- **Teardown stops everything it started.** `dispose` destroys the game (the
  surface's listener goes with it), and a stopped runtime refuses to step, take
  input, capture, restore or resume — `disposed`, by name.

## Losing the surface, and coming back from it (TR-06)

Both renderers report `health` (`live` | `lost`) and answer `rebuild(view)`.
A `webglcontextlost` on the canvas is what a lost context looks like to a page;
what is lost is the SURFACE, so `rebuild` disposes it, makes a new one from the
factory it was given (three's WebGL renderer, Phaser's game), mounts it in the
same host, resizes it to the size it had, and draws the model it is handed. It
answers `{ status: 'live', rebuilt: true | false }` or, when no surface can be
made, `{ status: 'failed', reason }` — a page shows that instead of a silent
restart. A live renderer answers `rebuilt: false`; a disposed one answers
`disposed`.

What the measurement half holds (`adapters/lifecycle.test.ts`): a hundred three
renderers, a hundred Phaser renderers and twenty live game runtimes are created,
mounted, drawn, played and taken down, and the page is left as it was — no canvas
in the host, no child in the body, no animation frame still wanted, no interval,
no worker; and nothing ticks after the last teardown.

**Not established here**: the rAF timer measurement counts frames *this layer*
and the engine ask for through `requestAnimationFrame`; a game's own internal
timers are its own, and are covered only by "nothing ticked after dispose".

## `phaser.ts` — the same interface on a second engine

`await phaserRenderer({ shapes, height, renderer, clear, phaser })`.

- One `Phaser.Game`, one scene, one 2D camera, one game object per identity.
  `resize` sets the game's scale, the camera's size, its zoom (`height/12` px a
  metre) and its centre, then re-projects.
- `project()` asks the CAMERA's own frame and zoom (`scrollX`, `scrollY`, `zoom`)
  for the projection, and the unit test round-trips it through Phaser's own
  `getWorldPoint` — the anchors are the engine's camera, not a parallel geometry.
- Phaser reads the DOM as it loads, so the library is loaded when a renderer is
  made (`await import('phaser')`), not when the module is imported: a page that
  draws with three alone never pays for it.
- `PHASER_CAPABILITIES` and the limits are the same three `x-` capabilities for
  the same reason. `clear: 'transparent'` (the default) lets the page show
  through; a colour gives the scene a surface of its own.

## Evidence

| Command                                                    | Result                                                                                              |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `bun test src/lib/blocks/sdk/adapters`                     | 31 pass, 0 fail                                                                                     |
| `bun test src/lib/blocks/sdk`                              | 173 pass, 0 fail                                                                                    |
| `bun test src/stories`                                     | 47 pass, 1 fail — pre-existing (`fixtures/cpu-gpu.test.ts`, a recording's own text; untouched here) |
| `bun run typecheck`                                        | no errors                                                                                           |
| `bunx eslint` / `bunx prettier --check` on every file here | clean                                                                                               |
| `E2E_UI_PORT=3457 node scripts/e2e/immersive-adapters.mjs` | 30/30 checks, screenshot written                                                                    |

The browser run (`docs/plans/evidence/immersive-1.0/immersive-adapters-wp4.png`)
proves, on a real page: both surfaces real; both engines' anchors on the same
pixel to within 1.5 px; a viewport resize that keeps the same scene ids and the
same canvas nodes (each canvas stamped and re-read); stepping the engine without
touching the construction; `Keep` making exactly one construction edit; a
checkpoint restored to its own moment with an equal digest; an intervention
sampled into the run; and — with the page's anchor markers removed from the DOM —
the engines' own ink inside each projected anchor's circle (≥ 95 % of the
circle), and no ink where the model has nothing.

Each behaviour test was also run against a deliberately broken implementation,
one at a time: stepping without advancing the world (2 red), a restore that keeps
the world it had (1), a commit that answers a receipt without dispatching (2), a
resize that does not follow the surface (3), a view that carries `dispatch` (1),
a Phaser projection that ignores its camera's scroll (2), `step` taken off the
capability list (5), `replay` claimed and not implemented (1), binding and
sampling by position instead of identity (1), a teardown that does not ask for
the stamp a headless game never made (1), and a resize that leaves the surface
blank (1).

## What this does not establish

- **No WebGL in `bun test`.** happy-dom has no drawing context, so the unit tests
  replace three's surface (the scene, camera, frustum, projection and anchors are
  still three's). The real pixels are the browser run's, which is why it exists.
- **Phaser runs `HEADLESS` under test.** The scene, camera and projection are
  real; the rasteriser is not exercised there. The browser run draws Phaser for
  real. Phaser's own canvas feature detection logs one failed image decode under
  happy-dom before any test runs; it changes nothing and the runner exits 0.
- **A headless Phaser game misses `SYSTEM_READY`**, so its texture manager's
  teardown dereferences a stamp nothing made. The adapter asks for the event
  Phaser skipped before it destroys the game, and the dispose test holds it: take
  the ask away and the test goes red with that `TypeError`. A game with pixels is
  unaffected.
- **`commit` arrives as entry `'agent'`.** The SDK's `Entry` has pointer,
  keyboard, touch, precision and agent; a program writing on the model's behalf
  is the vocabulary's nearest word. A fifth entry is an SDK change for the owner
  of `operations.ts`, not a quiet addition here.
- **No `ModelState` execution backend.** The optional bridge from a spatial part
  network was left out: nothing in the SDK is dataflow-backed yet (the mass's
  ports are declarations, and its state is not a settle), so an adapter over
  `spatial/engine.ts` would have had no consumer — and DR-01 says new public
  behaviour names one. The seam is open: `ExecutionAdapter` is engine-agnostic,
  and `spatial/engine.ts`'s `settle`/`step`/`snapshot`/`restore`/`check` is
  exactly the state a `SettleExecution` would own.
- **Not wired into the shell.** The adapters are not exported from
  `@theorem/sdk`'s index and not registered in `app-library-sources.ts`: served
  as source to App builds, a renderer's library would become a dependency of
  every App that imports the SDK (the `fflate` rule). Opening an artifact that
  draws through them is the workspace owner's next step.
- **Rapier determinism** is claimed for a fixed step over declared inputs on one
  engine version. Cross-architecture byte equality was not measured.

## Seams another author builds on

- **Another engine**: implement `ExecutionAdapter` (a Python job, a
  `ModelState` settle, a hardware simulator). It samples `Sample`s, records
  `Intervention`s and captures a `Checkpoint`; nothing else about the layer
  changes.
- **Another renderer**: implement `RendererAdapter` over canvas 2D, SVG or Luma.
  `objectAnchor` is the name every renderer must honour for one object, so an
  annotation written in one renderer points at the same object in another.
- **Another shape**: a `Shape` decides where a definition's state puts it and
  what it is drawn as; a definition with no shape is refused, never drawn as
  something else.
- **Another capability**: add it to the adapter's list and to the method that
  asks for it; unclaimed capabilities are refused by name.

## Composability notes (what was refused)

- **A second store**: refused. The world's bytes are ephemeral and travel with
  their reference; nothing persists a state outside `Construction`/artifact-store.
- **A second dispatcher**: refused. `commit` is `Construction.dispatch`.
- **A second anchor vocabulary**: refused. `Anchor`/`AnchorStore` are
  `annotate`'s; the adapters only name objects (`object:<id>`).
- **A renderer that writes**: refused by the interface. `modelView` is the only
  thing an adapter is handed, and its keys were checked.
- **A copy of three's scene management**: refused. `three.ts` is `spatial/view.ts`
  narrowed — the same scene, camera, resize and projection — not a second way to
  draw a model.

## A world is bound to a SHAPE, not to what was there at mount (2026-12-02)

Every adapter here binds the model when it opens. That is the right seam for the
engine — a body is made from a state — but it made the PAGE responsible for
noticing that the scene had changed, and a page that keyed its open-effect on the
ids it saw never noticed an arm being joined by acts that move no identity. The
rule is now in `sdk/participation.ts` and in both directions of this layer:

- **Opening**: `bindWorld({ construction, shape, when, open, close, opened,
  refused })` opens a world for the scene's shape and opens a new one when the
  shape moves — so `rapierExecution(...)`/`pendulumExecution(...)` are called by
  a reactive binder rather than once by an effect with a hand-written key.
  `open(shape)` is handed the shape it is opening for, and `close` is what takes
  the previous world down; a world that finishes opening after the page let go is
  closed instead of kept.
- **What a shape is**: identity and definition of every object, the three
  relationship graphs with their parameters, and the state each definition
  declares STRUCTURAL — the part a binding reads when it binds (a rod's length,
  a support's place), never the part a run writes (a body's position). That
  distinction is what lets a world re-open for a joint that changed length
  without re-opening on every step of the world it is running.

Evidence: `participation.test.ts` opens a Rapier world, adds a body by each
entry (person, agent, revision, import), and requires it to be in the world,
moving, and intervening-able exactly as one bound at mount; the pendulum's own
page proves it on a real pointer (`reference-pendulum.test.tsx`, 8/8).
