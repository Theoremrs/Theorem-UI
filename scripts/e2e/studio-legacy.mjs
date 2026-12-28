// SOURCING: scripts/e2e/media-lib.mjs and studio-lib.mjs over a stack with two UIs on one
// engine: UI_BUILT is this branch, UI_BESIDE a build of the revision it left from.
//
// S01: with Studio off, a Program, a canvas and a Page nobody made with Studio read, act
// and keep their history as they did before it, and nothing of the editor is fetched.
//
//   UI_ORIGIN=http://127.0.0.1:3391 BESIDE_ORIGIN=http://127.0.0.1:3392 node scripts/e2e/studio-legacy.mjs
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DESKTOP, SHOTS, check, finish, open, shot } from './media-lib.mjs'
import { ORIGIN, saveCanvas, saveQuickProgram, session } from './studio-lib.mjs'

const SIDES = { before: process.env.BESIDE_ORIGIN, now: ORIGIN }
if (!SIDES.before) throw new Error('BESIDE_ORIGIN names the UI to compare with')
const at = await session()
const STAMP = Date.now().toString(36)
async function savePage(title) {
  const path = `Pages/${title}.page.json`
  const text = (id, words) => ({ type: 'theorem.text', props: { id, text: words } })
  const { status, value } = await at.post('/api/pages/v1/save', {
    path,
    page: { schema: 'theorem.page/1', title, pinned: false, layout: { root: { props: {} }, content: [text('one', 'First words'), text('two', 'Second words')] } },
  })
  if (status >= 400) throw new Error(`page save: ${status} ${JSON.stringify(value).slice(0, 300)}`)
  return { path, revision: value.revision }
}
/** What differs only because it was made or read at another time. */
const plain = (text) =>
  text
    .replace(/(program-(run|receipt|draft|node)|chatreq|patch|sha256)[-:_][\w:-]+/g, '<id>')
    .replace(/\b(just now|now|\d+ ?(s|sec|m|min|h|second|minute|hour)s?( ago)?)\b/gi, '<time>')
    .replace(/\b\d+(\.\d+)? ?ms\b/g, '<time>')

const pages = {}
const calls = { before: [], now: [] }
for (const [side, origin] of Object.entries(SIDES)) {
  const page = (pages[side] = await open(DESKTOP))
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.origin === origin) calls[side].push({ method: request.method(), path: plain(decodeURIComponent(url.pathname)), asset: /\.(js|css|wasm|ttf|woff2?|json)$/.test(url.pathname) })
  })
}
const both = (step) => Promise.all(Object.keys(SIDES).map((side) => step(pages[side], SIDES[side], side)))
const report = {}
/** The same thing on both, as a reader of the page's structure has it, and where its parts stand. */
async function same(what, where = 'body') {
  await Promise.all(Object.values(pages).map((page) => page.waitForTimeout(1200)))
  const [before, now] = await both(async (page) => ({
    read: plain(await page.locator(where).ariaSnapshot()).split('\n'),
    stand: await page.locator(where).evaluate((root) =>
      [...root.querySelectorAll('button, a, input, textarea, h1, h2, h3, [role=tab], .react-flow__node')]
        .filter((one) => one.checkVisibility())
        .map((one) => {
          const { x, y, width, height } = one.getBoundingClientRect()
          return `${one.tagName} ${(one.getAttribute('aria-label') ?? one.textContent ?? '').slice(0, 40)} ${[x, y, width, height].map(Math.round).join(' ')}`
        }),
    ),
  }))
  const differ = (a, b) => [...a.filter((one) => !b.includes(one)).map((one) => `- ${one.trim()}`), ...b.filter((one) => !a.includes(one)).map((one) => `+ ${one.trim()}`)]
  const [read, stand] = [differ(before.read, now.read), differ(before.stand, now.stand)]
  report[what] = { lines: now.read.length, parts: now.stand.length, read, stand }
  check(`S01 ${what}: read the same`, now.read.length > 8 && read.length === 0, `${now.read.length} lines ${read.slice(0, 6).join(' | ').slice(0, 500)}`)
  check(`S01 ${what}: laid out the same`, now.stand.length > 4 && stand.length === 0, `${now.stand.length} parts ${stand.slice(0, 6).join(' | ').slice(0, 500)}`)
}

// The same three, only opened. Then a copy each to change, so neither sees the other's.
const program = await saveQuickProgram(at, `Legacy ${STAMP}`)
const canvas = await saveCanvas(at, `Lighthouse ${STAMP}`)
const desk = await savePage(`Desk ${STAMP}`)

await both((page, origin) => page.goto(`${origin}/spaces?mediaGraph=${encodeURIComponent(program.nodeId)}`))
await both((page) => page.locator('.react-flow__node').first().waitFor())
// Its first page in a new browser, each reads the sidebar's part in its own time.
await both((page) => page.getByRole('heading', { name: 'All canvases' }).waitFor())
await same('a saved graph')
await both((page) => page.locator('.react-flow__node').first().click({ position: { x: 90, y: 20 } }))
await same('its inspector')
await shot(pages.now, 'legacy-graph')

