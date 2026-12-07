// SOURCING: bun:test over TR-18's import half: a package is validated — envelope,
// paths, size, checksums, schema, cross-references, dependencies — BEFORE any
// authored code runs, so a malformed, hostile or merely wrong package is refused
// with a reason and cannot reach the workspace it was imported into.
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MASS_DEFINITION } from '@/lib/blocks/sdk/mass'
import { exportPackage, reintegrity } from './write'
import { importPackage } from './read'
import { openPackage } from './open'
import { identifyPackage } from './migrate'
import type { PackageMigration } from './migrate'
import { decodeText, encodeText, jsonBytes } from './files'
import { readDirectory, writeDirectory } from './directory'
import { PACKAGE_MANIFEST, PACKAGE_SCHEMA } from './schema'
import type { PackageFiles } from './schema'
import {
  referenceExport,
  REFERENCE_SOURCE,
} from '../../../../../test/blocks/package-fixture'

/** The reference package's files, as they were exported. */
async function reference(): Promise<PackageFiles> {
  return exportPackage(await referenceExport())
}

/** One file replaced. */
const replacing = (files: PackageFiles, path: string, bytes: Uint8Array) =>
  new Map([...files, [path, bytes]])

/** The manifest with one field changed, integrity and all. */
async function editingManifest(
  files: PackageFiles,
  edit: (manifest: Record<string, unknown>) => void,
): Promise<PackageFiles> {
  const manifest = JSON.parse(
    decodeText(files.get(PACKAGE_MANIFEST)!),
  ) as Record<string, unknown>
  edit(manifest)
  return reintegrity(replacing(files, PACKAGE_MANIFEST, jsonBytes(manifest)))
}

const codeOf = async (files: PackageFiles, options = {}) => {
  const read = await importPackage(files, options)
  return read.status === 'refused' ? read.reason.code : 'imported'
}

const roots: Array<string> = []
async function scratch(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'theorem-package-'))
  roots.push(root)
  return root
}
afterAll(async () => {
  const { rm } = await import('node:fs/promises')
  for (const root of roots) await rm(root, { recursive: true, force: true })
})

