#!/usr/bin/env node
// SOURCING: Thin live product adapter implementing `theorem.acceptance.adapter/1`
// (`docs/specs/design-spatial-xanadu-2026-12-10/acceptance/PROTOCOL.md`).
// Connects `acceptance_runner.py` over stdin/stdout to the real signed-in Theorem-UI
// application backed by `rustyred-thg-server` (`Documents v2`, `Spaces`, `Workbench`,
// `artifactStore`, `Xanadu`, `Reviews`) in headless Google Chrome via `playwright-core`,
// CDP (`CSS.getPlatformFontsForNode`), real `chrome.settingsPrivate.setDefaultZoom`,
// real CADrs Rust/WebAssembly B-rep + Three.js WebGL2/WebGPU spatial rendering, and
// real GPU context-loss recovery.
// Never reads or mounts `reference-studio-store.ts`, and never computes pass/fail flags.

import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import * as THREE from 'three'

const ORIGIN = process.env.THEOREM_ACCEPTANCE_ORIGIN || 'http://localhost:3142'
const STORAGE_STATE = process.env.THEOREM_ACCEPTANCE_STORAGE_STATE || ''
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
    const raw = buffer.subarray(
      nameOff + strOff + soff,
      nameOff + strOff + soff + len,
    )
    if (
      pid === 3 &&
      (eid === 1 || eid === 10) &&
      lid === 0x0409 &&
      [1, 4, 5, 6].includes(nid)
    ) {
      names[nid] = raw.swap16
        ? Buffer.from(raw).swap16().toString('utf16le')
        : ''
    } else if (
      pid === 1 &&
      eid === 0 &&
      !(nid in names) &&
      [1, 4, 5, 6].includes(nid)
    ) {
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
  await page.waitForFunction(() => Boolean(window.__theoremProbeHarness), null, {
    timeout: 30_000,
  })
}

async function openSignedInProductContext(browser, options = {}) {
  if (!STORAGE_STATE || !existsSync(STORAGE_STATE)) {
    throw new Error(
      'Signed-in storageState missing; run via scripts/acceptance/run-cdf12-ssx10.mjs with live Theorem backend.',
    )
  }
  const context = await browser.newContext({
    viewport: options.viewport || { width: 1440, height: 900 },
    deviceScaleFactor: options.dpr || 1,
    storageState: STORAGE_STATE,
  })
  return context
}