await both((page, origin) => page.goto(`${origin}/spaces?patch=${encodeURIComponent(canvas)}`))
await both((page) => page.locator('[data-slot=patch-node][data-node-id=line]').waitFor())
await same('a canvas')
await shot(pages.now, 'legacy-canvas')

await both((page, origin) => page.goto(`${origin}/pages`))
await both((page) => page.getByText(`Desk ${STAMP}`).first().click())
await both((page) => page.getByText('Second words').waitFor())
await same('a page')
await shot(pages.now, 'legacy-page')

report.calls = Object.fromEntries(Object.entries(calls).map(([side, all]) => [side, Object.entries(Object.groupBy(all.filter(({ asset }) => !asset), ({ method, path }) => `${method} ${path}`)).map(([what, each]) => `${each.length} ${what}`).toSorted()]))
const kinds = (side) => new Set(calls[side].filter(({ asset }) => !asset).map(({ method, path }) => `${method} ${path}`))
const more = [...kinds('now')].filter((one) => !kinds('before').has(one))
check('S01 Theorem is asked for nothing it was not asked for before', more.length === 0, more.join(' | '))
const editor = calls.now.filter(({ path }) => /op_host_web|op-studio|editor\.wasm|iconify/.test(path))
check('S01 and nothing of the editor is fetched', editor.length === 0, editor.map(({ path }) => path).join(' '))

const own = Object.fromEntries(
  await Promise.all(Object.keys(SIDES).map(async (side) => [side, { program: await saveQuickProgram(at, `Own ${side} ${STAMP}`), canvas: await saveCanvas(at, `Own ${side} ${STAMP}`), page: await savePage(`Own ${side} ${STAMP}`) }])),
)
const outcome = await both(async (page, origin, side) => {
  const mine = own[side]
  const done = {}
  // A graph run: what the engine is asked to run, and what the program is afterwards.
  await page.goto(`${origin}/spaces?mediaGraph=${encodeURIComponent(mine.program.nodeId)}`)
  await page.locator('.react-flow__node').first().waitFor()
  await page.getByRole('tab', { name: 'Run', exact: true }).click()
  const asked = page.waitForRequest((one) => one.method() === 'POST' && one.url().endsWith('/program-runs'))
  await page.getByRole('button', { name: 'Run program' }).click()
  const { program: _, node_id: __, options, ...rest } = (await asked).postDataJSON()
  done.asked = { ...rest, options: Object.keys(options ?? {}).toSorted() }
  await page.getByRole('button', { name: 'Run program' }).waitFor({ timeout: 60_000 })
  done.program = (await at.tool('programmable_graph', { action: 'load', node_id: mine.program.nodeId })).content_id === mine.program.contentId
  // A canvas: a node's words changed, run, and taken back a step.
  await page.goto(`${origin}/spaces?patch=${encodeURIComponent(mine.canvas)}`)
  const line = page.locator('[data-slot=patch-node][data-node-id=line]')
  await line.waitFor()
  done.canvas = plain(await line.innerText()).replace(/\s+/g, ' ')
  // A page: changed by its owner's route, then the version before restored by hand.
  const changed = await at.post('/api/pages/v1/patch', { path: mine.page.path, expectedRevision: mine.page.revision, ops: [{ op: 'remove', componentId: 'two' }] })
  done.changed = changed.status
  await page.goto(`${origin}/pages`)
  await page.getByText(`Own ${side} ${STAMP}`).first().click()
  await page.getByText('First words').waitFor()
  done.shown = [await page.getByText('First words').count(), await page.getByText('Second words').count()]
  await page.getByRole('button', { name: 'History', exact: true }).click()
  await page.getByRole('list', { name: 'Versions' }).getByRole('listitem').nth(1).getByRole('button').first().click()
  await page.getByRole('button', { name: 'Restore this version' }).click()
  await page.getByText('Second words').first().waitFor()
  const now = await (await at.send(`/api/pages/v1/page?path=${encodeURIComponent(mine.page.path)}`)).json()
  const history = await (await at.send(`/api/pages/v1/history?path=${encodeURIComponent(mine.page.path)}`)).json()
  done.restored = { content: now.page.layout.content, versions: history.revisions.length }
  return done
})
report.outcome = outcome
check('S01 used the same way, all three do the same and end the same', JSON.stringify(outcome[0]) === JSON.stringify(outcome[1]) && outcome[1].program && outcome[1].restored.versions === 3, JSON.stringify(outcome[1]).slice(0, 500))
if (JSON.stringify(outcome[0]) !== JSON.stringify(outcome[1])) console.log(`  before: ${JSON.stringify(outcome[0])}`)
writeFileSync(join(SHOTS, 'legacy.json'), JSON.stringify(report, null, 2))
await finish()
