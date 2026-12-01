# TR-002 wiring register — actual owners and call paths

Bound revisions: Theorem-UI `4fd8dcd0`, Theorem `1ae8e468d8` (branch `feat/document-engine-v2` in both). Compiled from two read-only inventory subagents (2026-11-30); citations are `path:line` in the named repo. UNKNOWN = not verified; the stage that needs it must trace it before changing it. Runtime traces are labeled; everything else is source-derived.

## 1. Native Notes write path (the mismatch DE2 removes)

```
note-editor.tsx (Milkdown/Crepe)
  → useCrepeMarkdown (crepe-markdown.ts:43) — serializes Markdown on markdownUpdated (200ms debounce), flush(), destroy
  → editNote (notes.ts:312) — optimistic setQueryData first, 800ms debounce (SAVE_DELAY_MS:24), per-doc queue (:281-308)
  → save (notes.ts:207) — base hash = sha256(savedMarkdown) (:157-160); files.write If-Match (:176-193)
  → PUT /api/files/v1/content → theorem-files ops.rs:329/479 (base-hash CAS) → DocStore commit → authored-links projection
  → 412 → mergeText three-way (note-canonical.ts) up to MERGE_ATTEMPTS=3; undefined merge ⇒ conflict status
```

- Canonical note document today: **one paragraph block whose `LoroText` holds the entire Markdown** (`note-canonical.ts:39-46` `encodeNote`; NP-MODEL-01 partial). `reviseNote` :55, `isEditableNote` :50.
- `splice-markdown.ts:80` `spliceMarkdown`: parse blocks (`parseMarkdown`), `diffArrays`, per-block `LoroText.update` merge (:40-53), keeps untouched spans; refuses when block shapes misalign (:98-103); round-trip normalize guard (:213-218).
- Editable gate: retired/read-only/`theorem.app`/agent-encoded origin (`notes.ts:86-93`).
- Leave-page flush: `leavePage`/`onLeavePage`/`settleNote` (:365-402).

## 2. Composer

- `composer-editor.tsx`: `useCrepeMarkdown` with `reportEditsSynchronously:true` (:215-219); serializer captured on mount (:290); **serializes doc→text on every change** (:298 `asText(serializerCtx(state.doc))`); caret-relative triggers serialize again with a CARET stand-in (:153-161), guarded by `triggerPossible` (:130-143). Crepe features BlockEdit/ImageBlock/Table/Latex disabled (:225+).
- Related Milkdown consumers: `composer-code.ts`, `composer-directives.ts`, `code-language.ts`.
- DE2 replacement: compact Editor.js profile, typed reference/directive positions, capture-on-submit (spec §9.2, TR-U02/U03).

## 3. Milkdown consumer inventory (~75 files)

Groups (full grep in scout report, thread transcript): note editor core (`note-editor.tsx`, `crepe-markdown.ts`, `editor-plugins/{agent-edits,doc-model,editor-views,find,folding,test-doc,index}`, `editor/note-{syntax,views,suggest}`); blocks/kinds/media/tasks (`block-actions`, `block-drop`, `block-refs`, `link-view`, `kinds/block-{syntax,view}`, `media/{highlight-blocks,media-paste,media-test-kit}`, `tasks/task-live-plugin`); commands/tools/AI (`commands/{anchors,pane-view-state,references}`, `note-tools`, `ai/agent-edit-review`, `outline/outline-tool`, `notes-workspace-state`); **standalone Markdown file handler** (`handlers/markdown/{editor,markup,syntax,wiki-suggest,selection,views,attachments,ask-items,document-markup,markup-host}`); composer; blocks/documents/registry (`lib/blocks/{milkdown,index}`, `lib/documents/asks`, `lib/handlers/types`, `program/program-annotations`, `blocks/live-block-view`, `canvas/canvas`); stories.

- Patches: `@milkdown/components@7.22.3` (list-item view keeps EditorState; drops stale caret capture — reordered-typing/formatting fix). Other patches (shaders, diffs, languagedetection, nitro) unrelated to editors.
- Retirement audit (TR-U08) starts from this inventory; `lib/blocks/milkdown.ts` embed adapter and `handlers/registry.ts` wiring are being traced by the gap scout.

## 4. Loro consumers

**UI (loro-crdt 1.16.4, single resolution):**

