// Does a reload lose an edit? One edit, one reload at a chosen moment of the edit's journey, on a machine made slow
// on purpose; what the page and the server hold afterwards, and what the chip said when the page went.
//
//   node scripts/e2e/notes-reload.mjs
//   RELOAD_ACTIONS=text,undo RELOAD_STAGES=typed,written RELOAD_RUNS=20 RELOAD_CPU=4 node scripts/e2e/notes-reload.mjs
//
// The journey of an edit, and the moment each stage reloads the page:
//   typed     the keys are in Editor.js; the binding has not been asked to write them yet
//   written   the page session has it; the device's store has not answered for it (the store's worker is held)
//   logged    the device's outbox has it; the push has not left (the push is held at the network)
//   sent      the push is out and unanswered (held, then dropped with the page)
//   lost      the push reached the server and its answer was lost
//   kept      the chip says Saved (the control: this must never lose)
// Slowing, so a stage is long enough to reload in: RELOAD_CPU (Chromium's CPU throttle), RELOAD_STORE_MS (every
// message to the device store's worker waits this long) and RELOAD_JITTER (a random wait, up to this many ms,
// before the reload).
//
// Actions: text (typed into a paragraph), insert (a divider block), embed (the Gallery view of a collection
// card), undo (typed text, saved, then undone), move (typed text, then another note opened in the same app).
// Each run prints one line; the table at the end counts kept / lost, and the chips seen at the reload.
import { createRequire } from 'node:module'
import { UI } from './config.mjs'
import { READ, open } from './lib.mjs'

const A = createRequire(import.meta.url)('@automerge/automerge')
const env = (name, fallback) => process.env[name] ?? fallback
const list = (name, all) => (env(name, '') ? env(name, '').split(',') : all)
const ACTIONS = list('RELOAD_ACTIONS', ['text', 'insert', 'embed', 'undo', 'move'])
const STAGES = list('RELOAD_STAGES', ['typed', 'written', 'logged', 'sent', 'lost', 'kept'])
const RUNS = Number(env('RELOAD_RUNS', '20'))
/** How many runs a stage gets: the stages where timing decides get RELOAD_RUNS, the controls fewer. */
const RUNS_OF = { lost: Math.ceil(RUNS / 2), kept: Math.ceil(RUNS / 3) }
const CPU = Number(env('RELOAD_CPU', '1'))
const STORE_MS = Number(env('RELOAD_STORE_MS', '0'))
const JITTER = Number(env('RELOAD_JITTER', '0'))
const PARALLEL = Number(env('RELOAD_PARALLEL', '1'))
const EDITABLE = '[data-note-engine]:visible .note-engine__holder:not([inert]) .ce-block [contenteditable="true"]'
const PARAGRAPH = '[data-note-engine]:visible .note-engine__holder:not([inert]) .ce-paragraph'

/** The page side of the probe: the store worker's gate, and what the chip says (read from the page, as a person reads it). */
const INSTRUMENT = (storeMs) => {
  window.__f7 = { storeHold: false, held: [], storeMs }
  const Native = window.Worker
  if (storeMs >= 0) window.Worker = class extends Native {
    constructor(url, options) {
      super(url, options)
      const post = this.postMessage.bind(this)
      this.postMessage = (...args) => {
        const state = window.__f7
        if (state.storeHold) return void state.held.push(args)
        if (state.storeMs > 0) return void setTimeout(() => post(...args), state.storeMs)
        post(...args)
      }
    }
  }
  const LABELS = { Saved: 'saved', Edited: 'pending', 'Saving…': 'saving', 'Changed elsewhere': 'conflict', 'Not saved': 'error' }
  window.__f7.chip = () => {
    for (const span of document.querySelectorAll('span.shrink-0.text-xs')) {
      const label = LABELS[span.textContent.trim()]
      if (label !== undefined && span.getClientRects().length > 0) return label
    }
    return 'none'
  }
}

const chip = (page) => page.evaluate(() => window.__f7?.chip?.() ?? '?').catch(() => '?')

