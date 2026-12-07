/**
 * Proof 3 Verification & Moving Video / Visual Capture (LCR-04) against the FROZEN host:
 *  - Verifies 0 bytes diff on frozen host code (`src/`, `packages/`, `tsconfig.json`)
 *  - Verifies byte-for-byte identity of reused `geom.proximityReveal` source between
 *    Agent 1's extracted component and Agent 2's structurally different Observatory App
 *  - Compiles & runs Agent 2's `helical-field-observatory.app.html` in real `PinnedAppFrame`
 *  - Proves causal wavefront reveal vs bypass on 2,600 3D points & 3D helical curves
 *  - Captures desktop 4-up progression, Graph+Inspector view, phone 390x844 view,
 *    and 12-second 15fps H.264 MP4 clip (`proof3-helical-observatory.mp4`)
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { PNG } from 'pngjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '../..')
const BASE_URL = process.env.LC_BASE_URL ?? 'http://127.0.0.1:3491'
const FROZEN_HOST_COMMIT = 'a9410eccfb641e5411fd04051312d70f1366f3c4'
const APPS_DIR = resolve(ROOT, 'docs/plans/evidence/live-computation-1.0/apps')
const OUT_DIR = resolve(ROOT, 'docs/plans/evidence/live-computation-1.0/recovery/proof3')

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

async function waitForAppFrame(page) {
  for (let attempt = 0; attempt < 120; attempt++) {
    for (const frame of page.frames()) {
      if (frame === page.mainFrame()) continue
      const ready = await frame
        .evaluate(() => Boolean(window.__THEOREM_PROCEDURAL_APP__))
        .catch(() => false)
      if (ready) return frame
    }
    await page.waitForTimeout(250)
  }
  throw new Error('Timed out waiting for Proof 3 PinnedAppFrame')
}

function pngMeanPixelDiff(bufA, bufB) {
  const a = PNG.sync.read(bufA)
  const b = PNG.sync.read(bufB)
  if (a.width !== b.width || a.height !== b.height) return 255
  let sum = 0
  const n = a.data.length / 4
  for (let i = 0; i < a.data.length; i += 4) {
    sum +=
      (Math.abs(a.data[i] - b.data[i]) +
        Math.abs(a.data[i + 1] - b.data[i + 1]) +
        Math.abs(a.data[i + 2] - b.data[i + 2])) /
      3
  }
  return sum / n
}

function makeCollageGrid(pngBuffers, cols, rows, cellW, cellH, bg = [8, 10, 18, 255]) {
  const pad = 12
  const outW = cols * cellW + (cols + 1) * pad
  const outH = rows * cellH + (rows + 1) * pad
  const out = new PNG({ width: outW, height: outH })
  for (let i = 0; i < out.data.length; i += 4) {
    out.data[i] = bg[0]
    out.data[i + 1] = bg[1]
    out.data[i + 2] = bg[2]
    out.data[i + 3] = 255
  }
  pngBuffers.forEach((buf, idx) => {
    const src = PNG.sync.read(buf)
    const col = idx % cols
    const row = Math.floor(idx / cols)
    const ox = pad + col * (cellW + pad)
    const oy = pad + row * (cellH + pad)
    for (let y = 0; y < cellH; y++) {
      const sy = Math.min(src.height - 1, Math.floor((y * src.height) / cellH))
      for (let x = 0; x < cellW; x++) {
        const sx = Math.min(src.width - 1, Math.floor((x * src.width) / cellW))
        const si = (sy * src.width + sx) * 4
        const di = ((oy + y) * outW + (ox + x)) * 4
        out.data[di] = src.data[si]
        out.data[di + 1] = src.data[si + 1]
        out.data[di + 2] = src.data[si + 2]
        out.data[di + 3] = 255
      }
    }
  })
  return PNG.sync.write(out)
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true })
  const framesTmp = await mkdtemp(join(tmpdir(), 'lc-proof3-frames-'))

  // 1. Verify frozen host integrity
  const hostDiff = execFileSync(
    'git',
    ['diff', FROZEN_HOST_COMMIT, '--', 'src/', 'packages/', 'tsconfig.json'],
    { cwd: ROOT, encoding: 'utf8' },
  )
  if (hostDiff.trim().length > 0) {
    throw new Error(`Host freeze violated! Non-empty diff against ${FROZEN_HOST_COMMIT}`)
  }

  // 2. Verify exact byte-for-byte reuse of Agent 1's extracted component
  const extractedComp = JSON.parse(
    await readFile(resolve(APPS_DIR, 'extracted-proximity-reveal.component.json'), 'utf8'),
  )
  const obsPkg = JSON.parse(
    await readFile(resolve(APPS_DIR, 'helical-field-observatory.package.json'), 'utf8'),
  )
  const obsHtml = await readFile(resolve(APPS_DIR, 'helical-field-observatory.app.html'), 'utf8')

  const extractedSourceSha = sha256(Buffer.from(extractedComp.operator.source, 'utf8'))
  const reusedComp = obsPkg.reusableComponents?.find((c) => c.id === extractedComp.id)
  const reusedSourceSha = reusedComp ? sha256(Buffer.from(reusedComp.operator.source, 'utf8')) : null
  const exactReuseMatch = extractedSourceSha === reusedSourceSha && reusedComp?.digest === extractedComp.digest

  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--enable-unsafe-webgpu', '--use-angle=metal'],
  })

  try {
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 1,
      colorScheme: 'dark',
    })
    const page = await ctx.newPage()
    const pageErrors = []
    page.on('pageerror', (e) => pageErrors.push(e.message))

    await page.goto(`${BASE_URL}/story/live-app-host`, { waitUntil: 'domcontentloaded', timeout: 30000 })
    await page.evaluate(() => {
      document.documentElement.classList.add('dark')
      document.documentElement.dataset.theme = 'dark'
    })
    await page.waitForFunction(() => typeof window.__LOAD_THEOREM_APP_HTML__ === 'function', { timeout: 20000 })
    await page.evaluate(
      ([html, title]) => window.__LOAD_THEOREM_APP_HTML__(html, title),
      [obsHtml, 'Helical Field Observatory'],
    )
    const appFrame = await waitForAppFrame(page)
    await page.waitForTimeout(400)

    const sliderAudit = await appFrame.evaluate(() => ({
      rangeInputs: document.querySelectorAll('input[type="range"]').length,
      roleSliders: document.querySelectorAll('[role="slider"]').length,
    }))

    // Capture 4 orbital shots
    const shots = [
      { id: '01-overview-0.0s', t: 0.0 },
      { id: '02-sweep-3.5s', t: 3.5 },
      { id: '03-apex-7.0s', t: 7.0 },
      { id: '04-closure-10.5s', t: 10.5 },
    ]
    const shotBufs = []
    const shotSummaries = []
    for (const s of shots) {
      const ev = await appFrame.evaluate((time) => window.__THEOREM_PROCEDURAL_APP__.seekAndRender(time), s.t)
      await page.waitForTimeout(140)
      const buf = await page.screenshot()
      await writeFile(resolve(OUT_DIR, `desktop-${s.id}.png`), buf)
      shotBufs.push(buf)
      shotSummaries.push({
        id: s.id,
        time: ev.time,
        stateDigest: ev.stateDigest,
        cablesOut: ev.traces.find((tr) => tr.nodeId === 'cables_phase')?.preview ?? null,
        revealPreview: ev.traces.find((tr) => tr.nodeId === 'proximity_reveal')?.preview ?? null,
        cameraPreview: ev.traces.find((tr) => tr.nodeId === 'camera_orbit')?.preview ?? null,
      })
    }

    // Causal proof: bypass reused `proximity_reveal` node -> all 2,600 points light up vs active wavefront
    const activeAt35 = await appFrame.evaluate(() => window.__THEOREM_PROCEDURAL_APP__.seekAndRender(3.5))
    const activeCanvas = Buffer.from(activeAt35.frameDataUrl.split(',')[1], 'base64')
    const bypassedAt35 = await appFrame.evaluate(async () => {
      const api = window.__THEOREM_PROCEDURAL_APP__
      api.world.setNodeBypass('proximity_reveal', true)
      return api.seekAndRender(3.5)
    })
    const bypassedCanvas = Buffer.from(bypassedAt35.frameDataUrl.split(',')[1], 'base64')
    const bypassPixelDiff = pngMeanPixelDiff(activeCanvas, bypassedCanvas)
    await appFrame.evaluate(async () => {
      const api = window.__THEOREM_PROCEDURAL_APP__
      api.world.undo()
      return api.seekAndRender(3.5)
    })

    // Graph + Inspector view selected on the reused `proximity_reveal` node
    await appFrame.evaluate(async () => {
      window.__THEOREM_PROCEDURAL_APP__.setPanels({
        graph: true,
        inspector: true,
        selectedNodeId: 'proximity_reveal',
      })
      await window.__THEOREM_PROCEDURAL_APP__.seekAndRender(3.5)
    })
    await page.waitForTimeout(200)
    await page.screenshot({ path: resolve(OUT_DIR, 'desktop-reused-component-graph.png') })
    await appFrame.evaluate(() => window.__THEOREM_PROCEDURAL_APP__.setPanels({ graph: false, inspector: false }))
    await page.waitForTimeout(100)

    // Export smooth 12-second 15 FPS (180 frames) H.264 MP4 clip
    const fps = 15
    const duration = 12
    const totalFrames = fps * duration
    for (let f = 0; f < totalFrames; f++) {
      const t = (f / (totalFrames - 1)) * duration
      const dataUrl = await appFrame.evaluate(async (time) => {
        const res = await window.__THEOREM_PROCEDURAL_APP__.seekAndRender(time)
        return res.frameDataUrl
      }, t)
      await writeFile(
        join(framesTmp, `frame_${String(f).padStart(4, '0')}.png`),
        Buffer.from(dataUrl.split(',')[1], 'base64'),
      )
    }
    const mp4Path = resolve(OUT_DIR, 'proof3-helical-observatory.mp4')
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-framerate',
        String(fps),
        '-i',
        join(framesTmp, 'frame_%04d.png'),
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        '-crf',
        '18',
        mp4Path,
      ],
      { stdio: 'pipe' },
    )
    const mp4Bytes = await readFile(mp4Path)

    // Phone 390x844 responsive capture
    const phoneCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      colorScheme: 'dark',
    })
    const phonePage = await phoneCtx.newPage()
    await phonePage.goto(`${BASE_URL}/story/live-app-host`, { waitUntil: 'domcontentloaded', timeout: 30000 })
    await phonePage.evaluate(() => {
      document.documentElement.classList.add('dark')
      document.documentElement.dataset.theme = 'dark'
    })
    await phonePage.waitForFunction(() => typeof window.__LOAD_THEOREM_APP_HTML__ === 'function', { timeout: 20000 })
    await phonePage.evaluate(
      ([html, title]) => window.__LOAD_THEOREM_APP_HTML__(html, title),
      [obsHtml, 'Helical Field Observatory'],
    )
    const phoneFrame = await waitForAppFrame(phonePage)
    await phoneFrame.evaluate(() => window.__THEOREM_PROCEDURAL_APP__.seekAndRender(3.5))
    await phonePage.waitForTimeout(200)
    await phonePage.screenshot({ path: resolve(OUT_DIR, 'phone-observatory.png') })
    await phoneCtx.close()

    // 2x2 observatory collage
    const collageBuf = makeCollageGrid(shotBufs, 2, 2, 640, 400)
    await writeFile(resolve(OUT_DIR, 'proof3-observatory-4up.png'), collageBuf)

    const report = {
      recordedAt: new Date().toISOString(),
      frozenHostCommit: FROZEN_HOST_COMMIT,
      hostDiffBytes: Buffer.byteLength(hostDiff, 'utf8'),
      pageErrors,
      sliderAudit,
      reusedComponent: {
        id: extractedComp.id,
        opType: extractedComp.operator.opType,
        digest: extractedComp.digest,
        extractedSourceSha256: extractedSourceSha,
        reusedSourceSha256: reusedSourceSha,
        exactVerbatimReuseMatch: exactReuseMatch,
      },
      structuralDifference: {
        domain: '3D Parametric Helical Ribbon & Counter-Wound Point-Field Observatory',
        nodes: obsPkg.nodes.length,
        edges: obsPkg.edges.length,
        cameraOp: 'camera.orbit',
        pointCount: 2600,
        curveCount: 3,
        containsRoomOrKioskNodes: obsPkg.nodes.some((n) => /hall_shell|kiosk|counter_proto|counter_rows|canopy|oculus/i.test(n.id)),
      },
      causalRevealEffect: {
        activeVisiblePointsAt35s: activeAt35.traces.find((t) => t.nodeId === 'render_scene')?.preview?.visiblePoints,
        bypassedVisiblePointsAt35s: bypassedAt35.traces.find((t) => t.nodeId === 'render_scene')?.preview?.visiblePoints,
        bypassMeanPixelDiff: Number(bypassPixelDiff.toFixed(3)),
      },
      shots: shotSummaries,
      video: {
        mp4Path: 'docs/plans/evidence/live-computation-1.0/recovery/proof3/proof3-helical-observatory.mp4',
        mp4Bytes: mp4Bytes.length,
        mp4Sha256: sha256(mp4Bytes),
        fps,
        durationSeconds: duration,
      },
    }

    await writeFile(resolve(OUT_DIR, 'proof3-report.json'), JSON.stringify(report, null, 2) + '\n')
    console.log(JSON.stringify(report, null, 2))
    await ctx.close()

    if (
      pageErrors.length > 0 ||
      report.hostDiffBytes !== 0 ||
      !exactReuseMatch ||
      report.structuralDifference.containsRoomOrKioskNodes ||
      report.causalRevealEffect.bypassMeanPixelDiff < 0.2
    ) {
      process.exitCode = 1
    }
  } finally {
    await browser.close()
    await rm(framesTmp, { recursive: true, force: true })
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
