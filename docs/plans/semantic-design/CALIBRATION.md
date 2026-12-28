# Theorem-UI Semantic Design 1.1 — Calibration & Systemic Invariants Record

- **Specification ID:** `THEOREM-UI-SEMANTIC-DESIGN` v1.1 (December 9, 2026)
- **Source Baseline:** `90b21a3b1df6130f4633ac37f112e15cae9573a2` (`origin/main`)
- **View Policy Identifier:** `theorem-semantic-composition-v1`
- **Relationship:** Addendum to `docs/plans/interactive-responses.md` and `docs/plans/composable-appearance/SPEC.md`

## 1. Systemic Anti-Chrome, Geometry, and Color-Science Invariants

Following the December 10, 2026 human calibration review of the initial Slice 1 source-card render, four systemic UI failure modes were elevated into executable design-oracle invariants:

1. **Surface & Nesting Budget (`depth <= 1`):**
   - Cards, thread rows, and section headers use **at most one** enclosing bordered/elevated surface.
   - Source cards carry **zero** internal divider rules (`border-t`), **zero** nested bordered sub-boxes, and **zero** buttons inside the card face.
2. **Zero Self-Explaining Resting Chrome:**
   - Resting UI surfaces never print internal plumbing taxonomy (`"Search snippet"`, `"Retained · blake3:..."`, `"No capture reference"`) or redundant counts (`"Showing 4 of 8 sources"` adjacent to `"View all sources (8)"`).
   - Provenance versions, UTF-8 byte spans, `Copy passage`, `Add to context`, and click-only `Open retained passage` live inside on-demand inspection (`Sources` disclosure below the collection).
3. **Mathematical Concentric Curvature & Compact Card Footprint:**
   - Outer card radius (`--appearance-radius-card: 0.875rem` circular fallback; `--appearance-radius-card-squircle: 1.375rem` under `@supports (corner-shape: squircle)`) pairs with card padding (`--appearance-padding-card: 0.625rem`) to derive concentric inner mark radii:
     $$R_{\text{inner}} = \max\left(0.25\text{rem},\, R_{\text{outer}} - p\right)$$
     preventing $R_{\text{inner}} > R_{\text{outer}}$ curvature inversions and $\Delta\kappa = 1/R$ tangent kinks while matching the `superellipse(2)` diagonal clearance (`(1 - 2^{-0.25}) \cdot 22\text{px} \approx 3.5\text{px}`) proportionally to the composer shell.
   - Calibrated card width bounds (`10.75rem` min / `12.75rem` max in multi-column grids, `14.5rem` max in 1-column narrow panes, `10px` gap) and **single-row initial disclosure (`INITIAL_MAX_ROWS = 1`, `min(n, c)`)** fit **1 row of 3 compact cards across** the `608px` (`35.75em`) reading track at rest (`~196×197px`, `~38,514 px²` per card) with uniform row heights (`items-stretch`), keeping substantially more of the prose answer visible above the composer while `3 of N sources · Show all` expands the full collection inline.
4. **Perceptual Color-Science Consistency:**
   - Dynamic surface/border/tint mixing uses `color-mix(in oklab, ...)` rather than `in srgb` or neutral `in oklch` (avoiding Chromium powerless-hue shift `565837690`) and avoids stacking conflicting Tailwind opacity utilities (`border-border/60` + `border-separator`).
   - Artifact-aware glass (`T-05`) eliminates the 23px opaque synthetic-sheet bevel halo (`alpha -> 1.0` in `shaders.ts:245`) so floating navigation and composer transmit local scene color/blur coherently without a pale/white perimeter rim.

## 2. Section 3 Reconciliation & `TYP-02` Amendment

- **`TYP-02` Amended (`SPEC-THEOREM-UI-SEMANTIC-DESIGN-1.1` §3, §10 `T-01`):**
  - Supersedes the older `docs/plans/composable-appearance/SPEC.md` `TYP-02` prose/editor exact-equivalence check.
  - Under `theorem-semantic-composition-v1`, assistant reading prose (`prose`: `17/27` `IBM Plex Sans`), human sent prose (`prose.human`: `16/26` `Manrope`), and composer input (`composer.content`: `16/24` `Manrope`) have intentionally distinct declared recipes.
  - `TYP-02` now enforces **consistency within each declared semantic text role** across rendered instances (`<= 0.1px` size/line-height, identical weight & primary family, `<= 0.05px` tracking, and strict adherence to declared `content` / `ui` / `code` scale channels).

## 3. Calibrated Role Recipes (`T-01` / `T-02`)

| Role | Base Size / Line-Height | Weight | Family | Scale Channel |
|---|---|---|---|---|
| `prose` | `17px / 27px` (`1.0625rem / 1.5882`) | `400` | `IBM Plex Sans` | `content` |
| `prose.human` | `16px / 26px` (`1rem / 1.625`) | `400` | `Manrope` | `content` |
| `composer.content` | `16px / 24px` (`1rem / 1.5`) | `400` | `Manrope` | `content` |
| `prose.table` | `16px / 24px` (`1rem / 1.5`) | `400` | `IBM Plex Sans` | `content` |
| `prose.table-header` | `16px / 24px` (`1rem / 1.5`) | `500` | `IBM Plex Sans` | `content` |
| `source.site` | `11.5px / 15px` (`0.71875rem / 1.3043`, `-0.006em`) | `500` | `IBM Plex Sans` | `content` |
| `source.title` | `13.5px / 16.5px` (`0.84375rem / 1.2222`, `-0.018em`) | `600` | `IBM Plex Sans` | `content` |
| `source.description` | `12px / 15.5px` (`0.75rem / 1.2917`, `-0.01em`) | `450` | `IBM Plex Sans` | `content` |
| `ui.label` | `14px / 20px` (`0.875rem / 1.4286`) | `400` | `IBM Plex Sans` | `ui` |
| `ui.section` | `14px / 20px` (`0.875rem / 1.4286`) | `500` | `IBM Plex Sans` | `ui` |
| `ui.group` | `15px / 20px` (`0.9375rem / 1.3333`) | `600` | `IBM Plex Sans` | `ui` |
| `metadata` | `12px / 18px` (`0.75rem / 1.5`) | `400` | `IBM Plex Sans` | `ui` |
| `code` | `14px / 21px` (`0.875rem / 1.5`) | `400` | `Paper Mono` | `code` |
| `heading.small` | `19px / 26px` (`1.1875rem / 1.3684`) | `600` | `IBM Plex Sans` | `content` |
| `heading.medium` | `22px / 30px` (`1.375rem / 1.3636`) | `600` | `IBM Plex Sans` | `content` |
| `heading.large` | `26px / 34px` (`1.625rem / 1.3077`) | `600` | `IBM Plex Sans` | `content` |

## 4. Verification & Gate Boundaries (`V-02`–`V-04`)

- **Human visual feature acceptance (`V-03` / `AC-24`):** Remains explicitly **UNASSESSED** until reviewed and sealed by Travis on the current candidate renders.
- **Media backend deployment boundaries (`AC-09` / `AC-10`):** In-process admission, streaming 4 MiB wire cap, 8M-pixel pre-decode header check, static-raster validation, concurrency/memory/queue ceilings, 10s deadline, and finite LRU cache are enforced in `src/server/link-preview-media.ts`. Hard OS-level decoder subprocess memory kill (64 MiB codec scratch) and persistent cross-restart S3/Neon tenant-scoped blob storage remain backend/deployment dependencies.
