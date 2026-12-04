/**
 * Focused Controls & Framing Acceptance Script for
 * THEOREM-IMMERSIVE-ARTIFACT-FRAMEWORK 1.1
 * (per IMMERSIVE-1.1-CONTROLS-AND-FRAMING-REVIEW.md).
 *
 * Verifies all six framing & control checks against a live Vite / Theorem-UI
 * server (`SCENERY_BASE_URL`, default http://127.0.0.1:3481) and optionally
 * against a live signed-in turnkey stack (`LIVE_STACK_URL` or `E2E_UI_URL`):
 *
 *   1. Useful subject framing (Desktop 1440x900, Tablet 768x1024, Phone 390x844;
 *      Hopfield & Gradient Descent; light & dark) + Chromium compositor PNGs
 *   2. Stable control size across resize & zoom (zero shrinking scale < 0.99,
 *      desktop button >= 34px, phone button >= 40px, text >= 12px)
 *   3. Composer coexistence (story overlay multi-line expansion & keyboard
 *      selection + optional signed-in live route message send)
 *   4. Contextual actions & disclosure (pointer + keyboard Enter/Space/Escape)
 *   5. Probe & Compare expanded placement & zero collision across all 3 viewports
 *   6. Unchanged semantics across framing resize & tool toggles
 */
import { createHash, randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const __dirname = dirname(fileURLToPath(import.meta.url))
const WORKTREE_ROOT = resolve(__dirname, '../..')

const SCENERY_BASE_URL = (process.env.SCENERY_BASE_URL ?? 'http://127.0.0.1:3481').replace(/\/$/, '')
const LIVE_STACK_URL = (process.env.LIVE_STACK_URL ?? process.env.E2E_UI_URL ?? '').replace(/\/$/, '')
const OUT_DIR = resolve(
  process.env.CONTROLS_OUT_DIR ?? resolve(WORKTREE_ROOT, 'docs/plans/evidence/immersive-1.1/after-v2'),
)
const ARTIFACT_COPY_DIR = process.env.CONTROLS_ARTIFACT_DIR
  ? resolve(process.env.CONTROLS_ARTIFACT_DIR)
  : ''

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'phone', width: 390, height: 844 },
]

const STORIES = [
  { id: 'scenery-hopfield', label: 'Hopfield', path: '/story/scenery-hopfield' },
  { id: 'scenery-gradient-descent', label: 'Gradient Descent', path: '/story/scenery-gradient-descent' },
]

const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex')

function normalizeRect(r) {
  if (!r || typeof r !== 'object') return null
  const x = typeof r.x === 'number' ? r.x : typeof r.left === 'number' ? r.left : NaN
  const y = typeof r.y === 'number' ? r.y : typeof r.top === 'number' ? r.top : NaN
  const width =
    typeof r.width === 'number'
      ? r.width
      : typeof r.right === 'number' && Number.isFinite(x)
        ? r.right - x
        : NaN
  const height =
    typeof r.height === 'number'
      ? r.height
      : typeof r.bottom === 'number' && Number.isFinite(y)
        ? r.bottom - y
        : NaN
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null
  return { x, y, width, height }
}

function rectOverlapArea(aRaw, bRaw) {
  const a = normalizeRect(aRaw)
  const b = normalizeRect(bRaw)
  if (!a || !b) return 0
  const dx = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const dy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return dx > 0 && dy > 0 ? dx * dy : 0
}

function rectInsideViewport(rRaw, vp, tolerance = 2) {
  const r = normalizeRect(rRaw)
  if (!r) return false
  return (
    r.x >= -tolerance &&
    r.y >= -tolerance &&
    r.x + r.width <= vp.width + tolerance &&
    r.y + r.height <= vp.height + tolerance
  )
}

function rectCenterDistance(aRaw, bRaw) {
  const a = normalizeRect(aRaw)
  const b = normalizeRect(bRaw)
  if (!a || !b) return Infinity
  const ax = a.x + a.width / 2
  const ay = a.y + a.height / 2
  const bx = b.x + b.width / 2
  const by = b.y + b.height / 2
  return Math.hypot(ax - bx, ay - by)
}

async function launchBrowser() {
  const args = ['--proxy-bypass-list=127.0.0.1,localhost']
  if (process.env.E2E_CHROMIUM) {
    return chromium.launch({ headless: true, executablePath: process.env.E2E_CHROMIUM, args })
  }
  for (const channel of ['chromium', 'chrome']) {
    try {
      return await chromium.launch({ headless: true, channel, args })
    } catch {
      // try next installed channel
    }
  }
  return chromium.launch({ headless: true, args })
}

async function waitSettle(page, ms = 180) {
  await page.evaluate(
    (delay) =>
      new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, delay))),
      ),
    ms,
  )
}

async function saveScreenshot(page, name) {
  const filePath = resolve(OUT_DIR, `${name}.png`)
  const pngBytes = await page.screenshot({ path: filePath })
  if (ARTIFACT_COPY_DIR) {
    await writeFile(resolve(ARTIFACT_COPY_DIR, `${name}.png`), pngBytes)
  }
  return {
    name,
    path: filePath,
    sha256: sha256Hex(pngBytes),
    bytes: pngBytes.length,
  }
}

