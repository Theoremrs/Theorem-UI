// A selection that spans blocks takes out what the person sees as selected and nothing else: Backspace, Delete, Cut and a
// letter typed over it, forwards and backwards, on a page whose blocks are nested. Every word nobody selected is still in
// the note, in reading order, on screen and in what the server holds; one undo gives the page back.
//
//   node scripts/e2e/notes-nested-selection.mjs     NESTED_ONLY=Backspace,type   NESTED_SCENES=family,deep
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import * as A from '@automerge/automerge'
import { blockView, createBlock, createPage, outline } from '../../packages/automerge-editorjs/src/page.ts'
import { UI } from './config.mjs'
import { READ, check, finish, open } from './lib.mjs'

const s = await open('/notes')
const { page, context } = s
page.setDefaultTimeout(60_000)
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: UI }).catch(() => {})
const k = page.keyboard
const sleep = (ms) => page.waitForTimeout(ms)
const BLOCKS = '[data-note-engine]:visible .note-engine__holder:not([inert]) .ce-block'
await page.getByRole('toolbar', { name: 'Notes tools' }).waitFor(READ)

const ACTIONS = (process.env.NESTED_ONLY ?? 'Backspace,Delete,cut,type').split(',')
const SCENES = (process.env.NESTED_SCENES ?? 'family,deep,other').split(',')

// [id, text, parent]
const TREES = {
  family: [['A', 'alpha'], ['P', 'parent'], ['C1', 'c1', 'P'], ['C2', 'child two', 'P'], ['C3', 'c3 unselected', 'P'], ['Z', 'zed']],
  deep: [['A', 'alpha'], ['P', 'parent'], ['C1', 'c1', 'P'], ['G1', 'grand one', 'C1'], ['G2', 'grand two', 'C1'], ['C2', 'child two', 'P'], ['G3', 'grand three', 'C2'], ['Z', 'zed']],
}
// Selections as [from block, offset, to block, offset], forwards; a backwards run swaps the ends.
const RANGES = {
  family: [['A', 2, 'C2', 3], ['C2', 2, 'Z', 1], ['A', 0, 'P', 6]],
  deep: [['A', 2, 'C1', 1], ['G1', 2, 'C2', 3], ['A', 0, 'P', 6]],
}

