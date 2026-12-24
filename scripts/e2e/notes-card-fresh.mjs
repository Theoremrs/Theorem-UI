// What a note shows outside its editor is what the person just wrote. A card on the canvas, a card of one section, and the
// sidebar's row of a note whose pane another note replaced: text typed, the person goes away after 0, 100, 500, 1000 and
// 3000 ms, and the view must show the text (within CARD_FRESH_MS of the push being accepted) and never go back to older
// text once it showed the new.
//
//   node scripts/e2e/notes-card-fresh.mjs            CARD_RUNS=10  CARD_DELAYS=0,100,500,1000,3000  CARD_SCENES=card,slice,pane
import { Buffer } from 'node:buffer'
import { UI } from './config.mjs'
import { READ, check, finish, open } from './lib.mjs'

const RUNS = Number(process.env.CARD_RUNS ?? 10)
const DELAYS = (process.env.CARD_DELAYS ?? '0,100,500,1000,3000').split(',').map(Number)
const SCENES = (process.env.CARD_SCENES ?? 'card,slice,pane').split(',')
const FRESH_MS = Number(process.env.CARD_FRESH_MS ?? 8000)
const s = await open('/notes')
const { page, context } = s
page.setDefaultTimeout(60_000)
const k = page.keyboard
const T0 = Date.now()
if (process.env.CARD_DEBUG) page.on('response', async (r) => { const u = new URL(r.url()); if (/\/documents\/note(?::|%3A)[^/]+(\/transactions)?$/.test(u.pathname)) { let m = ''; try { const j = await r.json(); m = j.markdownProjection ?? JSON.stringify(Object.keys(j)) } catch {} console.log(`  ${Date.now() - T0} ${r.request().method()} ${u.pathname.split('/').pop().slice(-8)} ${r.status()} md=${JSON.stringify(String(m).slice(0, 60))}`) } })
const sleep = (ms) => page.waitForTimeout(ms)
const ENGINE = '[data-note-engine]:visible'
const tools = page.getByRole('toolbar', { name: 'Notes tools' })
await tools.waitFor({ timeout: 120_000 })

async function newNote() {
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/documents/v2/documents', READ),
    (async () => { await tools.getByRole('button', { name: 'New', exact: true }).click(); await page.getByRole('menuitem', { name: 'Note', exact: true }).click() })(),
  ])
  const created = await response.json()
  const id = (created.document ?? created.summary ?? created).documentId
  await page.waitForURL((u) => decodeURIComponent(u.pathname) === `/notes/${id}`, READ)
  await page.locator(`${ENGINE} .note-engine__holder:not([inert]) .ce-block [contenteditable="true"]`).first().waitFor(READ)
  return id
}
const savedChip = () => page.evaluate(() => [...document.querySelectorAll('span.shrink-0.text-xs')].some((el) => el.textContent.trim() === 'Saved' && el.getClientRects().length > 0))
async function waitSaved() {
  for (let i = 0; i < 120; i += 1) { if (await savedChip()) { await sleep(500); if (await savedChip()) return }; await sleep(250) }
}

/** Polls what `read` shows until it has `token`; the time it took, or null. Then watches that it stays. */
async function seen(read, token, ms = FRESH_MS) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if ((await read()).includes(token)) {
      const at = Date.now() - t0
      for (let i = 0; i < 6; i += 1) { await sleep(250); if (!(await read()).includes(token)) return { at, reverted: true } }
      return { at, reverted: false }
    }
    await sleep(100)
  }
  return { at: null, reverted: false }
}

function report(scene, rows) {
  for (const delay of DELAYS) {
    const mine = rows.filter((row) => row.delay === delay)
    const late = mine.filter((row) => row.at === null)
    const reverted = mine.filter((row) => row.reverted)
    const times = mine.filter((row) => row.at !== null).map((row) => row.at).sort((a, b) => a - b)
    check(`${scene}: away after ${delay} ms, the new text shows (${mine.length - late.length}/${mine.length}; median ${times[Math.floor(times.length / 2)] ?? '-'} ms, worst ${times.at(-1) ?? '-'} ms) and never goes back (${reverted.length} did)`, late.length === 0 && reverted.length === 0)
  }
}

async function canvasOf(targets) {
  const csrf = (await (await context.request.get(`${UI}/api/chat/v1/bootstrap`, READ)).json()).csrfToken
  const spaceId = `space:canvas:${crypto.randomUUID()}`
  const placements = targets.map((id, i) => ({ target: 'object', id: `p${i}`, rect: { x: 40 + i * 420, y: 80, w: 400, h: 280 }, authorship: { placed_by: { actor: 'user' }, arranged: false }, object: { kind: 'document', id } }))
  const put = await context.request.put(`${UI}/api/spaces/v1/${encodeURIComponent(spaceId)}`, { ...READ, headers: { 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID(), 'If-Match': '0', 'content-type': 'application/json' }, data: { schema: 'theorem.space/1', revision: 0, space: { role: 'custom', format: 1, id: spaceId, title: 'cards', placements, connections: [] } } })
  check('a canvas of the cards is made', put.status() === 200, String(put.status()))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`${UI}/spaces?canvas=${encodeURIComponent(spaceId)}`, { waitUntil: 'domcontentloaded' })
  await page.locator('.react-flow__node').first().waitFor({ timeout: 120_000 })
  await sleep(4000)
  await page.getByRole('button', { name: /fit view/i }).click().catch(() => {})
  await sleep(1200)
}

