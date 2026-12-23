// SOURCING: aws4fetch (SigV4 for R2's S3 API, as Cloudflare's R2 docs use it);
// R2's conditional PutObject (If-None-Match, Content-MD5), evaluated atomically
// against the committed bucket state. Hand-rolled: the key layout and checks.
//
// What the deploy preflight (stage.mjs) and the trusted publisher (publish.mjs)
// share: the release key layout, the R2 client, and the one verification of a
// release package against its manifest. Both paths run the same checks, so a
// release the publisher accepts is exactly one the deployment can stage.
//
// Layout, all beneath one prefix of the dedicated private bucket:
//   cad/v1/<unit>/<release-id>/<file>          immutable release bytes
//   cad/v1/<unit>/<release-id>/manifest.json   written last: the release exists
//   cad/v1/<unit>/inputs/<input-id>.json       input ID -> release, written after
import { createHash } from 'node:crypto'
import { AwsClient } from 'aws4fetch'
import {
  RELEASE_ID,
  RELEASE_SCHEMA,
  SHA256,
  canonical,
  releaseIdOf,
} from './identity.mjs'

export const PREFIX = 'cad/v1'
export const releaseKey = (unit, releaseId, name) =>
  `${PREFIX}/${unit}/${releaseId}/${name}`
export const inputKey = (unit, inputId) =>
  `${PREFIX}/${unit}/inputs/${inputId}.json`

export const sha256Hex = (bytes) =>
  createHash('sha256').update(bytes).digest('hex')
export const md5Hex = (bytes) => createHash('md5').update(bytes).digest('hex')

export class ReleaseError extends Error {
  constructor(code, message, options) {
    super(`${code}: ${message}`, options)
    this.code = code
  }
}

/**
 * Checks a manifest and the bytes it names: schema, unit, declared file set,
 * every size and digest, and that the release ID follows from them. `readBytes`
 * returns a file's bytes or null.
 */
export async function verifyPackage(
  manifest,
  declaredUnit,
  unitName,
  readBytes,
) {
  const fail = (code, message) => {
    throw new ReleaseError(code, `${unitName}: ${message}`)
  }
  if (manifest?.schema !== RELEASE_SCHEMA)
    fail('manifest_schema', `unexpected ${manifest?.schema}`)
  if (manifest.unit !== unitName)
    fail('manifest_unit', `manifest is for ${manifest.unit}`)
  if (!RELEASE_ID.test(manifest.releaseId ?? ''))
    fail('release_id_grammar', `${manifest.releaseId}`)
  if (!SHA256.test(manifest.inputId ?? '')) fail('input_id', 'no input ID')
  if (manifest.abi !== declaredUnit.abi)
    fail(
      'abi_mismatch',
      `manifest ABI ${manifest.abi}, declared ${declaredUnit.abi}`,
    )
  const names = (manifest.files ?? []).map((file) => file.name).sort()
  const declared = declaredUnit.outputs.map((output) => output.name).sort()
  if (canonical(names) !== canonical(declared))
    fail('file_allowlist', `manifest names [${names}], declared [${declared}]`)
  for (const file of manifest.files) {
    const output = declaredUnit.outputs.find(
      (entry) => entry.name === file.name,
    )
    if (file.type !== output.type)
      fail(
        'content_type',
        `${file.name} is ${file.type}, declared ${output.type}`,
      )
    const bytes = await readBytes(file.name)
    if (!bytes) fail('file_missing', file.name)
    if (bytes.length !== file.bytes)
      fail(
        'size_mismatch',
        `${file.name} is ${bytes.length}, manifest ${file.bytes}`,
      )
    if (sha256Hex(bytes) !== file.sha256)
      fail('digest_mismatch', `${file.name} SHA-256 differs from its manifest`)
    if (md5Hex(bytes) !== file.md5)
      fail('digest_mismatch', `${file.name} MD5 differs from its manifest`)
  }
  if (
    releaseIdOf(unitName, manifest.inputId, manifest.files) !==
    manifest.releaseId
  )
    fail(
      'release_id_mismatch',
      'release ID does not follow from its input and files',
    )
  return manifest
}

