// Notes mode, whole, as the test account against a real Theorem: a new note is a
// Theorem document, what is typed is saved and read back after a reload, search
// finds it, the Trash takes it and gives it back.
//
// Start the stack first (bun run e2e:stack) with a server that serves the
// Documents v2 retirements and restorations routes.
import { join } from 'node:path'
import * as A from '@automerge/automerge'
import { UI } from './config.mjs'
import { READ, SHOTS, check, finish, log, open } from './lib.mjs'

const SCHEMA = 'theorem-document/2'
const MARK = `heron-${Date.now().toString(36)}`
const TITLE = `Field notes ${MARK}`
const OTHER_TITLE = `Pond ${MARK}`
const BODY = 'The heron came back to the pond.'

const session = await open('/notes')
const { page, context } = session
const shot = (name) =>
  page.screenshot({ path: join(SHOTS, `notes-${name}.png`) })
// How long a check waits for Theorem to show what the panel did. The local
// server is a debug build and often shares the machine with other builds.
const SETTLE = 90_000
const notesNav = page.getByRole('navigation', { name: 'Notes' })
const trashNav = page.getByRole('navigation', { name: 'Trash' })
const editor = page.locator('[data-note-engine]:visible').first()
const editable = editor.locator(
  '.note-engine__holder:not([inert]) .ce-block [contenteditable="true"]',
)
const documentIdOf = () =>
  decodeURIComponent(new URL(page.url()).pathname.split('/')[2] ?? '')

const readDocument = async (documentId, options = READ) => {
  const response = await context.request.get(
    `${UI}/api/documents/v2/documents/${encodeURIComponent(documentId)}?schema=${SCHEMA}`,
    options,
  )
  return {
    status: response.status(),
    body: response.ok() ? await response.json() : undefined,
  }
}

const canonicalPage = (snapshot) => {
  const bytes = Buffer.from(snapshot.canonical.bytesBase64, 'base64')
  const doc = A.load(new Uint8Array(bytes))
  if (String(doc.format) !== 'theorem.page')
    throw new Error('Notes did not save an Automerge page')
  return doc
}

// Each run starts where a new account would: the three starting sections,
// and none of the folders earlier runs of this script made, which would grow
// the list past the panel where a drag cannot reach the headings. Notes in
// those folders move up to the top level.
const bootstrap = await context.request.get(`${UI}/api/chat/v1/bootstrap`, READ)
const { csrfToken } = await bootstrap.json()
// Theorem refuses a write whose body names a different key from its header.
const writing = (init, key = crypto.randomUUID()) => ({
  ...READ,
  ...init,
  headers: {
    'X-CSRF-Token': csrfToken,
    'Idempotency-Key': key,
    ...init.headers,
  },
})
const LAYOUT = `${UI}/api/documents/v2/layouts/notes?schema=${SCHEMA}`
const stored = await (await context.request.get(LAYOUT, READ)).json()
if (stored.layout) {
  const key = crypto.randomUUID()
  const reset = await context.request.put(
    LAYOUT,
    writing(
      {
        headers: { 'If-Match': String(stored.revision) },
        data: {
          schema: SCHEMA,
          idempotencyKey: key,
          layout: {
            sections: [
              { id: 'folders', name: 'Folders', collapsed: false },
              { id: 'notes', name: 'Notes', collapsed: false },
              { id: 'agents', name: 'Agents', collapsed: false },
            ],
            placed: {},
          },
        },
      },
      key,
    ),
  )
  if (!reset.ok())
    throw new Error(
      `layout reset refused: ${reset.status()} ${await reset.text()}`,
    )
  log('layout reset to the starting sections')
}
const listed = await context.request.get(
  `${UI}/api/documents/v2/collections?schema=${SCHEMA}`,
  READ,
)
const leftovers = ((await listed.json()).collections ?? []).filter((c) =>
  /^(Field trips|Herons|Egrets) heron-/.test(c.name),
)
for (const leftover of leftovers.reverse())
  await context.request.delete(
    `${UI}/api/documents/v2/collections/${encodeURIComponent(leftover.collectionId)}`,
    writing({}),
  )
log(`deleted ${leftovers.length} folders left by earlier runs`)
await page.reload({ waitUntil: 'domcontentloaded', timeout: 120_000 })

// The mode is on the rail and opens with a way to start a note.
await page
  .getByRole('heading', { name: 'Notes' })
  .or(page.getByText('Notes', { exact: true }))
  .first()
  .waitFor(READ)
check(
  'the rail offers Notes',
  (await page.getByRole('button', { name: 'Notes' }).count()) > 0,
)
const tools = page.getByRole('toolbar', { name: 'Notes tools' })
const start = tools.getByRole('button', { name: 'New', exact: true })
const createFromMenu = async (name) => {
  await start.click()
  await page.getByRole('menuitem', { name, exact: true }).click()
}
// A restored tab may already have a /notes/:id URL. Only type after the
// newly accepted document is active, never into the restored editor.
const createBlankNote = async ({ failSnapshot = false } = {}) => {
  const snapshot = (url) =>
    /^\/api\/documents\/v2\/documents\/[^/]+\/snapshot$/.test(url.pathname)
  if (failSnapshot) {
    await page.route(snapshot, (route) =>
      route.fulfill({
        status: 503,
        contentType: 'text/html',
        body: '<!DOCTYPE html><title>Worker exceeded resource limits</title>',
      }),
    )
  }
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.request().method() === 'POST' &&
        new URL(r.url()).pathname === '/api/documents/v2/documents',
      READ,
    ),
    createFromMenu('Note'),
  ])
  if (!response.ok()) throw new Error(`create refused: ${response.status()}`)
  const { document } = await response.json()
  await page.waitForURL(
    (url) =>
      decodeURIComponent(url.pathname) === `/notes/${document.documentId}`,
    READ,
  )
  if (failSnapshot) {
    const failure = editor.getByRole('alert')
    await failure.waitFor(READ)
    const message = await failure.innerText()
    check(
      'a simulated edge outage shows Not saved, no HTML or empty editor',
      message.includes('unavailable') &&
        !message.includes('DOCTYPE') &&
        (await page
          .getByText('Not saved', { exact: true })
          .first()
          .isVisible()) &&
        (await editor.locator('[contenteditable="true"]').count()) === 0,
      message,
    )
    await page.unroute(snapshot)
    await failure.getByRole('button', { name: 'Try again' }).focus()
    await page.keyboard.press('Enter')
  }
  await editable.first().waitFor(READ)
  if (failSnapshot)
    check(
      'retry opened the original note',
      documentIdOf() === document.documentId,
    )
  if (await editable.first().textContent())
    throw new Error('New note opened a non-empty editor')
}
await start.waitFor(READ)
await shot('empty')

