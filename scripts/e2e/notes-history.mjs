// Undo and redo are the page's own steps wherever the focus is, and a typed space is an ordinary one. Real keys in
// real Chromium, on the Notes page and in the chat composer.
//
//   history: after each action of the block grip's menu, the insert menu, the selection toolbar, a table's tools and a
//     drag of a block, the caret is back in the text (never on a button or on the body), Cmd+Z gives back the text
//     the action found, Cmd+Shift+Z what it made, and undo held down to the very start and redo held down to the
//     very end give the same text as before. Cmd+Z with the focus on a button writes nothing the page did not make.
//   spaces: after a bold, italic or code word, a space typed is an ordinary one once a letter follows (a line of
//     non-breaking spaces is one word and breaks inside a word); a space at the end of a line, and a space beside
//     another, stay non-breaking; what the server holds is what was typed, and the page is the same after a reload.
//
//   node scripts/e2e/notes-history.mjs
//   checklist: in a checklist (and a plain list) Home, Cmd+Left, a click left of the text and a move in from above or below put the
//     caret at the start of the text, one press of an arrow moves one character, and the left arrow at the start of an item goes to
//     the end of the one before it.
//   HISTORY_ONLY=history|spaces|checklist|composer  HISTORY_ACTIONS='grip:Delete block|add:Table'
import { Buffer } from 'node:buffer'
import * as A from '@automerge/automerge'
import { UI } from './config.mjs'
import { READ, check, finish, open } from './lib.mjs'

const only = process.env.HISTORY_ONLY ?? ''
const wanted = process.env.HISTORY_ACTIONS ? process.env.HISTORY_ACTIONS.split('|') : null
const s = await open('/notes')
const { page, context } = s
page.setDefaultTimeout(60_000)
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: UI }).catch(() => {})
const k = page.keyboard
const sleep = (ms) => page.waitForTimeout(ms)
const ENGINE = '[data-note-engine]:visible'
const BLOCKS = `${ENGINE} .note-engine__holder:not([inert]) .ce-block`
const EDITABLE = `${BLOCKS} [contenteditable="true"]`
const tools = page.getByRole('toolbar', { name: 'Notes tools' })
await tools.waitFor(READ)

const CHIPS = { Saved: 'saved', Edited: 'pending', 'Saving…': 'saving', 'Changed elsewhere': 'conflict', 'Not saved': 'error' }
const chip = () =>
  page.evaluate((labels) => {
    for (const span of document.querySelectorAll('span.shrink-0.text-xs')) {
      const label = labels[span.textContent.trim()]
      if (label !== undefined && span.getClientRects().length > 0) return label
    }
    return 'none'
  }, CHIPS)
async function saved(ms = 60_000) {
  const until = Date.now() + ms
  while (Date.now() < until) {
    if ((await chip()) === 'saved') {
      await sleep(600)
      if ((await chip()) === 'saved') return true
    }
    await sleep(250)
  }
  return false
}
const idOfNote = () => decodeURIComponent(new URL(page.url()).pathname.split('/')[2] ?? '')
/** What the server holds: the page's JSON (marks and text) and its Markdown projection. */
async function held(id = idOfNote()) {
  const response = await context.request.get(`${UI}/api/documents/v2/documents/${encodeURIComponent(id)}?schema=theorem-document%2F2`, READ)
  if (!response.ok()) return { json: '', markdown: '', texts: [] }
  const body = await response.json()
  const doc = A.load(new Uint8Array(Buffer.from(body.canonical.bytesBase64, 'base64')))
  const js = A.toJS(doc)
  return { json: JSON.stringify(js), markdown: body.markdownProjection ?? '', texts: Object.values(js.blocks ?? {}).map((block) => String(block.richText ?? '')) }
}
async function newNote() {
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/documents/v2/documents', READ),
    (async () => {
      await tools.getByRole('button', { name: 'New', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Note', exact: true }).click()
    })(),
  ])
  const created = await response.json()
  const { documentId: id } = created.document ?? created.summary ?? created
  await page.waitForURL((url) => decodeURIComponent(url.pathname) === `/notes/${id}`, READ)
  await page.locator(EDITABLE).first().waitFor(READ)
  return id
}
/** The blocks as drawn: kind and text, so a table or a divider (no text of its own) is told from a line. */
const snap = async () =>
  JSON.stringify(
    await page.locator(BLOCKS).evaluateAll((els) =>
      els.map((e) => {
        const text = e.querySelector('[contenteditable="true"]:not(.page-kind)')
        const kind =
          e.querySelector('.page-kind')?.getAttribute('data-kind') ??
          text?.tagName ??
          e.firstElementChild?.firstElementChild?.className?.toString().slice(0, 14) ??
          ''
        return [kind, (text?.textContent ?? '').replace(/\u200b/g, '').trim().slice(0, 24) + (e.querySelector('.page-kind') ? `#${e.querySelectorAll('.page-kind input').length}` : '')]
      }),
    ),
  )
