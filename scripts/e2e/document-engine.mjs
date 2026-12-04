#!/usr/bin/env bun
// The Document Engine's mounted rows, live: one check per Stage 2 acceptance ID
// that the Notes slice can exercise in a real browser against a real Theorem.
//
//   THEOREM_RUN_DE2=1 bun scripts/e2e/document-engine.mjs --check TR-B05
//   THEOREM_RUN_DE2=1 bun scripts/e2e/document-engine.mjs            (every row)
//   THEOREM_RUN_DE2=1 bun scripts/e2e/document-engine.mjs --list
//
// `--check` takes a comma list; an entry matches an ID exactly or as a prefix.
// Without the gate the run refuses and exits 2: a live row is never claimed by
// an unexecuted check. Run `bun run e2e:stack` first (the app and the API), as
// the other scenarios in this directory require.
//
// Every assertion reads CANONICAL storage: the document's snapshot bytes,
// fetched independently of the app and walked the way `blocks_in_order` walks
// them. The Markdown projection is read only to prove it was NOT the path a save
// took.
//
// Rows this runner covers: TR-B05 (partly, see its steps), TR-B06, TR-B07
// (partly), TR-B10, TR-B12. A step a slice cannot meet is recorded BLOCKED with
// its reason rather than passed: a blocked step fails the row, and the reason is
// the handoff. Rows with no check here (TR-B02, TR-B04, TR-B09, TR-B11) fail
// loudly by name, because a declared live command that silently passes nothing
// is worse than one that says so.
import { LoroDoc } from 'loro-crdt'
import { UI } from './config.mjs'
import { check, finish, log } from './lib.mjs'
import { MOD, SETTLE, startSession, until } from './notes-port/kit.mjs'

/** The rows this file knows how to run. */
const checks = new Map()

function define(id, claim, fn) {
  checks.set(id, { id, claim, fn })
}

// ---------------------------------------------------------------- canonical

/** The first `bytesBase64` anywhere in an answer: the canonical snapshot. */
function findBytes(value) {
  if (!value || typeof value !== 'object') return undefined
  if (typeof value.bytesBase64 === 'string') return value.bytesBase64
  for (const inner of Object.values(value)) {
    const found = findBytes(inner)
    if (found) return found
  }
  return undefined
}

/** The document's canonical Loro document, read from the API rather than the app. */
async function canonicalOf(t, documentId) {
  const response = await t.docs.get(documentId)
  const bytes = findBytes(response.json)
  if (bytes === undefined)
    throw new Error('the document has no inline canonical snapshot')
  return LoroDoc.fromSnapshot(Buffer.from(bytes, 'base64'))
}

/**
 * Every content block of a canonical document, in order.
 *
 * The walk `blocks_in_order` makes: every root and its children, a parked
 * subtree left out, a block counted when it has text or attributes.
 */
function outlineOf(doc) {
  const blocks = []
  const walk = (node) => {
    const attrs = doc.getMap(`attrs:${node.id}`).toJSON()
    if ('theorem.trash' in attrs) return
    const text = doc.getText(`text:${node.id}`)
    const value = text.toString()
    if (value.length > 0 || Object.keys(attrs).length > 0)
      blocks.push({
        id: node.id,
        kind: typeof attrs.kind === 'string' ? attrs.kind : 'paragraph',
        attrs,
        text: value,
        delta: text.toDelta(),
      })
    for (const child of node.children() ?? []) walk(child)
  }
  for (const root of doc.getTree('blocks').roots() ?? []) walk(root)
  return blocks
}

/** The canonical outline of a note, read independently of the app. */
const outline = async (t, documentId) =>
  outlineOf(await canonicalOf(t, documentId))

/** A mark's run over the text, as the canonical delta records it. */
function markedRuns(delta, mark) {
  return delta
    .filter((run) => run.attributes && run.attributes[mark])
    .map((run) => run.insert)
}

// ------------------------------------------------------------------ the app

/**
 * The engine's editor inside the open note.
 *
 * The notes workspace keeps every open note mounted (`defaultRenderer` on the
 * dock) and shows one: the focused pane, the route's note. The rows drive that
 * one -- typing into a hidden pane would test a note nobody is looking at.
 */
const engine = (page) => page.locator('[data-note-engine]:visible')
const blockElements = (page) => engine(page).locator('[data-block-id]')

