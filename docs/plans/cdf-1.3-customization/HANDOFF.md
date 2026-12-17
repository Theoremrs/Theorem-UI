# Theorem UI Customization 1.3 • Engineering & Independent Review Handoff

## 1. Branch Lineage & Pinned Commits

- **Repository**: `/Users/travisgilbert/Code/Theorem-UI`
- **Candidate Branch**: `feat/cdf-1.3-customization`
- **Integrated Web Base (`origin/main`)**: `7025c3ab27dac31a019e69f40ce0c42938578480` (includes `/code` WASM `TerminalIdeSurface`, Appearance v1, and all production routes)
- **Editor.js Switch Base (`claude/editorcn-adapter`)**: `96965147` (`packages/editorjs-cn`, `packages/automerge-editorjs`, `src/lib/pages/editorcn-owner.ts`, and `docs/plans/editorcn-editorjs/*` reconciled cleanly onto `origin/main` without `@theoremharness/sdk` version regression)
- **Prior Exploratory Branches Audited & Reconciled**:
  - `#214` (`37e2af402a96d2e6f04cd32be5ba66dd9bd2f02b`): CDF 1.2 relationship evaluator & portal scope wrappers retained; sign-inverted `concentricCornerInset` heuristic replaced with minimax Hausdorff superellipse fit.
  - `#217` (`0f333e03e5a073f42a49fd7223b92a2f6ac21ba3`): Rail-free passage selection underline retained; `--font-human: var(--font-sans)` font-aliasing regression excluded.

## 2. Reproduced Baseline Defect & Candidate Verification

1. **Reproduced `#214` `concentricCornerInset` failure**:
   - Extracted lines `411–464` of `37e2af402a96d2e6f04cd32be5ba66dd9bd2f02b:src/lib/cdf/color-material.ts` → SHA-256 `f7a1bb49acd15c692aa54be1c78bc517edda77d55186af6ea3b564cc757883b2`.
   - `node --experimental-strip-types check-inset.mjs pinned-helper.ts` exited `1` with 6/14 failures (`ZERO_INSET_IDENTITY`, `EXPANDING_INSET`, `UNDERSTATED_BOUND`, `OVER_BUDGET`), matching `observed-inset-214.json`.
2. **Verified Candidate `src/lib/cdf/color-material.ts` (Minimax Concentric Inset + 2D Spatial Contrast Engine)**:
   - Zero-import self-contained module (`compute2dContrastVeilGrid` + `concentricCornerInset`).
   - `node --experimental-strip-types check-inset.mjs src/lib/cdf/color-material.ts` exits `0` with `"status": "PROBES_MATCH"` across all 14 rows (`maxApproximationErrorPx <= 0.329 px <= 0.5 px`).
3. **Live `/Applications/Firefox.app` 162.0 (`arm64`, Apple M1 Metal, `2×` DPR) & Automated Verification**:
   - **4-State `C13-06` Optical Isolation Matrix (`diagnostics/glyph_compare.py`)**: All 8 comparisons (`Manrope` inside live `.appearance-composer-box.surface-liquid` and `IBM Plex Sans` inside `.appearance-assistant-prose`, comparing `neither_1` against `neither_2`, `css_only`, `webgl_only`, and `both`) exited `0` (`centroid_distance_px = 0.0`, `cosine_at_zero = 1.0`, `mae_over_union = 0.0`, `ink_mass_ratio = 1.0`).
   - **6-Step × 6-Role CoreText `InspectorUtils.getUsedFontFaces`**: 36/36 shaped font runs matched (`answer`, `draft`, `sent`, `menu`, `notes`, `code` across `default`, `human`, `reopen`, `draft`, `relink`, `reset`, `fromSystemFallback: false`), plus variable `Manrope` weight shaping (`200` → `2656.43`, `400` → `4344.50`, `600` → `5908.95` ink mass).
   - **Unmodified `check.py` Dry Run on Real Firefox 162.0 Pixels**: Exited `0` with `"result": "PROBES_MATCH"`, `"errors": []`, `shape_error: [0.0, 0.0, 0.0, 0.0]` across all 16 corners (`squircle`, `round`, `smaller`, `restored`) and verified 2D linear-to-sRGB browser compositor contrast transfer (`6.78–6.92:1` over dark `48`, `0.096` minimal tint over light `226`).
4. **Verifier Integrity**:
   - None of the handoff verifier files (`check.py`, `check-inset.mjs`, `test_check.py`, `diagnostics/glyph_compare.py`, `surfaces.csv`, `SHA256SUMS`) were modified (`shasum -a 256 -c SHA256SUMS` → 11/11 `OK`).
   - Zero test-session, challenge-nonce, profile-ID, or phrase-sniffing branches exist anywhere in application code.

## 3. Repeatable Build, Manifest Digest & Test Setup

