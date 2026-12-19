// Probe (files-namespace, links by document id): writes three linked notes in
// the e2e workspace, opens the middle one twice, and records every Files read
// the page makes but its wait for events, with the note it asks about and how
// long it took. Opening it must list no vault and read no link graph or
// property catalog (Theorem answers each by reading every note), and it must
// ask where its own link leads once, by its document id. Positive control: on
// the second visit it clicks the Graph tool, which draws links among
// neighbours and so reads the listing and the link graph.
//
// The middle note is made as the app's New note makes one, so it opens in the
// Markdown editor, which asks where each link on screen leads and whose count
// beside a linked block reads the note's backlinks too. Notes left open in
// other tabs of the saved session read their own links as well, and stay in
// the page hidden, so every locator here takes only what is visible. The
// arrangement is saved with the account, and a tool in front reads what it
// shows (Properties reads the catalog), so the probe first puts Info in front.
//
// It also times the server's own answers, one request at a time: a note's
// links by path and by document id, against the whole listing and link graph
// they replace. Those requests are the probe's own and not counted as the
// page's.
// Usage: OUT=<file> [SERVER=<commit> APP=<commit>] [E2E_CHROMIUM=<chrome>] node <this>
// NO_FROM_ID=1 skips timing `fromDocumentId`, for a server without it.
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
/** What this run made, by document id: removed however it ends. */
const made = []
/** Brings a tool's tab forward and lets the arrangement be saved. */
const bringForward = async (page, tool) => {
  await page
    .locator('[data-tool-tab]', { hasText: new RegExp(`^${tool}$`) })
    .first()
    .click()
  await page.waitForTimeout(3_000)
}
try {
  await bringForward(first, 'Info')
  await first.close()
  // A note with a link out and, from another note, a link in at one of its
  // blocks.
  const hubTitle = `Links hub ${MARK}`
  const target = await note(`Links target ${MARK}`)
  made.push(target.entryId)
  const { documentId: id } = await docs.create(
    `# ${hubTitle}\n\nSee [[${target.title}]].\n\nA counted block ^counted\n`,
  )
  made.push(`doc:${id}`)
  const source = await note(
    `Links source ${MARK}`,
    `# Links source ${MARK}\n\nFrom [[${hubTitle}#^counted]].\n`,
  )
  made.push(source.entryId)
  const entries = (await ask('/entries')).json.entries
  const path = entries.find((e) => e.entryId === `doc:${id}`)?.path
  if (!path) throw new Error('the linked note is not in the vault')
  result.note = path
  result.vault = {
    entries: entries.length,
    links: (await ask('/graph')).json.links.length,
  }
  const pathOf = new Map(entries.map((e) => [e.entryId, e.path]))

  result.visits = []
  for (const name of ['first open', 'second open']) {
    const page = await context.newPage()
    const visit = { visit: name, phase: 'open', files: [] }
    const started = Date.now()
    page.on('request', (request) => {
      const url = new URL(request.url())
      const read = /^\/api\/files\/v1\/(.+)$/.exec(url.pathname)?.[1]
      if (!read || read === 'events' || request.method() !== 'GET') return
      const asked =
        url.searchParams.get('documentId') ??
        url.searchParams.get('fromDocumentId')
      const row = {
        phase: visit.phase,
        read,
        of: asked
          ? (pathOf.get(`doc:${asked}`) ?? asked)
          : (url.searchParams.get('path') ??
            url.searchParams.get('parent') ??
            url.searchParams.get('from') ??
            'the whole vault'),
        byId: asked !== null,
        target: url.searchParams.get('target') ?? undefined,
        atMs: Date.now() - started,
      }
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
    const related = page.locator('[aria-label="Related concepts"] li:visible')
    await related.first().waitFor({ timeout: 90_000 })
    visit.relatedAtMs = Date.now() - started
    const count = page.locator('[data-block-refs="counted"]:visible')
    await count.first().waitFor({ timeout: 90_000 })
    visit.blockCountAtMs = Date.now() - started
    await page
      .locator(
        `a[data-note-link="${target.title}"][data-resolved="true"]:visible`,
      )
      .first()
      .waitFor({ timeout: 90_000 })
    visit.linkResolvedAtMs = Date.now() - started
    visit.blockCount = await count.first().getAttribute('aria-label')
    await page.waitForTimeout(15_000)
    visit.related = await related.allInnerTexts()
    if (name === 'second open') {
      await page.screenshot({ path: OUT.replace(/\.json$/, '.png') })
      visit.phase = 'after clicking Graph'
      await bringForward(page, 'Graph')
      await page.waitForTimeout(5_000)
      visit.phase = 'leaving'
      await bringForward(page, 'Info')
      await page
        .getByRole('button', { name: `Close ${hubTitle}`, exact: true })
        .click()
      await page.waitForTimeout(3_000)
    }
    const during = (phase, read, of) =>
      visit.files.filter(
        (f) => f.phase === phase && f.read === read && f.of === of,
      ).length
    visit.opened = {
      wholeListings: during('open', 'entries', 'the whole vault'),
      wholeGraphs: during('open', 'graph', 'the whole vault'),
      propertyCatalogs: during('open', 'properties/catalog', 'the whole vault'),
      itsLinks: during('open', 'links', path),
      itsBacklinks: during('open', 'backlinks', path),
      itsLinkResolved: during('open', 'resolve', path),
    }
    check(
      `${name}: related notes shown, with no read of every note`,
      visit.related.length === 2 &&
        !visit.opened.wholeListings &&
        !visit.opened.wholeGraphs &&
        !visit.opened.propertyCatalogs,
      JSON.stringify(visit.opened),
    )
    const resolved = visit.files.filter((f) => f.read === 'resolve')
    check(
      `${name}: its link is asked about once, and every link by document id`,
      visit.opened.itsLinkResolved === 1 && resolved.every((f) => f.byId),
      JSON.stringify(resolved),
    )
    check(
      `${name}: the linked block says one note links to it`,
      visit.blockCount === '1 note links here',
      visit.blockCount,
    )
    if (name === 'second open') {
      const after = 'after clicking Graph'
      visit.control = {
        wholeListings: during(after, 'entries', 'the whole vault'),
        wholeGraphs: during(after, 'graph', 'the whole vault'),
      }
      check(
        'control: the Graph tool reads the link graph once clicked',
        visit.control.wholeGraphs > 0,
        JSON.stringify(visit.control),
      )
    }
    result.visits.push(visit)
    await page.close()
  }

  // One at a time, three rounds, so no request waits on another of its own.
  const asks = {
    'links by id': ['/links', { documentId: id }],
    'links by path': ['/links', { path }],
    'backlinks by id': ['/backlinks', { documentId: id }],
    'backlinks by path': ['/backlinks', { path }],
    'a link by path': ['/resolve', { target: target.title, from: path }],
    ...(process.env.NO_FROM_ID
      ? {}
      : {
          'a link by id': [
            '/resolve',
            { target: target.title, fromDocumentId: id },
          ],
        }),
    'property catalog': ['/properties/catalog'],
    'whole listing': ['/entries'],
    'whole link graph': ['/graph'],
  }
  result.answers = {}
  for (let round = 0; round < 3; round += 1)
    for (const [name, request] of Object.entries(asks)) {
      const { ms, bytes, json } = await ask(...request)
      const row = (result.answers[name] ??= { bytes, ms: [] })
      if (json.links && name.includes('links by')) row.links = json.links.length
      row.ms.push(ms)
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
