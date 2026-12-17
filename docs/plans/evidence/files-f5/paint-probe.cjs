// F5 L2 acceptance probe: what /code paints on a warm reopen before any data read returns.
// Phases: warm (fills the device cache), reopen (same browser profile, every data read held),
// control (a fresh profile with the same cookies and no device cache, every data read held).
// args: <theorem-ui dir> <storage state> <out dir> [delayMs]
const { createRequire } = require('module')
const fs = require('fs')
const path = require('path')
const req = createRequire(process.argv[2] + '/package.json')
const { chromium } = req('playwright-core')
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const URL_CODE = 'http://localhost:3102/code'
const out = process.argv[4]
const delay = Number(process.argv[5] ?? 8000)
fs.mkdirSync(out, { recursive: true })

const read = () => {
  const tabs = [...document.querySelectorAll('[role="tab"]')].map((t) => t.textContent.trim()).filter(Boolean)
  const mods = [...document.querySelectorAll('[data-code-module]')].map((el) => el.getAttribute('data-code-module'))
  const opening = document.body?.innerText.includes('Opening workspace') ?? false
  return { tabs, mods, opening, appMs: Math.round(performance.now()) }
}
const isRead = (r) => ['fetch', 'xhr', 'eventsource', 'websocket'].includes(r.resourceType())

async function heldReopen(context, label) {
  await context.route(/\/(api|v1|graphql)\//, async (route) => {
    if (!isRead(route.request())) return route.continue().catch(() => {})
    await new Promise((r) => setTimeout(r, delay))
    await route.continue().catch(() => {})
  })
  const page = await context.newPage()
  let firstRead
  page.on('response', (res) => {
    if (firstRead === undefined && isRead(res.request()) && /\/(api|v1|graphql)\//.test(new URL(res.url()).pathname))
      firstRead = { ms: Date.now() - t1, url: new URL(res.url()).pathname }
  })
  const t1 = Date.now()
  await page.goto(URL_CODE, { waitUntil: 'commit' })
  const samples = []
  let layoutAt, shot = false
  while (Date.now() - t1 < delay + 6000) {
    const s = await page.evaluate(read).catch((e) => ({ error: e.message }))
    const at = Date.now() - t1
    samples.push({ at, firstRead: firstRead ?? null, ...s })
    const hasLayout = s.tabs && ['Editor', 'Files', 'Terminal'].every((t) => s.tabs.some((x) => x.startsWith(t)))
    if (hasLayout && layoutAt === undefined) layoutAt = { at, appMs: s.appMs, beforeFirstRead: firstRead === undefined }
    if (!shot && (hasLayout || at > delay - 1500) && firstRead === undefined) {
      await page.screenshot({ path: path.join(out, `${label}-before-first-read.png`) })
      shot = true
    }
    await page.waitForTimeout(100)
  }
  await page.screenshot({ path: path.join(out, `${label}-end.png`) })
  const last = samples[samples.length - 1]
  console.log(JSON.stringify({ phase: label, firstRead, layoutAt: layoutAt ?? null, end: { tabs: last.tabs, mods: last.mods, opening: last.opening } }))
  await page.close()
  return { firstRead, layoutAt: layoutAt ?? null, samples }
}

;(async () => {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true })
  const viewport = { width: 1440, height: 900 }
  const warmContext = await browser.newContext({ storageState: process.argv[3], viewport })
  const warmPage = await warmContext.newPage()
  const t0 = Date.now()
  await warmPage.goto(URL_CODE, { waitUntil: 'domcontentloaded' })
  await warmPage.waitForSelector('[data-code-module]', { timeout: 120000 })
  await warmPage.waitForTimeout(15000)
  const warm = await warmPage.evaluate(read)
  const stored = await warmPage.evaluate(async () => {
    const dbs = await indexedDB.databases()
    return { dbs: dbs.map((d) => d.name), account: localStorage.getItem('theorem-ui:device-account') }
  })
  console.log(JSON.stringify({ phase: 'warm', ms: Date.now() - t0, ...warm, stored }))
  await warmPage.close()
  const reopen = await heldReopen(warmContext, 'reopen')

  const coldContext = await browser.newContext({ storageState: process.argv[3], viewport })
  const control = await heldReopen(coldContext, 'control')
  fs.writeFileSync(path.join(out, 'samples.json'), JSON.stringify({ delay, warm, stored, reopen, control }, null, 1))
  await browser.close()
})().catch((e) => { console.error(e); process.exit(1) })
