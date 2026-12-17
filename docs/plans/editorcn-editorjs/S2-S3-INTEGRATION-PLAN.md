# SPEC-THEOREM-EDITORCN-EDITORJS-1.0 — S2/S3 integration plan (pre-handoff)

**Date:** 2026-12-14 · **Status:** plan only. No baseline-dependent code is written until
the nteract owner's verified paired source bundle and consumer contract arrive.
**S1 commit:** `7f90645295822bb64542d5fdedd6c2d1ad71a661` on local branch
`claude/editorcn-editorjs-s1` (Theorem-UI). It has not been pushed and has no PR.

## 0. Baseline and gate

| Item | Value | Where |
|---|---|---|
| Backend pair head | `f7c7dd1247352c3c067be1a1c266267a45748803`, `t3/nteract-consolidation-continuation`, contains `925357fd6e13d16e7c1bf4d07594e8777ac3f54b` | OVH shared Theorem repo only |
| Frontend pair head | `f99777fee3e797648bdcc25c5b42998c5044a34a`, `nteract/continuation-ui-f40a1c83`, contains `06e38aa54188a92b62a7798c0a1440158d29a536` | OVH only |
| Parents on this Mini | backend `4bc571651` (Slice 2a `PageDoc` substrate), frontend `f40a1c83` (Slice 2b output frame) | local |
| Handoff owner | nteract owner on OVH: paired verified source bundle plus consumer contract | pending |
| Not on this Mini | Any frontend Automerge code. `f40a1c83` has no `@automerge/*` dependency and still binds Editor.js through `packages/loro-editorjs` | verified with `git grep` |

**Gate.** S2/S3 code starts only when the handoff arrives and passes these checks:

1. The bundle's SHAs match the two heads above.
2. The bundle's checksums verify.
3. The paired owner's targeted tests pass, run where they were built (OVH).

Nothing is implemented against the Loro binding or the Mini parents in the meantime.

**Fixed constraints from coordination:**

- Cutover stays off.
- No Loro retirement.
- Unknown-block and cross-block-comment policies stay unresolved. They are not chosen here.
- Automerge at 1k blocks is **not accepted**: 203 ms open, 660 ms merge, 339 MiB against Loro's 176 MiB, and quadratic creation. This plan does not relax that.
- No new CRDT and no new owner. Delta owns the integrated backend and release.
- The Mini has about 5 GiB free, so no builds or large installs here.

## 1. What the parent pair is known to provide (from `4bc571651`, to re-verify at handoff)

`theorem-doc-session::page::PageDoc` (format `theorem.page` v1, automerge 0.12.0):

- **Reads:** `block(id) -> BlockView{id, kind, parent, order_key, trashed, text, attrs, unknown_payload, legacy_tree_id}`, `outline() -> {ordered, unreachable}`.
- **Cursors:** `text_cursor(id, offset)` and `cursor_offset(id, cursor)` (UTF-8 bytes).
- **Writes:**
  - `create_block(NewBlock, parent, Placement)`
  - `move_block(id, parent, Placement::{First, Last, Before(id), After(id)})`, which writes only `parentId`/`orderKey`
  - `trash_block` / `restore_block`
  - `edit_text(id, start, delete, insert)`
  - `set_attr`
- **Sync:** `save`, `save_since(heads)`, `heads`, `merge`, and `admit(bytes, registry) -> AdmissionReport | AdmissionError::{ForeignHistory, BlockRemoved, BlockReplaced, OwnerAuthoredField, UndeclaredField, UnregisteredKind, UndeclaredMark, ImmutableBlockKey, MalformedValue, …}`.
- **Kinds, field classes and marks:** `theorem-block-registry` only.
- **Legacy:** `resolve_legacy_alias(tree_id)`. `theorem-doc-store::migration::preview_legacy_note` exists.

The nteract spec (v1.4 §3.3 and §5) assigns the rest of Slice 2a to the paired heads:

- `@theorem/automerge-editorjs` on JS `@automerge/automerge` `3.5.0-nteract.1`
- doc-store `crdt_format` on the active head
- `/api/documents/v2/*` admission and sync
- undo by origin
- conversion with dry-run preview, `legacyAliases` and rollback by CAS head flip

The consumer contract must confirm each of these. None is assumed below.

## 2. Contract questions for the nteract owner (blocking)

1. **Session API.** What is the exported JS session type? I need:
   - its change subscription (patch granularity and origin tag);
   - its block-op names for create, move with `Placement`, trash/restore, text edit, mark/unmark, kind change, split/join and attr set;
   - its undo/redo by local origin, and how a gesture becomes one transaction group.
