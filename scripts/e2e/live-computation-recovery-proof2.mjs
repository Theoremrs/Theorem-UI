/**
 * Proof 2 Verification & Visual Capture (LCR-03 & LCR-06) against the FROZEN host:
 *  - Verifies 0 bytes diff on frozen host code (`src/`, `packages/`, `tsconfig.json`)
 *  - Loads Agent 1's genuinely authored `agent1-authored-reveal.json`
 *  - Runs dual-fence `prepareExtension` while time advances AND a concurrent
 *    unrelated human edit (`canopy_proto` radius -> 2.25m) occurs -> activates
 *    without resetting time or losing the human edit or altering camera_rig
 *  - Exercises conflict fence on a same-node concurrent edit (explicit conflict)
 *  - Extracts portable `extracted-proximity-reveal.component.json` for Proof 3 (LCR-04)
 *  - Captures Proof 2 progressive reveal filmstrip, Graph+Authored-Source view,
 *    and 16-second 15fps H.264 MP4 clip (`proof2-architectural-reveal.mp4`)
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
const OUT_DIR = resolve(ROOT, 'docs/plans/evidence/live-computation-1.0/recovery/proof2')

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
  throw new Error('Timed out waiting for ordinary Theorem App PinnedAppFrame')
}

function makeCollageGrid(pngBuffers, cols, rows, cellW, cellH, bg = [11, 11, 15, 255]) {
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
  const framesTmp = await mkdtemp(join(tmpdir(), 'lc-proof2-frames-'))

  // 1. Verify host code is genuinely frozen
  const hostDiff = execFileSync(
    'git',
    ['diff', FROZEN_HOST_COMMIT, '--', 'src/', 'packages/', 'tsconfig.json'],
    { cwd: ROOT, encoding: 'utf8' },
  )
  if (hostDiff.trim().length > 0) {
    throw new Error(`Host freeze violated! Non-empty diff against ${FROZEN_HOST_COMMIT}`)
  }

  const appHtml = await readFile(resolve(APPS_DIR, 'architectural-sequence.app.html'), 'utf8')
  const agent1Raw = await readFile(resolve(APPS_DIR, 'agent1-authored-reveal.json'), 'utf8')
  const agent1 = JSON.parse(agent1Raw)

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
      [appHtml, 'Pavilion Sequence + Proximity Reveal'],
    )
    const appFrame = await waitForAppFrame(page)
    await page.waitForTimeout(400)

    // Snapshot camera waypoints before extension
    const cameraBefore = await appFrame.evaluate(() => {
      const w = window.__THEOREM_PROCEDURAL_APP__.world
      return structuredClone(w.getNode('camera_rig')?.params)
    })

    // 2. LCR-06: Prepare Agent 1's authored extension while live time advances AND human edits unrelated node
    const lcr06 = await appFrame.evaluate(async (extPayload) => {
      const api = window.__THEOREM_PROCEDURAL_APP__
      const w = api.world
      w.seek(7.8)
      const beforeEval = await api.seekAndRender(7.8)

      // Prepare Agent 1's missing operator extension (does not mutate live world yet)
      const prep = w.prepareExtension(extPayload.plan)

      // Live time advances AND human concurrently widens overhead canopy radius (unrelated node)
      w.seek(9.4)
      w.setNodeParams('canopy_proto', { radiusTop: 2.25, radiusBottom: 2.25 }, 'Human canopy widening')
      const timeBeforeActivate = w.getTimeline().currentTime

      // Activate prepared extension
      const activation = w.activateExtension(prep.preparedId)
      const timeAfterActivate = w.getTimeline().currentTime
      const canopyRadiusAfter = w.getNode('canopy_proto')?.params?.radiusTop
      const cameraAfter = w.getNode('camera_rig')?.params

      // Negative control: prepare targeting canopy_proto, edit canopy_proto concurrently -> MUST conflict!
      const conflictPrep = w.prepareExtension({ touchedNodeIds: ['canopy_proto'] })
      w.setNodeParams('canopy_proto', { radiusTop: 2.15, radiusBottom: 2.15 }, 'Human concurrent refinement')
      const conflictOutcome = w.activateExtension(conflictPrep.preparedId)

      // Extract reusable component package through public API
      const extracted = w.extractReusableComponent({
        opType: extPayload.plan.operator.opType,
        nodeId: extPayload.plan.addNodes[0].id,
        name: extPayload.componentMeta.name,
        description: extPayload.componentMeta.description,
        version: extPayload.componentMeta.version,
      })

      const afterEval = await api.seekAndRender(9.4)
      return {
        beforeVisibleEdges: beforeEval.traces.find((t) => t.nodeId === 'render_scene')?.preview?.visibleEdges,
        afterVisibleEdges: afterEval.traces.find((t) => t.nodeId === 'render_scene')?.preview?.visibleEdges,
        preparedRevision: prep.expectedConstructionRevision,
        activation,
        timeBeforeActivate,
        timeAfterActivate,
        canopyRadiusAfter,
        cameraAfter,
        conflictOutcome,
        extracted,
        savedPackage: w.exportPackage(),
      }
    }, agent1)

    // Save extracted reusable component for Proof 3 (LCR-04) + updated extended package
    const componentPath = resolve(APPS_DIR, 'extracted-proximity-reveal.component.json')
    await writeFile(componentPath, JSON.stringify(lcr06.extracted, null, 2) + '\n', 'utf8')
    const extendedPkgPath = resolve(APPS_DIR, 'architectural-sequence-with-reveal.package.json')
    await writeFile(extendedPkgPath, JSON.stringify(lcr06.savedPackage, null, 2) + '\n', 'utf8')

    // 3. Capture progressive camera-approach reveal shots (07.4s -> 09.6s -> 11.8s -> 14.1s)
    const revealShots = [
      { id: '01-reveal-entry-7.4s', t: 7.4 },
      { id: '02-reveal-mid-9.6s', t: 9.6 },
      { id: '03-reveal-deep-11.8s', t: 11.8 },
      { id: '04-reveal-iris-14.1s', t: 14.1 },
    ]
    const shotBufs = []
    const shotStats = []
    for (const s of revealShots) {
      const ev = await appFrame.evaluate((time) => window.__THEOREM_PROCEDURAL_APP__.seekAndRender(time), s.t)
      await page.waitForTimeout(140)
      const buf = await page.screenshot()
      await writeFile(resolve(OUT_DIR, `desktop-${s.id}.png`), buf)
      shotBufs.push(buf)
      const revTrace = ev.traces.find((tr) => tr.nodeId === 'proximity_reveal')
      shotStats.push({
        id: s.id,
        time: ev.time,
        cameraPos: ev.traces.find((tr) => tr.nodeId === 'camera_rig')?.preview?.position,
        revealTraceSummary: revTrace?.summary ?? null,
        revealPreview: revTrace?.preview ?? null,
      })
    }

    // 4. Open Operator Graph + Inspector directly on Agent 1's authored `proximity_reveal` node (showing live source!)
    await appFrame.evaluate(async () => {
      window.__THEOREM_PROCEDURAL_APP__.setPanels({
        graph: true,
        inspector: true,
        selectedNodeId: 'proximity_reveal',
      })
      await window.__THEOREM_PROCEDURAL_APP__.seekAndRender(9.6)
    })
    await page.waitForTimeout(200)
    await page.screenshot({ path: resolve(OUT_DIR, 'desktop-authored-reveal-source.png') })

    // Close panels & export full 16-second 15 FPS H.264 MP4 showing progressive reveal!
    await appFrame.evaluate(() => window.__THEOREM_PROCEDURAL_APP__.setPanels({ graph: false, inspector: false }))
    await page.waitForTimeout(100)
    const fps = 15
    const duration = 16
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
    const mp4Path = resolve(OUT_DIR, 'proof2-architectural-reveal.mp4')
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

    // 2x2 collage of progressive reveal wave as camera advances down the aisle
    const collageBuf = makeCollageGrid(shotBufs, 2, 2, 640, 400)
    await writeFile(resolve(OUT_DIR, 'proof2-reveal-progression-4up.png'), collageBuf)

    const report = {
      recordedAt: new Date().toISOString(),
      frozenHostCommit: FROZEN_HOST_COMMIT,
      hostDiffBytes: Buffer.byteLength(hostDiff, 'utf8'),
      pageErrors,
      authoredOperatorType: agent1.plan.operator.opType,
      authoredSourceSha256: sha256(Buffer.from(agent1.plan.operator.source, 'utf8')),
      extractedComponentPath: 'docs/plans/evidence/live-computation-1.0/apps/extracted-proximity-reveal.component.json',
      extractedComponentDigest: lcr06.extracted.digest,
      lcr06Concurrency: {
        activationStatus: lcr06.activation.status,
        activeBindingRevision: lcr06.activation.activeBindingRevision,
        preservedConcurrentEdits: lcr06.activation.preservedConcurrentEdits,
        timeBeforeActivate: lcr06.timeBeforeActivate,
        timeAfterActivate: lcr06.timeAfterActivate,
        liveTimePreserved: lcr06.timeBeforeActivate === lcr06.timeAfterActivate,
        humanCanopyEditSurvived: lcr06.canopyRadiusAfter === 2.25,
        cameraPathUnchanged: JSON.stringify(cameraBefore) === JSON.stringify(lcr06.cameraAfter),
        sameNodeConflictStatus: lcr06.conflictOutcome.status,
        sameNodeConflictReason: lcr06.conflictOutcome.reason,
      },
      revealProgressionShots: shotStats,
      video: {
        mp4Path: 'docs/plans/evidence/live-computation-1.0/recovery/proof2/proof2-architectural-reveal.mp4',
        mp4Bytes: mp4Bytes.length,
        mp4Sha256: sha256(mp4Bytes),
        fps,
        durationSeconds: duration,
      },
    }

    await writeFile(resolve(OUT_DIR, 'proof2-report.json'), JSON.stringify(report, null, 2) + '\n')
    console.log(JSON.stringify(report, null, 2))
    await ctx.close()

    if (
      pageErrors.length > 0 ||
      report.hostDiffBytes !== 0 ||
      report.lcr06Concurrency.activationStatus !== 'applied' ||
      !report.lcr06Concurrency.humanCanopyEditSurvived ||
      !report.lcr06Concurrency.cameraPathUnchanged ||
      !report.lcr06Concurrency.liveTimePreserved ||
      report.lcr06Concurrency.sameNodeConflictStatus !== 'conflict'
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