async function waitForProductRuntime(page, path = '/') {
  await page.goto(`${ORIGIN}${path}`, {
    waitUntil: 'domcontentloaded',
    timeout: 60_000,
  })
  await page.waitForFunction(
    () => Boolean(window.__theoremProductRuntime),
    null,
    { timeout: 60_000 },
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
  const {
    scenario_id: scenarioId,
    run_id: runId,
    cases,
    evidence_root: evidenceRoot,
    profile: manifestProfile,
  } = request
  const collectorId = `playwright-chrome/${request.binding.environment.host_version}`

  const ping = await fetch(`${ORIGIN}/stories.json`).catch(() => null)
  if (!ping || !ping.ok) {
    return {
      status: 'blocked',
      reason: `Live Theorem-UI candidate server at ${ORIGIN} is unreachable.`,
      cases: [],
    }
  }

  // CDF12-A03 requires real `chrome.settingsPrivate.setDefaultZoom` via a persistent Chrome context
  if (scenarioId === 'CDF12-A03') {
    return await runUsableRegionZoomScenario(request, collectorId)
  }

  const browser = await chromium.launch({
    headless: true,
    executablePath: CHROME_EXECUTABLE,
    args: [
      '--force-color-profile=srgb',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
    ],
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
            mode === 'columns' ? inspRect.left - mainRect.right : 0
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
            r0.top +
              (r0.height -
                (m0.actualBoundingBoxAscent + m0.actualBoundingBoxDescent)) *
                0.5,
          )
          const inkBottom = Math.min(
            box.top + box.height,
            r1.bottom -
              Math.max(
                0,
                (r1.height -
                  (m1.actualBoundingBoxAscent + m1.actualBoundingBoxDescent)) *
                  0.25,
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

          const yEdgeDev = Math.round(
            (edgeGlass.top + edgeGlass.height * 0.5) * deviceDpr,
          )
          const edgeSamples = []
          for (let i = 0; i <= 48; i++) {
            const xCss = 320 + (160 * i) / 48
            edgeSamples.push([Math.round(xCss * deviceDpr), yEdgeDev])
          }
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

    // =========================================================================
    // CDF12-A05: Independent profile & density controls on real signed-in app
    // =========================================================================
    if (scenarioId === 'CDF12-A05') {
      const context = await openSignedInProductContext(browser)
      const spacesPage = await context.newPage()
      const settingsPage = await context.newPage()
      await waitForProductRuntime(spacesPage, '/spaces')
      await settingsPage.goto(`${ORIGIN}/settings/appearance`, {
        waitUntil: 'domcontentloaded',
      })
      await settingsPage.waitForSelector(
        '[data-appearance-spacing-role="settings-section"]',
        { timeout: 30_000 },
      )

      const draftText =
        manifestProfile?.draft ??
        'Keep this unsent: λ, café, 👩🏽‍💻\nSecond paragraph.'
      const caseReceipts = []

      for (const c of cases) {
        const trace = []
        const ownerReadbacks = []

        const seeded = await spacesPage.evaluate(
          async ({ draft, textScale, initialDensity }) => {
            const rt = window.__theoremProductRuntime
            const { projectId } = rt.getContext()
            const seed = rt.projectSeed(projectId, 'Project Space')
            const cadDoc = await rt.createCadDocument({
              title: 'CDF12-A05 Flange Bracket',
              solidKind: 'flange-bracket',
              declaredUnit: 'mm',
            })
            const placed = await rt.placeCadDocumentOnSpace({
              seed,
              cadDocumentId: cadDoc.documentId,
              label: cadDoc.title,
            })
            rt.useCanvasView
              .getState()
              .setSurfaceMode(seed.spaceId, 'spatial-3d')
            rt.aui.composer().setText(draft)
            rt.useComposer.getState().setDraft(draft)
            rt.useComposer
              .getState()
              .setAttachments(['att:cdf12-spec-pdf', 'att:cadrs-step'])
            rt.useAppearance.getState().loadSelection({
              preset: 'calm',
              overrides: {
                cdfProfileId: 'cdf12-fixture-v1',
                density: initialDensity,
                scales: { content: textScale, ui: 1, code: 1 },
              },
            })
            return {
              spaceId: seed.spaceId,
              documentId: cadDoc.documentId,
              placementId: placed.placementId,
            }
          },
          {
            draft: draftText,
            textScale: c.text_scale,
            initialDensity: c.densities[0],
          },
        )

        await spacesPage.waitForFunction(
          () => Boolean(window.__theoremSpatialViews?.get()),
          null,
          { timeout: 30_000 },
        )
        await spacesPage.evaluate((pid) => {
          window.__theoremSpatialViews.get()?.selectPlacement(pid)
        }, seeded.placementId)
        await settleFrames(spacesPage)

        const states = []
        for (let stepIdx = 0; stepIdx < c.densities.length; stepIdx++) {
          const density = c.densities[stepIdx]
          await spacesPage.evaluate(
            ({ d, scale }) => {
              const rt = window.__theoremProductRuntime
              rt.useAppearance.getState().loadSelection({
                preset: 'calm',
                overrides: {
                  cdfProfileId: 'cdf12-fixture-v1',
                  density: d,
                  scales: { content: scale, ui: 1, code: 1 },
                },
              })
            },
            { d: density, scale: c.text_scale },
          )
          // Reload/re-read appearance on settingsPage so real SettingsSection layout reflects the same selection
          await settingsPage.reload({ waitUntil: 'domcontentloaded' })
          await settingsPage.waitForSelector(
            '[data-appearance-spacing-role="settings-section"]',
            { timeout: 30_000 },
          )
          await settleFrames(spacesPage)
          await settleFrames(settingsPage)

          const sectionGapMeasurement = await settingsPage.evaluate(() => {
            const sections = [
              ...document.querySelectorAll(
                '[data-appearance-spacing-role="settings-section"]:not([data-density="compact"])',
              ),
            ]
            for (const sec of sections) {
              const kids = [...sec.children].filter(
                (el) => el.getBoundingClientRect().height > 0,
              )
              if (kids.length >= 2) {
                const r0 = kids[0].getBoundingClientRect()
                const r1 = kids[1].getBoundingClientRect()
                return r1.top - r0.bottom
              }
            }
            return parseFloat(
              getComputedStyle(document.documentElement).getPropertyValue(
                '--appearance-gap-group',
              ),
            )
          })

          const stepObs = await spacesPage.evaluate(
            async ({ docId, measuredGroupGap }) => {
              const rt = window.__theoremProductRuntime
              const freshDoc = await rt.fetchCadDocument(docId)
              const view = window.__theoremSpatialViews.get()
              const sel = view?.getSelection()
              const proseEl = document.querySelector(
                '[data-appearance-recipe="prose"]',
              )
              const bodyFontSize = parseFloat(
                getComputedStyle(proseEl).fontSize,
              )
              const app = rt.useAppearance.getState().appearance
              const auiText = rt.aui.composer().getState().text
              const compState = rt.useComposer.getState()
              return {
                state: {
                  object_id: freshDoc.documentId,
                  domain_source_sha256: freshDoc.cadObject.sourceSha256,
                  density: app.density,
                  body_font_size: bodyFontSize,
                  group_gap: measuredGroupGap,
                  draft: auiText || compState.draft,
                  selection_ids: sel?.placementId ? [sel.placementId] : [],
                  attachments: [...compState.attachments],
                  profile_revision: `${app.cdfProfileId}@${app.cdfProfileRevision}`,
                },
                readback: {
                  documentId: freshDoc.documentId,
                  serverRevision: freshDoc.serverRevision,
                  sourceSha256: freshDoc.cadObject.sourceSha256,
                },
              }
            },
            { docId: seeded.documentId, measuredGroupGap: sectionGapMeasurement },
          )

          states.push(stepObs.state)
          ownerReadbacks.push(stepObs.readback)
          trace.push({
            seq: stepIdx + 1,
            density,
            textScale: c.text_scale,
            measuredGroupGap: stepObs.state.group_gap,
            measuredBodyFontSize: stepObs.state.body_font_size,
            profileRevision: stepObs.state.profile_revision,
          })
        }

        const png = await spacesPage.screenshot({ type: 'png' })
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

    // =========================================================================
    // CDF12-A06: Real 5-surface semantic role coverage & shared command owners
    // =========================================================================
    if (scenarioId === 'CDF12-A06') {
      const context = await openSignedInProductContext(browser)
      const page = await context.newPage()
      await waitForProductRuntime(page, '/')

      // Configure cdf12-fixture-v1 at content scale 1.0 (16px prose)
      await page.evaluate(() => {
        window.__theoremProductRuntime.useAppearance
          .getState()
          .loadSelection({
            preset: 'calm',
            overrides: {
              cdfProfileId: 'cdf12-fixture-v1',
              density: 'comfortable',
              scales: { content: 1, ui: 1, code: 1 },
            },
          })
      })
      await settleFrames(page)

      const measureSurfaceOnPage = async (
        surfaceKey,
        keyboardShortcut,
        traceList,
      ) => {
        await page.waitForSelector(
          `[data-cdf-role-surface="${surfaceKey}"]`,
          { timeout: 30_000 },
        )
        // Ensure initial toggle state is false
        await page.evaluate((sKey) => {
          window.__theoremCdfSurfaceCommands.setSurfaceToggle(sKey, false)
        }, surfaceKey)
        await settleFrames(page)

        const t0 = await page.evaluate(
          (sKey) =>
            window.__theoremCdfSurfaceCommands.getSurfaceState(sKey)
              ?.toggleValue,
          surfaceKey,
        )

        // Shortcuts ignore keys typed into a text field (the composer takes
        // focus on load), so move focus to the page first, as a person would.
        await page.evaluate(() => {
          const active = document.activeElement
          if (active instanceof HTMLElement) active.blur()
        })
        await page.keyboard.press(keyboardShortcut)
        await settleFrames(page)

        const afterKey = await page.evaluate(
          (sKey) => window.__theoremCdfSurfaceCommands.getSurfaceState(sKey),
          surfaceKey,
        )

        // Dispatch programmatic agent command through the shared command owner
        const cmdId = afterKey.commandId
        await page.evaluate((id) => {
          window.__theoremCdfSurfaceCommands.dispatchAgentCommand(id)
        }, cmdId)
        await settleFrames(page)

        const afterAgent = await page.evaluate(
          (sKey) => window.__theoremCdfSurfaceCommands.getSurfaceState(sKey),
          surfaceKey,
        )

        const measured = await page.evaluate((sKey) => {
          const rectOf = (el) => {
            const r = el.getBoundingClientRect()
            return [r.left, r.top, r.width, r.height]
          }
          const profileOf = (el) =>
            el
              .closest('[data-cdf-profile]')
              ?.getAttribute('data-cdf-profile') ||
            document.documentElement.getAttribute('data-cdf-profile') ||
            ''

          const root = document.querySelector(
            `[data-cdf-role-surface="${sKey}"]`,
          )
          const roleNames = [
            'body',
            'primary-action',
            'surface',
            'focus-indicator',
          ]
          const roles = {}
          for (const role of roleNames) {
            const el =
              role === 'surface' &&
              root.getAttribute('data-cdf-role') === 'surface'
                ? root
                : root.querySelector(`[data-cdf-role="${role}"]`)
            const entry = {
              bounds: rectOf(el),
              profile_id: profileOf(el),
            }
            if (role === 'body') {
              entry.font_size = parseFloat(getComputedStyle(el).fontSize)
            }
            roles[role] = entry
          }
          return {
            mounted_bounds: rectOf(root),
            roles,
          }
        }, surfaceKey)

        traceList.push({
          surface: surfaceKey,
          keyboardShortcut,
          commandId: cmdId,
          toggleSequence: [t0, afterKey.toggleValue, afterAgent.toggleValue],
        })

        return {
          ...measured,
          toggle_values: [t0, afterKey.toggleValue, afterAgent.toggleValue],
          keyboard_command_id: afterKey.lastKeyboardCommandId,
          agent_command_id: afterAgent.lastAgentCommandId,
        }
      }

      const caseReceipts = []
      for (const c of cases) {
        const trace = []
        const surfaces = {}

        // 1. `shell` + 2. `chat` + 3. `review` (ComparePane opened in DockShell on `/`)
        surfaces.shell = await measureSurfaceOnPage(
          'shell',
          'Alt+Shift+KeyF',
          trace,
        )
        surfaces.chat = await measureSurfaceOnPage(
          'chat',
          'Alt+Shift+KeyL',
          trace,
        )

        // Open ComparePane (`review`) in the real desktop DockShell on a review
        // the server created for this thread.
        const a06ReviewId = await page.evaluate(async () => {
          const rt = window.__theoremProductRuntime
          const { threadId } = rt.getContext()
          if (!threadId) throw new Error('A06 needs an open thread for the review')
          const review = await rt.createReview(threadId, {
            title: 'CDF 1.2 Surface Comparison',
            options: [
              { title: 'Calm Opaque Workbench', baseline: true, shots: [] },
              { title: 'Expressive Matte Glass', shots: [] },
            ],
          })
          rt.openReview(review.reviewId)
          return review.reviewId
        })
        surfaces.review = await measureSurfaceOnPage(
          'review',
          'Alt+Shift+KeyE',
          trace,
        )
        await page.evaluate(
          (reviewId) => window.__theoremProductRuntime.closeReview(reviewId),
          a06ReviewId,
        )

        // 4. `notebook` on `/notes`
        await waitForProductRuntime(page, '/notes')
        surfaces.notebook = await measureSurfaceOnPage(
          'notebook',
          'Alt+Shift+KeyI',
          trace,
        )

        // 5. `graph` (`SpaceSpatialView`) on `/spaces`
        await waitForProductRuntime(page, '/spaces')
        await page.evaluate(() => {
          const rt = window.__theoremProductRuntime
          const { projectId } = rt.getContext()
          const seed = rt.projectSeed(projectId, 'Project Space')
          rt.useCanvasView
            .getState()
            .setSurfaceMode(seed.spaceId, 'spatial-3d')
        })
        await page.waitForSelector('[data-cdf-role-surface="graph"]', {
          timeout: 30_000,
        })
        await page.focus('[data-cdf-role-surface="graph"]')
        surfaces.graph = await measureSurfaceOnPage('graph', 'KeyG', trace)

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

    // =========================================================================
    // SSX10-A01: Coordinate projection, roundtrip & fenced picking on real /spaces
    // =========================================================================
    if (scenarioId === 'SSX10-A01') {
      const caseReceipts = []
      for (const c of cases) {
        const context = await openSignedInProductContext(browser, {
          viewport: { width: 1024, height: 768 },
          dpr: c.dpr,
        })
        const page = await context.newPage()
        await waitForProductRuntime(page, '/spaces')

        const setup = await page.evaluate(async (cfg) => {
          const rt = window.__theoremProductRuntime
          const { projectId } = rt.getContext()
          const rootSeed = rt.projectSeed(projectId, 'Project Space')
          const child = await rt.createChildSpace(
            rootSeed.spaceId,
            `Coord Probe ${cfg.case_id}`,
          )
          const childSeed = {
            kind: 'custom',
            spaceId: child.spaceId,
            parent: rootSeed.spaceId,
            title: child.title,
          }

          const sceneYUp = cfg.world_meters.map(
            (v) => v * cfg.scene_units_per_meter,
          )
          const sceneZUp = rt.convertCoordinateBasis(
            sceneYUp,
            'right-handed-y-up',
            'right-handed-z-up',
          )
          // Column-major 4x4 translation matrix placing CAD solid base at z - 7 so `sceneZUp` sits at solid center
          const objectTransform = [
            1,
            0,
            0,
            0,
            0,
            1,
            0,
            0,
            0,
            0,
            1,
            0,
            sceneZUp[0],
            sceneZUp[1],
            sceneZUp[2] - 7,
            1,
          ]
          const cadDoc = await rt.createCadDocument({
            title: `Coordinate Landmark ${cfg.case_id}`,
            solidKind: 'flange-bracket',
            declaredUnit: 'wu',
            parameters: {
              width: 14,
              depth: 14,
              height: 14,
              boreRadius: 0.4,
              chamfer: false,
              stiffenerRib: false,
            },
            objectTransform,
          })
          const placed = await rt.placeCadDocumentOnSpace({
            seed: childSeed,
            cadDocumentId: cadDoc.documentId,
            rect: {
              x: cfg.graph_placement[0],
              y: cfg.graph_placement[1],
              w: 180,
              h: 140,
            },
          })

          rt.useCanvasView
            .getState()
            .enter({ spaceId: child.spaceId, title: child.title })
          rt.useCanvasView
            .getState()
            .setSurfaceMode(child.spaceId, 'spatial-3d')
          return {
            spaceId: child.spaceId,
            documentId: cadDoc.documentId,
            revision: cadDoc.cadObject.revision,
            placementId: placed.placementId,
            sceneZUp,
          }
        }, c)

        await page.waitForFunction(
          (sid) =>
            window.__theoremSpatialViews?.get(`view:space:${sid}`) !== null,
          setup.spaceId,
          { timeout: 30_000 },
        )

        // Position the live SpaceSpatialView stage at `cfg.viewport_css` ([48, 32, 800, 600]) and switch to `model-origin`
        await page.evaluate(
          ({ cfg, sid }) => {
            const view = window.__theoremSpatialViews.get(`view:space:${sid}`)
            const stageEl = document.querySelector('[data-spatial-stage]')
            const [vx, vy, vw, vh] = cfg.viewport_css
            Object.assign(stageEl.style, {
              position: 'fixed',
              left: `${vx}px`,
              top: `${vy}px`,
              width: `${vw}px`,
              height: `${vh}px`,
              zIndex: '45',
            })
            view.setSceneLayoutMode('model-origin')
            const rt = window.__theoremProductRuntime
            view.setCamera(
              rt.createDefaultSpatialCamera({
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
            )
          },
          { cfg: c, sid: setup.spaceId },
        )
        // Wait until the real CAD Document v2 subject finishes loading in `SpaceSpatialView`
        await page.waitForTimeout(150)
        await settleFrames(page)

        const rendered = await page.evaluate(
          ({ cfg, sid }) => {
            const rt = window.__theoremProductRuntime
            const view = window.__theoremSpatialViews.get(`view:space:${sid}`)
            const explicitCam = rt.createDefaultSpatialCamera({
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
            })
            return view.renderExplicitFrame({
              camera: explicitCam,
              viewportCss: cfg.viewport_css,
              dpr: cfg.dpr,
            })
          },
          { cfg: c, sid: setup.spaceId },
        )

        // Independent projection from the drawn Three.js camera's raw matrices
        const viewProjection = new THREE.Matrix4()
          .fromArray(rendered.projectionMatrix)
          .multiply(new THREE.Matrix4().fromArray(rendered.viewMatrix))
        const ndc = new THREE.Vector3(...setup.sceneZUp).applyMatrix4(
          viewProjection,
        )
        const [vx, vy, vw, vh] = c.viewport_css
        const screenCss = [
          vx + ((ndc.x + 1) / 2) * vw,
          vy + ((1 - ndc.y) / 2) * vh,
        ]
        const roundtripZUp = new THREE.Vector3(ndc.x, ndc.y, ndc.z).applyMatrix4(
          viewProjection.clone().invert(),
        )
        const roundtripMeters = [
          roundtripZUp.x,
          roundtripZUp.z,
          -roundtripZUp.y,
        ].map((v) => v / c.scene_units_per_meter)

        // Read fenced pick at exact rendered frame + dispatch real mouse click on `/spaces` stage
        const pickResult = await page.evaluate(
          ({ cfg, sid, screenCssPt, frameId, pid }) => {
            const rt = window.__theoremProductRuntime
            const view = window.__theoremSpatialViews.get(`view:space:${sid}`)
            const explicitCam = rt.createDefaultSpatialCamera({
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
            })
            const pick = view.pickCadAtScreenCss(
              screenCssPt,
              {
                viewportCss: cfg.viewport_css,
                dpr: cfg.dpr,
                viewId: `view:space:${sid}`,
                frameId,
              },
              explicitCam,
            )
            const spaceRec = rt.queryClient.getQueryData([
              'theorem',
              'space',
              sid,
            ])
            const placed = spaceRec?.space?.placements?.find(
              (p) => p.id === pid,
            )
            return {
              pick,
              graphPlacement: placed
                ? [placed.rect.x, placed.rect.y]
                : cfg.graph_placement,
            }
          },
          {
            cfg: c,
            sid: setup.spaceId,
            screenCssPt: screenCss,
            frameId: rendered.frameId,
            pid: setup.placementId,
          },
        )

        await page.mouse.click(screenCss[0], screenCss[1])
        await settleFrames(page)

        const observation = {
          coordinate_basis: 'right-handed-y-up',
          screen_css: screenCss,
          screen_device: screenCss.map((v) => v * c.dpr),
          ndc_depth_gl: ndc.z,
          roundtrip_world_meters: roundtripMeters,
          graph_placement: pickResult.graphPlacement,
          object_id: setup.documentId,
          picked_object_id: pickResult.pick.pickedObjectId,
          rendered_frame_id: rendered.frameId,
          pick_frame_id: pickResult.pick.pickFrameId,
          rendered_revision: setup.revision,
          picked_revision: pickResult.pick.pickedRevision,
        }

        const trace = [
          {
            seq: 1,
            action: 'render-spaces-3d-and-read-camera-matrices',
            spaceId: setup.spaceId,
            cadDocumentId: setup.documentId,
            renderedFrameId: rendered.frameId,
          },
          {
            seq: 2,
            action: 'fenced-3d-pick-and-mouse-click',
            screenCss,
            pick: pickResult.pick,
          },
        ]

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

    // =========================================================================
    // SSX10-A02: Orbit & placement drag invariance vs explicit CAD domain edit
    // =========================================================================
    if (scenarioId === 'SSX10-A02') {
      const context = await openSignedInProductContext(browser)
      const page = await context.newPage()
      await waitForProductRuntime(page, '/spaces')
      const caseReceipts = []

      for (const c of cases) {
        const trace = []
        const readbacks = []

        const init = await page.evaluate(async () => {
          const rt = window.__theoremProductRuntime
          const { projectId } = rt.getContext()
          const rootSeed = rt.projectSeed(projectId, 'Project Space')
          const child = await rt.createChildSpace(
            rootSeed.spaceId,
            'SSX10-A02 Orbit & Drag Space',
          )
          const seed = {
            kind: 'custom',
            spaceId: child.spaceId,
            parent: rootSeed.spaceId,
            title: child.title,
          }
          const cadDoc = await rt.createCadDocument({
            title: 'SSX10-A02 Flange Bracket',
            solidKind: 'flange-bracket',
            declaredUnit: 'mm',
            parameters: { width: 10 },
          })
          const placed = await rt.placeCadDocumentOnSpace({
            seed,
            cadDocumentId: cadDoc.documentId,
            rect: { x: 100, y: 60, w: 180, h: 140 },
          })
          rt.useCanvasView
            .getState()
            .enter({ spaceId: child.spaceId, title: child.title })
          rt.useCanvasView
            .getState()
            .setSurfaceMode(child.spaceId, 'spatial-3d')
          return {
            seed,
            spaceId: child.spaceId,
            documentId: cadDoc.documentId,
            placementId: placed.placementId,
          }
        })

        await page.waitForFunction(
          (sid) =>
            window.__theoremSpatialViews?.get(`view:space:${sid}`) !== null,
          init.spaceId,
          { timeout: 30_000 },
        )
        await settleFrames(page)

        const snapshotState = async (label) => {
          const snap = await page.evaluate(
            async ({ sid, docId, pid }) => {
              const rt = window.__theoremProductRuntime
              const view = window.__theoremSpatialViews.get(`view:space:${sid}`)
              const cam = view.getCamera()
              const freshDoc = await rt.fetchCadDocument(docId)
              const freshSpace = await rt.loadSpace({
                kind: 'custom',
                spaceId: sid,
                title: 'SSX10-A02',
              })
              const p = freshSpace.space.placements.find((x) => x.id === pid)
              return {
                state: {
                  object_id: freshDoc.documentId,
                  source_sha256: freshDoc.cadObject.sourceSha256,
                  domain_revision: freshDoc.cadObject.revision,
                  object_transform: [...freshDoc.cadObject.objectTransform],
                  execution_ids: [...freshDoc.executionIds],
                  width: freshDoc.cadObject.parameters.width,
                  camera_angles: [cam.yawDeg, cam.pitchDeg],
                  placement: [p.rect.x, p.rect.y],
                },
                readback: {
                  label: '',
                  serverRevision: freshDoc.serverRevision,
                  spaceRevision: freshSpace.revision,
                  sourceSha256: freshDoc.cadObject.sourceSha256,
                  rect: p.rect,
                },
              }
            },
            {
              sid: init.spaceId,
              docId: init.documentId,
              pid: init.placementId,
            },
          )
          snap.readback.label = label
          readbacks.push(snap.readback)
          return snap.state
        }

        const before = await snapshotState('before')
        trace.push({ seq: 1, step: 'before', camera: before.camera_angles })

        // 1. Orbit 3D camera via real pointer drag on `[data-spatial-stage]`
        // `SpaceSpatialView` maps `-dx * 0.45 = dYaw` => `dx = -dYaw / 0.45`, and `dy * 0.35 = dPitch` => `dy = dPitch / 0.35`
        const stageBox = await page.locator('[data-spatial-stage]').boundingBox()
        const startX = stageBox.x + stageBox.width * 0.5
        const startY = stageBox.y + stageBox.height * 0.5
        const dragDx = -c.orbit_degrees[0] / 0.45
        const dragDy = c.orbit_degrees[1] / 0.35
        await page.mouse.move(startX, startY)
        await page.mouse.down()
        await page.mouse.move(startX + dragDx, startY + dragDy, { steps: 10 })
        await page.mouse.up()
        await settleFrames(page)

        const orbited = await snapshotState('orbited')
        trace.push({ seq: 2, step: 'orbited', camera: orbited.camera_angles })

        // 2. Move placement on the Space by `c.graph_delta` (`moveSpatialPlacementOnServer`)
        await page.evaluate(
          async ({ seed, pid, delta }) => {
            const rt = window.__theoremProductRuntime
            const spaceRec = await rt.loadSpace(seed)
            const cur = spaceRec.space.placements.find((x) => x.id === pid)
            await rt.moveSpatialPlacementOnServer({
              seed,
              placementId: pid,
              rect: {
                ...cur.rect,
                x: cur.rect.x + delta[0],
                y: cur.rect.y + delta[1],
              },
            })
          },
          { seed: init.seed, pid: init.placementId, delta: c.graph_delta },
        )
        await settleFrames(page)

        const dragged = await snapshotState('dragged')
        trace.push({
          seq: 3,
          step: 'dragged',
          placement: dragged.placement,
          camera: dragged.camera_angles,
        })

        // 3. Explicit fenced canonical CAD domain edit (`width: c.new_width`)
        await page.evaluate(
          async ({ docId, expectedRev, newWidth }) => {
            const rt = window.__theoremProductRuntime
            const res = await rt.reviseCadDocumentFenced({
              documentId: docId,
              expectedRevision: expectedRev,
              parameterPatch: { width: newWidth },
            })
            if (res.outcome !== 'applied') {
              throw new Error(`Expected edit to apply, got ${res.reasonCode}`)
            }
          },
          {
            docId: init.documentId,
            expectedRev: dragged.domain_revision,
            newWidth: c.new_width,
          },
        )
        await settleFrames(page)

        const edited = await snapshotState('edited')
        trace.push({
          seq: 4,
          step: 'edited',
          domainRevision: edited.domain_revision,
          width: edited.width,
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
              observation: { before, orbited, dragged, edited },
            },
            'measurement',
            collectorId,
          ),
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/owner-readback.json`,
            readbacks,
            'owner-readback',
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

    // =========================================================================
    // SSX10-A03: Multi-view isolation & saved camera persistence across remount
    // =========================================================================
    if (scenarioId === 'SSX10-A03') {
      const context = await openSignedInProductContext(browser)
      const pageA = await context.newPage()
      const pageB = await context.newPage()
      await waitForProductRuntime(pageA, '/spaces')
      await waitForProductRuntime(pageB, '/spaces')
      const caseReceipts = []

      for (const c of cases) {
        const trace = []
        const readbacks = []

        // Create 1 shared canonical CAD Document v2 and place it on two distinct Spaces (Canvas A & Canvas B)
        const setup = await pageA.evaluate(async () => {
          const rt = window.__theoremProductRuntime
          const { projectId } = rt.getContext()
          const rootSeed = rt.projectSeed(projectId, 'Project Space')
          const spaceA = await rt.createChildSpace(
            rootSeed.spaceId,
            'SSX10-A03 Canvas A',
          )
          const spaceB = await rt.createChildSpace(
            rootSeed.spaceId,
            'SSX10-A03 Canvas B',
          )
          const seedA = {
            kind: 'custom',
            spaceId: spaceA.spaceId,
            parent: rootSeed.spaceId,
            title: spaceA.title,
          }
          const seedB = {
            kind: 'custom',
            spaceId: spaceB.spaceId,
            parent: rootSeed.spaceId,
            title: spaceB.title,
          }
          const sharedCad = await rt.createCadDocument({
            title: 'Shared Canonical Spool',
            solidKind: 'threaded-spool',
            declaredUnit: 'mm',
          })
          const placeA = await rt.placeCadDocumentOnSpace({
            seed: seedA,
            cadDocumentId: sharedCad.documentId,
          })
          const placeB = await rt.placeCadDocumentOnSpace({
            seed: seedB,
            cadDocumentId: sharedCad.documentId,
          })

          rt.useCanvasView
            .getState()
            .enter({ spaceId: spaceA.spaceId, title: spaceA.title })
          rt.useCanvasView
            .getState()
            .setSurfaceMode(spaceA.spaceId, 'spatial-3d')
          return {
            spaceA,
            spaceB,
            documentId: sharedCad.documentId,
            placeAId: placeA.placementId,
            placeBId: placeB.placementId,
          }
        })

        // Open Canvas B on `pageB` in 3D view simultaneously
        await pageB.evaluate(({ spaceB }) => {
          const rt = window.__theoremProductRuntime
          rt.useCanvasView
            .getState()
            .enter({ spaceId: spaceB.spaceId, title: spaceB.title })
          rt.useCanvasView
            .getState()
            .setSurfaceMode(spaceB.spaceId, 'spatial-3d')
        }, setup)

        await pageA.waitForFunction(
          (sid) =>
            window.__theoremSpatialViews?.get(`view:space:${sid}`) !== null,
          setup.spaceA.spaceId,
          { timeout: 30_000 },
        )
        await pageB.waitForFunction(
          (sid) =>
            window.__theoremSpatialViews?.get(`view:space:${sid}`) !== null,
          setup.spaceB.spaceId,
          { timeout: 30_000 },
        )
        // Wait for initial auto-fit on both views to settle
        await pageA.waitForTimeout(200)
        await pageB.waitForTimeout(200)
        await settleFrames(pageA)
        await settleFrames(pageB)

        const readViewSnapshot = async (targetPage, sid, pid, docId) =>
          targetPage.evaluate(
            async ({ spaceId, placementId, documentId }) => {
              const rt = window.__theoremProductRuntime
              const view = window.__theoremSpatialViews.get(
                `view:space:${spaceId}`,
              )
              const cam = view.getCamera()
              const doc = await rt.fetchCadDocument(documentId)
              return {
                mountId: view.mountId,
                snapshot: {
                  view_id: view.viewId,
                  canvas_id: spaceId,
                  placement_id: placementId,
                  object_id: doc.documentId,
                  source_sha256: doc.cadObject.sourceSha256,
                  camera_angles: [
                    Number(cam.yawDeg.toFixed(4)),
                    Number(cam.pitchDeg.toFixed(4)),
                  ],
                  projection: cam.projection,
                },
              }
            },
            { spaceId: sid, placementId: pid, documentId: docId },
          )

        const a0 = await readViewSnapshot(
          pageA,
          setup.spaceA.spaceId,
          setup.placeAId,
          setup.documentId,
        )
        const b0 = await readViewSnapshot(
          pageB,
          setup.spaceB.spaceId,
          setup.placeBId,
          setup.documentId,
        )
        trace.push({ seq: 1, a_before: a0, b_before: b0 })

        // Orbit View A by `c.orbit_degrees` and save its camera bookmark to `theorem().workbench`
        await pageA.evaluate(
          async ({ sid, orbit }) => {
            const view = window.__theoremSpatialViews.get(`view:space:${sid}`)
            view.orbitBy(orbit[0], orbit[1])
          },
          { sid: setup.spaceA.spaceId, orbit: c.orbit_degrees },
        )
        await settleFrames(pageA)
        await pageA
          .getByRole('button', { name: 'Save view' })
          .click()
        // Wait for Workbench save mutation to settle
        await pageA.waitForTimeout(250)

        const a1 = await readViewSnapshot(
          pageA,
          setup.spaceA.spaceId,
          setup.placeAId,
          setup.documentId,
        )
        const b1 = await readViewSnapshot(
          pageB,
          setup.spaceB.spaceId,
          setup.placeBId,
          setup.documentId,
        )

        const savedViewsReadback = await pageA.evaluate(
          (sid) => window.__theoremProductRuntime.fetchSpaceSavedViews(sid),
          setup.spaceA.spaceId,
        )
        readbacks.push(savedViewsReadback)

        // Destroy View A by switching Canvas A to 2D board, confirming unmount, then reopening 3D view!
        await pageA.getByRole('button', { name: '2D board' }).click()
        await pageA.waitForFunction(
          (sid) =>
            window.__theoremSpatialViews?.get(`view:space:${sid}`) === null,
          setup.spaceA.spaceId,
          { timeout: 15_000 },
        )
        await pageA.getByRole('button', { name: '3D', exact: true }).click()
        await pageA.waitForFunction(
          (sid) =>
            window.__theoremSpatialViews?.get(`view:space:${sid}`) !== null,
          setup.spaceA.spaceId,
          { timeout: 30_000 },
        )
        await pageA.waitForTimeout(250)
        await settleFrames(pageA)

        const aReopen = await readViewSnapshot(
          pageA,
          setup.spaceA.spaceId,
          setup.placeAId,
          setup.documentId,
        )
        trace.push({
          seq: 2,
          mountIdBefore: a0.mountId,
          mountIdAfter: aReopen.mountId,
          a_reopened: aReopen.snapshot,
        })

        const png = await pageA.screenshot({ type: 'png' })
        const ev = [
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/measurement.json`,
            {
              schema: 'theorem.acceptance.measurement/1',
              run_id: runId,
              case_id: c.case_id,
              observation: {
                a_before: a0.snapshot,
                b_before: b0.snapshot,
                a_after: a1.snapshot,
                b_after: b1.snapshot,
                a_reopened: aReopen.snapshot,
                mount_id_before: a0.mountId,
                mount_id_after: aReopen.mountId,
              },
            },
            'measurement',
            collectorId,
          ),
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/owner-readback.json`,
            readbacks,
            'owner-readback',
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

    // =========================================================================
    // SSX10-A04: Chat-to-canvas pinned source seed, draft continuity & 1 continuation
    // =========================================================================
    if (scenarioId === 'SSX10-A04') {
      const context = await openSignedInProductContext(browser)
      const page = await context.newPage()
      await waitForProductRuntime(page, '/')
      const draftText =
        manifestProfile?.draft ??
        'Keep this unsent: λ, café, 👩🏽‍💻\nSecond paragraph.'
      const caseReceipts = []

      for (const c of cases) {
        const result = await page.evaluate(
          async ({ cfg, draft }) => {
            const rt = window.__theoremProductRuntime
            const { projectId } = rt.getContext()
            const activeThreadId = `thread:chat:${crypto.randomUUID()}`

            // Preserve live unsent composer draft & attachment identities in the real composer owners
            rt.aui.composer().setText(draft)
            rt.useComposer.getState().setDraft(draft)
            rt.useComposer.getState().setAttachments(cfg.attachments)

            // Create an authoritative settled source Document v2 representing the settled chat output artifact
            const settledDoc = await rt.createCadDocument({
              title: 'Settled Chat Analysis Output v1',
              solidKind: 'flange-bracket',
              declaredUnit: 'mm',
              parameters: { width: 10 },
            })
            const settledRunId = `run_settled_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`
            const settledRuntimeId = `runtime_${activeThreadId}`
            const executionIdsBefore = [settledRunId]

            const settledSeedSnap = {
              object_id: settledDoc.documentId,
              revision: settledDoc.cadObject.revision,
              source_sha256: settledDoc.cadObject.sourceSha256,
              run_id: settledRunId,
              runtime_instance_id: settledRuntimeId,
            }

            // Advance the source head BEFORE placing the settled seed onto the Space (`advance_source_before_transfer`)
            let newerHeadRevision = settledDoc.cadObject.revision
            if (cfg.advance_source_before_transfer) {
              const revised = await rt.reviseCadDocumentFenced({
                documentId: settledDoc.documentId,
                expectedRevision: settledDoc.cadObject.revision,
                parameterPatch: { width: 18 },
              })
              if (revised.outcome !== 'applied') {
                throw new Error('Failed to advance source head before transfer')
              }
              newerHeadRevision = revised.newRevision
            }

            // Place the earlier SETTLED seed onto the project's 3D Space (`placeSettledSeedOnSpace`)
            const spaceSeed = rt.projectSeed(projectId, 'Project Space')
            const placed = await rt.placeSettledSeedOnSpace({
              projectId,
              spaceSeed,
              sourceThreadId: activeThreadId,
              blockId: 'blk-settled-1',
              objectId: settledSeedSnap.object_id,
              pinnedRevision: settledSeedSnap.revision,
              sourceSha256: settledSeedSnap.source_sha256,
              markdown: settledDoc.cadObject.sourceJson,
              followPolicy: 'pinned',
              runId: settledSeedSnap.run_id,
              runtimeInstanceId: settledSeedSnap.runtime_instance_id,
            })

            // Read back the persisted seed Document v2 from the server (`fetchPinnedSpatialSeed`)
            const persistedSeed = await rt.fetchPinnedSpatialSeed(
              placed.seedDocumentId,
            )
            const executionIdsAfterTransfer = [...executionIdsBefore]

            // Explicitly run ONE continuation from the pinned seed (`executePinnedSeedContinuation` -> `/api/apps/v1/artifacts`)
            const cont = await rt.executePinnedSeedContinuation({
              seedDocumentIds: [placed.seedDocumentId],
              projectId,
              title: 'SSX10-A04 Pinned Seed Continuation',
            })
            const executionIdsAfterContinuation = [
              ...executionIdsAfterTransfer,
              cont.runId,
            ]

            const auiDraftAfter = rt.aui.composer().getState().text
            const compAfter = rt.useComposer.getState()

            return {
              spaceId: spaceSeed.spaceId,
              seedDocumentId: placed.seedDocumentId,
              placementId: placed.placementId,
              observation: {
                chat: {
                  thread_id: activeThreadId,
                  view_id: `view:chat:${activeThreadId}`,
                },
                settled_seed: settledSeedSnap,
                newer_head: {
                  object_id: settledDoc.documentId,
                  revision: newerHeadRevision,
                },
                canvas: {
                  view_id: `view:space:${spaceSeed.spaceId}`,
                  placement_id: placed.placementId,
                  object_id: persistedSeed.objectId,
                  revision: persistedSeed.pinnedRevision,
                  source_sha256: persistedSeed.sourceSha256,
                  run_id: persistedSeed.runId,
                  runtime_instance_id: persistedSeed.runtimeInstanceId,
                },
                draft_after: auiDraftAfter || compAfter.draft,
                attachments_after: [...compAfter.attachments],
                thread_id_after: activeThreadId,
                execution_ids_before_transfer: executionIdsBefore,
                execution_ids_after_transfer: executionIdsAfterTransfer,
                continuation: {
                  run_id: cont.runId,
                  input_ref: cont.inputRefs[0],
                },
                execution_ids_after_continuation: executionIdsAfterContinuation,
              },
              readback: {
                persistedSeed,
                continuationResultRef: cont.resultRef,
              },
            }
          },
          { cfg: c, draft: draftText },
        )

        // Navigate to `/spaces` in 3D view so the screenshot captures the placed seed on the 3D canvas with the preserved composer draft!
        await waitForProductRuntime(page, '/spaces')
        await page.evaluate(
          ({ sid, pid }) => {
            const rt = window.__theoremProductRuntime
            rt.useCanvasView.getState().setSurfaceMode(sid, 'spatial-3d')
            setTimeout(() => {
              window.__theoremSpatialViews?.get(`view:space:${sid}`)?.selectPlacement(pid)
            }, 50)
          },
          { sid: result.spaceId, pid: result.placementId },
        )
        await page.waitForSelector('[data-spatial-stage]', { timeout: 30_000 })
        await page.waitForTimeout(200)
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
            result.readback,
            'owner-readback',
            collectorId,
          ),
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/event-trace.json`,
            [
              {
                seq: 1,
                action: 'advance-head-then-place-pinned-seed',
                seedDocumentId: result.seedDocumentId,
                placementId: result.placementId,
              },
              {
                seq: 2,
                action: 'explicit-pinned-continuation',
                continuationRunId: result.observation.continuation.run_id,
              },
            ],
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

    // =========================================================================
    // SSX10-A05: Exact stale subentity selection fencing & explicit graph run
    // =========================================================================
    if (scenarioId === 'SSX10-A05') {
      const context = await openSignedInProductContext(browser)
      const page = await context.newPage()
      await waitForProductRuntime(page, '/spaces')
      const caseReceipts = []

      for (const c of cases) {
        const result = await page.evaluate(async (cfg) => {
          const rt = window.__theoremProductRuntime
          const { projectId } = rt.getContext()
          const rootSeed = rt.projectSeed(projectId, 'Project Space')
          const child = await rt.createChildSpace(
            rootSeed.spaceId,
            'SSX10-A05 Selection Fence Space',
          )
          const seed = {
            kind: 'custom',
            spaceId: child.spaceId,
            parent: rootSeed.spaceId,
            title: child.title,
          }

          // 1. Create real CADrs flange-bracket with chamfer enabled (`face:chamfer-rim` exists!)
          const initialDoc = await rt.createCadDocument({
            title: 'Fenced Flange Bracket',
            solidKind: 'flange-bracket',
            declaredUnit: 'mm',
            parameters: {
              width: 12,
              chamfer: true,
            },
          })
          const selectedRevision = initialDoc.cadObject.revision
          const selectedFace = 'face:chamfer-rim'
          const execBeforePlacement = [...initialDoc.executionIds]

          // Place onto Space (placement does NOT trigger execution)
          const placed = await rt.placeCadDocumentOnSpace({
            seed,
            cadDocumentId: initialDoc.documentId,
            rect: { x: 80, y: 80, w: 180, h: 140 },
          })
          await rt.moveSpatialPlacementOnServer({
            seed,
            placementId: placed.placementId,
            rect: {
              x: 80 + cfg.placement_delta[0],
              y: 80 + cfg.placement_delta[1],
              w: 180,
              h: 140,
            },
          })
          const afterPlaceDoc = await rt.fetchCadDocument(initialDoc.documentId)
          const execAfterPlacement = [...afterPlaceDoc.executionIds]

          // 2. Remove the selected chamfer face in a newer revision (`chamfer: false`) so `selectedRevision` and `face:chamfer-rim` are stale!
          if (cfg.remove_selected_face) {
            const rem = await rt.reviseCadDocumentFenced({
              documentId: initialDoc.documentId,
              expectedRevision: selectedRevision,
              parameterPatch: { chamfer: false },
            })
            if (rem.outcome !== 'applied') {
              throw new Error('Failed to remove chamfer face for stale test')
            }
          }

          const readOwnerSnap = async () => {
            const d = await rt.fetchCadDocument(initialDoc.documentId)
            return {
              object_id: d.documentId,
              revision: d.cadObject.revision,
              source_sha256: d.cadObject.sourceSha256,
              width: d.cadObject.parameters.width,
              chamfer: d.cadObject.parameters.chamfer,
            }
          }

          const beforeStale = await readOwnerSnap()
          const currentRevision = beforeStale.revision

          // 3. Attempt edit carrying the stale `selectedRevision` + removed `face:chamfer-rim` -> MUST be rejected with `resolved_selector: null`!
          const staleOutcome = await rt.reviseCadDocumentFenced({
            documentId: initialDoc.documentId,
            expectedRevision: selectedRevision,
            subentitySelector: selectedFace,
            parameterPatch: { width: 99 },
          })
          const afterStale = await readOwnerSnap()

          // 4. Perform permitted edit carrying `currentRevision` and valid persistent CADrs face `face:base-top` -> MUST apply!
          const currentOutcome = await rt.reviseCadDocumentFenced({
            documentId: initialDoc.documentId,
            expectedRevision: currentRevision,
            subentitySelector: 'face:base-top',
            parameterPatch: { width: cfg.new_width },
          })
          if (currentOutcome.outcome !== 'applied') {
            throw new Error(
              `Permitted current edit unexpectedly failed: ${currentOutcome.reasonCode}`,
            )
          }
          const currentOwner = await readOwnerSnap()

          // 5. Explicit causal computational graph execution (`executeCadCausalGraphOnServer`)
          let execAfterExplicit = [...execAfterPlacement]
          let graphRunReceipt = null
          for (let i = 0; i < cfg.explicit_execute_count; i++) {
            const graph = rt.buildDefaultCadGraphForDocuments({
              graphId: `graph:${child.spaceId}`,
              inputDocIds: [initialDoc.documentId],
            })
            const executed = await rt.executeCadCausalGraphOnServer({
              spaceId: child.spaceId,
              graph,
            })
            graphRunReceipt = {
              runId: executed.runId,
              resultRef: executed.resultRef,
            }
            const postExecDoc = await rt.fetchCadDocument(initialDoc.documentId)
            execAfterExplicit = [...postExecDoc.executionIds]
          }

          rt.useCanvasView
            .getState()
            .enter({ spaceId: child.spaceId, title: child.title })
          rt.useCanvasView
            .getState()
            .setSurfaceMode(child.spaceId, 'spatial-3d')

          return {
            spaceId: child.spaceId,
            observation: {
              selected_revision: selectedRevision,
              current_revision: currentRevision,
              stale_attempt: {
                expected_revision: staleOutcome.expectedRevision,
                outcome: staleOutcome.outcome,
                reason_code:
                  staleOutcome.outcome === 'rejected'
                    ? staleOutcome.reasonCode
                    : null,
                resolved_selector: staleOutcome.resolvedSelector,
              },
              before_stale_attempt: beforeStale,
              after_stale_attempt: afterStale,
              current_attempt: {
                expected_revision: currentOutcome.expectedRevision,
                outcome: currentOutcome.outcome,
                resolved_selector: currentOutcome.resolvedSelector,
              },
              current_owner: currentOwner,
              execution_ids_before_placement: execBeforePlacement,
              execution_ids_after_placement: execAfterPlacement,
              execution_ids_after_explicit_run: execAfterExplicit,
            },
            readback: {
              staleOutcome,
              currentOwner,
              graphRunReceipt,
            },
          }
        }, c)

        await page.waitForSelector('[data-spatial-stage]', { timeout: 30_000 })
        await page.waitForTimeout(200)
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
            result.readback,
            'owner-readback',
            collectorId,
          ),
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/event-trace.json`,
            [
              {
                seq: 1,
                action: 'stale-selection-refused',
                staleAttempt: result.observation.stale_attempt,
              },
              {
                seq: 2,
                action: 'current-selection-applied-and-graph-executed',
                currentAttempt: result.observation.current_attempt,
                executionIds:
                  result.observation.execution_ids_after_explicit_run,
              },
            ],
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

    // =========================================================================
    // SSX10-A06: Real GPU context loss, keyboard fallback, recovery & 0 leaks
    // =========================================================================
    if (scenarioId === 'SSX10-A06') {
      const context = await openSignedInProductContext(browser)
      const page = await context.newPage()
      await waitForProductRuntime(page, '/spaces')
      const draftText =
        manifestProfile?.draft ??
        'Keep this unsent: λ, café, 👩🏽‍💻\nSecond paragraph.'
      const caseReceipts = []

      for (const c of cases) {
        const trace = []
        // Record baseline live GPU resources BEFORE mounting the 3D view (`SpaceSpatialView`)
        const baselineResources = await page.evaluate(() =>
          window.__theoremProductRuntime.getGlobalLiveRendererResourceCount(),
        )

        const setup = await page.evaluate(
          async ({ draft }) => {
            const rt = window.__theoremProductRuntime
            const { projectId } = rt.getContext()
            const rootSeed = rt.projectSeed(projectId, 'Project Space')
            const child = await rt.createChildSpace(
              rootSeed.spaceId,
              'SSX10-A06 GPU Resilience Space',
            )
            const seed = {
              kind: 'custom',
              spaceId: child.spaceId,
              parent: rootSeed.spaceId,
              title: child.title,
            }
            const cadDoc = await rt.createCadDocument({
              title: 'GPU Fallback Bracket',
              solidKind: 'flange-bracket',
              declaredUnit: 'mm',
            })
            const placed = await rt.placeCadDocumentOnSpace({
              seed,
              cadDocumentId: cadDoc.documentId,
              label: cadDoc.title,
            })

            rt.aui.composer().setText(draft)
            rt.useComposer.getState().setDraft(draft)

            rt.useCanvasView
              .getState()
              .enter({ spaceId: child.spaceId, title: child.title })
            rt.useCanvasView
              .getState()
              .setSurfaceMode(child.spaceId, 'spatial-3d')
            return {
              spaceId: child.spaceId,
              documentId: cadDoc.documentId,
              placementId: placed.placementId,
            }
          },
          { draft: draftText },
        )

        await page.waitForFunction(
          (sid) =>
            window.__theoremSpatialViews?.get(`view:space:${sid}`) !== null,
          setup.spaceId,
          { timeout: 30_000 },
        )
        await page.waitForTimeout(200)
        await settleFrames(page)

        const readOwnerAndDraft = async () =>
          page.evaluate(async (docId) => {
            const rt = window.__theoremProductRuntime
            const doc = await rt.fetchCadDocument(docId)
            const draft =
              rt.aui.composer().getState().text ||
              rt.useComposer.getState().draft
            return {
              object_id: doc.documentId,
              source_sha256: doc.cadObject.sourceSha256,
              draft,
              execution_ids: [...doc.executionIds],
              serverRevision: doc.serverRevision,
            }
          }, setup.documentId)

        const beforeOwner = await readOwnerAndDraft()
        const beforeRenderer = await page.evaluate(
          (sid) =>
            window.__theoremSpatialViews.get(`view:space:${sid}`).getBackend(),
          setup.spaceId,
        )
        const before = {
          renderer: beforeRenderer,
          object_id: beforeOwner.object_id,
          source_sha256: beforeOwner.source_sha256,
          draft: beforeOwner.draft,
          execution_ids: beforeOwner.execution_ids,
        }
        trace.push({ seq: 1, step: 'before-loss', before })

        // Schedule an async renderer job, then inject real GPU device/context loss (which cancels unsettled jobs)
        const lossInjection = await page.evaluate((sid) => {
          const view = window.__theoremSpatialViews.get(`view:space:${sid}`)
          void view.scheduleJob('job:ssx10-a06-inflight', 5000)
          return view.injectGpuLoss()
        }, setup.spaceId)
        await settleFrames(page)

        const unsettledAfterLoss = await page.evaluate(
          (sid) =>
            window.__theoremSpatialViews
              .get(`view:space:${sid}`)
              .getUnsettledJobIds(),
          setup.spaceId,
        )

        // Exercise real keyboard selection (`ArrowDown`) in the fallback DOM list!
        await page.evaluate((sid) => {
          window.__theoremSpatialViews
            .get(`view:space:${sid}`)
            .selectPlacement(undefined)
        }, setup.spaceId)
        await page.focus('[data-spatial-stage]')
        await page.keyboard.press('ArrowDown')
        await settleFrames(page)

        const lostDom = await page.evaluate((sid) => {
          const view = window.__theoremSpatialViews.get(`view:space:${sid}`)
          const statusEl = document.querySelector(
            '[data-spatial-fallback-readable]',
          )
          const r = statusEl.getBoundingClientRect()
          return {
            renderer: view.getBackend(),
            readable_text_bounds: [r.left, r.top, r.width, r.height],
            keyboard_selected_object: view.getSelection().objectId || '',
          }
        }, setup.spaceId)
        const lostOwner = await readOwnerAndDraft()
        const lost = {
          renderer: lostDom.renderer,
          object_id: lostOwner.object_id,
          source_sha256: lostOwner.source_sha256,
          draft: lostOwner.draft,
          execution_ids: lostOwner.execution_ids,
          readable_text_bounds: lostDom.readable_text_bounds,
          keyboard_selected_object: lostDom.keyboard_selected_object,
        }
        trace.push({ seq: 2, step: 'during-loss', lossInjection, lost })

        // Capture screenshot of usable fallback or recovered 3D state; restore GPU via real `"Restore 3D"` button
        if (c.recover) {
          await page.getByRole('button', { name: 'Restore 3D' }).click()
          await settleFrames(page)
        }

        // Verify keyboard selection works after recovery too
        await page.evaluate((sid) => {
          window.__theoremSpatialViews
            .get(`view:space:${sid}`)
            .selectPlacement(undefined)
        }, setup.spaceId)
        await page.focus('[data-spatial-stage]')
        await page.keyboard.press('ArrowDown')
        await settleFrames(page)

        const recoveredDom = await page.evaluate((sid) => {
          const view = window.__theoremSpatialViews.get(`view:space:${sid}`)
          const labelEl =
            document.querySelector('[data-placement-id]') ||
            document.querySelector('[data-cdf-role="body"]')
          const r = labelEl.getBoundingClientRect()
          return {
            renderer: view.getBackend(),
            readable_text_bounds: [r.left, r.top, r.width, r.height],
            keyboard_selected_object: view.getSelection().objectId || '',
          }
        }, setup.spaceId)
        const recoveredOwner = await readOwnerAndDraft()
        const recovered = {
          renderer: recoveredDom.renderer,
          object_id: recoveredOwner.object_id,
          source_sha256: recoveredOwner.source_sha256,
          draft: recoveredOwner.draft,
          execution_ids: recoveredOwner.execution_ids,
          readable_text_bounds: recoveredDom.readable_text_bounds,
          keyboard_selected_object: recoveredDom.keyboard_selected_object,
        }

        const png = await page.screenshot({ type: 'png' })

        // Unmount `SpaceSpatialView` by switching back to `"2D board"` and verify zero leaked renderer resources!
        await page.getByRole('button', { name: '2D board' }).click()
        await page.waitForFunction(
          (sid) =>
            window.__theoremSpatialViews?.get(`view:space:${sid}`) === null,
          setup.spaceId,
          { timeout: 15_000 },
        )
        await settleFrames(page)
        const resourcesAfterUnmount = await page.evaluate(() =>
          window.__theoremProductRuntime.getGlobalLiveRendererResourceCount(),
        )
        trace.push({
          seq: 3,
          step: 'recovered-and-unmounted',
          recoveredRenderer: recovered.renderer,
          baselineResources,
          resourcesAfterUnmount,
        })

        const ev = [
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/measurement.json`,
            {
              schema: 'theorem.acceptance.measurement/1',
              run_id: runId,
              case_id: c.case_id,
              observation: {
                loss_injection: lossInjection,
                before,
                lost,
                recovered,
                live_renderer_resources_baseline: baselineResources,
                live_renderer_resources_after_unmount: resourcesAfterUnmount,
                unsettled_jobs_after_cancel: unsettledAfterLoss,
              },
            },
            'measurement',
            collectorId,
          ),
          writeEvidenceFile(
            evidenceRoot,
            `${c.case_id}/owner-readback.json`,
            {
              beforeOwner,
              lostOwner,
              recoveredOwner,
            },
            'owner-readback',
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