2. **Offsets.** Which unit does the JS session use for text offsets and cursors: UTF-16 (the Automerge JS default) or UTF-8 (the Rust `PageDoc`)? `editorjs-cn/controller` converts either way. The contract has to name one.
3. **Selection anchors.** Is the anchor tuple `(logicalBlockId, textObjectId, automergeCursor)`? What does a cursor resolve to once its block is trashed or unreachable?
4. **Revision identity.** Is the page revision the Automerge heads? How does a client tell its own pending change from an admitted one (ack shape, outbox)?
5. **DocumentProduct routes.** Which authenticated routes cover open, sync, admit and events? I also need the preview, convert and rollback route shapes, and who may call them.
6. **Shared SDK.** Which package and entry point is the "shared SDK"? Which of its calls may a UI controller make, and which are agent-only?
7. **Reference paths.** What is the stable object/block reference format (ResourceLocation from `theorem-surface-contracts/resource_api.rs`, or something new)? How are live references told apart from pinned ones?
8. **Registry projection to JS.** How does the UI read kinds, field classes, inline marks and conversions? Generated JSON, an SDK call, or something else?
9. **Unknown blocks.** What is the read-only rendering contract for unknown blocks while the policy is unresolved?

### Owner answers (2026-12-15, from source at UI `461d0a17`, not yet fetched here)

| Q | Answer | Consequence for S2/S3 |
|---|---|---|
| 1 | `PageSession` has `createBlock`, `moveBlock`, `insertText`, `deleteText`, `setMark`, `trashBlock`, `undo`. `restoreBlock` exists only as a draft helper. There is no kind change, attribute set after creation, redo, split or join. | Block-type menu, heading level, Redo and Restore stay hidden. The operations were requested from the owner (see below), not written around. |
| 2 | UTF-16 code units in JS. Rust uses UTF-8 bytes. | Targets stay `unit: 'utf16'`. No conversion is needed on the JS path. |
| 3 | Anchors use `A.getCursor`/`A.getCursorPosition` on `session.doc`. `pageCursor` is a heads token and must not be used for selection. | Revision = `pageCursor`. Anchors = `getCursor`. `getCursor` cost is unmeasured. |
| 4 | Authority is the Rust registry. On the client, only `paragraph` and `heading` are editable (`tools.ts` `toolFor`). Every other kind is `pageUnknown`: read-only, bytes kept. Mark keys are mirrored in `html.ts`. There is no registry route. | Actions are derived from one exported capability object (requested) rather than a new list. Unknown blocks get no mutating actions. |
| 5 | Stable reference = logical block id (plus `resolve_legacy_alias`). Pinned = id + heads. Live = id. No Xanadu owner reads these yet. | Reference contributions wait for the Xanadu owner. |
| 6 | Moving the composer draft onto `PageSession` is outside the nteract slice. | S2 needs Travis's decision on the composer draft owner. |

The next owner change is projection-first rendering with deferred hydration. Edits are refused
until hydration completes and the revision matches. The controller shows that state as
disabled with a reason.

**Requested from the owner on 2026-12-15:**
1. `changeKind` and attribute set.
2. Redo by origin.
3. `restoreBlock`, or confirmation that undo covers it.
4. How split and join currently reach the writer.
5. One capability export.
6. Hydration, revision and pending state with a subscription.
7. An origin-tagged change subscription.
8. A `getCursor` cost estimate.

### Follow-up handoff: deferred hydration (owner prototype, not yet fetched here)

**Refs:**
- UI `handoff/nteract-pages-ui-bc795fda` = `bc795fdaeb49…` (on top of `461d0a17`).
- Backend `handoff/nteract-pages-backend-c7edc256` = `c7edc256477b…` (on top of `bc2caa617`; docs only).
- Fetch order: the original bundles first, then these. Checksums are in `SHA256SUMS.followup`.

**Interface** (`@theorem/automerge-editorjs` `projection.ts`):
- `projectPage(doc) -> PageProjection` carries a hex head `cursor`.
- `editorBlocks(projection)` gives the data for a read-only paint.
- `DeferredPage`:
  - `session` is refused with `page_hydrating` until hydration completes.
  - `receiveRemote` holds remote bytes until then.
  - `hydrate()` returns `same`, `ahead` or `behind`, plus a projection to re-render from.
  - `attach(renderedCursor)` returns the `PageSession` only if the editor shows the current revision. Otherwise it refuses with `projection_stale`.

**How it maps onto the controller's owner status:**

| Owner state | Controller sees |
|---|---|
| Before hydration | phase `hydrating`; revision = projection `cursor` |
| After `hydrate()` = `same` and `attach(cursor)` succeeds | phase `ready` |
| `ahead` or `behind` | Re-render from the returned projection, then `attach` with its cursor. Phase stays `hydrating` until `attach` succeeds. |
| `projection_stale` or `page_hydrating` | Passed through as refusal `code`s |

**Rules and figures:**
- **Binding rule:** never mount the writing binding over a DOM painted from another revision. The adapter attaches only with the cursor it actually rendered.
- **1k blocks:** paint 23 ms. Hydration is still 233–240 ms on the main thread, with edits refused throughout.
- **Travis's decisions, unchanged:** where projections are kept, and whether hydration moves to a worker.