| Consumer | Role |
|---|---|
| `src/lib/blocks/state.ts:6` | workspace `StateReplica` — LoroDoc, per-name LoroMap; transport load/push/subscribe (:11-24); local updates → push (:42-48); remote import + resync (:49-54); **server-side persistence only** (GET/POST `/desktop/workspace/{id}/state`, EventSource `/state-events` :115-143); per-workspace singleton (:145-155); no local store, no checkpoint/compaction |
| `src/lib/documents/splice-markdown.ts:12` | per-block three-way text merge |
| `src/lib/theorem/note-canonical.ts:11` | canonical note encode/revise/merge |
| `src/lib/theorem/apps.ts:5` | saved App documents |
| `src/server/desktop/blocks/state-document.ts:8` | server-side workspace state document (merge import) |
| tests/fixtures | `note-canonical.test.ts`, `notes.test.ts`, `apps.test.ts`, `state-document.test.ts`, `notebook-artifact.test.tsx`, `test/blocks/app-documents.ts` |
| e2e | `scripts/e2e/notes-port/{foundation.mjs:33,kit.mjs:68}` dynamic `import('loro-crdt')` |

- WASM: `vite.config.ts:34-37` `loroForWorkers` redirects `loro-crdt/base64` → `loro-crdt/bundler`. Worker init beyond that: UNKNOWN (gap scout).
- No loro in `terminal/`, `desktop/`, `ide/`, `mobile/`, `packages/`, `vendor/` source (SDK tarball internals: gap scout).

**Rust (`loro =1.13.9`):** doc-session (canonical owner; re-exports `TreeID`, `UndoManager`, exposes `LoroDoc/LoroTree/LoroText/LoroMap/Frontiers` in public API), theorem-files, theorem-ide-runtime, ide-host (dev-dep). doc-store reaches Loro through doc-session (`product.rs:1074-1078`). Duplicate lock resolutions: ide-host (internal 1.16.0), compute-offload (internal 1.19.2/kv 1.19.1) — pulling crates UNKNOWN, Stage 1 resolves.

**SDK JS:** `Theorem:packages/theorem-sdk/package.json:99` loro-crdt 1.13.9 (third pin; Stage 1 aligns).

## 5. Canonical Rust document owners

**theorem-doc-session** (`rustyredcore_THG/crates/theorem-doc-session`; no CRATE.md, README stale — Stage 1 adopts record):

- Schema: `LoroTree` root `blocks` (lib.rs:42,174-179, fractional index jitter 0); `LoroText` `text:{TreeID}` (:274); `LoroMap` `attrs:{TreeID}` (:279); `KIND_ATTR`/`CHECKED_ATTR` (blocks.rs:31-33); trash attr `theorem.trash` (:48), `trash_root`/`is_trash` (:225,:235).
- Marks: Peritext via `mark_block_utf8` (:241) / `unmark_block_utf8` (:257); `doc.config_text_style(marks::text_style_map())` (:82) derived from registry (marks.rs:87-104); `MarkRun`/`MarkValue`; `every_tool()` 9 inline tools (marks.rs:108).
- Identity: `SessionBlockId` = `TreeID` (:66-67); `BlockData.id: String` (blocks.rs:42-52); **String↔TreeID mapping UNKNOWN — Stage 2 must trace**.
- Conversion/persistence: `save`/`load`/`save_all`/`load_all` (blocks.rs:145,184,373,382); `validate` (:228) with `Violation`/`Refusal`/`ConversionReceipt`; `convert` (:285); checklist helpers (:470-514).
- Projections: `import_markdown` (import.rs:21); `export_markdown` (export.rs:115) + losses (:121); **`export_editorjs` (export.rs:37) / `import_editorjs` (:76), `EDITORJS_VERSION="theorem.blocks.v1"` (:23)**; clipboard (:252).
- Snapshot/head: `snapshot()` preserves canonical bytes while frontiers unchanged (lib.rs:284-295); `selected_head()` (:299); `try_from_snapshot_and_head` (:139); `try_load_canonical_snapshot` (:113) refuses non-snapshot modes + pending deps.
- Import/validation: `try_merge` (:304); **`try_merge_text_allowlist` (:321), `try_merge_text_only_allowlist` (:333), `try_merge_restricted`→`restricted_import::merge` (staged-clone validation)**; panicking `merge`/`load` (:351,:357).
- Transactions/undo: `commit()` (:364), `commit_with(origin)` (:751); `undo_manager()` excludes `theorem.inbound.` origins (:168-172); checkout/fork (:1020,:1026).
- Fixtures: `fixtures/{document.loro,document.editorjs.json,document.md}`; `tests/block_data.rs` byte-identity + determinism + editorjs lossless round-trip; bless via `THEOREM_BLESS=1` (do not bless without reason).

**theorem-doc-store** (CRATE.md present):

