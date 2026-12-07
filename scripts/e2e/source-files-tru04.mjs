#!/usr/bin/env bun
// TR-U04, live: a real Markdown source file keeps its bytes outside the edit a
// person meant, and a change another writer made at the same time is shown,
// merged or refused — never silently overwritten.
//
//   THEOREM_RUN_DE2=1 bun scripts/e2e/source-files-tru04.mjs      (this file's own steps)
//   THEOREM_RUN_DE2=1 bun scripts/e2e/document-engine.mjs --check TR-U04
//
// The second form is the row itself: document-engine.mjs registers this module's
// `checkSourceFiles` as TR-U04. Both need `bun run e2e:stack` up, as every
// scenario in this directory does.
//
// WHICH OWNER THIS EXERCISES, and which it only names:
//
// - **The Vault's files owner, executed here.** A `.md` at a Files v1 path is a
//   document-backed entry (`theorem-files/src/vault.rs` `write_document`,
//   `content`): its bytes are the note's Markdown projection, and its write
//   condition is the base hash of that projection (`WriteCondition{if_match}`,
//   `theorem_files.rs` `write_condition`). The mounted source view is the Code
//   handler's CodeMirror (`components/handlers/code/code-handler.tsx`), which
//   saves through `useTextFile` (`lib/handlers/file-sync.ts`):
//   `client.write(path, text, {expectedHash})` → SDK `files.write` →
//   `PUT /api/files/v1/content` with `If-Match` → 412 is a
//   `WorkspaceConflictError` the view shows as a banner.
// - **The Rust workbench's checkout source mode, NOT executed.** Its route is
//   wired and traced — wasm `DocumentEdit`/`DocumentSettle` effects →
//   `lib/workbench/adapter.ts` `handle` → `lib/workbench/documents/port.ts` →
//   `lib/workbench/documents/documents.ts` → SDK `documentSessions` →
//   `theorem-ide-authority` — but driving it needs a built `theorem-ide-host`
//   (`E2E_IDE_HOST_BIN`) and the workbench wasm (`sh terminal/build.sh`). The row
//   records that as a blocked step rather than claiming it.
//
// The fixtures are `fixtures/source-files/*.md`, checked in byte for byte: legacy
// Markdown shapes a real source file arrives in (frontmatter, CRLF, unknown
// embed fences, setext headings, whitespace runs). They are listed in
// `.prettierignore`, because their bytes are the point.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { UI } from './config.mjs'
import { log } from './lib.mjs'
import { SETTLE, until } from './notes-port/kit.mjs'

const CORPUS_DIR = join(import.meta.dirname, 'fixtures', 'source-files')

/** The corpus, and what each file is in the corpus to prove. */
export const CORPUS = [
  {
    name: 'notes-legacy.md',
    what: 'YAML frontmatter (aliases, tags, nested fields), headings, a footnote-ish marker',
  },
  {
    name: 'crlf-hard-break.md',
    what: 'CRLF line endings, two-space hard breaks, no trailing newline',
  },
  {
    name: 'unicode-marks.md',
    what: 'CJK, joined emoji, decomposed combining marks, RTL, no-break and zero-width spaces',
  },
  {
    name: 'embed-and-live-fences.md',
    what: 'an unknown `theorem-embed` fence, a known `theorem-live` one, and a fence quoting both',
  },
  {
    name: 'tables-and-code.md',
    what: 'a GFM table with alignment, tab-indented code, a fenced block, inline HTML',
  },
  {
    name: 'whitespace-and-headings.md',
    what: 'setext headings, closed ATX headings, trailing spaces and tabs, blank-line runs',
  },
  {
    name: 'links-and-footnotes.md',
    what: 'reference links out of order, wiki links, autolinks, an image title',
  },
  {
    name: 'list-markers.md',
    what: 'an ordered list starting at 7, paren markers, task items, a lazy continuation',
  },
]

/** The row's sentence, as document-engine.mjs prints it. */
export const SOURCE_FILES_CLAIM =
  'a real .md source file keeps its bytes outside the intended edit, and a concurrent change is shown, merged or refused, never overwritten'

/** The fixture's bytes, as written. */
const corpusText = (name) => readFileSync(join(CORPUS_DIR, name), 'utf8')

/**
 * Where two texts first differ, in bytes, with a short escaped excerpt of each:
 * a byte-fidelity failure is only useful if it says which byte moved.
 */
