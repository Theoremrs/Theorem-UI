# @theorem/automerge-editorjs

Editor.js over a **page**: a `theorem.page` Automerge document (`automerge/1`), the format the Rust page in
`theorem-doc-session::page` writes and RustyRed's `DocumentProduct` admits. Slice 2a of
`docs/specs/nteract-consolidation-1.0` (TR-NC-008, TR-NC-009, TR-NC-011).

- `page.ts`: the page schema in JS, read and written exactly as the Rust page does it. Scalars are
  `ImmutableString`, integers `Int`, block text one `Text` object per block that is never replaced. A block
  is never deleted; it is trashed.
- `fractional.ts`: a port of `loro_fractional_index`, so sibling order keys are byte-identical across
  runtimes.
- `session.ts`: `PageSession`, the one place a page changes in the browser. Local edits record cursor-based
  inverses; remote bytes come in through `importRemote` only and are never undone (undo by origin).
  Operations: `insertText`, `deleteText`, `setMark`, `createBlock`, `moveBlock`, `trashBlock`,
  `restoreBlock`, `changeKind`, `setAttrs`, `undo` and `redo`.
  - Redo re-performs an undone step through the same operations, resolved by cursor against the page as it
    is then. A new local edit empties the redo stack; remote bytes do not. Changes carry their origin
    (`local`, `remote`, `undo`, `redo`) and the blocks they touched.
  - A short run of text (typing, up to 32 UTF-16 units) keeps a cursor per unit. A longer run (a paste)
    keeps its heads instead: undo and redo carry it through the block's text diff since then
    (`A.diffPath`), so what other origins inserted inside it stays and what they deleted is not deleted
    twice. On a 1,000-block page a 10,000-unit paste writes in ~12 ms and undoes in ~0.25 s, also after a
    peer edited the same block. (Resolving cursors on the outdated page instead took ~40 s: a cursor read
    at old heads costs time in proportion to the text.)
    A character outside the BMP is one Automerge element and two UTF-16 units under one cursor.
  - `changeKind` and `setAttrs` are each one undo step. They write only what the registration allows:
    a declared conversion, and `editable` fields of the declared type. Otherwise they refuse by name
    (`kind_unregistered`, `conversion_not_allowed`, `field_not_editable`, `field_required`, `field_type`).
    A conversion to a literal kind (code) clears the block's marks, and undo puts them back.
- `capabilities.ts`: `pageCapabilities(registration)`, what a page editor may do. It is derived from the
  native block registration (`GET /api/documents/v2/blocks`, `client.documents.blocks`) and this binding's
  tools and markup: editable kinds, marks, conversions and fields. A controller derives its actions from it.
- `html.ts`, `tools.ts`, `binding.ts`: Editor.js as a view of the page. The binding diffs the DOM against
  the page and writes only the difference. Every change it did not write itself (remote, undo, redo, or a
  controller's direct operation) patches the touched blocks in place and keeps the caret; a kind change
  replaces the block under its own id. Ctrl/Cmd+Z undoes, Ctrl/Cmd+Shift+Z and Ctrl+Y redo. Kinds without
  a browser tool are shown read-only and never written.
  - Editable kinds: paragraph, heading (`level`), quote (marks), code, divider, list (`style`) and
    checklist. Code is literal: it is
    drawn and read without marks (markup that reaches its DOM is written as text and drawn away), Enter
    writes a line break inside the block, and `language` is an attribute a controller writes with
    `setAttrs`, shown as `data-language`. A divider has no content; it is created, moved, trashed and
    restored as a block. A block the person makes with a tool is created as that tool's kind (`kindForTool`).
  - List and checklist items are the lines of the block's text, as the Loro session keeps them
    (`theorem-doc-session` `blocks.rs`), so a mark sits on its line; each line is one `<li>`, and Enter is
    the browser's own new item. A checklist's flags are the `checked` attribute, a list of booleans the
    page admits as storage of `items` (`page::field_for_attr`); `PageSession.setChecked` writes only the
    flags that changed, as one undo step, and a box click writes at once. The list's first write is one
    value, so two concurrent first ticks keep one side's; later ticks merge per item. A list or checklist
    that still carries a stored `items` attribute is drawn read-only (`toolOf`).
    The box is an empty `.page-check` span; the tool adds one `<style id="automerge-editorjs-checklist">`
    per document (`ensureChecklistStyle`) that sizes it and draws the tick as `::after`. Its rules sit in
    `:where()`, so a host's own `.page-check` rules override them.
- Splitting and joining blocks are not their own operations. Enter in the middle of a paragraph is a
  `deleteText` of the tail plus a `createBlock` of a new block holding it; Backspace at the start is an
  `insertText` into the block before plus a `trashBlock`. Both go through the session, as one undo step.
  Editor.js reports a removed block only after its 400 ms batch, so an explicit flush (before undo, redo
  or save) trashes every visible block the editor no longer holds without waiting for that event.
- An explicit flush reads only what changed. A MutationObserver on the editor marks each block whose DOM
  changed, and the block list when blocks were added, removed or moved; the flush parses those blocks and
  nothing else. It parses every block only when a change could not be placed in one, and counts that
  (`binding.flushStats()`: `incremental` / `full`). Drawing a remote or undo change reads the view's block
  order once, not per block.
- Remote bytes never draw over unreported typing. Editor.js reports typing up to 400 ms late; a peer edit
  to the same block in that window used to redraw the block from the page and lose the typing. The
  session now runs `onBeforeRemote` listeners before it applies remote bytes, and the binding flushes
  there when the observer has marked anything. The typing lands as the person's own operations (undoable
  alone), and the remote change merges with it. `binding.hasPendingEdits()` reads the same marks without
  parsing, so an undo control can show `session.canUndo || binding.hasPendingEdits()`. It can report true
  when the next flush then finds nothing to write, never false while something is unwritten.
  The moved text is new characters, so comments anchored to it do not follow (OD-NC-03, undecided).
