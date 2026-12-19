# @theorem/automerge-editorjs

Editor.js over a **page**: a `theorem.page` Automerge document (`automerge/1`), the format the Rust page in
`theorem-doc-session::page` writes and RustyRed's `DocumentProduct` admits. Slice 2a of
`docs/specs/nteract-consolidation-1.0` (TR-NC-008, TR-NC-009, TR-NC-011).

- `page.ts`: the page schema in JS, read and written exactly as the Rust page does it. Scalars are
  `ImmutableString`, integers `Int`, block text one `Text` object per block that is never replaced. A block
  is never deleted; it is trashed. A link mark's value is its href string; a Markdown link's title is not
  kept, as the Rust import does not keep it (`theorem-doc-session` `import.rs`).
  - An integer attribute is written as an `Int` key by key. Automerge's local view kept the `Int` wrapper
    (`{ value: 2 }`) for an `Int` inside an object assigned whole or pushed into a list until a later change
    touched it, so a heading created with `{ level: 2 }` read back as an object (the bytes were always an
    integer). `page.ts` now creates containers empty and fills them, pushes plain numbers into lists, and
    unwraps `Int`, `Uint`, `Float64` and `Counter` when it reads.
- `fractional.ts`: a port of `loro_fractional_index`, so sibling order keys are byte-identical across
  runtimes.
