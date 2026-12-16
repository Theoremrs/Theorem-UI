// Isolated local stack only. Check the extracted source against every alias,
// then exercise conditional rollback and forward activation on one alias.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { request } from 'playwright-core'
import { DATA_DIR, UI } from './config.mjs'

assert.equal(new URL(UI).hostname, 'localhost')
assert(DATA_DIR.endsWith('/e2e-observatory-v2'))
const source = readFileSync(process.argv[2])
const expected = 'sha256:' + createHash('sha256').update(source).digest('hex')
const previous =
  'sha256:d76ef1a78f5906e5ff0fac19395fca7daab15bde4bef00010f986cb1492547db'
const owner = await request.newContext({
  baseURL: UI,
  storageState: join(DATA_DIR, 'browser-state.json'),
})
const anon = await request.newContext({ baseURL: UI })
const root = '/api/publish/v1/'
async function get(ctx, path) {
  const result = await ctx.get(path)
  assert.equal(result.status(), 200, path + ' ' + result.status())
  return result.json()
}
async function read(slug, revision, digest) {
  const projection = await get(
    anon,
    root +
      'public/immersive/' +
      slug +
      (revision ? '/revisions/' + encodeURIComponent(revision) : ''),
  )
  const actual =
    'sha256:' +
    createHash('sha256').update(projection.artifact.source).digest('hex')
  assert.equal(actual, digest)
  assert.equal(projection.artifact.sourceDigest, digest)
  assert.equal(projection.slug, slug)
  if (revision) assert.equal(projection.revision, revision)
  return projection
}
try {
  const { csrfToken } = await get(owner, '/api/chat/v1/bootstrap')
  assert(csrfToken)
  for (const slug of ['join', 'theorem', 'theorem-landing']) {
    const endpoint = root + 'immersive/' + slug
    const { pointer, revisions } = await get(owner, endpoint)
    const current = await read(slug, undefined, expected)
    const earlier = revisions.find((r) => r.sourceDigest === previous)
    assert(earlier)
    assert.equal(current.revision, pointer.active)
    const old = await read(slug, earlier.revision, previous)
    assert.deepEqual(current.grants, old.grants)
    console.log(
      'PASS public byte digest, 1.1 pin and grants',
      slug,
      current.revision,
    )
    if (slug !== 'theorem-landing' || !process.argv.includes('--rollback'))
      continue
    assert.equal(pointer.previous, earlier.revision)
    async function move(action, data) {
      const res = await owner.post(endpoint + '/' + action, {
        headers: { 'X-CSRF-Token': csrfToken, 'Idempotency-Key': randomUUID() },
        data,
      })
      assert.equal(res.status(), 200, action + ' ' + res.status())
      return (await res.json()).pointer.active
    }
    const restored = await move('rollback', {
      expectedActive: current.revision,
    })
    try {
      assert.equal(restored, earlier.revision)
      await read(slug, undefined, previous)
      await read(slug, current.revision, expected)
    } finally {
      assert.equal(
        await move('activate', {
          revision: current.revision,
          expectedActive: earlier.revision,
        }),
        current.revision,
      )
    }
    await read(slug, undefined, expected)
    console.log('PASS rollback, pinned read during rollback, reactivation')
  }
} finally {
  await owner.dispose()
  await anon.dispose()
}
