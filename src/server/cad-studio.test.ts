import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cadStudio, forgetStudioManifests, metadataProblem } from './cad-studio'
import type { CadReleaseBucket, CadReleaseObject } from './cad-studio'

const sha256 = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex')
const encode = (text: string) => new TextEncoder().encode(text)

const RELEASE = '0123456789abcdef0123456789abcdef'
const js = encode('export default async function init() {}\n')
const gz = new Uint8Array([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 2, 3, 1, 2, 3])
const files = [
  {
    name: 'theorem_studio.js',
    type: 'text/javascript; charset=utf-8',
    bytes: js,
  },
  { name: 'theorem_studio_bg.wasm.gz', type: 'application/gzip', bytes: gz },
]
const manifest = {
  unit: 'studio',
  releaseId: RELEASE,
  files: files.map(({ name, type, bytes }) => ({
    name,
    type,
    bytes: bytes.length,
    sha256: sha256(bytes),
  })),
}
const url = (path: string) => `https://theorem.test/studio/v1/${path}`
const get = (path: string, init?: RequestInit) => new Request(url(path), init)

type Stored = {
  bytes: Uint8Array
  type: string
  sha256: string
  encoding?: string
}

/** The R2 binding, as the handler uses it. */
function bucket(
  objects: Map<string, Stored>,
  { fail = false } = {},
): CadReleaseBucket {
  const object = (stored: Stored): CadReleaseObject => ({
    size: stored.bytes.length,
    httpMetadata: {
      contentType: stored.type,
      contentEncoding: stored.encoding,
    },
    customMetadata: { sha256: stored.sha256 },
    body: new Response(stored.bytes as Uint8Array<ArrayBuffer>).body!,
    arrayBuffer: async () => stored.bytes.slice().buffer,
  })
  return {
    async get(key) {
      if (fail) throw new Error('R2 unavailable')
      const stored = objects.get(key)
      return stored ? object(stored) : null
    },
    async head(key) {
      if (fail) throw new Error('R2 unavailable')
      const stored = objects.get(key)
      if (!stored) return null
      const { body: _body, arrayBuffer: _read, ...info } = object(stored)
      return info
    },
  }
}

function published(): Map<string, Stored> {
  const objects = new Map<string, Stored>()
  const manifestBytes = encode(JSON.stringify(manifest))
  objects.set(`cad/v1/studio/${RELEASE}/manifest.json`, {
    bytes: manifestBytes,
    type: 'application/json',
    sha256: sha256(manifestBytes),
  })
  for (const file of files)
    objects.set(`cad/v1/studio/${RELEASE}/${file.name}`, {
      bytes: file.bytes,
      type: file.type,
      sha256: sha256(file.bytes),
    })
  return objects
}

let dir: string
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'cad-studio-test-'))
  await mkdir(join(dir, RELEASE))
  await writeFile(join(dir, RELEASE, 'manifest.json'), JSON.stringify(manifest))
  for (const file of files)
    await writeFile(join(dir, RELEASE, file.name), file.bytes)
})
afterAll(() => rm(dir, { recursive: true, force: true }))
beforeEach(() => forgetStudioManifests())

const expectRefusal = async (
  response: Response,
  status: number,
  code: string,
) => {
  expect(response.status).toBe(status)
  expect(response.headers.get('content-type')).toBe('application/json')
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(response.headers.get('x-theorem-refusal')).toBe(code)
  expect(((await response.json()) as { error: string }).error).toBe(code)
}

