// A paste is never lost. In a person's order of steps (reload the page, New > Note, click into the note, paste lines) the
// lines must be drawn, then held by the server, in order. Two ways of going about it, since a person is not always
// patient:
//   seen   waits until the new note's own page is open, then clicks and pastes
//   quick  clicks into the first editor that shows, as soon as one does (the old note's, until the new one replaces it),
//          then pastes at once
// Each run says where the lines went: `kept` (drawn and held by the server, in order), `elsewhere` (held by the note that
// was open before, because the click and the paste landed there), `partial`, or `lost` (nowhere). `kept` and `elsewhere`
// leave the text somewhere a person finds it; `lost` and `partial` are faults.
//
//   node scripts/e2e/notes-paste-after-reload.mjs
//   PASTE_RUNS=30 PASTE_LINES=60 PASTE_VARIANTS=seen,quick PASTE_CPU=4 node scripts/e2e/notes-paste-after-reload.mjs
// A paste the server does not hold within PASTE_WAIT_MS (45 s) is waited for another PASTE_LATE_MS (120 s), with what the page's
// own chip says at the first miss. Held by then, it is `late` (slow, not lost: the chip says whether the page was still sending
// it); held never, it is `lost`, and the chip says whether the page still meant to send it.
// PASTE_CPU slows the page by that factor (Chromium's CPU throttle), as a busy machine does. A step that cannot be done at all
// (a click that finds nothing to click for a minute) is a run of its own kind, `stuck`, and a fault too.
import { Buffer } from 'node:buffer'
import { execSync } from 'node:child_process'
import * as A from '@automerge/automerge'
import { UI } from './config.mjs'
import { READ, open } from './lib.mjs'

const env = (name, fallback) => process.env[name] ?? fallback
const RUNS = Number(env('PASTE_RUNS', '30'))
const LINES = Number(env('PASTE_LINES', '60'))
const CPU = Number(env('PASTE_CPU', '1'))
const WAIT = Number(env('PASTE_WAIT_MS', '45000'))
const LATE = Number(env('PASTE_LATE_MS', '120000'))
const VARIANTS = env('PASTE_VARIANTS', 'seen,quick').split(',')
const EDITABLE = '[data-note-engine]:visible .note-engine__holder:not([inert]) .ce-block [contenteditable="true"]'
const load = () => execSync('uptime').toString().match(/load averages?: ([\d.]+)/)?.[1] ?? '?'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const CHIPS = { Saved: 'saved', Edited: 'pending', 'Saving…': 'saving', 'Changed elsewhere': 'conflict', 'Not saved': 'error' }
/** What the note's own save chip says now (the page may be busy: a read that cannot be made says so). */
const chip = (page) =>
  page.evaluate((labels) => {
    for (const span of document.querySelectorAll('span.shrink-0.text-xs')) {
      const label = labels[span.textContent.trim()]
      if (label !== undefined && span.getClientRects().length > 0) return label
    }
    return 'none'
  }, CHIPS).catch(() => 'unreadable')

const session = await open('/notes')
const { page, context } = session
page.setDefaultTimeout(60_000)
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: UI }).catch(() => {})
await page.getByRole('toolbar', { name: 'Notes tools' }).waitFor(READ)
if (CPU > 1) await (await context.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: CPU })

/** What the server holds for a note: its page's text in the order the page shows it (the server's own projection). */
async function held(id) {
  const response = await context.request.get(`${UI}/api/documents/v2/documents/${encodeURIComponent(id)}?schema=theorem-document/2`, READ)
  if (!response.ok()) return { bytes: '', order: '' }
  const body = await response.json()
  // The page's own bytes are what is held; its projection says the order. Both are asked, so a projection that
  // lags the bytes cannot hide a line.
  const bytes = JSON.stringify(A.toJS(A.load(new Uint8Array(Buffer.from(body.canonical.bytesBase64, 'base64')))))
  return { bytes, order: body.markdownProjection ?? '' }
}
/** How many of the run's lines `text` holds, and whether they are in order. */
function found(held, tag) {
  let count = 0
  let at = -1
  let ordered = true
  for (let i = 0; i < LINES; i += 1) {
    if (!held.bytes.includes(`${tag}-${i};`)) continue
    count += 1
    const place = held.order.indexOf(`${tag}-${i};`)
    if (place < 0 || place < at) ordered = false
    at = place
  }
  return { count, ordered }
}
const results = []
const openNoteId = () => decodeURIComponent(new URL(page.url()).pathname.split('/')[2] ?? '')

