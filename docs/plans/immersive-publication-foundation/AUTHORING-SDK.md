# Authoring an immersive publication (WP7 handoff)

Status: Phase A foundation. This is how a Phase B author builds on what exists today. Every API named
here is in the tree at this branch. Every snippet but one comes from
`test/fixtures/immersive/reference-publication.html`, which `src/lib/blocks/immersive-library.test.ts`
type-checks against these APIs ("calls only documented bridge APIs, and type-checks against them").
The exception is `theorem.surfaces.release`, which the fixture never calls.

Nothing below is a launch, a DNS change or a public access switch. Immersive publications are **off
unless the Theorem server sets `THEOREM_IMMERSIVE_PUBLICATIONS_ENABLED`** (C2). The contracts are in
[CONTRACTS.md](./CONTRACTS.md). What is proven, and how, is in [EVIDENCE.md](./EVIDENCE.md).

## 1. What a publication is

A publication is one **Theorem App revision** (`theorem.app`, `html-app` only) together with a
**manifest** (`theorem.immersive-publication/1`, C2), served at `/p/<slug>`:

- Staging snapshots the exact pinned revision (≤ 1 MiB) and records `contentDigest` and
  `sourceDigest`.
- Activation moves the slug's pointer with compare-and-swap (CAS).
- The public page shows only an activated revision. It hashes the bytes it received against
  `artifact.sourceDigest`. If they differ, it shows a limited-mode alert and does not build or run
  them (`SOURCE_MISMATCH`).

The App runs in the artifact frame with `LIMITED_SANDBOX`: `sandbox="allow-scripts"`, no `allow`
features, a blob URL and no referrer. Fullscreen, pointer lock and new-tab links are therefore off.
Phase B must ask for each one separately (PLAN.md, Open risks).

Authority does not live in authored JS. The App asks; the host decides:

- Tenant, durable work and billing are decided by the server.
- Surfaces are decided by the host page's broker (Theorem's code, outside the frame), which applies
  the manifest's `grants.surfaces` and `grants.operations` when slots are declared.
- An operation such as expand is authorized by the server, by owner and seed. The server does not
  read publication grants yet, so a grant only limits which slots mount. Before slots are bound to
  real threads, the server must check the grant itself (PLAN.md, Open risks).

## 2. Manifest

`scripts/immersive/publish-reference.mjs` builds the manifest from flags. It has the shape of
`ImmersiveManifestSchema` in `src/lib/theorem/immersive-publication.ts`, a strict object, so unknown
keys are invalid. The slug is not in the manifest. It is the address the manifest is staged at:
`POST /api/publish/v1/immersive/:slug/revisions`.

```json
{
  "schema": "theorem.immersive-publication/1",
  "title": "Theorem reference publication",
  "description": "A reference immersive publication.",
  "artifact": {
    "documentId": "doc_…",
    "position": "4",
    "contentDigest": "sha256:…"
  },
  "runtime": {
    "artifactRuntime": "theorem.artifact-runtime/1",
    "surfaces": "theorem.immersive-surfaces/1"
  },
  "grants": {
    "surfaces": ["thread", "composer", "xanadu-branch", "artifact-inspect"],
    "operations": ["xanadu.expand"]
  },
  "initialScene": {},
  "fallback": { "text": "Text shown without scripts." },
  "entry": { "guided": false }
}
```

- `grants.surfaces` caps what the App may declare. A slot whose kind is not granted is refused with
  `surface_not_granted`.
- `grants.operations` caps what a slot may `requires`. Omit it to grant none.
- `fallback.text` is the server-rendered text. It stays on the page below the stage, so a visitor
  without scripts, or one whose frame fails, still reads it.

## 3. Writing the App

The App's source is ordinary TypeScript inside
`<script type="text/theorem-source" data-path="main.ts">`. It imports two pinned libraries:

```ts
import {
  EMPTY_VISITOR_WORK,
  IMMERSIVE_LIBRARY_PIN,
  beatAt,
  createVisitorWorkProjector,
  decodeSceneState,
  encodeSceneState,
  initialSceneState,
  layerStateAt,
  parseEndingTable,
  parseTimeline,
  selectEnding,
  stepFrom,
  workMetrics,
} from '@theorem/immersive'
import {
  LumaGradientDescentEngine,
  createLumaWebGpuDevice,
  probeLumaWebGpuReadiness,
} from '@theorem/luma'
```

