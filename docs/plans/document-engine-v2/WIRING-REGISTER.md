# TR-002 wiring register — actual owners and call paths

Bound revisions: Theorem-UI `4fd8dcd0`, Theorem `1ae8e468d8` (branch `feat/document-engine-v2` in both). Compiled from two read-only inventory subagents (2026-11-30); citations are `path:line` in the named repo. UNKNOWN = not verified; the stage that needs it must trace it before changing it. Runtime traces are labeled; everything else is source-derived.

### Current DE2 paths

The inventory below describes the original paths. For a block-tree Note, the
current write path is `NoteEngineDocument` → `src/lib/sync` → Documents v2
`transactions`. Inbound ops use `updates` and the accepted cursor, not an MCP
call. Single-paragraph legacy notes still use the original path; the migration
mechanism is not a default cutover.

- The typed references read is `GET …/documents/:id/references`; `targetId`
  selects backlinks. Doc-store extracts marks from the accepted Loro session
  and writes the occurrence, resolution and eligible `LINKED_TO` support with
  the revision. This does not migrate CRM relation-field edges.
- The typed projection read is `GET …/documents/:id/blocks/:blockId/projection`.
  It takes the holding document's optional exact revision and the render
  chain; the target comes from the block's registered source field, not the
  caller. Rendering does not assert a link.
- Filing owns many-cardinality memberships through `POST …/documents/:id/memberships`
  and `POST …/documents/:id/membership-retirements`. These do not replace the
  filing receipt or move the note. The SDK generates the client for both.
- Composer keeps its Markdown default. `?composer=engine` is a browser-only
  Loro rollout candidate; it does not replace the assistant-ui send boundary.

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

