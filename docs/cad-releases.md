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
revision changes. The Actions jobs pin a literal GitHub-hosted runner, checked against the declaration.
Each miss provisions the target Rust, LLVM 18 and bindgen with the reviewed
setup from measurement commit `53f02084ff59de49c9c2111796eb63f110ae8ac8`.
Bindgen is installed with host Rust 1.96.1, locked registry resolution, stable
install flags and a fixed setup path. The temporary measurement workflow
is not part of this tree. The raw evidence in `vendor/cad/builder/` comes
from the paired observations in run 50775528971. Both pairs matched.

The unit declaration contains the canonical tool fingerprint. The projection
excludes the build script digest, profile, gzip invocation and bindgen
installation arguments. The unit recipe and trusted workflow cover those
separately. The raw Studio observation predates this release's gzip binding.
The new job checks the observed gzip executable and compares the current
recipe arguments and script digest independently.

The miss runner checks tools and closure before compiling, then binds
Cargo, Rust, the WASM linker, Clang, the archiver, Node, bindgen and Studio
gzip. It records the observation after a successful compile. Packaging and
the protected publisher verify the observation as data. Verified selected
hits acquire no Rust toolchain. Python executes the probe. Bun is used for
qualification and its setup remains part of the qualification recipe.

The observation uses the Clang WASM dry trace and the reachable libraries
and tool directories reported by the reviewed probe. Hosted acceptance
still needs a cold build and trace of the effective Cargo configuration,
upstream lock assembly, linker subprocesses, C include paths and generated
outputs, plus measured hit/miss behavior and protected release verification.
The observation does not measure the Studio native-test compiler closure.

Both qualification digests cover the workflow, qualification programs,
shared JavaScript dependency inputs and Studio route tests. Spatial also
covers the patch tests and their local dependencies. Studio also covers
its native tests. Qualification changes preserve the binary IDs.

On a verified hit, the credential-free CI job downloads the selected run's
attempt-specific artifact using the repository Actions read token. It verifies
the manifest and the full bytes against the selection before running Node smoke, Chromium WASM probes,
and application qualification. Studio's native suite runs in the build job
on a miss. Selected releases preserve their original publication evidence.
A current successful Actions run records requalification without rewriting
the selected manifest or R2 mapping. Mixed runs qualify the selected unit
and build and qualify the changed unit independently. The final check requires
every applicable job and recomputes the exact unit, run and attempt matrix
from the selection lock.

Actions artifacts are retained for 30 days. This path needs permission to
read the selected run's artifact and the original attempt-specific upload to
remain available. A historical name, expired artifact, restricted PR token,
or digest mismatch blocks the check. There is no public URL or R2 credential
fallback. Before relying on this gate beyond the retention window, provide a
reviewed repository-private read path for the exact manifest and allowlisted
bytes. A trusted bridge could accept only a reviewed selection tuple, fetch
and verify those immutable objects with a narrowly scoped read identity, and
hand only the verified package to the uncredentialed test job. It would need
an explicit access-decision and retention policy. The deploy reader and the
publisher are separate and must stay out of that path. The existing Studio
serving route does not serve the complete two-unit package set. No approved
repository asset catalog or durable PR read grant is configured in this tree.
A repository-private immutable release asset would also need release-owner
approval for placement, retention and read access before use.

Mandatory CADrs pins must name the same full commit. Git sources in each
resolved lock must carry full commit IDs. Studio's build additionally compares
the assembled lock with the pinned upstream lock before running Cargo.

### Input identity transition

The builder declaration change invalidates both published input selections.
The old and new IDs are:

| Unit | Old input | New input |
| --- | --- | --- |
| Spatial | `108bed3fb20fb41e4eac4f6095be9e06a5d4279c710d1617ec81bcac3c859225` | `975f5c57d2e6f43a3435e7cf28773c4b12598ba248e9e82396744175969f1777` |
| Studio | `c9c8ede4d19e1468f6c9201130128d6b46cf1bd04a5e99b26021ded87fcd1115` | `bdae54c604a5585d20c4ff7c595510b760fe61cfd83b69127ce1b2003c4ba947` |

The committed lock will refuse both units until genuine replacement entries
are selected. The protected default-branch publisher must use the updated
identity code to read the revised candidate as data. Coordinate landing that
trusted code with the release owner because the old publisher cannot validate
packages with the new identities. Both units need successful Actions build and
qualification jobs, protected publication approval, and reviewed selection of
the emitted entries before deployment preflight can pass.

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

1. Use a same-repository candidate branch. `CAD WebAssembly` builds and
   qualifies each affected unit, including Studio native tests on a miss,
   and uploads it as `cad-<unit>-attempt-<attempt>` only after qualification.
   The final selection check may be red while a new lock is pending.
