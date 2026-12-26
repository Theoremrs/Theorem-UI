// Trace (files-namespace): opens a note with a property and a link five times
// and records every API request the page makes, reads, writes and waits for
// events, then times six saves. Removes its notes. It reports, and checks
// nothing. Usage: OUT=<file> [E2E_CHROMIUM=<chrome>] node <this>
import { writeFileSync } from 'node:fs'
import { UI } from '../../../../scripts/e2e/config.mjs'
import {
  FILES,
  MARK,
  startSession,
} from '../../../../scripts/e2e/notes-port/kit.mjs'
const {
  api,
  browser,
  context,
  docs,
  files,
  note,
  page: first,
} = await startSession()
const made = [],
  out = { visits: [], saves: [] }
try {
  await first.close()
  const target = await note(
    `Trace target ${MARK}`,
    `---\nlevel-${MARK}: high\n---\n# Trace target ${MARK}\n`,
  )
  made.push(target.entryId)
  const title = `Trace hub ${MARK}`
  const { documentId: id } = await docs.create(
    `---\nlevel-${MARK}: 3\n---\n# ${title}\n\nSee [[${target.title}]].\n`,
  )
  made.push(`doc:${id}`)
  for (let n = 1; n <= 5; n += 1) {
    const page = await context.newPage(),
      t0 = Date.now(),
      rows = []
    page.on('request', (r) => {
      const u = new URL(r.url())
      if (!/^\/(api|graphql)/.test(u.pathname)) return
      const row = {
        at: Date.now() - t0,
        m: r.method(),
        p: u.pathname.replace('/api/files/v1', 'F'),
        q: u.search.slice(0, 80),
      }
      if (/graphql/.test(u.pathname)) row.q = (r.postData() ?? '').slice(0, 90)
      rows.push(row)
      r.response()
        .then(async (a) => {
          await a?.finished()
          row.end = Date.now() - t0
          row.s = a?.status()
          row.refresh = a?.headers()['x-theorem-files-refresh']
        })
        .catch(() => {})
    })
    await page.goto(`${UI}/notes/${encodeURIComponent(id)}`)
    await page
      .locator(`[aria-label="Properties"] input:visible`)
      .first()
      .waitFor({ timeout: 90_000 })
    const shown = Date.now() - t0
    await page
      .locator('[aria-label="Related concepts"] li:visible')
      .first()
      .waitFor({ timeout: 90_000 })
    out.visits.push({ n, shown, related: Date.now() - t0, rows })
    await page.waitForTimeout(5_000)
    await page
      .getByRole('button', { name: `Close ${title}`, exact: true })
      .click()
    await page.waitForTimeout(3_000)
    await page.close()
  }
  for (let n = 1; n <= 6; n += 1) {
    const { json: head } = await files.read(target.path)
    const t = performance.now()
    const r = await api('PUT', '/api/files/v1/content', {
      data: {
        schema: FILES,
        path: target.path,
        data: `${head.data}\nSaved ${n}\n`,
        encoding: 'utf8',
      },
      ifMatch: head.contentHash,
    })
    out.saves.push([r.status, Math.round(performance.now() - t)])
  }
} finally {
  const { json } = await files.entries()
  for (const e of json.entries)
    if (made.includes(e.entryId))
      console.log('removed', (await files.remove(e.path)).status)
  await browser.close()
}
for (const v of out.visits) {
  console.log(`-- open ${v.n}: shown ${v.shown}, related ${v.related}`)
  for (const r of v.rows)
    console.log(
      `${String(r.at).padStart(6)} ${String(r.end ?? '...').padStart(6)} ${r.s ?? ''} ${r.m} ${r.p} ${r.refresh ?? ''} ${r.q}`.slice(
        0,
        210,
      ),
    )
}
console.log('saves', JSON.stringify(out.saves))
writeFileSync(process.env.OUT, JSON.stringify(out))