/** Open a note by id and wait for the engine's editor. */
async function openEngine(t, documentId, page = t.page) {
  await page.goto(`${UI}/notes/${encodeURIComponent(documentId)}`, {
    waitUntil: 'domcontentloaded',
    timeout: 120_000,
  })
  await engine(page).waitFor({ timeout: SETTLE })
  await until(async () => (await blockElements(page).count()) > 0, {
    what: 'the note’s blocks',
  })
  await panesSettled(page)
}

/**
 * Wait until the workspace has stopped opening the panes its layout holds.
 *
 * The notes workspace restores every note a person left open, and each pane
 * opens its own document and draws its own editor. A row may only start typing
 * once that is over: the document has one selection, so a pane still arriving
 * can move it (that is a defect of its own, but a row that types through it
 * measures the race, not the grammar).
 */
async function panesSettled(page, quiet = 400) {
  let seen = -1
  for (;;) {
    const count = await page.locator('[data-note-engine]').count()
    if (count === seen) return count
    seen = count
    await page.waitForTimeout(quiet)
    if ((await page.locator('[data-note-engine]').count()) !== seen) continue
    return count
  }
}

/** The kinds the editor is drawing, in order. */
async function drawnKinds(page) {
  return blockElements(page).evaluateAll((elements) =>
    elements.map((element) => element.getAttribute('data-kind') ?? ''),
  )
}

/**
 * The caret inside one block, as UTF-16 offsets and the block's length.
 *
 * `null` when the document's selection is not in that block: a keystroke then
 * lands somewhere else, which is what these rows must never do silently.
 */
function caretOf(block) {
  return block.evaluate((element) => {
    const selection = element.ownerDocument.getSelection()
    if (selection === null || selection.rangeCount === 0) return null
    const range = selection.getRangeAt(0)
    if (!element.contains(range.startContainer)) return null
    if (!element.contains(range.endContainer)) return null
    const upTo = (node, offset) => {
      const measure = element.ownerDocument.createRange()
      measure.selectNodeContents(element)
      measure.setEnd(node, offset)
      return measure.toString().length
    }
    return {
      start: upTo(range.startContainer, range.startOffset),
      end: upTo(range.endContainer, range.endOffset),
      length: (element.textContent ?? '').length,
    }
  })
}

/**
 * Put the caret at the end of the last block, and type.
 *
 * The caret is placed rather than clicked into existence. A pointer click is the
 * browser's to interpret -- on an empty line it can land below the last block,
 * where Editor.js adds a block of its own that no model block answers for -- and
 * what these rows claim is that the grammar runs on real keystrokes, not that a
 * click lands true. The keys below are real: the same keydown/beforeinput/
 * composition sequence a person's keyboard sends.
 *
 * The caret is read back before a character is typed. A keystroke that lands in
 * another line (or another pane's note) fails the row here instead of measuring
 * something nobody asked about.
 */
async function typeAtEnd(page, text) {
  const last = blockElements(page).last()
  // An editor that is still opening rebuilds its block under the caret: the
  // caret is placed, then read back after the page has had a frame to settle,
  // and placed again when the block was rebuilt. A keystroke that lands in
  // another line (or another pane's note) fails the row rather than measuring
  // something nobody asked about.
  let caret = null
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await last.evaluate((element) => {
      element.focus()
      const range = element.ownerDocument.createRange()
      range.selectNodeContents(element)
      range.collapse(false)
      const selection = element.ownerDocument.getSelection()
      if (selection === null) return
      selection.removeAllRanges()
      selection.addRange(range)
    })
    await page.waitForTimeout(120)
    caret = await caretOf(last)
    if (caret !== null && caret.start === caret.length) {
      await page.keyboard.type(text)
      return
    }
  }
  throw new Error(
    'the caret did not reach the end of the last block: ' +
      JSON.stringify(caret),
  )
}

/** Wait until the canonical document holds `text` in a block. */
const saved = (t, documentId, text, timeout = SETTLE) =>
  until(
    async () =>
      (await outline(t, documentId)).some((block) => block.text.includes(text)),
    { timeout, what: `${JSON.stringify(text)} in canonical storage` },
  )

/**
 * A note whose canonical is a block tree, made the way the product makes one:
 * Markdown written through the Files route, which Theorem imports into blocks.
 */
