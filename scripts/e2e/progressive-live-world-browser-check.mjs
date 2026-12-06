#!/usr/bin/env node
/**
 * Real Chromium Playwright verification of the 4 Progressive Artifact & Live
 * Construction follow-ups:
 *
 * 1. Explicit 3D/procedural scene readiness (real WebGL2 ProceduralStageView +
 *    scene readiness gate refusing the 180ms layout-resize fallback).
 * 2. Real product path `app.control` addressing an already-running WebGL2
 *    ProceduralWorld (`world.inspect`, `world.prepare`, `world.activate`,
 *    `world.set_params`), preserving unrelated human edits and surfacing
 *    explicit conflicts on overlapping edits without reloading the iframe.
 * 3. Production simulation/procedural state handoff (`frame.export_state` ->
 *    `frame.adopt_state`) preserving live timeline, camera offset, node params,
 *    and dynamically added operators across full source replacement, plus
 *    clean abort on incompatible handoff.
 * 4. Real in-iframe pointer drag (`page.mouse.down/move/up`) and authentic
 *    Chromium CDP IME composition (`Input.imeSetComposition` / `Input.insertText`)
 *    deferring standby swaps across the iframe boundary and adopting final
 *    post-interaction state on release/commit.
 */
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright-core'

const CHROME =
  process.env.CHROME ??
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const ROOT = process.cwd()
const OUT_DIR =
  process.env.PROGRESSIVE_OUT_DIR || '/tmp/theorem-progressive-live-world-e2e'
mkdirSync(OUT_DIR, { recursive: true })

const PORT = Number(process.env.PROGRESSIVE_PORT || 3498)
const BASE_URL = `http://127.0.0.1:${PORT}`