`@theorem/immersive` is `src/lib/immersive/index.ts`, which re-exports `ending`, `events`,
`narrative`, `scene-state` and `work-projection`. `IMMERSIVE_LIBRARY_PIN` names the contract versions
it implements (`events`, `scene`, `sceneState`, `endingTable`, `zod: '4.6.7'`). Every function in it
is pure and has no network, so the same input always gives the same scene.

### 3.1 Narrative: beats over scroll (C5, `theorem.immersive-scene/1`)

```ts
const scene = parseTimeline({
  v: 1,
  chapters: [
    {
      id: 'reference',
      beats: [
        {
          id: 'graph',
          span: [0, 0.5],
          layers: { graph: { visible: true }, talk: { visible: false } },
        },
        {
          id: 'talk',
          span: [0.5, 1],
          layers: { graph: { visible: false }, talk: { visible: true } },
        },
      ],
    },
  ],
})
if (!scene.ok) throw new Error(scene.issues.join('; '))
const timeline = scene.timeline

const now = beatAt(timeline, progress())?.beat ?? null // progress in [0, 1]
const layers = layerStateAt(timeline, progress()) // { graph: { visible }, … }
const target = stepFrom(timeline, beat, 1) // Next: { beat, progress } | null
```

- `cameraAt(timeline, progress, { reducedMotion })` interpolates linearly from the previous beat's
  camera to this beat's across its span. With `reducedMotion` it jumps straight to the beat's end
  camera.
- Visitor controls are data, and each can be undone:
  `applyControl(timeline, overlay, { kind: 'pin', layer: 'graph' })` returns
  `{ overlay, inverse, applied }`, and applying `inverse` restores the earlier override exactly.
- `composeLayers(layerStateAt(…), overlay)` gives what to render: pinned layers stay visible.
- Limits: `MAX_CHAPTERS` 32, `MAX_BEATS` 256, `MAX_LAYERS` 64, `MAX_SCENE_BYTES` 64 KiB.

Bind keyboard **Next** and **Previous** to `stepFrom`, and move focus to the beat's heading. Respect
`prefers-reduced-motion` by using `behavior: 'auto'` instead of `'smooth'`. The fixture does both.

### 3.2 Keeping the visitor's place (`scene-state`)

```ts
const kept = await theorem.state('reference') // App state, kept by the page
const encoded = encodeSceneState(initialSceneState(beat))
if (encoded.ok) await kept.set('scene', encoded.text)
const saved = decodeSceneState(kept.get('scene') ?? null) // { ok: true, state } | { ok: false, reset, reason }
```

- **In a publication this state lasts for one page load.** The stage lends the frame in-memory App
  state (`pinnedAppState(null)`, nothing saved), and the opaque-origin frame has no browser storage.
  A reload starts from the beginning, so the fixture's resume path does nothing there today. Durable
  visitor state needs a visitor session (GUEST).
- Decoding never throws. Unreadable or oversized text, an unknown version or a bad shape gives
  `{ ok: false, reset, reason }`:
  - `reset` is the state to continue from;
  - `reason` is one of `unreadable`, `too_large`, `unversioned`, `future_version`,
    `unsupported_version`, `migration_failed` or `invalid`.
- Migrations live in `SCENE_STATE_MIGRATIONS`.
- Limits: `MAX_SCENE_STATE_BYTES` 32 KiB, `MAX_CHOICES` 128, `MAX_OVERLAY_LAYERS` 64.

### 3.3 Host surfaces (C3, `theorem.immersive-surfaces/1`)

The App declares _where_ it wants host UI. It never draws that UI. The host mounts its own thread,
composer, expand branch or inspector over the slot, and the App sees only status:

```ts
const outcome = await theorem.surfaces.declare({
  version: 1,
  slots: [
    { name: 'thread', kind: 'thread', bounds },
    { name: 'composer', kind: 'composer', bounds },
    {
      name: 'expand-here',
      kind: 'xanadu-branch',
      bounds,
      requires: ['xanadu.expand'],
    },
  ],
})
if (!outcome.ok) show(outcome.code) // a refusal below, or surface_unavailable

theorem.surfaces.onChange((state) => {
  // { epoch, slots: [{ name, status, reason? }] }
  for (const slot of state.slots)
    if (slot.status === 'refused') explain(slot.name, slot.reason)
})
void theorem.surfaces.update({ epoch, name: 'thread', bounds }) // follow scroll; stale epochs are refused
void theorem.surfaces.release({ epoch, name: 'thread' })
```

