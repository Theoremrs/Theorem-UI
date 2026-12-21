import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { canonical } from '../identity.mjs'
import { createOrMatch, releaseMapping } from '../publish.mjs'
import {
  checkObjectMetadata, inputKey, lockEntry, md5Hex, readVerifiedRelease,
  releaseKey, sha256Hex, verifyPackage,
} from '../release.mjs'
import { readStagingRelease, stageStore, verifyStagingMapping } from './index.mjs'

const trusted = new URL('./', import.meta.url)
const data = async (name) => JSON.parse(await readFile(new URL(name, trusted)))
const units = ['spatial', 'studio']

async function selection() {
  const evidence = await data('historical-artifacts.json')
  const bytes = await readFile(new URL('historical-lock.json', trusted))
  assert.equal(sha256Hex(bytes), evidence.lockSha256)
  const lock = JSON.parse(bytes)
  for (const unit of units) {
    const provenance = lock.units[unit].provenance
    assert.equal(provenance.repository, evidence.repository)
    assert.equal(provenance.commit, evidence.commit)
    assert.deepEqual(provenance.run, {
      id: evidence.run, attempt: evidence.attempt, workflow: 'CAD WebAssembly',
    })
  }
  return { lock, declarations: await data('historical-units.json') }
}

async function compareOrCreate(store, key, bytes, type) {
  const metadata = { type, sha256: sha256Hex(bytes), md5: md5Hex(bytes) }
  await createOrMatch(store, key, bytes, metadata)
  const object = await store.get(key)
  assert.ok(object)
  assert.equal(sha256Hex(object.bytes), metadata.sha256)
  checkObjectMetadata(object.headers, metadata, key)
}

export async function restoreHistorical(packageRoot, env, fetchImpl) {
  const store = stageStore(env, 'publish', fetchImpl)
  const { lock, declarations } = await selection()
  const verified = []
  // Verify both packages completely before the first write.
  for (const unit of units) {
    const directory = join(packageRoot, unit)
    const manifestBytes = await readFile(join(directory, 'manifest.json'))
    const entry = lock.units[unit]
    assert.equal(sha256Hex(manifestBytes), entry.manifestSha256)
    const manifest = JSON.parse(manifestBytes)
    const files = new Map()
    await verifyPackage(manifest, declarations[unit], unit, async (name) => {
      const bytes = await readFile(join(directory, name))
      files.set(name, bytes)
      return bytes
    })
    assert.equal(canonical(lockEntry(manifest, manifestBytes)), canonical(entry))
    verified.push({ unit, entry, manifest, manifestBytes, files })
  }
  // Compare preexisting input mappings for both units before writing files.
  for (const { unit, entry } of verified) {
    const key = inputKey(unit, entry.inputId)
    const existing = await store.get(key)
    if (existing) await verifyStagingMapping(store, unit, entry)
  }
  for (const { unit, entry, manifest, manifestBytes, files } of verified) {
    for (const file of manifest.files)
      await compareOrCreate(store, releaseKey(unit, entry.releaseId, file.name),
        files.get(file.name), file.type)
    await compareOrCreate(store, releaseKey(unit, entry.releaseId, 'manifest.json'),
      manifestBytes, 'application/json')
    await readVerifiedRelease(store, unit, declarations[unit], entry)
    await compareOrCreate(store, inputKey(unit, entry.inputId),
      releaseMapping(unit, entry), 'application/json')
  }
  return lock
}

export async function verifyHistorical(env, fetchImpl) {
  const store = stageStore(env, 'read', fetchImpl)
  const { lock, declarations } = await selection()
  for (const unit of units) {
    const entry = lock.units[unit]
    await verifyStagingMapping(store, unit, entry)
    await readStagingRelease(store, unit, declarations[unit], entry)
  }
  return lock
}

async function main() {
  const env = process.env
  switch (process.argv[2]) {
    case 'publish':
      await restoreHistorical(join(env.RUNNER_TEMP, 'historical-packages'), env)
      console.log('Both historical releases restored or already identical')
      break
    case 'read': {
      const value = JSON.stringify(await verifyHistorical(env)) + '\n'
      assert.ok(Buffer.byteLength(value) <= 8192)
      await writeFile(join(env.RUNNER_TEMP, 'cad-historical-selection.json'), value, { flag: 'wx' })
      break
    }
    default: throw new Error('unknown historical operation')
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await main().catch((error) => {
    console.error(`Historical staging restore refused: ${error.code ?? error.name}`)
    process.exitCode = 1
  })
