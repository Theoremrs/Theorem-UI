# Theorem — Extend the inline terminal into an immersive workspace

**Date:** 2 December 2026  
**Status:** Corrected product and implementation direction; application changes and runtime acceptance are not performed by this document.  
**Priority:** First redesign to consume the design framework being developed by Gemini.  
**Scope:** Preserve the original inline command terminal and the current Pi agent-terminal treatment; connect them to the immersive workbench.

## 1. Governing decision

The original inline terminal remains the everyday experience inside a conversation. A deliberate activation opens the same work in an immersive terminal workspace. The expanded space can contain other agents, terminals, an IDE, Git, Nushell applications, artifacts, and Simulation Studio when the user opens them.

The user should recognize the small terminal immediately after expansion. Its content, identity, appearance, and useful state continue. Expansion gives that work room and brings additional capabilities within reach.

Theorem remains the containing application. This is a working surface inside it. Returning restores the conversation and the inline terminal. A separate activity-management application is not required for this journey.

This correction governs presentation and navigation wherever older documents conflict. Existing resource authority, authorization, lifecycle, revisions, receipts, and portability contracts remain effective.

## 2. Evidence and the source of the drift

The user supplied the original 23 November recording and five 2 December screenshots. The recording was inspected through sampled frames, including running, successful, quiet, and failed command states. The screenshots were inspected as supplied; no live application was exercised.

The original recording shows a compact terminal frame containing a command, elapsed/status information, and useful output. Short commands occupy short blocks. Running output is visible; a successful command can fold to its command line; a failure retains its diagnostic. The same fixture and renderer remain in the repository. [S1] [S2]

The new screenshots show another hierarchy around the work: Agent activity, scope controls, a Work index, repeated task titles, an Open work/reorder/remove row, and a coverage disclosure. Source inspection confirms that expanding this interface retains the same Activity renderer and enlarges its placement. It also keeps composer clearance in the expanded placement. The compact form supplies no work content to the renderer. [S3] [S4]

The older Unified Agent Experience specification contributed to this result: UX-03, DR-02, and WS-01 prescribed a selected surface beside a stable overview; CP-01/02 made selection and opening separate steps. Those requirements were too prescriptive about management UI and insufficiently explicit about preserving the original terminal. The corrected unified specification replaces those clauses.

The source inspection here is pinned to Theorem-UI commit `6c4edda5dbbca2322aad72a5f3074a195f893c80`. It establishes implementation structure, not the build or commit running in the supplied screenshots. The new Gemini framework branch and its completion state were not independently identified.

## 3. The intended interaction

There are two primary presentations. The optional drawer is an additional placement, not a mandatory intermediate step.

| Presentation | Visible experience | User action |
| --- | --- | --- |
| Inline | The existing compact terminal in its conversation/tool-call context, with its real command or agent content and restrained status treatment. | Inspect/copy output, fold it, or activate a small Open workspace affordance. |
| Immersive workspace | The existing application rail and working panes filling the remaining area. The originating work is selected and recognizable. | Type directly into a supported terminal or agent input; open another working surface beside it; return to the conversation. |
| Optional drawer | The same work in a smaller bottom or side presentation, chosen deliberately or restored from a saved preference. | Continue using the conversation alongside it, expand, or close the view. |

### Inline preservation

Retain the existing frame, content-sized width, type treatment, output rendering, copy behavior, and useful folding policy as the visual baseline. Integrate the expansion affordance into the existing header without adding another toolbar or a mandatory metadata row.

Single activation of that affordance opens the workspace. Keyboard and touch have equivalent actions. Output selection and copying keep their ordinary meaning; text clicks and double-click word selection must not unexpectedly navigate. The existing output-disclosure action remains distinct from workspace expansion.

The original command component is a command-output view. An agent activity that has no command must show actual agent/task content through its appropriate existing presentation. It must not fabricate a shell command or an interactive PTY to fill the space.