async function blockNote(t, title, markdown) {
  const written = await t.note(title, markdown)
  if (!written.documentId) throw new Error('the Files write made no document')
  // A note the Markdown editor could carry is one paragraph; the engine's note
  // is a tree of blocks, which is what the Files import makes of real Markdown.
  await until(async () => (await outline(t, written.documentId)).length > 1, {
    what: 'the note to hold a block tree',
  })
  return written.documentId
}

/**
 * The transaction requests the app made for a note, as the network saw them.
 *
 * Watched rather than trusted: the row claims a save goes through `transact` as
 * incremental bytes, and that is a property of the request, not of the code.
 */
function watchTransactions(page) {
  const seen = []
  page.on('request', (request) => {
    const url = request.url()
    if (!/\/api\/documents\/v2\/documents\/[^/]+\/transactions$/.test(url))
      return
    let body
    try {
      body = JSON.parse(request.postData() ?? '{}')
    } catch {
      body = undefined
    }
    seen.push({ url, method: request.method(), body })
  })
  const files = []
  page.on('request', (request) => {
    if (
      /\/api\/files\/v1\/content/.test(request.url()) &&
      request.method() !== 'GET'
    )
      files.push(request.url())
  })
  return { seen, files }
}

// ----------------------------------------------------------------- the rows

define(
  'TR-B12',
  'a real note opens in the engine and saves through transact',
  async (t) => {
    const documentId = await blockNote(
      t,
      `DE2 slice ${t.mark}`,
      `# Engine ${t.mark}\n\nA body written through Files.\n`,
    )
    const network = watchTransactions(t.page)
    await openEngine(t, documentId)

    const before = await outline(t, documentId)
    const kinds = await drawnKinds(t.page)
    t.expect(
      'the engine draws the document’s blocks',
      kinds.length === before.length && kinds[0] === 'heading',
      `${kinds.join(',')} vs ${before.map((block) => block.kind).join(',')}`,
    )
    t.expect(
      'the notes page keeps its layout',
      (await t.page.locator('.theorem-note.note-engine').count()) > 0,
    )

    const word = `typed-${t.mark}`
    await typeAtEnd(t.page, ` ${word}`)
    await saved(t, documentId, word)
    const after = await outline(t, documentId)
    t.expect(
      'the typed text is in canonical storage',
      after.some((block) => block.text.includes(word)),
      after
        .map((block) => block.text)
        .join(' | ')
        .slice(0, 200),
    )
    t.expect(
      'the save was a transact of incremental bytes',
      network.seen.length > 0 &&
        network.seen.every((entry) => Array.isArray(entry.body?.updatesBase64)),
      `${network.seen.length} transaction(s)`,
    )
    t.expect(
      'the save carried no Markdown body',
      network.seen.every(
        (entry) => entry.body?.markdownProjection === undefined,
      ),
    )
    t.expect(
      'the note was not written through the Files route',
      network.files.length === 0,
      network.files.join(','),
    )
    // The authority derives the Markdown projection from the blocks it now holds.
    await until(async () => (await t.markdownOf(documentId)).includes(word), {
      what: 'the projection to follow the blocks',
    })
    t.expect('the projection follows the committed blocks', true)
  },
)

