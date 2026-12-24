# Third-party notices

Code in this repository that was ported from another project, with the licence
it came under. Packages installed from a registry carry their own licences in
`node_modules` and are not listed here.

## Twenty UI (`twenty-ui`)

- Source: https://github.com/twentyhq/twenty, `packages/twenty-ui`, pinned at
  commit `26fa97ebc8a5773e842ba0d2f01e0b24bed6e7d0`
- Licence: MIT. Copyright (c) 2023-present Twenty.com, PBC
- Where: `src/components/crm/twenty/chip.tsx`, `avatar.tsx`, `tag.tsx` and
  `checkbox.tsx`. Each file's header says what it ported.
- What: the structure, props, variants and measurements of the Chip, Avatar,
  Tag and Checkbox primitives, re-expressed with Tailwind classes and Theorem's
  CSS variables. Twenty's colours, fonts, icons and stylesheets were not
  copied, and nothing was taken from the AGPL-licensed parts of that
  repository.
- Full licence text: `src/components/crm/twenty/LICENSE-twenty.md`

## CADrs (`cadrs_kernel`, `cadrs_app` camera and ground grid)

- Source: https://github.com/netrondev/cadrs, `crates/cadrs_kernel` and
  `crates/cadrs_app/src/{camera.rs,ground_grid.rs,ground_grid.wesl}`, pinned at
  commit `ac77606c3d56cc7627e1b77b8af6b73ee9eb49ec`
- Licence: MIT OR Apache-2.0 (adopted under MIT). Copyright (c) 2026 Rouan van der Ende
- Where: `spatial/Cargo.toml`, `spatial/src/camera.rs`, `spatial/src/brep.rs`,
  `spatial/src/lib.rs`, and the ground-grid fragment shader in
  `src/lib/spatial-xanadu/webgl-scene-renderer.ts`.
- What: `cadrs_kernel` is linked directly into the `theorem-spatial-cadrs`
  Rust/WebAssembly crate for pure-Rust B-rep solid construction, booleans,
  chamfers, face splits, exact mass properties, tessellation, and persistent
  topological face/edge naming (`cadrs_kernel::naming`). `ViewState`, `Turn`,
  `StandardView`, and `step_for` from `cadrs_app/src/{camera.rs,ground_grid.rs}`
  are adapted without Bevy ECS dependencies onto `glam`, and `ground_grid.wesl`
  is adapted to GLSL/WGSL with Theorem's CDF semantic colour tokens.