### Owner answers to the eight interface requests (UI `41dcf8ed`, backend `0bf300939`; not yet fetched here)

**Refs:**
- Bundles: `theorem-ui-nteract-pages-41dcf8ed.followup.bundle` (ref `handoff/nteract-pages-ui-41dcf8ed`, prerequisite `bc795fda`) and `theorem-nteract-pages-0bf30093.followup.bundle` (prerequisite `c7edc2564`).
- Fetch order: originals, then `bc795fda`/`c7edc256`, then these.

| Controller need | Owner seam | Adapter mapping |
|---|---|---|
| `block:<variant>` | `session.changeKind(id, kind, capabilities, attrs)`. One undo group. Refusals: `kind_unregistered`, `conversion_not_allowed`, `field_not_editable`, `field_required`, `field_type`. | heading-2/3 pass `{level}`. A refusal comes back as `refused` with the owner's `code`. |
| Heading level and other attributes | `session.setAttrs(id, attrs, capabilities)`, where `null` deletes a field | Level-only variant changes use `setAttrs`. |
| `history:redo` | `session.redo()` and `canRedo`. A new edit clears redo. Origin is reported as `'redo'`. | `HistoryState.canRedo` comes from `canRedo`. |
| Restore after another origin's trash | `session.restoreBlock(id)` (undoable) | A future `block:restore` contribution. A person's own trash is restored by undo. |
| Split and join | Go through the writer (deleteText + createBlock, insertText + trashBlock). Each is one undo step. The 400 ms `block-removed` race is fixed by a flush. | Not a controller action. OD-NC-03 stays open: moved text is new characters, so comment anchors don't follow it. |
| `BlockCapabilityPolicy` | `pageCapabilities(registration)` gives, per kind, `{editable, marks, conversions[{to, keepsMarks, toEditable}], fields}`. Registration comes from `GET /api/documents/v2/blocks` (fixture `packages/document-engine/fixtures/blocks-registration.json`; already read by `document-engine/src/registry.ts`). | Policy is built from `kinds.get(tool)`. `convertsTo` = conversions whose `toEditable` is set. The same capabilities object is passed to `changeKind`/`setAttrs`. |
| `OwnerStatusSource` | `DeferredPage.subscribe` gives `{phase: 'projected'|'hydrated', revision, refusal}`. `pendingLocal` comes from the sync adapter's outbox. | `projected` maps to `hydrating` and `hydrated` maps to `ready`, once `attach` has succeeded. |
| `lastChange` | `session.onChange` gives `{origin: 'local'|'remote'|'undo'|'redo', blocks, structure}` | Mapped to `local`, `remote`, `history`, `history`. |
| Selection-anchor cost | `getCursor` p50 is about 45–49 µs and p95 is 81–104 µs at 1k blocks | One or two anchors per selection change is fine. |

**Owner's confirmed mapping onto `ccf16967`** (same source; no owner change needed):

- **Phases.**
  - `loading` is the adapter's own phase, before the projection arrives.
  - `failed` means `hydrate()` threw.
  - `read-only` comes from the SDK's `documents.conversion(...).legacyReadOnly`, not from the page.
- **Revision** is the hex of `encodeHeads(heads)`, the same value as `projection.cursor`.
- **Capabilities** are keyed by page *kind*, and the policy is looked up by **block id**: `blockView(session.doc, id).kind`, then `capabilities.kinds.get(kind)`.
  - The owner corrected an earlier statement: there is no tool→kind mapping. `toolFor` is lossy, drawing every kind as `paragraph`, `header` or `pageUnknown`.
  - `marks` is already filtered to `MARK_KEYS`, now exported from `html.ts`.
  - Unknown kinds get `movable: false` as well as `editable: false`.
  - The reason text is ours.
- **Changes.** `onChange` adds `structure: boolean` (order, parent or trash changed).
- **Moves.** `moveBlock(id, parent, {at: 'before'|'after', block} | {at: 'first'|'last'})`. The session refuses a missing parent and moves that would create a cycle.
- **Codes passed through verbatim.**
  - Client: `page_hydrating`, `projection_stale`, and the `PageEditError` codes.
  - Server: `page_admission[<code>]` and `revision_conflict`. The CAS retry is the owner's; the controller reports `conflict`.

**AC-15 paste risk: reduced, still open.**

The owner estimated that a 1,000-character paste would cost about 50 ms on insert and about 100 ms on undo, extrapolated from one cursor per code unit. Their follow-up 3 (UI `1096ff12`, prerequisite `41dcf8ed`; backend `a13c1d4fd`) changes the approach:
- Runs over 32 units keep no per-unit cursors.
- Undo and redo address a run by index when `A.diffPath` shows nobody else touched it. They fall back to cursors otherwise.

Session-level medians on an open 1k-block page:

