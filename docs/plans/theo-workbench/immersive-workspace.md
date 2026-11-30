# Immersive agent workspace: implementation record

Implements [SPEC-THEOREM-IMMERSIVE-AGENT-WORKSPACE-1.0](SPEC-THEOREM-IMMERSIVE-AGENT-WORKSPACE-1.0.md), which extends [SPEC-UNIFIED-AGENT-EXPERIENCE-1.0](SPEC-UNIFIED-AGENT-EXPERIENCE-1.0.md) §3.3. The acceptance criteria (§11) are recorded as `IAW-AC-01` to `IAW-AC-20` in [acceptance-cases.json](acceptance-cases.json). Each case says what was observed and what was not.

Branch `claude/vibrant-darwin-yrkrry`. Tested revision for this record: `01acaa3`.

## Milestones

| Milestone | Commits | What it delivers |
| --- | --- | --- |
| M1 Immersive foundation | `17476bb`, `55f7d41` | The full workspace drops its sheet, inset and shadow. Pane controls (split, maximize) are semantic buttons in each tab strip. Seams are drawn by the page, one `SEAM` wide, with a margin column at each side, and can be dragged from the page. |
| M2 Direct interaction | `9eb7954` | Tabs can be carried onto another pane's tabs or to a pane's side. A double press names a tab, and the layout keeps the name. Closing only detaches. Choosing a session another pane shows focuses that pane. A changed layout is kept once it settles, and only after the account record has been read. |
| M3 Appearance | `8259fc1` | Terminals are restyled at three levels: application (Settings > Appearance > Terminal), workspace and pane (a right-click on a tab, or the `panel.appearance` / `workbench.appearance` actions). Cursor shape and blink, type, and ANSI colours derived as the Rust terminal derives them. |
| M4 Presence | `26b6739` | Theo's existing face is carried over the grid by soft placement constraints: the working surface, the pointer, the caret, strips, text occupancy and other representations. Modes are free, still and hidden; reduced motion means still. |
| M5 Multi-agent | `6bcc45b` | The layout geometry names each pane's bound resource. A roster relates agents to panes only through recorded bindings. Each other agent gets a mark drawn as its profile's representation kind. Running and waiting come from the organization read. Companions settings have a row per agent. |
| M6 Continuity and performance | `01acaa3` | Per-tick terminal output is bounded and fair across sessions. A tab's terminal views restore by identity, without duplicates. Presence idles while the page is hidden. |

## Ownership and contracts

- **The core owns the layout document.** That covers the split tree, tab names, the workspace's appearance record (`"appearance"`) and each tab's appearance record (`Tab.appearance` in `workbench-dock`). The pane record travels with its tab when the tab is carried. The page never stores these records separately.
- **The page resolves appearance and hands palettes back.**
  - `WorkbenchAppearance` reads `appearance_overrides()` and resolves application → workspace → pane over the ladder palette (`lib/workbench/terminal-appearance`).
  - It sends the results with `set_workspace_palette` / `set_pane_palette` / `set_cursor`, and writes edits with `set_workspace_appearance` / `set_pane_appearance`.
  - The Rust terminal stays the authority for drawing. Restyling sends no session effect.
- **The presence layer is read-only.**
  - It reads `layout_geometry` (each `PaneView` carries an optional `resource`, e.g. `{type:"conversation", project, thread}`), `cell_size` and `occupied`. It turns occupancy recording on with `set_presence` only while a representation is in free mode.
  - It renders the `[data-face-perch="workspace"]` perch that `components/face/driver` carries the face to, plus `[data-workbench-mark]` marks. It takes no pointer input and no focus, and it owns no terminal or session.
- **Agents relate to panes only through recorded bindings.**
  - A conversation pane (`theo`, `side-chat`) shows a conversation. That conversation addresses the agent the person chose for it (`useChosenAgent`), or else the primary.
  - Terminals are never an agent's, and nothing reads terminal output to place or describe an agent (§7.5).
