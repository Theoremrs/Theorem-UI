# Slice 1 Evidence: Semantic Source Previews & Trusted Media Delivery

- **Specification:** `SPEC-THEOREM-UI-SEMANTIC-DESIGN-1.1` (December 9, 2026)
- **Scope:** Slice 1 (`S-01`–`S-07`, `M-01`–`M-05`, `P-02`, `T-01`–`T-02` for source cards, `V-01`, `V-04`, `AC-01`–`AC-10`)
- **Source baseline:** `90b21a3b1df6130f4633ac37f112e15cae9573a2` (`origin/main`)
- **Branch / Draft PR:** `gemini/semantic-preview-display-ac06-20261209` / PR #214
- **Human visual fidelity assessment (`V-03` / `AC-24`):** **UNASSESSED** (automated renders and measurements are attached below; human sign-off by owner is explicitly pending)

## Upstream Reconciliation (`V-01`)

- Reconciled `src/components/assistant-ui/elements/link-preview.tsx` against pinned upstream `assistant-ui/assistant-ui` commit `d3378677fdbb88b735a4f837a16ad204d07b6155` (`layout="card"` default, 16:9 lead image above text, `imageOrigins` allowlist).
- Deliberate Theorem adaptations:
  1. Scalable Theorem typography recipes (`source.title` 14/20 medium, `source.description` 13/19, `metadata` 12/18) instead of fixed upstream pixel sizes (`T-01`/`T-02`).
  2. Strict approved-route gating via `approvedPreviewMediaSrc` — refuses wildcard `*`, arbitrary publisher URLs, arbitrary same-origin paths, `data:`/`blob:`/`javascript:`, and `?url=` open-proxy queries (`M-01`).
  3. Bounded `mediaState` placeholder + single terminal collapse with `deferMediaCollapse` while focused/inspected (`S-02`).
  4. Sibling `footer` rendered outside the `relative` `link-preview-body` overlay so the `Evidence` control is never nested inside `<a>` and never swallowed by `after:inset-0` (`S-05`).
  5. Format-aware display normalization (`src/lib/theorem/preview-text.ts`) preserving literal code and never mutating raw retained evidence (`S-07` / `C-03`).

## Acceptance Criteria Status (`AC-01`–`AC-10`)

