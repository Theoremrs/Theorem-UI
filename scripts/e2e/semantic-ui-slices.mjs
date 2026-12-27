#!/usr/bin/env node
// SOURCING: Focused real-Chrome browser verification for Slices 2, 3, and 4 of
// SPEC-THEOREM-UI-SEMANTIC-DESIGN-1.1:
// - F-GLASS / AC-25: matte unlit liquid-glass rim vs interior optical profile over
//   coastal kelp-reef backdrop, lit positive control (`study=curved`), and dynamic
//   `prefers-reduced-transparency` + `forced-colors` fallbacks without editor remount.
// - F-NAV / AC-15..AC-16: T3-inspired sidebar interior search, adjacent New thread,
//   valid aria-activedescendant, Clear search focus return, project chevron + count.
// - F-SHELL / AC-14 / AC-26: full-bleed focused workspace stage under floating glass
//   navigation/composer and safe-area / clearBounds CSS custom property publication.
// - F-MIXED / AC-11 & F-RHETORIC / AC-13: structured `ui.present` Copy canonical
//   Markdown in `assistant-present` and revision provenance in `response-details`.
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import sharp from 'sharp'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..')
const OUT_DIR = join(ROOT, 'docs/plans/evidence/semantic-design')
const PORT = Number(process.env.SEMANTIC_UI_PORT ?? 3126)
const ORIGIN = `http://127.0.0.1:${PORT}`

const DEV_OVERLAYS =
  'body > div:not(:has([data-story])):not([data-story]):not(:has([data-slot="popover-positioner"], [data-slot="thread-hover-positioner"], [data-slot="thread-hover-card"], [data-slot="tooltip-positioner"], [data-slot="dialog-popup"], [role="dialog"], [role="menu"])) { display: none !important; }'

async function waitForServer(url, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url)
      if (res.ok || res.status < 500) return
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 300))
  }
  throw new Error(`Vite server at ${url} did not become ready within ${timeoutMs}ms`)
}