- `projection.ts` (prototype, TR-NC-015): projection-first opening. `DeferredPage.subscribe` reports the
  phase, the revision and the refusal code while projected. `projectPage` reads a page's visible
  blocks, marks and head cursor as plain JSON; `editorBlocks` turns that into the same Editor.js data the
  binding paints, with no Automerge call. `DeferredPage` holds a projection until the session is hydrated:
  - every edit path is refused (`page_hydrating`) while the page is projected;
  - remote bytes that arrive before hydration are held, then applied through `importRemote`;
  - `hydrate` reports whether the painted projection is the session's revision (`same`), older (`ahead`)
    or showed changes the bytes lack (`behind`), and returns the session's own projection to re-render
    from when it is not `same`;
  - `attach(renderedCursor)` hands out the session only when the editor shows its current revision
    (`projection_stale` otherwise), because the binding writes the DOM's difference from the page.
- Where a projection is kept (a save-time cache, a worker, a server read) is not decided or built.

## Dependency contract

- **peer** `@automerge/automerge@3.5.0-nteract.1` (MIT), installed from the nteract release tarball and
  pinned by integrity in the app's `package.json`/`bun.lock`.
- **peer** `@editorjs/editorjs@2.31.7`.

### Loading Automerge's wasm

The package imports the bare `@automerge/automerge` and never initialises the wasm itself; the host does.
Under the `node`, `webpack` and default conditions that entry initialises itself. In a browser bundle, alias
the exact specifier (`/^@automerge\/automerge$/`) to `@automerge/automerge/slim` and, before the first
`loadPage`/`createPage`, `await initializeWasm(url)` with the URL of `@automerge/automerge/automerge.wasm`
(Vite: `?url`). Every entry of the fork shares one `low_level.js`, so that one call initialises what the
package uses. A Web Worker is a separate module graph and initialises its own copy. If nothing initialises it,
the first call throws `RangeError("Automerge.use() not called …")`. The fork's `browser` entry imports its
`.wasm` as an ES module and needs a bundler wasm plugin; the base64 entry adds about 4.9 MB of JavaScript.
The browser E2E (`scripts/e2e/automerge-editorjs.mjs`) loads it this way and fails if any self-initialising
entry reaches its bundle.

## Checks

```sh
bun test                                   # in this folder: page model, undo by origin, markup, mounted binding
PAGE_WIRE_BIN=<Theorem>/rustyredcore_THG/target/debug/examples/page_wire \
  bun scripts/wire-check.ts                # AT-NC-10 against the Rust page (Rust <-> JS bytes)
```

The two-peer browser proof against a real server is `scripts/e2e/automerge-editorjs.mjs` at the app root.

## Known limits

- Undoing a deletion restores the text, not marks that covered it.
- Nesting is drawn as indent; Editor.js has no nested blocks. A new or moved block joins the level of the
  block after it when that block is a child of the one before it.
- Comments crossing blocks (OD-NC-03) are not implemented: that policy is undecided.
- The projection prototype is not wired into the app: `mountPage` still paints from the session, so
  using a projection today means a read-only Editor.js from `editorBlocks`, then a remount once
  `attach` succeeds. Hydration itself (`A.load`, ~230 ms at 1,000 blocks) still runs on the main thread
  unless the caller moves it to a worker; edits stay refused for that long.
