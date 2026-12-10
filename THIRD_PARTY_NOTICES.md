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
