// SOURCING: the narrow streaming pattern of semantic-q8.ts (Nitro lazy route,
// R2 binding on Cloudflare, a staged directory on Bun); the release layout and
// manifest of scripts/cad/release.mjs. Hand-rolled: the release-scoped checks.
//
// Serves CADrs's Part Studio at /studio/v1/<release-id>/<file>, same-origin,
// for exactly the two files a finalized release manifest names, and nothing
// else. The bytes are redistributable code, immutable per release ID, so a
// response is publicly cacheable forever and carries no session data. Every
// approved release stays reachable, so an open tab keeps its own JS/WASM pair
// across a deploy or a rollback.
//
// The gzip file is served as the raw gzip bytes it is (application/gzip, never
// Content-Encoding): the loader decompresses it exactly once. Full digests are
// checked by the publisher and the deploy preflight; here the object's size,
// type, recorded digest and encoding must match the manifest before a byte is
// streamed, which is a metadata check, not a per-request hash of the body.
//
// /studio/v1/selected answers which releases this build selected, for checking
// a deployment from outside.
import { defineHandler } from 'nitro'
import type { ServerRequest } from 'srvx'
import lock from '../../vendor/cad/releases.lock.json'
import declared from '../../vendor/cad/units.json'

const PREFIX = '/studio/v1/'
const RELEASE_ID = /^[0-9a-f]{32}$/
const SHA256 = /^[0-9a-f]{64}$/
const OUTPUTS = new Map(
  declared.units.studio.outputs.map((output) => [output.name, output]),
)
/** A manifest is a few hundred bytes; anything far larger is not one. */
const MANIFEST_LIMIT = 64 * 1024
/** The Studio module is well under this; a larger object is not a release file. */
const FILE_LIMIT = 256 * 1024 * 1024
const releaseKey = (releaseId: string, name: string) =>
  `cad/v1/studio/${releaseId}/${name}`

type ManifestFile = {
  name: string
  type: string
  bytes: number
  sha256: string
}
type Manifest = { unit: string; releaseId: string; files: Array<ManifestFile> }

/** The subset of the Workers R2 binding the handler uses. */
export interface CadReleaseBucket {
  get: (key: string) => Promise<CadReleaseObject | null>
  head: (key: string) => Promise<CadReleaseObjectInfo | null>
}
export interface CadReleaseObjectInfo {
  size: number
  httpMetadata?: { contentType?: string; contentEncoding?: string }
  customMetadata?: Record<string, string>
}
export interface CadReleaseObject extends CadReleaseObjectInfo {
  body: ReadableStream
  arrayBuffer: () => Promise<ArrayBuffer>
}

declare module 'srvx' {
  interface CloudflareEnv {
    THEOREM_CAD_RELEASES?: CadReleaseBucket
  }
}

export type StudioSource =
  | { kind: 'directory'; dir: string }
  | { kind: 'r2'; bucket: CadReleaseBucket | undefined }

const refuse = (
  status: number,
  code: string,
  extra: Record<string, unknown> = {},
) =>
  new Response(JSON.stringify({ error: code, ...extra }), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      // A HEAD refusal has no body: the code travels in a header too.
      'X-Theorem-Refusal': code,
    },
  })

function releaseHeaders(file: ManifestFile): Headers {
  return new Headers({
    'Cache-Control': 'public, max-age=31536000, immutable, no-transform',
    'Content-Length': String(file.bytes),
    'Content-Type': file.type,
    ETag: `"${file.sha256}"`,
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff',
  })
}

