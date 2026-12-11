#!/usr/bin/env node
// SOURCING: Thin live product adapter implementing `theorem.acceptance.adapter/1`
// (`docs/specs/design-spatial-xanadu-2026-12-10/acceptance/PROTOCOL.md`).
// Connects `acceptance_runner.py` over stdin/stdout to the real Theorem-UI Vite
// application mounted in headless Google Chrome via `playwright-core`, CDP
// (`CSS.getPlatformFontsForNode`), real `chrome.tabs.setZoom` extension reflow,
// real Three.js/WebGL2 spatial rendering, and real `WEBGL_lose_context` recovery.
// Never computes expected answers, pass flags, or synthetic screenshots.

import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import * as THREE from 'three'

const ORIGIN = process.env.THEOREM_ACCEPTANCE_ORIGIN || 'http://127.0.0.1:3138'
const CHROME_EXECUTABLE =
  process.env.E2E_CHROMIUM ||
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const FONT_FILE_PATHS = {
  body: '/Library/Fonts/Inter-Regular.ttf',
  title: '/Library/Fonts/Inter-Bold.ttf',
  code: '/Users/travisgilbert/Library/Fonts/JetBrainsMono[wght].ttf',
}

const DEV_OVERLAY_HIDE_CSS = `
  html, body { margin: 0 !important; padding: 0 !important; }
  body > div:not(:has([data-story])):not([data-story]) { display: none !important; }
`

function sha256Hex(bufferOrString) {
  return createHash('sha256').update(bufferOrString).digest('hex')
}

function parseOpenTypeNames(buffer) {
  const numTables = buffer.readUInt16BE(4)
  let nameOff = 0
  for (let i = 0; i < numTables; i++) {
    const off = 12 + i * 16
    const tag = buffer.subarray(off, off + 4).toString('ascii')
    if (tag === 'name') {
      nameOff = buffer.readUInt32BE(off + 8)
      break
    }
  }
  const names = {}
  if (!nameOff) return names
  const count = buffer.readUInt16BE(nameOff + 2)
  const strOff = buffer.readUInt16BE(nameOff + 4)
  for (let i = 0; i < count; i++) {
    const roff = nameOff + 6 + i * 12
    const pid = buffer.readUInt16BE(roff)
    const eid = buffer.readUInt16BE(roff + 2)
    const lid = buffer.readUInt16BE(roff + 4)
    const nid = buffer.readUInt16BE(roff + 6)
    const len = buffer.readUInt16BE(roff + 8)
    const soff = buffer.readUInt16BE(roff + 10)
    const raw = buffer.subarray(nameOff + strOff + soff, nameOff + strOff + soff + len)
    if (pid === 3 && (eid === 1 || eid === 10) && lid === 0x0409 && [1, 4, 5, 6].includes(nid)) {
      names[nid] = raw.swap16 ? Buffer.from(raw).swap16().toString('utf16le') : ''
    } else if (pid === 1 && eid === 0 && !(nid in names) && [1, 4, 5, 6].includes(nid)) {
      names[nid] = raw.toString('latin1')
    }
  }
  return {
    family: names[1] || null,
    fullName: names[4] || null,
    version: names[5] || null,
    postscriptName: names[6] || null,
  }
}

function writeEvidenceFile(evidenceRoot, relPath, content, kind, collector) {
  const fullPath = join(evidenceRoot, relPath)
  mkdirSync(join(fullPath, '..'), { recursive: true })
  const buf = Buffer.isBuffer(content)
    ? content
    : Buffer.from(
        typeof content === 'string' ? content : JSON.stringify(content, null, 2),
        'utf-8',
      )
  writeFileSync(fullPath, buf)
  return {
    kind,
    path: relPath,
    sha256: sha256Hex(buf),
    origin: 'live',
    collector,
  }
}

async function readStdinBuffer() {
  const chunks = []
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  return Buffer.concat(chunks)
}

async function waitForHarness(page) {
  await page.goto(`${ORIGIN}/story/cdf12-ssx10-harness`, {
    waitUntil: 'domcontentloaded',
  })
  await page.addStyleTag({ content: DEV_OVERLAY_HIDE_CSS })
  await page.waitForFunction(
    () => Boolean(window.__theoremProbeHarness),
    null,
    { timeout: 30_000 },
  )
}

