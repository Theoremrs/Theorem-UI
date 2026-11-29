// One App, published in a conversation and kept in Notes, against a real Theorem (OC-14).
//
// The agent makes an App in a conversation. Notes finds it through its class
// (Apps) and, once it is put in a collection from Info, through that
// collection; a page that links to it opens it from Related concepts. The App
// is revised twice, by asking again in the conversation and from its source in
// Notes: the conversation's earlier result keeps the revision it showed, and
// the newer one says the App changed since. Opening it again focuses the pane
// it is in. A second tab saving over an older read is refused, and a save the
// document service fails keeps the edit open with its text and saves when tried
// again. The App and the page stay; the collection membership is undone.
//
// Start the stack first; real model calls, a few minutes. COLLECTION names a
// collection the test account has (Systems shelf by default).
import { join } from 'node:path'
import { SHOTS, check, finish, log, open } from './lib.mjs'
import { turns } from './turns.mjs'

const SETTLE = 90_000
const STAMP = Date.now().toString(36).slice(-4)
const ASKED = `Specimen tally ${STAMP}`
const COLLECTION = process.env.COLLECTION ?? 'Systems shelf'
const DOCUMENTS = '**/api/documents/v2/documents/**'

/** Every App part the thread holds, in order: its artifact, document and the revision it showed. */
function appParts(thread) {
  const out = new Map()
  const walk = (value) => {
    if (!value || typeof value !== 'object') return
    if (Array.isArray(value)) return value.forEach(walk)
    const payload = value.payload
    if (typeof value.artifactId === 'string' && typeof payload?.documentId === 'string') {
      const part = {
        artifactId: value.artifactId,
        partId: value.partId ?? value.artifactId,
        documentId: payload.documentId,
        position: payload.revision?.position,
        title: payload.title,
      }
      out.set(`${part.partId}|${part.position}`, part)
    }
    for (const inner of Object.values(value)) walk(inner)
  }
  walk(thread.messages)
  return [...out.values()]
}

const session = await open('/')
const { context, page: chat } = session
const origin = new URL(chat.url()).origin
const thread = turns({ context, page: chat })
await chat.getByRole('textbox').first().waitFor({ timeout: SETTLE })
const partsNow = async () => appParts(await thread.json(`/threads/${encodeURIComponent(thread.threadId())}`))
/** Nudges each conversation needed: a turn that said what it would do and did not do it. */
const nudges = []
/** Asks, and once more with "Go ahead." when `done` is still false, as a person would. */
const ask = async (text, done) => {
  for (const said of [text, 'Go ahead.']) {
    await thread.send(said)
    const run = await thread.ended({ looks: 200 })
    log('thread', thread.threadId(), run?.outcome)
    const steps = run?.runId ? await thread.steps(run.runId) : []
    if (steps.length) log('the agent:\n  ' + steps.join('\n  '))
    if (await done()) return run
    log('it replied:', (await thread.lastReply().catch(() => '')).slice(0, 800))
    if (said === text) {
      nudges.push(text.slice(0, 60))
      log('nothing made yet; nudging once')
    }
  }
}

// 1. Published in a conversation.
log('asking for an App')
await ask(
  `Make me a small working app I can keep, called "${ASKED}": a tally with a plus button, a minus button and the count between them.`,
  async () => (await partsNow()).length > 0,
)
const app = (await partsNow()).at(-1)
check('the agent publishes an App document', !!app?.documentId, JSON.stringify(app))
if (!app) await finish(session)
const title = app.title ?? ASKED
log('App', app.documentId, title, 'revision', app.position)

// 2. Found through its class.
const notes = await context.newPage()
notes.setDefaultTimeout(30_000)
await notes.goto(`${origin}/notes`, { waitUntil: 'domcontentloaded' })
const objects = notes.getByRole('navigation', { name: 'Objects' })
await objects.waitFor({ timeout: SETTLE })
const library = (name, make) =>
  notes
    .getByRole('region', { name, exact: true })
    .filter({ has: notes.getByRole('button', { name: make, exact: true }) })
await objects.getByRole('button', { name: /^(\d+\s*)?Apps(\s*\d+)?$/ }).click()
const apps = library('Apps', 'New app')
await apps.getByLabel('Search apps').pressSequentially(title.slice(0, 24))
// By its document: the agent may save more than one App under the same title.
const appRow = apps
  .getByRole('list', { name: 'Objects' })
  .locator(`[data-object-ref="${app.documentId}"]`)
  .getByRole('button', { name: title, exact: true })
