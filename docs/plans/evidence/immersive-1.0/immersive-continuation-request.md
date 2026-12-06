# Continuing Why an overdamped step never overshoots (reference-overdamped)

The artifact was saved at construction revision `3`; its entry module is `source/scene.ts`.

## What it is made of

- `mass/a` is theorem.example/mass@1 at revision 1
- `mass/b` is theorem.example/mass@1 at revision 0

## What it offers

- mass.move@1 (construction, on theorem.example/mass): Moves the mass to a place in the workspace, given in metres from the origin.

## Where work can run

- sprite (included): the tenant's own Fly Sprite
- local: unavailable — this host has no Theorem Python (Install uv, or set THEOREM_UV); ready instead: sprite

## What you must keep true

- every object state is written and read by the codec its definition names: `codec.name@version`, with a declared migration when the version changes (theorem.example/mass@1)
- the artifact runs on the runtimes this package names, at the versions it pins (@theorem/runtime@1, @theorem/sdk@1)
- an operation an extension adds is registered on the artifact's own `Operations` and named in the definition's `operations`, so discovery and the one validated path find it (theorem.example/mass@1)
- state changes only through `dispatch` at the revision the caller read (`expectedRevision`), so the construction log and every result reference stay coherent (3)

### Theorem artifact SDK — What an object is

A `ComponentDefinition` is an id and a version, the state codec that writes and reads its state, the operations it offers, its ports and its dependency closure. An `ObjectInstance` is a durable id assigned once, the definition ref and version it was made from, the state slot its domain state belongs to, its revision and its state. `Construction` holds the scene: `instantiate`, `object(id)`, `objects()`, `state(id)`, `subject(id)` (identity, definition and revision with the state it showed), and a revision that every accepted edit advances.

`revision` is the construction log's own time: an observation is written at each edit boundary, never per rendered frame. `resolve(id)` answers a held object, a `deleted` tombstone (an identity is never reused), or `unknown` — a deleted id never comes back as a different object.

### Theorem artifact SDK — The one path every act takes

A `SemanticOperation` is an operation on the artifact's own registry (`Operations.define`), so exact-key reuse, receipts, result references and discovery are that owner's. `construction.dispatch(name, { target, args, expectedRevision, entry })` validates — the target exists and is the definition the operation names, the operation is declared, the expected revision is the one held, preconditions hold — and then invokes it. Every call ends in one explicit `outcome`: `accepted`, `rejected`, `cancelled` or `superseded`, with a `Receipt` and, when refused, one `Reason` code. A repeated request is the same edit while nothing else changed the target (`deduped`); pointer, touch, keyboard, precision entry and an agent all arrive here.

`effect` decides what happens to an edit, and nothing branches on an operation name: `presentation` changes the view (session only, never undoable), `construction` changes the scene (one undo entry per completed act or drag, written to the construction log), `intervention` changes a run (its ordered input samples are kept; undo-edit is not seek-run), `observation` changes history (a stored result). `checkPreconditions`, `refuse(code, message)` and `Refused` are the refusal vocabulary; `discoverOperations(construction)` lists what the scene offers, as '/api' and `/mcp` would find it.

### Theorem artifact SDK — Creating, duplicating, deleting, extracting

The four construction acts are operations like any other (`defineConstructionOperations`, names `construction.create`, `construction.duplicate`, `construction.delete`, `construction.extract`). A create assigns an identity and refuses one already taken; a duplicate makes an independent instance that carries what it can and declares the rest; a delete leaves a tombstone and takes every relationship that named it with it; an extract saves a selection as a definition with its dependency closure and every relationship that crossed its boundary, derived from its members and never from a second copy of their code.

### Theorem artifact SDK — Gestures and input

`beginGesture` opens a transaction: `update` samples, `commit` ends it as one construction edit (one undo entry, one saved observation, the preview never written), `cancel` ends it without an edit — but an intervention cannot erase physical input that was applied, so its ordered samples are kept. `attachDrag({ surface, operation, target, ... })` binds a pointer on a canvas (capture, screen→model conversion, termination on Escape, focus loss or the surface going) and `attachNudge` binds the arrow keys, one operation per key, to the same validated path.

