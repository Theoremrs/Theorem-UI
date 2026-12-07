# `theorem.artifact-package/1` — the continuation contract (WP2-package)

Status: implemented in `src/lib/blocks/sdk/package/`. Source spec: SPEC §10.2/10.3,
ledger TR-17/TR-18 (AC-17). Plan: `PLAN-IMMERSIVE-ARTIFACT-FRAMEWORK-1.0.md`,
DR-01 — this is a WRAPPER over the records that already exist, not a second
serialization of an artifact.

## What a package is

One versioned directory — distributable as a ZIP — that is enough to continue an
artifact somewhere else: its definitions and authored source, the construction's
state, the runs and observations that were selected, the assets that travel (and
the ones that do not, declared), the pinned versions it was written against, a
guide to running/editing/migrating it, and the fixtures that say it still works.

It is NOT: a conversation transcript (a package never depends on one), a
credential store (nothing in it grants authority), a substitute for the artifact
store (the package is an export of records, not a second home for them), or an
offline claim it cannot keep (a digest without retrievable bytes is declared
external, never counted as included).

## What it wraps (DR-01)

The rule for this work package: **every durable thing in a package is a record
that already has an owner.** The package adds only the envelope, the layout, the
integrity list, the portability report and the version chain.

| Package part                               | Existing record it holds verbatim                                                                                              | What the package adds                                                                                                    |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `manifest.artifact`                        | `ArtifactSourceRef` (`artifact-runtime/types.ts`)                                                                              | package identity (id + title)                                                                                            |
| `manifest.source`                          | the same `ArtifactSourceRef`                                                                                                   | whether the source's bytes travel                                                                                        |
| `definitions.json`                         | `ComponentDefinition`'s header (`id`, `version`, `operations`, `ports`, `dependencies`), `PortDescriptor`, `DependencyClosure` | where its authored module is; the codec's name+version. `initial` and `run` are code, so they are the module, never JSON |
| `operations` (in `definitions.json`)       | `OperationDescriptor` as `Operations.list()` answers it, with `effect`/`target`/`units`/`preconditions`                        | nothing: `examples` are the operation examples the fixture section would otherwise duplicate                             |
| `state/construction.json`                  | `ConstructionSnapshot` (`theorem.construction/1`, `durable.ts`), object states as `StoredState`                                | a wrapper naming recovery modes, checkpoints and the three relationship graphs                                           |
| `state` relationships                      | `VisualContainment` / `PhysicalConstraint` / `SignalConnection`, kept distinct                                                 | nothing                                                                                                                  |
| `runs.json`                                | `RunRef`, `ObservationRef`, `CheckpointRef`, `EngineRef`, `BuildRef`                                                           | the observation's state text, so the moment can be read once the page is gone (the same rule `durable.ts` writes)        |
| `manifest.capabilities`                    | the union of the included runs' `EngineRef.capabilities`                                                                       | nothing — and it is VERIFIED against them on read, so it cannot claim more                                               |
| `manifest.dependencies`                    | `BuildRef`'s recipe/toolchain/locks/target, `EngineRef.kind`+`version`                                                         | requirements with their portability effect                                                                               |
| `manifest.licenses`, `manifest.provenance` | none                                                                                                                           | the package's own (small, declarative)                                                                                   |
| `fixtures/`                                | none                                                                                                                           | reference outputs and model checks as files                                                                              |
| `continuation.md`                          | none                                                                                                                           | the guide                                                                                                                |

Two things the package deliberately does NOT have:

- **No operation dispatcher, no result store, no run log of its own.** A run in a
  package is a `RunRef` the artifact store already knows; the package copies the
  record and the bytes it names, and import reads them, never recomputes them.
- **No second state vocabulary.** An object's state is `StoredState` written by
  its own codec, read back by `readState`, migrated by the codec's declared
  steps. The package's state file is a `ConstructionSnapshot` in a wrapper.

## The directory

```
theorem-package.json          the manifest (fixed name; it names the version)
definitions.json              the definitions and their operation descriptors
state/construction.json       the construction snapshot + recovery modes
runs.json                     the selected runs, their observations and state
continuation.md               how to run, edit, test, extend, migrate, re-export
source/<path>                 authored modules (text)
assets/<path>                 included asset bytes
fixtures/<path>               validation fixtures
x/<path>                      extension files an adapter wrote (carried unread)
```