- Durable authority = graph (RedCore). `DocStore` owns canonical snapshots/revisions/projections/provenance; `DocumentProduct` adds auth context, optimistic revisions, idempotency receipts, agent promotion, change events.
- Conditional commit: `commit_if_position` (store.rs:128) / `_with_outcome` (:138); unconditional fallback for adapters without conditional batches; race test `tests/revise_race.rs`.
- **Transact owner** `product.rs:1008-1100`: memory-doc refusal → idempotency fingerprint `{operation,document,expected,updates}` → retired refusal → interrupted-commit recovery → `hydrate(expected_revision)` → read-only/empty-update refusal → `try_load_canonical_snapshot` → **`doc().import_batch(updates)` with pending-dependency check ONLY** (:1076-1085) → `export_markdown` projection → `commit_document`. **GAP: restricted validators not wired here; no operation-history validation.** Stage 3 extends this owner (TR-S03/L04).
- Digests: `content_digest` (product.rs:1095); projection-vs-canonical digest check (:1880-1894); `ProductRevision{position,content_digest}` (:1012).
- Authored links (`note_links.rs`, CRATE.md:62-196): `authored-links/3`, parser `note-markdown/3`; immutable `DocLinkOccurrence` (`<rev>:link:<ordinal>:<digest>`), current `DocLinkResolution` (resolved/unresolved/ambiguous/external/pending), per-revision `DocLinkProjection`; `HAS_AUTHORED_LINK` edge from DocRevision; block identity `^id` else `span:<start>#<ordinal>`; `check_supplied_markdown` refuses projection_mismatch; `backfill_note_links` conditional versioned marker; queries current/at-revision. **No materialized object-to-object edge today** (CRATE.md:201-202) — Stage 4 adds direct edges preserving these records.

## 6. Documents v2 server surface (`rustyred-thg-server/src/theorem_documents.rs`, base :31, mounted router.rs:694)

| Route | Handler | Notes |
|---|---|---|
| POST `/documents/:id/transactions` | `transact_document` :1484 | single-doc Loro updates; `DocumentSessionTransaction`, `updates_base64` :1530; If-Match vs `expectedRevision.position` :509-522 (412 RevisionConflict); idempotency :523-529; wire schema :1337; authority-field refusal :1309 |
| POST `/transactions` | `transact_documents` :1691 | multi-doc via `theorem_files::DocumentWrite` :1714-1720 |
| GET `/documents/:id/snapshot` | `hydrate_document` :587 | canonical read |
| GET `/documents/:id/blocks/:block_id` | `read_block` :1588 | |
| GET `/documents/:id/sections` | `read_section` :1619 | |
| GET/POST `/documents` | :165/:348 | list/create |
| PUT/GET/DELETE `/documents/:id` | :378/:438/:541 | revise (If-Match :402-415)/read/purge |
| GET `/documents/:id/revisions[/:revision]` | :470/:510 | history |
| POST `/trash/emptying`, `/documents/:id/retirements`, `/documents/:id/restorations` | :568/:241/:256 | |
| POST `/agent-documents/:id/promotions` | :620 | agent memory→doc promotion (product.rs:1363) |
| GET `/events` | `document_changes` :664 | change feed |

- Admission: `read_admission` :993 (tenant:read scope, verified tenant), `write_admission` :1167 (API-token auth, idempotency key); commits under tenant vault turn `with_committing_product` :703; Page-class property declaration :771-794.
- Body limit `DOCUMENT_WRITE_BODY_LIMIT_BYTES` :89.
- SDK client (alpha.16 `documents`): list, create, get, revise, purge, snapshot, promote, changes, **transact**, retire, restore, listRevisions, readRevision, emptyTrash, getWorkspaceLayout, putWorkspaceLayout, readBlock. `documentSessions` resource + `DocumentSessionTransaction` exact fields: gap scout tracing.

## 7. Block registry (authoritative, Rust)

`packaging/theorem-block-registry` (standalone, path-dep of doc-session): `BlockSpec` (block.rs:290) derives `RendererRegistration`/`SerializerBinding`/`PaletteEntry`/`DiffAllowlist` (derive.rs); `FieldSpec`/`DataSchema`/`ToolboxEntry`/`SanitizeRule`/`ConversionRule`/`MarkdownRule`; `initial_block_specs()` (roster.rs:149): PARAGRAPH, HEADING, LIST, CHECKLIST, QUOTE, CODE + projection kinds RECORD_TABLE, ENCODE_VIEW, CANVAS, THREAD (roster.rs:368-392; full roster beyond :392 UNKNOWN). `BlockKind`/`InlineToolKind`/`MarkExpand`/`TuneSpec` (tools.rs). README: "Editor.js is a contract donor only; no JS runtime ships." New kind = new `BlockSpec` in roster; derivations follow. **UI consumption path of this registry: UNKNOWN — gap scout tracing `src/components/notes/blocks/registry.ts`.** Stage 2 derives Editor.js tool config from this authority (D04/TR-B09).

## 8. Graph/schema/link owners (Stage 4 seams)