### Theorem artifact SDK — Saving and reopening

A save is a run: `constructionRun({ artifact })` names the construction log (`x-construction`), and `snapshotOf(construction, artifact)` is the scene at one revision in each object's codec state. `DurableConstruction({ construction, store, artifact, resume })` writes at each edit boundary through the App bridge's artifact store (idempotent acknowledgement) and answers `committed`, `pending` or `failed` — a failed write names the last good revision and asks to be retried, never claiming success. `reopenConstruction` reads the newest acknowledged observation, checks it against its own digest, and reads every object through its codec, refusing the whole open when any state cannot be read; `prepare`/`applyPrepared` carry an edit made against an older revision with its conflict named (TR-08).

### Theorem artifact SDK — Ports and connections

A `PortDescriptor` says direction, `value` or `event`, coordinate frame, sampling, shape and scalar contract, and its single writer. `connectionVerdict` and `writerConflicts` name every disagreement at once and refuse a second writer of one quantity; `compositionVerdict` checks a cross-artifact plan (modes, conversions, zero-delay cycles). Visual containment, physical constraint and signal connection are three separate graphs over the same object refs, never one tree.

### Theorem artifact SDK — The accessible model

`projectSemantics` derives a node per object from the scene, its codecs, its graphs and its registry: identity, `domId` from the identity (never the order), revision, role, label, the sentence its state is spoken as, relationships, operations and focus target. `perform` is `dispatch` with the keyboard as its entry; `announcements(was, now)` says one line per object whose words changed; `focusAfterLoss` walks to the container that survives.

### Theorem artifact SDK — A saved artifact is a package

An artifact leaves the page as a `theorem.artifact-package/1` directory: `theorem-package.json` (artifact, source revision, entry module, declared runtimes, assets, fixtures, provenance, integrity of every file), `definitions.json` (each component with its codec, operations and ports, and the discovery of those operations), `state/construction.json` (the scene at its revision, its three relationship graphs kept distinct, how it can be recovered), `runs.json` (the runs it holds, each observation with the state it showed), the source modules, a continuation guide and the validation fixtures.

Import validates the envelope, the paths, the sizes, the checksums and the schema BEFORE any authored code runs, and refuses a package an older reader cannot understand rather than half-reading it; a state any object's codec cannot read refuses the whole open. What a package carries is runs, states and code — never a conversation, a session or a credential.

### Theorem artifact SDK — What a continuation must keep true

An extension keeps the artifact reopenable by four rules, and they are the ones a saved package states:

- every object state is written and read by the codec its definition names (`codec.name@version`), with a declared migration when that version changes;
- the artifact runs on the runtimes the package names, at the versions it pins (`@theorem/sdk@1`, `@theorem/runtime@1`);
- an operation an extension adds is registered on the artifact's own `Operations` and named in the definition's `operations`, so discovery and the one validated path find it;
- state changes only through `dispatch` at the revision the caller read (`expectedRevision`), so the construction log and every result reference stay coherent.

A package also carries a continuation guide; the SDK's entry point is the stable surface an extension imports (`@theorem/sdk`), and nothing in it requires the original page, conversation or session.

### Theorem runtime references — What is shown, and what a question is about

`ContextBinding` is what is on screen, bound together: `{ schema, presentation: { source, build? }, subject?, selection?, mapping?, latest? }`. `presentation` here is the revision actually rendered — a source and a build, which may be older than the latest source when a newer revision failed — and not where the frame is shown, which is `theorem.presentation`; `subject` is what it shows, `selection` is where inside it, `mapping` is how the presentation reads its subject, and `latest` says why the newest source is not the one on screen.

`SubjectRef` is `{kind: 'source', source}`, `{kind: 'result', result}` or `{kind: 'moment', observation, run?}`. `ArtifactSourceRef` is a document revision (`documentId`, `position`, `contentDigest`) or a repository commit (`repository`, `commit`, `path?`), immutable once named. `ResultRef` is one output by the digest of its bytes, with how it came to be: `computed` from a source, a build and inputs, or `captured` from somewhere else with what is not known listed. `RunRef`, `ObservationRef` and `CheckpointRef` are the run, one exact moment of it, and a saved state to resume from, for an artifact that executes over time.

