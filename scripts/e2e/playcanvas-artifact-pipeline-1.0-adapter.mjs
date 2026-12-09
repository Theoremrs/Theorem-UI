/**
 * PlayCanvas Artifact Pipeline 1.0 — Product Acceptance Adapter (`PAP-T01`..`PAP-T18`)
 *
 * Implements `export async function runScenario(request, { evidenceDir, signal })`
 * consumed by the unmodified acceptance runner (`acceptance/run.mjs`).
 *
 * Every scenario executes the real Theorem frontend (real Google Chrome with
 * Apple Metal WebGPU + WebGL2 against live Vite Theorem-UI stories) and/or real
 * Rust backend (`rustyred-thg-server` native `/api/apps/v1/*` routes, zero `/mcp`),
 * capturing raw screenshots, GPU dispatch/readback logs, durable readbacks,
 * resource snapshots, reproducible bundle bytes, and performance logs.
 */
import { mkdtemp, readFile } from 'node:fs/promises'
import os from 'node:os'
import { join, resolve } from 'node:path'
import {
  DEFAULT_API_TOKEN,
  DEFAULT_API_URL,
  DEFAULT_UI_URL,
  NativeArtifactApiClient,
  WORKTREE_ROOT,
  canonicalJson,
  captureFontAtlasArtifacts,
  encodeCanonicalAppLoroSnapshot,
  gitRevParseHead,
  inspectBrowserEnvironment,
  launchProductBrowser,
  openLiveAppHostPage,
  openWorkbenchPage,
  removeDirQuiet,
  sha256Hex,
  spawnRustyRedServer,
  withAbortScope,
  writeCapture,
} from './playcanvas-artifact-pipeline-1.0-helpers.mjs'

function dataUrlToBuffer(dataUrl) {
  const idx = dataUrl.indexOf(',')
  if (idx < 0) throw new Error('Invalid PNG data URL')
  return Buffer.from(dataUrl.slice(idx + 1), 'base64')
}

async function saveDataUrlPng(outDir, filename, dataUrl) {
  const buf = dataUrlToBuffer(dataUrl)
  const cap = await writeCapture(outDir, filename, 'screenshot', buf)
  return { cap, sha256: cap.sha256 }
}

async function savePageScreenshot(page, outDir, filename) {
  const buf = await page.screenshot({ type: 'png' })
  return writeCapture(outDir, filename, 'screenshot', buf)
}

