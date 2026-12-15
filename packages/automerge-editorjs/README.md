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
- `html.ts`, `tools.ts`, `binding.ts`: Editor.js as a view of the page. The binding diffs the DOM against
  the page and writes only the difference; remote and undo changes patch the touched blocks in place and
  keep the caret. Kinds without a browser tool are shown read-only and never written.
- `projection.ts` (prototype, TR-NC-015): projection-first opening. `projectPage` reads a page's visible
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