for (const variant of VARIANTS) {
  for (let run = 0; run < RUNS; run += 1) {
    const tag = `r${variant[0]}${run}x${Math.random().toString(36).slice(2, 6)}`
    try {
      const text = Array.from({ length: LINES }, (_, i) => `${tag}-${i}; the quick brown fox jumps over the lazy dog`).join('\n')
      // The person reloads the page and waits for the note it shows.
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.getByRole('toolbar', { name: 'Notes tools' }).waitFor(READ)
      await page.locator(EDITABLE).first().waitFor(READ)
      const before = openNoteId()
      await sleep(Math.floor(Math.random() * 600))
      const [response] = await Promise.all([
        page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/documents/v2/documents', READ),
        (async () => {
          await page.getByRole('toolbar', { name: 'Notes tools' }).getByRole('button', { name: 'New', exact: true }).click()
          await page.getByRole('menuitem', { name: 'Note', exact: true }).click()
        })(),
      ])
      const created = await response.json()
      const { documentId: id } = created.document ?? created.summary ?? created
      if (variant === 'seen') {
        await page.waitForURL((url) => decodeURIComponent(url.pathname) === `/notes/${id}`, READ)
        await page.locator(EDITABLE).first().waitFor(READ)
        await sleep(300)
      }
      await page.locator(EDITABLE).first().click()
      await page.evaluate((lines) => navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([lines], { type: 'text/plain' }) })]), text)
      await page.keyboard.press('ControlOrMeta+v')
      // Drawn in the page that is open now?
      const drawn = await page
        .waitForFunction(([marker, last]) => document.body.innerText.includes(`${marker}-${last};`), [tag, LINES - 1], { timeout: 20_000 })
        .then(() => true, () => false)
      // Held by the server: in the new note, or in the one that was open before.
      let inNew = { count: 0, ordered: true }
      let inOld = { count: 0, ordered: true }
      const wait = async (ms) => {
        const until = Date.now() + ms
        while (Date.now() < until) {
          inNew = found(await held(id), tag)
          inOld = before === '' || before === id ? inNew : found(await held(before), tag)
          if (inNew.count === LINES || inOld.count === LINES) return true
          await sleep(1000)
        }
        return false
      }
      const started = Date.now()
      let arrived = await wait(WAIT)
      let chipAtMiss = null
      let lateMs = null
      if (!arrived && LATE > 0) {
        chipAtMiss = await chip(page)
        arrived = await wait(LATE)
        if (arrived) lateMs = Date.now() - started
      }
      const outcome =
        lateMs !== null ? 'late'
        : inNew.count === LINES && inNew.ordered ? 'kept'
        : inOld.count === LINES && inOld.ordered ? 'elsewhere'
        : inNew.count + inOld.count > 0 ? 'partial'
        : 'lost'
      if (outcome !== 'kept' && outcome !== 'elsewhere') {
        results.push({ variant, run, outcome, drawn, inNew: inNew.count, inOld: inOld.count, chipAtMiss, chipAtEnd: await chip(page), lateMs, load: load() })
        console.log(JSON.stringify(results.at(-1)))
        continue
      }
      results.push({ variant, run, outcome, drawn, inNew: inNew.count, inOld: inOld.count, load: load() })
      console.log(JSON.stringify(results.at(-1)))
    } catch (error) {
      results.push({ variant, run, outcome: 'stuck', step: String(error.message).split('\n')[0].slice(0, 160), load: load() })
      console.log(JSON.stringify(results.at(-1)))
    }
  }
}

console.log('\nvariant  outcome    runs')
for (const variant of VARIANTS)
  for (const outcome of ['kept', 'late', 'elsewhere', 'partial', 'lost', 'stuck'])
    console.log(variant.padEnd(8), outcome.padEnd(10), results.filter((r) => r.variant === variant && r.outcome === outcome).length)
const faults = results.filter((r) => r.outcome === 'partial' || r.outcome === 'lost' || r.outcome === 'stuck')
console.log(faults.length === 0 ? 'No paste was lost' : `FAILED: ${faults.length} of ${results.length} pastes lost, partial or stuck`)
console.log([...new Set(session.problems)].length ? `Errors seen:\n  ${[...new Set(session.problems)].join('\n  ')}` : 'No page or API errors')
await session.browser.close()
process.exit(faults.length === 0 ? 0 : 1)