`ContextSession` holds the binding: `set`, `focus(subject, selection?)`, `select`, `capture()` (a copy taken when a question is made, so a later selection, build or newer data never changes what it was about) and `subscribe`. `readContextBinding`, `readSubjectRef`, `readResultRef`, `readSelectionRef`, `readSourceRef` and `readObservationRef` read JSON and refuse anything that is not theirs; `sameSubject` and `subjectLabel` compare and name them. `ENTITY_SELECTOR` is the schema a host uses for a `[data-entity-id]` it saw clicked when the App names no selection of its own.

### Theorem runtime references — Operations, and whether a kept result stands

`new Operations({ source, build })` is what an artifact defines and the results it has made: `define(operation)`, `list()` and `describe(name)` for descriptors, `key(name, input)` for the exact key a result is kept under, and `invoke(name, input)`, which answers an `Invocation` — `{ output, result, reused }`, a kept result instead of a run when the operation is `deterministic`.

An `OperationDescriptor` is `{ name, version, summary, input, output, representation?, reproducibility, recovery, examples?, dependencies?, source?, implementation? }`. `recovery` says how its results can be had again: `rerun`, `input-replay`, `checkpoint-restore`, `reopen`, or an `x-` one an adapter defines. `implementation` is the digest of what its results actually depend on, so a presentation-only revision keeps them and a change to the code is a miss.

`explain(name, input, previous)` answers a `ReuseVerdict` — `{ reusable: true }`, or `{ reusable: false, changed }` with the `ReuseChange`s (`operation`, `version`, `implementation`, `input`, `source`, `build`) — read from the result's own provenance, so it holds after the App that made it is gone. `adopt` keeps a stored result once that verdict says it stands for this invocation.

### Theorem runtime references — Criteria and evaluation receipts

`criterion({ name, version, establishes, doesNotEstablish, assumptions, cases, revises? })` answers a `Criterion` whose id is the digest of everything it fixes, so a criterion with another expected value is another criterion; `criterionIdHolds` checks one read back, and a revision names the criterion it revises and why.

`evaluate(criterion, candidate, evaluator, run)` runs every case and keeps what happened as an `EvaluationReceipt`: each `CaseOutcome` is `pass`, `fail` or `error`, and `establishes` is the criterion's only when every case passed, with `notEstablished` carried either way. `matches(actual, expected, tolerance)` is the comparison, with `absolute` and `relative` `Tolerance`. `evaluationResult(receipt)` turns a receipt into a `ResultRef` (representation `EVALUATION_REPRESENTATION`), so an evaluation is kept and resolved like any other result; `compareEvaluations(before, after, revision?)` answers what an evaluation fixed, broke or left unchanged, and refuses to compare two receipts judged against different criteria.

### Theorem runtime references — Exact values, digests and kept observations

Every count, index and time is decimal integer text, never a JavaScript number, so a 64-bit counter or a hardware cycle past 2^53 crosses JSON exactly: `integerText`, `integerOf`, `isIntegerText`, `bitsOf`, `bitsValue`, `unresolvedBits`, `signalValue` and `signalText` over `SignalValue` (`bits` as hex with unknown and high-Z masks, `integer`, `real`, `text`, `bool`).

`canonicalJson` (`CANONICAL_JSON`, keys sorted, no whitespace), `digestBytes`, `digestOf` and `isDigest` are how equal states have equal digests; `sha256:` digests are of canonical JSON or of the bytes they name. `SessionObservations` keeps observations for the session only, and `resolve` answers `available` with the value and its lifetime, or `unavailable` with the reason (`not-kept`, `evicted`, `digest-mismatch`, `identity-mismatch`): a dropped moment never resolves as the latest state instead.

### Theorem annotations — Anchors: where the picture says things are

