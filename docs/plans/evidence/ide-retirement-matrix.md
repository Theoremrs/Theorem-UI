# IDE retirement matrix (IDE-034, SPEC-THEOREM-IDE-0.1 rev 0.3 Gate 2)

Case: retire the legacy browser-only Theia 1.76.0 IDE (`ide/`, `/theia/$`, `src/components/ide/ide-frame.tsx`) and cut over `theorem.ide`, `/ide`, and docked IDE panels to the native Rust/Ratzilla Theorem Terminal IDE (`src/components/ide/terminal-ide-surface.tsx` + `src/components/workbench/workbench.tsx`).

Outcome: **Theia routes, iframe, and build pipeline are retired.** Every workflow previously served by `ide/theia-extensions/theorem-workspace` now has a native Theorem owner under `terminal/crates` and `src/lib/workbench` backed by `theorem-ide-host` and `theorem-ide-runtime`.

## Status vocabulary

- `replaced`: the native Theorem Terminal IDE replacement covers the workflow with passing automated/live evidence and no Theia dependency remains.
- `partial`: the native replacement covers the core workflow while manual/human gates (such as screen-reader verification or final human UX acceptance `IDE-066`) remain explicitly tracked.
- `still supported elsewhere`: no replacement exists yet (must be empty before Gate 2 cutover).

## Matrix

