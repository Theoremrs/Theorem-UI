#!/usr/bin/env node
// SOURCING: Thin live product adapter implementing `theorem.acceptance.adapter/1`
// (`docs/specs/design-spatial-xanadu-2026-12-10/acceptance/PROTOCOL.md`).
// Connects `acceptance_runner.py` over stdin/stdout to the real signed-in Theorem-UI
// application backed by `rustyred-thg-server` (`Documents v2`, `Spaces`, `Workbench`,
// `artifactStore`, `Xanadu`, `Reviews`) in headless Google Chrome via `playwright-core`,
// CDP (`CSS.getPlatformFontsForNode`) and real `chrome.settingsPrivate.setDefaultZoom`.
// The SSX 1.0 probes drive parts (FeatureScript on the CADrs kernel) on the unified patch
// canvas and its three.js model layer; they live in `ssx10-parts.mjs`.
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
import { openProfilePart, runSsx10OnParts } from './ssx10-parts.mjs'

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
  // A cold dev server compiles the story on first visit.
  await page.waitForFunction(() => Boolean(window.__theoremProbeHarness), null, {
    timeout: 240_000,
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
    timeout: 240_000,
  })
  await page.waitForFunction(
    () => Boolean(window.__theoremProductRuntime),
    null,
    { timeout: 240_000 },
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
    // The canvas has no assistant prose. Measure the mounted response in
    // the same signed-in browser context, only on our disposable stack.
    async function openScriptedChat(page) {
      if (process.env.THEOREM_ACCEPTANCE_DISPOSABLE_SCRIPTED !== '1') {
        throw new Error('Profile probes require the disposable scripted stack')
      }
      await waitForProductRuntime(page, '/')
      const expectedModel = 'fixture/scripted'
      const catalog = await page.evaluate(async () =>
        (await fetch('/api/chat/v1/models')).json(),
      )
      if (catalog.defaultRef !== expectedModel || catalog.defaultError) {
        throw new Error('Expected the disposable scripted model catalog')
      }
      const picker = page.locator('[data-model-picker-trigger]').first()
      await picker.click()
      await page.getByRole('option', { name: /^scripted\b/i }).click()
      await page.waitForFunction(async (ref) => {
        const response = await fetch('/api/chat/v1/preferences')
        return response.ok && (await response.json()).defaultModel === ref
      }, expectedModel)
      if ((await picker.getAttribute('aria-label')) !== 'Model: scripted') {
        throw new Error('Unexpected model for the profile probe')
      }
      const input = page.getByRole('textbox', { name: 'Message input', exact: true })
      await input.fill('Write a sentence about a bracket.')
      await input.press('Enter')
      await page.waitForSelector('[data-appearance-recipe="prose"]:visible')
    }

    if (scenarioId === 'CDF12-A05') {
      const context = await openSignedInProductContext(browser)
      const spacesPage = await context.newPage()
      const settingsPage = await context.newPage()
      const chatPage = await context.newPage()
      await openScriptedChat(chatPage)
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

        const seeded = await openProfilePart(spacesPage, waitForProductRuntime, 'CDF12-A05 Bracket')
        await spacesPage.evaluate((draft) => {
          const rt = window.__theoremProductRuntime
          rt.aui.composer().setText(draft)
          rt.useComposer.getState().setDraft(draft)
          rt.useComposer
            .getState()
            .setAttachments(['att:cdf12-spec-pdf', 'att:cadrs-step'])
        }, draftText)
        await settleFrames(spacesPage)

        const states = []
        for (let stepIdx = 0; stepIdx < c.densities.length; stepIdx++) {
          const density = c.densities[stepIdx]
          for (const page of [spacesPage, chatPage]) {
            await page.evaluate(
              ({ density, scale }) => {
                window.__theoremProductRuntime.useAppearance.getState().loadSelection({
                  preset: 'calm',
                  overrides: {
                    cdfProfileId: 'cdf12-fixture-v1',
                    density,
                    scales: { content: scale, ui: 1, code: 1 },
                  },
                })
              },
              { density, scale: c.text_scale },
            )
            await settleFrames(page)
          }
          // Read the persisted profile in Settings, independently of the setter.
          await settingsPage.reload({ waitUntil: 'domcontentloaded' })
          await settingsPage.waitForSelector('[data-appearance-spacing-role="settings-section"]')
          await settleFrames(settingsPage)
          const fontSize = await chatPage.locator('[data-appearance-recipe="prose"]:visible').last()
            .evaluate((el) => parseFloat(getComputedStyle(el).fontSize))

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
            throw new Error('No settings section with two mounted rows')
          })

          const stepObs = await spacesPage.evaluate(
            async ({ patchId, nodeId, viewId, measuredGroupGap, bodyFontSize }) => {
              const rt = window.__theoremProductRuntime
              const owner = await rt.parts.readPart(patchId, nodeId)
              const view = rt.world.viewState(viewId)
              const app = rt.useAppearance.getState().appearance
              const auiText = rt.aui.composer().getState().text
              const compState = rt.useComposer.getState()
              return {
                state: {
                  object_id: owner.object_id,
                  domain_source_sha256: owner.source_sha256,
                  density: app.density,
                  body_font_size: bodyFontSize,
                  group_gap: measuredGroupGap,
                  draft: auiText,
                  selection_ids: view.selection,
                  attachments: [...compState.attachments],
                  profile_revision: `${app.cdfProfileId}@${app.cdfProfileRevision}`,
                },
                readback: {
                  patchId, nodeId,
                  serverRevision: owner.patch_revision,
                  sourceSha256: owner.source_sha256,
                },
              }
            },
            { ...seeded, measuredGroupGap: sectionGapMeasurement, bodyFontSize: fontSize },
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

        // Drive the real Settings preview, including a popup rendered outside its DOM subtree.
        const sectionGap = () => settingsPage
          .locator('[data-appearance-spacing-role="settings-section"]').first()
          .evaluate((section) => {
            const rows = [...section.children].filter((el) => el.getBoundingClientRect().height > 0)
            return rows[1].getBoundingClientRect().top - rows[0].getBoundingClientRect().bottom
          })
        const committedSectionGap = await sectionGap()
        await settingsPage.getByRole('button', { name: 'Start preview' }).click()
        await settingsPage.getByRole('combobox', { name: 'Density' }).click()
        await settingsPage.getByRole('option', { name: 'Compact', exact: true }).click()
        await settingsPage.getByRole('combobox', { name: 'Design profile' }).click()
        await settingsPage.getByRole('option', { name: 'Expressive', exact: false }).first().click()
        const previewSectionGap = await sectionGap()
        const profileTrigger = settingsPage.getByRole('combobox', { name: 'Design profile' })
        await profileTrigger.click()
        const popup = settingsPage.getByRole('listbox')
        const scopeWitness = await popup.evaluate((el) => {
          const portal = el.closest('[data-cdf-scope]')
          const root = document.documentElement
          const scope = document.querySelector('[data-cdf-scope]:has([aria-label="Design profile"])')
          const gap = (node) => parseFloat(getComputedStyle(node).getPropertyValue('--appearance-gap-group'))
          return {
            rootProfile: root.dataset.cdfProfile,
            rootDensity: root.dataset.density,
            rootGap: gap(root),
            portalProfile: portal?.dataset.cdfProfile,
            portalRevision: portal?.dataset.cdfProfileRevision,
            portalDensity: portal?.dataset.density,
            portalGap: portal ? gap(portal) : null,
            scopeGap: scope ? gap(scope) : null,
            outsideScope: Boolean(scope && portal && !scope.contains(portal)),
            popupWidth: el.getBoundingClientRect().width,
          }
        })
        if (!scopeWitness.outsideScope || scopeWitness.popupWidth <= 0 ||
          scopeWitness.rootProfile === scopeWitness.portalProfile ||
          scopeWitness.rootDensity !== 'comfortable' || scopeWitness.portalDensity !== 'compact' ||
          !scopeWitness.portalRevision || scopeWitness.portalGap !== scopeWitness.scopeGap ||
          scopeWitness.portalGap === scopeWitness.rootGap ||
          Math.abs(previewSectionGap - scopeWitness.portalGap) > 0.5 ||
          Math.abs(committedSectionGap - scopeWitness.rootGap) > 0.5) {
          throw new Error(`Settings preview scope mismatch: ${JSON.stringify(scopeWitness)}`)
        }
        const previewCapture = await settingsPage.screenshot({ type: 'png' })
        await settingsPage.keyboard.press('Escape')
        await settingsPage.getByRole('button', { name: 'Cancel preview' }).click()
        await settingsPage.getByRole('button', { name: 'Start preview' }).click()
        await settingsPage.getByRole('combobox', { name: 'Density' }).click()
        await settingsPage.getByRole('option', { name: 'Compact', exact: true }).click()
        await settingsPage.reload({ waitUntil: 'domcontentloaded' })
        await settingsPage.getByRole('button', { name: 'Start preview' }).waitFor()
        const restored = await settingsPage.locator('html').evaluate((el) => ({
          profile: el.dataset.cdfProfile, density: el.dataset.density,
        }))
        if (restored.profile !== scopeWitness.rootProfile || restored.density !== 'comfortable') {
          throw new Error('Reload committed speculative Settings changes')
        }
        const selectDensity = async (name) => {
          await settingsPage.getByRole('combobox', { name: 'Density' }).click()
          await settingsPage.getByRole('option', { name, exact: true }).click()
        }
        const densityIsolation = []
        for (const [committed, draft] of [
          ['Touch', 'Comfortable'], ['Comfortable', 'Touch'], ['Compact', 'Comfortable'],
        ]) {
          await selectDensity(committed)
          await settingsPage.getByRole('button', { name: 'Start preview' }).click()
          for (const name of ['Light', 'Dark', 'System']) {
            const button = settingsPage.locator('[aria-label="Theme"]').getByRole('button', { name, exact: true })
            if (!(await button.isDisabled())) throw new Error(`Theme ${name} is enabled during appearance preview`)
          }
          await selectDensity(draft)
          await profileTrigger.click()
          const observed = await popup.evaluate((el) => {
            const portal = el.closest('[data-cdf-scope]')
            const size = (node, key) => parseFloat(getComputedStyle(node).getPropertyValue(`--appearance-${key}`))
            const root = document.documentElement
            return {
              root: root.dataset.density,
              portal: portal?.dataset.density,
              rootControl: size(root, 'control-min'),
              portalControl: size(portal, 'control-min'),
              rootNavigation: size(root, 'navigation-min'),
              portalNavigation: size(portal, 'navigation-min'),
            }
          })
          const control = (density) => density === 'Touch' ? 2.75 : 2
          const navigation = (density) => density === 'Compact' ? 1.75 : control(density)
          if (observed.root !== committed.toLowerCase() || observed.portal !== draft.toLowerCase() ||
              observed.rootControl !== control(committed) || observed.portalControl !== control(draft) ||
              observed.rootNavigation !== navigation(committed) || observed.portalNavigation !== navigation(draft)) {
            throw new Error(`Scoped density leaked: ${JSON.stringify(observed)}`)
          }
          densityIsolation.push(observed)
          await settingsPage.keyboard.press('Escape')
          await settingsPage.getByRole('button', { name: 'Cancel preview' }).click()
        }
        // The continuity probe deliberately installed personal density and scale overrides.
        // Reset them through Settings before observing the imported profile's defaults.
        await settingsPage.getByRole('button', { name: 'Reset appearance' }).click()
        const payload = {
          schema: 'theorem.cdf-profile/1',
          id: 'acceptance-settings-child',
          revision: '1',
          parentId: scopeWitness.portalProfile,
          parentRevision: scopeWitness.portalRevision,
          values: { density: 'compact', scales: { ui: 1.25 } },
        }
        await settingsPage.getByText('Custom appearance', { exact: true }).click()
        await settingsPage.getByLabel('Custom appearance JSON').fill(JSON.stringify(payload))
        await settingsPage.getByRole('button', { name: 'Apply custom appearance' }).click()
        await settingsPage.getByText(/Design profile "acceptance-settings-child".*imported/).waitFor()
        await settingsPage.reload({ waitUntil: 'domcontentloaded' })
        await settingsPage.getByRole('button', { name: 'Start preview' }).waitFor()
        const hydrated = await settingsPage.locator('html').evaluate((el, expected) => {
          const saved = JSON.parse(localStorage.getItem('theorem-ui:appearance'))
          return {
            profile: el.dataset.cdfProfile,
            revision: el.dataset.cdfProfileRevision,
            density: el.dataset.density,
            uiScale: parseFloat(getComputedStyle(el).getPropertyValue('--appearance-scale-ui')),
            receipt: saved.state.profileImports.some(
              (entry) => entry.accepted && entry.originalPayloadJson === expected,
            ),
          }
        }, JSON.stringify(payload))
        if (hydrated.profile !== payload.id || hydrated.revision !== payload.revision ||
          hydrated.density !== payload.values.density || hydrated.uiScale !== 1.25 ||
          !hydrated.receipt) {
          throw new Error(`Settings did not restore the imported profile: ${JSON.stringify(hydrated)}`)
        }
        trace.push({ scopeWitness, committedSectionGap, previewSectionGap, restored, densityIsolation, hydrated })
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
            previewCapture,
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
      await openScriptedChat(page)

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

      // The review owner snapshots uploaded images for each option.
      // Use this disposable account's actual shell before and after the shortcut.
      const options = []
      async function captureOption(id, title) {
        const bytes = await page.screenshot({ type: 'png' })
        const uploadId = await page.evaluate(async ({ id, image }) => {
          const rt = window.__theoremProductRuntime
          const file = new File([Uint8Array.fromBase64(image)], `${id}.png`, { type: 'image/png' })
          const uploaded = await rt.uploadFile(rt.getContext().projectId, file)
          return uploaded.uploadId
        }, { id, image: bytes.toString('base64') })
        options.push({ id, title, shots: [{ uploadId }] })
      }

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

        if (surfaceKey === 'shell') await captureOption('before', 'Before shortcut')
        const t0 = await page.evaluate(
          (sKey) =>
            window.__theoremCdfSurfaceCommands.getSurfaceState(sKey)
              ?.toggleValue,
          surfaceKey,
        )

        // Shortcuts ignore keys typed into a text field (the composer takes
        // focus on load), so move focus to the page first, as a person would.
        if (surfaceKey !== 'graph') {
          await page.evaluate(() => {
            const active = document.activeElement
            if (active instanceof HTMLElement) active.blur()
          })
        }
        await page.keyboard.press(keyboardShortcut)
        await settleFrames(page)

        if (surfaceKey === 'shell') await captureOption('after', 'After shortcut')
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
                : [...root.querySelectorAll(`[data-cdf-role="${role}"]`)].find(
                    (item) => item.closest('[data-cdf-role-surface]') === root &&
                      item.checkVisibility() && item.getClientRects().length > 0,
                  )
            // Report only actual bindings. The evaluator checks the full set.
            if (!el) continue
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
        options.length = 0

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
        const a06ReviewId = await page.evaluate(async (options) => {
          const rt = window.__theoremProductRuntime
          const { threadId } = rt.getContext()
          if (!threadId) throw new Error('A06 needs an open thread for the review')
          const review = await rt.createReview(threadId, {
            title: 'CDF 1.2 Surface Comparison',
            options,
          })
          rt.openReview(review.reviewId)
          return review.reviewId
        }, options)
        surfaces.review = await measureSurfaceOnPage(
          'review',
          'Alt+Shift+KeyE',
          trace,
        )
        await page.evaluate(
          (reviewId) => window.__theoremProductRuntime.closeReview(reviewId),
          a06ReviewId,
        )

        // An empty notebook has no page tab or inspector controls.
        const note = await page.evaluate(() =>
          window.__theoremProductRuntime.createNote('# Profile check\n'),
        )
        await waitForProductRuntime(page, `/notes/${encodeURIComponent(note.documentId)}`)
        await page.waitForSelector('[data-notes-workspace] [data-tab]')
        surfaces.notebook = await measureSurfaceOnPage(
          'notebook',
          'Alt+Shift+KeyI',
          trace,
        )

        // 5. A graph on the mounted patch canvas. An absent role surface
        // remains absent from the observation and fails the coverage oracle.
        await openProfilePart(page, waitForProductRuntime, 'CDF12-A06 Graph')
        const graph = page.locator('[data-cdf-role-surface="graph"]')
        if (await graph.isVisible()) {
          await graph.focus()
          surfaces.graph = await measureSurfaceOnPage('graph', 'Alt+KeyP', trace)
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
    // SSX10-A01..A06: parts on the unified patch canvas (scripts/acceptance/ssx10-parts.mjs)
    // =========================================================================
    if (scenarioId.startsWith('SSX10-')) {
      return await runSsx10OnParts(scenarioId, {
        browser,
        request,
        collectorId,
        origin: ORIGIN,
        openSignedInProductContext,
        waitForProductRuntime,
        settleFrames,
        writeEvidenceFile,
      })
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