2. After review, dispatch `CAD publish` from `main` with the run ID, exact attempt, immutable artifact ID,
   approved SHA, unit, and independently reviewed qualification ID. A reviewer of the `cad-release` environment
   approves it. The publisher requires the expected workflow and repository,
   the exact attempt's successful build and release-script jobs, and one
   unexpired artifact for that unit, SHA and attempt. It checks that the
   executable qualification recipe matches the trusted checkout, reads the
   candidate as data, and verifies the manifest, file bytes, input and
   qualification IDs, and run provenance. Compute the qualification ID with
   the trusted script on the exact reviewed sources before approval. Do not
   accept an ID supplied only by the producer artifact. The trusted recipe
   pins `vendor/cad/units.json` as well as the executable recipe. The separate
   qualification identity covers the shared CAD script suite, Studio route
   suite, both Bun preloads, lockfile/configuration inputs and each unit's
   declared tests. Shared qualification includes all five Bun patches and both
   local archives by their exact declared paths. The trusted identity checks
   declarations against the frozen Bun lock, refuses missing inputs, and
   requires explicit coverage for a new local resolution or workspace.
   The current root lock has no linked workspaces. The Bun preloads import
   registry or built-in modules covered by the locked dependency recipe.
   An approved test change requires a new qualification ID.
   A qualification declaration change requires an updated trusted recipe. A red selection check does not
   prevent this pre-lock publication. For an interrupted publish, retry with
   the same run, attempt, artifact ID, SHA and unit while the original artifact
   remains available. A rerun of the producer does not change that approved
   tuple. A different attempt can produce identical binary bytes and a
   different immutable manifest. It cannot overwrite the first manifest.
   An expired original artifact blocks this recovery route.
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

## Default-branch bootstrap

Apply the separate trusted bootstrap to main at
`4ad95dc63d5708b8bbfa4dd1e028680ce5e2c591`. That revision has the protected
publisher and its three scripts, with no CAD builder, reader, units or
selection lock. The bootstrap updates those scripts and workflow in place
and installs the reviewed SHA-256 recipe allowlist. It adds no build
workflow and changes no deployment entry point. The updated publisher reads
the candidate checkout as data. A recipe change requires a reviewed digest
update on the trusted branch before publication.

Validate digest agreement and identity parity offline. Before merge, run the
same-repository candidate, approve each exact-SHA publication under the
protected environment, commit the emitted lock entries, and rerun the
candidate as two selected hits. The protected approval and hosted transport
checks remain release-owner steps. Keep staging acceptance separate from
production deployment.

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

### Integrated job evidence

The credential-free jobs emit one bounded JSON summary per observed phase.
Setup, WASM compilation, Studio native qualification and selected qualification
are separate phases. Linux `strace` follows actual execs. The collector
classifies successful Rust compiler invocations by host/target, separates
queries and rustup proxies, and reports observed C compiler, linker and
archive tool launches. Selected qualification fails on observed CAD tool
execs or an empty trace. The selected job has no Rust setup step. Checkout,
artifact retrieval and Bun setup are outside that trace.

The runner must provide Python 3.11+ and usable Linux `strace`. If the
standard tracer is missing, the credential-free job installs the Ubuntu
package outside tracing. Both miss and selected jobs then exercise the
actual trace pipe and parser with a bounded shell command that reads
inherited stdin and starts a child. Failure stops that job. Runner package
setup and the trace preflight never receive release credentials. LLVM and
mold package setup also stays outside ptrace. Tracing can add overhead.
Peak RSS is the largest descendant process RSS reported by Linux child
accounting, not aggregate concurrent memory.

The collector preserves quoted argv delimiters. A successful exec without
a usable pathname is unresolved even when argv names a familiar tool,
because argv is not executable identity. Selected qualification fails on
unresolved execs, incomplete or unmatched exec records, compiler execs,
empty traces, or a failed command. Trace framing recognizes actual terminal
unfinished markers and matches resumed operations by process. Marker text
inside quoted arguments does not affect framing.
The smoke proves the collector can observe the simple test process tree and
inherited stdin on that runner. It does not establish completeness for every
future exec form or for browser processes that the runner cannot trace.

Compiler and linker option summaries preserve classes and bounded opaque
fingerprints, not raw arguments, environment variables or filesystem paths.
Cargo configuration files are hashed and Git locks are parsed to report
package names, repository fingerprints and full resolved revisions.
The compile phase compares checked-in and assembled locks, checks Studio's
upstream revision, and reads actual Cargo git checkout HEADs. Entries that
were not materialized remain lock evidence only. Notice files, output files
and selection bytes are hashed. The Git snapshot records revision and dirty
entry counts. It does not expose file paths or commit generated content.

This evidence records observed process invocations, not full file-access
provenance or implicit compiler include search. The approved builder capture
still supplies the Clang default search and tool closure. Real CI must verify
that `strace` works on the hosted image, child processes are visible, both
cold units produce the expected traces, and selected qualification has zero
compiler invocations. No hosted compiler or performance result is inferred
from the parser tests.
