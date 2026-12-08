# Technical requirements

SPEC-THEOREM-EXPRESSIVE-PROCEDURAL-GRAMMAR-1.0, 2026-12-07. Product flows and acceptance definitions live in [the authorized brief](SPECIFICATION.md). Tests reference these stable IDs. The checklist records execution and gates.

| ID | Trigger, owner and observable obligation | Acceptance |
|---|---|---|
| EPG-R01 | A package using computational materials retains its frame, units, bounds, shape, meaning, source revision and producer through evaluation. Quantitative probes read the computed buffer. Large values stay within the runtime or use existing scoped asset refs. | A01, A02, A14, A16 |
| EPG-R02 | On candidate admission the existing procedural registry checks required and declared ports, units and supported conversions. A failed check leaves the current binding and output intact. | A02, A13 |
| EPG-R03 | Authored operators execute inside the existing App permissions boundary with declared outputs, deterministic metadata, resource limits and the original source integrity checks. | A02, A12, A19 |
| EPG-R04 | A reusable component identifies a versioned graph by its own digest, with typed external ports. Independently configured instances round-trip in their containing packages. Original packages retain their existing semantics and hashes. | A01, A15 |
| EPG-R05 | A point table admitted to a viewport reduces into a bounded numerical grid with explicit inclusion rules, independent sums and counts and documented empty-cell semantics. | A03–A06 |
| EPG-R06 | Changing transfer, shading or a downstream operator preserves the aggregate resource. Existing scalar consumers can consume its values directly. | A03, A05 |
| EPG-R07 | Zoom or resolution changes recompute from records. Bin inspection shows exact range, reduction, filter and bounded samples through the source the caller already holds. | A04, A05, A16 |
| EPG-R08 | CPU aggregation admits bounded chunks and allocations or returns a named refusal. Benchmark separate aggregation and shading per specified workload and report the observed backend and measurement boundary. | A06, A19 |
| EPG-R09 | Candidate strokes and occluding meshes can be supplied separately. Generated surface hatching and seeded texture retain subject identity independent of style. | A07, A08 |
| EPG-R10 | Given a camera, the projection clips to the view and splits partially occluded strokes into visible finite segments under bounded work. | A07, A20 |
| EPG-R11 | A selected visible path maps to its subject and producer at the selected revision/frame. Alternative appearances reuse scene and camera. | A08, A14, A16 |
| EPG-R12 | The scoped export owner saves valid passive SVG containing only visible geometry with no private source references. | A07, A16 |
| EPG-R13 | Every construction graph admission rejects a cycle in the subgraph of same-tick dependencies, including after import, mutation, handoff and undo. Delay has a positive capacity, compatible initial value and one writer. | A09 |
| EPG-R14 | Each accepted stateful tick reads old delay values, evaluates, stages writes and commits once. Failure, cancellation and budget breaches preserve last-good resources and state. | A10, A12 |
| EPG-R15 | Canonical checkpoints identify graph/config/source, tick, epoch, seed and accepted input cursor. Seek and fresh-process restart produce the same next value as uninterrupted execution. | A11, A13 |
| EPG-R16 | Timestamped input is revision-fenced and idempotent. A coordinator advances state independently of rendering and probes. Pause, step and seek share that authority. | A10–A13, A19 |
| EPG-R17 | Public temporal operators produce measurable numeric signals, ordered events and an iterative feedback computation. One seed and event history produce the same output across views. | A10, A11, A15 |
| EPG-R18 | With a live artifact selected, the contextual probe displays the actual output, upstream data, execution resource and authored source span beside it. Stale selection is refused or rebound explicitly. | A14, A16, A17 |
| EPG-R19 | Stage-first defaults, phone sheet, accessible interaction, composer and draft survive simultaneous source, graph and output presentation. | A14, A17 |
| EPG-R20 | During a live edit, the Pass 4 native authoring and prepared activation owners fence source, parameter and input revisions. Failed edits preserve the usable frame. | A13, A18 |
| EPG-R21 | In an authenticated isolated store, ordinary authoring produces Atlas of motion from simulated trajectories, inspectable aggregate and vector/field projections. | A15, A17, A18 |
| EPG-R22 | The same public operators produce Living instrument with persistent feedback, derived signal, two synchronized views and independently reused component. | A10, A11, A15 |
| EPG-R23 | Candidate-bound receipts, fresh-process observations and desktop/phone captures preserve product evidence; native, component and human results retain their classification. | A01, A15–A20 |

## Ownership and binding

