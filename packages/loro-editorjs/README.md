# @theorem/loro-editorjs

Generic **Loro ↔ Editor.js** binding core: one transactional edit path, identity
that survives moves and reopen, affected-block projection patches, adapter-based
schema addressing, native and adapted tool bases, and local undo — with no
Theorem application code inside it.

This is the Stage 2 generic binding from
`docs/plans/document-engine-v2/STAGE-2-BINDING.md` (unit B1), implementing spec
§6.1–§6.4 for a _generic_ consumer. The Theorem-specific adapter, registry
projection and mounted Notes slice live in `@theorem/document-engine` (B2/B3).

## Dependency contract (TR-B01)

The package is publishable on its own and imports nothing else:

- **peer** `loro-crdt@1.19.1` — one module instance is mandatory (Loro is WASM;
  two copies break `instanceof` checks inside `UndoManager`).
- **peer** `@editorjs/editorjs@2.31.7` — the chosen surface.

No Theorem internals, auth, RustyRed, canonical schema or `src/` imports; no
second CRDT schema. `scripts/check-dependency-boundary.mjs` enforces that,
`test/independent-consumer.test.ts` runs a packed-tarball consumer that uses only
this package + Editor.js + Loro + the plain adapter.

## Quick start

```ts
import { LoroDoc } from 'loro-crdt'
import EditorJS from '@editorjs/editorjs'
import {
  LoroEditorSession,
  ParagraphTool,
  createPlainSchemaAdapter,
  mountEditorJs,
  offset,
} from '@theorem/loro-editorjs'

const doc = new LoroDoc()
const session = new LoroEditorSession({
  doc,
  adapter: createPlainSchemaAdapter({ kinds: ['paragraph', 'heading'] }),
})

const bridge = await mountEditorJs({
  session,
  holder: document.getElementById('editor')!,
  EditorJS,
  nativeTools: [{ kind: ParagraphTool.kind, tool: ParagraphTool }],
})

session.insertText({ block: 'intro', at: offset(5, 'utf16'), text: '!' })
```

## Public API

