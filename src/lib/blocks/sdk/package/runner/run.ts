#!/usr/bin/env bun
// SOURCING: `node:fs/promises`, `node:path`, `node:url` (a host's filesystem),
// and this package's own reader — nothing of Theorem's app, its chat, its
// session, its credentials or its model provider. This is the independent
// continuation runner (SPEC 10.3, TR-18, AC-17/18): it opens a reference package
// OUTSIDE the signed-in app, says what the package is and what it can do alone,
// and — only when it is told which module to use — runs the author's own code to
// open the scene.
//
//   bun src/lib/blocks/sdk/package/runner/run.ts <dir|zip>             inspect
//   bun src/lib/blocks/sdk/package/runner/run.ts <dir|zip> --offline    refuse a package that needs anything
//   bun src/lib/blocks/sdk/package/runner/run.ts <dir|zip> --definitions ./scene.ts
//   bun src/lib/blocks/sdk/package/runner/run.ts <dir|zip> --json
//
// Exit codes: 0 read (or opened), 1 refused, 2 usage, 3 not self-contained
// when `--offline` was asked for.
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readDirectory } from '../directory'
import { importPackage } from '../read'
import { openPackage } from '../open'
import { identifyPackage } from '../migrate'
import { unzipPackage } from '../zip'
import type { ImportedPackage, PackageFiles } from '../schema'
import type { AnyDefinition } from '../../types'
import type { ArtifactSourceRef } from '@theorem/runtime'

/** Where the runner writes, and how it reaches the author's module. */
export interface RunnerIo {
  out: (text: string) => void
  /** Loads the module named by `--definitions`; a test supplies its own. */
  load?: (specifier: string) => Promise<Record<string, unknown>>
}

const USAGE = `theorem.artifact-package/1 — the independent runner

  run.ts <dir|zip>              read a package and say what it is
  run.ts <dir|zip> --offline    also refuse it if it is not self-contained
  run.ts <dir|zip> --definitions <module>
                                open the scene with the author's own module
  run.ts <dir|zip> --json       the same, as JSON

A package is read, never executed, until --definitions names the code to run.
Nothing here reaches Theorem: no chat, no session, no credentials, no provider.
`

/** The scene a `--definitions` module declares, in the form the runner expects. */
export interface SceneModule {
  definitions: ReadonlyArray<AnyDefinition>
  source?: ArtifactSourceRef
  register?: (
    construction: Parameters<
      NonNullable<Parameters<typeof openPackage>[1]['register']>
    >[0],
  ) => void
}

/** What the runner found, for `--json` and for a reader of the text. */
function summaryOf(pkg: ImportedPackage) {
  const { manifest, state, runs, definitions } = pkg
  return {
    schema: manifest.schema,
    artifact: manifest.artifact,
    exported: manifest.provenance,
    source: {
      ref: manifest.source.ref,
      included: manifest.source.included,
      modules: manifest.source.modules,
    },
    revision: state.construction.revision,
    objects: state.construction.objects.map((object) => ({
      id: object.id,
      definition: object.definition,
      revision: object.revision,
      slot: object.slot,
    })),
    relationships: {
      containment: state.relationships.containment.length,
      constraints: state.relationships.constraints.length,
      connections: state.relationships.connections.length,
    },
    recovery: state.recovery,
    definitions: definitions.definitions.map((definition) => ({
      id: definition.id,
      version: definition.version,
      codec: definition.state.codec,
      module: definition.module,
    })),
    operations: definitions.operations.map((operation) => ({
      name: operation.name,
      effect: operation.effect,
      target: operation.target,
    })),
    runs: runs.map((run) => ({
      id: run.run.id,
      engine: run.run.engine.kind,
      capabilities: run.run.engine.capabilities,
      observations: run.observations.length,
    })),
    assets: manifest.assets.map((asset) => ({
      id: asset.id,
      included: asset.included,
    })),
    dependencies: manifest.dependencies,
    licenses: manifest.licenses,
    offline: pkg.portability.offline,
    missing: pkg.missing.map((need) => need.id),
    reasons: pkg.portability.reasons,
  }
}

const say = (io: RunnerIo, text: string) => io.out(`${text}\n`)

/**
 * The runner's one entry. It reads (or refuses), reports, and — when it is given
 * a module — opens the scene and reports what it holds. It never writes a
 * package, never contacts a service and never runs code a package carries.
 */