| Case | Insert | Undo | Redo |
|---|---|---|---|
| 1k paste | 51 → 3 ms | ~200 → 28–30 ms | 51 → 3 ms |
| 10k paste | ~500 → 12 ms | ~1.9 s → 260–266 ms | ~490 → 17 ms |

- The rest of the 10k undo is Automerge's own delete, about 330 ms on its own.
- Undoing 300 typing steps takes 313–321 ms.
- The tests also found and fixed an emoji (non-BMP) over-delete on the cursor path.

**Not yet measured:** a real paste through Chromium and Editor.js, including reading the DOM and redrawing. AC-15 stays open until that runs. A 10k-character undo of about a quarter second is recorded as a known cost, not accepted.

Fetch order is now: the originals, then follow-ups `bc795fda`/`c7edc256`, `41dcf8ed`/`0bf300939`, `1096ff12`/`a13c1d4fd`.

## 3. Controller mapping (S1 contract to the paired owner)

The Theorem adapter is a second implementation of `EditorController`, provisionally named
`AutomergePageController`. It lives in Theorem-UI next to the binding's consumer, **not**
in `editorjs-cn`, whose boundary check forbids Theorem and CRDT imports. It wraps the
existing session. It holds no document state of its own, and it creates no CRDT instance
per toolbar or menu (EC-TR-11).

| `EditorController` | Owner seam | Rule |
|---|---|---|
| `getState`, `subscribe(keys)` | Session change events plus the Editor.js DOM selection | Publish changed keys only. `revision` is the owner's heads token, not a local counter. |
| `captureSelection` | Anchor tuple from Q3; offsets converted per Q2 | Never anchors to an index or a DOM node. Grapheme boundaries are checked first (`coordinates.ts`). |
| `resolveSelection(target)` | Cursor resolution against current heads | Trashed, unreachable or foreign block → `conflict`/`refused` with the owner's reason. Never retargets to nearby text. |
| `describeActions` | Registry (Q8) ∩ surface profile ∩ target ∩ authorization | Replaces S1's `DEFAULT_MARKS`/`variantsFromTools`. Kind changes come only from registry conversions. Kinds or marks the registry doesn't declare are omitted. Unknown blocks get no mutating actions. |
| `execute('mark:*' / 'link:*')` | Session mark/unmark, per Q1 | Returns `pending` until admitted, then `accepted` with the read-back selection. Owner refusal → `refused` carrying the `AdmissionError` name. |
| `execute('block:<kind>')` | Session kind change, with the registry's preservation rules | Identity is kept. `replacedBlocks` is used only if the owner actually replaces the block. |
| `execute('move:up/down/to')` | `move_block` with `Placement::Before/After(sibling id)` | Placement is computed from the outline at capture time. Cycles show up as `outline.unreachable` and are not repaired in UI. |
| `execute('insert:<kind>')` | `create_block(NewBlock, parent, Placement)` | Object/artifact blocks are created through their owner, not by copying data. |
| `execute('block:remove')` | `trash_block` (parked, restorable) | No hard delete: admission refuses `BlockRemoved`. |
| `execute('history:*')` | Session undo/redo by local origin | Offered only if the session exports it. Otherwise the Page profile's history group stays off, and the profile is gated per spec §3.3. |
| contributions (reference, context, cite) | Reference owner (Q7) and conversation context path | Each one is offered only when an authorized owner call backs it. |

**Agent edits** go through the owner's semantic route (DocumentProduct / SDK, Q5–Q6),
never through this controller or the DOM.

### Generic consumer contract in `editorjs-cn` (done 2026-12-15, no paired source needed)

- **`OwnerStatusSource`** (`src/controller/owner.ts`).
  - It reports the phase (`loading`, `hydrating`, `ready`, `read-only`, `failed`), the reason, the owner revision token and the pending count, and subscribes to changes tagged with origin and blocks.
  - In any phase but `ready`, every edit is disabled with the owner's reason. `execute` refuses with `code: 'owner:<phase>'`.
  - The owner revision replaces the local counter for targets and stale checks.
  - `EditorState` gains `readOnlyReason` and `lastChange`.
  - This is the seam the projection-first hydration plugs into. The Theorem adapter only has to report `hydrated` and `pageCursor` through it.
- **`BlockCapabilityPolicy`** gives, per block, whether it is editable, its mark names, the kinds it may become (`convertsTo`) and whether it is movable. It only ever disables.
  - `pageUnknown` maps to `editable: false`.
  - The marks come from the owner's capability export once that exists.
- **`move:to`** takes exactly one of `index`, `before: blockId` or `after: blockId`. This maps directly onto `Placement::Before/After`.
- **Refusals and conflicts** carry the owner's `code` verbatim (for example `revision_conflict` or an admission error name).
- **Unchanged:** offsets stay UTF-16, which matches the owner's JS unit.
- **Evidence:** `test/owner.test.ts` (11 tests). Six code mutations were each caught. Package: 44 pass, `tsc` clean, boundary ok.

