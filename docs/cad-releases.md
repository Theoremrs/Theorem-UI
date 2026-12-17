# CAD WebAssembly releases: build once, publish, stage

The two browser CAD units are compiled in GitHub Actions once per input
identity, published as immutable releases to a dedicated private R2 bucket, and
selected by a committed lock. An ordinary deployment (Cloudflare Workers Builds:
`bun run build:cloudflare`, then `npx wrangler deploy`) reads the selected
releases, checks them and stages them. It never compiles either unit, so a chat
or CSS change does not rebuild CAD.

| Unit      | Source     | Files                                                                | Reaches the app                                                                  |
| --------- | ---------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `spatial` | `spatial/` | `theorem_spatial_cadrs{.js,.d.ts,_bg.wasm,_bg.wasm.d.ts}`            | staged into `src/spatial-wasm` and bundled, as before                            |
| `studio`  | `studio/`  | `theorem_studio.js`, `theorem_studio_bg.wasm.gz` (raw gzip, 11.7 MB) | streamed same-origin at `/studio/v1/<release-id>/` by `src/server/cad-studio.ts` |

## Pieces

| File                                | Role                                                                                                                                                            |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vendor/cad/units.json`             | Each unit's declared inputs, toolchain, wasm-bindgen, target, profile, ABI and exact output files with their content types.                                     |
| `vendor/cad/releases.lock.json`     | The deployment selection: per unit the input ID, release ID, manifest SHA-256 and every file's SHA-256 and size; and the native `patch` contract (SDK version). |
| `studio/Cargo.lock`                 | CADrs's own lock at the pinned revision plus `theorem_studio`'s entry and nothing else. `studio/build.sh` refuses any other difference and builds `--locked`.   |
| `scripts/cad/identity.mjs`          | Input IDs (SHA-256 of a canonical manifest of the unit's declaration, builder and input files, plus the CADrs revision for Studio) and the lock check.          |
| `scripts/cad/package.mjs`           | Turns a build directory into a release package: the declared files plus `manifest.json` (digests, input and qualification IDs, provenance).                     |
| `scripts/cad/qualify.mjs`           | Loads a package and calls into it. Studio is decompressed once, as the loader does.                                                                             |
| `scripts/cad/publish.mjs`           | The trusted publisher's protocol (below).                                                                                                                       |
| `scripts/cad/stage.mjs`             | The deploy preflight (`--deploy`) and local/candidate staging (`--from`).                                                                                       |
| `scripts/cad/release.mjs`           | What publisher and preflight share: key layout, R2 S3 client (aws4fetch), package verification.                                                                 |
| `.github/workflows/cad-wasm.yml`    | Untrusted build and qualification, on every pull request and push to `main`. No credentials.                                                                    |
| `.github/workflows/cad-publish.yml` | Trusted publisher, `workflow_dispatch` from `main` only, in the protected `cad-release` environment.                                                            |

## Identity

`node scripts/cad/identity.mjs` prints both input IDs. A unit's ID changes when
any of its declared input files (tracked or untracked, not ignored), its
declaration in `units.json`, the builder declaration, or (Studio) the CADrs
revision changes, and for nothing else. Studio's tests are a separate
qualification digest: changing them requalifies without changing the input.
`identity.mjs` refuses when the declarations and the locks disagree (spatial's
toolchain file, either lock's wasm-bindgen).

A release ID is the first 32 hex digits of the SHA-256 of the unit, its input
ID and its file table, so the same input rebuilt to different bytes is a
different release and can never replace one.

## Bucket layout

```
cad/v1/<unit>/<release-id>/<file>          immutable release files
cad/v1/<unit>/<release-id>/manifest.json   written last: the release exists
cad/v1/<unit>/inputs/<input-id>.json       input -> release, written after the manifest
```

The bucket holds only redistributable code. No user documents, models,
credentials or tenant data go under `cad/v1/`.

## Publishing a change

1. Open the pull request. `CAD WebAssembly` builds each unit whose lock entry
   does not match its input ID, runs Studio's native tests on the frozen lock,
   packages, qualifies (spatial: the app's `src/lib/patch` tests against the
   staged candidate), and uploads `cad-spatial` / `cad-studio` artifacts. Its
   `CAD releases` check stays red until the lock selects a release.
2. After review, run `CAD publish` from `main` with that run's ID, once per
   built unit. A reviewer of the `cad-release` environment approves it. It
   checks the run (workflow, completed, same repository, the unit's build job
   succeeded), checks out the run's commit beside the trusted checkout as data,
   and runs `publish.mjs`:
   - the package verifies against the candidate's sources (input and
     qualification IDs), its manifest and the run's commit;
   - an input already mapped to a release keeps it (same release: idempotent;
     different: refused as `input_published`);
   - each file is created with `If-None-Match: *` (an existing key is accepted
     only with identical bytes) and read back whole;
   - the manifest is created last, the whole release is read back through the
     deploy path's own check, then the input mapping is created conditionally.
     A failure leaves at most unreferenced release-scoped objects that no
     manifest names.
3. Commit the printed lock entry to `vendor/cad/releases.lock.json` on the same
   pull request. The lock is not an input, so this does not rebuild anything.
4. Merge. Workers Builds runs `scripts/build-cloudflare.sh`, whose first step
   after the sign-in gate is `bun scripts/cad/stage.mjs --deploy`.

## The deploy preflight

`stage.mjs --deploy` refuses, before the long build and before Wrangler (so the
running Worker stays), when: the lock is missing or for other sources
(`lock_stale`), selects no release, names another ABI or native contract,
the bucket configuration or read credential is absent, an object is missing,
its type, recorded digest or encoding differs, or any byte differs from the
lock. It verifies every byte of both releases, stages spatial into
`src/spatial-wasm` and Studio into `.studio/v1/<release-id>/` (each renamed into
place whole), and writes `.cad-release.json`. `vite.config.ts` builds the loader
against the Studio release in that receipt and refuses a Cloudflare build
without the deploy receipt for the locked release or without
`THEOREM_CAD_R2_BUCKET`.

## The Studio route

`/studio/v1/<release-id>/<file>` answers GET and HEAD for exactly the two
declared files of a finalized manifest, read from the `THEOREM_CAD_RELEASES`
binding (Bun: `.studio/v1`, or `THEOREM_STUDIO_DIR`). The release ID must be 32
lowercase hex digits; nothing from the path is decoded or joined. Before
streaming, the object's size, content type, recorded SHA-256 and absence of
`Content-Encoding` must match the manifest. This is a metadata check: the full
digests were checked by the publisher and the deploy preflight. Responses are
`public, max-age=31536000, immutable, no-transform` with the SHA-256 as ETag;
refusals are JSON with `no-store` and the code also in `X-Theorem-Refusal`
(for HEAD). Every published release stays reachable, so an open tab keeps its
own JS/WASM pair across deploys and rollbacks. `/studio/v1/selected` reports
the build's lock.

The loader (`src/lib/patch/studio.ts`) asks for the JS with HEAD first, so a
missing or mismatched release is a typed `StudioLoadError`
(`studio_release_missing`, `studio_file_missing`, `studio_file_mismatch`,
`studio_unavailable`, `studio_not_selected`) rather than an opaque import
failure, then imports the JS, decompresses the `.wasm.gz` exactly once and
instantiates it as `application/wasm`. A failure after the response started is
`studio_load_failed`.

## Configuration (owner provisioning)

Provisioned 2026-12-14 with `cf` and `gh`, as below. Each R2 credential is an
account API token scoped to this bucket alone; its S3 access key ID is the
token ID and its secret is the SHA-256 of the token value. A signed probe
confirmed the scopes: the read key reads and cannot write, the publish key
writes, `If-None-Match: *` refuses an overwrite (412), and neither key reaches
another bucket.

| Where                      | Name                                                                               | What                                                      |
| -------------------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------- |
| R2                         | `theorem-ui-cad-releases`                                                          | private bucket, no public access, no listing              |
| Workers Builds variables   | `THEOREM_CAD_R2_BUCKET`, `THEOREM_CAD_R2_ENDPOINT`                                 | bucket name; `https://<account>.r2.cloudflarestorage.com` |
| Workers Builds secrets     | `THEOREM_CAD_R2_READ_ACCESS_KEY_ID`, `THEOREM_CAD_R2_READ_SECRET_ACCESS_KEY`       | R2 token: Object Read, this bucket only                   |
| Worker binding (generated) | `THEOREM_CAD_RELEASES`                                                             | from `THEOREM_CAD_R2_BUCKET` in `vite.config.ts`          |
| GitHub environment         | `cad-release`, required reviewer the owner, deployment branch `main` only          | the only place the publication credential lives           |
| `cad-release` variables    | `THEOREM_CAD_R2_BUCKET`, `THEOREM_CAD_R2_ENDPOINT`                                 |                                                           |
| `cad-release` secrets      | `THEOREM_CAD_R2_PUBLISH_ACCESS_KEY_ID`, `THEOREM_CAD_R2_PUBLISH_SECRET_ACCESS_KEY` | R2 token: Object Read & Write, this bucket only           |

