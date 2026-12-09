import { describe, expect, test } from 'bun:test'
import {
  PACKAGE_PATHS,
  reintegrity,
  unzipPackage,
  zipPackage,
} from '@/lib/blocks/sdk/package'
import {
  decodeText,
  encodeText,
  jsonBytes,
} from '@/lib/blocks/sdk/package/files'
import {
  publicReadOf,
  validateManifest,
} from '@/lib/theorem/immersive-publication'
import type { PublicProjection } from '@/lib/theorem/immersive-publication'
import {
  IMMERSIVE_PACKAGE_EXTENSION,
  PUBLICATION_RECORD_PATH,
  PUBLICATION_SOURCE_PATH,
  exportImmersivePackage,
  importImmersivePackage,
  manifestForStaging,
} from './publication-package'

const SOURCE = `<!doctype html><title>Reference</title><main><h1>Two beats</h1><p>é — ✓</p></main>`
const PUBLISHED_DIGEST = `sha256:${'d'.repeat(64)}`
// sha256 of SOURCE, as Theorem records it in the public projection.
const SOURCE_DIGEST =
  'sha256:8f53fc68238cbddcfd27f9c0a9b8a75d91a78050641274cfe71f8a0a270444f2'
const REVISION = `sha256:${'e'.repeat(64)}`

/** As the public read parses it, from an answer carrying things it must not keep. */
function projection(change: Partial<PublicProjection> = {}): PublicProjection {
  const read = publicReadOf(200, {
    schema: 'theorem.immersive-publication/1',
    slug: 'first-home-slug',
    revision: REVISION,
    title: 'A neutral reference',
    description: 'Two beats, one graph.',
    runtime: {
      artifactRuntime: 'theorem.artifact-runtime/1',
      surfaces: 'theorem.immersive-surfaces/1',
    },
    grants: {
      surfaces: ['thread', 'artifact-inspect'],
      operations: ['xanadu.expand'],
    },
    initialScene: { chapter: 'one' },
    fallback: { text: '# Reference\n\nRead without scripts.' },
    entry: { guided: true },
    artifact: {
      contentDigest: PUBLISHED_DIGEST,
      sourceDigest: SOURCE_DIGEST,
      source: SOURCE,
      documentId: 'doc_private_42',
      position: '17',
    },
    tenantId: 'tenant_private_7',
    documentId: 'doc_private_42',
  })
  if (read.state !== 'ready') throw new Error('fixture is not a projection')
  return { ...read.projection, ...change }
}

/** Every file's text, so a search is not fooled by compression. */
const allText = (bytes: Uint8Array) =>
  [...unzipPackage(bytes)]
    .map(([path, file]) => `${path}\n${decodeText(file)}`)
    .join('\n')

async function rewritten(
  bytes: Uint8Array,
  change: (files: Map<string, Uint8Array>) => void,
  { reseal }: { reseal: boolean },
) {
  const files = new Map(unzipPackage(bytes))
  change(files)
  return zipPackage(reseal ? await reintegrity(files) : files)
}