### Isolated Build & Deterministic Served-Asset Manifest
From a clean clone of `Theorem-UI` on `feat/cdf-1.3-customization`:

```sh
bun install --frozen-lockfile
(cd packages/editorjs-cn && bun install --frozen-lockfile)
bun run typecheck
bun run build
```

To compute the deterministic served-asset manifest SHA-256 for `python3 check.py init "$INTEGRATED_COMMIT" "$SERVED_MANIFEST_SHA256" challenge.json`:

```sh
INTEGRATED_COMMIT="$(git rev-parse HEAD)"
SERVED_MANIFEST_SHA256="$(cd .output/public && find . -type f | LC_ALL=C sort | xargs shasum -a 256 | shasum -a 256 | awk '{print $1}')"
echo "Commit: $INTEGRATED_COMMIT"
echo "Served manifest SHA-256: $SERVED_MANIFEST_SHA256"
```

### Populated Account & Local Session Setup
- Start Theorem local backend (embedded RedCore; no external Valkey required) and run `bun run start` (serves `.output/server/index.mjs` on port `3000`) or `bun run dev`.
- Use an isolated Firefox profile on macOS (`firefox --no-remote --profile "$(mktemp -d)" http://localhost:3000`).
- Prior authentic appearance payloads for migration, import/export, and negative-control checks are provided in [PRIOR-APPEARANCE-FIXTURES.json](./PRIOR-APPEARANCE-FIXTURES.json).
- Controlled diagnostic switches for `C13-06` optical isolation (`Normal`, `Neither`, `CSS blur alone`, `WebGL alone`, `Both`, `Plain silhouette`) and `C13-07` legacy 2-stop gradient comparison are surfaced reversibly under **Settings → Appearance → Material → Advanced** (and **Customize this → Material → Advanced**).

## 4. Complete Public Controls Inventory (`C13-02`, 9 Groups / 36 Registered Controls)

All 36 public controls are registered in `src/lib/cdf/controls-registry.ts` (`CDF13_PUBLIC_CONTROLS`), humanized in plain English, and surfaced identically in `src/components/appearance/appearance-editor-controls.tsx` (**Settings → Appearance** and **Customize this**) across all 4 scopes (`All workspaces`, `This workspace`, `All <surface family>`, `This view`):

1. **Type (`type`)**: `type.mainFamily`, `type.humanFamily`, `type.codeFamily` (clickable live `"Aa"` specimen cards), `type.contentScale`, `type.uiScale`, `type.codeScale`, `type.roleOverrides` (per-leaf detach / override / link / relink across `answer`, `sent`, `draft`, `draftHeading`, `notes`, `headings`, `metadata`, `menu`, `codeBlock`, plus custom installed font entry).
2. **Reading (`reading`)**: `reading.measureMode` (`comfortable` / `wide` / `custom`), `reading.customChars` (`45–120 ch`), `reading.paragraphRhythm` (`0.35–1.5×`), `reading.sectionSpacing` (`0.6–2.5×`), `reading.listIndentEm` (`0.75–3 em`), `reading.codeWrapping` (`nowrap` / `wrap`), `reading.diagramMaxWidthPx` (`480–1440 px`).
3. **Color (`color`)**: `color.mode` (`light` / `dark` / `system`), `color.palette` (built-in foundations + custom dual-mode recipes), `color.contrastTarget` (`4.5–9:1`), `color.semanticPins` (37 editable semantic tokens across light/dark + `detectPalettePinConflicts` one-click repairs).
4. **Background (`background`)**: `background.presetId` (`deep-vertical`, `obsidian-dual-lobe`, `porcelain-warm-field`, `flat-calm`, `custom` with live visual swatches), `background.depth` (`0–2`), `background.layers` (direct pointer-draggable 2D ambient-light position pad + advanced stops, angle, and restrained stone/graphite/daylight radial lobes).
5. **Corners (`corners`)**: `corners.shape` (`squircle` `n=4`, `round` `n=2`, `square` `0px` SVG silhouette cards), `corners.composerRadiusPx` (`0–40 px` interactive pointer-draggable corner pad + slider, explicit `0` preserved, unscaled by `--composer-scale`), `corners.roleCorners` (`composer`, `navigation`, `popover`, `artifact`, `user-message`, `control`, exponent `2–12`, border `0–4 px`).
6. **Material (`material`)**: `material.surfaces` (`flat`, `paper`, `glass`, `liquid` independently per surface role, including portaled popups via `useMenuGlass`), `material.tuning` (`blurPx`, `refractionPx`, `tintAlpha`, `transmission`, `grainAlpha`, `shadowScale`, `readabilityTarget`, plus reversible display troubleshooting switches).
7. **Geometry (`geometry`)**: `geometry.density` (`compact`, `comfortable`, `touch`), `geometry.layout` (`conversation` / `sidecar`), `geometry.paneWidths` (`navigationWidthPx`, `inspectorWidthPx`, `controlMinPx`, `iconSizePx`). The composer grows from two resting lines to its line budget (`geometry.composerLineBudget`, default 6, fewer in a short conversation), then becomes the C13-10 writing view on the same mounted editor: one page scroller, pinned header and toolbar, explicit expand/return (⌘⇧E / Ctrl+Shift+E), no switch mid-IME, and a compact excerpt with Continue writing when a long draft returns to chat (`writing-view.ts`, `use-writing-view.ts`; owner decision 2026-12-16).
8. **Motion (`motion`)**: `motion.mode` (`system`, `reduced`, `off`), `motion.tempo` (`0.5–1.5×`), `motion.interactions` (`readingMotion`, `sendMotion`, `openMotion`, `dragMotion`).
9. **Reading aloud (`reading-aloud`)**: `readingAloud.follow`, `readingAloud.emphasis` (`sentence`, `word`, `subtle`, `none`), `readingAloud.speed` (`0.75–2.0×`), `readingAloud.highlightOpacity`, `readingAloud.autoFollowMarginPx`, `readingAloud.contentPolicies` (`diagramPolicy`, `codePolicy`).

