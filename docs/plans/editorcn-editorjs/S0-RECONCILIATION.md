# SPEC-THEOREM-EDITORCN-EDITORJS-1.0 — S0 reconciliation and S1 record

**Date:** 2026-12-14 · **Branch:** `claude/editorcn-editorjs-s1` (from `origin/main` `fec1b704`)
**Scope delivered:** S0 (this record) and S1 (`packages/editorjs-cn`). S2–S4 are blocked;
see "Blockers". Nothing here claims product acceptance (spec §9).

## 1. Baseline (AC-01)

| Item                   | Result                                                                                                                                                                                                          |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend `925357fd6`    | **Not found.** Not in `Theorem` or any of its 24 worktrees (shared object store), not after `git fetch --all`, not in any other clone under `~/Code`, `~/Platinum/deps` or `/private/tmp`.                      |
| Frontend `06e38aa5`    | **Not found.** Same search in `Theorem-UI` and its 20 worktrees, after `git fetch --all`.                                                                                                                       |
| Closest known pair     | Backend `4bc571651` (`t3/nteract-consolidation-first-slice`, "Automerge page document substrate, Slice 2a, TR-NC-023"); frontend `f40a1c83` (same branch). This is the older pair the spec itself names in §10. |
| Frontend `origin/main` | `fec1b704`. Editor.js 2.31.7 over **Loro** (`packages/loro-editorjs`, `packages/document-engine`). No Automerge dependency on any frontend branch.                                                              |
| Donor                  | `shadcn-labs/editorcn` @ `642ac7c77e6af0d130245462038d17b17398a117`, MIT. Inventory: `packages/editorjs-cn/PROVENANCE.md`.                                                                                      |

