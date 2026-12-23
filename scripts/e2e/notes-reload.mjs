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
// Slowing, so a stage is long enough to reload in: RELOAD_CPU (Chromium's CPU throttle) and RELOAD_JITTER (a random
// wait, up to this many ms, before the reload); the stages themselves hold the store's worker and the push.
// Notes are made on the server and found by a tag of their own; a run whose page would not take the typing (an editor
// still mounting misplaces keys) is SKIP, and not counted. RELOAD_PARALLEL browsers share the machine: keep it low.
//
// Actions: text (typed into a paragraph), insert (a divider block), embed (the Gallery view of a collection
// card), undo (typed text, saved, then undone), move (typed text, then another note opened in the same app).
// Each run prints one line; the table at the end counts kept / lost, and the chips seen at the reload.
import { createRequire } from 'node:module'
import { OTHER_ACCOUNT, UI } from './config.mjs'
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
const JITTER = Number(env('RELOAD_JITTER', '0'))
const PARALLEL = Number(env('RELOAD_PARALLEL', '1'))
const EDITABLE = '[data-note-engine]:visible .note-engine__holder:not([inert]) .ce-block [contenteditable="true"]'
const PARAGRAPH = '[data-note-engine]:visible .note-engine__holder:not([inert]) .ce-paragraph'

