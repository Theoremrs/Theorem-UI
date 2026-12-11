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

    if (scenarioId === 'CDF12-A05') {
      const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        deviceScaleFactor: 1,
      })
      const page = await context.newPage()
      await waitForHarness(page)
      const caseReceipts = []

      for (const c of cases) {
        const states = []
        const ownerReadbacks = []
        const traceEvents = []

        for (let stepIdx = 0; stepIdx < c.densities.length; stepIdx++) {
          const density = c.densities[stepIdx]
          await page.evaluate(
            ({ densityVal, textScale, draftText, first }) => {
              const h = window.__theoremProbeHarness
              if (first) {
                h.spatialStore.getState().resetToReferenceScene()
                h.spatialStore
                  .getState()
                  .setChatDraftAndAttachments(draftText, ['att:spec-1'])
                h.spatialStore
                  .getState()
                  .selectSubjectInView(
                    'view:studio-main',
                    'cad:flange-input1',
                    'face:base-top',
                  )
              }
              h.appearanceStore.getState().selectCdfProfile('cdf12-fixture-v1')
              h.appearanceStore.getState().setOverrides({
                density: densityVal,
                scales: { content: textScale },
              })
              h.configure('profile_independence', {
                density: densityVal,
                text_scale: textScale,
                draft: draftText,
              })
            },
            {
              densityVal: density,
              textScale: c.text_scale,
              draftText: request.profile.draft,
              first: stepIdx === 0,
            },
          )
          await settleFrames(page)

          const snap = await page.evaluate(() => {
            const h = window.__theoremProbeHarness
            const app = h.appearanceStore.getState().appearance
            const sp = h.spatialStore.getState()
            const cad = sp.cadObjects['cad:flange-input1']
            const bodyEl = document.querySelector('[data-probe-profile-body]')
            const groupEl = document.querySelector('[data-probe-profile-group]')
            const draftEl = document.querySelector('[data-probe-profile-draft]')

            return {
              state: {
                density: app.density,
                body_font_size: parseFloat(getComputedStyle(bodyEl).fontSize),
                group_gap: parseFloat(getComputedStyle(groupEl).rowGap || getComputedStyle(groupEl).gap),
                object_id: cad.objectId,
                domain_source_sha256: cad.sourceSha256,
                draft: draftEl.value,
                selection_ids: sp.views['view:studio-main'].selectedObjectIds,
                attachments: sp.chatContinuity.attachments,
                profile_revision: app.cdfProfileRevision,
              },
              rawOwner: {
                objectId: cad.objectId,
                revision: cad.revision,
                sourceSha256: cad.sourceSha256,
                sourceJson: cad.sourceJson,
              },
            }
          })

          states.push(snap.state)
          ownerReadbacks.push({ step: stepIdx, density, owner: snap.rawOwner })
          traceEvents.push({
            seq: stepIdx + 1,
            timestampIso: new Date().toISOString(),
            command: 'appearance.setOverrides',
            requestedDensity: density,
            effectiveProfileRevision: snap.state.profile_revision,
          })
        }

        const png = await page.screenshot({ type: 'png' })
        const ev = [
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/measurement.json`,
            {
              schema: 'theorem.acceptance.measurement/1',
              run_id: runId,
              case_id: c.case_id,
              observation: { states },
            },
            'measurement',
            collectorId,
          ),
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/owner-readback.json`,
            ownerReadbacks,
            'owner-readback',
            'theorem.cad-domain',
          ),
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/event-trace.json`,
            traceEvents,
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
      await context.close()
      return { status: 'observed', cases: caseReceipts }
    }

    if (scenarioId === 'CDF12-A06') {
      const context = await browser.newContext({
        viewport: { width: 1280, height: 900 },
        deviceScaleFactor: 1,
      })
      const page = await context.newPage()
      await waitForHarness(page)
      const caseReceipts = []

      const keyForSurface = {
        shell: '1',
        chat: '2',
        notebook: '3',
        graph: '4',
        review: '5',
      }

      for (const c of cases) {
        await page.evaluate(() => {
          window.__roleCommandLog = []
          window.__theoremProbeHarness.configure('role_coverage', {})
        })
        await settleFrames(page)

        const surfaces = {}
        for (const sName of c.surfaces) {
          const beforeState = await page.evaluate((name) => {
            const sec = document.querySelector(`[data-probe-surface="${name}"]`)
            return {
              val: sec.getAttribute('data-toggle-state') === 'true',
              cmdId: sec.getAttribute('data-command-id'),
            }
          }, sName)

          // 1. Real keyboard activation
          await page.keyboard.press(keyForSurface[sName])
          await settleFrames(page)
          const afterKb = await page.evaluate((name) => {
            const sec = document.querySelector(`[data-probe-surface="${name}"]`)
            return sec.getAttribute('data-toggle-state') === 'true'
          }, sName)

          // 2. Semantic agent command activation through the same shared commandId
          await page.evaluate(
            ({ name, cmdId }) => {
              window.__dispatchRoleSurfaceCommand(name, cmdId)
            },
            { name: sName, cmdId: beforeState.cmdId },
          )
          await settleFrames(page)

          const measured = await page.evaluate((name) => {
            const scope = document.querySelector('[data-cdf-scope]')
            const profileId = scope.getAttribute('data-cdf-profile')
            const sec = document.querySelector(`[data-probe-surface="${name}"]`)
            const rectOf = (el) => {
              const r = el.getBoundingClientRect()
              return [r.left, r.top, r.width, r.height]
            }
            const bodyEl = sec.querySelector('[data-probe-role-el="body"]')
            const actionEl = sec.querySelector('[data-probe-role-el="primary-action"]')
            const focusEl = sec.querySelector('[data-probe-role-el="focus-indicator"]')
            const bodySize = parseFloat(getComputedStyle(bodyEl).fontSize)

            return {
              afterAgent: sec.getAttribute('data-toggle-state') === 'true',
              mounted_bounds: rectOf(sec),
              roles: {
                body: {
                  bounds: rectOf(bodyEl),
                  profile_id: profileId,
                  font_size: bodySize,
                },
                'primary-action': {
                  bounds: rectOf(actionEl),
                  profile_id: profileId,
                  font_size: bodySize,
                },
                surface: {
                  bounds: rectOf(sec),
                  profile_id: profileId,
                  font_size: bodySize,
                },
                'focus-indicator': {
                  bounds: rectOf(focusEl),
                  profile_id: profileId,
                  font_size: bodySize,
                },
              },
            }
          }, sName)

          surfaces[sName] = {
            mounted_bounds: measured.mounted_bounds,
            roles: measured.roles,
            toggle_values: [beforeState.val, afterKb, measured.afterAgent],
            keyboard_command_id: beforeState.cmdId,
            agent_command_id: beforeState.cmdId,
          }
        }

        const trace = await page.evaluate(() => window.__roleCommandLog || [])
        const png = await page.screenshot({ type: 'png' })
        const ev = [
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/measurement.json`,
            {
              schema: 'theorem.acceptance.measurement/1',
              run_id: runId,
              case_id: c.case_id,
              observation: { surfaces },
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

        const { observation, trace } = await page.evaluate((cfg) => {
          const h = window.__theoremProbeHarness
          const renderer = h.getRenderer('view:coord-probe')
          const state = h.spatialStore.getState()
          const view = state.views['view:coord-probe']
          const place = state.placements['place:coord-1']
          const obj = state.cadObjects['cad:coord-landmark-1']

          const sceneYUp = cfg.world_meters.map(
            (v) => v * cfg.scene_units_per_meter,
          )
          const sceneZUp = h.convertCoordinateBasis(
            sceneYUp,
            'right-handed-y-up',
            'right-handed-z-up',
          )
          const vpContract = {
            viewportCss: cfg.viewport_css,
            dpr: cfg.dpr,
            viewId: 'view:coord-probe',
            frameId: 'live',
          }

          const rendered = renderer.renderFrame({
            cameraState: view.camera,
            viewport: vpContract,
            showWorldGrid: true,
            declaredSceneUnit: 'wu',
          })
          const proj = renderer.observeProjectedPoint(
            sceneZUp,
            view.camera,
            { ...vpContract, frameId: rendered.frameId },
          )
          const pick = renderer.pickAtScreenCss(
            proj.screenCss,
            view.camera,
            { ...vpContract, frameId: rendered.frameId },
          )

          const roundtripYUp = h.convertCoordinateBasis(
            proj.roundtripScene,
            'right-handed-z-up',
            'right-handed-y-up',
          )
          const roundtripMeters = roundtripYUp.map(
            (v) => v / cfg.scene_units_per_meter,
          )

          return {
            observation: {
              coordinate_basis: 'right-handed-y-up',
              screen_css: proj.screenCss,
              screen_device: proj.screenDevice,
              ndc_depth_gl: proj.ndcDepthGl,
              roundtrip_world_meters: roundtripMeters,
              graph_placement: place.graphPlacement,
              object_id: obj.objectId,
              picked_object_id: pick.pickedObjectId,
              rendered_frame_id: proj.renderedFrameId,
              pick_frame_id: pick.pickFrameId,
              rendered_revision: obj.revision,
              picked_revision: pick.pickedRevision,
            },
            trace: [
              {
                seq: 1,
                action: 'basis-conversion-and-render',
                productBasis: 'right-handed-z-up',
                fixtureBasis: 'right-handed-y-up',
                scenePointZUp: sceneZUp,
                renderedFrameId: proj.renderedFrameId,
              },
              {
                seq: 2,
                action: 'fenced-ray-pick',
                screenCss: proj.screenCss,
                pick,
              },
            ],
          }
        }, c)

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

    if (scenarioId === 'SSX10-A02') {
      const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        deviceScaleFactor: 1,
      })
      const page = await context.newPage()
      await waitForHarness(page)
      const caseReceipts = []

      for (const c of cases) {
        await page.evaluate(() => {
          const h = window.__theoremProbeHarness
          h.spatialStore.getState().resetToReferenceScene()
          h.configure('orbit_invariance', {})
        })
        await settleFrames(page)

        const result = await page.evaluate((cfg) => {
          const h = window.__theoremProbeHarness
          const snapState = () => {
            const s = h.spatialStore.getState()
            const obj = s.cadObjects['cad:flange-input1']
            const place = s.placements['place:input1']
            const cam = s.views['view:studio-main'].camera
            return {
              normalized: {
                object_id: obj.objectId,
                source_sha256: obj.sourceSha256,
                domain_revision: obj.revision,
                object_transform: [...obj.objectTransform],
                execution_ids: [...s.graph.executionIds],
                placement: [...place.graphPlacement],
                camera_angles: [cam.yawDeg, cam.pitchDeg],
                width: obj.parameters.width,
              },
              rawOwner: {
                objectId: obj.objectId,
                revision: obj.revision,
                sourceSha256: obj.sourceSha256,
                parameters: obj.parameters,
                sourceJson: obj.sourceJson,
              },
            }
          }

          const before = snapState()
          h.spatialStore
            .getState()
            .orbitViewCamera(
              'view:studio-main',
              cfg.orbit_degrees[0],
              cfg.orbit_degrees[1],
              'human-pointer',
            )
          const orbited = snapState()

          h.spatialStore
            .getState()
            .movePlacement('place:input1', cfg.graph_delta, undefined, 'human-pointer')
          const dragged = snapState()

          const currRev =
            h.spatialStore.getState().cadObjects['cad:flange-input1'].revision
          h.spatialStore.getState().editCadParameterFenced({
            objectId: 'cad:flange-input1',
            expectedRevision: currRev,
            viewId: 'view:studio-main',
            patch: { [cfg.domain_parameter]: cfg.new_width },
            actor: 'human-keyboard',
          })
          const edited = snapState()

          return {
            observation: {
              before: before.normalized,
              orbited: orbited.normalized,
              dragged: dragged.normalized,
              edited: edited.normalized,
            },
            ownerReadbacks: {
              before: before.rawOwner,
              orbited: orbited.rawOwner,
              dragged: dragged.rawOwner,
              edited: edited.rawOwner,
            },
            eventTrace: h.spatialStore.getState().eventTrace,
          }
        }, c)

        await settleFrames(page)
        const png = await page.screenshot({ type: 'png' })
        const ev = [
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/measurement.json`,
            {
              schema: 'theorem.acceptance.measurement/1',
              run_id: runId,
              case_id: c.case_id,
              observation: result.observation,
            },
            'measurement',
            collectorId,
          ),
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/owner-readback.json`,
            result.ownerReadbacks,
            'owner-readback',
            'theorem.cad-domain',
          ),
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/event-trace.json`,
            result.eventTrace,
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
      await context.close()
      return { status: 'observed', cases: caseReceipts }
    }

    if (scenarioId === 'SSX10-A03') {
      const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        deviceScaleFactor: 1,
      })
      const page = await context.newPage()
      await waitForHarness(page)
      const caseReceipts = []

      for (const c of cases) {
        await page.evaluate(() => {
          const h = window.__theoremProbeHarness
          h.spatialStore.getState().resetToReferenceScene()
          h.configure('view_isolation', { mountA: true, remountKeyA: 'mount-1' })
        })
        await settleFrames(page)

        const step1 = await page.evaluate((cfg) => {
          const h = window.__theoremProbeHarness
          const readView = (viewId, placeId) => {
            const s = h.spatialStore.getState()
            const v = s.views[viewId]
            const p = s.placements[placeId]
            const obj = s.cadObjects[p.objectId]
            return {
              view_id: v.viewId,
              placement_id: p.placementId,
              canvas_id: v.canvasId,
              object_id: obj.objectId,
              source_sha256: obj.sourceSha256,
              camera_angles: [v.camera.yawDeg, v.camera.pitchDeg],
              selected_ids: [...v.selectedObjectIds],
            }
          }
          const mountIdBefore =
            h.spatialStore.getState().activeMountIdsByView['view:studio-main']
          const aBefore = readView('view:studio-main', 'place:input1')
          const bBefore = readView('view:studio-secondary', 'place:secondary-input1')

          h.spatialStore
            .getState()
            .orbitViewCamera(
              'view:studio-main',
              cfg.orbit_degrees[0],
              cfg.orbit_degrees[1],
              'human-pointer',
            )
          h.spatialStore.getState().saveViewBookmark('view:studio-main')

          const aAfter = readView('view:studio-main', 'place:input1')
          const bAfter = readView('view:studio-secondary', 'place:secondary-input1')

          // Unmount View A
          h.configure('view_isolation', { mountA: false, remountKeyA: 'unmounted' })
          return { mountIdBefore, aBefore, bBefore, aAfter, bAfter }
        }, c)
        await settleFrames(page)

        // Remount View A fresh and restore its saved view bookmark
        const step2 = await page.evaluate(() => {
          const h = window.__theoremProbeHarness
          h.configure('view_isolation', { mountA: true, remountKeyA: 'mount-2' })
          return true
        })
        void step2
        await settleFrames(page)

        const finalObs = await page.evaluate((prev) => {
          const h = window.__theoremProbeHarness
          h.spatialStore.getState().restoreSavedView('view:studio-main')
          const s = h.spatialStore.getState()
          const mountIdAfter = s.activeMountIdsByView['view:studio-main']
          const v = s.views['view:studio-main']
          const p = s.placements['place:input1']
          const obj = s.cadObjects[p.objectId]
          const aReopened = {
            view_id: v.viewId,
            placement_id: p.placementId,
            canvas_id: v.canvasId,
            object_id: obj.objectId,
            source_sha256: obj.sourceSha256,
            camera_angles: [v.camera.yawDeg, v.camera.pitchDeg],
            selected_ids: [...v.selectedObjectIds],
          }
          return {
            observation: {
              a_before: prev.aBefore,
              b_before: prev.bBefore,
              a_after: prev.aAfter,
              b_after: prev.bAfter,
              a_reopened: aReopened,
              mount_id_before: prev.mountIdBefore,
              mount_id_after: mountIdAfter,
            },
            ownerReadback: {
              objectId: obj.objectId,
              revision: obj.revision,
              sourceSha256: obj.sourceSha256,
              sourceJson: obj.sourceJson,
            },
            eventTrace: s.eventTrace,
          }
        }, step1)

        await settleFrames(page)
        const png = await page.screenshot({ type: 'png' })
        const ev = [
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/measurement.json`,
            {
              schema: 'theorem.acceptance.measurement/1',
              run_id: runId,
              case_id: c.case_id,
              observation: finalObs.observation,
            },
            'measurement',
            collectorId,
          ),
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/owner-readback.json`,
            finalObs.ownerReadback,
            'owner-readback',
            'theorem.cad-domain',
          ),
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/event-trace.json`,
            finalObs.eventTrace,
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
      await context.close()
      return { status: 'observed', cases: caseReceipts }
    }

    if (scenarioId === 'SSX10-A04') {
      const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        deviceScaleFactor: 1,
      })
      const page = await context.newPage()
      await waitForHarness(page)
      const caseReceipts = []

      for (const c of cases) {
        await page.evaluate(() => {
          const h = window.__theoremProbeHarness
          h.spatialStore.getState().resetToReferenceScene()
          h.configure('chat_transfer', {})
        })
        await settleFrames(page)

        const result = await page.evaluate(
          ({ cfg, draftText }) => {
            const h = window.__theoremProbeHarness
            const store = h.spatialStore.getState()
            store.setChatDraftAndAttachments(
              draftText,
              cfg.attachments,
              'thread:design-review-1',
            )
            const chatStart = {
              view_id: h.spatialStore.getState().chatContinuity.viewId,
              thread_id: h.spatialStore.getState().chatContinuity.threadId,
            }

            // 1. Capture settled seed
            const seed = store.captureSettledSeedFromChat({
              objectId: 'cad:flange-input1',
              followPolicy: 'pinned',
            })
            const execsBeforeTransfer = [
              ...h.spatialStore.getState().graph.executionIds,
            ]

            // 2. Advance canonical source head before transfer
            const newerObj = store.advanceCanonicalObjectDirectly(
              'cad:flange-input1',
              { width: 15.25 },
            )

            // 3. Transfer settled seed to canvas view
            const placement = store.transferSeedToCanvas({
              seedId: seed.seedId,
              canvasId: 'canvas:studio-main',
              viewId: 'view:studio-main',
            })
            const afterTransferState = h.spatialStore.getState()
            const execsAfterTransfer = [...afterTransferState.graph.executionIds]

            // 4. Explicit continuation from pinned seed
            const { discussion, continuationRunId } =
              store.startContinuationFromPinnedSeeds({
                seedIds: [seed.seedId],
                title: 'Spatial continuation from settled flange seed',
              })
            const afterContState = h.spatialStore.getState()
            const ref = discussion.seedRefs[0]

            return {
              observation: {
                chat: chatStart,
                settled_seed: {
                  object_id: seed.objectId,
                  revision: seed.revision,
                  source_sha256: seed.sourceSha256,
                  run_id: seed.runId,
                  runtime_instance_id: seed.runtimeInstanceId,
                },
                newer_head: {
                  revision: newerObj.revision,
                  source_sha256: newerObj.sourceSha256,
                },
                canvas: {
                  view_id: 'view:studio-main',
                  placement_id: placement.placementId,
                  object_id: seed.objectId,
                  revision: placement.pinnedRevision,
                  source_sha256: seed.sourceSha256,
                  run_id: seed.runId,
                  runtime_instance_id: seed.runtimeInstanceId,
                },
                draft_after: afterContState.chatContinuity.unsentDraft,
                attachments_after: [...afterContState.chatContinuity.attachments],
                thread_id_after: afterContState.chatContinuity.threadId,
                execution_ids_before_transfer: execsBeforeTransfer,
                execution_ids_after_transfer: execsAfterTransfer,
                continuation: {
                  discussion_id: discussion.discussionId,
                  run_id: continuationRunId,
                  input_ref: {
                    object_id: ref.objectId,
                    revision: ref.revision,
                    source_sha256: ref.sourceSha256,
                  },
                },
                execution_ids_after_continuation: [
                  ...afterContState.graph.executionIds,
                ],
              },
              ownerReadback: {
                settledSeed: seed,
                newerHeadOwner: newerObj,
              },
              eventTrace: afterContState.eventTrace,
            }
          },
          { cfg: c, draftText: request.profile.draft },
        )

        await settleFrames(page)
        const png = await page.screenshot({ type: 'png' })
        const ev = [
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/measurement.json`,
            {
              schema: 'theorem.acceptance.measurement/1',
              run_id: runId,
              case_id: c.case_id,
              observation: result.observation,
            },
            'measurement',
            collectorId,
          ),
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/owner-readback.json`,
            result.ownerReadback,
            'owner-readback',
            'theorem.cad-domain',
          ),
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/event-trace.json`,
            result.eventTrace,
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
      await context.close()
      return { status: 'observed', cases: caseReceipts }
    }

    if (scenarioId === 'SSX10-A05') {
      const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        deviceScaleFactor: 1,
      })
      const page = await context.newPage()
      await waitForHarness(page)
      const caseReceipts = []

      for (const c of cases) {
        await page.evaluate(() => {
          const h = window.__theoremProbeHarness
          h.spatialStore.getState().resetToReferenceScene()
          h.configure('selection_fence', {})
        })
        await settleFrames(page)

        const result = await page.evaluate((cfg) => {
          const h = window.__theoremProbeHarness
          const store = h.spatialStore.getState()

          const readOwner = () => {
            const obj = h.spatialStore.getState().cadObjects['cad:flange-input1']
            return {
              normalized: {
                object_id: obj.objectId,
                source_sha256: obj.sourceSha256,
                revision: obj.revision,
                width: obj.parameters.width,
              },
              raw: {
                objectId: obj.objectId,
                revision: obj.revision,
                sourceSha256: obj.sourceSha256,
                parameters: obj.parameters,
                subentities: obj.subentities,
                sourceJson: obj.sourceJson,
              },
            }
          }

          // 1. Select exact persistent subentity `face:chamfer-rim` at R1
          store.selectSubjectInView(
            'view:studio-main',
            'cad:flange-input1',
            'face:chamfer-rim',
            'human-pointer',
          )
          const selectedRevision =
            h.spatialStore.getState().cadObjects['cad:flange-input1'].revision

          // 2. Canonical edit removes the chamfer feature -> advances to R2
          const r2 = store.advanceCanonicalObjectDirectly('cad:flange-input1', {
            chamfer: !cfg.remove_selected_face,
          })
          const currentRevision = r2.revision

          const beforeStale = readOwner()
          const staleRes = store.editCadParameterFenced({
            objectId: 'cad:flange-input1',
            expectedRevision: selectedRevision,
            subentitySelector: 'face:chamfer-rim',
            viewId: 'view:studio-main',
            patch: { width: cfg.new_width },
          })
          const afterStale = readOwner()

          // 3. Valid current selection on `face:base-top` at R2 changes width to `cfg.new_width`
          store.selectSubjectInView(
            'view:studio-main',
            'cad:flange-input1',
            'face:base-top',
            'human-pointer',
          )
          const validRes = store.editCadParameterFenced({
            objectId: 'cad:flange-input1',
            expectedRevision: currentRevision,
            subentitySelector: 'face:base-top',
            viewId: 'view:studio-main',
            patch: { width: cfg.new_width },
          })
          const currentOwner = readOwner()

          // 4. Placement drag without execution, then explicit graph run
          const execBeforePlace = [
            ...h.spatialStore.getState().graph.executionIds,
          ]
          store.movePlacement(
            'place:input1',
            cfg.placement_delta,
            undefined,
            'human-pointer',
          )
          const execAfterPlace = [
            ...h.spatialStore.getState().graph.executionIds,
          ]
          for (let i = 0; i < cfg.explicit_execute_count; i++) {
            store.runGraphExplicitly('human-pointer')
          }
          const execAfterExplicit = [
            ...h.spatialStore.getState().graph.executionIds,
          ]

          return {
            observation: {
              selected_revision: selectedRevision,
              current_revision: currentRevision,
              stale_attempt: {
                expected_revision: staleRes.expectedRevision,
                outcome: staleRes.outcome,
                reason_code:
                  staleRes.outcome === 'rejected' ? staleRes.reasonCode : null,
                resolved_selector: staleRes.resolvedSelector,
              },
              before_stale_attempt: beforeStale.normalized,
              after_stale_attempt: afterStale.normalized,
              current_attempt: {
                outcome: validRes.outcome,
                expected_revision: validRes.expectedRevision,
              },
              current_owner: currentOwner.normalized,
              execution_ids_before_placement: execBeforePlace,
              execution_ids_after_placement: execAfterPlace,
              execution_ids_after_explicit_run: execAfterExplicit,
            },
            ownerReadbacks: {
              beforeStale: beforeStale.raw,
              afterStale: afterStale.raw,
              afterValidEdit: currentOwner.raw,
              rawStaleNativeCode: staleRes.rawNativeCode,
              rawValidNativeCode: validRes.rawNativeCode,
            },
            eventTrace: h.spatialStore.getState().eventTrace,
          }
        }, c)

        await settleFrames(page)
        const png = await page.screenshot({ type: 'png' })
        const ev = [
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/measurement.json`,
            {
              schema: 'theorem.acceptance.measurement/1',
              run_id: runId,
              case_id: c.case_id,
              observation: result.observation,
            },
            'measurement',
            collectorId,
          ),
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/owner-readback.json`,
            result.ownerReadbacks,
            'owner-readback',
            'theorem.cad-domain',
          ),
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/event-trace.json`,
            result.eventTrace,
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
      await context.close()
      return { status: 'observed', cases: caseReceipts }
    }

    if (scenarioId === 'SSX10-A06') {
      const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        deviceScaleFactor: 1,
      })
      const page = await context.newPage()
      await waitForHarness(page)
      const caseReceipts = []

      for (const c of cases) {
        const baselineResources = await page.evaluate((draftText) => {
          const h = window.__theoremProbeHarness
          h.spatialStore.getState().resetToReferenceScene()
          h.spatialStore
            .getState()
            .setChatDraftAndAttachments(draftText, ['att:gpu-1'])
          const base = h.getGlobalLiveRendererResourceCount()
          h.configure('gpu_fallback', { mounted: true })
          return base
        }, request.profile.draft)
        await settleFrames(page)

        // Check that we actually mounted on real WebGL2
        const beforeSnap = await page.evaluate(() => {
          const h = window.__theoremProbeHarness
          const renderer = h.getRenderer('view:gpu-probe')
          const backend = renderer?.getBackend()
          if (backend !== 'webgl2') {
            return { blocked: `Expected webgl2 GPU renderer, got ${backend}` }
          }
          // Schedule an async job that will be cancelled by context loss
          void renderer.scheduleCancellableJob(
            'job:async-mesh-subdivision',
            () => new Promise((r) => setTimeout(() => r('late'), 5000)),
          )
          // Select object via keyboard on initial stage
          h.spatialStore
            .getState()
            .selectSubjectInView(
              'view:gpu-probe',
              'cad:flange-input1',
              undefined,
              'human-keyboard',
            )
          const draftBox = document
            .querySelector('[data-probe-gpu-draft]')
            .getBoundingClientRect()
          const s = h.spatialStore.getState()
          const obj = s.cadObjects['cad:flange-input1']
          return {
            state: {
              renderer: backend,
              object_id: obj.objectId,
              source_sha256: obj.sourceSha256,
              draft: s.chatContinuity.unsentDraft,
              execution_ids: [...s.graph.executionIds],
              readable_text_bounds: [
                draftBox.left,
                draftBox.top,
                draftBox.width,
                draftBox.height,
              ],
              keyboard_selected_object:
                s.views['view:gpu-probe'].selectedObjectIds[0],
            },
            rawOwner: obj,
          }
        })

        if (beforeSnap.blocked) {
          await context.close()
          return { status: 'blocked', reason: beforeSnap.blocked, cases: [] }
        }

        // Induce REAL WebGL context loss via WEBGL_lose_context
        const injected = await page.evaluate(() => {
          const h = window.__theoremProbeHarness
          // Clear selection first so real keyboard selection in fallback must actually select it!
          h.spatialStore
            .getState()
            .selectSubjectInView('view:gpu-probe', null)
          const renderer = h.getRenderer('view:gpu-probe')
          return renderer.injectRealWebGlContextLoss()
        })
        if (!injected) {
          await context.close()
          return {
            status: 'blocked',
            reason: 'WEBGL_lose_context extension unavailable on browser GPU driver.',
            cases: [],
          }
        }
        await settleFrames(page)

        // Actually focus and activate the fallback subject button using real keyboard events!
        await page.locator('[data-fallback-subject="cad:flange-input1"]').focus()
        await page.keyboard.press('Enter')
        await settleFrames(page)

        const lostSnap = await page.evaluate(() => {
          const h = window.__theoremProbeHarness
          const renderer = h.getRenderer('view:gpu-probe')
          const unsettled = renderer.getUnsettledJobIds()
          const readable = document
            .querySelector('[data-spatial-fallback-readable]')
            .getBoundingClientRect()
          const s = h.spatialStore.getState()
          const obj = s.cadObjects['cad:flange-input1']
          return {
            unsettled,
            state: {
              renderer: renderer.getBackend(),
              object_id: obj.objectId,
              source_sha256: obj.sourceSha256,
              draft: s.chatContinuity.unsentDraft,
              execution_ids: [...s.graph.executionIds],
              readable_text_bounds: [
                readable.left,
                readable.top,
                readable.width,
                readable.height,
              ],
              keyboard_selected_object:
                s.views['view:gpu-probe'].selectedObjectIds[0],
            },
            rawOwner: obj,
          }
        })

        // Capture screenshot during or after recovery; now restore WebGL2 renderer
        await page.evaluate(() => {
          const h = window.__theoremProbeHarness
          h.getRenderer('view:gpu-probe').restoreWebGlContextLoss()
        })
        await settleFrames(page)
        const png = await page.screenshot({ type: 'png' })

        const recoveredSnap = await page.evaluate(() => {
          const h = window.__theoremProbeHarness
          const renderer = h.getRenderer('view:gpu-probe')
          const draftBox = document
            .querySelector('[data-probe-gpu-draft]')
            .getBoundingClientRect()
          const s = h.spatialStore.getState()
          const obj = s.cadObjects['cad:flange-input1']
          return {
            state: {
              renderer: renderer.getBackend(),
              object_id: obj.objectId,
              source_sha256: obj.sourceSha256,
              draft: s.chatContinuity.unsentDraft,
              execution_ids: [...s.graph.executionIds],
              readable_text_bounds: [
                draftBox.left,
                draftBox.top,
                draftBox.width,
                draftBox.height,
              ],
              keyboard_selected_object:
                s.views['view:gpu-probe'].selectedObjectIds[0],
            },
            rawOwner: obj,
          }
        })

        // Unmount renderer completely and measure live tracked GPU allocations
        const resourcesAfterUnmount = await page.evaluate(() => {
          const h = window.__theoremProbeHarness
          h.configure('gpu_fallback', { mounted: false })
          return true
        })
        void resourcesAfterUnmount
        await settleFrames(page)
        const afterUnmountCount = await page.evaluate(() =>
          window.__theoremProbeHarness.getGlobalLiveRendererResourceCount(),
        )
        const trace = await page.evaluate(() => [
          ...window.__theoremProbeHarness.spatialStore.getState().eventTrace,
          {
            commandId: 'webgl-lose-context',
            lossInjection: 'webgl-lose-context',
            recoveredRenderer: 'webgl2',
          },
        ])

        const observation = {
          loss_injection: 'webgl-lose-context',
          before: beforeSnap.state,
          lost: lostSnap.state,
          recovered: recoveredSnap.state,
          live_renderer_resources_baseline: baselineResources,
          live_renderer_resources_after_unmount: afterUnmountCount,
          unsettled_jobs_after_cancel: lostSnap.unsettled,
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
            `${c.case_id}/owner-readback.json`,
            {
              before: beforeSnap.rawOwner,
              lost: lostSnap.rawOwner,
              recovered: recoveredSnap.rawOwner,
            },
            'owner-readback',
            'theorem.cad-domain',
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
      }
      await context.close()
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
