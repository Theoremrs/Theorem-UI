import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { chromium } from 'playwright-core'

const BASE_URL = process.env.SCENERY_BASE_URL ?? 'http://127.0.0.1:3481'
const OUT_DIR = process.env.SCENERY_OUT_DIR ?? resolve(process.cwd(), 'docs/plans/evidence/immersive-1.1/after')
const ARTIFACT_COPY_DIR = process.env.SCENERY_ARTIFACT_DIR ?? ''

await mkdir(OUT_DIR, { recursive: true })
if (ARTIFACT_COPY_DIR) await mkdir(ARTIFACT_COPY_DIR, { recursive: true })

async function launchBrowser() {
  if (process.env.E2E_CHROMIUM) {
    return chromium.launch({ headless: true, executablePath: process.env.E2E_CHROMIUM })
  }
  for (const channel of ['chromium', 'chrome']) {
    try {
      return await chromium.launch({ headless: true, channel })
    } catch {
      // try next installed channel
    }
  }
  return chromium.launch({ headless: true })
}
const browser = await launchBrowser()
const results = []

async function captureStory({ name, path, width, height, dark = false, interact }) {
  const context = await browser.newContext({
    viewport: { width, height },
    colorScheme: dark ? 'dark' : 'light',
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`)
  })

  const url = `${BASE_URL}${path}`
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await page.waitForSelector('[data-story-ready]', { state: 'attached', timeout: 45_000 })
  // Wait for Scenery Display DOM element to mount & paint two frames
  await page.waitForSelector('[data-theorem-scenery-stage]', { state: 'visible', timeout: 20_000 })
  await page.evaluate(
    () =>
      new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 250))),
      ),
  )

  if (dark) {
    await page.evaluate(() => {
      document.documentElement.classList.add('dark')
      document.documentElement.dataset.theme = 'dark'
    })
    await page.waitForTimeout(200)
  } else {
    await page.evaluate(() => {
      document.documentElement.classList.remove('dark')
      document.documentElement.dataset.theme = 'light'
    })
    await page.waitForTimeout(200)
  }

  let interactionResult = null
  if (interact) {
    interactionResult = await interact(page)
    await page.waitForTimeout(250)
  }

  const metrics = await page.evaluate(() => {
    const stage = document.querySelector('[data-theorem-scenery-stage]')
    const host = document.querySelector('[data-theorem-scenery-host]')
    const rangeInputs = document.querySelectorAll('input[type="range"]').length
    const reg = window.__theoremSceneryRegistry?.readIntegration?.()
    return {
      stageRect: stage ? stage.getBoundingClientRect().toJSON() : null,
      hostRect: host ? host.getBoundingClientRect().toJSON() : null,
      rangeInputs,
      liveDisplays: reg ? reg.instances.filter((i) => i.category === 'display' && !i.disposed).length : 0,
      liveNodes: reg ? reg.instances.filter((i) => i.category === 'node' && !i.disposed).length : 0,
      liveListeners: reg ? reg.instances.filter((i) => i.category === 'input-listener' && !i.disposed).length : 0,
      bindingRoles: reg ? [...new Set(reg.bindings.map((b) => b.role).filter(Boolean))] : [],
    }
  })

  const filePath = resolve(OUT_DIR, `${name}.png`)
  const pngBytes = await page.screenshot({ path: filePath })
  if (ARTIFACT_COPY_DIR) {
    await writeFile(resolve(ARTIFACT_COPY_DIR, `${name}.png`), pngBytes)
  }
  const sha256 = createHash('sha256').update(pngBytes).digest('hex')
  results.push({ name, url, width, height, dark, sha256, bytes: pngBytes.length, metrics, interactionResult, errors })
  await context.close()
}

try {
  // 1. Hopfield controlled reference (dark 1440x900 — direct comparison to hopfield-1.0-before.png)
  await captureStory({
    name: 'hopfield-1.1-after-dark',
    path: '/story/scenery-hopfield?theme=dark',
    width: 1440,
    height: 900,
    dark: true,
  })

  // 2. Hopfield controlled reference (light 1440x900)
  await captureStory({
    name: 'hopfield-1.1-after-light',
    path: '/story/scenery-hopfield?theme=light',
    width: 1440,
    height: 900,
    dark: false,
  })

  // 3. Gradient Descent 1.1 Scenery (light 1440x900 — direct comparison to gradient-descent-1.0-before.png)
  await captureStory({
    name: 'gradient-descent-1.1-after-light',
    path: '/story/scenery-gradient-descent?theme=light',
    width: 1440,
    height: 900,
    dark: false,
  })

  // 4. Gradient Descent 1.1 Scenery (dark 1440x900)
  await captureStory({
    name: 'gradient-descent-1.1-after-dark',
    path: '/story/scenery-gradient-descent?theme=dark',
    width: 1440,
    height: 900,
    dark: true,
  })

  // 5. Workbench constrained pendulum (light 1440x900 — direct comparison to pendulum-1.0-before.png)
  await captureStory({
    name: 'pendulum-1.1-after-light',
    path: '/story/scenery-workbench?fixture=constrained-pendulum&theme=light&surface=focused',
    width: 1440,
    height: 900,
    dark: false,
  })

  // 6. Workbench all 6 primitives live (dark 1440x900)
  await captureStory({
    name: 'primitives-1.1-after-dark',
    path: '/story/scenery-workbench?fixture=primitives&theme=dark&surface=focused',
    width: 1440,
    height: 900,
    dark: true,
  })

  // 7. Responsive tablet (768x1024) & narrow mobile (390x844)
  await captureStory({
    name: 'hopfield-1.1-after-tablet',
    path: '/story/scenery-hopfield?theme=dark',
    width: 768,
    height: 1024,
    dark: true,
  })
  await captureStory({
    name: 'hopfield-1.1-after-mobile',
    path: '/story/scenery-hopfield?theme=dark',
    width: 390,
    height: 844,
    dark: true,
  })

  await writeFile(resolve(OUT_DIR, 'capture-report.json'), JSON.stringify(results, null, 2) + '\n')
  console.log(JSON.stringify(results, null, 2))
} finally {
  await browser.close()
}