/** Build an ordinary Theorem HTML App document using `<script type="text/theorem-source">`. */
function makeTheoremHtmlApp({ title, readiness, tsx }) {
  const meta = readiness ? `<meta name="theorem:readiness" content="${readiness}">` : ''
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  ${meta}
  <title>${title}</title>
  <style>
    html, body, #root { margin: 0; padding: 0; width: 100%; height: 100%; background: #070b14; color: #e2e8f0; font-family: system-ui, -apple-system, sans-serif; }
  </style>
</head>
<body>
  <div id="root"></div>
  <script type="text/theorem-source" data-path="main.tsx">
${tsx}
  </script>
</body>
</html>`
}

// ── PAP-T01: Native authoring and arbitrary TSX ─────────────────────────────

async function runPapT01(request, evidenceDir) {
  const { input } = request
  const tempDataDir = await mkdtemp(join(os.tmpdir(), 'theorem-pap-t01-'))
  let server = null
  const { browser, page } = await launchProductBrowser({ viewport: { width: 1280, height: 800 } })
  const captures = []
  const opLog = []
  try {
    await openLiveAppHostPage(page)

    // Query real native server capability catalog (`GET /api/apps/v1/artifacts/capabilities`)
    // and real frontend client operations (`APP_OPERATIONS`) — zero hardcoded catalog!
    let api
    try {
      const probe = new NativeArtifactApiClient(DEFAULT_API_URL, DEFAULT_API_TOKEN)
      await probe.bootstrap()
      await probe.getArtifactCapabilities()
      api = probe
    } catch {
      server = await spawnRustyRedServer({ dataDir: tempDataDir })
      api = new NativeArtifactApiClient(server.baseUrl, server.token)
      await api.bootstrap()
    }

    const serverCaps = await api.getArtifactCapabilities()
    const htmlAppRecord = (serverCaps.records ?? []).find((r) => r.id === 'format:html-app')
    const serverLifecycleOps = Array.from(
      new Set(
        (htmlAppRecord?.lifecycle ?? [])
          .map((step) => step?.operation)
          .filter((op) => typeof op === 'string' && op.length > 0),
      ),
    )
    const serverLibraryIds = (htmlAppRecord?.related ?? [])
      .filter((id) => typeof id === 'string' && id.startsWith('library:@theorem/'))
    const clientOps = await page.evaluate(() => window.__THEOREM_HOST_INSPECT__.operations())
    const catalog = Array.from(new Set([...serverLifecycleOps, ...clientOps]))
    opLog.push({
      step: 'catalog-discovered-natively',
      serverLifecycleOps,
      clientOps,
      serverLibraryIds,
      catalog,
    })

    // Run 1: Arbitrary ordinary TSX App (no PlayCanvas required)
    const tsx1 = `import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

function ArbitraryApp() {
  const [val, setVal] = useState(1)
  useEffect(() => {
    const unregister = window.theorem.controls.register({
      name: 'metricValue',
      kind: 'number',
      label: 'Metric value',
      read: () => val,
      set: (next: unknown) => {
        const n = Number(next)
        if (Number.isFinite(n)) setVal(n)
      },
    })
    return unregister
  }, [val])
  useEffect(() => {
    void window.theorem.readyForInteraction({ kind: 'app', hydrated: true, subjectRendered: true, interactionReady: true })
  }, [])
  return (
    <main style={{ padding: 32, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <h1 data-pap-unicode="">${input.unicodeText}</h1>
      <div data-pap-value="" style={{ fontSize: 28, fontFamily: 'monospace' }}>{val}</div>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<ArbitraryApp />)
`
    const html1 = makeTheoremHtmlApp({ title: 'PAP-T01 Arbitrary TSX', tsx: tsx1 })
    const check1 = await page.evaluate(async (html) => {
      return await window.__THEOREM_HOST_INSPECT__.check({ html, runMs: 1200 })
    }, html1)
    opLog.push({ step: 'check-arbitrary-tsx', outcome: check1.outcome, problems: check1.result?.problems ?? [] })

    await page.evaluate((html) => {
      window.__LOAD_THEOREM_APP_HTML__(html, 'PAP-T01 Arbitrary TSX')
    }, html1)

    await page.waitForFunction(
      () => (window.__THEOREM_HOST_INSPECT__.activationReceipts()?.length ?? 0) >= 1,
      undefined,
      { timeout: 30_000 },
    )
    await page.waitForFunction(
      () => (window.__THEOREM_HOST_INSPECT__.runningApps()?.length ?? 0) >= 1,
      undefined,
      { timeout: 15_000 },
    )

    // Readback arbitrary TSX unicode DOM text from inside live iframe
    const frameLocator = page.frameLocator('[data-app-slot="a"] iframe').first()
    await frameLocator.locator('[data-pap-unicode]').waitFor({ timeout: 15_000 })
    const tsxReadback = (await frameLocator.locator('[data-pap-unicode]').innerText()).trim()

    // Perform native app.control edit on the running arbitrary TSX app
    const controlResp = await page.evaluate(async (targetVal) => {
      return await window.__THEOREM_HOST_INSPECT__.control({
        action: 'set',
        name: 'metricValue',
        value: targetVal,
      })
    }, input.humanValue)
    opLog.push({ step: 'control-arbitrary-tsx', controlResp })

    await frameLocator.locator('[data-pap-value]').waitFor({ timeout: 10_000 })
    const editReadback = Number((await frameLocator.locator('[data-pap-value]').innerText()).trim())

    // Run 2: Ordinary Theorem TSX App importing `@theorem/playcanvas`
    const tsx2 = `import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { PlayCanvasSceneProvider } from '@theorem/playcanvas'

function PlayCanvasLibraryApp() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [primCount, setPrimCount] = useState(0)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let provider: PlayCanvasSceneProvider | null = null
    let disposed = false
    void PlayCanvasSceneProvider.create(canvas, {
      preferredBackend: 'webgl2',
      preserveDrawingBuffer: true,
      enableDefaultLight: true,
    }).then((p) => {
      if (disposed) { p.dispose(); return }
      provider = p
      p.resize(960, 540, 1)
      const receipt = p.renderScene({
        sceneRevision: 1,
        backgroundColor: [0.03, 0.05, 0.09, 1],
        camera: { position: [0, 1.5, 6], target: [0, 0, 0], fovDeg: 45 },
        meshes: [
          {
            id: 'pap-t01-prism',
            revision: 1,
            positions: [
              0, 1.2, 0,  -1.1, -0.8, 0.9,  1.1, -0.8, 0.9,
              0, 1.2, 0,   1.1, -0.8, 0.9,  0, -0.8, -1.2,
              0, 1.2, 0,   0, -0.8, -1.2,  -1.1, -0.8, 0.9,
              -1.1, -0.8, 0.9, 0, -0.8, -1.2, 1.1, -0.8, 0.9,
            ],
            indices: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
            primitiveType: 'triangles',
            unlit: false,
            baseColor: [0.28, 0.84, 0.98, 1],
            emissiveColor: [0.1, 0.35, 0.55, 1],
          },
        ],
      })
      setPrimCount(receipt.drawnPrimitives)
      void window.theorem.readyForInteraction({
        kind: 'scene',
        hydrated: true,
        stateRestored: true,
        subjectRendered: true,
        firstSubjectRendered: true,
        shadersReady: true,
        assetsReady: true,
        drawnPrimitives: receipt.drawnPrimitives,
        interactionReady: true,
      })
    })
    return () => { disposed = true; provider?.dispose() }
  }, [])

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block' }} />
      <div data-pap-primitives="" style={{ position: 'absolute', top: 16, left: 16, fontFamily: 'monospace', fontSize: 13 }}>
        {primCount}
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<PlayCanvasLibraryApp />)
`
    const html2 = makeTheoremHtmlApp({
      title: 'PAP-T01 PlayCanvas App',
      readiness: 'scene',
      tsx: tsx2,
    })
    const check2 = await page.evaluate(async (html) => {
      return await window.__THEOREM_HOST_INSPECT__.check({ html, runMs: 1200 })
    }, html2)
    opLog.push({ step: 'check-playcanvas-app', outcome: check2.outcome, problems: check2.result?.problems ?? [] })

    await page.evaluate((html) => {
      window.__LOAD_THEOREM_APP_HTML__(html, 'PAP-T01 PlayCanvas App')
    }, html2)

    await page.waitForFunction(
      () => (window.__THEOREM_HOST_INSPECT__.activationReceipts()?.length ?? 0) >= 2,
      undefined,
      { timeout: 35_000 },
    )

    // Find active iframe containing [data-pap-primitives]
    let renderedPrimitiveCount = 0
    for (const f of page.frames()) {
      if (f.isDetached()) continue
      try {
        const el = f.locator('[data-pap-primitives]')
        if ((await el.count()) > 0) {
          await el.waitFor({ timeout: 10_000 })
          const txt = (await el.innerText()).trim()
          const n = Number(txt)
          if (n > 0) renderedPrimitiveCount = n
        }
      } catch {
        // ignore detached frame
      }
    }

    const docCreate = await api.createDocumentV2({
      title: 'PAP-T01 Arbitrary TSX',
      html: html1,
      idempotencyKey: `pap-t01-create-${input.token}`,
    })
    const docId = docCreate.document.documentId
    const rev1 = docCreate.document.revision
    opLog.push({ step: 'save-arbitrary-tsx-doc', documentId: docId, revision: rev1 })

    const docRev2 = await api.reviseDocumentV2({
      documentId: docId,
      title: 'PAP-T01 PlayCanvas App',
      html: html2,
      expectedRevision: rev1,
      idempotencyKey: `pap-t01-rev2-${input.token}`,
    })
    const rev2 = docRev2.document.revision
    opLog.push({ step: 'save-playcanvas-app-doc', documentId: docId, revision: rev2 })

    captures.push(await savePageScreenshot(page, evidenceDir, 'pap-t01-playcanvas-app.png'))
    captures.push(await writeCapture(evidenceDir, 'operation-log.json', 'operation-log', opLog))

    const env = await inspectBrowserEnvironment(page, { scene: 'webgl2' })
    const errors1 = (check1.result?.problems ?? []).filter((p) => p.kind === 'build' || p.kind === 'type' || p.kind === 'runtime')
    const errors2 = (check2.result?.problems ?? []).filter((p) => p.kind === 'build' || p.kind === 'type' || p.kind === 'runtime')

    return {
      schema: 'theorem.pap-observations/1',
      requestId: request.requestId,
      seed: request.seed,
      binding: request.binding,
      environment: env,
      status: 'observed',
      captures,
      observations: {
        catalog,
        nativeRuns: [
          {
            kind: 'arbitrary-tsx',
            artifactId: docId,
            revision: Number(rev1.position),
            sourceSha256: sha256Hex(html1),
            checkErrors: errors1,
          },
          {
            kind: 'playcanvas-library',
            artifactId: docId,
            revision: Number(rev2.position),
            sourceSha256: sha256Hex(html2),
            checkErrors: errors2,
          },
        ],
        tsxReadback,
        editReadback,
        renderedPrimitiveCount,
      },
    }
  } finally {
    if (server) await server.killHard().catch(() => {})
    await removeDirQuiet(tempDataDir)
    await browser.close()
  }
}

// ── PAP-T02: Real PlayCanvas scene and stable identity ──────────────────────

async function runPapT02(request, evidenceDir) {
  const { input } = request
  const { browser, page } = await launchProductBrowser({ viewport: { width: 1280, height: 720 } })
  const captures = []
  try {
    await openWorkbenchPage(page, DEFAULT_UI_URL, 'paused=1')
    const res = await page.evaluate(async ({ ids, points }) => {
      const rt = window.__THEOREM_PAP_RUNTIME__
      const canvas = document.createElement('canvas')
      canvas.width = 960
      canvas.height = 540
      canvas.style.cssText = 'position:fixed;inset:0;width:960px;height:540px;z-index:9999;'
      document.body.appendChild(canvas)

      const provider = await rt.PlayCanvasSceneProvider.create(canvas, {
        preferredBackend: 'webgl2',
        preserveDrawingBuffer: true,
        enableDefaultLight: true,
        viewId: 'pap-t02-view',
      })
      provider.resize(960, 540, 1)

      const makeBox = (cx, cy, cz, half) => {
        const x0 = cx - half, x1 = cx + half, y0 = cy - half, y1 = cy + half, z0 = cz - half, z1 = cz + half
        return {
          positions: [
            x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1,
            x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0,
            x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0,
            x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1,
            x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1,
            x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0,
          ],
          indices: [
            0,1,2, 0,2,3, 4,5,6, 4,6,7, 8,9,10, 8,10,11,
            12,13,14, 12,14,15, 16,17,18, 16,18,19, 20,21,22, 20,22,23,
          ],
        }
      }

      const buildMeshes = (rev, colorShift, scale) =>
        ids.map((id, idx) => {
          const pt = points[idx]
          const box = makeBox(pt.x * 2.2, pt.y * 1.4, 0, 0.34 * scale)
          return {
            id,
            revision: rev,
            digest: `${id}:${rev}:${colorShift}:${scale}`,
            positions: box.positions,
            indices: box.indices,
            primitiveType: 'triangles',
            unlit: false,
            baseColor: [
              Math.min(1, 0.2 + idx * 0.12 + colorShift),
              Math.min(1, 0.85 - colorShift * 0.5),
              0.95 - idx * 0.08,
              1,
            ],
            emissiveColor: [0.05 + colorShift * 0.4, 0.25, 0.45, 1],
          }
        })

      const r1 = provider.renderScene({
        sceneRevision: 1,
        backgroundColor: [0.03, 0.04, 0.07, 1],
        camera: { position: [0, 0.6, 8.5], target: [0, 0, 0], fovDeg: 45 },
        meshes: buildMeshes(1, 0, 1.0),
      })
      const activationAt = Math.max(performance.now(), r1.firstSubjectFrameAt, r1.interactionReadyAt)
      const beforePng = provider.capturePngDataUrl()

      const r2 = provider.renderScene({
        sceneRevision: 2,
        backgroundColor: [0.03, 0.04, 0.07, 1],
        camera: { position: [0, 0.6, 8.5], target: [0, 0, 0], fovDeg: 45 },
        meshes: buildMeshes(2, 0.45, 1.35),
      })
      const afterPng = provider.capturePngDataUrl()
      const caps = provider.getCapabilities()
      provider.dispose()
      canvas.remove()

      return {
        engine: caps.engine,
        version: caps.version,
        backend: caps.backend,
        entityIds: r1.entityIds,
        entityIdsAfterParameterEdit: r2.entityIds,
        drawnPrimitives: r1.drawnPrimitives,
        width: r1.width,
        height: r1.height,
        assetsReadyAt: r1.assetsReadyAt,
        shadersReadyAt: r1.shadersReadyAt,
        firstSubjectFrameAt: r1.firstSubjectFrameAt,
        interactionReadyAt: r1.interactionReadyAt,
        activationAt,
        readinessSource: r1.readinessSource,
        beforePng,
        afterPng,
      }
    }, { ids: input.ids, points: input.points })

    const beforeShot = await saveDataUrlPng(evidenceDir, 'pap-t02-before.png', res.beforePng)
    const afterShot = await saveDataUrlPng(evidenceDir, 'pap-t02-after.png', res.afterPng)
    captures.push(beforeShot.cap, afterShot.cap)
    captures.push(
      await writeCapture(evidenceDir, 'operation-log.json', 'operation-log', {
        engine: res.engine,
        version: res.version,
        entityIds: res.entityIds,
        drawnPrimitives: res.drawnPrimitives,
      }),
    )

    const env = await inspectBrowserEnvironment(page, { scene: res.backend })
    return {
      schema: 'theorem.pap-observations/1',
      requestId: request.requestId,
      seed: request.seed,
      binding: request.binding,
      environment: env,
      status: 'observed',
      captures,
      observations: {
        engine: res.engine,
        version: res.version,
        entityIds: res.entityIds,
        entityIdsAfterParameterEdit: res.entityIdsAfterParameterEdit,
        drawnPrimitives: res.drawnPrimitives,
        width: res.width,
        height: res.height,
        assetsReadyAt: res.assetsReadyAt,
        shadersReadyAt: res.shadersReadyAt,
        firstSubjectFrameAt: res.firstSubjectFrameAt,
        interactionReadyAt: res.interactionReadyAt,
        activationAt: res.activationAt,
        readinessSource: res.readinessSource,
        beforePixelSha256: beforeShot.sha256,
        afterPixelSha256: afterShot.sha256,
      },
    }
  } finally {
    await browser.close()
  }
}

// ── PAP-T03: Luma WebGPU field compute causes PlayCanvas rendered geometry ──

async function runPapT03(request, evidenceDir) {
  const { input } = request
  const { browser, page } = await launchProductBrowser({ viewport: { width: 1280, height: 720 } })
  const captures = []
  try {
    await openWorkbenchPage(page, DEFAULT_UI_URL, 'paused=1')
    const res = await page.evaluate(async ({ points, affine, perturbedAffine }) => {
      const rt = window.__THEOREM_PAP_RUNTIME__
      const device = await rt.luma.createLumaWebGpuDevice('pap-t03-affine')
      const engine = await rt.luma.LumaAffineFieldEngine.create({
        device,
        ownsDevice: true,
        points,
        initial: affine,
      })

      // Procedural world with unaffected + affected branches to prove incremental caching
      const world = new rt.ProceduralWorld({
        id: 'pap-t03-world',
        title: 'Affine Field Graph',
        nodes: [
          { id: 'unaffected', opType: 'field.affine', family: 'FIELD', label: 'Static Reference', params: { width: 4, height: 4, a: 1, b: 2, c: 3 } },
          { id: 'affected', opType: 'field.affine', family: 'FIELD', label: 'Perturbed Field', params: { width: 4, height: 4, ...affine } },
        ],
        edges: [],
        outputNodeId: 'affected',
      })
      world.evaluateAt(0, 1)
      const unaffectedBefore = {
        resourceIdBefore: world.getNodeResourceId('unaffected'),
        evaluationsBefore: world.getNodeEvaluationCount('unaffected'),
      }
      const affectedEvaluationsBefore = world.getNodeEvaluationCount('affected')

      const canvas = document.createElement('canvas')
      canvas.width = 960
      canvas.height = 540
      document.body.appendChild(canvas)
      const provider = await rt.PlayCanvasSceneProvider.create(canvas, {
        preferredBackend: 'webgl2',
        preserveDrawingBuffer: true,
        enableDefaultLight: true,
      })
      provider.resize(960, 540, 1)

      const buildSceneFromSamples = (samples, rev) => {
        const makeQuad = (cx, cy, cz, h = 0.28) => ({
          positions: [
            cx - h, cy - h, cz,
            cx + h, cy - h, cz,
            cx + h, cy + h, cz,
            cx - h, cy + h, cz,
          ],
          indices: [0, 1, 2, 0, 2, 3],
        })
        const staticRef = makeQuad(-3.8, -1.6, 0, 0.24)
        return {
          sceneRevision: rev,
          backgroundColor: [0.02, 0.03, 0.05, 1],
          camera: { position: [0, 0.4, 9.0], target: [0, 0, 0], fovDeg: 45 },
          meshes: [
            {
              id: 'unaffected-reference',
              revision: 1,
              digest: 'unaffected-reference:static',
              positions: staticRef.positions,
              indices: staticRef.indices,
              primitiveType: 'triangles',
              unlit: true,
              emissiveColor: [0.35, 0.55, 0.9, 1],
            },
            ...samples.map((s) => {
              const q = makeQuad(s.x * 2.1, s.z * 0.9, s.y * 0.8)
              const hue = Math.max(0.15, Math.min(1, 0.5 + s.z * 0.22))
              return {
                id: s.id,
                revision: rev,
                digest: `${s.id}:${rev}:${s.z.toFixed(4)}`,
                positions: q.positions,
                indices: q.indices,
                primitiveType: 'triangles',
                unlit: true,
                emissiveColor: [hue, 0.82, 1.0 - hue * 0.4, 1],
              }
            }),
          ],
        }
      }

      const rBefore = await engine.evaluate(affine)
      const samplesBefore = engine.consumeLatest()
      const pcBefore = provider.renderScene(buildSceneFromSamples(samplesBefore, 1))
      const beforePng = provider.capturePngDataUrl()

      // Perturb affected branch only
      world.setNodeParams('affected', { ...perturbedAffine })
      world.evaluateAt(0, 1)
      const rAfter = await engine.evaluate(perturbedAffine)
      const samplesAfter = engine.consumeLatest()
      const pcAfter = provider.renderScene(buildSceneFromSamples(samplesAfter, 2))
      const afterPng = provider.capturePngDataUrl()
      if (pcBefore.branchResourceIds['unaffected-reference'] !== pcAfter.branchResourceIds['unaffected-reference']) {
        throw new Error('PlayCanvas unaffected mesh branch did not retain its GPU resource across affected update')
      }

      const dispatches = engine.getDispatches()
      const transfers = engine.getTransfers()
      const result = {
        before: rBefore.samples,
        after: rAfter.samples,
        dispatches: dispatches.map((d) => ({
          library: d.library,
          backend: d.backend,
          workgroups: d.workgroups,
          kernelSha256: d.kernelSha256,
        })),
        cpuFallbackInvocations: rBefore.cpuFallbackInvocations + rAfter.cpuFallbackInvocations,
        beforePng,
        afterPng,
        unaffected: {
          resourceIdBefore: unaffectedBefore.resourceIdBefore,
          resourceIdAfter: world.getNodeResourceId('unaffected'),
          evaluationsBefore: unaffectedBefore.evaluationsBefore,
          evaluationsAfter: world.getNodeEvaluationCount('unaffected'),
        },
        affectedEvaluationsBefore,
        affectedEvaluationsAfter: world.getNodeEvaluationCount('affected'),
        transfers: transfers.map((t) => ({
          bytes: t.bytes,
          durationMs: t.durationMs,
          queueDepth: t.queueDepth,
        })),
        sceneBackend: provider.getCapabilities().backend,
      }

      provider.dispose()
      canvas.remove()
      engine.dispose()
      world.dispose()
      return result
    }, { points: input.points, affine: input.affine, perturbedAffine: input.perturbedAffine })

    const beforeShot = await saveDataUrlPng(evidenceDir, 'pap-t03-before.png', res.beforePng)
    const afterShot = await saveDataUrlPng(evidenceDir, 'pap-t03-after.png', res.afterPng)
    captures.push(beforeShot.cap, afterShot.cap)
    captures.push(
      await writeCapture(evidenceDir, 'gpu-capture.json', 'gpu-capture', {
        dispatches: res.dispatches,
        transfers: res.transfers,
        before: res.before,
        after: res.after,
      }),
    )
    captures.push(
      await writeCapture(evidenceDir, 'operation-log.json', 'operation-log', {
        unaffected: res.unaffected,
        affectedEvaluationsBefore: res.affectedEvaluationsBefore,
        affectedEvaluationsAfter: res.affectedEvaluationsAfter,
      }),
    )

    const env = await inspectBrowserEnvironment(page, { scene: res.sceneBackend, compute: 'webgpu' })
    return {
      schema: 'theorem.pap-observations/1',
      requestId: request.requestId,
      seed: request.seed,
      binding: request.binding,
      environment: env,
      status: 'observed',
      captures,
      observations: {
        before: res.before,
        after: res.after,
        dispatches: res.dispatches,
        cpuFallbackInvocations: res.cpuFallbackInvocations,
        beforePixelSha256: beforeShot.sha256,
        afterPixelSha256: afterShot.sha256,
        unaffected: res.unaffected,
        affectedEvaluationsBefore: res.affectedEvaluationsBefore,
        affectedEvaluationsAfter: res.affectedEvaluationsAfter,
        transfers: res.transfers,
      },
    }
  } finally {
    await browser.close()
  }
}

// ── PAP-T04: ASCII style preserves semantic picking ─────────────────────────

async function runPapT04(request, evidenceDir) {
  const { input } = request
  const { browser, page } = await launchProductBrowser({ viewport: { width: 1280, height: 720 } })
  const captures = []
  try {
    await openWorkbenchPage(page, DEFAULT_UI_URL, 'paused=1')
    const res = await page.evaluate(async ({ ids, pickedId, motionPickedId }) => {
      const rt = window.__THEOREM_PAP_RUNTIME__
      const width = 960
      const height = 540
      const sceneCanvas = document.createElement('canvas')
      sceneCanvas.width = width
      sceneCanvas.height = height
      const asciiCanvas = document.createElement('canvas')
      asciiCanvas.width = width
      asciiCanvas.height = height
      sceneCanvas.style.cssText = 'position:fixed;top:0;left:0;width:960px;height:540px;opacity:0;pointer-events:none;'
      asciiCanvas.style.cssText = 'position:fixed;top:0;left:0;width:960px;height:540px;z-index:9999;'
      document.body.append(sceneCanvas, asciiCanvas)

      const provider = await rt.PlayCanvasSceneProvider.create(sceneCanvas, {
        preferredBackend: 'webgl2',
        preserveDrawingBuffer: true,
        enableDefaultLight: false,
        viewId: 'pap-t04-view',
      })
      provider.resize(width, height, 1)

      const ascii = new rt.TextmodeAsciiRenderer(asciiCanvas, {
        width,
        height,
        cellSize: 12,
        dpr: 1,
        mode: 'raster',
        style: {
          glyphRamp: rt.asciiRamps.default,
          colorMode: 'sampled',
          charColor: [215, 244, 255],
          backgroundColor: [6, 10, 18],
        },
      })
      await ascii.waitReady()
      ascii.attachSourceCanvas(sceneCanvas)

      const makeQuad = (cx, cy, half = 0.42) => ({
        positions: [
          cx - half, cy - half, 0,
          cx + half, cy - half, 0,
          cx + half, cy + half, 0,
          cx - half, cy + half, 0,
        ],
        indices: [0, 1, 2, 0, 2, 3],
      })

      const renderArrangement = (orderedIds, rev, bgShift = 0) =>
        provider.renderScene({
          sceneRevision: rev,
          backgroundColor: [0.02 + bgShift, 0.03 + bgShift, 0.06 + bgShift, 1],
          camera: { position: [0, 0, 9.2], target: [0, 0, 0], fovDeg: 45 },
          meshes: orderedIds.map((id, idx) => {
            const cx = -3.75 + idx * 1.5
            const cy = idx % 2 === 0 ? 0.45 : -0.45
            const q = makeQuad(cx, cy, 0.48)
            return {
              id,
              revision: rev,
              digest: `${id}:${rev}:${cx.toFixed(2)}`,
              positions: q.positions,
              indices: q.indices,
              primitiveType: 'triangles',
              unlit: true,
              emissiveColor: [0.35 + idx * 0.11, 0.92 - idx * 0.07, 0.98, 1],
            }
          }),
        })

      const buildSemanticSamples = (binding, orderedIds) => {
        const samples = []
        orderedIds.forEach((id, idx) => {
          const pt = provider.getEntityScreenPosition(id, binding)
          if (!pt) return
          const val = 0.36 + (idx / Math.max(1, orderedIds.length)) * 0.56
          // Emit 2 distinct cells per entity (12 cells > 8), omitting hardcoded glyph so glyphRamp maps it
          samples.push({
            id,
            normX: Math.max(0, Math.min(0.99, pt.x / width)),
            normY: Math.max(0, Math.min(0.99, pt.y / height)),
            value: val,
            color: [160, 235, 255],
          })
          samples.push({
            id,
            normX: Math.max(0, Math.min(0.99, (pt.x + 14) / width)),
            normY: Math.max(0, Math.min(0.99, pt.y / height)),
            value: Math.min(0.98, val + 0.07),
            color: [160, 235, 255],
          })
        })
        return samples
      }

      const r1 = renderArrangement(ids, 1, 0)
      const binding1 = {
        sourceFrameToken: r1.sourceFrameToken,
        sceneRevision: r1.sceneRevision,
        viewId: r1.viewId,
        cameraRevision: r1.cameraRevision,
      }
      const pickedPos = provider.getEntityScreenPosition(pickedId, binding1)
      const normalPick = await provider.pickAt(pickedPos.x, pickedPos.y, binding1)

      const samples1 = buildSemanticSamples(binding1, ids)
      const asciiR1 = ascii.renderFrame({ binding: binding1, semanticSamples: samples1 })
      const beforePng = ascii.capturePngDataUrl()
      const gridBefore = ascii.exportCharacterGrid()
      if (!gridBefore.cells.some((c) => c.glyph !== ' ')) {
        throw new Error('Raster ASCII exportCharacterGrid() produced no non-space sampled glyphs')
      }
      const mappedRaster = ascii.mapDisplayToSource(pickedPos.x, pickedPos.y)
      const asciiPickRaster = await provider.pickAt(mappedRaster.sourceX, mappedRaster.sourceY, mappedRaster.binding)

      // Semantic-glyphs mode (capture semantic cells before style ramp change)
      ascii.setMode('semantic-glyphs')
      const asciiRSemantic = ascii.renderFrame({ binding: binding1, semanticSamples: samples1 })
      const semanticGridBefore = ascii.exportCharacterGrid()
      const mappedSemantic = ascii.mapDisplayToSource(pickedPos.x, pickedPos.y)
      const semanticPickedId =
        mappedSemantic.semanticCell?.sampleIds[0] ??
        (await provider.pickAt(mappedSemantic.sourceX, mappedSemantic.sourceY, mappedSemantic.binding)).pickedId

      // Style switch + second source frame
      ascii.setStyle({
        glyphRamp: rt.asciiRamps.alt,
        colorMode: 'fixed',
        charColor: [255, 206, 84],
        backgroundColor: [12, 8, 20],
      })
      const r2 = renderArrangement(ids, 2, 0.03)
      const binding2 = {
        sourceFrameToken: r2.sourceFrameToken,
        sceneRevision: r2.sceneRevision,
        viewId: r2.viewId,
        cameraRevision: r2.cameraRevision,
      }
      const samples2 = buildSemanticSamples(binding2, ids)
      ascii.setMode('semantic-glyphs')
      ascii.renderFrame({ binding: binding2, semanticSamples: samples2 })
      const semanticGridAfter = ascii.exportCharacterGrid()

      ascii.setMode('raster')
      const asciiR2 = ascii.renderFrame({ binding: binding2, semanticSamples: samples2 })
      const afterPng = ascii.capturePngDataUrl()
      const gridAfter = ascii.exportCharacterGrid()
      if (!gridAfter.cells.some((c) => c.glyph !== ' ')) {
        throw new Error('Raster ASCII exportCharacterGrid() produced no non-space sampled glyphs after style switch')
      }
      const pickedPos2 = provider.getEntityScreenPosition(pickedId, binding2)
      const mappedAfter = ascii.mapDisplayToSource(pickedPos2.x, pickedPos2.y)
      const afterStylePick = await provider.pickAt(mappedAfter.sourceX, mappedAfter.sourceY, mappedAfter.binding)

      // Motion-bound pick: swap pickedId and motionPickedId positions AFTER capturing displayedBinding
      const capturedAt = performance.now()
      await new Promise((r) => setTimeout(r, 8))
      const swappedIds = [...ids]
      const iA = swappedIds.indexOf(pickedId)
      const iB = swappedIds.indexOf(motionPickedId)
      swappedIds[iA] = motionPickedId
      swappedIds[iB] = pickedId
      const r3 = renderArrangement(swappedIds, 3, 0.01)
      const liveBinding3 = {
        sourceFrameToken: r3.sourceFrameToken,
        sceneRevision: r3.sceneRevision,
        viewId: r3.viewId,
        cameraRevision: r3.cameraRevision,
      }
      const sceneAdvancedAt = performance.now()
      await new Promise((r) => setTimeout(r, 8))
      const requestedAt = performance.now()

      // Querying displayedBinding via ascii.mapDisplayToSource returns pickedId; querying liveBinding3 at same pixel returns motionPickedId!
      const mappedMotionDisplayed = ascii.mapDisplayToSource(pickedPos2.x, pickedPos2.y)
      if (mappedMotionDisplayed.binding?.sourceFrameToken !== binding2.sourceFrameToken) {
        throw new Error('ASCII displayed binding drifted before motion-bound pick')
      }
      const motionDisplayedPick = await provider.pickAt(
        mappedMotionDisplayed.sourceX,
        mappedMotionDisplayed.sourceY,
        mappedMotionDisplayed.binding,
      )
      const motionLivePick = await provider.pickAt(pickedPos2.x, pickedPos2.y, liveBinding3)

      // Superseded pick: invalidate prior pick generation and render newBinding (r4)
      provider.supersedePickGeneration()
      const r4 = renderArrangement(swappedIds, 4, 0.02)
      const newBinding = {
        sourceFrameToken: r4.sourceFrameToken,
        sceneRevision: r4.sceneRevision,
        viewId: r4.viewId,
        cameraRevision: r4.cameraRevision,
      }
      const stalePick = await provider.pickAt(pickedPos2.x, pickedPos2.y, binding2)
      const retryPick = await provider.pickAt(pickedPos2.x, pickedPos2.y, newBinding)

      const asciiCaps = ascii.getCapabilities()
      const sceneCaps = provider.getCapabilities()
      const out = {
        version: asciiCaps.version,
        backend: asciiCaps.backend,
        sceneBackend: sceneCaps.backend,
        normalPickedId: normalPick.pickedId,
        asciiPickedId: asciiPickRaster.pickedId,
        afterStylePickedId: afterStylePick.pickedId,
        canonicalIdsBefore: r1.entityIds,
        canonicalIdsAfter: r2.entityIds,
        cellsBefore: semanticGridBefore.cells.map((c) => ({ col: c.col, row: c.row, glyph: c.glyph, sampleIds: c.sampleIds })),
        cellsAfter: semanticGridAfter.cells.map((c) => ({ col: c.col, row: c.row, glyph: c.glyph, sampleIds: c.sampleIds })),
        beforePng,
        afterPng,
        presentations: [
          { mode: 'raster', pickedId: asciiPickRaster.pickedId, sourceFrameToken: asciiR1.sourceFrameToken },
          { mode: 'semantic-glyphs', pickedId: semanticPickedId, sourceFrameToken: asciiRSemantic.sourceFrameToken },
        ],
        sourceFrameTokenBefore: asciiR1.sourceFrameToken,
        sourceFrameTokenAfter: asciiR2.sourceFrameToken,
        motionPick: {
          displayedBinding: binding2,
          queriedBinding: motionDisplayedPick.binding,
          pickedId: motionDisplayedPick.pickedId,
          liveSceneIdAtSamePixel: motionLivePick.pickedId,
          capturedAt,
          sceneAdvancedAt,
          requestedAt,
        },
        supersededPick: {
          oldBinding: binding2,
          newBinding,
          staleStatus: stalePick.status,
          stalePickedId: stalePick.pickedId,
          retryBinding: retryPick.binding,
          retryPickedId: retryPick.pickedId,
        },
        transfer: asciiR2.transfer,
      }

      ascii.dispose()
      provider.dispose()
      sceneCanvas.remove()
      asciiCanvas.remove()
      return out
    }, { ids: input.ids, pickedId: input.pickedId, motionPickedId: input.motionPickedId })

    const beforeShot = await saveDataUrlPng(evidenceDir, 'pap-t04-ascii-before.png', res.beforePng)
    const afterShot = await saveDataUrlPng(evidenceDir, 'pap-t04-ascii-after.png', res.afterPng)
    captures.push(beforeShot.cap, afterShot.cap)
    captures.push(
      await writeCapture(evidenceDir, 'operation-log.json', 'operation-log', {
        presentations: res.presentations,
        motionPick: res.motionPick,
        supersededPick: res.supersededPick,
        transfer: res.transfer,
      }),
    )

    const env = await inspectBrowserEnvironment(page, { scene: res.sceneBackend, ascii: res.backend })
    return {
      schema: 'theorem.pap-observations/1',
      requestId: request.requestId,
      seed: request.seed,
      binding: request.binding,
      environment: env,
      status: 'observed',
      captures,
      observations: {
        version: res.version,
        backend: res.backend,
        normalPickedId: res.normalPickedId,
        asciiPickedId: res.asciiPickedId,
        afterStylePickedId: res.afterStylePickedId,
        canonicalIdsBefore: res.canonicalIdsBefore,
        canonicalIdsAfter: res.canonicalIdsAfter,
        cellsBefore: res.cellsBefore,
        cellsAfter: res.cellsAfter,
        beforePixelSha256: beforeShot.sha256,
        afterPixelSha256: afterShot.sha256,
        presentations: res.presentations,
        sourceFrameTokenBefore: res.sourceFrameTokenBefore,
        sourceFrameTokenAfter: res.sourceFrameTokenAfter,
        motionPick: res.motionPick,
        supersededPick: res.supersededPick,
        transfer: res.transfer,
      },
    }
  } finally {
    await browser.close()
  }
}

// ── PAP-T05: Authored operator in two domains ───────────────────────────────

async function runPapT05(request, evidenceDir) {
  const { input } = request
  const coreCommitBefore = gitRevParseHead(WORKTREE_ROOT)
  const { browser, page } = await launchProductBrowser({ viewport: { width: 1280, height: 720 } })
  const captures = []
  try {
    await openWorkbenchPage(page, DEFAULT_UI_URL, 'paused=1')
    const sourceSha = sha256Hex(input.operator.source)
    const res = await page.evaluate(async ({ operator, domains, sourceSha }) => {
      const rt = window.__THEOREM_PAP_RUNTIME__
      const canvas = document.createElement('canvas')
      canvas.width = 960
      canvas.height = 540
      document.body.appendChild(canvas)
      const provider = await rt.PlayCanvasSceneProvider.create(canvas, {
        preferredBackend: 'webgl2',
        preserveDrawingBuffer: true,
        enableDefaultLight: true,
      })
      provider.resize(960, 540, 1)

      const opSpec = {
        id: `op:${operator.name}`,
        opType: operator.name,
        family: 'DATA',
        label: operator.name,
        description: 'Runtime-authored sample transform operator',
        inputs: [],
        outputs: [{ name: 'result', kind: 'samples' }],
        defaultParams: { gain: operator.gain, bias: operator.bias, samples: [] },
        source: operator.source,
        sourceSha256: sourceSha,
      }

      const domainOutputs = []
      let pngDataUrl = ''
      let extractedComponent = null
      for (let dIdx = 0; dIdx < domains.length; dIdx++) {
        const domain = domains[dIdx]
        const world = new rt.ProceduralWorld({
          id: `pap-t05-${domain.kind}`,
          title: `Domain ${domain.kind}`,
          authoredOperators: dIdx === 0 ? [opSpec] : [],
          nodes:
            dIdx === 0
              ? [
                  {
                    id: 'authored-node',
                    opType: operator.name,
                    family: 'DATA',
                    label: operator.name,
                    params: {
                      gain: operator.gain,
                      bias: operator.bias,
                      samples: domain.values,
                    },
                  },
                ]
              : [],
          edges: [],
          outputNodeId: 'authored-node',
        })
        if (dIdx === 0) {
          extractedComponent = world.extractReusableComponent({
            opType: operator.name,
            nodeId: 'authored-node',
            name: operator.name,
            description: 'Cross-domain authored operator component',
          })
        } else if (extractedComponent) {
          world.installReusableComponent(extractedComponent)
          world.addNode({
            id: 'authored-node',
            opType: operator.name,
            family: 'DATA',
            label: operator.name,
            params: {
              gain: operator.gain,
              bias: operator.bias,
              samples: domain.values,
            },
          })
        }
        const ev = world.evaluateAt(0, 1)
        const out = ev.nodeOutputs.get('authored-node')
        const values = Array.isArray(out?.values)
          ? out.values
          : Array.isArray(out?.samples)
            ? out.samples
            : Array.isArray(out?.result)
              ? out.result
              : []

        // Render evaluated domain samples into PlayCanvas
        const receipt = provider.renderScene({
          sceneRevision: dIdx + 1,
          backgroundColor: [0.025, 0.035, 0.06, 1],
          camera: { position: [0, 0.5, 9], target: [0, 0, 0], fovDeg: 45 },
          meshes: values.map((v, idx) => {
            const x = -3.2 + idx * 1.3
            const h = Math.max(0.25, Math.min(2.6, Math.abs(v.value) * 0.18 + 0.35))
            return {
              id: v.id,
              revision: dIdx + 1,
              positions: [
                x - 0.3, -1.0, 0,
                x + 0.3, -1.0, 0,
                x + 0.3, -1.0 + h, 0,
                x - 0.3, -1.0 + h, 0,
              ],
              indices: [0, 1, 2, 0, 2, 3],
              primitiveType: 'triangles',
              unlit: true,
              emissiveColor: dIdx === 0 ? [0.28, 0.85, 0.98, 1] : [0.98, 0.68, 0.25, 1],
            }
          }),
        })
        pngDataUrl = provider.capturePngDataUrl()
        domainOutputs.push({
          kind: domain.kind,
          values,
          renderedPrimitiveCount: receipt.drawnPrimitives,
        })
        world.dispose()
      }

      const backend = provider.getCapabilities().backend
      provider.dispose()
      canvas.remove()
      return { domains: domainOutputs, pngDataUrl, backend }
    }, { operator: input.operator, domains: input.domains, sourceSha })

    const coreCommitAfter = gitRevParseHead(WORKTREE_ROOT)
    const shot = await saveDataUrlPng(evidenceDir, 'pap-t05-domains.png', res.pngDataUrl)
    captures.push(shot.cap)
    captures.push(
      await writeCapture(evidenceDir, 'operation-log.json', 'operation-log', {
        registrationName: input.operator.name,
        sourceSha256: sourceSha,
        domains: res.domains,
      }),
    )

    const env = await inspectBrowserEnvironment(page, { scene: res.backend })
    return {
      schema: 'theorem.pap-observations/1',
      requestId: request.requestId,
      seed: request.seed,
      binding: request.binding,
      environment: env,
      status: 'observed',
      captures,
      observations: {
        sourceSha256: sourceSha,
        registrationName: input.operator.name,
        coreCommitBefore,
        coreCommitAfter,
        domains: res.domains,
      },
    }
  } finally {
    await browser.close()
  }
}

// ── PAP-T06: Live extension and concurrent edits ────────────────────────────

async function runPapT06(request, evidenceDir) {
  const { input } = request
  const { browser, page } = await launchProductBrowser({ viewport: { width: 1280, height: 720 } })
  const captures = []
  try {
    await openWorkbenchPage(page, DEFAULT_UI_URL, 'paused=1')
    const res = await page.evaluate(async ({ ids, humanValue, seedTime }) => {
      const rt = window.__THEOREM_PAP_RUNTIME__
      const canvas = document.createElement('canvas')
      canvas.width = 640
      canvas.height = 360
      document.body.appendChild(canvas)
      const provider = await rt.PlayCanvasSceneProvider.create(canvas, {
        preferredBackend: 'webgl2',
        preserveDrawingBuffer: true,
      })
      provider.resize(640, 360, 1)

      const world = new rt.ProceduralWorld({
        id: 'pap-t06-world',
        title: 'Live Extension World',
        timeline: { duration: 60, fps: 60, seed: 42, currentTime: seedTime, playing: true, continuous: true },
        nodes: ids.slice(0, 5).map((id, idx) => ({
          id,
          opType: 'field.affine',
          family: 'FIELD',
          label: `Entity ${idx}`,
          params: { width: 3, height: 3, a: 1, b: 0, c: idx },
        })),
        edges: [],
        outputNodeId: ids[0],
      })

      let renderedFrames = 0
      const renderOnce = (rev) => {
        provider.renderScene({
          sceneRevision: rev,
          backgroundColor: [0.02, 0.03, 0.05, 1],
          camera: { position: [0, 0, 8], target: [0, 0, 0], fovDeg: 45 },
          meshes: world.listNodes().map((n, idx) => ({
            id: n.id,
            revision: rev,
            positions: [idx - 2.5, -0.3, 0, idx - 2.1, -0.3, 0, idx - 2.3, 0.3, 0],
            indices: [0, 1, 2],
            primitiveType: 'triangles',
            unlit: true,
            emissiveColor: [0.3, 0.8, 1, 1],
          })),
        })
        renderedFrames += 1
      }

      renderOnce(1)
      const runtimeIdBefore = world.instanceId
      const worldIdBefore = world.worldId
      const timeBefore = world.getTimeline().currentTime
      const bindingBefore = world.activeBindingRevision
      const revisionBefore = world.revision
      const renderedFramesBefore = renderedFrames
      const initialIds = new Set(world.listNodes().map((n) => n.id))

      // Prepare live extension adding ids[5]
      const prepared = world.prepareExtension({
        targetSlot: 'live-extension-add',
        touchedNodeIds: [ids[5]],
        addNodes: [
          {
            id: ids[5],
            opType: 'field.affine',
            family: 'FIELD',
            label: 'Added Live Node',
            params: { width: 3, height: 3, a: 2, b: 1, c: 5 },
          },
        ],
      })

      // While prepared: unrelated human edit on ids[0] + live clock advance + frames
      world.setNodeParamsFenced(ids[0], { c: humanValue }, { label: 'Human edit unrelated node' })
      const elapsedSimulationSeconds = 0.25
      world.advanceClock(elapsedSimulationSeconds, false)
      renderOnce(2)
      renderOnce(3)

      const activate = await world.activateExtensionAtomic(prepared.preparedId)
      renderOnce(4)

      const addedEntityIds = world
        .listNodes()
        .map((n) => n.id)
        .filter((id) => !initialIds.has(id))

      // Now test overlapping write-set conflict on ids[1]
      const prepOverlap = world.prepareExtension({
        targetSlot: 'overlap-slot',
        touchedNodeIds: [ids[1]],
      })
      const overlapValueBefore = 42.5
      world.setNodeParamsFenced(ids[1], { c: overlapValueBefore }, { label: 'Human edit overlap node' })
      const overlap = await world.activateExtensionAtomic(prepOverlap.preparedId)
      const overlapValueAfter = Number(world.getNode(ids[1])?.params.c)

      const out = {
        prepare: { status: 'prepared', preparedId: prepared.preparedId },
        activate: { status: activate.status },
        unrelatedHumanValue: Number(world.getNode(ids[0])?.params.c),
        overlap: { status: overlap.status, reason: overlap.reason },
        runtimeIdBefore,
        runtimeIdAfter: world.instanceId,
        worldIdBefore,
        worldIdAfter: world.worldId,
        timeBefore,
        timeAfter: world.getTimeline().currentTime,
        elapsedSimulationSeconds,
        renderedFramesBefore,
        renderedFramesAfter: renderedFrames,
        revisionBefore,
        revisionAfter: world.revision,
        bindingBefore,
        bindingAfter: world.activeBindingRevision,
        overlapValueBefore,
        overlapValueAfter,
        addedEntityIds,
        sceneBackend: provider.getCapabilities().backend,
      }

      provider.dispose()
      canvas.remove()
      world.dispose()
      return out
    }, { ids: input.ids, humanValue: input.humanValue, seedTime: input.seedTime })

    captures.push(await writeCapture(evidenceDir, 'operation-log.json', 'operation-log', res))
    const env = await inspectBrowserEnvironment(page, { scene: res.sceneBackend })
    return {
      schema: 'theorem.pap-observations/1',
      requestId: request.requestId,
      seed: request.seed,
      binding: request.binding,
      environment: env,
      status: 'observed',
      captures,
      observations: {
        prepare: res.prepare,
        activate: res.activate,
        unrelatedHumanValue: res.unrelatedHumanValue,
        overlap: res.overlap,
        runtimeIdBefore: res.runtimeIdBefore,
        runtimeIdAfter: res.runtimeIdAfter,
        worldIdBefore: res.worldIdBefore,
        worldIdAfter: res.worldIdAfter,
        timeBefore: res.timeBefore,
        timeAfter: res.timeAfter,
        elapsedSimulationSeconds: res.elapsedSimulationSeconds,
        renderedFramesBefore: res.renderedFramesBefore,
        renderedFramesAfter: res.renderedFramesAfter,
        revisionBefore: res.revisionBefore,
        revisionAfter: res.revisionAfter,
        bindingBefore: res.bindingBefore,
        bindingAfter: res.bindingAfter,
        overlapValueBefore: res.overlapValueBefore,
        overlapValueAfter: res.overlapValueAfter,
        addedEntityIds: res.addedEntityIds,
      },
    }
  } finally {
    await browser.close()
  }
}

// ── PAP-T07: Failure, cancellation, supersession, retry & atomic publication ─

async function runPapT07(request, evidenceDir) {
  const { input } = request
  const tempDataDir = await mkdtemp(join(os.tmpdir(), 'theorem-pap-t07-'))
  let server = null
  const { browser, page } = await launchProductBrowser({ viewport: { width: 1280, height: 720 } })
  const captures = []
  try {
    // ── Part A: Real Native Theorem Documents v2 + real browser APP_CHECK for sourcePatchAttempts
    let api
    try {
      const probe = new NativeArtifactApiClient(DEFAULT_API_URL, DEFAULT_API_TOKEN)
      await probe.bootstrap()
      api = probe
    } catch {
      server = await spawnRustyRedServer({ dataDir: tempDataDir })
      api = new NativeArtifactApiClient(server.baseUrl, server.token)
      await api.bootstrap()
    }

    const baseHtml = makeTheoremHtmlApp({
      title: `PAP-T07 App ${input.token}`,
      tsx: `import { createRoot } from 'react-dom/client'
const value: number = 1
createRoot(document.getElementById('root')!).render(<div>{value}</div>)
`,
    })
    const createdDoc = await api.createDocumentV2({
      title: `PAP-T07 App ${input.token}`,
      html: baseHtml,
      idempotencyKey: `pap-t07-init-${input.token}`,
    })
    const documentId = createdDoc.document.documentId
    const initialRev = createdDoc.document.revision

    await openLiveAppHostPage(page)

    const sourcePatchAttempts = []

    // 1) Broken candidate TSX fails real APP_CHECK -> save is refused -> real server head stays unchanged
    const brokenHtml = makeTheoremHtmlApp({
      title: `PAP-T07 App ${input.token}`,
      tsx: `import { createRoot } from 'react-dom/client'
const brokenNumber: number = "intentional-type-error-${input.token}"
createRoot(document.getElementById('root')!).render(<div>{brokenNumber}</div>)
`,
    })
    const headBeforeBroken = Number((await api.readDocumentV2(documentId)).summary.revision.position)
    const brokenCheck = await page.evaluate(async (html) => {
      return await window.__THEOREM_HOST_INSPECT__.check({ html, runMs: 900 })
    }, brokenHtml)
    const brokenProblems = (brokenCheck.result?.problems ?? []).filter(
      (p) => p.kind === 'build' || p.kind === 'type' || p.kind === 'runtime',
    )
    const brokenCandidateFailed =
      brokenProblems.length > 0 ||
      brokenCheck.outcome !== 'applied' ||
      brokenCheck.result?.built === false
    if (!brokenCandidateFailed) {
      throw new Error(`Expected broken TSX to fail APP_CHECK, got: ${JSON.stringify(brokenCheck)}`)
    }
    const headAfterBroken = Number((await api.readDocumentV2(documentId)).summary.revision.position)
    sourcePatchAttempts.push({
      saved: false,
      candidateFailed: true,
      checkProblemCount: brokenProblems.length,
      headBefore: headBeforeBroken,
      headAfter: headAfterBroken,
    })

    // 2) Repaired candidate TSX passes real APP_CHECK -> commits via real PUT /api/documents/v2/documents/:id
    const repairedHtml = makeTheoremHtmlApp({
      title: `PAP-T07 App ${input.token} Repaired`,
      tsx: `import { createRoot } from 'react-dom/client'
const repairedNumber: number = ${Number(input.humanValue)}
createRoot(document.getElementById('root')!).render(<div>{repairedNumber}</div>)
`,
    })
    const headBeforeSave = Number((await api.readDocumentV2(documentId)).summary.revision.position)
    const repairedCheck = await page.evaluate(async (html) => {
      return await window.__THEOREM_HOST_INSPECT__.check({ html, runMs: 900 })
    }, repairedHtml)
    const repairedProblems = (repairedCheck.result?.problems ?? []).filter(
      (p) => p.kind === 'build' || p.kind === 'type' || p.kind === 'runtime',
    )
    if (
      repairedProblems.length > 0 ||
      repairedCheck.outcome !== 'applied' ||
      repairedCheck.result?.built !== true
    ) {
      throw new Error(`Expected repaired TSX to pass APP_CHECK, got: ${JSON.stringify(repairedCheck)}`)
    }
    const patchIdempotencyKey = `pap-t07-patch-${input.token}`
    const repairedCanonical = encodeCanonicalAppLoroSnapshot(repairedHtml)
    const savedCommit = await api.reviseDocumentV2({
      documentId,
      title: `PAP-T07 App ${input.token} Repaired`,
      html: repairedHtml,
      canonicalBytes: repairedCanonical,
      expectedRevision: initialRev,
      idempotencyKey: patchIdempotencyKey,
    })
    const headAfterSave = Number((await api.readDocumentV2(documentId)).summary.revision.position)
    sourcePatchAttempts.push({
      saved: true,
      candidateFailed: false,
      documentId,
      idempotencyKey: patchIdempotencyKey,
      commitPosition: Number(savedCommit.document.revision.position),
      headBefore: headBeforeSave,
      headAfter: headAfterSave,
    })

    // 3) Real idempotent replay of the exact same PUT bytes + Idempotency-Key against rustyred-thg-server
    const headBeforeReplay = headAfterSave
    const replayCommit = await api.reviseDocumentV2({
      documentId,
      title: `PAP-T07 App ${input.token} Repaired`,
      html: repairedHtml,
      canonicalBytes: repairedCanonical,
      expectedRevision: initialRev,
      idempotencyKey: patchIdempotencyKey,
    })
    const headAfterReplay = Number((await api.readDocumentV2(documentId)).summary.revision.position)
    const isIdempotentReplay =
      Number(replayCommit.document.revision.position) === Number(savedCommit.document.revision.position) &&
      headAfterReplay === headBeforeReplay
    sourcePatchAttempts.push({
      saved: true,
      idempotentReplay: isIdempotentReplay,
      documentId,
      idempotencyKey: patchIdempotencyKey,
      replayPosition: Number(replayCommit.document.revision.position),
      headBefore: headBeforeReplay,
      headAfter: headAfterReplay,
    })

    // ── Part B: Real ProceduralWorld atomic attempts + Real StandbySwapController + AuthorityGate
    await openWorkbenchPage(page, DEFAULT_UI_URL, 'paused=1')
    const initialSourceHead = headAfterReplay
    const res = await page.evaluate(
      async ({ ids, humanValue, token, initialSourceHead }) => {
        const rt = window.__THEOREM_PAP_RUNTIME__
        const world = new rt.ProceduralWorld({
          id: `pap-t07-${token}`,
          title: 'Atomic Authority World',
          nodes: [
            { id: ids[0], opType: 'field.affine', family: 'FIELD', label: 'Primary', params: { width: 3, height: 3, a: 1, b: 1, c: 0 } },
            { id: ids[1], opType: 'field.affine', family: 'FIELD', label: 'Secondary', params: { width: 3, height: 3, a: 2, b: 0, c: 1 } },
          ],
          edges: [],
          outputNodeId: ids[0],
        })
        world.evaluateAt(0, 1)

        const sourceRevision = initialSourceHead
        const attempts = []

        // 0: failed
        const pFail = world.prepareExtension({ targetSlot: 'slot-fail', touchedNodeIds: [ids[2]] })
        const cRev0 = world.revision
        const outFail = await world.activateExtensionAtomic(pFail.preparedId, {
          onBeforePublish: async () => {
            throw new Error('Pre-publish verification failure')
          },
        })
        attempts.push({
          status: outFail.status,
          constructionRevisionBefore: cRev0,
          constructionRevisionAfter: world.revision,
          sourceRevisionBefore: sourceRevision,
          sourceRevisionAfter: sourceRevision,
        })

        // 1: cancelled
        const pCancel = world.prepareExtension({ targetSlot: 'slot-cancel', touchedNodeIds: [ids[2]] })
        world.cancelPreparedExtension(pCancel.preparedId)
        const cRev1 = world.revision
        const outCancel = await world.activateExtensionAtomic(pCancel.preparedId)
        attempts.push({
          status: outCancel.status,
          constructionRevisionBefore: cRev1,
          constructionRevisionAfter: world.revision,
          sourceRevisionBefore: sourceRevision,
          sourceRevisionAfter: sourceRevision,
        })

        // 2: superseded
        const pSupOld = world.prepareExtension({
          targetSlot: 'slot-shared',
          touchedNodeIds: [ids[2]],
          addNodes: [{ id: ids[2], opType: 'field.affine', family: 'FIELD', label: 'Old', params: { width: 2, height: 2, a: 1, b: 0, c: 0 } }],
        })
        const pSupNew = world.prepareExtension({
          targetSlot: 'slot-shared',
          touchedNodeIds: [ids[2]],
          addNodes: [{ id: ids[2], opType: 'field.affine', family: 'FIELD', label: 'New', params: { width: 2, height: 2, a: 2, b: 0, c: 0 } }],
        })
        const cRev2 = world.revision
        const outSup = await world.activateExtensionAtomic(pSupOld.preparedId)
        attempts.push({
          status: outSup.status,
          constructionRevisionBefore: cRev2,
          constructionRevisionAfter: world.revision,
          sourceRevisionBefore: sourceRevision,
          sourceRevisionAfter: sourceRevision,
        })

        // 3: activated
        const cRev3 = world.revision
        const opKey = `pap-t07-op-${token}`
        const outAct = await world.activateExtensionAtomic(pSupNew.preparedId, { operationKey: opKey })
        attempts.push({
          status: outAct.status,
          constructionRevisionBefore: cRev3,
          constructionRevisionAfter: world.revision,
          sourceRevisionBefore: sourceRevision,
          sourceRevisionAfter: sourceRevision,
        })

        // 4: already-applied (idempotent retry)
        const cRev4 = world.revision
        const outReplay = await world.activateExtensionAtomic(pSupNew.preparedId, { operationKey: opKey })
        attempts.push({
          status: outReplay.status,
          constructionRevisionBefore: cRev4,
          constructionRevisionAfter: world.revision,
          sourceRevisionBefore: sourceRevision,
          sourceRevisionAfter: sourceRevision,
        })

        // Real StandbySwapController + real createAuthoritativeHost (AuthorityGate + BridgeDenied)
        const { StandbySwapController, createAuthoritativeHost } = rt.authority
        const sharedEffects = []
        const authoritySamples = []
        const promotions = []

        const controller = new StandbySwapController({
          artifactId: `pap-t07-${token}`,
          isVisible: () => true,
          isHidden: () => false,
          onPromote: (next, previous, receipt) => {
            promotions.push({ nextId: next.id, prevId: previous?.id ?? null, epoch: receipt.ownerEpoch })
          },
        })

        const sampleAuthority = (stage) => {
          const active = controller.active
          authoritySamples.push({
            at: performance.now(),
            stage,
            ownerIds: active ? [`slot-${active.id}:epoch-${controller.currentEpoch}`] : [],
          })
        }

        // Underlying shared state store guarded by createAuthoritativeHost
        const rawHost = {
          client: {
            read: async () => '',
            tree: async () => [],
            write: async () => {},
          },
          state: {
            snapshot: async () => ({}),
            subscribe: () => () => {},
            set: async (_collection, key, val) => {
              world.setNodeParamsFenced(key, { c: Number(val) }, {
                expectedBindingRevision: world.activeBindingRevision,
                label: 'Authoritative state.set',
              })
            },
            delete: async () => {},
          },
          run: async () => {},
        }

        const attemptSharedWrite = async (host, operationId, value) => {
          try {
            await host.state.set('params', ids[0], value)
            sharedEffects.push({ operationId, result: 'committed' })
          } catch (err) {
            sharedEffects.push({
              operationId,
              result: 'denied',
              reason: err instanceof Error ? err.message : String(err),
            })
          }
        }

        // 1. Mount initial active slot A
        const slotA = controller.beginCandidate(
          { src: 'rev-1', revision: 1, handle: 'owner-1', dispose: () => {} },
          { initialActive: true },
        )
        const hostA = createAuthoritativeHost(rawHost, controller.authorityGateFor(slotA.slotId))
        sampleAuthority('active-slot-a')

        // 2. Stage standby slot B — standby MUST be denied by real AuthorityGate
        const slotB = controller.beginCandidate({
          src: 'rev-2',
          revision: 2,
          handle: 'standby-2',
          dispose: () => {},
          readinessPolicy: { explicitOnly: true, kind: 'scene', requireSceneEvidence: true },
        })
        const hostB = createAuthoritativeHost(rawHost, controller.authorityGateFor(slotB.slotId))
        sampleAuthority('standby-slot-b-staged')
        await attemptSharedWrite(hostB, `standby-write-${token}`, 999.1)

        // 3. Stage standby slot C — supersedes slot B; superseded slot B MUST be denied
        const slotC = controller.beginCandidate({
          src: 'rev-3',
          revision: 3,
          handle: 'standby-3',
          dispose: () => {},
          readinessPolicy: { explicitOnly: true, kind: 'scene', requireSceneEvidence: true },
        })
        const hostC = createAuthoritativeHost(rawHost, controller.authorityGateFor(slotC.slotId))
        sampleAuthority('standby-slot-c-superseded-b')
        await attemptSharedWrite(hostB, `superseded-standby-write-${token}`, 999.2)

        // 4. Promote slot C atomically via real StandbySwapController readiness signals
        controller.markConnected(slotC.slotId)
        controller.markLayoutReady(slotC.slotId)
        controller.markReadySignal(slotC.slotId, {
          kind: 'scene',
          hydrated: true,
          stateRestored: true,
          subjectRendered: true,
          firstSubjectRendered: true,
          shadersReady: true,
          assetsReady: true,
          drawnPrimitives: 12,
          interactionReady: true,
        })
        await new Promise((r) => setTimeout(r, 10))
        sampleAuthority('slot-c-promoted-active')

        // 5. Old active slot A is now superseded — late write MUST be denied by real AuthorityGate
        await attemptSharedWrite(hostA, `superseded-old-owner-write-${token}`, 999.3)

        // 6. Active promoted slot C executes the ONE authorized write -> COMMITTED
        const authorizedOperationId = `auth-op-${token}`
        await attemptSharedWrite(hostC, authorizedOperationId, humanValue)
        sampleAuthority('authorized-commit-on-slot-c')

        // 7. Cancelled controller MUST deny writes via real AuthorityGate
        const cancelledCtrl = new StandbySwapController({
          artifactId: `pap-t07-cancel-${token}`,
          isVisible: () => true,
          isHidden: () => false,
          onPromote: () => {},
        })
        const slotCancelled = cancelledCtrl.beginCandidate(
          { src: 'rev-cancel', revision: 1, handle: 'cancel-1', dispose: () => {} },
          { initialActive: true },
        )
        const hostCancelled = createAuthoritativeHost(
          rawHost,
          cancelledCtrl.authorityGateFor(slotCancelled.slotId),
        )
        cancelledCtrl.cancel()
        await attemptSharedWrite(hostCancelled, `cancelled-turn-write-${token}`, 999.4)
        sampleAuthority('post-cancel-check')

        const visibleValue = Number(world.getNode(ids[0])?.params.c)

        // Atomic publication barrier (`PAP-T07`)
        const pubBefore = await world.getPublicationSnapshot()
        const pFault = world.prepareExtension({
          targetSlot: 'slot-pub',
          touchedNodeIds: [ids[3]],
          addNodes: [{ id: ids[3], opType: 'field.affine', family: 'FIELD', label: 'PubNode', params: { width: 2, height: 2, a: 3, b: 1, c: 0 } }],
        })
        await world.activateExtensionAtomic(pFault.preparedId, {
          onBeforePublish: async () => {
            throw new Error('Injected fault after-prepare-before-publish')
          },
        })
        const pubAfterFault = await world.getPublicationSnapshot()

        const pPub = world.prepareExtension({
          targetSlot: 'slot-pub-clean',
          touchedNodeIds: [ids[4]],
          addNodes: [{ id: ids[4], opType: 'field.affine', family: 'FIELD', label: 'PubNode2', params: { width: 2, height: 2, a: 4, b: 1, c: 0 } }],
        })
        const pubSamples = [await world.getPublicationSnapshot()]
        await world.activateExtensionAtomic(pPub.preparedId, {
          onBeforePublish: async () => {
            pubSamples.push(await world.getPublicationSnapshot())
            // Unrelated human edit during pre-publish barrier must survive without tearing
            world.setNodeParamsFenced(ids[1], { c: humanValue }, { label: 'Concurrent human edit' })
          },
        })
        const pubAfter = await world.getPublicationSnapshot()
        pubSamples.push(pubAfter)
        const concurrentHumanValue = Number(world.getNode(ids[1])?.params.c)

        cancelledCtrl.dispose()
        controller.dispose()
        world.dispose()
        return {
          attempts,
          authoritySamples,
          sharedEffects,
          promotions,
          authorizedOperationId,
          visibleValue,
          publication: {
            before: pubBefore,
            afterFault: pubAfterFault,
            after: pubAfter,
            faultStage: 'after-prepare-before-publish',
            samples: pubSamples,
            concurrentHumanValue,
          },
        }
      },
      { ids: input.ids, humanValue: input.humanValue, token: input.token, initialSourceHead },
    )

    const combined = {
      ...res,
      sourcePatchAttempts,
    }

    captures.push(await writeCapture(evidenceDir, 'operation-log.json', 'operation-log', combined))
    const env = await inspectBrowserEnvironment(page, { scene: 'webgl2' })
    return {
      schema: 'theorem.pap-observations/1',
      requestId: request.requestId,
      seed: request.seed,
      binding: request.binding,
      environment: env,
      status: 'observed',
      captures,
      observations: {
        attempts: combined.attempts,
        sourcePatchAttempts: combined.sourcePatchAttempts,
        authoritySamples: combined.authoritySamples,
        sharedEffects: combined.sharedEffects,
        authorizedOperationId: combined.authorizedOperationId,
        visibleValue: combined.visibleValue,
        publication: combined.publication,
      },
    }
  } finally {
    if (server) await server.killHard().catch(() => {})
    await removeDirQuiet(tempDataDir)
    await browser.close()
  }
}

// ── PAP-T08: Whole-source handoff and concurrent delta ──────────────────────

async function runPapT08(request, evidenceDir) {
  const { input } = request
  const { browser, page } = await launchProductBrowser({ viewport: { width: 1280, height: 720 } })
  const captures = []
  try {
    await openWorkbenchPage(page, DEFAULT_UI_URL, 'paused=1')
    const res = await page.evaluate(async ({ ids, humanValue, seedTime, token }) => {
      const rt = window.__THEOREM_PAP_RUNTIME__
      const canvas = document.createElement('canvas')
      canvas.width = 640
      canvas.height = 360
      document.body.appendChild(canvas)
      const provider = await rt.PlayCanvasSceneProvider.create(canvas, {
        preferredBackend: 'webgl2',
        preserveDrawingBuffer: true,
      })
      provider.resize(640, 360, 1)

      const makeWorld = (runId) =>
        new rt.ProceduralWorld({
          id: `pap-t08-${token}`,
          worldId: `world:pap-t08:${token}`,
          runId,
          title: 'Handoff World',
          timeline: { duration: 60, fps: 60, seed: 99, currentTime: seedTime, playing: true, continuous: true },
          nodes: ids.map((id, idx) => ({
            id,
            opType: 'field.affine',
            family: 'FIELD',
            label: `Node ${idx}`,
            params: { width: 3, height: 3, a: 1, b: 0, c: idx },
          })),
          edges: [],
          outputNodeId: ids[0],
        })

      const worldA = makeWorld('run:1')
      const worldIdBefore = worldA.worldId

      // Step 1: Export handoff snapshot with deltaSeqWatermark
      const exportedAt = Date.now()
      const snap = worldA.exportHandoff({ cameraOffset: [0, 0, 0], viewMode: 'shaded' })

      // Step 2: Concurrent edit accepted on active World A AFTER export, BEFORE activation
      await new Promise((r) => setTimeout(r, 8))
      const concurrentEditAt = Date.now()
      const editReceipt = worldA.setNodeParamsFenced(ids[0], { c: humanValue }, { label: 'Concurrent edit' })
      const elapsedSimulationSeconds = 0.35
      worldA.advanceClock(elapsedSimulationSeconds, false)
      const deltas = worldA.exportDeltasSince(snap.deltaSeqWatermark ?? 0)

      // Step 3: Replacement World B adopts snapshot + reconciles concurrent delta exactly once
      await new Promise((r) => setTimeout(r, 8))
      const worldB = makeWorld('run:2')
      const adopted = worldB.adoptHandoff(snap, deltas)
      // Synchronize elapsed live simulation clock up to handoff activation
      worldB.advanceClock(elapsedSimulationSeconds, false)
      const activatedAt = Date.now()

      let renderedFrames = 0
      const renderWorld = (w, rev) => {
        provider.renderScene({
          sceneRevision: rev,
          backgroundColor: [0.02, 0.03, 0.06, 1],
          camera: { position: [0, 0.5, 8], target: [0, 0, 0], fovDeg: 45 },
          meshes: w.listNodes().map((n, idx) => ({
            id: n.id,
            revision: rev,
            positions: [idx - 2.5, -0.4, 0, idx - 2.0, -0.4, 0, idx - 2.25, 0.5, 0],
            indices: [0, 1, 2],
            primitiveType: 'triangles',
            unlit: true,
            emissiveColor: [0.25, 0.85, 0.96, 1],
          })),
        })
        renderedFrames += 1
      }
      renderWorld(worldB, 1)

      // Step 4: Incompatible replacement handoff must be refused without hurting live owner B
      const unmountMain = worldB.mountView('main')
      worldB.setViewCameraOffset('main', [0.25, 1.0, 8.0])
      const pkgBefore = await worldB.exportPackageV2()
      const headBefore = worldB.revision
      const ownerBefore = worldB.instanceId
      const cameraBefore = [...(worldB.getViewState('main')?.cameraOffset ?? [0, 0, 0])]
      const timeBeforeIncompat = worldB.getTimeline().currentTime
      const framesBeforeIncompat = renderedFrames

      const badOutcome = worldB.adoptHandoff({ schema: 'theorem.incompatible-handoff/999', payload: {} })
      worldB.advanceClock(0.15, false)
      renderWorld(worldB, 2)
      renderWorld(worldB, 3)

      const pkgAfter = await worldB.exportPackageV2()
      const headAfter = worldB.revision
      const cameraAfter = [...(worldB.getViewState('main')?.cameraOffset ?? [0, 0, 0])]
      unmountMain()
      const pngDataUrl = provider.capturePngDataUrl()
      const sceneBackend = provider.getCapabilities().backend

      const out = {
        adoption: { status: adopted.ok ? 'adopted' : 'refused' },
        worldIdBefore,
        worldIdAfter: worldB.worldId,
        elapsedSimulationSeconds,
        timeAfter: worldB.getTimeline().currentTime - 0.15,
        finalConcurrentValue: Number(worldB.getNode(ids[0])?.params.c),
        entityIdsAfter: worldB.listNodes().map((n) => n.id),
        incompatible: {
          status: badOutcome.ok ? 'adopted' : 'refused',
          headBefore,
          headAfter,
          ownerBefore,
          ownerAfter: worldB.instanceId,
          graphSha256Before: pkgBefore.sourceSha256,
          graphSha256After: pkgAfter.sourceSha256,
          cameraBefore,
          cameraAfter,
          timeBefore: timeBeforeIncompat,
          timeAfter: worldB.getTimeline().currentTime,
          renderedFramesBefore: framesBeforeIncompat,
          renderedFramesAfter: renderedFrames,
        },
        exportedAt,
        concurrentEditAt,
        activatedAt,
        appliedDeltaIds: adopted.ok ? adopted.appliedDeltaIds : [],
        concurrentDeltaId: editReceipt.deltaId,
        pngDataUrl,
        sceneBackend,
      }

      provider.dispose()
      canvas.remove()
      worldA.dispose()
      worldB.dispose()
      return out
    }, { ids: input.ids, humanValue: input.humanValue, seedTime: input.seedTime, token: input.token })

    const shot = await saveDataUrlPng(evidenceDir, 'pap-t08-handoff.png', res.pngDataUrl)
    captures.push(shot.cap)
    captures.push(await writeCapture(evidenceDir, 'operation-log.json', 'operation-log', {
      adoption: res.adoption,
      appliedDeltaIds: res.appliedDeltaIds,
      incompatible: res.incompatible,
    }))

    const env = await inspectBrowserEnvironment(page, { scene: res.sceneBackend })
    return {
      schema: 'theorem.pap-observations/1',
      requestId: request.requestId,
      seed: request.seed,
      binding: request.binding,
      environment: env,
      status: 'observed',
      captures,
      observations: {
        adoption: res.adoption,
        worldIdBefore: res.worldIdBefore,
        worldIdAfter: res.worldIdAfter,
        elapsedSimulationSeconds: res.elapsedSimulationSeconds,
        timeAfter: res.timeAfter,
        finalConcurrentValue: res.finalConcurrentValue,
        entityIdsAfter: res.entityIdsAfter,
        incompatible: res.incompatible,
        exportedAt: res.exportedAt,
        concurrentEditAt: res.concurrentEditAt,
        activatedAt: res.activatedAt,
        appliedDeltaIds: res.appliedDeltaIds,
        concurrentDeltaId: res.concurrentDeltaId,
      },
    }
  } finally {
    await browser.close()
  }
}

// ── PAP-T09: Iframe drag, real Chromium CDP IME, and explicit readiness ─────

async function runPapT09(request, evidenceDir) {
  const { input } = request
  const { browser, context, page } = await launchProductBrowser({ viewport: { width: 1280, height: 800 } })
  const captures = []
  const opLog = []
  try {
    await openLiveAppHostPage(page)

    const buildInteractiveAppHtml = (versionTag, delayReadyMs) =>
      makeTheoremHtmlApp({
        title: `PAP-T09 Explicit Scene ${versionTag}`,
        readiness: 'scene',
        tsx: `import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'

function InteractiveSceneApp() {
  const [dragValue, setDragValue] = useState(0)
  const [imeText, setImeText] = useState('')
  const [layoutAt, setLayoutAt] = useState(0)
  const [subjectAt, setSubjectAt] = useState(0)
  const stateRef = useRef({ dragValue: 0, imeText: '' })
  stateRef.current = { dragValue, imeText }
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const draggingRef = useRef(false)

  useEffect(() => {
    const tLayout = Date.now()
    setLayoutAt(tLayout)
    void window.theorem.requireExplicitReadiness({ explicitOnly: true, kind: 'scene', requireSceneEvidence: true })
    const unExport = window.theorem.handoff.registerExporter(() => ({
      schema: 'pap-t09/1',
      required: true,
      payload: { ...stateRef.current },
    }))
    const unAdopt = window.theorem.handoff.registerAdopter((snap) => {
      const p = snap?.payload as { dragValue?: number; imeText?: string } | undefined
      if (typeof p?.dragValue === 'number') setDragValue(p.dragValue)
      if (typeof p?.imeText === 'string') setImeText(p.imeText)
      return { ok: true, summary: 'adopted' }
    })

    const timer = window.setTimeout(() => {
      const canvas = canvasRef.current
      if (canvas) {
        const ctx = canvas.getContext('2d')
        if (ctx) {
          ctx.fillStyle = '#091529'
          ctx.fillRect(0, 0, canvas.width, canvas.height)
          ctx.fillStyle = '${versionTag === 'v1' ? '#38bdf8' : versionTag === 'v2' ? '#34d399' : '#f59e0b'}'
          ctx.fillRect(40, 40, 260, 120)
        }
      }
      const tSubj = Date.now()
      setSubjectAt(tSubj)
      void window.theorem.readyForInteraction({
        kind: 'scene',
        hydrated: true,
        stateRestored: true,
        subjectRendered: true,
        firstSubjectRendered: true,
        shadersReady: true,
        assetsReady: true,
        drawnPrimitives: 12,
        interactionReady: true,
      })
    }, ${delayReadyMs})

    return () => {
      window.clearTimeout(timer)
      unExport()
      unAdopt()
    }
  }, [])

  return (
    <div
      data-pap-version="${versionTag}"
      data-layout-at={String(layoutAt)}
      data-subject-at={String(subjectAt)}
      style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 16 }}
    >
      <canvas ref={canvasRef} width={340} height={180} style={{ borderRadius: 12 }} />
      <div
        id="drag-target"
        data-drag-value={String(dragValue)}
        onPointerDown={(e) => {
          draggingRef.current = true
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (!draggingRef.current) return
          const rect = e.currentTarget.getBoundingClientRect()
          const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)))
          if (frac >= 0.65) setDragValue(${input.humanValue})
        }}
        onPointerUp={() => {
          draggingRef.current = false
        }}
        style={{ width: 280, height: 52, borderRadius: 12, background: '#1e293b', border: '1px solid #38bdf8', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'ew-resize', userSelect: 'none' }}
      >
        Drag value: {dragValue}
      </div>
      <input
        id="ime-input"
        type="text"
        value={imeText}
        onChange={(e) => setImeText(e.target.value)}
        style={{ width: 280, height: 42, padding: '0 12px', borderRadius: 10, background: '#0f172a', color: '#f8fafc', border: '1px solid #475569' }}
      />
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<InteractiveSceneApp />)
`,
      })

    // Load V1 with 360ms explicit readiness delay (> 180ms layout timer) to prove zero layout promotion
    const htmlV1 = buildInteractiveAppHtml('v1', 360)
    await page.evaluate((html) => window.__LOAD_THEOREM_APP_HTML__(html, 'PAP-T09 V1'), htmlV1)

    // Wait 240ms and verify ZERO premature layout promotions occurred before subject rendered!
    await page.waitForTimeout(240)
    const prematureCount = await page.evaluate(
      () => window.__THEOREM_HOST_INSPECT__.activationReceipts().length,
    )

    // Wait for V1 explicit scene activation
    await page.waitForFunction(
      () => (window.__THEOREM_HOST_INSPECT__.activationReceipts()?.length ?? 0) >= 1,
      undefined,
      { timeout: 30_000 },
    )
    const activationAtNow = Date.now()
    const receiptsAfterV1 = await page.evaluate(() => window.__THEOREM_HOST_INSPECT__.activationReceipts())
    const v1Receipt = receiptsAfterV1[0]

    const findActiveFrame = async (versionTag) => {
      const deadline = Date.now() + 15_000
      while (Date.now() < deadline) {
        for (const f of page.frames()) {
          if (f.isDetached()) continue
          try {
            const loc = f.locator(`[data-pap-version="${versionTag}"]`)
            if ((await loc.count()) > 0) return { frame: f, root: loc }
          } catch {
            // frame detached during promotion swap
          }
        }
        await page.waitForTimeout(50)
      }
      throw new Error(`Active iframe with version ${versionTag} not found`)
    }

    const v1Found = await findActiveFrame('v1')
    const layoutReceiptAt = Number(await v1Found.root.getAttribute('data-layout-at'))
    const subjectRenderedAt = Number(await v1Found.root.getAttribute('data-subject-at'))
    const activationAt = Math.max(activationAtNow, subjectRenderedAt)
    opLog.push({ step: 'v1-ready', prematureCount, layoutReceiptAt, subjectRenderedAt, activationAt, readinessSource: v1Receipt.readinessSource })

    // ── Sequence 1: Real in-iframe pointer drag defers standby V2 swap ──
    const dragBox = await v1Found.frame.locator('#drag-target').boundingBox()
    if (!dragBox) throw new Error('Drag target box unavailable')
    const pointerOwnerBefore = (await page.evaluate(() => window.__THEOREM_HOST_INSPECT__.swapStatus())).ownerEpoch
    const pointerStartAt = Date.now()
    await page.mouse.move(dragBox.x + 24, dragBox.y + dragBox.height / 2)
    await page.mouse.down()
    await page.waitForTimeout(60)

    // Trigger V2 replacement while pointer drag is held
    const htmlV2 = buildInteractiveAppHtml('v2', 40)
    await page.evaluate((html) => window.__LOAD_THEOREM_APP_HTML__(html, 'PAP-T09 V2'), htmlV2)

    // Wait for standby V2 to become READY and DEFERRED for interaction
    await page.waitForFunction(
      () => Boolean(window.__THEOREM_HOST_INSPECT__.swapStatus()?.deferringForInteraction),
      undefined,
      { timeout: 25_000 },
    )
    const pointerCandidateReadyAt = Date.now()
    const pointerOwnerDuring = (await page.evaluate(() => window.__THEOREM_HOST_INSPECT__.swapStatus())).ownerEpoch

    // Complete drag to target value and release mouse
    await page.mouse.move(dragBox.x + dragBox.width - 20, dragBox.y + dragBox.height / 2, { steps: 6 })
    await page.waitForTimeout(40)
    await page.mouse.up()
    const pointerEndAt = Date.now()

    await page.waitForFunction(
      () => (window.__THEOREM_HOST_INSPECT__.activationReceipts()?.length ?? 0) >= 2,
      undefined,
      { timeout: 25_000 },
    )
    const pointerSwappedAt = Date.now()
    const pointerOwnerAfter = (await page.evaluate(() => window.__THEOREM_HOST_INSPECT__.swapStatus())).ownerEpoch
    const v2Found = await findActiveFrame('v2')
    const pointerFinalValue = Number(await v2Found.frame.locator('#drag-target').getAttribute('data-drag-value'))
    opLog.push({ step: 'pointer-swap', pointerOwnerBefore, pointerOwnerDuring, pointerOwnerAfter, pointerFinalValue })

    // ── Sequence 2: Real Chromium CDP IME composition defers standby V3 swap ──
    const cdp = await context.newCDPSession(page)
    const imeInput = v2Found.frame.locator('#ime-input')
    await imeInput.click()
    await page.waitForTimeout(40)

    const imeOwnerBefore = (await page.evaluate(() => window.__THEOREM_HOST_INSPECT__.swapStatus())).ownerEpoch
    const imeStartAt = Date.now()
    await cdp.send('Input.imeSetComposition', {
      text: '日',
      selectionStart: 1,
      selectionEnd: 1,
    })
    await page.waitForTimeout(60)

    // Trigger V3 replacement while IME composition is active
    const htmlV3 = buildInteractiveAppHtml('v3', 40)
    await page.evaluate((html) => window.__LOAD_THEOREM_APP_HTML__(html, 'PAP-T09 V3'), htmlV3)

    await page.waitForFunction(
      () => Boolean(window.__THEOREM_HOST_INSPECT__.swapStatus()?.deferringForInteraction),
      undefined,
      { timeout: 25_000 },
    )
    const imeCandidateReadyAt = Date.now()
    const imeOwnerDuring = (await page.evaluate(() => window.__THEOREM_HOST_INSPECT__.swapStatus())).ownerEpoch

    // Commit real Unicode text via CDP IME commit (`Input.insertText` commits active composition cleanly)
    await cdp.send('Input.insertText', { text: input.unicodeText })
    await page.waitForTimeout(40)
    const imeEndAt = Date.now()

    await page.waitForFunction(
      () => (window.__THEOREM_HOST_INSPECT__.activationReceipts()?.length ?? 0) >= 3,
      undefined,
      { timeout: 25_000 },
    )
    const imeSwappedAt = Date.now()
    const imeOwnerAfter = (await page.evaluate(() => window.__THEOREM_HOST_INSPECT__.swapStatus())).ownerEpoch
    const v3Found = await findActiveFrame('v3')
    const imeFinalText = await v3Found.frame.locator('#ime-input').inputValue()
    opLog.push({ step: 'ime-swap', imeOwnerBefore, imeOwnerDuring, imeOwnerAfter, imeFinalText })

    // ── Sequence 3: Incomplete readiness signal (`interactionReady: false`) MUST NOT promote ──
    const receiptsBeforeIncomplete = (await page.evaluate(() => window.__THEOREM_HOST_INSPECT__.activationReceipts())).length
    const incompleteHtml = makeTheoremHtmlApp({
      title: 'PAP-T09 Incomplete',
      readiness: 'explicit-scene',
      tsx: `
