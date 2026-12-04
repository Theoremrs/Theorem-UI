# Stage 4 — graph objects (frozen seam from the Stage 4 scout)

Status: seam frozen from a read-only scout bound Theorem@38e7f6244a / UI@cc5320da
(source-verified, NOT live-executed; no TR-O row claimed). Implementation is
later in the sequence (after G2 binding + G3 sync) AND gated on the owner
decisions in §6 below. This doc freezes the seams so implementation stays
registry-driven and single-owner, not hand-rolled.

## The one coherent rule

A reference is **(a)** a block-or-inline occurrence in the document, **(b)** an
edge at the relationship owner, and **(c)** a support record joining them — all
three commit in ONE conditional batch. Applied four times (references, backlinks,
transclusion, collections), reusing existing seams.

## Load-bearing commit seam (reuse, do not reinvent)

`DocStore::commit_with_head` (`theorem-doc-store/src/store.rs:156-236`) already
builds one `GraphMutationBatch` (head revision + `HAS_REVISION` + derived links +
projections) published under `doc_commit_batch_if_position` (`graph.rs:65`);
`tests/note_links.rs:251` proves a derivation rides the same batch. **No staged
outbox for Stage 4 edges.** Extend `CommitInput` (or the `doc_prepare_commit`
augmentation, `graph.rs:49`) with declarative `reference_intents`. Note:
`doc_prepare_commit` receives `(tenant, record, markdown)` — Markdown, not the
session — which is why occurrences are Markdown-parsed today; a block-space
reference needs a declarative intent on the commit input, not a session hook.

## Owners (verified)

| Concept | Semantic owner | Reuse |
|---|---|---|
| Authored link occurrence + resolution evidence | `theorem-doc-store::note_links` | `plan_note_links` → `NoteLinkPlan.mutations`; location-derived `occurrence_node_id` (replay-upsert); `ResolutionState` |
| Typed object→object edge + identity | `rustyred-thg-link::edge` + `theorem-surface-contracts::link` | `LINKED_TO`, `linked_to_identity_bytes(src,dst,kind)`; `JustificationKind`/`LinkKind` vocabulary |
| Collection node + membership + hierarchy + feed | `commonplace::store` | `add/remove/move_to_collection`; `incol:{item}:{collection}` (tombstone-retired); `document_collections[_for_tenant]` |
| Collection placement (receipted product write) | `rustyred-thg-filing` | filing receipts/corrections/undo |
| Declared class/property/relation schema | `rustyred-thg-schema` | `ObjectType`/`FieldType::Relation`; one batch via `commit_batch_if_node_versions` |
| Graph storage/versioning (CAS/merge) | `rustyred-thg-core::versioned_graph` + `DocGraphStore` | stores whatever batch it is handed (NOT a reference owner) |

NOT owners: `theorem-space::relation::RelationshipAuthority` (only implementor is
`MemoryRelationships`, a test oracle — canvas contract, no durable owner);
`theorem-blocks` (UA1 noun-layer block, name collision only); inference edges
(`MENTIONS_ENTITY`, link candidates) are not authored references.

## Resolved Stage 2 identity seam (feeds B2)

`SessionBlockId = TreeID` (`theorem-doc-session/src/lib.rs:82`). Canonical durable
block id reaches the wire as `ProductBlock.block_id = block.to_string()`
(`product.rs:2779`) → `DocumentBlock.blockId`. The Editor.js projection's
`BlockData.id` is the SAME string (`blocks.rs:235`, `node.to_string()` at `:159`);
`load` takes the `node` separately, so `BlockData.id` is a projection, not an
input. B1's `Reference{type,id}` / `ReferencePlaceOp` are already keyed by that
canonical `BlockId`. **The "BlockData.id ↔ TreeID UNKNOWN" is resolved: same value.**

## Defects that make a naive Stage 4 fail (verified in source)

- **Reference mark invisible to Rust:** B1 `applyReferencePlace` writes a
  map-valued mark under `"reference"` (`session.ts:1235-1252`); the Rust read path
  drops it — `reference` is not a registry `InlineToolKind::mark_key`
  (`tools.rs:108-118`), `mark_runs` skips undeclared keys (`marks.rs:142-144`), and
  `MarkValue::from_loro` degrades non-scalar to `Flag` (`marks.rs:36`). A reference
  placed through the landed binding is silently invisible to the canonical
  projection. **Fix is a registry/doc-session declaration (owner), not a TS
  change.** B3's `@`-mention grammar (TR-B10) depends on this — see §6 decision D.
  **RESOLVED by D (Theorem `36fe29d1a1`, UI `c33310e0`):** the registry now declares
  a valued `reference` mark (`InlineToolKind::Reference`, JSON-string target via
  `MarkValue::Text`), so the canonical read keeps it and B3's `@` grammar places one;
  the defect description above is the pre-D state.