define(
  'TR-B10',
  'the interaction grammar runs on real keys, one undo step each',
  async (t) => {
    const documentId = await blockNote(
      t,
      `DE2 grammar ${t.mark}`,
      `# Grammar ${t.mark}\n\nBody of the grammar note ${t.mark}.\n`,
    )
    await openEngine(t, documentId)

    const blockCount = async () => (await outline(t, documentId)).length
    const blockArrives = (count) =>
      until(async () => (await blockCount()) === count, {
        what: 'a new block to type in',
        timeout: 6000,
      }).catch(() => null)

    // A fresh, empty block to type markers into.
    const newBlock = async () => {
      const before = await blockCount()
      await typeAtEnd(t.page, '')
      await t.page.keyboard.press('Enter')
      // Enter ends the line. On a list's empty last line it is the person leaving
      // the list -- that block becomes the paragraph they write on -- and the
      // next Enter makes the block after it.
      if ((await blockArrives(before + 1)) === null) {
        await typeAtEnd(t.page, '')
        await t.page.keyboard.press('Enter')
        await until(async () => (await blockCount()) === before + 1, {
          what: 'a new block to type in',
        })
      }
      return before + 1
    }

    // The third backtick: a code block, caret inside.
    const beforeFence = await newBlock()
    await typeAtEnd(t.page, '```')
    await until(
      async () =>
        (await outline(t, documentId)).some((block) => block.kind === 'code'),
      { what: 'a code block' },
    )
    const fenced = (await outline(t, documentId)).filter(
      (block) => block.kind === 'code',
    )
    t.expect('three backticks make a code block', fenced.length === 1)
    t.expect('the backticks are not the block’s text', fenced[0]?.text === '')
    t.expect(
      'the block is drawn as code',
      (await drawnKinds(t.page)).includes('code'),
    )
    // One undo takes the whole transform back.
    await t.page.keyboard.press(`${MOD}+z`)
    await until(
      async () =>
        !(await outline(t, documentId)).some((block) => block.kind === 'code'),
      { what: 'one undo to leave the code block' },
    )
    t.expect('one undo reverses the whole transform', true)
    t.expect(
      'no extra block was added',
      (await outline(t, documentId)).length === beforeFence,
    )

    // The third hyphen: a divider and a line to keep writing on.
    await newBlock()
    await typeAtEnd(t.page, '---')
    await until(
      async () =>
        (await outline(t, documentId)).some(
          (block) => block.kind === 'divider',
        ),
      { what: 'a divider' },
    )
    const afterDivider = await outline(t, documentId)
    const dividerAt = afterDivider.findIndex(
      (block) => block.kind === 'divider',
    )
    t.expect('three hyphens make a divider', dividerAt >= 0)
    t.expect(
      'a paragraph follows the divider, ready to type on',
      afterDivider[dividerAt + 1]?.kind === 'paragraph',
      afterDivider.map((block) => block.kind).join(','),
    )
    await typeAtEnd(t.page, 'after')
    await saved(t, documentId, 'after')
    t.expect('the caret is on the new line', true)

    // `#` and a space: a heading.
    await newBlock()
    await typeAtEnd(t.page, '## ')
    await until(
      async () =>
        (await outline(t, documentId)).some(
          (block) => block.kind === 'heading' && block.attrs.level === 2,
        ),
      { what: 'a level 2 heading' },
    )
    t.expect('a hash and a space make a heading', true)

    // A list marker and a checklist marker.
    await newBlock()
    await typeAtEnd(t.page, '- ')
    await until(
      async () =>
        (await outline(t, documentId)).some((block) => block.kind === 'list'),
      { what: 'a list' },
    )
    t.expect('a hyphen and a space make a list', true)
    await newBlock()
    await typeAtEnd(t.page, '[ ] ')
    await until(
      async () =>
        (await outline(t, documentId)).some(
          (block) => block.kind === 'checklist',
        ),
      { what: 'a checklist' },
    )
    t.expect('brackets and a space make a checklist', true)

    // A formatting pair, and the literal escapes.
    await newBlock()
    await typeAtEnd(t.page, '**bold**')
    await until(
      async () =>
        (await outline(t, documentId)).some((block) =>
          block.delta.some(
            (run) => run.attributes?.bold && run.insert === 'bold',
          ),
        ),
      { what: 'a bold run' },
    )
    t.expect('a typed pair leaves its mark', true)

    await newBlock()
    await typeAtEnd(t.page, '\\# ')
    // The literal reaches canonical storage as typed: the backslash, the hash,
    // and a space -- no heading.
    await until(
      async () =>
        (await outline(t, documentId)).some((block) => block.text === '\\# '),
      { what: 'a literal escaped marker' },
    )
    const escaped = (await outline(t, documentId)).filter(
      (block) => block.text === '\\# ',
    )
    t.expect(
      'an escaped marker stays literal',
      escaped.length === 1,
      JSON.stringify(escaped.map((b) => b.text)),
    )

    // Inside a code block nothing triggers.
    await newBlock()
    await typeAtEnd(t.page, '```')
    await until(
      async () =>
        (await outline(t, documentId)).some((block) => block.kind === 'code'),
      { what: 'a code block to type into' },
    )
    await typeAtEnd(t.page, '## ')
    // Inside a code block no marker fires: the hashes are stored as the text
    // they are, in the block the fence made.
    await until(
      async () =>
        (await outline(t, documentId)).some(
          (block) => block.kind === 'code' && block.text.includes('##'),
        ),
      { what: 'the hashes inside the code block' },
    )
    const inCode = (await outline(t, documentId)).filter(
      (block) => block.kind === 'code' && block.text.includes('##'),
    )
    t.expect('a code block keeps its hashes literal', inCode.length === 1)
  },
)

