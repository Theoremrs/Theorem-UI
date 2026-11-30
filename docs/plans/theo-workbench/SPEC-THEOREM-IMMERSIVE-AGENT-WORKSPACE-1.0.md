# SPEC — Theorem Immersive Agent Workspace 1.0

**Identifier:** SPEC-THEOREM-IMMERSIVE-AGENT-WORKSPACE-1.0  
**Status:** for implementation  
**Date:** November 29, 2026  
**Extends:** SPEC-UNIFIED-AGENT-EXPERIENCE-1.0  
**Primary surfaces:** Theorem Web, Theo, desktop workspace

## 1. Product vision

Theorem should provide an immersive working environment in which humans and multiple autonomous agents can work alongside one another.

Rather than representing agents through conventional dashboards, conversation cards, status indicators, and avatars, the workspace makes their actual working surfaces directly accessible.

An agent's work is visible as it happens. Users can observe, participate, redirect, or independently perform work within the same environment.

The experience combines:

- The spatial efficiency and direct interaction of Rex.
- The terminal-oriented working environment of modern coding agents.
- Theorem's durable, programmable agent architecture.
- Theorem's existing customizable appearance system.
- Theo's expressive, procedural presence.

The workspace should feel inhabited rather than decorated.

**The terminal is the working surface. The agent is an inhabitant of that surface, not a component of its application chrome.**

## 2. Design constitution

The following requirements govern implementation decisions.

1. Working surfaces take precedence over application furniture.
2. Users interact directly with the surfaces in which work occurs.
3. Agent identity is independent of terminal identity, placement, and execution.
4. Agent representations are spatially independent of the layout system.
5. Appearance is derived from Theorem's existing editable theme.
6. Actual execution state is authoritative; presentation must not simulate progress.
7. Moving, hiding, or closing a view does not implicitly terminate work.
8. The user controls the arrangement of the environment.
9. Expressiveness must not come at the expense of legibility or usability.
10. Existing infrastructure must be reused wherever it provides the required behavior.

## 3. Workspace anatomy

### 3.1 Outer shell

The full workspace retains Theorem's existing left-hand navigation rail.

The remaining available viewport is occupied by the working surfaces.

The immersive workspace must not introduce:

- A global composer.
- A persistent workspace title.
- An additional top-level tab strip.
- A right-hand agent avatar rail.
- Agent dashboard cards.
- Decorative spacing between terminals.
- A dedicated attention or intervention queue.
- Redundant navigation controls.

The existing application shell remains available outside the immersive workspace. These requirements do not remove the composer from ordinary Theorem conversations.

### 3.2 Terminal arrangement

The internal workspace is a configurable tiling environment.

The reference arrangement contains one large terminal on the left and two vertically stacked terminals on the right. This is an example layout, not a prescribed hierarchy.

Users must be able to create arrangements with arbitrary supported combinations of horizontal and vertical splits.

| Property | Proposed default |
|---|---|
| Pane separation | 4 px |
| Outer workspace padding | 0–4 px |
| Terminal text size | 14 px, inherited or user configured |
| Pane title strip | Approximately 24–28 px |
| Border treatment | Subtle, theme-derived |
| Terminal background | Theme-derived |
| Focus indication | Thin border or equivalent |
| Pane corner radius | Small, theme-derived |
| Terminal dimensions | Fill allocated region |

Open space belongs inside terminal viewports, where it is available for output, interaction, and agent presence. It must not be consumed by unnecessary containers.

### 3.3 Pane controls

Each pane may contain a compact title strip with its name and relevant controls.

Supported operations include:

- Split horizontally or vertically.
- Move or reorder.
- Resize.
- Maximize and restore.
- Rename.
- Change appearance.
- Detach or close the view.
- Open session-specific settings.

Secondary controls should appear on hover, keyboard focus, or through a context menu where practical.

There must be no permanent designation of panes as primary agent, reviewer, researcher, or worker. The user determines their contents.

## 4. Terminal interaction model

### 4.1 Direct interaction

The immersive workspace has no shared message composer.

Users enter text directly into individual terminals using their native interaction mechanisms.

For external terminal programs, input is delivered to the associated PTY. For Theorem-native agents, input is delivered through the existing conversation or agent execution interface using a terminal-oriented presentation.

These implementations may look similar but must not be treated as identical execution mechanisms.

Each interactive pane supports, where applicable:

- Keyboard input and shortcuts.
- Multiline prompts.
- Text selection and clipboard operations.
- Scrollback.
- Command history.
- Terminal-native completion.
- Interrupt and cancellation operations.
- Interactive authorization prompts.
- Unicode and input method support.
- Mouse-aware terminal applications.

