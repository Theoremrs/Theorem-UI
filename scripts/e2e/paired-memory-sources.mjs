// A second, isolated Theorem node started with --local-node, a disposable
// home, and a fixture person token supplied by descriptor. The signed-in
// browser belongs to the ordinary E2E stack on another origin.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { STANDIN, UI } from './config.mjs'
import { cursorSession, cursorText, openCursorWal } from './cursor-wal-fixture.mjs'
import { SHOTS, check, finish, open } from './lib.mjs'

const node = new URL(process.env.E2E_PAIRED_NODE ?? 'http://127.0.0.1:39624')
const fixture = process.env.E2E_PAIRED_FIXTURE
assert(fixture, 'E2E_PAIRED_FIXTURE must name the disposable node fixture')
assert.equal(node.hostname, '127.0.0.1', 'E2E_PAIRED_NODE must target loopback 127.0.0.1')
assert.equal(node.protocol, 'http:', 'E2E_PAIRED_NODE must use http:')
const token = readFileSync(join(fixture, 'person.fixture'), 'utf8').trim()
const api = '/api/memory/v1'
const pairings = `${api}/sources/pairings`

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

async function waitForInitialRun(runId) {
  assert(typeof runId === 'string' && runId.length > 0, 'the paired connect must return an initial run')
  for (let attempt = 0; attempt < 90; attempt++) {
    const response = await native(`${api}/runs/${encodeURIComponent(runId)}/events`)
    assert.equal(response.status, 200, 'the local owner can inspect the initial run')
    const payload = await response.json()
    assert.equal(typeof payload?.completed, 'boolean', 'run events response must report a boolean completed flag')
    if (payload.completed) return
    await delay(1_000)
  }
  assert.fail('the paired source did not complete its initial run')
}

const session = await open('/settings/connections')
const { page } = session
const button = (name) => page.getByRole('button', { name, exact: true }).first()
const seen = []
let headerReadFailures = 0
let collecting = true
const onRequest = (request) => {
  if (!collecting) return
  const url = new URL(request.url())
  seen.push(
    request.allHeaders().then(
      (headers) => ({
        origin: url.origin,
        path: url.pathname,
        url: request.url(),
        method: request.method(),
        body: request.postData() ?? '',
        headers,
      }),
      () => {
        headerReadFailures += 1
        return null
      },
    ),
  )
}
page.on('request', onRequest)

async function drainSeen({ stop = false } = {}) {
  if (stop && collecting) {
    collecting = false
    page.off('request', onRequest)
  }
  let settled = 0
  const recorded = []
  while (settled < seen.length) {
    const batch = seen.slice(settled)
    settled = seen.length
    const rows = await Promise.all(batch)
    for (const row of rows) {
      if (row) recorded.push(row)
    }
  }
  return recorded
}

const includes = (text, canary) => {
  try {
    if (decodeURIComponent(text).includes(canary)) return true
  } catch {}
  return text.includes(canary)
}

function safeFailure(error) {
  if (error instanceof assert.AssertionError && !error.generatedMessage) {
    return error.message
  }
  const firstLine = String(error?.message ?? error).split('\n')[0]
  return error?.name ? `${error.name}: ${firstLine}` : firstLine
}