- `bounds` is `{ x, y, width, height, unit: 'px' }` in frame CSS pixels. The fixture's `boundsOf`
  clips them to the viewport.
- There are at most 16 slots, each named by `/^[a-z][a-z0-9-]{0,31}$/`, and each message is at most
  16 KiB.
- The refusal codes are `surface_not_granted`, `surface_kind_unsupported`,
  `surface_version_unsupported`, `surface_message_invalid` and `surface_epoch_stale`.
- These limits and codes are the host's (`src/lib/immersive/surfaces.ts`: `MAX_SURFACE_SLOTS`,
  `SLOT_NAME`, `MAX_SURFACE_MESSAGE_BYTES`, `SURFACE_REFUSALS`). `@theorem/immersive` deliberately
  does not serve that module, so an App writes the codes as strings.
- Each call answers `{ ok: true, result }` or `{ ok: false, code, message }`. `update` gives
  `updated` or `not-mounted`, and `release` gives `released` or `not-mounted`.
- When the host lends no surfaces at all (an App opened anywhere but a publication), every surfaces
  call answers `surface_unavailable`. The App must still work there.

**X-ray / inspect.** Declare a slot of kind `artifact-inspect`. The host mounts "About this
publication" there. The fixture also renders its own text inspector, as the accessible alternative to
a visual X-ray (`#inspect-panel`, a `<dl>`, toggled with `aria-expanded`).

**Editable part.** Put a FeatureScript part in the App's own HTML, as
`<script type="model/x-featurescript" data-part="flange">{ "script": "…", "parameters": [ … ] }</script>`,
grant `cad-part`, and declare `{ name, kind: 'cad-part', part: 'flange', bounds }`. The host solves
and draws it there, with handles for its length parameters, steppers for counts, its volume, area
and mass, and "Ask Theorem about it", which fills the composer and never sends. The slot's ground
is transparent: the App draws what the part stands on. The landing publication is the example.

**Expand.** `xanadu-branch` requires `xanadu.expand` in both `grants.operations` and the slot's
`requires`. The server still owns the operation:

- at `POST /api/xanadu/v1/expansions` (client: `src/lib/theorem/xanadu-expansion.ts`), it refuses
  a visitor principal with `xanadu_expansion_visitor_unsupported`, then resolves the owner from the
  session;
- then it checks for a completed idempotency receipt (C1, "replay before admission");
- only then does it run admission.

The App never sees a token or a tenant.

### 3.4 What the visitor did, and the ending (C5, `theorem.immersive-events/1`)

The host turns its own run and message read-backs into immersive events (`host-events.ts`). It hands
them to the frame in order. The App projects them into visitor work and picks an ending with a pure
table:

```ts
const endings = parseEndingTable({
  v: 1,
  default: 'quiet',
  rules: [
    { ending: 'branched', when: { atLeast: { branches: 1, settled: 1 } } },
    { ending: 'asked', when: { atLeast: { admitted: 1 } } },
  ],
})

let projector: ReturnType<typeof createVisitorWorkProjector> | null = null
theorem.immersive.onEvent((event) => {
  projector ??= createVisitorWorkProjector({ workspace: event.workspace })
  projector.apply(event) // dedupes, orders, holds gaps
  const work = projector.read()?.state ?? EMPTY_VISITOR_WORK
  const ending = endings.ok ? selectEnding(work, endings.table) : null // { ending, rule }
})
```

- `createEventProjector(options)` is the general form, with your own reducer and intent bindings.
  `createVisitorWorkProjector` is that projector with `reduceVisitorWork`.
- `workMetrics(work)` gives `{ branches, admitted, settled, runs, artifactChanges }`.
- Events are envelopes with opaque handles (`OPAQUE_HANDLE`). They are bounded at `MAX_EVENT_BYTES`
  (20 KiB), and `origin` is one of `user`, `agent` or `replay`.
- An ending is a _reading_ of work the server recorded. It is not proof of anything, and the App
  cannot grant one.

### 3.5 Ready

```ts
await theorem.readyForInteraction({ kind: 'app', stateRestored: true })
```

## 4. Running it locally