define('TR-B06', 'text, marks and input survive a real browser', async (t) => {
  const documentId = await blockNote(
    t,
    `DE2 input ${t.mark}`,
    `Input of the note ${t.mark}.\n\nA second paragraph.\n`,
  )
  await openEngine(t, documentId)

  // A surrogate pair, CJK and RTL in one run: offsets must not split a code point.
  const unicode = `a😀中עב-${t.mark}`
  await typeAtEnd(t.page, ` ${unicode}`)
  await saved(t, documentId, unicode)
  t.expect('emoji, CJK and RTL round-trip exactly', true)

  // A malicious paste: the text, never the markup.
  const pasted = `pasted-${t.mark}`
  await blockElements(t.page).last().click()
  await t.page.evaluate(
    ({ text }) => {
      const element = document.activeElement
      if (element === null) throw new Error('nothing is focused')
      const data = new DataTransfer()
      data.setData('text/plain', text)
      data.setData('text/html', '<img src=x onerror=alert(1)><b>bold</b>')
      element.dispatchEvent(
        new ClipboardEvent('paste', {
          clipboardData: data,
          bubbles: true,
          cancelable: true,
        }),
      )
    },
    { text: pasted },
  )
  await saved(t, documentId, pasted)
  const pastedBlock = (await outline(t, documentId)).find((block) =>
    block.text.includes(pasted),
  )
  t.expect(
    'a paste keeps its text and drops its markup',
    pastedBlock !== undefined && !/[<>]/.test(pastedBlock.text),
    pastedBlock?.text.slice(0, 80),
  )

  // A composition event sequence: the composed text is what the document takes.
  const composed = `ime-${t.mark}`
  await t.page.evaluate((text) => {
    const element = document.activeElement
    if (element === null) throw new Error('nothing is focused')
    element.dispatchEvent(
      new CompositionEvent('compositionstart', { bubbles: true }),
    )
    element.textContent = `${element.textContent ?? ''}${text}`
    element.dispatchEvent(
      new CompositionEvent('compositionend', { bubbles: true, data: text }),
    )
  }, composed)
  await saved(t, documentId, composed)
  t.expect('a composition lands in the document', true)

  // A typed pair, so a mark is in the document to be drawn again.
  await typeAtEnd(t.page, ' **bold**')
  await until(
    async () =>
      (await outline(t, documentId)).some((block) =>
        block.delta.some(
          (run) => run.attributes?.bold && run.insert === 'bold',
        ),
      ),
    { what: 'a bold run in the document' },
  )

  // Marks survive a reload: they are the document's, not the DOM's.
  await t.page.reload({ waitUntil: 'domcontentloaded', timeout: 120_000 })
  await engine(t.page).waitFor({ timeout: SETTLE })
  await until(async () => (await blockElements(t.page).count()) > 0, {
    what: 'the note after a reload',
  })
  const drawn = await blockElements(t.page).evaluateAll((elements) =>
    elements.map((element) => element.innerHTML),
  )
  t.expect(
    'the marks are drawn again from the document',
    drawn.some((html) => html.includes('data-mark="bold"')),
    drawn.join(' | ').slice(0, 200),
  )
})

define(
  'TR-B05',
  'split and order hold; a nested block is not drawn yet',
  async (t) => {
    const documentId = await blockNote(
      t,
      `DE2 structure ${t.mark}`,
      `First paragraph of ${t.mark}.\n\nSecond paragraph.\n`,
    )
    await openEngine(t, documentId)
    const before = await outline(t, documentId)

    // Split: Enter in the middle of the first paragraph makes two blocks.
    const first = blockElements(t.page).first()
    await first.click()
    await t.page.keyboard.press('Home')
    for (let index = 0; index < 5; index += 1)
      await t.page.keyboard.press('ArrowRight')
    await t.page.keyboard.press('Enter')
    await until(
      async () => (await outline(t, documentId)).length === before.length + 1,
      { what: 'a split block' },
    )
    const after = await outline(t, documentId)
    t.expect('Enter splits the block', after.length === before.length + 1)
    t.expect(
      'the split keeps every character, in order',
      after[0].text + after[1].text === before[0].text,
      after.map((block) => JSON.stringify(block.text)).join(','),
    )
    t.expect(
      'both halves are drawn',
      (await blockElements(t.page).count()) === after.length,
    )
    t.blocked(
      'a nested block is drawn in its own view',
      'the slice presents a document’s root blocks; a nested tool’s child view is the binding’s `scope` feature, wired with the full surface in Stage 5',
    )
    t.blocked(
      'concurrent moves are reconciled between two peers',
      'no inbound document transport is mounted in this slice (Stage 3 sync); the only writer is this pane',
    )
  },
)