| Criterion | Status | Evidence & Notes |
|---|---|---|
| `AC-01` Full LinkPreview Card + approved media positive path + honest fallback | **Automated checks passed; human visual review unassessed** | `citation-parts.test.tsx` (`AC-01`), `semantic-preview-sources.mjs` (`wide-dark`, `wide-light`, `split-dark`, `narrow-dark` in Chrome 158 — decoded 768×432 hero + 32×32 favicon PNGs, deliberate text-only fallback on missing media, `0` `<img>` on untrusted card). |
| `AC-02` Pane-aware 1–3 columns, 2-row initial cap, no horizontal overflow | **Automated checks passed** | `source-collection.test.ts`, `citation-parts.test.tsx` (`AC-02` at 900px→3 cols/6 visible, 620px→2 cols/4 visible, 320px→1 col/2 visible), Chrome 158 (`608px`→2 cols/4 visible/`298px` cards/`0px` overflow; `348px`→1 col/2 visible/`348px` cards/`0px` overflow). |
| `AC-03` Truthful count, `View all`, bounded paging, visibility-gated acquisition (`P-02`) | **Automated checks passed** | `citation-parts.test.tsx` (`AC-03` with 30 sources: initial 6 visible + 3 lookahead, 21 folded sources make zero metadata/media requests), Chrome 158 (`Showing 4 of 8 sources`, `View all sources (8)` expands to all 8 in owner order; `story_hero_intl_06` skipped before expand and decoded 768×432 on demand after expand). |
| `AC-04` Separate opening from `Evidence` inspection; lazy retained-body boundary | **Automated checks passed** | `citation-parts.test.tsx` (`AC-04`), Chrome 158 (`nestedButtonsInLinks: 0`, `persistentActionsAtRest: 0`, `escapeRestoredFocus: true`, `retainedBodyRequestsBeforeOpen: 0`). |
| `AC-05` Same-URL / two-version capture preservation | **Automated checks passed** | `citations.test.ts`, `citation-parts.test.tsx` (`AC-05`), Chrome 158 (`v2ShowsExactVersion: true` isolating `blake3:spec-v2` from `blake3:spec-v1`, `v2ShowsByteRange: true` showing `[180, 266]`). |
| `AC-06` Display normalization vs exact raw evidence immutability | **Automated checks passed** | `preview-text.test.ts`, `citations.test.ts`, `link-preview.test.ts`, `citation-parts.test.tsx` (`AC-06`), Chrome 158 (`canvasNormalizedClean: true`). Raw UTF-8 bytes copied via `Copy passage` and `Add to context` match exact unmodified fixture bytes independently. |
| `AC-07` Trusted delivery negative controls (`M-01`) | **Automated checks passed** | `source-collection.test.ts`, `link-preview-media.test.ts`, `citation-parts.test.tsx`, Chrome 158 (`externalPublisherRequests: 0` across all 4 viewports; live Vite server `/api/link-preview/v1/media?url=...` returns `400`, unknown `?token=` returns `404`; untrusted card renders `0` `<img>` even after `View all`). |
| `AC-08` Bounded server acquisition (`M-02`) & lifecycle states (`M-05`) | **Automated checks passed** | `link-preview-media.test.ts` (SSRF/private-IP blocking, per-hop redirect validation, no forwarded cookies/auth, no browser redirects, 4 MiB streaming cap, 8M-pixel pre-decode header check, static-raster validation rejecting SVG/HTML/APNG/animated GIF/animated WebP, 768×432 / 256 KiB card & 64×64 / 16 KiB favicon caps, overload/unavailable recovery). |
| `AC-09` Explicit resource ceilings (`M-03`) & OS-level decoder isolation | **Partially implemented; BLOCKED on backend/deployment** | In-process enforcement implemented & tested in `src/server/link-preview-media.ts` (≤2 concurrent jobs, 64 MiB/job reservation, ≤128 MiB aggregate charged memory budget, ≤16 pending queue descriptors, 10s deadline, finite LRU cache). **Blocked:** True OS/process-level isolated decoder worker with hard OS memory kill at 64 MiB for native codec scratch and deployment-specific process budget wiring require backend/deployment runtime support outside the UI Vite/Bun route. |
| `AC-10` Persistent blob/object storage & tenant authorization (`M-04`) | **Partially implemented; BLOCKED on backend/deployment** | Metadata stores only compact token descriptors (`media: { image, favicon }`); no base64/data URLs or raw payloads in chat state or response blocks; query strings stripped from logs. **Blocked:** Persistent Neon/S3 blob storage with durable cross-restart caching, tenant-scoped authorization/revocation, and deployment quota/eviction config belong to the separate bounded-storage / Neon+S3 backend effort. |

## Recorded Chrome Artifacts (`docs/plans/evidence/semantic-preview/`)

- `report.json` — machine-readable measurements from `node scripts/e2e/semantic-preview-sources.mjs` (Chrome 158.0.8127.89)
- `wide-dark.png` (1280×900 dark, 608px reading track, 2 cols × 2 rows = 4 cards, 0px overflow)
- `wide-light.png` (1280×900 light, 608px reading track, 2 cols × 2 rows = 4 cards, 0px overflow)
- `split-dark.png` (720×900 dark, 608px reading track, 2 cols × 2 rows = 4 cards, 0px overflow)
- `narrow-dark.png` (390×844 dark, 348px reading track, 1 col × 2 rows = 2 cards, 0px overflow)
- `evidence-popover-dark.png` (Capture v2 Evidence popover isolating `blake3:spec-v2` and `[180, 266]`)
- `expanded-dark.png` (Expanded 8-source view showing untrusted-media text-only negative control, on-demand CJK/RTL approved hero card, and overflow sources)