Both assigned worktrees were clean on branch `feat/expressive-procedural-grammar-1.0`. UI starts at `f0802e5a0203af5a490fe0bcea6730f39671f609`, also the observed remote `feat/live-computation-1.0` head. Theorem starts at local-only `3c629f1b16deb55767b11ee2d4d2ba1bca6d7ce0`. No compatible backend remote branch was advertised. Pass 4 owns native authoring, mounted acceptance, composer, activation and reconciliation. Reconstruction and glTF retain their current optional producer/export boundaries. The authored Apps library closure and generated declarations must expose each public module.

The computational backend is synchronous bounded CPU TypeScript. Shading uses a grid buffer. Large source records are traversed without creating render objects. Datashader (BSD-3-Clause) informed aggregation, ln and larnt (MIT) informed visibility, vsvg (MIT) informed path representation. Pd/libpd informed delayed control signals and Field informed simultaneous source and output. No external implementation is vendored. No Rust service or new JS dependency is needed for this CPU route. Dynamic GPU parity, if added, needs its own measurements. Rendering retains the predecessor PlayCanvas, ASCII and Luma pins.

The reviewed predecessor materials are PAP D01–D10, PAP Test Plan and adapter contract, Live Computation 1.0 specification and evidence policy, Interaction Profile 0.1 and Progressive Interactive Artifact Streaming plan and review. The live session recall endpoint returned “sessions recall requires a durable graph store”; local specification bundles, checked-out sources and the read-only Pass 4 thread provide the binding.

## Implementation record

Execution and evidence live in [acceptance.checklist.json](acceptance.checklist.json); `scripts/check-spec-oracles.py` (Theorem repository) validates its oracle fields. The modules below sit under `src/lib/blocks/procedural/`, register through `createBuiltinOperators`, and are exported from `@theorem/procedural` with regenerated App declarations (`bun scripts/app-declarations.ts`).

| Module | Owns | Requirements |
|---|---|---|
| `material-contract.ts`, `material-hash.js` | Port wiring, unit and shape checks for contract-version-1 operators; synchronous SHA-256 (bundled `@noble/hashes` 2.4.0, MIT, via `scripts/bundle-material-hash.ts`) | R01–R03 |
| `graph-component.ts` | Multi-node component as `AuthoredOperatorSpec.language = 'theorem.procedural-graph/1'`, stored in the existing `theorem.procedural-component/1` package | R04 |
| `point-aggregate.ts` | `data.pointAggregate`, `field.normalize`, `field.shade`, `field.sampleCell`, bin inspection | R05–R08 |
| `vector-drawing.ts`, `vector-visibility.ts` | `draw.surfacePaths`, `draw.visiblePaths`, picking, passive SVG | R09–R12 |
| `temporal.ts` + `world.ts` | Delays (`state.delay`, `state.eventDelay`, `state.fieldDelay`), events, signals, elementary automaton, Gray-Scott; tick/seek/checkpoint in `ProceduralWorld` | R13–R17 |
| `operator-probe.tsx` + `workspace-ui.tsx` | Source, upstream, resource and sample probe beside output | R18 |

Decisions taken during the work:

- **Component admission.** A component step must be a built-in operator whose metadata is `pure`, `deterministic`, stateless and versioned. This admits the existing field operators (contour, Sobel and the rest), not only contract-version-1 operators. Authored operators and delays stay outside components. Each compile site passes the live registry, so one registry resolves every step.
- **Field state.** The brief names Gray-Scott or a cellular automaton. A packed-integer automaton limited to 30 cells was too small for the Living instrument, so `state.fieldDelay` holds a field of up to 4,096 cells, with at most 65,536 cells across all retained slots. Its initial value is a complete field or a deterministic fill and patch. `field.grayScott` uses a periodic 9-point Laplacian and explicit Euler, and refuses `D·dt > 1`. Divergence fails the tick atomically.
- **Cables hosts.** `cables.signal` keeps mutable host state, so the temporal admission check refuses it.
- **Declarations.** Regenerating also absorbed declaration drift for `@theorem/ascii` that already existed at the base. The file is generated, so a conflict with Pass 4 is resolved by running the script again.

### Mounted acceptance

`scripts/e2e/expressive-grammar.mjs` runs the mounted rows (A14, A15, A17, A18, and the mounted parts of A19 and A20) against the real application. It is gated: without `THEOREM_RUN_EPG_MOUNTED=1` it prints `NOT RUN` and exits 0, so a skipped run is never a pass.