async function seed(tree) {
  let doc = createPage('nested')
  doc = A.change(doc, (d) => { for (const [id, text, parent] of tree) createBlock(d, id, { kind: 'paragraph', text }, parent ?? null, { at: 'last' }) })
  const bytes = A.save(doc)
  const bootstrap = await (await context.request.get(`${UI}/api/chat/v1/bootstrap`, READ)).json()
  const key = crypto.randomUUID()
  const made = await context.request.post(`${UI}/api/documents/v2/documents`, {
    headers: { 'content-type': 'application/json', 'X-CSRF-Token': bootstrap.csrfToken, 'Idempotency-Key': key },
    data: { schema: 'theorem-document/2', idempotencyKey: key, body: { title: 'nested', documentKind: 'authored', canonical: { placement: 'inline', bytesBase64: Buffer.from(bytes).toString('base64'), size: bytes.length, digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}` }, markdownProjection: '' } },
    ...READ,
  })
  const body = await made.json()
  return (body.document ?? body.summary ?? body).documentId
}
const open1 = async (id) => {
  await page.goto(`${UI}/notes/${encodeURIComponent(id)}`, { waitUntil: 'domcontentloaded' })
  await page.locator(`${BLOCKS}[data-id="A"]`).waitFor(READ)
  await sleep(1200)
}
const screenStream = () => page.locator(BLOCKS).evaluateAll((els) => els.map((e) => (e.querySelector('[contenteditable="true"]')?.textContent ?? '').replace(/\u200b/g, '')).join(''))
const screenRows = () => page.locator(BLOCKS).evaluateAll((els) => els.map((e) => (e.querySelector('[contenteditable="true"]')?.textContent ?? '').replace(/\u200b/g, '')))
async function serverStream(id) {
  const response = await context.request.get(`${UI}/api/documents/v2/documents/${encodeURIComponent(id)}?schema=theorem-document%2F2`, READ)
  const body = await response.json()
  const doc = A.load(new Uint8Array(Buffer.from(body.canonical.bytesBase64, 'base64')))
  return outline(doc).ordered.filter(([bid]) => !blockView(doc, bid).trashed).map(([bid]) => String(blockView(doc, bid).text)).join('')
}
async function savedChip() {
  for (let i = 0; i < 120; i += 1) {
    const ok = await page.evaluate(() => [...document.querySelectorAll('span.shrink-0.text-xs')].some((el) => el.textContent.trim() === 'Saved' && el.getClientRects().length > 0))
    if (ok) { await sleep(600); return }
    await sleep(250)
  }
}
/** Where a character boundary of a block's text is on screen. */
const pointAt = (id, offset) =>
  page.evaluate(([block, at]) => {
    const el = document.querySelector(`.ce-block[data-id="${block}"] [contenteditable="true"]`)
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    const node = walker.nextNode()
    const range = document.createRange()
    range.setStart(node, Math.min(at, node.length)); range.setEnd(node, Math.min(at, node.length))
    const box = range.getBoundingClientRect()
    const line = el.getBoundingClientRect()
    return { x: box.left || line.left + 4, y: line.top + line.height / 2 }
  }, [id, offset])
/** A drag with the mouse from one place in the text to another: what a person selects across blocks. */
async function select(from, a, to, b, backwards) {
  const start = await pointAt(from, a)
  const end = await pointAt(to, b)
  const [down, up] = backwards ? [end, start] : [start, end]
  await page.mouse.move(down.x, down.y)
  await page.mouse.down()
  await page.mouse.move((down.x + up.x) / 2, (down.y + up.y) / 2, { steps: 6 })
  await page.mouse.move(up.x, up.y, { steps: 6 })
  await page.mouse.up()
}

/** The blocks a drag from one to another marks (every block between them in reading order), and the texts of the others. */
const unselectedOf = (tree, from, to) => {
  const order = tree.map(([id]) => id)
  const i = order.indexOf(from); const j = order.indexOf(to)
  const [lo, hi] = i <= j ? [i, j] : [j, i]
  return tree.filter((_, at) => at < lo || at > hi).map(([, text]) => text)
}
/** Whether every text appears in the stream, in order. */
const inOrder = (stream, texts) => {
  let at = 0
  for (const text of texts) {
    const found = stream.indexOf(text, at)
    if (found < 0) return false
    at = found + text.length
  }
  return true
}

for (const sceneName of SCENES) {
  for (const range of RANGES[sceneName] ?? []) {
    for (const backwards of [false, true]) {
      for (const action of ACTIONS) {
        const tag = `${sceneName} ${range.join(':')}${backwards ? ' backwards' : ''} ${action}`
        const id = await seed(TREES[sceneName])
        await open1(id)
        const before = await screenRows()
        await select(...range, backwards)
        await sleep(200)
        if (process.env.NESTED_DEBUG) console.log('  selection', JSON.stringify(await page.evaluate(() => ({ text: String(getSelection()), marked: document.querySelectorAll('.ce-block--selected').length, anchor: getSelection().anchorNode?.parentElement?.closest('.ce-block')?.dataset.id, focus: getSelection().focusNode?.parentElement?.closest('.ce-block')?.dataset.id }))))
        if (action === 'cut') await k.press('ControlOrMeta+x')
        else if (action === 'type') await k.type('Q', { delay: 10 })
        else await k.press(action)
        await savedChip()
        const want = unselectedOf(TREES[sceneName], range[0], range[2])
        const onScreen = await screenStream()
        const stored = await serverStream(id)
        check(`${tag}: what nobody selected is on screen, in order`, inOrder(onScreen, want), `${JSON.stringify(onScreen)} want ${JSON.stringify(want)}`)
        check(`${tag}: and in what the server holds`, inOrder(stored, want), `${JSON.stringify(stored)} want ${JSON.stringify(want)}`)
        await k.press('ControlOrMeta+z')
        await sleep(600)
        await k.press('ControlOrMeta+z')
        await sleep(400)
        const undone = await screenRows()
        check(`${tag}: undo gives the page back`, JSON.stringify(undone) === JSON.stringify(before), JSON.stringify(undone))
      }
    }
  }
}

// Other ways a block that holds blocks goes or changes: Backspace at its start (it joins the block before), Delete at the
// end of the block before it, and Turn into on it. What it holds stays, nested, and not one word goes.
if (SCENES.includes('other')) {
  const all = 'alphaparentc1child twoc3 unselectedzed'
  const clickAt = async (id, offset) => { const at = await pointAt(id, offset); await page.mouse.click(at.x, at.y); await sleep(150) }
  // The block's own menu removes that one block: what it held was not selected, so it stays.
  {
    const id = await seed(TREES.family)
    await open1(id)
    await page.locator(`${BLOCKS}[data-id="P"]`).hover(); await sleep(200)
    await page.locator('[data-note-engine]:visible button[aria-label="Block actions"]').first().click(); await sleep(200)
    await page.getByRole('menuitem', { name: 'Delete block', exact: true }).first().click(); await sleep(500)
    await savedChip()
    const want = 'alphac1child twoc3 unselectedzed'
    check('Delete block on a block that holds blocks: what it held stays on screen', (await screenStream()) === want, JSON.stringify(await screenStream()))
    check('Delete block on a block that holds blocks: and in what the server holds', (await serverStream(id)) === want, JSON.stringify(await serverStream(id)))
  }
  const rowsWithDepth = () => page.locator(BLOCKS).evaluateAll((els) => els.map((e) => [(e.querySelector('[contenteditable="true"]')?.textContent ?? '').replace(/\u200b/g, ''), e.style.paddingLeft || e.querySelector('[style*="padding-left"]')?.style.paddingLeft || '']))
  for (const [name, run] of [
    ['Backspace at the start of a block that holds blocks', async () => { await clickAt('P', 0); await k.press('Home'); await k.press('Backspace') }],
    ['Delete at the end of the block before it', async () => { await clickAt('A', 5); await k.press('End'); await k.press('Delete') }],
    ['Turn into on a block that holds blocks', async () => {
      await page.locator(`${BLOCKS}[data-id="P"]`).hover(); await sleep(200)
      await page.locator('[data-note-engine]:visible button[aria-label="Block actions"]').first().click(); await sleep(200)
      await page.getByRole('menuitem', { name: 'Heading 1', exact: true }).first().click(); await sleep(400)
    }],
  ]) {
    const id = await seed(TREES.family)
    await open1(id)
    const before = await rowsWithDepth()
    await run()
    await savedChip()
    const onScreen = await screenStream()
    const stored = await serverStream(id)
    check(`${name}: every word is on screen`, onScreen === all, JSON.stringify(onScreen))
    check(`${name}: and in what the server holds`, stored === all, JSON.stringify(stored))
    check(`${name}: what it held is still nested under it or beside it, not lost (${before.length} rows before)`, (await screenRows()).length >= before.length - 1)
  }
}
await finish(s)