await appRow.waitFor({ timeout: SETTLE }).catch(() => {})
check('the Apps class lists it', await appRow.isVisible())
await appRow.click()
const toolbarOf = (page) => page.locator('[data-slot="app-toolbar"]').first()
await toolbarOf(notes).waitFor({ state: 'attached', timeout: SETTLE })
check(
  'it opens in Notes at the revision the conversation showed',
  (await toolbarOf(notes).getAttribute('data-revision')) === String(app.position),
  await toolbarOf(notes).getAttribute('data-revision'),
)
const appTabs = () => notes.getByRole('tab', { name: title, exact: true })

// 3. Kept in a collection, from Info.
const info = notes.getByRole('tab', { name: 'Info', exact: true })
if (!(await info.isVisible())) await notes.getByRole('button', { name: 'Show every tool' }).click()
await info.click()
const membership = notes.locator('label', { hasText: COLLECTION }).getByRole('checkbox')
await membership.waitFor({ timeout: SETTLE })
if (!(await membership.isChecked())) await membership.check()
await objects
  .getByRole('region', { name: 'Collections' })
  .getByRole('button', { name: new RegExp(`^${COLLECTION}`) })
  .click()
const shelfRow = notes
  .getByRole('region', { name: COLLECTION, exact: true })
  .locator(`[data-object-ref="${app.documentId}"]`)
  .getByRole('button', { name: title, exact: true })
await shelfRow.waitFor({ timeout: SETTLE }).catch(() => {})
check(`${COLLECTION} lists it`, await shelfRow.isVisible())

// 4. Opened from a page that links to it.
const noteId = await notes.evaluate(
  async ([title, id, stamp]) => {
    const { createNote } = await import('/src/lib/theorem/notes.ts')
    const note = await createNote(
      `# Tally notes ${stamp}\n\nCounts are kept in [${title}](/notes/${encodeURIComponent(id)}).\n`,
    )
    return note.documentId
  },
  [title, app.documentId, STAMP],
)
await notes.goto(`${origin}/notes/${encodeURIComponent(noteId)}`, { waitUntil: 'domcontentloaded' })
const related = notes.locator(`[aria-label="Related concepts"] [data-object-ref="${app.documentId}"]`)
await related.waitFor({ timeout: SETTLE }).catch(() => {})
check('the page names the App under Related concepts', await related.isVisible())
if (await related.isVisible()) await related.click()
await toolbarOf(notes).waitFor({ state: 'attached', timeout: SETTLE })
check('and opens it from there', (await appTabs().count()) === 1)
// Opening it again, from its class, focuses the pane it is in.
await objects.getByRole('button', { name: /^(\d+\s*)?Apps(\s*\d+)?$/ }).click()
await appRow.click()
check(
  'opening it again focuses the one pane it is in',
  (await appTabs().count()) === 1 && (await appTabs().getAttribute('aria-selected')) === 'true',
  `${await appTabs().count()} tabs`,
)

// 5. Revised in the conversation.
await chat.bringToFront()
log('asking for a revision')
await ask(
  `Please change the "${title}" app you just made so its count starts at 10 instead of zero.`,
  async () => (await partsNow()).some((p) => Number(p.position) > Number(app.position)),
)
const after = await partsNow()
const newest = after.at(-1)
const earlier = after.find((p) => p.partId === app.partId) ?? after[0]
check(
  'the conversation revises the same App document',
  newest?.documentId === app.documentId && Number(newest.position) > Number(app.position),
  JSON.stringify(after),
)
check(
  'the earlier result still names the revision it showed',
  String(earlier?.position) === String(app.position),
  JSON.stringify(earlier),
)
await chat.reload({ waitUntil: 'domcontentloaded' })
await chat.locator('[data-artifact-id]').first().waitFor({ timeout: SETTLE })
const shown = () =>
  chat.evaluate(() => ({
    revisions: [...document.querySelectorAll('[data-slot="app-revision"]')].map((e) =>
      e.getAttribute('data-revision'),
    ),
    toolbars: [...document.querySelectorAll('[data-slot="app-toolbar"]')].map((e) => [
      e.getAttribute('data-revision'),
      e.textContent,
    ]),
    artifacts: [...document.querySelectorAll('[data-artifact-id]')].map((e) =>
      e.getAttribute('data-slot'),
    ),
  }))