describe('importing a package', () => {
  test('reads one that was written here, so every refusal below is a real one', async () => {
    expect(await codeOf(await reference())).toBe('imported')
  })

  test('refuses a path that leaves the package, and writes nothing anywhere', async () => {
    const files = replacing(await reference(), '../escape.txt', encodeText('x'))
    expect(await codeOf(files)).toBe('path-refused')

    // The same rule at the boundary where a package meets a disk: the file
    // outside the target is still exactly what it was.
    const root = await scratch()
    const outside = join(root, 'sentinel.txt')
    await writeFile(outside, 'untouched')
    const target = join(root, 'package')
    await expect(
      writeDirectory(
        new Map([...files, ['state/../../escape.txt', encodeText('x')]]),
        target,
      ),
    ).rejects.toThrow()
    expect(await readFile(outside, 'utf8')).toBe('untouched')
  })

  test('refuses a package bigger than a package may be', async () => {
    const files = await reference()
    expect(await codeOf(files, { limits: { fileBytes: 100 } })).toBe(
      'package-limit',
    )
    expect(await codeOf(files, { limits: { files: 2 } })).toBe('package-limit')
  })

  test('refuses bytes that are not the ones the manifest names', async () => {
    const files = await reference()
    // Same length, one byte different: only the digest can tell them apart.
    const original = files.get('source/mass.ts')!
    const tampered = new Uint8Array(original)
    tampered[0] = tampered[0] === 0x2f ? 0x21 : 0x2f
    expect(tampered.byteLength).toBe(original.byteLength)
    expect(await codeOf(replacing(files, 'source/mass.ts', tampered))).toBe(
      'digest-mismatch',
    )
  })

  test('refuses a file it does not declare, and a file it declares that is not there', async () => {
    const extra = replacing(
      await reference(),
      'source/extra.ts',
      encodeText('// nobody declared me'),
    )
    expect(await codeOf(extra)).toBe('file-unlisted')

    const missing = new Map(
      [...(await reference())].filter(([path]) => path !== 'source/mass.ts'),
    )
    expect(await codeOf(missing)).toBe('file-absent')
  })

  test('refuses a file that is not a part of a package at all', async () => {
    const files = await reintegrity(
      replacing(await reference(), 'notes.txt', encodeText('hello')),
    )
    expect(await codeOf(files)).toBe('unknown-file')
  })

  test('refuses a moment that is not the state its digest names', async () => {
    const files = await reference()
    const runs = JSON.parse(decodeText(files.get('runs.json')!)) as {
      runs: Array<{ observations: Array<{ state?: string }> }>
    }
    runs.runs[0]!.observations[1]!.state = '{"objects":[]}'
    const tampered = await reintegrity(
      replacing(files, 'runs.json', jsonBytes(runs)),
    )
    expect(await codeOf(tampered)).toBe('observation-mismatch')
  })

  test('refuses a package that carries something shaped like a credential', async () => {
    // Written past the writer (the manifest is not covered by its own integrity
    // list), so this is the reader's own guard and not the writer's.
    const files = await reference()
    const manifest = JSON.parse(
      decodeText(files.get(PACKAGE_MANIFEST)!),
    ) as Record<string, unknown>
    const withCredential = replacing(
      files,
      PACKAGE_MANIFEST,
      jsonBytes({
        ...manifest,
        'x-theorem-lab': { apiKey: 'sk-not-a-real-key' },
      }),
    )
    expect(await codeOf(withCredential)).toBe('credential-shaped-key')

    // And nothing this layer writes carries one in the first place.
    await expect(
      editingManifest(files, (held) => {
        held['x-theorem-lab'] = { apiKey: 'sk-not-a-real-key' }
      }),
    ).rejects.toThrow()
  })

  test('refuses a manifest that is not a package, naming what is missing', async () => {
    const files = replacing(
      await reference(),
      PACKAGE_MANIFEST,
      encodeText('{"schema":"theorem.artifact-package/1"}'),
    )
    const read = await importPackage(files)
    expect(read.status).toBe('refused')
    if (read.status !== 'refused') return
    expect(read.reason.code).toBe('record-invalid')
    expect(read.reason.message).toContain('theorem-package.json.artifact')
  })

  test('refuses a version it does not know, and can still say what it is', async () => {
    const files = await editingManifest(await reference(), (manifest) => {
      manifest.schema = 'theorem.artifact-package/2'
    })
    expect(await codeOf(files)).toBe('version-unsupported')
    expect(identifyPackage(files)).toEqual({
      schema: 'theorem.artifact-package/2',
      version: '2',
      supported: false,
      artifact: { id: 'immersive-mass', title: 'A mass you can move' },
    })
    // Identifiable means it can still be carried: refusing to read a package
    // never changes its bytes, so a newer one is copied to a newer reader whole.
    const before = [...files].map(([path, bytes]) => [path, decodeText(bytes)])
    await importPackage(files)
    expect(
      [...files].map(([path, bytes]) => [path, decodeText(bytes)]),
    ).toEqual(before)
  })

  test('migrates an older package through a declared step', async () => {
    const older = await editingManifest(await reference(), (manifest) => {
      manifest.schema = 'theorem.artifact-package/0'
    })
    const step: PackageMigration = {
      from: '0',
      to: '1',
      migrate: async (files) => {
        const manifest = JSON.parse(
          decodeText(files.get(PACKAGE_MANIFEST)!),
        ) as Record<string, unknown>
        return reintegrity(
          replacing(
            files,
            PACKAGE_MANIFEST,
            jsonBytes({ ...manifest, schema: PACKAGE_SCHEMA }),
          ),
        )
      },
    }
    expect(await codeOf(older, { migrations: [step] })).toBe('imported')
    expect(await codeOf(older)).toBe('version-unsupported')
  })

  test('a migration that fails leaves the package exactly as it was', async () => {
    const older = await editingManifest(await reference(), (manifest) => {
      manifest.schema = 'theorem.artifact-package/0'
    })
    const before = [...older].map(([path, bytes]) => [path, decodeText(bytes)])
    const broken: PackageMigration = {
      from: '0',
      to: '1',
      migrate: () => {
        throw new Error('this step cannot read the old shape')
      },
    }
    const read = await importPackage(older, { migrations: [broken] })
    expect(read).toMatchObject({
      status: 'refused',
      reason: { code: 'migration-failed' },
    })
    expect(
      [...older].map(([path, bytes]) => [path, decodeText(bytes)]),
    ).toEqual(before)
  })

  test('cannot claim a capability, an engine or a recovery mode it does not have', async () => {
    const overclaim = await editingManifest(await reference(), (manifest) => {
      manifest.capabilities = ['checkpoint']
    })
    expect(await codeOf(overclaim)).toBe('record-invalid')

    // The other direction: a run that claims more than the manifest says.
    const files = await reference()
    const runs = JSON.parse(decodeText(files.get('runs.json')!)) as {
      runs: Array<{ run: { engine: { capabilities: Array<string> } } }>
    }
    runs.runs[0]!.run.engine.capabilities = ['checkpoint']
    const overrun = await reintegrity(
      replacing(files, 'runs.json', jsonBytes(runs)),
    )
    expect(await codeOf(overrun)).toBe('record-invalid')

    const unpinned = await editingManifest(await reference(), (manifest) => {
      ;(manifest.dependencies as Record<string, unknown>).engines = []
    })
    expect(await codeOf(unpinned)).toBe('record-invalid')

    // A recovery mode is a claim too: a package with no runs cannot offer a log.
    const withoutRuns = await exportPackage({
      ...(await referenceExport()),
      runs: [],
    })
    const state = JSON.parse(
      decodeText(withoutRuns.get('state/construction.json')!),
    ) as {
      recovery: Array<string>
    }
    state.recovery = ['snapshot', 'construction-log']
    const declared = await reintegrity(
      replacing(withoutRuns, 'state/construction.json', jsonBytes(state)),
    )
    expect(await codeOf(declared)).toBe('record-invalid')
  })

  test('cannot name an object whose definition it does not hold', async () => {
    const files = await reference()
    const state = JSON.parse(
      decodeText(files.get('state/construction.json')!),
    ) as {
      construction: { objects: Array<{ definition: { id: string } }> }
    }
    state.construction.objects[0]!.definition.id = 'theorem.test/absent'
    const tampered = await reintegrity(
      replacing(files, 'state/construction.json', jsonBytes(state)),
    )
    expect(await codeOf(tampered)).toBe('unknown-definition')
  })

  test('checks a definition before it reads any state through a codec', async () => {
    const files = await reference()
    const read = await importPackage(files)
    if (read.status !== 'imported') throw new Error('refused')
    let called = 0
    const other = {
      ...MASS_DEFINITION,
      id: 'theorem.test/other',
      state: {
        ...MASS_DEFINITION.state,
        codec: {
          ...MASS_DEFINITION.state.codec,
          decode: (value: unknown) => {
            called += 1
            return value
          },
          encode: (value: unknown) => {
            called += 1
            return value
          },
        },
      },
    }
    const opened = await openPackage(read.package, {
      definitions: [other],
      source: REFERENCE_SOURCE,
    })
    expect(opened).toMatchObject({
      status: 'refused',
      reason: { code: 'unknown-definition' },
    })
    expect(called).toBe(0)
  })

  test('a directory is the same package as the archive it came from', async () => {
    const files = await reference()
    const root = await scratch()
    await writeDirectory(files, join(root, 'package'))
    const back = await readDirectory(join(root, 'package'))
    expect([...back.keys()].sort()).toEqual([...files.keys()].sort())
    expect(await codeOf(back)).toBe('imported')
  })

  test('will not write two files that are one on a case-insensitive disk', async () => {
    const files = new Map([
      ['assets/A.png', encodeText('one')],
      ['assets/a.png', encodeText('two')],
    ])
    await expect(
      writeDirectory(files, join(await scratch(), 'package')),
    ).rejects.toThrow()
  })

  test('a directory that holds a link is not a package', async () => {
    const files = await reference()
    const root = await scratch()
    const target = join(root, 'package')
    await writeDirectory(files, target)
    const { symlink } = await import('node:fs/promises')
    await symlink('/etc/passwd', join(target, 'link'))
    await expect(readDirectory(target)).rejects.toThrow()
  })
})