async function worker(index, jobs, results) {
  const s = await open('/notes')
  const state = await s.context.storageState()
  let page
  let context
  let cdp
  let dialogs = 0
  const gate = { mode: 'pass', held: [], seen: 0 }
  /**
   * A device of its own for every run: the account's database and localStorage are emptied (from a page that
   * has no app in it, so nothing holds the files), so a store left unreadable by one reload cannot decide the next.
   */
  async function session() {
    if (context !== undefined) {
      await page.goto(`${UI}/@vite/env`, { waitUntil: 'domcontentloaded' })
      // The page that held the files is gone, but its worker may take a moment to let go of them.
      await page.evaluate(async () => {
        localStorage.clear()
        sessionStorage.clear()
        const root = await navigator.storage.getDirectory()
        for (let attempt = 0; attempt < 40; attempt += 1) {
          try {
            for await (const name of root.keys()) await root.removeEntry(name, { recursive: true })
            return
          } catch (error) {
            if (attempt === 39) throw error
            await new Promise((done) => setTimeout(done, 500))
          }
        }
      })
      await page.goto(`${UI}/notes`, { waitUntil: 'domcontentloaded', timeout: 120_000 })
      await page.getByRole('toolbar', { name: 'Notes tools' }).waitFor({ timeout: 120_000 })
      return
    }
    context = await s.browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', storageState: state })
    await context.addInitScript(INSTRUMENT, process.env.RELOAD_NOWRAP ? -1 : STORE_MS)
    page = await context.newPage()
    page.setDefaultTimeout(120_000)
    cdp = await context.newCDPSession(page)
    if (process.env.RELOAD_DEBUG) {
      page.on('console', (m) => { if (m.text().startsWith('[F7]')) console.log('  console', m.text().slice(0, 300)) })
      page.on('pageerror', (e) => console.log('  pageerror', String(e).slice(0, 300)))
      page.on('crash', () => console.log('  CRASH'))
    }
    page.on('dialog', (dialog) => {
      dialogs += 1
      void dialog.accept().catch(() => {})
    })
    await page.route(/\/documents\/[^/]+\/transactions/, async (route) => {
      gate.seen += 1
      if (gate.mode === 'hold') return void gate.held.push(route)
      if (gate.mode === 'lose') {
        await route.fetch().catch(() => {})
        return void route.abort().catch(() => {})
      }
      return void route.continue().catch(() => {})
    })
    await page.goto(`${UI}/notes`, { waitUntil: 'domcontentloaded', timeout: 120_000 })
    await page.getByRole('toolbar', { name: 'Notes tools' }).waitFor({ timeout: 120_000 })
  }

  const fresh = (blocks) =>
    page.evaluate(async (blocks) => (await (await import('/src/lib/theorem/notes.ts')).createNote(blocks)).documentId, blocks)
  const openNote = async (id) => {
    await page.goto(`${UI}/notes/${encodeURIComponent(id)}`, { waitUntil: 'domcontentloaded' })
    await page.locator(EDITABLE).first().waitFor({ timeout: 90_000 })
    await page.waitForTimeout(1200)
  }
  const server = (id) =>
    context.request
      .get(`${UI}/api/documents/v2/documents/${encodeURIComponent(id)}?schema=theorem-document/2`, READ)
      .then((r) => r.json())
      .then((body) => JSON.stringify(A.toJS(A.load(new Uint8Array(Buffer.from(body.canonical.bytesBase64, 'base64'))))), () => '')
  /** The server holds what the action did, within `timeout`: the only proof that a save happened. */
  const reaches = async (id, action, marker, timeout) => {
    const until = Date.now() + timeout
    for (;;) {
      if (held(action, marker, await server(id))) return true
      if (Date.now() > until) return false
      await page.waitForTimeout(500)
    }
  }
  const chipIs = (want, timeout) => page.waitForFunction((want) => window.__f7.chip() === want, want, { timeout, polling: 5 }).then(() => true, () => false)
  const typeIn = async (text) => {
    await page.locator(PARAGRAPH).first().click()
    await page.keyboard.press('End')
    await page.keyboard.type(text, { delay: 15 })
  }
  const edit = async (action, marker) => {
    if (action === 'text' || action === 'move') await typeIn(` ${marker}`)
    if (action === 'insert') {
      await page.locator(PARAGRAPH).first().click()
      await page.keyboard.press('End')
      await page.keyboard.press('Enter')
      await page.keyboard.type('/divider', { delay: 30 })
      await page.locator('.ec-popover [role="option"][data-active]').first().waitFor({ state: 'visible', timeout: 8000 })
      await page.keyboard.press('Enter')
    }
    if (action === 'embed') await page.locator('[data-note-engine] [data-collection-block]').getByRole('button', { name: 'Gallery', exact: true }).first().click()
    if (action === 'undo') await page.keyboard.press('Meta+z')
  }
  const shown = (action, marker) =>
    page.evaluate(([action, marker]) => {
      const engine = document
      const text = [...document.querySelectorAll('.codex-editor__redactor')].filter((r) => r.getClientRects().length > 0).map((r) => r.innerText).join('\n')
      if (action === 'text' || action === 'move') return text.includes(marker)
      if (action === 'insert') return document.querySelectorAll('.page-divider').length >= 1
      if (action === 'embed') return [...document.querySelectorAll('[data-collection-block] button')].some((b) => b.textContent.trim() === 'Gallery' && b.getAttribute('aria-pressed') === 'true')
      if (action === 'undo') return !text.includes(marker) && text.includes('seed')
      return false
    }, [action, marker])
  const held = (action, marker, text) => {
    if (action === 'text' || action === 'move') return text.includes(marker)
    if (action === 'insert') return /divider/i.test(text)
    if (action === 'embed') return /gallery/i.test(text)
    if (action === 'undo') return text !== '' && !text.includes(marker) && text.includes('seed')
    return false
  }

  for (let job = jobs.next(); job !== undefined; job = jobs.next()) {
    const { action, stage, run } = job
    const marker = `m${Math.random().toString(36).slice(2, 8)}`
    const row = { action, stage, run, id: '' }
    try {
      await session()
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
      gate.mode = 'pass'
      gate.held = []
      gate.seen = 0
      if (action === 'move') await fresh([{ kind: 'heading', text: `Other ${marker}`, attrs: { level: 1 } }])
      const id = await fresh([{ kind: 'paragraph', text: 'seed' }])
      row.id = id.slice(-6)
      await openNote(id)
      // What the action needs to be there already, on the server, before the stage is timed.
      if (action === 'embed') {
        await page.locator(PARAGRAPH).first().click()
        await page.keyboard.press('End')
        await page.keyboard.press('Enter')
        await page.keyboard.type('/collection', { delay: 40 })
        await page.locator('.ec-popover [role="option"][data-active]').first().waitFor({ state: 'visible', timeout: 8000 })
        await page.keyboard.press('Enter')
        await page.getByRole('dialog', { name: 'Add a collection' }).getByText('Pages', { exact: true }).click({ timeout: 15_000 })
        await page.locator('[data-note-engine] [data-collection-block]').first().waitFor({ timeout: 20_000 })
        if (!(await reaches(id, 'embed', marker, 0)) && !(await server(id)).includes('collection')) {
          for (let waited = 0; waited < 60_000 && !(await server(id)).includes('collection'); waited += 500) await page.waitForTimeout(500)
        }
        await page.waitForTimeout(1500)
      }
      if (action === 'undo') {
        await typeIn(` ${marker}`)
        for (let waited = 0; waited < 60_000 && !(await server(id)).includes(marker); waited += 500) await page.waitForTimeout(500)
        await page.waitForTimeout(1500)
      }
      // Slow the machine, hold the stage's gate, make the edit.
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU })
      if (stage === 'written') await page.evaluate(() => { window.__f7.storeHold = true })
      if (stage === 'logged' || stage === 'sent') gate.mode = 'hold'
      if (stage === 'lost') gate.mode = 'lose'
      const seen = gate.seen
      await edit(action, marker)
      let reached = true
      if (stage === 'written') reached = await chipIs('saving', 20_000)
      if (stage === 'logged') reached = (await chipIs('saving', 20_000)) && (await chipIs('pending', 20_000)) && gate.seen === seen
      if (stage === 'sent' || stage === 'lost') {
        for (let waited = 0; waited < 20_000 && gate.seen === seen; waited += 5) await page.waitForTimeout(5)
        reached = gate.seen > seen
        if (stage === 'lost') await page.waitForTimeout(1500)
      }
      if (stage === 'kept') reached = (await chipIs('saved', 60_000)) && (await page.waitForTimeout(1500), (await chip(page)) === 'saved')
      if (action === 'move') {
        // Leave for another note inside the app, as a person does with a click.
        await page.getByText(`Other ${marker}`).first().click({ timeout: 10_000 }).catch(() => {})
        await page.waitForTimeout(200)
      }
      if (process.env.RELOAD_DWELL) await page.waitForTimeout(Number(process.env.RELOAD_DWELL))
      if (JITTER > 0) await page.waitForTimeout(Math.random() * JITTER)
      row.reached = reached
      row.chip = await chip(page)
      row.serverBefore = held(action, marker, await server(id))
      // The reload: what the page held goes with it.
      dialogs = 0
      gate.mode = 'pass'
      for (const route of gate.held) void route.abort().catch(() => {})
      await page.evaluate(() => { window.__f7.storeHold = false }).catch(() => {})
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
      await page.goto(`${UI}/notes/${encodeURIComponent(id)}`, { waitUntil: 'domcontentloaded' })
      row.asked = dialogs
      await page.locator(EDITABLE).first().waitFor({ timeout: 90_000 })
      await page.waitForTimeout(1500)
      row.dom = await shown(action, marker)
      // Whatever is still on its way (the device's copy, sent from the next page) has a while to arrive: the server and
      // the page are asked every half second until both have it or a minute has gone.
      const at = Date.now()
      let onServer = false
      let onPage = row.dom
      while (!(onServer && onPage) && Date.now() - at < 120_000) {
        onServer = onServer || held(action, marker, await server(id))
        onPage = onPage || (await shown(action, marker))
        if (!(onServer && onPage)) await page.waitForTimeout(500)
      }
      row.server = onServer
      row.serverAfterMs = Date.now() - at
      row.domLater = onPage
      if (!(onServer && onPage)) row.blocks = await page.evaluate(() => [...document.querySelectorAll('.codex-editor__redactor')].filter((r) => r.getClientRects().length > 0).map((r) => r.innerText.replace(/\s+/g, ' ').slice(0, 160)))
      row.outcome = row.server && row.domLater ? 'kept' : !row.server && !row.domLater ? 'LOST' : row.domLater ? 'shown-not-saved' : 'saved-not-shown'
      // The device after the reload: a store the reload left unreadable refuses the next edit, and says so.
      await page.locator(PARAGRAPH).first().click().catch(() => {})
      await page.keyboard.press('End')
      await page.keyboard.type('.', { delay: 15 })
      await page.waitForTimeout(2500)
      row.deviceAfter = await chip(page)
      row.outcome = row.server && row.domLater ? 'kept' : !row.server && !row.domLater ? 'LOST' : row.domLater ? 'shown-not-saved' : 'saved-not-shown'
    } catch (error) {
      row.outcome = 'ERROR'
      row.error = String(error.message ?? error).split('\n').slice(0, process.env.RELOAD_DEBUG ? 12 : 1).join(' / ').slice(0, 900)
      row.url = page.url().replace(UI, '')
      row.body = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 240)).catch(() => '')
    }
    results.push(row)
    console.log(JSON.stringify(row))
  }
  await s.browser.close()
}

