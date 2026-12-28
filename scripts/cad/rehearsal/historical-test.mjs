// Run with a read-only directory containing spatial/ and studio/ A packages.
import assert from 'node:assert/strict'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { restoreHistorical, verifyHistorical } from './restore.mjs'

const source = resolve(process.argv[2])
const directory = await mkdtemp(join(tmpdir(), 'cad-historical-'))
const bucket = 'theorem-spaces-cad-rehearsal-1220'
const endpoint = 'https://00000000000000000000000000000000.r2.cloudflarestorage.com'
const settings = { THEOREM_CAD_R2_BUCKET: bucket, THEOREM_CAD_R2_ENDPOINT: endpoint }
const writer = { ...settings, THEOREM_CAD_R2_PUBLISH_ACCESS_KEY_ID: 'writer', THEOREM_CAD_R2_PUBLISH_SECRET_ACCESS_KEY: 'fixture' }
const reader = { ...settings, THEOREM_CAD_R2_READ_ACCESS_KEY_ID: 'reader', THEOREM_CAD_R2_READ_SECRET_ACCESS_KEY: 'fixture' }
const objects = new Map()
const events = []
async function transport(request) {
  const url = new URL(request.url)
  assert.equal(url.origin, endpoint)
  assert.ok(url.pathname.startsWith(`/${bucket}/cad/v1/`))
  const key = url.pathname.slice(bucket.length + 2)
  events.push([request.method, key])
  if (request.method === 'PUT') {
    assert.match(request.headers.get('authorization'), /Credential=writer\//)
    assert.equal(request.headers.get('if-none-match'), '*')
    const bytes = await request.arrayBuffer()
    if (objects.has(key)) return new Response(null, { status: 412 })
    objects.set(key, { bytes, headers: request.headers })
    return new Response(null, { status: 200 })
  }
  const object = objects.get(key)
  return object ? new Response(object.bytes, { headers: object.headers }) : new Response(null, { status: 404 })
}

try {
  for (const unit of ['spatial', 'studio']) await cp(join(source, unit), join(directory, unit), { recursive: true })
  const bytesPath = join(directory, 'studio/theorem_studio.js')
  const original = await readFile(bytesPath)
  await writeFile(bytesPath, Buffer.concat([original, Buffer.from('mutated')]))
  await assert.rejects(restoreHistorical(directory, writer, transport))
  assert.deepEqual(events, [])
  await writeFile(bytesPath, original)
  const lock = await restoreHistorical(directory, writer, transport)
  for (const [unit, entry] of Object.entries(lock.units)) {
    const restored = events.filter(([method, key]) => method === 'PUT' && key.startsWith(`cad/v1/${unit}/`))
    assert.deepEqual(restored.map(([, key]) => key), [
      ...entry.files.map(({ name }) => `cad/v1/${unit}/${entry.releaseId}/${name}`),
      `cad/v1/${unit}/${entry.releaseId}/manifest.json`,
      `cad/v1/${unit}/inputs/${entry.inputId}.json`,
    ])
  }
  const size = objects.size
  await restoreHistorical(directory, writer, transport)
  assert.equal(objects.size, size)
  assert.deepEqual(await verifyHistorical(reader, async (request) => {
    assert.equal(request.method, 'GET')
    assert.match(request.headers.get('authorization'), /Credential=reader\//)
    return transport(request)
  }), lock)
  const entry = lock.units.studio
  const key = `cad/v1/studio/inputs/${entry.inputId}.json`
  objects.get(key).bytes = Buffer.from('{}')
  const offset = events.length
  await assert.rejects(restoreHistorical(directory, writer, transport))
  assert.ok(events.slice(offset).every(([method]) => method === 'GET'))
  await assert.rejects(verifyHistorical(reader, transport))
  console.log('Historical A: exact-byte restore, ordered conditional writes, retry, fresh read, and pre-write tamper/conflict refusals passed')
} finally {
  await rm(directory, { recursive: true, force: true })
}
