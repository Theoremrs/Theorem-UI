// A line typed just before the tab closes or reloads: is it on the page and in the last write? One note, one
// try after another (the page a try reopens is the next try's page). A try counts only when what was typed is
// on screen when the page goes; at beforeunload, visibilitychange and pagehide the page says what it shows and
// what the browser's store holds for the note, before the app's handlers ran (an init script runs first) and after.
//
//   LEAVE_SCENES=newline,oldblock,several  LEAVE_MODES=close,reload,close-quiet,away,dismissed,reload-dismissed  LEAVE_RUNS=40  LEAVE_WAIT=80
//   LEAVE_ACCOUNT=other  LEAVE_CPU=1  LEAVE_FRESH=1 (each try on a note made through New > Note, as a person makes one)
//
// newline: Enter, then a line (a block the page has not seen); oldblock: more text at the end of a block it has;
// several: Enter, line, Enter, line. close: page.close with beforeunload (a real tab close), close-quiet: without,
// reload: reload 150 ms after, away: navigate to about:blank. dismissed: close with beforeunload, and the leave prompt
// is answered Stay (Playwright does this when nothing listens for dialogs): the old tab lives on, and the note is
// opened in a second tab beside it.
import { OTHER_ACCOUNT, UI } from './config.mjs'
import { open, READ } from './lib.mjs'

const env = (name, fallback) => process.env[name] ?? fallback
const list = (name, all) => (env(name, '') ? env(name, '').split(',') : all)
const SCENES = list('LEAVE_SCENES', ['newline', 'oldblock', 'several'])
const MODES = list('LEAVE_MODES', ['close', 'reload'])
const RUNS = Number(env('LEAVE_RUNS', '40'))
const WAIT = Number(env('LEAVE_WAIT', '80'))
const CPU = Number(env('LEAVE_CPU', '1'))
const FRESH = env('LEAVE_FRESH', '') === '1'
const PARAGRAPH = '[data-note-engine]:visible .note-engine__holder:not([inert]) .ce-paragraph'

/** Before the app: its listeners run after this one. */
const EARLY = () => {
  const snap = (phase) => {
    const dom = [...document.querySelectorAll('.codex-editor__redactor')]
      .filter((r) => r.getClientRects().length > 0)
      .map((r) => r.innerText.replace(/\s+/g, ' '))
      .join(' / ')
    const record = Object.entries(localStorage)
      .filter(([key]) => key.startsWith('theorem-note-leaving/'))
      .map(([key, value]) => ({ tab: key.split('/').at(-1), bytes: value.length, batches: (JSON.parse(value).batches ?? []).map((b) => b.payload.length) }))
    console.log(`[LV]${JSON.stringify({ phase, at: Math.round(performance.now()), dom, record })}`)
  }
  for (const [target, type] of [[window, 'beforeunload'], [document, 'visibilitychange'], [window, 'pagehide']]) {
    target.addEventListener(type, () => snap(`${type}:before`), true)
  }
  window.__lvLate = () => {
    for (const [target, type] of [[window, 'beforeunload'], [document, 'visibilitychange'], [window, 'pagehide']]) {
      target.addEventListener(type, () => snap(`${type}:after`))
    }
  }
}

const s = await open('/notes', process.env.LEAVE_ACCOUNT === 'other' ? { account: OTHER_ACCOUNT } : undefined)
const context = s.context
await context.addInitScript(EARLY)
let logs = []
let dismissing = false
let serverNowLater = ''
const watch = (page) => {
  page.setDefaultTimeout(120_000)
  page.on('console', (m) => { if (m.text().startsWith('[LV]')) logs.push(JSON.parse(m.text().slice(4))) })
  page.on('dialog', (d) => void (dismissing ? d.dismiss() : d.accept()).catch(() => {}))
}
context.on('page', watch)
let page = await context.newPage()

