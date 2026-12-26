// Probe (files-namespace, the property catalog from records): writes three
// linked notes in the e2e workspace that share a property, opens the middle
// one twice, and records every Files read the page makes but its wait for
// events, with how long each took. The open note has properties, so it asks
// the vault once what type each one reads as (GET /properties/catalog), and
// the Files reads behind it in the vault's one-request-at-a-time turn wait for
// that answer. The probe measures when its links, its related notes and the
// catalog's type arrive.
//
// The shared property reads as a number in the open note and as text in the
// other two, so the vault reads it as text: its box turns from a number box to
// a text box once the catalog is applied, which no guess from the open note's
// own value gives.
//
// The arrangement is saved with the account, and a tool in front reads what it
// shows (Properties reads the catalog too), so the probe first opens the note
// once to put Info in front. It also times the server's own answers, one request at a time: the
// catalog and one note's links, against the whole listing, and a save.
// Usage: OUT=<file> [SERVER=<commit> APP=<commit>] [E2E_CHROMIUM=<chrome>] node <this>
import { writeFileSync } from 'node:fs'
import { UI } from '../../../../scripts/e2e/config.mjs'
import { check } from '../../../../scripts/e2e/lib.mjs'
import {
  FILES,
  MARK,
  startSession,
} from '../../../../scripts/e2e/notes-port/kit.mjs'

const { OUT, SERVER, APP } = process.env
if (!OUT) throw new Error('OUT is required')
const {
  api,
  browser,
  context,
  docs,
  files,
  note,
  page: first,
  problems,
} = await startSession()

const ask = async (path, query = {}) => {
  const started = performance.now()
  const answer = await api('GET', `/api/files/v1${path}`, {
    query: { schema: FILES, ...query },
  })
  const ms = Math.round(performance.now() - started)
  if (!answer.ok) throw new Error(`${path}: ${answer.status} ${answer.text}`)
  return { ms, bytes: answer.text.length, json: answer.json }
}

