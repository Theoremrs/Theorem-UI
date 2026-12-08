IDE-068 Markdown presentation journey, live mounted run (SPEC-THEOREM-IDE-0.1 rev 0.4)

Driver: scripts/e2e/terminal-ide-adapter/ide-068-markdown-journey.mjs, driving adapter.mjs over
theorem-ide-acceptance/1 against the local stack (scripts/e2e/stack.mjs). The workspace is the fail-closed
sandbox clone. Every row names the retained readback files (the *.json here) it was decided from.

Result: 26 held, 1 failed, 1 blocked (journey-summary.json; stdout in run.ndjson).

Bound to:
  - The served terminal wasm, read over HTTP:
    aba344d8c71e78779081ea4441e663f03686e117a2a3b1de923ceee4919e69dc. It equals the checkout and
    THEOREM_EXPECTED_WASM_SHA256.
  - UI feat/terminal-ide-0.3 e9f3fe4b. The candidate, spec and suite hashes are in the hello line of run.ndjson.

Failed (a product gap, not an oracle problem):
  "unsaved edits: the refusal says why (not saved), on the panel"
  The chord is refused and the draft is kept; both of those rows held. But the single-panel surface never
  shows the refusal text "This panel has changes that are not saved. Save or discard them before showing the
  document another way." (terminal/crates/workbench-core/src/presentation.rs). It reaches neither the drawn
  grid, the semantic overlay, nor the a11y tree. Three things cause this:
    - terminal/crates/workbench-core/src/view.rs, draw_frame: the SinglePanel branch returns before
      draw_notice.
    - terminal/crates/workbench-core/src/tree.rs, single_panel_semantics: it emits no notice node.
    - terminal/src/workbench.rs:758: model.set_notice_queue(false), so the host gets no notice either.
  An earlier run of this oracle matched a bare /not saved/. That pattern also matches the status line's
  "[kept on this device, not saved to the file]", so that run passed with no refusal shown. The check now
  matches the refusal's own words. That loose run was discarded, not retained here.

Blocked (wiring missing):
  The single-panel wasm Snapshot state ("revision": true) mounted from /code. /code reveals history in the
  React CodeEditorPane instead:
    - The pane is src/components/code/code-editor-pane.tsx.
    - EditorModule in src/components/pages/code-modules.tsx renders it and hides the live panel.
  So the wasm path is exercised only by the unit test
  terminal/src/workbench.rs a_single_panel_history_snapshot_never_remounts_as_a_writable_presentation.
  What was checked live is the history view /code does mount:
    - It shows the committed text in a read-only text area.
    - Its banner names the revision.
    - It has no writable input.
    - The live Markdown panel stays hidden.
    - Typing and the chords there leave the owner and disk bytes unchanged.

Positive control: ../markdown-journey-fault-prev-wasm/
  The same journey and binding, with one change: the served wasm was swapped for the previous build (sha
  aaa95197...d724). One command did the swap: it backed up the current wasm, copied the old one in, ran the
  journey, then restored the current wasm under an EXIT trap. The restored sha was verified as aba344d8...69dc,
  both on disk and over HTTP.
  The oracle failed (exit 1):
    - The wasm binding failed.
    - The .rs "no other way" description was absent.
    - The .md panel named no presentation.
    - Neither the F8 swap nor the F7 chooser happened, and the chooser was absent from the a11y tree.
  The journey then stopped on a TypeError in choose(), because there was no chooser title to type. The
  unsaved-refusal step is blocked in that run because Page was never reached.