| Consumer                                        | Role                                                                                                                                                                                                                                                                                                                                                          |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/blocks/state.ts:6`                     | workspace `StateReplica` — LoroDoc, per-name LoroMap; transport load/push/subscribe (:11-24); local updates → push (:42-48); remote import + resync (:49-54); **server-side persistence only** (GET/POST `/desktop/workspace/{id}/state`, EventSource `/state-events` :115-143); per-workspace singleton (:145-155); no local store, no checkpoint/compaction |
| `src/lib/documents/splice-markdown.ts:12`       | per-block three-way text merge                                                                                                                                                                                                                                                                                                                                |
| `src/lib/theorem/note-canonical.ts:11`          | canonical note encode/revise/merge                                                                                                                                                                                                                                                                                                                            |
| `src/lib/theorem/apps.ts:5`                     | saved App documents                                                                                                                                                                                                                                                                                                                                           |
| `src/server/desktop/blocks/state-document.ts:8` | server-side workspace state document (merge import)                                                                                                                                                                                                                                                                                                           |
| tests/fixtures                                  | `note-canonical.test.ts`, `notes.test.ts`, `apps.test.ts`, `state-document.test.ts`, `notebook-artifact.test.tsx`, `test/blocks/app-documents.ts`                                                                                                                                                                                                             |
| e2e                                             | `scripts/e2e/notes-port/{foundation.mjs:33,kit.mjs:68}` dynamic `import('loro-crdt')`                                                                                                                                                                                                                                                                         |

- WASM: `vite.config.ts:34-37` `loroForWorkers` redirects `loro-crdt/base64` → `loro-crdt/bundler`. Worker init beyond that: UNKNOWN (gap scout).
- No loro in `terminal/`, `desktop/`, `ide/`, `mobile/`, `packages/`, `vendor/` source (SDK tarball internals: gap scout).

**Rust (`loro =1.13.9`):** doc-session (canonical owner; re-exports `TreeID`, `UndoManager`, exposes `LoroDoc/LoroTree/LoroText/LoroMap/Frontiers` in public API), theorem-files, theorem-ide-runtime, ide-host (dev-dep). doc-store reaches Loro through doc-session (`product.rs:1074-1078`). Duplicate lock resolutions: ide-host (internal 1.16.0), compute-offload (internal 1.19.2/kv 1.19.1) — pulling crates UNKNOWN, Stage 1 resolves.

**SDK JS:** `Theorem:packages/theorem-sdk/package.json:99` loro-crdt 1.13.9 (third pin; Stage 1 aligns).

## 5. Canonical Rust document owners

**theorem-doc-session** (`rustyredcore_THG/crates/theorem-doc-session`; no CRATE.md, README stale — Stage 1 adopts record):

- Schema: `LoroTree` root `blocks` (lib.rs:42,174-179, fractional index jitter 0); `LoroText` `text:{TreeID}` (:274); `LoroMap` `attrs:{TreeID}` (:279); `KIND_ATTR`/`CHECKED_ATTR` (blocks.rs:31-33); trash attr `theorem.trash` (:48), `trash_root`/`is_trash` (:225,:235).
- Marks: Peritext via `mark_block_utf8` (:241) / `unmark_block_utf8` (:257); `doc.config_text_style(marks::text_style_map())` (:82) derived from registry (marks.rs:87-104); `MarkRun`/`MarkValue`; `every_tool()` 9 inline tools (marks.rs:108).
- Identity: `SessionBlockId` = `TreeID` (lib.rs:82); `BlockData.id: String` = `node.to_string()` (blocks.rs:153). **RESOLVED (B2-prep scout): same value — no separate logical id, no `id` attr stored; `BlockData.id` is a projection, not an input. B2 adapter: `durableIdOfTreeId → tree`, never write an `id` attr (see STAGE-2-B2-ADAPTER.md).**
- Conversion/persistence: `save`/`load`/`save_all`/`load_all` (blocks.rs:145,184,373,382); `validate` (:228) with `Violation`/`Refusal`/`ConversionReceipt`; `convert` (:285); checklist helpers (:470-514).
- Projections: `import_markdown` (import.rs:21); `export_markdown` (export.rs:115) + losses (:121); **`export_editorjs` (export.rs:37) / `import_editorjs` (:76), `EDITORJS_VERSION="theorem.blocks.v1"` (:23)**; clipboard (:252).
- Snapshot/head: `snapshot()` preserves canonical bytes while frontiers unchanged (lib.rs:284-295); `selected_head()` (:299); `try_from_snapshot_and_head` (:139); `try_load_canonical_snapshot` (:113) refuses non-snapshot modes + pending deps.
- Import/validation: `try_merge` (:304); **`try_merge_text_allowlist` (:321), `try_merge_text_only_allowlist` (:333), `try_merge_restricted`→`restricted_import::merge` (staged-clone validation)**; panicking `merge`/`load` (:351,:357).
- Transactions/undo: `commit()` (:364), `commit_with(origin)` (:751); `undo_manager()` excludes `theorem.inbound.` origins (:168-172); checkout/fork (:1020,:1026).
- Fixtures: `fixtures/{document.loro,document.editorjs.json,document.md}`; `tests/block_data.rs` byte-identity + determinism + editorjs lossless round-trip; bless via `THEOREM_BLESS=1` (do not bless without reason).

**theorem-doc-store** (CRATE.md present):

- Durable authority = graph (RedCore). `DocStore` owns canonical snapshots/revisions/projections/provenance; `DocumentProduct` adds auth context, optimistic revisions, idempotency receipts, agent promotion, change events.
- Conditional commit: `commit_if_position` (store.rs:128) / `_with_outcome` (:138); unconditional fallback for adapters without conditional batches; race test `tests/revise_race.rs`.
- **Transact owner** `DocumentProduct::transact` (`product.rs`): memory-doc refusal → idempotency fingerprint `{operation,document,expected,updates}` → retired refusal → interrupted-commit recovery → `hydrate(expected_revision)` → read-only/empty-update refusal → `try_load_canonical_snapshot` → `try_import_editor_batch` → `export_markdown` projection → `commit_document`. The detached import preserves the causal-provenance guard (`9e02ccebc7`, TR-L04) and adds canonical container and effective-kind field checks before publication. Focused native verification: `cargo nextest run --locked -p theorem-doc-session` (101/101) and `cargo nextest run --locked -p theorem-doc-store --test de2_allowed_mutation --test de2_loro_import --test session_transaction` (15/15). A browser run against the updated server is separate.
- Digests: `content_digest` (product.rs:1095); projection-vs-canonical digest check (:1880-1894); `ProductRevision{position,content_digest}` (:1012).
- Authored links (`note_links.rs`, CRATE.md:62-196): `authored-links/3`, parser `note-markdown/3`; immutable `DocLinkOccurrence` (`<rev>:link:<ordinal>:<digest>`), current `DocLinkResolution` (resolved/unresolved/ambiguous/external/pending), per-revision `DocLinkProjection`; `HAS_AUTHORED_LINK` edge from DocRevision; block identity `^id` else `span:<start>#<ordinal>`; `check_supplied_markdown` refuses projection_mismatch; `backfill_note_links` conditional versioned marker; queries current/at-revision. **No materialized object-to-object edge today** (CRATE.md:201-202) — Stage 4 adds direct edges preserving these records.