function proceduralAppHtml({ extraCanopy = false, tag = 'rev1' }) {
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="theorem:readiness" content="procedural" />
  <style>
    html, body, #root { margin: 0; width: 100%; height: 100%; overflow: hidden; background: #050507; }
  </style>
</head>
<body>
  <div id="root" data-procedural-tag="${tag}"></div>
  <script type="text/theorem-source" data-path="main.tsx">
    import { useMemo } from 'react'
    import { createRoot } from 'react-dom/client'
    import { ProceduralStageView, ProceduralWorld } from '@theorem/procedural'

    function createWorld() {
      const nodes = [
        { id: 'clock', opType: 'time.clock', family: 'TIMING' as const, label: 'Clock', params: {}, position: { x: 0, y: 0 } },
        {
          id: 'box',
          opType: 'geom.box',
          family: 'GEOMETRY' as const,
          label: 'Pavilion',
          params: { width: 4, height: 2.5, depth: 3, center: [0, 1.25, 0], color: '#38bdf8' },
          position: { x: 160, y: 0 },
        },
        ${
          extraCanopy
            ? `{
          id: 'canopy',
          opType: 'geom.box',
          family: 'GEOMETRY' as const,
          label: 'Canopy',
          params: { width: 5.2, height: 0.35, depth: 4.2, center: [0, 3.1, 0], color: '#fbbf24' },
          position: { x: 160, y: 120 },
        },`
            : ''
        }
        {
          id: 'merge',
          opType: 'geom.merge',
          family: 'GEOMETRY' as const,
          label: 'Merge',
          params: {},
          position: { x: 340, y: 40 },
        },
        {
          id: 'camera',
          opType: 'camera.rig',
          family: 'CAMERA' as const,
          label: 'Camera',
          params: {
            offset: [0, 0, 0],
            waypoints: [
              { t: 0, position: [6.5, 5.2, 9.5], target: [0, 1.6, 0], fovDeg: 46, orthoBlend: 0, orthoHeight: 16 },
              { t: 10, position: [-5.5, 5.8, 9.5], target: [0, 1.6, 0], fovDeg: 46, orthoBlend: 0, orthoHeight: 16 },
            ],
          },
          position: { x: 340, y: 180 },
        },
        {
          id: 'render',
          opType: 'render.lineScene',
          family: 'RENDER' as const,
          label: 'Render',
          params: { showHiddenLines: true, backgroundColor: '#050507', lineBrightness: 1.15 },
          position: { x: 540, y: 80 },
        },
        {
          id: 'comp',
          opType: 'comp.imageBlend',
          family: 'COMP' as const,
          label: 'Composite',
          params: { opacity: 0, mode: 'crossfade' },
          position: { x: 740, y: 80 },
        },
      ]
      const edges = [
        { id: 'e_clk_cam', fromNode: 'clock', fromPort: 'time', toNode: 'camera', toPort: 'time' },
        { id: 'e1', fromNode: 'box', fromPort: 'geometry', toNode: 'merge', toPort: 'g0' },
        ${extraCanopy ? `{ id: 'e2', fromNode: 'canopy', fromPort: 'geometry', toNode: 'merge', toPort: 'g1' },` : ''}
        { id: 'e3', fromNode: 'merge', fromPort: 'geometry', toNode: 'render', toPort: 'geometry' },
        { id: 'e4', fromNode: 'camera', fromPort: 'camera', toNode: 'render', toPort: 'camera' },
        { id: 'e5', fromNode: 'render', fromPort: 'render', toNode: 'comp', toPort: 'scene' },
      ]
      return new ProceduralWorld({
        id: 'live-pavilion',
        title: 'Live Pavilion (${tag})',
        timeline: { duration: 10, fps: 30, currentTime: 0, playing: false, seed: 11 },
        nodes,
        edges,
        outputNodeId: 'comp',
      })
    }

    function App() {
      const world = useMemo(() => createWorld(), [])
      return <ProceduralStageView world={world} />
    }

    createRoot(document.getElementById('root')!).render(<App />)
  </script>
</body>
</html>`
}

const PROCEDURAL_INCOMPATIBLE_REV3_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="theorem:readiness" content="procedural" />
  <style>html, body, #root { margin: 0; width: 100%; height: 100%; background: #050507; color: #fff; }</style>
</head>
<body>
  <div id="root"></div>
  <script type="text/theorem-source" data-path="main.tsx">
    import { useEffect } from 'react'
    import { createRoot } from 'react-dom/client'

    function BadReplacement() {
      useEffect(() => {
        const unreg = window.theorem.handoff.registerAdopter(() => ({
          ok: false,
          reason: 'Incompatible procedural state migration v2 refused',
        }))
        void window.theorem.readyForInteraction({
          kind: 'procedural',
          hydrated: true,
          stateRestored: true,
          subjectRendered: true,
          firstSubjectRendered: true,
          shadersReady: true,
          drawnPrimitives: 1,
          interactionReady: true,
        })
        return () => unreg()
      }, [])
      return <div data-bad-rev="3">Bad Rev 3</div>
    }

    createRoot(document.getElementById('root')!).render(<BadReplacement />)
  </script>
</body>
</html>`

function dragImeHtml(rev) {
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    html, body, #root { margin: 0; width: 100%; height: 100%; background: #0b1020; color: #f8fafc; font-family: system-ui, sans-serif; }
    .stage { display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; gap: 18px; }
    .badge { padding: 6px 14px; border-radius: 999px; border: 1px solid #38bdf8; color: #7dd3fc; font-size: 13px; }
    .drag-zone { width: 320px; height: 72px; border-radius: 14px; border: 2px solid #38bdf8; background: #1e293b; display: flex; align-items: center; justify-content: center; cursor: grab; user-select: none; -webkit-user-select: none; touch-action: none; font-weight: 700; font-size: 20px; }
    input { width: 260px; padding: 10px 14px; border-radius: 10px; border: 1px solid #64748b; background: #0f172a; color: #f8fafc; font-size: 16px; }
  </style>
</head>
<body>
  <div id="root"></div>
  <script type="text/theorem-source" data-path="main.tsx">
    import { useEffect, useRef, useState } from 'react'
    import { createRoot } from 'react-dom/client'

    function App() {
      const [dragValue, setDragValue] = useState(10)
      const [note, setNote] = useState('')
      const dragRef = useRef(10)
      const noteRef = useRef('')
      const draggingRef = useRef(false)
      const startXRef = useRef(0)
      const startValRef = useRef(10)

      dragRef.current = dragValue
      noteRef.current = note

      useEffect(() => {
        const unregExp = window.theorem.handoff.registerExporter(() => ({
          schema: 'theorem.drag-ime-test/1',
          required: true,
          payload: { dragValue: dragRef.current, note: noteRef.current },
        }))
        const unregAdopt = window.theorem.handoff.registerAdopter((snap) => {
          if (snap.schema !== 'theorem.drag-ime-test/1') {
            return { ok: false, reason: 'unexpected schema' }
          }
          const nextDrag = Number(snap.payload.dragValue ?? 10)
          const nextNote = String(snap.payload.note ?? '')
          dragRef.current = nextDrag
          noteRef.current = nextNote
          setDragValue(nextDrag)
          setNote(nextNote)
          return { ok: true, adoptedSchema: snap.schema }
        })
        void window.theorem.readyForInteraction({
          hydrated: true,
          stateRestored: true,
          subjectRendered: true,
          interactionReady: true,
        })
        return () => {
          unregExp()
          unregAdopt()
        }
      }, [])

      return (
        <div className="stage" data-drag-rev="${rev}">
          <div className="badge">Interactive Stage Rev ${rev}</div>
          <div
            data-testid="drag-zone"
            className="drag-zone"
            onPointerDown={(e) => {
              draggingRef.current = true
              startXRef.current = e.clientX
              startValRef.current = dragRef.current
              e.currentTarget.setPointerCapture(e.pointerId)
            }}
            onPointerMove={(e) => {
              if (!draggingRef.current) return
              const next = Math.round(startValRef.current + (e.clientX - startXRef.current))
              dragRef.current = next
              setDragValue(next)
            }}
            onPointerUp={() => {
              draggingRef.current = false
            }}
            onPointerCancel={() => {
              draggingRef.current = false
            }}
          >
            Drag Value: <span data-testid="drag-value">{dragValue}</span>
          </div>
          <input
            data-testid="ime-input"
            aria-label="Scene label"
            value={note}
            onChange={(e) => {
              noteRef.current = e.target.value
              setNote(e.target.value)
            }}
            placeholder="Compose label..."
          />
          <div data-testid="note-echo">{note}</div>
        </div>
      )
    }

    createRoot(document.getElementById('root')!).render(<App />)
  </script>
</body>
</html>`
}

const DELAYED_SCENE_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="theorem:readiness" content="scene" />
  <style>html, body, #root, canvas { margin: 0; width: 100%; height: 100%; display: block; background: #08101c; }</style>
</head>
<body>
  <div id="root"></div>
  <script type="text/theorem-source" data-path="main.tsx">
    import { useEffect, useState } from 'react'
    import { createRoot } from 'react-dom/client'

    function DelayedScene() {
      const [ready, setReady] = useState(false)
      useEffect(() => {
        const unregAdopt = window.theorem.handoff.registerAdopter(() => ({ ok: true }))
        // Canvas exists immediately (would falsely pass 180ms layout fallback),
        // but shaders + geometry take 420ms before explicit scene readiness fires.
        const t = setTimeout(() => {
          setReady(true)
          void window.theorem.readyForInteraction({
            kind: 'scene',
            hydrated: true,
            stateRestored: true,
            subjectRendered: true,
            firstSubjectRendered: true,
            shadersReady: true,
            assetsReady: true,
            drawnPrimitives: 128,
            interactionReady: true,
          })
        }, 420)
        return () => {
          clearTimeout(t)
          unregAdopt()
        }
      }, [])
      return (
        <div data-delayed-scene={ready ? 'ready' : 'loading'} style={{ width: '100%', height: '100%' }}>
          <canvas width={640} height={360} />
        </div>
      )
    }

    createRoot(document.getElementById('root')!).render(<DelayedScene />)
  </script>
</body>
</html>`

async function waitForServer(url, timeoutMs = 45000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url)
      if (res.ok) return
    } catch {}
    await new Promise((r) => setTimeout(r, 300))
  }
  throw new Error(`Dev server did not become ready at ${url}`)
}

async function run() {
  const vite = spawn(
    'bunx',
    ['vite', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'],
    {
      cwd: ROOT,
      env: { ...process.env, NODE_OPTIONS: '--max-http-header-size=65536' },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  let viteLog = ''
  vite.stdout.on('data', (chunk) => {
    viteLog += chunk.toString()
  })
  vite.stderr.on('data', (chunk) => {
    viteLog += chunk.toString()
  })

  let browser
  try {
    await waitForServer(`${BASE_URL}/story/live-app-host`)
    browser = await chromium.launch({
      executablePath: CHROME,
      headless: true,
      args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl'],
    })
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    })

    // ════════════════════════════════════════════════════════════════════════
    // PART 1: Real WebGL2 ProceduralStageView + app.control live world +
    //         concurrent human edits + production state handoff + abort
    // ════════════════════════════════════════════════════════════════════════
    const page1 = await context.newPage()
    const page1Errors = []
    const page1Console = []
    page1.on('pageerror', (err) => {
      page1Errors.push(err.message)
      console.error('[page1 pageerror]', err.message)
    })
    page1.on('console', (msg) => {
      if (msg.type() === 'error' || msg.type() === 'warning') {
        page1Console.push(`[${msg.type()}] ${msg.text()}`)
      }
    })
    await page1.goto(`${BASE_URL}/story/live-app-host`, {
      waitUntil: 'networkidle',
    })
    await page1.waitForSelector('[data-live-app-host="ready"]', {
      timeout: 30000,
    })
    await page1.waitForFunction(
      () =>
        typeof window.__LOAD_THEOREM_APP_HTML__ === 'function' &&
        typeof window.__THEOREM_HOST_INSPECT__?.activationReceipts === 'function',
      undefined,
      { timeout: 15000 },
    )

    await page1.evaluate(
      (html) => window.__LOAD_THEOREM_APP_HTML__(html, 'Live Pavilion'),
      proceduralAppHtml({ extraCanopy: false, tag: 'rev1' }),
    )
    await page1.waitForFunction(
      () => (window.__THEOREM_HOST_INSPECT__?.activationReceipts().length ?? 0) >= 1,
      undefined,
      { timeout: 45000 },
    )
    const rev1Receipt = await page1.evaluate(
      () => window.__THEOREM_HOST_INSPECT__.activationReceipts().at(-1),
    )
    if (
      rev1Receipt.readinessSource !== 'explicit-scene' ||
      rev1Receipt.stateRestored !== true ||
      rev1Receipt.firstSubjectRendered !== true
    ) {
      throw new Error(
        `Procedural Rev 1 did not qualify via explicit-scene readiness: ${JSON.stringify(rev1Receipt)}`,
      )
    }

    // Address the already-running WebGL2 world through the real `app.control` product path!
    const inspect1 = await page1.evaluate(() =>
      window.__THEOREM_HOST_INSPECT__.control({ action: 'world.inspect' }),
    )
    if (
      inspect1.outcome !== 'applied' ||
      !inspect1.result?.world?.ok ||
      !inspect1.result.world.data?.renderer?.subjectRendered ||
      !(inspect1.result.world.data.renderer.drawnPrimitives > 0)
    ) {
      throw new Error(
        `app.control world.inspect failed on live WebGL2 world: ${JSON.stringify(inspect1)}`,
      )
    }

    // Seek timeline via app.control `transport.time` (3.2s) and prepare a live extension adding `spire`
    await page1.evaluate(() =>
      window.__THEOREM_HOST_INSPECT__.control({
        action: 'set',
        name: 'transport.time',
        value: 3.2,
      }),
    )
    const prepApplied = await page1.evaluate(() =>
      window.__THEOREM_HOST_INSPECT__.control({
        action: 'world.prepare',
        plan: {
          addNodes: [
            {
              id: 'spire',
              opType: 'geom.cylinder',
              family: 'GEOMETRY',
              label: 'Spire',
              params: {
                radiusTop: 0.45,
                radiusBottom: 0.45,
                height: 3.8,
                center: [3.4, 1.9, 0],
                color: '#f472b6',
              },
              position: { x: 160, y: 240 },
            },
          ],
          addEdges: [
            {
              id: 'e_spire_merge',
              fromNode: 'spire',
              fromPort: 'geometry',
              toNode: 'merge',
              toPort: 'g2',
            },
          ],
          touchedNodeIds: ['spire'],
        },
      }),
    )
    const preparedId = prepApplied.result?.world?.preparedId
    if (!preparedId) {
      throw new Error(`world.prepare failed: ${JSON.stringify(prepApplied)}`)
    }

    // Concurrent unrelated edits on camera & box while extension is prepared
    await page1.evaluate(() =>
      window.__THEOREM_HOST_INSPECT__.control({
        action: 'world.set_params',
        nodeId: 'camera',
        params: { offset: [1.5, 0.75, -0.5] },
        label: 'Human camera pan',
      }),
    )
    await page1.evaluate(() =>
      window.__THEOREM_HOST_INSPECT__.control({
        action: 'world.set_params',
        nodeId: 'box',
        params: { width: 6.4 },
        label: 'Human width edit',
      }),
    )

    // Activate prepared extension -> unrelated edits survive, no iframe reload!
    const actResult = await page1.evaluate(
      (pid) =>
        window.__THEOREM_HOST_INSPECT__.control({
          action: 'world.activate',
          preparedId: pid,
        }),
      preparedId,
    )
    if (
      actResult.outcome !== 'applied' ||
      actResult.result?.world?.status !== 'applied' ||
      !actResult.result.world.preservedConcurrentEdits?.includes('camera') ||
      !actResult.result.world.preservedConcurrentEdits?.includes('box')
    ) {
      throw new Error(
        `world.activate did not preserve concurrent edits: ${JSON.stringify(actResult)}`,
      )
    }

    // Overlapping edit on `box` produces explicit conflict without overwriting human edit
    const prepConflict = await page1.evaluate(() =>
      window.__THEOREM_HOST_INSPECT__.control({
        action: 'world.prepare',
        plan: { touchedNodeIds: ['box'] },
      }),
    )
    await page1.evaluate(() =>
      window.__THEOREM_HOST_INSPECT__.control({
        action: 'world.set_params',
        nodeId: 'box',
        params: { width: 7.5 },
        label: 'Overlapping human edit',
      }),
    )
    const conflictResult = await page1.evaluate(
      (pid) =>
        window.__THEOREM_HOST_INSPECT__.control({
          action: 'world.activate',
          preparedId: pid,
        }),
      prepConflict.result.world.preparedId,
    )
    if (
      conflictResult.outcome !== 'applied' ||
      conflictResult.result?.world?.status !== 'conflict'
    ) {
      throw new Error(
        `Expected explicit conflict on overlapping edit: ${JSON.stringify(conflictResult)}`,
      )
    }

    const rev1LiveShot = path.join(OUT_DIR, 'live-world-rev1-extended.png')
    await page1.screenshot({ path: rev1LiveShot })

    // Full source replacement Rev 1 -> Rev 2 (adds `canopy` node) -> production
    // handoff MUST preserve timeline (3.2s), camera offset, box.width (7.5), and `spire`!
    await page1.evaluate(
      (html) => window.__LOAD_THEOREM_APP_HTML__(html, 'Live Pavilion'),
      proceduralAppHtml({ extraCanopy: true, tag: 'rev2' }),
    )
    await page1.waitForFunction(
      () => window.__THEOREM_HOST_INSPECT__.activationReceipts().length >= 2,
      undefined,
      { timeout: 45000 },
    )
    const rev2Receipt = await page1.evaluate(
      () => window.__THEOREM_HOST_INSPECT__.activationReceipts().at(-1),
    )
    const inspect2 = await page1.evaluate(() =>
      window.__THEOREM_HOST_INSPECT__.control({ action: 'world.inspect' }),
    )
    const rev2Data = inspect2.result?.world?.data
    const rev2Box = rev2Data?.nodes?.find((n) => n.id === 'box')
    const rev2Cam = rev2Data?.nodes?.find((n) => n.id === 'camera')
    const rev2Spire = rev2Data?.nodes?.find((n) => n.id === 'spire')
    const rev2Canopy = rev2Data?.nodes?.find((n) => n.id === 'canopy')
    if (
      rev2Receipt.readinessSource !== 'explicit-scene' ||
      Math.abs((rev2Data?.timeline?.currentTime ?? 0) - 3.2) > 0.05 ||
      rev2Box?.params?.width !== 7.5 ||
      JSON.stringify(rev2Cam?.params?.offset) !== JSON.stringify([1.5, 0.75, -0.5]) ||
      !rev2Spire ||
      !rev2Canopy ||
      !rev2Data?.renderer?.subjectRendered
    ) {
      throw new Error(
        `Procedural Rev 2 handoff did not preserve full live state: ${JSON.stringify({ rev2Receipt, rev2Data })}`,
      )
    }

    const rev2HandedOffShot = path.join(OUT_DIR, 'live-world-rev2-handed-off.png')
    await page1.screenshot({ path: rev2HandedOffShot })

    // Incompatible Rev 3 refuses handoff -> aborts cleanly in standby while Rev 2 stays live!
    await page1.evaluate(
      (html) => window.__LOAD_THEOREM_APP_HTML__(html, 'Live Pavilion'),
      PROCEDURAL_INCOMPATIBLE_REV3_HTML,
    )
    await page1.waitForFunction(
      () => window.__THEOREM_HOST_INSPECT__.standbyFailures().length >= 1,
      undefined,
      { timeout: 30000 },
    )
    const afterBadHandoff = await page1.evaluate(() => ({
      failures: window.__THEOREM_HOST_INSPECT__.standbyFailures(),
      activeCount: document.querySelectorAll('[data-slot="block-frame-active"] iframe').length,
      standbyCount: document.querySelectorAll('[data-slot="block-frame-standby"] iframe').length,
    }))
    const inspectAfterAbort = await page1.evaluate(() =>
      window.__THEOREM_HOST_INSPECT__.control({ action: 'world.inspect' }),
    )
    if (
      afterBadHandoff.activeCount !== 1 ||
      afterBadHandoff.standbyCount !== 0 ||
      !afterBadHandoff.failures[0]?.reason?.includes('Incompatible procedural state migration') ||
      inspectAfterAbort.result?.world?.data?.nodes?.find((n) => n.id === 'box')?.params?.width !== 7.5
    ) {
      throw new Error(
        `Incompatible handoff did not preserve Rev 2 cleanly: ${JSON.stringify({ afterBadHandoff, inspectAfterAbort })}`,
      )
    }
    await page1.close()

    // ════════════════════════════════════════════════════════════════════════
    // PART 2: Real in-iframe pointer drag deferral + real CDP IME composition
    //         deferral + delayed explicit-scene refusing 180ms layout fallback
    // ════════════════════════════════════════════════════════════════════════
    const page2 = await context.newPage()
    page2.on('pageerror', (err) => console.error('[page2 pageerror]', err.message))
    await page2.goto(`${BASE_URL}/story/live-app-host`, {
      waitUntil: 'networkidle',
    })
    await page2.waitForSelector('[data-live-app-host="ready"]', {
      timeout: 30000,
    })
    await page2.waitForFunction(
      () =>
        typeof window.__LOAD_THEOREM_APP_HTML__ === 'function' &&
        typeof window.__THEOREM_HOST_INSPECT__?.activationReceipts === 'function',
      undefined,
      { timeout: 15000 },
    )

    await page2.evaluate(
      (html) => window.__LOAD_THEOREM_APP_HTML__(html, 'Drag & IME Demo'),
      dragImeHtml(1),
    )
    await page2.waitForFunction(
      () => window.__THEOREM_HOST_INSPECT__.activationReceipts().length >= 1,
      undefined,
      { timeout: 30000 },
    )
    const activeIframe1 = page2.frameLocator('[data-slot="block-frame-active"] iframe')
    const dragZone = activeIframe1.locator('[data-testid="drag-zone"]')
    await dragZone.waitFor({ timeout: 15000 })
    const box = await dragZone.boundingBox()
    if (!box) throw new Error('drag-zone boundingBox unavailable')

    // 2A. Begin REAL pointer drag inside the iframe
    const startX = box.x + 60
    const startY = box.y + box.height / 2
    await page2.mouse.move(startX, startY)
    await page2.mouse.down()
    await page2.mouse.move(startX + 70, startY, { steps: 4 })

    // Trigger Rev 2 replacement WHILE mouse button is held down inside the iframe!
    await page2.evaluate(
      (html) => window.__LOAD_THEOREM_APP_HTML__(html, 'Drag & IME Demo'),
      dragImeHtml(2),
    )
    // Wait until Rev 2 standby is ready AND actively deferred for in-iframe pointer drag!
    await page2.waitForFunction(
      () => {
        const st = window.__THEOREM_HOST_INSPECT__.swapStatus()
        return Boolean(st?.preparing && st?.deferringForInteraction)
      },
      undefined,
      { timeout: 25000 },
    )

    // Keep dragging further right while Rev 2 waits deferred in inert standby!
    await page2.mouse.move(startX + 150, startY, { steps: 5 })
    await page2.waitForTimeout(100)
    const duringDragState = await page2.evaluate(() => ({
      receipts: window.__THEOREM_HOST_INSPECT__.activationReceipts().length,
      swapStatus: window.__THEOREM_HOST_INSPECT__.swapStatus(),
      standbyCount: document.querySelectorAll('[data-slot="block-frame-standby"][inert]').length,
    }))
    const finalDragValueBeforeRelease = Number(
      (await activeIframe1.locator('[data-testid="drag-value"]').textContent())?.trim(),
    )
    if (
      duringDragState.receipts !== 1 ||
      duringDragState.standbyCount !== 1 ||
      !duringDragState.swapStatus?.deferringForInteraction ||
      !(finalDragValueBeforeRelease >= 120)
    ) {
      throw new Error(
        `In-iframe drag did not defer standby swap: ${JSON.stringify({ duringDragState, finalDragValueBeforeRelease })}`,
      )
    }

    const dragDeferredShot = path.join(OUT_DIR, 'drag-deferred-mid-drag.png')
    await page2.screenshot({ path: dragDeferredShot })

    // Release pointer inside iframe -> swap MUST commit immediately and preserve final post-drag value!
    await page2.mouse.up()
    await page2.waitForFunction(
      () => window.__THEOREM_HOST_INSPECT__.activationReceipts().length >= 2,
      undefined,
      { timeout: 20000 },
    )
    const activeIframe2 = page2.frameLocator('[data-slot="block-frame-active"] iframe')
    await activeIframe2.locator('[data-drag-rev="2"]').waitFor({ timeout: 10000 })
    const survivedDragValue = Number(
      (await activeIframe2.locator('[data-testid="drag-value"]').textContent())?.trim(),
    )
    if (survivedDragValue !== finalDragValueBeforeRelease) {
      throw new Error(
        `Post-drag value lost on swap: expected ${finalDragValueBeforeRelease}, got ${survivedDragValue}`,
      )
    }

    // 2B. Real Chromium CDP IME composition inside the active iframe!
    const imeInput = activeIframe2.locator('[data-testid="ime-input"]')
    await imeInput.click()
    const cdp = await context.newCDPSession(page2)
    await cdp.send('Input.imeSetComposition', {
      text: 'nihon',
      selectionStart: 5,
      selectionEnd: 5,
    })

    // Trigger Rev 3 replacement WHILE IME composition is active inside the iframe!
    await page2.evaluate(
      (html) => window.__LOAD_THEOREM_APP_HTML__(html, 'Drag & IME Demo'),
      dragImeHtml(3),
    )
    await page2.waitForFunction(
      () => {
        const st = window.__THEOREM_HOST_INSPECT__.swapStatus()
        return Boolean(st?.preparing && st?.deferringForInteraction)
      },
      undefined,
      { timeout: 25000 },
    )
    const duringImeState = await page2.evaluate(() => ({
      receipts: window.__THEOREM_HOST_INSPECT__.activationReceipts().length,
      swapStatus: window.__THEOREM_HOST_INSPECT__.swapStatus(),
      standbyCount: document.querySelectorAll('[data-slot="block-frame-standby"][inert]').length,
    }))
    if (
      duringImeState.receipts !== 2 ||
      duringImeState.standbyCount !== 1 ||
      !duringImeState.swapStatus?.deferringForInteraction
    ) {
      throw new Error(
        `In-iframe IME composition did not defer standby swap: ${JSON.stringify(duringImeState)}`,
      )
    }

    // Commit IME text via CDP (fires authentic Chromium compositionend) -> swap commits & adopts '日本'!
    await cdp.send('Input.insertText', { text: '日本' })
    await page2.waitForFunction(
      () => window.__THEOREM_HOST_INSPECT__.activationReceipts().length >= 3,
      undefined,
      { timeout: 20000 },
    )
    const activeIframe3 = page2.frameLocator('[data-slot="block-frame-active"] iframe')
    await activeIframe3.locator('[data-drag-rev="3"]').waitFor({ timeout: 10000 })
    const survivedImeText = (
      await activeIframe3.locator('[data-testid="note-echo"]').textContent()
    )?.trim()
    if (survivedImeText !== '日本') {
      throw new Error(`Committed IME text lost across swap: expected "日本", got "${survivedImeText}"`)
    }

    // 2C. Delayed explicit scene (`<meta name="theorem:readiness" content="scene">`)
    //     MUST NOT qualify via 180ms layout fallback before 420ms explicit scene signal!
    await page2.evaluate(
      (html) => window.__LOAD_THEOREM_APP_HTML__(html, 'Delayed Scene'),
      DELAYED_SCENE_HTML,
    )
    await page2.waitForSelector('[data-slot="block-frame-standby"][inert]', {
      timeout: 20000,
    })
    // Wait 260ms (> 180ms layout fallback window!) and verify standby has NOT prematurely swapped!
    await page2.waitForTimeout(260)
    const beforeSceneReady = await page2.evaluate(() => ({
      receipts: window.__THEOREM_HOST_INSPECT__.activationReceipts().length,
      standbyCount: document.querySelectorAll('[data-slot="block-frame-standby"][inert]').length,
    }))
    if (beforeSceneReady.receipts !== 3 || beforeSceneReady.standbyCount !== 1) {
      throw new Error(
        `Explicit scene prematurely qualified via 180ms layout fallback: ${JSON.stringify(beforeSceneReady)}`,
      )
    }
    // Wait for explicit scene readiness at 420ms -> swaps with readinessSource === 'explicit-scene'
    await page2.waitForFunction(
      () => window.__THEOREM_HOST_INSPECT__.activationReceipts().length >= 4,
      undefined,
      { timeout: 25000 },
    )
    const delayedSceneReceipt = await page2.evaluate(
      () => window.__THEOREM_HOST_INSPECT__.activationReceipts().at(-1),
    )
    if (
      delayedSceneReceipt.readinessSource !== 'explicit-scene' ||
      delayedSceneReceipt.stateRestored !== true ||
      delayedSceneReceipt.firstSubjectRendered !== true
    ) {
      throw new Error(
        `Delayed scene receipt missing explicit scene evidence: ${JSON.stringify(delayedSceneReceipt)}`,
      )
    }
    await page2.close()

    const report = {
      passed: true,
      page1Errors,
      procedural: {
        rev1ReadinessSource: rev1Receipt.readinessSource,
        rev1DrawnPrimitives: inspect1.result.world.data.renderer.drawnPrimitives,
        liveExtensionPreservedConcurrentEdits: actResult.result.world.preservedConcurrentEdits,
        overlappingEditConflictStatus: conflictResult.result.world.status,
        rev2ReadinessSource: rev2Receipt.readinessSource,
        rev2HandedOffTime: rev2Data.timeline.currentTime,
        rev2HandedOffBoxWidth: rev2Box.params.width,
        rev2HandedOffCameraOffset: rev2Cam.params.offset,
        rev2HasRuntimeSpire: Boolean(rev2Spire),
        rev2HasNewCanopy: Boolean(rev2Canopy),
        incompatibleHandoffAborted: afterBadHandoff.failures[0].reason,
      },
      dragAndIme: {
        duringDragDeferred: duringDragState.swapStatus.deferringForInteraction,
        finalDragValueBeforeRelease,
        survivedDragValue,
        duringImeDeferred: duringImeState.swapStatus.deferringForInteraction,
        survivedImeText,
        delayedSceneBlockedLayoutFallbackAt260ms: true,
        delayedSceneReadinessSource: delayedSceneReceipt.readinessSource,
      },
      screenshots: [rev1LiveShot, rev2HandedOffShot, dragDeferredShot],
    }
    writeFileSync(
      path.join(OUT_DIR, 'report.json'),
      JSON.stringify(report, null, 2),
    )
    console.log(JSON.stringify(report, null, 2))
  } catch (err) {
    console.error('[E2E diagnostics] viteLog tail:', viteLog.slice(-1500))
    throw err
  } finally {
    if (browser) await browser.close().catch(() => {})
    vite.kill('SIGTERM')
  }
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