// Sorting needs a second named note even in an empty account. Give it a
// body so the later body edit cannot silently turn into a title change.
// Only this first open loses its snapshot. Retry, typing and readback use
// the actual server; the second note takes the normal path throughout.
await createBlankNote({ failSnapshot: true })
const firstNoteId = documentIdOf()
const transactionCodes = new Set([
  'authentication_required',
  'document_not_found',
  'document_retired',
  'idempotency_conflict',
  'projection_mismatch',
  'revision_conflict',
  'tenant_scope',
  'unsupported_contract',
])
const trackNoteTransactions = (id) => {
  const transaction = new URL(
    `/api/documents/v2/documents/${encodeURIComponent(id)}/transactions`,
    UI,
  )
  const attempts = new Map()
  const recordAttempt = (request) => {
    if (
      request.method() === 'POST' &&
      request.url().split('?')[0] === transaction.href &&
      attempts.size < 12
    ) {
      attempts.set(request, {})
    }
  }
  const recordResponse = (response) => {
    const attempt = attempts.get(response.request())
    if (!attempt) return
    attempt.status = response.status()
    if (!response.ok()) {
      void response
        .json()
        .then((body) => {
          const code = body?.error?.code ?? body?.code
          if (transactionCodes.has(code)) attempt.code = code
        })
        .catch(() => {})
    }
  }
  const recordTransportFailure = (request) => {
    const attempt = attempts.get(request)
    if (attempt) attempt.transportFailed = true
  }
  page.on('request', recordAttempt)
  page.on('response', recordResponse)
  page.on('requestfailed', recordTransportFailure)
  return {
    attempts,
    stop() {
      page.off('request', recordAttempt)
      page.off('response', recordResponse)
      page.off('requestfailed', recordTransportFailure)
    },
  }
}
const firstNoteTransactions = trackNoteTransactions(firstNoteId)
const firstNoteTitleButton = notesNav.getByRole('button', {
  name: OTHER_TITLE,
  exact: true,
})
const readCurrentNoteButton = (title) =>
  notesNav
    .locator('button[aria-current="page"]')
    .evaluateAll((buttons, title) => {
      const mark = buttons[0]
        ?.querySelector('[data-mark]')
        ?.getAttribute('data-mark')
      return {
        currentButtonCount: buttons.length,
        currentContainsExpectedTitle: buttons.some((button) =>
          button.textContent?.includes(title),
        ),
        currentMark: ['written', 'editing', 'unsaved'].includes(mark)
          ? mark
          : 'unknown',
      }
    }, title)
const reportFirstNoteFailure = async () => {
  const evidence = { editor: null, sidebar: null, native: null }
  let deadline
  try {
    await Promise.race([
      new Promise((resolve) => {
        deadline = setTimeout(resolve, 2500)
      }),
      Promise.allSettled([
        editable
          .evaluateAll(
            (blocks, title) => ({
              blockCount: blocks.length,
              titleMatches: blocks.some(
                (block) => block.textContent === `# ${title}`,
              ),
              bodyMatches: blocks.some(
                (block) => block.textContent === 'Still water.',
              ),
            }),
            OTHER_TITLE,
          )
          .then((editor) => {
            evidence.editor = editor
          }),
        Promise.all([
          readCurrentNoteButton(OTHER_TITLE),
          firstNoteTitleButton.count(),
        ]).then(([current, exactButtonCount]) => {
          evidence.sidebar = { ...current, exactButtonCount }
        }),
        readDocument(firstNoteId, { timeout: 2000 }).then(
          ({ status, body }) => {
            const native = {
              status,
              summaryTitleMatches: body?.summary?.title === OTHER_TITLE,
              blockCount: null,
              titleMatches: null,
              bodyMatches: null,
            }
            evidence.native = native
            const bytes = body?.canonical?.bytesBase64
            if (typeof bytes === 'string' && bytes.length <= 256_000) {
              const blocks = canonicalPage(body).blocks
              if (blocks) {
                const values = Object.values(blocks)
                native.blockCount = values.length
                native.titleMatches = values.some(
                  (block) => block.richText === `# ${OTHER_TITLE}`,
                )
                native.bodyMatches = values.some(
                  (block) => block.richText === 'Still water.',
                )
              }
            }
          },
        ),
      ]),
    ])
  } finally {
    clearTimeout(deadline)
    console.error(
      'Notes first-title diagnostics',
      JSON.stringify({
        ...evidence,
        transactions: [...firstNoteTransactions.attempts.values()],
      }),
    )
  }
}
try {
  await editable.first().click()
  await page.keyboard.type(`# ${OTHER_TITLE}`)
  await page.keyboard.press('Enter')
  await page.keyboard.type('Still water.')
  try {
    await firstNoteTitleButton.waitFor(READ)
  } catch (error) {
    await reportFirstNoteFailure().catch(() => {})
    throw error
  }
} finally {
  firstNoteTransactions.stop()
}
await page.waitForFunction(
  () =>
    document.querySelector('button[aria-current="page"] [data-mark="written"]'),
  null,
  READ,
)