`anchorStore()` is a small store the renderer writes each frame: `set(id, anchor)` with an `Anchor` of `{ box, visible, occluded? }`, then `commit()` once the frame is drawn. `get(id)` and `subscribe(listener)` are what reads it. A `Box` is `{ x, y, width, height }` in CSS pixels from the layer's top left, so a renderer projects each part into the layer once and nothing reads the page per frame; `boxAround(points)` is the smallest box holding them.

`useAnchor(anchors, id, select)` re-reads after each commit (React's `useSyncExternalStore`) and returns what `select` makes of the anchor, for a component that changes with its subject; a note itself is moved by the layer without a render.

### Theorem annotations — Notes, labels and the layer

`<AnnotationLayer anchors={anchors}>` covers its positioned parent: an SVG for subjects and leaders and a plane for the notes, with pointer events passing through except on the notes themselves. `<Annotation anchor="plate" subject connector attach placements gap padding priority pinned offset onPlace yields>` draws into that layer wherever the App writes it, and puts its children in a slot the layer moves.

`subject` marks what the note is about: `'none'`, `'point'`, `'circle'`, `'rect'`, `'bracket'`, or a function from the box to path data. `connector` joins note to subject: `'none'`, `'line'`, `'elbow'`, `'curve'`, `'leader'` (out from the subject's corner at 45 degrees, one elbow, then level into the note), or a function of its two ends. `attach` is how far below the note's top a leader enters it, or `'bottom'` along a label's rule.

`pinned` keeps a note shown when its subject leaves the view, at the nearest edge, and makes it draggable by any element marked `data-drag-handle`; `onPlace` reports where the person left it, as its top left from the subject's centre, which `offset` reopens it at. `yields` hides a note rather than cover a reserved control — the Dock's bar and panel among them — or a note of higher `priority`: for labels whose subjects crowd.

`<Label name values emphasis surface detail>` is the resting tier: a name, the values that matter now, `emphasis` `'quiet'`, `'normal'` or `'strong'`, `surface` `'bare'` (text over the scene with a rule a leader runs into) or `'box'`, and `detail` for hover and focus. `<Note title detail showDetail pinned onPinnedChange onClose expanded onExpandedChange>` is Astryx's card with a title and any controls the App writes; it is nonmodal, focus moves into it only when the person puts it there, and `onClose` gives it a close button and Escape.

`<KeepClear>` wraps any control that sits over the scene, and no note is placed over it; a `<Dock>` needs no wrapper, since it registers its own bar and panel. `keepClearRegions()` and `onKeepClearChange()` (from `@theorem/ui`) are what a floating control reads to keep off what the frame holds; a region that is disconnected, hidden or inert is left out. `Theme` is re-exported from `@theorem/ui`, so a scene's furniture and its controls share one theme.

```tsx
import { Annotation, AnnotationLayer, KeepClear, Note, anchorStore } from '@theorem/annotate'

const anchors = anchorStore()
// each frame, after drawing: anchors.set('plate', { box, visible: true }); anchors.commit()

<AnnotationLayer anchors={anchors}>
  <KeepClear>{legend}</KeepClear>
  <Annotation anchor="plate" subject="bracket" connector="leader" placements={['right-start', 'right']}>
    <Note title="Plate 3" detail="Warmest at the edge">{controls}</Note>
  </Annotation>
</AnnotationLayer>
```

### Theorem annotations — Choosing where a note goes

Each note's candidates come from Floating UI's core (`@floating-ui/core`: its placement, the gap, shift back into the layer, hide when the subject leaves it), and `choose(candidates, options)` takes the cheapest: overlap with the subject outweighs overlap with the controls and other notes, leaving the layer costs, and a longer leader costs a little. The side chosen last frame has a small head start, so a note does not flicker between two near-equal sides; among near-ties the order the caller lists wins, which is `PLACEMENTS` (`right`, `left`, `top`, `bottom` and their `-start` and `-end`) or, for a leader, `LEADER_PLACEMENTS` (off a corner first).

An App that places its own furniture uses the same pieces: `choose`, `cost`, `overlap` and `nearest` over `Placement`, `Candidate` and `PlaceOptions`; and, from the same library, `subjectPath`, `connectorPath`, `connectorEnds`, `leaderEnds` and `attachOffset` with `LEADER_RUN`, over the `Subject`, `Connector`, `Attach` and `Point` types.

### Theorem annotations — Glass

`<Glass />` inside a surface makes that surface glass: liquidGL refracts what is behind it in WebGPU or WebGL, and in CSS `backdrop-filter` where neither runs. Its pane is empty and the surface's content stays live DOM, so a note's buttons and composer work through it. `GLASS` is the default look: `veil` (how much of the surface colour lies over the glass), `frost`, `refraction`, `bevelDepth`, `bevelWidth`, `aberration` and `specular`. `GlassScope snapshot={element} options` says what is refracted, mirroring a canvas under it into a video so the glass follows the scene as it redraws, and `GLASS_Z` is the stacking its canvas takes under the chrome.

### Theorem annotations — A note that states something about a state

A note is about a SUBJECT, not about where the subject is drawn: `@theorem/runtime`'s `SubjectRef` — an object by durable identity and definition (`Construction.subject(id)`), or one moment of a run — and `subjectAnchor(subject)` is the anchor it is placed at (`object:<id>`, or `moment:<run>#<step>`). A camera move, a reorder or a host overlay rewrites where it is and never what it means; a deleted identity never resolves to whatever was drawn in its place.

A note that states something about a state names the exact moment it read: `evidence` is an `ObservationRef` (run, step, run time) with the state that moment showed, as canonical JSON. `evaluateClaim(binding, scene)` answers what it says now — `current` while the subject shows the state it read, `updated` when it re-read the state through the `derivation` the author declared (`deriveOf(name, version, read)`, reading the state as the codec wrote it), `historical` when it declared none, `invalid` when the `assumption` under its words (`assumptionOf(statement, holds)`) stopped holding, `unresolved` when nothing in the scene is that subject. `bindingProblems(binding)` is the first rule a binding breaks: a claim that reads a value must name the moment it read it.

The words a person wrote are never rewritten: `<Claim prose verdict>` renders `prose` byte for byte and puts what the derivation read, and why it is no longer current, in their own lines. A label, a note, a highlight and a brace of one subject may all carry the same binding. A claim's derivation and assumption are code (declared where the note is written and named by version), not data a package carries.

```tsx
import { Claim, deriveOf, evaluateClaim, stateOf } from '@theorem/annotate'

const binding = {
  subject: construction.subject('mass/a')!,
  evidence: { observation: receipt.at, state: stateOf(subject) },
  derivation: deriveOf('position.x', '1', (state) => state.position.x),
}
<Claim
  prose="It is right of the origin because the last step overshot."
  verdict={evaluateClaim(binding, construction)}
  connector="leader"
/>
```

### Theorem annotations — Where it is shown

The frame a scene runs in is told where it is shown and the room it has; its notes and floating controls belong inside that room, clear of what the host lays over it and of each other.

`theorem.presentation.now()` answers `{ mode, width, height }`: `mode` is `inline` in a reply, `panel` beside the conversation or `expanded` in the focused workspace, and `width` and `height` are the CSS pixels the frame may fill. `theorem.presentation.onChange(listener)` hears each change and returns what stops it. Nothing reloads: the same page, its state and its frame move between them.

For CSS the same values are on the root element: `data-theorem-presentation` is the mode, `--theorem-available-width` and `--theorem-available-height` are the room, and `window` gets a `theorem:presentation` event after each change.

In `panel` and `expanded` the host allocates a fixed rectangle and the frame fills it, so a page that fills the workspace takes the room it is given rather than choosing a height of its own. The environment also carries what the host lays over the frame and how it is drawn: `dpr` (device pixels per CSS pixel, for backing buffers only — annotation coordinates stay CSS pixels), `exclusions` (boxes the host draws over the frame, such as its composer and its menu, in CSS pixels from the frame's top left) and `visible` (whether the frame is on screen, since one nobody can see need not draw). Each is optional on `presentation.changed`: read the ones you are sent, keep notes, controls and overlays inside the safe region that is left, and a host that sends none changes nothing.
