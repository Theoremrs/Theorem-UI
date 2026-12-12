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
- The CADrs app itself (`crates/cadrs`, unchanged) is built for the browser by
  `cadrs-app/build.sh` at the same commit and served at `/cadrs`, with its page
  scripts `tools/web/files.js` and `tools/web/keyboard.js` unchanged and
  `tools/web/index.html` adapted as `cadrs-app/web/index.html`.
  `cadrs-app/bridge` is built inside that workspace against `cadrs_core`.
- Full licence text: `spatial/LICENSE-cadrs.md`
