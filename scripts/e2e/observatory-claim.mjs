// Local stack only. Never record password fields or write authenticated browser state.
// With --live this sends one unique prompt, then deliberately expands its source.
import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'
import { ACCOUNT, UI } from './config.mjs'
mkdirSync('/tmp/obs-review', { recursive: true })
const site = 'http://127.0.0.1:4173/'
const live = process.argv.includes('--live')
if (
  new URL(UI).hostname !== 'localhost' ||
  process.env.E2E_IDENTITY === 'neon' ||
  (live && process.env.E2E_SCRIPTED_MODEL)
)
  throw Error('Requires local test identity and a live-mode stack')
const browser = await chromium.launch({ channel: 'chromium' })
const errors = []
const observed = []
const signedIn = async (p) => {
  await p
    .getByRole('button', { name: /sign in|continue/i })
    .first()
    .click()
  await p.locator('input[name="login"]').fill(ACCOUNT)
  await p
    .locator('input[name="password"]')
    .fill(randomBytes(12).toString('hex'))
  await p.getByRole('button', { name: 'Sign-in' }).click()
  await p.getByRole('button', { name: 'Continue' }).click()
  await p.waitForURL(
    (url) => url.origin === UI && !url.pathname.startsWith('/login'),
    { timeout: 90000 },
  )
  assert(!p.url().includes('signin_error'))
}
const app = (p) =>
  p.frameLocator('section[aria-label$="interactive version"] iframe')
const session = async (p) =>
  (await p.request.get(UI + '/api/guest/v1/session')).json()
async function fresh() {
  const p = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
  })
  p.setDefaultTimeout(60000)
  p.on('response', (r) => {
    const path = new URL(r.url()).pathname
    if (path.startsWith('/api/') && r.request().method() === 'POST')
      observed.push(path)
    if (r.status() >= 400) errors.push([path, r.status()])
  })
  p.on('pageerror', (e) => errors.push(e.name))
  return p
}
const keep = (p) =>
  p
    .getByRole('navigation', { name: 'Publication' })
    .getByRole('button', { name: /Keep|Retry|Save|Saving/ })