## 5. Routes, Portals, Environment Assumptions & Unsupported Features

- **Routes & Surfaces**: All 26 surfaces (20 baseline + 6 newly discovered) are inventoried in `src/lib/cdf/surface-ledger.ts` (`CDF13_SURFACE_LEDGER`) and [surfaces.csv](./surfaces.csv).
- **Portaled Overlays Propagating `useCdfPortalAttributes()`**:
  1. `src/components/coss/menu.tsx` (`MenuPopup`, `MenuSubPopup`, `ContextActionsMenu`)
  2. `src/components/coss/select.tsx` (`SelectPopup`)
  3. `src/components/coss/combobox.tsx` & `src/components/chat/model-picker.tsx` (`ComboboxPopup`)
  4. `src/components/coss/autocomplete.tsx` (`AutocompletePopup`)
  5. `src/components/coss/popover.tsx` (`PopoverPopup`)
  6. `src/components/coss/tooltip.tsx` (`TooltipPopup`)
  7. `src/components/coss/dialog.tsx` & `src/components/ui/dialog.tsx` (`DialogPopup`)
  8. `src/components/coss/alert-dialog.tsx` (`AlertDialogPopup`)
  9. `src/components/coss/sheet.tsx` (`SheetPopup`)
  10. `src/components/coss/toast.tsx` (`ToastViewport` & `AnchoredToastViewport`)
  11. `src/components/shell/command-palette.tsx` (`CommandPalette`)
  12. `src/components/shell/chrome-menu.tsx` (`ChromeMenuPopup`)
  13. `src/components/canvas/agent-composer.tsx` (`AgentComposer`)
  14. `src/components/appearance/customize-inspector.tsx` (narrow-viewport `CustomizeInspectorHost` sheet)
- **Bundled Font Capabilities & Honest Limitations**:
  - `IBM Plex Sans Variable` (`@fontsource-variable/ibm-plex-sans` upright + `wght-italic.css`): weights `100–700`, true italic face included, `opsz` not present (`font-optical-sizing: none`).
  - `Manrope Variable` (`@fontsource-variable/manrope`): weights `200–800`, **no true italic face shipped** (plainly disclosed in `PropertyInspectPanel`).
  - `Inter Variable` (`@fontsource-variable/inter` upright + `wght-italic.css`): weights `100–900`, true italic face included, selectable option.
  - `Paper Mono` (`src/assets/fonts/paper-mono/paper-mono-wght.woff2`): weights `100–800`, upright variable face, `slashed-zero` numeric variant.
- **Explicitly Separate / Unsupported Items**:
  - **Platinum Native GPUI Desktop Parity**: Web/WebView host capabilities are implemented here; native Platinum GPUI adapter parity remains separately tracked per `C13-12` & §8 Increment 4.
  - **Theia IDE Compatibility Frame (`ide-frame`)**: Retained as `compat-retained` (`src/components/ide/ide-frame.tsx`); surrounding shell chrome follows CDF 1.3 while `/code` (`TerminalIdeSurface`) is fully migrated.
  - **Synchronized Mermaid Graph-Node Speech Traversal**: Per `C13-11` ("Synchronized graph-node traversal is a later enhancement, separate from caption and reading support"), Mermaid diagrams receive structural text/spoken summaries and active block highlighting during narration.
  - **Word-Level Speech Cues on Audio-Only Providers**: Word highlighting activates strictly when `hasGenuineWordMarks === true` and `emphasis === 'word'`; audio-only providers without word alignment marks use sentence/phrase cues honestly (`C13-11`, `V14`).