const queue = []
for (const action of ACTIONS) for (const stage of STAGES) for (let run = 0; run < (RUNS_OF[stage] ?? RUNS); run += 1) queue.push({ action, stage, run })
let at = 0
const jobs = { next: () => queue[at++] }
const results = []
await Promise.all(Array.from({ length: PARALLEL }, (_, index) => worker(index, jobs, results)))

console.log('\naction  stage    kept/runs  not kept                          chip at the reload      server had it before   dialog  store refused the next edit')
for (const action of ACTIONS) {
  for (const stage of STAGES) {
    const cell = results.filter((r) => r.action === action && r.stage === stage)
    const kept = cell.filter((r) => r.outcome === 'kept').length
    const others = {}
    for (const r of cell) if (r.outcome !== 'kept') others[r.outcome] = (others[r.outcome] ?? 0) + 1
    const chips = {}
    for (const r of cell) chips[r.chip ?? '?'] = (chips[r.chip ?? '?'] ?? 0) + 1
    const early = cell.filter((r) => r.serverBefore).length
    const asked = cell.filter((r) => r.asked > 0).length
    const refused = cell.filter((r) => r.deviceAfter === 'error').length
    console.log(`${action.padEnd(7)} ${stage.padEnd(8)} ${String(kept).padStart(3)}/${String(cell.length).padEnd(3)}    ${JSON.stringify(others).padEnd(33)} ${JSON.stringify(chips).padEnd(23)} ${String(early).padStart(3)}                    ${String(asked).padEnd(8)} ${refused}`)
  }
}
process.exit(0)
