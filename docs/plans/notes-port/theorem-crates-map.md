# Theorem crates map for the Notes port: commonplace, theorem-files, theorem-canvas

Repository: `/Users/travisgilbert/Tech Dev Local/Creative/Theorem`. I read it only with `git show`, `ls-tree` and `grep`, and checked out nothing.

**Revisions**
- `origin/main` is `b363103fe25bac34d16d38bb6f5f0f8d7b8f05b0` (2026-11-29 18:07 -0500, #1209). `ls-remote` returns the same hash.
- The pin is the same commit, so diffing the pin against main shows nothing for any of the three crates.

**How to read references**
- Every `file:line` is at that revision unless a branch is named.
- The crate root is `rustyredcore_THG/crates/<crate>/`.
- The server root is `rustyredcore_THG/crates/rustyred-thg-server/src/`.

---

## 1. commonplace (`crates/commonplace`)

### Purpose
- CRATE.md describes an object and record layer over RustyRed behind the facade `Commonplace<S, B>`.
- The stores supplied to it own persistence. Blob and tenant contracts are re-exported from core.
- CRATE.md makes no deployment claim. The f1 restart test is marked "not run" for that focused extraction.
- The README records a non-goal and limit: there is no durable edge delete, so a re-sync does not re-file an item.

### Model
| Type | Location | Notes |
| --- | --- | --- |
| `ItemKind` | item.rs:16 | File, Note, Link, Image, Doc, View, Scene, Task, Other |
| `SourceRef` | item.rs:73 | |
| `Residency` | item.rs:99 | |
| `ItemBody` | item.rs:137 | Empty, Inline, or Blob{content_hash, byte_len, mime} |
| `Item` | item.rs:159 | tags, collections, embedding, status, priority, due_at_ms, created/updated, valid_from/to, extra |
| `Item::new` | item.rs:217 | |
| `Collection` | collection.rs:44 | |
| `CollectionKind` | collection.rs:12 | Manual or Auto. Collections are flat on main. |
| `tag_id` | tag.rs:19 | builds a `tag:slug` id |

### Store (`store.rs`)
- Labels and edge types are at 36-80.
- Writes:
  - `put_item` 230.
  - Optimistic writes: `ConditionalItemWrite` 168, `put_item_validated_if_updated_at` 316 and `_with_conditions` 343. They compare and set on `updated_at_ms`. A stale write returns Conflict, and a tombstoned item is refused at 368.
  - `tombstone_item_with_unique_claims` 780 is crate-internal.
- Files and blobs: `put_file` 846 and `read_blob` 876.
- Reads:
  - `get_item` 866, `items_by_kind` 884 and `all_items` 894.
  - Time travel and history: `item_as_of` 902, `field_history` 938, `materialize_dataset_version` 950, `items_valid_at` 1037, `items_known_at` 1050 and `items_as_of` 1059.
  - `item_by_source_ref` 1081.
- Collections:
  - `collection_by_name` 1103, `get_or_create_collection` 1117, `create_collection` 1129 and `get_collection` 1151.
  - `add_to_collection` 1171 and `remove_from_collection` 1195. Removing marks the edge Contradicted rather than deleting it.
  - `move_to_collection` 1210 and `collection_items` 1328.
- Edges: `add_similarity` 1226, `item_edges` 1250, `mark_edge_contradicted` 1280 and `link_with_metadata` 1303.
- Tags: `tag_item` 1348 and `item_tags` 1353.
- Tasks: subtasks from `add_subtask` 1376 through `subtask_progress` 1547.
- Claims: `create_claim_with_supports` 1401 and `claim_support_state` 1449.
- Record conversion: `item_to_node_record` 1734 and `item_from_node_record` 1751.

### Metadata, Twenty-shaped (`metadata.rs`)
- Types: `FieldType` 30 has 25 variants. Also `FieldMetadata` 193, `IndexMetadata` 248, `ObjectMetadata` 261 and `FieldStorage` 305.
- `kernel_object_types` 819 defines twelve system types: note, task, person, source, link, file, image, doc, collection, tag, view and event.
  - The kernel `note` type has only a `title` field.
- Object metadata:
  - `ensure_kernel_object_types` 1330, `put_object_metadata` 1377 and `put_object_metadata_if_current` 1390.
  - `get_object_metadata` 1582 and `all_object_metadata` 1593.
  - `delete_object_metadata` 1618 refuses system types and tombstones the rest.
- Field metadata: `put_field_metadata` 1639 and `delete_field_metadata` 1690.
- Validated item writes: `validate_item` 1721, `put_item_validated` 1891 and `delete_item_validated` 1917.

### Query and views (`block_view.rs`)
- Query types: `PropType` 39, `TypeDef` 106, `Predicate` 247, `Ranker` 324 (Field, VectorKnn, Fulltext, Graph), `ObjectQuery` 413 and `ObjectSet` 490.
- Actions: `ObjectAction` 553 covers Create, Update, Delete, Link, Unlink, RunAgent, InvokeTool, Dispatch, Open and Select.
- View types: `ViewDescriptor` 1126, `ViewRegistry` 1242 and `put_type_def` 1454.
- Saved queries: `put_view_query` 1524 and `get_view_query` 1536 store the query on an `ItemKind::View` item.
- `query_object_set` 1550 pages with an offset cursor. Its live binding polls every 2500 ms.
- `emit_object_action` 1615 and `_captured` 1728. `compose_object_queries` 2163.
- **Verified gap:** `sort_items` 2621 applies only `Ranker::Field`. `Ranker::Fulltext` is declared but has no effect.

### Other modules
- `document_projection.rs`:
  - The Document and MemoryDocument labels are at 19-20.
  - `document_collections` 64.
  - `document_collection_changes` 142, with change kinds CollectionUpserted, MembershipAsserted and MembershipRetired at 34.
- `facet.rs`: `put_facet` 302 and `declare_conformance` 559.
- `ingest.rs`: `IngestPipeline` 439 and `ingest` 539.
- `organize.rs`: `decide` 84.
- `promotion.rs`: `promote_field` 193.
- `renderable.rs`: `RenderableObject` 42.
- `content_core.rs`: `extract` 169.

### Storage, identity and concurrency
- The node store is RustyRed GraphStore. On the server it is a `LiveTenantGraphStore` with derived indexes.
- Ids:
  - item ids are opaque;
  - tags are `tag:<slug>`;
  - blob bodies are content-addressed as `sha256:<hex>`.
- Concurrency is optimistic compare-and-set on `updated_at_ms`, plus `put_object_metadata_if_current`.
- Deletes are tombstones, and history stays readable as of any time.

### Key tests
- In `metadata.rs`:
  - kernel_ships_twelve_system_types 2211;
  - conditional_metadata_write_refuses_a_stale_snapshot 2258;
  - a3_custom_type_is_first_class 2372;
  - a6_system_types_are_protected 2594;
  - a7_record_writes_are_captured 2670.
- In `block_view.rs`:
  - saved_view_queries_reload_and_lenses_stack 4074;
  - bi_temporal_query_slices_valid_and_transaction_time 3871;
  - edge_metadata_distinguishes_asserted_inferred_and_contradicted 3905;
  - c4_history_survives_updates 4192.
- Integration test files:
  - `tests/f1*` includes optimistic_replace_preserves_creation_and_projects_memberships 191 and items_and_blobs_survive_engine_restart 240.
  - `tests/f2*` has tests at 20, 70, 107 and 132.
  - `tests/source_intake*` has tests from 58 to 535.

**Not found in commonplace:** wikilink, backlink, frontmatter and daily-note code.

---

## 2. theorem-files (`crates/theorem-files`)

### Purpose
- The README describes the Files API at `/api/files/v1`. The spec is `docs/plans/SPEC-THEOREM-FILES-API-1.0.md`.
- Ownership, per CRATE.md (358 lines):
  - documents belong to theorem-doc-store;
  - plans belong to the graph;
  - files belong to AgentFS.
- This crate owns placement, indexing, link resolution and rewriting, search, settings, events, suggestions, promotion and OKF.
- CRATE.md also records:
  - W2: link projection with a resolver-version cursor;
  - W3: the directory checkpoint, the archive and label rules;
  - PR 1066 acceptance, with 63 locked tests.
- Under "Deployment and real UI flow" it says "Not yet verified".
- Cargo features: `native-integrations` (commonplace, filing, link) and `native-okf`.
- Dependencies include `loro =1.13.9` and `pulldown-cmark 0.13.6`, the latter for wikilinks.

### Vault (`vault.rs`)
- Context and conditions: `VaultContext` 68, `WriteCondition` 80 and `Vault` 87.
- Opening: `execute_atomic` 100, `open_rr` 152, `open` 367 and `open_read_only` 372.
- Links: `link_namespace` 513 and `reresolve_links` 520.
- Reads: `vault` 667, `entries` 678 and `content` 687.
- Settings: `settings` 723 and `put_settings` 731. The default settings at 299-303 include `daily_notes: FilesDailyNotes::default()`.
- `write` 753.
- `write_document` 862 handles an If-Match base:
  - for a known older revision, it merges with Loro;
  - for an unknown base, it answers 412 with the current hash.
- `make_directory` 1047.
- `move_entry` 1078 and `move_entry_with_base` 1086 save a resumable plan and rewrite links, with `plan_rewrites` at 1173.
- `remove` 1449 retires documents, which stay restorable through the doc-store's `restore`.
- `promote` 1502 makes an agent note the person's own.

### Tree (`tree.rs`)
- The `Source` enum at 67 has Folder, File, Doc and Plan.
- Commonplace collections appear as virtual folders (`VaultCollection` 31).
- `tenant_aliases` 257 lists the tenant's alternative ids, not note aliases.

### Index (`index.rs`)
- `parse_search` 129 handles Obsidian `tag:` terms, nested tags included.
- `resolve` 363, `links` 380, `backlinks` 410 and `note_graph` 447. Link rows carry `heading` and `block` (92-93).
- `search` 517 builds a BM25 index (FieldedFullTextIndex) in memory on every query: title boost 5, body 1. **It is not persisted.**
- `tags` 631.
- `properties` 653 returns frontmatter as an untyped JSON map.

### Links, merge and Markdown
| Module | Items |
| --- | --- |
| `resolve.rs` | `resolve_link` 123 |
| `namespace.rs` | `RESOLVER_VERSION = "theorem-files/obsidian-resolve/2"` at 13 |
| `rewrite.rs` | `apply_edits` 20, `retarget` 60 |
| `merge.rs` | `merge_text` 38 (Loro three-way merge); `reconcile` 79 (keeps block identity, diffs with `similar`/Myers) |
| `markdown.rs` | re-exports `theorem_doc_store::note_markdown` |

Resolution order:
1. relative path;
2. vault path;
3. shortest name match, case-sensitive before case-insensitive.

A tie is reported as ambiguous and never broken arbitrarily.

The parser lives in doc-store's `note_markdown.rs`:
- `ParsedNote` 98 carries properties, links, headings, tags, tasks, `blocks: Vec<BlockId>` 105 and the body.
- `LinkKind` 22 is Wikilink, Markdown or Embed.
- `ParsedLink` 60 carries `heading` and `block` fragments.
- `parse_note` 482.
- It handles the `\|` alias divider that Obsidian uses inside tables (229).

The authored-link projection is in doc-store's `note_links.rs`:
- `OccurrenceRecord` 115, which has `block_id` and `heading`.
- `plan_note_links` 471, `note_link_projection` 686 and `all_current_authored_links` 746.

### Events, settings and other modules
- `events.rs`:
  - `EVENTS_RETAINED = 1000` at 24, as a ring;
  - `events` 324 and `position` 375;
  - a client that falls further behind than the ring gets a resync.
- `labels.rs`: `set_label_rules` 239. Versioned rules map folders, names, tags and properties to graph labels.
- `suggest.rs`: `suggestions` 220 and `decided` 312.
- `okf.rs`: `okf_export` 49 and `okf_import` 88.
- `checkpoint.rs` holds directory checkpoints:
  - `VaultCheckpoint` 426, `export` 499 and `import` 515;
  - import refuses without an export baseline: "an export baseline is required before import" (517).
- `archive.rs` holds tar archives in the format `theorem-vault-archive/1`:
  - `export_archive` 510, `plan_archive_import` 595 and `import_archive` 865;
  - `checkpoint_conflicts` 1150 and `resolve_checkpoint_conflict` 1177;
  - `parse_witnessed` 571-590 refuses any archive whose manifest this vault did not export: "manifest was not exported by this vault".

### Storage, identity and concurrency
- Vault metadata lives in RustyRed graph records. On the server these are `.RR`-journaled through the deployment graph store.
- Blob bodies use a `DiskObjectStore`, from `state.document_object_store()` (state.rs:5837 and 6862).
- Entry ids:
  - a document is `doc:<id>`, and it keeps that id across moves;
  - an untracked file is addressed by its path.
- Concurrency:
  - HTTP preconditions use If-Match and If-None-Match, answering 412 with the current hash;
  - an earlier known base is merged with Loro;
  - Idempotency-Key and CSRF are checked in `admit_write` (theorem_files.rs:1018);
  - every operation takes a per-tenant turn lock in `run_blocking` (theorem_files.rs:952-966).

### Key tests
- `tests/acceptance.rs`:
  - a_document_write_merges_an_edit_from_an_earlier_base_and_refuses_an_unknown_one 174;
  - preconditions_answer_412_with_the_current_hash 222;
  - agent_notes_are_read_only_until_promoted 250;
  - a_move_keeps_the_entry_id_and_rewrites_the_links_to_it 399;
  - search_takes_tag_terms_as_obsidian_does_nested_tags_included 626;
  - deleting_a_document_retires_it_and_restore_brings_it_back 669. Its restore goes through `DocumentProduct::restore` in `tests/common/mod.rs:143`, not an HTTP route.
  - events_come_in_order_and_echo_the_client_that_caused_them 704;
  - okf_export_and_import_round_trip 1241.
- `tests/durable_vault.rs`:
  - ambiguous_links_have_no_fabricated_targets_and_survive_restart 38;
  - a_bare_wikilink_follows_its_text_through_a_target_rename 694;
  - a_note_outside_the_vault_resolves_against_the_vaults_names 879.
- `tests/checkpoint.rs`: tests at 23 and 146.
- Unit tests also cover archive, checkpoint, labels, merge, resolve, rewrite, suggest, tree, vault and paths.

---

## 3. theorem-canvas (`crates/theorem-canvas`)

### Purpose
- The README describes contract `theorem.canvas.v1`. Content stays with its owner.
- Mutations: create, move_resize, edit_content, observe_content, comment, replace_generated and delete.
- There is no wholesale board replacement.
- Surfaces:
  - HTTP `/api/spaces/v1/:space_id/canvas`;
  - the MCP tools `canvas_inspect` and `canvas_mutate`.

### Wire types (`lib.rs`)
- `CANVAS_CONTRACT` 24.
- `ObjectType` 42: BrowserView, Note, Document, Code, TerminalView, Diagram, MailReference, HtmlPreview, ProceduralScene, AgentPresence, Space and Other.
- `ContentHome` 166, `Operation` 178 and `operations()` 194.
- `ContentRef` 253, `CanvasObject` 283 and `CanvasBoard` 304.
- `CanvasMutation` 368, `CanvasReceipt` 516 and `RefusalCode` 536.

### Authority (`authority.rs`)
- `CanvasLedger` 95.
- `apply` 293 is atomic: a refusal restores the prior state.
- `board` 233, `receipt` 323 and `carry_forward` 942.
- Rules:
  - each object has its own ledger, with a placement revision and a content revision;
  - a person's move over a newer agent placement is resolved in the person's favour;
  - generated content can be replaced only until a person edits it.
- The ledger is stored on the Space record's `canvas` property (theorem_spaces/canvas.rs:20) and written under that record's compare-and-set.

### Edges and interchange
- Edges are not part of the canvas contract. They are theorem-space `Connection` values (theorem-space/src/space.rs:300).
- JSON Canvas 1.0 lives in theorem-space:
  - `jsoncanvas.rs` has export at 138 and import at 288;
  - they are reached through `SpaceCommand::Export` and `Import` in command.rs at 1193 and 1201.
  - Agents are refused Import (theorem-space/src/agent.rs:506).
  - No HTTP route for them was found.

### Tests
- `tests/it/authority.rs` has 11 tests between lines 86 and 881.

---

## 4. Server exposure

The router mounts these modules at router.rs:638-698.

| Consumer | Routes | Where | Fern SDK |
| --- | --- | --- | --- |
| commonplace metadata and records | `/rest/metadata/objects|facets|conformances|fields|indexes|promotion-candidates`, `/rest/objects/:name_plural[/:id]` | commonplace_rest.rs:27-73; handlers 280-743 | absent |
| theorem-files | `/api/files/v1/` vault, entries (GET, DELETE), content (GET, PUT), directories, moves, resolve, links, backlinks, graph, search, tags, properties, settings (GET, PUT), events, suggestions, suggestions/:id/decisions, promotions, okf/exports, okf/imports | theorem_files.rs:65-97 | `files_*`: all 22 operations on these 19 paths |
| theorem-files archive | `/api/files/v1/archive` (GET), `archive/plans`, `archive/imports`, `archive/conflicts`, `archive/conflicts/:id/resolution`, `label-rules` (GET, PUT) | theorem_files.rs:102-123 | **absent** |
| Documents v2 | `/api/documents/v2/documents` (GET list, POST), `/:id` (GET, PUT), `/:id/snapshot`, `/:id/transactions`, `/agent-documents/:id/promotions`, `/events` | theorem_documents.rs:35-59; ListQuery 63-77 | `documents_*`: 8 operations |
| Document filing | `/api/documents/v2/collections` (GET, POST), `collection-events`, `documents/:id/filings`, `filings/:id/corrections`, `filing-corrections/:id/undo`, plus the record-filings equivalents | theorem_document_filing.rs:53-82 | **absent** |
| Documents OKF | `/api/documents/v2/okf/bundles|validations|exports|imports` | theorem_document_okf.rs:25-33 | absent |
| Records | `/api/records/v1/types` and their records | theorem_records.rs:51-83 | absent from Fern path list |
| Record forms | `/v1/record-forms` and related routes | record_form.rs:57-80 | present (`/v1/record-forms*`) |
| Pages | `/api/pages/v1` | theorem_pages_api.rs:41-55 | absent |
| Links policy | `/v1/links/*` | links.rs:35-39 | `linkPolicy_get`, `linkPolicy_update` |
| Chat uploads | `/api/chat/v1` uploads | theorem_chat_upload.rs:208-230 | under `chat` |
| Canvas | `GET` and `POST /api/spaces/v1/:space_id/canvas` | theorem_spaces/canvas.rs:18, 52 (read 338, write 365) | **absent** (Fern has only `spaces_identity`, `spaces_list`, `spaces_get` and `spaces_save`) |
| Canvas MCP | `canvas_inspect`, `canvas_mutate` | api/src/spatial_workspace.rs:11-12; registered at api/src/lib.rs:32252-32254 | n/a |
| Object query MCP | `objects_query`, `objects_action`, `objects_views` over commonplace block_view | api/src/object_tools.rs:50, 91, 109 | n/a |
| Graph and data REST | `/v1/cypher` 775, graph edges 808/812, data/records links 830, data views 836/840, vector search 916, `graph/fulltext/search` 960 | router.rs | n/a |

GraphQL fields in `api/schema.graphql`:
- Queries:
  - `dataModel(includeObserved)` 2919. Its resolver is graphql/schema_model.rs:68, which calls `data_model_payload` in schema_tools.rs:689, over `rustyred_thg_schema`.
  - `items`, `itemsByKind` and `item` at 2894-2904 (resolvers in graphql/items.rs at 73, 85 and 98). They return commonplace items unioned with projected nodes.
  - `recordChanges` 2915, `dataLinks` 2667, `dataViews` 2679 and `dataView` 2683.
- Mutations: `declareSchema` 1485 (resolver graphql/topic.rs:211), `invokeRecordVerb` 1504 and `upsertDataView` 1457.
- Schema MCP tools in schema_tools.rs: `schema_declare` 255, `schema_get` 284 and `schema_list` 294, plus `retire_payload` 618.

Where the Fern definitions live:
- `packages/theorem-sdk/fern/openapi.json`, with the Files bindings in `packages/theorem-sdk/fern/files-bindings.json`. Each binding names its `x-theorem-source`.
- The generated TypeScript client is under `packages/theorem-sdk/generated/api/resources/{files,documents,spaces,records,...}`.

Wiring facts that matter:
- **Two blob stores.** commonplace REST builds `Commonplace::with_kernel(live_store, InMemoryBlobStore::new())` on every request (commonplace_rest.rs:162; record_form.rs:2050 does the same). Item bodies written as blobs through that path therefore do not survive the request. I inferred this from the constructor and did not test it. The Files API uses the durable `DiskObjectStore` instead.
- **Two schema registries.**
  - commonplace `ObjectMetadata`, served at `/rest/metadata/*`;
  - `rustyred_thg_schema` declared types, served through `dataModel` and `declareSchema`, the `schema_*` tools and `invokeRecordVerb`.
  - Notes classes on the standard-classes branch go into the second one.

---

## 5. Capability table

| Capability | Crate::item (file:line) | Exposed via | Notes |
| --- | --- | --- | --- |
| Wikilink resolution | theorem-files `resolve::resolve_link` resolve.rs:123; `index::resolve` index.rs:363; `RESOLVER_VERSION` namespace.rs:13; parser `theorem_doc_store::note_markdown::parse_note` note_markdown.rs:482 | `GET /api/files/v1/resolve` (theorem_files.rs:75); Fern `files_resolve` | Follows Obsidian's resolution order. An ambiguous link gets no target. `#heading` and `#^block` fragments are parsed and returned. **Not found:** any check that the fragment exists in the target. |
| Backlinks index | `index::backlinks` index.rs:410, `links` 380, `note_graph` 447; doc-store `note_links::plan_note_links` 471, `note_link_projection` 686 | `GET /api/files/v1/backlinks`, `/links`, `/graph` (theorem_files.rs:76-78); Fern `files_backlinks`, `files_links`, `files_graph`; GraphQL `dataLinks` 2667 for generic graph edges | The projection is durable and advances a resolver-version cursor. `reresolve_links` vault.rs:520 rebinds links after a rename. |
| Typed properties | Frontmatter: `index::properties` index.rs:653, returning `FilesProperties` (surface-contracts files_api.rs:334, a `Map<String, Value>`). commonplace `FieldType` metadata.rs:30, `FieldMetadata` 193, `validate_item` 1721. `rustyred_thg_schema` declared `FieldSpec`/`FieldType`. | `GET /api/files/v1/properties` (81); `/rest/metadata/fields` (commonplace_rest.rs:27-73); GraphQL `dataModel` 2919, `declareSchema` 1485; `/api/records/v1/types` | Three separate systems. Frontmatter is untyped. **Not found:** `.obsidian/types.json` or any typing of note properties. |
| Collections | commonplace `Collection` collection.rs:44 (flat, Manual or Auto), store.rs:1103-1328; filing collections; Files `VaultCollection` tree.rs:31 | `/api/documents/v2/collections` GET and POST (theorem_document_filing.rs:53-54), `collection-events` (57); Documents list `collectionId` (theorem_documents.rs:70) | On main, collections can only be listed and created. They cannot be renamed, deleted or nested. Neither branch is merged: the lifecycle branch adds nesting, rename and delete; the standard-classes branch adds a second, declared `Collection` class. Filing routes are not in Fern. |
| Saved queries | commonplace `put_view_query` block_view.rs:1524, `get_view_query` 1536, `query_object_set` 1550; Data API saved views | MCP `objects_views`/`objects_query` (object_tools.rs:109/50); GraphQL `upsertDataView` 1457, `dataViews` 2679, `dataView` 2683; REST `/v1/tenants/:tenant_id/data/views[/:view_id]` (router.rs:836/840) | Two saved-view stores. `Ranker::Fulltext` has no effect (`sort_items` 2621). Delete exists only on the standard-classes branch (`deleteDataView`). |
| Block ids | doc-store `ParsedNote.blocks` note_markdown.rs:105, `ParsedLink.block` 66; `OccurrenceRecord.block_id` note_links.rs:134; `merge::reconcile` merge.rs:79 keeps block identity | Returned inside link rows from `/links` and `/backlinks` (index.rs:92-93) | `^id` is parsed and links carry it. **Not found:** resolving a block reference to its content, or rendering a transclusion. |
| Daily note | `FilesDailyNotes { folder, template }` files_api.rs:343; `FilesSettings.daily_notes` 354; default at vault.rs:303 | `GET` and `PUT /api/files/v1/settings` (theorem_files.rs:83); Fern `files_settings`, `files_save_settings` | **Only the setting exists.** **Not found:** server logic that creates a daily note, or template expansion (`{{date}}` and `{{title}}` do not appear anywhere). |
| File rename with link rewrite | `Vault::move_entry` vault.rs:1078, `move_entry_with_base` 1086, `plan_rewrites` 1173; `rewrite::retarget` rewrite.rs:60, `apply_edits` 20 | `POST /api/files/v1/moves` (74); Fern `files_move` | The plan can be resumed, and the entry id survives the move. Tests: acceptance:399, durable_vault:694. |
| Checkpoint/restore | `checkpoint.rs` `VaultCheckpoint` 426, `export` 499, `import` 515; `archive.rs` `export_archive` 510, `plan_archive_import` 595, `import_archive` 865, `checkpoint_conflicts` 1150, `resolve_checkpoint_conflict` 1177; doc retire and restore in `DocumentProduct::retire` and `restore` (product.rs:867/886) | Archive routes at theorem_files.rs:104-117 (not in Fern). Retire: `DELETE /api/files/v1/entries` (70). Restore: **no HTTP route on main**; the lifecycle branch adds one. Directory checkpoint: no HTTP route in the Files route table. | An import must start from an export this vault made. There is no Documents v2 route that lists a document's history. |
| Three-way merge | `merge::merge_text` merge.rs:38 (Loro), `reconcile` 79; `Vault::write_document` vault.rs:862 | `PUT /api/files/v1/content` with `If-Match` (72); Fern `files_write` | A known older base is merged. An unknown base gets 412 (acceptance:174, 222). |
| Canvas nodes/edges | theorem-canvas `CanvasObject` lib.rs:283, `CanvasBoard` 304, `ObjectType` 42 (Note and Document are kinds), `ContentRef` 253; edges are `theorem_space::Connection` space.rs:300 | `GET` and `POST /api/spaces/v1/:space_id/canvas` (canvas.rs:18, 52); MCP `canvas_inspect` and `canvas_mutate`; whole space via Fern `spaces_get` and `spaces_save` | The canvas route is not in Fern. Edges are not in the canvas contract. |
| Canvas authority | `CanvasLedger` authority.rs:95, `apply` 293, `receipt` 323, `carry_forward` 942; `RefusalCode` lib.rs:536 | Same canvas route; `carry_into` keeps object revisions across whole-space saves (theorem_spaces.rs:257) | The person wins over an agent's newer placement. Generated content can be replaced only until a person edits it. 11 tests. |
| Obsidian vault import | **Not found** as an operation | Only per-file `PUT /content` and `POST /directories` | Archive import (archive.rs:571-590) and checkpoint import (checkpoint.rs:517) both refuse anything this vault did not export first. The resolver behaves like Obsidian's. JSON Canvas import exists (theorem-space jsoncanvas.rs:288) but has no HTTP route, and agents are refused it. |
| OKF archive | `okf::okf_export` okf.rs:49, `okf_import` 88 | `POST /api/files/v1/okf/exports` and `/okf/imports` (93-94), Fern `files_export_okf` and `files_import_okf`; Documents OKF `/api/documents/v2/okf/*` (theorem_document_okf.rs:25-33, not in Fern) | Round-trip test at acceptance:1241. |
| Full-text search | `index::search` index.rs:517 (BM25, title ×5), `parse_search` 129 | `GET /api/files/v1/search` (79), Fern `files_search`; Documents list `query` (theorem_documents.rs:72); graph `POST /v1/tenants/:tenant_id/graph/fulltext/search` (router.rs:960, backed by `AppState::fulltext_search` state.rs:1646) | The Files index is rebuilt in memory on every query and never persisted. On main, the Documents list `query` matches only title or kind. The graph full-text index map is keyed by (label, property). Whether Document bodies are registered in it was not verified. |
| Blob/media storage | commonplace `ItemBody::Blob` item.rs:137, `put_file` store.rs:846, `read_blob` 876; Files `DiskObjectStore` (state.rs:5837) | Files `PUT /content` (an untracked file); chat uploads (theorem_chat_upload.rs:208-230); `FilesSettings.attachments` names the attachments folder | commonplace REST uses a per-request `InMemoryBlobStore` (commonplace_rest.rs:162). |
| Events/change feed | `events::events` events.rs:324 (a ring of `EVENTS_RETAINED` 1000 at 24); commonplace `document_collection_changes` document_projection.rs:142 | `GET /api/files/v1/events` (86), which wakes waiting readers (`mutate_blocking` theorem_files.rs:971); `GET /api/documents/v2/events` (theorem_documents.rs:57); `collection-events`; GraphQL `recordChanges` 2915 | A client older than the ring gets a resync. Each event echoes the `client_id` that caused it. |
| Tags (extra) | `index::tags` index.rs:631 | `GET /api/files/v1/tags` (80), Fern `files_tags` | Nested `tag:` search follows Obsidian. |
| Agent note promotion (extra) | `Vault::promote` vault.rs:1502 | `POST /api/files/v1/promotions` (92); `POST /api/documents/v2/agent-documents/:id/promotions` | Agent notes stay read-only until promoted (acceptance:250). |

---

## 6. Unmerged branches

### `claude/notes-standard-classes`
- Head is 4314ad1b65 (2026-11-28 23:13 -0500). It is 22 commits ahead of main and 74 behind, from merge base `fd6f2310`. The change is 34 files, +5010/-178.
- **Class registry and dataModel.**
  - `rustyred-thg-schema/src/notes_classes.rs` (new, 413 lines) installs Notes' standard classes into the declared-type register:
    - Page, App and Notebook are connector types over `theorem.documents`;
    - Collection is a declared-record type, with `name`, `description`, `members` (JSON object references `doc:` or `record:<class>/<id>`) and `purpose` (enum `favorites`).
  - A class is recognised by its `theorem.notes` extension, never by its name.
  - Installation is idempotent. A class the tenant edited keeps its edits, and one it retired stays retired.
  - The installer is `install_notes_classes` at 283. It runs at bootstrap from api/src/schema_tools.rs:96.
  - `dataModel` gains `includeRetired` (schema.graphql).
- **Records over documents.** A document class's record verbs read the tenant's saved documents (`providers/record.rs` 1505-1555). Record writes on a document class are refused (670-733).
- **Search.**
  - The record verb `find_many` takes a `search` argument across text fields (record.rs:1975) and an `icontains` filter (record.rs:156 and 2016).
  - The Documents v2 list `query` also matches body text through each document's `search_text` memory-node projection (theorem-doc-store product.rs diff).
- **Retire.**
  - `deleteDataView` mutation and `DELETE /v1/tenants/:tenant_id/data/views/:view_id` (router.rs, `retire_view`).
  - Retiring a record also retires its links, in one batch.
  - System types cannot be retired.
- **Agent.**
  - The person's conversation gets the record verbs of their declared classes as shelved tools (`theorem_agent_stream/class_record_tools.rs`, new).
  - `class_operation` runs actions a class binds under `theorem.operations` (`rustyred-thg-schema/src/operations.rs` and `api/src/class_operations.rs`, both new), and leaves a receipt.
- **Other additions.**
  - GraphQL `dataNeighborhood(ids, depth 0-3, limit)` (api/src/graphql/data.rs:109; lib.rs:8684).
  - Markup gets a `Connection` mark that ties a quoted passage to an object (agent/src/operations/markup.rs:54, 148).
- **Not on this branch:** trash, sections, nested folders and the documents `origin` filter.

### `claude/notes-documents-lifecycle`
- Head is d0a5412d7e (2026-11-11 16:51 -0500). It is 20 commits ahead of main and **977 behind**, from merge base `7656701f`; the last time it took main was 2026-11-11. The change is 47 files, +6950/-156.
- Main has since changed `theorem_documents.rs`, for example the 16 MiB body limit. Expect merge conflicts there and in the regenerated SDK.
- **Retire, restore and Trash.**
  - New routes `POST /api/documents/v2/documents/:id/retirements` and `/restorations` (branch theorem_documents.rs:50-57).
  - The list gains a `retired` filter (`RetiredDocumentFilter`, which is the Trash view).
  - doc-store adds `list_retired` 577, `retire_if_revision` 867 and `restore_if_revision` 881.
  - The contract is recorded in `docs/records/2026-11-07-document-retire-restore-contract.md`.
- **Agent notes origin.**
  - The list gains `origin` (`DocumentOriginFilter`, value `agent_encoded`), so a person can list only what agents wrote.
  - Agent notes without a position sort as the oldest.
- **Nested folders.**
  - commonplace adds `COLLECTION_CHILD_OF` (store.rs:58), `collection_parent` 1167, soft delete through `deleted_at_ms`, and name uniqueness among siblings.
  - Filing adds `create_nested_collection_with_key` 16, `update_collection_with_key` 105 and `delete_collection_with_key` 193 (rustyred-thg-filing/src/document_collections.rs).
  - New route `/collections/:collection_id` with PATCH and DELETE.
  - `WireCollection.parentId`.
- **Sections (the Notes layout).**
  - `rustyred-thg-filing/src/notes_layout.rs` (new) stores one revisioned JSON layout per tenant as a `NotesLayout` node: `{sections: [{id, name, collapsed}], placed: {rowId: sectionId}}`.
  - It uses optimistic `expected_revision` and returns Stale with the current layout when the revision is old.
  - Writes are keyed for idempotency.
  - The layout deliberately never reaches the filing learner.
  - Route: `GET` and `PUT /api/documents/v2/layouts/notes`.
  - Plan: `docs/plans/2026-11-08-notes-folders-and-layout.md`, whose status reads "implemented; Notes contract locally verified".
- **SDK.** The branch regenerated `packages/theorem-sdk/fern/openapi.json` and the TypeScript client, adding retire, restore and the list `origin` and `retired` filters.
- **Not on this branch:** the class registry, body-text search and `dataModel` changes.

None of these exist on main yet: `COLLECTION_CHILD_OF`, `NotesLayout`, `layouts/notes`, `restorations`, `RetiredDocumentFilter`, `DocumentOriginFilter`. I checked each by grep. Main does already have `DocumentProduct::retire` and `restore` (product.rs:867/886) and the list's `includeAgentEncoded` flag.

**Overlap between the two branches.** There are two models of a collection:
- filing collections with nesting (lifecycle);
- a declared `Collection` class with a `members` JSON field and a `favorites` purpose (standard-classes).

The port has to pick one as the source of truth, or define how they map.

---

## 7. Verified gaps (on main)

1. **Daily notes.** Only the `folder` and `template` settings exist. Nothing creates a daily note, and no template variables are expanded.
2. **Templates.** No template engine or template expansion was found in theorem-files, doc-store or commonplace.
3. **Note aliases.** Frontmatter `aliases` play no part in resolution. The `tenant_aliases` functions in tree.rs:257 and product.rs:1871 deal with tenant ids. In a wikilink, `|alias` is display text only (note_markdown.rs:710).
4. **Transclusion, embeds and block references.**
   - `Embed` links and `#^block` fragments are parsed and carried.
   - Not found: anything that resolves a block reference to its content, checks that a heading or block exists in the target, or renders a transclusion.
5. **Outline.** No `outline` code was found. Headings are parsed into `ParsedNote`, but no outline endpoint was found.
6. **Persisted full-text search.**
   - Files search rebuilds BM25 in memory on every query.
   - commonplace `Ranker::Fulltext` does nothing.
   - The Documents list `query` matches only title or kind on main. Body search is on the standard-classes branch.
7. **Obsidian vault import.** There is no bulk import of a foreign vault: archive and checkpoint imports require this vault's own export manifest. `.obsidian` configuration is not read; `.obsidian` appears nowhere. JSON Canvas import has no HTTP route.
8. **Collections.** On main they are flat and cannot be renamed or deleted over HTTP. Nesting is only on the lifecycle branch.
9. **Restore and Trash over HTTP.** On main, restore exists only in the crate, and there is no route that lists retired documents. Both are on the lifecycle branch.
10. **Typed properties.** Frontmatter properties are an untyped map, and nothing maps them to commonplace `FieldMetadata` or to declared-class fields.
11. **SDK coverage.** Fern does not define:
    - the Files archive and label-rules routes;
    - document filing and collections;
    - Documents OKF;
    - `/api/records/v1`;
    - `/api/pages/v1`;
    - `/rest/metadata`;
    - the canvas route.
12. **Durability of commonplace REST blobs.** That path builds an `InMemoryBlobStore` per request. This is inferred from the code and was not tested.
13. **Sections and the panel layout.** Not on main; only on the lifecycle branch.
14. **Edges on the canvas.** They live in theorem-space `Connection`, outside `theorem.canvas.v1`, and the canvas contract has no edge mutation. Edges change through:
    - a whole-space save (`spaces_save`);
    - the space command tool's `connect` command (api/src/spatial_workspace.rs:222-228). I did not check whether that tool reaches people over HTTP.