## 4. S2: production composer

**Inventory at the Mini parent (`f40a1c83`):**

- `ComposerEditor` (`src/components/chat/composer-editor.tsx:719`) defaults to Milkdown/Crepe with Crepe's toolbar.
- The opt-in `engine` profile (`composer-engine.tsx:736`) is Editor.js over a Loro draft, with `installComposerSelection` (`composer-selection.ts:128`).
- The `/` menu is in `composer-tools.tsx:299` and the `@` menu in `composer-mentions.tsx:379`.

The composer's state at `06e38aa5` is unknown. If the pair still drafts on Loro, S2 stops
at the controls, because that is a Q1 matter for the owner.

**Plan:**

1. Mount `Editorcn` with the composer profile on the paired draft owner. The profile has bubble only, with bold, italic, strike, code and link (spec §5).
2. Use `InsertMenu` for `/` only if it can read the existing grammar list. `@` stays on the existing mention owner.
3. Keep exactly one Assistant UI submission path. Markdown shortcuts, dictation, attachments and code blocks stay untouched.
4. Remove the Crepe toolbar and `installComposerSelection` only after AC-04/05/06/08 parity on the mounted product, with the request captured.

## 5. S3: Pages, Notes, objects, Xanadu

1. **Pages and Notes.** `NoteEngineEditor` (`notes/engine/note-engine-editor.tsx:121`) moves to the paired session. Use the full Page profile: block handle, keyboard and pointer moves, bubble, link, block-type and insert menus.
2. **Two-peer proof (AC-09).** Use two mounted clients through the paired routes, not the in-process `fork_peer`.
3. **Object bodies.** Same profile, with registry object tools and owner contributions. References stay typed (Q7). Removing a placement removes the placement only. Copy creates a new placement with lineage; move keeps identity.
4. **Xanadu.** `src/lib/theorem/xanadu.ts` and `src/components/notes/engine/projection.ts` are the consumers to map at the handoff. Live and pinned references stay distinct. Cross-block comments are not claimed.
5. **Legacy `loro/2` documents.**
   - Open read-only, with no mutating affordances.
   - Preview, convert and rollback appear only as owner-backed authenticated actions (Q5). No conversion runs on the client.
   - With cutover off, these actions are hidden unless the owner enables them.

## 6. Known risks that block acceptance (not workarounds)

- **Perf.** The 1k-block regression above blocks accepting the Page profile on large pages. AC-15 measures against the exact pair and reports; it does not set its own thresholds.
- **Missing ops.** If the pair still lacks mark, kind change, split/join or origin undo, the matching actions stay off. That gap gets reported to the owner and is not worked around.
- **Disk.** The Mini has about 5 GiB free. Builds and browser runs for AC-04..16 happen on OVH or wherever the owner designates, not here.

## 7. Adapter-boundary evidence and resume point (2026-12-15)

**Bundles.** None of the eight bundles is on this Mac: the originals plus follow-ups `bc795fda`/`c7edc256`, `41dcf8ed`/`0bf300939` and `1096ff12`/`a13c1d4fd`.
- No `refs/heads/handoff/*` exists in Theorem or Theorem-UI.
- None of the pair or follow-up commits resolve.
- The only download attempt (`scratchpad/handoff-dl/bundles.tar`) is empty.
- SSH and Tailscale were left alone, as instructed.

**Done without the bundles** (`editorjs-cn`, generic, fixtures only):
- `BlockCapability.kind`: the owner's kind for a block decides its variant, so two kinds sharing one renderer stay distinct. Rendered data only picks among variants of that kind.
- Fail-closed capabilities. A block missing from the editor, a policy that throws, and an unregistered kind (`lockedBlock`) all lose text, mark, kind, move and remove actions.

**Which tests prove what:**

| Behaviour | Test | Kind |
|---|---|---|
| Block id → kind with a shared renderer; per-kind marks and conversions | `owner.test.ts` › adapter boundary › "the block id, not the shared renderer…" | Fixture |
| Missing block, throwing policy and unregistered kind fail closed; text untouched | › "…fails closed" | Fixture |
| Edits refused before hydration, with the owner's reason and code | › owner status › "a hydrating owner…" and "undo is refused, not queued…" | Fixture |
| Stale revision: unchanged text resolves, changed text is a conflict | › owner status › "a target captured before the owner's revision moved…" | Fixture |
| Undo goes to the owner exactly once; the controller keeps no stack and never rewrites a peer's block | › "undo goes to the owner once…" | Fixture: proves the controller side only |
| Placement before/after; refusals for ambiguous or missing placements | › placement-relative moves | Fixture |
| **Real** kind lookup, `pageCapabilities` from the registration, and `changeKind`/`setAttrs` refusal codes | `src/lib/pages/editorcn-owner.test.ts` (adapter branch) › block id → the page kind; kind and attribute writes | Real owner (§9) |
| **Real** peer-preserving undo/redo by origin, after a remote merge | › undo and redo by origin, through the controller | Real owner (§9) |
| `DeferredPage` `projected`→`hydrated`, `attach` refusing `projection_stale`, and re-rendering on `ahead`/`behind` | › deferred hydration | Real owner (§9) |
| Server codes `page_admission[...]` and `revision_conflict` | Not written | **Needs the routes** (a running server; not on this Mac) |
| AC-15 paste through Chromium and Editor.js | OVH owner | Open |

