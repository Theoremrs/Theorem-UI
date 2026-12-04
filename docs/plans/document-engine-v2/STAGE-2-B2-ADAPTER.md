# Stage 2 B2 — TheoremSchemaAdapter encoding (frozen from the B2-prep scout)

Status: frozen from a read-only scout bound Theorem@79973b5a3b / UI@1ddf9d60,
source-verified + six loro-crdt 1.19.1 runtime probes (engine facts, NOT Rust
behavior). B2 implements `TheoremSchemaAdapter` in `packages/document-engine`
consuming B1's public API + the X2 registry route. This freezes the encodings so
B2 does not re-discover or hand-roll them.

## Hard constraints (probed — do not be creative here)

- **Identity = TreeID, no logical id.** `SessionBlockId = TreeID` (lib.rs:82);
  `BlockData.id = node.to_string()` (blocks.rs:153); wire `block_id =
  block.to_string()` (product.rs:2780). NO `id` attr is stored. B2 must do the
  OPPOSITE of B1's plain adapter: `durableIdOfTreeId → tree` (never null);
  `initializeBlock` sets `kind` and **never writes an `id` attr** (writing one is
  destructive — `blocks::load` `clear()` erases every attr, blocks.rs:410-420);
  `newBlockId` OMITTED (TreeID is the id); `block-add` needs no caller id;
  `block-split` must NOT supply `newBlock`.
- **Marks are a DOCUMENT contract, generated not typed.** Style config persists
  in the snapshot; `mark()` with an unconfigured key THROWS; `configTextStyle`
  with a partial map REPLACES it (drift disables canonical marks). B2's
  `marks.styles` must be the registry's nine keys + registry expand values,
  GENERATED from the X2 effective registration. `text-style.ts` is the temporary
  mirror to delete (scripts/tests only). `referenceKey` is the registration's own
  valued `reference` mark (decision D, landed): the key is configured with
  `referenceValue: 'json'` because the canonical read path keeps string mark
  values.
- **`^id`/`span:` are a Markdown TEXT namespace, disjoint from TreeID** (TreeID
  contains `@`, the anchor charset excludes it). B2 preserves `^id` as ordinary
  text, never strips/rewrites it, never derives identity from it. Nothing to
  encode. `OccurrenceRecord` locator is Stage 4 decision B, not B2's.

## Encoding table (grounded)

| Seam | Encoding | Source |
|---|---|---|
| `schemaId` | `'theorem-blocks-v1'` (diagnostics) | — |
| `textOffsetSpace` | `'scalar'` (Loro native); editor passes UTF-16/UTF-8 explicitly, B1 converts | lib.rs:311-338; coordinates.ts:55-79 |
| `tree(doc)` | `doc.getTree('blocks')` after `enableFractionalIndex(0)` | lib.rs:46,191-198 |
| `text(doc,tree)` | `doc.getText(\`text:${tree}\`)` | lib.rs:344-346 |
| `attrs(doc,tree)` | `doc.getMap(\`attrs:${tree}\`)` | lib.rs:349-351 |
| `durableIdOfTreeId` | return `tree` | lib.rs:82 |
| `kindOf` | `attrs.get('kind')` else `'paragraph'`; legacy `type` only if owner wants W3 parity | blocks.rs:31,150-152 |
| `setKind` | `attrs.set('kind', kind)` | blocks.rs:196 |
| `attrsSnapshot` | mirror `blocks::attr_value` (registry fields only, typed; exclude `kind`); `checked`/`theorem.trash` per decisions | blocks.rs:422-447 |
| `marks` | the registry's ten keys + expand, GENERATED; `referenceKey` + `referenceValue: 'json'` from the declared valued `reference` mark (decision D) | tools.rs:108-195; marks.rs:87-130 |
| `resolveContainer` | `cid:root-text:{TreeID}:Text`→{tree,'text'}; `cid:root-attrs:{TreeID}:Map`→{tree,'attrs'}; else null (probed cids) | schema-adapter.ts:110-119 |
| `trashRoot(doc)` | resolve-or-create the `theorem.trash` root, return its TreeID; memoize+revalidate (B4 shape, no O(roots) re-scan) | lib.rs:251-303 |
| `isHidden(doc,tree)` | NEW hook (B1-extension): true for `theorem.trash`-marked nodes; session excludes them + descendants from the visible index | see below |