// A new note is a Theorem document, and what is typed is saved.
await createBlankNote()
const documentId = documentIdOf()
log('created', documentId)
check('a new note opens at its own address', documentId.length > 0, documentId)
await editor.waitFor(READ)
const openMark = () =>
  notesNav
    .locator('button[aria-current="page"] [data-mark]')
    .getAttribute('data-mark', READ)
let sawDelta = false
let wroteFile = false
page.on('request', (request) => {
  const path = new URL(request.url()).pathname
  if (
    request.method() === 'POST' &&
    path ===
      `/api/documents/v2/documents/${encodeURIComponent(documentId)}/transactions`
  )
    sawDelta ||= request.postDataJSON().updatesBase64?.length > 0
  if (request.method() === 'PUT' && path === '/api/files/v1/content')
    wroteFile = true
})
const secondNoteTransactions = trackNoteTransactions(documentId)
const secondTitleButton = notesNav.getByRole('button', { name: TITLE })
const reportSecondTitle = async (stage, snapshot) => {
  const matches = (text) => ({
    titleMatches: text === `# ${TITLE}` || text === TITLE,
    bodyMatches: text === BODY,
  })
  const evidence = {
    stage,
    editor: null,
    native: null,
    sidebar: null,
    transactions: [...secondNoteTransactions.attempts.values()],
  }
  let deadline
  try {
    await Promise.race([
      new Promise((resolve) => {
        deadline = setTimeout(resolve, 2500)
      }),
      Promise.allSettled([
        editable
          .evaluateAll(
            (blocks, { title, body }) => ({
              blockCount: blocks.length,
              ordered: blocks.slice(0, 12).map(({ textContent }) => ({
                titleMatches:
                  textContent === `# ${title}` || textContent === title,
                bodyMatches: textContent === body,
              })),
            }),
            { title: TITLE, body: BODY },
          )
          .then((editor) => {
            evidence.editor = editor
          }),
        Promise.all([
          readCurrentNoteButton(TITLE),
          notesNav.getByRole('button', { name: TITLE, exact: true }).count(),
          secondTitleButton.count(),
        ]).then(([current, exactButtonCount, titleButtonCount]) => {
          evidence.sidebar = { ...current, exactButtonCount, titleButtonCount }
        }),
        (snapshot
          ? Promise.resolve(snapshot)
          : readDocument(documentId, { timeout: 2000 })
        ).then(async ({ status, body }) => {
          const native = {
            status,
            summaryTitleMatches: body?.summary?.title === TITLE,
            summaryTitleMatchesBody: body?.summary?.title === BODY,
            markdownContainsBody: Boolean(
              body?.markdownProjection?.includes(BODY),
            ),
            blockCount: null,
            ordered: null,
          }
          evidence.native = native
          const bytes = body?.canonical?.bytesBase64
          if (typeof bytes === 'string' && bytes.length <= 256_000) {
            const { outline } =
              await import('../../packages/automerge-editorjs/src/page.ts')
            const doc = canonicalPage(body)
            const { ordered } = outline(doc)
            native.blockCount = ordered.length
            native.ordered = ordered
              .slice(0, 12)
              .map(([id]) => matches(doc.blocks[id].richText))
          }
        }),
      ]),
    ])
  } finally {
    clearTimeout(deadline)
    console.error('Notes second-title diagnostics', JSON.stringify(evidence))
  }
}
let bodyId
try {
  await editable.first().click()
  await page.keyboard.type(`# ${TITLE}`)
  await page.keyboard.press('Enter')
  await page.keyboard.type(BODY)
  // The panel says "Saved" before anything is typed too, so wait on Theorem itself.
  const savedBy = Date.now() + 60_000
  let saved = await readDocument(documentId)
  while (
    !saved.body?.markdownProjection?.includes(BODY) &&
    Date.now() < savedBy
  ) {
    await page.waitForTimeout(500)
    saved = await readDocument(documentId)
  }
  check('Theorem holds the note', saved.status === 200, String(saved.status))
  check(
    'the editor sent a page delta, not a Files rewrite',
    sawDelta && !wroteFile,
  )
  bodyId = Object.entries(canonicalPage(saved.body).blocks).find(
    ([, block]) => block.richText === BODY,
  )?.[0]
  check('the text is its own canonical block', Boolean(bodyId))
  check(
    'with the text that was typed',
    Boolean(saved.body?.markdownProjection?.includes(BODY)),
  )
  check(
    'titled from its first line',
    saved.body?.summary?.title === TITLE,
    String(saved.body?.summary?.title === TITLE),
  )
  const mismatch =
    saved.body?.markdownProjection?.includes(BODY) &&
    saved.body?.summary?.title !== TITLE
  const firstBodyDiagnostics = mismatch
    ? reportSecondTitle('first_body_accepted', saved).catch(() => {})
    : undefined
  try {
    await secondTitleButton.waitFor(READ)
  } catch (error) {
    await reportSecondTitle('title_timeout').catch(() => {})
    throw error
  } finally {
    await firstBodyDiagnostics
  }
} finally {
  secondNoteTransactions.stop()
}
check('the list shows it by its title', true)
// The workspace switcher heads the panel; the open note is the marked row.
check(
  'the open note is the marked row',
  (await notesNav
    .locator('button[aria-current="page"]')
    .filter({ hasText: TITLE })
    .count()) > 0,
)

// The Paper sidebar uses object-nav's navHeading and navRow. The person
// can rename a heading by double-clicking it.
const sections = () =>
  notesNav.locator('[data-slot="notes-section"]').allTextContents()
check(
  'the list is split under section headings',
  JSON.stringify((await sections()).slice(-2)) ===
    JSON.stringify(['Notes', 'Agents']),
  JSON.stringify(await sections()),
)
const type = await page.evaluate(() => {
  const heading = document.querySelector('[data-slot="notes-section"] button')
  const rowTitle = document.querySelector('nav li button span')
  const look = (el) => el && getComputedStyle(el)
  return {
    heading: look(heading)?.fontSize,
    weight: look(heading)?.fontWeight,
    row: look(rowTitle)?.fontSize,
  }
})
check(
  'section headings are 12px at 650 beside 13px rows',
  type.heading === '12px' && type.weight === '650' && type.row === '13px',
  JSON.stringify(type),
)
const RENAMED = `Loose pages ${MARK}`
await notesNav
  .locator('[data-slot="notes-section"]')
  .getByRole('button', { name: 'Notes', exact: true })
  .dblclick()