const { csrfToken } = await (await context.request.get(`${UI}/api/chat/v1/bootstrap`, READ)).json()
const tag = Math.random().toString(36).slice(2, 8)
const key = crypto.randomUUID()
const made = await context.request.post(`${UI}/api/documents/v2/transactions`, {
  ...READ,
  headers: { 'X-CSRF-Token': csrfToken, 'Idempotency-Key': key, 'content-type': 'application/json' },
  data: { schema: 'theorem-document/2', idempotencyKey: key, documents: [{ create: { markdown: `seed ${tag}` } }] },
})
let id = (await made.json()).documents[0].documentId

const paragraph = () => (FRESH ? page.locator(PARAGRAPH).first() : page.locator(PARAGRAPH).filter({ hasText: `seed ${tag}` }).first())
const chipOf = (p) => p.evaluate(() => { for (const span of document.querySelectorAll('span.shrink-0.text-xs')) if (span.getClientRects().length && /Saved|Edited|Saving|Not saved|Changed/.test(span.textContent)) return span.textContent.trim(); return 'none' }).catch(() => '?')
const serverText = () =>
  context.request.get(`${UI}/api/documents/v2/documents/${encodeURIComponent(id)}?schema=theorem-document/2`, READ)
    .then((r) => r.json())
    .then((b) => b.markdownProjection ?? '', () => '')
const visibleText = (p) => p.evaluate(() => [...document.querySelectorAll('.codex-editor__redactor')].filter((r) => r.getClientRects().length > 0).map((r) => r.innerText).join('\n')).catch(() => '')

async function mount() {
  await page.goto(`${UI}/notes/${encodeURIComponent(id)}`, { waitUntil: 'domcontentloaded' })
  await paragraph().waitFor({ timeout: 120_000 })
  await page.waitForTimeout(2500)
  // Saved before the next try: the base is the server's.
  for (let waited = 0; waited < 60_000 && (await chipOf(page)) !== 'Saved'; waited += 500) await page.waitForTimeout(500)
  await page.evaluate(() => window.__lvLate?.())
}
async function caretAtEnd() {
  await paragraph().click()
  await paragraph().evaluate((el) => {
    el.focus()
    const range = el.ownerDocument.createRange()
    range.selectNodeContents(el)
    range.collapse(false)
    const selection = el.ownerDocument.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
  })
}

