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

| Export                                                              | Job                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SchemaAdapter`                                                     | Addresses an existing Loro schema: block tree, per-block text/attrs, kind, durable identity, marks, container→block resolution, optional trash root.                                                                                                                                                   |
| `createPlainSchemaAdapter` / `PlainLoroSchemaAdapter`               | Reference adapter: `LoroTree` + per-node text/attrs, `text:{TreeID}` / `attrs:{TreeID}`.                                                                                                                                                                                                               |
| `LoroEditorSession`                                                 | Wraps `LoroDoc` + adapter. Costed operation vocabulary, one commit per transaction group, projection batches, incremental update bytes, Loro `UndoManager`, cursor anchors, metrics.                                                                                                                   |
| `Operation` union                                                   | `text-insert`, `text-delete`, `block-split`, `block-join`, `mark`, `unmark`, `block-add`, `block-move`, `block-trash`, `block-restore`, `block-kind`, `block-attrs`, `reference-place`, `reference-remove`, `structured-field`. Offsets carry an explicit `OffsetSpace` (`utf16` / `scalar` / `utf8`). |
| `SessionRefusal`                                                    | Named recoverable refusal (`stale-base`, `cycle`, `offset-splits-codepoint`, `unknown-kind`, …) with `applied` count.                                                                                                                                                                                  |
| `EditorBridge`                                                      | Binds an Editor.js instance: identity map, gesture routing, inbound projection to affected views only, echo suppression, caret anchoring, composition deferral, undo key ownership.                                                                                                                    |
| `mountEditorJs`                                                     | Mounts Editor.js over a session with registry-derived tools and hydrates from the model (never `editor.render()`).                                                                                                                                                                                     |
| `NativeTool` / `ParagraphTool`                                      | Base for native transactional tools plus one reference tool.                                                                                                                                                                                                                                           |
| `adaptTool` / `defineAdaptedTool` / `normalizeAdaptedData`          | Compatibility adaptation for third-party tools: affected-block capture, minimal diff, causal base, verified merge or named refusal.                                                                                                                                                                    |
| `IdentityMap`                                                       | Reversible durable ↔ presentation id mapping (derived, never random per mount).                                                                                                                                                                                                                        |
| `computeMinimalTextDelta`, `toUtf16`, `fromUtf16`, `snapToBoundary` | Explicit coordinate conversion helpers.                                                                                                                                                                                                                                                                |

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
   block text or a random per-mount value). Editor.js block ids are derived
   (`ejs-<durableId>`), so the mapping is reversible and survives reopen, move
   and kind change.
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
7. **Nesting.** The canonical tree is authoritative; a nested view is another
   `mountEditorJs({ session, scope })` over the same session, with the same undo
   history and no child snapshot.

## Instrumentation

`session.metrics` counts whole-document reads (`fullSnapshots`), bounded block
reads, index scans, transactions, operations, imports, patches, undo/redo and
unidentified nodes. `bridge.metrics` counts authored operations, presentation
writes, block-scoped `BlockAPI.save()` captures, suppressed echoes, caret
transforms and conflicts. Tests assert these numbers, so a hidden whole-document
path becomes a failing test rather than a review opinion.

## Commands

```sh
bun install              # package-local lockfile (the repo root is not a workspace)
bun test                 # 40 component tests (DOM via happy-dom)
tsc --noEmit             # strict typecheck of src + tests
node scripts/check-dependency-boundary.mjs
node scripts/prepare-example.mjs   # pack + install the independent consumer
bun run --cwd examples/independent-consumer start
```

## Decisions, seams and limits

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