- **Terminal views per browser tab.** `terminal_views()` / `restore_terminal_views()` reuse an available panel bound to the same terminal resource, so restoring twice gives the same panes. The process pane then attaches by identity on tick.

## Decisions taken during the work

- **One face.** Theo's face is the primary agent's while its profile keeps the `theo` kind. Another agent that chooses `theo` is drawn as a mark. If the primary chooses another kind, no face goes to the workspace.
- **Mode keys.** The primary keeps the presence key `theo`, so a mode set before M5 still applies. Other agents are keyed by agent ID.
- **What a mark shows.** A mark shows only two states, waiting (a review or approval reason) and working (an active run), both from the organization read. Each is given in words in its accessible label and as a glyph, never by colour alone. Failures stay in the activity surface and are not repeated on the mark.
- **Character pictures.** A character's picture loads only from an `https` reference. Anything else falls back to the mark with an initial.
- **Placement order.** The face is placed first, and each mark keeps apart from those already placed.
- **Per-tick budget.** A tick hands panes at most `PTY_TICK_BUDGET` (256 KiB) of terminal output, one frame from each session in turn (`PtyQueues::pop_fair`). The remainder waits in its session's bounded queue. Paths that must flush first (a reset, a resize, an exit, an open) still drain everything.

## §9 performance: where each requirement lives

| Requirement | State | Where |
| --- | --- | --- |
| Incremental rendering | Implemented | Ratatui buffer diff and the Ratzilla DOM backend. `Core::step` redraws only when the model is dirty or a repaint or theme change says so (`terminal/src/workbench.rs`). |
| Bounded work per frame | Implemented (M6) | Per-session and total PTY queue bounds (`workbench-core/src/queue.rs`) plus `PTY_TICK_BUDGET` with fair popping (`update.rs`). |
| Coalesced resize and visual updates | Implemented | The core resizes at most once per frame. The PTY keeps one resize in flight. Font remeasure and dock ResizeObservers coalesce through rAF. |
| Independent terminal subscriptions | Implemented | One adapter port and one PTY queue per session. Panes on the same session share its stream. |
| Bounded scrollback | Implemented | `SCROLLBACK_LINES = 2000` (`workbench-vt/src/screen.rs`). |
| Suspension of hidden rendering | Partial | Only a group's active tab is drawn. A hidden workbench stops its frame loop (`set_visible`). Hidden tabs still parse their output, so a returning tab is current. |
| Reduced animation when inactive | Implemented | Presence does not reconsider placement while `document.hidden`. The browser pauses rAF loops for hidden pages. |
| No model inference for movement | Implemented | Placement is a pure cost function (`lib/workbench/presence`). |
| No full rerender for output or movement | Implemented | Presence state lives in its own component. Terminal output reaches only the panes bound to its session. |

## Limitations

- **Live acceptance not run.** No case was run against signed-in owners in this work. The story fixture and deterministic tests are recorded as such in the acceptance file.
- **Test output is not highlighted semantically.** No structured test-result event exists, and terminal text is not reinterpreted.
- **Presence does not avoid selections.** Selection geometry is not yet exposed to the presence layer.
- **Custom palette tokens don't reach the terminal.** The appearance system's custom palette state tokens do not feed the terminal roles; the terminal override is the application-level path.
- **Font family needs an available font.** A chosen font family applies only if it is installed or loaded.
- **No multi-agent screenshot.** Marks need an organization serving several agents and conversations addressed to them, which the story fixture does not provide, so they are verified through DOM tests only.
- **Pre-existing failures, unrelated to this work.**
  - Failing before the first workspace commit:
    - `responses-section.test.tsx` (no QueryClient in its render);
    - `original-view.test.tsx`.
  - Failing for other reasons:
    - the R16 cross-tab database test;
    - `drift.test.ts` wire types.
  - Order-dependent failures in a whole-repo `bun test` run that pass alone: `publication`, `hosted-app`, `sandbox/display`, `api-slice2`, `runs-api`.
  - `theo::tests::the_face_reserves_the_first_cells_of_the_status_row_and_nothing_else_moves` failed once and then passed in 12 of 12 reruns.