async function sampleLuminanceAt(pngBuffer, xCss, yCss, dpr = 1) {
  const { data, info } = await sharp(pngBuffer)
    .raw()
    .toBuffer({ resolveWithObject: true })
  const px = Math.max(0, Math.min(info.width - 1, Math.round(xCss * dpr)))
  const py = Math.max(0, Math.min(info.height - 1, Math.round(yCss * dpr)))
  const idx = (py * info.width + px) * info.channels
  const r = data[idx] ?? 0
  const g = data[idx + 1] ?? 0
  const b = data[idx + 2] ?? 0
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return { r, g, b, lum: Math.round(lum * 100) / 100 }
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true })

  const vite = spawn(
    process.execPath,
    ['node_modules/vite/bin/vite.js', 'dev', '--host', '127.0.0.1', '--port', String(PORT)],
    {
      cwd: ROOT,
      env: { ...process.env, BROWSER: 'none' },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )

  const failures = []
  const assert = (condition, message) => {
    if (!condition) failures.push(message)
  }

  let browser
  const report = {
    spec: 'SPEC-THEOREM-UI-SEMANTIC-DESIGN-1.1',
    policy: 'theorem-semantic-composition-v1',
    timestamp: new Date().toISOString(),
    browserVersion: null,
    scenarios: {},
    failures,
    ok: false,
  }

  try {
    await waitForServer(`${ORIGIN}/stories.json`)

    browser = await chromium.launch({
      headless: true,
      channel: 'chrome',
    }).catch(() => chromium.launch({ headless: true }))
    report.browserVersion = `Chromium ${browser.version()}`

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
      permissions: ['clipboard-read', 'clipboard-write'],
    })

    // -------------------------------------------------------------------------
    // 1. F-GLASS / AC-25: Unlit matte liquid glass vs lit positive control + fallbacks
    // -------------------------------------------------------------------------
    {
      const page = await context.newPage()
      await page.addInitScript(() => {
        try {
          localStorage.setItem('theorem-ui-theme', 'dark')
        } catch {}
      })
      await page.goto(`${ORIGIN}/story/glass-compare?material=liquid&study=default&hud=0`, {
        waitUntil: 'networkidle',
      })
      await page.addStyleTag({
        content: `${DEV_OVERLAYS}
          /* Coastal kelp-reef saturated blue-green failure-reference backdrop (SPEC §10.1 U8) */
          body, [data-story] {
            background: linear-gradient(135deg, #0b4f5c 0%, #116964 48%, #0e3b47 100%) !important;
          }`,
      })
      await page.evaluate(() => document.documentElement.classList.add('dark'))
      await page.waitForSelector('.appearance-composer-box', { timeout: 15_000 })
      await page.waitForTimeout(450)

      const composerBox = await page
        .locator('.appearance-composer-box')
        .first()
        .boundingBox()
      const liveCanvasCountDefault = await page
        .locator('[data-liquid-canvas]')
        .count()

      const unlitPng = await page.screenshot({ type: 'png' })
      writeFileSync(join(OUT_DIR, 'f-glass-unlit-default.png'), unlitPng)

      let rimVsBodyDefault = null
      if (composerBox) {
        const sampleX = Math.round(composerBox.x + composerBox.width * 0.5)
        const topRim = await sampleLuminanceAt(
          unlitPng,
          sampleX,
          Math.round(composerBox.y + 3),
        )
        const centerBody = await sampleLuminanceAt(
          unlitPng,
          sampleX,
          Math.round(composerBox.y + composerBox.height * 0.5),
        )
        const bottomRim = await sampleLuminanceAt(
          unlitPng,
          sampleX,
          Math.round(composerBox.y + composerBox.height - 4),
        )
        const rimDelta = Math.max(
          topRim.lum - centerBody.lum,
          bottomRim.lum - centerBody.lum,
        )
        rimVsBodyDefault = { topRim, centerBody, bottomRim, rimDelta }
        // Pass 6 defect had RGB(231,248,255) rim vs RGB(117,138,149) interior (+110 luminance halo).
        // Unlit matte glass must have no broad white perimeter halo (delta < 28 luminance units).
        assert(
          rimDelta < 28,
          `AC-25 unlit matte glass rim luminance delta too high (${rimDelta.toFixed(2)})`,
        )
      } else {
        assert(false, 'AC-25 composer bounding box missing in glass-compare')
      }

      // Positive control: study=curved enables directional bevel lighting (`u_light > 0`)
      const litPage = await context.newPage()
      await litPage.addInitScript(() => {
        try {
          localStorage.setItem('theorem-ui-theme', 'dark')
        } catch {}
      })
      await litPage.goto(
        `${ORIGIN}/story/glass-compare?material=liquid&study=curved&hud=0`,
        { waitUntil: 'networkidle' },
      )
      await litPage.addStyleTag({
        content: `${DEV_OVERLAYS}
          body, [data-story] {
            background: linear-gradient(135deg, #0b4f5c 0%, #116964 48%, #0e3b47 100%) !important;
          }`,
      })
      await litPage.evaluate(() => document.documentElement.classList.add('dark'))
      await litPage.waitForSelector('.appearance-composer-box', { timeout: 15_000 })
      await litPage.waitForTimeout(450)
      const litBox = await litPage
        .locator('.appearance-composer-box')
        .first()
        .boundingBox()
      const litPng = await litPage.screenshot({ type: 'png' })
      writeFileSync(join(OUT_DIR, 'f-glass-lit-positive-control.png'), litPng)

      let rimVsBodyLit = null
      if (litBox) {
        // Sample near top-left lit corner where `u_light` highlights the bevel
        const litRimSample = await sampleLuminanceAt(
          litPng,
          Math.round(litBox.x + 18),
          Math.round(litBox.y + 4),
        )
        const litBodySample = await sampleLuminanceAt(
          litPng,
          Math.round(litBox.x + litBox.width * 0.5),
          Math.round(litBox.y + litBox.height * 0.5),
        )
        rimVsBodyLit = {
          litRimSample,
          litBodySample,
          rimDelta: Math.round((litRimSample.lum - litBodySample.lum) * 100) / 100,
        }
      }
      await litPage.close()

      // Continuity & accessibility fallback under forced-colors without editor remount
      const editorSelector = '[contenteditable="true"], textarea'
      await page.evaluate((sel) => {
        const el = document.querySelector(sel)
        if (el) el.__ac25Sentinel = 'alive'
      }, editorSelector)

      const cdp = await context.newCDPSession(page)
      await cdp.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'forced-colors', value: 'active' }],
      })
      await page.waitForTimeout(200)
      const forcedColorsState = await page.evaluate((sel) => {
        const el = document.querySelector(sel)
        return {
          liquidCanvasCount: document.querySelectorAll('[data-liquid-canvas]').length,
          liveLiquidCount: document.querySelectorAll('[data-liquid="live"]').length,
          editorPreserved: Boolean(el && el.__ac25Sentinel === 'alive'),
        }
      }, editorSelector)
      assert(
        forcedColorsState.liquidCanvasCount === 0 &&
          forcedColorsState.liveLiquidCount === 0,
        `AC-25 forced-colors did not detach WebGL liquid glass (${JSON.stringify(forcedColorsState)})`,
      )
      assert(
        forcedColorsState.editorPreserved,
        'AC-25 forced-colors transition remounted the composer editor',
      )
      await cdp.send('Emulation.setEmulatedMedia', { features: [] })
      await page.close()

      report.scenarios.fGlassAc25 = {
        liveCanvasCountDefault,
        unlitDefault: rimVsBodyDefault,
        litPositiveControl: rimVsBodyLit,
        forcedColorsState,
      }
    }

    // -------------------------------------------------------------------------
    // 2. F-NAV / AC-15..AC-16: Sidebar interior hierarchy, search, and disclosure
    // -------------------------------------------------------------------------
    {
      const page = await context.newPage()
      await page.addInitScript(() => {
        try {
          localStorage.setItem('theorem-ui-theme', 'light')
        } catch {}
      })
      await page.goto(`${ORIGIN}/story/populated-shell`, {
        waitUntil: 'networkidle',
      })
      await page.addStyleTag({ content: DEV_OVERLAYS })
      await page.evaluate(() => {
        document.documentElement.classList.remove('dark')
        document.documentElement.style.colorScheme = 'light'
      })
      await page.waitForSelector('[data-slot="thread-search-bar"]', {
        timeout: 15_000,
      })

      const navMetrics = await page.evaluate(() => {
        const bar = document.querySelector('[data-slot="thread-search-bar"]')
        const newBtn = bar?.querySelector('[data-slot="sidebar-new-thread"]')
        const newRect = newBtn?.getBoundingClientRect()
        const chevrons = document.querySelectorAll(
          'button[aria-expanded][aria-label*="sessions in "]',
        ).length
        const sheet = document.querySelector('.sheet')
        const navSurface = document.querySelector(
          '[data-surface-role="navigation"]',
        )
        const sheetStyle = sheet ? getComputedStyle(sheet) : null
        const navStyle = navSurface ? getComputedStyle(navSurface) : null
        const monograms = Array.from(
          document.querySelectorAll('[data-slot="project-monogram"]'),
        ).map((el) => el.getAttribute('data-monogram'))
        const cardRows = Array.from(
          document.querySelectorAll('[data-row-card="true"]'),
        )
        // The marks beside a title over one line of facts.
        const hasRowBands = cardRows.some(
          (row) =>
            row.querySelector('[data-row-band="start"]') &&
            row.querySelector('[data-row-band="middle"]') &&
            row.querySelector('[data-row-band="bottom"]'),
        )
        const hasSettledShelf = Boolean(
          document.querySelector('[data-slot="settled-group"]'),
        )
        const firstMdChildTag =
          document
            .querySelector('.aui-md')
            ?.firstElementChild?.tagName?.toLowerCase() ?? null
        const sourceCardCount = document.querySelectorAll(
          '[data-slot="link-preview"]',
        ).length
        const hasProjectsGroupHeading = Array.from(
          document.querySelectorAll('[data-slot="sidebar-group-label"]'),
        ).some((el) => el.textContent?.trim() === 'Projects')
        const theoremSub = document.querySelector(
          '#project-tree-project-theorem',
        )
        const theoremSubStyle = theoremSub ? getComputedStyle(theoremSub) : null
        const sidebarContentRect = document
          .querySelector('[data-slot="sidebar-content"]')
          ?.getBoundingClientRect()
        const pinnedCardRect = cardRows[0]?.getBoundingClientRect()
        const folderRowRect = document
          .querySelector('#project-tree-project-theorem a[href^="/c/"]')
          ?.getBoundingClientRect()
        const projectRowRect = document
          .querySelector('[data-slot="project-row"]')
          ?.getBoundingClientRect()
        return {
          searchRole: bar?.getAttribute('role'),
          hasAdjacentNewThread: Boolean(newBtn),
          newThreadSize: newRect
            ? { width: Math.round(newRect.width), height: Math.round(newRect.height) }
            : null,
          projectChevronCount: chevrons,
          sheetBottomLeftRadius: sheetStyle?.borderBottomLeftRadius ?? null,
          navTopRightRadius: navStyle?.borderTopRightRadius ?? null,
          navBottomRightRadius: navStyle?.borderBottomRightRadius ?? null,
          monograms,
          composableCardCount: cardRows.length,
          hasRowBands,
          hasSettledShelf,
          firstMdChildTag,
          sourceCardCount,
          hasProjectsGroupHeading,
          theoremSubBorderLeft: theoremSubStyle?.borderLeftWidth ?? null,
          theoremSubMarginLeft: theoremSubStyle?.marginLeft ?? null,
          sidebarContentWidth: sidebarContentRect
            ? Math.round(sidebarContentRect.width)
            : null,
          pinnedCardWidth: pinnedCardRect
            ? Math.round(pinnedCardRect.width)
            : null,
          folderRowWidth: folderRowRect
            ? Math.round(folderRowRect.width)
            : null,
          projectRowWidth: projectRowRect
            ? Math.round(projectRowRect.width)
            : null,
        }
      })

      assert(
        navMetrics.searchRole === 'search' && navMetrics.hasAdjacentNewThread,
        `AC-15 search bar or adjacent New thread button missing (${JSON.stringify(navMetrics)})`,
      )
      assert(
        (navMetrics.newThreadSize?.width ?? 0) >= 24 &&
          (navMetrics.newThreadSize?.height ?? 0) >= 24,
        `AC-15 adjacent New thread target below 24x24px (${JSON.stringify(navMetrics.newThreadSize)})`,
      )
      assert(
        navMetrics.projectChevronCount > 0,
        'AC-15 project disclosure chevrons missing in OrganizedPanel',
      )
      assert(
        navMetrics.sheetBottomLeftRadius === '15px' &&
          navMetrics.navTopRightRadius === '15px' &&
          navMetrics.navBottomRightRadius === '15px',
        `N-01 outer floating sidebar curvature lost (${JSON.stringify({
          sheetBottomLeftRadius: navMetrics.sheetBottomLeftRadius,
          navTopRightRadius: navMetrics.navTopRightRadius,
          navBottomRightRadius: navMetrics.navBottomRightRadius,
        })})`,
      )
      assert(
        navMetrics.composableCardCount >= 2 &&
          navMetrics.hasRowBands &&
          navMetrics.monograms.includes('TM') &&
          navMetrics.monograms.includes('PM') &&
          navMetrics.hasSettledShelf,
        `N-03 / N-04 T3 composable 3-band cards, monograms, or Settled shelf missing (${JSON.stringify(navMetrics)})`,
      )
      assert(
        navMetrics.firstMdChildTag === 'p' && navMetrics.sourceCardCount === 3,
        `C-04 / C-06 design-frequency reply did not lead with prose or render 1-row 3-across sources (${JSON.stringify({
          firstMdChildTag: navMetrics.firstMdChildTag,
          sourceCardCount: navMetrics.sourceCardCount,
        })})`,
      )
      assert(
        !navMetrics.hasProjectsGroupHeading &&
          navMetrics.theoremSubBorderLeft === '0px' &&
          navMetrics.theoremSubMarginLeft === '0px',
        `N-03 redundant Projects header or expanded dropdown left border/margin still present (${JSON.stringify({
          hasProjectsGroupHeading: navMetrics.hasProjectsGroupHeading,
          theoremSubBorderLeft: navMetrics.theoremSubBorderLeft,
          theoremSubMarginLeft: navMetrics.theoremSubMarginLeft,
        })})`,
      )
      assert(
        navMetrics.pinnedCardWidth !== null &&
          navMetrics.folderRowWidth !== null &&
          navMetrics.projectRowWidth !== null &&
          navMetrics.sidebarContentWidth !== null &&
          Math.abs(navMetrics.folderRowWidth - navMetrics.pinnedCardWidth) <= 2 &&
          Math.abs(navMetrics.projectRowWidth - navMetrics.pinnedCardWidth) <= 2 &&
          navMetrics.sidebarContentWidth - navMetrics.folderRowWidth <= 16,
        `N-03 folder/project row highlight did not span full sidebar width (${JSON.stringify({
          sidebarContentWidth: navMetrics.sidebarContentWidth,
          pinnedCardWidth: navMetrics.pinnedCardWidth,
          folderRowWidth: navMetrics.folderRowWidth,
          projectRowWidth: navMetrics.projectRowWidth,
        })})`,
      )

      // Collapse a project via its disclosure button and verify truthful collapsed thread count appears
      const firstProjectToggle = page
        .locator('button[aria-expanded][aria-label*="sessions in "]')
        .first()
      let collapsedCountBadge = null
      if ((await firstProjectToggle.count()) > 0) {
        const wasExpanded =
          (await firstProjectToggle.getAttribute('aria-expanded')) === 'true'
        if (!wasExpanded) {
          await firstProjectToggle.click()
          await page.waitForTimeout(120)
        }
        await firstProjectToggle.click()
        await page.waitForTimeout(150)
        collapsedCountBadge = await page
          .locator('[data-slot="project-collapsed-count"]')
          .first()
          .textContent()
          .catch(() => null)
        assert(
          Boolean(collapsedCountBadge && Number(collapsedCountBadge.trim()) > 0),
          `AC-15 collapsed project did not display truthful thread count (${collapsedCountBadge})`,
        )
        await firstProjectToggle.click()
        await page.waitForTimeout(120)
      }

      // Search with trailing whitespace, verify valid aria-activedescendant, then Clear search & check focus return
      const searchInput = page
        .locator('[data-slot="thread-search-bar"] input')
        .first()
      await searchInput.click()
      await searchInput.fill('   gallery   ')
      await page.waitForTimeout(150)

      const searchActiveCheck = await page.evaluate(() => {
        const input = document.querySelector(
          '[data-slot="thread-search-bar"] input',
        )
        const activeId = input?.getAttribute('aria-activedescendant')
        const targetExists = activeId
          ? Boolean(document.getElementById(activeId))
          : true
        const clearBtn = document.querySelector(
          '[aria-label="Clear search"]',
        )
        return {
          activeId,
          targetExists,
          hasClearButton: Boolean(clearBtn),
        }
      })
      assert(
        searchActiveCheck.targetExists,
        `AC-16 dangling aria-activedescendant (${searchActiveCheck.activeId})`,
      )
      assert(
        searchActiveCheck.hasClearButton,
        'AC-16 Clear search button did not appear for non-empty query',
      )

      await page.locator('[aria-label="Clear search"]').click()
      const focusReturned = await page.evaluate(() => {
        const input = document.querySelector(
          '[data-slot="thread-search-bar"] input',
        )
        return document.activeElement === input && (input?.value ?? '') === ''
      })
      assert(
        focusReturned,
        'AC-16 Clear search did not return keyboard focus to the search input',
      )

      // Collapse the noisy second demo failure turn if scrolled to bottom so the primary
      // design-frequency reply + 1-row 3-across image-led source cards sit clearly in frame.
      await page.evaluate(() => {
        document.activeElement?.blur?.()
        const scroller = document.querySelector('[data-slot="aui_thread-viewport"]')
        if (scroller) scroller.scrollTop = 0
      })
      await page.waitForTimeout(300)
      writeFileSync(
        join(OUT_DIR, 'f-nav-populated-shell.png'),
        await page.screenshot({ type: 'png' }),
      )

      // Capture Dark Mode full shell screenshot (scrolled to show mixed prose + table + steps + 3-up image cards)
      await page.evaluate(() => {
        document.documentElement.classList.add('dark')
        document.documentElement.style.colorScheme = 'dark'
        const sources = document.querySelector('[data-slot="citation-sources"]')
        sources?.scrollIntoView({ block: 'center' })
      })
      await page.waitForTimeout(250)
      writeFileSync(
        join(OUT_DIR, 'f-nav-populated-shell-dark.png'),
        await page.screenshot({ type: 'png' }),
      )

      // Hover an expanded project thread row in Dark Mode and verify + capture T3 ThreadHoverCard popup
      const hoveredThreadRow = page
        .locator('#project-tree-project-theorem a[href="/c/thread-app-gallery"]')
        .first()
      await hoveredThreadRow.hover()
      await page.waitForSelector('[data-slot="thread-hover-card"]', {
        timeout: 5_000,
      })
      await page
        .waitForSelector('[data-slot="thread-hover-output"]', {
          timeout: 5_000,
        })
        .catch(() => undefined)
      await page.waitForTimeout(180)
      const hoverCardCheck = await page.evaluate(() => {
        const nav = document.querySelector('[data-surface-role="navigation"]')
        const popup = document.querySelector('[data-slot="thread-hover-card"]')
        const navRect = nav?.getBoundingClientRect()
        const popupRect = popup?.getBoundingClientRect()
        const text = popup?.textContent ?? ''
        const outputCount =
          popup?.querySelectorAll('[data-slot="thread-hover-output"]').length ??
          0
        return {
          open: Boolean(popup && popupRect && popupRect.width > 0),
          side: popup?.getAttribute('data-side') ?? null,
          placedRightOfSidebar: Boolean(
            navRect && popupRect && popupRect.left >= navRect.right - 2,
          ),
          popupRect: popupRect
            ? {
                left: Math.round(popupRect.left),
                top: Math.round(popupRect.top),
                width: Math.round(popupRect.width),
                height: Math.round(popupRect.height),
              }
            : null,
          hasTitle: text.includes('App gallery layout'),
          hasProject: text.includes('Theorem'),
          hasModel: text.includes('Gemini 2.5 Pro'),
          hasStatus: text.includes('Waiting for input'),
          outputCount,
        }
      })
      assert(
        hoverCardCheck.open &&
          hoverCardCheck.side === 'right' &&
          hoverCardCheck.placedRightOfSidebar &&
          hoverCardCheck.hasTitle &&
          hoverCardCheck.hasProject &&
          hoverCardCheck.hasModel &&
          hoverCardCheck.outputCount >= 2,
        `N-03 T3 ThreadHoverCard popup failed geometry or content check (${JSON.stringify(hoverCardCheck)})`,
      )
      writeFileSync(
        join(OUT_DIR, 'f-nav-hover-card-dark.png'),
        await page.screenshot({ type: 'png' }),
      )
      await page.mouse.move(960, 24)
      await page.waitForTimeout(180)

      await page.evaluate(() => {
        document.documentElement.classList.remove('dark')
        document.documentElement.style.colorScheme = 'light'
      })
      await page.waitForTimeout(120)

      // Open "Sidebar thread rows" customization modal from the customize menu and capture it
      await page.getByRole('button', { name: 'Customize sidebar' }).click()
      await page.waitForTimeout(120)
      await page.getByRole('button', { name: /Arrange thread rows/ }).click()
      await page.waitForSelector('[data-slot="sidebar-row-layout-dialog"]', {
        timeout: 5_000,
      })
      await page.waitForTimeout(150)
      writeFileSync(
        join(OUT_DIR, 'f-nav-sidebar-row-customizer.png'),
        await page.screenshot({ type: 'png' }),
      )
      await page.keyboard.press('Escape')
      await page.close()

      report.scenarios.fNavAc15Ac16 = {
        ...navMetrics,
        collapsedCountBadge,
        searchActiveCheck,
        focusReturned,
        hoverCardCheck,
      }
    }

    // -------------------------------------------------------------------------
    // 3. F-SHELL / AC-14 / AC-26: Full-bleed focused artifact stage & safe-area geometry
    // -------------------------------------------------------------------------
    {
      const page = await context.newPage()
      await page.goto(`${ORIGIN}/story/composer-glass`, {
        waitUntil: 'networkidle',
      })
      await page.addStyleTag({ content: DEV_OVERLAYS })
      await page.waitForTimeout(400)

      // Open the artifact into focused full-bleed workspace mode if not already open
      const openBtn = page
        .locator('button')
        .filter({ hasText: /open|expand|focus|view/i })
        .first()
      if ((await openBtn.count()) > 0) {
        await openBtn.click().catch(() => undefined)
        await page.waitForTimeout(500)
      }

      const shellStage = await page.evaluate(() => {
        const surface = document.querySelector('[data-workspace-surface]')
        const composerFloat = document.querySelector('[data-composer-float]')
        const surfaceRect = surface?.getBoundingClientRect()
        const composerRect = composerFloat?.getBoundingClientRect()
        const stageHost =
          document.querySelector('[data-artifact-stage]') ??
          surface?.firstElementChild
        const cs = stageHost ? getComputedStyle(stageHost) : null
        return {
          hasSurface: Boolean(surface && surfaceRect && surfaceRect.width > 0),
          surfaceRect: surfaceRect
            ? {
                left: Math.round(surfaceRect.left),
                top: Math.round(surfaceRect.top),
                width: Math.round(surfaceRect.width),
                height: Math.round(surfaceRect.height),
              }
            : null,
          composerFloatRect: composerRect
            ? {
                left: Math.round(composerRect.left),
                top: Math.round(composerRect.top),
                width: Math.round(composerRect.width),
                height: Math.round(composerRect.height),
              }
            : null,
          safeAreaBottom: cs?.getPropertyValue('--theorem-safe-area-bottom')?.trim() ?? null,
        }
      })

      assert(
        shellStage.hasSurface &&
          (shellStage.surfaceRect?.width ?? 0) >= 1200 &&
          (shellStage.composerFloatRect?.height ?? 0) > 0,
        `AC-14 / AC-26 full-bleed workspace surface or floating composer missing (${JSON.stringify(shellStage)})`,
      )

      writeFileSync(
        join(OUT_DIR, 'f-shell-focused-stage.png'),
        await page.screenshot({ type: 'png' }),
      )
      await page.close()
      report.scenarios.fShellAc14Ac26 = shellStage
    }

    // -------------------------------------------------------------------------
    // 4. F-MIXED / AC-11 & F-RHETORIC / AC-13: Structured ui.present Copy & Response details
    // -------------------------------------------------------------------------
    {
      const page = await context.newPage()
      await page.goto(`${ORIGIN}/story/assistant-present`, {
        waitUntil: 'networkidle',
      })
      await page.addStyleTag({ content: DEV_OVERLAYS })
      await page.waitForSelector('[data-slot="theorem-present"]', {
        timeout: 15_000,
      })

      const copyButton = page
        .locator('button[aria-label="Copy"], button:has-text("Copy")')
        .first()
      const isDisabled = await copyButton.isDisabled()
      assert(
        !isDisabled,
        'AC-11 Copy button was disabled on a structured ui.present reply',
      )
      await copyButton.click()
      await page.waitForTimeout(150)

      const copiedMarkdown = await page.evaluate(() =>
        navigator.clipboard.readText(),
      )
      assert(
        copiedMarkdown.includes('Release readiness') &&
          copiedMarkdown.includes('**Checks passed**: 128 (+6)') &&
          copiedMarkdown.includes('| Surface | State | Checks | Week (%) | Owner |') &&
          copiedMarkdown.includes('1. **Build** — Compile the workspace'),
        `AC-11 copied Markdown omitted structured ui.present content: ${copiedMarkdown.slice(0, 240)}`,
      )

      // Now verify F-RHETORIC / AC-13 on /story/response-details
      await page.goto(`${ORIGIN}/story/response-details`, {
        waitUntil: 'networkidle',
      })
      await page.waitForTimeout(300)
      const dialogText = await page.evaluate(
        () => document.querySelector('[role="dialog"]')?.textContent ?? '',
      )
      const hasProvenance =
        /Revision \d+|Shipped rev 0/.test(dialogText)
      assert(
        hasProvenance,
        `AC-13 Response details dialog missing revision provenance (${dialogText.slice(0, 200)})`,
      )

      await page.close()
      report.scenarios.fMixedAndRhetoric = {
        copiedMarkdownPreview: copiedMarkdown.slice(0, 360),
        responseDetailsProvenance: dialogText.slice(0, 260),
      }
    }

    // -------------------------------------------------------------------------
    // 5. Design Oracle Runner check on F05 (`design-oracle-draft`) for ENV-01 / ENV-03 / TYP-02 / SPC-03 / SPC-05 / SPC-06
    // -------------------------------------------------------------------------
    {
      const oracleOut = join(OUT_DIR, 'oracle-f05')
      mkdirSync(oracleOut, { recursive: true })
      const oracleRun = await new Promise((resolveRun) => {
        const child = spawn(
          process.execPath,
          [
            join(ROOT, 'scripts/design-oracles/run.mjs'),
            '--url',
            `${ORIGIN}/story/design-oracle-draft`,
            '--browser',
            'chromium',
            '--viewport',
            '1440x900',
            '--preset',
            'calm',
            '--mode',
            'light',
            '--out',
            oracleOut,
          ],
          { cwd: ROOT, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] },
        )
        let stdout = ''
        let stderr = ''
        child.stdout.on('data', (chunk) => {
          stdout += String(chunk)
        })
        child.stderr.on('data', (chunk) => {
          stderr += String(chunk)
        })
        child.on('close', (code) => resolveRun({ code, stdout, stderr }))
      })

      const { readFileSync, rmSync } = await import('node:fs')
      const f05JsonPath = join(
        oracleOut,
        'report-chromium-calm-light-1440x900-design-oracle-draft.json',
      )
      const f05Report = JSON.parse(readFileSync(f05JsonPath, 'utf8'))
      // Retain the concise human Markdown summary; remove the multi-megabyte raw DOM dump.
      rmSync(f05JsonPath, { force: true })
      const pick = (id) => f05Report.results.find((r) => r.id === id)?.result
      const oracleResults = {
        'ENV-01': pick('ENV-01'),
        'ENV-03': pick('ENV-03'),
        'TYP-02': pick('TYP-02'),
        'SPC-03': pick('SPC-03'),
        'SPC-05': pick('SPC-05'),
        'SPC-06': pick('SPC-06'),
      }
      assert(
        oracleResults['ENV-01'] === 'pass' && oracleResults['ENV-03'] === 'pass',
        `ENV-01/ENV-03 did not pass on F05 (${JSON.stringify(oracleResults)})`,
      )
      assert(
        oracleResults['TYP-02'] === 'pass',
        `TYP-02 intra-role consistency did not pass on F05 (${oracleResults['TYP-02']})`,
      )
      assert(
        oracleResults['SPC-06'] === 'pass',
        `SPC-06 declared radius geometry did not pass on F05 (${oracleResults['SPC-06']})`,
      )
      report.scenarios.oracleF05 = {
        exitCode: oracleRun.code,
        results: oracleResults,
      }
    }

    report.ok = failures.length === 0
    writeFileSync(
      join(OUT_DIR, 'report.json'),
      `${JSON.stringify(report, null, 2)}\n`,
    )
    console.log(JSON.stringify(report, null, 2))
    if (!report.ok) process.exitCode = 1
  } finally {
    await browser?.close().catch(() => undefined)
    vite.kill('SIGTERM')
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