function difference(expected, actual) {
  const a = Buffer.from(expected, 'utf8')
  const b = Buffer.from(actual, 'utf8')
  let at = 0
  while (at < a.length && at < b.length && a[at] === b[at]) at += 1
  if (at === a.length && at === b.length) return undefined
  const around = (buffer) =>
    JSON.stringify(
      buffer.subarray(Math.max(0, at - 24), at + 24).toString('utf8'),
    )
  return `byte ${at}: wrote ${around(a)}, holds ${around(b)}`
}

/** A path for one fixture, unique to this run so a rerun never reads a leftover. */
const pathFor = (t, name) => `tru04-${t.mark}-${name}`

/** The file's Markdown as the authority holds it now. */
async function heldText(t, path) {
  const answer = await t.files.read(path)
  if (!answer.ok)
    throw new Error(
      `read ${path}: ${answer.status} ${answer.text.slice(0, 200)}`,
    )
  return answer.json.data
}

/** Where the file's bytes stand, as the route's own hash of them. */
const heldHash = (text) =>
  createHash('sha256').update(text, 'utf8').digest('hex')

/** Write `text` at `path` against `base`: the base hash, or null to make the file. */
async function writeAt(t, path, text, base) {
  return t.api('PUT', '/api/files/v1/content', {
    data: { schema: 'theorem-files/1', path, data: text, encoding: 'utf8' },
    ...(base === null
      ? { headers: { 'If-None-Match': '*' } }
      : { ifMatch: base }),
  })
}

/** Put the Vault back to its default arrangement: a saved layout from an earlier run would add panels. */
async function freshVault(t) {
  await t.page.goto(`${UI}/vault`, {
    waitUntil: 'domcontentloaded',
    timeout: 120_000,
  })
  await t.page.evaluate(() =>
    localStorage.removeItem('theorem-ui:vault-layout'),
  )
  await t.page.goto(`${UI}/vault`, {
    waitUntil: 'domcontentloaded',
    timeout: 120_000,
  })
  await t.page
    .getByRole('navigation', { name: 'Vault' })
    .first()
    .waitFor({ timeout: SETTLE })
    .catch(() => undefined)
  await until(
    async () => (await t.page.locator('[role="treeitem"]').count()) > 0,
    { what: 'the Vault’s file tree' },
  )
}

/** Open the file in the Vault by clicking its row, and wait for its panel. */
async function openInVault(t, path) {
  const problem = async () => {
    const rows = await t.page
      .locator('[role="treeitem"]')
      .allInnerTexts()
      .catch(() => [])
    const box = await t.page
      .locator('[role="treeitem"]')
      .filter({ hasText: path })
      .first()
      .boundingBox()
      .catch(() => null)
    const headers = await t.page
      .locator('header h2:visible')
      .allInnerTexts()
      .catch(() => [])
    return `tree=${JSON.stringify(rows)} target=${JSON.stringify(box)} headers=${JSON.stringify(headers)}`
  }
  // A panel is ready when its header's views are: they come from the file's own
  // entry, so a panel that is still loading has no "Open with". A page that a
  // dev server reloaded under the run is clicked again once.
  for (let attempt = 0; ; attempt += 1) {
    try {
      await t.page
        .locator('[role="treeitem"]')
        .filter({ hasText: path })
        .first()
        .click({ timeout: 20_000 })
      await t.page
        .locator('header h2:visible')
        .filter({ hasText: path })
        .first()
        .waitFor({ timeout: 20_000 })
      await t.page
        .locator('button[aria-label="Open with"]:visible')
        .first()
        .waitFor({ timeout: 20_000 })
      return
    } catch (error) {
      if (attempt >= 1)
        throw new Error(
          `${path} did not open: ${await problem()} (${String(error).split('\n')[0]})`,
        )
      // A dev server reload under the run takes the page back to nothing: the
      // Vault is asked for again, and the choice is made once more.
      if ((await t.page.locator('[role="treeitem"]').count()) === 0) {
        await t.page.goto(`${UI}/vault`, {
          waitUntil: 'domcontentloaded',
          timeout: 120_000,
        })
        await until(
          async () => (await t.page.locator('[role="treeitem"]').count()) > 0,
          { what: 'the Vault’s file tree' },
        )
      }
      await t.page.waitForTimeout(1_000)
    }
  }
}

