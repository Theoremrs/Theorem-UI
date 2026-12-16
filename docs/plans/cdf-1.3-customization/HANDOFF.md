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
2. **Verified Candidate `src/lib/cdf/color-material.ts`**:
   - SHA-256: `0107a968e727ce377635a73b0ff8b36bafc39197b5a7c45e9de7321a2b96bc83`.
   - `node --experimental-strip-types check-inset.mjs src/lib/cdf/color-material.ts` exits `0` with `"status": "PROBES_MATCH"` across all 14 rows (`maxApproximationErrorPx <= 0.329 px <= 0.5 px`).
3. **Verifier Integrity**:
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

## 4. Complete Public Controls Inventory (`C13-02`, 9 Groups / 26 Registered Controls)

All controls are registered in `src/lib/cdf/controls-registry.ts` (`CDF13_PUBLIC_CONTROLS`) and surfaced identically in `src/components/appearance/appearance-editor-controls.tsx` (**Settings → Appearance** and **Customize this**):

1. **Type (`type`)**: `type.mainFamily`, `type.humanFamily`, `type.codeFamily`, `type.scale.content`, `type.scale.ui`, `type.scale.code`, `type.roles` (per-leaf detach / override / link / relink across `answer`, `sent`, `draft`, `draftHeading`, `notes`, `headings`, `metadata`, `menu`, `codeBlock`, plus custom installed font entry).
2. **Reading (`reading`)**: `reading.measureMode` (`comfortable` / `wide` / `custom`), `reading.customChars` (`45–120 ch`), `reading.paragraphRhythm` (`0.35–1.5 H`), `reading.sectionSpacing` (`0.6–2.5 H`), `reading.listIndent` (`0.75–3 em`), `reading.codeWrapping` (`nowrap` / `wrap`), `reading.diagramMaxWidth` (`480–1440 px`).
3. **Color (`color`)**: `color.mode` (`light` / `dark` / `system`), `color.palette` (built-in foundations + custom dual-mode recipes), `color.contrastTarget` (`4.5–9:1`), `color.semanticRolesAndPins` (37 editable semantic tokens across light/dark + `detectPalettePinConflicts` one-click repairs).
4. **Background (`background`)**: `background.preset` (`deep-vertical`, `obsidian-dual-lobe`, `porcelain-warm-field`, `flat-calm`, `custom`), `background.kind` (`solid`, `legacy-vertical`, `multistop-linear`, `layered`), `background.depth` (`0–2`), `background.stopsAndLobes` (per-mode angle, OKLab interpolation, radial lobe center `X`/`Y`, spread, color, opacity).
5. **Corners (`corners`)**: `corners.shape` (`squircle` `n=4`, `round` `n=2`, `square` `0px`), `corners.composerRadius` (`0–40 px`, explicit `0` preserved, unscaled by `--composer-scale`), `corners.exponent` (`2–12`), `corners.borderPx` (`0–4 px`), `corners.roleOverrides` (`composer`, `navigation`, `popover`, `artifact`, `user-message`, `control`).
6. **Material (`material`)**: `material.surfaceRole` (`flat`, `paper`, `glass`, `liquid` independently for `composer`, `navigation`, `popover`, `canvas`, `user-message`, `chart`), `material.optics` (`blurPx`, `refractionPx`, `tintAlpha`, `readabilityTarget`, plus reversible `C13-06` paint isolation & legacy gradient comparison).
7. **Geometry (`geometry`)**: `geometry.density` (`compact`, `comfortable`, `touch`), `geometry.composerLineBudget` (`3–14 lines`, default `6`), `geometry.composerWidthScale` (`0.85–1.35×`), `geometry.panelWidths` (`navigationWidthPx`, `inspectorWidthPx`, `layout`).
8. **Motion (`motion`)**: `motion.mode` (`system`, `reduced`, `off`), `motion.tempo` (`0.5–1.5×`), `motion.interactions` (`readingMotion`, `sendMotion`, `openMotion`, `dragMotion`).
9. **Reading aloud (`reading-aloud`)**: `readingAloud.follow`, `readingAloud.emphasis` (`sentence`, `word`, `subtle`, `none`), `readingAloud.speed` (`0.75–2.0×`), `readingAloud.advanced` (`highlightOpacity`, `autoFollowMarginPx`, `diagramPolicy`, `codePolicy`).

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
