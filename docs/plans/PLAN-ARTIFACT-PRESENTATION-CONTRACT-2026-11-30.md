# Plan: Artifact Presentation Contract implementation

Date: 2026-11-30. Source contract: `THEOREM-ARTIFACT-PRESENTATION-CONTRACT-2026-11-30.md`
(Travis's handoff). Base revision: `86b8e905` (current `main`). This plan is the
single source of truth for the work packages below; each package names its files,
its rule, and the acceptance criteria (AP-xx) it proves.

## Product outcome

An interactive artifact that is the main answer owns the application workspace:
full-bleed stage, no transcript-width card, no title bar, no persistent
"Running / What's saved" row. A compact dock floats playback/parameter controls;
notes attach to semantic anchors; the real composer stays usable over the scene
and its bounds are published as exclusion geometry. The same runtime, iframe and
state survive inline → panel → focused → inline. Every interactive format (HTML/
React App, Observable, marimo/Python, scenes) goes through the same host boundary.

## Decisions (data shape first)

### D1. Presentation comes from the active holder, never DOM ancestry

The host already knows the holder: `record.holder` → `slots.get(holder)` →
`{ element, fill }`, and `surfaceOf(record, holder)` → `RuntimeSurface`
(`artifact-runtime.ts`). Add a host-published environment per runtime:

```ts
/** What the host tells a persistent runtime about where it is shown. */
export type RuntimePresentation = {
  mode: PresentationMode // inline | panel | expanded (wire enum unchanged)
  room: HTMLElement | null // the active holder's slot element
  fill: boolean // the slot allocates a fixed rectangle
}
```

- Surface → wire mode: `inline → 'inline'`, `docked → 'panel'`,
  `expanded → 'expanded'`, `cabinet → 'inline'`. No new wire enum value: the
  focused workspace is the host's `expanded` surface with real workspace
  geometry (contract §4.1 allows reusing mode values whose meaning fits).
- Published from the placement loop (`usePlacement`) into a small external
  store keyed by runtime id (same pattern as `heights`/`heightListeners`),
  read by a `useRuntimePresentation(runtimeId)` hook. Only changes are published.
- `HostedRenderer.Runtime` gains an optional `presentation` prop; `AppRuntime`
  passes it to `DocumentAppView` → `BlockFrame`.
- `BlockFrame` gains optional `presentation?: { mode; room }` overriding
  `FramePresentation` context and the `closest('[data-presentation-room]')`
  lookup. `followPresentation(connection, element, mode, room?)` takes an
  explicit room getter; non-hosted frames keep the ancestry lookup.

Proves: G1, G4, AP-04.

### D2. One sizing rule: the holder owns the outer rectangle

- `mode === 'inline'`: unchanged. `fills` → `clamp(360px, 70vh, 720px)`;
  otherwise measured content height. Inline is a reading reference.
- `mode === 'panel' | 'expanded'` with a room: the frame's outer width and
  height are the room's. `frame.resize` content messages cannot enlarge it.
  The iframe fills the room; a document artifact scrolls inside its own frame
  (one scroll owner). Fill slots set the runtime element's `overflow: hidden`
  (no nested host scrollbar).
- Height chain invariant for fill: runtime element (px from placement) →
  DocumentAppView root → BlockFrame container → iframe all have determined
  height (`h-full` chain). Chrome in hosted mode floats (absolute), it does not
  take flow space away from the stage.
- `measure()` in `presentation.ts`: non-inline height = room.clientHeight.

Proves: G5, AP-01, AP-05.

### D3. Focused workspace is a shell surface, not a modal card

- `ExpandedView`'s inset card (`inset-2 sm:inset-6 rounded-artifact bg-artifact
  p-3` + title h2 + RuntimeStatus) is replaced by a full-bleed workspace surface
  owned by the shell's workspace area. The stage `<dialog>` stays a non-modal
  overlay layer for runtime elements; `showModal()` for expanded goes away.
- The focused slot covers the workspace area edge-to-edge. The real composer
  remains in the shell above the scene (higher stacking), usable while the scene
  is open; its measured rect is published as an exclusion region. The host menu
  rect is also an exclusion.
- Transcript is recoverable: a host action ("Show conversation") restores the
  previous holder; historical inline references remain navigable.
- Escape policy: close a local open panel/menu first, then exit focused
  presentation (`restore()`), explicitly in the host.
- The composer-collapse subscription in `ArtifactRuntimeHost` (asking collapses
  the modal) is removed: asking keeps the scene open (AP-09).
- Opening focused presentation for a new main answer is under the user's current
  preference; an unrelated output must not steal focus while typing elsewhere.

Proves: G6, AP-02 (geometry side), AP-08, AP-09, AP-12 (focus/keyboard).

As built (WP2), and the one fork taken — **superseded by WP8:**

- The shell owns the rectangle: `components/shell/workspace-surface.tsx`
  publishes the column a focused artifact takes (the dock's column, marked
  `data-workspace-area`). The host portals the scene there.
- ~~Fork: the scene ends at the composer's top edge rather than continuing
  behind it.~~ **WP8 (see below) replaced this:** the composer no longer holds
  the scene back. The paragraph is kept for the history of the decision.
  The composer is inside the conversation's scroll container, i.e. under the
  sheet's stacking context, while every runtime's element lives in the stage
  over the whole page: a scene that extended behind the composer could not be
  painted *under* it without hoisting the composer out of the thread, so the
  composer would be covered and unusable — the thing D3 exists to fix. The
  measured composer rect is still published as an exclusion.

As built (WP8), and how the fork was undone:

- **The scene is the whole column; the composer floats over its foot.**
  `components/shell/workspace-surface.tsx` is `inset-0` — the composer band
  (`--composer-band`) and the measurement that wrote it are gone.
- **The composer leaves the column to paint over the scene, and nothing of it
  remounts.** `components/shell/composer-float.tsx` publishes a fixed host
  above the runtime stage (`z-31`, under menus and drawers) that reproduces the
  conversation track's box — its width, its container, its resolved composer
  limit and the page padding its container queries decide — so the composer's
  own sizing rules compute the box they compute in the thread. `ComposerSlot`
  (`thread.aui.tsx`) renders the real composer into one element for its whole
  life and moves *that element* between its footer slot and the host: the React
  tree never changes, so the Milkdown editor keeps its draft and undo history;
  a placeholder keeps the footer's height (the transcript's scroll) and focus
  follows the element.
- **The glass shows the scene.** The host is outside the conversation's isolated
  stacking context, so the composer element's `backdrop-filter` samples the
  stage's pixels behind it — proved in Chrome by moving the scene's hue only
  (the glass region's mean colour moved by 26). The pane's own material (the
  Life field, the sheet's gradient) is unchanged.
- Everything else D3 asked for holds: the composer's rect is still published as
  an exclusion (its mark travels with the element), Ask keeps the scene, Escape
  is still the host's, and `showModal()` is still never used.
- Chrome floats: "Show conversation", the host's one standing control, is drawn
  in the stage after the runtime layer, over the scene's top corner, and marked
  as an exclusion. No title bar, no status row at rest; the App's own menu still
  speaks (D4).
- Focus: opening the workspace moves focus to that control only when what had
  focus is covered by the scene (WCAG 2.4.11), and restoring returns it to the
  opener. Typing in the composer keeps focus. The covered transcript is marked
  `inert` by the Thread's `concealed` prop, read from the runtime store in
  `ModeView`.
- Escape: the stage is never modal, so the browser has no closing policy to
  apply. The host reads Escape on the window (after every panel's own handler)
  and restores only if nothing else consumed it — Base UI's dismiss calls
  `preventDefault`, so a menu closes first.
- Preference (requirement 5): **reused `useFollow` ("Follow the Agent")** rather
  than adding one. `takeWorkspaceOnArrival` opens a new main answer's live App
  focused while Follow is on; Follow paused, a non-live answer, or any output
  that is not the arriving answer opens nothing, and the open moves no focus.
  The non-hosted inline fallback keeps its own modal collapse on Ask (it is a
  modal, and its view is the whole page while open).

### D4. Chrome policy lives at the runtime owner

- `AppToolbar` (document-app.tsx): in hosted views a healthy toolbar collapses to
  one small "App actions" menu button (Stop/Run, Edit source, Ask, Reload,
  What's saved inside). Attention (`!running || changed || attention`) keeps the
  full row visible. No CSS-ancestry hiding: the component decides from a
  `hosted` flag, so it works under the portal. The stale
  `[data-slot='inline-artifact'] … [data-slot='app-toolbar']` selectors in
  styles.css are removed/replaced by the owner policy.
- `RuntimeStatus`: no persistent row in hosted views at rest. Status text and
  receipts are available on demand in the host menu; attention states
  (negative tone, restart needed, unsaved work needing action) stay visible in
  context.
- Management remains keyboard and touch reachable (menu is a real button;
  `pointer-coarse` sizing).

Proves: G3, AP-02.

### D5. Wire environment extension (backward compatible)

`Presentation` (sandbox/protocol.ts) gains optional fields; old frames ignore
them, old hosts omit them:

```ts
export interface Presentation {
  mode: PresentationMode
  width: number
  height: number
  /** Device pixels per CSS pixel, for backing buffers only. */
  dpr?: number
  /** Host overlays to keep clear of, CSS px from the frame's top-left. */
  exclusions?: Array<{ x: number; y: number; width: number; height: number }>
  /** Whether the frame is on screen; hidden frames should pause drawing. */
  visible?: boolean
}
```

- `applyPresentation` keeps writing `data-theorem-presentation` and
  `--theorem-available-width/height`; listeners read the new fields.
- `followPresentation` fills `dpr` (window.devicePixelRatio), `visible`
  (from the runtime element's `data-visible`), and `exclusions` when the host
  supplies them (composer + host menu rects, converted to frame coordinates).
- Coordinates are CSS pixels from the frame's top-left; GPU backing buffers may
  use device pixels but annotation coordinates never do.

Proves: contract §4.2, AP-08, AP-15 (visibility signal).

### D6. Stage/Dock fill and measured exclusions

- `Stage` (lib/blocks/ui/stage.tsx): presentation-driven fill. Non-inline with a
  bounded allocation → use `--theorem-available-width/height`, no aspect ratio,
  no outer padding/width cap; redraw without recreating the model. Inline keeps
  aspect ratio. Canvas backing buffers scale by dpr; mathematical transforms
  stay uniform (AP-06).
- `Dock`: replace hard-coded 56/104px top strips with measured exclusions from
  the presentation environment plus local `KeepClear` regions. Preferred corner
  with stable placement (no per-frame corner jumping); collapse secondary
  controls or use a sheet when space is insufficient.
- `AnnotationLayer` placement avoids host exclusions as well as controls.

Proves: G5 (Stage/Dock), AP-06, AP-07, AP-08, AP-12.

### D7. Notebooks join the same host boundary

Observable and marimo render through a hosted renderer (one persistent frame per
runtime, views slot it) instead of an in-place `BlockFrame` per view. A notebook
may nominate a stage output (`theorem.stage` cell/output identity) that fills the
workspace; other outputs remain inspectable. Re-execution disposes old mounts
and control registrations through cell invalidation. Static exports advertise
their limits (no live picking/sliders claimed).

Proves: AP-11, AP-03/AP-15 for notebooks.

As built (WP4), and the forks taken:

- `theorem-observable` and `theorem-marimo` are hosted renderers, both run by
  one `NotebookRuntime`; a view of a saved notebook is `HostedArtifact`, exactly
  as a view of an App is. The answer, the dock and the workspace each mark a
  slot, and the host owns the frame, its cells and their saved state.
- **Fork: the host hands a runtime the revision its view attached**
  (`RuntimeRecord.artifact`). A notebook's cells live in its part, not in its
  document, so resolving by `documentId` alone would drop the message's revision
  when a head cannot be read, and a view in another chat would have nothing to
  draw. It is the same seam an App uses for its own state.
- **Fork: a hosted notebook's line stays in flow above its frame**, instead of
  floating over the stage the way the App's actions menu does. The line is
  provenance (a recording's host and date, whether a native host is connected)
  that marimo's honesty rule needs visible, and floating it would collide with
  the host's own "Show conversation" in the workspace's corner. The frame is
  given what the line leaves of the holder's rectangle, so the notebook's
  document still has one scroll owner and no message from it can enlarge the
  frame.
- WP7's finding (a) is corrected: the notebook frame already *served*
  `presentation.changed` (its page is built by `hostedAppDocument`, bridge and
  all). What was missing was the holder-derived mode and room — a frame the host
  portals has no ancestry to read them from — and a page that used them. Both
  are now true, and `format:observable` says so.
- Stage: a cell marked `theorem.stage` is marked in the frame's document and
  takes the room only when the host fills the surface (`panel`, `expanded`); the
  rest of the notebook stays below it, inspectable, in the same scroll. An
  inline notebook, and one that marks nothing, keeps document presentation.
- Controls: `views.param` registers a named control (kind, bounds and options
  read off the input), so `app.control` and the person's pointer reach one
  setter, and the registration is disposed when the cell replaces its element.
  **Corrected by WP9:** it registered in the notebook runtime bundle's own map.
  A frame is two bundles — the App bridge, which serves `controls.list` and
  `controls.act`, and the notebook runtime, which carries `views.ts` — so the
  control was one no `app.control` could name, and the unit test passed because
  it read the same copy. It now registers through the page's bridge
  (`window.theorem`), as `@theorem/ui`'s controls do, and keeps the local
  registry only where no bridge exists.
- **Corrected by WP9 — the answer is an inline view.** A notebook is `bare` in
  a reply, and the bare branch drew its artifact without an inline surface: a
  hosted notebook attached as a `docked` view of the answer, so the host laid
  the frame out as a panel (a zero-height slot in the reply, no picture). The
  bare branch now marks its view `inline`, as the live-answer branch does.
- **Corrected by WP9 — the panel and the height chain.** The panel decided
  whether its view fills from the artifact's *session*, and a notebook has none:
  the slot had no height and the host hid the frame. Fill now follows the host's
  answer (a hosted renderer's view is the runtime's rectangle). The host's
  keyboard guard also wrapped each runtime in a plain div with no height, so a
  renderer whose root asks for the room resolved `height: 100%` against its own
  content; the wrapper is `display: contents` now.
- Honest limits: a notebook with no saved document, and an older pinned
  revision, are not hosted; marimo's recorded outputs say they are a picture
  (notes can point at them; picking, moving and recomputing need a page running
  the notebook), and a marimo stage nomination waits for a field in the
  publication contract it can name its cells by.


### D8. Capability records (UI side)

`src/lib/artifacts/capabilities/records.ts`: publish records for
`@theorem/annotate` and `@theorem/runtime`; make `theorem.presentation`
discoverable from the generic bridge reference and every relevant format record;
searchable terms ("callout", "anchor", "floating controls", "fill workspace",
"safe region") in summaries/affordances, not only section bodies. Backend
records (`Theorem` repo: conversation_app/source.md, bridge.md,
conversation_app.rs) are NOT in this worktree — report as follow-up.

Proves: G7 (UI half), contract §9.

## Verified source facts (scout map, base 86b8e905)

- Shell mounts the host once: `src/components/shell/signed-in-chat.tsx:37`,
  beside `ChatShell`, inside `TheoremRuntimeProvider`.
- Composer: `src/components/chat/composer.tsx:85` (`Composer`), editor in
  `composer-editor.tsx:712`; Ask path: `composer-references.tsx:124` (`askAbout`),
  `focusComposer()` at `:135`. The composer is NOT inside the host dialog; the
  modal expanded state makes it inert — D3 must change the modal rules.
- `inline-artifact.tsx` is itself a `<dialog data-slot="inline-artifact"
  data-layout>` with `[data-presentation-room]` at `:149` and
  `FramePresentation` at `:150`; hosted apps delegate expansion to the host.
- Panel: `artifact-panel.tsx` room wrapper `:292-298`, `FramePresentation
  value="panel"` `:339`, hosted view under `RuntimeSurfaceContext value="docked"`
  `:363`.
- Chromeless CSS: `src/styles.css:341-380`, all gated on
  `[data-slot='inline-artifact'][data-layout='inline']` ancestry; no
  `artifact-runtime-layer` selectors exist. `@container artifact` set in
  `inline-artifact.tsx:121`.
- Stage/Dock: `stage.tsx:20-29` (aspect vars), `:43-68` (Dock); `stage.css:20-30`
  dock `inset: 56px 10px 10px`, `:61-67` narrow `top: 104px`. `KeepClear`:
  `annotate/layer.tsx:339-348`; placement `annotate/place.ts` (`choose`,
  `cleared`, `cost`).
- Notebooks: `notebook-artifact.tsx:261` renders `BlockFrame` in place; not a
  hosted renderer. Only `theorem-app` is hosted (`artifact-renderers.tsx:239`).
- Capability records: `records.ts:701` `INTERFACE_RECORDS`; `@theorem/ui` record
  `:302` with `presentation` section `:372-375`; no annotate/runtime records.
  Records are digested: `publication.test.ts:49` expectations must be updated
  with any record change.
- Tests: `bun test` (happy-dom preload `test/happy-dom.ts`, helpers in `test/`,
  incl. `test/blocks/render`). Existing: `artifact-runtime-host.test.tsx`,
  `artifact-runtime-ac14.test.tsx`, `artifact-panel.test.tsx`,
  `inline-artifact.test.tsx`, `inline-app.test.tsx`, `document-app.test.tsx`,
  `notebook-artifact.test.tsx`. NO tests for `block-frame.tsx`,
  `presentation.ts`, `sandbox/presentation.ts`, `stage.tsx` — WP1/WP3 add them.
- e2e: `scripts/e2e/*.mjs` with `playwright-core` via `scripts/e2e/lib.mjs`
  (chromium/firefox); no playwright.config. Dev server: `bun run dev` → port
  3000; stories at `/story/<id>`. Fixtures: `src/stories/fixtures/` (Gray–Scott
  is the closest analog; no gradient-descent fixture exists).
- Binding docs: `docs/plans/chromeless-artifacts.md` (Study C: picture alone,
  floating Pause/Reset/Parameters; one owner per control; presentation bridge;
  no restart on resize/theme) and `docs/plans/interactive-answer-artifacts.md`
  (inline chromeless; expanded "light framing"). The 2026-11-30 contract
  SUPERSEDES the "expanded adds light framing" direction: focused workspace has
  no title bar or status row at rest. Keep the rest (identity, one control
  owner, no restart).

## Work packages and order

| WP | Scope | Decisions | Files | Depends on |
| --- | --- | --- | --- | --- |
| WP1 | Host environment + fill sizing + chrome policy | D1, D2, D4, D5 (wire fields) | artifact-runtime-host.tsx, artifact-runtime.ts, artifact-renderers.tsx, block-frame.tsx, presentation.ts, sandbox/presentation.ts, sandbox/protocol.ts, document-app.tsx, styles.css, bridge.ts (+tests) | — |
| WP2 | Focused workspace + composer integration | D3 | shell workspace owner, artifact-runtime-host.tsx (expanded path), artifact-panel.tsx, composer exclusion publication (+tests) | WP1 |
| WP3 | Stage/Dock fill + exclusions | D6 | lib/blocks/ui/stage.tsx, stage.css, dock, lib/blocks/annotate/layer.tsx (+tests) | WP1 |
| WP4 | Notebook hosted renderer + stage output | D7 | notebook-artifact.tsx, notebook runtime/frame adapters, artifact-renderers.tsx (+tests) | WP1, WP2 |
| WP5 | Gradient-descent exemplar + real-host browser checks | contract §10 | new fixture + e2e script under scripts/e2e/, tests/fixtures | WP1–WP3 |
| WP6 | Capability records + docs | D8 | lib/artifacts/capabilities/records.ts, docs | — |
| WP7 | Backend records + bridge/source references (Theorem worktree) | D8, G7 | agent crate: conversation_app/source.md, bridge.md, conversation_app.rs, artifact_capabilities.rs | — |

WP1 first (foundation). Then WP2, WP3, WP6 in parallel (disjoint files). Then
WP4, WP5 in parallel. Review + browser verification last.

## Verification

- Unit: `bun test <file>` per package; full `bun test` before landing.
- Types/lint: `bun run typecheck`, `bun run lint` (scoped), `bun run check`
  (prettier) on touched files.
- Real host boundary: e2e script (playwright-core, pattern of scripts/e2e/*.mjs)
  driving the dev server (`bun run dev`, port 3000) with the actual composer and
  portal host. Receipts kept separate: source saved / build completed / runtime
  started / revision visible in a named surface / interaction performed
  (contract §9). Wide desktop, split pane, narrow mobile viewport; light/dark;
  keyboard; reduced motion.
- AP-03: pause execution, record exact step/state, cycle inline → panel →
  focused → inline + window resize, assert same runtime id, same iframe element,
  equal state.
- Visual confirmation in a real browser (screenshot) distinct from build
  receipts; when no page is attached, report unavailable once (AP-14).


## Rules for every package (ub-mode)

- Write the failing test first; see it fail for the expected reason; smallest
  change that passes. Test behavior a user would see, not implementation.
- One decision in one place; subtract before adding; keep illegal states
  unrepresentable.
- Commit small and ordered: why / what / how proved. Do not push (landing is
  coordinated at the end).
- Report an action log with the final message.

## Verification path (confirmed on this machine)

- Full real stack: `E2E_SERVER_BIN=~/.theorem/e2e/bin/rustyred-thg-server node
  scripts/e2e/stack.mjs` (binary present, e2e store/secrets exist from prior
  runs). UI on port 3102, dev sign-in as `claude-e2e`; scenarios use
  `scripts/e2e/lib.mjs` (`open`, `check`, `finish`). This is the AP-13 path:
  real composer + portal host.
- Story path (no backend): dev server `/story/runtime-app` mounts the real
  `ArtifactRuntimeHost` + `ArtifactPanel` + part renderers
  (`src/stories/fixtures/runtime-app.tsx`); `/story/presentation-frame-counter`
  and `/story/chromeless-gray-scott` exist. Useful for geometry/state checks.

## Review guidance (Modern Web Guidance skill)

Travis installed `modern-web-guidance` (GoogleChrome) at
`.agents/skills/modern-web-guidance` (gitignored; local). Use it for review:
`npx -y modern-web-guidance@latest search "<2–5 word capability query>"` then
`retrieve "<ids>"` (set `TMPDIR="$DELTA_SCRATCH_DIR"` so large saved guides
survive for read_file). Retrieved `dialog` + `menu` guides; rulings that bind
this work:

- Focused workspace = dialog guide **Rule 2** (user keeps working in the page):
  non-modal, page interactive, visible close control, no manual focus trap /
  inert toggling on native modals, focused elements not completely obscured
  (WCAG 2.4.11). `showModal()` only for genuinely blocking overlays.
- Host actions = popup **menu** (Rule 3: not a dialog). Reuse the repo's Base UI
  menu primitive. Verify: Tab reaches trigger without opening; Enter/Space/
  ArrowDown open+enter; Esc closes one level and restores focus to trigger;
  pointer-open keeps focus on trigger without ring; arrows move items; menu
  flips at viewport edges (position-try-fallbacks / the primitive's collision
  handling). Tab leaves the menu; no focus left in hidden content.
- Don't set `display` on `<dialog>` unconditionally (scope `dialog[open]`); the
  stage's always-open non-modal `block` is intentional.
- Menu animation (if any): <150ms opacity/translate under
  `prefers-reduced-motion: no-preference`.
- Reviewer and WP2/WP3/WP5 must search+retrieve the guides for their own
  patterns (anchor positioning, accessibility, resize/canvas) and cross-check
  the implementation against them; attribute Modern Web Guidance in summaries
  where it shaped code.

## Master action log

1. Read contract handoff (Downloads) + screenshot; mapped completion criteria to
   AP-01…AP-15 and the per-format fill table.
2. DeepSeek scout mapped the architecture at base 86b8e905 (report folded into
   "Verified source facts" above); confirmed G1–G7 against current source.
3. Read core files directly: protocol.ts, presentation.ts (host + sandbox),
   block-frame.tsx, artifact-runtime-host.tsx, artifact-runtime.ts,
   artifact-renderers.tsx, app-revision-frame.tsx, document-app.tsx toolbar,
   signed-in-chat.tsx; wrote decisions D1–D8 and this plan.
4. `bun install` (16s); baseline `bun test` on host/document-app/inline-artifact:
   18 pass, 0 fail.
5. Dispatched WP1 (DeepSeek, peer-worker, shared) — foundation D1/D2/D4/D5.
6. Dispatched WP6 (DeepSeek, peer-worker, shared) — capability records D8.
7. Confirmed e2e server binary at ~/.theorem/e2e/bin/rustyred-thg-server for
   real-stack verification; identified story fixtures as the no-backend path.
8. Travis installed modern-web-guidance skill; reviewed SKILL.md (safe, scoped
   npx commands). Reverted installer's degradation of tracked skills-lock.json
   (it blanked every existing computedHash); skill works from gitignored
   .agents/ without the lock entry. Removed stray data/ dirs created by probes.
9. Retrieved dialog+menu guides; folded rulings into review checklist; sent
   WP1 the menu/focus + non-modal guidance mid-flight.
10. WP6 complete: 5 commits (records + bridge docs + accuracy fixes); 15
    capability tests pass, 826 pass in broader scope; no new typecheck errors.
    Backend follow-ups recorded (Theorem repo not attached).
11. Committed plan doc (bc125790). Baseline `bun run typecheck`: 21 pre-existing
    errors in 16 files (17× missing generated @/terminal-wasm/theorem_terminal,
    4× implicit any in workbench-presence.test.tsx:73); none in artifacts/blocks.
    Acceptance for workers: zero NEW typecheck errors vs this baseline.
12. Travis attached the Theorem worktree (backend, 43d2b00b71 — the contract's
    pinned revision). Dispatched WP7 (DeepSeek) for the backend half of G7/D8:
    bridge.md/source.md presentation environment, server-held record search
    terms, index field verification. WP1 landed fa3c78c4 (holder environment
    publication); chrome work in progress.
13. WP1 COMPLETE (7 commits, through efc413ad): wire dpr/exclusions/visible;
    holder-derived mode/room store + useRuntimePresentation; one sizing rule
    (inline clamp helper vs room px); healthy hosted chrome = one Base UI menu,
    RuntimeStatus quiet-gated; shared saved-receipts. 57 tests pass (10 files);
    typecheck at 21-error baseline, none new. Verified WP1's full-suite claim:
    the 5 flagged files are byte-identical to base; run alone 109 pass / 3 fail
    (responses-section QueryClient harness, pre-existing); other 18 full-suite
    failures pass in isolation = cross-suite flakiness. No regression.
14. Dispatched WP2 (focused workspace + composer, D3) and WP3 (Stage/Dock fill +
    exclusions, D6) in parallel, disjoint files, both with Modern Web Guidance
    workflow. WP7 BLOCKED: cargo slot volume full; escalated to Travis with
    recommendation `reclaim-cargo-targets.sh --apply --cap 100GB` (sanctioned,
    protects in-use builds); WP7 authoring docs/tests meanwhile.
15. WP7 COMPLETE (3 commits in Theorem, 1884a0fc2b..0c5e2d3852, ahead 3, clean):
    bridge.md presentation environment, source.md fill-vs-intrinsic rewrite,
    format:html-app search terms + related links, agent CRATE.md updated.
    Unblocked itself (slot-1 freed enough): cargo check --locked -p agent clean
    (6m08s), conversation_app 13 pass + artifact_capabilities 7 pass, TDD
    red→green verified. Index already covers title/kind/summary/affordances
    (no change needed). Volume still ~888MiB free; reclaim recommendation
    stands for headroom but no longer blocking.
    FINDINGS for WP4: (a) records.ts gives format:observable a presentation
    affordance/section, but the notebook bridge does not serve
    presentation.changed today — WP4's hosted notebook renderer MUST deliver
    presentation to its frame to make that true (or trim the record).
    (b) server-held format:marimo/openui records live in
    rustyred-thg-server/src/theorem_agent_stream/artifact_capabilities.rs and
    deliberately lack presentation terms until their surfaces read the
    environment; marimo gains them after WP4. (c) WP7's worktree was reset
    mid-task by a VFS hiccup and recovered; review via terminal git status.
16. WP3 COMPLETE (4 commits 76925de9..c7bda929): Stage fill (inline aspect vs
    host rectangle), StageCanvas dpr/uniform paint + pause-when-hidden,
    useStageSize; Dock measured-exclusion placement (stable corner, sheet
    fallback, wraps not shrinks); AnnotationLayer consumes host exclusions;
    KeepClear frame-wide. 428 pass in lib/blocks; typecheck baseline; eslint
    clean on its files. Applied its suggested @theorem/ui record wording
    (790e8dc2): 15 capability tests pass, prettier clean.
    FOLLOW-UPS noted: (a) kit ui/presentation.ts restates the wire
    FramePresentation type (library resolution is ./name only) — a compile-time
    assignability conformance test would catch drift; (b) a fill stage cannot
    remove another document's body padding — exemplar must reset margins;
    (c) observable record presentation claim awaits WP4's notebook bridge.
17. WP2 COMPLETE (3 commits c6530496..7db6c669): shell WorkspaceSurface publishes
    the workspace column + --composer-band; hostExclusions() converts
    [data-runtime-exclusion] rects to frame CSS px (composer + App menu marked);
    focused artifact IS the workspace (non-modal, full-bleed, no title/status),
    floating "Show conversation", Ask keeps scene, Escape host policy, covered
    transcript inert (Thread concealed), new main-answer App opens under existing
    Follow preference. 50 tests pass touched; broad sweep 1063 pass / 2 fail
    (both reproduce at 790e8dc2 = pre-existing); typecheck baseline.
    FORK accepted: scene fills workspace UP TO composer top (composer lives in
    thread scroll/stacking context; hoisting it out would make it unusable).
    Composer rect still published as exclusion; contract's extend-behind is
    optional. WP5 screenshots to confirm full-bleed read.
    Minor follow-up: HostedArtifact panel surface still renders attention
    RuntimeStatus in flow above slot (quiet renders nothing, so AP-02 holds).
18. Dispatched WP4 (host notebook runtimes + stage output + make observable
    presentation claim true, D7/AP-11) and WP5 (gradient-descent exemplar +
    real-host e2e AP-01..AP-15, §10) in parallel. WP5 adds AP-11 after WP4 lands.
19. WP4 COMPLETE (9 commits 8e46f03f..e770358b): RuntimeRecord carries its
    artifact; theorem-observable/marimo registered in mountRuntimes (one
    NotebookRuntime); NotebookFrame takes holder presentation; theorem.stage
    cell mark fills panel/expanded; views.param control + disposal on
    invalidation; recording limits advertised; records updated. 604 pass / 2
    pre-existing fail; lib/notebooks 54 pass; typecheck 0 errors (terminal wasm
    now generated). Corrected WP7 finding (a): notebook frame already served
    presentation.changed; missing half was holder room/mode, now delivered.
    Forks: record carries artifact; hosted notebook provenance line stays in
    flow (marimo honesty). Backend follow-up: format:marimo server record gains
    presentation terms + stage-cell publication field once surface reads env.
    Sent WP5 the AP-11 verification list.
20. DeepSeek core REVIEW returned: verdict not-ready, 3 blockers + 8 should-fix.
    TRIAGE against LIVE worktrees: B1 (backend commits missing / bridge.md
    duplicate row) DISMISSED — reviewer's isolated copy was stale/reset; live
    Theorem HEAD 0c5e2d3852 ahead 3 clean, bridge.md has the table row (L8) +
    prose (L21), not a duplication. Real findings: B2 in-flow chrome painted
    under the filling frame (Edit source/Retry unreachable in focused/panel);
    B3 notebook-artifact.test.tsx prototype-override restore is a no-op
    (cross-suite leak); S1 hostExclusions phantom/stale overlays; S2 Dock/notes
    avoidance one-way; S3 record KeepClear wording + backend CRATE.md staleness;
    S4 focused workspace shows no build status; S5 attach-effect churn;
    S6 new revision reopens closed workspace; S7 whenGone observer-per-control;
    S8 views.test style leak. Verified-green: holder presentation, sizing rule,
    non-modal workspace, Ask-keeps-scene, identity across surfaces, Escape order,
    mount-race fix, notebooks hosted.
21. Dispatched 3 parallel DeepSeek fix workers (disjoint files): F1 chrome
    overlay/status/records/host nits (B2,S4,S3-ui,S5); F2 exclusions + Dock-note
    bidirectional (S1,S2); F3 notebook test hygiene + views + reopen (B3,S8,S7,S6).
    Fixed backend CRATE.md staleness myself on disk (e5f09a69c2) — Theorem VFS
    view diverged from disk; use terminal git for Theorem. Sent WP5 the
    must-assert list (Edit source reachable, two-runtime exclusions, note beside
    Dock, focused build status, no reopen on revision) to re-run post-fix.
    Rust tests still pending disk headroom.
22. F3 COMPLETE (8 commits ..613876ed): B3 prototype-descriptor restore (co-run
    26/4 → 30/0), S8 views style cleanup, S7 one observer per page + disposal,
    S6 workspace-on-arrival keyed on partId only. Required co-run 50 pass / 0
    fail; typecheck 0 errors. Confirmed F2 fixed the exclusion filter (340c3fae).
    New refinements sent to F1: (a) gate the focused status BAND on having
    content (quiet runtime currently draws an empty box + reports an empty 40px
    exclusion); (b) app-chrome.test.tsx leaks CodeMirror stylesheet (same class
    as S8). Pre-existing noted: openui/publication.test CSRF cross-file
    fragility (reproduces at base, shared installFakeTheorem helper) — not ours.
    PRE-LANDING SWEEP checklist: F2 debug console.log in layer.tsx removed;
    app-chrome style leak fixed; full co-run green; typecheck 0 new; WP5
    receipts; backend Rust re-test when disk allows.
23. F1 COMPLETE (10 commits ..a6388364): B2 one AppFloatingChrome stack above the
    filling frame (pointer-events restored on controls; host measures its Show
    conversation control into --artifact-host-chrome-inline-size so App chrome
    never covers the exit); S4 floating quiet-gated RuntimeStatus band (shared
    statusOf gate; quiet = no band/no exclusion); S3 KeepClear attribution fixed
    + export-verified test; S5 attach effect keyed on primitives + artifact ref
    (measured 2 writes → 0); nits (comments, isComposing guard). CodeMirror style
    leak fixed in app-chrome + typescript-app tests. 51 pass on its files;
    typecheck 0; lint delta 0. I fixed the notebook-test fallout (a7be7382,
    quiet-band option; 23 pass). F1 left annotate-record mutual-avoidance wording
    for after F2 lands (parent to apply).
24. F2 COMPLETE (3 commits 340c3fae..f2b8c3e9): S1 hostExclusions skips other
    runtimes' overlays + hidden/inert, re-measures on scroll (rAF); S2
    keepClearRegions/onKeepClearChange exported from @theorem/ui, layer folds
    them in + re-lays-out, notes register their place so Dock avoids notes
    bidirectionally. 47 pass; lib/blocks 438 pass; typecheck 0; lint delta 0;
    debug console.log removed. Applied F2's final records wording (27503c7a):
    16 capability tests pass, prettier clean.
    PRE-LANDING SWEEP (core dirs artifacts/blocks/shell/lib-blocks/notebooks/
    capabilities): 775 pass / 5 fail — all pre-existing cross-suite (publication
    CSRF x2, display stylesheet x3 from other suites); display + our new tests
    co-run 45/0 (our files clean); typecheck 0 errors; no debug logs in changed
    files. Core-dir failures reduced vs base (6 → 5). Remaining display pollution
    source is other owners' test files (e.g. notebook-observation) — follow-up.
    CRITICAL PATH: WP5 browser receipts; backend Rust re-test pending disk.
25. Travis freed disk (411Gi avail, 54%) — no reclaim needed. Re-ran backend
    tests on current Theorem HEAD (e5f09a69c2): cargo test -p agent
    conversation_app::tests + artifact_capabilities::tests → 20 pass / 0 fail
    (clean compile, pre-existing warnings). WP7 evidence verified independently.
    Reviewed WP5 screenshots: presentation-focused-wide.png PROVES the immersive
    result (full-bleed loss landscape, floating dock, semantic annotations,
    zig-zag, Show conversation + … menu, no card/title/status). Defects sent back
    to WP5: narrow (430px) focused shot BLANK (AP-12); light shot leaks raw
    unicode escapes (\u00bd etc.) + captures inline+sheet not focused light.
    WP5 fixing before final receipts.
26. Travis REQUIREMENT CHANGE: the composer must FLOAT ON TOP of a full-bleed
    scene (liquid glass shows the scene through) — the reason the composer uses
    liquid glass. Supersedes WP2's scene-ends-at-composer-band fork. Dispatched
    WP8 (DeepSeek): WorkspaceSurface fills the whole column; lift the composer
    above the z-30 stage when focused (isolate column traps it) WITHOUT moving
    runtime elements (no iframe reload) or remounting the live editor (draft
    survives); composer rect still an exclusion; Ask keeps scene; browser proof
    that glass refracts the scene. Coordinated WP5 to re-verify AP-08/09 over the
    full-bleed scene + capture composer-glass shot.
27. WP8 COMPLETE (4 commits 13e4fad1..e4a872c0): composer-float.tsx fixed host
    z-31 above stage; ComposerSlot moves the composer's stable DOM element
    between footer slot and host (React tree intact — no editor remount);
    WorkspaceSurface inset-0 full-bleed, --composer-band removed; host copies 5
    track container-query vars; /story/composer-glass proof. Browser: glass
    refracts scene (hue shift 26.1 > 12), draft survives enter/leave, element
    moves/returns, exclusion kept. 5 float tests + 20 host + 601 broad (1
    pre-existing). typecheck 0. BLOCKER: e2e server binary (Nov 17) refuses UI
    `direct` store variant (503 store_unavailable) → agent turns blocked on old
    binary; building current rustyred-thg-server (background) to unblock WP5
    real-conversation receipts (AP-09/10/13).
28. Built current rustyred-thg-server (cargo build -p rustyred-thg-server, dev,
    45m, pre-existing warnings) at /Volumes/SSD Samsung/theorem-slots/slot-1/
    debug/rustyred-thg-server (1.3GB). Handed to WP5 as E2E_SERVER_BIN to unblock
    the real-stack agent/composer receipts (AP-09/10/13). Cleaned stray data/ dir
    from the --help probe; Theorem worktree clean.
29. WP5 COMPLETE (commits de699f6c..317206af): exemplar gradient-descent-kit
    (Stage/StageCanvas/Dock/annotate, honest §10 model), scripts/e2e/presentation.mjs.
    REAL STACK + story: AP-01..10,12,13,15 PASS (AP-15 partly: hide-all/teardown
    unavailable live, story proves hidden+inert). AP-11 NOT implemented (needs
    notebook fixture). Fixed: narrow 430px blank (story grid 0px), light canvas +
    glyphs (½ wᵀAw), Dock registers own bar in keepClear. Real-stack AP-09 question
    reaches conversation; AP-10 agent app.control set eta 0.9. Screenshots:
    presentation-focused-wide/narrow/light-focused.png. Findings: inline Expand
    covered by App-actions menu (pointer); hosted frame --theorem-surface-artifact
    empty (exemplar own palette via color-scheme). Stack left running on 3102/3000.
30. Dispatched WP9 (DeepSeek): AP-11 notebook browser proof (Observable + marimo
    fixture with theorem.stage cell; sizing/identity/cleanup/context/static-limits)
    + fix inline Expand overlap. Then final sweep + push to main.
31. WP9 COMPLETE (11 commits eb6b70ff..3251ce81): AP-11 browser-proven both
    boundaries (notebook-zigzag.json Observable + marimo stories; sizing/identity/
    cleanup/context; static limits story-proven). Browser exposed + fixed 4 WP4
    gaps: views.param registered through window.theorem (agent-readable); answer
    is an inline view; panel fill not keyed on absent session; keyboard guard
    display:contents. Inline Expand overlap fixed (hosted row in flow, frame below;
    floating when in-place). typecheck 0; 356 pass / 4 pre-existing.
32. FINAL SWEEP: core dirs 782 pass / 5 fail (all pre-existing cross-suite:
    publication CSRF x2, display stylesheet x3; pass in isolation); typecheck 0;
    no debug logs in changed src. LANDED (ub-mode push-to-mainline): UI origin
    main 86b8e905..3251ce81 (86 commits); Theorem origin main b113ee97dd..9ebf48b1e5
    (4 commits rebased onto Travis's CLI commit b113ee97dd). Both origins redirect
    to Theoremrs org repos. Acceptance AP-01..AP-15 proven (real stack + story);
    AP-11 panel real-stack + AP-15 hide-all/teardown unavailable-live named once
    (AP-14), story-proven.
    FOLLOW-UPS: server format:marimo/openui records gain presentation terms when
    their surfaces read it; repo-wide test-isolation cleanup (display/publication
    cross-suite pollution, pre-existing); confirm hosted-frame surface token names
    (--theorem-surface-artifact empty); Theorem dependabot 494 vulns pre-existing.
27. WP8 COMPLETE (3 commits 13e4fad1..05a44640): the composer floats over the
    focused scene's foot; the scene is the whole column. MECHANISM: a fixed host
    (composer-float.tsx) above the stage (z-31, under menus and drawers) that
    reproduces the conversation track's box; `ComposerSlot` renders the real
    composer into one element for its life and moves that element between its
    footer slot and the host — the React tree never changes, so the editor is
    never remounted (draft and undo kept), a placeholder keeps the footer's
    height, and focus follows. WHY not a portal: changing a portal's container
    remounts its subtree (React's `updatePortal` recreates the fiber), which
    would clear the editor. WHY the track's box is copied: the composer's sizing
    comes from its track (`100cqi`, `--appearance-composer-limit`, the narrow
    container's page padding), so the host carries those computed values and is
    itself a container of the same width. WHY not the top layer: a popover there
    would sit above the composer's own menus. TESTS: `bun test composer-float`
    and `workspace-surface` 5 pass (element moves and returns, same node, host
    takes the track's box, placeholder height, surface fills the column, no
    band); artifact-runtime-host 20 pass; chat/shell/assistant-ui/artifacts 601
    pass / 1 fail = the pre-existing cross-suite library-record test (passes
    alone); typecheck 0; eslint and prettier clean on touched files. BROWSER
    (Chrome against `bun run dev`, /story/composer-glass — the real thread, host
    and surface): composer element in `[data-composer-float]` (31 over the
    stage's 30), rect inside the scene's, `elementFromPoint` at its centre is the
    composer, material liquid + glass live, exclusion kept; changing only the
    frame's hue moved the glass region's mean colour by 26 (the glass samples the
    scene). Screenshot `~/.theorem/e2e/shots/presentation-composer-glass.png`.
    BLOCKER for the e2e stack path: the running `rustyred-thg-server` (Nov 17
    binary) refuses the UI's `direct` store variant (`store_unavailable`), so no
    agent turn starts and the real-stack scene could not be produced; the story
    path was used instead, and WP5 should re-verify AP-08/09 over the full-bleed
    scene on a current stack. FORKS: the host copies five computed track
    variables rather than restructuring the composer's CSS; the placeholder locks
    the pre-focus footer height (a longer draft grows the composer on return).
19. WP4 COMPLETE (9 commits 8e46f03f..32584594, eight of them WP4's): notebooks
    on the host boundary.
    - 8e46f03f the runtime record carries the revision its view attached (the
      host hands it to the renderer beside the presentation).
    - 98afbbdf `theorem-observable`/`theorem-marimo` are hosted renderers run by
      one `NotebookRuntime`; a saved notebook's newest revision is one frame and
      one run of its cells across answer → panel → workspace, and the frame is
      told the holder's mode and room (`presentation.changed`, exclusions and
      visibility included).
    - 239cc5f9 stage nomination (`theorem.stage` cell mark; the nominated cell
      takes the room only where a host fills the surface) and `views.param` as a
      named control disposed on cell invalidation.
    - ed68cf87 a recording says what it cannot do (image/SVG notes only; picking,
      moving and recomputing need a page running the notebook), and the notebook
      module's record states the hosted, stage and control rules.
    - 09e7e9ae this record. 539b0d1d/871abcb8 the control reader's own lines:
      539b0d1d wrapped two of them, and 871abcb8 fixed what the wrap exposed —
      the narrowed element had lost its `name`/`type` to the caller's generic,
      caught by typecheck after the commit, so it is typed where it is found.
      a1b9e079 adds the marimo half of AP-03: the AP tests use an Observable
      notebook, and every marimo test renders without a host. 32584594 sizes the
      stage in `dvh` (Modern Web Guidance: responsive-design, retrieved for this
      change; the repo already uses `dvh` for the sheet).
    Tests: `bun test src/components/artifacts src/lib/blocks` 603 pass / 2 fail
    (both pre-existing cross-suite: `library record publication`, and
    `display.test.ts`'s copy test — each passes alone); `bun test
    src/lib/notebooks` 54 pass; typecheck 0 errors; eslint 0 errors on every
    touched file. WP7's finding (a) corrected on the record: the notebook frame
    already served `presentation.changed`; the mode and room were the missing
    half. FORKS: (i) the runtime record carries the artifact; (ii) a hosted
    notebook's provenance line stays in flow above its frame rather than
    floating over the stage, so the frame takes what the line leaves.
    FOLLOW-UPS: (a) backend (Theorem repo) — `format:marimo` gains presentation
    terms once its surface reads the environment, and a publication field for a
    marimo stage cell waits for that contract; (b) browser-only confirmation is
    WP5's (notebook sizing, one scroll owner, the stage in a real frame).

31. WP9 (DeepSeek) COMPLETE (commits eb6b70ff..e57720e3, eleven of them WP9's):
    AP-11 browser proof + the inline Expand fix.
    - The exemplar: `fixtures/notebook-zigzag.json` (one `theorem.stage` cell
      drawing the descent path with d3, a `views.param` named control, a table
      and a readout below, and `data-zig-stage-runs` so a re-execution is seen
      without pixels), served as a saved document by the story routes
      (`notebookDocument`), and mounted in two stories in the shape of
      presentation-gradient-descent (`presentation-notebook`,
      `presentation-marimo`).
    - FOUR WP4 GAPS FOUND AT THE HOST BOUNDARY, each fixed at its owner and each
      proven in a browser: (a) `views.param` registered in the notebook
      runtime's own bundle, where no `app.control` could see it; (b) a notebook
      in the answer attached as a `docked` view, so the reply got a zero-height
      slot and no picture; (c) the panel's fill followed the artifact's session,
      so a hosted notebook's slot had no height and the host hid the frame; (d)
      the host's keyboard guard wrapped each runtime in a height-less div, so a
      filling root measured its own content (a 970px frame inside a 520px room).
    - `scripts/e2e/presentation-notebook.mjs` (+ `e2e:presentation-notebook`,
      `presentation-notebook-app.mjs`, a scripted-model rule): the proof, at the
      real stack and at the story boundary, with the receipts below.
    - The inline Expand fix: a hosted App's answer kept its own controls
      (Save as page / Download / Expand) absolutely positioned in the frame's
      corner, and the frame — portalled into the stage over the answer — painted
      over them: `elementFromPoint` at Expand returned the frame, and only the
      keyboard could open the workspace. Moving the App's actions menu clear of
      the corner (WP5's suggestion) was not enough; the row is now in the flow
      whenever a host draws the App (`expand` set), and the frame starts below
      it, as a hosted notebook's line already did. `presentation.mjs` presses
      Expand with the pointer and checks `elementFromPoint`; the whole AP-01..15
      suite passes at both boundaries.
    - AP-11 RECEIPTS (boundary → what it proved):
      * real stack (`stack.mjs` on 3102, agent writes the notebook with
        `write_app`): sizing inline (document flow, the runtime element the
        document's own height), the panel's absence (a bare notebook offers the
        workspace), the workspace (frame = the column, stage = the document's
        content box), one scroll owner and no second scroller, identity (same
        runtime id, same iframe, same view id) inline → focused → inline, a
        re-run leaving one picture and one control, the value set surviving the
        moves, and the Ask reference naming the notebook in the real composer.
      * story (`bun run dev` on 3000): everything above, plus the panel
        (448×408 room, the document as the one scroller) and the marimo
        recording — its status line says what a picture costs, it nominates no
        stage and names no control, and the run path drops the recording's
        sentence.
      * unavailable, once, with its reason (AP-14): the panel at the real stack
        (a notebook is drawn bare in the answer, so the dock is not on its
        path) and a marimo recording's static limits there (an agent's new
        notebook has no recorded run; none is connected).
      * screenshots in ~/.theorem/e2e/shots: presentation-notebook-{inline,
        panel,focused,narrow}.png, presentation-notebook-marimo-{inline,panel}.png,
        presentation-inline.png.
    - PRE-EXISTING, NOT MINE: `src/stories/fixtures/cpu-gpu.test.ts` asserted a
      recorded marimo line contains no "needs" at all, which WP4's honest
      wording made false; the test now protects the claim it meant (no
      "Running it again needs") and asserts the limits. The wide co-run's four
      remaining failures (three in `display.test.ts`, one publication) reproduce
      without any WP9 file: each of WP9's suites passes beside display.test.ts.