describe.each([
  ['R2', () => ({ kind: 'r2' as const, bucket: bucket(published()) })],
  ['a staged directory', () => ({ kind: 'directory' as const, dir })],
])('a release from %s', (_label, source) => {
  test('serves the JS as immutable public code', async () => {
    const response = await cadStudio(
      get(`${RELEASE}/theorem_studio.js`),
      source(),
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe(
      'text/javascript; charset=utf-8',
    )
    expect(response.headers.get('cache-control')).toBe(
      'public, max-age=31536000, immutable, no-transform',
    )
    expect(response.headers.get('etag')).toBe(`"${sha256(js)}"`)
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('cross-origin-resource-policy')).toBe(
      'same-origin',
    )
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(js)
  })

  test('serves the gzip as raw bytes, never Content-Encoding', async () => {
    const response = await cadStudio(
      get(`${RELEASE}/theorem_studio_bg.wasm.gz`),
      source(),
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/gzip')
    expect(response.headers.get('content-encoding')).toBeNull()
    expect(response.headers.get('content-length')).toBe(String(gz.length))
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(gz)
  })

  test('answers HEAD without a body and a matching validator with 304', async () => {
    const head = await cadStudio(
      get(`${RELEASE}/theorem_studio.js`, { method: 'HEAD' }),
      source(),
    )
    expect(head.status).toBe(200)
    expect(head.body).toBeNull()
    const cached = await cadStudio(
      get(`${RELEASE}/theorem_studio.js`, {
        headers: { 'If-None-Match': `"${sha256(js)}"` },
      }),
      source(),
    )
    expect(cached.status).toBe(304)
    const stale = await cadStudio(
      get(`${RELEASE}/theorem_studio.js`, {
        headers: { 'If-None-Match': `"${'0'.repeat(64)}"` },
      }),
      source(),
    )
    expect(stale.status).toBe(200)
  })

  test('refuses anything but the two files of a well-formed release', async () => {
    for (const path of [
      `${RELEASE}/manifest.json`,
      `${RELEASE}/theorem_studio_bg.wasm`,
      `${RELEASE}/%2e%2e%2ftheorem_studio.js`,
      `${RELEASE}/sub/theorem_studio.js`,
      `${RELEASE.toUpperCase()}/theorem_studio.js`,
      `${RELEASE.slice(1)}/theorem_studio.js`,
      'latest/theorem_studio.js',
      `${RELEASE}`,
    ])
      await expectRefusal(
        await cadStudio(get(path), source()),
        404,
        'studio_not_found',
      )
  })

  test('refuses another method', async () => {
    const response = await cadStudio(
      get(`${RELEASE}/theorem_studio.js`, { method: 'POST' }),
      source(),
    )
    expect(response.status).toBe(405)
    expect(response.headers.get('allow')).toBe('GET, HEAD')
  })

  test('names a release that is not published, on HEAD too', async () => {
    await expectRefusal(
      await cadStudio(get(`${'f'.repeat(32)}/theorem_studio.js`), source()),
      404,
      'studio_release_missing',
    )
    const head = await cadStudio(
      get(`${'f'.repeat(32)}/theorem_studio.js`, { method: 'HEAD' }),
      source(),
    )
    expect(head.status).toBe(404)
    expect(head.headers.get('x-theorem-refusal')).toBe('studio_release_missing')
  })
})

describe('R2 metadata', () => {
  const refused = async (
    change: (objects: Map<string, Stored>) => void,
    problem: string,
  ) => {
    const objects = published()
    change(objects)
    const response = await cadStudio(
      get(`${RELEASE}/theorem_studio_bg.wasm.gz`),
      {
        kind: 'r2',
        bucket: bucket(objects),
      },
    )
    expect(response.status).toBe(502)
    expect(await response.json()).toMatchObject({
      error: 'studio_file_mismatch',
      problem,
    })
  }
  const key = `cad/v1/studio/${RELEASE}/theorem_studio_bg.wasm.gz`

  test('refuses an object stored with Content-Encoding', () =>
    refused((objects) => {
      objects.get(key)!.encoding = 'gzip'
    }, 'content_encoding'))
  test('refuses an object of another size', () =>
    refused((objects) => {
      objects.get(key)!.bytes = gz.slice(1)
    }, 'size'))
  test('refuses an object whose recorded digest differs', () =>
    refused((objects) => {
      objects.get(key)!.sha256 = '0'.repeat(64)
    }, 'digest'))
  test('refuses an object of another type', () =>
    refused((objects) => {
      objects.get(key)!.type = 'application/wasm'
    }, 'content_type'))

  test('names a missing file of a published release', async () => {
    const objects = published()
    objects.delete(key)
    await expectRefusal(
      await cadStudio(get(`${RELEASE}/theorem_studio_bg.wasm.gz`), {
        kind: 'r2',
        bucket: bucket(objects),
      }),
      404,
      'studio_file_missing',
    )
  })

  test('refuses a manifest for another release', async () => {
    const objects = published()
    const other = encode(
      JSON.stringify({ ...manifest, releaseId: 'f'.repeat(32) }),
    )
    objects.set(`cad/v1/studio/${RELEASE}/manifest.json`, {
      bytes: other,
      type: 'application/json',
      sha256: sha256(other),
    })
    await expectRefusal(
      await cadStudio(get(`${RELEASE}/theorem_studio.js`), {
        kind: 'r2',
        bucket: bucket(objects),
      }),
      404,
      'studio_release_missing',
    )
  })

  test('reports an unavailable or unconfigured store', async () => {
    await expectRefusal(
      await cadStudio(get(`${RELEASE}/theorem_studio.js`), {
        kind: 'r2',
        bucket: bucket(published(), { fail: true }),
      }),
      502,
      'studio_store_unavailable',
    )
    await expectRefusal(
      await cadStudio(get(`${RELEASE}/theorem_studio.js`), {
        kind: 'r2',
        bucket: undefined,
      }),
      503,
      'studio_store_unconfigured',
    )
  })

  test('a release published after a miss becomes reachable', async () => {
    const objects = new Map<string, Stored>()
    const source = { kind: 'r2' as const, bucket: bucket(objects) }
    expect(
      (await cadStudio(get(`${RELEASE}/theorem_studio.js`), source)).status,
    ).toBe(404)
    for (const [name, value] of published()) objects.set(name, value)
    expect(
      (await cadStudio(get(`${RELEASE}/theorem_studio.js`), source)).status,
    ).toBe(200)
  })

  test('accepts identity encoding', () => {
    const file = manifest.files[1]!
    expect(
      metadataProblem(
        {
          size: file.bytes,
          httpMetadata: { contentType: file.type, contentEncoding: 'identity' },
          customMetadata: { sha256: file.sha256 },
        },
        file,
      ),
    ).toBeNull()
  })
})

test('reports the selected releases without caching', async () => {
  const response = await cadStudio(get('selected'), { kind: 'directory', dir })
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('no-store')
  const body = (await response.json()) as {
    units: Record<string, { inputId: string }>
  }
  expect(Object.keys(body.units).sort()).toEqual(['spatial', 'studio'])
})
