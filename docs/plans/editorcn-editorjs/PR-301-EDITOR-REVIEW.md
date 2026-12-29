# Editorcn implementation review

This describes the follow-up to Theorem-UI `61038ebba` after integrating main at `72b63198a`. The initial S0 record describes an earlier checkout. It is historical context.

## Where changes belong

- Keep shared selection UI in `packages/editorjs-cn`. The package uses Base UI, Lucide and host-provided theme tokens. Use the action descriptors to expose a command. The toolbar, overflow menu and keyboard paths share the same controller.
- The composer adapter projects the existing draft. Formatting and link edits must use its draft session. Only the composer submits a message. A field in a portalled menu can bubble React events to the composer, so Enter handling also checks DOM containment.
- Notes use the mounted Automerge page binding. Register a block through the existing page capabilities and its host tool. Do not infer writable fields from the rendered block. A document block and an embedded slice may expose different operations.
- Editor.js owns block DOM and can replace a block during reconciliation. Its small inline decorations use the shared button variants and the existing observer. Menus and dialogs belong to React. Keep every lookup scoped to the owning editor, including inside transclusions.
- Selection offsets in a list are different from offsets in its stored text. Keep the original revision, block order and character identities when creating a proposal. An annotation's display location after an accepted edit is separate from permission to apply a proposal. If the target cannot be verified, stop and ask for a fresh selection.
- Xanadu pinned comments have a plain-text contract. The shared textarea and buttons preserve that contract and keep drafts isolated by pin and revision. Rich comment storage would need an owner change.

## Verification and limitations

Run the package tests, dependency boundary check and standalone consumer check from the package directory. Run application tests from the repository root with the app's patched Editor.js. The test resolver follows the same React and Editor.js instance policy as Vite.

For browser testing, use an isolated stack with a compatible Automerge server. A backend returning another canonical format can show a saved read-only projection in Notes. Verify that the visible page editor mounted before testing. The chat composer can remain mounted in a hidden pane.

The two-peer test in `scripts/e2e/automerge-editorjs.mjs` exercised simultaneous edits, a block move, conflict retry, protected fields, unknown kinds and local undo against the running server. The move retained block identity. AT-NC-05 remains blocked on a direct Xanadu block target in the paired Documents API. The success of the other steps does not close that row.

The local browser stack used a context stand-in. It cannot demonstrate live provider submission or microphone behavior. Chromium touch emulation cannot establish iPhone software-keyboard behavior. Actual screen-reader and human visual acceptance, admission of every registered object by a compatible backend, the complete interruption matrix and a matched performance comparison remain separate release checks.

## December 29 follow-up

The first H1, reading column, metadata and grouped insert menu follow the supplied writing references within Theorem's existing shell. Group names describe commands enabled by the mounted profile. The keyboard hints stay outside the scrolling list. Compact selection controls use the available pane width. Keep the touch targets large even when the rail has to stack vertically.

The production build used the existing unchanged WASM artifacts. The final local run passed 94 Editorcn tests, 124 focused app tests and 25 real Chromium checks for insertion, toolbar sizing, focus and keyboard access. The separate composer harness passed 43 checks. The paired stack also returned a dictation status 404 and a terminal service 503. Browser evidence covers light and dark presentation, enlarged text, touch emulation, and focus in the Add note field. The final Better Design spacing check hit the monthly limit, so automated design review remains incomplete.

When changing annotations, repeat Apply, Undo and Redo with identical quotes in two blocks and a collaborator typing before the original quote. The accepted annotation should stay on its block while a stale pending edit remains disabled. The tests in `page-asks.test.tsx` cover that distinction.