- `theorem-doc-session` has no reference concept (only `MarkdownRule::FencedReference`).
- `OccurrenceRecord.block_id` is the Markdown `^id` anchor (`note_links.rs:134`),
  NOT a TreeID; spans are Markdown-text offsets. Neither coordinate space survives
  Stage 5. Occurrence ids are location-derived for replay-upsert — any block-keyed
  occurrence must keep that property.
- **Duplicate collection authority in-tree today:** doc-store writes `IN_COLLECTION`
  to `DocCollection` nodes from `DocumentRecord.collection_refs` (`model.rs:32,89`;
  `store.rs:801-812`, id keyed by collection NAME string), sharing the edge type
  string with commonplace's `COLLECTION_LABEL` but not node label/id/key.
  `GET /api/documents/v2/collections` queries only `COLLECTION_LABEL` so
  `DocCollection` is invisible there, yet `DocumentSummary.collectionIds` returns
  it. Both writes are live over HTTP (`DocumentWriteBody.collection_ids`). One
  `IN_COLLECTION` meaning must be chosen — a stored-data migration.

## Recommended applications (condensed)

- **References/backlinks:** `CommitInput.reference_intents: Vec<ReferenceIntent>`
  `{block: SessionBlockId, range, space, reference{kind,target}, justification}`
  planned by `note_links` into occurrence + resolution + edge mutations; extend
  `OccurrenceRecord` with a canonical locator alongside the Markdown span (coexist
  during migration). Edge identity reuses `linked_to_identity_bytes`; occurrence
  set is the SUPPORT. Backlinks = materialize the target-ward edge so
  `NeighborQuery::in_` answers it (today `all_current_authored_links` scans every
  head). New native route `GET /api/documents/v2/documents/:id/references`
  (+ `?targetId=` for backlinks); do NOT extend path-keyed `/api/files/v1/backlinks`.
- **Transclusion:** registry-declared `BlockClass::Projection{edit:ReadOnly}` +
  new `FieldType::Reference{target}` (`block.rs:106` has no reference variant);
  `blk.transclusion.v1` + `blk.collection-view.v1` specs with `FencedReference`
  markdown; stored in `attrs:{TreeID}.source` (no new container). Default: a view
  does NOT assert an edge (decision F). Recursion guard at projection time.
- **Collections:** commonplace owns nodes/membership; one explicit membership-assert
  verb (the repo records its absence: ignored test
  `collection_membership_writes_have_no_canonical_door`); one registry-declared
  collection-view kind (`source={collectionId|viewId}`); existing routes. Resolve
  the duplicate authority first.

## §6 Owner decisions (do NOT decide in implementation)

- **A. Edge record shape for multi-support:** `LinkedToRecord` holds one
  justification/generator/score/model_version (score∈[0,1], non-empty). An authored
  assertion cannot honestly supply model_version. Extend `theorem-linked-to/1`
  with a support set + `Authored` justification (stored-contract migration) or a
  sibling record at the same owner. No second edge type in doc-store.
- **B. `^id` anchor vs TreeID:** extend `OccurrenceRecord` (recommended, keeps
  replay-upsert) or retire Markdown occurrences with a backfill (TR-O09). Changes
  the UI `block-refs` count grouping meaning.
- **C. Class identity roster (TR-O01):** Person exists only as a relation target
  string/display shape, not a declared system type; Organization/Project/Meeting
  have no declaration. Somebody must own the roster.
