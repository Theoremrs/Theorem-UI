// SOURCING: playwright-core (already the e2e driver). Probe for
// files-namespace F5 L3: opens /code signed in, twice, and records each
// directory-page read through the UI's Files proxy with the server's cache
// header. Its output is kept beside it.
import { writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { UI } from '../../../../../scripts/e2e/config.mjs'

const OUT = process.env.F5_OUT
const ROUTE = process.env.F5_ROUTE ?? '/code'
if (!OUT) throw new Error('F5_OUT is required')
const browser = await chromium.launch(
  process.env.E2E_CHROMIUM ? { executablePath: process.env.E2E_CHROMIUM } : { channel: 'chromium' },
)
const reads = []
try {
  const context = await browser.newContext({
    storageState: join(homedir(), '.theorem/e2e/browser-state.json'),
  })
  for (const visit of ['first open', 'second open']) {
    const page = await context.newPage()
    page.on('response', (response) => {
      const url = new URL(response.url())
      if (!url.pathname.startsWith('/api/files/v1/entries')) return
      reads.push({
        visit,
        parent: url.searchParams.get('parent'),
        status: response.status(),
        cache: response.headers()['x-theorem-files-cache'] ?? null,
      })
    })
    await page.goto(`${UI}${ROUTE}`)
    if (page.url().includes('/login')) throw new Error('the saved session is signed out')
    await page.waitForLoadState('networkidle', { timeout: 60_000 }).catch(() => {})
    await page.waitForTimeout(3000)
    await page.close()
  }
} finally {
  await browser.close()
}
for (const read of reads) console.log(JSON.stringify(read))
writeFileSync(OUT, `${JSON.stringify({ ui: UI, reads }, null, 2)}\n`)