/** The request already holds this exact file. */
const unchanged = (request: Request, file: ManifestFile) =>
  (request.headers.get('if-none-match') ?? '')
    .split(',')
    .map((tag) => tag.trim().replace(/^W\//, ''))
    .some((tag) => tag === `"${file.sha256}"` || tag === '*')

/** A manifest names this release and exactly the declared files, each well formed. */
function parseManifest(text: string, releaseId: string): Manifest | null {
  let manifest: Manifest
  try {
    manifest = JSON.parse(text) as Manifest
  } catch {
    return null
  }
  if (manifest.unit !== 'studio' || manifest.releaseId !== releaseId)
    return null
  if (!Array.isArray(manifest.files) || manifest.files.length !== OUTPUTS.size)
    return null
  for (const file of manifest.files) {
    const output = OUTPUTS.get(file.name)
    if (!output || file.type !== output.type) return null
    if (!SHA256.test(file.sha256) || !Number.isSafeInteger(file.bytes))
      return null
    if (file.bytes <= 0 || file.bytes > FILE_LIMIT) return null
  }
  return manifest
}

// A finalized manifest never changes, so each isolate reads it once. Misses are
// not remembered: a release published later becomes reachable.
const manifests = new Map<string, Promise<Manifest | null>>()
const MANIFEST_CACHE = 64

function cachedManifest(
  releaseId: string,
  read: () => Promise<string | null>,
): Promise<Manifest | null> {
  let pending = manifests.get(releaseId)
  if (!pending) {
    pending = read().then((text) =>
      text === null ? null : parseManifest(text, releaseId),
    )
    if (manifests.size >= MANIFEST_CACHE)
      manifests.delete(manifests.keys().next().value!)
    manifests.set(releaseId, pending)
    pending.then(
      (manifest) => {
        if (!manifest) manifests.delete(releaseId)
      },
      () => manifests.delete(releaseId),
    )
  }
  return pending
}

/** Forgets cached manifests (tests). */
export const forgetStudioManifests = () => manifests.clear()

class StoreUnavailable extends Error {}

async function fromBucket(
  request: Request,
  releaseId: string,
  name: string,
  bucket: CadReleaseBucket | undefined,
): Promise<Response> {
  if (!bucket) return refuse(503, 'studio_store_unconfigured')
  let manifest: Manifest | null
  try {
    manifest = await cachedManifest(releaseId, async () => {
      const object = await bucket
        .get(releaseKey(releaseId, 'manifest.json'))
        .catch((error) => {
          throw new StoreUnavailable(String(error))
        })
      if (!object) return null
      if (object.size > MANIFEST_LIMIT) {
        await object.body.cancel().catch(() => {})
        return null
      }
      return new TextDecoder().decode(await object.arrayBuffer())
    })
  } catch {
    return refuse(502, 'studio_store_unavailable')
  }
  if (!manifest)
    return refuse(404, 'studio_release_missing', { release: releaseId })
  const file = manifest.files.find((entry) => entry.name === name)!
  if (unchanged(request, file))
    return new Response(null, { status: 304, headers: releaseHeaders(file) })
  const key = releaseKey(releaseId, name)
  try {
    const object =
      request.method === 'HEAD' ? await bucket.head(key) : await bucket.get(key)
    if (!object)
      return refuse(404, 'studio_file_missing', {
        release: releaseId,
        file: name,
      })
    const problem = metadataProblem(object, file)
    if (problem) {
      if ('body' in object)
        await (object as CadReleaseObject).body.cancel().catch(() => {})
      return refuse(502, 'studio_file_mismatch', {
        release: releaseId,
        file: name,
        problem,
      })
    }
    if (request.method === 'HEAD')
      return new Response(null, { headers: releaseHeaders(file) })
    const body = (object as CadReleaseObject).body
    request.signal.addEventListener(
      'abort',
      () => body.cancel().catch(() => {}),
      { once: true },
    )
    return new Response(body, { headers: releaseHeaders(file) })
  } catch {
    return refuse(502, 'studio_store_unavailable')
  }
}

/** Why a stored object is not the manifest's file, or null when it is. */
export function metadataProblem(
  object: CadReleaseObjectInfo,
  file: ManifestFile,
): string | null {
  if (object.size !== file.bytes) return 'size'
  const encoding = object.httpMetadata?.contentEncoding
  if (encoding && encoding !== 'identity') return 'content_encoding'
  if (object.httpMetadata?.contentType !== file.type) return 'content_type'
  if (object.customMetadata?.sha256 !== file.sha256) return 'digest'
  return null
}

async function fromDirectory(
  request: Request,
  releaseId: string,
  name: string,
  dir: string,
): Promise<Response> {
  const { createReadStream } = await import('node:fs')
  const { readFile, stat } = await import('node:fs/promises')
  const { Readable } = await import('node:stream')
  const { join, resolve } = await import('node:path')
  const release = join(resolve(dir), releaseId)
  const text = await readFile(join(release, 'manifest.json'), 'utf8').catch(
    () => null,
  )
  const manifest = text === null ? null : parseManifest(text, releaseId)
  if (!manifest)
    return refuse(404, 'studio_release_missing', { release: releaseId })
  const file = manifest.files.find((entry) => entry.name === name)!
  const path = join(release, name)
  const info = await stat(path).catch(() => null)
  if (!info?.isFile())
    return refuse(404, 'studio_file_missing', {
      release: releaseId,
      file: name,
    })
  if (info.size !== file.bytes)
    return refuse(502, 'studio_file_mismatch', {
      release: releaseId,
      file: name,
      problem: 'size',
    })
  if (unchanged(request, file))
    return new Response(null, { status: 304, headers: releaseHeaders(file) })
  if (request.method === 'HEAD')
    return new Response(null, { headers: releaseHeaders(file) })
  const stream = createReadStream(path)
  request.signal.addEventListener('abort', () => stream.destroy(), {
    once: true,
  })
  return new Response(Readable.toWeb(stream) as unknown as ReadableStream, {
    headers: releaseHeaders(file),
  })
}

/** What this build selected (vendor/cad/releases.lock.json), for checking a deployment. */
function selected(): Response {
  // Typed apart from the JSON import, whose inferred type follows the lock's current content.
  const entries = lock.units as Record<
    string,
    { inputId: string; releaseId: string | null; manifestSha256?: string }
  >
  const units = Object.fromEntries(
    Object.entries(entries).map(([name, entry]) => [
      name,
      {
        inputId: entry.inputId,
        releaseId: entry.releaseId,
        manifestSha256: entry.manifestSha256 ?? null,
      },
    ]),
  )
  return new Response(
    JSON.stringify({ schema: lock.schema, native: lock.native, units }),
    {
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    },
  )
}

/** The release file the request names, or a typed refusal. */
export async function cadStudio(
  request: Request,
  source: StudioSource,
): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD')
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } })
  const { pathname } = new URL(request.url)
  if (pathname === `${PREFIX}selected`) return selected()
  if (!pathname.startsWith(PREFIX)) return refuse(404, 'studio_not_found')
  // Exactly <release-id>/<file>: never decoded, never joined from the request.
  const parts = pathname.slice(PREFIX.length).split('/')
  if (parts.length !== 2) return refuse(404, 'studio_not_found')
  const [releaseId, name] = parts as [string, string]
  if (!RELEASE_ID.test(releaseId) || !OUTPUTS.has(name))
    return refuse(404, 'studio_not_found')
  return source.kind === 'r2'
    ? fromBucket(request, releaseId, name, source.bucket)
    : fromDirectory(request, releaseId, name, source.dir)
}

export default defineHandler((event) => {
  const runtime = (event.req as ServerRequest).runtime?.cloudflare
  return cadStudio(
    event.req,
    runtime
      ? { kind: 'r2', bucket: runtime.env.THEOREM_CAD_RELEASES }
      : {
          kind: 'directory',
          dir: process.env.THEOREM_STUDIO_DIR || '.studio/v1',
        },
  )
})