/** The Markdown view's rendered text: the same files owner, drawn. */
const renderedText = (t) =>
  t.page.locator('.theorem-note:visible .ProseMirror').last().innerText()

/**
 * Choose a view for the open file in "Open with".
 *
 * The menu is scoped to the one on screen: a popup from an earlier choice stays
 * mounted (hidden), and its items come first in the document.
 */
async function openWith(t, label) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await t.page
        .locator('button[aria-label="Open with"]:visible')
        .last()
        .click({ timeout: 20_000 })
      // The second attempt dispatches to the item itself: a reload under the run
      // can leave a layer over the popup that a person would wait out.
      await t.page
        .locator('[role="menu"]:visible')
        .last()
        .getByRole('menuitemradio', { name: label })
        .first()
        .click({ timeout: 20_000, force: attempt > 0 })
      break
    } catch (error) {
      // A layer left by an earlier menu can still be over the page: Escape
      // dismisses it, and the choice is made again.
      await t.page.keyboard.press('Escape')
      await t.page.waitForTimeout(500)
      if (attempt >= 1)
        throw new Error(
          `choosing ${label} failed: ${String(error).split('\n')[0]}`,
        )
    }
  }
  // The choice re-opens the panel with the other view, and the menu's own modal
  // layer outlives it: until it is dismissed it sits over the panel and takes the
  // pointer. Escape is how a person gets past it (see the handoff note).
  if ((await t.page.locator('[data-base-ui-inert]').count()) > 0)
    await t.page.keyboard.press('Escape')
  await until(
    async () => (await t.page.locator('[data-base-ui-inert]').count()) === 0,
    { what: 'the “Open with” menu to dismiss', timeout: 15_000 },
  )
  await t.page.waitForTimeout(1_000)
}

/** The source view's editor, shown by the Code handler. */
const sourceEditor = (t) => t.page.locator('.cm-content:visible').last()

/** The source view's text, without its line breaks collapsing. */
const sourceText = async (t) =>
  t.page
    .locator('.cm-content:visible')
    .last()
    .evaluate((node) =>
      [...node.querySelectorAll('.cm-line')]
        .map((line) => line.textContent)
        .join('\n'),
    )

/** Put the caret at the end of the source and type there. */
async function typeAtEnd(t, text) {
  await sourceEditor(t).click()
  await t.page.keyboard.press('Meta+End')
  await t.page.keyboard.type(text)
}

/**
 * Hold the next write to `path` until the returned release is called, so a second
 * writer can act while this one's request is in flight. What the page's request
 * was answered with is what `answered` reads.
 */
async function holdWrite(t, path) {
  let release
  const gate = new Promise((resolve) => (release = resolve))
  let captured = false
  await t.page.route(
    (url) => url.pathname.endsWith('/api/files/v1/content'),
    async (route) => {
      const request = route.request()
      if (request.method() !== 'PUT') return route.continue()
      const body = request.postData() ?? ''
      if (!body.includes(path)) return route.continue()
      if (!captured) {
        captured = true
        await gate
      }
      await route.continue()
    },
  )
  const answers = []
  const listening = (response) => {
    if (!response.url().includes('/api/files/v1/content')) return
    if (response.request().method() !== 'PUT') return
    answers.push(
      response
        .json()
        .catch(() => undefined)
        .then((json) => ({ status: response.status(), json })),
    )
  }
  t.page.on('response', listening)
  return {
    release: () => release(),
    captured: () =>
      until(async () => captured, { what: 'the view’s write to arrive' }),
    answers,
    stop: async () => {
      t.page.off('response', listening)
      await t.page.unroute((url) =>
        url.pathname.endsWith('/api/files/v1/content'),
      )
    },
  }
}

/** Every PUT the page makes to the files route, counted, for the no-op checks. */
function countWrites(t) {
  const seen = []
  const listener = (request) => {
    if (request.method() !== 'PUT') return
    if (!request.url().includes('/api/files/v1/content')) return
    seen.push(request.postData() ?? '')
  }
  t.page.on('request', listener)
  return {
    writes: seen,
    stop: () => t.page.off('request', listener),
  }
}

// ------------------------------------------------------------------- checks

/** The held write's answer, as the browser saw it: waited for, not raced with. */
async function answered(held) {
  await until(async () => held.answers.length > 0, {
    what: 'the view’s write to be answered',
    timeout: 30_000,
  })
  const [first] = await Promise.all(held.answers)
  return first
}