let wal
try {
  await button('Pair Sources').waitFor()
  const issued = await native(pairings, { method: 'POST', body: { origin: UI } })
  if (process.env.E2E_PAIRED_EXPECT_OLD === '1') {
    const ordinary = await native(`${api}/sources/adapters`)
    check('the earlier node serves ordinary Sources', ordinary.status === 200)
    check('the earlier node cannot issue a Sources pairing', [404, 405].includes(issued.status))
    await drainSeen({ stop: true })
    await finish(session)
  }
  assert.equal(issued.status, 200, 'the local owner can issue a Sources code')
  wal = openCursorWal(fixture)
  wal.assertOnlyInWal()
  const { code } = await issued.json()
  assert(typeof code === 'string' && code.length > 0, 'issued Sources pairing response must include a non-empty code')
  await page.getByLabel('Local Sources node').fill(node.origin)
  await page.getByLabel('Sources pairing code').fill(code)
  await button('Pair Sources').click()
  await button('Disconnect browser').waitFor()
  const active = await native(pairings)
  assert.equal(active.status, 200, 'the local owner can list active Sources pairings')
  const { pairings: connected } = await active.json()
  assert(Array.isArray(connected), 'active Sources pairings response must include a pairings array')
  assert.equal(connected.length, 1, 'browser redemption must register exactly one active pairing')
  assert(typeof connected[0]?.id === 'string' && connected[0].id.length > 0, 'active pairing must include a string id')
  assert.equal(connected[0].origin, UI, 'active pairing origin must match the UI origin')
  check('browser redemption created one local owner lease', true)

  await page.getByRole('link', { name: 'Import context', exact: true }).click()
  await page.getByText('Open in the Index', { exact: true }).click()
  await button('Next').click()
  const pairedChoice = page.getByRole('button', { name: /^Paired computer/ })
  await pairedChoice.click()
  await button('Back').click()
  const cursorRadio = page.getByRole('radio', { name: 'Cursor', exact: true })
  await page.locator('label', { has: cursorRadio }).click()
  await page.getByRole('radio', { name: 'Cursor', exact: true, checked: true }).waitFor({ state: 'attached' })
  assert.equal(await cursorRadio.isChecked(), true, 'selecting Cursor must check its radio input')
  await button('Next').click()
  await button('Next').click()
  wal.assertOnlyInWal()
  await button('Preview source').click()
  await page.getByText(cursorText, { exact: false }).first().waitFor()
  wal.assertOnlyInWal()
  await page.screenshot({ path: join(SHOTS, 'm14-paired-preview.png') })
  check('the paired Cursor preview read the committed WAL with its writer still open', true)

  const [connectResponse] = await Promise.all([
    page.waitForResponse((response) =>
      response.request().method() === 'POST' && response.url() === `${node.origin}${api}/sources/connect`),
    button('Connect source').click(),
  ])
  assert.equal(connectResponse.status(), 201, 'the browser can connect the paired Cursor source')
  const { connection: connectedSource, initialRunId } = await connectResponse.json()
  assert.equal(
    connectedSource?.adapter,
    'cursor-desktop',
    'paired connect response must return the cursor-desktop connection',
  )
  assert.equal(
    connectedSource?.processingLocation,
    'paired_device',
    'paired connect response must report paired_device processingLocation',
  )
  await button('See your sources').click()
  await page.getByRole('button', { name: /\bCursor\b/ }).first().waitFor()
  await waitForInitialRun(initialRunId)
  wal.assertOnlyInWal()
  const localList = await native(`${api}/sources`)
  assert.equal(localList.status, 200, 'the local owner can list local Sources')
  const { sources: local } = await localList.json()
  assert(Array.isArray(local), 'local Sources response must include a sources array')
  assert.equal(local.length, 1, 'paired local node must hold exactly one connected source')
  assert(typeof local[0]?.id === 'string' && local[0].id.length > 0, 'local source must include a string id')
  assert.equal(local[0].adapter, 'cursor-desktop', 'local source adapter must be cursor-desktop')
  assert.equal(local[0].processingLocation, 'paired_device', 'local source processingLocation must be paired_device')
  assert.equal(local[0].counts?.filed, 1, 'the initial run filed the WAL-only Cursor session')
  const hosted = await session.context.request.get(`${UI}${api}/sources`)
  assert.equal(hosted.status(), 200, 'the hosted UI can list hosted Sources')
  const hostedBody = await hosted.json()
  assert(Array.isArray(hostedBody?.sources), 'hosted Sources response must include a sources array')
  assert.equal(hostedBody.sources.length, 0, 'hosted node must hold zero sources after paired connect')
  check('the WAL session was filed on the paired node only while its writer remained open', true)

  await page.getByRole('button', { name: /^Actions for/ }).first().click()
  await page.getByRole('menuitem', { name: 'Pause', exact: true }).click()
  await page.getByText('Paused', { exact: true }).first().waitFor()
  const paused = await native(`${api}/sources`)
  assert.equal(paused.status, 200, 'the local owner can re-read local Sources after pause')
  const { sources: pausedSources } = await paused.json()
  assert(Array.isArray(pausedSources) && pausedSources.length === 1, 'paused local Sources response must hold one source')
  assert.equal(pausedSources[0]?.status, 'paused', 'paused local source status must be paused')
  check('the browser control changed the local source', true)

  const revoked = await native(`${pairings}/${connected[0].id}`, { method: 'DELETE' })
  assert.equal(revoked.status, 204, 'the local owner can revoke the active Sources pairing')
  await page.getByText('Local Sources are unavailable', { exact: false }).waitFor()
  await page.getByRole('button', { name: /\bCursor\b/ }).first().waitFor({ state: 'hidden' })
  await page.screenshot({ path: join(SHOTS, 'm14-paired-disconnected.png') })
  const recorded = await drainSeen({ stop: true })
  check(
    'all browser request headers were collected for boundary inspection',
    headerReadFailures === 0 && recorded.length > 0,
    headerReadFailures ? `${headerReadFailures} header read(s) failed` : '',
  )
  assert.equal(
    headerReadFailures,
    0,
    `failed to collect headers for ${headerReadFailures} browser request(s)`,
  )
  const localWrites = recorded.filter((row) =>
    row.origin === node.origin && row.method === 'POST' && /\/sources\/(preview|connect|[^/]+\/control)$/.test(row.path),
  )
  const lease = localWrites[0]?.headers['x-theorem-source-pairing']
  assert(typeof lease === 'string' && lease.length > 0, 'the browser used scoped local authority')
  check('preview, connect and control used only scoped pairing authority',
    localWrites.length === 3 && localWrites.every(({ headers }) =>
      headers['x-theorem-source-pairing'] === lease && !headers.authorization && !headers.cookie,
    ))

  const stale = await fetch(new URL(`${api}/sources`, node), {
    headers: { Origin: UI, 'X-Theorem-Source-Pairing': lease },
    redirect: 'error',
  })
  check('the disconnected pairing cannot read the Cursor source',
    stale.status === 403 && (await stale.json()).code === 'source_pairing_refused')

  const canaries = [
    code, lease, token, local[0].id, connected[0].id,
    cursorText, cursorSession, wal.path, 'I always use pnpm for installs, never npm.',
    'This made-up personal planning text should stay on this machine.',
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
  check('paired Sources browser journey', false, safeFailure(error))
  await page.screenshot({ path: join(SHOTS, 'm14-paired-failure.png') }).catch(() => undefined)
} finally {
  wal?.close()
  await drainSeen({ stop: true })
}
await finish(session)
