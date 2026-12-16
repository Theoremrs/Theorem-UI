// Uses only local guest identities and the published App. No chat admission.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { request } from 'playwright-core'
import { DATA_DIR, UI } from './config.mjs'
assert.equal(new URL(UI).hostname, 'localhost')
assert(DATA_DIR.endsWith('/e2e-observatory-v2'))
const path = '/api/chat/v1/study'
const guest = '/api/guest/v1/session'
const bootstrap = '/api/chat/v1/bootstrap'
const contexts = []
async function newClient() {
  const client = await request.newContext({
    baseURL: UI,
    extraHTTPHeaders: { origin: UI },
  })
  contexts.push(client)
  return client
}
const model = (azimuth) => ({
  study: {
    rows: [{ seed: 7, lower: false, azimuth, elevation: 36 }],
    cursor: 0,
  },
  flange: null,
})
try {
  const anonymous = await newClient()
  const { revision } = await (
    await anonymous.get('/api/publish/v1/public/immersive/join')
  ).json()
  assert(revision.startsWith('sha256:'))
  const scope = {
    'X-Theorem-Publication': 'join',
    'X-Theorem-Study-Revision': revision,
  }
  assert.equal((await anonymous.get(path, { headers: scope })).status(), 401)
  async function admit() {
    const c = await newClient()
    assert.equal((await c.post(guest, { data: {} })).status(), 201)
    const b = await (await c.get(bootstrap, { headers: scope })).json()
    assert(b.principalId?.startsWith('guest:') && b.tenantId && b.csrfToken)
    const headers = {
      ...scope,
      'X-Theorem-Expected-Tenant': b.tenantId,
      'X-Theorem-Expected-Principal': b.principalId,
    }
    return {
      get: (x = {}) => c.get(path, { headers: { ...headers, ...x } }),
      save: (expected, snapshot, x = {}) =>
        c.post(path, {
          headers: {
            ...headers,
            'X-CSRF-Token': b.csrfToken,
            'Idempotency-Key': randomUUID(),
            ...x,
          },
          data: { expected, snapshot },
        }),
      budget: async () => (await (await c.get(guest)).json()).guest.budget,
      identity: b.principalId,
    }
  }
  async function read(r) {
    const result = await r
    assert.equal(result.status(), 200)
    assert.equal(result.headers()['cache-control'], 'no-store')
    return result.json()
  }
  const a = await admit()
  assert.equal(await read(a.get()), null)
  const first = await read(a.save(null, model(315)))
  const b = await admit()
  assert(a.identity !== b.identity)
  assert.equal(await read(b.get()), null)
  assert.equal(
    (await b.get({ 'X-Theorem-Expected-Principal': a.identity })).status(),
    403,
  )
  assert.equal((await b.save(first.version, model(300))).status(), 409)
  assert.equal(await read(b.get()), null)
  console.log('PASS independent guests and refused mismatched identity')
  const choices = [300, 330]
  const writes = await Promise.all(
    choices.map((angle) => a.save(first.version, model(angle))),
  )
  assert.deepEqual(writes.map((r) => r.status()).sort(), [200, 409])
  const winner = writes.findIndex((r) => r.status() === 200)
  const next = await read(writes[winner])
  assert.notEqual(next.version, first.version)
  assert.deepEqual(next.snapshot, model(choices[winner]))
  assert.deepEqual(await read(a.save(first.version, next.snapshot)), next)
  assert.equal((await a.save(first.version, model(315))).status(), 409)
  assert.equal((await a.save(next.version, model(361))).status(), 422)
  assert.equal(
    (
      await a.get({ 'X-Theorem-Study-Revision': 'sha256:' + '0'.repeat(64) })
    ).status(),
    403,
  )
  assert.deepEqual(
    await read(a.get({ 'X-Theorem-Publication': 'theorem' })),
    next,
  )
  assert.deepEqual(await read(b.get()), null)
  for (const actor of [a, b]) {
    const budget = await actor.budget()
    assert.equal(budget.spentMicros + budget.heldMicros, 0)
  }
  console.log(
    'PASS one concurrent winner, exact retry, stale/invalid refusal, pinned alias read, no spend',
  )
} finally {
  await Promise.all(contexts.map((c) => c.dispose()))
}