- `session.ts`: `PageSession`, the one place a page changes in the browser. Local edits record cursor-based
  inverses; remote bytes come in through `importRemote` only and are never undone (undo by origin).
  Operations: `insertText`, `deleteText`, `setMark`, `createBlock`, `moveBlock`, `trashBlock`,
  `restoreBlock`, `changeKind`, `setAttrs`, `setChecked`, `splitBlock`, `joinBlocks`, `batch`,
  `replaceDocument`, `undo` and `redo`.
  - `batch(label, fn)` runs `fn`'s operations as one undo step and one `onChange` (a Markdown shortcut: the
    text edit, the kind change and the marks undo together). Batches nest. If `fn` throws, what it wrote is
    reverted as further changes and the error is rethrown; the redo stack is left as it was. `fn` is
    synchronous (a returned promise is refused) and may not import remote bytes, undo, redo or replace the
    document. Redo of a step is itself one change. With `{ joinPrevious: true }` the batch joins the undo
    step still open (the typing just before a grammar step, until a pause, `closeGroup` or remote bytes
    close it), so one undo reverts both; with none open it starts its own, and it never reopens a closed
    step. The step closes when the batch ends unless `keepOpen` is set. The composer uses
    this for a typed code fence: the language word that follows can join the same undo step.
    A refused batch reverts only its own writes.
  - `splitBlock(id, at, newId, capabilities, { kind, attrs })` is Enter: the text after `at` (with the marks
    the new kind accepts) becomes a new block, a paragraph unless named, placed as the first child when the
    block has children and as its next sibling otherwise; a checklist's flags go with their lines.
    `joinBlocks(id, into, capabilities)` is Backspace at a block's start: `id`'s text and accepted marks
    are appended to `into` (a mark that grew from `into`'s end over the joined text is removed from it),
    `id`'s children move to its place, `id` is trashed, and the offset where its text begins is returned.
    Both are one undo step and refuse by name (`block_not_text`, `block_trashed`, `offset_out_of_range`,
    `join_into_own_subtree`, plus the attribute codes below). They need a kind whose registration is
    `textBearing` and editable.
  - `captureCursor(block, index)` returns an anchor (`{ block, cursor }`, an Automerge cursor on the
    character left of the caret) and `resolveCursor(anchor)` where it is now, after edits by anyone, undo
    and redo; null when the block is gone or trashed. When the character was deleted it resolves to where
    it stood; text inserted at the caret goes after it.
  - `replaceDocument(doc)` swaps in another page and clears both stacks: an import that must not be
    undoable (a composer's reset). Listeners get one change of origin `reset` naming every block of both
    pages. Use it for a page only this client holds: the new document is not a descendant of the old one,
    so a peer holding the old one cannot merge it. For a draft, `createPage` per reset is the intended use.
  - Redo re-performs an undone step through the same operations, resolved by cursor against the page as it
    is then. A new local edit empties the redo stack; remote bytes do not. Changes carry their origin
    (`local`, `remote`, `undo`, `redo`, `reset`) and the blocks they touched.
  - Undoing a deletion restores the text and the marks that covered it (unless the block's kind changed
    since). The restored characters are new Automerge elements; the session maps the deleted characters'
    cursors to them, so an older step (typing next to them, a mark over them), its redo, and a cursor
    anchor still find them.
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
- `capabilities.ts`: `pageCapabilities(registration)`, what a page editor may do. It takes the SDK's
  `DocumentBlocks` as it is (a field's `value` is a type name or `{ reference: { target } }`: `FieldValue`);
  a type test holds it to the vendored SDK. It is derived from the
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
- The person's Enter and Backspace in Editor.js are written as the difference Editor.js leaves in the
  DOM: Enter in the middle of a paragraph is a `deleteText` of the tail plus a `createBlock` of a new block
  holding it; Backspace at the start is an `insertText` into the block before plus a `trashBlock`. Both go
  through the session, as one undo step. A controller that handles those keys itself calls `splitBlock` and
  `joinBlocks` inside `binding.batch` instead.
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
- A host configures the editor through `mountPage`:
  - `tools` replaces a page kind's tool (named as in `PAGE_KIND_TOOLS`: `paragraph`, `header`, `pageQuote`,
    `pageCode`, `pageDivider`, `pageList`, `pageChecklist`; the setting is merged over the binding's), or
    adds an inline tool or block tune. A block tool under any other name is refused: it would be no page
    kind. A replacement gets the same data as the built-in tool and must support read-only mode.
  - A tool that draws its own DOM (CodeMirror, directive chips) calls `attachPageSurface(element, surface)`
    on its root (`surface.ts`). The binding then reads that block's text and marks through `surface.read()`
    and draws page changes through `surface.write(text, marks, flags)`, and never parses or patches that
    DOM; `surface.caret`/`setCaret` place the caret. `textOfData(data)` gives the tool its first state from
    the data Editor.js passes it. The element carries the attribute the binding compares for a redraw
    (`data-level`, `data-language`, `data-style`), as the built-in tool's does.
  - The binding replaces a block itself on a kind change or an attribute redraw (Editor.js 2.31.7
    `insert(..., replace)` / `update`), and Editor.js destroys a tool instance only on delete, so the
    binding calls the replaced instance's `destroy()` through `BlockAPI.call`. Editor.js's own listener
    for that block stays registered; its API does not reach it.
  - `editorConfig` passes further Editor.js settings (`placeholder`, `minHeight`, `inlineToolbar`,
    `autofocus`, ...). It may not name what the binding owns (`holder`, `data`, `tools`, `onChange`,
    `readOnly`).
  - `readOnly` starts read-only; `binding.setReadOnly(on)` toggles (turning it on writes pending edits
    first; Editor.js redraws every block on a toggle and the binding then draws each from the page), and
    `binding.isReadOnly()` reads it. Read-only writes nothing, keys included.
  - `binding.batch(label, fn, options)` writes pending edits, then runs `session.batch`. `binding.caret()` and
    `binding.setCaret(block, index)` read and place the caret by UTF-16 offset, through a surface when the
    block has one.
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

- Undoing a deletion does not restore marks when the block's kind changed in between (the marks the new
  kind accepts may differ).
- `tools` replaces the tools of the existing page kinds only. A new block kind needs its registration and a
  tool in this package; a host-only block tool would write a kind the page refuses.
- Nesting is drawn as indent; Editor.js has no nested blocks. A new or moved block joins the level of the
  block after it when that block is a child of the one before it.
- Comments crossing blocks (OD-NC-03) are not implemented: that policy is undecided.
- The projection prototype is not wired into the app: `mountPage` still paints from the session, so
  using a projection today means a read-only Editor.js from `editorBlocks`, then a remount once
  `attach` succeeds. Hydration itself (`A.load`, ~230 ms at 1,000 blocks) still runs on the main thread
  unless the caller moves it to a worker; edits stay refused for that long.