/**
 * The row. `t` is the run's session (notes-port/kit.mjs `startSession`), so this
 * reads and writes through the same signed-in routes the app does.
 */
export async function checkSourceFiles(t) {
  const seeded = new Map()
  log('TR-U04: the corpus, through the files route')

  // --- 1. The corpus, through the real route --------------------------------
  // A `.md` written at a Files v1 path is reconciled into a note's canonical
  // blocks and read back as its Markdown projection: that round trip is what the
  // file's bytes now are, so it is measured before anything is mounted.
  for (const fixture of CORPUS) {
    const path = pathFor(t, fixture.name)
    const wanted = corpusText(fixture.name)
    const receipt = await t.files.write(path, wanted)
    const held = await heldText(t, path)
    seeded.set(path, { fixture: fixture.name, text: held })
    t.expect(
      `corpus: ${fixture.name} is held byte for byte`,
      held === wanted,
      difference(wanted, held) ?? `${Buffer.byteLength(wanted)} bytes`,
    )
    t.expect(
      `corpus: ${fixture.name} is a document-backed entry`,
      receipt.entry?.backing === 'document',
      `${receipt.entry?.backing}`,
    )
  }

  // --- 2. Opening a source file writes nothing ------------------------------
  // "No-op bytes unchanged" is two claims: the view saves nothing it did not
  // mean to, and the authority's bytes are the same before and after.
  log('TR-U04: opening a source file writes nothing')
  // What the rendered view must show of each file: the source's words, drawn.
  // The rendered text is not the Markdown (nothing renders its `---` lines), so
  // the no-op claim is that opening and reading changed nothing — asserted on
  // the authority's bytes below — and that the view drew the file's content.
  const noOp = [
    {
      name: 'notes-legacy.md',
      shows: ['Legacy notes', 'Kept as written', 'Detail'],
      hides: ['title:', 'aliases:'],
    },
    {
      name: 'whitespace-and-headings.md',
      shows: [
        'Setext heading',
        'Another one',
        'Closed heading',
        'Three blank lines',
      ],
    },
  ]
  const watched = countWrites(t)
  await freshVault(t)
  for (const { name, shows, hides } of noOp) {
    const path = pathFor(t, name)
    const before = await heldText(t, path)
    await openInVault(t, path)
    // A cold rendered view is a moment behind the panel: wait for the words the
    // file holds rather than for a stopwatch.
    const drawnOf = () => renderedText(t).catch(() => '')
    const tells = (drawn) =>
      shows.every((text) => drawn.includes(text)) &&
      (hides ?? []).every((text) => !drawn.includes(text))
    const drawn = await until(
      async () => {
        const text = await drawnOf()
        return tells(text) ? text : undefined
      },
      { what: `${name} drawn in its rendered view`, timeout: 30_000 },
    ).catch(drawnOf)
    t.expect(
      `no-op: ${name} is drawn in its rendered view`,
      tells(drawn),
      JSON.stringify(drawn.slice(0, 160)),
    )
    const after = await heldText(t, path)
    t.expect(
      `no-op: ${name} is unchanged after being opened`,
      after === before,
      difference(before, after) ?? 'unchanged',
    )
  }
  const noOpWrites = watched.writes.filter((body) =>
    noOp.some(({ name }) => body.includes(pathFor(t, name))),
  )
  t.expect(
    'no-op: opening and reading a file writes nothing at all',
    noOpWrites.length === 0,
    `${noOpWrites.length} writes`,
  )
  watched.stop()

  // --- 3. One edit, in the source view --------------------------------------
  // The edit is made in the Code view, on the file whose whitespace is hardest
  // to keep, and every byte before the caret must be the one that was there.
  log('TR-U04: one edit in the source view')
  const editName = 'whitespace-and-headings.md'
  const editPath = pathFor(t, editName)
  const openedAt = await heldText(t, editPath)
  await openInVault(t, editPath)
  await openWith(t, 'Code editor')
  t.expect(
    'source view: the whole source is shown, not a rendered form',
    (await sourceText(t)) === openedAt,
    difference(openedAt, await sourceText(t)) ?? 'identical',
  )

  const marker = `\n\nTR-U04 ${t.mark}\n`
  await typeAtEnd(t, marker)
  await until(
    async () => (await heldText(t, editPath)).includes(`TR-U04 ${t.mark}`),
    {
      what: 'the source edit to be saved',
      timeout: 30_000,
    },
  )
  const edited = await heldText(t, editPath)
  t.expect(
    'one edit: every byte before it is unchanged',
    edited.startsWith(openedAt),
    difference(openedAt, edited.slice(0, openedAt.length)) ?? 'the same prefix',
  )
  t.expect(
    'one edit: the edit is the only change',
    edited === openedAt + marker,
    difference(openedAt + marker, edited) ?? 'exactly the typed text',
  )

  // --- 4. A CRLF file in the source view -----------------------------------
  // The source view is the one that can speak for the file's bytes, so it is
  // asked to: switching to it must write nothing, and one character typed into
  // it must change one place. (This is where a legacy Windows-style file either
  // survives the editor or does not.)
  log('TR-U04: a CRLF file in the source view')
  const crlfName = 'crlf-hard-break.md'
  const crlfPath = pathFor(t, crlfName)
  const crlfOpened = await heldText(t, crlfPath)
  const crlfWatched = countWrites(t)
  await openInVault(t, crlfPath)
  await openWith(t, 'Code editor')
  await t.page.waitForTimeout(3_000)
  t.expect(
    'crlf: switching to the source view writes nothing',
    crlfWatched.writes.filter((body) => body.includes(crlfPath)).length === 0 &&
      (await heldText(t, crlfPath)) === crlfOpened,
    `${crlfWatched.writes.filter((body) => body.includes(crlfPath)).length} writes, ${difference(crlfOpened, await heldText(t, crlfPath)) ?? 'unchanged'}`,
  )
  crlfWatched.stop()
  const crlfMarker = ` ${t.mark}`
  await typeAtEnd(t, crlfMarker)
  await until(async () => (await heldText(t, crlfPath)).includes(`${t.mark}`), {
    what: 'the CRLF edit to be saved',
    timeout: 30_000,
  })
  const crlfEdited = await heldText(t, crlfPath)
  t.expect(
    'crlf: one edit leaves every other byte of a CRLF file in place',
    crlfEdited.startsWith(crlfOpened) && crlfEdited === crlfOpened + crlfMarker,
    difference(crlfOpened + crlfMarker, crlfEdited) ?? 'exactly the typed text',
  )

  // --- 5. The rendered view reads the same owner --------------------------
  // Back to the file that was just edited: its rendered view is a second reader
  // of the same owner, so it must show what the source view wrote.
  await openInVault(t, editPath)
  await openWith(t, 'Markdown')
  await until(
    async () => (await renderedText(t)).includes(`TR-U04 ${t.mark}`),
    {
      what: 'the rendered view to show the edited source',
    },
  )
  t.expect(
    'preview: the rendered view shows the source edit',
    (await renderedText(t)).includes(`TR-U04 ${t.mark}`),
  )

  // --- 6. A change another writer made, with this view clean -----------------
  // Exactly what a second device or an agent editing the same file looks like:
  // the app holds no draft, the event arrives, and it must take the new bytes
  // without writing any of its own.
  log('TR-U04: a change another writer made, with this view clean')
  const cleanName = 'list-markers.md'
  const cleanPath = pathFor(t, cleanName)
  await openInVault(t, cleanPath)
  const cleanBefore = await heldText(t, cleanPath)
  const cleanWatched = countWrites(t)
  const external = `<!-- written elsewhere ${t.mark} -->\n${cleanBefore}`
  const outside = await writeAt(t, cleanPath, external, heldHash(cleanBefore))
  t.expect(
    'external writer: the route accepts the base-hash write',
    outside.ok,
    `${outside.status}`,
  )
  await until(async () => (await heldText(t, cleanPath)) === external, {
    what: 'the external write to be held',
  })
  await t.page.waitForTimeout(2_000)
  await until(
    async () => (await renderedText(t)).includes(`written elsewhere ${t.mark}`),
    {
      what: 'the open view to take the change made elsewhere',
    },
  )
  t.expect(
    'external writer: the open view shows the change made elsewhere',
    (await renderedText(t)).includes(`written elsewhere ${t.mark}`),
  )
  t.expect(
    'external writer: taking that change wrote nothing back',
    cleanWatched.writes.filter((body) => body.includes(cleanPath)).length === 0,
    `${cleanWatched.writes.filter((body) => body.includes(cleanPath)).length} writes`,
  )
  cleanWatched.stop()

  // --- 7. Two writers at one instant: merged, or refused --------------------
  // The app's own write is held at the route, the second writer changes the file
  // at the base that write names, and only then is the app's request let through.
  log('TR-U04: two writers at one instant')
  const mergeName = 'links-and-footnotes.md'
  const mergePath = pathFor(t, mergeName)
  await openInVault(t, mergePath)
  await openWith(t, 'Code editor')
  const mergeBase = await heldText(t, mergePath)
  const merged = await holdWrite(t, mergePath)
  await typeAtEnd(t, `\n\n<!-- mine ${t.mark} -->\n`)
  await merged.captured()
  // The other writer prepends, so the two edits are not in the same place.
  const other = `<!-- theirs ${t.mark} -->\n${mergeBase}`
  const theirs = await writeAt(t, mergePath, other, heldHash(mergeBase))
  t.expect(
    'concurrent: the second writer’s write lands at the base the app holds',
    theirs.ok,
    `${theirs.status} ${theirs.text.slice(0, 120)}`,
  )
  merged.release()
  const answer = await answered(merged)
  await merged.stop()
  const afterMerge = await heldText(t, mergePath)
  const viewAfter = await sourceText(t)
  const bannerAfter =
    (await t.page
      .getByRole('alert')
      .filter({ hasText: 'changed on disk' })
      .count()) > 0
  const mergedIn = answer?.status === 200 && answer?.json?.merged === true
  log(
    `TR-U04: two writers settled as ${mergedIn ? 'merged' : `refused (${answer?.status})`}`,
  )
  t.expect(
    'concurrent: the second writer’s change is not overwritten',
    afterMerge.includes(`theirs ${t.mark}`),
    JSON.stringify(afterMerge.slice(0, 160)),
  )
  // The store may fold the two edits together (`merged: true`) or refuse the
  // base it no longer holds (412). Both are the contract; dropping the person's
  // edit is not, so that is what is asserted here — and the detail says which
  // one this stack did.
  t.expect(
    'concurrent: the app’s edit is kept — merged into the store, or held as a draft',
    mergedIn
      ? afterMerge.includes(`mine ${t.mark}`)
      : bannerAfter && viewAfter.includes(`mine ${t.mark}`),
    `status=${answer?.status} merged=${answer?.json?.merged} banner=${bannerAfter} ${JSON.stringify(afterMerge.slice(0, 160))}`,
  )
  t.expect(
    'concurrent: a merge shows what the store holds',
    !mergedIn ||
      (viewAfter.includes(`theirs ${t.mark}`) &&
        viewAfter.includes(`mine ${t.mark}`)),
    JSON.stringify(viewAfter.slice(0, 160)),
  )

  // --- 8. A stale base is refused -------------------------------------------
  // The store folds concurrent edits (above) rather than refusing them, so what
  // refuses a write is the base it names: a hash the file never held, or one the
  // file it was read from no longer has because the file was replaced.
  log('TR-U04: a stale base is refused')
  const refuseName = 'crlf-hard-break.md'
  const refusePath = pathFor(t, refuseName)
  const refuseBase = await heldText(t, refusePath)
  const invented = createHash('sha256').update(`never ${t.mark}`).digest('hex')
  const stale = await writeAt(
    t,
    refusePath,
    `${refuseBase}\n<!-- stale -->\n`,
    invented,
  )
  t.expect(
    'refusal: a base the file never held is refused',
    stale.status === 412,
    `${stale.status} ${JSON.stringify(stale.json).slice(0, 160)}`,
  )
  t.expect(
    'refusal: the refusal names the hash the file holds',
    stale.json?.currentHash === heldHash(refuseBase),
    `${stale.json?.currentHash}`,
  )
  t.expect(
    'refusal: the refused write changed nothing',
    (await heldText(t, refusePath)) === refuseBase,
    difference(refuseBase, await heldText(t, refusePath)) ?? 'unchanged',
  )

  // --- 9. A file replaced under the open view -------------------------------
  // The mounted half of the same rule: the view's write names the base it read,
  // another writer replaces the file, and the write must be refused instead of
  // landing on the file that is there now.
  log('TR-U04: a file replaced under the open view')
  const replaceName = 'tables-and-code.md'
  const replacePath = pathFor(t, replaceName)
  await openInVault(t, replacePath)
  await openWith(t, 'Code editor')
  const replacedBase = await heldText(t, replacePath)
  const refused = await holdWrite(t, replacePath)
  await typeAtEnd(t, ` plus ${t.mark}`)
  await refused.captured()
  const rival = `${replacedBase}\n<!-- replaced ${t.mark} -->\n`
  await t.api('DELETE', '/api/files/v1/entries', {
    query: { schema: 'theorem-files/1', path: replacePath },
  })
  // A delete lands when the path is gone: creating before that is a 412 of its
  // own, which is how this check caught itself writing the wrong test.
  await until(async () => (await t.files.read(replacePath)).status === 404, {
    what: 'the replaced file to be gone',
  })
  const recreated = await writeAt(t, replacePath, rival, null)
  t.expect(
    'refusal: the file was replaced under the open view',
    recreated.ok,
    `${recreated.status} ${recreated.text.slice(0, 120)}`,
  )
  refused.release()
  const denied = await answered(refused)
  await refused.stop()
  t.expect(
    'refusal: the view’s write is refused, not applied to the new file',
    denied?.status === 412,
    `${denied?.status} ${JSON.stringify(denied?.json).slice(0, 160)}`,
  )
  t.expect(
    'refusal: the replaced file keeps its own bytes',
    (await heldText(t, replacePath)) === rival,
    difference(rival, await heldText(t, replacePath)) ?? 'the replacement',
  )

  // --- 10. Reopening --------------------------------------------------------
  await freshVault(t)
  await openInVault(t, replacePath)
  await openWith(t, 'Code editor')
  t.expect(
    'reopen: the file reads back as the authority holds it',
    (await sourceText(t)) === rival,
    difference(rival, await sourceText(t)) ?? 'identical',
  )

  // --- 11. Nothing else moved ----------------------------------------------
  const moved = []
  const intended = [editPath, crlfPath, cleanPath, mergePath, replacePath]
  for (const [path, { text }] of seeded) {
    if (intended.includes(path)) continue
    const now = await heldText(t, path)
    if (now !== text)
      moved.push(`${path}: ${difference(text, now) ?? 'changed'}`)
  }
  t.expect(
    'no other corpus file’s bytes moved',
    moved.length === 0,
    moved.join('; '),
  )

  // --- 12. The route this row does not execute -----------------------------
  const blocked = (label, reason) =>
    t.blocked ? t.blocked(label, reason) : t.expect(label, false, reason)
  blocked(
    'workbench: the checkout’s Markdown source mode over documents.open/edit/save',
    'the Rust workbench route is wired (adapter.ts handle → documents/port.ts → documents.ts → SDK documentSessions → theorem-ide-authority) but needs a built theorem-ide-host (E2E_IDE_HOST_BIN) and the workbench wasm (sh terminal/build.sh); this run has neither, so its file-owner fidelity is traced, not executed',
  )
}

