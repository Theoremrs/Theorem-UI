#!/usr/bin/env bun
// The Document Engine's mounted rows, live: one check per supported acceptance
// ID, in a real browser against a real Theorem.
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
// Editor commit checks read canonical snapshot bytes independently of the app
// and walk them the way `blocks_in_order` does. Source-file checks read the
// source owner's bytes; they make no claim about canonical editor commits.
//
// Rows this runner covers: TR-B05 (partly), TR-B06, TR-B07, TR-B10, TR-B12,
// TR-O03 (partly), TR-O07 (partly), TR-S02/S04 (partly), and TR-U04 (partly).
// An uncovered step is recorded
// BLOCKED with its reason: a blocked step fails the row, and the reason is
// the handoff. Rows with no check here (TR-B02, TR-B04, TR-B09, TR-B11) fail
// loudly by name, because a declared live command that silently passes nothing
// is worse than one that says so.
import { LoroDoc } from 'loro-crdt'
import { UI } from './config.mjs'
import { check, finish, log } from './lib.mjs'
import { MOD, SETTLE, startSession, until } from './notes-port/kit.mjs'
import { checkSourceFiles, SOURCE_FILES_CLAIM } from './source-files-tru04.mjs'
import {
  drawnNodes,
  nodeShapeOf,
  outlineOf,
  parkedIdsOf,
  shapeOf,
  treeProblems,
} from './document-engine-tree.mjs'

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
 * The walk is `blocks_in_order`'s, kept in ./document-engine-tree.mjs with the
 * structural comparison the concurrent-peer step of TR-B05 makes, so the oracle
 * can be checked without a browser.
 */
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
const engine = (page) =>
  page.locator('[data-note-engine]:visible:not(.theorem-composer *)')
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
async function typeAtEnd(page, text, last = blockElements(page).last()) {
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

// -------------------------------------------------------- two peers, one note

/** A peer's own view: the blocks it draws, and the parent that drew them. */
const drawnTree = (page) => blockElements(page).evaluateAll(drawnNodes)

/** The authority's tree, read independently of both apps. */
const canonicalTree = async (t, documentId) =>
  nodeShapeOf(await canonicalOf(t, documentId))

/** Where two shapes first differ, for a step's detail. */
function firstDifference(authority, drawn) {
  const length = Math.max(authority.length, drawn.length)
  for (let at = 0; at < length; at += 1) {
    if (authority[at] === drawn[at]) continue
    return `at ${at}: authority ${authority[at] ?? '(end)'} vs peer ${
      drawn[at] ?? '(end)'
    }`
  }
  return ''
}

/**
 * Wait until every peer draws exactly the tree the authority holds.
 *
 * The claim is agreement, so every reading takes all of them: the note's
 * canonical tree, read from the API, and each peer's own presentation of it.
 * It answers the last reading instead of throwing, so a step that fails says
 * which peer differs and where the two part.
 */
async function treeAgreement(t, documentId, peers, timeout = 90_000) {
  const deadline = Date.now() + timeout
  let last = { agreed: false, authority: [], peers: new Map() }
  for (;;) {
    last = {
      agreed: true,
      authority: shapeOf(await canonicalTree(t, documentId)),
      peers: new Map(),
    }
    for (const [name, page] of peers) {
      const drawn = shapeOf(await drawnTree(page))
      last.peers.set(name, drawn)
      if (drawn.join('\n') !== last.authority.join('\n')) last.agreed = false
    }
    if (last.agreed) return last
    if (Date.now() > deadline) return last
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
}

/** A reading as one line: which peer differs, and where. */
function agreementDetail(reading) {
  if (reading.agreed) return `${reading.authority.length} blocks`
  for (const [name, drawn] of reading.peers)
    if (drawn.join('\n') !== reading.authority.join('\n'))
      return `${name}: ${firstDifference(reading.authority, drawn)}`
  return 'no peer read'
}

/**
 * The product's own structural gesture on one block.
 *
 * `Tab` nests the block under the sibling above it and `Shift+Tab` takes it back
 * out; the caret is put in the block first, because the binding reads the block
 * a structural key was typed in from the key itself.
 */
async function moveBlock(page, blockId, key = 'Tab') {
  await engine(page)
    .locator(`[data-block-id="${blockId}"]`)
    .click({ timeout: SETTLE })
  await page.keyboard.press(key)
}

/**
 * Fresh root blocks at the end of the note, one per mark.
 *
 * Enter at the end of the last block makes the next sibling (the caret lands in
 * it), and the words name it for the steps that follow.
 */
async function appendRootBlocks(page, marks) {
  for (const mark of marks) {
    await page.keyboard.press('Enter')
    await typeAtEnd(page, mark)
  }
}

/**
 * A person deleting one block.
 *
 * The block's text is selected and removed first -- through the session, as any
 * typed edit -- and the emptied block is then Editor.js's to take away: its own
 * Backspace removes a block with no text and the binding hears `block removed`,
 * which parks the block in the document's own trash rather than inventing a
 * deletion of its own.
 *
 * The two steps are separated by a wait on the DOM, because Editor.js decides
 * from the block it can see: pressed beside the words, the second Backspace is a
 * deletion of a character in a block that is still full, and the block is never
 * removed at all (this run learned that from `parked=false visible=1`).
 */
async function deleteBlock(page, blockId) {
  const element = engine(page).locator(`[data-block-id="${blockId}"]`)
  await element.click({ timeout: SETTLE })
  await element.evaluate((node) => {
    node.focus()
    const range = node.ownerDocument.createRange()
    range.selectNodeContents(node)
    const selection = node.ownerDocument.getSelection()
    if (selection === null) return
    selection.removeAllRanges()
    selection.addRange(range)
  })
  await page.keyboard.press('Backspace')
  await until(async () => (await element.textContent()) === '', {
    timeout: 15_000,
    what: `block ${blockId} to be empty before it is removed`,
  })
  await element.press('Backspace')
}

/**
 * One block's place in the document, read from ONE canonical snapshot.
 *
 * A parked block and a visible block are two facts about the same write, so they
 * are read together: a comparison that took them from two reads could report a
 * state the document never held.
 */
function stateOf(doc, tree, blockId) {
  const visible = tree.filter((node) => node.id === blockId)
  return {
    parked: parkedIdsOf(doc).has(blockId),
    copies: visible.length,
    parent: visible[0]?.parent ?? null,
  }
}

/**
 * Two gestures as one race.
 *
 * Both peers are held from *pulling* while they fire, so neither has the other's
 * write when it makes its own: the two are concurrent in the document's sense,
 * not merely close in time. The hold covers the gestures only -- a sync cycle
 * pulls before it pushes (`core.flush`), so holding it longer would hold the
 * pushes too. After it lifts, the race ends only once every peer has attempted a
 * transaction of its own AND the caller's expected effect is in canonical
 * storage; agreement is read after that, never instead of it, because an
 * unchanged base is also "agreement".
 */
async function racePeers(t, documentId, peers, { fire, effect, what }) {
  const writes = peers.map(([, page]) => watchTransactions(page))
  const answers = new Map()
  for (const [name, page] of peers) {
    const seen = []
    answers.set(name, seen)
    page.on('response', (response) => {
      if (!new URL(response.url()).pathname.endsWith('/transactions')) return
      seen.push(response.status())
    })
  }
  const release = Promise.withResolvers()
  const hold = async (route) => {
    await release.promise
    try {
      await route.continue()
    } catch {
      // The app gave the pull up while it was held (its own abort, a reload).
      // A request nobody is waiting for any more is not a failure of the race.
    }
  }
  const isPull = (url) => url.pathname.endsWith('/updates')
  await Promise.all(peers.map(([, page]) => page.route(isPull, hold)))
  try {
    await Promise.all(fire())
  } finally {
    release.resolve()
    await Promise.all(peers.map(([, page]) => page.unroute(isPull, hold)))
  }
  await until(() => writes.every((write) => write.seen.length > 0), {
    timeout: 60_000,
    what: `${what}: both peers to attempt their own write`,
  }).catch(() => {
    // Say what each peer actually did: a race where one side never wrote is a
    // gesture that did not take, and the counts are how that is told apart from
    // a slow sync.
    throw new Error(
      `${what}: writes ${writes
        .map((write) => write.seen.length)
        .join(' / ')}, answers ${[...answers]
        .map(([name, seen]) => `${name}: ${seen.join(',') || 'none'}`)
        .join(' | ')}`,
    )
  })
  await until(effect, {
    timeout: 60_000,
    what: `${what}: its effect in canonical storage`,
  })
  log(
    what,
    'writes',
    writes.map((write) => write.seen.length).join('/'),
    'answers',
    [...answers]
      .map(([name, seen]) => `${name}: ${seen.join(',') || 'none'}`)
      .join(' | '),
  )
  return { writes, answers }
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
  'split, edit and move an actual nested block without changing its identity',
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
    const [parent, child] = after.slice(-2)
    const drawn = () => engine(t.page).locator(`[data-block-id="${child.id}"]`)
    const nested = () =>
      engine(t.page).locator(
        `[data-block-children="${parent.id}"] [data-block-id="${child.id}"]`,
      )
    const readChild = async () =>
      (await outline(t, documentId)).find((block) => block.id === child.id)
    const pressOnChild = async (key) => {
      await drawn().click()
      await t.page.keyboard.press(key)
    }
    await pressOnChild('Tab')
    await nested().waitFor({ timeout: SETTLE })
    await until(async () => (await readChild())?.parent === parent.id, {
      what: 'Tab to save the original child under the preceding block',
    })
    t.expect(
      'the nested editor retains the child’s durable ID',
      (await drawn().count()) === 1,
    )

    await typeAtEnd(t.page, '!', nested())
    await until(async () => (await readChild())?.text === `${child.text}!`, {
      what: 'an edit in the nested view to reach the same document',
    })
    await t.page.keyboard.press(`${MOD}+z`)
    await until(async () => (await readChild())?.text === child.text, {
      what: 'undo to remove only the child edit',
    })
    t.expect(
      'undo keeps the child nested',
      (await readChild())?.parent === parent.id,
    )

    await t.page.reload({ waitUntil: 'domcontentloaded', timeout: 120_000 })
    await nested().waitFor({ timeout: SETTLE })
    t.expect(
      'reopening preserves the nested block’s ID and text',
      (await nested().textContent()) === child.text,
    )
    if (process.env.E2E_CAPTURE_DE2 === '1') await t.ui.shot('de2-nested-notes')
    await pressOnChild('Shift+Tab')
    await until(async () => (await readChild())?.parent === null, {
      what: 'Shift+Tab to save the same block at root',
    })
    t.expect(
      'the block returns to the root view once',
      (await drawn().count()) === 1 && (await nested().count()) === 0,
    )

    // ---------------------------------------------- two peers, one document
    // A second browser context: the login is shared (the same person, the same
    // note), the device store, the outbox and the undo stack are not (TR-S04 is
    // the case where two tabs share one device store). The note is this run's
    // own -- `blockNote` wrote it through the Files route a moment ago -- so
    // nothing a person owns is in play.
    const peerContext = await t.browser.newContext({
      storageState: await t.context.storageState(),
    })
    try {
      const other = await peerContext.newPage()
      other.setDefaultTimeout(30_000)
      await openEngine(t, documentId, other)
      const peers = [
        ['this peer', t.page],
        ['the other peer', other],
      ]

      const opening = await treeAgreement(t, documentId, peers)
      t.expect(
        'both peers draw the note as the authority holds it',
        opening.agreed,
        agreementDetail(opening),
      )

      // Three fresh root blocks, so this part moves blocks of its own. The wait is
      // for their WORDS, not for a count: a new block is a node before its text
      // arrives, and a race about unnamed blocks would not be about anything.
      const marks = [`m1-${t.mark}`, `m2-${t.mark}`, `m3-${t.mark}`]
      await t.page.bringToFront()
      const openingCount = opening.authority.length
      await appendRootBlocks(t.page, marks)
      const appended = await until(
        async () => {
          const tree = await canonicalTree(t, documentId)
          const named = marks.every((mark) =>
            tree.some((node) => node.text.includes(mark)),
          )
          return named && tree.length === openingCount + marks.length
            ? tree
            : undefined
        },
        { what: 'three appended blocks, with their words' },
      )
      const idOfMark = (mark) =>
        appended.find((node) => node.text.includes(mark))?.id
      const [first, second, third] = marks.map(idOfMark)
      if (first === undefined || second === undefined || third === undefined)
        throw new Error('the appended blocks are not in the canonical tree')
      const seeded = await treeAgreement(t, documentId, peers)
      t.expect(
        'the other peer draws the blocks this peer appended',
        seeded.agreed,
        agreementDetail(seeded),
      )

      /** The block above `id` among its siblings: where `Tab` on it lands. */
      const aboveOf = (nodes, id) => {
        const node = nodes.find((candidate) => candidate.id === id)
        if (node === undefined) return undefined
        const group = nodes
          .filter((candidate) => candidate.parent === node.parent)
          .sort((a, b) => a.index - b.index)
        const at = group.findIndex((candidate) => candidate.id === id)
        return at > 0 ? group[at - 1].id : undefined
      }
      const intendedFirst = aboveOf(appended, first)
      const intendedThird = aboveOf(appended, third)
      if (intendedFirst === undefined || intendedThird === undefined)
        throw new Error('a block to nest the appended blocks under is missing')

      // Concurrent structural moves: each peer nests a block of its own while
      // the other's move is in flight. Both intents are independent, so both are
      // the document's, and each lands where `Tab` said it would.
      const moved = await racePeers(t, documentId, peers, {
        what: 'two peers moving different blocks',
        fire: () => [
          moveBlock(t.page, first, 'Tab'),
          moveBlock(other, third, 'Tab'),
        ],
        effect: async () => {
          const tree = await canonicalTree(t, documentId)
          const parentOf = (id) =>
            tree.find((node) => node.id === id)?.parent ?? null
          return (
            parentOf(first) === intendedFirst &&
            parentOf(third) === intendedThird
          )
        },
      })
      const movedTree = await canonicalTree(t, documentId)
      const parentOfId = (id) =>
        movedTree.find((node) => node.id === id)?.parent ?? null
      t.expect(
        'two peers moving different blocks at once land both moves where they said',
        parentOfId(first) === intendedFirst &&
          parentOfId(third) === intendedThird,
        `${parentOfId(first)} (wanted ${intendedFirst}) / ${parentOfId(
          third,
        )} (wanted ${intendedThird})`,
      )
      t.expect(
        'the concurrent moves leave a tree',
        treeProblems(movedTree).length === 0,
        treeProblems(movedTree).join('; '),
      )
      t.expect(
        'both peers agree with the authority after the concurrent moves',
        (await treeAgreement(t, documentId, peers)).agreed,
        agreementDetail(await treeAgreement(t, documentId, peers)),
      )
      t.expect(
        'each peer authored its own structural transaction',
        moved.writes.every((write) => write.seen.length > 0),
        moved.writes.map((write) => write.seen.length).join(' / '),
      )
      // Phrased as a conditional: a refused write is what a race against one
      // authority looks like, and it has to be followed by one that was not --
      // but a race that needed no refusal is not a failure of anything.
      const refused = [...moved.answers].filter(([, seen]) =>
        seen.includes(409),
      )
      const recovered = refused.every(([, seen]) => {
        const lost = seen.lastIndexOf(409)
        return seen.slice(lost + 1).some((status) => status < 400)
      })
      t.expect(
        'if a structural write was refused for a stale revision, the same peer wrote again',
        recovered,
        `${refused.length} refused of ${moved.writes.length}: ` +
          [...moved.answers]
            .map(([name, seen]) => `${name}: ${seen.join(',') || 'no write'}`)
            .join(' | '),
      )

      // Move versus edit of the same block, with both intents fired before
      // either peer pulls: the words and the new parent both belong to one
      // block, so both have to survive.
      const whileMoved = `while-moved-${t.mark}`
      const moveAndEdit = await racePeers(t, documentId, peers, {
        what: 'a move and an edit of one block',
        fire: () => [
          moveBlock(t.page, second, 'Tab'),
          typeAtEnd(
            other,
            ` ${whileMoved}`,
            engine(other).locator(`[data-block-id="${second}"]`),
          ),
        ],
        effect: async () => {
          const node = (await canonicalTree(t, documentId)).find(
            (candidate) => candidate.id === second,
          )
          return node?.parent !== null && node?.text.includes(whileMoved)
        },
      })
      const editedTree = await canonicalTree(t, documentId)
      const editedNode = editedTree.find((node) => node.id === second)
      t.expect(
        'each of the two intents on one block was authored by its peer',
        moveAndEdit.writes.every((write) => write.seen.length > 0),
        moveAndEdit.writes.map((write) => write.seen.length).join(' / '),
      )
      t.expect(
        'a move and an edit of one block at once keep both intents',
        editedNode?.parent !== null && editedNode?.text.includes(whileMoved),
        `${editedNode?.parent} / ${JSON.stringify(
          editedNode?.text ?? null,
        ).slice(0, 120)}`,
      )
      t.expect(
        'the move and the edit leave a tree',
        treeProblems(editedTree).length === 0,
        treeProblems(editedTree).join('; '),
      )
      t.expect(
        'both peers agree with the authority after the move and the edit',
        (await treeAgreement(t, documentId, peers)).agreed,
        agreementDetail(await treeAgreement(t, documentId, peers)),
      )

      // Move versus delete: this peer nests a block while the other peer deletes
      // it. The delete is the product's own gesture -- the block's text is
      // removed through the session, and the emptied block is then Editor.js's to
      // remove, which the binding hears as a removed block and parks in the
      // document's own trash. So the delete is about the block's TreeID leaving
      // the visible tree, not about its words going away: both are checked.
      //
      // The block is fresh and at the root: `Tab` needs a sibling above it, or
      // the move is a no-op and the race is not a race (this run learned that
      // the hard way, and `racePeers` now reports a gesture that wrote nothing).
      const doomedMark = `m4-${t.mark}`
      await t.page.bringToFront()
      await appendRootBlocks(t.page, [doomedMark])
      const doomed = await until(
        async () =>
          (await canonicalTree(t, documentId)).find((node) =>
            node.text.includes(doomedMark),
          )?.id,
        { what: 'a fourth block, with its words' },
      )
      const beforeDelete = await treeAgreement(t, documentId, peers)
      t.expect(
        'the other peer sees the block the race is about',
        beforeDelete.agreed,
        agreementDetail(beforeDelete),
      )
      const preRace = await canonicalTree(t, documentId)
      const aboveDoomed = aboveOf(preRace, doomed)
      if (aboveDoomed === undefined)
        throw new Error(
          'the block the delete race is about has no sibling above it: Tab there is a no-op',
        )
      const untouched = preRace
        .filter((node) => node.id !== doomed)
        .map((node) => `${node.id}|${node.text}`)
      const moveAndDelete = await racePeers(t, documentId, peers, {
        what: 'a move and a delete of one block',
        fire: () => [
          moveBlock(t.page, doomed, 'Tab'),
          deleteBlock(other, doomed),
        ],
        // Whichever intent the document keeps, the race is over only when the
        // block is in ONE of the two states the two peers authored: parked under
        // the trash root, or exactly once where the move put it. The unchanged
        // base (one visible block, where it started) is not an answer.
        effect: async () => {
          const doc = await canonicalOf(t, documentId)
          const outcome = stateOf(doc, nodeShapeOf(doc), doomed)
          return (
            (outcome.parked && outcome.copies === 0) ||
            (outcome.copies === 1 && outcome.parent === aboveDoomed)
          )
        },
      })
      t.expect(
        'each peer authored its own write in the move-versus-delete race',
        moveAndDelete.writes.every((write) => write.seen.length > 0),
        moveAndDelete.writes.map((write) => write.seen.length).join(' / '),
      )

      // Agreement first, then the claims about the block: a reading of either
      // peer taken before it has pulled the other's write would report a state
      // the document no longer holds.
      const settled = await treeAgreement(t, documentId, peers)
      t.expect(
        'both peers agree with the authority after move versus delete',
        settled.agreed,
        agreementDetail(settled),
      )
      const racedDoc = await canonicalOf(t, documentId)
      const racedTree = nodeShapeOf(racedDoc)
      const outcome = stateOf(racedDoc, racedTree, doomed)
      const copies = outcome.copies
      // Both intents were authored against the same base, so the document keeps
      // one of them: the delete parks the block, or the move leaves it once,
      // where the move said. Neither "still where it was" nor "gone without a
      // park" is an answer, and which of the two the document keeps is a fact
      // about the race rather than a preference this row may claim.
      const deleted = outcome.parked && copies === 0
      const relocated = copies === 1 && outcome.parent === aboveDoomed
      t.expect(
        'the contended block is deleted, or exactly where the move put it',
        deleted !== relocated,
        `parked=${outcome.parked} copies=${copies} parent=${outcome.parent} (move wanted ${aboveDoomed})`,
      )
      t.expect(
        'the concurrent move and delete leave a tree',
        treeProblems(racedTree).length === 0,
        treeProblems(racedTree).join('; '),
      )
      const kept = new Set(racedTree.map((node) => `${node.id}|${node.text}`))
      const lost = untouched.filter((entry) => !kept.has(entry))
      t.expect(
        'the race does not lose the blocks it was not about',
        lost.length === 0,
        lost.slice(0, 2).join('; '),
      )
      const drawsOf = async (page) =>
        (await drawnTree(page)).filter((node) => node.id === doomed).length
      const drawnCopies = [await drawsOf(t.page), await drawsOf(other)]
      t.expect(
        'each peer draws the block exactly as the authority holds it',
        drawnCopies.every((count) => count === copies),
        `${drawnCopies.join(' / ')} drawn, ${copies} in the tree`,
      )
      const settledAgain = await treeAgreement(t, documentId, peers)
      t.expect(
        'the result stays the same once both peers have settled',
        settledAgain.agreed &&
          shapeOf(await canonicalTree(t, documentId)).join('\n') ===
            settled.authority.join('\n'),
        agreementDetail(settledAgain),
      )
      log(
        'move versus delete:',
        deleted
          ? 'the document kept the delete (the block is parked under the trash root)'
          : 'the document kept the move (the block is visible where it was moved to)',
      )
    } finally {
      await peerContext.close()
    }

    t.blocked(
      'two peers reparenting one block to the same new parent, and a refused cycle',
      'the mounted steps drive two independent peers through independent moves, a move with an edit, and a move against a delete; they do not make two peers claim one position for one block, and they do not attempt a cycle the session should refuse',
    )
    t.blocked(
      'a structural move replayed from the outbox after a restart',
      'this case syncs two live peers; the frozen-write and reload boundaries are TR-S02, and this step does not terminate a peer mid-move',
    )
    t.blocked(
      'conflicts are surfaced to the person rather than only reconciled',
      'the two peers reconcile through the document; the row does not observe any conflict notice in the interface, including when a move and a delete collide',
    )
    t.blocked(
      'which intent a colliding move and delete should keep is a product decision',
      'the race keeps one of the two authored intents and both peers agree; no specification in this slice says the product prefers the delete, and this row does not claim one',
    )
  },
)

define(
  'TR-B07',
  'an independent client receives an incremental edit without echo',
  async (t) => {
    const documentId = await blockNote(
      t,
      `DE2 peers ${t.mark}`,
      `Shared paragraph of ${t.mark}.\n\nAnd a second one.\n`,
    )
    await openEngine(t, documentId)
    // Share only the login, not the browser's durable device store.
    const peer = await t.browser.newContext({
      storageState: await t.context.storageState(),
    })
    try {
      const other = await peer.newPage()
      const writes = watchTransactions(other)
      await openEngine(t, documentId, other)
      const untouched = await blockElements(other).first().elementHandle()
      if (untouched === null) throw new Error('no unchanged block in the peer')
      const untouchedText = await untouched.textContent()
      const holdPull = Promise.withResolvers()
      // Ensure the peer's caret is placed before it can receive the update.
      await other.route(
        (url) => url.pathname.endsWith('/updates'),
        async (route) => {
          await holdPull.promise
          await route.continue()
        },
      )

      const word = `peer-${t.mark}`
      try {
        await t.page.bringToFront()
        await typeAtEnd(t.page, ` ${word}`)
        await saved(t, documentId, word)
        await other.bringToFront()
        await untouched.evaluate((element) => {
          element.focus()
          const range = document.createRange()
          range.selectNodeContents(element)
          range.collapse(true)
          const selection = document.getSelection()
          selection?.removeAllRanges()
          selection?.addRange(range)
        })
      } finally {
        holdPull.resolve()
      }
      const hasWord = async () =>
        (await blockElements(other).last().textContent())?.includes(word)
      await until(hasWord, { what: 'the independent peer to apply the update' })
      t.expect(
        'the independent peer updates without rebuilding an unrelated block',
        (await untouched.evaluate((element) => element.isConnected)) &&
          (await untouched.textContent()) === untouchedText,
      )
      t.expect(
        'the unrelated block keeps browser focus and selection',
        await untouched.evaluate((element) => {
          const selection = document.getSelection()
          return (
            document.activeElement === element &&
            selection?.anchorOffset === 0 &&
            selection.anchorNode !== null &&
            element.contains(selection.anchorNode)
          )
        }),
      )
      // An echo would be enqueued by the edit and then sent by the debouncer.
      await other.waitForTimeout(1500)
      t.expect(
        'the inbound edit is never sent back as a write',
        !writes.seen.length && !writes.files.length,
      )

      await other.reload({ waitUntil: 'domcontentloaded', timeout: 120_000 })
      await engine(other).waitFor({ timeout: SETTLE })
      await until(hasWord, { what: 'the peer to reopen the committed text' })
      t.expect('the independent peer reads the committed work on reopen', true)
    } finally {
      await peer.close()
    }
  },
)

define(
  'TR-O03',
  'a mounted inline reference has graph-backed evidence',
  async (t) => {
    const title = `DE2Target${t.mark}`
    const targetId = await blockNote(
      t,
      title,
      `# ${title}\n\nMore target text.\n`,
    )
    const sourceId = await blockNote(
      t,
      `DE2 reference ${t.mark}`,
      'Another paragraph.\n\nRefer to',
    )
    await openEngine(t, sourceId)
    const blockId = await blockElements(t.page)
      .last()
      .getAttribute('data-block-id')

    const relationship = async (target) =>
      t.must(
        'document references',
        await t.api(
          'GET',
          `/api/documents/v2/documents/${sourceId}/references`,
          {
            query: {
              schema: 'theorem-document/2',
              ...(target === undefined ? {} : { targetId: target }),
            },
          },
        ),
      )

    await typeAtEnd(t.page, ` @${title}`)
    await t.page
      .getByRole('listbox', { name: 'Reference an object' })
      .getByRole('option')
      .filter({ hasText: title })
      .click({ timeout: SETTLE })

    const outgoing = async () =>
      (await relationship()).entries.find(
        (entry) => entry.documentId === targetId,
      )
    const incoming = async () =>
      (await relationship(targetId)).entries.find(
        (entry) => entry.documentId === sourceId,
      )
    await until(outgoing, { what: 'the accepted reference edge' })
    const [forward, reverse] = await Promise.all([outgoing(), incoming()])
    const occurrence = forward?.occurrences[0]
    const backlink = reverse?.occurrences[0]
    t.expect(
      'both directions return the same canonical block occurrence',
      forward?.linkKind === 'inline' &&
        forward.occurrences.length === 1 &&
        occurrence.blockId === blockId &&
        occurrence.occurrenceKind === 'reference' &&
        backlink?.blockId === blockId &&
        backlink.revisionPosition === occurrence.revisionPosition &&
        backlink.offset === occurrence.offset &&
        backlink.length === occurrence.length,
    )

    await t.page.keyboard.press(`${MOD}+z`)
    await until(async () => !(await outgoing()), {
      what: 'undo to retract the current reference edge',
    })
    t.expect('undo retracts the backlink as well', !(await incoming()))
    t.blocked(
      'alias ambiguity, rename, historical readback and inferred proposals',
      'this slice exercises the mounted stable-ID reference path; it does not execute the remaining TR-O03 scenarios',
    )
  },
)

define('TR-U04', SOURCE_FILES_CLAIM, checkSourceFiles)

define(
  'TR-O07',
  'a mounted transclusion reads the live head or the revision it pins',
  async (t) => {
    const title = `DE2 projection source ${t.mark}`
    const target = await blockNote(t, title, `# ${title}\n\nOriginal text.\n`)
    const initial = await t.docs.get(target)
    const position = initial.json?.summary?.revision?.position
    if (!Number.isSafeInteger(position)) {
      throw new Error('the fixture did not return an exact source revision')
    }
    const pin = String(position)
    const transclude = (source) =>
      ['```theorem-transclusion', JSON.stringify({ source }), '```'].join('\n')
    const holder = await blockNote(
      t,
      `DE2 projection holder ${t.mark}`,
      [
        `# Projection holder ${t.mark}`,
        transclude({ type: 'document', id: target }),
        transclude({ type: 'document', id: target, pinnedRevision: pin }),
        transclude({ type: 'document', id: `missing-${t.mark}` }),
      ].join('\n\n'),
    )

    await openEngine(t, target)
    const marker = `new-head-${t.mark}`
    await typeAtEnd(t.page, ` ${marker}`)
    await saved(t, target, marker)

    const writes = watchTransactions(t.page)
    await openEngine(t, holder)
    const projections = engine(t.page).locator(
      '[data-kind="transclusion"][data-projection-state]',
    )
    await until(
      async () =>
        (
          await projections.evaluateAll((nodes) =>
            nodes.map((node) => node.dataset.projectionState),
          )
        ).join(',') === 'resolved,resolved,missing',
      { what: 'the live, pinned and missing projections to be labeled' },
    )
    t.expect(
      'the live projection renders the newer text',
      (await projections.nth(0).textContent())?.includes(marker),
    )
    const pinnedText = await projections.nth(1).textContent()
    t.expect(
      'the pinned projection keeps its historical text',
      pinnedText?.includes('Original text.') && !pinnedText.includes(marker),
    )
    t.expect(
      'a missing target renders a diagnosis, not the other target’s text',
      !(await projections.nth(2).textContent())?.includes('Original text.'),
    )
    const references = await t.api(
      'GET',
      `/api/documents/v2/documents/${encodeURIComponent(holder)}/references`,
      { query: { schema: 'theorem-document/2' } },
    )
    t.expect(
      'reading projections writes no document transaction or authored edge',
      writes.seen.length === 0 &&
        references.status === 200 &&
        Array.isArray(references.json?.entries) &&
        references.json.entries.length === 0,
    )
    t.blocked(
      'all presentations, permission and recursive readbacks',
      'this check exercises mounted document transclusions; it does not exercise cards, collection queries, permission or recursion in a live browser',
    )
  },
)

define(
  'TR-S02',
  'a note reloads its durable outbox and replays a frozen delivery once',
  async (t) => {
    const documentId = await blockNote(
      t,
      `DE2 durable ${t.mark}`,
      `# Durable ${t.mark}\n\nA note already kept on this device.\n`,
    )
    await openEngine(t, documentId)
    const path = `/api/documents/v2/documents/${encodeURIComponent(documentId)}/transactions`
    const transaction = (url) => url.pathname === path
    const network = watchTransactions(t.page)
    const answers = []
    const observe = (response) => {
      if (transaction(new URL(response.url()))) answers.push(response.status())
    }
    t.page.on('response', observe)
    const word = `outbox-${t.mark}`
    const deliveries = () =>
      network.seen.filter(({ url }) => new URL(url).pathname === path)
    const canonicalCount = async () =>
      (await outline(t, documentId)).reduce(
        (total, block) => total + block.text.split(word).length - 1,
        0,
      )
    const unavailable = (route) => route.abort('failed')
    await t.page.route(transaction, unavailable)
    try {
      await typeAtEnd(t.page, ` ${word}`)
      // Delivery starts only once the device has accepted the work and frozen
      // its bytes and key. The authority did not receive this call.
      await until(async () => deliveries().length > 0, {
        what: 'the first frozen transaction to attempt delivery',
      })
      t.expect(
        'the first transaction never reached the authority',
        (await canonicalCount()) === 0,
      )
      await t.page.reload({ waitUntil: 'domcontentloaded', timeout: 120_000 })
      await engine(t.page).waitFor({ timeout: SETTLE })
      await until(
        async () =>
          (await blockElements(t.page).last().textContent())?.includes(word),
        { what: 'the pending edit to reappear after reload' },
      )
      t.expect(
        'reload restores the edit while delivery is unavailable',
        (await canonicalCount()) === 0,
      )
    } finally {
      await t.page.unroute(transaction, unavailable)
    }
    await t.page.evaluate(() => window.dispatchEvent(new Event('online')))
    try {
      await saved(t, documentId, word, 60_000)
    } catch (error) {
      throw new Error(
        `reconnect did not deliver the edit (${deliveries().length} attempts, HTTP ${answers.join(', ') || 'no response'})`,
        { cause: error },
      )
    } finally {
      t.page.off('response', observe)
    }
    const first = deliveries()[0]?.body
    const attempts = deliveries()
    t.expect(
      'all delivery attempts carry exactly the frozen key and updates',
      typeof first?.idempotencyKey === 'string' &&
        attempts.length >= 2 &&
        attempts.every(
          ({ body }) =>
            body?.idempotencyKey === first.idempotencyKey &&
            JSON.stringify(body?.updatesBase64) ===
              JSON.stringify(first.updatesBase64),
        ),
    )
    t.expect(
      'the authority stores the outbox edit once',
      (await canonicalCount()) === 1,
    )
    t.blocked(
      'all crash and acknowledgement boundaries',
      'this browser scenario covers a frozen write and reload; it does not terminate the browser process at every boundary or inspect the OPFS records directly',
    )
  },
)

define(
  'TR-S04',
  'two open tabs recover on the same device without losing either edit',
  async (t) => {
    const documentId = await blockNote(
      t,
      `DE2 shared device ${t.mark}`,
      `# Shared device ${t.mark}\n\nEdit this from two tabs.\n`,
    )
    await openEngine(t, documentId)
    const first = t.page
    // Unlike B07, these pages share one browser context and its OPFS store.
    const second = await t.context.newPage()
    const path = `/api/documents/v2/documents/${encodeURIComponent(documentId)}/transactions`
    const transaction = (url) => url.pathname === path
    const a = `first-${t.mark}`
    const b = `second-${t.mark}`
    const answers = []
    const observe = (res) => {
      if (transaction(new URL(res.url()))) answers.push(res.status())
    }
    second.on('response', observe)
    try {
      await openEngine(t, documentId, second)
      const firstWrites = watchTransactions(first)
      const secondWrites = watchTransactions(second)
      const delivery = (writes) =>
        writes.seen.find(({ url }) => transaction(new URL(url)))?.body
      const unreachable = (route) => route.abort('failed')
      await first.route(transaction, unreachable)
      await second.route(transaction, unreachable)

      await first.bringToFront()
      await typeAtEnd(first, ` ${a}`)
      await until(async () => delivery(firstWrites) !== undefined, {
        what: 'the first tab to freeze its delivery while disconnected',
      })
      await second.bringToFront()
      await typeAtEnd(second, ` ${b}`)
      await until(async () => delivery(secondWrites) !== undefined, {
        what: 'the second tab to retain its edit and attempt a delivery',
      })
      const frozen = delivery(firstWrites)
      t.expect(
        'both tabs respect the device’s existing frozen key',
        typeof frozen?.idempotencyKey === 'string' &&
          delivery(secondWrites)?.idempotencyKey === frozen.idempotencyKey,
      )

      await second.unroute(transaction, unreachable)
      await second.evaluate(() => window.dispatchEvent(new Event('online')))
      try {
        await saved(t, documentId, a, 60_000)
        await saved(t, documentId, b, 60_000)
      } catch (error) {
        throw new Error(
          `same-device recovery did not reach the authority (transaction HTTP ${answers.join(', ') || 'no response'})`,
          { cause: error },
        )
      }
      const count = (word, blocks) =>
        blocks.reduce((n, block) => n + block.text.split(word).length - 1, 0)
      const canonical = await outline(t, documentId)
      t.expect(
        'the authority stores both edits exactly once',
        count(a, canonical) === 1 && count(b, canonical) === 1,
      )
      await first.unroute(transaction, unreachable)
      await first.bringToFront()
      await first.evaluate(() => window.dispatchEvent(new Event('online')))
      await until(
        async () =>
          (await blockElements(first).last().textContent())?.includes(b),
        { what: 'the first tab to import its device’s newer checkpoint' },
      )
      t.expect(
        'the recovered checkpoint keeps the first tab’s own edit',
        (await blockElements(first).last().textContent())?.includes(a),
      )
    } finally {
      await first.unroute(transaction)
      await second.close()
    }
    t.blocked(
      'stream interruption, stale cursors and layout replay',
      'this case exercises same-device Notes recovery; it does not test every independent-peer or layout interleaving',
    )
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
    : failing.length
      ? `failed: ${failing.map((step) => `${step.label} (${step.detail})`).join('; ')}`
      : blocked.length
        ? `blocked: ${blocked.map((step) => `${step.label} (${step.detail})`).join('; ')}`
        : `${t.steps.length} steps`
  check(`${entry.id}: ${entry.claim}`, passed, detail)
  results.push({ id: entry.id, passed, detail })
}

await finish(t)
