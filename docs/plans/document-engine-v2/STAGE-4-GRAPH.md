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
| S4-3 | **Transclusion + collection-view blocks**: registry `FieldType::Reference{target}` + `blk.transclusion.v1`/`blk.collection-view.v1` (Projection ReadOnly, FencedReference); pinned+live (E); recursion guard; embed does not assert edge (F). TR-O07. | S4-2, X2a |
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

## Follow-up: canonical typed relation-field edges (TR-O02 tranche 2, design only)

Status: **design, not executed.** Tranche 1 landed the stored contract only
(`AuthoredLinkRecord::relation_field`, `linked_to_relation_identity_bytes`,
`linked_to_relation_edge_id`, the writer gate; old unqualified ids and records
unchanged). No writer emits the canonical shape yet, no migration ran, and no
TR-O row is claimed. The reason is that the cutover has **two live writers and
three live readers**, and doing one of them alone would leave a third permanent
encoding.

### Today's shapes

| | Legacy (`L`) | Canonical (`C`, tranche 1) |
|---|---|---|
| id | `record:relation:{from}:{field}:{to}` | `linked-to:sha256(…)` of `(schema, from, to, kind, relation_field)` |
| type | the field key | `LINKED_TO` |
| record | `{relation_field, object_type_id, declared:true}` | `theorem-linked-to/1` authored arm, `relation_field` set, `supports` empty |
| writer | `rustyred-thg-schema/src/providers/record.rs::relation_edge_writes` (`record:relation:`); retire = same id tombstoned | none yet |
| second writer | `theorem-record-form-runtime/src/session.rs::relation_edge_id` (`record-form-relation:`, `edge_type` from the relation definition; routed by `rustyred-thg-server/src/record_form.rs`) | none yet |
| readers | `providers/record/notes_verbs.rs::merge_records` (scans the `record:relation:` prefix, reads `edge.edge_type` as the property key), `observed.rs::observe` (groups outbound by `edge_type`) | `NeighborQuery::out(..).with_edge_type(LINKED_TO)`; the authored arms in `rustyred-thg-link::project` and `theorem-doc-store::note_links` |

### The one rule

The **record's relation field values remain the only write authority in every
phase**; an edge is a projection that makes the field traversable, never a second
claim. A document occurrence `AuthoredSupport` is evidence for a *reference*, not
for a field assertion, so a field edge's support set stays empty and the two
evidence spaces never merge. Both writers plan from the field values they already
have; the canonical planner is the shared point that turns that normalized
assertion into mutations.

### Phases (expand → sweep → contract)

**Phase 1 — expand (both writers, same batch, both shapes atomic).** For each
assertion a writer already emits, it writes `C` at the field-qualified id and
tombstones `L` for the same `(from, field, to)` in the *same* batch, with the
same record version guard. Reads become **C if live, else L** — an assertion is
never read from both, because the write retired `L`. No record property is
rewritten, so no record revision moves; only graph edges do. Rollback = stop
writing `C`: the next record write re-asserts `L` (reviving the tombstoned `L` id
and its stored first write version) and tombstones `C`; readers stay dual-shape,
so a rollback loses nothing. Each shape keeps its own first-write version, so a
revived edge cannot claim to have been created later than it was.

**Phase 2 — sweep (offline, non-destructive, resumable).** Walk each class's live
records; for every live `L` the record still asserts, write `C` + tombstone `L`
under the record's read version; for every live `L` the record no longer asserts,
tombstone it. A concurrent record write makes the guard fail and the entry is
retried, never forced. No property or record version changes. Readers keep the
`L` fallback until a tenant reports zero live `L` edges.

**Phase 3 — contract.** Drop the `L` fallback; `L` is no longer written or read.
The **old field filter still works as a query, not as an encoding**: the native
neighbor query translates a relation-field key to `edge_type = LINKED_TO` plus a
`properties.relation_field.field == <key>` predicate (and
the class, when two classes share a key). Locations of that translation: the app
db seam `src/lib/blocks/sandbox/db.ts` `DbNeighborFilter.edgeType` →
`src/lib/blocks/app-db.ts` `neighbors` (the block/Theorem-app capability), the
server's ad-hoc graph read `rustyred-thg-server/src/query_surface.rs`
(`edge_type` in the body, `:830`), and any Cypher traversal through
`rustyred-thg-cypher-engine`. Product UI has **no** hardcoded field-label
caller found in source: the object graph is React Flow's own renderer map
(`src/components/objects/object-graph.tsx:318`) over record properties, and
context resolution reads relation values from record properties
(`rustyred-thg-schema/src/context_resolve.rs`, `relation_ids`), not edges. A
Theorem app or block *can* pass a relation field key through the `neighbors`
capability, so that surface is the one to enumerate at the Phase 3 cutover rather
than assume empty. The `edgeTypes` discovery list drops the field label only after
the sweep.

