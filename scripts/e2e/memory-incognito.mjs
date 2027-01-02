// SOURCING: playwright-core through ./lib, as memory-discovery.mjs does.
//
// Words typed in Incognito are private for good: after the session ends, no
// history navigation or button can send them as an ordinary write. A second tab
// reads what Theorem actually stored.
//
//   the same stack as memory-discovery.mjs, then
//   E2E_DATA_DIR=<the same> node scripts/e2e/memory-incognito.mjs
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { UI } from './config.mjs'
import { composerInput } from './composer-input.mjs'
import { SHOTS, check, finish, log, open } from './lib.mjs'
import { sentBodies } from './sent-bodies.mjs'

const run = randomUUID().slice(0, 8)
const session = await open('/')
const { context, page } = session

/** Every write any tab makes that holds a private word and is not marked private. */
const leaks = []
let marker = ''
const writes = await sentBodies(context)
let read = 0
/** Judges what has been written since the last look. */
function judge() {
  for (const { method, path, body } of writes.slice(read)) {
    if (!marker || !`${path} ${body}`.includes(marker)) continue
    let privately = false
    try {
      privately = JSON.parse(body).incognito === true
    } catch {}
    if (!privately) leaks.push(`${method} ${path} ${body.slice(0, 120)}`)
  }
  read = writes.length
}

const incognito = () => page.locator('[data-incognito]').first()
const composer = () => composerInput(page)
const words = () => page.getByText(marker).filter({ visible: true })
const regenerate = () => page.getByRole('button', { name: 'Regenerate' })

async function say(text) {
  const replies = page.getByText('I have no saved record about that.')
  const before = await replies.count()
  await composer().click()
  await composer().fill(text)
  await composer().press('Enter')
  await replies.nth(before).waitFor()
}

/** What another tab reads from Theorem: the thread, and every title in the sidebar. */
async function elsewhere(url) {
  const other = await context.newPage()
  await other.goto(url, { waitUntil: 'domcontentloaded' })
  await composerInput(other).waitFor()
  await other.waitForTimeout(3000)
  const seen = await other.getByText(marker).count()
  const id = decodeURIComponent(new URL(url).pathname.split("/").pop())
  const stored = await other.evaluate(async (id) => {
    const response = await fetch(`/api/chat/v1/threads/${encodeURIComponent(id)}`)
    return response.ok ? response.text() : Promise.reject(new Error(String(response.status)))
  }, id)
  await other.close()
  return { seen, stored: stored.includes(marker) }
}

async function scenario(name, leave) {
  marker = `Private ${name} ${run}`
  const before = leaks.length
  await page.goto(`${UI}/`, { waitUntil: 'domcontentloaded' })
  await composer().waitFor()
  await page.getByRole('link', { name: /new chat/i }).or(page.getByRole('button', { name: /new chat/i })).first().click()
  await incognito().waitFor()
  await incognito().click()
  await say(marker)
  await page.waitForURL(/\/c\//)
  const url = page.url()
  log(name, 'sent privately on', new URL(url).pathname)

  await leave()
  await page.waitForTimeout(4000)
  await page.screenshot({ path: join(SHOTS, `incognito-${name}-back.png`) })
  check(`${name}: the private turn is gone when the thread is shown again`, (await words().count()) === 0)
  check(`${name}: the switch is off`, (await incognito().getAttribute('data-incognito')) === 'off')
  // Astra's step: whatever can still be pressed is pressed.
  const offered = await regenerate().count()
  check(`${name}: no Regenerate for the private turn`, offered === 0, `${offered} offered`)
  if (offered) {
    await regenerate().last().click()
    await page.waitForTimeout(6000)
  }
  const other = await elsewhere(url)
  check(`${name}: a second tab shows none of it`, other.seen === 0, `${other.seen} places`)
  check(`${name}: Theorem stored none of it`, !other.stored)
  judge()
  // The private turn itself was seen, or the check below would be blind.
  check(`${name}: the writes were read, the private turn among them`, writes.some((w) => w.path.endsWith('/messages') && w.body.includes(marker)))
  check(`${name}: no ordinary write held the words`, leaks.length === before, leaks.slice(before).join(' | '))
}

// Finding 1: Back ends the session, Forward returns to the thread.
await scenario('larch', async () => {
  await page.goBack()
  await page.waitForTimeout(1500)
  await page.goForward()
})

// The control: switch off and stay.
await scenario('willow', async () => {
  await incognito().click()
})

await finish(session)