await page.getByLabel('Section name').fill(RENAMED)
await page.keyboard.press('Enter')
check(
  'double-clicking a heading renames it',
  (await sections()).includes(RENAMED),
  JSON.stringify(await sections()),
)
const settledBy = Date.now() + SETTLE
let settled = await openMark()
while (settled !== 'written' && Date.now() < settledBy) {
  await page.waitForTimeout(250)
  settled = await openMark()
}
check('and, saved, as a written page', settled === 'written', settled)
// Written into again, its row says so until Theorem has it. A local Theorem
// saves fast, so every mark the row shows while typing is recorded.
await notesNav.evaluate((nav) => {
  const seen = new Set()
  const record = () => {
    const mark = nav
      .querySelector('button[aria-current="page"] [data-mark]')
      ?.getAttribute('data-mark')
    if (mark) seen.add(mark)
  }
  new MutationObserver(record).observe(nav, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['data-mark', 'aria-current'],
  })
  record()
  window.__noteMarks = seen
})
const bodyBlock = editable.filter({ hasText: BODY })
await bodyBlock.click()
await page.keyboard.press(
  process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End',
)
// Use the live Editorcn / Editor.js bold command, not Markdown input rules.
const markedWord = 'Still'
await page.keyboard.type(` It stayed. ${markedWord}`)
for (let i = 0; i < markedWord.length; i++) {
  await page.keyboard.press('Shift+ArrowLeft')
}
check(
  'the keyboard selected just the word to format',
  (await page.evaluate(() => getSelection()?.toString())) === markedWord,
)
// Editor.js builds its selection toolbar asynchronously. A shortcut
// dispatched before the toolbar exists has no registered action yet.
await editor
  .locator(
    '[data-ec-surface="bubble"] [data-item-name="bold"], .ce-inline-toolbar [data-item-name="bold"]',
  )
  .click()
const boldRun = bodyBlock.locator('b, strong').filter({ hasText: markedWord })
await boldRun.waitFor(READ)
await page.keyboard.press('ArrowRight')
// The editor reports its text a moment after the keys.
await page
  .waitForFunction(() => window.__noteMarks.has('editing'), null, {
    timeout: 10_000,
  })
  .catch(() => undefined)
const marks = await page.evaluate(() => [...window.__noteMarks])
check(
  'a note being written says so in the list',
  marks.includes('editing'),
  marks.join(', '),
)
const againBy = Date.now() + SETTLE
while ((await openMark()) !== 'written' && Date.now() < againBy)
  await page.waitForTimeout(250)
await shot('written')

// What agents wrote waits in its own folder after the person's notes, in the
// complement of the person's folder colour.
const agentFolder = notesNav.getByRole('button', { name: 'Agent notes' })
await agentFolder.waitFor(READ)
// After every note row, not last of all: "Show more" follows the list once the
// account holds more than a page of notes.
const later = await notesNav.evaluate((nav) => {
  const buttons = [...nav.querySelectorAll('button')]
  const folder = buttons.find(
    (button) => button.textContent?.trim() === 'Agent notes',
  )
  if (!folder) return ['(no Agent notes folder)']
  return [...nav.querySelectorAll('li')]
    .filter(
      (row) =>
        folder.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING,
    )
    .map((row) => row.textContent?.trim() ?? '')
})
check(
  'the Agent notes folder comes after the notes',
  later.length === 0,
  JSON.stringify(later),
)
await agentFolder.click()
check('it opens', (await agentFolder.getAttribute('aria-expanded')) === 'true')
const agentRows = await context.request.get(
  `${UI}/api/documents/v2/documents?schema=${SCHEMA}&limit=5&includeAgentEncoded=true&origin=agent_encoded`,
  READ,
)
const agentPage = agentRows.ok() ? await agentRows.json() : undefined
check(
  'Theorem lists agent memory alone',
  agentRows.ok() &&
    agentPage.documents.every((row) => row.origin.kind === 'agent_encoded'),
  String(agentRows.status()),
)
if (agentPage?.documents?.length) {
  await notesNav
    .getByRole('button', {
      name: agentPage.documents[0].title || 'Untitled note',
    })
    .first()
    .waitFor(READ)
  check('the folder shows what agents wrote', true)
  const agentMark = await notesNav
    .getByRole('button', {
      name: agentPage.documents[0].title || 'Untitled note',
    })
    .first()
    .locator('[data-mark]')
    .getAttribute('data-mark')
  check(
    "an agent's note carries the agent's mark",
    agentMark === 'agent' || agentMark === 'copied',
    agentMark,
  )
}
const colours = await page.evaluate(() => {
  const fill = (selector) => {
    const mark = document.querySelector(selector)
    return mark ? getComputedStyle(mark).fill : undefined
  }
  return {
    person: fill('svg.fill-folder'),
    agent: fill('svg.fill-folder-agent'),
  }
})
check(
  "the agent folder is not the colour of the person's folders",
  Boolean(colours.agent) && colours.agent !== colours.person,
  JSON.stringify(colours),
)
await shot('agent-folder')
await agentFolder.click()

// After a reload the editor shows what Theorem kept.
await page.reload({ waitUntil: 'domcontentloaded', timeout: 120_000 })
await editor.getByText(BODY).waitFor(READ)
const reopened = await readDocument(documentId)
const reopenedPage = canonicalPage(reopened.body)
const editedText = `${BODY} It stayed. ${markedWord}`
check(
  'the edited body kept its block identity across reload',
  reopenedPage.blocks[bodyId]?.richText === editedText,
  JSON.stringify(reopenedPage.blocks[bodyId]?.richText),
)
const savedMarks = A.marks(reopenedPage, ['blocks', bodyId, 'richText'])
check(
  'the accepted revision kept the bold mark on exactly the typed run',
  savedMarks.some(
    (mark) =>
      mark.name === 'bold' &&
      mark.value === true &&
      mark.start === editedText.indexOf(markedWord) &&
      mark.end === editedText.length,
  ),
  JSON.stringify(savedMarks),
)
check(
  'a reload shows the saved text with the same bold run',
  (await bodyBlock.textContent()) === editedText &&
    (await boldRun.isVisible()) &&
    (await boldRun.textContent()) === markedWord,
)

