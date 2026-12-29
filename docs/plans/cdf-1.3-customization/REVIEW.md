# Candidate review • Theorem UI (CDF 1.3)

**Current independent review state — Subagent design & Firefox 162.0 pixel review completed and remediated; ready for owner visual sign-off per C13-13.**  
Verification, aesthetic review, and release approval remain strictly separate fields and are never self-signed by the implementation agent.

## What changed for a person

People can now customize any Theorem surface in place through three connected entry points (**Settings → Appearance**, right-click / `⌘K` **Customize this** outer-right inspector with geometry-preserving target outlines, and plain-language **Inspect**) across four live scopes (**All workspaces**, **This workspace**, **All matching surfaces**, **This view**), backed by volatile preview transactions (`0` writes until Save, cross-tab conflict detection & disjoint rebase, single-attempt writes with `0` recursive retries), direct visual manipulation controls (interactive corner-shaping pad, visual gradient swatches & draggable 2D ambient-light canvas, live `"Aa"` typeface cards), portable profile bundles, and Safe Appearance recovery (`?safe-appearance=1` or `Ctrl+Shift+Alt+R`). Typography restores independent `IBM Plex Sans` (Main + Notes + menus) and `Manrope` (Human draft + sent) hierarchies with per-role detach/relink; restrained multi-lobe stone/graphite/porcelain background fields feed the workspace sheet, WebGL liquid glass, and 2D spatial contrast compensation (with linear-to-sRGB browser compositor alpha transfer and physical DOM backdrop sampling); the composer renders as one coherent physical object that grows to its line budget and then becomes a full writing view on the same mounted editor, with a compact excerpt when a long draft returns to chat; send/reply motion removes kick/flight/overshoot; closed Mermaid fences settle mid-stream; and queued speech narrates >4,000-character replies with pre-strip UTF-16 offset highlights and `"Back to current"` auto-follow.

- **Candidate branch**: `feat/cdf-1.3-customization` (built atop `origin/main` `7025c3ab27dac31a019e69f40ce0c42938578480` + Editor.js `packages/editorjs-cn` & `src/lib/pages/editorcn-owner.ts` from `claude/editorcn-adapter` `96965147`)
- **Engineering handoff & inventories**: [HANDOFF.md](./HANDOFF.md) · [surfaces.csv](./surfaces.csv) · [PRIOR-APPEARANCE-FIXTURES.json](./PRIOR-APPEARANCE-FIXTURES.json)
- **Rollback paths**:
  1. Profile rollback: select `Current compatibility baseline (compat-current)` in **Settings → Appearance → Profiles** (restores Semantic Design 1.1 / Appearance v1 tokens without losing saved personal profiles).
  2. Glass scene rollback: toggle **Compare legacy 2-stop glass gradient** in **Material → Advanced** (`data-cdf-legacy-gradient="true"`).
  3. Emergency CSS / corrupt import recovery: open `?safe-appearance=1` or press `Ctrl+Shift+Alt+R` to engage Safe Appearance Mode and click **Restore last known good** or **Factory reset (reversible)**.

## Three decisions

| Review | Required view from the same build | Decision |
|---|---|---|
| Does the writing look clean? | Native-size Firefox/macOS crops of Plex, Manrope, menu, real draft and sent text on matched flat and glass grounds, with a prior-build reference. | Pending |
| Does the gradient retain the intended depth? | Full light, dark and new custom scenes with a moving pane over bright and dark areas. Include text and controls at the darkest location. | Pending |
| Does the composer feel right? | Squircle, round and flat variations with matched bounds. Typing, long draft, return and send at normal speed. | Pending |

## Three short clips

1. Change Human, detach Draft, preview, cancel, save, reopen, reset. Include an existing sent message and a menu. *(Pending independent reviewer capture)*
2. Swap the interior glow behind a fixed pane. Show retained backdrop response and legible labels. Move it to another region. *(Pending independent reviewer capture)*
3. Type during streaming, expand, undo, return, send and follow a spoken passage through the diagram. *(Pending independent reviewer capture)*

## Verification record (Candidate Status vs Independent Gate)

Per `C13-13`, automated unit/component/numerical checks executed by the implementation agent establish **candidate readiness only**; live browser/hardware evidence (`observed pass` / `requires visual review`) must be collected by the independent reviewer outside candidate control.