## 6. Documents v2 server surface (`rustyred-thg-server/src/theorem_documents.rs`, base :31, mounted router.rs:694)

| Route                                                                               | Handler                    | Notes                                                                                                                                                                                                                          |
| ----------------------------------------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| POST `/documents/:id/transactions`                                                  | `transact_document` :1484  | single-doc Loro updates; `DocumentSessionTransaction`, `updates_base64` :1530; If-Match vs `expectedRevision.position` :509-522 (412 RevisionConflict); idempotency :523-529; wire schema :1337; authority-field refusal :1309 |
| POST `/transactions`                                                                | `transact_documents` :1691 | multi-doc via `theorem_files::DocumentWrite` :1714-1720                                                                                                                                                                        |
| GET `/documents/:id/snapshot`                                                       | `hydrate_document` :587    | canonical read                                                                                                                                                                                                                 |
| GET `/documents/:id/blocks/:block_id`                                               | `read_block` :1588         |                                                                                                                                                                                                                                |
| GET `/documents/:id/sections`                                                       | `read_section` :1619       |                                                                                                                                                                                                                                |
| GET/POST `/documents`                                                               | :165/:348                  | list/create                                                                                                                                                                                                                    |
| PUT/GET/DELETE `/documents/:id`                                                     | :378/:438/:541             | revise (If-Match :402-415)/read/purge                                                                                                                                                                                          |
| GET `/documents/:id/revisions[/:revision]`                                          | :470/:510                  | history                                                                                                                                                                                                                        |
| POST `/trash/emptying`, `/documents/:id/retirements`, `/documents/:id/restorations` | :568/:241/:256             |                                                                                                                                                                                                                                |
| POST `/agent-documents/:id/promotions`                                              | :620                       | agent memory→doc promotion (product.rs:1363)                                                                                                                                                                                   |
| GET `/events`                                                                       | `document_changes` :664    | change feed                                                                                                                                                                                                                    |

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

Two owners, both wired, and they do not share a store. Neither is a second
writer of the other's data, and TR-U04 must be evidenced per owner.

**A. The Vault's files owner — Files v1, base-hash CAS.**

- A `.md` at a Files v1 path is a _document-backed_ entry: `Vault::write`
  (theorem-files/src/vault.rs:873) sends it to `write_document` (:982), whose
  bytes are the note's Markdown projection and whose condition is that
  projection's base hash. `write_condition` (theorem_files.rs:1469) reads
  `WriteCondition{if_match,if_none_match_any}` from `If-Match`/`If-None-Match`.
  The write is a three-way merge from the base revision: `revision_markdown(base)`
  finds the projection that hashed to the base, `merge_text` (:1015) folds the two
  edits, and an unknown base or a failed merge is `FilesError::precondition`
  (412, with `currentHash`). Identical bytes write nothing. A read is
  `content` (:807) answering the note's `markdown()` as `utf8`.