- **Store.** A `rustyred-thg-server` started for the run: embedded RedCore, `aof_always`, bearer-token auth, tenant allowlist `epg-mounted`, in a temporary directory that is removed afterwards. The binary is built from the Theorem repository (`cargo build --manifest-path rustyredcore_THG/Cargo.toml --locked -p rustyred-thg-server --bin rustyred-thg-server`) at a revision that has `patch_app` in the conversation App operations. The run records its path, `EPG_SERVER_REVISION` and SHA-256 in `report.json`.
- **UI.** `bunx vite dev` with `THEOREM_API_URL` and `THEOREM_API_TOKEN`. Vite needs the gitignored `src/terminal-wasm/` build output; the run used a copy of the primary checkout's.
- **Browser.** Google Chrome through `playwright-core` (already a dev dependency), headless, ANGLE on Metal.
- **Model.** The only double. An OpenAI-compatible server answers each turn with a fixed sequence of tool calls, so the turn loop, catalog, tool executor, SSE stream and page are the product's own. `write_app` is resident. The script finds `patch_app` with `search_tools` and loads it with `describe` before calling it.
- **Apps.** `scripts/e2e/expressive-grammar/atlas.tsx`, `instrument.tsx` and `extensions.ts` are ordinary App sources, packed by `sources.mjs` and written through `write_app`. The person's page builds and checks them. Nothing is loaded through a story route.
- **Person.** The run drives the person with the host's own controls:
  - keyboard Space on the stage, and the Instrument's Step and Seek 0;
  - a pick on the Atlas;
  - the inline App's Expand button and the stage's "Show conversation".
- **Agent.** The agent works through `app__control` `world.*` actions. The library half of those actions is `procedural/live-construction-temporal.ts`; the host half is the construction bridge in `workspace-ui.tsx`. The actions are:
  - inspect, fenced `set_params` with `writeSet` and `operationKey`;
  - graph and authored `extract_component`, `install_component`;
  - `prepare`, `activate`, `advance`, `seek`.
- **Saved extension.** The agent makes the live extension part of the App's source with `patch_app` on `extensions.ts`. That file carries the extracted component packages, which install verifies by digest again, and the activated plan. `scripts/e2e/expressive-grammar/constructions.test.ts` shows, headless, that an extension added live at tick 30 and one applied before tick 0 reach the same state digest at tick 40. Reopening in a fresh browser context shows the same digest mounted.
- **Unauthorized writes for A18.** The server holds three more callers: none, a forged token, a read-only member of the tenant and a writer for another tenant. Each tries to retire the Instrument document and must be refused, with its revision unchanged. The owner then sends the same request, which must succeed, so a refusal cannot come from a malformed request.
- **Fault injection for A19.** A context init script records each GL context a frame creates and which canvases still listen for `webglcontextlost`. The run loses and restores every context. A renderer-owned context must come back, the picture must keep changing (the same comparison taken before the loss is the positive control), and the clock must keep its tick. Contexts nobody listens to belong to disposed renderers (React's development double mount) and are reported, not required.

Recorded run: `~/epg-evidence/mounted-2026-12-07T18-32-17-965Z/` (54 of 54 checks, `report.json` and screenshots), against a server built from Theorem `47e62e4dff` (SHA-256 `c5809f80…aebcd5`) and Chrome 158.0.8127.89. The screenshots are what the human signoff row `EPG-A17-human` reviews.

The mounted run found that the host opens its "Apply to source" element editor over the stage when a person presses a control in a source-built App: every pointerup in the frame reports the element under it. That is existing host policy for every App, so it is recorded per viewport (`elementEditorAfterOperatingStep`) and left to A17's human signoff rather than changed here.

### Live-provider acceptance

The mounted run above scripts the model, so its Apps were written by the test author. A14-mounted, A15-mounted, A17, A18 and A19 close only on `scripts/e2e/expressive-grammar-live.mjs` (gated by `THEOREM_RUN_EPG_LIVE=1`): a real model (`openrouter/anthropic/claude-sonnet-5.5`) builds the Atlas and the Instrument from natural-language asks that name no module, operation or source, a negative control proves the leak check bites, and the person then works the Apps on the stage, asks about a selection, has the agent change the running Instrument, reloads, and opens it on a phone.

- **Credential.** Read from Keychain `theorem-cli`/`openrouter` and put only into the server child's environment; never printed, logged or stored.
- **Stage.** The expanded App runs under the glass sidebar and composer; the host keeps its own notices clear of its glass with the safe insets, and each notice has a frosted backing. Each App must settle on its newest revision: no host problem and no standby left staging.
- **Missing App.** A turn that writes no App fails every check that depends on it by name; nothing measures a different App instead.
- **Dropped provider stream.** A run the provider drops (`agent_model_failed`, reported to the person as recoverable) is asked once more, and the report records the dropped run.

Runs on 2026-12-08: run 9 passed 23 of 23. Run 11 passed 22 of 23: the host's stale-handoff guard ordered handoffs by tick and refused the newest revision of an App whose clock loops; handoffs are now ordered by when they were taken (`temporal-handoff.test.ts`). Run 12 was refused by the provider when the OpenRouter key's spending limit ran out, so there is no full pass yet on the revision with these fixes, and the rows stay open until there is.