```sh
bun install
bun run dev                              # UI on http://localhost:3000 (vite)

# Unit, contract and fixture tests for this foundation
bun test src/lib/immersive src/components/immersive src/lib/blocks/immersive-library.test.ts \
  src/server/public-hosts.test.ts

# Staging, activating and the public read need the Theorem server started with
# THEOREM_IMMERSIVE_PUBLICATIONS_ENABLED=1 (without it every immersive path is a 404),
# and a signed-in session. The e2e scenarios keep one at
# $E2E_DATA_DIR/browser-state.json for the UI at $E2E_UI_PORT (default 3102).
node scripts/immersive/publish-reference.mjs \
  --slug reference --document-id doc_… --position 4 --digest sha256:… --dry-run
```

- `--dry-run` prints the manifest and the requests and sends nothing. The CSRF token appears in it
  as a placeholder. Drop the flag to stage and activate.
- Repeat `--slug` to publish the same manifest at a second address.
- `--scene-file`, `--surfaces`, `--operations`, `--fallback-file` and `--guided` set the matching
  manifest fields.
- Every write sends CSRF and an `Idempotency-Key`. Nothing secret is printed.

**Rollback** is `POST /api/publish/v1/immersive/:slug/rollback` `{expectedActive}`. It is a CAS back
to the pointer's `previous`. Repeating it is refused as a stale conflict
(`publish_activation_conflict`), so a rollback is never applied twice.
`publish_rollback_unavailable` means there is no previous revision. The owner view
(`GET /api/publish/v1/immersive/:slug`) shows the pointer and the staged revisions.

Rollback does not withdraw anything. Every revision the slug ever served stays readable at its
`/revisions/:revision` address, so visitors keep their pinned version. There is no takedown action
yet: a bad revision, once activated, stays public by that address until one exists.

**Export and import.** `publication-package.ts` writes a `theorem.immersive-package/1` package:

- the record goes at `PUBLICATION_RECORD_PATH`;
- the source goes at `PUBLICATION_SOURCE_PATH`.

Export refuses with `publish_dependency_mismatch` when the source bytes do not hash to
`sourceDigest`. Import gives back a portable manifest (no `artifact`), which is then staged against a
new App revision with `manifestForStaging`.

## 5. Pointing a host name at a publication (not done in this phase)

`THEOREM_PUBLIC_HOSTS` is an allowlist from exact host name to slug, read by
`src/server/public-hosts.ts`:

```sh
THEOREM_PUBLIC_HOSTS='{"join.theorem.rs":"join"}'
```

- With it set, a request whose `Host` is `join.theorem.rs` is rewritten to `/p/join`.
- The page carries `theorem:immersive-host` and `theorem:immersive-hostname` metas, so the client
  agrees with the server only for that exact host.
- An unset variable means no host routing. A malformed variable is refused, logged and also means no
  host routing: it fails closed.
- **The allowlist names a slug, not a tenant, and slugs are first come, first served across
  tenants.** Before any host names a slug, the intended tenant must already hold it (stage it first,
  then check the owner view). Otherwise whoever stages `join` first controls `join.theorem.rs`.
  Binding the allowlist to tenant and slug is a follow-up (PLAN.md).

Two more things are not in this phase:

- **No DNS change was made.** Pointing `join.theorem.rs` at the Worker is a separate, reviewed
  operation.
- The sign-up layer is not part of the publication. The publication ends at its own surfaces. Account
  creation, guest claim and checkout belong to the identity owner (Django-Theorem `theorem_control`).
  Guest work is owned by Django-Theorem `apps.guests`, and the UI server holds the guest cookie
  (C4). Both are off by default, and Rust does not yet run a guest's turn or copy a claimed
  workspace, so a publication cannot start guest work yet. There is no cross-domain cookie. See
  PLAN.md "GUEST".

## 6. What Phase B adds, and what it must not do

Phase B adds:

- the real landing App;
- the `join` slug;
- requests for any extra frame permission, one at a time;
- the live-model run on authorized test credentials (INT-01, INT-03);
- the guest path, once Rust runs a guest's turn and copies a claimed workspace (PLAN.md §GUEST).

Phase B must not:

- put authorization, tenant selection, durable work or billing decisions in authored JS or in a
  client-only adapter;
- relax the exact OIDC issuer check;
- set a broad-domain cookie;
- put a token in a URL.