/** The page side of the probe: the store worker's gate, and what the chip says (read from the page, as a person reads it). */
const INSTRUMENT = () => {
  window.__f7 = { storeHold: false, held: [], syncWorkers: [] }
  // The account's sync store is the worker that was asked to open a `theorem-sync-automerge.*` directory. `faultNow` makes the
  // newest of them answer every commit as an engine whose file was cut off in the middle of one does (`graph_tree_chunk_missing`).
  const send = Worker.prototype.postMessage
  Worker.prototype.postMessage = function (...args) {
    const message = args[0]
    if (message?.op === 'open' && typeof message.name === 'string' && message.name.startsWith('theorem-sync-automerge.')) {
      window.__f7.syncWorkers.push({ worker: this, name: message.name })
    }
    if (this.__faulty && message?.op === 'call' && message.method === 'mutate') {
      setTimeout(() => this.dispatchEvent(new MessageEvent('message', { data: { id: message.id, ok: false, error: { code: 'graph_tree_chunk_missing', message: 'Prolly tree chunk sha256:injected is missing' } } })), 0)
      return undefined
    }
    return send.apply(this, args)
  }
  window.__f7.faultNow = () => {
    const newest = [...window.__f7.syncWorkers].sort((a, b) => b.name.length - a.name.length).at(0)
    if (newest) newest.worker.__faulty = true
    return newest?.name ?? null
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

/** `RELOAD_KEEP_DEVICE=1`: the device is never emptied, so what one reload leaves behind is what the next one meets. */
const FAULT = process.env.RELOAD_FAULT === '1'
const KEEP_DEVICE = process.env.RELOAD_KEEP_DEVICE === '1'

async function worker(index, jobs, results) {
  // `RELOAD_ACCOUNT=other`: a second run on the same stack as another person, so two runs do not share one workbench.
  const s = await open('/notes', process.env.RELOAD_ACCOUNT === 'other' ? { account: OTHER_ACCOUNT } : undefined)
  const state = await s.context.storageState()
  let page
  let context
  let cdp
  let dialogs = 0
  let dirty = false
  // Each note says whose it is: the workbench may show the note of the run before in its pane, and an edit must go to this one.
  let tag = ''
  const mine = () => page.locator(PARAGRAPH).filter({ hasText: `seed ${tag}` }).first()
  const gate = { mode: 'pass', held: [], seen: 0 }
  /**
   * A device that is fresh whenever the last run left it unreadable: its database and localStorage are emptied (from a page
   * that has no app in it, so nothing holds the files), so a store left unreadable by one reload cannot decide the next.
   */
  async function session() {
    if (context !== undefined) {
      // Emptied only after a run that left the store unreadable (or broke): the notes of earlier runs are cheap to open while the device knows them.
      if (!dirty || KEEP_DEVICE) return
      dirty = false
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
      return
    }
    context = await s.browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', storageState: state })
    await context.addInitScript(INSTRUMENT)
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
    await page.goto(`${UI}/@vite/env`, { waitUntil: 'domcontentloaded', timeout: 120_000 })
  }

  /** A note made on the server, as the Notes tools make one from Markdown, without loading the app for it. */
  const fresh = async (markdown) => {
    const { csrfToken } = await (await context.request.get(`${UI}/api/chat/v1/bootstrap`, READ)).json()
    const key = crypto.randomUUID()
    const made = await context.request.post(`${UI}/api/documents/v2/transactions`, {
      ...READ,
      headers: { 'X-CSRF-Token': csrfToken, 'Idempotency-Key': key, 'content-type': 'application/json' },
      data: { schema: 'theorem-document/2', idempotencyKey: key, documents: [{ create: { markdown } }] },
    })
    return (await made.json()).documents[0].documentId
  }
  const openNote = async (id) => {
    await page.goto(`${UI}/notes/${encodeURIComponent(id)}`, { waitUntil: 'domcontentloaded' })
    await mine().waitFor({ timeout: 120_000 })
    // A page that has only just mounted moves the caret and drops keys while the rest of the surface settles.
    await page.waitForTimeout(Number(env('RELOAD_SETTLE_MS', '4000')))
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
  /** The caret at the end of this note's paragraph, set from the page (a click and End leave it wherever a still-mounting editor puts it). */
  const caretAtEnd = async () => {
    await mine().click()
    await mine().evaluate((el) => {
      el.focus()
      const range = el.ownerDocument.createRange()
      range.selectNodeContents(el)
      range.collapse(false)
      const selection = el.ownerDocument.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
    })
  }
  const typeIn = async (text) => {
    await caretAtEnd()
    await page.keyboard.type(text, { delay: 15 })
  }
  const edit = async (action, marker) => {
    if (action === 'text' || action === 'move') await typeIn(` ${marker}`)
    if (action === 'insert') {
      await caretAtEnd()
      await page.keyboard.press('Enter')
      await page.keyboard.type('/divider', { delay: 30 })
      await page.locator('.ec-popover [role="option"][data-active]').first().waitFor({ state: 'visible', timeout: 8000 })
      await page.keyboard.press('Enter')
    }
    if (action === 'embed') await page.locator('[data-note-engine]:visible [data-collection-block]').getByRole('button', { name: 'Gallery', exact: true }).first().click()
    if (action === 'undo') await page.keyboard.press('Meta+z')
  }
  const shown = (action, marker) =>
    page.evaluate(([action, marker]) => {
      const engine = document
      const text = [...document.querySelectorAll('.codex-editor__redactor')].filter((r) => r.getClientRects().length > 0).map((r) => r.innerText).join('\n')
      if (action === 'text' || action === 'move') return text.includes(marker)
      if (action === 'insert') return document.querySelectorAll('.page-divider').length >= 1
      if (action === 'embed') return [...document.querySelectorAll('[data-collection-block] button')].some((b) => b.getClientRects().length > 0 && b.textContent.trim() === 'Gallery' && b.getAttribute('aria-pressed') === 'true')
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
      if (action === 'move') await fresh(`# Other ${marker}`)
      tag = `t${Math.random().toString(36).slice(2, 8)}`
      const id = await fresh(`seed ${tag}`)
      row.id = id.slice(-6)
      await openNote(id)
      // What the action needs to be there already, on the server, before the stage is timed.
      if (action === 'embed') {
        await caretAtEnd()
        await page.keyboard.press('Enter')
        await page.keyboard.type('/collection', { delay: 40 })
        await page.locator('.ec-popover [role="option"][data-active]').first().waitFor({ state: 'visible', timeout: 8000 })
        await page.keyboard.press('Enter')
        await page.getByRole('dialog', { name: 'Add a collection' }).getByText('Pages', { exact: true }).click({ timeout: 15_000 })
        await page.locator('[data-note-engine]:visible [data-collection-block]').first().waitFor({ timeout: 20_000 })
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
      if (stage === 'written') {
        // Every message to the device store's worker waits from here on (the prototype is patched, so the open worker is held too).
        await page.evaluate(() => {
          const send = Worker.prototype.postMessage
          Worker.prototype.postMessage = function (...args) {
            if (window.__f7.storeHold) return void window.__f7.held.push(args)
            return send.apply(this, args)
          }
          window.__f7.storeHold = true
        })
      }
      // `RELOAD_FAULT=1`: the store's file is cut off just before the edit, as a page killed in the middle of a commit leaves it.
      if (FAULT) row.faulted = await page.evaluate(() => window.__f7.faultNow())
      if (stage === 'logged' || stage === 'sent') gate.mode = 'hold'
      if (stage === 'lost') gate.mode = 'lose'
      const seen = gate.seen
      await edit(action, marker)
      // The person reloads after seeing the edit on the page, not before the browser has handed the keys over.
      let landed = await shown(action, marker)
      for (let waited = 0; waited < 15_000 && !landed; waited += 25) {
        await page.waitForTimeout(25)
        landed = await shown(action, marker)
      }
      // A page still mounting drops and misplaces keys: that run says nothing about saving, and is not counted.
      if (!landed) {
        row.blocks = await page.evaluate(() => [...document.querySelectorAll('.codex-editor__redactor')].filter((r) => r.getClientRects().length > 0).map((r) => r.innerText.replace(/\s+/g, ' ').slice(0, 160)))
        throw new Error('skip: the page did not take the edit')
      }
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
      await mine().waitFor({ timeout: 120_000 })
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
      await caretAtEnd().catch(() => {})
      await page.keyboard.type('.', { delay: 15 })
      await page.waitForTimeout(2500)
      row.deviceAfter = await chip(page)
      row.outcome = row.server && row.domLater ? 'kept' : !row.server && !row.domLater ? 'LOST' : row.domLater ? 'shown-not-saved' : 'saved-not-shown'
    } catch (error) {
      row.outcome = String(error.message ?? error).startsWith('skip') ? 'SKIP' : 'ERROR'
      row.error = String(error.message ?? error).split('\n').slice(0, process.env.RELOAD_DEBUG ? 12 : 1).join(' / ').slice(0, 900)
      row.url = page.url().replace(UI, '')
      row.body = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 240)).catch(() => '')
    }
    // Which generation of the account's device store the page is on: a replaced store shows as a number above 0.
    row.generation = await page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith('theorem-note-store/')).map(([, value]) => value).join(',') || '0').catch(() => '?')
    if (row.deviceAfter === 'error' || row.outcome === 'ERROR') dirty = true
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
const generations = {}
for (const r of results) generations[r.generation ?? '?'] = (generations[r.generation ?? '?'] ?? 0) + 1
console.log(`\nruns by the generation of the device store they ended on: ${JSON.stringify(generations)}; stopped by the harness: ${results.filter((r) => r.outcome === 'ERROR').length}, skipped: ${results.filter((r) => r.outcome === 'SKIP').length}`)
process.exit(0)
