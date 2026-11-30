# IDE accessibility evidence (IDE-028)

Case: operate edit, search, Git and run keyboard-only and with a screen reader. Expected: reachable
without a pointer, with coherent focus and semantic names.

**Screen-reader verification: blocked.** No screen reader (NVDA, JAWS, VoiceOver, Orca) exists in
the environment that produced this evidence, and none was run. Nothing below says the workbench is
accessible to a screen-reader user. What is evidenced is keyboard reach, focus coherence and
semantic names at the model level, plus one browser keyboard journey over a fixture host.

Implementation revision: parent `c3c2598986de` plus the working-tree changes of this commit.
Runtime: Linux 6.18 container, 4 cores, cargo 1.96.1, Bun 1.4.4, Chromium 158.0.8127.36 (Playwright).

## Where the semantic tree is

`theorem_workbench_core::semantics(&Model) -> SemanticTree`
(`terminal/crates/workbench-core/src/semantics.rs`, `tree.rs`). Nodes carry a role (mapped to ARIA by
`Role::aria()`), a name, state (focused, selected, description), actions with titles, text and
selection, and `SemanticTree::validate()`. The browser renders it as ARIA DOM in
`src/components/workbench/semantic-overlay.tsx`, whose `act` and `activate` send actions back.

## 1. Model-level keyboard tests (observed)

`terminal/tests/ide_keyboard.rs`, driven through `Model`, `update`, `view` and `semantics` with
only `Msg::Key` (no `Msg::Pointer` is used). After every key and every owner answer,
`terminal/tests/common/mod.rs::Bench::coherent` checks: the tree validates; exactly one tab holds
focus and it is the focused panel's tab; every named role has a name; every action has a title.

| Test | What it reaches by keyboard |
| --- | --- |
| `edit_by_keyboard_only_files_to_open_to_type_to_find_to_save` | Ctrl+Alt+E, filter, Enter (open), type, Mod+F (find), Mod+S (save, after the edit is acknowledged) |
| `search_by_keyboard_only_picker_to_query_to_result_to_open_at_line` | Ctrl+Alt+T, "More tools", filter "search", query, Enter, a host page, Down, Enter opens the file at the line |
| `git_by_keyboard_only_changes_chord_to_status_to_stage` | Ctrl+Alt+G, status, Down, `s` emits the stage request |
| `run_by_keyboard_only_picker_to_name_and_command_to_start` | picker, "More tools", "run", name, Tab, command, Enter configure, start |
| `every_operation_has_a_chord_or_a_picker_row_and_a_name_in_the_registry` | each operation has a default chord or a picker row, and a name in the registry |

Search, Diagnostics and Run output have no chord of their own; they are reached through the picker
(Ctrl+Alt+T, five Downs to "More tools", Enter, filter, Enter). That is reach, not a shortcut.

Command: `cd terminal && cargo test --offline --test ide_keyboard`. Observed: 5 passed, 0 failed.

TypeScript overlay: `bun test src/components/workbench/semantic-overlay` observed 77 pass, 0 fail
across 4 files.

## 2. Browser keyboard pass (observed, with limits)

`/ide` does not mount the workbench here. The dev server answers the page shell, then
`/api/chat/v1/organization` and `/api/chat/v1/projects` return 503 with
`{"title":"Theorem backend is not configured","code":"theorem_unconfigured","detail":"Set THEOREM_API_URL in .env"}`.
The body held only the text "Theorem" and no `[role]` element. There is no Theorem backend or
sign-in available, so the real route could not be driven.

What did run is the story oracle's keyboard journey, which mounts the real wasm workbench over a
fixture host (stories render under `import.meta.env.DEV`):

```
bun x vite dev --port 3000                       # in one shell
STORY_ORIGIN=http://localhost:3000 node scripts/story-oracle.mjs interact workbench-keyboard-journey
```

Two environment faults had to be worked around, recorded exactly:

- Playwright launch failed: `Executable doesn't exist at /opt/pw-browsers/chromium_headless_shell-1248/...`
  (playwright-core wants build 1248; 1243 is installed). Worked around with a scratch directory of
  symlinks `chromium-1248` -> `chromium-1243` and `chromium_headless_shell-1248` ->
  `chromium_headless_shell-1243`, and `PLAYWRIGHT_BROWSERS_PATH` pointing at it.
- `node_modules` as a symlink broke nitro (`Cannot find module /node_modules/vite/dist/node/module-runner.js`,
  `/` answered 503); a hard-linked copy of `node_modules` fixed it. The wasm bundle needed
  `cargo install wasm-bindgen-cli --version =0.2.127 --locked` then `sh terminal/build.sh`.

Observed: 114 checks, 110 true, 4 false, and "no pointer event reached the page during the
journey" true. The journey covers the picker, the Files tree, opening and editing a document, the
Changes diff, pane resize and move, an approval, the terminal, an unsent draft surviving, and
paste and copy. It does not cover Search or Run output; section 1 covers those.

The 4 false checks are all in step 12, after moving a panel with Mod+Alt+Shift+Left and after
moving it back:

- `12 a moved panel keeps focus: focus is drawn (the Changes tab is in the mark colour, bold)`
- `12 a moved panel keeps focus: the focused row is in the mark colour, bold, on the panel or one lighter selected surface`
- `12 moved back, still focused: focus is drawn (the Changes tab is in the mark colour, bold)`
- `12 moved back, still focused: the focused row is in the mark colour, bold, on the panel or one lighter selected surface`

These are visual focus-mark checks. The same journey's semantic focus checks ("focus is in", "focus
is never lost") are true at those steps, so the failure is the drawn mark after a panel move, not
lost focus. It is a finding against IDE-028's "coherent focus" in the drawn sense and is not fixed
here (no rendered UI change was made).

## What is not evidenced

- Any screen reader announcing the tree: blocked, none available.
- Search, Git and Run driven by keyboard in a real browser against a host: not run, no host.
- High-contrast, zoom and reduced-motion behaviour of the IDE panels: not examined.