**Results:**
- Package: 48 pass, `tsc` clean, boundary ok. `owner.test.ts` has 15 tests.
- Mutation checks. Each of these made at least one test fail:
  - kind ignored;
  - a throwing policy failing open;
  - the menu reading the rendered variant;
  - `movable` ignored;
  - the six earlier mutations from `ccf16967`.

**Resume point.** Once the eight bundles are on this Mac:
1. Check them against `SHA256SUMS` and `SHA256SUMS.followup`.
2. Run `git bundle verify` in order: originals, then `bc795fda`/`c7edc256`, `41dcf8ed`/`0bf300939`, `1096ff12`/`a13c1d4fd`.
3. Fetch into `refs/heads/handoff/*` only.
4. Create a new worktree at the UI ref for `ea971f4d`, the latest (see §8; check its exact ref name in `FOLLOWUP.md`). Fetch follow-up pair 4 (`ea971f4d`/`0c419631`) after pair 3.
5. Write `AutomergePageController`, or an `OwnerStatusSource` plus `BlockCapabilityPolicy` adapter, over `DeferredPage`/`PageSession`.
6. Turn the four "needs the bundles" rows above into tests against the real session.

Nothing else independent remains in this lane.

**Next decision (Travis):** authorize the bundle transfer. The composer draft owner stays as it is and Loro stays, per the 2026-12-15 morning instruction.

## 8. AC-15 harness measurement (OVH, 2026-12-15) and the flush decision

The owner ran an isolated Chromium + Editor.js harness. It is **not** product E2E: there is no server, sync adapter or composer, and the peer is an in-tab `importRemote`.

**Regression found and fixed:**
- In `1096ff12`, an undo after a same-block peer edit inside a 10k paste took about 40 s.
- Fixed in Theorem-UI `ea971f4d`, which carries long runs through `A.diffPath` patches. It now takes 248 ms at session level.

**Chromium medians on a warmed 1k-block page:**

| Action | Measured | Time |
|---|---|---|
| Paste | key → paint | 28–47 ms |
| Paste | key → page | about 420–440 ms; the 400 ms is Editor.js's own `onChange` batch |
| Undo | key → paint | 139–162 ms (1k); 324–490 ms (10k) |
| Redo | key → paint | 111–149 ms |

**New bundles:** follow-up pair 4 is `theorem-ui-nteract-pages-ea971f4d` / `theorem-nteract-pages-0c419631`. Bundles to fetch are now the originals plus four follow-up pairs. The resume ref becomes `ea971f4d`, not `1096ff12`.

**Decision left to this lane: the flush.**
- Undo and redo each start with a 90–100 ms floor, because the binding's `flush(true)` parses every block.
- Recommendation: an incremental flush that parses only blocks marked dirty since the last flush (Editor.js block-changed events), with a full flush kept as the fallback when that dirty tracking is uncertain.
- It belongs in the binding (owner code), so it is proposed to the owner and measured against this harness, not patched from here.

**Travis's direction (2026-12-15): reread and serialize as little as possible.** This repo has had repeated serialization problems, so the flush floor is treated as a design rule, not just a tuning item:
- No path should parse or serialize every block when it knows which blocks changed. That covers undo, redo, paste, peer patches and save.
- A full reread is the exception. It is used only when dirty tracking is unknown, and the binding should count how often that happens so it can be watched.
- Don't serialize a block to compare it when an event or a patch already says what changed.
- The adapter in this lane follows the same rule. It reads kind and capability per block id (`blockView(doc, id)`), never by projecting the whole page, and it doesn't snapshot the document to compute revisions or targets.
- The proposal goes to the owner now rather than after integration, with the harness numbers as the before measurement.

**Incremental flush, done by the owner (Theorem-UI `4cd1d46b` on `ea971f4d`, local on OVH, not yet bundled):**
- A MutationObserver on the redactor marks the blocks whose DOM changed, plus a structure flag when blocks are added, removed or moved. Undo, redo and save parse only those blocks.
- The full parse remains only as a fallback, for a DOM change outside any `.ce-block[data-id]`. `binding.flushStats()` reports `{incremental, full}`.
- Drawing an undo or a peer change reads block order once instead of once per block. Caret text is parsed only for the block that holds the caret.
- 8/8 binding tests pass, 3 of them new, and each new path was checked by disabling it.
- Harness results, same page and cases as the baseline, 2 runs:

| Action | Before | After |
|---|---|---|
| Undo, 1k | 139–162 ms | 77–101 ms |
| Undo, 10k | 324–490 ms | 252–477 ms (mostly Automerge's own delete, 222–435 ms) |
| Redo | 111–149 ms | 43–82 ms |
| Paste | 28–47 ms | 27–48 ms |

  0 of 54 flushes fell back to a full parse in each run. Evidence: `evidence/tr-nc-015/paste-browser-incremental/` under the OVH handoff folder.
- Bundled as follow-up pair 5 and verified on OVH: UI `theorem-ui-nteract-pages-4cd1d46b.followup.bundle` (ref `handoff/nteract-pages-ui-4cd1d46b`, requires `ea971f4d`), backend `theorem-nteract-pages-5bee0aae.followup.bundle` (ref `handoff/nteract-pages-backend-5bee0aae`, requires `0c4196319`; about 4 MB because it carries the runtime merge). Fetch pair 5 after pair 4. The resume ref is `4cd1d46b`. The remaining 10k undo cost is Automerge's delete itself and is out of this lane's scope.

**AC-15 stays open** until a product E2E run (server, sync, composer) on matched hardware.

## 9. Bundles received and the adapter over the real owner (2026-12-15)

**Transfer.** All twelve bundles copied from OVH after Travis approved the Tailscale check.
- Every file matched `SHA256SUMS` and `SHA256SUMS.followup`, and `git bundle verify` passed for each.
- Fetched in order (originals, then follow-up pairs 1–5) into `refs/heads/handoff/*` only. `fetch.prune` is on in both repos, so each fetch pruned the previous handoff refs. The commits all survived as ancestors, and the documented ref names were restored from the exact SHAs in `HANDOFF.md`/`FOLLOWUP.md`.
- Heads: Theorem-UI `handoff/nteract-pages-ui-4cd1d46b`, Theorem `handoff/nteract-pages-backend-5bee0aae`. No checkout, branch or remote of either repo was changed otherwise.

**Fixture.** Worktree `.claude/worktrees/editorcn-adapter`, branch `claude/editorcn-adapter` at `4cd1d46b`.
- `packages/editorjs-cn` and these plans were copied in from the S1 branch at `0dd3ac4f` (copied, not merged, so `main`'s commits after `f40a1c83` stay out).
- Dependencies: only `@automerge/automerge` 3.5.0-nteract.1 (the pinned release tgz), Editor.js 2.31.7, happy-dom's registrator, `@types/bun` and TypeScript, in a scratch folder linked as `node_modules` (97 MB). No app-wide install, no Rust build.
- The owner's own package passes here: 50/50.

**Adapter.** `src/lib/pages/editorcn-owner.ts`, `pageOwner({ page, capabilities, readOnly? })`.
- Gives the controller an `OwnerStatusSource`, a `BlockCapabilityPolicy` and a `HistoryProvider`, plus `attach`, `bind`, `changeKind` and `setAttrs`. It holds no document state.
- Phase is `hydrating` until `attach(renderedCursor)` succeeds, even after hydration, because the editor may still show the projection. `projection_stale` and `page_hydrating` are the page's own errors. `ready` after attach; `read-only` when the caller says so.
- The revision is the page's cursor, cached from `DeferredPage.subscribe` rather than recomputed on reads.
- Capabilities read the block record's `kind` and `trashedAt` only. No `blockView` text copy, no projection. Before hydration, kinds come from one map built once from the projection.
- Fails closed for a missing block, a trashed block, an unregistered kind, a kind this binding has no tool for, and a DOM showing another kind than the page (a redraw pending).
- `convertsTo` lists only conversions the registration declares and this binding can edit. With the real registration a paragraph can become only a heading.
- Undo and redo flush the binding, then call the session. `PageEditError` codes pass through verbatim, with reason `invalid-argument` for field codes and `not-applicable` otherwise.
- Root `tsconfig.json` gains the `editorjs-cn/controller` path and excludes the package (it is checked on its own).

**Evidence.**
- 15 tests in `src/lib/pages/editorcn-owner.test.ts`, run with the owner's DOM preload: 15 pass, 77 expects. `tsc --noEmit` under the root config (with `types: [bun]`) is clean, owner sources included.
- Ten adapter mutations, each caught by at least one test: kind from the tool; ready before attach; undo without flush; owner code dropped; trashed ignored; renderer mismatch ignored; undo reported as local; stale attach swallowed; all conversions offered; read-only ignored.

**Owner bug found and fixed by the owner.** A peer edit to a block during Editor.js's 400 ms window before it reports the person's typing was drawn over that typing, losing it from the DOM and the page.
- Reproduced on `ea971f4d` and `4cd1d46b`, so it predated the incremental flush.
- Fixed in follow-up pair 6, UI `42c4fa9c` (ref `handoff/nteract-pages-ui-42c4fa9c`, on `4cd1d46b`). `PageSession.onBeforeRemote` runs before remote bytes are applied, and the binding flushes there only when its observer marked something. The typing lands as the person's own step and the remote change merges with it.
- The same pair adds `binding.hasPendingEdits()`, which reads the observer's marks without parsing. The adapter uses it so undo is offered while typing is still unreported.
- Backend `fde54db68` (ref `handoff/nteract-pages-backend-fde54db6`) adds the real-corpus conversion dry run. It does not touch the adapter.
- Pair 6 was verified (checksums, `git bundle verify`) and fetched with `--no-prune`. The adapter branch was rebased onto `42c4fa9c`. Owner package 51/51.
- The adapter's `test.failing` repro flipped as expected. It is now an ordinary test, which also checks that undo afterwards removes only the typing.
- Adapter tests: 15 pass, 84 expects; `tsc` clean. Eleven mutations each caught, the ten above plus "unreported typing ignored".
- The Chromium paste harness was not re-run for `42c4fa9c` (owner's note).

**Still open.**
- Server codes need a running server with the native routes.
- AC-15 needs product E2E.
- The composer migration, where projections are kept, and hydration in a worker remain Travis's decisions.


## 10. Decisions and the path to live (2026-12-15)

**Travis's decisions.**
- The production composer moves onto `PageSession`.
- Hydration moves to a worker.
- Where projections are stored is still open.
- Live means ship with `THEOREM_PAGE_CUTOVER_KINDS` **off**: merge to `main` in both repos and deploy, with no flag flip and no conversion, after the real-server run passes.

**Integration state.**
- Theorem-UI `origin/main` is 132 commits past `f40a1c83`. Merging the pages branch conflicts in `package.json`, `bun.lock`, `tsconfig.json` and `vite.config.ts`.
  - The config conflicts are mechanical: take `main` and re-add the branch's own lines (the `@automerge/automerge` dependency, the `automerge-editorjs` alias and path, the package excludes).
  - The SDK is not mechanical. `main` pins `alpha.21`, which has no `documents.conversion`, `rollbackConversion` or `legacyReadOnly`; the branch pins `alpha.18-pages-rc`, which lacks `alpha.19`–`21`. The merge needs an SDK regenerated from the merged backend. Requested from the owner; the merge attempt was aborted.
- Theorem `origin/main` (`2397ef6b6`) merged with `fde54db68` conflicts in both `openapi.json` files and `theorem-doc-store/src/product.rs`. That merge is the owner's.
- Server. The only built `rustyred-thg-server` on theorem-build predates the runtime merge (2026-12-14 18:28). Requested from the owner: a rebuild at `fde54db68`, the mounted E2E re-run, and a server reachable over Tailscale for the composer run. The Mini has no Rust build and no flyctl.

**Owner update (interim).**
- **Server.** Building at `fde54db68` in the owner's slot. The binary will be at `/mnt/theorem-build/artifacts/rustyred-thg-server-fde54db68`. The owner re-runs `automerge-editorjs.mjs` and `page-conversion.mjs` against it.
  - For the composer run, this lane starts its own server on theorem-build from that binary, read-only, bound to `100.100.76.112`, with its own data directory and fresh random tokens. Data is disposable, never a copy of a real store.
  - `THEOREM_PAGE_CUTOVER_KINDS=authored` only for a conversion run in that disposable server.
- **Backend merge.** On the owner's branch `t3/nteract-onto-main` (`2397ef6b6` + `fde54db68`). It has 11 conflicts, not 3: both `openapi.json` files, `product.rs`, catalog `lib.rs`, core `graph_store.rs` and six CRATE/MODULE docs. All are resolved but stay uncommitted until `cargo check` passes.
  - The openapi files are regenerated from the merged spec; all 1,634 keys match three-way.
  - `main`'s private-memory disclosure bound now also covers the conversion lookup and `summary`.
- **Deploy.** The owner will not push, deploy or change the cutover on a relayed decision. Travis must confirm the live scope to them directly.

**Order.**
1. S2 composer on `PageSession`, plus hydration in a worker (this lane).
2. Backend merge plus regenerated SDK (owner).
3. UI merge against that SDK (this lane).
4. Real-server run on theorem-build:
   - owner E2E;
   - the composer's mounted run;
   - server codes `page_admission[...]` and `revision_conflict` through the adapter;
   - AC-15 product measurement.
5. PRs, then deploy with the gate off.

**Hostinger backend: additive only (Travis, 2026-12-15).** Nothing in this path may overwrite or erase the Hostinger backend (Delta's PG19/pgrx/pgvector/R2 runtime).
- The backend merge keeps the runtime's behaviour and adds the page paths beside it. For example, the `markdown_projection` reads move onto `DocStore::record_markdown` without replacing it.
- Before deploy: no destructive migrations, no dropped tables or columns, no replaced service config, no reset data.
- No use of its credentials or services from this lane. Theorem-UI `main` deploys through Workers Builds; the backend deploy path is the owner's.