// Note and Folder share the New menu. Search sits between New and Sort.
const toolOrder = await tools.evaluate((bar) =>
  [...bar.querySelectorAll('button, input')].map(
    (el) =>
      el.getAttribute('aria-label') ||
      el.querySelector('[data-slot]')?.textContent ||
      el.textContent?.trim() ||
      el.tagName,
  ),
)
check(
  'the toolbar runs New, Search, Sort',
  JSON.stringify(toolOrder) === JSON.stringify(['New', 'Search notes', 'Sort']),
  JSON.stringify(toolOrder),
)
const searchBox = page.locator('[data-slot="aui_thread-list-search"]')
const restWidth = (await searchBox.boundingBox())?.width ?? 0
await page.getByLabel('Search notes').focus()
await page.waitForTimeout(500)
const openWidth = (await searchBox.boundingBox())?.width ?? 0
check(
  'search rests as its icon and springs open when used',
  restWidth < 40 && openWidth > restWidth * 3,
  `${restWidth} -> ${openWidth}`,
)

// Search finds it by what it says.
await page.getByLabel('Search notes').fill(MARK)
await notesNav.getByRole('button', { name: TITLE }).waitFor(READ)
check(
  'search finds the note',
  (await notesNav.getByRole('button').count()) >= 1,
)

// A section made during a search stays in view to be named, though it is
// empty and the search would otherwise leave it out.
const FOUND = `Found ${MARK}`
const headingNamed = (name) =>
  notesNav
    .locator('[data-slot="notes-section"]')
    .getByRole('button', { name, exact: true })
await headingNamed(RENAMED).click({ button: 'right' })
await page.getByRole('menuitem', { name: 'New section', exact: true }).click()
const nameField = page.getByLabel('Section name')
const namedInSearch = await nameField.waitFor({ timeout: 10_000 }).then(
  () => true,
  () => false,
)
check('a section made during a search can be named', namedInSearch)
if (namedInSearch) {
  await nameField.fill(FOUND)
  await page.keyboard.press('Enter')
}
// A search that finds only what an agent wrote opens the agents' folder on it.
const agentTitle = agentPage?.documents?.find((row) => row.title)?.title
if (agentTitle) {
  await page.getByLabel('Search notes').fill(agentTitle)
  await notesNav
    .getByRole('button', { name: agentTitle, exact: true })
    .first()
    .waitFor(READ)
    .catch(() => undefined)
  check(
    "a search for an agent's note shows it in the open Agent notes folder",
    (await agentFolder.getAttribute('aria-expanded')) === 'true' &&
      (await notesNav
        .getByRole('button', { name: agentTitle, exact: true })
        .count()) > 0 &&
      (await notesNav.getByText('Nothing matches.').count()) === 0,
  )

  // When the agents' search fails, the folder says so and offers a retry,
  // instead of the search looking like it found nothing there.
  const agentSearch = (url) =>
    url.searchParams.get('origin') === 'agent_encoded' &&
    url.searchParams.has('query')
  await page.route(agentSearch, (route) =>
    route.fulfill({ status: 503, body: 'agent search down' }),
  )
  // A search not made yet, so nothing answers it from the cache.
  await page.getByLabel('Search notes').fill(agentTitle.slice(0, -1))
  const retry = notesNav.getByRole('button', { name: 'Try again' })
  await retry.waitFor(READ).catch(() => undefined)
  check(
    "a failed search for agents' notes shows the error in the open folder",
    (await agentFolder.getAttribute('aria-expanded')) === 'true' &&
      (await retry.count()) > 0 &&
      (await notesNav.getByText('Nothing matches.').count()) === 0,
    JSON.stringify({
      open: await agentFolder.getAttribute('aria-expanded'),
      retry: await retry.count(),
      nothing: await notesNav.getByText('Nothing matches.').count(),
      text: (await notesNav.innerText()).slice(0, 400),
    }),
  )
  await page.unroute(agentSearch)
  await retry
    .first()
    .click()
    .catch(() => undefined)
  await notesNav
    .getByRole('button', { name: agentTitle, exact: true })
    .first()
    .waitFor(READ)
    .catch(() => undefined)
  check(
    'Try again finds the agent note',
    (await notesNav
      .getByRole('button', { name: agentTitle, exact: true })
      .count()) > 0,
  )
}
await page.getByLabel('Search notes').fill('')
await page.getByLabel('Search notes').blur()
// The section the search made is not part of what follows.
if (await headingNamed(FOUND).count()) {
  await headingNamed(FOUND).click({ button: 'right' })
  await page
    .getByRole('menuitem', { name: 'Delete section', exact: true })
    .click()
  const goneBy = Date.now() + SETTLE
  while ((await sections()).includes(FOUND) && Date.now() < goneBy)
    await page.waitForTimeout(250)
}

// Sort lists the notes by last edit, creation or title, and keeps the choice.
const looseTitles = () =>
  notesNav.evaluate((nav) =>
    [
      ...nav.querySelectorAll(
        'section[data-section-id="notes"] > div > ul > li button',
      ),
    ].map((b) =>
      b.textContent.replace(/\s*\((saving|not saved)\)$/, '').trim(),
    ),
  )