- The mounted source view is the Code handler (`lib/handlers/builtins.ts:112-121`,
  label "Code editor", matching any text file), CodeMirror 6 via
  `handlers/code/code-handler.tsx:9`. It is reached from the default Markdown
  view (`builtins.ts:54`, Milkdown Crepe) by "Open with"; the default view is not
  changed by TR-U04.
- Its save owner is `useTextFile` (`lib/handlers/file-sync.ts:337`), which sends
  `client.write(path, text, {expectedHash})` against the hash it read
  (:234-240), takes the store's text back on `merged: true` (:241-256), and shows
  a conflict banner on `WorkspaceConflictError` (:265, `FileStatusBar` in
  `components/handlers/file-status.tsx:45-62`). Web client:
  `lib/workspace/theorem-client.ts:281-299` → SDK `files.write` → `If-Match`; 412
  → `WorkspaceConflictError` (:42-46). Desktop client:
  `desktop-client.ts:142-160`, same 412 mapping.
- Other CodeMirror consumers, unchanged by this path: `blocks/source-editor.tsx:8`,
  `program/{compute-panel,section,node-inspector}`, `lib/codemirror-theme.ts`, the
  composer's caret work (`@codemirror/view`).
- No OT or revision contract: the base hash is the whole contract, and the
  three-way merge above is what stands in for one.

**B. The Rust workbench's checkout owner — documentSessions, revision contract.**

- `workbench-editor/src/owner.rs:62-918` (Held/Disk/Saving/Checkpoint/OwnerSync;
  `sync::{apply_owner_change,resync,step_before}`) emits `DocumentEdit`/
  `DocumentSettle`/… effects. Their TypeScript consumer exists: see §13.2.
  Its store is `client.documentSessions` over
  `/api/environment/v1/workspaces/{id}/operations/documents.*`, served by the
  environment host (`theorem-ide-authority` is `theorem-ide-runtime`'s RedCore
  authority). Revision + content hash preconditions, not Files v1 hashes.
- Markdown rendering in that workbench is `terminal/crates/workbench-markdown-panel`
  (compiled into the wasm workbench); `terminal/src/preview/` is artifact
  thumbnail raster, NOT Markdown preview.

**TR-U04 evidence.** `scripts/e2e/source-files-tru04.mjs` (row `TR-U04` in
`scripts/e2e/document-engine.mjs`) executes owner A end to end against the real
routes and the mounted app: a checked-in legacy `.md` corpus
(`scripts/e2e/fixtures/source-files/`, 8 files) held byte for byte; a no-op open
that writes nothing; one source edit that leaves every other byte in place; the
rendered view reading the same owner; another writer's change taken without a
write; a concurrent change merged; a stale base refused (412, naming the hash the
file holds); a file replaced under an open view refused and its bytes kept; and a
reopen. Owner B is recorded there as a **blocked step**, with its prerequisite
(`E2E_IDE_HOST_BIN` + `sh terminal/build.sh`), because this environment has
neither: the row is TR-U04 part A, not the whole requirement.

Executed 2026-12-04 against a local stack (`rustyred-thg-server` 1.1, Chromium),
twice. The first run found one defect: one character typed into the Code handler's
CodeMirror rewrote every `\r\n` in `crlf-hard-break.md` as `\n` (first
difference at byte 22; the file's bytes were otherwise identical at create, so it
was the editor, not the store) — CodeMirror splits a document into lines on its
own separator, so its text holds no `\r` to write back. Fixed in the handler
(`handlers/code/code-handler.tsx` `sourceLines`): the file's uniform separator is
kept at the write boundary, and a file with **mixed** separators is shown
read-only with a status line rather than normalized. The rerun passed **42 of the
row's 43 steps**; the one that did not is owner B, recorded blocked as above.
Not covered by this row: owner B's fidelity, IME/latency/memory (unchanged from
§13.6), and the rendered (Milkdown) view as a _writer_ — this row edits through
the source view only.

- The file owner also merges rather than refuses content clashes: the base
  hash is the only refusal (`theorem-files` `merge_text` folds concurrent
  edits, `merged: true`), so a mounted conflict banner only appears when the
  base hash is gone from the file — e.g. the file was replaced.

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