async function read(p, rev) {
  const r = await p.request.get(UI + '/api/chat/v1/study', {
    headers: {
      'X-Theorem-Publication': 'join',
      'X-Theorem-Study-Revision': rev,
    },
  })
  assert.equal(r.status(), 200)
  assert.equal(r.headers()['cache-control'], 'no-store')
  return r.json()
}
async function dimensions(p) {
  await app(p).locator('#switch').click()
  await p.getByRole('button', { name: 'Parameters', exact: true }).click()
  await p.getByText(/solved in/).waitFor()
  return p.getByRole('spinbutton', { name: /Diameter/i })
}
async function settle(p) {
  for (let n = 0; n < 90; n++) {
    const { guest } = await session(p)
    if (guest?.budget.spentMicros > 0 && !guest.budget.heldMicros)
      return guest.budget
    await p.waitForTimeout(1500)
  }
  throw Error('No settled debit from guest owner')
}
let p
try {
  p = await fresh()
  await p.goto(site)
  await p.locator('#toggle').click()
  await p.getByText('Long shadows', { exact: true }).click()
  await p.keyboard.press('Escape')
  assert.equal(
    await p.locator('#try').getAttribute('href'),
    UI + '/p/join#study=v1,7,300,30',
  )
  await p.locator('#try').click()
  const label = app(p).locator('#estimate')
  await label.waitFor()
  assert.match(await label.innerText(), /409\/1024/)
  const rev = new URL(p.url()).searchParams.get('revision')
  assert(rev?.startsWith('sha256:'))
  assert.equal(new URL(p.url()).hash, '')
  await p.reload({ waitUntil: 'domcontentloaded' })
  assert.match(await label.innerText(), /409\/1024/)
  await app(p).locator('#reset-study').click()
  await app(p).locator('#lower').click()
  assert.match(await label.innerText(), /289\/1024/)
  const diameter = await dimensions(p)
  await diameter.fill('163')
  await diameter.press('Enter')
  await p.getByRole('button', { name: 'Undo part edit' }).waitFor()
  await p.getByRole('button', { name: 'Parameters', exact: true }).click()
  await app(p).locator('#switch').click()
  assert.equal((await session(p)).guest, null)
  assert.deepEqual(observed, [])
  console.log('PASS passive handoff, reload and two local edits', rev)
  if (live) {
    const prompt =
      'In a 32 by 32 sample grid, a model square had 880 shaded samples before removing one floor and 289 afterward. What percentage of the whole square gained direct sun? Give the answer and arithmetic in one short sentence. No tools.'
    await p.locator('textarea[name="prompt"]').fill(prompt)
    await p.locator('textarea[name="prompt"]').press('Enter')
    const thread = p.locator('[data-surface-kind="thread"]')
    const answer = thread.locator('[data-role="assistant"]').last()
    await answer.waitFor({ timeout: 150000 })
    const budget = await settle(p)
    assert.match(await answer.innerText(), /57[.,]7|58\s?%/)
    console.log('PASS live answer and settlement', budget)
    await p.screenshot({ path: '/tmp/obs-review/answer.png' })
    await app(p).locator('#chapters [data-beat=expand]').click()
    await p.waitForTimeout(1200)
    await thread.locator('[data-role="user"]').last().hover()
    const from = await thread
      .locator('[data-drag-handle="user-message"]')
      .last()
      .boundingBox()
    const slot = await p
      .locator('[data-surface-kind="xanadu-branch"]')
      .boundingBox()
    assert(from && slot && slot.width)
    await p.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await p.mouse.down()
    await p.mouse.move(slot.x + slot.width / 2, slot.y + 40, { steps: 12 })
    const drop = await p
      .locator('[data-slot="xanadu-expand-target"]')
      .boundingBox()
    assert(drop)
    await p.mouse.move(drop.x + drop.width / 2, drop.y + drop.height / 2, {
      steps: 5,
    })
    await p.mouse.up()
    await p
      .locator('[data-slot="xanadu-side-rail"]')
      .waitFor({ timeout: 120000 })
    await p.waitForTimeout(1800)
    const expanded = await settle(p)
    assert(
      expanded.spentMicros > budget.spentMicros,
      'Expansion has not settled independently',
    )
    console.log('PASS expansion mounted and settled', expanded)
    await p.screenshot({ path: '/tmp/obs-review/expansion.png' })
    await app(p).locator('#chapters [data-beat=work]').click()
  } else {
    // Discard the first acknowledgement after the engine has received the write.
    await p.route(
      '**/api/chat/v1/study',
      async (route) => {
        if (route.request().method() !== 'POST') return route.continue()
        const accepted = await route.fetch()
        if (!accepted.ok()) return route.fulfill({ response: accepted })
        await route.abort()
      },
      { times: 1 },
    )
    await keep(p).click()
    await p.getByText('Not kept · Retry', { exact: true }).waitFor()
    const budget = (await session(p)).guest.budget
    assert.equal(budget.spentMicros + budget.heldMicros, 0)
  }
  const saved = await read(p, rev)
  assert.equal(saved.snapshot.flange.diameter, 163)
  assert.equal(saved.snapshot.study.rows.at(-1).lower, true)
  console.log('PASS guest readback')
  await keep(p).click()
  await p.waitForURL((url) => url.pathname === '/login')
  await p.getByText(/saved study, including/).waitFor()
  await signedIn(p)
  assert.equal(new URL(p.url()).pathname, '/p/join')
  const after = await session(p)
  assert.equal(after.signedIn, true)
  assert.equal(after.guest, null)
  assert(after.claimed?.targetProjectId)
  assert.equal(Boolean(after.claimed.primaryThreadId), live)
  const account = await read(p, rev)
  assert.deepEqual(account.snapshot, saved.snapshot)
  assert.equal(account.projectId, after.claimed.targetProjectId)
  console.log('PASS transfer receipt and account readback')
  await p.context().close()
  p = await fresh()
  await p.goto(site)
  await p.getByRole('link', { name: 'Sign up', exact: true }).click()
  await p.waitForURL(UI + '/login')
  await signedIn(p)
  assert(!new URL(p.url()).pathname.startsWith('/p/'))
  const direct = await session(p)
  assert(direct.signedIn && !direct.guest && !direct.claimed)
  console.log('PASS direct account link bypassed the demo')
  await p.goto(
    UI + '/p/join?revision=' + encodeURIComponent(rev) + '#study=v1,7,330,42',
    { waitUntil: 'domcontentloaded' },
  )
  assert.match(await app(p).locator('#estimate').innerText(), /289\/1024/)
  assert.equal(await (await dimensions(p)).inputValue(), '163')
  if (live)
    await p
      .locator('[data-surface-kind="thread"] [data-role="user"]')
      .first()
      .waitFor()
  await p.screenshot({ path: '/tmp/obs-review/reopened.png' })
  if (!live)
    assert(!observed.some((path) => /\/(run|messages|threads)$/.test(path)))
  console.log('PASS new browser restored the same study and flange')
  assert.deepEqual(errors, [])
} catch (e) {
  console.error(
    'Failure path',
    p && new URL(p.url()).pathname,
    errors,
    observed.filter((u) => u === '/api/chat/v1/study').length,
    'study writes',
  )
  if (p && new URL(p.url()).pathname === '/p/join')
    await p
      .screenshot({ path: '/tmp/obs-review/claim-failure.png' })
      .catch(() => {})
  console.error(
    e.message
      .split('\n')
      .slice(0, 3)
      .join('\n')
      .replace(/https?:\/\/\S+/g, '[redacted]'),
    e.stack?.match(/observatory-claim.mjs:\d+/)?.[0],
  )
  process.exitCode = 1
} finally {
  await browser.close()
}