- `rustyred-thg-schema`: Person typed-relationship rules (bootstrap.rs:255,273), Page/Task classes (notes_classes.rs:191,358), `adopt_page_properties` :634; `promote_to_input` (bootstrap.rs:139), `promote_shape_to_input` (promote.rs:54); record JSON schema/changes (providers/record.rs:493,1094). Organization/Project/Meeting classes, user-defined class identity/cardinality: UNKNOWN — Stage 4 traces.
- `rustyred-thg-link`: evidence-backed candidates (candidate.rs:110), `LINKED_TO_SCHEMA/TYPE` (edge.rs:18), MentionDecision history projection (projection.rs:36). Exact atomic edge-commit API: UNKNOWN.
- Conditional graph batch: `DocGraphStore::doc_commit_batch_if` (named in doc-store CRATE.md:172; definition site UNKNOWN — Stage 4 traces).
- Document identity: `created_document_id(tenant,key)` digest (product.rs:2792). Record identity owner: UNKNOWN.
- Files promotions route `POST /api/files/v1/promotions` (theorem_files.rs:123); vault promote (vault.rs:1502 per Notes plan).

## 9. Source-file path (D08/D09, TR-U04)

- Files v1 base-hash CAS: `WriteCondition{if_match,if_none_match_any}` (theorem_files.rs:1481-1490); ops.rs:329/479. **No OT/revision contract for source files found** — base-hash CAS is the existing contract; workbench owner sync (`workbench-editor/src/owner.rs:62-918` Held/Disk/Saving/Checkpoint/OwnerSync state machine; `sync::{apply_owner_change,resync,step_before}`) is the Rust source-editing owner.
- CodeMirror consumers: `blocks/source-editor.tsx:8`, `program/{compute-panel,section,node-inspector}`, `handlers/code/code-handler.tsx:9`, `lib/codemirror-theme.ts`, composer caret (`@codemirror/view`).
- Markdown handler uses Milkdown (`handlers/markdown/editor.tsx`); **whether handlers and workbench share one file owner: UNKNOWN** (gap scout: `lib/handlers/registry.ts`, `lib/workbench/files/files.ts`). Spec §9.3 suspects they are not wired together.
- Markdown preview: `terminal/src/preview/` (Rust, pulldown-cmark/tui-markdown per spec); TS route UNKNOWN.

## 10. Local persistence / sync precedents (Stage 3 inventory)

- `StateReplica` (§4): incremental Loro push/import/resync precedent, **no local durability**.
- Workbench: `src/lib/workbench/layout/checkpoint.ts`, `layout.ts`, `local-store.ts` — probable checkpoint/queue owners (gap scout reading).
- Server workspace state: `src/server/desktop/blocks/state-document.ts` (gap scout).
- localStorage owners: notes-workspace-state (layout/revision), records/view-state, shell-state, appearance, workbench fixture-host.
- `@rustyreddb/browser` 0.2.0 tarball (WASM local store; RustyRedError export defect); runtime usage sites UNKNOWN (gap scout).
- No IndexedDB/OPFS owner confirmed yet (search capped) — Stage 3 must complete this inventory before choosing the durable adapter (spec §7.2).

## 11. Test/build/e2e infrastructure

- UI: `bun test` (focused: `bun test <path>`); `tsc --noEmit`; `eslint`; `prettier --check`; build `sh scripts/build.sh`; terminal `sh terminal/build.sh`; e2e `node scripts/e2e/notes-port.mjs` (+ `notes-port/{foundation,kit}.mjs`, `config.mjs`, `lib.mjs` — auth/URL details gap scout).
- Rust: CONVENTIONS ladder + cargo-slot lease; doc-session `tests/block_data.rs`; doc-store `tests/{revise_race,note_links,session_transaction,document_retirement,wasm_snapshot_compat}.rs` + `tests/it/`; server Documents tests inside `theorem_agent_stream/life_context_flow_tests.rs:424-454,1569-1774` and `theorem_index_workspace/improver/tests.rs`.
- **`wasm_snapshot_compat.rs` exists** — existing JS/WASM snapshot compatibility test; Stage 1 extends rather than reinvents.
- No JS conformance test consuming doc-session fixtures found — Stage 1 creates it (TR-L03).

## 12. Open gaps assigned

| Gap | Owner stage |
|---|---|
| `BlockData.id`↔TreeID mapping; full roster; UI registry consumption | Stage 2 (binding) |
| `DocumentSessionTransaction` fields; documentSessions resource; SDK loro internals | gap scout → Stage 1 S-unit |
| duplicate-lock pulling crates (ide-host, compute-offload) | Stage 1 R-unit |
| restricted validation wiring into transact; operation-history validation | Stage 3 (server extension) |
| handler/workbench file-owner wiring; preview route | gap scout → Stage 5 |
| IndexedDB/OPFS/rustyreddb runtime usage; workbench checkpoint internals | gap scout → Stage 3 |
| schema class identities (Organization/Project/Meeting/custom), edge-commit API, record identity | Stage 4 |
| W02 corpus fixture list | gap scout → Stage 5 |