export async function main(
  argv: ReadonlyArray<string>,
  io: RunnerIo,
): Promise<number> {
  if (argv.includes('--help') || argv.length === 0) {
    io.out(USAGE)
    return argv.length === 0 ? 2 : 0
  }
  const path = argv.find((argument) => !argument.startsWith('--'))
  if (!path) {
    io.out(USAGE)
    return 2
  }
  const offline = argv.includes('--offline')
  const asJson = argv.includes('--json')
  const moduleAt = argv.indexOf('--definitions')
  const modulePath = moduleAt === -1 ? undefined : argv[moduleAt + 1]
  if (moduleAt !== -1 && modulePath === undefined) {
    io.out(USAGE)
    return 2
  }

  let files: PackageFiles
  try {
    files = path.endsWith('.zip')
      ? unzipPackage(new Uint8Array(await readFile(path)))
      : await readDirectory(path)
  } catch (error) {
    say(
      io,
      `refused: ${error instanceof Error ? error.message : String(error)}`,
    )
    return 1
  }

  const read = await importPackage(files)
  if (read.status === 'refused') {
    // A version this reader does not know is still one it can name.
    const identity = identifyPackage(files)
    say(
      io,
      `refused: ${read.reason.code}: ${read.reason.message}` +
        (identity && !identity.supported
          ? `\n  this package is ${identity.schema}; this reader knows theorem.artifact-package/1.`
          : ''),
    )
    return 1
  }
  const pkg = read.package
  const summary = summaryOf(pkg)

  if (asJson) say(io, JSON.stringify(summary, null, 2))
  else {
    say(
      io,
      `${pkg.manifest.schema}  ${pkg.manifest.artifact.id}  "${pkg.manifest.artifact.title}"`,
    )
    say(
      io,
      `  exported    ${pkg.manifest.provenance.exporter} ${pkg.manifest.provenance.exporterVersion} at ${pkg.manifest.provenance.exported}`,
    )
    say(
      io,
      `  source      ${pkg.manifest.source.ref.kind} ${pkg.manifest.source.included}, ${pkg.manifest.source.modules.length} module(s)`,
    )
    say(
      io,
      `  state       revision ${pkg.state.construction.revision}, ${pkg.state.construction.objects.length} object(s), recovery ${pkg.state.recovery.join(', ')}`,
    )
    for (const object of pkg.state.construction.objects)
      say(
        io,
        `              ${object.id}  ${object.definition.id}@${object.definition.version}  revision ${object.revision}`,
      )
    say(
      io,
      `  definitions ${pkg.definitions.definitions.map((definition) => `${definition.id}@${definition.version} (${definition.state.codec.name}@${definition.state.codec.version})`).join(', ') || 'none'}`,
    )
    say(
      io,
      `  operations  ${pkg.definitions.operations.map((operation) => `${operation.name} (${operation.effect})`).join(', ') || 'none'}`,
    )
    say(
      io,
      `  runs        ${pkg.runs.map((run) => `${run.run.id} on ${run.run.engine.kind} (${run.observations.length} observation(s))`).join(', ') || 'none'}`,
    )
    say(
      io,
      `  assets      ${pkg.manifest.assets.map((asset) => `${asset.id}${asset.included ? '' : ' (external)'}`).join(', ') || 'none'}`,
    )
    say(
      io,
      `  needs       ${pkg.manifest.dependencies.environment.map((need) => `${need.id} (${need.effect})`).join(', ') || 'nothing'}`,
    )
    say(io, `  offline     ${pkg.portability.offline ? 'yes' : 'no'}`)
    for (const reason of pkg.portability.reasons)
      say(io, `              ${reason.code}: ${reason.what} (${reason.effect})`)
  }

  if (offline && !pkg.portability.offline) {
    if (!asJson)
      say(
        io,
        'not self-contained: this package needs the material named above.',
      )
    return 3
  }

  if (modulePath) {
    const load =
      io.load ??
      (async (specifier: string) =>
        (await import(pathToFileURL(resolve(specifier)).href)) as Record<
          string,
          unknown
        >)
    let loaded: Record<string, unknown>
    try {
      loaded = await load(modulePath)
    } catch (error) {
      say(
        io,
        `refused: ${modulePath} could not be loaded: ${error instanceof Error ? error.message : String(error)}`,
      )
      return 1
    }
    const scene = (loaded.default ?? loaded) as Partial<SceneModule>
    if (!Array.isArray(scene.definitions)) {
      say(io, `refused: ${modulePath} does not export definitions.`)
      return 1
    }
    const opened = await openPackage(pkg, {
      definitions: scene.definitions,
      source: scene.source ?? pkg.manifest.source.ref,
      ...(scene.register && { register: scene.register }),
    })
    if (opened.status === 'refused') {
      say(io, `refused: ${opened.reason.code}: ${opened.reason.message}`)
      return 1
    }
    if (!asJson) {
      say(io, 'opened:')
      for (const object of opened.construction.objects())
        say(
          io,
          `  ${object.id}  ${object.definition.id}@${object.definition.version}  revision ${object.revision}  ${JSON.stringify(object.state)}`,
        )
      for (const migration of opened.migrations)
        say(
          io,
          `  migrated ${migration.object} from codec version ${migration.from} to ${migration.to}`,
        )
    }
  }
  return 0
}

if (import.meta.main)
  process.exit(
    await main(process.argv.slice(2), {
      out: (text) => process.stdout.write(text),
    }),
  )