/** A note made as a person makes one: the Notes tools, New, Note, then a line typed and saved. */
async function freshNote() {
  await page.goto(`${UI}/notes`, { waitUntil: 'domcontentloaded' })
  const tools = page.getByRole('toolbar', { name: 'Notes tools' })
  await tools.waitFor({ timeout: 120_000 })
  await tools.getByRole('button', { name: 'New', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Note', exact: true }).click()
  await page.locator('[data-note-engine]:visible .note-engine__holder:not([inert]) .ce-block [contenteditable="true"]').first().waitFor({ timeout: 60_000 })
  await page.waitForTimeout(2500)
  id = decodeURIComponent(new URL(page.url()).pathname.split('/').pop() ?? '')
  await page.evaluate(() => window.__lvLate?.())
  await paragraph().click()
  await page.keyboard.type('base line', { delay: 3 })
  for (let waited = 0; waited < 60_000 && (await chipOf(page)) !== 'Saved'; waited += 500) await page.waitForTimeout(500)
}

if (!FRESH) await mount()
const rows = []
let n = 0
for (const scene of SCENES) {
  for (const mode of MODES) {
    for (let run = 0; run < RUNS; run += 1) {
      n += 1
      logs = []
      const mark = `Q${tag}${n}`
      const marks = scene === 'several' ? [`A${mark}`, `B${mark}`] : [mark]
      const row = { scene, mode, run, marks: marks.length }
      try {
        const cdp = await context.newCDPSession(page)
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU })
        if (FRESH) await freshNote()
        await caretAtEnd()
        const k = page.keyboard
        if (scene === 'newline') { await k.press('Enter'); await k.type(mark, { delay: 3 }) }
        if (scene === 'oldblock') await k.type(` ${mark}`, { delay: 3 })
        if (scene === 'several') { await k.press('Enter'); await k.type(marks[0], { delay: 3 }); await k.press('Enter'); await k.type(marks[1], { delay: 3 }) }
        await page.waitForTimeout(WAIT)
        const on = await visibleText(page)
        row.onScreen = marks.every((m) => on.includes(m))
        row.chipAtGo = await chipOf(page)
        const old = page
        dismissing = mode === 'dismissed' || mode === 'reload-dismissed'
        if (mode === 'dismissed') {
          await old.close({ runBeforeUnload: true }).catch(() => {})
          row.oldTabStillOpen = !old.isClosed()
          page = await context.newPage()
        }
        if (mode === 'close') { await old.close({ runBeforeUnload: true }); page = await context.newPage() }
        if (mode === 'close-quiet') { await old.close(); page = await context.newPage() }
        if (mode === 'reload-dismissed') {
          await old.evaluate(() => { window.__before = true })
          await old.reload({ waitUntil: 'commit' }).catch(() => {})
          await new Promise((r) => setTimeout(r, 400))
          row.reloaded = !(await old.evaluate(() => window.__before === true).catch(() => false))
          await new Promise((r) => setTimeout(r, 4000))
        }
        if (mode === 'reload') await old.reload({ waitUntil: 'commit' }).catch(() => {})
        if (mode === 'away') await old.goto('about:blank').catch(() => {})
        await new Promise((r) => setTimeout(r, 300))
        row.events = logs.map((l) => ({ phase: l.phase, domHas: marks.every((m) => l.dom.includes(m)), record: l.record.map((r) => r.batches.length + 'x' + r.batches.reduce((a, b) => a + b, 0)).join(',') || '-' }))
        await mount()
        const seen = await visibleText(page)
        row.domAfter = marks.every((m) => seen.includes(m))
        await new Promise((r) => setTimeout(r, 1500))
        const serverNow = await serverText()
        row.server = marks.every((m) => serverNow.includes(m))
        row.chipAfter = await chipOf(page)
        if (mode === 'dismissed' && !old.isClosed()) {
          row.oldTabChip = await chipOf(old)
          dismissing = false
          await old.close().catch(() => {})
        }
        row.serverAtMount = row.server
        if (!row.server) {
          // Not there yet is not lost: a tab that stayed open still holds it.
          const from = Date.now()
          for (let waited = 0; waited < 60_000 && !row.server; waited += 1000) {
            await new Promise((r) => setTimeout(r, 1000))
            row.server = marks.every((m) => (serverNowLater ?? '').includes(m))
            serverNowLater = await serverText()
            row.server = marks.every((m) => serverNowLater.includes(m))
          }
          row.serverLaterMs = row.server ? Date.now() - from : null
        }
        row.outcome = !row.onScreen ? 'NOT-ON-SCREEN' : row.server && row.domAfter ? 'kept' : !row.server && !row.domAfter ? 'LOST' : row.domAfter ? 'shown-not-saved' : 'saved-not-shown'
      } catch (error) {
        row.outcome = 'ERROR'
        row.error = String(error.message ?? error).split('\n')[0].slice(0, 200)
        page = (await context.pages().find((p) => !p.isClosed())) ?? (await context.newPage())
        await mount().catch(() => {})
      }
      rows.push(row)
      console.log(JSON.stringify(row))
    }
  }
}
console.log('\nscene     mode         counted  kept  LOST  other   (tries where what was typed was not on screen are not counted)')
for (const scene of SCENES) for (const mode of MODES) {
  const cell = rows.filter((r) => r.scene === scene && r.mode === mode)
  const counted = cell.filter((r) => r.onScreen)
  const kept = counted.filter((r) => r.outcome === 'kept').length
  const lost = counted.filter((r) => r.outcome === 'LOST').length
  console.log(`${scene.padEnd(9)} ${mode.padEnd(12)} ${String(counted.length).padStart(5)} ${String(kept).padStart(6)} ${String(lost).padStart(5)}  ${counted.length - kept - lost}   not on screen: ${cell.length - counted.length}, errors: ${cell.filter((r) => r.outcome === 'ERROR').length}`)
}
await s.browser.close()
process.exit(0)
