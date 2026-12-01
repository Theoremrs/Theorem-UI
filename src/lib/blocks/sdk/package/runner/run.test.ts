// SOURCING: bun:test over the independent runner (AC-17/18): a package is opened
// from a directory with no app, no chat, no session and no model provider, and a
// package that needs a service says so while still being inspectable.
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MASS_DEFINITION } from '@/lib/blocks/sdk/mass'
import { exportPackage } from '../write'
import { writeDirectory } from '../directory'
import { main } from './run'
import type { RunnerIo } from './run'
import type { PackageAsset } from '../schema'
import {
  referenceExport,
  REFERENCE_SOURCE,
} from '../../../../../../test/blocks/package-fixture'

/** What the runner said, and what it exited with. */
async function run(argv: Array<string>, io: Partial<RunnerIo> = {}) {
  let printed = ''
  const code = await main(argv, {
    out: (text) => {
      printed += text
    },
    ...io,
  })
  return { code, printed }
}

const roots: Array<string> = []
async function packageAt(
  files: Awaited<ReturnType<typeof exportPackage>>,
): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'theorem-runner-'))
  roots.push(root)
  const target = join(root, 'package')
  await writeDirectory(files, target)
  return target
}
afterAll(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true })
})

describe('the independent runner', () => {
  test('opens the reference package from a directory, with nothing of the app', async () => {
    const path = await packageAt(await exportPackage(await referenceExport()))
    const { code, printed } = await run([path])
    expect(code).toBe(0)
    expect(printed).toContain('theorem.artifact-package/1  immersive-mass')
    expect(printed).toContain('mass/a  theorem.example/mass@1  revision 1')
    expect(printed).toContain('offline     yes')
    expect(printed).toContain('construction:immersive-mass')
  })

  test('says what a package needs, and still inspects it', async () => {
    const external: PackageAsset = {
      id: 'texture/albedo',
      kind: 'image',
      digest: `sha256:${'b'.repeat(64)}` as const,
      included: false,
      locator: 'https://example.test/albedo.png',
      portability: 'requires-network',
    }
    const path = await packageAt(
      await exportPackage({
        ...(await referenceExport()),
        assets: [{ asset: external }],
      }),
    )
    const inspect = await run([path])
    expect(inspect.code).toBe(0)
    expect(inspect.printed).toContain('offline     no')
    expect(inspect.printed).toContain('external-asset: texture/albedo')

    // --offline is the promise a network-disabled machine needs: it fails here.
    const offline = await run([path, '--offline'])
    expect(offline.code).toBe(3)
    expect(offline.printed).toContain('not self-contained')
  })

  test('opens the scene when the author names the module to use', async () => {
    const path = await packageAt(await exportPackage(await referenceExport()))
    const { code, printed } = await run([path, '--definitions', './scene.ts'], {
      load: async () => ({
        definitions: [MASS_DEFINITION],
        source: REFERENCE_SOURCE,
      }),
    })
    expect(code).toBe(0)
    expect(printed).toContain('opened:')
    expect(printed).toContain('"position":{"x":1,"y":2}')
  })

  test('refuses a package it cannot read, and a version it does not know', async () => {
    const root = await mkdtemp(join(tmpdir(), 'theorem-runner-'))
    roots.push(root)
    await writeFile(
      join(root, 'theorem-package.json'),
      '{"schema":"theorem.artifact-package/9","artifact":{"id":"future","title":"From later"}}',
    )
    const { code, printed } = await run([root])
    expect(code).toBe(1)
    expect(printed).toContain('theorem.artifact-package/9')
  })

  test('answers usage without a package, and reads a ZIP as one', async () => {
    const noArguments = await run([])
    expect(noArguments.code).toBe(2)
    expect(noArguments.printed).toContain('independent runner')

    const { zipPackage } = await import('../zip')
    const root = await mkdtemp(join(tmpdir(), 'theorem-runner-'))
    roots.push(root)
    const archive = join(root, 'package.zip')
    await writeFile(
      archive,
      zipPackage(await exportPackage(await referenceExport())),
    )
    const zipped = await run([archive])
    expect(zipped.code).toBe(0)
    expect(zipped.printed).toContain('immersive-mass')
  })
})
