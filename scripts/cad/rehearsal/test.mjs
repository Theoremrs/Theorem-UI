// Run with the reviewed local artifact fixture directory as the only argument.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { assertDestination, rehearse, verifyRehearsal } from './index.mjs'

const source = resolve(process.argv[2])
const bucket = 'theorem-spaces-cad-rehearsal-1220'
const endpoint = 'https://00000000000000000000000000000000.r2.cloudflarestorage.com'
const staging = { THEOREM_CAD_R2_BUCKET: bucket, THEOREM_CAD_R2_ENDPOINT: endpoint }
const production = { ...staging, THEOREM_CAD_R2_BUCKET: 'theorem-ui-cad-releases' }
assertDestination('staging', staging)
assertDestination('production', production)
assert.throws(() => assertDestination('staging', production))
assert.throws(() => assertDestination('production', staging))
assert.throws(() => assertDestination('typo', staging))
assert.throws(() => assertDestination('staging', {
  ...staging, THEOREM_CAD_R2_ENDPOINT: endpoint + '/unexpected',
}))
console.log('explicit destination, crossover, unknown destination and endpoint controls passed')

const failures = []
for (const unit of ['spatial', 'studio']) {
  const packageDir = join(source, unit)
  const manifest = JSON.parse(await readFile(join(packageDir, 'manifest.json')))
  const options = {
    unit, packageDir, root: join(source, 'a'),
    commit: manifest.provenance.commit, repository: manifest.provenance.repository,
    runId: manifest.provenance.run.id, runAttempt: manifest.provenance.run.attempt,
    approvedQualificationId: manifest.qualificationId,
  }
  const objects = new Map()
  const events = []
  const transport = async (request) => {
    const url = new URL(request.url)
    assert.equal(url.origin, endpoint)
    assert.ok(url.pathname.startsWith(`/${bucket}/`))
    const key = url.pathname.slice(bucket.length + 2)
    events.push([request.method, key])
    if (request.method === 'PUT') {
      assert.equal(request.headers.get('if-none-match'), '*')
      const bytes = await request.arrayBuffer()
      if (objects.has(key)) return new Response(null, { status: 412 })
      objects.set(key, { bytes, headers: request.headers })
      return new Response(null, { status: 200 })
    }
    assert.equal(request.method, 'GET')
    const object = objects.get(key)
    return object ? new Response(object.bytes, { headers: object.headers })
      : new Response(null, { status: 404 })
  }
  const never = () => assert.fail('wrong bucket reached transport')
  await assert.rejects(rehearse(options, production, never), /destination/)
  const receipt = await rehearse(options, {
    ...staging, THEOREM_CAD_R2_PUBLISH_ACCESS_KEY_ID: 'fake-writer',
    THEOREM_CAD_R2_PUBLISH_SECRET_ACCESS_KEY: 'fake-writer-secret',
  }, transport)
  await assert.rejects(verifyRehearsal(receipt, options, production, never), /destination/)
  const beforeRead = events.length
  const reader = {
    ...staging, THEOREM_CAD_R2_READ_ACCESS_KEY_ID: 'fake-reader',
    THEOREM_CAD_R2_READ_SECRET_ACCESS_KEY: 'fake-reader-secret',
  }
  const read = () => verifyRehearsal(receipt, options, reader, async (request) => {
    assert.match(request.headers.get('authorization'), /Credential=fake-reader\//)
    return transport(request)
  })
  await read()
  assert.equal(events.length - beforeRead, manifest.files.length + 2)
  assert.ok(events.slice(beforeRead).every(([method, key]) => method === 'GET' && key.startsWith('cad/v1/')))
  assert.ok([...objects.keys()].every((key) => key.startsWith('cad/v1/') || key.startsWith(receipt.rehearsal + '/')))
  const entry = receipt.entry
  for (const [record, key] of [
    ['mapping', `cad/v1/${unit}/inputs/${entry.inputId}.json`],
    ['manifest', `cad/v1/${unit}/${entry.releaseId}/manifest.json`],
  ]) {
    const object = objects.get(key)
    for (const [label, mutate, code] of [
      ['wrong content type', (item) => item.headers.set('content-type', 'text/plain'), 'object_metadata'],
      ['missing content type', (item) => item.headers.delete('content-type'), 'object_metadata'],
      ['wrong digest metadata', (item) => item.headers.set('x-amz-meta-sha256', '0'.repeat(64)), 'object_metadata'],
      ['missing digest metadata', (item) => item.headers.delete('x-amz-meta-sha256'), 'object_metadata'],
      ['encoded object', (item) => item.headers.set('content-encoding', 'gzip'), 'object_metadata'],
      ['altered bytes', (item) => { item.bytes = Buffer.concat([Buffer.from(item.bytes), Buffer.from(' ')]); },
        record === 'mapping' ? 'mapping_mismatch' : 'manifest_mismatch'],
    ]) {
      const altered = { bytes: object.bytes, headers: new Headers(object.headers) }
      mutate(altered)
      objects.set(key, altered)
      try {
        const actual = await read().then(() => 'accepted', (error) => error.code ?? error.name)
        console.log(unit, record, label, actual)
        if (actual !== code) failures.push(`${unit} ${record} ${label}: ${actual}`)
      } finally {
        objects.set(key, object)
      }
    }
  }
  await read()
  console.log(unit, receipt.entry.releaseId, 'rehearsal and independent readback passed')
}
assert.deepEqual(failures, [], "staging reader must refuse changed bytes and metadata")