| Gap                                                                                             | Owner stage                  | Status                                                                                                                                                                                                                                                   |
| ----------------------------------------------------------------------------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BlockData.id`↔TreeID mapping; full roster                                                      | Stage 2 (binding)            | open                                                                                                                                                                                                                                                     |
| UI registry consumption of Rust registry                                                        | Stage 2                      | RESOLVED §13.1: it does not consume it; projection must be built                                                                                                                                                                                         |
| `DocumentSessionTransaction` fields; documentSessions resource; SDK loro internals              | Stage 1 S-unit / Stage 3     | RESOLVED §13.4                                                                                                                                                                                                                                           |
| duplicate-lock pulling crates (ide-host, compute-offload)                                       | Stage 1 R-unit               | in flight                                                                                                                                                                                                                                                |
| restricted validation wiring into transact; operation-history validation                        | Stage 3 (server extension)   | Wired in `try_import_editor_batch`; focused native tests pass. Mounted verification against the updated server is pending. |
| handler/workbench file-owner wiring; preview route                                              | Stage 5                      | RESOLVED §13.2: the two owners are separate and both wired — handlers save through `useTextFile`/Files v1; the Rust workbench's document effects reach `documents.ts`/`documentSessions`. Workbench _execution_ still needs a built ide-host, see TR-U04 |
| IndexedDB/OPFS/rustyreddb runtime usage; workbench checkpoint internals                         | Stage 3                      | RESOLVED §13.3                                                                                                                                                                                                                                           |
| schema class identities (Organization/Project/Meeting/custom), edge-commit API, record identity | Stage 4                      | open                                                                                                                                                                                                                                                     |
| W02 corpus fixture list                                                                         | Stage 5                      | PARTLY: 8 legacy `.md` fixtures checked in for TR-U04 (`scripts/e2e/fixtures/source-files/`, §13.6); the other 10 (typed/marked/code/unknown-tool/artifact objects) are still to regenerate                                                              |
| **Remote update-byte readback** (changes feed is metadata-only)                                 | Stage 3 server/SDK extension | NEW §13.4 — named in PLAN.md                                                                                                                                                                                                                             |

## 13. Gap-scout addendum (2026-11-30, bound to 4fd8dcd0 + SDK alpha.16 tarball)

### 13.1 UI block registry is a contribution registry, NOT a document model

- `src/components/notes/blocks/registry.ts`: `BlockContribution` (:31-52) = id/label/icon/group(`writing|collections|visuals|extensions`)/kinds(`page|markdown`)/version/keywords/effects(`reads-objects|runs-code|uploads|network`)/embed{kind,render}/available?/insert(closure via NoteTools). **No schema, payload type, parse/serialize hook, or operations list.** zustand Map store (:54-56); `registerBlock` returns uninstall (:59-72); `blocksFor` (:75-85), `rendererFor` (:88-92), `insertBlock` (:99-106); `BLOCK_DRAG_TYPE='application/x-theorem-block'` (:109, carries id only); `newBlockId='blk_'+crypto.randomUUID()` (:112 — presentation id, NOT durable identity; duplicate helper at `commands/references.ts:22`).
- Consumers: `notes-shelf.tsx:29-30,80,84`; `note-editor.tsx:94,104-105,322-334,366`; `block-drop.ts:7,12,76`; `kinds/embed-block.tsx:22,339`; `kinds/block-view.tsx:9,17`.
- Built-ins: `defaults.tsx:40-170` 13 ids (theorem.text, page, link, image, file, code, equation, table, mermaid, data, json, artifact, thread) registered :186; collection contributions :23-38 (membership UNKNOWN). Extension example: `queries/query-block.tsx:6,35,56` registered from `context-actions/context-menu.tsx:25,30`.
- **Consequence (D04/TR-B09):** canonical kinds/schemas/conversions/operations come from the Rust `theorem-block-registry`; Stage 2 builds the projection to UI tool descriptors. The UI contribution registry stays the renderer/lifecycle/insert-gesture layer keyed by canonical kind; `insert` closures and icons are not serializable descriptors.
- Embeds: `theorem-embed` fences live in `lib/theorem/embeds.ts` (`EMBED_LANGUAGE` :7, `EmbedRef` :14, `parseEmbed` :43, `embedFence` :68). `lib/blocks/{index,milkdown,format}.ts` handle **`.live` fences** (live_block node, `theoremLiveBlock` mdast, LiveKind code|query|agent), a different path. Separate artifact registry: `components/artifacts/artifact-registry.tsx:271`.

### 13.2 File-owner wiring (spec §9.3 suspicion confirmed)

- Markdown AND code handlers share one save owner: `useTextFile` (`lib/handlers/file-sync.ts:337`) → debounced save (:158), `flushTextFiles` (:145), `client.write(path,text,{expectedHash})` (:237), creates with `expectedHash:null` (:443). Web client: `lib/workspace/theorem-client.ts:281-299` → SDK `files.write` schema `theorem-files/1` (:22). Desktop client: `lib/workspace/desktop-client.ts:142-160` PUT `file` with if-match; 412 → `WorkspaceConflictError`. Markdown editor splice at `handlers/markdown/editor.tsx:304`.
- `lib/handlers/registry.ts` is a zustand handler/extension store (:62-74) — owns no writes.
- **The Rust workbench's document effects DO have a TypeScript consumer (the
  earlier “NO consumer” finding was wrong).** `lib/workbench/adapter.ts:1352-1375`
  routes `documentCreate/Open/Edit/Save/Close/Reconcile/Revert/Settle/Keep/`
  `documentHistory{List,Preview,Restore}` to `options.documents`; the workbench
  builds that port in `components/workbench/workbench.tsx`
  (`createDocuments(environment, {drafts})` + `createDocumentsPort({documents,
files, history})`); `lib/workbench/documents/port.ts` maps each
  `DocumentEvent` to a `HostMessage`, and
  `lib/workbench/documents/documents.ts:317` carries every call to
  `client.documentSessions` (`documents.open/edit/save/head/reconcile/…`). So the
  Rust checkout's source editing (Markdown modes included) is wired to the
  environment host's document authority, **not** to the files-save owner: the two
  owners are separate by design (TR-U04 §9 A/B), and neither writes the other's
  data. Exercising that route needs a built `theorem-ide-host`
  (`E2E_IDE_HOST_BIN`) plus the workbench wasm (`sh terminal/build.sh`); the
  TR-U04 row records it as a blocked step instead of claiming it.
- Second files path: `lib/workbench/files/files.ts` uses `client.ide.workspace.files*` + `file.changed` on WorkspaceLive — the workbench's _file browser_, distinct from both owners above; it is not a third writer of a `.md`'s Markdown (the document owner is).
- Wasm mount: `terminal/build.sh` → wasm-bindgen (=0.2.127) → `src/terminal-wasm/` (gitignored); `components/workbench/workbench.tsx:178-179` `loadWasm().then(wasm.mount_workbench(...))`; loader `components/terminal/terminal-screen.tsx:502`; Rust export `terminal/src/lib.rs:64`.
- **Markdown preview is `terminal/crates/workbench-markdown-panel`** (compiled into the wasm workbench; `terminal/src/workbench.rs` references markdown_panel). `terminal/src/preview/` is artifact thumbnail raster (`render_preview`, lib.rs:3508), NOT Markdown preview.

### 13.3 Local durability foundation (Stage 3 reuse)

- `@rustyreddb/browser` = graph DB on **OPFS in a shared dedicated Worker**. `lib/workbench/layout/checkpoint.ts:57-69` `openInBrowser` (shared:true, wasm, `app-db.worker.ts`); returned write = `accepted` (header :1-7). `createLocalStore` (:158-263): read/write/clear one node each, `wrong_account` checks (:202-220), `retire`→`account_changed`+close. **`storageOutcome` (:93-131): accepted|refused|uncertain|failed** with codes storage_quota_exceeded/checkpoint_too_large/checkpoint_corrupt. `createCheckpoints` (:265-329): node `theorem-workbench:checkpoint:${workspaceId}` (:42-43), JSON {document, baseRevision, savedAtMs}; store shared with drafts (workbench.tsx:603-604).
- `lib/workbench/layout/layout.ts`: server record via `client.workbench.get/save`, schema `theoremweb.workspace/1` (:23, stored-data contract — do not rename); baseRevision stale-save refusal (:54-57); uncertain save sent once; 404→revision 0 (:142-150); `keepDeviceCopy` best-effort after reads/saves (:94-102), fallback only (:38-43); rejected → `recovery: restore|check|save` (:109-129).
- Server workspace state: `src/server/desktop/blocks/state-document.ts` — loro doc per workspace at `<dataDir>/state.loro` (:70-77); apply imports update + debounced save 250ms/max 2000ms (:18-20) + `writeAtomic` (:56-59); close flushes (:61-65). Snapshot file, **not an outbox**.
- **No durable outbox exists anywhere** (workbench/handlers/blocks). Reusable pieces: file-sync debounce/pending/dirty + flush; checkpoint Outcome discipline; state-document debounce+atomic write. SDK `DocumentSession` inflight/buffer are memory-only. Stage 3 builds the durable outbox on the rustyreddb/checkpoint foundation.
- Other rustyreddb sites: `lib/blocks/app-db.{worker.ts:4,ts:92-93,115-116}` (App DB, wasm ?url import); server `src/server/desktop/workspace/index-db.ts:8,14,241` (@rustyreddb/node). Vite: `rustyredServerStub` (:59-84) rejects browser pkg in non-client envs; workers created in code; no wasm plugin.

### 13.4 SDK transaction contract (alpha.16, exact fields)

- `DocumentSessionTransaction` (documents/client/requests/DocumentSessionTransaction.d.ts): `documentIdPath`, `If-Match`, `X-CSRF-Token`, `Idempotency-Key`, `documentId: string`, **`expectedRevision: {contentDigest: string, position: number|bigint}`**, `idempotencyKey`, `schema`, **`updatesBase64: string[]`**. Response `DocumentCommitReceipt`: schema, idempotencyKey, document: DocumentSummary, memoryProjection, previousRevision?. README: staged session imports batch, validates position+digest precondition+idempotency; invalid/dependency-incomplete batches publish nothing. **SDK has no CRDT encoder** (loro refs only in README/openapi/package.json).
- **`documents.changes` = metadata only**: `DocumentChangeEvent{position, documentId, revision, operation, actorId, originSurface, projectionDigest}` — **NO update bytes; no typed endpoint returns update bytes.** → Stage 3 MUST extend server+SDK (backward-compatible, server-first) with incremental update-byte readback (e.g. updates-since-position/frontier endpoint or feed extension). Named in PLAN.md; spec §7.2 permits ("extend SDK/server contract if needed"). Snapshot bootstrap exists (`documents.snapshot`).
- `documentSessions` resource (16 methods: open/subscribe/edit/undo/redo/save/close/setEncoding/exportUpdates/openFromExport/importRemote/transaction/undoTransaction/head/history/list/reconcile) is the **text-level IDE source contract** (`IdeDocumentHead{document_id, revision:number, content_hash, text, can_undo/redo, disk_hash, authority, reconciliation}`, `IdeDocumentEdit{workspaceId, resource_id, operation_id, base_revision:number, text?, edits?: IdeTextEdit[], undo_group?, provenance?}`); most return untyped `NativeResult`. `src/document-session.ts` DocumentSession is text/UTF-16, IDE path — NOT Loro. Two revision models: text sessions (base_revision+hash) vs Loro transactions (contentDigest+position). Source files (TR-U04) use the text contract; native documents use transact.

### 13.5 E2E harness (runner reuse)

- `scripts/e2e/config.mjs`: ports UI 3102 / API 8392 / IDENTITY 8398 / STANDIN 8399 / NEON 8397 / IDE_HOST 8790 / SCRIPTED 8396 (E2E_*_PORT overrides); IDENTITY_MODE oidc default; DATA_DIR `~/.theorem/e2e`; ACCOUNT `claude-e2e`; OTHER_ACCOUNT for two-workspace scenarios.
- `scripts/e2e/lib.mjs`: **playwright-core** (chromium channel or E2E_CHROMIUM; firefox option); `open(path,{browser,account})` persists signed-in state, dev login accepts any password; collects page errors + ≥400 /api/ responses; `check/finish`; READ.timeout 120s.
- `notes-port.mjs`: E2E_ONLY prefix filter, E2E_DRY list; reads the notes-port checklist; phases in `notes-port/*.mjs`; requires `bun run e2e:stack`; results to DATA_DIR. `kit.mjs`: `define(id,claim,fn,opts)`, `until` poll, SETTLE 90s, CSRF + Idempotency-Key helpers.
- New runner `scripts/e2e/document-engine.mjs` reuses config/lib/kit; add `e2e:document-engine` package script.
- Running a live row (found on TR-U04, 2026-12-04): the UI is a Vite dev server, so anyone saving under `src/` reloads the page out from under a run — the Vault's tree disappears mid-step, so helpers must be able to navigate back. A long-lived `E2E_DATA_DIR` also degrades: after roughly three runs of one scenario in the same store, `/api/files/v1/content` begins answering `500 {"unhandled":true,"message":"HTTPError"}` for reads and writes alike; a fresh data directory clears it. `kit.mjs`'s `files.remove` points at `/api/files/v1/content`, which has no DELETE (405) — entry deletion is `DELETE /api/files/v1/entries?schema=…&path=…`.

### 13.6 W02 corpus status

- 18 fixtures: 3 repo docs exist (`docs/blocks/live-blocks.md` 29658B; `WRITING-WORKSPACE-AMENDMENT-v1.2.md` 17758B; `docs/learnings/2026-11-08-document-positions-may-be-bigints.md` 850B). **15 synthetic fixtures + `scripts/make-fixtures.mjs` were never committed** (session scratch, lost). Stage 5 regenerates the rest of the corpus for TR-U05.
- **Checked in for TR-U04 (8):** `scripts/e2e/fixtures/source-files/` — `notes-legacy.md` (YAML frontmatter, nested fields, a footnote-ish marker), `crlf-hard-break.md` (CRLF, two-space hard breaks, no trailing newline), `unicode-marks.md` (CJK, joined emoji, decomposed combining marks, RTL, no-break/zero-width spaces), `embed-and-live-fences.md` (an unknown `theorem-embed` fence, a known `theorem-live` one, and a fence quoting both), `tables-and-code.md` (GFM table with alignment, tab-indented code, fenced code, inline HTML), `whitespace-and-headings.md` (setext and closed ATX headings, trailing spaces/tabs, blank-line runs), `links-and-footnotes.md` (reference links out of order, wiki links, autolinks, an image with a title), `list-markers.md` (ordered list from 7, paren markers, task items, a lazy continuation). They are listed in `.prettierignore` because their bytes are the fixture.
- Run: `THEOREM_RUN_DE2=1 bun scripts/e2e/source-files-tru04.mjs` (or through the row: `THEOREM_RUN_DE2=1 bun scripts/e2e/document-engine.mjs --check TR-U04`).
- Binding fidelity guarantees: no-op open/save writes zero bytes; edits keep unrelated spans (splice kept only when read-back matches); embed fence bytes preserved incl. unknown kinds; frontmatter handed back as written; external-edit clean-view writes nothing/dirty-view keeps disk bytes + banner; Unicode byte-identity; concurrent agent+human edits both survive; move/undo/redo. Block ids come from Theorem not the editor; onChange on load is never an edit; gate re-runs in a real browser. Superseded: BlockNote rejection + BlockNote-specific checks. Known unmeasured: IME, latency, memory, embed fallback, server revision/history readback.