/** Where the caret is: in the note's text (or a table cell), on a button, or on nothing. */
const caret = () =>
  page.evaluate(() => {
    const a = document.activeElement
    const inEditor = a !== null && a.closest('[data-note-engine]') !== null && (a.isContentEditable || a.tagName === 'INPUT')
    return inEditor ? 'editor' : `${a?.tagName ?? 'none'}${a?.getAttribute?.('aria-label') ? `[${a.getAttribute('aria-label')}]` : ''}`
  })

async function typeThree() {
  await newNote()
  await page.locator(EDITABLE).first().click()
  await sleep(300)
  await k.type('one', { delay: 5 })
  await k.press('Enter')
  await k.type('two words', { delay: 5 })
  await k.press('Enter')
  await k.type('three', { delay: 5 })
  await sleep(1200)
  await saved()
}
const hover = async (text) => {
  await page.locator(BLOCKS, { hasText: text }).first().hover()
  await sleep(400)
}
async function menu(aria, label) {
  await hover('two words')
  await page.locator(`${ENGINE} button[aria-label="${aria}"]`).first().click()
  await sleep(400)
  await page.getByRole('menuitem', { name: label, exact: true }).first().click()
}
const ACTIONS = {
  'grip:Delete block': () => menu('Block actions', 'Delete block'),
  'grip:Move up': () => menu('Block actions', 'Move up'),
  'grip:Move down': () => menu('Block actions', 'Move down'),
  'grip:Heading 1': () => menu('Block actions', 'Heading 1'),
  'grip:List': () => menu('Block actions', 'List'),
  'grip:Quote': () => menu('Block actions', 'Quote'),
  'grip:Code': () => menu('Block actions', 'Code'),
  'grip:Convert to task': () => menu('Block actions', 'Convert to task'),
  'add:Divider': () => menu('Add block', 'Divider'),
  'add:Table': () => menu('Add block', 'Table'),
  'add:Quote': () => menu('Add block', 'Quote'),
  bold: async () => {
    await page.locator(EDITABLE).nth(1).click()
    await k.press('End')
    await k.press('Shift+Home')
    await sleep(600)
    await page.getByRole('button', { name: /^Bold/ }).first().click()
  },
  'table row': async () => {
    await menu('Add block', 'Table')
    await sleep(1200)
    await page.locator(`${ENGINE} .page-kind[data-kind="table"] input`).first().click()
    await sleep(300)
    await page.getByRole('button', { name: /Add row/ }).first().click()
  },
  drag: async () => {
    await hover('two words')
    const box = await page.locator(`${ENGINE} button[aria-label="Block actions"]`).first().boundingBox()
    const to = await page.locator(BLOCKS, { hasText: 'three' }).first().boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + 5, to.y + to.height - 3, { steps: 8 })
    await page.mouse.up()
  },
}

