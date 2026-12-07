#!/usr/bin/env bun
// SOURCING: `node:fs/promises`, `node:path`, `node:url` (a host's filesystem),
// and this package's own reader and writer — nothing of Theorem's app, its chat,
// its session, its credentials or its model provider. This is the independent
// continuation runner (SPEC 10.3, TR-18, AC-17/18): it opens a reference package
// OUTSIDE the signed-in app, says what the package is and what it can do alone,
// and — only when it is told which module to use — runs the author's own code to
// open the scene, draw it, edit it through the SDK's one validated path, and
// write the edited scene back out as a package.
//
//   bun .../run.ts <dir|zip>                          inspect
//   bun .../run.ts <dir|zip> --offline                refuse a package that needs anything
//   bun .../run.ts <dir|zip> --definitions ./scene.ts open the scene with the author's module
//   bun .../run.ts <dir|zip> --json                   the same, as JSON
//   bun .../run.ts <dir|zip> --definitions m --draw out.svg
//                                                     draw the opened scene (SVG, or a page)
//   bun .../run.ts <dir|zip> --definitions m --act mass.move mass/a '{"x":3,"y":1}'
//                                                     edit it through `Construction.dispatch`
//   bun .../run.ts <dir|zip> --definitions m --act ... --export ./continued
//                                                     write the edited package back out
//
// Exit codes: 0 read (or opened, drawn, edited, exported), 1 refused, 2 usage, 3
// not self-contained when `--offline` was asked for.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ARTIFACT_RUNTIME_SCHEMA, canonicalJson, digestBytes } from '@theorem/runtime'
import { readDirectory } from '../directory'
import { writeDirectory } from '../directory'
import { importPackage } from '../read'
import { openPackage } from '../open'
import { identifyPackage } from '../migrate'
import { exportPackage } from '../write'
import { zipPackage, unzipPackage } from '../zip'
import { constructionRun, snapshotOf } from '../../durable'
import { drawScene, pageOf } from './draw'
import type { SceneDrawing } from './draw'
import type { Construction } from '../../construction'
import type {
  ImportedPackage,
  PackageFiles,
  PackageObservation,
  PackageRun,
} from '../schema'
import type { AnyDefinition } from '../../types'
import type { ArtifactSourceRef } from '@theorem/runtime'

/** Where the runner writes, and how it reaches the author's module. */
export interface RunnerIo {
  out: (text: string) => void
  /** Loads the module named by `--definitions`; a test supplies its own. */
  load?: (specifier: string) => Promise<Record<string, unknown>>
  /** Writes a file the runner was asked to produce; a test supplies its own. */
  write?: (path: string, bytes: Uint8Array) => Promise<void>
}

