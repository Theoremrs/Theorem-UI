// SOURCING: bun:test over the independent runner (AC-17/18): a package is opened
// from a directory with no app, no chat, no session and no model provider, and a
// package that needs a service says so while still being inspectable.
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MASS_DEFINITION, massMove } from '@/lib/blocks/sdk/mass'
import type { Construction } from '@/lib/blocks/sdk/construction'
import { exportPackage } from '../write'
import { writeDirectory } from '../directory'
import { main } from './run'
import type { RunnerIo } from './run'
import type { PackageAsset } from '../schema'
import {
  referenceExport,
  REFERENCE_SOURCE,
} from '../../../../../../test/blocks/package-fixture'

/** The author's module: its definitions, and the operations they offer. */
const SCENE = {
  definitions: [MASS_DEFINITION],
  source: REFERENCE_SOURCE,
  register: (construction: Construction) => {
    construction.define(massMove)
  },
}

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

describe('continuing the opened scene (TR-18)', () => {
  test('draws it, from the model, with no browser', async () => {
    const path = await packageAt(await exportPackage(await referenceExport()))
    const drawn = new Map<string, string>()
    const { code, printed } = await run(
      [path, '--definitions', './scene.ts', '--draw', 'scene.svg'],
      {
        load: async () => SCENE,
        write: async (at, bytes) => {
          drawn.set(at, new TextDecoder().decode(bytes))
        },
      },
    )
    expect(code).toBe(0)
    expect(printed).toContain('drew        scene.svg')
    const svg = drawn.get('scene.svg') ?? ''
    // The object is where the package's state puts it, and says so.
    expect(svg.startsWith('<svg')).toBe(true)
    expect(svg).toContain('data-object="mass/a"')
    expect(svg).toContain('A mass you can move')
    expect(svg).toContain('revision 1')
  })

  test('a drawing whose module declares shapes uses them, and lists what it cannot place', async () => {
    const path = await packageAt(await exportPackage(await referenceExport()))
    const drawn = new Map<string, string>()
    await run([path, '--definitions', './scene.ts', '--draw', 'scene.html'], {
      load: async () => ({
        ...SCENE,
        drawing: {
          view: 8,
          shapes: {
            [MASS_DEFINITION.id]: {
              at: (state: unknown) => (state as { position: { x: number; y: number } }).position,
              radius: 0.2,
              make: () => '#00ff00',
            },
          },
        },
      }),
      write: async (at, bytes) => {
        drawn.set(at, new TextDecoder().decode(bytes))
      },
    })
    const page = drawn.get('scene.html') ?? ''
    // A page when the name says page; the shape's own colour and reach inside.
    expect(page.startsWith('<!doctype html>')).toBe(true)
    expect(page).toContain('fill="#00ff00"')
    expect(page).toContain('1 object(s), revision 1')
  })

  test('edits it through the one validated path, and refuses what the model refuses', async () => {
    const path = await packageAt(await exportPackage(await referenceExport()))
    const load = async () => SCENE
    const moved = await run(
      [
        path,
        '--definitions',
        './scene.ts',
        '--act',
        'mass.move',
        'mass/a',
        '{"x":3,"y":-1}',
      ],
      { load },
    )
    expect(moved.code).toBe(0)
    expect(moved.printed).toContain('acted       mass.move on mass/a')

    // The same operation, outside what the landscape accepts: refused, and the
    // run says which operation and why rather than exiting 0.
    const refused = await run(
      [
        path,
        '--definitions',
        './scene.ts',
        '--act',
        'mass.move',
        'mass/a',
        '{"x":40,"y":0}',
      ],
      { load },
    )
    expect(refused.code).toBe(1)
    expect(refused.printed).toContain('out-of-range')

    // An operation the definition does not declare is not a way in either.
    const unknown = await run(
      [path, '--definitions', './scene.ts', '--act', 'mass.teleport', 'mass/a', '{}'],
      { load },
    )
    expect(unknown.code).toBe(1)
  })

  test('re-exports the edited scene, and the export opens as itself', async () => {
    const path = await packageAt(await exportPackage(await referenceExport()))
    const load = async () => SCENE
    const root = await mkdtemp(join(tmpdir(), 'theorem-runner-out-'))
    roots.push(root)
    const out = join(root, 'continued')
    const edited = await run(
      [
        path,
        '--definitions',
        './scene.ts',
        '--act',
        'mass.move',
        'mass/a',
        '{"x":-2,"y":3}',
        '--export',
        out,
      ],
      { load },
    )
    expect(edited.code).toBe(0)
    expect(edited.printed).toContain('exported    ')

    // The export is a package: it reads, it opens, and it shows the edit — with
    // one more observation of the construction log than the original had.
    const again = await run([out])
    expect(again.code).toBe(0)
    expect(again.printed).toContain('offline     yes')
    const reopened = await run([out, '--definitions', './scene.ts'], { load })
    expect(reopened.printed).toContain('"x":-2,"y":3')
    expect(reopened.printed).toContain('(3 observation(s))')
  })

  test('a package that needs a service says so, and can still be drawn and edited', async () => {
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
    const drawn = new Map<string, string>()
    const { code } = await run(
      [
        path,
        '--definitions',
        './scene.ts',
        '--draw',
        'scene.svg',
        '--act',
        'mass.move',
        'mass/a',
        '{"x":1,"y":-2}',
      ],
      {
        load: async () => SCENE,
        write: async (at, bytes) => {
          drawn.set(at, new TextDecoder().decode(bytes))
        },
      },
    )
    // The requirement is declared, and it is not in the way of the work.
    expect(code).toBe(0)
    expect(drawn.get('scene.svg')).toContain('data-object="mass/a"')
  })
})