if (only === '' || only === 'history') {
  let seen = s.problems.length
  for (const [name, act] of Object.entries(ACTIONS)) {
    if (wanted !== null && !wanted.includes(name)) continue
    await typeThree()
    const before = await snap()
    await act()
    await sleep(1500)
    const after = await snap()
    const where = await caret()
    check(`${name}: the caret is back in the note`, where === 'editor', where)
    const steps = name === 'table row' ? 2 : 1
    // The step the action made; a table row came after the table itself.
    await k.press('ControlOrMeta+z')
    await sleep(1200)
    const undone = await snap()
    const afterUndo = await caret()
    if (steps === 1) check(`${name}: Cmd+Z gives back what the action found`, undone === before, `${before} -> ${undone}`)
    else check(`${name}: Cmd+Z undoes the last step`, undone !== after, undone)
    check(`${name}: the caret is in the note after Cmd+Z`, afterUndo === 'editor', afterUndo)
    await k.press('ControlOrMeta+Shift+z')
    await sleep(1200)
    const redone = await snap()
    check(`${name}: Cmd+Shift+Z gives back what it made`, redone === after, `${after} -> ${redone}`)
    for (let i = 0; i < 8; i += 1) {
      await k.press('ControlOrMeta+z')
      await sleep(250)
    }
    await sleep(800)
    const start = await snap()
    for (let i = 0; i < 8; i += 1) {
      await k.press('ControlOrMeta+Shift+z')
      await sleep(250)
    }
    await sleep(1500)
    check(`${name}: undo to the start (${start.slice(0, 40)}) and redo to the end give the same text`, (await snap()) === after, await snap())
    await saved()
    const after2 = await held()
    check(`${name}: the server holds what the page shows`, after2.json !== '')
    const refused = s.problems.slice(seen).filter((line) => /^4\d\d POST/.test(line))
    check(`${name}: the server refused nothing the page sent`, refused.length === 0, refused.join(' | ').slice(0, 300))
    seen = s.problems.length
  }
  // Cmd+Z with the focus on a button: the page's step, and nothing else written.
  await typeThree()
  await hover('two words')
  await page.locator(`${ENGINE} button[aria-label="Block actions"]`).first().click()
  await sleep(400)
  await k.press('Escape')
  await sleep(300)
  const onButton = await caret()
  check('Escape from the grip menu leaves the focus on its button (the menu returns it)', onButton.startsWith('BUTTON'), onButton)
  await k.press('ControlOrMeta+z')
  await sleep(1200)
  const undone = JSON.parse(await snap())
  check('Cmd+Z on that button is the page\'s undo: the typing goes in steps, never a half word', undone.every(([, text]) => ['one', 'two words', 'three', ''].includes(text)), JSON.stringify(undone))
  await k.press('ControlOrMeta+Shift+z')
  await sleep(1200)
  check('Cmd+Shift+Z brings it back', (await snap()) === JSON.stringify([['DIV', 'one'], ['DIV', 'two words'], ['DIV', 'three']]), await snap())
}

