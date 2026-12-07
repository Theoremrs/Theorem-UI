# IDE retirement matrix (IDE-034)

Case: attempt retirement of an old IDE workflow. Expected: the replacement matrix passes, and
missing provider, debug and extension behaviour remains explicitly supported elsewhere.

Outcome: **no workflow is retired by this change.** The old IDE entry point is untouched
(`src/routes/theia/$.ts`, `src/components/ide/ide-frame.tsx`, `src/routes/_chat/ide.tsx`, and the
Theia build under `ide/`). The matrix is the gate Slice D names (SPEC-THEOREM-IDE-0.1.md, "Slice D
— Extend and retire selectively"): editing, navigation, run/test, Git, recovery, accessibility,
extension needs and supported languages. A row is `replaced` only when the replacement has test
evidence for the workflow and nothing in the old workflow is left without an owner. Nothing here
has been used against a live Theorem host; every evidence file below is an in-process test or a
source file, and the "replaced" rows say what that does and does not cover.

## Where the old workflow lives

The old IDE is a browser-only Theia 1.76.0 application in `ide/`, with its own extension
`ide/theia-extensions/theorem-workspace` (the workflows below are the files of that extension) and
a look-and-feel extension `ide/theia-extensions/zed-look`. The root app serves it at `/theia` and
frames it in IDE mode. The replacement is the Rust workbench under `terminal/crates`, with the
TypeScript owners under `src/lib/workbench`.

## Status vocabulary

- `replaced`: the replacement covers the workflow and has evidence; the old path could go once the
  rest of the matrix agrees.
- `partial`: the replacement covers part of the workflow; the rest stays on the old IDE.
- `still supported elsewhere`: no replacement exists; the old IDE keeps the workflow and must not
  be removed for it.

## Matrix

| Old workflow (Theia extension file) | Replacement | Evidence | Status |
| --- | --- | --- | --- |
| Explorer and file system over the workspace (`theorem-file-system-provider.ts`, `directory-listing.ts`, `replace-entry.ts`) | Files panel over `src/lib/workbench/files` | `src/lib/workbench/files/files.test.ts`, `src/lib/workbench/files/directory-listing.test.ts`, `src/lib/workbench/files/replace-entry.test.ts`, `terminal/tests/ide_keyboard.rs` | replaced |
| Editing on a shared document: open, edit, save, per-client undo, conflicts (`theorem-editor-model.ts`) | Native editor panel over the documents port | `src/lib/workbench/documents/documents.test.ts`, `terminal/crates/workbench-editor/tests/editor.rs`, `terminal/tests/ide_keyboard.rs` | partial |
| Search across the workspace (`theorem-search.ts`, `search-rows.ts`) | Search panel over `src/lib/workbench/search` | `src/lib/workbench/search/search.test.ts`, `terminal/tests/ide_keyboard.rs` | partial |
| Run and tasks (`theorem-run.ts`) | Run panel over `src/lib/workbench/run`, source-bound `.nu` scripts | `src/lib/workbench/run/run.test.ts`, `src/lib/workbench/run/script.test.ts`, `terminal/tests/ide_keyboard.rs` | partial |
| Git status, stage, unstage, discard, commit (`theorem-scm.ts`) | Changes panel over `src/lib/workbench/scm` | `src/lib/workbench/scm/scm.test.ts`, `src/lib/workbench/scm/git-safety.test.ts`, `terminal/crates/workbench-changes/tests/panel.rs`, `terminal/tests/ide_keyboard.rs` | partial |
| Git blame (`theorem-blame.ts`, `blame-hunks.ts`) | Blame hunks in the scm owner | `src/lib/workbench/scm/blame-hunks.test.ts` | partial |
| Timeline and history (`theorem-timeline.ts`) | Document history port | `src/lib/workbench/documents/history.test.ts`, `src/lib/workbench/documents/history-port.test.ts` | partial |
| Terminals (`theorem-terminal.ts`, `terminal-profile.ts`) | Terminal panel over the workbench terminal owner | `src/lib/workbench/terminal/session.test.ts`, `src/lib/workbench/terminal/terminal-profile.test.ts`, `terminal/crates/workbench-process/tests/process.rs` | replaced |
| Problems and diagnostics (`theorem-diagnostics.ts`) | Diagnostics panel | `terminal/crates/workbench-ide/tests/diagnostics.rs`, `src/lib/workbench/language/feed.test.ts` | partial |
| Language features: hover, completion, format, rename, code actions (`theorem-language-features.ts`) | Language port and editor language panel | `src/lib/workbench/language/language.test.ts`, `terminal/crates/workbench-editor/src/panel/language.rs` | partial |
| Workspace connection, open-until-ready, error wording (`theorem-connection.ts`, `theorem-workspace-environment.ts`) | Environment owner | `src/lib/workbench/environment/environment.test.ts` | replaced |
| Recovery: reconnect, final-stream and missing-workspace wording (`workspace-recovery.ts`) | The same recovery module, copied verbatim into the workbench | `src/lib/workbench/environment/workspace-recovery.test.ts`, `src/lib/workbench/documents/local.test.ts` | replaced |
| Chat, delegations and Add to chat (`theorem-chat.ts`, `theorem-delegations.ts`, `ide-frame.tsx` link) | Conversation and delegations owners | `src/lib/workbench/conversation/conversation.test.ts`, `src/lib/workbench/delegations/delegations.test.ts` | partial |
| Keyboard and semantic access (Theia's own ARIA) | Semantic tree and overlay | `terminal/tests/ide_keyboard.rs`, `src/components/workbench/semantic-overlay.test.tsx` | partial |
| Call hierarchy (`theorem-call-hierarchy.ts`) | none in the workbench | `ide/theia-extensions/theorem-workspace/src/browser/theorem-call-hierarchy.ts` | still supported elsewhere |
| Grammars and the supported-language set (`theorem-grammars.ts`, VS Code built-in grammars loaded by `ide/applications/browser/package.json`) | none: the native editor has no grammar set recorded here | `ide/theia-extensions/theorem-workspace/src/browser/theorem-grammars.ts` | still supported elsewhere |
| VS Code extensions and the Markdown preview webview (`theiaPlugins` in `ide/applications/browser/package.json`) | none | `ide/applications/browser/package.json` | still supported elsewhere |
| Debugging | none | `ide/applications/browser/package.json` | still supported elsewhere |
| Providers beyond the workspace host (other search, language and Git providers) | none | `src/lib/workbench/search/providers.ts` | still supported elsewhere |
| Theme and layout look (`theorem-stone-theme.ts`, `zed-look`) | Workbench theme and dock | `src/lib/workbench/layout/layout.test.ts` | partial |

## Why each non-`replaced` row is not `replaced`

- Editing, search, run, Git, history, language and diagnostics are `partial`: the owners have
  in-process tests, and the native panels have model-level tests, but none of it has run against a
  live Theorem host, and the browser rendering of these panels has not been observed by this
  change except for the keyboard journey recorded in `docs/plans/evidence/ide-accessibility.md`.
- Accessibility is `partial`: the semantic tree and keyboard reach are tested at the model level,
  and screen-reader verification is blocked (no screen reader exists in the environment that
  produced this matrix). Theia's own accessibility behaviour was not compared.
- Chat is `partial`: the owners exist; the Add to chat link through the frame was not compared.
- The `still supported elsewhere` rows keep their old implementation in `ide/`; retiring the IDE
  entry point while they stand would remove them.

## Checking the matrix

`src/lib/workbench/ide-retirement-matrix.test.ts` reads this table and fails if a cited evidence
file does not exist, a status is outside the vocabulary above, or the provider, debug, extension,
call hierarchy and grammar rows are not `still supported elsewhere`. It checks that files exist,
not that the cited tests pass; run those with the commands in the evidence files themselves.