const sortBy = async (label) => {
  await page.getByRole('button', { name: 'Sort', exact: true }).click()
  await page.getByRole('menuitemradio', { name: label }).click()
  await page.waitForTimeout(800)
}
await sortBy('A to Z')
const byTitle = await looseTitles()
const collator = new Intl.Collator(undefined, {
  sensitivity: 'base',
  numeric: true,
})
check(
  'A to Z lists the notes by title',
  byTitle.length > 1 &&
    byTitle.every(
      (t, i) => i === 0 || collator.compare(byTitle[i - 1], t) <= 0,
    ),
  byTitle.slice(0, 5).join(' | '),
)
await shot('sorted')
await sortBy('Date created')
check(
  'date created puts the newest note first',
  (await looseTitles())[0] === TITLE,
  (await looseTitles())[0],
)
await page.reload({ waitUntil: 'domcontentloaded', timeout: 120_000 })
await notesNav.getByRole('button', { name: TITLE }).waitFor(READ)
await page.getByRole('button', { name: 'Sort', exact: true }).click()
check(
  'the order chosen is kept after a reload',
  (await page
    .getByRole('menuitemradio', { name: 'Date created' })
    .getAttribute('aria-checked')) === 'true',
)
await page.getByRole('menuitemradio', { name: 'Recently edited' }).click()
// A note edited without a new title moves to the top of Recently edited.
await page.waitForTimeout(800)
await notesNav.getByRole('button', { name: OTHER_TITLE, exact: true }).click()
await editor.getByText('Still water.').waitFor(READ)
await editable.last().click()
await page.keyboard.press('ControlOrMeta+End')
await page.keyboard.type(' Seen again.')
const movedBy = Date.now() + SETTLE
while ((await looseTitles())[0] !== OTHER_TITLE && Date.now() < movedBy)
  await page.waitForTimeout(500)
check(
  'a note edited in its body moves to the top of Recently edited',
  (await looseTitles())[0] === OTHER_TITLE,
  JSON.stringify((await looseTitles()).slice(0, 3)),
)
await notesNav.getByRole('button', { name: TITLE, exact: true }).click()
await editor.getByText(BODY).waitFor(READ)
check(
  'and so is the name given to a heading',
  (await sections()).includes(RENAMED),
)
const sectionHeading = (name) =>
  notesNav
    .locator('[data-slot="notes-section"]')
    .getByRole('button', { name, exact: true })
const menuOn = async (name, item) => {
  await sectionHeading(name).click({ button: 'right' })
  await page.getByRole('menuitem', { name: item, exact: true }).click()
}
await menuOn(RENAMED, 'Rename section')
await page.getByLabel('Section name').fill('')
await page.keyboard.press('Enter')
check(
  'an emptied name keeps the one the section had',
  (await sections()).includes(RENAMED),
  JSON.stringify(await sections()),
)
await menuOn(RENAMED, 'Rename section')
await page.getByLabel('Section name').fill('Notes')
await page.keyboard.press('Enter')
check(
  'Rename section in the right-click menu renames it',
  (await sections()).includes('Notes'),
  JSON.stringify(await sections()),
)

// Sections are the person's own: made from the right-click menu, filled by
// dragging, folded away, moved, and deleted without losing a note. Earlier
// runs leave many folders and notes behind, so Folders is folded first and
// the new section made under it, where both stay in view.
const until = async (test) => {
  const by = Date.now() + SETTLE
  while (!(await test()) && Date.now() < by) await page.waitForTimeout(500)
  return test()
}
const dragOnto = async (what, where) => {
  // Earlier runs leave long lists; a drag that starts at the panel's edge
  // scrolls it, so the row starts in the middle.
  await what.evaluate((node) => node.scrollIntoView({ block: 'center' }))
  const from = await what.boundingBox()
  const to = await where.boundingBox()
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(
    from.x + from.width / 2,
    from.y + from.height / 2 + 12,
    {
      steps: 4,
    },
  )
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {
    steps: 12,
  })
  await page.mouse.up()
}
const READING = `Reading ${MARK}`
await sectionHeading('Folders').click()
await menuOn('Folders', 'New section')
await page.getByLabel('Section name').fill(READING)
await page.keyboard.press('Enter')
const order0 = await sections()
check(
  'New section makes a section after the one right-clicked',
  order0.indexOf(READING) === order0.indexOf('Folders') + 1,
  JSON.stringify(order0),
)
// A locator inside has: is read from the section, so it names the heading alone.
const reading = notesNav.locator('section', {
  has: page.getByRole('button', { name: READING, exact: true }),
})
await dragOnto(
  notesNav.getByRole('button', { name: TITLE }),
  sectionHeading(READING),
)
check(
  'a note dragged onto a section sits in it',
  await until(
    async () =>
      (await reading.getByRole('button', { name: TITLE }).count()) === 1,
  ),
)
await sectionHeading(READING).click()
check(
  'clicking a heading folds its rows away',
  await until(
    async () =>
      (await reading.getByRole('button', { name: TITLE }).count()) === 0 &&
      (await sectionHeading(READING).getAttribute('aria-expanded')) === 'false',
  ),
)
// The fold is saved to Theorem a moment later; reload once it is there.
const storedFold = async () => {
  const response = await context.request.get(
    `${UI}/api/documents/v2/layouts/notes?schema=${SCHEMA}`,
    READ,
  )
  return response.ok()
    ? (await response.json()).layout?.sections.find((s) => s.name === READING)
        ?.collapsed
    : undefined
}
check(
  'Theorem saves the folding',
  await until(async () => (await storedFold()) === true),
)
await page.reload({ waitUntil: 'domcontentloaded', timeout: 120_000 })
await sectionHeading(READING).waitFor(READ)
check(
  'the section, its note and its folding are kept after a reload',
  (await sectionHeading(READING).getAttribute('aria-expanded')) === 'false',
)
// The arrangement is kept in Theorem, not in this browser: it is there with
// the page's own storage cleared, and in another browser signed in to the
// account.
const layout = await context.request.get(
  `${UI}/api/documents/v2/layouts/notes?schema=${SCHEMA}`,
  READ,
)
check(
  'Theorem holds the section in the account layout',
  layout.ok() &&
    (await layout.json()).layout?.sections.some((s) => s.name === READING),
  String(layout.status()),
)
await page.evaluate(() => window.localStorage.clear())
await page.reload({ waitUntil: 'domcontentloaded', timeout: 120_000 })
await sectionHeading(READING).waitFor(READ)
check(
  'with this browser storage cleared the section is still there, folded',
  (await sectionHeading(READING).getAttribute('aria-expanded')) === 'false',
)
const { cookies } = await context.storageState()
const elsewhere = await session.browser.newContext({
  viewport: { width: 1440, height: 900 },
  colorScheme: 'dark',
  storageState: { cookies, origins: [] },
})
const there = await elsewhere.newPage()
await there.goto(`${UI}/notes`, {
  waitUntil: 'domcontentloaded',
  timeout: 120_000,
})
const thereHeading = there
  .getByRole('navigation', { name: 'Notes' })
  .locator('[data-slot="notes-section"]')
  .getByRole('button', { name: READING, exact: true })