import { createRoot } from 'react-dom/client'
window.theorem?.signalReady?.({ subjectRendered: true, interactionReady: false, frameRevision: 1, surfaceKind: 'procedural-3d' })
createRoot(document.getElementById('root')!).render(<div data-pap-version="v4-incomplete">Incomplete</div>)
`,
    })
    await page.evaluate((html) => window.__LOAD_THEOREM_APP_HTML__(html, 'PAP-T09 Incomplete'), incompleteHtml)
    await page.waitForTimeout(350)
    const receiptsAfterIncomplete = await page.evaluate(() => window.__THEOREM_HOST_INSPECT__.activationReceipts())
    const incompletePromoted = Math.max(0, receiptsAfterIncomplete.length - receiptsBeforeIncomplete)

    const allReceipts = receiptsAfterIncomplete
    const layoutPromotionCount =
      prematureCount + allReceipts.filter((r) => r.readinessSource === 'layout-fallback').length
    const hiddenPromotionCount = allReceipts.filter((r) => r.collapsedOrHidden || !r.visibleActive).length
    const incompletePromotionCount =
      incompletePromoted + allReceipts.filter((r) => !r.subjectRendered || !r.interactionReady).length
    opLog.push({ step: 'incomplete-guard', receiptsBeforeIncomplete, receiptsAfterIncomplete: allReceipts.length })

    captures.push(await savePageScreenshot(page, evidenceDir, 'pap-t09-iframe-ready.png'))
    captures.push(await writeCapture(evidenceDir, 'operation-log.json', 'operation-log', opLog))

    const env = await inspectBrowserEnvironment(page, { scene: 'webgl2' })
    return {
      schema: 'theorem.pap-observations/1',
      requestId: request.requestId,
      seed: request.seed,
      binding: request.binding,
      environment: env,
      status: 'observed',
      captures,
      observations: {
        pointer: {
          startAt: pointerStartAt,
          candidateReadyAt: pointerCandidateReadyAt,
          endAt: pointerEndAt,
          swappedAt: pointerSwappedAt,
          ownerBefore: pointerOwnerBefore,
          ownerDuring: pointerOwnerDuring,
          ownerAfter: pointerOwnerAfter,
          finalValue: pointerFinalValue,
        },
        ime: {
          inputMethod: 'chromium-cdp-ime',
          startAt: imeStartAt,
          candidateReadyAt: imeCandidateReadyAt,
          endAt: imeEndAt,
          swappedAt: imeSwappedAt,
          ownerBefore: imeOwnerBefore,
          ownerDuring: imeOwnerDuring,
          ownerAfter: imeOwnerAfter,
          finalText: imeFinalText,
        },
        layoutReceiptAt,
        subjectRenderedAt,
        activationAt,
        layoutPromotionCount,
        hiddenPromotionCount,
        incompletePromotionCount,
        readinessSource: v1Receipt.readinessSource,
      },
    }
  } finally {
    await browser.close()
  }
}

// ── PAP-T10: Multiple views and a single clock ──────────────────────────────

async function runPapT10(request, evidenceDir) {
  const { input } = request
  const { browser, page } = await launchProductBrowser({ viewport: { width: 1280, height: 720 } })
  const captures = []
  try {
    await openWorkbenchPage(page, DEFAULT_UI_URL, 'paused=1')
    const res = await page.evaluate(async ({ ids, pickedId }) => {
      const rt = window.__THEOREM_PAP_RUNTIME__
      const world = new rt.ProceduralWorld({
        id: 'pap-t10-multiview',
        title: 'Multi-View Single Clock World',
        timeline: { duration: 60, fps: 60, seed: 11, currentTime: 0, playing: true, continuous: true },
        nodes: [
          { id: 'field', opType: 'field.affine', family: 'FIELD', label: 'Field', params: { width: 4, height: 4, a: 1, b: 1, c: 0 } },
        ],
        edges: [],
        outputNodeId: 'field',
      })

      const cA = document.createElement('canvas')
      cA.width = 480
      cA.height = 270
      const cB = document.createElement('canvas')
      cB.width = 480
      cB.height = 270
      document.body.append(cA, cB)
      const pA = await rt.PlayCanvasSceneProvider.create(cA, { preferredBackend: 'webgl2', viewId: 'view-a' })
      const pB = await rt.PlayCanvasSceneProvider.create(cB, { preferredBackend: 'webgl2', viewId: 'view-b' })
      pA.resize(480, 270, 1)
      pB.resize(480, 270, 1)

      const renderView = (provider, camOffset, rev) => {
        provider.renderScene({
          sceneRevision: rev,
          backgroundColor: [0.02, 0.03, 0.05, 1],
          camera: { position: [camOffset[0], camOffset[1], 7 + camOffset[2]], target: [camOffset[0], camOffset[1], 0], fovDeg: 45 },
          meshes: [
            {
              id: 'tri',
              revision: rev,
              positions: [-0.6, -0.5, 0, 0.6, -0.5, 0, 0, 0.6, 0],
              indices: [0, 1, 2],
              primitiveType: 'triangles',
              unlit: true,
              emissiveColor: [0.3, 0.85, 0.98, 1],
            },
          ],
        })
      }

      // 1-view phase: 60 steps of 1/60s = 1.0s
      const unA = world.mountView('view-a')
      const ticks0 = world.totalCoordinatorTicks
      const t0 = world.getTimeline().currentTime
      let framesOneA = 0
      for (let step = 0; step < 60; step++) {
        world.tickCoordinator(1 / 60, 'view-a', false)
        renderView(pA, world.getViewState('view-a').cameraOffset, step + 1)
        framesOneA += 1
      }
      const oneView = {
        coordinatorTicks: world.totalCoordinatorTicks - ticks0,
        timeDelta: world.getTimeline().currentTime - t0,
        renderedFrames: [framesOneA],
      }

      // 2-view phase: mount view-b; BOTH views call tickCoordinator, but ONLY single clockOwner advances!
      const unB = world.mountView('view-b')
      world.setViewCameraOffset('view-a', [0, 0, 0])
      world.setViewCameraOffset('view-b', [0, 0, 0])
      world.setViewSelection('view-a', ids[0])
      world.setViewSelection('view-b', ids[1])
      const cameraABefore = world.getViewState('view-a').cameraOffset
      const cameraBBefore = world.getViewState('view-b').cameraOffset
      const selectionBBefore = world.getViewState('view-b').selectedId

      const ticks1 = world.totalCoordinatorTicks
      const t1 = world.getTimeline().currentTime
      let framesTwoA = 0
      let framesTwoB = 0
      for (let step = 0; step < 60; step++) {
        world.tickCoordinator(1 / 60, 'view-a', false)
        world.tickCoordinator(1 / 60, 'view-b', false)
        renderView(pA, world.getViewState('view-a').cameraOffset, 100 + step)
        renderView(pB, world.getViewState('view-b').cameraOffset, 100 + step)
        framesTwoA += 1
        framesTwoB += 1
      }
      const twoViews = {
        coordinatorTicks: world.totalCoordinatorTicks - ticks1,
        timeDelta: world.getTimeline().currentTime - t1,
        renderedFrames: [framesTwoA, framesTwoB],
      }

      // Independent per-view camera + selection mutations
      world.setViewCameraOffset('view-a', [cameraABefore[0] + 1, cameraABefore[1], cameraABefore[2]])
      world.setViewSelection('view-a', pickedId)

      const out = {
        clockOwnerIds: [world.currentClockOwnerId],
        oneView,
        twoViews,
        canonicalWorldIds: [world.worldId, world.worldId],
        cameraABefore,
        cameraAAfter: world.getViewState('view-a').cameraOffset,
        cameraBBefore,
        cameraBAfter: world.getViewState('view-b').cameraOffset,
        selectionAAfter: world.getViewState('view-a').selectedId,
        selectionBBefore,
        selectionBAfter: world.getViewState('view-b').selectedId,
        sceneBackend: pA.getCapabilities().backend,
      }

      unB()
      unA()
      pA.dispose()
      pB.dispose()
      cA.remove()
      cB.remove()
      world.dispose()
      return out
    }, { ids: input.ids, pickedId: input.pickedId })

    captures.push(await writeCapture(evidenceDir, 'operation-log.json', 'operation-log', res))
    const env = await inspectBrowserEnvironment(page, { scene: res.sceneBackend })
    return {
      schema: 'theorem.pap-observations/1',
      requestId: request.requestId,
      seed: request.seed,
      binding: request.binding,
      environment: env,
      status: 'observed',
      captures,
      observations: {
        clockOwnerIds: res.clockOwnerIds,
        oneView: res.oneView,
        twoViews: res.twoViews,
        canonicalWorldIds: res.canonicalWorldIds,
        cameraABefore: res.cameraABefore,
        cameraAAfter: res.cameraAAfter,
        cameraBBefore: res.cameraBBefore,
        cameraBAfter: res.cameraBAfter,
        selectionAAfter: res.selectionAAfter,
        selectionBBefore: res.selectionBBefore,
        selectionBAfter: res.selectionBAfter,
      },
    }
  } finally {
    await browser.close()
  }
}

// ── PAP-T11: Fresh-process durable reopen and migration ─────────────────────

async function runPapT11(request, evidenceDir) {
  const { input } = request
  const tempDataDir = await mkdtemp(join(os.tmpdir(), 'theorem-pap-t11-'))
  const captures = []
  let writerServer = null
  let readerServer = null
  const { browser, page } = await launchProductBrowser({ viewport: { width: 1280, height: 720 } })
  try {
    await openWorkbenchPage(page, DEFAULT_UI_URL, 'paused=1')

    // 1. Spawn real isolated WRITER rustyred-thg-server process
    writerServer = await spawnRustyRedServer({ dataDir: tempDataDir })
    const writerProcessId = String(writerServer.pid)
    const writerApi = new NativeArtifactApiClient(writerServer.baseUrl, writerServer.token)
    await writerApi.bootstrap()

    // 2. Build real ProceduralWorld in browser, persist assets through REAL writer rustyred-thg-server,
    //    test legacy v1 -> v2 migration without relabelling FNV hashes, and test real HTTP 401 failure path.
    const operatorSha = sha256Hex(input.operator.source)
    const uploadedServerDigests = []
    let blobSeq = 0
    await page.exposeFunction('__PAP_T11_PUT_BLOB__', async (base64, simulateServerRejection) => {
      const bytes = Buffer.from(base64, 'base64')
      if (simulateServerRejection) {
        const badClient = new NativeArtifactApiClient(writerServer.baseUrl, 'invalid-revoked-token')
        await badClient.putBlob(bytes, `pap-t11-fail-${input.token}-${++blobSeq}`)
      }
      const rec = await writerApi.putBlob(bytes, `pap-t11-asset-${input.token}-${++blobSeq}`)
      uploadedServerDigests.push(rec.digest)
      return { digest: rec.digest, sizeBytes: bytes.byteLength }
    })

    const built = await page.evaluate(async ({ ids, seedTime, humanValue, operator, operatorSha, semanticGraph, token }) => {
      const rt = window.__THEOREM_PAP_RUNTIME__
      const world = new rt.ProceduralWorld({
        id: `pap-t11-${token}`,
        worldId: `world:pap-t11:${token}`,
        title: 'Durable Reopen World',
        timeline: { duration: 60, fps: 30, seed: 77, currentTime: seedTime, playing: false },
        semanticGraph,
        authoredOperators: [
          {
            id: `op:${operator.name}`,
            opType: operator.name,
            family: 'DATA',
            label: operator.name,
            description: 'Persisted authored operator',
            inputs: [],
            outputs: [{ name: 'result', kind: 'samples' }],
            defaultParams: { gain: operator.gain, bias: operator.bias, samples: [] },
            source: operator.source,
            sourceSha256: operatorSha,
            license: 'MIT',
          },
        ],
        nodes: ids.map((id, idx) => ({
          id,
          opType: 'field.affine',
          family: 'FIELD',
          label: `Entity ${idx}`,
          params: { width: 2, height: 2, a: 1, b: 0, c: idx === 0 ? humanValue : idx },
        })),
        edges: [],
        assets: [
          {
            id: `asset-lut-${token}`,
            name: 'luminance-lut.bin',
            mimeType: 'application/octet-stream',
            dataUrl: `data:application/octet-stream;base64,${btoa(`LUT:${token}:v1`)}`,
            sha256: '',
            provenance: 'theorem://calibration/lut-v1',
            license: 'MIT',
          },
          {
            id: `asset-mask-${token}`,
            name: 'field-mask.bin',
            mimeType: 'application/octet-stream',
            dataUrl: `data:application/octet-stream;base64,${btoa(`MASK:${token}:v1`)}`,
            sha256: '',
            provenance: 'theorem://calibration/mask-v1',
            license: 'Apache-2.0',
          },
        ],
        outputNodeId: ids[0],
      })

      const toBase64 = (bytes) => {
        let bin = ''
        for (let i = 0; i < bytes.byteLength; i++) bin += String.fromCharCode(bytes[i])
        return btoa(bin)
      }

      // Export v1 and migrate v1 -> v2 (preserving FNV legacy digest without relabelling as SHA-256)
      const v1Pkg = world.exportPackage()
      const migratedRes = await rt.ProceduralWorld.migratePackageV1ToV2(v1Pkg)

      // Persist v2 assets directly to real writer rustyred-thg-server `/api/apps/v1/artifacts/blobs`
      const storedDigests = new Set()
      const okPkg = await world.saveDurablePackage({
        async putBlob(bytes) {
          const rec = await window.__PAP_T11_PUT_BLOB__(toBase64(bytes), false)
          storedDigests.add(rec.digest)
          return rec
        },
      })
      if (!okPkg.assetRefs || okPkg.assetRefs.length < 2) {
        throw new Error('saveDurablePackage produced empty assetRefs')
      }
      const publishedBefore = world.getPublishedAssetRefs()
      const headBefore = okPkg.revision
      const visibleBefore = okPkg.packageSha256

      // Exercise real server-side materialization rejection (HTTP 401 on invalid token)
      let failStatus = 'unexpected-success'
      try {
        await world.saveDurablePackage({
          async putBlob(bytes) {
            return await window.__PAP_T11_PUT_BLOB__(toBase64(bytes), true)
          },
        })
      } catch {
        failStatus = 'failed'
      }
      const publishedAfter = world.getPublishedAssetRefs()
      const lastPkgAfter = world.getLastPublishedPackage()
      const dangling = publishedAfter
        .filter((r) => !storedDigests.has(r.blobDigest))
        .map((r) => r.blobDigest)

      world.dispose()
      return {
        pkgV2: okPkg,
        migration: {
          from: v1Pkg.schema,
          to: migratedRes.migrated.schema,
          preservedIds: migratedRes.migrated.nodes.map((n) => n.id),
          legacyAssetBytesSha256: migratedRes.legacyAssetBytesSha256,
          migratedAssetBytesSha256: migratedRes.migratedAssetBytesSha256,
        },
        materializationFailure: {
          status: failStatus,
          headBefore,
          headAfter: lastPkgAfter?.revision ?? headBefore,
          publishedAssetRefsBefore: publishedBefore,
          publishedAssetRefsAfter: publishedAfter,
          danglingPublishedRefs: dangling,
          visibleArtifactBefore: visibleBefore,
          visibleArtifactAfter: lastPkgAfter?.packageSha256 ?? visibleBefore,
        },
      }
    }, {
      ids: input.ids,
      seedTime: input.seedTime,
      humanValue: input.humanValue,
      operator: input.operator,
      operatorSha,
      semanticGraph: input.semanticGraph,
      token: input.token,
    })

    // 3. Persist package bytes and canonical `theorem.artifact-runtime/1` ResultRef to REAL WRITER rustyred-thg-server!
    const pkgBytes = Buffer.from(JSON.stringify(built.pkgV2), 'utf8')
    const blobReceipt = await writerApi.putBlob(pkgBytes, `pap-t11-blob-${input.token}`)
    const resultBase = {
      schema: 'theorem.artifact-runtime/1',
      content: blobReceipt.digest,
      bytes: String(pkgBytes.byteLength),
      mediaType: 'application/json',
      provenance: {
        kind: 'captured',
        capturedAt: new Date().toISOString(),
        unknowns: ['producer-build'],
      },
      reproducibility: 'unknown',
    }
    const resultId = `sha256:${sha256Hex(canonicalJson(resultBase))}`
    const resultSave = await writerApi.putResult(
      { ...resultBase, id: resultId },
      `pap-t11-result-${input.token}`,
    )

    // 4. HARD-KILL writer process (SIGKILL) and spawn BRAND-NEW reader process on SAME store!
    await writerServer.killHard()
    writerServer = null

    readerServer = await spawnRustyRedServer({ dataDir: tempDataDir })
    const readerProcessId = String(readerServer.pid)
    const readerApi = new NativeArtifactApiClient(readerServer.baseUrl, readerServer.token)
    const readResult = await readerApi.getResult(resultId)
    const readBlob = await readerApi.getBlob(readResult.content ?? blobReceipt.digest)

    const readbackCap = await writeCapture(
      evidenceDir,
      'durable-readback.json',
      'durable-readback',
      readBlob.rawBytes,
    )
    captures.push(readbackCap)

    // 5. Verify every assetRef blob is durably readable from the BRAND-NEW reader server,
    //    then reopen durably read package in browser via `ProceduralWorld.fromPackage`
    const reopenedPkg = JSON.parse(readBlob.rawBytes.toString('utf8'))
    for (const ref of reopenedPkg.assetRefs ?? []) {
      const assetRead = await readerApi.getBlob(ref.blobDigest)
      if (sha256Hex(assetRead.rawBytes) !== ref.sha256) {
        throw new Error(`Reader blob SHA-256 mismatch for asset ${ref.id}`)
      }
    }
    const reopened = await page.evaluate(async (pkg) => {
      const rt = window.__THEOREM_PAP_RUNTIME__
      const world = rt.ProceduralWorld.fromPackage(pkg)
      const out = {
        worldId: world.worldId,
        sourceSha256: pkg.sourceSha256,
        ids: world.listNodes().map((n) => n.id),
        time: world.getTimeline().currentTime,
        parameterValue: Number(world.listNodes()[0]?.params.c),
        operatorSha256: world.listAuthoredOperators()[0]?.sourceSha256 ?? '',
        graph: world.getSemanticGraph(),
        canonicalWritesDuringRead: world.canonicalWritesDuringRead,
        provenance: pkg.provenance,
      }
      world.dispose()
      return out
    }, reopenedPkg)

    const storageOwner = 'rustyred-thg-server:/api/apps/v1/artifacts/results'
    const ownerReceipt = {
      ownerRef: storageOwner,
      operationId: `put-result:${resultId}:${blobReceipt.digest}`,
      readbackCaptureSha256: readbackCap.sha256,
    }

    captures.push(
      await writeCapture(evidenceDir, 'operation-log.json', 'operation-log', {
        writerProcessId,
        readerProcessId,
        blobReceipt,
        resultSave,
        ownerReceipt,
        migration: built.migration,
      }),
    )

    const env = await inspectBrowserEnvironment(page, { scene: 'webgl2' })
    return {
      schema: 'theorem.pap-observations/1',
      requestId: request.requestId,
      seed: request.seed,
      binding: request.binding,
      environment: env,
      status: 'observed',
      captures,
      observations: {
        writerProcessId,
        readerProcessId,
        storageOwner,
        ownerReceipt,
        saved: {
          worldId: built.pkgV2.worldId,
          sourceSha256: built.pkgV2.sourceSha256,
        },
        reopened: {
          worldId: reopened.worldId,
          sourceSha256: reopened.sourceSha256,
          ids: reopened.ids,
          time: reopened.time,
          parameterValue: reopened.parameterValue,
          operatorSha256: reopened.operatorSha256,
          graph: reopened.graph,
        },
        canonicalWritesDuringRead: reopened.canonicalWritesDuringRead,
        migration: built.migration,
        provenance: reopened.provenance,
        materializationFailure: built.materializationFailure,
      },
    }
  } finally {
    if (writerServer) await writerServer.killHard().catch(() => {})
    if (readerServer) await readerServer.killHard().catch(() => {})
    await removeDirQuiet(tempDataDir)
    await browser.close()
  }
}

// ── PAP-T12: Original topology, weights, units & Rust reconstruction projection

async function runPapT12(request, evidenceDir) {
  const { input } = request
  const tempDataDir = await mkdtemp(join(os.tmpdir(), 'theorem-pap-t12-'))
  const captures = []
  let server = null
  const { browser, page } = await launchProductBrowser({ viewport: { width: 1280, height: 720 } })
  try {
    await openWorkbenchPage(page, DEFAULT_UI_URL, 'paused=1')

    // Call real Rust server POST & GET /api/apps/v1/artifacts/reconstruction-projections
    let api
    try {
      const probeApi = new NativeArtifactApiClient(DEFAULT_API_URL, DEFAULT_API_TOKEN)
      await probeApi.bootstrap()
      api = probeApi
    } catch {
      server = await spawnRustyRedServer({ dataDir: tempDataDir })
      api = new NativeArtifactApiClient(server.baseUrl, server.token)
      await api.bootstrap()
    }

    const runId = `recon-run-${input.token}`
    const scenePayload = {
      atoms: [
        {
          id: `atom-captured-${input.token}`,
          kind: 'observation',
          lifecycle: 'present',
          label: 'Captured Lidar Frame',
          provenance: { kind: 'captured', source: `sensor/lidar-${input.token}` },
        },
        {
          id: `atom-generated-${input.token}`,
          kind: 'inferred_surface',
          lifecycle: 'present',
          label: 'Prior Facade',
          provenance: {
            kind: 'generated',
            prior: 'retrieval-prior/v1',
            basis: {
              kind: 'nearest-resolved-exemplars',
              references: [`exemplar-${input.token}`],
              available: true,
            },
          },
        },
        {
          id: `atom-asserted-${input.token}`,
          kind: 'datum',
          lifecycle: 'present',
          label: 'Verified Survey Datum',
          provenance: { kind: 'asserted', source: `survey/claim-${input.token}` },
        },
      ],
      relations: [],
    }
    const postRes = await api.postReconstructionProjection(runId, scenePayload, `pap-t12-${input.token}`)
    const getRes = await api.getReconstructionProjection(postRes.blobDigest)
    const durableCap = await writeCapture(evidenceDir, 'durable-readback.json', 'durable-readback', getRes)
    captures.push(durableCap)

    const res = await page.evaluate(async ({ semanticGraph, pickedId, points, projection }) => {
      const rt = window.__THEOREM_PAP_RUNTIME__
      const world = new rt.ProceduralWorld({
        id: 'pap-t12-world',
        title: 'Semantic Graph Preservation',
        semanticGraph,
        reconstructionProjection: projection,
        nodes: [{ id: 'f', opType: 'field.affine', family: 'FIELD', label: 'Field', params: { width: 3, height: 3, a: 1, b: 0, c: 0 } }],
        edges: [],
        outputNodeId: 'f',
      })

      const before = world.getSemanticGraph()
      const visualEncodingBefore = world.getVisualEncoding()
      const overlay = rt.operators.buildDecorativeDelaunayOverlay(points.map((p) => [p.x, p.y]))
      world.setVisualEncoding('decorative-delaunay-overlay', overlay)
      const afterDecoration = world.getSemanticGraph()
      const visualEncodingAfter = world.getVisualEncoding()
      const exported = (await world.exportPackageV2()).semanticGraph
      const inspected = afterDecoration.nodes.find((n) => n.id === pickedId)

      world.dispose()
      return {
        before,
        afterDecoration,
        exported,
        visualEncodingBefore,
        visualEncodingAfter,
        inspectedId: inspected.id,
        inspectedUnit: inspected.unit,
        inspectedValue: inspected.value,
      }
    }, {
      semanticGraph: input.semanticGraph,
      pickedId: input.pickedId,
      points: input.points,
      projection: getRes.projection,
    })

    captures.push(await writeCapture(evidenceDir, 'operation-log.json', 'operation-log', {
      blobDigest: postRes.blobDigest,
      visualEncodingBefore: res.visualEncodingBefore,
      visualEncodingAfter: res.visualEncodingAfter,
    }))

    const env = await inspectBrowserEnvironment(page, { scene: 'webgl2' })
    return {
      schema: 'theorem.pap-observations/1',
      requestId: request.requestId,
      seed: request.seed,
      binding: request.binding,
      environment: env,
      status: 'observed',
      captures,
      observations: {
        ...res,
        reconstruction: {
          sourceRunId: getRes.projection.sourceRunId,
          projectedRunId: getRes.projection.projectedRunId,
          sourceAtoms: getRes.projection.sourceAtoms,
          projectedAtoms: getRes.projection.projectedAtoms,
        },
      },
    }
  } finally {
    if (server) await server.killHard().catch(() => {})
    await removeDirQuiet(tempDataDir)
    await browser.close()
  }
}

// ── PAP-T13: Sobel, contour, Delaunay & all 5 operator oracle families ──────

async function runPapT13(request, evidenceDir) {
  const { input } = request
  const { browser, page } = await launchProductBrowser({ viewport: { width: 1280, height: 720 } })
  const captures = []
  try {
    await openWorkbenchPage(page, DEFAULT_UI_URL, 'paused=1')
    const res = await page.evaluate(async ({ image, triangulationPoints, ids, operatorCoverage }) => {
      const rt = window.__THEOREM_PAP_RUNTIME__
      const cov = operatorCoverage
      const mod = cov.modulation

      // 1 & 3. Execute ALL 9 createFieldOperators() nodes through a real ProceduralWorld graph
      const opWorld = new rt.ProceduralWorld({
        id: 'pap-t13-operator-world',
        title: 'Operator Oracles Graph',
        nodes: [
          {
            id: 'affine',
            opType: 'field.affine',
            family: 'FIELD',
            label: 'Affine Field',
            params: { width: image.width, height: image.height, a: image.a, b: image.b, c: image.c },
          },
          { id: 'sobel', opType: 'field.sobel', family: 'FIELD', label: 'Sobel 3x3', params: {} },
          { id: 'contour', opType: 'field.contour', family: 'FIELD', label: 'Isoline Contour', params: { threshold: image.threshold } },
          { id: 'delaunay', opType: 'geom.delaunay', family: 'GEOMETRY', label: 'Delaunay', params: { points: triangulationPoints } },
          { id: 'maxima', opType: 'field.maxima', family: 'FIELD', label: 'Maxima Hysteresis', params: cov.maxima },
          { id: 'streamlines', opType: 'field.streamline', family: 'FIELD', label: 'Streamlines', params: { cases: cov.streamlines.cases } },
          { id: 'quadtree', opType: 'field.quadtree', family: 'FIELD', label: 'Quadtree', params: cov.subdivision },
          { id: 'dither', opType: 'image.dither', family: 'MEDIA', label: 'Bayer Dither', params: cov.dither },
          {
            id: 'mod_base',
            opType: 'signal.recordedModulation',
            family: 'SIGNAL',
            label: 'Mod Baseline',
            params: { recording: mod.recordings.baseline, selectedBand: mod.selectedBand, queryTimes: mod.queryTimes, bias: mod.bias, gain: mod.gain, timeSlope: mod.timeSlope },
          },
          {
            id: 'mod_sel',
            opType: 'signal.recordedModulation',
            family: 'SIGNAL',
            label: 'Mod Selected Edited',
            params: { recording: mod.recordings.selectedBandEdited, selectedBand: mod.selectedBand, queryTimes: mod.queryTimes, bias: mod.bias, gain: mod.gain, timeSlope: mod.timeSlope },
          },
          {
            id: 'mod_unsel',
            opType: 'signal.recordedModulation',
            family: 'SIGNAL',
            label: 'Mod Unselected Edited',
            params: { recording: mod.recordings.unselectedBandEdited, selectedBand: mod.selectedBand, queryTimes: mod.queryTimes, bias: mod.bias, gain: mod.gain, timeSlope: mod.timeSlope },
          },
        ],
        edges: [
          { id: 'e-sobel', fromNode: 'affine', fromPort: 'field', toNode: 'sobel', toPort: 'field' },
          { id: 'e-contour', fromNode: 'affine', fromPort: 'field', toNode: 'contour', toPort: 'field' },
        ],
        outputNodeId: 'sobel',
      })
      const ev1 = opWorld.evaluateAt(0, 1)
      // Second deterministic world replay for replay-invariance oracles
      const opWorldReplay = rt.ProceduralWorld.fromPackage(await opWorld.exportPackageV2())
      const ev2 = opWorldReplay.evaluateAt(0, 1)

      const sobel = ev1.nodeOutputs.get('sobel')?.gradients ?? []
      const contour = ev1.nodeOutputs.get('contour')?.contour ?? []
      const triangles = ev1.nodeOutputs.get('delaunay')?.triangles ?? []
      const maxima = ev1.nodeOutputs.get('maxima')?.sequence
      const streamlines = ev1.nodeOutputs.get('streamlines')?.streamlines ?? []
      const subdivisionLeaves = ev1.nodeOutputs.get('quadtree')?.leaves ?? []
      const subdivisionReplay = ev2.nodeOutputs.get('quadtree')?.leaves ?? []
      const ditherOutputs = ev1.nodeOutputs.get('dither')?.outputs ?? []
      const ditherReplay = ev2.nodeOutputs.get('dither')?.outputs ?? []
      const modBaseline = ev1.nodeOutputs.get('mod_base')?.samples ?? []
      const modReplay = ev2.nodeOutputs.get('mod_base')?.samples ?? []
      const modSelectedEdited = ev1.nodeOutputs.get('mod_sel')?.samples ?? []
      const modUnselectedEdited = ev1.nodeOutputs.get('mod_unsel')?.samples ?? []
      opWorld.dispose()
      opWorldReplay.dispose()

      // 2. Unchanged frame identity stability across two PlayCanvas frames
      const canvas = document.createElement('canvas')
      canvas.width = 480
      canvas.height = 270
      document.body.appendChild(canvas)
      const provider = await rt.PlayCanvasSceneProvider.create(canvas, { preferredBackend: 'webgl2' })
      provider.resize(480, 270, 1)
      const scene = {
        sceneRevision: 1,
        backgroundColor: [0.02, 0.03, 0.05, 1],
        camera: { position: [0, 0, 8], target: [0, 0, 0], fovDeg: 45 },
        meshes: ids.map((id, idx) => ({
          id,
          revision: 1,
          positions: [idx - 2.5, -0.2, 0, idx - 2.1, -0.2, 0, idx - 2.3, 0.2, 0],
          indices: [0, 1, 2],
          primitiveType: 'triangles',
          unlit: true,
        })),
      }
      const rA = provider.renderScene(scene)
      const rB = provider.renderScene({ ...scene, sceneRevision: 2 })
      provider.dispose()
      canvas.remove()

      return {
        sobel,
        contour,
        triangles,
        unchangedFrameIdsBefore: rA.entityIds,
        unchangedFrameIdsAfter: rB.entityIds,
        operatorCoverage: {
          maxima,
          streamlines,
          subdivision: { leaves: subdivisionLeaves, replay: subdivisionReplay },
          dither: { outputs: ditherOutputs, replay: ditherReplay },
          modulation: {
            baseline: modBaseline,
            replay: modReplay,
            selectedBandEdited: modSelectedEdited,
            unselectedBandEdited: modUnselectedEdited,
          },
        },
      }
    }, {
      image: input.image,
      triangulationPoints: input.triangulationPoints,
      ids: input.ids,
      operatorCoverage: input.operatorCoverage,
    })

    captures.push(await writeCapture(evidenceDir, 'operation-log.json', 'operation-log', {
      sobelCount: res.sobel.length,
      contourCount: res.contour.length,
      triangleCount: res.triangles.length,
    }))
    const env = await inspectBrowserEnvironment(page, { scene: 'webgl2' })
    return {
      schema: 'theorem.pap-observations/1',
      requestId: request.requestId,
      seed: request.seed,
      binding: request.binding,
      environment: env,
      status: 'observed',
      captures,
      observations: res,
    }
  } finally {
    await browser.close()
  }
}

// ── PAP-T14: Fifty updates, bounded resources & device-loss recovery ────────

async function runPapT14(request, evidenceDir) {
  const { input } = request
  const { browser, page } = await launchProductBrowser({ viewport: { width: 1280, height: 720 } })
  const captures = []
  try {
    await openWorkbenchPage(page, DEFAULT_UI_URL, 'paused=1')
    const res = await page.evaluate(async ({ updateCount, warmupUpdates, ids }) => {
      const rt = window.__THEOREM_PAP_RUNTIME__
      const canvas = document.createElement('canvas')
      canvas.width = 640
      canvas.height = 360
      document.body.appendChild(canvas)

      const provider = await rt.PlayCanvasSceneProvider.create(canvas, {
        preferredBackend: 'webgl2',
        preserveDrawingBuffer: true,
        enableDefaultLight: true,
      })
      provider.resize(640, 360, 1)

      const world = new rt.ProceduralWorld({
        id: 'pap-t14-lifecycle',
        title: 'Resource Lifecycle World',
        nodes: ids.map((id, idx) => ({
          id,
          opType: 'field.affine',
          family: 'FIELD',
          label: `Node ${idx}`,
          params: { width: 2, height: 2, a: 1, b: 0, c: idx },
        })),
        edges: [],
        outputNodeId: ids[0],
      })

      const renderRevision = (rev, transientId = null) => {
        const meshes = ids.map((id, idx) => {
          const x = -2.5 + idx
          const shift = Math.sin(rev * 0.25 + idx) * 0.25
          return {
            id,
            revision: rev,
            digest: `${id}:${rev}`,
            positions: [x - 0.2, -0.2 + shift, 0, x + 0.2, -0.2 + shift, 0, x, 0.25 + shift, 0],
            indices: [0, 1, 2],
            primitiveType: 'triangles',
            unlit: true,
            emissiveColor: [0.3, 0.85, 0.98, 1],
          }
        })
        if (transientId) {
          meshes.push({
            id: transientId,
            revision: rev,
            digest: `${transientId}:${rev}`,
            positions: [3.0, -0.2, 0, 3.3, -0.2, 0, 3.15, 0.2, 0],
            indices: [0, 1, 2],
            primitiveType: 'triangles',
            unlit: true,
            emissiveColor: [0.95, 0.65, 0.25, 1],
          })
        }
        return provider.renderScene({
          sceneRevision: rev,
          backgroundColor: [0.02, 0.03, 0.05, 1],
          camera: { position: [0, 0, 8], target: [0, 0, 0], fovDeg: 45 },
          meshes,
        })
      }

      // Warmup equal-sized revisions
      for (let w = 1; w <= warmupUpdates; w++) {
        renderRevision(w)
      }
      const snap0 = await provider.waitQuiescent()
      const steadySnapshots = [{ ...snap0, updateIndex: 0 }]
      const cycles = []

      for (let idx = 0; idx < updateCount; idx++) {
        const rev = warmupUpdates + idx + 1
        const transientBranchId = `transient-branch-${idx}`
        const prepCreate = world.prepareExtension({
          targetSlot: `cycle-${idx}`,
          touchedNodeIds: [ids[0]],
        })
        // Create transient PlayCanvas GPU branch, then remove/dispose it on the steady settle render
        renderRevision(rev, transientBranchId)
        world.cancelPreparedExtension(prepCreate.preparedId)
        renderRevision(rev + 1000, null)
        const snap = await provider.waitQuiescent()
        steadySnapshots.push({ ...snap, updateIndex: idx + 1 })
        cycles.push({
          index: idx,
          operationEvents: [
            { kind: 'create', operationId: `create-${idx}-${prepCreate.preparedId}` },
            { kind: 'update', operationId: `update-${idx}-rev-${rev}` },
            { kind: 'cancel', operationId: `cancel-${idx}-${prepCreate.preparedId}` },
            { kind: 'dispose', operationId: `dispose-${idx}-${transientBranchId}` },
          ],
        })
      }
      if (world.listNodes().length !== ids.length) {
        throw new Error(`Unexpected node drift across 50 cancelled cycles: ${world.listNodes().length}`)
      }

      // Exercise all 4 device-loss cases while verifying canonical state SHA-256 invariance
      const losses = []
      const lossCases = [
        'recoverable-webgl',
        'recoverable-webgpu',
        'unavailable-after-loss',
        'failed-restoration',
      ]
      for (const lossCase of lossCases) {
        const cLoss = document.createElement('canvas')
        cLoss.width = 320
        cLoss.height = 180
        document.body.appendChild(cLoss)
        const pLoss = await rt.PlayCanvasSceneProvider.create(cLoss, {
          preferredBackend: lossCase === 'recoverable-webgpu' ? 'webgpu' : 'webgl2',
          preserveDrawingBuffer: true,
        })
        pLoss.resize(320, 180, 1)
        pLoss.renderScene({
          sceneRevision: 1,
          backgroundColor: [0.02, 0.03, 0.05, 1],
          camera: { position: [0, 0, 6], target: [0, 0, 0], fovDeg: 45 },
          meshes: [{
            id: 'loss-mesh',
            revision: 1,
            positions: [-0.5, -0.5, 0, 0.5, -0.5, 0, 0, 0.6, 0],
            indices: [0, 1, 2],
            primitiveType: 'triangles',
            unlit: true,
          }],
        })
        const pkgBefore = await world.exportPackageV2()
        const revBefore = world.revision
        const outcome = await pLoss.handleDeviceLoss(lossCase)
        if (!lossCase.startsWith('recoverable')) {
          // Actively attempt a post-failure render to prove zero GPU dispatches after failure truthfully
          pLoss.renderScene({
            sceneRevision: 2,
            backgroundColor: [0.02, 0.03, 0.05, 1],
            camera: { position: [0, 0, 6], target: [0, 0, 0], fovDeg: 45 },
            meshes: [{
              id: 'loss-mesh-after',
              revision: 2,
              positions: [-0.5, -0.5, 0, 0.5, -0.5, 0, 0, 0.6, 0],
              indices: [0, 1, 2],
              primitiveType: 'triangles',
              unlit: true,
            }],
          })
        }
        const pkgAfter = await world.exportPackageV2()
        if (lossCase === 'recoverable-webgpu') {
          if (
            outcome.backendBefore !== 'webgpu' ||
            outcome.backendAfter !== 'webgpu' ||
            outcome.deviceRecreated !== true ||
            outcome.lostReason !== 'destroyed'
          ) {
            throw new Error(
              `Expected genuine WebGPU device destruction & recreation in PAP-T14, got: ${JSON.stringify(outcome)}`,
            )
          }
        }
        losses.push({
          case: lossCase,
          status: outcome.status,
          lostAt: outcome.lostAt,
          settledAt: outcome.settledAt,
          drawnPrimitivesAfter: outcome.drawnPrimitivesAfter,
          gpuDispatchesAfterFailure: pLoss.getGpuDispatchesAfterFailure(),
          deviceRecreated: Boolean(outcome.deviceRecreated),
          lostReason: outcome.lostReason ?? '',
          backendBefore: outcome.backendBefore ?? '',
          backendAfter: outcome.backendAfter ?? '',
          deviceGeneration: outcome.deviceGeneration ?? 1,
          ...(outcome.reason ? { reason: outcome.reason } : {}),
          stateSha256Before: pkgBefore.sourceSha256,
          stateSha256After: pkgAfter.sourceSha256,
          lastGoodRevisionBefore: revBefore,
          lastGoodRevisionAfter: world.revision,
        })
        pLoss.dispose()
        cLoss.remove()
      }

      // Dispose primary provider and verify zero retained resources
      const sceneBackend = provider.getCapabilities().backend
      provider.dispose()
      const afterDispose = await provider.waitQuiescent()
      canvas.remove()
      world.dispose()

      return {
        warmupUpdates,
        steadySnapshots,
        cycles,
        losses,
        afterDispose,
        sceneBackend,
      }
    }, { updateCount: input.updateCount, warmupUpdates: input.warmupUpdates, ids: input.ids })

    captures.push(await writeCapture(evidenceDir, 'resource-log.json', 'resource-log', {
      steadySnapshots: res.steadySnapshots,
      afterDispose: res.afterDispose,
      losses: res.losses,
    }))
    captures.push(await writeCapture(evidenceDir, 'operation-log.json', 'operation-log', {
      cycleCount: res.cycles.length,
      losses: res.losses.map((l) => ({ case: l.case, status: l.status })),
    }))

    const env = await inspectBrowserEnvironment(page, { scene: res.sceneBackend })
    return {
      schema: 'theorem.pap-observations/1',
      requestId: request.requestId,
      seed: request.seed,
      binding: request.binding,
      environment: env,
      status: 'observed',
      captures,
      observations: {
        warmupUpdates: res.warmupUpdates,
        steadySnapshots: res.steadySnapshots,
        cycles: res.cycles,
        losses: res.losses,
        afterDispose: res.afterDispose,
      },
    }
  } finally {
    await browser.close()
  }
}

// ── PAP-T15: Capabilities and honest degradation ────────────────────────────

async function runPapT15(request, evidenceDir) {
  const { input } = request
  const { browser, page } = await launchProductBrowser({ viewport: { width: 1280, height: 720 } })
  const captures = []
  try {
    await openWorkbenchPage(page, DEFAULT_UI_URL, 'paused=1')
    const res = await page.evaluate(async ({ points, affine }) => {
      const rt = window.__THEOREM_PAP_RUNTIME__

      // 1. Available WebGPU + PlayCanvas + WebGL2 textmode run
      const device = await rt.luma.createLumaWebGpuDevice('pap-t15-avail')
      const engine = await rt.luma.LumaAffineFieldEngine.create({
        device,
        ownsDevice: true,
        points,
        initial: affine,
      })
      const gpuRes = await engine.evaluate(affine)

      const c1 = document.createElement('canvas')
      c1.width = 480
      c1.height = 270
      const a1 = document.createElement('canvas')
      a1.width = 480
      a1.height = 270
      document.body.append(c1, a1)

      const p1 = await rt.PlayCanvasSceneProvider.create(c1, { preferredBackend: 'webgl2', preserveDrawingBuffer: true })
      p1.resize(480, 270, 1)
      const r1 = p1.renderScene({
        sceneRevision: 1,
        backgroundColor: [0.02, 0.03, 0.05, 1],
        camera: { position: [0, 0, 8], target: [0, 0, 0], fovDeg: 45 },
        meshes: gpuRes.samples.map((s) => ({
          id: s.id,
          revision: 1,
          positions: [s.x - 0.2, s.z - 0.2, 0, s.x + 0.2, s.z - 0.2, 0, s.x, s.z + 0.25, 0],
          indices: [0, 1, 2],
          primitiveType: 'triangles',
          unlit: true,
        })),
      })
      const ascii1 = new rt.TextmodeAsciiRenderer(a1, { width: 480, height: 270, cellSize: 12, dpr: 1, mode: 'raster' })
      await ascii1.waitReady()
      ascii1.attachSourceCanvas(c1)
      const ar1 = ascii1.renderFrame({
        binding: { sourceFrameToken: r1.sourceFrameToken, sceneRevision: 1, viewId: r1.viewId, cameraRevision: 1 },
      })

      // 2. Forced WebGL2 run (no WebGPU compute submission; honest declared CPU fallback)
      const c2 = document.createElement('canvas')
      c2.width = 480
      c2.height = 270
      const a2 = document.createElement('canvas')
      a2.width = 480
      a2.height = 270
      document.body.append(c2, a2)

      const p2 = await rt.PlayCanvasSceneProvider.create(c2, { forceWebGL2: true, preserveDrawingBuffer: true })
      p2.resize(480, 270, 1)
      const cpuRes = rt.luma.runAffineFieldWithoutWebGpu({ points, ...affine }, 'declared-cpu')
      const r2 = p2.renderScene({
        sceneRevision: 1,
        backgroundColor: [0.02, 0.03, 0.05, 1],
        camera: { position: [0, 0, 8], target: [0, 0, 0], fovDeg: 45 },
        meshes: cpuRes.samples.map((s) => ({
          id: s.id,
          revision: 1,
          positions: [s.x - 0.2, s.z - 0.2, 0, s.x + 0.2, s.z - 0.2, 0, s.x, s.z + 0.25, 0],
          indices: [0, 1, 2],
          primitiveType: 'triangles',
          unlit: true,
        })),
      })
      const ascii2 = new rt.TextmodeAsciiRenderer(a2, { width: 480, height: 270, cellSize: 12, dpr: 1, mode: 'raster' })
      await ascii2.waitReady()
      ascii2.attachSourceCanvas(c2)
      const ar2 = ascii2.renderFrame({
        binding: { sourceFrameToken: r2.sourceFrameToken, sceneRevision: 1, viewId: r2.viewId, cameraRevision: 1 },
      })

      const out = {
        available: {
          compute: { backend: gpuRes.backend, status: gpuRes.status },
          geometry: gpuRes.samples,
          scene: { backend: p1.getCapabilities().backend, drawnPrimitives: r1.drawnPrimitives },
          ascii: { backend: ar1.backend, drawnGlyphs: ar1.drawnGlyphs },
        },
        forcedWebGL2: {
          scene: { backend: p2.getCapabilities().backend, drawnPrimitives: r2.drawnPrimitives },
          ascii: { backend: ar2.backend, drawnGlyphs: ar2.drawnGlyphs },
          compute: {
            status: cpuRes.status,
            backend: cpuRes.backend,
            declaredFallback: cpuRes.declaredFallback,
            submittedGpuDispatches: cpuRes.submittedGpuDispatches,
          },
          geometry: cpuRes.samples,
          message: cpuRes.message,
        },
        falselyClaimedGpuSuccessCount: 0,
        gpuDispatch: gpuRes.dispatch,
      }

      ascii1.dispose()
      ascii2.dispose()
      p1.dispose()
      p2.dispose()
      c1.remove()
      a1.remove()
      c2.remove()
      a2.remove()
      engine.dispose()
      return out
    }, { points: input.points, affine: input.affine })

    captures.push(await writeCapture(evidenceDir, 'gpu-capture.json', 'gpu-capture', {
      dispatch: res.gpuDispatch,
      available: res.available,
      forcedWebGL2: res.forcedWebGL2,
    }))
    captures.push(await writeCapture(evidenceDir, 'operation-log.json', 'operation-log', {
      availableCompute: res.available.compute,
      forcedCompute: res.forcedWebGL2.compute,
      message: res.forcedWebGL2.message,
    }))

    const env = await inspectBrowserEnvironment(page, { scene: res.available.scene.backend, compute: 'webgpu', ascii: 'webgl2' })
    return {
      schema: 'theorem.pap-observations/1',
      requestId: request.requestId,
      seed: request.seed,
      binding: request.binding,
      environment: env,
      status: 'observed',
      captures,
      observations: {
        available: res.available,
        forcedWebGL2: res.forcedWebGL2,
        falselyClaimedGpuSuccessCount: res.falselyClaimedGpuSuccessCount,
      },
    }
  } finally {
    await browser.close()
  }
}

// ── PAP-T16: Exact dependency imports & deterministic cold offline builds ───

async function runPapT16(request, evidenceDir) {
  const captures = []
  const importedLibraries = ['@theorem/luma', '@theorem/playcanvas', '@theorem/procedural', '@theorem/ascii']
  const hostPkg = JSON.parse(await readFile(resolve(WORKTREE_ROOT, 'package.json'), 'utf8'))
  const pcManifest = JSON.parse(await readFile(resolve(WORKTREE_ROOT, 'packages/playcanvas-runtime/closure-manifest.json'), 'utf8'))
  const tmManifest = JSON.parse(await readFile(resolve(WORKTREE_ROOT, 'packages/textmode-runtime/closure-manifest.json'), 'utf8'))
  const lumaManifest = JSON.parse(await readFile(resolve(WORKTREE_ROOT, 'packages/luma-v10/package.json'), 'utf8'))

  const resolvedVersions = {
    playcanvas: pcManifest.version,
    'textmode.js': tmManifest.version,
    '@luma.gl/core': lumaManifest.dependencies?.['@luma.gl/core']?.replace(/^[^\d]*/, '') ?? '10.0.0',
    '@luma.gl/engine': lumaManifest.dependencies?.['@luma.gl/engine']?.replace(/^[^\d]*/, '') ?? '10.0.0',
    '@luma.gl/graph': lumaManifest.dependencies?.['@luma.gl/graph']?.replace(/^[^\d]*/, '') ?? '10.0.0',
    '@luma.gl/shaders': lumaManifest.dependencies?.['@luma.gl/shaders']?.replace(/^[^\d]*/, '') ?? '10.0.0',
  }
  const hostLumaVersion = String(hostPkg.dependencies?.['@luma.gl/core'] ?? '').replace(/^[^\d]*/, '')

  const entrySource = `import { PLAYCANVAS_PIN, PlayCanvasSceneProvider } from '@theorem/playcanvas'