// ------------------------------------------------------------------- runner

const direct = process.argv[1] === fileURLToPath(import.meta.url)
if (direct) {
  if (process.env.THEOREM_RUN_DE2 !== '1') {
    console.error(
      'source-files-tru04.mjs is a live check and is gated: set THEOREM_RUN_DE2=1 and run `bun run e2e:stack` first.',
    )
    process.exit(2)
  }
  const { check, finish, log } = await import('./lib.mjs')
  const { startSession } = await import('./notes-port/kit.mjs')
  const t = await startSession()
  log('running TR-U04')
  let thrown
  try {
    await checkSourceFiles(t)
  } catch (error) {
    thrown = error
  }
  // Every step, as it happened: the row's one line is the summary, and a run
  // that threw still says how far it got.
  for (const step of t.steps)
    console.log(
      `${step.passed ? 'PASS' : step.blocked ? 'BLOCKED' : 'FAIL'} ${step.label}${step.detail ? `  ${step.detail}` : ''}`,
    )
  if (thrown)
    console.error(
      `threw: ${String(thrown?.stack ?? thrown)
        .split('\n')
        .slice(0, 8)
        .join('\n')}`,
    )
  const failing = t.steps.filter((step) => !step.passed)
  check(
    `TR-U04: ${SOURCE_FILES_CLAIM}`,
    thrown === undefined && t.steps.length > 0 && failing.length === 0,
    thrown
      ? `threw: ${String(thrown?.message ?? thrown)
          .split('\n')[0]
          .slice(0, 300)}`
      : failing.length
        ? `failed: ${failing.map((step) => `${step.label} (${step.detail})`).join('; ')}`
        : `${t.steps.length} steps`,
  )
  await finish(t)
}
