// Trusted workflow only. Candidate files are verified as data by publish.mjs.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { appendFile, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { RELEASE_ID, SHA256 } from '../identity.mjs'
import { publish, releaseMapping, verifyQualificationApproval } from '../publish.mjs'
import {
  ReleaseError, checkObjectMetadata, inputKey, md5Hex, r2Settings, r2Store,
  readVerifiedRelease, releaseKey, sha256Hex,
} from '../release.mjs'

const buckets = {
  production: 'theorem-ui-cad-releases',
  staging: 'theorem-spaces-cad-rehearsal-1220',
}

export function assertDestination(destination, env) {
  if (!Object.hasOwn(buckets, destination) || env.THEOREM_CAD_R2_BUCKET !== buckets[destination])
    throw new Error('CAD destination and configured bucket do not agree')
  if (!/^https:\/\/[a-f0-9]{32}\.r2\.cloudflarestorage\.com\/?$/.test(env.THEOREM_CAD_R2_ENDPOINT ?? ''))
    throw new Error('CAD destination requires the account R2 endpoint')
}

export const stageStore = (env, role, fetchImpl) => {
  assertDestination('staging', env)
  const transport = fetchImpl ?? ((request) => fetch(request, { redirect: 'error' }))
  return r2Store(r2Settings(env, role), transport)
}

const scoped = (store, prefix) => ({
  get: (key) => store.get(`${prefix}/${key}`),
  putIfAbsent: (key, ...args) => store.putIfAbsent(`${prefix}/${key}`, ...args),
})

export async function rehearse(options, env, fetchImpl) {
  const store = stageStore(env, 'publish', fetchImpl)
  const prefix = `cad-rehearsal/v1/${randomUUID()}`
  const attempt = (stagingStore) => publish({ ...options, stagingStore })
  const manifest = JSON.parse(await readFile(join(options.packageDir, 'manifest.json')))
  const { unit } = options
  // Validate before deliberately writing any bytes supplied by the artifact.
  // This probe stops at the publisher's first mapping lookup.
  const ready = new Error('verified candidate')
  await assert.rejects(attempt({ get: () => { throw ready } }), (error) => error === ready)
  const manifestKey = releaseKey(unit, manifest.releaseId, 'manifest.json')
  const mappingKey = inputKey(unit, manifest.inputId)
  const firstKey = releaseKey(unit, manifest.releaseId, manifest.files[0].name)
  const absent = async (lane) => {
    assert.equal(await lane.get(manifestKey), null)
    assert.equal(await lane.get(mappingKey), null)
  }

  const retry = scoped(store, `${prefix}/retry`)
  const failure = new Error('injected after first verified object')
  let writes = 0
  await assert.rejects(attempt({
    ...retry,
    putIfAbsent: async (...args) => {
      if (writes++ === 1) throw failure
      assert.equal(await retry.putIfAbsent(...args), 'created')
      return 'created'
    },
  }), (error) => error === failure)
  assert.equal(sha256Hex((await retry.get(firstKey)).bytes), manifest.files[0].sha256)
  await absent(retry)

  const order = []
  const recovered = await attempt({
    ...retry,
    putIfAbsent: (key, ...args) => {
      order.push(key)
      return retry.putIfAbsent(key, ...args)
    },
  })
  assert.deepEqual(order, [
    ...manifest.files.map(({ name }) => releaseKey(unit, manifest.releaseId, name)),
    manifestKey, mappingKey,
  ])

  const concurrent = scoped(store, `${prefix}/concurrent`)
  let readers = 0
  let releaseReaders
  const bothRead = new Promise((resolve) => { releaseReaders = resolve })
  const mappingOutcomes = []
  const racing = {
    ...concurrent,
    async putIfAbsent(key, ...args) {
      const outcome = await concurrent.putIfAbsent(key, ...args)
      if (key === mappingKey) mappingOutcomes.push(outcome)
      return outcome
    },
    async get(key) {
      const object = await concurrent.get(key)
      if (key === mappingKey && readers < 2) {
        assert.equal(object, null)
        if (++readers === 2) releaseReaders()
        await bothRead
      }
      return object
    },
  }
  const pair = await Promise.all([attempt(racing), attempt(racing)])
  assert.deepEqual(mappingOutcomes.sort(), ['created', 'exists'])
  assert.deepEqual(pair.map(({ entry }) => entry), [recovered.entry, recovered.entry])

  const conflict = scoped(store, `${prefix}/conflict`)
  const bytes = Buffer.from('CAD rehearsal conflict\n')
  assert.equal(await conflict.putIfAbsent(firstKey, bytes, {
    type: manifest.files[0].type, sha256: sha256Hex(bytes), md5: md5Hex(bytes),
  }), 'created')
  await assert.rejects(attempt(conflict), { code: 'release_conflict' })
  assert.equal(sha256Hex((await conflict.get(firstKey)).bytes), sha256Hex(bytes))
  await absent(conflict)

  const manifestConflict = scoped(store, `${prefix}/manifest-conflict`)
  const mappingConflict = scoped(store, `${prefix}/mapping-conflict`)
  const conflictMetadata = (body) => ({
    type: 'application/json', sha256: sha256Hex(body), md5: md5Hex(body),
  })
  const otherManifest = Buffer.from(JSON.stringify({
    ...manifest, provenance: { ...manifest.provenance, run: {
      ...manifest.provenance.run, attempt: '0',
    } },
  }))
  assert.equal(await manifestConflict.putIfAbsent(
    manifestKey, otherManifest, conflictMetadata(otherManifest),
  ), 'created')
  await assert.rejects(attempt(manifestConflict), { code: 'release_conflict' })
  assert.equal(sha256Hex((await manifestConflict.get(manifestKey)).bytes), sha256Hex(otherManifest))
  assert.equal(await manifestConflict.get(mappingKey), null)
  const otherReleaseId = manifest.releaseId === '0'.repeat(32) ? '1'.repeat(32) : '0'.repeat(32)
  const otherMapping = releaseMapping(unit, { ...recovered.entry, releaseId: otherReleaseId })
  assert.equal(await mappingConflict.putIfAbsent(
    mappingKey, otherMapping, conflictMetadata(otherMapping),
  ), 'created')
  await assert.rejects(attempt(mappingConflict), { code: 'input_published' })
  assert.equal(sha256Hex((await mappingConflict.get(mappingKey)).bytes), sha256Hex(otherMapping))
  assert.equal(await mappingConflict.get(manifestKey), null)

  const published = await attempt(store)
  assert.deepEqual(published.entry, recovered.entry)
  return { unit, entry: published.entry, rehearsal: prefix }
}