const result = { ui: UI, server: SERVER, app: APP }
/** What this run made, by entry id: removed however it ends. */
const made = []
/** Brings a tool's tab forward and lets the arrangement be saved. */
const bringForward = async (page, tool) => {
  const tab = page
    .locator('[data-tool-tab]', { hasText: new RegExp(`^${tool}$`) })
    .first()
  try {
    await tab.click({ timeout: 120_000 })
  } catch (error) {
    // What the page showed instead, beside the result.
    await page.screenshot({ path: OUT.replace(/\.json$/, `-no-${tool}.png`) })
    throw error
  }
  await page.waitForTimeout(3_000)
}
const shared = `level-${MARK}`
try {
  const hubTitle = `Properties hub ${MARK}`
  const target = await note(
    `Properties target ${MARK}`,
    `---\n${shared}: high\n---\n# Properties target ${MARK}\n`,
  )
  made.push(target.entryId)
  const { documentId: id } = await docs.create(
    `---\n${shared}: 3\nstatus: draft\n---\n# ${hubTitle}\n\nSee [[${target.title}]].\n`,
  )
  made.push(`doc:${id}`)
  const source = await note(
    `Properties source ${MARK}`,
    `---\n${shared}: low\n---\n# Properties source ${MARK}\n\nFrom [[${hubTitle}]].\n`,
  )
  made.push(source.entryId)
  const entries = (await ask('/entries')).json.entries
  const path = entries.find((e) => e.entryId === `doc:${id}`)?.path
  if (!path) throw new Error('the note with properties is not in the vault')
  result.note = path
  result.vault = { entries: entries.length }
  const catalog = (await ask('/properties/catalog')).json.properties
  const level = catalog.find((p) => p.name === shared)
  result.vault.properties = catalog.length
  result.vault.shared = level
  check(
    'the vault reads the shared property as text, in three notes',
    level?.type === 'text' && level?.count === 3,
    JSON.stringify(level),
  )
  // Tools show beside an open note: open it once to put Info in front, and
  // close it again, before anything is measured.
  await first.goto(`${UI}/notes/${encodeURIComponent(id)}`)
  await bringForward(first, 'Info')
  await first
    .getByRole('button', { name: `Close ${hubTitle}`, exact: true })
    .click()
  await first.waitForTimeout(3_000)
  await first.close()

  result.visits = []
  for (const name of ['first open', 'second open']) {
    const page = await context.newPage()
    const visit = { visit: name, files: [] }
    const started = Date.now()
    page.on('request', (request) => {
      const url = new URL(request.url())
      const read = /^\/api\/files\/v1\/(.+)$/.exec(url.pathname)?.[1]
      if (!read || read === 'events' || request.method() !== 'GET') return
      const row = { read, atMs: Date.now() - started }
      visit.files.push(row)
      request
        .response()
        .then(async (response) => {
          await response?.finished()
          row.status = response?.status()
          row.tookMs = Date.now() - started - row.atMs
        })
        .catch(() => {})
    })
    await page.goto(`${UI}/notes/${encodeURIComponent(id)}`)
    const box = page.locator(
      `[aria-label="Properties"] input[aria-label="${shared}"]:visible`,
    )
    await box.first().waitFor({ timeout: 90_000 })
    visit.propertyShownAtMs = Date.now() - started
    visit.firstBoxType = await box.first().getAttribute('type')
    await page
      .locator(
        `[aria-label="Properties"] input[aria-label="${shared}"][type="text"]:visible`,
      )
      .first()
      .waitFor({ timeout: 90_000 })
    visit.catalogAppliedAtMs = Date.now() - started
    const related = page.locator('[aria-label="Related concepts"] li:visible')
    await related.first().waitFor({ timeout: 90_000 })
    visit.relatedAtMs = Date.now() - started
    await page
      .locator(
        `a[data-note-link="${target.title}"][data-resolved="true"]:visible`,
      )
      .first()
      .waitFor({ timeout: 90_000 })
    visit.linkResolvedAtMs = Date.now() - started
    await page.waitForTimeout(15_000)
    visit.related = await related.allInnerTexts()
    if (name === 'second open')
      await page.screenshot({ path: OUT.replace(/\.json$/, '.png') })
    await page
      .getByRole('button', { name: `Close ${hubTitle}`, exact: true })
      .click()
    await page.waitForTimeout(3_000)
    const of = (read) => visit.files.filter((f) => f.read === read)
    visit.opened = {
      catalogs: of('properties/catalog').length,
      catalogTookMs: of('properties/catalog').map((f) => f.tookMs),
      wholeListings: of('entries').length,
      linksTookMs: of('links').map((f) => f.tookMs),
      backlinksTookMs: of('backlinks').map((f) => f.tookMs),
      resolveTookMs: of('resolve').map((f) => f.tookMs),
    }
    check(
      `${name}: the note asks for the catalog once and lists no vault`,
      visit.opened.catalogs === 1 && visit.opened.wholeListings === 0,
      JSON.stringify(visit.opened),
    )
    check(
      `${name}: the shared property takes the vault's type, with its related notes`,
      visit.related.length === 2,
      JSON.stringify({
        firstBoxType: visit.firstBoxType,
        related: visit.related,
      }),
    )
    result.visits.push(visit)
    await page.close()
  }

  // One at a time, three rounds, so no request waits on another of its own.
  const asks = {
    'property catalog': ['/properties/catalog'],
    'links by id': ['/links', { documentId: id }],
    'whole listing': ['/entries'],
  }
  result.answers = {}
  for (let round = 0; round < 3; round += 1)
    for (const [name, request] of Object.entries(asks)) {
      const { ms, bytes } = await ask(...request)
      const row = (result.answers[name] ??= { bytes, ms: [] })
      row.ms.push(ms)
    }
  // A save as the editor sends one: the text, against the hash it was read at.
  result.answers['save one note'] = { ms: [] }
  for (let round = 1; round <= 3; round += 1) {
    const { json: head } = await files.read(target.path)
    const started = performance.now()
    const saved = await api('PUT', '/api/files/v1/content', {
      data: {
        schema: FILES,
        path: target.path,
        data: `${head.data}\nSaved ${round}\n`,
        encoding: 'utf8',
      },
      ifMatch: head.contentHash,
    })
    const ms = Math.round(performance.now() - started)
    if (!saved.ok) throw new Error(`save: ${saved.status} ${saved.text}`)
    result.answers['save one note'].ms.push(ms)
  }
  for (const [name, row] of Object.entries(result.answers))
    console.log(name, JSON.stringify(row))
  result.problems = problems
} finally {
  // The vault is left as it was found.
  const entries = (await ask('/entries')).json.entries
  for (const entry of entries)
    if (made.includes(entry.entryId)) {
      const removed = await files.remove(entry.path)
      check(`removed ${entry.path}`, removed.ok, removed.text.slice(0, 200))
    }
  await browser.close()
}
writeFileSync(OUT, `${JSON.stringify(result, null, 2)}\n`)