Per spec §9 S0 ("If exact baseline is unavailable, report and do not implement against
stale Loro"), no adapter was written against the Loro binding.

**Update, same day.** The nteract owner located the pair on OVH:

- backend `t3/nteract-consolidation-continuation` at `f7c7dd12…`, which contains `925357fd6e13…`;
- frontend `nteract/continuation-ui-f40a1c83` at `f99777fe…`, which contains `06e38aa54188…`.

This Mini holds only their parents, `4bc571651` and `f40a1c83`. S2/S3 wait for the owner's
verified source bundle and consumer contract. See `S2-S3-INTEGRATION-PLAN.md`.

## 2. Owner map at the closest pair

**Backend `4bc571651`** — `rustyredcore_THG/crates/theorem-doc-session/src/page/`:

- `PageDoc` (`mod.rs:175`): `create_block` :352, `move_block` :414 (writes only
  `parentId` + fractional `orderKey`; text object and cursors survive), `trash_block` /
  `restore_block` :439/:446, `edit_text(id, start, delete, insert)` :456 (UTF-8 bytes),
  `set_attr` :477, `text_cursor` / `cursor_offset` :284/:292, `outline` :301 (concurrent
  move cycles reported in `unreachable`, not repaired).
- Admission: `PageDoc::admit(incoming, registry)` (`admission.rs:101`) judges the
  operations a batch adds; refusals include `UnregisteredKind`, `UndeclaredMark`,
  `OwnerAuthoredField`, `ProtectedRootKey`, `ForeignHistory`.
- Registry: `packaging/theorem-block-registry` — 17 kinds (`tools.rs:21-44`), 10 inline
  tools / marks (`tools.rs:95`, 7 on `TOOLBAR`), `FieldClass::{Editable, Derived,
Immutable}`, `SurfaceCapability`, `BodyCapability`, conversions (`lib.rs:382`).
- **Not present:** mark/unmark, kind change, split/join, undo; any route, store or sync
  wiring (TR-NC-013). Nothing outside the crate calls `PageDoc`.

**Frontend `f40a1c83` and `origin/main`:**

- Composer: `src/components/chat/composer-editor.tsx:719` — default Milkdown/Crepe
  (ProseMirror) with Crepe's own selection toolbar; opt-in `engine` profile
  (`composer-engine.tsx:736`) is Editor.js over a Loro draft with
  `installComposerSelection` (`composer-selection.ts:128`). `/` and `@` menus:
  `composer-tools.tsx:299`, `composer-mentions.tsx:379`.
- Notes: `NoteEngineEditor` (`notes/engine/note-engine-editor.tsx:121`) over
  `TheoremDocumentSession` → `LoroEditorSession`; no selection toolbar.
- `LoroEditorSession` (`packages/loro-editorjs/src/session.ts:184`): `mark`/`unmark`,
  `changeKind`, `moveBlock` (by index), `undo`/`redo` with origin exclusion,
  `captureCursor`/`resolveCursor`.
- Backend nteract spec: `docs/specs/nteract-consolidation-1.0/` (Theorem repo). TR-NC-007
  names a `Theorem-UI/packages/automerge-editorjs` replacement that does not exist yet.

## 3. Blockers for S2–S4

1. No JS Automerge client or `automerge-editorjs` binding (TR-NC-007/011 open).
2. `PageDoc` is not reachable: no doc-store, route or sync wiring (TR-NC-013).
3. `PageDoc` lacks mark/unmark, kind change, split/join and origin-aware undo (TR-NC-009),
   which the composer and Page profiles require (spec §3.3 makes undo a prerequisite of
   any profile that enables it).
4. Model seams differ: index moves vs `Placement` + fractional keys; UTF-16 vs UTF-8
   offsets; Loro `Cursor` vs Automerge cursor strings.
5. Cross-block comment policy (TR-NC-010) is unresolved; no comment parity is claimed.

When these land, S2/S3 implement `EditorController` over the Automerge session. The
mapping is direct: `describeActions` from `BlockRegistry` (toolbox, conversions, inline
tools) ∩ surface profile; `execute` → `admit`-checked page operations; anchors → page
block ids + `text_cursor`, converted with `utf16ToUtf8`/`utf8ToUtf16` from
`editorjs-cn/controller`; `move:to` → `move_block` with a `Placement`.

## 4. What S1 delivers (`packages/editorjs-cn`)

- `src/controller/types.ts` — the controller contract (spec §3.2): state + scoped
  subscriptions, logical caret/range/block targets with document id, revision and content
  fingerprints, descriptors with disabled reasons, `execute` returning accepted (with
  read-back selection and replaced block ids), pending, refused or conflict.
- `src/controller/coordinates.ts` — UTF-16 ↔ UTF-8 conversion, grapheme-boundary checks
  (`Intl.Segmenter`), refusal of split characters.
- `src/controller/editorjs-controller.ts` — reference controller over public Editor.js
  APIs only; profiles, contributions, link policy, optional owner history.
- `src/react/*` — `Editorcn` root, `Toolbar` (focusgroup + roving fallback), named
  controls, `ActionGroupControls`, `LinkControl`, `BlockTypeMenu`, `OverflowMenu`,
  `BubbleMenu`, `InsertMenu`, `BlockHandle`, `KeyboardShortcuts`.
- `src/style.css` — tokenized; reduced motion, forced colours, coarse pointers.
- Gallery (`bun run gallery`) and a packed-tarball independent consumer.

### Evidence (run in this worktree, Bun 1.4.4, happy-dom 21.0.3)

| Command                        | Result                                                                                                                                                                                         |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun test` (package)           | 33 pass, 0 fail (controller 16, components 12, coordinates 3, consumer 2)                                                                                                                      |
| `bun run typecheck` (package)  | clean                                                                                                                                                                                          |
| `bun run check:boundary`       | ok — runtime imports limited to `@base-ui/react`, `@editorjs/editorjs`, `react`, `react-dom`                                                                                                   |
| Packed consumer                | installs `editorjs-cn.tgz`, `tsc --noEmit` clean, mounts Editor.js, bold via toolbar, keyboard move with announcement, ids preserved; no `tiptap`/`prosemirror` package in its installed graph |
| `bun build gallery/index.html` | bundles (290 modules)                                                                                                                                                                          |

### Not established by S1

- Any product claim: AC-03..AC-16 need the mounted composer and Page over the real
  Automerge owner (blocked above).
- Human visual sign-off (AC-13): the gallery has not been reviewed in a browser or with a
  screen reader. Component tests run in happy-dom, which does not lay out, so placement
  and clipping are untested.
- Performance comparison (AC-15).