An agent being active must not prevent the user from interacting with another pane.

### 4.2 Focus and input ownership

Keyboard focus, terminal focus, agent activity, and character presence are independent state dimensions.

Only the intended interactive input target receives keyboard input.

Changing focus must not:

- Cancel an ongoing agent run.
- Clear unfinished input.
- Reset scrollback.
- Change the underlying session.
- Automatically move an agent's visual representation.

The existing input arbitration mechanism must remain authoritative. Multiple presentations of the same terminal must not accidentally compete for input or PTY resize ownership.

### 4.3 Session continuity

Terminals are views into independently managed sessions.

Closing a pane detaches its presentation by default. Terminating the underlying process or agent run requires a separate explicit action.

Users must be able to reopen existing sessions without creating duplicates.

Moving between the compact activity surface, drawer, and full workspace must preserve the same resource and execution identities.

## 5. Appearance and highlighting

### 5.1 One appearance system

The workspace must consume Theorem's existing appearance and design-token infrastructure.

It must not establish an independent terminal design system or hardcode the reference design's colors.

The existing theme should govern:

- Application and terminal backgrounds.
- Foreground and muted text.
- Selection colors.
- Borders and focus indicators.
- Agent and human accents.
- Typography.
- Spacing and density.
- Surface treatments.
- Cursor appearance.
- Character colors where applicable.

The canonical theme must be extended where terminal-specific semantic roles are missing, rather than bypassed.

### 5.2 Terminal theme projection

The appearance system must support a terminal-specific projection of the active application theme.

| Semantic role | Application |
|---|---|
| Background | Terminal working surface |
| Foreground | Ordinary terminal output |
| Muted foreground | Secondary information and metadata |
| Accent | Commands, active elements, references |
| Success | Successful operations and additions |
| Warning | Warnings and pending conditions |
| Error | Errors and removals |
| Selection | Selected text |
| Cursor | Interactive input position |
| Focus | Active pane boundary |
| ANSI palette | Standard terminal colors |

The terminal palette must include the standard sixteen ANSI colors and support applications emitting extended or truecolor sequences.

Explicit application-emitted colors should be preserved by default. Users may opt into supported palette transformations, subject to terminal compatibility.

### 5.3 Text highlighting

Text highlighting is a first-class part of the visual language.

The workspace should support three complementary mechanisms.

**ANSI highlighting**

External terminal applications retain their native styling, including colors, emphasis, inverse text, and other supported terminal attributes.

**Syntax highlighting**

Where Theorem has structured knowledge of code or document content, it should apply language-aware highlighting using the existing highlighting infrastructure where available.

Applicable content includes source code, code excerpts, commands, structured data, configuration files, and diffs.

Syntax highlighting must not rewrite arbitrary PTY output or corrupt terminal escape sequences, alignment, selection, or copy behavior.

**Semantic highlighting**

Theorem-native agent activity may be highlighted according to the meaning of an event rather than solely its textual appearance.

Examples include:

- Tool invocations and results.
- File paths and references.
- User-authored input.
- Agent-authored output.
- Added and removed code.
- Test results.
- Warnings and errors.
- Authorization requests.

Semantic highlighting must derive from structured execution events when available. The system must not infer authoritative execution state solely from text colors.

### 5.4 User customization

All appearance characteristics must remain user editable through the existing appearance system.

Supported customization should include:

- Complete terminal palettes.
- Syntax and semantic highlighting colors.
- Backgrounds and opacity.
- Font family, size, and weight.
- Line height and density.
- Cursor shape and color.
- Borders, spacing, and corner radii.
- Character colors and visual effects.
- Animation intensity.

The workspace should support inherited themes, workspace-level overrides, and optional individual pane overrides.

The proposed resolution order is:

Application theme → workspace overrides → pane overrides.

Users must be able to reset individual overrides without losing unrelated preferences.

Theme changes should propagate live without restarting agent runs, terminal processes, or sessions.

## 6. Agent presence

### 6.1 Theo's representation

Theo is represented by the existing expressive face, principally its two glowing eyes.

Theo is not the fox, a profile photograph, a fixed avatar badge, or a permanent toolbar icon.

The existing representation and procedural expression infrastructure should be reused.

Other durable agents may possess independently configurable representations.

### 6.2 Independent spatial layer

Agent representations exist in a workspace-level presence layer above the working surfaces.

The presence layer is independent of the terminal layout hierarchy.

An agent representation may:

- Remain near its associated terminal.
- Move between terminals.
- Cross pane boundaries.
- Observe activity elsewhere.
- Respond to pointer proximity.
- Change its orientation or expression.
- Retreat from areas occupied by the user.
- Interact with other agent representations.

The associated terminal acts as a natural spatial anchor, not a fixed mounting location.

An agent moving across another terminal must not imply that it owns, controls, or can inspect that terminal.

### 6.3 Spatial behavior

Movement should use procedural animation and the existing physics infrastructure where suitable.

The representation's position should be influenced by:

- Its associated working surface.
- Available space.
- Current activity.
- Pointer position.
- User preferences.
- Other representations.
- Relevant runtime events.

The movement system should favor soft constraints over rigid positions.

For example, an agent may experience a weak attraction toward its working surface while avoiding selected text, active input, and other occupied regions.

The result should resemble a small character inhabiting the environment rather than an animated status icon.

### 6.4 Noninterference

Presence is subordinate to the user's ability to work.

Representations must not:

- Intercept ordinary terminal input.
- Obstruct active text entry.
- Prevent text selection.
- Block pane resizing.
- Change keyboard focus through movement.
- Cause terminal content to reflow.
- Permanently obscure meaningful output.

Representations should move away from occupied regions or become unobtrusive when sufficient space is unavailable.

Users must be able to hide representations, disable movement, or reduce animation independently of agent execution.

### 6.5 Expression system

Expressions must remain extensible and authorable.

Do not reduce Theo or other agents to an exhaustive enumeration of predefined emotions.

The existing procedural system should support combinations of:

- Eye geometry.
- Orientation.
- Movement.
- Color.
- Timing.
- Procedural forms.
- Authored behaviors.
- Context-sensitive reactions.

The harness may provide meaningful events, but routine animation should be computed locally rather than requiring model inference or repeated tool calls.

Actual operational state must remain available through accessible text. Expressions augment the environment; they do not constitute authoritative state.

## 7. Technical architecture

### 7.1 Ownership boundaries

Retain the existing two-domain layout architecture.

**Dockview:** Owns general application composition and the placement of major surfaces.

**Rust workbench dock:** Owns internal terminal pane arrangement, split ratios, selection, and maximization.

**Terminal/session infrastructure:** Owns terminal processes, PTY communication, stream recovery, scrollback, and input routing.

**Agent runtime:** Owns durable agent identity, execution, capabilities, permissions, and memory.

**Appearance system:** Owns theme configuration and semantic design tokens.

**Presence engine:** Owns visual representation, positioning, animation, and procedural behavior.

No component should maintain a competing authoritative copy of another component's state.

### 7.2 Existing infrastructure

Implementation should extend the existing:

- Dockview application shell.
- Rust workbench and DockDocument.
- Ratatui/Ratzilla presentation integration.
- Terminal and PTY adapters.
- Conversation port.
- Specialist execution event streams.
- Input arbitration mechanisms.
- Durable agent and resource registries.
- Appearance configuration and design-token system.
- Theo representation and procedural animation system.

A new docking framework, terminal protocol, execution harness, or theme system is not required by this specification.

### 7.3 Resource identity

The implementation must preserve distinct identifiers for:

| Identity | Meaning |
|---|---|
| Agent ID | Durable agent identity |
| Run ID | Individual execution |
| Terminal session ID | Terminal process or session |
| Resource ID | Underlying work resource |
| View ID | Presentation instance |
| Workspace ID | Saved working environment |
| Representation ID | Agent's visual embodiment |

One agent can have multiple runs and working surfaces. A terminal need not belong to an agent. A representation need not correspond one-to-one with a terminal.

The visible workspace is a projection of these relationships, not their authoritative store.

### 7.4 Presence rendering boundary

The presence layer receives read-only layout geometry, relevant activity events, user interaction signals, and representation configuration.

It must not own the terminal renderer or determine session lifetimes.

Agent representations may move freely without triggering terminal layout recalculation.

The rendering backend should be selected after inspecting the existing procedural implementation. Rapier, if already used by the relevant representation system, should be reused rather than introducing another physics engine.

### 7.5 External agents

External agents such as Claude Code and Codex should be supported through existing terminal integration.

They may participate in richer presence and activity behavior when explicit instrumentation or agent bindings provide the necessary information.

An uninstrumented terminal remains a terminal. Theorem must not fabricate agent identity, progress, or internal state from arbitrary terminal output.

## 8. Workspace persistence

The workspace arrangement is durable user-owned configuration.

Persist:

- Pane layout and split ratios.
- Terminal and resource references.
- Pinned surfaces.
- Workspace theme overrides.
- Pane-specific appearance overrides.
- Agent representation preferences.
- User-selected focus and arrangement preferences.

Restoring an arrangement must attempt to resolve existing sessions rather than spawning replacements automatically.

Unavailable sessions must remain visibly unavailable until the underlying runtime can be resolved.

Presence coordinates may be restored where useful, but exact animation trajectories do not need to persist across restarts.

## 9. Performance and accessibility

The workspace must remain responsive while several agents stream output concurrently.

Proposed requirements:

- Incremental terminal rendering.
- Bounded rendering work per frame.
- Coalesced resize and visual updates.
- Independent terminal subscriptions.
- Bounded scrollback and retained-output policies.
- Suspension of unnecessary hidden rendering.
- Reduced animation when the workspace is inactive.
- No model inference required for ordinary frame-level movement.
- No full workspace rerender for individual terminal output or character movement.

Text must remain selectable, legible, and keyboard accessible.

Color must not be the sole indication of success, failure, focus, or authorization state.

Reduced-motion and static-representation modes must preserve access to the same working functionality.

## 10. Implementation sequence

### Milestone 1 — Immersive workspace foundation

Replace the current agent workspace presentation with the tightly tiled terminal environment.

Remove redundant headers, navigation, composer, large gutters, and avatar containers.

Preserve existing runtime and terminal integration.

### Milestone 2 — Direct terminal interaction

Complete focus arbitration, direct input, split management, resizing, session restoration, and detach-versus-terminate semantics.

Resolve any existing lifecycle coupling between view disposal and execution cancellation.

### Milestone 3 — Appearance integration

Connect terminal appearance to the canonical theme system.

Implement the ANSI palette projection, structured syntax highlighting, semantic highlighting, and user-editable overrides.

Validate live theme changes without session recreation.

### Milestone 4 — Embodied presence

Introduce the independent workspace presence layer.

Reuse Theo's existing expressive representation and implement spatial anchoring, procedural movement, avoidance, and reduced-motion behavior.

### Milestone 5 — Multi-agent integration

Connect durable agents, native agent runs, external terminal agents, and ordinary terminal sessions through the existing activity read model.

Support user-configured agent representations and concurrent activity without implying nonexistent collaboration.

### Milestone 6 — Continuity and performance

Validate session persistence, reconnect behavior, stream recovery, layout restoration, and performance under concurrent execution.

These milestones are implementation and validation boundaries, not reductions of the overall product scope.

## 11. Acceptance criteria

- [ ] The left navigation rail is the only persistent application-level chrome in full workspace mode.
- [ ] Terminals fill the remaining viewport with minimal seams.
- [ ] No global composer appears in the immersive workspace.
- [ ] Users can enter text directly into multiple independent terminals.
- [ ] Users can split, resize, rearrange, maximize, and restore panes.
- [ ] Switching panes preserves unfinished input and ongoing work.
- [ ] Closing a view does not implicitly terminate execution.
- [ ] Theme values derive from the existing editable appearance system.
- [ ] ANSI styling remains compatible with external terminal programs.
- [ ] Structured code and agent output support appropriate highlighting.
- [ ] Appearance changes apply without restarting sessions.
- [ ] Theo uses the existing expressive face representation.
- [ ] Theo can move independently across pane boundaries.
- [ ] Presence never obstructs essential interaction or changes keyboard focus.
- [ ] Agents can have independently configurable representations.
- [ ] Independent agent tasks remain distinguishable.
- [ ] Operational state is derived from authoritative runtime events.
- [ ] Reconnecting restores observation without duplicating execution.
- [ ] Saved arrangements can be reopened.
- [ ] Reduced-motion and hidden-presence modes remain fully functional.

## 12. Explicit anti-goals

This specification must not result in:

- Another agent management dashboard.
- A conventional chat interface surrounding terminal cards.
- A separate terminal theme incompatible with Theorem's appearance settings.
- Fixed agent avatars attached to every pane.
- A new execution framework duplicating the existing harness.
- Mandatory agent coordination.
- Artificial activity indicators.
- A gamified task management system.
- Model-controlled frame-by-frame animation.
- A visual-only mockup that does not preserve actual terminal interaction.

## 13. Definition of done

Theorem provides a persistent, customizable, terminal-oriented environment in which people and agents can work concurrently, with direct access to their working surfaces and expressive agent representations that inhabit the environment without interfering with it.

The experience is unmistakably Theorem, while remaining as practical and spatially efficient as a dedicated terminal application.

**The workspace is not a representation of work happening elsewhere. It is where the work happens.**