A global work count may remain an optional shortcut for finding background work. It must not replace the inline terminal or become the required route through an activity list.

### Expansion

Open directly onto the originating work. With one work surface, use the available area for that surface. With a saved arrangement, reveal the originating work without discarding the arrangement. Additional agents appear through a deliberate open-beside action or an already selected layout; new background work does not automatically divide the user's screen.

Use the existing Pi agent terminal as the agent working pane. Preserve its transcript, tool output, text treatment, and direct input. Raw terminal sessions remain available as their own supported views.

The full workspace fills the application content area beside the retained rail. The ordinary conversation composer is outside this presentation, with its draft preserved. The optional drawer continues to respect composer clearance because the conversation is still being used alongside it.

Returning restores the prior conversation position, expansion state, and appropriate focus target. The run continues or shows its actual result. Closing, hiding, expanding, and restoring never silently restart or stop execution.

### Additional capabilities

The user can open another agent terminal, a file, a diff, Git, a Nu application, an artifact, or Studio through existing commands and contextual actions. Each becomes useful content within the same workspace. Local IDE file tabs, a Git view, or Studio parameters appear when relevant to that application.

The first expanded view does not need to display every capability. A single terminal must already feel complete. Several panes use tight seams, shared typography, and restrained boundaries; they do not each acquire an extra enclosing dashboard.

## 4. Composition rules

1. **Work owns the area.** A pane contains the actual terminal, editor, result, or application. Management information appears when requested or when it changes the meaning of the current work.
2. **One identity treatment per pane.** Use a concise existing terminal/pane header where needed. Avoid repeating an assignment as list entry, detail title, agent title, and transcript title before content begins.
3. **One boundary per split.** Retain the approved inline frame. In the workspace, use the existing split system's seams and minimal pane boundaries, without nested boxes around every label and action.
4. **Direct input.** A focused, authorized terminal or agent input accepts ordinary typing and paste. There is no separate global workspace composer.
5. **Tools appear locally.** Finder, scope selection, layout actions, diagnostics, and management details belong in contextual controls or an optional picker/inspector. They do not form a permanent Activity shell.
6. **Truth stays visible where relevant.** Failed commands, stale output, read-only records, and unavailable operations retain concise local explanations. Inventory coverage is available when browsing that inventory; it does not require a permanent What this view cannot see footer around every terminal.
7. **Stable arrangement.** Background output and lifecycle changes do not steal focus, reorder panes, resize the workspace, or scroll over inspected history. Real empty terminal space is acceptable.
8. **Existing appearance is canonical.** Resolve palette, highlighting, typography, focus, motion, and geometry through the shared user-editable framework. Do not introduce a presence-only theme or redraw the Pi terminal into a new visual language.

The default workspace has the application rail and work panes. It has no compulsory global title, scope-tab row, run-management column, avatar column, attention queue, or shared composer. A requested tool can still have its own useful local controls.

## 5. What “the same work” requires

The original command component's props contain command text, output, exit code, and state. They do not themselves carry an authoritative command-call, run, or agent identity. Reusing the renderer is necessary but does not establish execution continuity. [S2]

Bind expansion at the existing tool-call/resource adapter to the canonical command call and, where applicable, parent run, agent session, terminal session, workspace, and originating conversation. Reuse existing identifiers and owner operations. Do not create another registry or infer a target from a label, command text, or pane position.

| Originating work | Expansion behavior |
| --- | --- |
| Live command with an associated interactive terminal | Reattach/reveal that supported terminal and the command's position in its agent context. |
| Live command without an interactive PTY | Continue showing its actual output and status; offer the parent agent's supported input separately and clearly. |
| Completed command | Open the retained command result and its context. A rerun is an explicit execution action. |
| Existing agent terminal or side chat | Reveal the same agent/session and preserve its current input and history state. |
| Saved or disconnected observation | Preserve the record and mark its observation state. Do not present it as a live editable terminal. |