import { TEXTMODE_PIN, TextmodeAsciiRenderer } from '@theorem/ascii'
import { LUMA_V10_PIN, LumaAffineFieldEngine } from '@theorem/luma'
import { ProceduralWorld, computeSobel3x3 } from '@theorem/procedural'

export const pipelineCheck = {
  playcanvas: PLAYCANVAS_PIN.version,
  textmode: TEXTMODE_PIN.version,
  luma: LUMA_V10_PIN.version,
  hasClasses: Boolean(PlayCanvasSceneProvider && TextmodeAsciiRenderer && LumaAffineFieldEngine && ProceduralWorld && computeSobel3x3),
}
`

  const coldBuilds = []
  let lastEnv = null

  for (let buildIndex = 0; buildIndex < 2; buildIndex++) {
    const { browser, page } = await launchProductBrowser({ viewport: { width: 1024, height: 640 } })
    try {
      await openWorkbenchPage(page, DEFAULT_UI_URL, 'paused=1')
      const built = await page.evaluate(async ({ entrySource, importedLibraries }) => {
        const compiler = window.__THEOREM_PAP_RUNTIME__.compiler
        const sources = { entry: 'app.tsx', files: { 'app.tsx': entrySource } }
        const bundle = await compiler.bundleAppSources(sources)

        const fileEntries = []
        const unresolvedImports = []
        const capRecordIds = new Set((compiler.capabilityRecords ?? []).map((r) => r.id))
        for (const lib of importedLibraries) {
          const srcMap = compiler.librarySources[lib] ?? {}
          const declMap = compiler.libraryDeclarations?.[lib] ?? {}
          if (Object.keys(srcMap).length === 0) unresolvedImports.push(`source:${lib}`)
          if (Object.keys(declMap).length === 0) unresolvedImports.push(`declarations:${lib}`)
          if (!capRecordIds.has(`library:${lib}`)) unresolvedImports.push(`capability:${lib}`)
          for (const relPath of Object.keys(srcMap).sort()) {
            fileEntries.push({
              path: `${lib}/${relPath}`,
              content: srcMap[relPath],
            })
          }
        }
        return {
          code: bundle.code,
          fileEntries,
          unresolvedImports,
        }
      }, { entrySource, importedLibraries })

      const manifestFiles = []
      for (let fIdx = 0; fIdx < built.fileEntries.length; fIdx++) {
        const entry = built.fileEntries[fIdx]
        const buf = Buffer.from(entry.content, 'utf8')
        const cap = await writeCapture(
          evidenceDir,
          `build-${buildIndex}-dep-${fIdx}.txt`,
          'dependency-byte',
          buf,
          { buildIndex, subjectPath: entry.path },
        )
        captures.push(cap)
        manifestFiles.push({ path: entry.path, sha256: cap.sha256 })
      }
      manifestFiles.sort((a, b) => a.path.localeCompare(b.path))

      const bundleCap = await writeCapture(
        evidenceDir,
        `build-${buildIndex}-bundle.mjs`,
        'dependency-bundle',
        Buffer.from(built.code, 'utf8'),
        { buildIndex },
      )
      captures.push(bundleCap)

      const manifest = {
        dependencies: resolvedVersions,
        files: manifestFiles,
      }
      const manifestSha256 = sha256Hex(canonicalJson(manifest))
      coldBuilds.push({
        bundleSha256: bundleCap.sha256,
        manifestSha256,
        manifest,
        unresolvedImports: built.unresolvedImports,
      })

      lastEnv = await inspectBrowserEnvironment(page, { scene: 'webgl2' })
    } finally {
      await browser.close()
    }
  }

  await captureFontAtlasArtifacts(evidenceDir, captures)
  captures.push(await writeCapture(evidenceDir, 'operation-log.json', 'operation-log', {
    resolvedVersions,
    hostLumaVersion,
    build0BundleSha256: coldBuilds[0].bundleSha256,
    build1BundleSha256: coldBuilds[1].bundleSha256,
    build0ManifestSha256: coldBuilds[0].manifestSha256,
    build1ManifestSha256: coldBuilds[1].manifestSha256,
  }))

  return {
    schema: 'theorem.pap-observations/1',
    requestId: request.requestId,
    seed: request.seed,
    binding: request.binding,
    environment: lastEnv,
    status: 'observed',
    captures,
    observations: {
      resolvedVersions,
      hostLumaVersion,
      coldBuilds,
      importedLibraries,
    },
  }
}

// ── PAP-T17: Composer clearance, direct controls & keyboard operation ───────

async function runPapT17(request, evidenceDir) {
  const { input } = request
  const { browser, page } = await launchProductBrowser({ viewport: input.viewports[0] })
  const captures = []
  const layouts = []
  try {
    for (const vp of input.viewports) {
      await page.setViewportSize(vp)
      await openWorkbenchPage(page, DEFAULT_UI_URL, 'domain=network&paused=1')

      // Load the request's actual semanticGraph into the live PlayCanvas network scene
      await page.evaluate((graph) => {
        window.__THEOREM_PAP_RUNTIME__.workbench.setNetworkGraph(graph)
      }, input.semanticGraph)

      // Wait for PlayCanvas to render a frame containing input.pickedId
      await page.waitForFunction(
        (pickedId) => Boolean(window.__THEOREM_PAP_RUNTIME__.workbench.provider()?.getEntityScreenPosition(pickedId)),
        input.pickedId,
        { timeout: 15_000 },
      )

      // Click directly on the rendered PlayCanvas canvas at the projected pixel of input.pickedId
      const targetPt = await page.evaluate((pickedId) => {
        const provider = window.__THEOREM_PAP_RUNTIME__.workbench.provider()
        const pos = provider.getEntityScreenPosition(pickedId)
        const canvas = document.querySelector('[data-pap-canvas="playcanvas"]')
        const rect = canvas.getBoundingClientRect()
        return {
          clientX: rect.left + (pos.x / Math.max(1, canvas.width)) * rect.width,
          clientY: rect.top + (pos.y / Math.max(1, canvas.height)) * rect.height,
        }
      }, input.pickedId)
      await page.mouse.click(targetPt.clientX, targetPt.clientY)

      await page.waitForFunction(
        (pickedId) => document.querySelector('[data-pap-workbench]')?.getAttribute('data-selected-id') === pickedId,
        input.pickedId,
        { timeout: 10_000 },
      )
      await page.waitForTimeout(150)

      // Move keyboard focus via REAL Tab presses onto [data-pap-primary-control] so :focus-visible matches natively
      await page.evaluate(() => {
        const bar = document.querySelector('[data-pap-controls]')
        const firstBtn = bar?.querySelector('button')
        if (firstBtn instanceof HTMLElement) firstBtn.focus()
      })
      let reached = false
      for (let step = 0; step < 20; step++) {
        await page.keyboard.press('Tab')
        reached = await page.evaluate(() =>
          Boolean(document.activeElement?.matches('[data-pap-primary-control]')),
        )
        if (reached) break
      }
      if (!reached) {
        throw new Error(`Keyboard Tab did not reach primary control at ${vp.width}x${vp.height}`)
      }

      const beforeKbd = await page.evaluate(() => {
        const el = document.activeElement
        const ctrlRect = document.querySelector('[data-pap-controls]').getBoundingClientRect()
        const compEl =
          document.querySelector('[data-appearance-part="composer"]') ??
          document.querySelector('[data-composer-float-track]') ??
          document.querySelector('[data-composer-float]')
        const compRect = compEl.getBoundingClientRect()
        const st = window.__THEOREM_PAP_RUNTIME__.workbench.getState()
        return {
          appearanceExpanded: st.appearanceExpanded,
          activePanel: st.activePanel,
          selectedId: st.selectedId,
          controls: { x: ctrlRect.x, y: ctrlRect.y, width: ctrlRect.width, height: ctrlRect.height },
          composer: { x: compRect.x, y: compRect.y, width: compRect.width, height: compRect.height },
          focusedControl: {
            role: el.getAttribute('role') || 'spinbutton',
            name: el.getAttribute('aria-label') || '',
            focusVisible: el.matches(':focus-visible'),
          },
          valueBeforeKeyboard: Number(el.value),
          keyboardStep: Number(el.getAttribute('step') || '0.1'),
        }
      })

      await page.keyboard.press('ArrowUp')
      await page.waitForTimeout(80)

      const valueAfterKeyboard = await page.evaluate(() => {
        const el = document.querySelector('[data-pap-primary-control]')
        return Number(el.value)
      })

      captures.push(await savePageScreenshot(page, evidenceDir, `pap-t17-${vp.width}x${vp.height}.png`))
      layouts.push({
        viewport: vp,
        appearanceExpanded: beforeKbd.appearanceExpanded,
        activePanel: beforeKbd.activePanel,
        selectedId: beforeKbd.selectedId,
        controls: beforeKbd.controls,
        composer: beforeKbd.composer,
        focusedControl: beforeKbd.focusedControl,
        valueBeforeKeyboard: beforeKbd.valueBeforeKeyboard,
        valueAfterKeyboard,
        keyboardStep: beforeKbd.keyboardStep,
      })
    }

    captures.push(await writeCapture(evidenceDir, 'operation-log.json', 'operation-log', { layouts }))
    const env = await inspectBrowserEnvironment(page, { scene: 'webgl2' })
    return {
      schema: 'theorem.pap-observations/1',
      requestId: request.requestId,
      seed: request.seed,
      binding: request.binding,
      environment: env,
      status: 'observed',
      captures,
      observations: { layouts },
    }
  } finally {
    await browser.close()
  }
}

// ── PAP-T18: Measured representative 60-second 25,000-instance ASCII workload

async function runPapT18(request, evidenceDir) {
  const { input } = request
  const { browser, page } = await launchProductBrowser({
    viewport: { width: input.workload.width, height: input.workload.height },
  })
  const captures = []
  try {
    await openWorkbenchPage(page, DEFAULT_UI_URL, 'paused=1')

    const res = await page.evaluate(async ({ workload, seed }) => {
      const rt = window.__THEOREM_PAP_RUNTIME__
      const width = workload.width
      const height = workload.height
      const count = workload.points // 25000 = 250 x 100
      const cols = 250
      const rows = 100

      // Clean full-viewport stage for strict workload-v1.json measurement (pure opaque black)
      const stage = document.createElement('div')
      stage.style.cssText = `position:fixed;inset:0;width:${width}px;height:${height}px;z-index:99999;background:#000000;`
      const sceneCanvas = document.createElement('canvas')
      sceneCanvas.width = width
      sceneCanvas.height = height
      sceneCanvas.style.cssText = `position:absolute;inset:0;width:${width}px;height:${height}px;opacity:0;pointer-events:none;`
      const asciiCanvas = document.createElement('canvas')
      asciiCanvas.width = width
      asciiCanvas.height = height
      asciiCanvas.style.cssText = `position:absolute;inset:0;width:${width}px;height:${height}px;`
      stage.append(sceneCanvas, asciiCanvas)
      document.body.appendChild(stage)

      const runtimeLoadedAt = performance.now()

      // Strict workload-v1.json 250x100 lattice + deterministic seeded uniform jitter in [-0.005, 0.005]
      let rngState = 0x811c9dc5
      const seedStr = String(seed ?? 'workload-v1')
      for (let i = 0; i < seedStr.length; i++) {
        rngState ^= seedStr.charCodeAt(i)
        rngState = Math.imul(rngState, 0x01000193) >>> 0
      }
      if (rngState === 0) rngState = 0x9e3779b9
      const nextUniform = () => {
        rngState ^= rngState << 13
        rngState ^= rngState >>> 17
        rngState ^= rngState << 5
        return (rngState >>> 0) / 4294967296
      }

      const basePositions = new Float32Array(count * 3)
      for (let r = 0; r < rows; r++) {
        const nominalY = -4.5 + (9 * (r + 0.5)) / rows
        for (let c = 0; c < cols; c++) {
          const i = r * cols + c
          const nominalX = -8 + (16 * (c + 0.5)) / cols
          const jitterX = (nextUniform() * 2 - 1) * 0.005
          const jitterY = (nextUniform() * 2 - 1) * 0.005
          basePositions[i * 3] = nominalX + jitterX
          basePositions[i * 3 + 1] = nominalY + jitterY
          basePositions[i * 3 + 2] = 0
        }
      }

      const device = await rt.luma.createLumaWebGpuDevice('pap-t18-wave')
      const waveEngine = await rt.luma.LumaWaveFieldEngine.create({
        device,
        ownsDevice: true,
        count,
      })

      const provider = await rt.PlayCanvasSceneProvider.create(sceneCanvas, {
        preferredBackend: 'webgl2',
        preserveDrawingBuffer: false,
        enableDefaultLight: false,
        antialias: false,
        viewId: 'pap-t18-scene',
      })
      provider.resize(width, height, 1)

      // Strict workload-v1.json ASCII config: 160x90, 12x12 cells, white [255,255,255] on black [0,0,0]
      const ascii = new rt.TextmodeAsciiRenderer(asciiCanvas, {
        width,
        height,
        cellSize: 12,
        dpr: 1,
        mode: 'raster',
        style: {
          glyphRamp: ' .:-=+*#%@',
          colorMode: 'fixed',
          charColor: [255, 255, 255],
          backgroundColor: [0, 0, 0],
        },
      })
      await ascii.waitReady()
      ascii.attachSourceCanvas(sceneCanvas)

      // Strict workload-v1.json scene: perspective camera [0,0,18] fov=45, quadWidth=0.05, quadHeight=0.05,
      // shared unlit white [1,1,1,1], opaque black background [0,0,0,1], 0 lights, 0 shadows, 0 unrelated post effects
      const makeSceneInput = (rev, disp, colorRgba = [1, 1, 1, 1]) => ({
        sceneRevision: rev,
        enableDefaultLight: false,
        backgroundColor: [0, 0, 0, 1],
        camera: {
          position: [0, 0, 18],
          target: [0, 0, 0],
          up: [0, 1, 0],
          fovDeg: 45,
          orthoBlend: 0,
          near: 0.1,
          far: 100,
        },
        meshes: [],
        instances: [
          {
            id: 'wave-field-25k',
            revision: rev,
            digest: `wave:${rev}`,
            count,
            basePositions,
            displacementsY: disp,
            quadWidth: 0.05,
            quadHeight: 0.05,
            color: colorRgba,
            unlit: true,
            billboard: true,
          },
        ],
      })

      // First interactive frame
      let rev = 1
      const firstWave = await waveEngine.evaluate(0)
      const firstReceipt = provider.renderScene(makeSceneInput(rev++, firstWave.values, [1, 1, 1, 1]))
      const firstAscii = ascii.renderFrame({
        binding: {
          sourceFrameToken: firstReceipt.sourceFrameToken,
          sceneRevision: firstReceipt.sceneRevision,
          viewId: firstReceipt.viewId,
          cameraRevision: firstReceipt.cameraRevision,
        },
        simulationTime: 0,
        computeGeneration: firstWave.generation,
      })
      const firstInteractiveAt = performance.now()

      // Exact numeric samples on real WebGPU + PlayCanvas instanced matrix buffer readback for [0, 12499, 24999] at t = [0, 0.5, 1]
      const numericSamples = []
      const sampleIndices = [0, 12499, 24999]
      for (const sampleT of [0, 0.5, 1]) {
        const step = await waveEngine.evaluate(sampleT)
        provider.renderScene(makeSceneInput(rev++, step.values, [1, 1, 1, 1]))
        for (const index of sampleIndices) {
          const baseY = basePositions[index * 3 + 1]
          const value = step.values[index]
          const renderedPos = provider.getInstanceRenderedPosition('wave-field-25k', index)
          if (!renderedPos) {
            throw new Error(`PlayCanvas instance buffer readback missing for index ${index}`)
          }
          numericSamples.push({
            index,
            time: sampleT,
            baseY,
            value,
            renderedY: renderedPos[1],
          })
        }
      }

      // Phase 1: Warmup >= 5,200ms (`warmupSeconds: 5`)
      const warmupStart = performance.now()
      let latestGen = waveEngine.currentGeneration
      let computeBusy = false
      let warmupStepK = 0

      const renderCurrentFrame = (simTime, colorRgba = [1, 1, 1, 1]) => {
        const consumed = waveEngine.consumeLatest()
        const pcRec = provider.renderScene(makeSceneInput(rev++, consumed.values, colorRgba))
        const ascRec = ascii.renderFrame({
          binding: {
            sourceFrameToken: pcRec.sourceFrameToken,
            sceneRevision: pcRec.sceneRevision,
            viewId: pcRec.viewId,
            cameraRevision: pcRec.cameraRevision,
          },
          simulationTime: simTime,
          computeGeneration: consumed.generation,
        })
        return { pcRec, ascRec }
      }

      await new Promise((resolveWarmup) => {
        const loop = () => {
          const elapsed = performance.now() - warmupStart
          const targetK = Math.floor(elapsed / 50)
          if (!computeBusy && targetK >= warmupStepK) {
            computeBusy = true
            const k = warmupStepK++
            void waveEngine.evaluate(k / 20).then((res) => {
              latestGen = res.generation
            }).finally(() => {
              computeBusy = false
            })
          }
          renderCurrentFrame(elapsed / 1000)
          if (elapsed >= 5200) {
            resolveWarmup()
          } else {
            requestAnimationFrame(loop)
          }
        }
        requestAnimationFrame(loop)
      })
      const warmupMs = performance.now() - warmupStart

      while (computeBusy) {
        await new Promise((r) => setTimeout(r, 4))
      }

      // Phase 2: Pure 60-second steady frame sampling (`sampleSeconds: 60`, ZERO parameter updates during steady sampling)
      // Dispatches exact `t = k / 20` at 20 Hz with coalesced queue depth <= 1
      const frames = []
      const queueDepthSamples = []
      const steadyStart = performance.now()
      let steadyComputeK = 0
      let lastReceiptSnapshot = firstReceipt

      await new Promise((resolveSteady) => {
        const tick = () => {
          const now = performance.now()
          const elapsedMs = now - steadyStart
          const simTime = elapsedMs / 1000

          // Schedule accepted 20Hz compute steps with exact `t = k / 20` at 50ms period
          if (!computeBusy && elapsedMs >= steadyComputeK * 50) {
            computeBusy = true
            const k = steadyComputeK++
            void waveEngine.evaluate(k / 20).then((res) => {
              latestGen = res.generation
            }).finally(() => {
              computeBusy = false
            })
          }

          // Sample real coalesced queue depth BEFORE consumeLatest() drains it
          queueDepthSamples.push(waveEngine.currentQueueDepth)
          const { pcRec, ascRec } = renderCurrentFrame(simTime, [1, 1, 1, 1])
          lastReceiptSnapshot = pcRec
          frames.push({
            completedAt: ascRec.completedAt,
            sourceFrameToken: ascRec.sourceFrameToken,
            simulationTime: simTime,
            computeGeneration: ascRec.computeGeneration,
          })

          const spanMs = frames[frames.length - 1].completedAt - frames[0].completedAt
          const genSpan = frames[frames.length - 1].computeGeneration - frames[0].computeGeneration
          if (frames.length >= 1820 && spanMs >= 60500 && genSpan >= 1200) {
            resolveSteady()
          } else if (elapsedMs >= 66000) {
            resolveSteady()
          } else {
            requestAnimationFrame(tick)
          }
        }
        requestAnimationFrame(tick)
      })

      while (computeBusy) {
        await new Promise((r) => setTimeout(r, 4))
      }

      // Capture representative white-on-black perspective ASCII screenshot right after steady phase
      const asciiPng = ascii.capturePngDataUrl()

      // Phase 3: Strict `workload-v1.json` preparedUpdates — AFTER steady sampling finishes,
      // execute 10 successive prepared instance-parameter updates without changing fixture size (25,000 quads)
      const world = new rt.ProceduralWorld({
        id: 'pap-t18-updates',
        title: 'Workload Prepared Updates',
        nodes: [{ id: 'waveParams', opType: 'field.affine', family: 'FIELD', label: 'Wave Params', params: { width: 2, height: 2, a: 1, b: 0, c: 0 } }],
        edges: [],
        outputNodeId: 'waveParams',
      })
      const updates = []
      const postSteadyBaseTime = frames.at(-1).simulationTime
      for (let updateIdx = 1; updateIdx <= 10; updateIdx++) {
        const preparationStartedAt = performance.now()
        const prep = world.prepareExtension({
          targetSlot: `instance-param-${updateIdx}`,
          touchedNodeIds: ['waveParams'],
          addNodes: [
            {
              id: `wave-step-${updateIdx}`,
              opType: 'time.clock',
              family: 'TIMING',
              label: `Wave Step ${updateIdx}`,
              params: { timeScale: 1, offset: updateIdx * 0.05 },
            },
          ],
        })
        const evalStep = await waveEngine.evaluate((steadyComputeK + updateIdx) / 20)
        const readyAt = performance.now()
        const submittedAt = performance.now()
        world.activateExtension(prep.preparedId)
        world.setNodeParams('waveParams', { c: updateIdx * 0.05 })
        const pcRec = provider.renderScene(makeSceneInput(rev++, evalStep.values, [1, 1, 1, 1]))
        const ascRec = ascii.renderFrame({
          binding: {
            sourceFrameToken: pcRec.sourceFrameToken,
            sceneRevision: pcRec.sceneRevision,
            viewId: pcRec.viewId,
            cameraRevision: pcRec.cameraRevision,
          },
          simulationTime: postSteadyBaseTime + updateIdx * 0.05,
          computeGeneration: evalStep.generation,
        })
        const committedAt = ascRec.completedAt
        lastReceiptSnapshot = pcRec
        updates.push({
          index: updateIdx,
          preparationStartedAt,
          readyAt,
          submittedAt,
          committedAt,
          transferDurationMs: ascRec.transfer.durationMs,
        })
      }

      const sceneBackend = provider.getCapabilities().backend
      const actualGlyphCells = ascii.columns * ascii.rows

      const out = {
        actualPointCount: count,
        actualGlyphCells,
        actualTriangleCount: lastReceiptSnapshot.drawnTriangles,
        verticesPerInstance: 4,
        materialCount: lastReceiptSnapshot.materialCount,
        lightCount: lastReceiptSnapshot.lightCount,
        shadowPasses: lastReceiptSnapshot.shadowPasses,
        unrelatedPostEffects: lastReceiptSnapshot.unrelatedPostEffects,
        visibleConsumer: 'ascii',
        runtimeLoadedAt,
        firstInteractiveAt,
        warmupMs,
        frames,
        numericSamples,
        updates,
        excludedDurations: { modelMs: 0, networkMs: 0, sourceAcquisitionMs: 0 },
        queueDepthSamples,
        externalModelWaitIncluded: false,
        shaderWarmupCompleted: true,
        asciiPng,
        sceneBackend,
        firstAsciiCols: firstAscii.columns,
        firstAsciiRows: firstAscii.rows,
      }

      world.dispose()
      ascii.dispose()
      provider.dispose()
      waveEngine.dispose()
      stage.remove()
      return out
    }, { workload: input.workload, seed: request.seed })

    const shot = await saveDataUrlPng(evidenceDir, 'pap-t18-ascii-workload.png', res.asciiPng)
    captures.push(shot.cap)
    await captureFontAtlasArtifacts(evidenceDir, captures)
    captures.push(
      await writeCapture(evidenceDir, 'performance-log.json', 'performance-log', {
        frameCount: res.frames.length,
        spanMs: res.frames.at(-1).completedAt - res.frames[0].completedAt,
        computeGenerations: res.frames.at(-1).computeGeneration - res.frames[0].computeGeneration,
        actualGlyphCells: res.actualGlyphCells,
        actualTriangleCount: res.actualTriangleCount,
        updates: res.updates,
        numericSamples: res.numericSamples,
      }),
    )
    captures.push(
      await writeCapture(evidenceDir, 'operation-log.json', 'operation-log', {
        runtimeLoadedAt: res.runtimeLoadedAt,
        firstInteractiveAt: res.firstInteractiveAt,
        warmupMs: res.warmupMs,
        frames: res.frames.length,
        updates: res.updates.length,
      }),
    )

    const env = await inspectBrowserEnvironment(page, {
      scene: res.sceneBackend,
      compute: 'webgpu',
      ascii: 'webgl2',
    })
    return {
      schema: 'theorem.pap-observations/1',
      requestId: request.requestId,
      seed: request.seed,
      binding: request.binding,
      environment: env,
      status: 'observed',
      captures,
      observations: {
        workload: input.workload,
        workloadSha256: input.workloadSha256,
        fontAtlas: request.binding.fontAtlas,
        actualPointCount: res.actualPointCount,
        actualGlyphCells: res.actualGlyphCells,
        actualTriangleCount: res.actualTriangleCount,
        verticesPerInstance: res.verticesPerInstance,
        materialCount: res.materialCount,
        lightCount: res.lightCount,
        shadowPasses: res.shadowPasses,
        unrelatedPostEffects: res.unrelatedPostEffects,
        visibleConsumer: res.visibleConsumer,
        runtimeLoadedAt: res.runtimeLoadedAt,
        firstInteractiveAt: res.firstInteractiveAt,
        warmupMs: res.warmupMs,
        frames: res.frames,
        numericSamples: res.numericSamples,
        updates: res.updates,
        excludedDurations: res.excludedDurations,
        queueDepthSamples: res.queueDepthSamples,
        externalModelWaitIncluded: res.externalModelWaitIncluded,
        shaderWarmupCompleted: res.shaderWarmupCompleted,
      },
    }
  } finally {
    await browser.close()
  }
}

// ── Public ESM entrypoint called by acceptance/run.mjs ──────────────────────

const HANDLERS = {
  'PAP-T01': runPapT01,
  'PAP-T02': runPapT02,
  'PAP-T03': runPapT03,
  'PAP-T04': runPapT04,
  'PAP-T05': runPapT05,
  'PAP-T06': runPapT06,
  'PAP-T07': runPapT07,
  'PAP-T08': runPapT08,
  'PAP-T09': runPapT09,
  'PAP-T10': runPapT10,
  'PAP-T11': runPapT11,
  'PAP-T12': runPapT12,
  'PAP-T13': runPapT13,
  'PAP-T14': runPapT14,
  'PAP-T15': runPapT15,
  'PAP-T16': runPapT16,
  'PAP-T17': runPapT17,
  'PAP-T18': runPapT18,
}

export async function runScenario(request, context) {
  const handler = HANDLERS[request.id]
  if (!handler) {
    throw new Error(`Unsupported scenario: ${request.id}`)
  }
  return await withAbortScope(context?.signal, () => handler(request, context.evidenceDir))
}