const USAGE = `theorem.artifact-package/1 — the independent runner

  run.ts <dir|zip>              read a package and say what it is
  run.ts <dir|zip> --offline    also refuse it if it is not self-contained
  run.ts <dir|zip> --definitions <module>
                                open the scene with the author's own module
  run.ts <dir|zip> --json       the same, as JSON

With --definitions, the scene can be continued:

  --draw <file.svg|.html>       draw the opened scene (SVG, or a page showing it)
  --act <operation> <id> <json> edit it through Construction.dispatch; repeatable
  --export <dir|zip>            write the edited scene back out as a package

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
  /** How the scene is drawn where there is no browser (TR-18). */
  drawing?: SceneDrawing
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
  // A flag that names the file it writes takes the next argument.
  const after = (flag: string): string | undefined => {
    const at = argv.indexOf(flag)
    if (at === -1) return undefined
    const value = argv[at + 1]
    return value !== undefined && !value.startsWith('--') ? value : undefined
  }
  const drawAt = after('--draw')
  const exportAt = after('--export')
  // `--act <operation> <id> <json>`, in order, as many as the caller names.
  const acts: Array<{ operation: string; id: string; args: unknown }> = []
  for (let at = 0; at < argv.length; at++) {
    if (argv[at] !== '--act') continue
    const [operation, id, json] = [argv[at + 1], argv[at + 2], argv[at + 3]]
    if (!operation || !id || json === undefined) {
      io.out(USAGE)
      return 2
    }
    try {
      acts.push({ operation, id, args: JSON.parse(json) })
    } catch {
      say(io, `refused: ${json} is not JSON, so it is not an argument set.`)
      return 2
    }
  }
  const continuing = drawAt !== undefined || exportAt !== undefined || acts.length > 0
  if (continuing && modulePath === undefined) {
    say(
      io,
      'refused: --draw, --act and --export open the scene, so they need --definitions naming the module that declares it.',
    )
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

    // The picture, from the model: what a machine with no browser can see.
    if (drawAt !== undefined) {
      const drawing: SceneDrawing = scene.drawing ?? { view: 12 }
      const title = scene.drawing?.title ?? pkg.manifest.artifact.title
      const svg = drawScene(opened.construction, drawing, title)
      const page = drawAt.endsWith('.html') ? pageOf(svg, title) : svg
      try {
        await write(io, drawAt, new TextEncoder().encode(page))
      } catch (error) {
        say(
          io,
          `refused: ${drawAt} could not be written: ${error instanceof Error ? error.message : String(error)}`,
        )
        return 1
      }
      if (!asJson)
        say(
          io,
          `drew        ${drawAt} (${opened.construction.objects().length} object(s), revision ${opened.construction.revision})`,
        )
    }

    // The edit, through the one validated path: the same `dispatch` a pointer,
    // a key and an agent reach. A refused act stops the run rather than
    // reporting success over a scene that did not move.
    for (const act of acts) {
      const instance = opened.construction.object(act.id)
      if (!instance) {
        say(io, `refused: there is no object ${act.id} to act on.`)
        return 1
      }
      const receipt = await opened.construction.dispatch(act.operation, {
        target: { id: instance.id, definition: instance.definition },
        args: act.args,
        entry: 'precision',
      })
      if (receipt.outcome !== 'accepted') {
        say(
          io,
          `refused: ${act.operation} on ${act.id} was ${receipt.outcome}: ${receipt.refusal?.code ?? ''} ${receipt.refusal?.message ?? ''}`.trim(),
        )
        return 1
      }
      if (!asJson)
        say(
          io,
          `acted       ${act.operation} on ${act.id} at revision ${receipt.revision}`,
        )
    }

    // The edited scene, written back out as a package of its own.
    if (exportAt !== undefined) {
      let written: { at: string; observations: number }
      try {
        written = await reExport({
          pkg,
          construction: opened.construction,
          definitions: scene.definitions,
          at: exportAt,
        })
      } catch (error) {
        say(
          io,
          `refused: ${exportAt} could not be written: ${error instanceof Error ? error.message : String(error)}`,
        )
        return 1
      }
      if (!asJson)
        say(
          io,
          `exported    ${written.at} (revision ${opened.construction.revision}, ${written.observations} observation(s))`,
        )
    }
  }
  return 0
}

/** Writes a file the runner produced, through the caller's writer when it has one. */
async function write(
  io: RunnerIo,
  path: string,
  bytes: Uint8Array,
): Promise<void> {
  if (io.write) return io.write(path, bytes)
  await mkdir(dirname(resolve(path)), { recursive: true })
  await writeFile(path, bytes)
}

/**
 * The opened scene as a package of its own: the same records the package came
 * with — its artifact, its source, its assets, its guide — and the scene as it
 * stands now, with one more observation of the construction log when an act
 * changed it. Nothing is invented: what this writes is what the reader read.
 */
async function reExport(given: {
  pkg: ImportedPackage
  construction: Construction
  definitions: ReadonlyArray<AnyDefinition>
  at: string
}): Promise<{ at: string; observations: number }> {
  const { pkg, construction, definitions, at } = given
  const decoder = new TextDecoder()
  const modules = pkg.manifest.source.modules.map((path) => ({
    path,
    text: decoder.decode(pkg.files.get(path) ?? new Uint8Array()),
    provides: pkg.definitions.definitions
      .filter((definition) => definition.module === path)
      .map((definition) => definition.id),
  }))
  const runs = await withObservation(pkg.runs, construction, pkg.manifest.artifact.id)
  const files = await exportPackage({
    artifact: pkg.manifest.artifact,
    source: pkg.manifest.source.ref,
    sourceIncluded: pkg.manifest.source.included,
    ...(modules.length > 0 && { modules }),
    construction,
    definitions,
    entry: pkg.manifest.entry,
    runs,
    assets: pkg.assets.map(({ asset, bytes }) => ({
      asset,
      ...(bytes && { bytes }),
    })),
    dependencies: pkg.manifest.dependencies,
    continuation: pkg.continuation,
    fixtures: pkg.fixtures.map(({ fixture, bytes }) => ({
      ...fixture,
      text: decoder.decode(bytes),
    })),
    licenses: pkg.manifest.licenses,
    provenance: {
      ...pkg.manifest.provenance,
      exporter: 'theorem.artifact-package/runner',
      exporterVersion: '1',
    },
    ...(pkg.extensions.size > 0 && { extensions: { files: pkg.extensions } }),
  })
  const observations = runs.reduce(
    (count, run) => count + run.observations.length,
    0,
  )
  if (at.endsWith('.zip')) {
    await write({ out: () => {} }, at, zipPackage(files))
    return { at, observations }
  }
  await writeDirectory(files, at)
  return { at, observations }
}

/**
 * The package's runs, with the scene as it now stands appended to the
 * construction log when it moved: an edit is a new observation, never a rewrite
 * of the history the package already carried.
 */
async function withObservation(
  runs: ReadonlyArray<PackageRun>,
  construction: Construction,
  artifact: string,
): Promise<Array<PackageRun>> {
  const log = constructionRun({ artifact })
  const kept = runs.map((run) => ({
    run: run.run,
    observations: [...run.observations],
  }))
  const existing = kept.find((run) => run.run.id === log.id)
  const snapshot = snapshotOf(construction, artifact)
  const state = canonicalJson(snapshot)
  const digest = await digestBytes(new TextEncoder().encode(state))
  // One observation per edit boundary: a scene whose canonical state is the one
  // already recorded adds nothing, and a scene that moved adds one.
  if (existing?.observations.at(-1)?.ref.stateDigest === digest) return kept
  const observation: PackageObservation = {
    ref: {
      schema: ARTIFACT_RUNTIME_SCHEMA,
      runId: log.id,
      index: String(existing?.observations.length ?? 0),
      domain: 'x-construction' as const,
      time: snapshot.revision,
      stateDigest: digest,
    },
    state,
  }
  if (existing) existing.observations.push(observation)
  else kept.push({ run: log, observations: [observation] })
  return kept
}

if (import.meta.main)
  process.exit(
    await main(process.argv.slice(2), {
      out: (text) => process.stdout.write(text),
    }),
  )