export async function verifyStagingMapping(store, unit, entry) {
  const key = inputKey(unit, entry.inputId)
  const object = await store.get(key)
  const expected = sha256Hex(releaseMapping(unit, entry))
  if (!object || sha256Hex(object.bytes) !== expected)
    throw new ReleaseError('mapping_mismatch', 'missing or changed staging mapping')
  checkObjectMetadata(object.headers, { type: 'application/json', sha256: expected }, key)
}

export function readStagingRelease(store, unit, declaration, entry) {
  const manifestKey = releaseKey(unit, entry.releaseId, 'manifest.json')
  return readVerifiedRelease({
    async get(key) {
      const object = await store.get(key)
      if (object && key === manifestKey)
        checkObjectMetadata(object.headers, {
          type: 'application/json', sha256: entry.manifestSha256,
        }, key)
      return object
    },
  }, unit, declaration, entry)
}

export async function verifyRehearsal(receipt, options, env, fetchImpl) {
  const store = stageStore(env, 'read', fetchImpl)
  const { unit, entry } = receipt
  assert.equal(unit, options.unit)
  const { units, identity } = await verifyQualificationApproval(
    options.root, unit, options.approvedQualificationId,
  )
  assert.equal(entry.inputId, identity[unit].inputId)
  assert.equal(entry.qualificationId, options.approvedQualificationId)
  assert.equal(entry.provenance?.commit, options.commit)
  assert.equal(entry.provenance?.repository, options.repository)
  assert.equal(entry.provenance?.run?.id, options.runId)
  assert.equal(entry.provenance?.run?.attempt, options.runAttempt)
  assert.equal(entry.provenance?.run?.workflow, 'CAD WebAssembly')
  assert.match(entry.releaseId, RELEASE_ID)
  assert.match(entry.manifestSha256, SHA256)
  await verifyStagingMapping(store, unit, entry)
  await readStagingRelease(store, unit, units.units[unit], entry)
  return receipt
}

async function main() {
  const env = process.env
  const [mode, destination] = process.argv.slice(2)
  if (mode === 'guard') return assertDestination(destination, env)
  const options = {
    root: join(env.RUNNER_TEMP, 'candidate'), packageDir: join(env.RUNNER_TEMP, 'package'),
    unit: env.UNIT, commit: env.SHA, repository: env.GITHUB_REPOSITORY,
    runId: env.RUN_ID, runAttempt: env.RUN_ATTEMPT, approvedQualificationId: env.APPROVED_QUALIFICATION,
  }
  if (mode === 'publish') {
    const value = JSON.stringify(await rehearse(options, env))
    assert.ok(Buffer.byteLength(value) <= 8192)
    await appendFile(env.GITHUB_OUTPUT, `selection=${value}\n`)
  } else if (mode === 'read') {
    assert.ok(Buffer.byteLength(env.SELECTION) <= 8192)
    const receipt = await verifyRehearsal(JSON.parse(env.SELECTION), options, env)
    await writeFile(join(env.RUNNER_TEMP, 'cad-rehearsal-selection.json'), JSON.stringify(receipt) + '\n', { flag: 'wx' })
  } else throw new Error('unknown CAD rehearsal operation')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await main().catch((error) => {
    // Scope output to trusted diagnostics. Never print signed URLs or responses.
    console.error(`CAD rehearsal refused: ${error.code ?? error.name}`)
    process.exitCode = 1
  })