await thereHeading.waitFor(READ)
check(
  'another browser signed in to the account shows the same section, folded',
  (await thereHeading.getAttribute('aria-expanded')) === 'false',
)
await elsewhere.close()
await sectionHeading(READING).click()
await reading.getByRole('button', { name: TITLE }).waitFor(READ)
check('clicking it again opens it on the note', true)
await dragOnto(sectionHeading(READING), sectionHeading('Folders'))
check(
  'a section dragged by its heading moves to that place',
  await until(async () => (await sections())[0] === READING),
  JSON.stringify(await sections()),
)
await shot('sections')

// The keyboard moves what a pointer drags: Space picks up, the arrows step
// between places, Space drops, and a screen reader hears each step by name.
// Every dnd-kit context has its own live region (the rail's too); only the
// one being dragged in says anything.
const liveRegions = page.locator('[id^="DndLiveRegion"]')
const announced = async () => (await liveRegions.allTextContents()).join(' ')
const keyboardDrag = async (what, overText, key, steps = 12) => {
  await what.focus()
  await page.keyboard.press('Space')
  // dnd-kit defers installing its key listener beyond aria-pressed. Give
  // pickup the same interval as a step; a section gets just one arrow.
  await what.and(page.locator('[aria-pressed="true"]')).waitFor()
  await page.waitForTimeout(150)
  for (let step = 0; step < steps; step++) {
    await page.keyboard.press(key)
    await page.waitForTimeout(150)
    if ((await announced()).includes(overText)) break
  }
  const heard = await announced()
  await page.keyboard.press('Space')
  return heard
}
const heardSection = await keyboardDrag(
  sectionHeading(READING),
  'is over the Folders section',
  'ArrowDown',
  1,
)
check(
  'a section moved with the keyboard takes the next place',
  await until(async () => (await sections())[1] === READING),
  JSON.stringify({ sections: await sections(), heardSection }),
)
check(
  'and a screen reader hears it by name',
  heardSection.includes(`the ${READING} section is over the Folders section`),
  heardSection,
)
await menuOn(READING, 'Delete section')
check(
  'deleting a section puts its note back under Notes',
  await until(
    async () =>
      !(await sections()).includes(READING) &&
      (await notesNav
        .locator('section[data-section-id="notes"]')
        .getByRole('button', { name: TITLE })
        .count()) === 1,
  ),
  JSON.stringify(await sections()),
)
await sectionHeading('Folders').click()
check(
  'Folders opens again',
  await until(
    async () =>
      (await sectionHeading('Folders').getAttribute('aria-expanded')) ===
      'true',
  ),
)

// A drop adds a collection membership. Move to changes the primary filing
// instead, and must be tested separately from removing a membership.
const collections = async () => {
  const response = await context.request.get(
    `${UI}/api/documents/v2/collections?schema=${SCHEMA}`,
    READ,
  )
  return response.ok() ? (await response.json()).collections : []
}
const holding = async (name) =>
  (await collections()).find((collection) => collection.name === name)
    ?.documentIds ?? []
const FOLDER = `Field trips ${MARK}`
await createFromMenu('Folder')
await page.getByLabel('Folder name').fill(FOLDER)
await page.keyboard.press('Enter')
const folderRow = notesNav.getByRole('button', { name: FOLDER })
await folderRow.waitFor(READ)
check(
  'New → Folder makes a folder in Theorem',
  Boolean(
    await until(async () =>
      (await collections()).some((c) => c.name === FOLDER),
    ),
  ),
)
const noteRow = notesNav.getByRole('button', { name: TITLE })
await dragOnto(noteRow, folderRow)
const alerts = async () =>
  JSON.stringify(await page.getByRole('alert').allInnerTexts())
check(
  'a note dragged onto the folder moves into it',
  await until(async () => (await holding(FOLDER)).includes(documentId)),
  JSON.stringify({
    alerts: await alerts(),
    heldBy: (await collections())
      .filter((c) => c.documentIds?.includes(documentId))
      .map((c) => c.name),
  }),
)
await noteRow.waitFor({ state: 'detached', ...READ })
check('a closed folder hides its notes', true)
await folderRow.click()
await noteRow.waitFor(READ)
check('the folder opens on the note', true)
await page.waitForTimeout(600)
await shot('folder')
// The workspace puts filing and lifecycle actions in the note's tab menu.
const options = page.getByRole('button', {
  name: `${TITLE} options`,
  exact: true,
})
const noteAction = async (name) => {
  await options.click()
  await page.getByRole('menuitem', { name, exact: true }).click()
}
const closeSubmenu = async () => {
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.getByRole('menu').first().waitFor({ state: 'hidden' })
}
const removeMembership = async () => {
  await noteAction('In folders')
  const item = page.getByRole('menuitemcheckbox', { name: FOLDER })
  if (!(await item.isChecked())) throw new Error('Missing folder membership')
  await item.click()
  await closeSubmenu()
}
const moveTo = async (name) => {
  await noteAction('Move to')
  await page.getByRole('menuitemradio', { name, exact: true }).click()
  await closeSubmenu()
}
await removeMembership()
check(
  'In folders removes a dropped membership',
  await until(async () => !(await holding(FOLDER)).includes(documentId)),
)
await moveTo(FOLDER)
check(
  'Move to files the note in the folder',
  await until(async () => (await holding(FOLDER)).includes(documentId)),
)
await moveTo('No folder')
check(
  'Move to takes it back to the top level',
  await until(async () => !(await holding(FOLDER)).includes(documentId)),
)
await folderRow.click()
await noteRow.waitFor(READ)
check('and the list shows it loose again', true)
const heardNote = await keyboardDrag(
  noteRow,
  `is over the folder ${FOLDER}`,
  'ArrowUp',
)
check(
  'a note moved with the keyboard onto a folder goes into it',
  await until(async () => (await holding(FOLDER)).includes(documentId)),
  JSON.stringify({
    heardNote,
    alerts: await alerts(),
    heldBy: (await collections())
      .filter((c) => c.documentIds?.includes(documentId))
      .map((c) => c.name),
  }),
)
await removeMembership()
check(
  'In folders removes the keyboard drop membership',
  await until(async () => !(await holding(FOLDER)).includes(documentId)),
)
await noteRow.waitFor(READ)