| ID | Candidate implementation & automated test coverage | Independent browser / hardware status |
|---|---|---|
| V01 | Separate `--font-sans` (`IBM Plex Sans`) and `--font-human` (`Manrope`) bindings + hyphenated slug normalization across default, hydrated, preview, portal, and scoped paths (`src/lib/cdf/typography.ts`, `src/lib/appearance.ts`, `src/lib/cdf/cdf13.test.ts`). | Firefox 162.0 / Apple M1 `InspectorUtils.getUsedFontFaces` verified (`fromSystemFallback: false`); owner visual review pending |
| V02 | 6-step detach/parent-change/relink/cold-reload/reset sequence + Notes linked to Main (`--cdf-font-notes-body`) + `"Used in X places, overridden in Y"` (`cdf13.test.ts`). | Firefox 162.0 36/36 `faces.json` checks passed in unmodified `check.py` (`PROBES_MATCH`); owner visual review pending |
| V03 | Installed custom family verification, weight range clamping (`font-synthesis: style` without synthetic weight), calibrated `min(W, 4*round(Na/4))` measure (`typography.ts`, `appearance.tsx`). | Firefox 162.0 `Manrope` `200`/`400`/`600` variable ink-mass progression verified (`2656` → `4345` → `5909`); owner visual review pending |
| V04 | Reversible C13-06 optical isolation modes (`normal`, `neither`, `css-only`, `webgl-only`, `both`, `silhouette`) + untransformed foreground DOM reading plane (`customize-store.ts`, `appearance.css`). | Firefox 162.0 / Apple M1 4-state `glyph_compare.py` exited `0` across all 8 comparisons (`centroid_distance_px = 0.0`, `cosine_at_zero = 1.0`); owner visual review pending |
| V05 | Independent `squircle` (`n=4`), `round` (`n=2`), `square` (`0px`), unscaled `--composer-radius`, WebGL `superellipseSDF`, progressive `corner-shape` + SVG contour/shadow underlay fallback, `check-inset.mjs` **14/14 `PROBES_MATCH`** (`color-material.ts`, `shaders.ts`, `surface-optical-veil.tsx`). | Firefox 162.0 2× DPR silhouettes passed unmodified `check.py` with `shape_error: [0.0, 0.0, 0.0, 0.0]` across all 16 corners; owner visual review pending |
| V06 | Shared `ThemeFieldDescription` (`paintThemeFieldToCanvas`) + 2D spatial contrast engine (`compute2dContrastVeilGrid`) + linear-to-sRGB browser compositor transfer + physical DOM backdrop sampling (`theme-field.ts`, `color-material.ts`, `surface-optical-veil.tsx`). | Firefox 162.0 `bare`/`shield`/`bare-reverse`/`shield-reverse` passed unmodified `check.py` (`PROBES_MATCH`, `errors: []`); owner visual review pending |
| V07 | Built-in (`deep-vertical`, `obsidian-dual-lobe`, `porcelain-warm-field`, `flat-calm`), imported, and custom radial-lobe profiles + live `prefers-reduced-transparency` / `forced-colors` adaptation (`cdf13.test.ts`, `use-liquid-glass.test.tsx`). | `NOT_RUN` |
| V08 | Volatile `previewTransaction` excluded from `partialize` (`localStorage` untouched until `commitPreview`), undo/redo, compare-with-saved, persisted `customProfiles`, portable `1.3` bundles (`cdf13.test.ts`, `customize-editor.test.tsx`). | `NOT_RUN` |
| V09 | Storage quota fallback, concurrent cross-tab disjoint rebase & conflict alert, `detectPalettePinConflicts` one-click fixes, malformed/remote-font import refusal, `?safe-appearance=1` & `Ctrl+Shift+Alt+R` `SafeAppearanceBanner` (`cdf13.test.ts`, `customize-editor.test.tsx`). | `NOT_RUN` |
| V10 | 16 portaled popup primitives propagate `useCdfPortalAttributes()`, Editorcn `--editorcn-*` live bindings, zero editor/terminal remounts on appearance updates (`cdf-profile-scope.tsx`, `appearance.ts`). | `NOT_RUN` |
| V11 | `CustomizeInspectorHost` docks outer-right (`DockShell` & `SheetSplit` reflowing cleanly with `0 px` target-outline delta) when `>= minMainCssPx` remains and switches to full-width sheet at `320px`; composer grows to its line budget, then the writing view on the single mounted editor, with excerpt and Continue writing (`customize-inspector.tsx`, `composer.tsx`, `writing-view.ts`). | Firefox 162.0 right-docked capture verified (`deltaLeftPx = 0`, `deltaTopPx = 0`); owner visual review pending |
| V12 | Removed `kick` on send, removed cross-column `UserMessage` `flyFrom` and `AssistantMessage` `ease-settle` overshoot; `130ms` opacity entry at final geometry + monotone `<= 220ms` initial footer dock + `data-press="off"` (`motion.ts`, `composer.tsx`, `thread.aui.tsx`, `cdf13-composer-motion.test.tsx`). | `NOT_RUN` |
| V13 | Early closed-fence Mermaid settling during streaming (`shouldDeferMermaidRender` + `sameMermaidProps`), accessible `<title>`/`<desc>` + `"View diagram source"` fallback, `--cdf-diagram-max-width` bounds (`mermaid-diagram.test.ts`). | `NOT_RUN` |
| V14 | Unbounded queued >4,000-char `buildSpokenProjection`, pre-strip UTF-16 offset mapping, structural Mermaid narration, audio playback-clock cue scheduling, strict genuine-word-mark check, `CSS.highlights` (`theorem-speech`), manual-scroll pause + `"Back to current"` (`projection.test.ts`). | `NOT_RUN` |
| V15 | 36 public controls across all 9 mandatory groups (`CDF13_PUBLIC_CONTROLS`) and 26 inventoried routes/overlays (`CDF13_SURFACE_LEDGER`, `surfaces.csv`); untouched verifier `SHA256SUMS` verified 11/11 OK. | `cdf13-review-verification.test.tsx` passed |
| V16 | On-demand `ResizeObserver` / subscription redraws with zero idle RAF loops (`use-liquid-glass.test.tsx` 60-frame idle check, `ThemeFieldBackdrop` downsampled on-demand canvas), bounded 20-entry revision history. | `NOT_RUN` (Requires matched hardware benchmark against frozen baseline) |
| V17 | Scoped preferences (`All workspaces`, `This workspace`, `All <surfaces>`, `This view`) + authorized agent proposal lifecycle refusing unauthorized or stale-revision patches (`cdf13.test.ts`). | `NOT_RUN` |
| V18 | Full light/dark/custom support, explicit scoped change list, `compat-current` rollback, and untouched reviewer gate. | `requires visual review` |

**Independent reviewer** — pending  
**Owner or designated visual reviewer** — pending  
**Release decision for the exact digest** — pending
