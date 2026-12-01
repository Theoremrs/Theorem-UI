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