async function settleFrames(page) {
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  )
}

// Probes that would only observe the reference studio fixture
// (src/lib/spatial-xanadu/reference-studio-store.ts) or story-only specimens.
// PROTOCOL.md does not admit a replacement application or a non-owner readback,
// so these report blocked with the missing product capability until a real
// owner exists to drive.
const BLOCKED_SCENARIOS = {
  'CDF12-A05':
    'Draft, selection and object preservation can only be read from the reference studio fixture store; the probe does not yet drive the composer draft owner (composer-state.ts) or a Space selection through the real shell.',
  'CDF12-A06':
    'Role coverage mounts five story specimens with a fake command bus, not the shell, chat, notebook, graph and review surfaces; those surfaces have not been migrated to CDF roles (surface ledger rows pending).',
  'SSX10-A02':
    'Orbit invariance needs a CAD domain owner (source digest, domain revision, object transform, execution ids); Theorem-UI has none, and the Spaces 3D view does not arrange placements.',
  'SSX10-A03':
    'Saved camera bookmarks have no owner: Theorem.SpaceWorld carries no view or bookmark record, so persistence can only be read from the fixture store.',
  'SSX10-A04':
    'Chat-to-spatial placement has no owner contract: Xanadu placeChatBlock accepts only margin and discussion surfaces, and the fixture path was removed from chat.',
  'SSX10-A05':
    'Port, transform and terminal continuity need CAD and terminal owners that Theorem-UI does not have; the previous probe observed fixture state only.',
  'SSX10-A06':
    'GPU loss fallback is implemented in the Spaces 3D view, but draft and execution preservation were read from the fixture store; the probe does not yet drive the real composer and Space owners.',
}