- CADrs's Part Studio (`crates/cadrs_core`: its document, feature commands and
  rebuild, unchanged) is linked into `studio/` (`theorem_studio`), built for the
  browser by `studio/build.sh` inside the CADrs workspace at the same commit,
  released once per input (`docs/cad-releases.md`) and served at
  `/studio/v1/<release-id>/`. Its features are edited in the canvas's part
  dossier. Five crates linked into that module are MPL-2.0 and used unmodified:
  `hpke-rs`, `hpke-rs-crypto`, `hpke-rs-libcrux` and `hpke-rs-rust-crypto`
  0.7.0 (repository https://github.com/celabshq/libcrux) and `option-ext` 0.2.0
  (repository https://github.com/soc/option-ext). Their exact published source
  is at https://crates.io/crates/<name>/<version>; the MPL-2.0 text is at
  https://mozilla.org/MPL/2.0/.
- Full licence text: `spatial/LICENSE-cadrs.md`

## nteract Sift (`@nteract/sift`, `@nteract/sift-csv`)

- Source: https://github.com/nteract/nteract (`packages/sift`, `packages/sift-csv`),
  installed from npm at exact pinned releases `@nteract/sift@0.8.0` and
  `@nteract/sift-csv@0.4.0` (audited upstream commit
  `29fbe1dd35157de90f42d44e840a5c17353dc021`)
- Licence: BSD-3-Clause. Copyright (c) 2024, runtimed / nteract contributors
- Where: `src/components/handlers/data/sift-explorer.tsx`,
  `src/components/handlers/data/parquet-handler.tsx`,
  `src/lib/sift/state.ts`
- Compiled Rust WASM third-party crate notices are distributed in
  `node_modules/@nteract/sift/lib/THIRD_PARTY_NOTICES.md` and
  `node_modules/@nteract/sift-csv/lib/THIRD_PARTY_NOTICES.md` and must accompany
  any redistribution shipping the WASM assets.

## nteract Output Frame (`@nteract/output-frame`)

- Source: https://github.com/nteract/nteract (`packages/output-frame`), pinned
  verbatim at commit `29fbe1dd35157de90f42d44e840a5c17353dc021` (unpublished on
  npm, verified E404 on 2026-12-10).
- Licence: BSD-3-Clause. Copyright (c) 2024, runtimed / nteract contributors.
- Full licence text: `packages/output-frame/LICENSE`.
- Integrity manifest: `packages/output-frame/UPSTREAM_MANIFEST.json` (SHA-256
  and byte-length lock for all 23 extracted files; verified by
  `bun run verify:output-frame`).
- Direct runtime dependency: `rxjs@7.8.2` (`Apache-2.0`, already locked in
  `bun.lock`).
- Generated browser IIFE runtimes: `src/lib/output-frame/frame-runtime.gen.ts`
  (standalone `local-afm` + module views) and
  `src/lib/output-frame/live-comm-runtime.gen.ts` (Slice 2b live kernel-backed
  AFM comms booted on the same `/__output-frame/v2/` bootstrap; built locally
  by `scripts/build-output-frame-runtime.mjs` via local `esbuild` with zero
  remote install scripts and zero modifications to `packages/output-frame`).
- Source/view binding, spec planning, and live Anywidget comm idioms in
  `src/lib/output-frame/{spec.ts,source-resolver.ts,live-comm-protocol.ts,live-comm-client.ts}`
  adapt concepts from `apps/pages/shared/{anywidget-spec,module-view,view-spec}.ts`,
  `apps/pages/viewer/anywidget-view.ts`, and `packages/notebook-host` live
  widget comm synchronization (50ms scalar debounce, binary buffer spill, 500ms
  echo grace) at the same pinned commit onto Theorem's existing `AppDocument`,
  `ArtifactStore`, `WorkspaceClient`, and notebook runtime session owners (no
  Pages D1/DO backend or unauthenticated loopback blob server copied).

## Loro fractional index (`loro_fractional_index`)

- Source: https://github.com/loro-dev/loro, crate `loro_fractional_index`
  1.18.0 (the version `theorem-doc-session` pins through Cargo.lock)
- Licence: MIT. Copyright (c) 2024 Loro
- Where: `packages/automerge-editorjs/src/fractional.ts`
- What: a line-for-line TypeScript port of the unjittered key generation
  (`FractionalIndex::new`), so a page block placed in the browser gets the
  byte-identical `orderKey` the Rust page would give it. Checked against keys
  the Rust page wrote (`packages/automerge-editorjs/test/fixtures/rust-order-keys.json`).

## Automerge (`@automerge/automerge` 3.5.0-nteract.1)

- Source: https://github.com/nteract/automerge, release
  `js/automerge-3.5.0-nteract.1`, installed from its release tarball (not the
  npm registry) and pinned by URL and sha512 integrity in `package.json` and
  `bun.lock`
- Licence: MIT. Copyright (c) 2019-present Automerge contributors
- Where: the page model and binding in `packages/automerge-editorjs` and the
  page sync adapter in `src/lib/sync/automerge`. Used as a dependency; no
  source was copied.

## OP Studio's portable editor (`op-host-web`) and Jian

- Source: https://github.com/ZSeven-W/op-studio, release `v0.10.1` at commit
  `c2bf64bcc2d76df2369aa06788f21b059d1dfd72`, with its submodule Jian
  (`vendor/jian`) at `b1cc798d614f11d62c60bd2021dce0ca12f7dfde`. Both are named in
  `vendor/op-studio/PIN.json`, which `op-studio/build.sh` checks.
- Licence: MIT. Copyright (c) 2026 ZSeven-W, for both
- Where: `src/op-studio-wasm`, built and not committed. It is loaded only when a
  person opens the design canvas, into a frame of its own.
- What: `op-host-web` built with its `portable-editor` feature from unmodified
  source. No file of it is copied into this repository. One constant of the built
  module is changed, the language its menus open in (`patches` in the pin).
- Handed to it with their licences: Inter (SIL OFL 1.1, Copyright 2020 The Inter
  Project Authors), Roboto (Apache-2.0, Copyright 2011 Google Inc.), and its catalog
  of Lucide (ISC) and Feather (MIT) icons.
- Before a release ships the build, the notices of the Rust crates linked into it
  have to be gathered and put beside it. That has not been done.