### Record lookup for a record-target reference (needed by the same tranche)

A `{type:'record', id, class}` target is resolved and authorized **at the server
route** through the capability dispatcher, then the resolved canonical id/class
is handed to the commit intent. The schema owner's reusable check is
`rustyred_thg_schema::invoke_generated(&mut store, tenant, &ObjectType,
RecordVerb::FindOne, json!({"id": id}), &ProviderContext{tenant, can_write:false,
..})`: it resolves the class from the declared `ObjectType` (never caller JSON),
refuses `tenant_mismatch`, applies `node_has_record_scope` (label +
`tenant_id`), and reads live-only. It is **not** authorization, and
`theorem-doc-store` has no dependency on `rustyred-thg-schema`, so doc-store must
not duplicate that check; the route (which depends on both) resolves, authorizes,
then plans.

### Blockers that need an owner decision before Phase 1

1. **The second writer's field identity.** Schema's discriminator is
   `(object_type_id, field key)`; record-form's is its own `field.id` and its
   edges carry a relation definition. If record-form fields are schema-declared,
   both writers resolve to the same tuple and one identity works. If they are
   form-local (not declared), they are a different semantic and must not be
   collapsed into the schema identity; they need a `relation_definition_id`
   variant or to stay on their own shape. This decides whether there is one
   canonical shape or two.
2. **"The same edge" in TR-O02.** Tranche 1 makes the *field part of identity*:
   two fields naming one target are two relationships. If the owner instead wants
   one unqualified edge with a field list as support, the identity changes and
   tranche 1's pinned ids are the wrong target. Confirm before writing `C`.
3. **Per-field edge labels as a public traversal contract.** Phase 3 changes what
   `edgeTypes`/Cypher sees. The native query translation above preserves the
   filter, but any external consumer reading `edge_type` directly (not through
   the translated query) must be enumerated first.

### Preparatory seam and its tests

The shared planner is
`rustyred_thg_core::graph::linked_to::plan_relation_field_edge(assertion,
prior_canonical, prior_legacy)`: pure, no store access, returns the canonical
upsert plus the legacy tombstone (or the retirements when the assertion is gone).
It is not called by any writer in this tranche. Tests that define it — and that
Phase 1 must keep green: a fresh assertion writes only `C`; a live `L` becomes
`L` tombstone + `C` in one batch; replaying the same assertion is a no-op; a
retired field tombstones both; the canonical edge keeps `written_at_graph_version`
when a later explicit rejection downgrades or a legacy edge revives. Holding the
record field values as the only authority is what makes every one of those
properties checkable without a live store.

## Selected-block promotion (TR-O05/O06)

The current **Turn into Page** command is Milkdown-only. It splices Markdown
and leaves a wiki link; it neither preserves nested block identity and marks
through a canonical move nor asserts the native reference edge. Do not count
it, or agent-memory promotion, as the selected-block operation.

For a **document-backed class**, reuse `Vault::execute_staged`: validate source
revision and class, copy the selected subtree into a separate Loro lineage
(retaining structure and attributed provenance), and replace it in the source
with a canonical reference. Commit both heads and the replay receipt together
under the existing graph-root CAS. Do not fork the source snapshot to retain
the old TreeIDs: that would give two documents a common causal history.
Nested copy must account for every field and mark or refuse before publishing.

For a **record-backed class**, the decision is how the selected body is owned
and associated with the record. The current note-reference write path can
assert only document endpoints; the schema owner's record writer and the
document owner's writer would need to compose in the same staged operation
with a scoped record-target reference. Do not create a shadow document or
coerce a record id into a document id to make the current route accept it.
Undo is a new conditional operation that restores the origin and retracts
only its support. It must never delete an object that other documents now
reference. Neither class of promotion has mounted evidence yet.