define(
  'TR-B07',
  'a second client sees committed work on open, not live',
  async (t) => {
    const documentId = await blockNote(
      t,
      `DE2 peers ${t.mark}`,
      `Shared paragraph of ${t.mark}.\n\nAnd a second one.\n`,
    )
    await openEngine(t, documentId)
    const other = await t.context.newPage()
    await openEngine(t, documentId, other)

    const word = `peer-${t.mark}`
    await typeAtEnd(t.page, ` ${word}`)
    await saved(t, documentId, word)

    // The second client is not pushed the change: nothing delivers inbound bytes
    // to a mounted session yet, and pretending otherwise would claim the row.
    const otherBefore = await blockElements(other).evaluateAll((elements) =>
      elements.map((element) => element.textContent ?? ''),
    )
    t.expect(
      'the second client was not pushed the edit',
      !otherBefore.some((text) => text.includes(word)),
      otherBefore.join(' | ').slice(0, 120),
    )
    t.blocked(
      'an inbound patch touches only its own view, without echo',
      'no inbound document transport (the `changes` feed) is mounted in this slice; Stage 3 owns it',
    )

    // What a second client does get: the committed work, on open.
    await other.reload({ waitUntil: 'domcontentloaded', timeout: 120_000 })
    await engine(other).waitFor({ timeout: SETTLE })
    await until(
      async () =>
        (
          await blockElements(other).evaluateAll((elements) =>
            elements.map((element) => element.textContent ?? ''),
          )
        ).some((text) => text.includes(word)),
      { what: 'the second client to read the committed text' },
    )
    t.expect('a second client reads the committed work', true)
    await other.close()
  },
)

// -------------------------------------------------------------------- runner

const gate = process.env.THEOREM_RUN_DE2
if (gate !== '1') {
  console.error(
    'document-engine.mjs is a live check and is gated: set THEOREM_RUN_DE2=1 and run `bun run e2e:stack` first.',
  )
  process.exit(2)
}

const args = process.argv.slice(2)
const only = (() => {
  const at = args.indexOf('--check')
  if (at < 0) return []
  return (args[at + 1] ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
})()

if (args.includes('--list')) {
  for (const entry of checks.values())
    console.log(`${entry.id}  ${entry.claim}`)
  process.exit(0)
}

for (const wanted of only)
  if (![...checks.keys()].some((id) => id.startsWith(wanted)))
    throw new Error(
      `no check for ${wanted}: this runner covers ${[...checks.keys()].join(', ')}`,
    )

const plan = [...checks.values()].filter(
  (entry) =>
    only.length === 0 || only.some((wanted) => entry.id.startsWith(wanted)),
)
if (plan.length === 0) throw new Error('no check selected')

const t = await startSession()
// A step a slice cannot meet is recorded rather than passed.
t.blocked = (label, reason) => {
  t.steps.push({ label, passed: false, blocked: true, detail: reason })
}

const results = []
for (const entry of plan) {
  t.steps.length = 0
  log('running', entry.id)
  let thrown
  try {
    await entry.fn(t)
  } catch (error) {
    thrown = error
  }
  const failing = t.steps.filter((step) => !step.passed && !step.blocked)
  const blocked = t.steps.filter((step) => step.blocked)
  const passed =
    !thrown &&
    t.steps.length > 0 &&
    failing.length === 0 &&
    blocked.length === 0
  const detail = thrown
    ? `threw: ${String(thrown?.message ?? thrown)
        .split('\n')[0]
        .slice(0, 300)}`
    : blocked.length
      ? `blocked: ${blocked.map((step) => `${step.label} (${step.detail})`).join('; ')}`
      : failing.length
        ? `failed: ${failing.map((step) => `${step.label} (${step.detail})`).join('; ')}`
        : `${t.steps.length} steps`
  check(`${entry.id}: ${entry.claim}`, passed, detail)
  results.push({ id: entry.id, passed, detail })
}

await finish(t)
