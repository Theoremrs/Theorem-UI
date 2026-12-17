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
