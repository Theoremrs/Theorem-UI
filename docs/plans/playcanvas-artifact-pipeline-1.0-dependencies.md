# PlayCanvas Artifact Pipeline 1.0 — Dependency Qualification Record

This document records the dependency qualification decisions (`DEP-001` / `DEP-002`
from `docs/engineering/standards/dependencies.md`) for the pinned runtime closures
added for `SPEC-PLAYCANVAS-ARTIFACT-PIPELINE-1.0.md`.

## 1. PlayCanvas (`playcanvas@2.24.3`)

- **Role**: Retained 3D scene provider (`@theorem/playcanvas`) for Theorem's
  procedural artifact pipeline, supporting WebGPU-first execution with explicit
  WebGL2 fallback, hardware instancing, entity picking, and device-loss recovery.
- **Exact pinned version**: `playcanvas@2.24.3`
- **License**: MIT (`packages/playcanvas-runtime/LICENSE`)
- **Upstream repository**: `https://github.com/playcanvas/engine`
- **Runtime dependency closure**: Zero transitive runtime dependencies.
- **Local closure artifact**:
  - `packages/playcanvas-runtime/dist/playcanvas-2.24.3.min.mjs`
  - Size: `2,895,086` bytes
  - SHA-256: `00138d62a7c7be1b02e1788bfe97000c56374c27a258d6a546f2d1ba195b1015`
  - Manifest: `packages/playcanvas-runtime/closure-manifest.json`
- **Isolation & SSR**:
  - Client and authored Apps resolve the pinned closure via `@theorem/playcanvas`
    and `app-library-sources.ts` with zero remote CDN fetches.
  - Non-client SSR builds stub `playcanvas` in `vite.config.ts` (`playcanvasServerStub`).
  - Host `@luma.gl/*@9.3.6` remains completely untouched.

## 2. textmode.js (`textmode.js@0.18.2`) & Pinned Bitmap Font Atlas

- **Role**: Real-time WebGL2 raster ASCII conversion and semantic glyph presenter
  (`@theorem/ascii`), presenting shaded PlayCanvas scenes as deterministic ASCII
  grids or geometry-aware semantic glyphs with frame-bound semantic picking.
- **Exact pinned version**: `textmode.js@0.18.2`
- **License**: MIT (`packages/textmode-runtime/LICENSE`)
- **Upstream repository**: `https://github.com/humanbydesign/textmode.js`
- **Runtime dependency closure**: Zero transitive runtime dependencies.
- **Local closure artifact**:
  - `packages/textmode-runtime/dist/textmode-0.18.2.esm.js`
  - Size: `190,335` bytes
  - SHA-256: `51837c0a0dd44d8c28673ff760ff2fc382303a814eee5d71a741f0b080d0088a`
- **Pinned deterministic bitmap font atlas (no remote font fetch)**:
  - `packages/textmode-runtime/atlas/atlas.png` (`2,181` bytes, 128×128 16×16 8×8 grid, SHA-256 `4d9602f481c71bef578e343e84ef174e0affc474c09db9ed6fb044a822974f6f`)
  - `packages/textmode-runtime/atlas/metrics.json` (SHA-256 `1c7f20bb174dd9219be4cee26c03636baa6c80124e406de957736e832e8f7de7`)
  - `packages/textmode-runtime/atlas/luminance-calibration.json` (SHA-256 `f771262e2760730180bd777d7c1d84c0d876400590c2dba69246b2360c5dfbba`)
  - Manifest: `packages/textmode-runtime/closure-manifest.json`
- **Isolation & SSR**:
  - Client and authored Apps resolve the pinned closure via `@theorem/ascii`
    and `app-library-sources.ts` with zero remote CDN or font fetches.
  - Non-client SSR builds stub `textmode.js` in `vite.config.ts` (`playcanvasServerStub`).

## 3. Isolated luma.gl Compute Closure (`@luma.gl/*@10.0.0`)

- **Role**: Real WGSL WebGPU compute engine (`@theorem/luma`) kept strictly
  isolated from the host app's `@luma.gl/*@9.3.6` (`@deck.gl/core` dependency).
- **Local closure artifact**: `packages/luma-v10/dist/luma-v10.mjs` (pinned
  `10.0.0`, commit `c003f4449f613a24f94b013016811cb5a37c863a`, MIT), bundled
  directly into `librarySources['@theorem/luma']` for deterministic offline cold
  App builds.