## B1 parked-subtree hook (B1-extension unit, spec §6.3 narrow extension)

B1's `rebuildIndex`/`rootIds`/`snapshot` currently index the trash marker root and
its parked children as ordinary blocks; canonical `blocks_in_order` excludes them
(lib.rs:460-494). Add an OPTIONAL generic `isHidden?(doc, tree): boolean` to
`SchemaAdapter` (absent = nothing hidden, plain adapter unaffected); the session
excludes hidden nodes AND their descendants from the visible index/patches;
`block-trash`/`restore` still work (a restored block becomes visible). Regression
test: hidden root+children excluded; park hides, restore shows; no Theorem imports.
B2 implements `isHidden` via the `theorem.trash` marker.

## Carried encoding decisions (grounded recommendations; owner confirm where noted)

- **`checked`:** canonical stores a JSON string of booleans in `attrs.checked`,
  absent when all-false (blocks.rs:465-475,514-538). Mirror `set_checked`/
  `checked_flags` incl. absent-when-all-false. Expose as a structured field with
  JSON-string semantics (recommended) — owner confirm.
- **Version precision (LIVE defect):** `apps.ts:170` does
  `Number(snapshot.summary.revision.position)` (unsafe coercion); SDK types
  position `number|bigint` with no bigint serializer. B2 rule: carry the received
  value verbatim, refuse with a named error when not a safe integer, NEVER
  round-trip through arithmetic. (TR-S03 sync owner owns the >2^53 guard.)
- **Undo origin prefix:** Rust excludes `theorem.inbound.` (lib.rs:187); B1
  excludes `remote`/`system`. B2 must add `theorem.inbound.` to
  `excludeOriginPrefixes` so local undo never undoes inbound work.
- **Commit seam:** the UI does NOT use `documents.transact` today (every write is
  `revise` with a whole snapshot). B2 exposes `exportUpdate()`/`subscribeUpdates`
  and commits ONLY incremental bytes through transact (`updatesBase64` +
  `expectedRevision{contentDigest,position}` + idempotencyKey). B3 closes the
  TR-B02/P01 gap. Snapshot bootstrap via `documents.snapshot` (apps.ts:162-201
  pattern: get → expected position/digest → verify → LoroDoc).

## Open dependencies / follow-ups

- **Reference marks (decision D, LANDED):** the registry declares a valued
  `reference` mark (`InlineToolKind::Reference`, prose kinds, `expand: none`)
  whose value is the target serialized as a JSON string, so it reuses the
  existing string-valued `MarkValue::Text` machinery — no `MarkValue` variant and
  no canonical-schema change. `@` uses this key rather than `mention`, because a
  mention's payload is an opaque record handle (`entity:known`) in the existing
  corpora and in the Rust readback test; two payload contracts in one key would
  make each reader wrong about the other. B2's `referenceKey` is generated from
  the projection, and B3's `@` grammar places one.
- **Park-vs-delete (Rust test needed, do NOT decide from the JS probe):** the
  scout's JS probe showed undo-of-delete restores the SAME TreeID with content,
  contradicting the lib.rs:229-236 comment ("fresh node, comes back empty"). Needs
  a Rust test to settle; B2 encodes `block-trash` as PARK (current Rust behavior)
  regardless. If park proves unnecessary, simplifying it is a separate decision.
- **Wire-attr divergence (confirm intended):** `ProductBlock.attributes` exposes a
  hardcoded key list (product.rs:2760-2766); registry fields (checked/rows/provider)
  never reach `DocumentBlock`. B2 reads attrs from the Loro doc (not the wire), so
  this does not block B2, but editor-vs-wire-snapshot comparisons will disagree.