// Folders nest. New folder inside makes one under the folder right-clicked, a
// folder dragged onto a section comes out to the top and dragged onto another
// folder goes in, Rename folder renames it, and deleting a folder moves what
// it held up into the folder around it.
const folderNamed = async (name) =>
  (await collections()).find((collection) => collection.name === name)
const INNER = `Herons ${MARK}`
const outerId = (await folderNamed(FOLDER))?.collectionId
await folderRow.click({ button: 'right' })
await page
  .getByRole('menuitem', { name: 'New folder inside', exact: true })
  .click()
await page.getByLabel('Folder name').fill(INNER)
await page.keyboard.press('Enter')
const innerRow = notesNav.getByRole('button', { name: INNER })
await innerRow.waitFor(READ)
check(
  'New folder inside makes a folder in Theorem inside the one right-clicked',
  await until(async () => (await folderNamed(INNER))?.parentId === outerId),
  JSON.stringify(await folderNamed(INNER)),
)
await dragOnto(innerRow, sectionHeading('Folders'))
check(
  'a folder dragged onto a section comes out to the top level',
  await until(async () => (await folderNamed(INNER))?.parentId === null),
)
await dragOnto(innerRow, folderRow)
check(
  'a folder dragged onto another folder goes inside it',
  await until(async () => (await folderNamed(INNER))?.parentId === outerId),
)
const RENAMED_FOLDER = `Egrets ${MARK}`
await innerRow.click({ button: 'right' })
await page.getByRole('menuitem', { name: 'Rename folder', exact: true }).click()
await page.getByLabel('Folder name').fill(RENAMED_FOLDER)
await page.keyboard.press('Enter')
const renamedRow = notesNav.getByRole('button', { name: RENAMED_FOLDER })
await renamedRow.waitFor(READ)
check(
  'Rename folder renames the collection in Theorem',
  await until(async () => Boolean(await folderNamed(RENAMED_FOLDER))),
)
await dragOnto(notesNav.getByRole('button', { name: TITLE }), renamedRow)
check(
  'a note dragged onto the inner folder moves into it',
  await until(async () =>
    ((await folderNamed(RENAMED_FOLDER))?.documentIds ?? []).includes(
      documentId,
    ),
  ),
)
await shot('nested-folders')
await renamedRow.click({ button: 'right' })
await page.getByRole('menuitem', { name: 'Delete folder', exact: true }).click()
check(
  'deleting the inner folder moves its note up into the folder around it',
  await until(
    async () =>
      !(await folderNamed(RENAMED_FOLDER)) &&
      (await holding(FOLDER)).includes(documentId),
  ),
)
await renamedRow.waitFor({ state: 'detached', ...READ })
check('and its row leaves the list', true)
// Deletion relocates an existing filing receipt to the parent. Its
// membership is protected; the correction must go through Move to.
await noteAction('In folders')
await page
  .getByRole('menuitemcheckbox', { name: `${FOLDER} (filed here)` })
  .waitFor()
await closeSubmenu()
await moveTo('No folder')
check(
  'Move to returns the relocated filing to the top level',
  await until(async () => !(await holding(FOLDER)).includes(documentId)),
)

// The Trash takes it and gives it back, with what was typed just before.
const LAST = ' It flew off at dusk.'
await editable.last().click()
await page.keyboard.press('End')
await page.keyboard.type(LAST)
await noteAction('Move to Trash')
await page.waitForURL((url) => url.pathname === '/notes', READ)
await notesNav
  .getByRole('button', { name: TITLE })
  .waitFor({ state: 'detached', ...READ })
check('a trashed note leaves the list', true)
const retired = await readDocument(documentId)
check(
  'Theorem reports it retired',
  retired.body?.summary?.retired === true,
  JSON.stringify(retired.body?.summary?.retired),
)
check(
  'what was typed just before Move to Trash is saved with it',
  Boolean(retired.body?.markdownProjection?.includes(LAST.trim())),
)
await page.getByRole('button', { name: 'Trash', exact: true }).click()
await trashNav.getByRole('button', { name: TITLE }).click(READ)
await page.getByText('In the Trash. Restore it to edit it.').waitFor(READ)
check('a trashed note opens read only', true)
await shot('trashed')
await noteAction('Restore')
await options.click()
await page.getByRole('menuitem', { name: 'Move to Trash' }).waitFor(READ)
await page.keyboard.press('Escape')
const restored = await readDocument(documentId)
check('Theorem reports it restored', restored.body?.summary?.retired === false)
check(
  'the restored note retains the final edit',
  Boolean(restored.body?.markdownProjection?.includes(LAST.trim())),
)
await page.getByRole('button', { name: 'Back to notes' }).click()
await notesNav.getByRole('button', { name: TITLE }).waitFor(READ)
check('a restored note is back in the list', true)
await shot('restored')

await finish(session)
