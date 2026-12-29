// SOURCING: none: the list /stories.json serves and the story route looks up, kept free of components so the server route can read it. Each story's lane and reference are the license ledger's, docs/plans/evidence/ledger.md.
import { ACTIVITY_STATES, TRANSCRIPT_STATES } from './fixtures/activity'
import { ARTIFACT_STORIES } from './fixtures/artifacts'
import { SCENE_STORIES } from './fixtures/scenes'
import type { StoryRouteOptions } from './routes'
import { PALETTE_STORIES } from './palette-matrix'

export type StoryMeta = {
  id: string
  title: string
  lane: 'verbatim' | 'translation' | 'original'
  /** Under docs/plans/evidence/refs/; an original drawn to no reference has none, and the oracle skips it. */
  reference?: string
  /** Width and height the reference's region is read at. */
  viewport: { width: number; height: number }
  /**
   * API path prefixes this story reaches for real, past the story fake. Only a
   * story whose subject IS Theorem's own interface names one (`python-analysis`
   * submits to the real compute route); every other story is answered from the
   * committed fixtures.
   */
  live?: ReadonlyArray<string>
  /** The region of the reference this story answers: left, top, width, height. */
  region?: readonly [number, number, number, number]
  /** The part of the render that answers the reference, when the story shows more than the component: left, top, width, height. The collage shows it at twice its size. */
  renderRegion?: readonly [number, number, number, number]
  /** How closely the render is meant to match the reference, said plainly: the oracle prints it on the collage. */
  tolerance?: { threshold: number; note: string }
  /** A folder under docs/plans/evidence/ that holds this story's collage, when it has one of its own. */
  evidenceDir?: string
  /** Selected in the sidebar, the way a route would. */
  threadId?: string
  /** How the fake Theorem answers this story. */
  routes?: StoryRouteOptions
}

const SIDEBAR_REF = 'sidebar-compare@2026-11-05.webp'
const CANVAS_REF = 'canvas-note-types@2026-11-05.png'
/** The coding-workspace mockup the person attached: the terminal against the code pane, and the fox. */
const CODING_REF = 'coding-workspace-mockup@2026-11-08.png'
/** Where a kit control's App draws its 912 by 513 sheet, the size its Astryx reference was shot at. */
const KIT_SHEET = [184, 28, 912, 513] as const
const KIT_TOLERANCE = {
  threshold: 0.2,
  note: 'Package-bound reference: the same Astryx component from the same package, so its parts, sizes and spacing should land on the reference. Colours, font and radius are Theorem\'s theme by design (the accent, the surface, IBM Plex for the system face), so those pixels differ, and the kit\'s Slider shows its value as text where Astryx shows a tooltip. The differing share is reported, never a verdict.',
}

/** The commit the Code composition references were captured from (`refs/code-composition-*@<pin>.png`). */
const COMPOSITION_PIN = 'c7c0e7d3'
const COMPOSITION_TOLERANCE = {
  threshold: 0.1,
  note: 'Self-reference for regression (lane original, ledger C06): the same story captured from this tree at the pinned commit, same container, same Chromium. Expected to differ by under 0.1% (measured: at most 15 pixels on a clean recapture; panel content moved 24px differs by 0.86%); a larger share is a regression to look at. The differing share is reported, never a verdict.',
}

/** The upstream t3code commit the translation-lane references were captured from (`refs/<story>@<pin>.png`; ledger rows C01-C05). */
const T3CODE_PIN = 'faa1e257'

/** The commit the prepared-intelligence references were captured from (`refs/code-search-everywhere*@<pin>.png`, `refs/code-review-prepared-evidence-*@<pin>.png`). */
const INTELLIGENCE_PIN = 'c7c0e7d3'
const INTELLIGENCE_TOLERANCE = {
  threshold: 0.1,
  note: 'Self-reference for regression (lane original, ledger C07): the same story captured from this tree at the pinned commit, same container, same Chromium, over committed dependency-watch fixtures. Expected to differ by under 0.1%; a larger share is a regression to look at. The differing share is reported, never a verdict.',
}

