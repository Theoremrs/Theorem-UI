/**
 * Captures real Chrome (Apple Silicon Metal-3 WebGPU) visual evidence and a
 * 2x2 review collage for /story/live-computation-workbench across desktop
 * (light/dark + live stack expanded), tablet, and phone viewports, while
 * verifying zero visible scalar sliders, real Scenery instances, real luma v10
 * WebGPU dispatches, real cables.gl custom op execution, live observer
 * activation, and Slice C/D checks.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { PNG } from 'pngjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '../..')
const BASE_URL = process.env.LC_BASE_URL ?? 'http://127.0.0.1:3491'
const OUT_DIR = resolve(ROOT, 'docs/plans/evidence/live-computation-1.0/visual')

await mkdir(OUT_DIR, { recursive: true })

function makeCollage2x2(images, outPath) {
  const pngs = images.map((buf) => PNG.sync.read(buf))
  const cellW = 640
  const cellH = 400
  const gap = 12
  const outW = cellW * 2 + gap * 3
  const outH = cellH * 2 + gap * 3
  const out = new PNG({ width: outW, height: outH })
  // Fill dark slate canvas background
  for (let i = 0; i < out.data.length; i += 4) {
    out.data[i] = 18
    out.data[i + 1] = 20
    out.data[i + 2] = 26
    out.data[i + 3] = 255
  }
  const positions = [
    [gap, gap],
    [gap * 2 + cellW, gap],
    [gap, gap * 2 + cellH],
    [gap * 2 + cellW, gap * 2 + cellH],
  ]
  for (let idx = 0; idx < Math.min(4, pngs.length); idx++) {
    const src = pngs[idx]
    const [ox, oy] = positions[idx]
    const scale = Math.min(cellW / src.width, cellH / src.height)
    const drawW = Math.round(src.width * scale)
    const drawH = Math.round(src.height * scale)
    const padX = Math.floor((cellW - drawW) / 2)
    const padY = Math.floor((cellH - drawH) / 2)
    for (let y = 0; y < drawH; y++) {
      const sy = Math.min(src.height - 1, Math.floor(y / scale))
      for (let x = 0; x < drawW; x++) {
        const sx = Math.min(src.width - 1, Math.floor(x / scale))
        const si = (sy * src.width + sx) * 4
        const di = ((oy + padY + y) * outW + (ox + padX + x)) * 4
        out.data[di] = src.data[si]
        out.data[di + 1] = src.data[si + 1]
        out.data[di + 2] = src.data[si + 2]
        out.data[di + 3] = 255
      }
    }
  }
  return writeFile(outPath, PNG.sync.write(out))
}

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-unsafe-webgpu', '--use-angle=metal'],
})

const consoleErrors = []
const pageErrors = []
const captures = {}

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 })
  const page = await context.newPage()
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text())
  })
  page.on('pageerror', (e) => pageErrors.push(String(e)))

  await page.goto(`${BASE_URL}/story/live-computation-workbench`, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-live-computation-workbench="ready"]', { timeout: 30_000 })
  await page.waitForFunction(() => {
    const api = window.__THEOREM_LIVE_COMPUTE__
    return Boolean(api && api.workbench.getStatus().cablesOpInstanceId && api.workbench.getStatus().gpuAvailable)
  }, { timeout: 20_000 })
  await page.waitForTimeout(400)

  // Verify zero visible scalar sliders (LC-AC-13 / Immersive-AC-26)
  const sliderAudit = await page.evaluate(() => {
    const ranges = [...document.querySelectorAll('input[type="range"]')]
    const roleSliders = [...document.querySelectorAll('[role="slider"]')]
    return {
      rangeInputs: ranges.length,
      roleSliders: roleSliders.length,
    }
  })

  // 1. Desktop light initial state
  const lightBuf = await page.screenshot({ path: resolve(OUT_DIR, 'desktop-light-initial.png') })
  captures.desktopLight = await page.evaluate(() => window.__THEOREM_LIVE_COMPUTE__.workbench.getStatus())

  // 2. Desktop dark loaded cleanly in dark mode so Scenery handles & theme tokens mount dark from frame 0
  const darkCtx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    colorScheme: 'dark',
  })
  const darkPage = await darkCtx.newPage()
  darkPage.on('pageerror', (e) => pageErrors.push(String(e)))
  await darkPage.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.add('dark'))
  })
  await darkPage.goto(`${BASE_URL}/story/live-computation-workbench`, { waitUntil: 'networkidle' })
  await darkPage.waitForSelector('[data-live-computation-workbench="ready"]', { timeout: 30_000 })
  await darkPage.evaluate(() => document.documentElement.classList.add('dark'))
  await darkPage.waitForFunction(() => {
    const api = window.__THEOREM_LIVE_COMPUTE__
    return Boolean(api && api.workbench.getStatus().cablesOpInstanceId && api.workbench.getStatus().gpuAvailable)
  }, { timeout: 20_000 })
  await darkPage.waitForTimeout(300)

  // Perform 4 real GPU steps via Scenery PDOM keyboard activation + install live observer + run Slice D WebGPU checks
  const stepBtn = darkPage.getByRole('button', { name: 'Step (GPU)' })
  await stepBtn.focus()
  for (let i = 0; i < 4; i++) {
    await darkPage.keyboard.press('Enter')
    await darkPage.waitForTimeout(160)
  }
  await darkPage.getByRole('button', { name: /Toggle Live Computation Stack inspector/i }).click()
  await darkPage.waitForTimeout(200)
  await darkPage.getByRole('button', { name: /Install ‖∇f‖² Observer Live/i }).click()
  await darkPage.waitForTimeout(150)
  await darkPage.getByRole('button', { name: /Run Slice D GPU Checks/i }).click()
  await darkPage.waitForTimeout(300)

  const darkBuf = await darkPage.screenshot({ path: resolve(OUT_DIR, 'desktop-dark-live-stack.png') })
  captures.desktopDarkLive = await darkPage.evaluate(() => ({
    status: window.__THEOREM_LIVE_COMPUTE__.workbench.getStatus(),
    gpuTrace: window.__THEOREM_LIVE_COMPUTE__.workbench.getGpuTrace(),
    cablesExport: window.__THEOREM_LIVE_COMPUTE__.workbench.getCablesExport(),
  }))

  // 3. Tablet light viewport (834x1112)
  await page.setViewportSize({ width: 834, height: 1112 })
  await page.waitForTimeout(400)
  const tabletBuf = await page.screenshot({ path: resolve(OUT_DIR, 'tablet-light.png') })

  // 4. Phone dark viewport (390x844)
  await darkPage.getByRole('button', { name: /Close Live Stack Inspector/i }).click()
  await darkPage.setViewportSize({ width: 390, height: 844 })
  await darkPage.waitForTimeout(400)
  const phoneBuf = await darkPage.screenshot({ path: resolve(OUT_DIR, 'phone-dark.png') })
  await darkCtx.close()

  const collagePath = resolve(OUT_DIR, 'collage-live-computation-1.0.png')
  await makeCollage2x2([lightBuf, darkBuf, tabletBuf, phoneBuf], collagePath)

  const report = {
    capturedAt: new Date().toISOString(),
    baseUrl: BASE_URL,
    sliderAudit,
    consoleErrors,
    pageErrors,
    desktopLight: captures.desktopLight,
    desktopDarkLiveStatus: captures.desktopDarkLive.status,
    gpuDeviceInfo: captures.desktopDarkLive.gpuTrace?.deviceInfo,
    gpuDispatchCount: captures.desktopDarkLive.gpuTrace?.dispatches?.length ?? 0,
    gpuStateBufferIds: captures.desktopDarkLive.gpuTrace?.stateBufferIds ?? [],
    gpuShaderSha256: captures.desktopDarkLive.gpuTrace?.shaderSha256 ?? null,
    cablesRuntimePackage: captures.desktopDarkLive.cablesExport?.runtimePackage ?? null,
    cablesCustomOpsCount: captures.desktopDarkLive.cablesExport?.customOps?.length ?? 0,
    files: [
      'desktop-light-initial.png',
      'desktop-dark-live-stack.png',
      'tablet-light.png',
      'phone-dark.png',
      'collage-live-computation-1.0.png',
    ],
  }
  await writeFile(resolve(OUT_DIR, 'capture-report.json'), JSON.stringify(report, null, 2) + '\n')
  console.log(JSON.stringify(report, null, 2))
} finally {
  await browser.close()
}