describe('an immersive publication as a package', () => {
  test('round trip: the manifest and source come back, ready to stage', async () => {
    const bytes = await exportImmersivePackage(projection())
    const read = await importImmersivePackage(bytes)
    expect(read.status).toBe('imported')
    if (read.status !== 'imported') return
    const { publication } = read
    expect(publication.source).toBe(SOURCE)
    expect(publication.sourceDigest).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(publication.manifest).toEqual({
      schema: 'theorem.immersive-publication/1',
      title: 'A neutral reference',
      description: 'Two beats, one graph.',
      runtime: {
        artifactRuntime: 'theorem.artifact-runtime/1',
        surfaces: 'theorem.immersive-surfaces/1',
      },
      grants: {
        surfaces: ['thread', 'artifact-inspect'],
        operations: ['xanadu.expand'],
      },
      initialScene: { chapter: 'one' },
      fallback: { text: '# Reference\n\nRead without scripts.' },
      entry: { guided: true },
    })
    expect(publication.record.artifact.publishedContentDigest).toBe(
      PUBLISHED_DIGEST,
    )
    expect(publication.record.exportedFrom.revision).toBe(REVISION)
  })

  test('the same package stages under any slug once its new home pins its App', async () => {
    const read = await importImmersivePackage(
      await exportImmersivePackage(projection()),
    )
    if (read.status !== 'imported') throw new Error(read.reason.message)
    for (const pinned of [
      {
        documentId: 'doc_a',
        position: '3',
        contentDigest: `sha256:${'1'.repeat(64)}`,
      },
      {
        documentId: 'doc_b',
        position: '9',
        contentDigest: `sha256:${'2'.repeat(64)}`,
      },
    ]) {
      const manifest = manifestForStaging(read.publication.manifest, pinned)
      expect(validateManifest(manifest)).toEqual({ ok: true, manifest })
    }
  })

  test('no slug, tenant, document id, position or credential travels', async () => {
    const bytes = await exportImmersivePackage(projection())
    const text = allText(bytes)
    for (const absent of [
      'first-home-slug',
      'tenant_private_7',
      'doc_private_42',
      '"position"',
      'documentId',
      'tenantId',
    ])
      expect(text).not.toContain(absent)
    const files = unzipPackage(bytes)
    expect(files.has(PUBLICATION_SOURCE_PATH)).toBe(true)
    expect(files.has(PUBLICATION_RECORD_PATH)).toBe(true)
  })

  test('a changed source byte is refused by the integrity list', async () => {
    const bytes = await exportImmersivePackage(projection())
    const tampered = await rewritten(
      bytes,
      (files) =>
        files.set(
          PUBLICATION_SOURCE_PATH,
          encodeText(SOURCE.replace('Two', 'Six')),
        ),
      { reseal: false },
    )
    const read = await importImmersivePackage(tampered)
    expect(read.status).toBe('refused')
  })

  test('a changed source with a recomputed integrity list is refused by the record’s digest', async () => {
    const bytes = await exportImmersivePackage(projection())
    const tampered = await rewritten(
      bytes,
      (files) =>
        files.set(
          PUBLICATION_SOURCE_PATH,
          encodeText(SOURCE.replace('Two', 'Six')),
        ),
      { reseal: true },
    )
    const read = await importImmersivePackage(tampered)
    expect(read).toEqual({
      status: 'refused',
      reason: {
        code: 'digest-mismatch',
        message: expect.any(String),
      },
    })
  })

  test('a record edited to grant more is refused unless it would stage', async () => {
    const bytes = await exportImmersivePackage(projection())
    const tampered = await rewritten(
      bytes,
      (files) => {
        const record = JSON.parse(
          decodeText(files.get(PUBLICATION_RECORD_PATH)!),
        ) as {
          manifest: { grants: { surfaces: Array<string> } }
        }
        record.manifest.grants.surfaces.push('presence')
        files.set(PUBLICATION_RECORD_PATH, jsonBytes(record))
      },
      { reseal: true },
    )
    const read = await importImmersivePackage(tampered)
    expect(read.status).toBe('refused')
    if (read.status === 'refused')
      expect(read.reason.code).toBe('publish_grant_unsupported')
  })

  test('a credential-shaped key is refused on export and on import', async () => {
    await expect(
      exportImmersivePackage(projection({ initialScene: { apiKey: 'x' } })),
    ).rejects.toMatchObject({ code: 'credential-shaped-key' })

    const bytes = await exportImmersivePackage(projection())
    const tampered = await rewritten(
      bytes,
      (files) => {
        const record = JSON.parse(
          decodeText(files.get(PUBLICATION_RECORD_PATH)!),
        ) as {
          manifest: { initialScene: unknown }
        }
        record.manifest.initialScene = { cookie: 'session=1' }
        files.set(PUBLICATION_RECORD_PATH, jsonBytes(record))
      },
      { reseal: true },
    )
    const read = await importImmersivePackage(tampered)
    expect(read.status).toBe('refused')
    if (read.status === 'refused')
      expect(read.reason.code).toBe('credential-shaped-key')
  })

  test('an ordinary package is not taken for a publication', async () => {
    const bytes = await exportImmersivePackage(projection())
    const plain = await rewritten(
      bytes,
      (files) => {
        const manifest = JSON.parse(
          decodeText(files.get(PACKAGE_PATHS.manifest)!),
        ) as Record<string, unknown>
        delete manifest[IMMERSIVE_PACKAGE_EXTENSION]
        files.set(PACKAGE_PATHS.manifest, jsonBytes(manifest))
      },
      { reseal: true },
    )
    const read = await importImmersivePackage(plain)
    expect(read.status).toBe('refused')
    if (read.status === 'refused')
      expect(read.reason.code).toBe('not-a-publication')
  })

  test('a projection that would not stage is not exported', async () => {
    await expect(
      exportImmersivePackage(
        projection({
          runtime: {
            artifactRuntime: 'theorem.artifact-runtime/2',
            surfaces: 'theorem.immersive-surfaces/1',
          },
        }),
      ),
    ).rejects.toMatchObject({ code: 'publish_manifest_unsupported' })
    await expect(
      exportImmersivePackage(
        projection({
          artifact: {
            contentDigest: PUBLISHED_DIGEST,
            sourceDigest: SOURCE_DIGEST,
            source: 'x'.repeat(1024 * 1024 + 1),
          },
        }),
      ),
    ).rejects.toMatchObject({ code: 'publish_artifact_too_large' })
    await expect(
      exportImmersivePackage(
        projection({
          artifact: {
            contentDigest: PUBLISHED_DIGEST,
            sourceDigest: SOURCE_DIGEST,
            source: `${SOURCE}<script>tampered()</script>`,
          },
        }),
      ),
    ).rejects.toMatchObject({ code: 'publish_dependency_mismatch' })
  })

  test('garbage bytes are refused, not thrown', async () => {
    const read = await importImmersivePackage(new Uint8Array([1, 2, 3]))
    expect(read.status).toBe('refused')
  })
})