- **D — LANDED (Theorem `36fe29d1a1`, UI `c33310e0`):** the registry declares a new
  valued `reference` mark (`InlineToolKind::Reference`, prose kinds, `expand: none`)
  whose value is the target serialized as a JSON string via `MarkValue::Text` — the
  schema-light path, so **no `MarkValue` structured variant and no canonical-schema
  change** (no stop-and-report fired). A **separate key from `mention`**: mention
  already carries an opaque record handle (`entity:known`) in the existing corpora
  and the Rust readback test, so two payload contracts in one key would make each
  reader wrong about the other. B1 encodes/decodes through
  `MarkConfiguration.referenceValue: 'json'` (`referencesOf` is the typed view);
  B2's `referenceKey` is generated from the projection; B3's `@` grammar places one
  in a single `transact`/undo group, looking up through the same native verbs Notes
  reads. Orchestrator re-run: doc-session all targets 0 failed, block-registry 30/0,
  UI 223/0. Follow-ups (not dropped): clicking a placed reference to open its target
  is TR-O07; `@Class/` narrowing + natural-date entries not ported (would pull the
  Markdown editor's ProseMirror modules into the engine bundle); no JS→Rust replayed
  corpus captured for this mark yet (round-trip proven by Rust reopen + exact-string
  JS test).
- **E. Transclusion pinning + recursion policy** (spec §8.3): `EmbedRef` has no
  revision pin; no recursion guard exists. Product decision.
- **F. Whether transclusion asserts a relationship** (§8.2: an ordinary mention
  does not assert WORKS_AT; embed→references edge is undecided).
- **G. Collection membership cardinality:** product rule today is one collection
  per document (`note-folders.ts:3-7`); spec §8.3 drag-into-collection implies
  possibly many. Decide before shaping the membership-assert verb.
- **H. `theorem-space::RelationshipAuthority`:** implement as a thin projection
  over the graph owner, or leave canvas-only? Implementing it as a durable owner
  puts graph authority in the canvas crate (substrate-upward violation).

## Resolved decisions (owner rulings) + delivery units

All A–H resolved by the owner; B/F/H adopted as recommended (engineering trio).

- **A — edge record support: YES.** Extend `theorem-linked-to/1` with a support set +
  an `Authored` justification (an authored assertion carries no model_version/score).
  Stored-contract migration at the link owner; one edge vocabulary, no second edge type.
- **B — occurrence locator:** extend `OccurrenceRecord` with a canonical TreeID locator
  alongside the Markdown `^id` span (coexist; keeps replay-upsert). Stage 5 backfill retires
  Markdown occurrences.
- **C — notes as objects, customizable classes:** notes become graph objects; classes are
  customizable. Person/Organization/Project/Meeting are the starting system types.
  **CRITICAL: custom types are treated the SAME as any other type — no system/custom
  special-casing** (uniform ownership, validation, edges, rendering). Owner:
  `rustyred-thg-schema` (`notes_classes`). The class system is generic/extensible like the
  block registry: a custom ObjectType is declared and behaves identically to a system one.
- **D — LANDED** (reference mark + @ grammar; Theorem `36fe29d1a1`, UI `c33310e0`).
- **E — transclusion: BOTH pinned and live**, with a recursion guard at projection keyed on
  `(node, revision)` depth. `source{target, pinnedRevision?}`; pinned resolves through the
  existing readRevision/pinned-history path.
- **F — an embed/view does NOT assert a relationship by default**; an explicit inline
  mention/reference does.
- **G — collection cardinality: MANY** collections per object. Migrate from the current
  one-per-doc filing rule; resolve the duplicate `IN_COLLECTION` authority (doc-store
  `DocCollection` vs commonplace `COLLECTION_LABEL`) to ONE meaning (stored-data migration).
- **H — `RelationshipAuthority`:** thin projection over the graph owner, not a durable
  canvas owner.

### Delivery units (dependency order; substrate-first, registry-driven, no special-casing)

| Unit | Scope | Depends on |
|---|---|---|
| S4-1 | **Class system** (`rustyred-thg-schema` notes_classes): notes as objects; generic ObjectType declaration; Person/Org/Project/Meeting system types + custom types uniform (same ownership/validation/edges). TR-O01. | — |
| S4-2 | **LANDED** (Theorem `bf5d545a4b`; decision-D schema fixture `bb65910c40`). **Edges + occurrences**: `theorem-linked-to/1` support set + Authored justification (A, additive — no second edge type, no stored record rewritten); `OccurrenceRecord` TreeID locator (B); reference/backlink edges via `commit_with_head` one batch; native references/backlinks routes (D). TR-O02/O03/O04 substrate+routes green at focused tests; **live TR-O oracles unbuilt → not_run**; TR-O02 relation-field edge unification deferred (non-additive stored-data migration at schema owner). See EVIDENCE.md G4. | S4-1 |
| S4-3 | **Transclusion + collection-view blocks**: registry `FieldType::Reference{target}` + `blk.transclusion.v1`/`blk.collection-view.v1` (Projection ReadOnly, FencedReference); pinned+live (E); recursion guard; embed does not assert edge (F). TR-O05/O06. | S4-2, X2a |
| S4-4 | **Collections many-cardinality**: membership-assert verb; many collections per object (G); resolve duplicate IN_COLLECTION authority (migration); collection-view source. TR-O07/O08. | S4-1, S4-2 |

Each: failing-first, pooled slot (default incremental), native typed routes (never MCP),
substrate no upward dependency, custom==system uniformity proven by a synthetic custom type.
Live TR-O oracles via the e2e runner (browser-harness available for UI closures).

## Naive-implementation traps (avoid)

Second registry (per-kind UI switch / TS reference-mark copy) instead of one
`BlockSpec` + `FieldType::Reference`; second membership authority (editor/doc-store
writing `IN_COLLECTION` again); hand-rolled reverse index (scan) instead of the
edge; substrate depending upward (planning in server/UI, or filing/commonplace
learning record types); MCP as the data plane; touching `theorem-blocks` (name
collision).
