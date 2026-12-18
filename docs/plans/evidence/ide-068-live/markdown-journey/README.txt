IDE-068 Markdown presentation journey, live mounted run (SPEC-THEOREM-IDE-0.1 rev 0.4)

Driver: scripts/e2e/terminal-ide-adapter/ide-068-markdown-journey.mjs, driving adapter.mjs over
theorem-ide-acceptance/1 against the local stack (scripts/e2e/stack.mjs, dev server on :3102). The
workspace is the fail-closed sandbox clone. Every row names the retained readback files (the *.json here)
it was decided from.

Result: 27 held, 0 failed, 1 blocked (journey-summary.json; stdout in run.ndjson).

Bound to:
  - The served terminal wasm, read over HTTP:
    90cf375ea2a3ab1485d083202b90f961e7bce84b64898598bb885604731aeb37. It equals the checkout and
    THEOREM_EXPECTED_WASM_SHA256 (release build of theorem-ui d75f4653).
  - The hello line of run.ndjson records the UI/host/termide commits and the candidate, spec and suite hashes.

Change from the previous run (../markdown-journey-e9f3fe4b-notice-missing/, 26 held, 1 failed):
  "unsaved edits: the refusal says why (not saved), on the panel" now holds. d75f4653 draws the notice in
  the single-panel frame and puts it on the semantic tree. The oracle matches the refusal's own words, not
  the status line's "not saved to the file".

Blocked (wiring missing, unchanged):
  The single-panel wasm Snapshot state ("revision": true) mounted from /code. /code reveals history in the
  React CodeEditorPane (src/components/code/code-editor-pane.tsx, rendered by EditorModule in
  src/components/pages/code-modules.tsx while it hides the live panel). So the wasm Snapshot path is
  exercised only by the unit test
  terminal/src/workbench.rs a_single_panel_history_snapshot_never_remounts_as_a_writable_presentation.
  What was checked live is the history view /code does mount (rows 22-25).

A first attempt of this run was blocked by infrastructure: the dev server reloaded the page during a read
("Execution context was destroyed"), because vite.config.ts had just changed. It recorded one check (the wasm
binding) and was discarded; this directory is the retry, run unchanged.

Positive control: ../markdown-journey-fault-prev-wasm/ (an older wasm fails the oracle) still applies.