Recommended: an R2 bucket lock rule on the `cad/v1/` prefix so published
objects cannot be deleted or overwritten even with a write credential. Never
reuse the Worker deployment token or the publication token as the build's read
credential.

## Local work

- `bun run build:spatial` builds spatial straight into `src/spatial-wasm`, as
  before (the dev server and `scripts/build.sh` keep doing this).
- `bun run build:studio` builds Studio, packages it and stages it with
  `stage.mjs --local`; restart the dev server to pick up the release ID.
- `bun run cad:identity` prints the input IDs; `bun run cad:check-lock` runs
  the deploy's lock check.
- `node --test scripts/cad/cad-release.test.mjs` exercises identity,
  publication and the preflight against an in-memory S3 store that enforces
  conditional creation; `bun test src/server/cad-studio.test.ts` the route.

## Licences

CADrs is `MIT OR Apache-2.0` (`spatial/LICENSE-cadrs.md`). Of the 428 packages
linked into Studio for `wasm32-unknown-unknown` at the frozen lock (`cargo
metadata --locked --filter-platform wasm32-unknown-unknown`, the normal
dependency closure of `theorem_studio`), all are permissive except five under
MPL-2.0 (`hpke-rs`, `hpke-rs-crypto`, `hpke-rs-libcrux`, `hpke-rs-rust-crypto`,
`option-ext`), used unmodified; `THIRD_PARTY_NOTICES.md` names them and where
their source is. `self_cell` is `Apache-2.0 OR GPL-2.0-only` and is taken under
Apache-2.0. The owner confirms redistribution before the first publication.

## Measured (local, Apple silicon, 2026-12-14)

| Step                                                                 | Wall       | Peak RSS |
| -------------------------------------------------------------------- | ---------- | -------- |
| spatial `cargo build --release` (cold slot)                          | 8 m 04 s   | 2.7 GB   |
| Studio `cargo build --profile web` (cold)                            | 7 m 35 s   | 4.2 GB   |
| `wasm-bindgen-cli 0.2.128` install                                   | 65 s       |          |
| Studio cold load in Chrome through the dev server (local, warm disk) | 155-189 ms |          |

The CI runner's timings are not measured yet.
