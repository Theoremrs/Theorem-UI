#!/usr/bin/env bun
// Closure screenshots for the Document Engine's mounted Notes slice (G2).
// Reuses the signed-in e2e kit (full Chromium, the dev OIDC login) and captures
// what the engine actually draws — the visual companion to document-engine.mjs,
// whose assertions read canonical storage. Nothing here is a check; it only
// photographs the live UI so a person can review the closure.
//
//   THEOREM_RUN_DE2=1 bun scripts/e2e/document-engine-shots.mjs
//
// Run `bun run e2e:stack` first. Shots land in DATA_DIR/shots as de2-*.png.
import { join } from 'node:path'
import { LoroDoc } from 'loro-crdt'
import { UI } from './config.mjs'
import { SHOTS, log, finish } from './lib.mjs'
import { MOD, SETTLE, startSession, until } from './notes-port/kit.mjs'

const gate = process.env.THEOREM_RUN_DE2
if (gate !== '1') {
  console.error(
    'document-engine-shots.mjs is gated: set THEOREM_RUN_DE2=1 and run `bun run e2e:stack` first.',
  )
  process.exit(2)
}

const t = await startSession()
const { page } = t
const shot = async (name) => {
  await page.screenshot({ path: join(SHOTS, `de2-${name}.png`) })
  log('shot', `de2-${name}.png`)
}

const engine = page.locator('[data-note-engine]')
const blocks = page.locator('[data-note-engine] [data-block-id]')
const menu = page.locator('.note-slash-menu[role="listbox"]')
const menuRows = page.locator('.note-slash-menu__row[role="option"]')

const typeAtEnd = async (text) => {
  await blocks.last().click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type(text)
}
const newBlock = async () => {
  await typeAtEnd('')
  await page.keyboard.press('Enter')
  await t.sleep(150)
}

/** The canonical block count, read from the API independently of the app. */
const blockCount = async (id) => {
  const response = await t.docs.get(id)
  const find = (v) => {
    if (!v || typeof v !== 'object') return undefined
    if (typeof v.bytesBase64 === 'string') return v.bytesBase64
    for (const inner of Object.values(v)) {
      const found = find(inner)
      if (found) return found
    }
    return undefined
  }
  const bytes = find(response.json)
  if (!bytes) return 0
  const doc = LoroDoc.fromSnapshot(Buffer.from(bytes, 'base64'))
  let n = 0
  const walk = (node) => {
    const attrs = doc.getMap(`attrs:${node.id}`).toJSON()
    if (!('theorem.trash' in attrs)) {
      const text = doc.getText(`text:${node.id}`).toString()
      if (text.length > 0 || Object.keys(attrs).length > 0) n += 1
    }
    for (const child of node.children() ?? []) walk(child)
  }
  for (const root of doc.getTree('blocks').roots() ?? []) walk(root)
  return n
}

const openNote = async (id) => {
  await page.goto(`${UI}/notes/${encodeURIComponent(id)}`, {
    waitUntil: 'domcontentloaded',
    timeout: 120_000,
  })
  await engine.waitFor({ timeout: SETTLE })
  await until(async () => (await blocks.count()) > 0, { what: 'the note’s blocks' })
}

// A block-tree note made the product's way: Markdown through Files, imported.
const seeded = await t.note(
  `DE2 closure ${t.mark}`,
  `# Engine closure ${t.mark}\n\nA body paragraph with **bold** text.\n\n- a list item\n`,
)
const id = seeded.documentId
if (!id) throw new Error('the Files write made no document')
await until(async () => (await blockCount(id)) > 1, { what: 'a block tree' })
await openNote(id)
await shot('01-engine-open')

// Grammar: three backticks make a code block; one undo takes it back.
await newBlock()
await typeAtEnd('```')
await until(
  async () =>
    (await blocks.evaluateAll((els) => els.map((e) => e.getAttribute('data-kind')))).includes('code'),
  { what: 'a code block' },
)
await shot('02-grammar-code')
await page.keyboard.press(`${MOD}+z`)
await t.sleep(300)

// A heading and a checklist, drawn from the document.
await newBlock()
await typeAtEnd('## ')
await typeAtEnd('A heading')
await t.sleep(300)
await newBlock()
await typeAtEnd('[ ] ')
await typeAtEnd('a task')
await t.sleep(300)
await shot('03-grammar-heading-checklist')

// The @ reference menu (decision D): opens at a word start, offers real targets.
await newBlock()
await typeAtEnd('@Engine')
await menu.waitFor({ timeout: SETTLE })
await until(async () => (await menuRows.count()) > 0, { what: 'reference rows' })
await shot('04-reference-menu')
await menuRows.first().click()
await t.sleep(400)
await shot('05-reference-placed')

// Marks are the document's, not the DOM's: they survive a reload.
await page.reload({ waitUntil: 'domcontentloaded', timeout: 120_000 })
await engine.waitFor({ timeout: SETTLE })
await until(async () => (await blocks.count()) > 0, { what: 'the note after reload' })
await shot('06-after-reload')

log('document id', id)
await finish(t)