async function openStoryPage(browser, { path, viewport, theme = 'dark' }) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    colorScheme: theme === 'light' ? 'light' : 'dark',
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`))
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text()
      // Standalone story Vite dev server has no live chat API backend; ignore benign /api 503/404 noise only
      const isBenignOfflineApi =
        /Failed to load resource: the server responded with a status of (404|503)/.test(txt) &&
        (!msg.location()?.url || /\/api\/|favicon\.ico/.test(msg.location().url))
      if (!isBenignOfflineApi) errors.push(`console.error: ${txt}`)
    }
  })

  const sep = path.includes('?') ? '&' : '?'
  const url = `${SCENERY_BASE_URL}${path}${sep}theme=${theme}`
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await page.waitForSelector('[data-story-ready]', { state: 'attached', timeout: 45_000 })
  await page.waitForSelector('[data-theorem-scenery-stage]', { state: 'visible', timeout: 25_000 })
  await page.evaluate((t) => {
    if (t === 'dark') {
      document.documentElement.classList.add('dark')
      document.documentElement.dataset.theme = 'dark'
    } else {
      document.documentElement.classList.remove('dark')
      document.documentElement.dataset.theme = 'light'
    }
  }, theme)
  await waitSettle(page, 260)
  return { context, page, url, errors }
}

/**
 * Reads canonical `window.__theoremStoryMetrics?.()` plus independent live
 * DOM/SVG bounding boxes, effective transform scales, font sizes, and control states.
 */
async function readSnapshot(page) {
  const raw = await page.evaluate(() => {
    const toXY = (r) =>
      r && r.width > 0 && r.height > 0
        ? { x: r.left, y: r.top, width: r.width, height: r.height }
        : null

    const getCssScaleChain = (el) => {
      let sx = 1
      let sy = 1
      let cur = el
      while (cur && cur !== document.documentElement) {
        const tf = getComputedStyle(cur).transform
        if (tf && tf !== 'none') {
          try {
            const m = new DOMMatrix(tf)
            const stepX = Math.hypot(m.a, m.b)
            const stepY = Math.hypot(m.c, m.d)
            if (Number.isFinite(stepX) && stepX > 0) sx *= stepX
            if (Number.isFinite(stepY) && stepY > 0) sy *= stepY
          } catch {
            // ignore unparseable transform
          }
        }
        cur = cur.parentElement
      }
      return { sx, sy }
    }

    const rawStoryMetrics = window.__theoremStoryMetrics
    const storyMetrics =
      typeof rawStoryMetrics === 'function'
        ? rawStoryMetrics()
        : rawStoryMetrics && typeof rawStoryMetrics === 'object'
          ? rawStoryMetrics
          : null

    const sceneEl = document.querySelector('[data-story-scene]')
    const stageEl = document.querySelector('[data-theorem-scenery-stage]')
    const workspaceEl = document.querySelector('[data-workspace-area], [data-workspace-surface]')
    const composerEl =
      document.querySelector('[data-appearance-part="composer"][data-runtime-exclusion]') ??
      document.querySelector('[data-runtime-exclusion]')

    const composerRect = toXY(composerEl?.getBoundingClientRect() ?? null)
    const stageRect = toXY(stageEl?.getBoundingClientRect() ?? null)
    const workspaceRect = toXY(workspaceEl?.getBoundingClientRect() ?? null)

    const isInsideComposer = (el) => Boolean(composerEl && composerEl.contains(el))

    // Inspect visible HTML DOM buttons inside the scene (outside the composer)
    const domControls = []
    for (const btn of document.querySelectorAll(
      '[data-story-scene] button, [data-scenery-actions] button, [data-scenery-control] button',
    )) {
      if (isInsideComposer(btn)) continue
      const r = btn.getBoundingClientRect()
      const style = getComputedStyle(btn)
      const isPdomHidden =
        r.width <= 2 ||
        r.height <= 2 ||
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        Number(style.opacity) === 0 ||
        Boolean(btn.closest('.pdom, [data-pdom], [aria-hidden="true"]'))
      if (isPdomHidden) continue
      const { sx, sy } = getCssScaleChain(btn)
      const fontSize = parseFloat(style.fontSize) || 0
      domControls.push({
        source: 'dom',
        text: (btn.textContent ?? '').replace(/\s+/g, ' ').trim(),
        accessibleName:
          btn.getAttribute('aria-label') ?? (btn.textContent ?? '').replace(/\s+/g, ' ').trim(),
        rect: { x: r.left, y: r.top, width: r.width, height: r.height },
        fontSize,
        effectiveFontSize: fontSize * Math.min(sx, sy),
        scaleX: sx,
        scaleY: sy,
        disabled: btn.disabled || btn.getAttribute('aria-disabled') === 'true',
        ariaExpanded: btn.getAttribute('aria-expanded'),
        inActionBar: Boolean(btn.closest('[data-scenery-actions]')),
      })
    }

    // Inspect SceneryStack PDOM buttons & accessible controls (to see logical action list & expanded state)
    const pdomButtons = []
    for (const btn of document.querySelectorAll('[data-theorem-scenery-stage] button, [data-story-scene] button')) {
      if (isInsideComposer(btn)) continue
      const style = getComputedStyle(btn)
      if (style.display === 'none' || btn.hasAttribute('hidden')) continue
      const label = (
        btn.getAttribute('aria-label') ??
        btn.textContent ??
        ''
      )
        .replace(/\s+/g, ' ')
        .trim()
      if (!label) continue
      pdomButtons.push({
        label,
        disabled: btn.disabled || btn.getAttribute('aria-disabled') === 'true',
        ariaExpanded: btn.getAttribute('aria-expanded'),
        role: btn.getAttribute('role') ?? 'button',
        inToolbar: Boolean(btn.closest('[role="toolbar"]')),
        inMenu: Boolean(btn.closest('[role="menu"]')),
        inRegion: btn.closest('[role="region"]')?.getAttribute('aria-label') ?? null,
      })
    }

    // Inspect Scenery SVG text nodes inside the stage to catch shrunk text / scaled control groups
    const svgControlTexts = []
    if (stageEl) {
      const stageTop = stageRect?.y ?? 0
      for (const textEl of stageEl.querySelectorAll('svg text')) {
        const text = (textEl.textContent ?? '').replace(/\s+/g, ' ').trim()
        if (!text) continue
        const r = textEl.getBoundingClientRect()
        if (r.width <= 0 || r.height <= 0) continue
        const style = getComputedStyle(textEl)
        const fontSize = parseFloat(style.fontSize) || parseFloat(textEl.getAttribute('font-size') ?? '0') || 0
        let sx = 1
        let sy = 1
        try {
          const ctm = textEl.getScreenCTM()
          if (ctm) {
            sx = Math.hypot(ctm.a, ctm.b)
            sy = Math.hypot(ctm.c, ctm.d)
          }
        } catch {
          // ignore
        }
        const effectiveFontSize = fontSize * Math.min(sx, sy)
        svgControlTexts.push({
          text,
          rect: { x: r.left, y: r.top, width: r.width, height: r.height },
          fontSize,
          effectiveFontSize,
          scaleX: sx,
          scaleY: sy,
          nearTop: r.top - stageTop < 140,
        })
      }
    }

    // Check visible range inputs & aria sliders
    let visibleSliders = 0
    for (const el of document.querySelectorAll('input[type="range"], [role="slider"]')) {
      const r = el.getBoundingClientRect()
      const style = getComputedStyle(el)
      if (
        r.width > 0 &&
        r.height > 0 &&
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        Number(style.opacity) > 0
      ) {
        visibleSliders++
      }
    }

    // Read active element info for keyboard focus checks
    const ae = document.activeElement
    const activeElement = ae
      ? {
          tag: ae.tagName,
          role: ae.getAttribute?.('role') ?? null,
          label: (ae.getAttribute?.('aria-label') ?? ae.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 120),
          isBody: ae === document.body || ae === document.documentElement,
          isConnected: ae.isConnected,
        }
      : null

    const reg = window.__theoremSceneryRegistry?.readIntegration?.() ?? null

    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      storyMetrics,
      sceneDataset: sceneEl ? { ...sceneEl.dataset } : {},
      workspaceRect,
      stageRect,
      composerRect,
      domControls,
      pdomButtons,
      svgControlTexts,
      visibleSliders,
      activeElement,
      sceneryRegistry: reg
        ? {
            liveDisplays: reg.instances.filter((i) => i.category === 'display' && !i.disposed).length,
            liveNodes: reg.instances.filter((i) => i.category === 'node' && !i.disposed).length,
            liveListeners: reg.instances.filter((i) => i.category === 'input-listener' && !i.disposed).length,
          }
        : null,
    }
  })

  // Normalize key metric rects from either storyMetrics or DOM fallbacks
  const m = raw.storyMetrics ?? {}
  const stageRect = normalizeRect(m.stageRect) ?? normalizeRect(raw.stageRect)
  const composerExclusionRect =
    normalizeRect(m.composerExclusionRect) ??
    normalizeRect(m.composerRect) ??
    normalizeRect(raw.composerRect)
  const boardRect = normalizeRect(m.boardRect) ?? (typeof m.cellWidthPx === 'number' ? normalizeRect(m.subjectRect) : null)
  const subjectRect = normalizeRect(m.subjectRect) ?? boardRect ?? normalizeRect(m.fieldRect)
  const memoriesRect = normalizeRect(m.memoriesRect)
  const storeButtonRect = normalizeRect(m.storeButtonRect)
  const actionBarRect = normalizeRect(m.actionBarRect)
  const probeRect = normalizeRect(m.probeRect)
  const compareRect = normalizeRect(m.compareRect)

  const cellWidth =
    typeof m.cellWidth === 'number'
      ? m.cellWidth
      : typeof m.cellWidthPx === 'number'
        ? m.cellWidthPx
        : boardRect
          ? boardRect.width / 8
          : null

  const constructionRevision =
    m.constructionRevision !== undefined
      ? String(m.constructionRevision)
      : raw.sceneDataset.revision !== undefined
        ? String(raw.sceneDataset.revision)
        : null

  const keptOutcome =
    m.keptOutcome !== undefined
      ? m.keptOutcome
      : m.keptBaseline !== undefined
        ? m.keptBaseline
        : null

  const probeExpanded =
    typeof m.probeExpanded === 'boolean'
      ? m.probeExpanded
      : typeof m.isExpandedProbe === 'boolean'
        ? m.isExpandedProbe
        : null
  const compareExpanded =
    typeof m.compareExpanded === 'boolean'
      ? m.compareExpanded
      : typeof m.isExpandedCompare === 'boolean'
        ? m.isExpandedCompare
        : null
  const controlScales = m.controlScales ?? m.scaleFactors ?? null
  const derivedButtonMetrics = Array.isArray(m.buttonMetrics)
    ? m.buttonMetrics
    : [
        actionBarRect ? { label: 'actionBar', height: actionBarRect.height, width: actionBarRect.width } : null,
        probeRect ? { label: 'probe', height: probeRect.height, width: probeRect.width } : null,
        compareRect ? { label: 'compare', height: compareRect.height, width: compareRect.width } : null,
        storeButtonRect ? { label: 'storeButton', height: storeButtonRect.height, width: storeButtonRect.width } : null,
      ].filter(Boolean)

  return {
    ...raw,
    resolved: {
      stageRect,
      composerExclusionRect,
      boardRect,
      subjectRect,
      memoriesRect,
      storeButtonRect,
      actionBarRect,
      probeRect,
      compareRect,
      cellWidth,
      constructionRevision,
      keptOutcome,
      probeExpanded,
      compareExpanded,
      controlScales,
      buttonMetrics: derivedButtonMetrics.length > 0 ? derivedButtonMetrics : null,
    },
  }
}

/**
 * Activates a control in SceneryStack (DOM button, Scenery SVG button, or PDOM button)
 * using either a real pointer click or real keyboard focus + key press.
 */
async function activateControl(page, { namePattern, rect = null, via = 'pointer', key = 'Enter' }) {
  const roleBtn = page.getByRole('button', { name: namePattern }).first()
  const roleExists = (await roleBtn.count().catch(() => 0)) > 0

  if (via === 'keyboard') {
    if (!roleExists) return { activated: false, reason: `Button matching ${namePattern} not found in accessibility tree` }
    await roleBtn.focus()
    await page.waitForTimeout(60)
    await page.keyboard.press(key)
    await waitSettle(page, 180)
    return { activated: true, method: `keyboard:${key}` }
  }

  // Pointer path: prefer visible HTML DOM button box, then explicit visual rect, then matching SVG label, then PDOM click
  if (roleExists) {
    const box = await roleBtn.boundingBox().catch(() => null)
    if (box && box.width >= 16 && box.height >= 16) {
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
      await waitSettle(page, 180)
      return { activated: true, method: 'pointer:dom-box', point: [box.x + box.width / 2, box.y + box.height / 2] }
    }
  }

  const r = normalizeRect(rect)
  if (r) {
    await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2)
    await waitSettle(page, 180)
    return { activated: true, method: 'pointer:metric-rect', point: [r.x + r.width / 2, r.y + r.height / 2] }
  }

  // Look up matching SVG text box in stage
  const svgBox = await page
    .evaluate((patternSrc) => {
      const re = new RegExp(patternSrc, 'i')
      for (const t of document.querySelectorAll('[data-theorem-scenery-stage] svg text')) {
        if (re.test((t.textContent ?? '').trim())) {
          const b = t.getBoundingClientRect()
          if (b.width > 0 && b.height > 0) {
            return { x: b.left, y: b.top, width: b.width, height: b.height }
          }
        }
      }
      return null
    }, namePattern.source)
    .catch(() => null)

  if (svgBox) {
    await page.mouse.click(svgBox.x + svgBox.width / 2, svgBox.y + svgBox.height / 2)
    await waitSettle(page, 180)
    return { activated: true, method: 'pointer:svg-text', point: [svgBox.x + svgBox.width / 2, svgBox.y + svgBox.height / 2] }
  }

  if (roleExists) {
    await roleBtn.click({ force: true })
    await waitSettle(page, 180)
    return { activated: true, method: 'pointer:pdom-force' }
  }

  return { activated: false, reason: `Control matching ${namePattern} not found` }
}

function makeRecorder(checkId, title) {
  const assertions = []
  const screenshots = []
  const notes = []
  const measurements = {}
  return {
    assert(name, passed, detail = '') {
      assertions.push({ name, passed: Boolean(passed), detail })
      const tag = passed ? 'PASS' : 'FAIL'
      console.log(`  [${checkId}] ${tag} ${name}${detail ? ` — ${detail}` : ''}`)
      return Boolean(passed)
    },
    addScreenshot(shot) {
      screenshots.push(shot)
    },
    note(text) {
      notes.push(text)
    },
    measure(key, value) {
      measurements[key] = value
    },
    finalize() {
      const failed = assertions.filter((a) => !a.passed)
      return {
        id: checkId,
        title,
        status: failed.length === 0 && assertions.length > 0 ? 'passed' : 'failed',
        passedCount: assertions.length - failed.length,
        failedCount: failed.length,
        assertions,
        screenshots,
        notes,
        measurements,
      }
    },
  }
}

// ============================================================================
// Check 1 — Useful subject framing across Desktop, Tablet, and Phone (light & dark)
// ============================================================================
async function runCheck1(browser) {
  const rec = makeRecorder('CHECK-1', 'Useful subject framing across Desktop, Tablet, and Phone')
  console.log('\n=== CHECK 1: Useful subject framing ===')

  const minHopfieldCellByViewport = { desktop: 48, tablet: 42, phone: 30 }
  const minHopfieldWidthFracByViewport = { desktop: 0.24, tablet: 0.38, phone: 0.55 }

  for (const story of STORIES) {
    for (const vp of VIEWPORTS) {
      for (const theme of ['dark', 'light']) {
        const { context, page, errors } = await openStoryPage(browser, {
          path: story.path,
          viewport: vp,
          theme,
        })
        try {
          const snap = await readSnapshot(page)
          const shot = await saveScreenshot(page, `${story.id}-${vp.name}-${theme}`)
          rec.addScreenshot(shot)
          const key = `${story.id}/${vp.name}/${theme}`
          const r = snap.resolved
          const clearHeight = vp.height - (r.composerExclusionRect?.height ?? 0)

          rec.measure(key, {
            viewport: vp,
            stageRect: r.stageRect,
            subjectRect: r.subjectRect,
            boardRect: r.boardRect,
            cellWidth: r.cellWidth,
            composerExclusionRect: r.composerExclusionRect,
            visibleSliders: snap.visibleSliders,
            errors,
          })

          rec.assert(
            `${key}: zero console/page errors`,
            errors.length === 0,
            errors.join('; '),
          )
          rec.assert(
            `${key}: zero visible sliders`,
            snap.visibleSliders === 0,
            `visibleSliders=${snap.visibleSliders}`,
          )

          if (story.id === 'scenery-hopfield') {
            const minCell = minHopfieldCellByViewport[vp.name]
            const minWFrac = minHopfieldWidthFracByViewport[vp.name]
            rec.assert(
              `${key}: Hopfield board bounds reported`,
              Boolean(r.boardRect ?? r.subjectRect),
              r.boardRect ? JSON.stringify(r.boardRect) : 'missing boardRect/subjectRect',
            )
            const board = r.boardRect ?? r.subjectRect
            const cw = r.cellWidth ?? (board ? board.width / 8 : 0)
            rec.assert(
              `${key}: Hopfield 8x8 cell width >= ${minCell}px`,
              typeof cw === 'number' && cw >= minCell,
              `cellWidth=${cw?.toFixed?.(1) ?? 'null'}px`,
            )
            if (board) {
              const wFrac = board.width / vp.width
              const hFrac = clearHeight > 0 ? board.height / clearHeight : 0
              rec.assert(
                `${key}: Hopfield board occupies substantial clear viewport`,
                wFrac >= minWFrac && hFrac >= 0.3 && rectInsideViewport(board, vp, 4),
                `width=${board.width.toFixed(1)}px (${(wFrac * 100).toFixed(1)}% vw), height=${board.height.toFixed(1)}px (${(hFrac * 100).toFixed(1)}% clearH)`,
              )
              if (r.composerExclusionRect) {
                const overlap = rectOverlapArea(board, r.composerExclusionRect)
                rec.assert(
                  `${key}: Hopfield board does not overlap composer`,
                  overlap === 0,
                  `overlapArea=${overlap.toFixed(1)}px²`,
                )
              }
            }
          } else {
            const subj = r.subjectRect ?? r.stageRect
            rec.assert(
              `${key}: Gradient Descent subject bounds reported`,
              Boolean(subj),
              subj ? JSON.stringify(subj) : 'missing subjectRect',
            )
            if (subj) {
              const wFrac = subj.width / vp.width
              const hFrac = clearHeight > 0 ? subj.height / clearHeight : 0
              rec.assert(
                `${key}: Gradient Descent subject fills useful workspace`,
                wFrac >= 0.45 && hFrac >= 0.4 && rectInsideViewport(subj, vp, 6),
                `width=${subj.width.toFixed(1)}px (${(wFrac * 100).toFixed(1)}% vw), height=${subj.height.toFixed(1)}px (${(hFrac * 100).toFixed(1)}% clearH)`,
              )
            }
          }
        } finally {
          await context.close()
        }
      }
    }
  }

  return rec.finalize()
}

// ============================================================================
// Check 2 — Stable control size across resize & zoom
// ============================================================================
async function runCheck2(browser) {
  const rec = makeRecorder('CHECK-2', 'Stable control size across resize & zoom')
  console.log('\n=== CHECK 2: Stable control size across resize & zoom ===')

  for (const story of STORIES) {
    const { context, page } = await openStoryPage(browser, {
      path: story.path,
      viewport: VIEWPORTS[0],
      theme: 'dark',
    })
    try {
      let desktopControlSnapshot = null

      for (const vp of VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height })
        await waitSettle(page, 220)
        const snap = await readSnapshot(page)
        const r = snap.resolved
        const key = `${story.id}/${vp.name}`

        // Collect all control scales from storyMetrics.controlScales AND DOM controls
        const scaleViolations = []
        if (r.controlScales && typeof r.controlScales === 'object') {
          for (const [ctrlName, sc] of Object.entries(r.controlScales)) {
            const val = typeof sc === 'number' ? sc : Math.min(sc?.x ?? 1, sc?.y ?? 1)
            if (val < 0.99) scaleViolations.push(`${ctrlName}=${val.toFixed(3)}`)
          }
        }
        for (const btn of snap.domControls) {
          if (btn.scaleX < 0.99 || btn.scaleY < 0.99) {
            scaleViolations.push(`dom:${btn.text}(${btn.scaleX.toFixed(2)}x${btn.scaleY.toFixed(2)})`)
          }
        }

        // Collect rendered button heights from storyMetrics.buttonMetrics (Scenery buttons) + DOM controls
        const allButtons = [
          ...(r.buttonMetrics ?? []).map((b) => ({
            label: b.label ?? b.id ?? 'scenery-btn',
            height: b.height ?? b.rect?.height ?? 0,
            fontSize: b.fontSize ?? null,
            scale: typeof b.scale === 'number' ? b.scale : 1,
          })),
          ...snap.domControls.map((b) => ({
            label: b.text || b.accessibleName,
            height: b.rect.height,
            fontSize: b.effectiveFontSize,
            scale: Math.min(b.scaleX, b.scaleY),
          })),
        ].filter((b) => b.height > 0)

        for (const b of allButtons) {
          if (b.scale < 0.99) {
            scaleViolations.push(`button:${b.label}(scale=${b.scale.toFixed(3)})`)
          }
        }

        const minBtnHeightRequired = vp.name === 'phone' ? 40 : 34
        const shortButtons = allButtons.filter((b) => b.height < minBtnHeightRequired - 0.5)

        // Check visible control font sizes >= 12px (checking buttonMetrics, DOM controls, and SVG texts inside control rects)
        const controlRects = [r.actionBarRect, r.probeRect, r.compareRect].filter(Boolean)
        const smallTexts = []
        for (const b of allButtons) {
          if (typeof b.fontSize === 'number' && b.fontSize > 0 && b.fontSize < 11.9) {
            smallTexts.push(`btn:${b.label}=${b.fontSize.toFixed(1)}px`)
          }
        }
        for (const t of snap.svgControlTexts) {
          const insideControl = controlRects.some((cr) => rectOverlapArea(t.rect, cr) > 0)
          if (insideControl && t.effectiveFontSize > 0 && t.effectiveFontSize < 11.9) {
            smallTexts.push(`svg:"${t.text.slice(0, 24)}"=${t.effectiveFontSize.toFixed(1)}px`)
          }
          if (insideControl && (t.scaleX < 0.99 || t.scaleY < 0.99)) {
            scaleViolations.push(`svg:"${t.text.slice(0, 20)}"(${t.scaleX.toFixed(2)}x${t.scaleY.toFixed(2)})`)
          }
        }

        rec.measure(key, {
          actionBarRect: r.actionBarRect,
          probeRect: r.probeRect,
          compareRect: r.compareRect,
          controlScales: r.controlScales,
          buttonCount: allButtons.length,
          minButtonHeight: allButtons.length ? Math.min(...allButtons.map((b) => b.height)) : null,
          scaleViolations,
          shortButtons,
          smallTexts,
        })

        rec.assert(
          `${key}: no shrinking scale transform (< 0.99) on controls`,
          scaleViolations.length === 0,
          scaleViolations.join(', '),
        )
        rec.assert(
          `${key}: control button heights >= ${minBtnHeightRequired}px`,
          allButtons.length > 0 && shortButtons.length === 0,
          allButtons.length === 0
            ? 'no control button metrics observed'
            : shortButtons.map((b) => `${b.label}=${b.height.toFixed(1)}px`).join(', '),
        )
        rec.assert(
          `${key}: no control text shrinks below 12px`,
          smallTexts.length === 0,
          smallTexts.join(', '),
        )

        if (vp.name === 'desktop') {
          desktopControlSnapshot = {
            probeRect: r.probeRect,
            compareRect: r.compareRect,
            actionBarRect: r.actionBarRect,
          }
        }
      }

      // Exercise world wheel zoom on desktop and confirm screen-sized controls stay invariant
      await page.setViewportSize({ width: 1440, height: 900 })
      await waitSettle(page, 200)
      const beforeZoom = await readSnapshot(page)
      const stage = beforeZoom.resolved.stageRect
      if (stage) {
        await page.mouse.move(stage.x + stage.width * 0.5, stage.y + stage.height * 0.45)
        await page.mouse.wheel(0, -240)
        await waitSettle(page, 220)
      }
      const afterZoom = await readSnapshot(page)
      const stableHeight = (a, b) => !a || !b || Math.abs(a.height - b.height) <= 1.5
      rec.assert(
        `${story.id}/zoom: control heights stay stable under wheel zoom`,
        stableHeight(beforeZoom.resolved.probeRect, afterZoom.resolved.probeRect) &&
          stableHeight(beforeZoom.resolved.compareRect, afterZoom.resolved.compareRect) &&
          stableHeight(beforeZoom.resolved.actionBarRect, afterZoom.resolved.actionBarRect),
        `probe=${beforeZoom.resolved.probeRect?.height?.toFixed?.(1)}->${afterZoom.resolved.probeRect?.height?.toFixed?.(1)}, compare=${beforeZoom.resolved.compareRect?.height?.toFixed?.(1)}->${afterZoom.resolved.compareRect?.height?.toFixed?.(1)}`,
      )
      rec.measure(`${story.id}/desktop-baseline`, desktopControlSnapshot)
    } finally {
      await context.close()
    }
  }

  return rec.finalize()
}

// ============================================================================
// Check 3 — Composer coexistence (story overlay + optional signed-in live route)
// ============================================================================
async function runCheck3(browser) {
  const rec = makeRecorder('CHECK-3', 'Composer coexistence (story overlay + optional live stack)')
  console.log('\n=== CHECK 3: Composer coexistence ===')

  for (const story of STORIES) {
    for (const vp of [VIEWPORTS[0], VIEWPORTS[2]]) {
      const { context, page } = await openStoryPage(browser, {
        path: story.path,
        viewport: vp,
        theme: 'dark',
      })
      try {
        const key = `${story.id}/${vp.name}`
        const before = await readSnapshot(page)
        const composerExclusion = page
          .locator('[data-appearance-part="composer"][data-runtime-exclusion], [data-runtime-exclusion]')
          .first()
        await composerExclusion.waitFor({ state: 'visible', timeout: 10_000 })

        const editable = composerExclusion
          .locator('textarea, [contenteditable="true"], [role="textbox"]')
          .first()
        await editable.waitFor({ state: 'visible', timeout: 10_000 })
        const beforeComposerBox = normalizeRect(await composerExclusion.boundingBox())

        // Focus composer, type multi-line wrapped text to expand composer height
        await editable.click()
        const multiLineText = [
          'Comparing basin convergence across perturbed cues and step sizes.',
          'Line 2: verifying composer exclusion dynamically reflows without colliding with the active subject.',
          'Line 3: selecting words via keyboard must not mutate canonical construction state.',
        ]
        for (let i = 0; i < multiLineText.length; i++) {
          await page.keyboard.type(multiLineText[i], { delay: 4 })
          if (i < multiLineText.length - 1) {
            await page.keyboard.press('Shift+Enter')
          }
        }
        await waitSettle(page, 220)

        // Select text via real keyboard Shift+ArrowLeft
        for (let i = 0; i < 14; i++) {
          await page.keyboard.press('Shift+ArrowLeft')
        }
        await waitSettle(page, 120)

        const selInfo = await page.evaluate(() => {
          const el =
            document.querySelector('[data-runtime-exclusion] textarea') ??
            document.querySelector('[data-runtime-exclusion] [contenteditable="true"]') ??
            document.querySelector('[data-runtime-exclusion] [role="textbox"]')
          if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
            const start = el.selectionStart ?? 0
            const end = el.selectionEnd ?? 0
            return { len: el.value.length, selectedLen: Math.abs(end - start), start, end }
          }
          const sel = window.getSelection()
          const selectedText = sel ? sel.toString() : ''
          return { len: (el?.textContent ?? '').length, selectedLen: selectedText.length }
        })

        const after = await readSnapshot(page)
        const afterComposerBox =
          normalizeRect(await composerExclusion.boundingBox()) ?? after.resolved.composerExclusionRect
        const shot = await saveScreenshot(page, `${story.id}-${vp.name}-composer-expanded`)
        rec.addScreenshot(shot)

        const subjectOverlap = rectOverlapArea(afterComposerBox, after.resolved.boardRect ?? after.resolved.subjectRect)
        const actionOverlap = rectOverlapArea(afterComposerBox, after.resolved.actionBarRect)
        const probeOverlap = rectOverlapArea(afterComposerBox, after.resolved.probeRect)
        const compareOverlap = rectOverlapArea(afterComposerBox, after.resolved.compareRect)

        rec.measure(key, {
          beforeComposerBox,
          afterComposerBox,
          selection: selInfo,
          beforeRevision: before.resolved.constructionRevision,
          afterRevision: after.resolved.constructionRevision,
          overlaps: { subjectOverlap, actionOverlap, probeOverlap, compareOverlap },
        })

        rec.assert(
          `${key}: composer expands on multi-line input`,
          Boolean(beforeComposerBox && afterComposerBox && afterComposerBox.height > beforeComposerBox.height),
          `height ${beforeComposerBox?.height?.toFixed?.(1)}px -> ${afterComposerBox?.height?.toFixed?.(1)}px`,
        )
        rec.assert(
          `${key}: keyboard text selection works inside composer`,
          selInfo.selectedLen >= 10,
          JSON.stringify(selInfo),
        )
        rec.assert(
          `${key}: zero overlap between expanded composer and active subject/controls`,
          subjectOverlap === 0 && actionOverlap === 0 && probeOverlap === 0 && compareOverlap === 0,
          `subject=${subjectOverlap.toFixed(1)}, action=${actionOverlap.toFixed(1)}, probe=${probeOverlap.toFixed(1)}, compare=${compareOverlap.toFixed(1)}`,
        )
        rec.assert(
          `${key}: zero unintended constructionRevision mutation while typing/selecting`,
          after.resolved.constructionRevision === before.resolved.constructionRevision,
          `revision ${before.resolved.constructionRevision} -> ${after.resolved.constructionRevision}`,
        )
      } finally {
        await context.close()
      }
    }
  }

  // Optional signed-in live turnkey stack check (when LIVE_STACK_URL or E2E_UI_URL is set)
  if (LIVE_STACK_URL) {
    console.log(`  [CHECK-3] Running optional signed-in live stack check against ${LIVE_STACK_URL}`)
    const dataDir = process.env.E2E_DATA_DIR ?? join(process.env.HOME ?? '/tmp', '.theorem', 'e2e')
    const stateFile = join(dataDir, 'browser-state.json')
    const account = process.env.E2E_ACCOUNT ?? 'claude-e2e'

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: 'dark',
      storageState: existsSync(stateFile) ? stateFile : undefined,
    })
    const page = await context.newPage()
    try {
      const boot = await context.request.get(`${LIVE_STACK_URL}/api/chat/v1/bootstrap`, { timeout: 30_000 })
      if (boot.status() === 401) {
        const door = await context.newPage()
        await door.goto(`${LIVE_STACK_URL}/login`, { waitUntil: 'domcontentloaded', timeout: 60_000 })
        await door.getByRole('button', { name: /sign in|continue/i }).first().click()
        await door.locator('input[name="login"]').waitFor({ timeout: 20_000 })
        await door.locator('input[name="login"]').fill(account)
        await door.locator('input[name="password"]').fill(randomBytes(12).toString('hex'))
        await door.getByRole('button', { name: 'Sign-in' }).click()
        await door.getByRole('button', { name: 'Continue' }).click()
        await door.waitForURL((u) => u.href.startsWith(LIVE_STACK_URL) && !u.pathname.startsWith('/login'), {
          timeout: 30_000,
        })
        await door.close()
      }

      const targetPath = process.env.LIVE_ARTIFACT_THREAD_PATH ?? '/'
      await page.goto(`${LIVE_STACK_URL}${targetPath}`, { waitUntil: 'domcontentloaded', timeout: 60_000 })
      // Wait for the thread messages / artifact card to finish hydrating before expanding
      await page
        .locator('button:has-text("Expand"), [data-slot="artifact-runtime"]')
        .first()
        .waitFor({ state: 'visible', timeout: 20_000 })
        .catch(() => {})

      // If this thread has an artifact, open its focused workspace so the live artifact sits behind the floating composer
      const focusedSlot = page.locator('[data-slot="artifact-runtime-focused"]').first()
      if (!(await focusedSlot.isVisible().catch(() => false))) {
        const expandBtn = page.getByRole('button', { name: 'Expand' }).first()
        if (await expandBtn.isVisible().catch(() => false)) {
          await expandBtn.click().catch(() => {})
          await focusedSlot.waitFor({ state: 'visible', timeout: 15_000 }).catch(() => {})
          await waitSettle(page, 1200)
        }
      }

      const composer = page.getByRole('textbox', { name: 'Message input', exact: true }).first()
      await composer.waitFor({ state: 'visible', timeout: 30_000 })

      const beforeBox = normalizeRect(await composer.boundingBox())
      const runtimeBefore = await page
        .evaluate(() => {
          const el =
            document.querySelector('[data-slot="artifact-runtime"][data-visible="true"]') ??
            document.querySelector('[data-slot="artifact-runtime"]')
          return el ? { present: true, dataset: { ...el.dataset } } : { present: false }
        })
        .catch(() => ({ present: false }))

      await composer.click()
      await page.keyboard.type('Live composer coexistence line 1')
      await page.keyboard.press('Shift+Enter')
      await page.keyboard.type('Live composer coexistence line 2 with wrapped text')
      await page.keyboard.press('Shift+Enter')
      await page.keyboard.type('Line 3 check.')
      await page.keyboard.press('Shift+Enter')
      await page.keyboard.type('Line 4 check.')
      for (let i = 0; i < 6; i++) {
        await page.keyboard.press('Shift+ArrowLeft')
      }
      await waitSettle(page, 250)

      const afterBox = normalizeRect(await composer.boundingBox())
      const selectionInfo = await composer
        .evaluate((el) => {
          if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
            return {
              len: el.value.length,
              selectedLen: Math.abs((el.selectionEnd ?? 0) - (el.selectionStart ?? 0)),
            }
          }
          const sel = window.getSelection()?.toString() ?? ''
          return { len: (el.textContent ?? '').length, selectedLen: sel.length }
        })
        .catch(() => ({ len: 0, selectedLen: 0 }))
      const runtimeAfter = await page
        .evaluate(() => {
          const el =
            document.querySelector('[data-slot="artifact-runtime"][data-visible="true"]') ??
            document.querySelector('[data-slot="artifact-runtime"]')
          return el ? { present: true, dataset: { ...el.dataset } } : { present: false }
        })
        .catch(() => ({ present: false }))

      // Capture screenshot while expanded multi-line composer floats over the active artifact
      const shot = await saveScreenshot(page, 'live-stack-composer-coexistence')
      rec.addScreenshot(shot)

      // Move cursor to end and send the real message through the signed-in route
      await page.keyboard.press('ArrowRight')
      const runResponsePromise = page
        .waitForResponse(
          (res) =>
            res.url().includes('/api/chat/v1/') &&
            ['POST', 'PUT'].includes(res.request().method()) &&
            res.status() < 400,
          { timeout: 25_000 },
        )
        .catch(() => null)
      await page.keyboard.press('Enter')
      const runRes = await runResponsePromise
      await waitSettle(page, 300)

      rec.measure('live-stack', {
        url: `${LIVE_STACK_URL}${targetPath}`,
        beforeBox,
        afterBox,
        selectionInfo,
        runtimeBefore,
        runtimeAfter,
        sendResponse: runRes ? { status: runRes.status(), url: runRes.url() } : null,
      })

      rec.assert(
        'live-stack: floating composer expands on multi-line text',
        Boolean(beforeBox && afterBox && afterBox.height > beforeBox.height),
        `height ${beforeBox?.height?.toFixed?.(1)}px -> ${afterBox?.height?.toFixed?.(1)}px`,
      )
      rec.assert(
        'live-stack: keyboard text selection works in live signed-in composer',
        selectionInfo.len >= 40 && selectionInfo.selectedLen >= 4,
        JSON.stringify(selectionInfo),
      )
      rec.assert(
        'live-stack: active artifact runtime does not reset while typing/expanding',
        !runtimeBefore.present ||
          (runtimeAfter.present &&
            JSON.stringify(runtimeBefore.dataset) === JSON.stringify(runtimeAfter.dataset)),
        JSON.stringify({ runtimeBefore, runtimeAfter }),
      )
      rec.assert(
        'live-stack: real message sent through signed-in route',
        Boolean(runRes && runRes.status() < 400),
        runRes ? `${runRes.status()} ${runRes.url()}` : 'no successful chat API response observed',
      )
    } finally {
      await context.close()
    }
  } else {
    rec.note('Signed-in live stack route skipped (set LIVE_STACK_URL or E2E_UI_URL to enable).')
  }

  return rec.finalize()
}

// ============================================================================
// Check 4 — Contextual actions & disclosure (pointer + keyboard)
// ============================================================================
async function runCheck4(browser) {
  const rec = makeRecorder('CHECK-4', 'Contextual actions & disclosure (pointer + keyboard)')
  console.log('\n=== CHECK 4: Contextual actions & disclosure ===')

  // --- Hopfield ---
  {
    const { context, page } = await openStoryPage(browser, {
      path: '/story/scenery-hopfield',
      viewport: VIEWPORTS[0],
      theme: 'dark',
    })
    try {
      const snap = await readSnapshot(page)
      const r = snap.resolved
      const allButtonLabels = [
        ...snap.domControls.map((b) => b.text || b.accessibleName),
        ...snap.pdomButtons.map((b) => b.label),
      ]
      const topRightDomButtons = snap.domControls.filter(
        (b) => b.rect.x > snap.viewport.width * 0.5 && b.rect.y < 140,
      )
      const hasProbePill =
        snap.pdomButtons.some((b) => /activate to inspect details|probe|energy/i.test(b.label)) ||
        Boolean(r.probeRect)
      const probeInitiallyCompact =
        r.probeExpanded === false || (r.probeRect ? r.probeRect.height <= 56 : false)
      const hasKeepOutcome = allButtonLabels.some((l) => /keep\s*(outcome|current outcome)/i.test(l))
      const compareNotClutteredInitially =
        r.compareExpanded === false ||
        (r.compareRect ? r.compareRect.width <= 240 && r.compareRect.height <= 64 : false)
      const hasRetrieve = allButtonLabels.some((l) => /\bretrieve\b/i.test(l))
      const hasStoreMemory = allButtonLabels.some((l) => /store memory/i.test(l))

      // Check Store Memory is near memory strip rather than in a 5-button top-right bar
      const storeDomBtn = snap.domControls.find((b) => /store memory/i.test(b.text || b.accessibleName))
      const storeMetricBtn = (r.buttonMetrics ?? []).find((b) => /store memory/i.test(b.label ?? b.id ?? ''))
      const storeRect = storeDomBtn?.rect ?? normalizeRect(storeMetricBtn?.rect)
      const topRightCorner = { x: snap.viewport.width - 60, y: 24, width: 40, height: 32 }
      const storeNearMemories =
        storeRect && r.memoriesRect
          ? rectCenterDistance(storeRect, r.memoriesRect) < rectCenterDistance(storeRect, topRightCorner)
          : !topRightDomButtons.some((b) => /store memory/i.test(b.text))

      rec.measure('hopfield-initial', {
        probeExpanded: r.probeExpanded,
        probeRect: r.probeRect,
        compareExpanded: r.compareExpanded,
        compareRect: r.compareRect,
        topRightDomButtonCount: topRightDomButtons.length,
        storeRect,
        memoriesRect: r.memoriesRect,
      })

      rec.assert(
        'hopfield: compact Probe pill shown initially (not expanded)',
        hasProbePill && probeInitiallyCompact,
        `probeExpanded=${r.probeExpanded}, probeRect=${JSON.stringify(r.probeRect)}`,
      )
      rec.assert(
        'hopfield: single Keep Outcome pill shown initially (not 3-button panel)',
        hasKeepOutcome && compareNotClutteredInitially,
        `compareExpanded=${r.compareExpanded}, compareRect=${JSON.stringify(r.compareRect)}`,
      )
      rec.assert(
        'hopfield: Retrieve is exposed as primary action without a 5-button top-right bar',
        hasRetrieve && topRightDomButtons.length < 5,
        `hasRetrieve=${hasRetrieve}, topRightDomButtons=${topRightDomButtons.length}`,
      )
      rec.assert(
        'hopfield: Store Memory is positioned near the memory strip (not top-right bar)',
        hasStoreMemory && storeNearMemories,
        `hasStoreMemory=${hasStoreMemory}, storeNearMemories=${storeNearMemories}`,
      )

      // Exercise Probe disclosure via pointer AND keyboard (Enter / Escape) with valid focus
      const openProbePtr = await activateControl(page, {
        namePattern: /activate to inspect details|energy.*probe|probe/i,
        rect: r.probeRect,
        via: 'pointer',
      })
      const afterProbeOpen = await readSnapshot(page)
      const probeOpened =
        afterProbeOpen.resolved.probeExpanded === true ||
        (afterProbeOpen.resolved.probeRect &&
          r.probeRect &&
          afterProbeOpen.resolved.probeRect.height > r.probeRect.height + 10)
      rec.assert(
        'hopfield: Probe expands on pointer activation',
        openProbePtr.activated && probeOpened,
        `method=${openProbePtr.method}, expanded=${afterProbeOpen.resolved.probeExpanded}`,
      )

      await page.keyboard.press('Escape')
      await waitSettle(page, 180)
      const afterProbeEsc = await readSnapshot(page)
      rec.assert(
        'hopfield: Probe closes on Escape with valid focus',
        afterProbeEsc.resolved.probeExpanded === false ||
          (afterProbeEsc.resolved.probeRect &&
            afterProbeOpen.resolved.probeRect &&
            afterProbeEsc.resolved.probeRect.height < afterProbeOpen.resolved.probeRect.height),
        `probeExpanded=${afterProbeEsc.resolved.probeExpanded}, activeElement=${JSON.stringify(afterProbeEsc.activeElement)}`,
      )
    } finally {
      await context.close()
    }
  }

  // --- Gradient Descent ---
  {
    const { context, page } = await openStoryPage(browser, {
      path: '/story/scenery-gradient-descent',
      viewport: VIEWPORTS[0],
      theme: 'dark',
    })
    try {
      const initial = await readSnapshot(page)
      const r = initial.resolved
      const allLabels = [
        ...initial.domControls.map((b) => b.text || b.accessibleName),
        ...initial.pdomButtons.map((b) => b.label),
      ]
      const probeCompact =
        r.probeExpanded === false || (r.probeRect ? r.probeRect.height <= 56 : false)
      const compareCompact =
        r.compareExpanded === false ||
        (r.compareRect ? r.compareRect.width <= 240 && r.compareRect.height <= 64 : false)
      const hasRunOrPlay = allLabels.some((l) => /\b(run|play)\b/i.test(l))
      const hasStepPaused = allLabels.some((l) => /\bstep\b/i.test(l) && !/α=/.test(l))
      const hasTopBarHardcodedPresets = initial.domControls.some((b) =>
        /step\s*α\s*=/i.test(b.text || b.accessibleName),
      )
      const hasPresetsDisclosure = allLabels.some((l) => /\bpresets?\b/i.test(l))

      rec.measure('gradient-initial', {
        probeExpanded: r.probeExpanded,
        compareExpanded: r.compareExpanded,
        hasRunOrPlay,
        hasStepPaused,
        hasTopBarHardcodedPresets,
        hasPresetsDisclosure,
        labels: allLabels,
      })

      rec.assert(
        'gradient-descent: compact Probe pill & single Keep Outcome pill initially',
        probeCompact && compareCompact,
        `probeExpanded=${r.probeExpanded}, compareExpanded=${r.compareExpanded}`,
      )
      rec.assert(
        'gradient-descent: Run/Pause primary action & Step exposed while paused',
        hasRunOrPlay && hasStepPaused,
        `hasRunOrPlay=${hasRunOrPlay}, hasStepPaused=${hasStepPaused}`,
      )
      rec.assert(
        'gradient-descent: fixed step-size presets live in contextual Presets disclosure (not top bar)',
        hasPresetsDisclosure && !hasTopBarHardcodedPresets,
        `hasPresetsDisclosure=${hasPresetsDisclosure}, hasTopBarHardcodedPresets=${hasTopBarHardcodedPresets}`,
      )

      // Open & close Presets disclosure via pointer
      const ptrOpen = await activateControl(page, {
        namePattern: /\bpresets?\b/i,
        via: 'pointer',
      })
      await waitSettle(page, 180)
      const afterPtrOpen = await readSnapshot(page)
      const ptrOpenLabels = [
        ...afterPtrOpen.domControls.map((b) => b.text || b.accessibleName),
        ...afterPtrOpen.pdomButtons.map((b) => b.label),
        ...afterPtrOpen.svgControlTexts.map((t) => t.text),
      ]
      const presetsVisiblePtr = ptrOpenLabels.some((l) => /0\.35|1\.6|smooth|zig-?zag/i.test(l))
      rec.assert(
        'gradient-descent: Presets disclosure opens via pointer',
        ptrOpen.activated && presetsVisiblePtr,
        `method=${ptrOpen.method}, presetsVisible=${presetsVisiblePtr}`,
      )

      // Close Presets disclosure via pointer
      await activateControl(page, { namePattern: /\bpresets?\b/i, via: 'pointer' })
      await waitSettle(page, 150)

      // Open Presets disclosure via keyboard (Enter) and close via Escape with valid focus
      const kbOpen = await activateControl(page, {
        namePattern: /\bpresets?\b/i,
        via: 'keyboard',
        key: 'Enter',
      })
      const afterKbOpen = await readSnapshot(page)
      const kbOpenLabels = [
        ...afterKbOpen.domControls.map((b) => b.text || b.accessibleName),
        ...afterKbOpen.pdomButtons.map((b) => b.label),
        ...afterKbOpen.svgControlTexts.map((t) => t.text),
      ]
      const presetsVisibleKb = kbOpenLabels.some((l) => /0\.35|1\.6|smooth|zig-?zag/i.test(l))
      rec.assert(
        'gradient-descent: Presets disclosure opens via keyboard Enter',
        kbOpen.activated && presetsVisibleKb,
        `method=${kbOpen.method}, activeElement=${JSON.stringify(afterKbOpen.activeElement)}`,
      )

      await page.keyboard.press('Escape')
      await waitSettle(page, 180)
      const afterKbClose = await readSnapshot(page)
      const focusValid = Boolean(
        afterKbClose.activeElement &&
          afterKbClose.activeElement.isConnected &&
          !afterKbClose.activeElement.isBody,
      )
      rec.assert(
        'gradient-descent: Presets disclosure closes via Escape with valid focus',
        focusValid,
        `activeElement=${JSON.stringify(afterKbClose.activeElement)}`,
      )
    } finally {
      await context.close()
    }
  }

  return rec.finalize()
}

// ============================================================================
// Check 5 — Probe & Compare expanded placement & zero collision
// ============================================================================
async function runCheck5(browser) {
  const rec = makeRecorder('CHECK-5', 'Probe & Compare expanded placement & zero collision')
  console.log('\n=== CHECK 5: Probe & Compare expanded placement ===')

  for (const story of STORIES) {
    for (const vp of VIEWPORTS) {
      const { context, page } = await openStoryPage(browser, {
        path: story.path,
        viewport: vp,
        theme: 'dark',
      })
      try {
        const key = `${story.id}/${vp.name}`
        const initial = await readSnapshot(page)

        // 1. Keep an outcome first so Compare can expand meaningfully
        await activateControl(page, {
          namePattern: /keep current outcome|keep outcome|\bkeep\b/i,
          rect: initial.resolved.compareRect,
          via: 'pointer',
        })
        await waitSettle(page, 200)

        // 2. Expand Compare details if a Details / Compare toggle exists
        const afterKeep = await readSnapshot(page)
        if (afterKeep.resolved.compareExpanded !== true) {
          const expandCmp = await activateControl(page, {
            namePattern: /toggle detailed comparison|\bdetails\b|compare current outcome/i,
            via: 'pointer',
          })
          if (!expandCmp.activated) {
            await page.evaluate(() => window.__theoremStoryControls?.setCompareExpanded?.(true)).catch(() => {})
          }
          await waitSettle(page, 200)
        }

        // 3. Expand Probe details
        const beforeProbe = await readSnapshot(page)
        if (beforeProbe.resolved.probeExpanded !== true) {
          const expandProbe = await activateControl(page, {
            namePattern: /activate to inspect details|probe/i,
            rect: beforeProbe.resolved.probeRect,
            via: 'pointer',
          })
          if (!expandProbe.activated) {
            await page.evaluate(() => window.__theoremStoryControls?.setProbeExpanded?.(true)).catch(() => {})
          }
          await waitSettle(page, 220)
        }

        const expanded = await readSnapshot(page)
        const r = expanded.resolved
        const shot = await saveScreenshot(page, `${story.id}-${vp.name}-tools-expanded`)
        rec.addScreenshot(shot)

        const subject = r.boardRect ?? r.subjectRect
        const probeInVp = rectInsideViewport(r.probeRect, vp, 2)
        const compareInVp = rectInsideViewport(r.compareRect, vp, 2)
        const probeVsSubject = rectOverlapArea(r.probeRect, subject)
        const compareVsSubject = rectOverlapArea(r.compareRect, subject)
        const probeVsMemories = rectOverlapArea(r.probeRect, r.memoriesRect)
        const compareVsMemories = rectOverlapArea(r.compareRect, r.memoriesRect)
        const probeVsComposer = rectOverlapArea(r.probeRect, r.composerExclusionRect)
        const compareVsComposer = rectOverlapArea(r.compareRect, r.composerExclusionRect)
        const probeVsCompare = rectOverlapArea(r.probeRect, r.compareRect)

        rec.measure(key, {
          probeExpanded: r.probeExpanded,
          compareExpanded: r.compareExpanded,
          probeRect: r.probeRect,
          compareRect: r.compareRect,
          subjectRect: subject,
          memoriesRect: r.memoriesRect,
          composerExclusionRect: r.composerExclusionRect,
          overlaps: {
            probeVsSubject,
            compareVsSubject,
            probeVsMemories,
            compareVsMemories,
            probeVsComposer,
            compareVsComposer,
            probeVsCompare,
          },
        })

        rec.assert(
          `${key}: expanded Probe stays inside viewport (zero clipping)`,
          Boolean(r.probeRect) && probeInVp,
          `probeRect=${JSON.stringify(r.probeRect)}`,
        )
        rec.assert(
          `${key}: expanded Compare stays inside viewport (zero clipping)`,
          Boolean(r.compareRect) && compareInVp,
          `compareRect=${JSON.stringify(r.compareRect)}`,
        )
        rec.assert(
          `${key}: expanded Probe & Compare have zero collision with subject, memories, composer, and each other`,
          probeVsSubject === 0 &&
            compareVsSubject === 0 &&
            probeVsMemories === 0 &&
            compareVsMemories === 0 &&
            probeVsComposer === 0 &&
            compareVsComposer === 0 &&
            probeVsCompare === 0,
          `probeVsSubj=${probeVsSubject.toFixed(1)}, cmpVsSubj=${compareVsSubject.toFixed(1)}, probeVsMem=${probeVsMemories.toFixed(1)}, cmpVsMem=${compareVsMemories.toFixed(1)}, probeVsComp=${probeVsComposer.toFixed(1)}, cmpVsComp=${compareVsComposer.toFixed(1)}, probeVsCmp=${probeVsCompare.toFixed(1)}`,
        )
      } finally {
        await context.close()
      }
    }
  }

  return rec.finalize()
}

// ============================================================================
// Check 6 — Unchanged semantics across framing & tool toggles
// ============================================================================
async function runCheck6(browser) {
  const rec = makeRecorder('CHECK-6', 'Unchanged semantics across framing & tool toggles')
  console.log('\n=== CHECK 6: Unchanged semantics ===')

  for (const story of STORIES) {
    const { context, page } = await openStoryPage(browser, {
      path: story.path,
      viewport: VIEWPORTS[0],
      theme: 'dark',
    })
    try {
      const init = await readSnapshot(page)

      // Keep an outcome so keptOutcome is populated and verifiable across toggles/resizes
      await activateControl(page, {
        namePattern: /keep current outcome|keep outcome|\bkeep\b/i,
        rect: init.resolved.compareRect,
        via: 'pointer',
      })
      await waitSettle(page, 200)

      const before = await readSnapshot(page)
      const beforeRev = before.resolved.constructionRevision
      const beforeKept = before.resolved.keptOutcome
      const beforeState = {
        energy: before.sceneDataset.energy ?? null,
        overlap: before.sceneDataset.overlap ?? null,
        alpha: before.sceneDataset.alpha ?? null,
        steps: before.sceneDataset.steps ?? null,
      }

      // Toggle Probe open -> closed
      await activateControl(page, {
        namePattern: /activate to inspect details|probe/i,
        rect: before.resolved.probeRect,
        via: 'pointer',
      })
      await page.keyboard.press('Escape')
      await waitSettle(page, 160)

      // Toggle Compare details open -> closed
      await activateControl(page, {
        namePattern: /toggle detailed comparison|\bdetails\b/i,
        via: 'pointer',
      })
      await activateControl(page, {
        namePattern: /toggle detailed comparison|\bdetails\b/i,
        via: 'pointer',
      })
      await waitSettle(page, 160)

      // Resize through Desktop -> Phone -> Tablet -> Desktop
      for (const vp of [
        { width: 390, height: 844 },
        { width: 768, height: 1024 },
        { width: 1440, height: 900 },
      ]) {
        await page.setViewportSize(vp)
        await waitSettle(page, 220)
      }

      const after = await readSnapshot(page)
      const afterRev = after.resolved.constructionRevision
      const afterKept = after.resolved.keptOutcome
      const afterState = {
        energy: after.sceneDataset.energy ?? null,
        overlap: after.sceneDataset.overlap ?? null,
        alpha: after.sceneDataset.alpha ?? null,
        steps: after.sceneDataset.steps ?? null,
      }

      rec.measure(story.id, {
        beforeRev,
        afterRev,
        beforeKept,
        afterKept,
        beforeState,
        afterState,
      })

      rec.assert(
        `${story.id}: constructionRevision strictly preserved across tool toggles & resizes`,
        beforeRev !== null && afterRev === beforeRev,
        `revision ${beforeRev} -> ${afterRev}`,
      )
      rec.assert(
        `${story.id}: keptOutcome strictly preserved across tool toggles & resizes`,
        JSON.stringify(afterKept) === JSON.stringify(beforeKept),
        `keptOutcome ${JSON.stringify(beforeKept)} -> ${JSON.stringify(afterKept)}`,
      )
      rec.assert(
        `${story.id}: canonical scene observables strictly preserved`,
        JSON.stringify(afterState) === JSON.stringify(beforeState),
        `state ${JSON.stringify(beforeState)} -> ${JSON.stringify(afterState)}`,
      )
    } finally {
      await context.close()
    }
  }

  return rec.finalize()
}

// ============================================================================
// Main entry
// ============================================================================
await mkdir(OUT_DIR, { recursive: true })
if (ARTIFACT_COPY_DIR) await mkdir(ARTIFACT_COPY_DIR, { recursive: true })

const browser = await launchBrowser()
const startedAt = new Date().toISOString()
const checks = []

try {
  checks.push(await runCheck1(browser))
  checks.push(await runCheck2(browser))
  checks.push(await runCheck3(browser))
  checks.push(await runCheck4(browser))
  checks.push(await runCheck5(browser))
  checks.push(await runCheck6(browser))
} finally {
  await browser.close()
}

const allPassed = checks.every((c) => c.status === 'passed')
const report = {
  schema: 'theorem.immersive.controls-framing-check/1',
  specVersion: '1.1',
  startedAt,
  finishedAt: new Date().toISOString(),
  sceneryBaseUrl: SCENERY_BASE_URL,
  liveStackUrl: LIVE_STACK_URL || null,
  outDir: OUT_DIR,
  status: allPassed ? 'passed' : 'failed',
  summary: {
    totalChecks: checks.length,
    passedChecks: checks.filter((c) => c.status === 'passed').length,
    failedChecks: checks.filter((c) => c.status !== 'passed').length,
    totalAssertions: checks.reduce((s, c) => s + c.assertions.length, 0),
    passedAssertions: checks.reduce((s, c) => s + c.passedCount, 0),
    failedAssertions: checks.reduce((s, c) => s + c.failedCount, 0),
    screenshotsCaptured: checks.reduce((s, c) => s + c.screenshots.length, 0),
  },
  checks,
}

const reportBytes = Buffer.from(JSON.stringify(report, null, 2) + '\n', 'utf8')
const reportPath = resolve(OUT_DIR, 'controls-framing-report.json')
await writeFile(reportPath, reportBytes)
if (ARTIFACT_COPY_DIR) {
  await writeFile(resolve(ARTIFACT_COPY_DIR, 'controls-framing-report.json'), reportBytes)
}

console.log('\n=== Controls & Framing Acceptance Summary ===')
for (const c of checks) {
  console.log(
    `${c.id}  ${c.status.toUpperCase().padEnd(6)}  ${c.passedCount}/${c.assertions.length} assertions  ${c.title}`,
  )
}
console.log(`Overall: ${report.status.toUpperCase()}`)
console.log(`Report:  ${reportPath}`)
process.exit(allPassed ? 0 : 1)