export const STORIES: readonly StoryMeta[] = [
  {
    id: 'agent-sidebar',
    title: 'Agent sidebar: two computers, their projects, agents and what each agent started',
    lane: 'translation',
    viewport: { width: 368, height: 588 },
  },
  {
    id: 'design-oracle-empty',
    title: 'Design oracle F01: empty conversation',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
  },
  {
    id: 'assistant-math',
    title: 'assistant-ui: LaTeX math in a reply',
    lane: 'translation',
    viewport: { width: 1024, height: 768 },
  },
  {
    id: 'assistant-present',
    title: 'assistant-ui: a painted interface in a reply',
    lane: 'translation',
    viewport: { width: 1024, height: 768 },
  },
  {
    id: 'response-evidence',
    title: 'Interactive responses: a research answer with inspectable sources and a chart with its data',
    lane: 'original',
    viewport: { width: 1024, height: 900 },
  },
  {
    id: 'response-sources-semantic',
    title: 'Semantic preview: full-card sources, pane-aware collection, approved media, and Evidence inspection',
    lane: 'translation',
    viewport: { width: 1280, height: 900 },
  },
  {
    id: 'response-coding',
    title: 'Interactive responses: a coding answer keeping the failed step beside the fix',
    lane: 'original',
    viewport: { width: 1024, height: 768 },
  },
  {
    id: 'response-writing',
    title: 'Interactive responses: a draft whose claims carry evidence status',
    lane: 'original',
    viewport: { width: 1024, height: 768 },
  },
  {
    id: 'settings-appearance',
    title: 'Settings: Appearance with the per-role palette color editors',
    lane: 'original',
    viewport: { width: 1024, height: 900 },
  },
  {
    id: 'assistant-context-usage',
    title: 'assistant-ui: context usage ring beside the composer',
    lane: 'translation',
    viewport: { width: 1024, height: 768 },
  },
  {
    id: 'design-oracle-long',
    title: 'Design oracle F02: fixed Latin calibration prose',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
  },
  { id: 'design-oracle-preview', title: 'Design oracle F03: collapsed message preview', lane: 'original', viewport: { width: 1024, height: 768 } },
  { id: 'design-oracle-content', title: 'Design oracle F04: code, table and long URL', lane: 'original', viewport: { width: 1024, height: 768 } },
  { id: 'design-oracle-draft', title: 'Design oracle F05: composer draft and controls', lane: 'original', viewport: { width: 1440, height: 900 } },
  { id: 'design-oracle-stream', title: 'Design oracle F06: active stream actions', lane: 'original', viewport: { width: 1440, height: 900 } },
  { id: 'design-oracle-failure', title: 'Design oracle F07: failure and recovery', lane: 'original', viewport: { width: 1024, height: 768 } },
  { id: 'design-oracle-navigation', title: 'Design oracle F08: selected navigation states', lane: 'original', viewport: { width: 1440, height: 900 }, threadId: 'thread-app-gallery' },
  { id: 'design-oracle-reflow', title: 'Design oracle F09: scale and narrow reflow', lane: 'original', viewport: { width: 390, height: 844 } },
  { id: 'design-oracle-rtl', title: 'Design oracle F10: RTL and CJK fallback', lane: 'original', viewport: { width: 390, height: 844 } },
  { id: 'design-oracle-continuity', title: 'Design oracle F11: draft continuity', lane: 'original', viewport: { width: 1440, height: 900 } },
  { id: 'design-oracle-markdown', title: 'Design oracle F12: Markdown inventory across both voices', lane: 'original', viewport: { width: 1024, height: 900 } },
  {
    id: 'workbench-default',
    title: 'Workbench: Files, main and tools with the picker',
    lane: 'original',
    viewport: { width: 1280, height: 640 },
  },
  { id: 'workbench-files', title: 'Workbench: Files with a symlink, ignored, hidden and partial listing', lane: 'original', viewport: { width: 1280, height: 640 } },
  {
    id: 'workbench-threads',
    title: 'Workbench: the Threads panel over three projects, a pinned thread, children and delegations, running, needs-you, unread and archived threads, a hostile title and four Herdr sessions',
    lane: 'translation',
    reference: 'workbench-threads@delta-sidebar.png',
    viewport: { width: 1280, height: 640 },
    // The Threads pane of the default layout; the reference is the whole of the Delta sidebar.
    renderRegion: [0, 0, 228, 640],
    tolerance: {
      threshold: 0.2,
      note: 'Organization reference, not a pixel target: sections, nesting, state marks and times follow the reference; colors, fonts, metrics and the Herdr section differ by design (a cell grid in a mono face against a proportional UI). The differing share is reported, never a verdict.',
    },
    evidenceDir: 'workbench-threads',
  },
  {
    id: 'workbench-default-arrangement',
    title: 'Workbench: a fresh workbench with every capability granted: Threads on the left, Theo in the middle, Changes then Files on the right',
    lane: 'translation',
    reference: 'workbench-default-arrangement@delta-2026-11-15.png',
    viewport: { width: 1280, height: 640 },
    tolerance: {
      threshold: 0.2,
      note: 'Arrangement reference, not a pixel target: the blurred frame shows which groups stand where and roughly how wide; contents, colors and metrics differ by design. The differing share is reported, never a verdict.',
    },
    evidenceDir: 'workbench-default-arrangement',
  },
  {
    id: 'workbench-delta-parity',
    title: 'Workbench: Threads, Theo and Changes over an invented fixture at the reference size, in the colour ladder',
    lane: 'translation',
    reference: 'workbench-delta-parity@delta-2026-11-15.png',
    viewport: { width: 1568, height: 914 },
    tolerance: {
      threshold: 0.2,
      note: 'Colour-ladder reference, not a pixel target: the blurred frame shows the surface steps and where the registers sit; contents and metrics differ by design. The differing share is reported, never a verdict.',
    },
    evidenceDir: 'workbench-delta-parity',
  },
  {
    id: 'workbench-changes-review',
    title: 'Workbench: the Changes panel as a Review, twelve invented files in five folders at the reference size',
    lane: 'translation',
    reference: 'workbench-changes-review@delta-2026-11-15.png',
    viewport: { width: 1568, height: 914 },
    tolerance: {
      threshold: 0.2,
      note: 'Layout reference, not a pixel target: the blurred frame shows where the diff, the tree and the sticky headers stand; contents and metrics differ by design. The differing share is reported, never a verdict.',
    },
    evidenceDir: 'workbench-changes-review',
  },
  {
    id: 'code-review',
    title: 'Theorem Code 1.0: T3-derived Review panel, editable source pane, and workspace tabs',
    lane: 'translation',
    viewport: { width: 1440, height: 900 },
  },
  // IDE-068 / TR-I04-03 (ledger row C06): self-references for regression, captured from this tree at the pin in
  // each name; they hold the composition still, they are not an upstream fidelity reference.
  {
    id: 'code-composition-split',
    title: 'Theorem Code: the /code composition, Editor, Review, Files and Terminal each in a region beside the conversation, one workspace runtime',
    lane: 'original',
    reference: `code-composition-split@${COMPOSITION_PIN}.png`,
    viewport: { width: 1440, height: 900 },
    tolerance: COMPOSITION_TOLERANCE,
    evidenceDir: 'code-composition/split',
  },
  {
    id: 'code-composition-moved',
    title: 'Theorem Code: the same panel instances moved to other regions (Terminal and Files above, Review and Editor below)',
    lane: 'original',
    reference: `code-composition-moved@${COMPOSITION_PIN}.png`,
    viewport: { width: 1440, height: 900 },
    tolerance: COMPOSITION_TOLERANCE,
    evidenceDir: 'code-composition/moved',
  },
  {
    id: 'code-composition-history',
    title: 'Theorem Code: a history snapshot of src/main.rs open read-only in the Editor of the Code template, revealed through the Follow bridge',
    lane: 'original',
    reference: `code-composition-history@${COMPOSITION_PIN}.png`,
    viewport: { width: 1440, height: 900 },
    tolerance: COMPOSITION_TOLERANCE,
    evidenceDir: 'code-composition/history',
  },
  {
    id: 'code-search-everywhere',
    title: 'Theorem Code: Search Everywhere open over /code with the query serde, the manifest text hits beside the maintained results a dependency watch committed, with their source evidence',
    lane: 'original',
    reference: `code-search-everywhere@${INTELLIGENCE_PIN}.png`,
    viewport: { width: 1440, height: 900 },
    tolerance: INTELLIGENCE_TOLERANCE,
    evidenceDir: 'search-everywhere/maintained',
  },
  {
    id: 'code-search-everywhere-provider-failed',
    title: 'Theorem Code: the same search with the maintained provider refused by its owner, the failure shown in place and the text hits still usable (IDE-015)',
    lane: 'original',
    reference: `code-search-everywhere-provider-failed@${INTELLIGENCE_PIN}.png`,
    viewport: { width: 1440, height: 900 },
    tolerance: INTELLIGENCE_TOLERANCE,
    evidenceDir: 'search-everywhere/provider-failed',
  },
  {
    id: 'code-review-prepared-evidence-fresh',
    title: 'Theorem Code: Review prepared evidence for a current dependency watch, with rows, receipt, basis, limits and Run now, and no Git action',
    lane: 'original',
    reference: `code-review-prepared-evidence-fresh@${INTELLIGENCE_PIN}.png`,
    viewport: { width: 1440, height: 900 },
    tolerance: INTELLIGENCE_TOLERANCE,
    evidenceDir: 'review-prepared-evidence/fresh',
  },
  {
    id: 'code-review-prepared-evidence-stale',
    title: 'Theorem Code: Review prepared evidence for a stale watch; Run now commits a new explicit receipt (IDE-072)',
    lane: 'original',
    reference: `code-review-prepared-evidence-stale@${INTELLIGENCE_PIN}.png`,
    viewport: { width: 1440, height: 900 },
    tolerance: INTELLIGENCE_TOLERANCE,
    evidenceDir: 'review-prepared-evidence/stale',
  },
  {
    id: 'code-review-prepared-evidence-refused',
    title: 'Theorem Code: Review prepared evidence for an account whose scope does not reach the watch, the refusal and no data',
    lane: 'original',
    reference: `code-review-prepared-evidence-refused@${INTELLIGENCE_PIN}.png`,
    viewport: { width: 1440, height: 900 },
    tolerance: INTELLIGENCE_TOLERANCE,
    evidenceDir: 'review-prepared-evidence/refused',
  },
  // Ledger row C02 (lane translation): the upstream component itself, captured at the pin in its own app's
  // stylesheet by scripts/e2e/upstream-reference/capture.mjs on the same reference sheet, same Chromium.
  {
    id: 'code-diff-stat-label',
    title: 'Theorem Code: the compact diff stat label (+/- counts) over its fixture cases, aligned and inline, translated from t3code DiffStatLabel',
    lane: 'translation',
    reference: `code-diff-stat-label@${T3CODE_PIN}.png`,
    viewport: { width: 392, height: 288 },
    tolerance: {
      threshold: 0.2,
      note: 'Translation reference (ledger C02): t3code DiffStatLabel at the pin, rendered in its own stylesheet (dark) on the same sheet. Compared: structure and geometry (cell origins, layout kind, 4ch columns, gaps, text, sign order, colour role). Differs by design: mono and sans faces, the green and red tokens, the page surface; so glyph pixels differ. The differing share is reported, never a verdict.',
    },
    evidenceDir: 'code-diff-stat-label',
  },
  {
    id: 'code-voice-waveform',
    title: 'Theorem Code: the voice pill while listening (24-bar level waveform, recording dot, elapsed time) over its fixture level sequences, translated from t3code VoiceInputPill',
    lane: 'translation',
    reference: `code-voice-waveform@${T3CODE_PIN}.png`,
    viewport: { width: 352, height: 240 },
    tolerance: {
      threshold: 0.2,
      note: 'Translation reference (ledger C01): t3code VoiceInputPill + VoiceWaveform at the pin in its own stylesheet (dark), composed as its recording pill, same sheet and level feed. Compared: capsule, waveform geometry, bar history. Differs by design: tokens, dot and timer placement; recorded, not a verdict.',
    },
    evidenceDir: 'code-voice-waveform',
  },
  {
    id: 'code-review-shell',
    title: 'Theorem Code: the Review panel shell over a two-file working tree diff, the second file header with its collapse toggle, translated from t3code DiffPanelShell',
    lane: 'translation',
    reference: `code-review-shell@${T3CODE_PIN}.png`,
    viewport: { width: 592, height: 248 },
    tolerance: {
      threshold: 0.2,
      note: 'Translation reference (ledger C04): t3code DiffPanelShell (embedded) at the pin in its own stylesheet (dark), with one file header composed from DiffPanel.tsx (collapse toggle on the real ui/button.tsx, real DiffStatLabel), same sheet and fixture. Compared: shell, file header row, toggle, chevron direction, path, stat order, body, and the collapse states by interaction. Differs by design: no separate header row (the source control sits in the first file header), tokens, chevron size, file actions; recorded, not a verdict.',
    },
    evidenceDir: 'code-review-shell',
  },
  {
    id: 'code-panel-tabs',
    title: 'Theorem Code: the framework panel tabs (theorem.tabs) with four closeable tabs, the first active, in a strip that fits and one too narrow for them, translated from t3code RightPanelTabs',
    lane: 'translation',
    reference: `code-panel-tabs@${T3CODE_PIN}.png`,
    viewport: { width: 592, height: 176 },
    tolerance: {
      threshold: 0.2,
      note: 'Translation reference (ledger C05): the t3code RightPanelTabs tab strip at the pin in its own stylesheet (dark), re-stated by class (the file needs its app stores) on the checkout\'s own button, panel-tab-close-button and scroll-area, same sheet and fixture. Compared: bar, tab order and labels, one row, selected state to assistive technology, a close control per tab, truncation, overflow, and select, arrow and close by interaction; the tablist, roving tabindex, arrow keys and the non-colour selected cue are Theorem\'s own contract. Differs by design: bar height, tab shape, close placement, no surface icons, no add or scroll buttons, split and maximize; recorded, not a verdict.',
    },
    evidenceDir: 'code-panel-tabs',
  },
  {
    id: 'workbench-theo-blocks',
    title: 'Workbench: the Theo transcript as blocks (thinking, a folded turn, a running command, diffs streaming, a fenced block, the person\'s message) over an invented fixture at the reference size',
    lane: 'translation',
    reference: 'workbench-theo-blocks@delta-2026-11-15.png',
    viewport: { width: 1568, height: 914 },
    tolerance: {
      threshold: 0.2,
      note: 'Layout reference, not a pixel target: the blurred frame shows how the summary line, the thinking headers and the outlined running command stand in the transcript; contents, colours and metrics differ by design. The differing share is reported, never a verdict.',
    },
    evidenceDir: 'workbench-theo-blocks',
  },
  {
    id: 'workbench-theo-composer',
    title: 'Workbench: the Theo composer during a working run (messages sent mid-turn over the box, a waiting approval pinned over it, an answered approval\'s receipt, the footer under it) over an invented fixture at the reference size',
    lane: 'translation',
    reference: 'workbench-theo-composer@delta-2026-11-15.png',
    viewport: { width: 1568, height: 914 },
    tolerance: {
      threshold: 0.2,
      note: 'Layout reference, not a pixel target: the blurred frame shows how the queued messages, the approval and the footer stand around the composer; contents, colours and metrics differ by design. The differing share is reported, never a verdict.',
    },
    evidenceDir: 'workbench-theo-composer',
  },
  {
    id: 'workbench-terminal-readability',
    title: 'Full Theo workbench with the terminal readability transcript',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
  },
  { id: 'workbench-delta-parity-before', title: 'Workbench: the same fixture as workbench-delta-parity in the colours from before the ladder', lane: 'translation', viewport: { width: 1568, height: 914 } },
  { id: 'workbench-threads-withheld', title: 'Workbench: the Threads panel where the host grants no delete, tags, pin or admission', lane: 'translation', viewport: { width: 1280, height: 640 } },
  { id: 'workbench-terminal', title: 'Workbench: a recorded terminal session with an alternate screen and a resize', lane: 'original', viewport: { width: 1280, height: 640 } },
  { id: 'workbench-immersive', title: 'Workbench: the immersive full-screen workspace, panes tiled edge to edge with page-drawn seams and pane controls', lane: 'original', viewport: { width: 1440, height: 900 } },
  { id: 'workbench-terminal-adoption-pending', title: 'Workbench: the Shell chooser while the host is still looking for terminals', lane: 'original', viewport: { width: 1600, height: 640 } },
  { id: 'workbench-terminal-adoption-unavailable', title: 'Workbench: the Shell chooser when the host cannot list its terminals, with a reason', lane: 'original', viewport: { width: 1600, height: 640 } },
  { id: 'workbench-terminal-adoption-settled', title: 'Workbench: the Shell chooser when the host has settled and has no terminals', lane: 'original', viewport: { width: 1600, height: 640 } },
  { id: 'workbench-editor', title: 'Workbench: the editor with tabs, CJK, ZWJ emoji, a wrapped line and a selection', lane: 'original', viewport: { width: 1280, height: 640 } },
  { id: 'workbench-editor-conflict', title: 'Workbench: the editor with a disk conflict', lane: 'original', viewport: { width: 1280, height: 640 } },
  { id: 'workbench-markdown-visual', title: 'Workbench: the Markdown panel in visual mode', lane: 'original', viewport: { width: 1280, height: 700 } },
  { id: 'workbench-markdown-source', title: 'Workbench: the Markdown panel in source mode', lane: 'original', viewport: { width: 1280, height: 700 } },
  { id: 'workbench-markdown-split', title: 'Workbench: the Markdown panel in split mode', lane: 'original', viewport: { width: 1280, height: 700 } },
  { id: 'workbench-markdown-preview', title: 'Workbench: the Markdown panel in preview mode', lane: 'original', viewport: { width: 1280, height: 700 } },
  { id: 'workbench-branches', title: 'Workbench: a reply with two branches, switched through the owner', lane: 'original', viewport: { width: 1280, height: 640 } },
  { id: 'workbench-search', title: 'Workbench: Search with matches in two files, one after CJK text', lane: 'original', viewport: { width: 1280, height: 640 } },
  { id: 'workbench-diagnostics', title: 'Workbench: Diagnostics for two open documents, every severity', lane: 'original', viewport: { width: 1280, height: 640 } },
  { id: 'workbench-run', title: 'Workbench: a finished run attached from the host list, with coloured output', lane: 'original', viewport: { width: 1280, height: 640 } },
  { id: 'workbench-run-list', title: 'Workbench: the list of runs on the host', lane: 'original', viewport: { width: 1280, height: 640 } },
  { id: 'workbench-terminal-program-report', title: 'Workbench: a program\'s own status report in the terminal pane, apart from the pane\'s state', lane: 'original', viewport: { width: 1280, height: 640 } },
  { id: 'workbench-run-list-exits', title: 'Workbench: the host run list with exit codes 0, 2 and none, and each run kind', lane: 'original', viewport: { width: 1280, height: 640 } },
  { id: 'workbench-recovery-reload', title: 'Workbench: edits kept on this device are offered back after a reload', lane: 'original', viewport: { width: 1280, height: 640 } },
  { id: 'workbench-cabinet', title: 'Workbench: the Artifacts panel with cards and previews over the grid', lane: 'original', viewport: { width: 1280, height: 640 } },
  { id: 'workbench-cabinet-picker', title: 'Workbench: Artifacts opened from the picker by key', lane: 'original', viewport: { width: 1280, height: 640 } },
  { id: 'workbench-face', title: 'Workbench: Theo face on the status row of the Theo panel, dark', lane: 'original', viewport: { width: 1280, height: 640 } },
  { id: 'workbench-face-custom', title: 'Workbench: Theo face on a custom warm palette', lane: 'original', viewport: { width: 1280, height: 640 } },
  { id: 'workbench-account-switch', title: 'Workbench: a draft, then another account is signed in', lane: 'original', viewport: { width: 1280, height: 640 } },
  { id: 'workbench-device-copy', title: 'Workbench: the layout read from this device, labelled, saving refused', lane: 'original', viewport: { width: 1280, height: 640 } },
  { id: 'workbench-arrangements', title: 'Workbench: presets applied by key and a saved arrangement kept across a reload', lane: 'original', viewport: { width: 1280, height: 640 } },
  { id: 'workbench-changes-binary-conflict', title: 'Workbench: Changes with a conflicted binary file, sides not shown as text', lane: 'original', viewport: { width: 1280, height: 640 } },
  { id: 'workbench-appearance', title: 'Workbench: a saved layout carries its theme; applying it restores the theme, a preset does not', lane: 'original', viewport: { width: 1280, height: 640 } },
  { id: 'workbench-dock-a11y', title: 'Workbench: Dock accessibility, focus-within/focus-visible indicators, ARIA controls, live status, and reduced-motion parity', lane: 'original', viewport: { width: 1440, height: 900 } },
  { id: 'workbench-layouts-page',title: 'Workbench: the Layouts page of the picker: save, apply, rename and delete a layout by key', lane: 'original', viewport: { width: 1280, height: 640 } },
  { id: 'workbench-agent-operations', title: 'Workbench: the agent reads the workbench and acts on it through two client operations', lane: 'original', viewport: { width: 1600, height: 640 } },
  { id: 'workbench-add-selection', title: 'Workbench: Add Selection to chat from the editor and the Markdown panel, a reference in the composer and on the send', lane: 'original', viewport: { width: 1280, height: 640 } },
  { id: 'workbench-follow', title: 'Workbench: Follow the agent, a followed run\'s edit shown in a panel without taking the keyboard, paused by the person\'s own navigation and resumed', lane: 'original', viewport: { width: 1280, height: 640 } },
  { id: 'workbench-document-history', title: 'Workbench: a document\'s history drawer, the points listed and previewed, a restore asked first and refused while an edit is unaccepted or when the agent asks', lane: 'original', viewport: { width: 1280, height: 640 } },
  { id: 'workbench-presentation', title: 'Workbench: a document shown another way, the Show as chooser and the next presentation swapped in place, refused with unsaved changes', lane: 'original', viewport: { width: 1280, height: 640 } },
  { id: 'workbench-delegation', title: 'Workbench: a delegation changes panel brought back by a saved layout, the changed files with their letters, the before and after of one, a missing side said in words, hostile paths escaped', lane: 'original', viewport: { width: 1280, height: 640 } },
  { id: 'workbench-delegation-from-chat', title: 'Workbench: the delegations a conversation made, listed under the transcript; Alt+D chooses one and Enter opens its changes panel', lane: 'original', viewport: { width: 1280, height: 640 } },
  { id: 'workbench-replace', title: 'Workbench: Replace across the workspace from Search, asked with a preview, confirmed, run file by file, with a dirty file skipped, stopped between files and summarised', lane: 'original', viewport: { width: 1280, height: 640 } },
  { id: 'workbench-resize', title: 'Workbench: the window resized through three sizes, then the text enlarged, without clipping', lane: 'original', viewport: { width: 1440, height: 900 } },
  { id: 'workbench-keyboard-journey', title: 'Workbench: the keyboard-only journey (tools, a document, changes, a pane, an approval, a terminal) and paste and copy on each surface', lane: 'original', viewport: { width: 1440, height: 900 } },
  { id: 'workbench-studio-fractal', title: 'Workbench: Studio opened by its chord, the Fractal Explorer driven by keys (SIM-001, SIM-002)', lane: 'original', viewport: { width: 1440, height: 900 } },
  { id: 'workbench-changes', title: 'Workbench: Changes with a diff open and a commit draft', lane: 'original', viewport: { width: 1280, height: 640 } },
  { id: 'workbench-semantic-overlay', title: 'Workbench: the accessible overlay over the grid, read through the browser accessibility tree', lane: 'original', viewport: { width: 1280, height: 640 } },
  {
    id: 'workbench-picker',
    title: 'Workbench: the tool picker in two columns',
    lane: 'translation',
    reference: 'workbench-picker@spec-1.0.png',
    // The reference is 2048x454; the render is its aspect at a width that gives the tools pane 86+ cells.
    viewport: { width: 2304, height: 512 },
    tolerance: {
      threshold: 0.2,
      note: 'Hierarchy and interaction reference, not a pixel target: colors, fonts and metrics differ by design (cell grid in a mono face against a proportional UI). The differing share is reported, never a verdict.',
    },
    evidenceDir: 'workbench-picker',
  },
  {
    id: 'organized-sidebar',
    title: 'Organized sidebar',
    lane: 'translation',
    reference: SIDEBAR_REF,
    viewport: { width: 354, height: 1064 },
    region: [59, 0, 354, 1064],
    threadId: 'thread-app-gallery',
  },
  {
    id: 'populated-shell',
    title: 'Populated shell: pins, a long reply with a table and code, the composer and its + menu',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
    threadId: 'thread-app-gallery',
    routes: { populated: true, reviewless: true },
  },
  {
    id: 'reading-strategy',
    title: 'Reading reference: Repository integration strategy with reconstructed Mermaid flowchart and follow-up draft',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
    threadId: 'thread-repo-integration',
    routes: { calmOrganization: true, reviewless: true },
  },
  {
    id: 'reading-strategy-narrow',
    title: 'Reading reference: Repository integration strategy at narrow desktop width',
    lane: 'original',
    viewport: { width: 920, height: 900 },
    threadId: 'thread-repo-integration',
    routes: { calmOrganization: true, reviewless: true },
  },
  {
    id: 'reading-strategy-placeholder',
    title: 'Reading reference: Repository integration strategy with resting empty composer placeholder',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
    threadId: 'thread-repo-integration',
    routes: { calmOrganization: true, reviewless: true },
  },
  {
    id: 'reading-explanatory-ui',
    title: 'Reading reference: Why explanatory UI happens — prose, historical table, JSX example and inline link',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
    threadId: 'thread-explanatory-ui',
    routes: { calmOrganization: true, reviewless: true },
  },
  {
    id: 'reading-citations',
    title: 'Reading reference: Citation-heavy research reply in calm ChatShell',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
    threadId: 'thread-citations',
    routes: { calmOrganization: true, reviewless: true },
  },
  {
    id: 'reading-code-math',
    title: 'Reading reference: Superellipse math and 2D optical veil diff in calm ChatShell',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
    threadId: 'thread-code-math',
    routes: { calmOrganization: true, reviewless: true },
  },
  {
    id: 'reading-long-draft',
    title: 'Reading reference: Long multi-section formatted draft growing naturally in ChatShell',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
    threadId: 'thread-repo-integration',
    routes: { calmOrganization: true, reviewless: true },
  },
  {
    id: 'reading-narrated-long',
    title: 'Reading reference: Over-4,000-character reply with inline Mermaid diagram for queued Read Aloud narration',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
    threadId: 'thread-narrated-long',
    routes: { calmOrganization: true, reviewless: true },
  },
  {
    id: 'reading-busy-agents',
    title: 'Reading reference: Busy multi-agent workspace with active background runs',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
    threadId: 'thread-python-sdk',
    routes: { projectInventory: true, reviewless: true },
  },
  {
    id: 'reading-casual',
    title: 'Reading reference: Short everyday casual conversation in calm ChatShell',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
    threadId: 'thread-casual',
    routes: { calmOrganization: true, reviewless: true },
  },
  {
    id: 'new-chat',
    title: 'New chat: the composer with its three most recent artifacts under it',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
    routes: { populated: true, reviewless: true },
  },
  { id: 'project-home', title: 'Project home: composer, sessions and context on one page', lane: 'original', viewport: { width: 1440, height: 900 } },
  { id: 'session-graph', title: 'Session graph on the canvas: forks from the main, connections, outputs, Make main chat and saved views', lane: 'original', viewport: { width: 1440, height: 900 } },
  {
    id: 'librarian-panel',
    title: 'Librarian panel: what opens from its button at the sidebar foot',
    lane: 'original',
    viewport: { width: 344, height: 420 },
  },
  {
    id: 'compare-pane',
    title: 'Compare pane',
    // Drawn to the owner's sketch of 2026-11-11 (option rows, one preview,
    // Write feedback), which was attached in chat and is not in the repo. The
    // 2026-11-05 reference shows the earlier cards, so the oracle skips this.
    lane: 'original',
    viewport: { width: 380, height: 760 },
  },
  {
    id: 'compare-pane-standalone',
    title: 'Compare pane with shared sidecar composer',
    lane: 'original',
    viewport: { width: 380, height: 900 },
  },
  {
    id: 'review-card',
    title: 'Review card',
    lane: 'translation',
    reference: SIDEBAR_REF,
    viewport: { width: 575, height: 80 },
    region: [471, 370, 575, 80],
  },
  {
    id: 'note-kinds',
    title: 'Note kinds',
    lane: 'original',
    reference: CANVAS_REF,
    viewport: { width: 1280, height: 1000 },
  },
  {
    id: 'program-note',
    title: 'Note on the program canvas',
    lane: 'original',
    reference: CANVAS_REF,
    viewport: { width: 900, height: 600 },
  },
  {
    id: 'response-details',
    title: 'Response details for a reply',
    lane: 'original',
    viewport: { width: 760, height: 620 },
  },
  {
    id: 'response-styles-settings',
    title: 'Settings, response styles',
    lane: 'original',
    viewport: { width: 760, height: 900 },
  },
  {
    id: 'canvas-note-types',
    title: 'Canvas with typed notes',
    lane: 'original',
    reference: CANVAS_REF,
    viewport: { width: 1440, height: 900 },
  },
  {
    id: 'conversation-wide',
    title: 'Conversation on a wide sheet',
    lane: 'original',
    reference: CODING_REF,
    viewport: { width: 1600, height: 1000 },
    threadId: 'thread-app-gallery',
  },
  {
    id: 'glass-compare',
    title: 'Glass materials over the Life field',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
    threadId: 'thread-app-gallery',
  },
  {
    id: 'command-live',
    title: 'A command\'s terminal as it runs, a line at a time, then closing when it ends well',
    lane: 'original',
    viewport: { width: 900, height: 700 },
  },
  {
    id: 'present-view',
    title: 'A reply with an interactive view, its cells editable under it',
    lane: 'original',
    viewport: { width: 1100, height: 900 },
  },
  {
    id: 'view-cells',
    title: 'A view\'s cells in the terminal, edited and run again',
    lane: 'original',
    viewport: { width: 900, height: 700 },
  },
  {
    id: 'face-feel',
    title: 'Tuning how Theo moves',
    lane: 'original',
    viewport: { width: 900, height: 1000 },
  },
  {
    id: 'shell-compare',
    title: 'Shell with Compare open',
    lane: 'translation',
    reference: SIDEBAR_REF,
    viewport: { width: 1479, height: 1064 },
    threadId: 'thread-app-gallery',
  },
  {
    id: 'shell-navigation',
    title: 'Phone navigation across Vault and Notes',
    lane: 'original',
    viewport: { width: 390, height: 844 },
  },
  {
    id: 'notes-workspace',
    title: 'Notes with several notes open side by side',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
  },
  {
    id: 'settings-ai',
    title: 'AI settings and model table',
    lane: 'original',
    viewport: { width: 1920, height: 1080 },
  },
  {
    id: 'settings-responses',
    title: 'Response defaults: style, detail, effort and budgets',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
  },
  {
    id: 'chromeless-gray-scott',
    title: 'Chromeless artifacts: the Gray–Scott App in a reply, as the model wrote it',
    lane: 'original',
    viewport: { width: 1280, height: 1100 },
  },
  {
    id: 'chromeless-gray-scott-kit',
    title:
      'Chromeless artifacts: the Gray–Scott App on @theorem/ui, study C, built from its source',
    lane: 'original',
    viewport: { width: 1280, height: 1100 },
  },
  {
    id: 'presentation-gradient-descent',
    title:
      'Artifact presentation: the gradient-descent exemplar filling the workspace (contract §10)',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
  },
  {
    id: 'presentation-notebook',
    title:
      'Artifact presentation: the Observable exemplar, its stage output filling the workspace (AP-11)',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
  },
  {
    id: 'presentation-marimo',
    title:
      'Artifact presentation: a marimo recording hosted, its static limits said plainly (AP-11)',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
  },
  {
    id: 'composer-glass',
    title:
      'Composer over a full-bleed focused scene: the liquid-glass composer floating at the workspace foot (WP8)',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
  },
  {
    id: 'kit-button',
    title: '@theorem/ui Button: the first example on its Astryx page, in Theorem\'s theme, as an App',
    lane: 'verbatim',
    reference: 'astryx-button@0.7.17-dark.png',
    viewport: { width: 1280, height: 720 },
    renderRegion: KIT_SHEET,
    tolerance: KIT_TOLERANCE,
    evidenceDir: 'chromeless-artifacts/kit/button',
  },
  {
    id: 'kit-number-input',
    title: '@theorem/ui NumberInput: the first example on its Astryx page, in Theorem\'s theme, as an App',
    lane: 'verbatim',
    reference: 'astryx-number-input@0.7.17-dark.png',
    viewport: { width: 1280, height: 720 },
    renderRegion: KIT_SHEET,
    tolerance: KIT_TOLERANCE,
    evidenceDir: 'chromeless-artifacts/kit/number-input',
  },
  {
    id: 'kit-segmented-control',
    title: '@theorem/ui SegmentedControl: the first example on its Astryx page, in Theorem\'s theme, as an App',
    lane: 'verbatim',
    reference: 'astryx-segmented-control@0.7.17-dark.png',
    viewport: { width: 1280, height: 720 },
    renderRegion: KIT_SHEET,
    tolerance: KIT_TOLERANCE,
    evidenceDir: 'chromeless-artifacts/kit/segmented-control',
  },
  {
    id: 'kit-selector',
    title: '@theorem/ui Selector: the first example on its Astryx page, in Theorem\'s theme, as an App',
    lane: 'verbatim',
    reference: 'astryx-selector@0.7.17-dark.png',
    viewport: { width: 1280, height: 720 },
    renderRegion: KIT_SHEET,
    tolerance: KIT_TOLERANCE,
    evidenceDir: 'chromeless-artifacts/kit/selector',
  },
  {
    id: 'kit-slider',
    title: '@theorem/ui Slider: the first example on its Astryx page, in Theorem\'s theme, as an App',
    lane: 'verbatim',
    reference: 'astryx-slider@0.7.17-dark.png',
    viewport: { width: 1280, height: 720 },
    renderRegion: KIT_SHEET,
    tolerance: KIT_TOLERANCE,
    evidenceDir: 'chromeless-artifacts/kit/slider',
  },
  {
    id: 'kit-switch',
    title: '@theorem/ui Switch: the first example on its Astryx page, in Theorem\'s theme, as an App',
    lane: 'verbatim',
    reference: 'astryx-switch@0.7.17-dark.png',
    viewport: { width: 1280, height: 720 },
    renderRegion: KIT_SHEET,
    tolerance: KIT_TOLERANCE,
    evidenceDir: 'chromeless-artifacts/kit/switch',
  },
  {
    id: 'presentation-frame-counter',
    title: 'Presentation: an App counting its frames shows where it is shown; expanding and collapsing leave the count climbing',
    lane: 'original',
    viewport: { width: 1280, height: 720 },
  },
  {
    id: 'chromeless-study-strip',
    title: 'Chromeless artifacts study A: the picture, a caption, one strip of controls; host actions over the corner',
    lane: 'original',
    viewport: { width: 1280, height: 1100 },
  },
  {
    id: 'chromeless-study-inspector',
    title: 'Chromeless artifacts study B: an inspector beside the picture; host actions beneath',
    lane: 'original',
    viewport: { width: 1280, height: 1100 },
  },
  {
    id: 'chromeless-study-overlay',
    title: 'Chromeless artifacts study C: the picture alone, controls over it on demand; host actions over the corner',
    lane: 'original',
    viewport: { width: 1280, height: 1100 },
  },
  {
    id: 'cpu-gpu-tradeoff',
    title: 'CPU or GPU: the tradeoff notebook',
    lane: 'original',
    viewport: { width: 960, height: 1500 },
  },
  {
    id: 'cpu-gpu-measured',
    title: 'CPU or GPU: measured timings, CPU-only run',
    lane: 'original',
    viewport: { width: 960, height: 1400 },
  },
  {
    id: 'cpu-gpu-awaiting-gpu',
    title: 'CPU or GPU: timings awaiting a GPU host',
    lane: 'original',
    viewport: { width: 960, height: 400 },
  },
  {
    id: 'cpu-gpu-model',
    title: 'CPU or GPU: the cost model in Python, runnable in the browser',
    lane: 'original',
    viewport: { width: 960, height: 900 },
  },
  {
    id: 'composer-paper',
    title: 'Composer on paper, new conversation',
    lane: 'original',
    viewport: { width: 760, height: 560 },
  },
  {
    id: 'composer-markdown',
    title: 'Composer holding formatted Markdown',
    lane: 'original',
    viewport: { width: 760, height: 760 },
  },
  {
    id: 'chat-program',
    title: 'A program the agent wrote',
    lane: 'original',
    viewport: { width: 760, height: 560 },
  },
  ...ACTIVITY_STATES.map((state): StoryMeta => ({
    id: `activity-${state}`,
    title: `Activity line: ${state}`,
    lane: 'original',
    viewport: { width: 760, height: 560 },
  })),
  ...TRANSCRIPT_STATES.map((state): StoryMeta => ({
    id: `activity-transcript-${state}`,
    title: `Activity: a long run of commands, ${state}`,
    lane: 'original',
    viewport: { width: 1000, height: 820 },
  })),
  {
    id: 'activity-transcript-streaming',
    title: 'Activity: a long run of commands, arriving',
    lane: 'original',
    viewport: { width: 1000, height: 820 },
  },
  {
    id: 'activity-library-reads',
    title: 'Activity: 45 recorded steps that read 9 library files',
    lane: 'original',
    viewport: { width: 1000, height: 820 },
  },
  {
    id: 'activity-approval-high',
    title: 'Activity line: an approval Theorem marks high risk',
    lane: 'original',
    viewport: { width: 760, height: 560 },
  },
  {
    id: 'face-bench',
    title: 'Theo: the bench, every way to move the face',
    lane: 'original',
    viewport: { width: 1000, height: 620 },
  },
  {
    id: 'face-book',
    title: 'Theo: every performance in the book, stopped at its fullest',
    lane: 'original',
    viewport: { width: 780, height: 860 },
  },
  {
    id: 'face-in-shell',
    title: 'Theo in the shell, beside Kit',
    lane: 'original',
    viewport: { width: 1280, height: 800 },
    threadId: 'thread-app-gallery',
  },
  {
    id: 'face-visit',
    title: 'Theo on a page with an artifact, to visit',
    lane: 'original',
    viewport: { width: 1280, height: 800 },
  },
  {
    id: 'face-point',
    title: 'Theo on a page with things to point at',
    lane: 'original',
    viewport: { width: 1280, height: 800 },
  },
  {
    id: 'face-sound',
    title: 'Theo on a page with a reply to read aloud',
    lane: 'original',
    viewport: { width: 1280, height: 800 },
  },
  {
    id: 'face-listen',
    title: 'Theo as a microphone, listening to the person',
    lane: 'original',
    viewport: { width: 1280, height: 800 },
  },
  {
    id: 'theo-face-inverse',
    title: 'Theo on the terminal surface: inverse face in dark, light and a custom palette',
    lane: 'translation',
    reference: 'theo-face@7fa8fcb3.png',
    viewport: { width: 1000, height: 600 },
    tolerance: {
      threshold: 0.2,
      note: 'The reference is the chat face (bare light eyes on dark, dark visor on light); the render is its terminal inverse. They are meant to differ: the collage shows the expression and shape are the same, not that the colours match.',
    },
    evidenceDir: 'theo-face-inverse',
  },
  {
    id: 'code-blocks',
    title: 'Code blocks: a diff, a named file, a command and plain text',
    lane: 'original',
    viewport: { width: 900, height: 900 },
  },
  {
    id: 'tool-pills',
    title: 'Tool calls: done, failed and running',
    lane: 'original',
    viewport: { width: 760, height: 560 },
  },
  {
    id: 'plan-card',
    title: "Plan card: the harness plan as drafted, in the thread",
    lane: 'original',
    viewport: { width: 1280, height: 900 },
  },
  {
    id: 'plan-card-under-way',
    title: 'Plan card: the harness plan under way, one task deviating',
    lane: 'original',
    viewport: { width: 1280, height: 720 },
  },
  {
    id: 'agent-artifact-runtime',
    title: 'Live App runtime continuity',
    lane: 'original',
    viewport: { width: 1280, height: 800 },
    routes: { runtimeApp: true },
  },
  {
    id: 'agent-activity-compact',
    title: 'Agent activity: the compact preview above the composer',
    lane: 'original',
    viewport: { width: 1280, height: 800 },
  },
  {
    id: 'agent-activity-drawer',
    title: 'Agent activity: the bottom drawer, a working thread selected',
    lane: 'original',
    viewport: { width: 1280, height: 800 },
  },
  {
    id: 'agent-activity-inventory',
    title: 'Agent activity: project runs and terminal control',
    lane: 'original',
    viewport: { width: 1280, height: 800 },
    routes: { projectInventory: true },
  },
  {
    id: 'agent-activity-readability',
    title: 'Agent activity drawer with the terminal readability transcript',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
    routes: { terminalReadability: true },
  },
  {
    id: 'agent-activity-right-all',
    title: 'Agent activity: the right drawer over All work, with project labels',
    lane: 'original',
    viewport: { width: 1280, height: 800 },
  },
  {
    id: 'agent-activity-workspace',
    title: 'Agent activity: the full agent workspace, a thread waiting for approval',
    lane: 'original',
    viewport: { width: 1280, height: 800 },
  },
  {
    id: 'presence-inline-journey',
    title: 'Agent presence redesign: inline command terminals in conversation with direct immersive workspace expansion',
    lane: 'original',
    viewport: { width: 1280, height: 800 },
  },
  {
    id: 'presence-expanded-single',
    title: 'Agent presence redesign: originating work expanded into the single-pane immersive Pi workspace',
    lane: 'original',
    viewport: { width: 1280, height: 800 },
  },
  {
    id: 'presence-expanded-split',
    title: 'Agent presence redesign: originating work with a second tightly joined pane and human input fencing',
    lane: 'original',
    viewport: { width: 1280, height: 800 },
  },
  {
    id: 'presence-two-agents-task',
    title: 'Agent presence redesign: continuous 7-step two-agent task with file diff, interactive artifact, human intervention, and optional drawer',
    lane: 'original',
    viewport: { width: 1280, height: 800 },
  },
  {
    id: 'tool-calls-check',
    title: 'Tool calls: an App check with its problems',
    lane: 'original',
    viewport: { width: 760, height: 560 },
  },
  {
    id: 'immersive-construction',
    title:
      'Immersive artifact: a construction in the workspace, with the composer floating over it',
    lane: 'original',
    viewport: { width: 1280, height: 900 },
  },
  {
    id: 'reference-gradient-descent',
    title:
      'Reference construction: gradient descent, the loss landscape as the page',
    lane: 'original',
    viewport: { width: 1280, height: 900 },
  },
  {
    id: 'reference-pendulum',
    title:
      'Reference construction: a pendulum in a Rapier world, full-bleed, with checkpoints',
    lane: 'original',
    viewport: { width: 1280, height: 900 },
  },
  {
    id: 'reference-trust-toy',
    title:
      'Reference construction: a spring network built with create, duplicate, delete and extract',
    lane: 'original',
    viewport: { width: 1280, height: 900 },
  },
  {
    id: 'python-analysis',
    title:
      "Scientific Python: a NumPy/SciPy analysis of the bowl, run on Theorem's compute route, with its figure as the page",
    lane: 'original',
    viewport: { width: 1280, height: 900 },
    // The compute route AND the session bootstrap: a write to Theorem's
    // interface is made with the CSRF token Theorem issued, so the token has to
    // come from Theorem too.
    live: ['/api/compute/v1', '/api/chat/v1/bootstrap'],
  },
  {
    id: 'immersive-journey',
    title:
      'Immersive artifact: building a pendulum by conversation, controls and direct acts, with no inspector',
    lane: 'original',
    viewport: { width: 1280, height: 900 },
  },
  {
    id: 'immersive-adapters',
    title:
      'Immersive artifact: one model, a Rapier world stepping it, drawn by three and by Phaser',
    lane: 'original',
    viewport: { width: 1280, height: 900 },
  },
  {
    id: 'reference-trust-rule',
    title:
      'Reference construction: a trust rule played by a Phaser game — change a strategy or who pays whom, and watch the next rounds',
    lane: 'original',
    viewport: { width: 1280, height: 900 },
  },
  {
    id: 'scenery-hopfield',
    title:
      'SceneryStack 1.1: Hopfield associative memory — 8×8 binary neuron grid over the 2D overlap energy landscape',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
  },
  {
    id: 'scenery-gradient-descent',
    title:
      'SceneryStack 1.1: Gradient descent on a rotated quadratic bowl with direct-manipulation iterate and step vector',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
  },
  {
    id: 'scenery-workbench',
    title:
      'SceneryStack 1.1: Acceptance & multi-view live workbench across all fixtures and rendered primitives',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
  },
  {
    id: 'live-computation-workbench',
    title:
      'Live Computation 1.0: SceneryStack 3.0 direct-manipulation gradient descent with luma.gl 10.0.0 WebGPU compute, embedded cables.gl patch, live observer activation, and Slice C/D checks',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
  },
  {
    id: 'playcanvas-artifact-pipeline',
    title:
      'PlayCanvas Artifact Pipeline 1.0: PlayCanvas 2.24.3 retained 3D organism & flow graph driven by @theorem/luma 10.0.0 WebGPU compute and @theorem/ascii textmode.js 0.18.2',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
    live: ['/api/apps/v1/artifacts'],
  },
  {
    id: 'live-app-host',
    title:
      'Ordinary Theorem App Host: compiles and mounts any ordinary Theorem App HTML document inside PinnedAppFrame behind the floating glass composer',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
    live: [
      '/api/compute/v1',
      '/api/apps/v1/artifacts',
      '/api/media/v1',
      '/api/chat/v1/bootstrap',
    ],
  },
  {
    id: 'patch-canvas',
    title: 'Canvas: creative engine over the reference host (input, text, picture; fan-in; stale; waiting)',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
  },
  {
    id: 'programmable-canvas-stack',
    title: 'Programmable Canvas 1.0: Node component stack, sealed fields, Graph Lisp source map, and shared canvas host',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
  },
  {
    id: 'programmable-canvas-tracker',
    title: 'Programmable Canvas 1.0: Zero-program tracker, dual assessment bars, shared metric views, and handoff panel',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
  },
  {
    id: 'programmable-canvas-artifacts',
    title: 'Programmable Canvas 1.0: Mixed editable artifact with live generated/edited images and isolated app installations',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
  },
  {
    id: 'programmable-canvas-studio',
    title: 'Programmable Canvas Studio: Real ProgramCanvas + NodeInspector + Registry Palette on SharedCanvasHost (4-pathway heterogeneous graph)',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
  },
  {
    id: 'programmable-canvas-chat-mixed',
    title: 'Programmable Canvas Mixed Artifact: Live Chat part and Canvas EmbedBlock sharing one canonical server record',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
  },
  {
    id: 'cdf12-ssx10-harness',
    title:
      'CDF 1.2 & SSX 1.0 Live Acceptance Probe Harness (CDF12-A01..A06, SSX10-A01..A06)',
    lane: 'original',
    viewport: { width: 1440, height: 900 },
  },
  ...ARTIFACT_STORIES.map(({ id, title }): StoryMeta => ({
    id,
    title: `Artifact: ${title}`,
    lane: 'original',
    viewport: { width: 760, height: 900 },
  })),
  ...SCENE_STORIES.map(({ id, title }): StoryMeta => ({
    id,
    title: `Scene: ${title}`,
    lane: 'original',
    viewport: { width: 1280, height: 900 },
  })),
  ...PALETTE_STORIES,
]

export const findStory = (id: string) =>
  STORIES.find((story) => story.id === id)