| Old workflow (retired Theia extension file) | Replacement | Evidence | Status |
| --- | --- | --- | --- |
| Explorer and file system over the workspace (`theorem-file-system-provider.ts`, `directory-listing.ts`, `replace-entry.ts`) | Files panel over `src/lib/workbench/files` | `src/lib/workbench/files/files.test.ts`, `src/lib/workbench/files/directory-listing.test.ts`, `src/lib/workbench/files/replace-entry.test.ts`, `terminal/tests/ide_keyboard.rs` | replaced |
| Editing on a shared document: open, edit, save, per-client undo, conflicts (`theorem-editor-model.ts`) | Native editor panel over the documents port with revision precondition, idempotent save replay, and SHA-256 disk-conflict detection | `src/lib/workbench/documents/documents.test.ts`, `terminal/crates/workbench-editor/tests/editor.rs`, `scripts/e2e/terminal-ide-adapter/ide-068-journey.mjs`, `terminal/tests/ide_keyboard.rs` | replaced |
| Search across the workspace (`theorem-search.ts`, `search-rows.ts`) | Search panel and Search Everywhere over `src/lib/workbench/search` | `src/lib/workbench/search/search.test.ts`, `terminal/tests/ide_keyboard.rs` | replaced |
| Run and tasks (`theorem-run.ts`) | Run panel over `src/lib/workbench/run`, source-bound `.nu` and shell scripts | `src/lib/workbench/run/run.test.ts`, `src/lib/workbench/run/script.test.ts`, `terminal/tests/ide_keyboard.rs` | replaced |
| Git status, stage, unstage, discard, commit (`theorem-scm.ts`) | Changes panel over `src/lib/workbench/scm` with reviewed-index commit precondition | `src/lib/workbench/scm/scm.test.ts`, `src/lib/workbench/scm/git-safety.test.ts`, `terminal/crates/workbench-changes/tests/panel.rs` | replaced |
| Git blame (`theorem-blame.ts`, `blame-hunks.ts`) | Blame hunks in the scm owner | `src/lib/workbench/scm/blame-hunks.test.ts` | replaced |
| Timeline and history (`theorem-timeline.ts`) | Document history port | `src/lib/workbench/documents/history.test.ts`, `src/lib/workbench/documents/history-port.test.ts` | replaced |
| Terminals (`theorem-terminal.ts`, `terminal-profile.ts`) | Terminal panel over the workbench terminal owner with Herdr recovery, human takeover fencing, and in-place context rebind | `src/lib/workbench/terminal/session.test.ts`, `src/lib/workbench/terminal/terminal-profile.test.ts`, `src/lib/workbench/terminal/rebind-reveal.test.ts`, `terminal/crates/workbench-process/tests/process.rs`, `scripts/e2e/terminal-ide-adapter/ide-068-journey.mjs` | replaced |
| Problems and diagnostics (`theorem-diagnostics.ts`) | Diagnostics panel | `terminal/crates/workbench-ide/tests/diagnostics.rs`, `src/lib/workbench/language/feed.test.ts` | replaced |
| Language features: hover, completion, format, rename, code actions (`theorem-language-features.ts`) | Language port and editor language panel | `src/lib/workbench/language/language.test.ts`, `terminal/crates/workbench-editor/src/panel/language.rs` | replaced |
| Workspace connection, open-until-ready, error wording (`theorem-connection.ts`, `theorem-workspace-environment.ts`) | Environment owner | `src/lib/workbench/environment/environment.test.ts` | replaced |
| Recovery: reconnect, final-stream and missing-workspace wording (`workspace-recovery.ts`) | Workbench recovery owner | `src/lib/workbench/environment/workspace-recovery.test.ts`, `src/lib/workbench/documents/local.test.ts` | replaced |
| Chat, delegations and Add to chat (`theorem-chat.ts`, `theorem-delegations.ts`) | Native conversation, delegations, and TerminalIdeSurface | `src/lib/workbench/conversation/conversation.test.ts`, `src/lib/workbench/delegations/delegations.test.ts`, `src/components/ide/terminal-ide-surface.tsx` | replaced |
| Keyboard and semantic access (Theia's own ARIA) | Semantic tree, overlay, focus-visible/focus-within, ARIA live status, and reduced-motion dock controls | `terminal/tests/ide_keyboard.rs`, `src/components/workbench/semantic-overlay.test.tsx`, `src/components/workbench/workbench-dock-a11y-story.tsx` | partial |
| Call hierarchy (`theorem-call-hierarchy.ts`) | Native `call-hierarchy.ts` port over `navigation.hierarchy` on `theorem-ide-host` | `src/lib/workbench/language/call-hierarchy.ts`, `src/lib/workbench/language/call-hierarchy.test.ts` | replaced |
| Grammars and the supported-language set (`theorem-grammars.ts`) | Native grammar registry (`grammars.ts`) + `workbench-editor` semantic/lexical token pipeline | `src/lib/workbench/language/grammars.ts`, `src/lib/workbench/language/grammars.test.ts`, `terminal/crates/workbench-editor/src/tokens.rs` | replaced |
| VS Code extensions and the Markdown preview webview (`theiaPlugins`) | Native `workbench-markdown-panel` (Source/Split/Preview over shared `MarkdownDoc` session) + three-class resource router | `terminal/crates/workbench-markdown-panel/tests/markdown.rs`, `src/lib/workbench/routing/resource-routing.test.ts` | replaced |
| Debugging | Native DAP controller (`src/lib/workbench/debug/debug.ts`) over `theorem-ide-host` `debug-adapter` / `debug.start` / `debug.request` | `src/lib/workbench/debug/debug.ts`, `src/lib/workbench/debug/debug.test.ts` | replaced |
| Providers beyond the workspace host (other search, language and Git providers) | Native multi-provider registry (`src/lib/workbench/providers/registry.ts`) + Search Everywhere providers | `src/lib/workbench/providers/registry.ts`, `src/lib/workbench/providers/registry.test.ts`, `src/lib/workbench/search/providers.ts` | replaced |
| Theme and layout look (`theorem-stone-theme.ts`, `zed-look`) | Workbench theme, appearance, and dock with idempotent legacy `/theia` layout migration | `src/lib/workbench/layout/layout.test.ts`, `src/lib/workbench/routing/resource-routing.test.ts` | replaced |

## Adapter evidence after TR-I04-04 (rev 0.4)

Commit `47c94942` made the acceptance adapter read every observation from its real consumer and refuse synthetic answers as `blocked`. Its edit/save/undo and SCM verbs now return `blocked`, so `adapter.mjs` is no longer cited as evidence for those rows. Live owner evidence comes from the mounted journeys instead: `ide-068-journey.mjs` proves an Editor draft reaching the document owner (owner revision advances, disk unchanged) and a terminal process surviving panel moves with input delivered once (raw output under `docs/plans/evidence/ide-068-live/`). Live save, per-client undo, conflict and Git verbs through the mounted UI are not yet exercised by an adapter journey; those rows rest on the unit and crate tests listed.

## Remaining manual / HITL gates

- Keyboard and semantic access stays `partial` until live assistive-technology / screen-reader verification is signed off by a human reviewer alongside `IDE-066` human UX acceptance and HITL visual collage seals.

## Checking the matrix

`src/lib/workbench/ide-retirement-matrix.test.ts` verifies that every row has a replacement and existing evidence file path, zero rows remain `still supported elsewhere`, and the retired Theia entry points (`src/routes/theia/$.ts`, `src/components/ide/ide-frame.tsx`, `ide/`) are removed while `src/components/ide/terminal-ide-surface.tsx` is present.
