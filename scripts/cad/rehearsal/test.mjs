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
  await verifyRehearsal(receipt, options, {
    ...staging, THEOREM_CAD_R2_READ_ACCESS_KEY_ID: 'fake-reader',
    THEOREM_CAD_R2_READ_SECRET_ACCESS_KEY: 'fake-reader-secret',
  }, async (request) => {
    assert.match(request.headers.get('authorization'), /Credential=fake-reader\//)
    return transport(request)
  })
  assert.equal(events.length - beforeRead, manifest.files.length + 2)
  assert.ok(events.slice(beforeRead).every(([method, key]) => method === 'GET' && key.startsWith('cad/v1/')))
  assert.ok([...objects.keys()].every((key) => key.startsWith('cad/v1/') || key.startsWith(receipt.rehearsal + '/')))
  console.log(unit, receipt.entry.releaseId, 'rehearsal and independent readback passed')
}
