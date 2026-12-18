// Probe (files-namespace, Notes loader): opens /notes signed in, twice, and
// records every whole-tree Files read (GET /api/files/v1/entries with no
// parent) and every API request, after the sidebar has drawn note rows.
// Positive control: on the second visit it clicks the Calendar tool's tab,
// whose calendar reads the whole tree, and expects that read to show up.
// Usage: F5_OUT=<file> [E2E_CHROMIUM=<chrome>] node <this>
import { writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const UI = process.env.E2E_UI ?? 'http://localhost:3102'
const OUT = process.env.F5_OUT
if (!OUT) throw new Error('F5_OUT is required')
const browser = await chromium.launch(
  process.env.E2E_CHROMIUM
    ? { executablePath: process.env.E2E_CHROMIUM }
    : { channel: 'chromium' },
)
const visits = []
try {
  const context = await browser.newContext({
    storageState: join(homedir(), '.theorem/e2e/browser-state.json'),
    viewport: { width: 1440, height: 900 },
  })
  for (const name of ['first open', 'second open']) {
    const page = await context.newPage()
    const started = Date.now()
    const visit = { visit: name, treeReads: [], api: {}, rows: 0, tools: [] }
    page.on('request', (request) => {
      const url = new URL(request.url())
      if (!url.pathname.startsWith('/api/')) return
      const key = `${request.method()} ${url.pathname.replace(/\/doc[^/]*$/, '/:id')}`
      visit.api[key] = (visit.api[key] ?? 0) + 1
      if (
        url.pathname === '/api/files/v1/entries' &&
        url.searchParams.get('parent') === null
      )
        visit.treeReads.push({ phase: visit.phase ?? 'open', ms: Date.now() - started })
    })
    await page.goto(`${UI}/notes`)
    if (page.url().includes('/login')) throw new Error('the saved session is signed out')
    await page
      .waitForSelector('[data-notes-nav] [data-note-id]', { timeout: 90_000 })
      .catch(() => {})
    visit.rowsAtMs = Date.now() - started
    await page.waitForLoadState('networkidle', { timeout: 60_000 }).catch(() => {})
    await page.waitForTimeout(3000)
    visit.rows = await page.locator('[data-notes-nav] [data-note-id]').count()
    visit.tools = await page.locator('[data-tool-tab]').allTextContents()
    if (name === 'second open') {
      // Open a note so the tools group follows it, then show Calendar.
      if (visit.tools.length === 0) {
        await page.locator('[data-notes-nav] [data-note-id] button').first().click()
        await page.waitForTimeout(3000)
        visit.tools = await page.locator('[data-tool-tab]').allTextContents()
      }
      visit.phase = 'after clicking Calendar'
      const calendar = page.locator('[data-tool-tab]', { hasText: 'Calendar' })
      visit.calendarTab = (await calendar.count()) > 0
      if (visit.calendarTab) {
        await calendar.first().click()
        await page.waitForTimeout(4000)
      }
      await page.screenshot({ path: OUT.replace(/\.json$/, '.png') })
    }
    visit.url = page.url()
    visits.push(visit)
    await page.close()
  }
} finally {
  await browser.close()
}
for (const visit of visits) console.log(JSON.stringify(visit))
writeFileSync(OUT, `${JSON.stringify({ ui: UI, visits }, null, 2)}\n`)
