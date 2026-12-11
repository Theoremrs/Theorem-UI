// Capture the landing publication preview story at each beat (review tool).
//   node scripts/e2e/landing-preview-shots.mjs [baseUrl] [outDir]
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const base = process.argv[2] ?? 'http://localhost:3120'
const out = process.argv[3] ?? '/tmp/landing-shots'
const width = Number(process.env.SHOT_WIDTH ?? 1440)
const height = Number(process.env.SHOT_HEIGHT ?? 900)
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({
  channel: 'chromium',
  args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan'],
})
const page = await browser.newPage({ viewport: { width, height } })
const errors = []
page.on('pageerror', (error) => errors.push(String(error).slice(0, 300)))
page.on('console', (message) => {
  if (message.type() === 'error')
    errors.push(`console: ${message.text().slice(0, 300)}`)
})
await page.goto(`${base}/story/landing-publication`, {
  waitUntil: 'domcontentloaded',
  timeout: 180_000,
})
const handle = await page.waitForSelector(
  'section[aria-label$="interactive version"] iframe',
  { timeout: 180_000 },
)
const frame = await handle.contentFrame()
await frame.waitForSelector('#world', { timeout: 180_000 })
await page.waitForTimeout(Number(process.env.SHOT_SETTLE ?? 1200))
await page.screenshot({ path: join(out, '00-early.png') })
await page.waitForTimeout(4500)
const beats = (
  process.env.SHOT_BEATS ??
  'arrival,reveal,work,expand,follow,make,inspect,ending'
).split(',')
for (const [index, beat] of beats.entries()) {
  await frame.evaluate(
    (id) =>
      document.querySelector(`#chapters button[data-beat="${id}"]`)?.click(),
    beat,
  )
  await page.waitForTimeout(beat === 'arrival' ? 600 : 1600)
  if (beat === 'inspect') await page.mouse.move(width * 0.62, height * 0.25)
  if (beat === 'reveal' || beat === 'ending') {
    await frame.evaluate(() => scrollBy(0, innerHeight * 0.5))
    await page.waitForTimeout(800)
  }
  await page.screenshot({
    path: join(out, `${String(index + 1).padStart(2, '0')}-${beat}.png`),
  })
}
const status = await frame.evaluate(() => ({
  stage: document.querySelector('#stage-name')?.textContent,
  backend: document.querySelector('#stage-backend')?.textContent,
  step: document.querySelector('#stage-step')?.textContent,
  objective: document.querySelector('#stage-objective')?.textContent,
  code: document.querySelectorAll('#code-lines li').length,
}))
console.log(JSON.stringify({ status, errors }, null, 2))
await browser.close()