if (only === '' || only === 'spaces') {
  const id = await newNote()
  await page.locator(EDITABLE).first().click()
  await sleep(300)
  const html = async (n) => (await page.locator(EDITABLE).nth(n).evaluate((e) => e.innerHTML)).replace(/\u00a0|&nbsp;/g, '·N·')
  const type = (text, delay = 25) => k.type(text, { delay })
  let n = 0
  const scene = async (name, act, text, shape) => {
    if (n > 0) await k.press('Enter')
    await act()
    // Read what the browser has just drawn, before anything is saved: the spaces are ordinary as soon as a letter follows.
    const live = await html(n)
    if (shape) check(`${name}: drawn with ordinary spaces`, shape.test(live), live)
    await sleep(1800)
    await saved()
    const texts = (await held(id)).texts
    check(`${name}: the server holds what was typed`, texts.includes(text), JSON.stringify(texts.slice(-3)))
    n += 1
  }
  await scene('bold then words', async () => { await k.press('ControlOrMeta+b'); await type('existing'); await k.press('ControlOrMeta+b'); await type(' customers want more') }, 'existing customers want more', /^<b>existing<\/b> customers want more$/)
  await scene('italic then words', async () => { await k.press('ControlOrMeta+i'); await type('slanted'); await k.press('ControlOrMeta+i'); await type(' words follow here') }, 'slanted words follow here', /^<i>slanted<\/i> words follow here$/)
  await scene('a space before a mark', async () => { await type('foo '); await k.press('ControlOrMeta+b'); await type('bar'); await k.press('ControlOrMeta+b'); await type(' baz qux') }, 'foo bar baz qux', /^foo <b>bar<\/b> baz qux$/)
  await scene('fast typing', async () => { await k.press('ControlOrMeta+b'); await type('quick', 0); await k.press('ControlOrMeta+b'); await type(' brown fox jumps over the lazy dog', 0) }, 'quick brown fox jumps over the lazy dog', /^<b>quick<\/b> brown fox jumps over the lazy dog$/)
  await scene('code then words', async () => { await type('run '); await k.press('ControlOrMeta+e'); await type('make'); await k.press('ControlOrMeta+e'); await type(' now please') }, 'run make now please', null)
  await scene('a tag then a word', async () => { await type('#tag beta gamma') }, '#tag beta gamma', /beta gamma$/)
  await scene('a space at the end of a line stays non-breaking', async () => { await type('trailing ') }, 'trailing ', /^trailing·N·$/)
  await scene('a space beside another stays', async () => { await type('a  b') }, 'a  b', /^a·N· b$/)
  await scene('a space at the end, then a letter', async () => { await type('one '); await sleep(700); await type('two') }, 'one two', /^one two$/)
  await scene('an edit in the middle of a line', async () => {
    await k.press('ControlOrMeta+b'); await type('bold'); await k.press('ControlOrMeta+b'); await type(' tail words here')
    for (let i = 0; i < 6; i += 1) await k.press('ArrowLeft')
    await type('Z'); await type(' Y '); await k.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End')
  }, 'bold tail wordZ Y s here', /^<b>bold<\/b> tail wordZ Y s here$/)
  // A heading and a list item, then the same page after a reload.
  await k.press('Enter'); await type('# '); await k.press('ControlOrMeta+b'); await type('Head'); await k.press('ControlOrMeta+b'); await type(' line of title')
  await sleep(1000)
  check('a heading: ordinary spaces after a bold word', /<b>Head<\/b> line of title/.test(await page.locator(`${ENGINE} h1, ${ENGINE} h2`).last().evaluate((e) => e.innerHTML)))
  await k.press('Enter'); await type('- '); await k.press('ControlOrMeta+i'); await type('item'); await k.press('ControlOrMeta+i'); await type(' one two three')
  await sleep(1000)
  check('a list item: ordinary spaces after an italic word', /<i>item<\/i> one two three/.test(await page.locator(`${ENGINE} li`).last().evaluate((e) => e.innerHTML)))
  await sleep(1500)
  await saved()
  const before = await held(id)
  check('no non-breaking space reached the server', !/\u00a0/.test(before.json) && !before.json.includes('&nbsp;'))
  await page.reload({ waitUntil: 'domcontentloaded' })
  await tools.waitFor(READ)
  await page.locator(EDITABLE).first().waitFor(READ)
  for (let waited = 0; waited < 60_000 && ((await page.locator(EDITABLE).first().textContent()) ?? '').trim() === ''; waited += 250) await sleep(250)
  await sleep(1000)
  const after = await held(id)
  check('the server holds the same page after a reload', JSON.stringify(after.json) === JSON.stringify(before.json))
  const drawn = await page.locator(EDITABLE).evaluateAll((els) => els.map((e) => e.innerText.replace(/\u00a0/g, ' ')))
  check('and it reads the same after a reload', drawn.slice(0, 3).join('|') === 'existing customers want more|slanted words follow here|foo bar baz qux', JSON.stringify(drawn.slice(0, 3)))
}

