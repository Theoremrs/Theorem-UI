// A second, isolated Theorem node started with --local-node, a disposable
// home, and a fixture person token supplied by descriptor. The signed-in
// browser belongs to the ordinary E2E stack on another origin.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { STANDIN, UI } from './config.mjs'
import { SHOTS, check, finish, open } from './lib.mjs'

const node = new URL(process.env.E2E_PAIRED_NODE ?? 'http://127.0.0.1:39624')
const fixture = process.env.E2E_PAIRED_FIXTURE
assert(fixture, 'E2E_PAIRED_FIXTURE must name the disposable node fixture')
assert.equal(node.hostname, '127.0.0.1')
assert.equal(node.protocol, 'http:')
const token = readFileSync(join(fixture, 'person.fixture'), 'utf8').trim()
const api = '/api/memory/v1'
const pairings = `${api}/sources/pairings`
const fixtureText = 'I always use pnpm for installs, never npm.'

async function native(path, { method = 'GET', body } = {}) {
  return fetch(new URL(path, node), {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body && JSON.stringify(body),
    redirect: 'error',
  })
}

const session = await open('/settings/connections')
const { page } = session
const button = (name) => page.getByRole('button', { name, exact: true }).first()
const seen = []
page.on('request', (request) => {
  const url = new URL(request.url())
  seen.push(request.allHeaders().then((headers) => ({
    origin: url.origin,
    path: url.pathname,
    url: request.url(),
    method: request.method(),
    body: request.postData() ?? '',
    headers,
  })))
})

const includes = (text, canary) => {
  try {
    if (decodeURIComponent(text).includes(canary)) return true
  } catch {}
  return text.includes(canary)
}

try {
  await button('Pair Sources').waitFor()
  const issued = await native(pairings, { method: 'POST', body: { origin: UI } })
  if (process.env.E2E_PAIRED_EXPECT_OLD === '1') {
    const ordinary = await native(`${api}/sources/adapters`)
    check('the earlier node serves ordinary Sources', ordinary.status === 200)
    check('the earlier node cannot issue a Sources pairing', [404, 405].includes(issued.status))
    await finish(session)
  }
  assert.equal(issued.status, 200, 'the local owner can issue a Sources code')
  const { code } = await issued.json()
  await page.getByLabel('Local Sources node').fill(node.origin)
  await page.getByLabel('Sources pairing code').fill(code)
  await button('Pair Sources').click()
  await button('Disconnect browser').waitFor()
  const active = await native(pairings)
  assert.equal(active.status, 200)
  const { pairings: connected } = await active.json()
  assert.equal(connected.length, 1)
  assert.equal(connected[0].origin, UI)
  check('browser redemption created one local owner lease', true)

  await page.getByRole('link', { name: 'Import context', exact: true }).click()
  await page.getByText('Open in the Index', { exact: true }).click()
  await button('Next').click()
  const pairedChoice = page.getByRole('button', { name: /^Paired computer/ })
  await pairedChoice.click()
  await button('Next').click()
  await button('Preview source').click()
  await page.getByText(fixtureText, { exact: false }).first().waitFor()
  await page.screenshot({ path: join(SHOTS, 'm14-paired-preview.png') })
  check('the coding-only preview read the disposable local history', true)

  await button('Connect source').click()
  await button('See your sources').click()
  await page.getByRole('button', { name: /Claude Code/ }).first().waitFor()
  const localList = await native(`${api}/sources`)
  assert.equal(localList.status, 200)
  const { sources: local } = await localList.json()
  assert.equal(local.length, 1)
  assert.equal(local[0].processingMode, 'paired_device')
  const hosted = await session.context.request.get(`${UI}${api}/sources`)
  assert.equal(hosted.status(), 200)
  assert.deepEqual((await hosted.json()).sources, [])
  check('the paired source was stored on the paired node only', true)

  await page.getByRole('button', { name: /^Actions for/ }).first().click()
  await page.getByRole('menuitem', { name: 'Pause', exact: true }).click()
  await page.getByText('Paused', { exact: true }).first().waitFor()
  const paused = await native(`${api}/sources`)
  assert.equal(paused.status, 200)
  assert.equal((await paused.json()).sources[0].status, 'paused')
  check('the browser control changed the local source', true)

  const revoked = await native(`${pairings}/${connected[0].id}`, { method: 'DELETE' })
  assert.equal(revoked.status, 204)
  await page.getByText('Local Sources are unavailable', { exact: false }).waitFor()
  await page.getByRole('button', { name: /Claude Code/ }).first().waitFor({ state: 'hidden' })
  await page.screenshot({ path: join(SHOTS, 'm14-paired-disconnected.png') })
  const recorded = await Promise.all(seen)
  const localWrites = recorded.filter((row) =>
    row.origin === node.origin && row.method === 'POST' && /\/sources\/(preview|connect|[^/]+\/control)$/.test(row.path),
  )
  const lease = localWrites[0]?.headers['x-theorem-source-pairing']
  assert(lease, 'the browser used scoped local authority')
  check('preview, connect and control used only scoped pairing authority',
    localWrites.length === 3 && localWrites.every(({ headers }) =>
      headers['x-theorem-source-pairing'] === lease && !headers.authorization && !headers.cookie,
    ))

  const canaries = [
    code, lease, token, local[0].id, connected[0].id,
    fixtureText, 'This made-up personal planning text should stay on this machine.',
    '/made-up/workshop',
  ]
  const sent = (row, values) =>
    [row.url, row.body, JSON.stringify(row.headers)].some((part) =>
      values.some((value) => includes(part, value)),
    )
  const hostedRequests = recorded.filter((row) => row.origin !== node.origin)
  check('no local IDs, content, code or lease crossed the hosted request boundary',
    hostedRequests.every((row) => !sent(row, canaries) &&
      !(row.method === 'POST' && /\/memory\/v1\/sources\/(preview|connect|[^/]+\/control)$/.test(row.path))),
  )
  const redeem = recorded.filter((row) => row.origin === node.origin && row.path.endsWith('/pairing/redeem'))
  check('the one-time code was used only to redeem and the owner token stayed out of the browser',
    redeem.length === 1 && includes(redeem[0].body, code) &&
    recorded.every((row) => !sent(row, [token]) && (row === redeem[0] || !sent(row, [code]))),
  )

  const providerLog = await (await fetch(`${STANDIN}/__requests`)).text()
  check('the hosted model stand-in received no local fixture text', canaries.every(
    (value) => !includes(providerLog, value),
  ))

  const browserState = JSON.stringify(await session.context.storageState({ indexedDB: true }))
  const pageState = JSON.stringify(await page.evaluate(async () => {
    const entries = []
    for (const name of await caches.keys()) {
      const cache = await caches.open(name)
      for (const request of await cache.keys()) {
        const response = await cache.match(request)
        entries.push([request.url, [...request.headers], await response?.text()])
      }
    }
    return { url: location.href, session: { ...sessionStorage }, entries }
  }))
  check('the browser did not persist the code, lease or paired content',
    [browserState, pageState].every((state) => canaries.every((value) => !includes(state, value))),
  )

} catch (error) {
  check('paired Sources browser journey', false, String(error).split('\n')[0])
  await page.screenshot({ path: join(SHOTS, 'm14-paired-failure.png') }).catch(() => undefined)
}
await finish(session)