async function zoomTo(node) {
  for (let step = 0; step < 14; step += 1) {
    const scale = await page.evaluate(() => new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.react-flow__viewport')).transform).a)
    if (scale >= 0.75) return
    const b = await node.boundingBox()
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
    await k.down('Control'); await page.mouse.wheel(0, -200); await k.up('Control')
    await sleep(250)
  }
}

async function cardsScene(name, makeTargets) {
  const targets = await makeTargets()
  await canvasOf([targets.ref])
  const node = page.locator('.react-flow__node').first()
  await zoomTo(node)
  const text = () => node.innerText().then((t) => t.replace(/\s+/g, ' '))
  const rows = []
  for (const delay of DELAYS) {
    for (let run = 0; run < RUNS; run += 1) {
      const token = `t${delay}x${run}`
      const b = await node.boundingBox()
      await page.mouse.dblclick(b.x + 60, b.y + 40)
      await page.waitForFunction(() => document.querySelector('.react-flow__node')?.contains(document.activeElement) && document.activeElement?.isContentEditable, null, { timeout: 30_000 }).catch(() => {})
      await sleep(400)
      await k.press('End')
      await k.type(` ${token}`, { delay: 8 })
      await sleep(delay)
      if (process.env.CARD_DEBUG) console.log('  in editor', JSON.stringify(await node.locator('[contenteditable="true"]').first().innerText().catch(() => 'no editor')), 'active', await page.evaluate(() => document.activeElement?.tagName + '.' + String(document.activeElement?.className).slice(0, 30)))
      const pane = await page.locator('.react-flow__pane').first().boundingBox()
      await page.mouse.click(pane.x + pane.width - 30, pane.y + pane.height - 30)
      const result = await seen(text, token)
      rows.push({ delay, ...result })
      if (result.at === null) console.log(`  not shown: ${name} delay ${delay} run ${run}: ${(await text()).slice(0, 120)}`)
      await sleep(300)
    }
  }
  report(name, rows)
}

if (SCENES.includes('card')) {
  await cardsScene('card', async () => {
    const id = await newNote()
    await page.locator(`${ENGINE} .note-engine__holder:not([inert]) .ce-block [contenteditable="true"]`).first().click()
    await k.type('Card note', { delay: 10 })
    await waitSaved()
    return { ref: id }
  })
}

if (SCENES.includes('slice')) {
  await page.goto(`${UI}/notes`, { waitUntil: 'domcontentloaded' })
  await tools.waitFor({ timeout: 120_000 })
  await cardsScene('slice', async () => {
    const id = await newNote()
    await page.locator(`${ENGINE} .note-engine__holder:not([inert]) .ce-block [contenteditable="true"]`).first().click()
    await k.type('Intro line', { delay: 10 }); await k.press('Enter')
    await k.type('# Slice', { delay: 10 }); await k.press('Enter')
    await k.type('slice body', { delay: 10 })
    await waitSaved()
    return { ref: `${id}#Slice` }
  })
}

if (SCENES.includes('pane')) {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`${UI}/notes`, { waitUntil: 'domcontentloaded' })
  await tools.waitFor({ timeout: 120_000 })
  const editable = () => page.locator(`${ENGINE} .note-engine__holder:not([inert]) .ce-block [contenteditable="true"]`).first()
  const first = await newNote(); await editable().click(); await k.type('Pane A', { delay: 10 }); await waitSaved()
  const second = await newNote(); await editable().click(); await k.type('Pane B', { delay: 10 }); await waitSaved()
  const link = (id) => page.locator(`li[data-note-id="${id}"]:visible button`).first()
  const rowOf = async () => (await link(first).count()) === 0 ? '' : (await link(first).innerText()).replace(/\s+/g, ' ')
  const rows = []
  for (const delay of DELAYS) {
    for (let run = 0; run < RUNS; run += 1) {
      const token = `p${delay}x${run}`
      await link(first).click(); await editable().waitFor(READ); await sleep(500)
      await editable().click(); await k.press('ControlOrMeta+a'); await k.type(`Pane ${token}`, { delay: 8 })
      await sleep(delay)
      await link(second).click()
      const result = await seen(rowOf, token)
      rows.push({ delay, ...result })
      if (result.at === null) console.log(`  not shown: pane delay ${delay} run ${run}: ${(await rowOf()).slice(0, 120)}`)
      await sleep(300)
    }
  }
  report('pane', rows)
}
await finish(s)
