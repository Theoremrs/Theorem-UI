# CDF 1.2 and SSX 1.0: remaining scope

Spec: `docs/specs/design-spatial-xanadu-2026-12-10/`. Branch `gemini/semantic-preview-display-ac06-20261209` (PR #214).

Commit `befae662` corrected the code the first pass had already touched. Everything listed below was either never built or was built against the reference fixture and then removed or blocked. The list records the original scope. The dated acceptance notes below track subsequent probe work.

## Owners the work goes through

- Spaces: `src/lib/theorem/spaces.ts` (`useSpaceRecord`, `editSpace`, `upsertPlacement`) and `canvas-ops.ts` (`placeCardOp`, `moveCardOp`).
- Xanadu: `src/lib/theorem/xanadu.ts` (`placeChatBlock` accepts only `margin` and `discussion`, `startDiscussionFromSeeds`, `relocateTerminal`).
- Composer draft: `src/components/canvas/composer-state.ts`.
- `src/lib/spatial-xanadu/reference-studio-store.ts` and `src/stories/reference-cad-studio.tsx` are story fixtures. Never mount them in product routes and never read acceptance evidence from them.

## Spatial Surface and Xanadu

1. Owner contract for spatial placement. Add a spatial surface (or a Space placement kind) in Theorem's Xanadu/Space owners, then bring back chat "place in 3D" through it. The first pass's Alt+Enter path wrote fake seeds into the fixture, so it was removed.
2. 3D arrangement. `space-spatial-view.tsx` is read-only. Move and resize in 3D must write through `upsertPlacement`/`moveCardOp`, using the same revision fencing as the board.
3. Saved camera views and bookmarks need an owner record. `SpaceWorld` has no view field.
4. CAD domain: ports, transforms, source digest, domain revision and execution ids. No owner exists in Theorem-UI. This needs a backend or SDK decision before any UI work.
5. Terminal and draft continuity across 2D/3D and GPU loss, through the composer and terminal owners.
6. A second render backend (WebGPU) or a documented single-backend qualification. Today WebGL2 is the only one.
7. SSX10-A07 to A14: not started.

## Composable Design Framework

1. Wire typography and colour recipes into product surfaces. Then migrate the 16 pending rows in `src/lib/cdf/surface-ledger.ts`, and complete the 3 partial rows (settings-appearance, spaces-spatial-surface, command-menus-dialogs-popovers).
2. Notifications are owned by the Toasts and AnchoredToasts managers. Their profile propagation still needs mounted coverage.
3. Settings now supplies local profile context to its preview, including portaled Select menus. Other popup owners still need mounted coverage.
4. CDF12-A07 to A30: not started.

## Acceptance

### Spaces integration, 2026-12-20

Signed-in diagnostic runs on the disposable scripted stack with engine
`85ab59804b67` and the staged, lock-verified spatial package exercised these
bounded probes individually.

- CDF12-A05 preserved the unsent draft and selected input node. Assistant prose
  measured 20 px while the Settings gap changed from 12 to 8 and back to 12 px.
- CDF12-A06 measured four roles on each of shell, chat, notebook, review and
  graph. Each reported 16 px body text and a false → true → false transition
  from keyboard and agent commands on one owner. Alt+P uses the visible
  graph's projection. The note and uploaded review images belong to the test tenant.
- SSX10-A03 exercised two references to one stored OBJ model. The native asset
  ID and the bytes read from the server bind the source. Independent inline
  FeatureScript inputs are separate objects even with identical source.
  The two-canvas probe does not establish shared editing of inline parts.

Keep the full release gates. Repeat on the qualified pair and retain the
manifest's residual checks, including flow, reconnect and placement removal.
The disposable stack does not verify hosted persistence or old-client compatibility.

### SSX10-A03 placement and reconnect diagnostics, 2026-12-20

On UI base `c5f6d63a5e24` with this adapter change and spatial release
`2c5e4d0c3f0ba611b1395334f920f152`, the disposable signed-in Chrome
probe passed on engines `f86155cbe70d0` and `85ab59804b67` (1/1, `case-01`
in each run). The trace records A moving from `[0, 0]` to `[24, 16]`
at revision 3, and B removal at revision 3 with A still resolving the OBJ.
Run `node scripts/acceptance/run-cdf12-ssx10.mjs --only SSX10-A03 --skip-renders`
with the candidate server binary and free isolated ports. The default binary
(`95c0947e3ed0`) blocked at OBJ upload with HTTP 404 before canvas assertions.
The checker self-test passed 12/12. The tightened reconnect and drawn-camera
checks passed `case-01` on UI base `330c61d08b06` with engine
`85ab59804b67`. The cleared-camera remount served as the mounted negative
control for restoration.

The signed-in adapter moves A through native `patch` (`set_ui`) with a
revision fence and reads both canvases back. With A closed, Chrome must
report `ERR_INTERNET_DISCONNECTED` for the native patch POST whose body
requests A, and the SDK call must fail at fetch without an HTTP response.
The adapter reads A independently after restoring connectivity.

A fresh document with the same origin storage must naturally restore A's
local camera. The adapter compares the drawn view orientation and normalized
projection against the orbited frame and checks that orbit changed the
rendered orientation. A second remount after clearing local camera storage
must draw a different orientation. The adapter then reads and explicitly
applies the named nondefault server bookmark and checks the resulting frame.
This is a separate bookmark readback and application check.

The adapter removes B's input node (`remove_node`), verifies the node is
absent at the returned revision, and reads the same asset ID and server-served
OBJ bytes through A. The existing camera oracle and manifest are unchanged.
The capture precedes removal so it still shows the reopened view.

The event trace checks the browser CAD kernel log in each observed document.
`src/components/patch/patch-node.tsx` separates a drawable stored model from
an inline scripted part, and `src/lib/patch/part-run.ts` keeps its execution log
in the current document. Zero kernel runs for this OBJ provide a bounded
observation. A live execution session and independent durable execution
identity/count through reconnect and placement removal are still required.

The third view remains open. `src/components/canvas/spaces-workbench.tsx`
mounts the creative surface for `?patch=`. Its `?program=` route mounts
`src/components/program/saved-program.tsx`, a read-only legacy graph definition
viewer with no live shared model placement. The Xanadu placement contract in
`src/lib/theorem/xanadu.ts` takes an existing chat block and revision for a
margin or discussion, with no placement operation for a PatchCanvas model
reference in the conversation flow. A third patch or a new upload would leave
that cross-surface requirement unmeasured. Keep SSX10-A03 and AC12 open.
AC12 also needs copied pre-existing graph/object evidence and rollback readback.

### Settings profile follow-through

Explicitly selected profiles supply inherited defaults. Personal overrides remain
separate, and unselected presets retain compatibility defaults. Settings keeps
working previews out of the committed appearance and storage. Commit and import
publish only after the storage write succeeds. Reload reconstructs the custom
registry from the validated original imports in ancestry order.

The signed-in A05 adapter drives the actual Settings preview, reads root and
portal profile and geometry, tests cancel and reload, and checks a pinned import
after reload. The existing A05 continuity and A06 five-surface oracles and the
manifest residuals still apply. Full portal/component coverage, native parity
and AC12 release authorization remain open.

The disposable signed-in run on UI `06be75014ac1555b777f952a559687f1f267524c`,
engine `85ab59804b67`, and spatial release `2c5e4d0c3f0ba611b1395334f920f152`
passed one bounded case each for CDF12-A05 and CDF12-A06. In A05, the root
stayed comfortable at 12 px while the out-of-subtree Expressive Select used
compact spacing at 8 px. Settings section geometry followed the same 12 to
8 px change and the popup measured 252 px wide. Reload restored the committed
root, then a pinned imported child reloaded at compact density and 1.25 UI
scale with its receipt. The local diagnostic report and mounted evidence are
in `/tmp/spaces-cdf12-final.41vk5k`. Full criteria were unrun.

The follow-up candidate `ef879c20ae2b64a81baab35d9b740a2269e3ae40` passed the
bounded A05 and A06 probes on separate disposable signed-in runs. A05 verified
Touch and Comfortable sizing in both root/portal directions, Compact root
navigation at 1.75 rem versus Comfortable portal navigation at 2 rem, and
disabled Theme controls during preview. The first A06 attempt on that
candidate was blocked by a document-store `stale_write_base` error during
note seeding. The isolated rerun passed without fixture or assertion changes.
Reports are in `/tmp/spaces-cdf-follow-final.eYQI8l` and
`/tmp/spaces-cdf-follow-a06.YfS1vt`. The extended verifier retains the A09
source inventory and reports A30 blocked pending a full census.

The scoped-consumer follow-through binds the Select and menu popup roles to the
nearest profile's palette, material, motion, and authored corner treatment.
Built-in profiles retain their existing corner defaults. The signed-in
Settings witness observed import and Keep updating the committed root and
stored selection together. Preview and Cancel preserved that committed
identity while the other profile reached a portaled Select. In both
directions the popup kept its own palette and geometry. The glass squircle
measured a 5 px blur and an 8 px radius, and the flat capsule used a round
corner shape with capsule radius. Forced colors disabled backdrop filtering,
and the OS reduced-motion rule overrode the scoped transition.

The private evidence is in
`/Volumes/SSD Samsung/cdf-a05-owner.ht4PiX/mounted-consumer-fixed`.
The broader mixed-context diagnostic still has stale committed-root readings
and does not establish full A05 independence or full ancestry coverage.
The full surface census, native parity, and release approval remain open.

### Remaining work from the original inventory

- Move SSX10-A01 off the fixture studio onto `space-spatial-view.tsx`, with a seeded Space on the local signed-in stack (`scripts/e2e`). Add a real pointer click for the pick.
- Recordings for interaction probes, and owner-reviewed renders of the product 3D view on the local stack. The current spatial renders are of the fixture and are named `reference-studio-fixture-*.png`.
- Human review of the Settings appearance page and the 3D view.

### Live output selection isolation

Saved notebook output can use the existing artifact embed card on a legacy
Space. Output selection now uses the signed-in tenant and principal plus the
Space and placement IDs. The renderer exposes only an opaque, in-memory
participant scope in view references. Full notes and slices inherit placement
identity. Conversation and docked output use their own surface
and message scope. Reopening the same placement in the same document restores
its selection from the view store. The saved artifact and native kernel
references continue to name the shared source and producer.

The mounted React renderer regression selects one canvas view and checks that
the second canvas and conversation renderer remain unselected, then remounts
the first. The iframe runtime is stubbed at this test boundary.

The signed-in local run at UI b0d299a1 and backend 292bfaca3d mounted the
same notebook output in two saved Spaces and the conversation. Selection
stayed local, all three received Count 3, and the authorized session read
confirmed one execution with the same lease and comm. Canvas A reconnected
in the same page after the SSE socket was cut. Removing B left A connected,
and a fresh conversation reopened at Count 3. Evidence is in
`/Volumes/SSD Samsung/ssx10-ordered-flow.QJktO8`. That engine predates
callback correlation. The standalone browser suite exercises the new
envelopes with a real Python kernel and fixture HTTP/SSE middleware.
A signed-in run against the paired native callback contract and deployed
verification remain open. The original OBJ probe and AC12 copied-data
and rollback gates retain their separate evidence and requirements.

### Live output attachment and reconnect

A live AnyWidget subscribes to native notebook events before reading the
authorized session snapshot. The client checks the notebook, session,
lease and comm, verifies retained buffers through the artifact store,
and withholds writes until attachment completes. Pinned and local AFM
views retain their published state.

SSE and the authorized snapshot are the state authorities. The client
retries an overlapping state read within a bounded window and establishes
its initial callback cursor only once that read is stable or a verified
terminal snapshot is ready to drain. HTTP mutation responses cannot roll
back newer streamed state. Identical state updates remain eligible for
delivery.

On servers that advertise a callback cursor, HTTP and SSE custom callback
copies share a per-comm sequence. The client normally delivers callbacks
through SSE and can recover an acknowledged copy after a stream cut once
the authorized snapshot confirms its cursor. Sequence preserves distinct
callbacks with identical content and buffers. Closure drains through the
terminal cursor before committing closed status. The protocol has no
general replay of ephemeral callbacks. The client reports unrecoverable
gaps and preserves authority fencing on disposal and lease loss. Older
servers continue to use SSE-only callback delivery.

A typed notebook callback refusal rejects the write and reports it on the
owning view, independently of comm lifecycle. An open comm stays available.
A closing comm drains the ordered callbacks before closure, and the view
keeps the refusal visible alongside closed status. Terminal refusals that
carry the sequenced HTTP batch support the same authorized snapshot
recovery as successful writes. Older refusals carry no recovery payload.
The UI does not display the kernel's exception detail.