Presentation changes preserve the applicable state: session/run identity, stream cursor, scrollback anchor or explicit live-follow state, selected output, unsent draft, caret, editor selection/undo, and local application state. A geometry change may reflow text, so use a meaningful content anchor rather than assuming identical pixel scroll offsets.

One logical session can have several views without a new execution. Reparenting or remounting a renderer is an implementation choice; owner-backed state must survive it. Passive previews do not resize a PTY. Active views use existing provider-backed input/resize semantics.

Human typing, paste, or direct manipulation fences subsequent conflicting agent writes to that target until explicit handback, following SDK §11.3. Selecting or copying output does not pause work. Same-user interactive views remain supported without adding an artificial exclusive, expiring human lease. Previously accepted commands retain their actual outcomes.

The current thread-observation fallback constructs a snapshot from saved messages. It can remain useful for observation, but it is not proof that draft, live input, or terminal-session continuity survives expansion. [S3]

## 6. Theo and other durable agents

The agent presence accompanies the work. Theo remains the expressive face/eyes; Kit remains separate. An agent can have a user-defined name, appearance, characteristics, and capabilities without acquiring a permanent avatar column or profile panel in the working surface.

Keep one logical presence per agent/session across the view transition. It can stay near its current work, move across a seam, or express attention elsewhere. Do not create another character because another view of the same work opens.

Presence must not move layout, steal focus, or obscure the caret, selected text, IME composition, menus, or resize targets. Reduced motion preserves meaning and usability. Authored behaviors remain open-ended; the redesign does not replace them with a fixed emotion menu. Visible animation consumes actual state; it does not establish progress, permission, or successful action.

## 7. Implementation approach

### First: preserve and connect the known good surface

Keep `CommandTerminal` and its `command-live` fixture as the initial visual reference. Add a canonical expansion binding at its existing caller/adapter. Preserve useful disclosure and copy behavior. Connect the expansion action to the existing immersive workbench presentation.

Use the present Pi terminal as working content. Retain existing owners, resource adapters, streaming, view-state persistence, shared typography/cell metrics, semantic controls, and appropriate workbench attachment machinery. The current Activity view already has a workbench-host attachment path for terminal and side-chat entries. Reuse the valid mechanics while changing the default entry path and composition. [S3]

Inventory and completeness models may continue serving a finder or inspector. Remove the managerial wrapper from the inline-to-workspace journey. A change that only alters colors, borders, or the size of `NativeActivityDrawer` does not satisfy this brief.

### Then: prove one additional working surface

After one inline terminal expands and returns correctly, demonstrate one second agent or supported application beside it. Use the actual existing renderer and owner. Reuse that composition path for later IDE, Git, Nu, and Studio capabilities.

This is the first presentation redesign using Gemini's framework. Nushell M0a/M0b remain the first capability-integration milestones in the SDK/IDE/Studio plan. They are not prerequisites for fixing this presentation or proving expansion continuity.

### Use the framework on a real interaction

Register the original inline states and the expanded journey as framework fixtures. Use existing framework conventions for tokens, component identity, focus, measurements, and evidence. Do not create another framework for presence.

Capture real renders under equivalent content, viewport, scale, theme, and state. Preserve original captures. Compare geometry and paint separately, inspect the Ratatui/Ratzilla result, and check the accessible/agent semantic targets. The existing design-feedback collector covers ordinary DOM text and boxes; its own documentation excludes canvas content and semantic task completion from that evidence. A clean geometry report alone cannot approve this experience. [S5]

## 8. First redesign acceptance

All cases below are **not run**. They are requirements for implementation evidence, not claims about the current application.