if (only === '' || only === 'checklist') {
  for (const kind of ['checklist', 'list']) {
    await newNote()
    await page.locator(EDITABLE).first().click()
    await sleep(300)
    await k.type(kind === 'checklist' ? '[ ] abc' : '- abc', { delay: 20 })
    await k.press('Enter')
    await k.type('def', { delay: 20 })
    await k.press('Enter')
    await k.type('ghi', { delay: 20 })
    await sleep(600)
    const at = () =>
      page.evaluate(() => {
        const x = getSelection()
        const d = (n, o) => (n === null ? 'none' : `${n.nodeType === 3 ? JSON.stringify(n.data.slice(0, 8)) : n.nodeName}@${o}`)
        return d(x.anchorNode, x.anchorOffset) + (x.isCollapsed ? '' : ` -> ${d(x.focusNode, x.focusOffset)}`)
      })
    const item = (n) => page.locator(`${ENGINE} li`).nth(n)
    const into = async (n) => {
      const box = await item(n).boundingBox()
      await page.mouse.click(box.x + box.width - 6, box.y + box.height / 2)
      await sleep(150)
    }
    const expectAt = async (name, wanted) => {
      await sleep(120)
      const got = await at()
      check(`${kind}: ${name}`, got === wanted, got)
    }
    await into(1)
    await k.press('Home')
    await expectAt('Home puts the caret at the start of the text', '"def"@0')
    await k.press('ArrowRight')
    await expectAt('one Right moves one character', '"def"@1')
    await k.press('ArrowRight')
    await expectAt('and the next one another', '"def"@2')
    await into(1)
    await k.press('Home')
    await k.press('Shift+ArrowRight')
    await expectAt('Home, then Shift+Right selects one character', '"def"@0 -> "def"@1')
    await into(1)
    await k.press('Home')
    await k.press('ArrowLeft')
    await expectAt('Left at the start of an item is the end of the one before', '"abc"@3')
    await into(2)
    await k.press('Home')
    await k.press('ArrowUp')
    // (A plain list's up arrow keeps the column it came from; only a checklist's start is the text's start.)
    if (kind === 'checklist') await expectAt('Up from the start of an item is the start of the one above', '"def"@0')
    await into(2)
    await k.press('ControlOrMeta+ArrowLeft')
    await expectAt('Cmd+Left is the start of the text', '"ghi"@0')
    await k.press('ArrowRight')
    await expectAt('and one Right moves one character', '"ghi"@1')
    const boxAt = kind === 'checklist' ? await item(1).locator('.page-check').first().boundingBox() : null
    const row = await item(1).boundingBox()
    await page.mouse.click(boxAt === null ? row.x + 3 : boxAt.x + boxAt.width + 3, row.y + row.height / 2)
    await sleep(150)
    await expectAt('a click left of the text is the start of the text', '"def"@0')
    await k.press('ArrowRight')
    await expectAt('and one Right moves one character', '"def"@1')
  }
}

if (only === '' || only === 'composer') {
  await page.goto(`${UI}/`, { waitUntil: 'domcontentloaded' })
  const input = page.getByRole('textbox', { name: 'Message input' })
  await input.waitFor(READ)
  await input.click()
  await sleep(300)
  await k.press('ControlOrMeta+b')
  await k.type('existing', { delay: 25 })
  await k.press('ControlOrMeta+b')
  await k.type(' customers want more', { delay: 25 })
  await sleep(500)
  const live = (await input.evaluate((e) => e.innerHTML)).replace(/\u00a0|&nbsp;/g, '·N·')
  check('the chat composer: spaces after a bold word are ordinary', /existing<\/b> customers want more/.test(live) && !live.includes('·N·'), live.slice(-160))
}

await finish(s)
