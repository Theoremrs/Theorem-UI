// Writes the offline reference package the continuation e2e continues: the
// gradient-descent reference construction as a `theorem.artifact-package/1`
// directory, exported by the same writer the app uses. Run with Bun (it imports
// TypeScript); the e2e script is what calls it.
//
//   bun scripts/e2e/immersive-reference-package.ts <dir> [--remote]
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { exportPackage } from '../../src/lib/blocks/sdk/package/write'
import { writeDirectory } from '../../src/lib/blocks/sdk/package/directory'
import { constructionRun, snapshotOf } from '../../src/lib/blocks/sdk/durable'
import { canonicalJson, digestBytes } from '../../src/lib/blocks/artifact-runtime'
import { startDescent } from '../../src/stories/fixtures/reference/descent-scene'
import type { PackageRun } from '../../src/lib/blocks/sdk/package/schema'

const [target, ...flags] = process.argv.slice(2)
if (!target) {
  console.error('usage: immersive-reference-package.ts <dir> [--remote]')
  process.exit(2)
}
const remote = flags.includes('--remote')

const scene = startDescent()
const artifact = { id: 'reference-gradient-descent', title: 'Why gradient descent zig-zags' }
const run = constructionRun({ artifact: artifact.id })
const snapshot = snapshotOf(scene.construction, artifact.id)
const state = canonicalJson(snapshot)
const observation = {
  ref: {
    schema: 'theorem.artifact-runtime/1' as const,
    runId: run.id,
    index: '0',
    domain: 'x-construction' as const,
    time: snapshot.revision,
    stateDigest: await digestBytes(new TextEncoder().encode(state)),
  },
  state,
}
const runs: Array<PackageRun> = [{ run, observations: [observation] }]

const files = await exportPackage({
  artifact,
  source: {
    kind: 'document',
    documentId: 'reference-gradient-descent',
    position: '1',
    contentDigest: 'sha256:reference-gradient-descent',
  },
  sourceIncluded: 'bytes',
  modules: [
    {
      path: 'source/descent-scene.ts',
      // The module the runner is pointed at, carried so a person can read it.
      text: await Bun.file(
        join(import.meta.dir, '../../src/stories/fixtures/reference/descent-package.ts'),
      ).text(),
      provides: ['theorem.example/descent-point'],
    },
  ],
  construction: scene.construction,
  definitions: [scene.construction.definition('theorem.example/descent-point')!],
  entry: { module: 'source/descent-scene.ts' },
  runs,
  // A package that depends on a service says so, and says what still works.
  assets: remote
    ? [
        {
          asset: {
            id: 'texture/landscape',
            kind: 'image',
            digest: `sha256:${'c'.repeat(64)}` as const,
            included: false,
            locator: 'https://example.test/landscape.png',
            portability: 'requires-network',
          },
        },
      ]
    : [],
  dependencies: {
    runtimes: { '@theorem/sdk': '1', '@theorem/runtime': '1' },
    engines: [{ kind: 'theorem.construction-log', version: '1' }],
    environment: [{ id: 'bun', why: 'Runs the reference scene and its checks.', effect: 'inspection-only' }],
  },
  continuation:
    '# Continuing this artifact\n\n' +
    '1. Open it with the runner: `run.ts <dir> --definitions src/stories/fixtures/reference/descent-package.ts`.\n' +
    '2. Draw it with `--draw scene.svg`; nothing of the app is needed.\n' +
    '3. Edit it with `--act descent.place descent/point \'{"x":0.4,"y":-0.2}\'`.\n' +
    '4. Write it back out with `--export continued/`.\n',
  provenance: { exporter: 'theorem-ui', exporterVersion: '0', exported: '2026-12-01T00:00:00.000Z' },
  licenses: [{ id: 'MIT', spdx: 'MIT' }],
})

await mkdir(target, { recursive: true })
await writeDirectory(files, target)
console.log(target)