| ID | Required demonstration |
| --- | --- |
| PRES-01 | The original running, completed, failed, and quiet command fixtures retain their recognizable inline appearance and output behavior. User disclosure choice and active inspection are respected. |
| PRES-02 | One click/keyboard/touch activation opens the originating work directly in the immersive workspace; no mandatory list-selection or drawer step. |
| PRES-03 | Before/after identities and owner observations prove the same command/run/session; no new launch or replayed input occurs. Completed and observation-only records remain honest. |
| PRES-04 | A single agent uses the available working area with the approved Pi treatment, minimal local chrome, and direct authorized input. The full workspace does not retain the chat composer. |
| PRES-05 | Open a second agent or supported application beside it. Panes remain tightly joined and intelligible; unrelated background work does not reflow or steal focus. |
| PRES-06 | Type a draft, inspect older output, select text, expand, and return. Applicable draft/caret/selection/history/application state survives; text selection does not trigger navigation. |
| PRES-07 | Human input fences conflicting agent input to that target; selection/copy does not. Same-user input/resize behavior remains supported. Close/hide does not stop execution. |
| PRES-08 | Theo remains the same movable presence across the transition, with protected input/selection geometry and no duplicated avatar. |
| PRES-09 | Render in the user's current theme and an alternate supported theme; check relevant text/focus contrast, text scaling, narrow layout, keyboard/touch equivalents, and reduced motion. Use declared framework targets. |
| PRES-10 | Restore the conversation at its prior location. The inline terminal shows the same continuing work or its actual result. Record the complete journey and collect live identity/lifecycle evidence separately. |

The first review deliverable is a short recording of inline work → expanded single pane → one additional working pane → return, plus stills of those states. Implementation reviewers should be able to recognize the original terminal throughout. Broader SDK/IDE/Studio capability acceptance remains separate.

## 9. Document precedence

This brief and the accompanying presentation revision to the Unified Agent Experience specification supersede its previous UX-03, CP-01/02/03, DR-02/03, WS-01/04, IN-02/03, shared-terminal control wording, Gate 2, AC-03/07, and drawer-first defaults. They also clarify the SDK/IDE/Studio delivery index: presentation correction can proceed independently of the Nu-first capability track.

They do not retire the existing backend, resource identity, durable-agent, artifact, storage, authorization, or provider contracts. New capabilities should extend the same useful work surface as they become ready.

## Sources

Repository evidence is pinned to `6c4edda5dbbca2322aad72a5f3074a195f893c80`.

- [S1 — Original live command fixture](https://github.com/Theoremrs/Theorem-UI/blob/6c4edda5dbbca2322aad72a5f3074a195f893c80/src/components/terminal/command-terminal-story.tsx)
- [S2 — Existing inline command terminal](https://github.com/Theoremrs/Theorem-UI/blob/6c4edda5dbbca2322aad72a5f3074a195f893c80/src/components/terminal/command-terminal.tsx)
- [S3 — Activity placement, compact entry, workbench attachment, and conversation observation](https://github.com/Theoremrs/Theorem-UI/blob/6c4edda5dbbca2322aad72a5f3074a195f893c80/src/components/activity/activity-view.tsx)
- [S4 — Activity renderer composition](https://github.com/Theoremrs/Theorem-UI/blob/6c4edda5dbbca2322aad72a5f3074a195f893c80/terminal/src/activity.rs)
- [S5 — Existing design-feedback coverage and limits](https://github.com/Theoremrs/Theorem-UI/blob/6c4edda5dbbca2322aad72a5f3074a195f893c80/packages/design-feedback/README.md)
- [User's original recording](https://chatgpt.com/library?file_id=libfile_fde3_f-41ac7e1c8a2081919d1c0e808242f5e4_6878dc7caa4481919060e74e27ae75e5&account_id=personal)
- [User screenshot at 12.36.12 AM](https://chatgpt.com/library?file_id=libfile_fde3_f-5e4dd0461c8481919fba45ded695951f_6878dc7caa4481919060e74e27ae75e5&account_id=personal)
- [User screenshot at 12.36.47 AM](https://chatgpt.com/library?file_id=libfile_fde3_f-9d62be18cfc081918385fe330506f22a_6878dc7caa4481919060e74e27ae75e5&account_id=personal)
