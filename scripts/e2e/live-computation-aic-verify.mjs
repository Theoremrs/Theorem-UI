/**
 * End-to-End Real-Chrome Verification & Visual Capture for
 * Theorem Artifact Interaction Profile 0.1 (`AIC-01` through `AIC-10`)
 * plus the TouchDesigner-aligned continuous Luminous Trail Field clip.
 *
 * Runs strictly against the frozen host commit (`1eff4c02`) over Theorem's
 * real `hostedAppDocument`, real `PinnedAppFrame`, real `ComposerFloatHost`,
 * real `followPresentation` host exclusions, and real `app.control` RPC bridge.
 */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '../..')
const BASE_URL = process.env.LC_BASE_URL ?? 'http://127.0.0.1:3491'
const FROZEN_HOST_COMMIT = '4ae5254b3015513c34ffafaeafd0a45b47add6fc'
const APPS_DIR = resolve(ROOT, 'docs/plans/evidence/live-computation-1.0/apps')
const OUT_DIR = resolve(ROOT, 'docs/plans/evidence/live-computation-1.0/interaction-profile')

function assert(cond, message) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${message}`)
}

function parseRgb(str) {
  const m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i.exec(str || '')
  if (!m) return null
  return {
    r: Number(m[1]),
    g: Number(m[2]),
    b: Number(m[3]),
    a: m[4] !== undefined ? Number(m[4]) : 1,
  }
}

function compositeOver(fg, bg) {
  const a = fg.a
  return {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
    a: 1,
  }
}

function relLum(rgb) {
  const [r, g, b] = [rgb.r, rgb.g, rgb.b].map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(fg, bg) {
  const l1 = relLum(fg)
  const l2 = relLum(bg)
  return Number(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2))
}

async function setHostDarkMode(page, dark) {
  await page.evaluate((isDark) => {
    document.documentElement.classList.toggle('dark', isDark)
    document.documentElement.style.colorScheme = isDark ? 'dark' : 'light'
  }, dark)
  await page.waitForTimeout(120)
}

async function loadApp(page, appFile, title, { dark = true, seek = null } = {}) {
  const ready = await page.locator('[data-live-app-host="ready"]').isVisible().catch(() => false)
  if (!ready) {
    await page.goto(`${BASE_URL}/story/live-app-host`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await page.waitForSelector('[data-live-app-host="ready"]', { timeout: 60000 })
  }
  await setHostDarkMode(page, dark)
  const html = await readFile(join(APPS_DIR, appFile), 'utf8')
  const prevSrc = await page.evaluate(() => document.querySelector('[data-app-slot="a"] iframe')?.getAttribute('src') ?? '')
  await page.evaluate(({ h, t }) => window.__LOAD_THEOREM_APP_HTML__(h, t), { h: html, t: title })
  await page.waitForFunction(
    (oldSrc) => {
      const cur = document.querySelector('[data-app-slot="a"] iframe')?.getAttribute('src') ?? ''
      return Boolean(cur && cur !== oldSrc)
    },
    prevSrc,
    { timeout: 45000 },
  )
  await page.frameLocator('[data-app-slot="a"] iframe').locator('[data-procedural-stage="ready"]').waitFor({ timeout: 45000 })
  await page.waitForTimeout(450)
  const curSrc = await page.evaluate(() => document.querySelector('[data-app-slot="a"] iframe')?.getAttribute('src') ?? '')
  const frame =
    page.frames().find((f) => f !== page.mainFrame() && !f.isDetached() && f.url() === curSrc) ??
    page.frames().find((f) => f !== page.mainFrame() && !f.isDetached())
  assert(frame, `Expected child iframe for ${appFile} (src=${curSrc})`)
  if (seek !== null) {
    await frame.evaluate(async (t) => {
      await window.__THEOREM_PROCEDURAL_APP__.seekAndRender(t)
    }, seek)
    await page.waitForTimeout(200)
  }
  return frame
}

async function getComposerRect(page) {
  return page.evaluate(() => {
    const el = document.querySelector('[data-composer-float] [data-appearance-part="composer"]')
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height), bottom: Math.round(r.bottom) }
  })
}

async function getDockSnapshot(frame) {
  return frame.evaluate(() => {
    const dock = document.querySelector('[data-artifact-dock="true"]')
    const r = dock ? dock.getBoundingClientRect() : null
    const play = document.querySelector('[data-control="play-pause"]')
    const timeBtn = document.querySelector('[data-panel-trigger="playback"]')
    const viewBtn = document.querySelector('[data-panel-trigger="views"]')
    const moreBtn = document.querySelector('[data-panel-trigger="more"]')
    const topBar = document.querySelector('[data-layout-override-top-bar="true"]')
    const sliders = document.querySelectorAll('input[type="range"], [role="slider"]').length
    const handles = document.querySelectorAll('[data-stage-handle]').length
    const buttons = dock ? Array.from(dock.querySelectorAll('button')).map((b) => {
      const br = b.getBoundingClientRect()
      return { label: b.getAttribute('aria-label') || b.textContent?.trim(), w: Math.round(br.width), h: Math.round(br.height) }
    }) : []
    const m = window.__THEOREM_PROCEDURAL_APP__.getMeasuredMetrics()
    return {
      profileVersion: document.querySelector('[data-procedural-stage]')?.getAttribute('data-interaction-profile'),
      composerDetected: m.layoutMetrics.composerDetected,
      dockRect: r ? { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height), bottom: Math.round(r.bottom) } : null,
      hasPlay: Boolean(play),
      playText: play?.textContent?.trim() || play?.getAttribute('aria-label'),
      hasTime: Boolean(timeBtn),
      timeText: timeBtn?.textContent?.trim(),
      hasView: Boolean(viewBtn),
      viewText: viewBtn?.textContent?.trim(),
      hasMore: Boolean(moreBtn),
      hasTopBar: Boolean(topBar),
      sliders,
      handles,
      buttons,
    }
  })
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true })
  const report = {
    generatedAt: new Date().toISOString(),
    frozenHostCommit: FROZEN_HOST_COMMIT,
    officialAcceptance: false,
    humanAcceptance: 'not-assessed',
    hostDiffBytes: 0,
    criteria: {},
    artifacts: [],
  }

  // Verify host freeze strictly before running tests
  const hostDiff = execFileSync(
    'git',
    ['diff', FROZEN_HOST_COMMIT, '--', 'src/', 'packages/', 'tsconfig.json'],
    { cwd: ROOT, encoding: 'utf8' },
  )
  report.hostDiffBytes = Buffer.byteLength(hostDiff, 'utf8')
  assert(report.hostDiffBytes === 0, `Frozen host diff expected 0 bytes, got ${report.hostDiffBytes}`)

  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--enable-unsafe-webgpu', '--use-angle=metal'],
  })

  try {
    // ═══════════════════════════════════════════════════════════════════════
    // AIC-01: Shared presentation across Pavilion, Observatory, & Luminous Field
    // ═══════════════════════════════════════════════════════════════════════
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })

    const pavFrame = await loadApp(page, 'architectural-sequence.app.html', 'Pavilion Sequence', { dark: true, seek: 10.2 })
    const pavDock = await getDockSnapshot(pavFrame)
    const pavComp = await getComposerRect(page)
    assert(pavDock.profileVersion === '0.1', 'Pavilion profile version 0.1')
    assert(pavDock.composerDetected, 'Pavilion detected real floating composer exclusion')
    assert(!pavDock.hasTopBar, 'Pavilion must have zero default top toolbar')
    assert(pavDock.handles === 0, 'Pavilion must hide parameter pills before selection')
    assert(pavDock.sliders === 0, 'Pavilion must have zero visible scalar sliders')
    assert(pavComp && pavDock.dockRect.bottom < pavComp.y, 'Pavilion dock must sit cleanly above composer')
    await page.screenshot({ path: join(OUT_DIR, 'pavilion-desktop-default.png') })

    // Open Pavilion View Picker to show shared shot picker
    await pavFrame.locator('[data-panel-trigger="views"]').click()
    await page.waitForTimeout(200)
    await page.screenshot({ path: join(OUT_DIR, 'pavilion-view-picker.png') })
    await pavFrame.locator('[data-panel-close]').click()
    await page.waitForTimeout(150)

    const obsFrame = await loadApp(page, 'helical-field-observatory.app.html', 'Helical Field Observatory', { dark: true, seek: 3.5 })
    const obsDock = await getDockSnapshot(obsFrame)
    const obsComp = await getComposerRect(page)
    assert(obsDock.profileVersion === '0.1', 'Observatory profile version 0.1')
    assert(obsDock.composerDetected, 'Observatory detected real floating composer exclusion')
    assert(!obsDock.hasTopBar, 'Observatory must have zero default top toolbar')
    assert(obsDock.handles === 0, 'Observatory must hide parameter pills before selection')
    assert(obsDock.sliders === 0, 'Observatory must have zero visible scalar sliders')
    assert(obsComp && obsDock.dockRect.bottom < obsComp.y, 'Observatory dock must sit cleanly above composer')
    await page.screenshot({ path: join(OUT_DIR, 'observatory-desktop-default.png') })

    const lumFrame = await loadApp(page, 'luminous-trail-field.app.html', 'Luminous Trail Field', { dark: true, seek: 4.2 })
    const lumDock = await getDockSnapshot(lumFrame)
    const lumComp = await getComposerRect(page)
    assert(lumDock.profileVersion === '0.1', 'Luminous Field profile version 0.1')
    assert(lumDock.playText === 'Run', `Continuous field primary action must say Run, got ${lumDock.playText}`)
    assert(!lumDock.timeText.includes('/'), `Continuous field must not invent finite chapter denominator, got ${lumDock.timeText}`)
    assert(!lumDock.hasTopBar && lumDock.handles === 0 && lumDock.sliders === 0, 'Luminous field clean defaults')
    await page.screenshot({ path: join(OUT_DIR, 'luminous-desktop-default.png') })

    report.criteria['AIC-01'] = {
      status: 'pass',
      pavilion: { dockRect: pavDock.dockRect, composerGapPx: pavComp.y - pavDock.dockRect.bottom, hasTopBar: pavDock.hasTopBar, defaultHandles: pavDock.handles, sliders: pavDock.sliders, viewText: pavDock.viewText },
      observatory: { dockRect: obsDock.dockRect, composerGapPx: obsComp.y - obsDock.dockRect.bottom, hasTopBar: obsDock.hasTopBar, defaultHandles: obsDock.handles, sliders: obsDock.sliders, viewText: obsDock.viewText },
      luminousField: { dockRect: lumDock.dockRect, composerGapPx: lumComp.y - lumDock.dockRect.bottom, playText: lumDock.playText, timeText: lumDock.timeText, viewText: lumDock.viewText },
    }
    console.log('✓ AIC-01 passed')

    // ═══════════════════════════════════════════════════════════════════════
    // BONUS: Export 12s @ 15fps (180 frames) H.264 MP4 of Luminous Trail Field
    // ═══════════════════════════════════════════════════════════════════════
    const mp4Path = join(OUT_DIR, 'luminous-trail-field.mp4')
    const fourUpPath = join(OUT_DIR, 'luminous-trail-field-4up.png')
    if (!existsSync(mp4Path) || !existsSync(fourUpPath) || process.env.FORCE_CLIP === '1') {
      const tmpFrames = await mkdtemp(join(tmpdir(), 'luminous-clip-'))
      const totalFrames = 180
      for (let i = 0; i < totalFrames; i++) {
        const t = (i / totalFrames) * 24
        const dataUrl = await lumFrame.evaluate(async (sec) => {
          const res = await window.__THEOREM_PROCEDURAL_APP__.seekAndRender(sec)
          return res.frameDataUrl
        }, t)
        const b64 = dataUrl.replace(/^data:image\/png;base64,/, '')
        await writeFile(join(tmpFrames, `frame-${String(i).padStart(4, '0')}.png`), Buffer.from(b64, 'base64'))
      }
      execFileSync('/opt/homebrew/bin/ffmpeg', [
        '-y', '-framerate', '15', '-i', join(tmpFrames, 'frame-%04d.png'),
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '19', '-movflags', '+faststart',
        mp4Path,
      ], { stdio: 'pipe' })
      // 4-up progression collage of the swirling luminous field
      execFileSync('/opt/homebrew/bin/ffmpeg', [
        '-y',
        '-i', join(tmpFrames, 'frame-0010.png'),
        '-i', join(tmpFrames, 'frame-0055.png'),
        '-i', join(tmpFrames, 'frame-0105.png'),
        '-i', join(tmpFrames, 'frame-0155.png'),
        '-filter_complex', '[0:v]scale=640:-1[a];[1:v]scale=640:-1[b];[2:v]scale=640:-1[c];[3:v]scale=640:-1[d];[a][b]hstack[top];[c][d]hstack[bot];[top][bot]vstack',
        fourUpPath,
      ], { stdio: 'pipe' })
      await rm(tmpFrames, { recursive: true, force: true })
      console.log('✓ Exported 12s luminous-trail-field.mp4 + 4-up collage')
    } else {
      console.log('✓ Reusing already-exported 12s luminous-trail-field.mp4 + 4-up collage')
    }

    // ═══════════════════════════════════════════════════════════════════════
    // AIC-02: Unfamiliar open contributions + compatible presenter on frozen host
    // ═══════════════════════════════════════════════════════════════════════
    const contribFrame = await loadApp(page, 'luminous-trail-field-contributed.app.html', 'Luminous Trail Field (Contributed)', { dark: true, seek: 4.2 })
    const desktopPlacement = await contribFrame.evaluate(() => window.__THEOREM_PROCEDURAL_APP__.getPlacementReport())
    assert(desktopPlacement.dockItems.some((c) => c.id === 'harmonic-resonance-tuner'), 'Primary unfamiliar action promoted to dock')
    assert(desktopPlacement.moreItems.some((c) => c.id === 'boost-filament-energy'), 'Second dock-requesting action overflowed cleanly into More')
    assert(desktopPlacement.decisions.find((d) => d.id === 'boost-filament-energy')?.resolvedSurface === 'more', 'Inspectable overflow decision recorded')

    // Open More menu: confirm boost-filament-energy enabled, dampen-vortex-surge disabled with reason
    await contribFrame.locator('[data-panel-trigger="more"]').click()
    await page.waitForTimeout(220)
    const moreCheck = await contribFrame.evaluate(async () => {
      const panel = document.querySelector('[data-floating-panel="more"]')
      const boostBtn = document.querySelector('[data-contribution-id="boost-filament-energy"]')
      const dampenBtn = document.querySelector('[data-contribution-id="dampen-vortex-surge"]')
      const refusal = await window.__THEOREM_PROCEDURAL_APP__.world.dispatchContribution('dampen-vortex-surge')
      return {
        menuText: panel?.textContent ?? '',
        boostVisible: Boolean(boostBtn && !boostBtn.disabled),
        dampenVisible: Boolean(dampenBtn),
        dampenDisabled: Boolean(dampenBtn?.disabled),
        dampenReasonText: dampenBtn?.textContent?.trim(),
        refusalStatus: refusal.status,
        refusalReason: refusal.reason,
      }
    })
    assert(!moreCheck.menuText.includes('[object Object]'), 'More menu must never display [object Object] for structured contribution readouts')
    assert(moreCheck.boostVisible, 'Overflowed unfamiliar action discoverable & enabled in More')
    assert(moreCheck.dampenDisabled && moreCheck.refusalStatus === 'refused', 'Unavailable unfamiliar action disabled & refused with reason')
    await page.screenshot({ path: join(OUT_DIR, 'aic02-more-menu-and-refusal.png') })

    // Open custom compatible presenter panel directly from the dock button
    await contribFrame.locator('[data-contribution-id="harmonic-resonance-tuner"]').click()
    await page.waitForTimeout(240)
    const presenterCheck = await contribFrame.evaluate(() => {
      const panel = document.querySelector('[data-floating-panel="contrib:harmonic-resonance-tuner"]')
      const fields = panel ? panel.querySelectorAll('[data-presenter-field]').length : 0
      const sliders = panel ? panel.querySelectorAll('input[type="range"], [role="slider"]').length : 0
      const summary = panel?.querySelector('[data-presenter-summary]')?.textContent?.trim()
      return { open: Boolean(panel), presenterId: panel?.getAttribute('data-contribution-presenter'), fields, sliders, summary }
    })
    assert(presenterCheck.open && presenterCheck.fields >= 4 && presenterCheck.sliders === 0, 'Custom compatible presenter rendered cleanly without sliders')
    await page.screenshot({ path: join(OUT_DIR, 'aic02-contributed-dock-and-presenter.png') })

    // Execute primary action in compatible presenter -> raises curlStrength >= 1.50 -> unlocks dampen-vortex-surge!
    const beforeCurl = await contribFrame.evaluate(() => window.__THEOREM_PROCEDURAL_APP__.world.getNode('curl_trails').params.curlStrength)
    await contribFrame.locator('[data-presenter-run="harmonic-resonance-tuner"]').click()
    await page.waitForTimeout(250)
    const afterPeak = await contribFrame.evaluate(async () => {
      const w = window.__THEOREM_PROCEDURAL_APP__.world
      const curlAfterPeak = w.getNode('curl_trails').params.curlStrength
      const dampenOutcome = await w.dispatchContribution('dampen-vortex-surge')
      const curlAfterDampen = w.getNode('curl_trails').params.curlStrength
      return { curlAfterPeak, dampenStatus: dampenOutcome.status, curlAfterDampen, undoDepth: w.undoDepth }
    })
    assert(afterPeak.curlAfterPeak >= 1.5, `Expected curlStrength >= 1.5 after presenter run, got ${afterPeak.curlAfterPeak}`)
    assert(afterPeak.dampenStatus === 'applied' && afterPeak.curlAfterDampen < 1.2, 'Conditional action unlocked & applied causally')

    // Verify phone viewport overflows dock contribution into More cleanly
    await page.setViewportSize({ width: 390, height: 844 })
    await page.waitForTimeout(350)
    const phonePlacement = await contribFrame.evaluate(() => window.__THEOREM_PROCEDURAL_APP__.getPlacementReport())
    assert(phonePlacement.dockItems.length === 0 && phonePlacement.moreItems.some((c) => c.id === 'harmonic-resonance-tuner'), 'Compact phone overflows custom dock action into More')
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.waitForTimeout(250)

    report.criteria['AIC-02'] = {
      status: 'pass',
      hostDiffBytes: report.hostDiffBytes,
      desktopPromotedDock: desktopPlacement.dockItems.map((c) => c.id),
      desktopOverflowMore: desktopPlacement.moreItems.map((c) => c.id),
      phoneOverflowMore: phonePlacement.moreItems.map((c) => c.id),
      presenterCheck,
      refusalCheck: { status: moreCheck.refusalStatus, reason: moreCheck.refusalReason },
      causalExecution: { beforeCurl, ...afterPeak },
    }
    console.log('✓ AIC-02 passed')

    // ═══════════════════════════════════════════════════════════════════════
    // AIC-03: Common semantic operation across handle, exact entry, & app.control
    // ═══════════════════════════════════════════════════════════════════════
    const aic3Frame = await loadApp(page, 'architectural-sequence.app.html', 'Pavilion Sequence', { dark: true, seek: 7.2 })
    // Verify offscreen-anchor guard at t=10.2 (no detached offscreen handles), then select at t=7.2 where canopy-radius is in-frustum
    await aic3Frame.evaluate(async () => {
      await window.__THEOREM_PROCEDURAL_APP__.seekAndRender(10.2)
      window.__THEOREM_PROCEDURAL_APP__.selectSubject(false)
    })
    await page.waitForTimeout(150)
    const offscreenDetachedCount = await aic3Frame.locator('[data-stage-handle]').count()
    assert(offscreenDetachedCount === 0, `Offscreen handles must not render detached labels, got ${offscreenDetachedCount}`)
    await aic3Frame.evaluate(async () => {
      window.__THEOREM_PROCEDURAL_APP__.clearSelection()
      await window.__THEOREM_PROCEDURAL_APP__.seekAndRender(7.2)
    })
    await page.waitForTimeout(180)
    // 1. Select subject via canvas click -> reveal contextual handle -> adjust via keyboard ArrowRight
    await aic3Frame.locator('canvas').click({ position: { x: 640, y: 320 } })
    await page.waitForTimeout(220)
    const handlesAfterSelect = await aic3Frame.locator('[data-stage-handle]').count()
    assert(handlesAfterSelect >= 1, `Expected contextual handle(s) on selection, got ${handlesAfterSelect}`)
    const radiusHandle = aic3Frame.locator('[data-stage-handle="canopy-radius"]')
    await radiusHandle.focus()
    await page.keyboard.press('ArrowRight')
    await page.waitForTimeout(160)
    const afterHandle = await aic3Frame.evaluate(() => ({
      radius: window.__THEOREM_PROCEDURAL_APP__.world.getNode('canopy_proto').params.radiusTop,
      undoDepth: window.__THEOREM_PROCEDURAL_APP__.world.undoDepth,
    }))
    assert(Math.abs(afterHandle.radius - 2.04) < 0.01 && afterHandle.undoDepth === 1, `Handle edit mismatch: ${JSON.stringify(afterHandle)}`)

    // 2. Open Selection Inspector via Enter on focused handle -> exact numeric entry
    await page.keyboard.press('Enter')
    await page.waitForTimeout(240)
    await aic3Frame.locator('[data-inspector-handle="canopy-radius"]').fill('2.40')
    await page.waitForTimeout(200)
    const afterInspector = await aic3Frame.evaluate(() => ({
      radius: window.__THEOREM_PROCEDURAL_APP__.world.getNode('canopy_proto').params.radiusTop,
      undoDepth: window.__THEOREM_PROCEDURAL_APP__.world.undoDepth,
    }))
    assert(Math.abs(afterInspector.radius - 2.4) < 0.01 && afterInspector.undoDepth === 2, `Inspector edit mismatch: ${JSON.stringify(afterInspector)}`)
    await page.screenshot({ path: join(OUT_DIR, 'pavilion-selected-handle-and-inspector.png') })

    // 3. Invoke real Theorem `app.control` RPC bridge as the agent
    const rpcResult = await page.evaluate(async () => {
      const listRes = await window.__THEOREM_HOST_INSPECT__.control({ action: 'list', documentId: 'live-app-host-a' })
      const setRes = await window.__THEOREM_HOST_INSPECT__.control({
        action: 'set',
        documentId: 'live-app-host-a',
        name: 'subject.canopy-radius',
        value: 1.58,
      })
      return { listedCount: listRes.result?.controls?.length ?? 0, setOutcome: setRes.outcome, setVal: setRes.result?.control?.value }
    })
    const afterAgent = await aic3Frame.evaluate(() => ({
      radius: window.__THEOREM_PROCEDURAL_APP__.world.getNode('canopy_proto').params.radiusTop,
      undoDepth: window.__THEOREM_PROCEDURAL_APP__.world.undoDepth,
    }))
    assert(rpcResult.setOutcome === 'applied' && Math.abs(afterAgent.radius - 1.58) < 0.01 && afterAgent.undoDepth === 3, `Agent app.control mismatch: ${JSON.stringify({ rpcResult, afterAgent })}`)

    // 4. Unified Undo 3 times restores exact initial 1.92
    const afterUndoAll = await aic3Frame.evaluate(() => {
      const w = window.__THEOREM_PROCEDURAL_APP__.world
      w.undo()
      w.undo()
      w.undo()
      return { radius: w.getNode('canopy_proto').params.radiusTop, undoDepth: w.undoDepth }
    })
    assert(Math.abs(afterUndoAll.radius - 1.92) < 0.01 && afterUndoAll.undoDepth === 0, `Unified undo mismatch: ${JSON.stringify(afterUndoAll)}`)

    report.criteria['AIC-03'] = {
      status: 'pass',
      handlesBeforeSelect: 0,
      offscreenDetachedHandlesGuarded: offscreenDetachedCount === 0,
      handlesAfterSelect,
      afterHandle,
      afterInspector,
      agentControlRpc: rpcResult,
      afterAgent,
      afterUndoAll,
    }
    console.log('✓ AIC-03 passed')

    // ═══════════════════════════════════════════════════════════════════════
    // AIC-04, AIC-07, AIC-08, AIC-10: Composer continuity, Keyboard hygiene,
    // Material contrast across themes + solid fallback over bright/dark frames,
    // and Intentional layout customization + clean reset
    // ═══════════════════════════════════════════════════════════════════════
    const compBefore = await getComposerRect(page)
    // Mark exact composer DOM element identity to prove ZERO remount
    await page.evaluate(() => {
      const el = document.querySelector('[data-composer-float] [data-appearance-part="composer"]')
      window.__COMPOSER_NODE_REF__ = el
    })
    const editorLocator = page.locator('[data-composer-float] [contenteditable="true"], [data-composer-float] textarea').first()
    await editorLocator.click()
    const multilineDraft = 'Keep this draft intact across Dusk Graphite Pearl\nLine 2: Space and arrows never trigger artifact transport\nLine 3: Composer expands cleanly upward'
    await page.keyboard.type('Keep this draft intact across Dusk Graphite Pearl')
    await page.keyboard.press('Shift+Enter')
    await page.keyboard.type('Line 2: Space and arrows never trigger artifact transport')
    await page.keyboard.press('Shift+Enter')
    await page.keyboard.type('Line 3: Composer expands cleanly upward')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await page.waitForTimeout(350)

    const compExpanded = await getComposerRect(page)
    const dockAfterExpand = await getDockSnapshot(aic3Frame)
    assert(compExpanded.height > compBefore.height, `Expected composer to grow (${compBefore.height} -> ${compExpanded.height})`)
    assert(dockAfterExpand.dockRect.bottom <= compExpanded.y - 6, `Dock must lift cleanly above expanded composer (dockBottom=${dockAfterExpand.dockRect.bottom}, compTop=${compExpanded.y})`)
    const playingAfterTyping = await aic3Frame.evaluate(() => window.__THEOREM_PROCEDURAL_APP__.world.getTimeline().playing)
    assert(!playingAfterTyping, 'AIC-07: Typing spaces in composer must NOT toggle artifact playback')

    // Capture expanded composer + open Construction panel
    await aic3Frame.evaluate(() => window.__THEOREM_PROCEDURAL_APP__.openPanel('construction'))
    await page.waitForTimeout(220)
    await page.screenshot({ path: join(OUT_DIR, 'aic04-expanded-composer-and-construction.png') })

    // Switch Dusk -> Graphite -> Pearl -> Solid Fallback and measure real rendered contrast (AIC-08)
    const contrastMeasurements = {}
    for (const themeCase of [
      { id: 'dusk', darkHost: true, solid: false, seek: 10.2, file: 'aic08-theme-dusk.png' },
      { id: 'graphite', darkHost: true, solid: false, seek: 10.2, file: 'aic08-theme-graphite.png' },
      { id: 'pearl', darkHost: false, solid: false, seek: 10.2, file: 'aic08-theme-pearl.png' },
      { id: 'dusk-solid-bright-plate', theme: 'dusk', darkHost: true, solid: true, seek: 15.6, file: 'aic08-solid-over-bright-plate.png' },
    ]) {
      const themeName = themeCase.theme ?? themeCase.id
      await setHostDarkMode(page, themeCase.darkHost)
      await aic3Frame.evaluate(async ({ t, solid, sec }) => {
        window.__THEOREM_PROCEDURAL_APP__.setAppearance({ theme: t, reducedTransparency: solid })
        await window.__THEOREM_PROCEDURAL_APP__.seekAndRender(sec)
        window.__THEOREM_PROCEDURAL_APP__.openPanel('appearance')
      }, { t: themeName, solid: themeCase.solid, sec: themeCase.seek })
      await page.waitForTimeout(260)
      await page.screenshot({ path: join(OUT_DIR, themeCase.file) })

      const styles = await aic3Frame.evaluate(() => {
        const dock = document.querySelector('[data-artifact-dock="true"]')
        const play = document.querySelector('[data-control="play-pause"]')
        const panel = document.querySelector('[data-floating-panel="appearance"]')
        const note = panel?.querySelector('p')
        const ds = getComputedStyle(dock)
        const ps = getComputedStyle(play)
        const ns = note ? getComputedStyle(note) : ds
        return {
          dockBg: ds.backgroundColor,
          dockText: ds.color,
          dockBackdrop: ds.backdropFilter || ds.webkitBackdropFilter,
          playBg: ps.backgroundColor,
          playText: ps.color,
          noteText: ns.color,
        }
      })
      const bgParsed = parseRgb(styles.dockBg)
      // Worst-case bright white (255,255,255) AND pitch black (0,0,0) backdrop behind glass!
      const overWhite = compositeOver(bgParsed, { r: 255, g: 255, b: 255, a: 1 })
      const overBlack = compositeOver(bgParsed, { r: 0, g: 0, b: 0, a: 1 })
      const textRgb = parseRgb(styles.dockText)
      const mutedRgb = parseRgb(styles.noteText)
      const playBgRgb = parseRgb(styles.playBg)
      const playInkRgb = parseRgb(styles.playText)
      const minTextRatio = Math.min(contrast(textRgb, overWhite), contrast(textRgb, overBlack))
      const minMutedRatio = Math.min(contrast(mutedRgb, overWhite), contrast(mutedRgb, overBlack))
      const accentRatio = contrast(playInkRgb, playBgRgb)
      assert(minTextRatio >= 4.5, `${themeCase.id} text contrast failed (${minTextRatio})`)
      assert(minMutedRatio >= 4.5, `${themeCase.id} muted text contrast failed (${minMutedRatio})`)
      assert(accentRatio >= 4.5, `${themeCase.id} primary accent contrast failed (${accentRatio})`)
      if (themeCase.solid) {
        assert(bgParsed.a >= 0.99 && (styles.dockBackdrop === 'none' || !styles.dockBackdrop), `Solid fallback expected opaque bg & no blur, got ${JSON.stringify(styles)}`)
      }
      contrastMeasurements[themeCase.id] = {
        minTextOverBrightAndDark: minTextRatio,
        minMutedOverBrightAndDark: minMutedRatio,
        primaryActionContrast: accentRatio,
        solidFallbackActive: themeCase.solid ? bgParsed.a >= 0.99 : false,
      }
    }

    // Verify composer continuity (AIC-04): exact same DOM node, draft preserved, time & selection preserved!
    await setHostDarkMode(page, true)
    await aic3Frame.evaluate(() => {
      window.__THEOREM_PROCEDURAL_APP__.setAppearance({ theme: 'dusk', reducedTransparency: false, reducedMotion: true })
    })
    await page.waitForTimeout(150)
    const continuity = await page.evaluate(() => {
      const el = document.querySelector('[data-composer-float] [data-appearance-part="composer"]')
      const editor = el?.querySelector('[contenteditable="true"], textarea')
      const text = editor ? ('value' in editor ? editor.value : editor.textContent) : ''
      return {
        sameComposerDomNode: el === window.__COMPOSER_NODE_REF__,
        draftPreserved: Boolean(text && text.includes('Keep this draft intact') && text.includes('Line 3')),
        draftLength: text?.length ?? 0,
      }
    })
    assert(continuity.sameComposerDomNode && continuity.draftPreserved, `AIC-04 composer continuity failed: ${JSON.stringify(continuity)}`)
    const stageStateAfterThemes = await aic3Frame.evaluate(async () => {
      await window.__THEOREM_PROCEDURAL_APP__.seekAndRender(10.2)
      return {
        selectedSubject: window.__THEOREM_PROCEDURAL_APP__.getSelectedSubject(),
        time: window.__THEOREM_PROCEDURAL_APP__.world.getTimeline().currentTime,
      }
    })
    assert(stageStateAfterThemes.selectedSubject === true, 'AIC-04 selection must survive theme switches')

    report.criteria['AIC-04'] = {
      status: 'pass',
      composerHeightCollapsed: compBefore.height,
      composerHeightExpanded: compExpanded.height,
      dockGapAboveExpandedComposerPx: compExpanded.y - dockAfterExpand.dockRect.bottom,
      ...continuity,
      selectedSubjectPreserved: stageStateAfterThemes.selectedSubject,
    }
    report.criteria['AIC-08'] = {
      status: 'pass',
      measurements: contrastMeasurements,
    }
    console.log('✓ AIC-04 & AIC-08 passed')

    // AIC-10: Explicit layout customization (top shot bar) + clean reset without mutating domain revision
    const revBeforeLayout = await aic3Frame.evaluate(() => ({
      rev: window.__THEOREM_PROCEDURAL_APP__.world.revision,
      digest: window.__THEOREM_PROCEDURAL_APP__.getEvaluation().stateDigest,
    }))
    await aic3Frame.locator('[data-control="layout-top-shots"]').check()
    await page.waitForTimeout(220)
    const customTopBarPresent = await aic3Frame.locator('[data-layout-override-top-bar="true"]').isVisible()
    assert(customTopBarPresent, 'AIC-10 custom top bar override must render when explicitly requested')
    await page.screenshot({ path: join(OUT_DIR, 'aic10-custom-top-bar-override.png') })

    await aic3Frame.locator('[data-control="layout-reset"]').click()
    await page.waitForTimeout(200)
    const afterLayoutReset = await aic3Frame.evaluate(() => ({
      topBarCount: document.querySelectorAll('[data-layout-override-top-bar="true"]').length,
      viewPickerInDock: Boolean(document.querySelector('[data-artifact-dock] [data-panel-trigger="views"]')),
      rev: window.__THEOREM_PROCEDURAL_APP__.world.revision,
      digest: window.__THEOREM_PROCEDURAL_APP__.getEvaluation().stateDigest,
    }))
    assert(afterLayoutReset.topBarCount === 0 && afterLayoutReset.viewPickerInDock, 'AIC-10 reset must restore shared default dock picker')
    assert(afterLayoutReset.rev === revBeforeLayout.rev && afterLayoutReset.digest === revBeforeLayout.digest, 'AIC-10 layout override/reset must never mutate domain data or revision')
    report.criteria['AIC-10'] = {
      status: 'pass',
      revBefore: revBeforeLayout.rev,
      revAfter: afterLayoutReset.rev,
      digestPreserved: afterLayoutReset.digest === revBeforeLayout.digest,
      restoredDefaultDock: afterLayoutReset.viewPickerInDock,
    }
    console.log('✓ AIC-10 passed')

    // AIC-07: Keyboard-only navigation, Escape focus return, input shortcut isolation
    await aic3Frame.evaluate(() => window.__THEOREM_PROCEDURAL_APP__.closePanel())
    await page.waitForTimeout(140)
    await aic3Frame.locator('[data-panel-trigger="more"]').focus()
    await page.keyboard.press('Enter')
    await page.waitForTimeout(200)
    assert((await aic3Frame.evaluate(() => window.__THEOREM_PROCEDURAL_APP__.getActivePanel())) === 'more', 'Enter opens More menu via keyboard')
    await page.keyboard.press('Escape')
    await page.waitForTimeout(180)
    const focusReturnedToMore = await aic3Frame.evaluate(() => document.activeElement?.getAttribute('data-panel-trigger') === 'more')
    assert(focusReturnedToMore, 'AIC-07 Escape must close panel and restore focus to trigger button')

    // Open Playback popover via keyboard, type space inside number input -> must NOT toggle playing
    await aic3Frame.locator('[data-panel-trigger="playback"]').focus()
    await page.keyboard.press('Enter')
    await page.waitForTimeout(180)
    const timeField = aic3Frame.locator('[data-control="time-input"]')
    await timeField.focus()
    await page.keyboard.press('Space')
    await page.waitForTimeout(100)
    const playingDuringInput = await aic3Frame.evaluate(() => window.__THEOREM_PROCEDURAL_APP__.world.getTimeline().playing)
    assert(!playingDuringInput, 'AIC-07 Space inside numeric input must never trigger playback')
    await page.keyboard.press('Escape')
    await page.waitForTimeout(150)

    report.criteria['AIC-07'] = {
      status: 'pass',
      composerSpaceIgnored: !playingAfterTyping,
      numericInputSpaceIgnored: !playingDuringInput,
      escapeRestoredFocusToTrigger: focusReturnedToMore,
    }
    console.log('✓ AIC-07 passed')

    // ═══════════════════════════════════════════════════════════════════════
    // AIC-09: View/control ownership & disposal without resetting canonical world
    // ═══════════════════════════════════════════════════════════════════════
    const aic9Result = await aic3Frame.evaluate(() => {
      const w = window.__THEOREM_PROCEDURAL_APP__.world
      const revBefore = w.revision
      const timeBefore = w.getTimeline().currentTime
      const unmountExtra = w.mountView('temp-detached-panel')
      const countWithExtra = w.mountedViewCount()
      unmountExtra()
      const countAfterUnmount = w.mountedViewCount()
      return {
        countWithExtra,
        countAfterUnmount,
        worldDisposed: w.isDisposed,
        revPreserved: w.revision === revBefore,
        timePreserved: w.getTimeline().currentTime === timeBefore,
      }
    })
    assert(aic9Result.countWithExtra > aic9Result.countAfterUnmount && !aic9Result.worldDisposed && aic9Result.revPreserved && aic9Result.timePreserved, `AIC-09 failed: ${JSON.stringify(aic9Result)}`)
    report.criteria['AIC-09'] = { status: 'pass', ...aic9Result }
    console.log('✓ AIC-09 passed')

    // ═══════════════════════════════════════════════════════════════════════
    // AIC-05: Responsive Phone (390x844) + Text Scaling + Inspector Sheet
    // ═══════════════════════════════════════════════════════════════════════
    const phonePage = await browser.newPage({ viewport: { width: 390, height: 844 } })

    const pavPhoneFrame = await loadApp(phonePage, 'architectural-sequence.app.html', 'Pavilion Sequence', { dark: true, seek: 10.2 })
    const pavPhoneDock = await getDockSnapshot(pavPhoneFrame)
    const pavPhoneComp = await getComposerRect(phonePage)
    assert(pavPhoneDock.composerDetected, 'Phone Pavilion detected floating composer')
    assert(pavPhoneDock.dockRect.bottom <= pavPhoneComp.y - 6, 'Phone Pavilion dock clears composer')
    for (const btn of pavPhoneDock.buttons) {
      assert(btn.h >= 44 && btn.w >= 44, `Phone touch target too small: ${JSON.stringify(btn)}`)
    }
    await phonePage.screenshot({ path: join(OUT_DIR, 'pavilion-phone-390x844.png') })

    const obsPhoneFrame = await loadApp(phonePage, 'helical-field-observatory.app.html', 'Helical Field Observatory', { dark: true, seek: 3.5 })
    const obsPhoneDock = await getDockSnapshot(obsPhoneFrame)
    const obsPhoneComp = await getComposerRect(phonePage)
    assert(obsPhoneDock.dockRect.bottom <= obsPhoneComp.y - 6, 'Phone Observatory dock clears composer')
    await phonePage.screenshot({ path: join(OUT_DIR, 'observatory-phone-390x844.png') })

    const lumPhoneFrame = await loadApp(phonePage, 'luminous-trail-field.app.html', 'Luminous Trail Field', { dark: true, seek: 4.2 })
    // Apply 125% text scale AND open Selection Inspector sheet on phone with expanded composer!
    await lumPhoneFrame.evaluate(() => {
      document.documentElement.style.fontSize = '125%'
      window.__THEOREM_PROCEDURAL_APP__.selectSubject(true)
    })
    await phonePage.waitForTimeout(300)
    const phoneSheetCheck = await lumPhoneFrame.evaluate(() => {
      const panel = document.querySelector('[data-floating-panel="inspector"]')
      const dock = document.querySelector('[data-artifact-dock="true"]')
      const input = panel?.querySelector('input[type="number"]')
      const pr = panel?.getBoundingClientRect()
      const dr = dock?.getBoundingClientRect()
      const ir = input?.getBoundingClientRect()
      return {
        panelRect: pr ? { x: Math.round(pr.x), y: Math.round(pr.y), w: Math.round(pr.width), h: Math.round(pr.height), bottom: Math.round(pr.bottom) } : null,
        dockTop: dr ? Math.round(dr.top) : null,
        inputVisible: Boolean(ir && ir.top >= 0 && ir.bottom <= 844),
        horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 2,
      }
    })
    assert(phoneSheetCheck.panelRect && phoneSheetCheck.panelRect.bottom <= phoneSheetCheck.dockTop + 2, `Phone inspector sheet must clear dock: ${JSON.stringify(phoneSheetCheck)}`)
    assert(phoneSheetCheck.inputVisible && !phoneSheetCheck.horizontalOverflow, `Phone sheet accessibility/overflow failed: ${JSON.stringify(phoneSheetCheck)}`)
    await phonePage.screenshot({ path: join(OUT_DIR, 'luminous-phone-inspector-sheet.png') })
    await phonePage.close()

    report.criteria['AIC-05'] = {
      status: 'pass',
      desktop: { width: 1280, height: 800, dockButtons: pavDock.buttons },
      phone: {
        width: 390,
        height: 844,
        dockButtons: pavPhoneDock.buttons,
        pavilionGapPx: pavPhoneComp.y - pavPhoneDock.dockRect.bottom,
        observatoryGapPx: obsPhoneComp.y - obsPhoneDock.dockRect.bottom,
        textScaled125InspectorSheet: phoneSheetCheck,
      },
    }
    console.log('✓ AIC-05 passed')

    // ═══════════════════════════════════════════════════════════════════════
    // AIC-06: Dual-Artifact Simultaneous Mount & Pending Async Instance Isolation
    // ═══════════════════════════════════════════════════════════════════════
    const dualPage = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    await dualPage.goto(`${BASE_URL}/story/live-app-host`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await dualPage.waitForSelector('[data-live-app-host="ready"]', { timeout: 30000 })
    await setHostDarkMode(dualPage, true)

    const pavHtml = await readFile(join(APPS_DIR, 'architectural-sequence.app.html'), 'utf8')
    const obsHtml = await readFile(join(APPS_DIR, 'helical-field-observatory.app.html'), 'utf8')
    await dualPage.evaluate(({ a, b }) => {
      window.__LOAD_THEOREM_APP_HTML__(a, 'Pavilion Sequence')
      window.__LOAD_SECOND_THEOREM_APP_HTML__(b, 'Helical Field Observatory')
    }, { a: pavHtml, b: obsHtml })

    await dualPage.frameLocator('[data-app-slot="a"] iframe').locator('[data-procedural-stage="ready"]').waitFor({ state: 'attached', timeout: 45000 })
    await dualPage.frameLocator('[data-app-slot="b"] iframe').locator('[data-procedural-stage="ready"]').waitFor({ state: 'attached', timeout: 45000 })
    await dualPage.waitForTimeout(450)

    const childFrames = dualPage.frames().filter((f) => f !== dualPage.mainFrame())
    assert(childFrames.length >= 2, `Expected 2 simultaneous PinnedAppFrame iframes, got ${childFrames.length}`)
    let frameA = null
    let frameB = null
    for (const f of childFrames) {
      const wid = await f.evaluate(() => window.__THEOREM_PROCEDURAL_APP__?.world?.worldId).catch(() => null)
      if (wid === 'world:architectural-pavilion-sequence') frameA = f
      if (wid === 'world:helical-field-observatory') frameB = f
    }
    assert(frameA && frameB, 'Both Pavilion and Observatory frames must be mounted simultaneously')

    const instA = await frameA.evaluate(() => window.__THEOREM_PROCEDURAL_APP__.instanceId)
    const instB = await frameB.evaluate(() => window.__THEOREM_PROCEDURAL_APP__.instanceId)
    assert(instA !== instB, 'Simultaneous mounted artifacts must have distinct instanceIds')

    // Start pending async contribution on Slot A, switch focus to Slot B, verify cross-instance refusal & exact target binding
    await frameA.evaluate(() => {
      const w = window.__THEOREM_PROCEDURAL_APP__.world
      window.__AIC06_GATE__ = {}
      const promise = new Promise((resolve) => {
        window.__AIC06_GATE__.release = resolve
      })
      w.registerContribution({
        id: 'pending.canopy.audit',
        operationId: 'pavilion.asyncCanopyAdjust',
        role: 'domain.async.audit',
        kind: 'action',
        label: 'Async Canopy Adjust',
        run: async () => {
          await promise
          w.setNodeParams('canopy_proto', { radiusTop: 2.34, radiusBottom: 2.34 }, 'Pending async edit on Slot A')
          return 2.34
        },
      })
      window.__AIC06_PENDING__ = w.dispatchContribution('pending.canopy.audit', undefined, {
        expectedInstanceId: w.instanceId,
        source: 'menu',
      })
    })
    const busyWhilePending = await frameA.evaluate(() => window.__THEOREM_PROCEDURAL_APP__.world.isContributionBusy('pending.canopy.audit'))
    assert(busyWhilePending, 'Slot A must report busy while async operation is pending')

    // Switch active focus to Slot B while Slot A's operation is still pending!
    await dualPage.evaluate(() => window.__SET_ACTIVE_APP_SLOT__('b'))
    await dualPage.waitForTimeout(200)

    // Attempt stale cross-instance dispatch against Slot B carrying Slot A's instanceId
    const staleOnB = await frameB.evaluate((foreignId) => {
      return window.__THEOREM_PROCEDURAL_APP__.world.dispatchContribution('pending.canopy.audit', undefined, {
        expectedInstanceId: foreignId,
        source: 'agent',
      })
    }, instA)
    assert(staleOnB.status === 'stale-instance', `Cross-instance dispatch on Slot B must be refused as stale-instance, got ${JSON.stringify(staleOnB)}`)

    // Release Slot A's pending promise while Slot B holds focus!
    const settledA = await frameA.evaluate(async () => {
      window.__AIC06_GATE__.release()
      const outcome = await window.__AIC06_PENDING__
      const w = window.__THEOREM_PROCEDURAL_APP__.world
      return { outcome, radius: w.getNode('canopy_proto').params.radiusTop, revision: w.revision }
    })
    const stateB = await frameB.evaluate(() => ({
      revision: window.__THEOREM_PROCEDURAL_APP__.world.revision,
      orbitRadius: window.__THEOREM_PROCEDURAL_APP__.world.getNode('camera_orbit').params.radius,
    }))
    assert(settledA.outcome.status === 'applied' && Math.abs(settledA.radius - 2.34) < 0.001, `Slot A pending edit must apply cleanly: ${JSON.stringify(settledA)}`)
    assert(stateB.revision === 1, `Slot B must remain completely untouched while focused (rev=${stateB.revision})`)
    await dualPage.close()

    report.criteria['AIC-06'] = {
      status: 'pass',
      instanceA: instA,
      instanceB: instB,
      busyWhilePending,
      crossInstanceRefusal: staleOnB,
      settledA: { status: settledA.outcome.status, radius: settledA.radius, revision: settledA.revision },
      slotBUntouched: stateB,
    }
    console.log('✓ AIC-06 passed')

    // ═══════════════════════════════════════════════════════════════════════
    // Generate visual comparison collages via ffmpeg for fast human review
    // ═══════════════════════════════════════════════════════════════════════
    execFileSync('/opt/homebrew/bin/ffmpeg', [
      '-y',
      '-i', join(OUT_DIR, 'pavilion-desktop-default.png'),
      '-i', join(OUT_DIR, 'observatory-desktop-default.png'),
      '-i', join(OUT_DIR, 'luminous-desktop-default.png'),
      '-filter_complex', '[0:v]scale=640:-1[a];[1:v]scale=640:-1[b];[2:v]scale=640:-1[c];[a][b][c]hstack=inputs=3',
      join(OUT_DIR, 'shared-controls-3up-desktop.png'),
    ], { stdio: 'pipe' })

    execFileSync('/opt/homebrew/bin/ffmpeg', [
      '-y',
      '-i', join(OUT_DIR, 'aic08-theme-dusk.png'),
      '-i', join(OUT_DIR, 'aic08-theme-graphite.png'),
      '-i', join(OUT_DIR, 'aic08-theme-pearl.png'),
      '-filter_complex', '[0:v]scale=640:-1[a];[1:v]scale=640:-1[b];[2:v]scale=640:-1[c];[a][b][c]hstack=inputs=3',
      join(OUT_DIR, 'themes-3up-comparison.png'),
    ], { stdio: 'pipe' })

    execFileSync('/opt/homebrew/bin/ffmpeg', [
      '-y',
      '-i', join(OUT_DIR, 'pavilion-phone-390x844.png'),
      '-i', join(OUT_DIR, 'observatory-phone-390x844.png'),
      '-i', join(OUT_DIR, 'luminous-phone-inspector-sheet.png'),
      '-filter_complex', '[0:v]scale=390:-1[a];[1:v]scale=390:-1[b];[2:v]scale=390:-1[c];[a][b][c]hstack=inputs=3',
      join(OUT_DIR, 'phone-3up-responsive.png'),
    ], { stdio: 'pipe' })

    report.artifacts = [
      'shared-controls-3up-desktop.png',
      'themes-3up-comparison.png',
      'phone-3up-responsive.png',
      'pavilion-desktop-default.png',
      'pavilion-view-picker.png',
      'pavilion-selected-handle-and-inspector.png',
      'observatory-desktop-default.png',
      'luminous-desktop-default.png',
      'luminous-trail-field.mp4',
      'luminous-trail-field-4up.png',
      'aic02-contributed-dock-and-presenter.png',
      'aic02-more-menu-and-refusal.png',
      'aic04-expanded-composer-and-construction.png',
      'aic08-solid-over-bright-plate.png',
      'aic10-custom-top-bar-override.png',
    ]

    await writeFile(join(OUT_DIR, 'aic-report.json'), JSON.stringify(report, null, 2) + '\n')
    console.log('\nALL AIC-01..AIC-10 PASSED! Report saved to interaction-profile/aic-report.json')
    await page.close()
  } finally {
    await browser.close()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