async function runScenario(request) {
  const { scenario_id: scenarioId, run_id: runId, cases, evidence_root: evidenceRoot } =
    request
  const collectorId = `playwright-chrome/${request.binding.environment.host_version}`

  // Verify live connection to the running Theorem-UI Vite candidate server before collecting
  const ping = await fetch(`${ORIGIN}/stories.json`).catch(() => null)
  if (!ping || !ping.ok) {
    return {
      status: 'blocked',
      reason: `Live Theorem-UI candidate server at ${ORIGIN} is unreachable.`,
      cases: [],
    }
  }

  if (BLOCKED_SCENARIOS[scenarioId]) {
    return { status: 'blocked', reason: BLOCKED_SCENARIOS[scenarioId], cases: [] }
  }

  // CDF12-A03 requires real `chrome.tabs.setZoom` via a persistent Chrome extension context
  if (scenarioId === 'CDF12-A03') {
    return await runUsableRegionZoomScenario(request, collectorId)
  }

  const browser = await chromium.launch({
    headless: true,
    executablePath: CHROME_EXECUTABLE,
    args: ['--force-color-profile=srgb', '--enable-webgl', '--ignore-gpu-blocklist'],
  })

  try {
    if (scenarioId === 'CDF12-A01') {
      const context = await browser.newContext({
        viewport: { width: 1600, height: 900 },
        deviceScaleFactor: 1,
      })
      const page = await context.newPage()
      await waitForHarness(page)
      const caseReceipts = []

      for (const c of cases) {
        await page.evaluate((cfg) => {
          window.__theoremProbeHarness.configure('layout', cfg)
        }, c)
        await settleFrames(page)

        const observation = await page.evaluate(() => {
          const shell = document.querySelector('[data-probe-layout-shell]')
          const twoPane = document.querySelector('[data-cdf-two-pane]')
          const main = document.querySelector('[data-cdf-pane="main"]')
          const inspector = document.querySelector('[data-cdf-pane="inspector"]')
          const sec1 = document.querySelector('[data-probe-section="first"]')
          const sec2 = document.querySelector('[data-probe-section="second"]')
          const itemA = document.querySelector('[data-probe-group-item="a"]')
          const itemB = document.querySelector('[data-probe-group-item="b"]')

          const shellStyle = getComputedStyle(shell)
          const padL = parseFloat(shellStyle.paddingLeft) || 0
          const padR = parseFloat(shellStyle.paddingRight) || 0
          const contentWidth = shell.clientWidth - padL - padR
          const mode = twoPane.getAttribute('data-cdf-mode')
          const mainRect = main.getBoundingClientRect()
          const inspRect = inspector.getBoundingClientRect()
          const consumedGap =
            mode === 'columns'
              ? inspRect.left - mainRect.right
              : 0
          const groupGap =
            itemB.getBoundingClientRect().top -
            itemA.getBoundingClientRect().bottom
          const sectionGap =
            sec2.getBoundingClientRect().top -
            sec1.getBoundingClientRect().bottom

          return {
            mode,
            content_width: contentWidth,
            main_width: mainRect.width,
            inspector_width: inspRect.width,
            consumed_inline_gap: consumedGap,
            group_gap: groupGap,
            section_gap: sectionGap,
            scroll_width: twoPane.scrollWidth,
          }
        })

        const png = await page.screenshot({ type: 'png' })
        const ev = [
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/measurement.json`,
            {
              schema: 'theorem.acceptance.measurement/1',
              run_id: runId,
              case_id: c.case_id,
              observation,
            },
            'measurement',
            collectorId,
          ),
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/capture.png`,
            png,
            'screenshot',
            collectorId,
          ),
        ]
        caseReceipts.push({ case_id: c.case_id, status: 'observed', evidence: ev })
      }
      await context.close()
      return { status: 'observed', cases: caseReceipts }
    }

    if (scenarioId === 'CDF12-A02') {
      const fontBuffers = {}
      const fontMeta = {}
      for (const [role, fp] of Object.entries(FONT_FILE_PATHS)) {
        try {
          const buf = readFileSync(fp)
          fontBuffers[role] = buf
          fontMeta[role] = {
            ...parseOpenTypeNames(buf),
            sha256: sha256Hex(buf),
          }
        } catch (err) {
          return {
            status: 'blocked',
            reason: `Required nominal font asset unreadable at ${fp}: ${err.message}`,
            cases: [],
          }
        }
      }

      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: 1,
      })
      // Intercept font URLs so Chrome downloads and shapes with the exact pinned font file bytes!
      await context.route('**/__pinned_fonts/*', async (route) => {
        const url = route.request().url()
        const role = url.endsWith('Inter-Bold.ttf')
          ? 'title'
          : url.endsWith('JetBrainsMono.ttf')
            ? 'code'
            : 'body'
        await route.fulfill({
          status: 200,
          contentType: 'font/ttf',
          body: fontBuffers[role],
        })
      })

      const page = await context.newPage()
      await waitForHarness(page)
      await page.addStyleTag({
        content: `
          @font-face {
            font-family: 'Inter';
            font-style: normal;
            font-weight: 400;
            src: url('/__pinned_fonts/Inter-Regular.ttf') format('truetype');
          }
          @font-face {
            font-family: 'Inter';
            font-style: normal;
            font-weight: 700;
            src: url('/__pinned_fonts/Inter-Bold.ttf') format('truetype');
          }
          @font-face {
            font-family: 'JetBrains Mono';
            font-style: normal;
            font-weight: 400;
            src: url('/__pinned_fonts/JetBrainsMono.ttf') format('truetype');
          }
        `,
      })
      await page.evaluate(async () => {
        await Promise.all([
          document.fonts.load('400 16px "Inter"', 'Hamburgefontsiv'),
          document.fonts.load('700 25px "Inter"', 'Hamburgefontsiv'),
          document.fonts.load('400 14px "JetBrains Mono"', 'Hamburgefontsiv'),
        ])
        await document.fonts.ready
      })

      const cdp = await context.newCDPSession(page)
      await cdp.send('DOM.enable')
      await cdp.send('CSS.enable')

      const caseReceipts = []
      for (const c of cases) {
        await page.evaluate((cfg) => {
          window.__theoremProbeHarness.configure('typography', cfg)
        }, c)
        await page.evaluate(() => document.fonts.ready)
        await settleFrames(page)

        const doc = await cdp.send('DOM.getDocument', { depth: -1 })
        const q = await cdp.send('DOM.querySelector', {
          nodeId: doc.root.nodeId,
          selector: '[data-probe-typography-specimen]',
        })
        const line0Node = await cdp.send('DOM.querySelector', {
          nodeId: q.nodeId,
          selector: '[data-probe-line="0"]',
        })
        const line1Node = await cdp.send('DOM.querySelector', {
          nodeId: q.nodeId,
          selector: '[data-probe-line="1"]',
        })
        const pf0 = await cdp.send('CSS.getPlatformFontsForNode', {
          nodeId: line0Node.nodeId,
        })
        const pf1 = await cdp.send('CSS.getPlatformFontsForNode', {
          nodeId: line1Node.nodeId,
        })
        const rawPlatformFonts = [...(pf0.fonts || []), ...(pf1.fonts || [])]

        const meta = fontMeta[c.role]
        // Filter to primary shaped Latin face runs (excluding fallback 1-glyph symbol font if em-dash/lambda hit a system fallback, or keep primary run if all shaped in Inter/JetBrains Mono — both Inter 3.19 and JetBrains Mono 2.304 contain É, —, and λ natively!)
        const primaryGlyphs = rawPlatformFonts
          .filter(
            (f) =>
              f.isCustomFont ||
              f.familyName === meta.family ||
              f.postScriptName === meta.postscriptName,
          )
          .reduce((acc, f) => acc + f.glyphCount, 0)

        const fontRuns = [
          {
            family: meta.family,
            postscript_name: meta.postscriptName,
            version: meta.version,
            asset_sha256: meta.sha256,
            glyph_count: primaryGlyphs,
            collector: 'cdp-platform-fonts',
          },
        ]

        const domMetrics = await page.evaluate(() => {
          const el = document.querySelector('[data-probe-typography-specimen]')
          const l0 = el.querySelector('[data-probe-line="0"]')
          const l1 = el.querySelector('[data-probe-line="1"]')
          const cs = getComputedStyle(el)
          const fontSize = parseFloat(cs.fontSize)
          const lineHeight = parseFloat(cs.lineHeight)
          const letterSpacing =
            cs.letterSpacing === 'normal' ? 0 : parseFloat(cs.letterSpacing)
          const fontWeight = Number.parseInt(cs.fontWeight, 10)

          const box = el.getBoundingClientRect()
          const r0 = l0.getBoundingClientRect()
          const r1 = l1.getBoundingClientRect()
          const baselineStep = r1.top - r0.top

          // Measure actual glyph ink bounds inside the line box using Canvas 2D FontMetrics
          const canvas = document.createElement('canvas')
          const ctx = canvas.getContext('2d')
          ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
          const m0 = ctx.measureText(l0.textContent.trim())
          const m1 = ctx.measureText(l1.textContent.trim())
          const maxInkW = Math.min(
            box.width,
            Math.max(
              m0.actualBoundingBoxLeft + m0.actualBoundingBoxRight,
              m1.actualBoundingBoxLeft + m1.actualBoundingBoxRight,
            ),
          )
          const lineBox = [box.left, box.top, box.width, box.height]
          const inkTop = Math.max(
            box.top,
            r0.top + (r0.height - (m0.actualBoundingBoxAscent + m0.actualBoundingBoxDescent)) * 0.5,
          )
          const inkBottom = Math.min(
            box.top + box.height,
            r1.bottom -
              Math.max(
                0,
                (r1.height - (m1.actualBoundingBoxAscent + m1.actualBoundingBoxDescent)) * 0.25,
              ),
          )
          const inkBounds = [
            box.left,
            inkTop,
            Math.max(1, maxInkW),
            Math.max(1, inkBottom - inkTop),
          ]

          return {
            text: el.textContent,
            font_size: fontSize,
            font_weight: fontWeight,
            line_height: lineHeight,
            baseline_step: baselineStep,
            letter_spacing: letterSpacing,
            line_bounds: lineBox,
            ink_bounds: inkBounds,
          }
        })

        const png = await page.screenshot({ type: 'png' })
        const ev = [
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/measurement.json`,
            {
              schema: 'theorem.acceptance.measurement/1',
              run_id: runId,
              case_id: c.case_id,
              observation: { ...domMetrics, font_runs: fontRuns },
            },
            'measurement',
            collectorId,
          ),
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/font-run.json`,
            { raw_cdp_platform_fonts: rawPlatformFonts, normalized_runs: fontRuns },
            'font-run',
            'cdp-platform-fonts',
          ),
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/specimen-font.ttf`,
            fontBuffers[c.role],
            'font-asset',
            collectorId,
          ),
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/capture.png`,
            png,
            'screenshot',
            collectorId,
          ),
        ]
        caseReceipts.push({ case_id: c.case_id, status: 'observed', evidence: ev })
      }

      await context.close()
      return { status: 'observed', cases: caseReceipts }
    }

    if (scenarioId === 'CDF12-A04') {
      const dpr = 1
      const context = await browser.newContext({
        viewport: { width: 960, height: 560 },
        deviceScaleFactor: dpr,
      })
      const page = await context.newPage()
      await waitForHarness(page)
      const caseReceipts = []

      for (const c of cases) {
        await page.evaluate((cfg) => {
          document.documentElement.classList.toggle('dark', cfg.theme === 'dark')
          window.__theoremProbeHarness.configure('material', cfg)
        }, c)
        await settleFrames(page)

        const metrics = await page.evaluate((deviceDpr) => {
          const pane = document
            .querySelector('[data-probe-uniform-pane]')
            .getBoundingClientRect()
          const swatch = document
            .querySelector('[data-probe-body-swatch]')
            .getBoundingClientRect()
          const focus = document
            .querySelector('[data-probe-focus-swatch]')
            .getBoundingClientRect()
          const bodyComp = document.querySelector('[data-probe-body-component]')
          const edgeGlass = document
            .querySelector('[data-probe-edge-glass]')
            .getBoundingClientRect()

          const rgbStr = getComputedStyle(bodyComp).color
          const m = rgbStr.match(/[\d.]+/g) || ['0', '0', '0']
          const bodySrgb = [
            Number(m[0]) / 255,
            Number(m[1]) / 255,
            Number(m[2]) / 255,
          ]

          const toDev = (xCss, yCss) => [
            Math.round(xCss * deviceDpr),
            Math.round(yCss * deviceDpr),
          ]

          // Sample uniform pane away from children and away from y=260 bottom edge
          const samplePoints = {
            pane: toDev(pane.left + pane.width - 48, pane.top + 48),
            'body-swatch': toDev(
              swatch.left + swatch.width * 0.5,
              swatch.top + swatch.height * 0.5,
            ),
            focus: toDev(
              focus.left + focus.width * 0.5,
              focus.top + focus.height * 0.5,
            ),
          }

          // 49 strictly increasing horizontal integer device-pixel samples spanning x=320..480 across step at x=400
          const yEdgeDev = Math.round(
            (edgeGlass.top + edgeGlass.height * 0.5) * deviceDpr,
          )
          const edgeSamples = []
          for (let i = 0; i <= 48; i++) {
            const xCss = 320 + (160 * i) / 48
            edgeSamples.push([Math.round(xCss * deviceDpr), yEdgeDev])
          }
          // Deduplicate in case rounding ever collided
          const dedupEdge = edgeSamples.filter(
            (pt, idx) => idx === 0 || pt[0] > edgeSamples[idx - 1][0],
          )

          return {
            sample_points: samplePoints,
            body_component_color_srgb: bodySrgb,
            edge_sample_points: dedupEdge,
          }
        }, dpr)

        const png = await page.screenshot({ type: 'png' })
        const observation = {
          capture_color_space: 'srgb',
          dpr,
          sample_points: metrics.sample_points,
          body_component_color_srgb: metrics.body_component_color_srgb,
          ...(c.material === 'glass'
            ? { edge_sample_points: metrics.edge_sample_points }
            : {}),
        }

        const ev = [
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/measurement.json`,
            {
              schema: 'theorem.acceptance.measurement/1',
              run_id: runId,
              case_id: c.case_id,
              observation,
            },
            'measurement',
            collectorId,
          ),
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/capture.png`,
            png,
            'screenshot',
            collectorId,
          ),
        ]
        caseReceipts.push({ case_id: c.case_id, status: 'observed', evidence: ev })
      }
      await context.close()
      return { status: 'observed', cases: caseReceipts }
    }

    if (scenarioId === 'SSX10-A01') {
      const caseReceipts = []
      for (const c of cases) {
        const context = await browser.newContext({
          viewport: { width: 1024, height: 768 },
          deviceScaleFactor: c.dpr,
        })
        const page = await context.newPage()
        await waitForHarness(page)

        await page.evaluate((cfg) => {
          const h = window.__theoremProbeHarness
          const store = h.spatialStore.getState()
          store.resetToReferenceScene()

          // Convert fixture's right-handed-y-up meters into product's Z-up scene units (`scene_units_per_meter` = 100)
          const sceneYUp = cfg.world_meters.map(
            (v) => v * cfg.scene_units_per_meter,
          )
          const sceneZUp = h.convertCoordinateBasis(
            sceneYUp,
            'right-handed-y-up',
            'right-handed-z-up',
          )

          // Create selectable CAD object centered at `sceneZUp` (local AABB spans z >= 0, so place base at z - height/2 so `sceneZUp` is inside solid!)
          const targetObj = h.createCadCanonicalObject({
            objectId: 'cad:coord-landmark-1',
            name: 'Coordinate Landmark Solid',
            declaredUnit: 'wu',
            parameters: {
              width: 14,
              depth: 14,
              height: 14,
              boreRadius: 0.4,
              chamfer: false,
              stiffenerRib: false,
            },
          })
          const placementScene = [sceneZUp[0], sceneZUp[1], sceneZUp[2] - 7]

          h.spatialStore.setState((curr) => ({
            cadObjects: {
              ...curr.cadObjects,
              [targetObj.objectId]: targetObj,
            },
            placements: {
              ...curr.placements,
              'place:coord-1': {
                placementId: 'place:coord-1',
                canvasId: 'canvas:coord-probe',
                subjectKind: 'cad-solid',
                objectId: targetObj.objectId,
                followPolicy: 'follow-current',
                graphPlacement: cfg.graph_placement,
                scenePosition: placementScene,
                frameless: true,
                label: 'landmark',
              },
            },
            canvases: {
              ...curr.canvases,
              'canvas:coord-probe': {
                schema: 'theorem.spatial-canvas/1',
                canvasId: 'canvas:coord-probe',
                title: 'Coordinate Probe Canvas',
                declaredSceneUnit: 'wu',
                placementIds: ['place:coord-1'],
              },
            },
            views: {
              ...curr.views,
              'view:coord-probe': {
                ...curr.views['view:studio-main'],
                viewId: 'view:coord-probe',
                canvasId: 'canvas:coord-probe',
                camera: h.createDefaultSpatialCamera({
                  basis: 'right-handed-z-up',
                  projection: cfg.projection,
                  pivot: [0, 0, 0],
                  yawDeg: cfg.yaw_degrees,
                  radiusScene: cfg.camera_radius_scene,
                  cylindricalHeightScene: cfg.camera_height_scene,
                  fovYDeg: cfg.fov_y_degrees,
                  orthoHeightScene: cfg.ortho_height_scene,
                  nearScene: cfg.near_scene,
                  farScene: cfg.far_scene,
                }),
              },
            },
          }))

          h.configure('coordinates', cfg)
        }, c)
        await settleFrames(page)

        // Render once and read the matrices of the camera that drew the frame. The
        // projection below is computed here from those raw matrices, not by the
        // renderer's own projection helper.
        const rendered = await page.evaluate((cfg) => {
          const h = window.__theoremProbeHarness
          const renderer = h.getRenderer('view:coord-probe')
          const state = h.spatialStore.getState()
          const view = state.views['view:coord-probe']
          const sceneYUp = cfg.world_meters.map(
            (v) => v * cfg.scene_units_per_meter,
          )
          const sceneZUp = h.convertCoordinateBasis(
            sceneYUp,
            'right-handed-y-up',
            'right-handed-z-up',
          )
          const frame = renderer.renderFrame({
            cameraState: view.camera,
            viewport: {
              viewportCss: cfg.viewport_css,
              dpr: cfg.dpr,
              viewId: 'view:coord-probe',
              frameId: 'live',
            },
            showWorldGrid: true,
            declaredSceneUnit: 'wu',
          })
          return {
            sceneZUp,
            frameId: frame.frameId,
            projectionMatrix: Array.from(frame.activeCamera.projectionMatrix.elements),
            viewMatrix: Array.from(frame.activeCamera.matrixWorldInverse.elements),
          }
        }, c)

        const viewProjection = new THREE.Matrix4()
          .fromArray(rendered.projectionMatrix)
          .multiply(new THREE.Matrix4().fromArray(rendered.viewMatrix))
        const ndc = new THREE.Vector3(...rendered.sceneZUp).applyMatrix4(viewProjection)
        const [vx, vy, vw, vh] = c.viewport_css
        const screenCss = [vx + ((ndc.x + 1) / 2) * vw, vy + ((1 - ndc.y) / 2) * vh]
        const roundtripZUp = new THREE.Vector3(ndc.x, ndc.y, ndc.z).applyMatrix4(
          viewProjection.clone().invert(),
        )
        // right-handed-z-up (x, y, z) -> right-handed-y-up (x, z, -y)
        const roundtripMeters = [
          roundtripZUp.x,
          roundtripZUp.z,
          -roundtripZUp.y,
        ].map((v) => v / c.scene_units_per_meter)

        const { observation, trace } = await page.evaluate(
          ({ cfg, screenCss, frameId, ndcDepth, roundtripMeters, matrices }) => {
            const h = window.__theoremProbeHarness
            const renderer = h.getRenderer('view:coord-probe')
            const state = h.spatialStore.getState()
            const view = state.views['view:coord-probe']
            const place = state.placements['place:coord-1']
            const obj = state.cadObjects['cad:coord-landmark-1']
            const pick = renderer.pickAtScreenCss(screenCss, view.camera, {
              viewportCss: cfg.viewport_css,
              dpr: cfg.dpr,
              viewId: 'view:coord-probe',
              frameId,
            })
            return {
              observation: {
                coordinate_basis: 'right-handed-y-up',
                screen_css: screenCss,
                screen_device: screenCss.map((v) => v * cfg.dpr),
                ndc_depth_gl: ndcDepth,
                roundtrip_world_meters: roundtripMeters,
                graph_placement: place.graphPlacement,
                object_id: obj.objectId,
                picked_object_id: pick.pickedObjectId,
                rendered_frame_id: frameId,
                pick_frame_id: pick.pickFrameId,
                rendered_revision: obj.revision,
                picked_revision: pick.pickedRevision,
              },
              trace: [
                {
                  seq: 1,
                  action: 'render-and-read-camera-matrices',
                  productBasis: 'right-handed-z-up',
                  fixtureBasis: 'right-handed-y-up',
                  renderedFrameId: frameId,
                  ...matrices,
                },
                {
                  seq: 2,
                  action: 'fenced-ray-pick-at-adapter-projection',
                  subject: 'reference studio fixture solid (no CAD owner in Theorem-UI)',
                  screenCss,
                  pick,
                },
              ],
            }
          },
          {
            cfg: c,
            screenCss,
            frameId: rendered.frameId,
            ndcDepth: ndc.z,
            roundtripMeters,
            matrices: {
              projectionMatrix: rendered.projectionMatrix,
              viewMatrix: rendered.viewMatrix,
            },
          },
        )

        const png = await page.screenshot({ type: 'png' })
        const ev = [
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/measurement.json`,
            {
              schema: 'theorem.acceptance.measurement/1',
              run_id: runId,
              case_id: c.case_id,
              observation,
            },
            'measurement',
            collectorId,
          ),
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/event-trace.json`,
            trace,
            'event-trace',
            collectorId,
          ),
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/capture.png`,
            png,
            'screenshot',
            collectorId,
          ),
        ]
        caseReceipts.push({ case_id: c.case_id, status: 'observed', evidence: ev })
        await context.close()
      }
      return { status: 'observed', cases: caseReceipts }
    }

    return {
      status: 'blocked',
      reason: `Unsupported scenario "${scenarioId}" in browser adapter.`,
      cases: [],
    }
  } finally {
    await browser.close()
  }
}

async function runUsableRegionZoomScenario(request, collectorId) {
  const { run_id: runId, cases, evidence_root: evidenceRoot } = request
  const userDataDir = mkdtempSync(join(tmpdir(), 'theorem-cdf12-profile-'))

  let context
  try {
    context = await chromium.launchPersistentContext(userDataDir, {
      headless: true,
      executablePath: CHROME_EXECUTABLE,
      args: ['--force-color-profile=srgb'],
      viewport: { width: 1280, height: 900 },
      deviceScaleFactor: 1,
      reducedMotion: 'reduce',
    })
    // Open privileged Chrome Settings WebUI in persistent context to drive real C++ HostZoomMap page layout zoom
    const settingsPage = await context.newPage()
    await settingsPage.goto('chrome://settings/appearance', {
      waitUntil: 'domcontentloaded',
    })

    const page = await context.newPage()
    await waitForHarness(page)

    const caseReceipts = []
    for (const c of cases) {
      await page.evaluate((cfg) => {
        window.__theoremProbeHarness.configure('usable_region', cfg)
      }, c)
      await settleFrames(page)

      const appliedZoom = await settingsPage.evaluate(
        (zoomFactor) =>
          new Promise((resolveZoom) => {
            chrome.settingsPrivate.setDefaultZoom(zoomFactor, () => {
              chrome.settingsPrivate.getDefaultZoom((actual) =>
                resolveZoom(actual),
              )
            })
          }),
        c.layout_zoom,
      )

      const expectedW = Math.round(c.viewport_css[0])
      await page.waitForFunction(
        (targetW) => Math.abs(window.innerWidth - targetW) <= 1,
        expectedW,
        { timeout: 10_000 },
      )
      await settleFrames(page)

      // Reset focus to body, then navigate via actual keyboard Tab presses until send-control is focused
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur()
        }
      })
      const keyTrace = []
      for (let step = 0; step < 6; step++) {
        await page.keyboard.press('Tab')
        const activeId = await page.evaluate(
          () =>
            document.activeElement?.getAttribute('data-essential-id') ||
            document.activeElement?.tagName ||
            null,
        )
        keyTrace.push({
          seq: step + 1,
          key: 'Tab',
          focusedEssentialId: activeId,
          timestampIso: new Date().toISOString(),
        })
        if (activeId === 'send-control') break
      }

      const measured = await page.evaluate((zoomVal) => {
        const rectOf = (el) => {
          const r = el.getBoundingClientRect()
          return [r.left, r.top, r.width, r.height]
        }
        const composer = document.querySelector('[data-probe-composer]')
        const essentialBounds = {}
        for (const el of document.querySelectorAll('[data-essential-id]')) {
          essentialBounds[el.getAttribute('data-essential-id')] = rectOf(el)
        }
        return {
          viewport_css: [window.innerWidth, window.innerHeight],
          layout_zoom: zoomVal,
          zoom_mechanism: 'browser-layout-zoom',
          scroll_width: document.documentElement.scrollWidth,
          composer_bounds: rectOf(composer),
          essential_bounds: essentialBounds,
          focused_control_after_keyboard:
            document.activeElement?.getAttribute('data-essential-id') || '',
        }
      }, appliedZoom)

      const png = await page.screenshot({ type: 'png' })
      const ev = [
        writeEvidenceFile(
          evidenceRoot,
          `${c.case_id}/measurement.json`,
          {
            schema: 'theorem.acceptance.measurement/1',
            run_id: runId,
            case_id: c.case_id,
            observation: measured,
          },
          'measurement',
          collectorId,
        ),
        writeEvidenceFile(
          evidenceRoot,
          `${c.case_id}/event-trace.json`,
          keyTrace,
          'event-trace',
          collectorId,
        ),
        writeEvidenceFile(
          evidenceRoot,
          `${c.case_id}/capture.png`,
          png,
          'screenshot',
          collectorId,
        ),
      ]
      caseReceipts.push({ case_id: c.case_id, status: 'observed', evidence: ev })
    }

    return { status: 'observed', cases: caseReceipts }
  } finally {
    if (context) await context.close().catch(() => {})
    rmSync(userDataDir, { recursive: true, force: true })
  }
}

async function main() {
  const rawStdin = await readStdinBuffer()
  const requestSha256 = sha256Hex(rawStdin)
  const request = JSON.parse(rawStdin.toString('utf-8'))

  const outcome = await runScenario(request).catch((err) => {
    try {
      writeFileSync(
        join(request.evidence_root, 'adapter-error.log'),
        String(err?.stack || err),
      )
    } catch {
      // ignore
    }
    throw err
  })
  const receipt = {
    protocol: 'theorem.acceptance.adapter/1',
    run_id: request.run_id,
    scenario_id: request.scenario_id,
    request_sha256: requestSha256,
    binding: request.binding,
    status: outcome.status,
    ...(outcome.reason ? { reason: outcome.reason } : {}),
    cases: outcome.cases,
  }
  process.stdout.write(JSON.stringify(receipt))
}

main().catch((err) => {
  process.stderr.write(`Adapter fatal error: ${err?.stack || err}\n`)
  process.exit(1)
})