| Export                                                              | Job                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SchemaAdapter`                                                     | Addresses an existing Loro schema: block tree, per-block text/attrs, kind, durable identity, marks, container→block resolution, optional trash root, optional hidden-subtree hook.                                                                                                                                                               |
| `createPlainSchemaAdapter` / `PlainLoroSchemaAdapter`               | Reference adapter: `LoroTree` + per-node text/attrs, `text:{TreeID}` / `attrs:{TreeID}`.                                                                                                                                                                                                                                                         |
| `LoroEditorSession`                                                 | Wraps `LoroDoc` + adapter. Costed operation vocabulary, one commit per transaction group, projection batches, incremental update bytes, Loro `UndoManager`, cursor anchors, metrics.                                                                                                                                                             |
| `MarkConfiguration`                                                 | What a schema says about marks: the `styles` map (key → expansion), `referenceKey`, and `referenceValue` — `'object'` (the payload is the mark value) or `'json'` (it is the target serialized as a string, for a schema whose mark values are scalars). A caller always hands over a `Reference`; `session.referencesOf(block)` parses it back. |
| `Operation` union                                                   | `text-insert`, `text-delete`, `block-split`, `block-join`, `mark`, `unmark`, `block-add`, `block-move`, `block-trash`, `block-restore`, `block-kind`, `block-attrs`, `reference-place`, `reference-remove`, `structured-field`. Offsets carry an explicit `OffsetSpace` (`utf16` / `scalar` / `utf8`).                                           |
| `SessionRefusal`                                                    | Named recoverable refusal (`stale-base`, `hidden-block`, `cycle`, `offset-splits-codepoint`, `unknown-kind`, …) with `applied` count.                                                                                                                                                                                                            |
| `EditorBridge`                                                      | Binds an Editor.js instance: identity map, gesture routing, inbound projection to affected views only, echo suppression, caret anchoring, composition deferral, undo key ownership.                                                                                                                                                              |
| `mountEditorJs`                                                     | Mounts Editor.js over a session with registry-derived tools and hydrates from the model (never `editor.render()`). `children: true` draws each block's children as a scoped view; `indent: true` owns Tab/Shift+Tab.                                                                                                                             |
| `NativeTool` / `ParagraphTool`                                      | Base for native transactional tools plus one reference tool.                                                                                                                                                                                                                                                                                     |
| `adaptTool` / `defineAdaptedTool` / `normalizeAdaptedData`          | Compatibility adaptation for third-party tools: affected-block capture, minimal diff, causal base, verified merge or named refusal.                                                                                                                                                                                                              |
| `IdentityMap`                                                       | Reversible durable ↔ presentation id mapping (derived, never random per mount).                                                                                                                                                                                                                                                                  |
| `ChildrenRegions` / `CHILDREN_ATTR`                                 | The child views of one bridge: one region per presented block that has children, `<div class="loro-children" data-block-children="<block id>">`, each holding a scoped `EditorBridge` over the same session.                                                                                                                                     |
| `computeMinimalTextDelta`, `toUtf16`, `fromUtf16`, `snapToBoundary` | Explicit coordinate conversion helpers.                                                                                                                                                                                                                                                                                                          |

## Guarantees and how they are enforced

1. **One transaction path.** Every operation goes through
   `session.transact(ops, ctx)`: validate → apply → `doc.commit({ origin })`. The
   origin carries the namespace (`local` / `remote` / `system`) and the
   transaction group, so one gesture is one commit and one undo step.
2. **No whole-document work on edit paths (TR-B02/P01).** The bridge never calls
   `editor.save()` or `editor.render()` and never asks Editor.js to render the
   document. Hydration is one explicit `session.snapshot()` (counted in
   `session.metrics.fullSnapshots`), and every later change is an
   affected-block patch. `BridgeMetrics.wholeDocumentSaves` /
   `wholeDocumentRenders` stay at 0; tests also monkey-patch `editor.save()`,
   `editor.render()` and `editor.blocks.render()` and assert zero calls during
   typing, split, paste, move, remote import and undo.
3. **Stable identity.** Durable ids come from the adapter (never array index,
   block text or a random per-mount value), and every read, refusal and
   projection patch addresses a block by that id. A node the adapter cannot name
   yet is reported as its `TreeID` only until the adapter can: identity that
   arrives late (a redo re-creating a node before its attribute map is projected,
   a peer assigning identity in a later update) replaces that provisional answer
   instead of being cached away, and one node never holds two records. Editor.js
   block ids are derived (`ejs-<durableId>`), so the mapping is reversible and
   survives reopen, move and kind change.
4. **Explicit coordinate spaces.** Operation offsets declare `utf16`, `scalar`
   or `utf8` and are converted once with Loro's own `convertPos`; offsets that
   would split a code point are refused instead of throwing from WASM.
   Projection patches are UTF-16 because the DOM is.
5. **Inbound never echoes.** Patches carry a source; applying them is wrapped in
   suppression with per-block bookkeeping, and an adapted capture that arrives
   for a block we just wrote is dropped after its payload is compared with the
   model (no timing race).
6. **Undo is local.** Loro `UndoManager` with `excludeOriginPrefixes` for remote
   and system origins and a fixed peer for the session's lifetime; the DOM and
   plugins never keep a competing stack (`beforeinput` `historyUndo`/`historyRedo`
   and ⌘Z/⌘⇧Z are consumed and routed to the session).
7. **Nesting is a view of the same session (opt-in).** The canonical tree is
   authoritative; a block's children are drawn in a region at its foot
   (`[data-block-children]`), holding another `mountEditorJs` over the **same**
   `LoroEditorSession` with `scope` set to that block — one document, one outbox,
   one undo stack, no child snapshot. Levels are created only for a block the
   model says has children (and closed when it stops), they follow the tree on
   every structural patch (never per keystroke), a caret that a move takes out of
   one scope is put back by the scope that holds the block now, and disposing the
   mount takes every level with it. No kind is involved: a kind registered later
   nests with no code, and each level's tools are the same registry-derived
   registrations. A host opts in with `children: true`; a presentation that cannot
   nest is never silently asked to.
   - The region is appended inside the block's own Editor.js content wrapper, so a
     level starts at its parent's content edge and the sheet adds only the indent
     step. `CHILDREN_ATTR`/`CHILDREN_CLASS` are the public selectors.
   - Keys typed in a child view stay there: the region stops `keydown` in the
     bubble phase, because Editor.js binds its own block gestures (Enter,
     Backspace, Tab, `/`) on each block holder and a nested editor's events bubble
     through the parent's.
   - `indent: true` reads Tab/Shift+Tab at the mount's holder in the capture
     phase — before Editor.js's own Tab-to-next-block — and moves the block the
     key was typed in under its previous sibling / out from under its parent, as
     one session transaction. A control (a checklist box, a button, a field), a
     key from another view's region, and a tool that keeps its text in its own
     editor (whose deepest editable is not the block's element) are left alone.
   - A scoped `hydrate()` reads its parent's children, not the document: k levels
     cost k bounded reads instead of k whole-document ones.
8. **The tool owns the whole typed gesture.** A native tool applies every typed
   change itself, so Editor.js is kept out of the keys it would otherwise act on:
   `enableLineBreaks` makes Editor.js skip its own Enter (which splits
   `BlockManager.currentBlock` and moves the caret from a module that never saw
   the model — a second, unauthored block beside the tool's own). An empty
   text-bearing block renders one `<br>` so a caret has a line to sit on and
   `setCaretOffset` can put it there, and a gesture that adds a block (a split, a
   divider's following line) moves the caret into the block it made.

## Instrumentation

`session.metrics` counts whole-document reads (`fullSnapshots`), bounded block
reads, index scans, sibling scans for visibility translation, transactions,
operations, imports, patches, undo/redo and unidentified nodes. `bridge.metrics`
counts authored operations, presentation writes, block-scoped `BlockAPI.save()`
captures, suppressed echoes, caret transforms and conflicts. Tests assert these
numbers, so a hidden whole-document path becomes a failing test rather than a
review opinion.

## Commands

```sh
bun test                 # 82 component tests (DOM via happy-dom)
tsc --noEmit             # strict typecheck of src + tests
node scripts/check-dependency-boundary.mjs
node scripts/prepare-example.mjs   # pack + install the independent consumer
bun run --cwd examples/independent-consumer start
```

Run these from this directory with the repository root already installed
(`bun install` there). `loro-crdt` and `@editorjs/editorjs` are PEERS: the root
install provides them, and the package has no node_modules of its own. Both the
source and the independent consumer import `loro-crdt/base64` — the same entry the
host app uses — because the bare entry loads a second WASM build beside it. Do not run
`bun install` in this directory inside the repository — it would install a
package-local `loro-crdt`, and the WASM CRDT keeps state per module instance, so
the second copy makes every document operation refuse (the root's tests and this
package's would each get a different one). A standalone clone of this package is
the case where a package-local `bun install` is right, and then it installs the
peers itself.

## Decisions, seams and limits

- **A removed node takes its subtree with it.** The tree diff reports only the
  root of a removed subtree, so the projection drops the descendants from the
  index and emits one `block-removed` per visible descendant, ancestors first —
  the same rule that excludes a hidden subtree. Dropping records is the
  projection's job alone: an apply path may add or update index records so later
  operations in the same transaction see a true index, but it never removes one,
  which is why a removal can always be reported by durable id.
- **Hidden subtrees are an optional schema hook, not a binding feature.** A schema
  that keeps deleted blocks, rather than removing them, parks them under a marker
  root inside the same `LoroTree`. `SchemaAdapter.isHidden?(doc, tree)` lets such
  a schema say "this node is bookkeeping, not a block": the session then excludes
  that node and all of its descendants from `rootIds`/`childIds`/`subtreeIds`,
  `blockIds()`, `snapshot()`, cursor anchors and projection patches, and refuses
  edits addressed to a hidden block with `hidden-block`. Absent hook = nothing is
  hidden, so a plain schema and every existing consumer are unaffected. The
  binding learns only "not a block"; it never names or imports the marker (TR-B01).
  - `trashRoot` keeps its meaning. `block-trash` parks under it, `block-restore`
    brings the block back out (a parked block is reachable for restore only), and
    parking/restoring projects a `block-removed`/`block-inserted` for the block
    and each descendant, so a view learns that it left the visible model.
  - Indices stay honest. Patch indices, `BlockSnapshot.index` and the `index` an
    operation accepts are **visible order**, and they describe the state a change
    departs from (the same convention as the tree diff's `oldIndex`). Hidden
    siblings are skipped when translating to and from the container's order, so a
    parking root between two blocks never shifts them or swallows an append. With
    nothing hidden the translation is the identity — no patch field changes and
    `metrics.siblingScans` stays 0. A schema that does hide nodes pays one
    sibling walk per translated index (bounded by that sibling list, counted in
    `metrics.siblingScans`): that is the cost of reporting visible order, and it
    is the one place a follow-up could add a position index if B2 measures it
    hot.
  - Visibility is evaluated when a node is indexed (session open, remote import,
    create) and on every tree-topology change (move, park, restore, undo). A
    schema must therefore establish its marker before parking blocks under it —
    the resolve-or-create shape of `trashRoot`. Marking an already populated
    subtree afterwards does not retroactively hide its descendants.
- **loro-crdt 1.19.1 has no `doc.transact()`.** Transactions are auto-committed;
  the session wraps ops in `doc.commit({ origin })`, and events fire on commit.
- **`blocks.update()` recreates the tool instance.** Native tools therefore
  project their own DOM; adapted tools use it only for inbound block-scoped
  reconciliation (documented tradeoff of Editor.js's public API).
- **Editor.js copies tool configuration**, so tools resolve their bridge through
  a slot id registry, not a live object reference.
- **Adapted capture is region-scoped.** A capture is trusted only for the text
  region it changed; if that region moved under a concurrent remote edit, the
  session refuses with `stale-capture` and keeps the payload recoverable — never
  a full-block replacement.
- **Split copies marks** through `sliceDelta`/`applyDelta`; join appends the
  source delta onto the target and removes the source node (undo restores it).
- **Undo lifetime** is the session: it is in-memory only. Durable history is the
  owner's responsibility (documents v2 revisions), and no restart persistence is
  promised here.
- **Version vectors** are exposed as Loro reports them; guarding counters beyond
  `Number.MAX_SAFE_INTEGER` belongs to the sync owner (Stage 3).