log('the conversation shows', JSON.stringify(await shown()))
check(
  'the earlier result shows its own revision, not the head',
  (await shown()).revisions.includes(String(app.position)),
)
await chat.screenshot({ path: join(SHOTS, 'app-artifact-conversation.png') })

// 6. Revised from its source in Notes.
await notes.bringToFront()
const atRevision = async (page, position) => {
  for (let look = 0; look < 30; look++) {
    if ((await toolbarOf(page).getAttribute('data-revision')) === String(position)) return true
    await page.waitForTimeout(1_000)
  }
  return false
}
/** The revision the toolbar moves to past `after`: positions are the store's, not a count. */
const newer = async (page, after) => {
  for (let look = 0; look < 30; look++) {
    const now = Number(await toolbarOf(page).getAttribute('data-revision'))
    if (now > Number(after)) return now
    await page.waitForTimeout(1_000)
  }
  return undefined
}
check('Notes follows the conversation to the new head', await atRevision(notes, newest.position))
const sourceOf = (page) => page.locator('[aria-label="App source"] .cm-content')
const editSource = async (page) => {
  await toolbarOf(page).hover()
  await toolbarOf(page).getByRole('button', { name: 'Edit source' }).click()
  await sourceOf(page).waitFor()
}
const append = async (page, text) => {
  await sourceOf(page).click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type(`\n${text}`)
}
const save = (page) => page.getByRole('button', { name: 'Save source' }).click()
await editSource(notes)
await append(notes, `<!-- kept in Notes ${STAMP} -->`)
await save(notes)
const fromNotes = await newer(notes, newest.position)
check('the source saves as a newer revision', fromNotes !== undefined, String(fromNotes))
await chat.bringToFront()
const changed = chat.getByText('Changed since this result')
await changed.first().waitFor({ timeout: 45_000 }).catch(() => {})
check('the conversation says its result changed since', await changed.first().isVisible())
check(
  'and its earlier result still shows its own revision',
  (await shown()).revisions.includes(String(app.position)),
)

// 7. Two tabs: the second saves over an older read.
const other = await context.newPage()
await other.goto(`${origin}/notes/${encodeURIComponent(app.documentId)}`, { waitUntil: 'domcontentloaded' })
await toolbarOf(other).waitFor({ state: 'attached', timeout: SETTLE })
check('a second tab opens the same head', await atRevision(other, fromNotes))
await editSource(other)
await notes.bringToFront()
await editSource(notes)
await append(notes, `<!-- first tab ${STAMP} -->`)
await save(notes)
const firstTab = await newer(notes, fromNotes)
check('the first tab saves', firstTab !== undefined, String(firstTab))
await other.bringToFront()
await append(other, `<!-- second tab ${STAMP} -->`)
await save(other)
const refused = other.getByText('This App changed since you started editing')
await refused.first().waitFor({ timeout: 15_000 }).catch(() => {})
check('the second tab is refused, and keeps its edit', await refused.first().isVisible() && (await sourceOf(other).innerText()).includes(`second tab ${STAMP}`))
await other.screenshot({ path: join(SHOTS, 'app-artifact-second-tab.png') })
await other.close()

// 8. A save the document service fails.
await notes.bringToFront()
await notes.route(DOCUMENTS, (route) =>
  route.request().method() === 'GET' ? route.fallback() : route.fulfill({ status: 503, body: '' }),
)
await editSource(notes)
await append(notes, `<!-- unsaved ${STAMP} -->`)
await save(notes)
const unavailable = notes.getByText('The document service is unavailable. Try again shortly.')
await unavailable.first().waitFor({ timeout: 15_000 }).catch(() => {})
check(
  'a failed save says so and keeps the edit open with its text',
  (await unavailable.first().isVisible()) && (await sourceOf(notes).innerText()).includes(`unsaved ${STAMP}`),
)
await notes.screenshot({ path: join(SHOTS, 'app-artifact-failed-save.png') })
await notes.unroute(DOCUMENTS)
await save(notes)
check('and saves when tried again', (await newer(notes, firstTab)) !== undefined)

// Leave the collection as it was.
await info.click()
if (await membership.isChecked()) await membership.uncheck()
log(nudges.length ? `nudged after: ${JSON.stringify(nudges)}` : 'no nudges needed')
await finish(session)