/** The manifest's file table as the lock pins it. */
export const lockFiles = (manifest) =>
  manifest.files.map(({ name, sha256, bytes }) => ({ name, sha256, bytes }))

/** The lock entry selecting a verified release. */
export function lockEntry(manifest, manifestBytes) {
  return {
    inputId: manifest.inputId,
    qualificationId: manifest.qualificationId,
    abi: manifest.abi,
    releaseId: manifest.releaseId,
    manifestSha256: sha256Hex(manifestBytes),
    files: lockFiles(manifest),
    upstream: manifest.upstream ?? null,
    provenance: manifest.provenance
      ? {
          repository: manifest.provenance.repository,
          commit: manifest.provenance.commit,
          run: manifest.provenance.run,
        }
      : null,
  }
}

/** The R2 settings the environment names, or a refusal naming what is missing. */
export function r2Settings(env, role) {
  const prefix =
    role === 'publish' ? 'THEOREM_CAD_R2_PUBLISH' : 'THEOREM_CAD_R2_READ'
  const settings = {
    bucket: env.THEOREM_CAD_R2_BUCKET?.trim(),
    endpoint: env.THEOREM_CAD_R2_ENDPOINT?.trim().replace(/\/+$/, ''),
    accessKeyId: env[`${prefix}_ACCESS_KEY_ID`]?.trim(),
    secretAccessKey: env[`${prefix}_SECRET_ACCESS_KEY`]?.trim(),
  }
  const missing = Object.entries({
    THEOREM_CAD_R2_BUCKET: settings.bucket,
    THEOREM_CAD_R2_ENDPOINT: settings.endpoint,
    [`${prefix}_ACCESS_KEY_ID`]: settings.accessKeyId,
    [`${prefix}_SECRET_ACCESS_KEY`]: settings.secretAccessKey,
  })
    .filter(([, value]) => !value)
    .map(([name]) => name)
  if (missing.length)
    throw new ReleaseError(
      'release_store_unconfigured',
      `set ${missing.join(', ')}`,
    )
  if (!/^https:\/\//.test(settings.endpoint))
    throw new ReleaseError(
      'release_store_unconfigured',
      'THEOREM_CAD_R2_ENDPOINT must be https',
    )
  return settings
}

/**
 * The private bucket through R2's S3 API. `fetchImpl` is the transport (a fake
 * in tests). Reads return null on 404; every other failure throws.
 */
export function r2Store(
  { bucket, endpoint, accessKeyId, secretAccessKey },
  fetchImpl = fetch,
) {
  const client = new AwsClient({
    accessKeyId,
    secretAccessKey,
    service: 's3',
    region: 'auto',
  })
  const url = (key) =>
    `${endpoint}/${bucket}/${key.split('/').map(encodeURIComponent).join('/')}`
  const send = async (key, init) => {
    const request = await client.sign(url(key), init)
    // Read the bytes as stored. R2's S3 endpoint sits behind Cloudflare's edge,
    // which gzips JavaScript and text on the way out when the client accepts it,
    // and fetch accepts gzip unless told otherwise: the body arrives decoded but
    // `Content-Encoding: gzip` stays on the response, which the metadata check
    // rightly refuses. Set after signing, so the edge may normalize the header
    // without breaking the signature.
    request.headers.set('accept-encoding', 'identity')
    try {
      return await fetchImpl(request)
    } catch (error) {
      throw new ReleaseError(
        'release_store_unavailable',
        `${init.method} ${key}`,
        { cause: error },
      )
    }
  }
  return {
    async get(key) {
      const response = await send(key, { method: 'GET' })
      if (response.status === 404) return null
      if (!response.ok)
        throw new ReleaseError(
          'release_store_unavailable',
          `GET ${key}: ${response.status}`,
        )
      return {
        bytes: new Uint8Array(await response.arrayBuffer()),
        headers: response.headers,
      }
    },
    async head(key) {
      const response = await send(key, { method: 'HEAD' })
      if (response.status === 404) return null
      if (!response.ok)
        throw new ReleaseError(
          'release_store_unavailable',
          `HEAD ${key}: ${response.status}`,
        )
      return { headers: response.headers }
    },
    /** Creates the object only if no object has the key: 'created' or 'exists'. */
    async putIfAbsent(key, bytes, { type, sha256, md5 }) {
      const headers = {
        'If-None-Match': '*',
        'Content-Type': type,
        'Content-MD5': Buffer.from(md5, 'hex').toString('base64'),
        'x-amz-meta-sha256': sha256,
      }
      const response = await send(key, { method: 'PUT', headers, body: bytes })
      if (response.status === 412) return 'exists'
      if (!response.ok)
        throw new ReleaseError(
          'release_store_write',
          `PUT ${key}: ${response.status} ${await response.text()}`,
        )
      return 'created'
    },
  }
}

/** Reads a whole release from the store and verifies it against `expected`. */
export async function readVerifiedRelease(
  store,
  unitName,
  declaredUnit,
  expected,
) {
  const key = releaseKey(unitName, expected.releaseId, 'manifest.json')
  const manifestObject = await store.get(key)
  if (!manifestObject)
    throw new ReleaseError('release_missing', `${key} is not published`)
  if (sha256Hex(manifestObject.bytes) !== expected.manifestSha256)
    throw new ReleaseError(
      'manifest_mismatch',
      `${key} differs from the selected manifest`,
    )
  const manifest = JSON.parse(new TextDecoder().decode(manifestObject.bytes))
  if (
    manifest.releaseId !== expected.releaseId ||
    manifest.inputId !== expected.inputId
  )
    throw new ReleaseError(
      'manifest_mismatch',
      `${key} names another release or input`,
    )
  const actual = lockEntry(manifest, manifestObject.bytes)
  for (const field of ['qualificationId', 'upstream', 'provenance'])
    if (canonical(actual[field]) !== canonical(expected[field]))
      throw new ReleaseError('manifest_mismatch', `${key} differs from the lock in ${field}`)
  if (canonical(lockFiles(manifest)) !== canonical(expected.files))
    throw new ReleaseError(
      'manifest_mismatch',
      `${key} pins other files than the lock`,
    )
  const bytes = new Map()
  for (const file of manifest.files) {
    const objectKey = releaseKey(unitName, manifest.releaseId, file.name)
    const object = await store.get(objectKey)
    if (!object)
      throw new ReleaseError('release_missing', `${objectKey} is not published`)
    checkObjectMetadata(object.headers, file, objectKey)
    bytes.set(file.name, object.bytes)
  }
  await verifyPackage(
    manifest,
    declaredUnit,
    unitName,
    async (name) => bytes.get(name) ?? null,
  )
  return { manifest, manifestBytes: manifestObject.bytes, bytes }
}

/** The stored object's metadata must be the manifest's: type, digest, no encoding. */
export function checkObjectMetadata(headers, file, key) {
  const encoding = headers.get('content-encoding')
  if (encoding && encoding !== 'identity')
    throw new ReleaseError(
      'object_metadata',
      `${key} carries Content-Encoding ${encoding}`,
    )
  if (headers.get('content-type') !== file.type)
    throw new ReleaseError(
      'object_metadata',
      `${key} is ${headers.get('content-type')}, manifest ${file.type}`,
    )
  if (headers.get('x-amz-meta-sha256') !== file.sha256)
    throw new ReleaseError(
      'object_metadata',
      `${key} metadata digest differs from the manifest`,
    )
}