Every file except the manifest is listed in `manifest.integrity.files` with its
`sha256` digest and byte length; the manifest's own integrity is the package's
(its digest is of the manifest's canonical JSON, and is not stored inside it).
A file present but unlisted, or listed but absent, is a refusal — a package is
exactly the set of files it declares. Files outside the sections above must live
under `x/`; anything else is a refusal, because a reader that does not know a
file cannot claim to have read the package.

## Import: what happens before any authored code runs

Order matters, and the tests hold the order: **nothing an author wrote is called
until the package has been fully validated**, and validation itself is pure (it
reads JSON and hashes bytes).

1. Archive limits before decompression: entry count, each entry's declared
   uncompressed size, the archive's own size.
2. Every path: relative, `/`-separated, no `.`/`..`/empty segment, no backslash,
   no control characters, within the length and depth limits. A path that could
   leave the package is refused, and nothing is written anywhere.
3. No two paths that normalize to one.
4. Directory limits: file count, per-file bytes, total bytes.
5. The manifest exists, parses, and is this schema at a version this reader
   knows or can migrate from.
6. Integrity: every file listed exactly once, every digest and length matching,
   no unlisted file.
7. Record shapes: definitions, state, relationships, runs, assets, fixtures,
   licenses, dependencies.
8. Cross-references: each definition's module exists; each asset's bytes hash to
   its digest or it is declared external; each relationship names objects in the
   snapshot; each object's definition is in the package; each run's engine is in
   `dependencies.engines`; `manifest.capabilities` is exactly what the runs
   claim; `entry.operations` are declared by the definitions; each declared
   recovery mode has its material.
9. Each observation's `state` hashes to its `ObservationRef.stateDigest`.
10. Credential-shaped keys are refused: the manifest is metadata this layer
    writes, and a `token`/`secret`/`password`/`cookie`/`authorization`/`apiKey`
    key in it is a bug that must not travel.

Then, and only then, `openPackage` reads each object's state through its
codec — the one place authored code runs, and the caller names the definitions
it is willing to run. A package whose codec cannot read a state is refused whole,
with the reason and the package bytes untouched.

## Migrations

Two version chains, both versioned, both non-destructive:

- **Object state** — the codec's own declared steps (`codec.ts`), reused
  unchanged. An older state is migrated on the way in; the package is not
  rewritten.
- **Package version** — `PACKAGE_MIGRATIONS` in `migrate.ts`, a chain of
  `from`/`to` steps over the package's files. A version with no step is refused
  (`version-unsupported`) but stays identifiable: `identifyPackage` reads the
  manifest of any version and names it, so a future package can still be
  reported and copied. `migratePackage` answers NEW files and never edits the
  ones it read, so a failed step leaves the original exactly as it was.

What a migration never does: replace a historical observation with a result
recomputed under a different definition. `runs.json` is history; an upgraded
package keeps every observation and the `DefinitionRef` each one was recorded
under.

## The independent runner

`src/lib/blocks/sdk/package/runner/run.ts` opens a package directory or ZIP with
no app, no chat, no session and no model provider:

```
bun src/lib/blocks/sdk/package/runner/run.ts <dir|zip>            inspect
bun src/lib/blocks/sdk/package/runner/run.ts <dir|zip> --offline  refuse if not self-contained
bun src/lib/blocks/sdk/package/runner/run.ts <dir|zip> --definitions ./scene.mjs
```

Inspection always works, including for a package that needs a service: it names
the requirement and what still works (inspection and editing of the files).
`--offline` exits non-zero when the package is not self-contained. `--definitions`
opens the scene by running the author's own module, which is the only code the
runner executes and the only thing it needs beyond the package.

## Where the ZIP boundary lives, and why it is not `@theorem/sdk`

`@theorem/sdk` is served to App builds as source with no npm dependencies
(`app-libraries.ts`), and a package is exported and imported by the HOST, never
by authored app code. So the package module lives beside the SDK
(`src/lib/blocks/sdk/package/`) and is imported by path; `sdk/index.ts` is
unchanged, no library source is served, and the declaration generator does not
grow a zip dependency. The archive codec is `fflate` (pure JS, no native
dependency, 0.8.3 — already resolved in this repository as a transitive
package) and it is confined to `zip.ts`.

## Action log and evidence

1. Read the plan (DR-01, the spine), `SDK-CONTRACT.md`, the acceptance ledger's
   AC-17/18 rows, and the SDK core the package wraps (`types`, `codec`,
   `durable`, `construction`, `operations`) before writing a shape.
2. Wrote this contract first, so every name could be checked against the record
   it wraps.
3. Pinned `fflate@0.8.3` as a direct dependency (one line each in
   `package.json` and `bun.lock`; no version churn, no native build).
4. Built, test first, one boundary at a time: paths and limits → the archive
   guards → the envelope (schema) → the writer → the reader → migration → open →
   the directory boundary → the runner.

Every check run in this worktree, at the revision of the final commit:

| Command                                                                           | Result                |
| --------------------------------------------------------------------------------- | --------------------- |
| `bun test src/lib/blocks/sdk/package`                                             | 52 tests, 0 failures  |
| `bun test src/lib/blocks/sdk src/lib/blocks/artifact-runtime`                     | 188 tests, 0 failures |
| `bun run typecheck`                                                               | no errors             |
| `bunx eslint src/lib/blocks/sdk/package test/blocks/package-fixture.ts`           | clean                 |
| `bunx prettier --check src/lib/blocks/sdk/package test/blocks/package-fixture.ts` | clean                 |

What each test file establishes:

- `paths.test.ts` (6) — the path rule, by name: traversal in five spellings,
  absolute paths, backslashes, control characters, the characters and trailing
  dots/spaces another platform refuses, length, depth, case collision.
- `zip.test.ts` (9) — bytes round-trip including binary; an archive whose entries
  DECLARE 0x7fffffff bytes is refused before expanding, and read when the limit
  allows it (so the guard is the limit, not the lie); a single file's own limit
  refuses on its own; total, count and archive-size limits; three traversal paths;
  case collision; not-an-archive; and the writer refusing what a reader would.
- `package.test.ts` (14) — export → import → open gives the same object at the
  same revision with the same history, and its next act is a new revision of that
  object; the three relationship graphs survive and stay distinct; the
  construction log the artifact store actually kept (through the App bridge over
  the repository's fake of the backend's durable routes) is what the package
  carries; unknown `x-` manifest keys and `x/` files survive and write back
  byte-identically; a missing requirement is named and the package is still
  inspectable; a digest without bytes is refused at export and an external asset
  makes the package not-offline; a v1 state opens under a v2 codec with the
  migration reported while `runs.json` is untouched; an identity the scene took
  out stays taken out across the package; a missing definition and an unreadable
  codec refuse the open without changing the package.
- `import-safety.test.ts` (18) — every refusal in the import order, each by its
  own code: traversal (and nothing written outside the target), oversize, a
  one-byte digest change at the same length, an unlisted file, a file outside the
  sections, a moment that is not its digest, an over-claimed capability in either
  direction, an unpinned engine, a recovery mode with no material, an object whose
  definition is absent, a credential-shaped key, a manifest missing a field; a
  future version refused but still identifiable; an older version migrated, and a
  failing step leaving every byte as it was; a codec spy proving no state is read
  through a codec before the definition check; a directory read back as the same
  package; a symlink refused; two case-colliding files refused at the write.
- `runner/run.test.ts` (5) — the runner opening the reference package from a
  directory with nothing of the app; a package that needs a service inspected but
  failing `--offline`; `--definitions` opening the scene; a future version named;
  usage; and a ZIP read as the same package.

**Measured red.** Each of these mutations was applied to the committed code, the
matching test file run, and the file restored. Every one turned a test red: no
`..` rule (paths); no declared-size guard in the archive; no total-size guard; no
per-file limit (isolated by a file limit under the total); no path rule inside the
archive reader; no case-collision rule in the byte guards; no integrity digest
check (isolated by same-length tampering); no unlisted-file check; no
observation-digest check; no capability check in either direction; no
credential-shaped-key guard; no `unknown-definition` check at open; no
asset-digest check at export; no recovery-material check; no relationship
cross-reference check.

## What this does not establish

- **No rendered surface.** A package carries the scene; nothing here draws it.
- **No real backend.** The construction log's export test runs against the
  repository's fake of the backend's durable routes, the same fake the SDK's
  durable tests use. A run exported from a live Theorem server is not covered.
- **No engine or asset pipeline.** `dependencies.build` is a declared recipe, not
  a build; an asset's bytes are carried or declared, never fetched.
- **No first-party migration of an existing artifact.** `PACKAGE_MIGRATIONS` is
  empty because `/1` is the first version; the chain is exercised through
  injected steps, not through a real older package.
- **No signing.** Integrity is a digest list inside the package, which detects
  corruption and accidental drift. It does not authenticate who wrote it, and
  nothing in this layer claims it does.
- **The runner is a skeleton.** It inspects, refuses and opens a scene with a
  module the caller names; it does not draw, edit or re-export.

## Seams another author builds on

- **Another record in a package**: add a file to `PACKAGE_PATHS`, list it in the
  reader's `KNOWN_FILES`, validate it in `read.ts`. Files under `x/` need nothing.
- **Another package version**: add one `PackageMigration` step; nothing else
  changes, and the step is exercised by the same tests the injected one is.
- **Another state shape**: the codec's own `migrations` chain, unchanged.
- **Another host**: `importPackage`/`exportPackage` take and answer bytes and
  records, so a server, a CLI or a worker uses the same contract; `directory.ts`
  and `zip.ts` are the only places a transport exists.
- **Another reader that understands more**: `identifyPackage` names a package it
  cannot import, so a newer reader can pick up where this one stops.

## Forks and follow-ups

1. **A real-backend export receipt.** Export the construction log from a live
   server (the SDK's durable path is proven only against the fake).
2. **Signed packages.** A detached signature over `packageDigest` would make
   provenance checkable; it is a separate decision (keys, trust, revocation).
3. **Package-level migration of a real older format.** The chain is empty until
   a second version exists; the first real migration is where the step's shape
   gets its second test.
4. **The runner's editing half.** Inspection and opening are here; drawing,
   editing and re-exporting the opened scene are WP5's continuation work.
