#!/usr/bin/env node
// SOURCING: Focused real-Chrome browser verification for Slice 1 of
// SPEC-THEOREM-UI-SEMANTIC-DESIGN-1.1 (AC-01 through AC-08, S-01..S-07, M-01, P-02),
// plus executable anti-chrome, anti-nesting, concentric-curvature, and card-footprint
// invariants calibrated from December 10 human design review.
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import sharp from 'sharp'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..')
const OUT_DIR = join(ROOT, 'docs/plans/evidence/semantic-preview')
const PORT = Number(process.env.SEMANTIC_PREVIEW_PORT ?? 3124)
const ORIGIN = `http://127.0.0.1:${PORT}`

const DEV_OVERLAYS =
  'body > div:not(:has([data-story])):not([data-story]):not(:has([data-slot="popover-positioner"], [data-slot="dialog-popup"], [role="dialog"], [role="menu"])) { display: none !important; }'

/** Build a clean, full-bleed editorial 16:9 OpenGraph preview PNG without
 *  competing inner rounded-pill boxes so the card's outer squircle curve reads cleanly. */
async function editorialHeroPng(width, height, bg0, bg1, accent) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${bg0}"/>
        <stop offset="100%" stop-color="${bg1}"/>
      </linearGradient>
      <radialGradient id="glow" cx="78%" cy="24%" r="62%">
        <stop offset="0%" stop-color="${accent}" stop-opacity="0.32"/>
        <stop offset="100%" stop-color="${accent}" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <rect width="100%" height="100%" fill="url(#g)"/>
    <rect width="100%" height="100%" fill="url(#glow)"/>
    <g stroke="#ffffff" stroke-opacity="0.08" stroke-width="1">
      <line x1="0" y1="${Math.round(height * 0.33)}" x2="${width}" y2="${Math.round(height * 0.33)}"/>
      <line x1="0" y1="${Math.round(height * 0.66)}" x2="${width}" y2="${Math.round(height * 0.66)}"/>
      <line x1="${Math.round(width * 0.33)}" y1="0" x2="${Math.round(width * 0.33)}" y2="${height}"/>
      <line x1="${Math.round(width * 0.66)}" y1="0" x2="${Math.round(width * 0.66)}" y2="${height}"/>
    </g>
    <circle cx="${Math.round(width * 0.16)}" cy="${Math.round(height * 0.32)}" r="${Math.round(height * 0.09)}" fill="${accent}" opacity="0.9"/>
    <rect x="${Math.round(width * 0.12)}" y="${Math.round(height * 0.56)}" width="${Math.round(width * 0.52)}" height="${Math.round(height * 0.065)}" rx="3" fill="#ffffff" opacity="0.88"/>
    <rect x="${Math.round(width * 0.12)}" y="${Math.round(height * 0.68)}" width="${Math.round(width * 0.34)}" height="${Math.round(height * 0.048)}" rx="2.5" fill="#ffffff" opacity="0.48"/>
  </svg>`
  return sharp(Buffer.from(svg)).png().toBuffer()
}

async function faviconPng(size, bg, fg) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
    <rect width="100%" height="100%" fill="${bg}"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${Math.round(size * 0.24)}" fill="${fg}"/>
  </svg>`
  return sharp(Buffer.from(svg)).png().toBuffer()
}

async function waitForServer(url, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url)
      if (res.ok || res.status < 500) return
    } catch {
      // keep waiting
    }
    await new Promise((r) => setTimeout(r, 300))
  }
  throw new Error(`Vite server at ${url} did not become ready within ${timeoutMs}ms`)
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true })

  // Pre-render real 768x432 (16:9) and 32x32 binary PNG fixtures in memory.
  const mediaFixtures = new Map([
    [
      'story_hero_canvas_01',
      await editorialHeroPng(768, 432, '#131c27', '#1d2d3e', '#38bdf8'),
    ],
    ['story_icon_canvas_01', await faviconPng(32, 32, '#0ea5e9', '#ffffff')],
    [
      'story_hero_spec_02',
      await editorialHeroPng(768, 432, '#1b1826', '#28223a', '#a78bfa'),
    ],
    ['story_icon_spec_02', await faviconPng(32, 32, '#7c3aed', '#ffffff')],
    [
      'story_hero_intl_06',
      await editorialHeroPng(768, 432, '#14221f', '#1e332e', '#34d399'),
    ],
  ])

  const vite = spawn(
    'node',
    ['node_modules/vite/bin/vite.js', 'dev', '--port', String(PORT), '--host', '127.0.0.1'],
    {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, FORCE_COLOR: '0' },
    },
  )

  let viteLog = ''
  vite.stdout.on('data', (chunk) => {
    viteLog += String(chunk)
  })
  vite.stderr.on('data', (chunk) => {
    viteLog += String(chunk)
  })

  let browser
  try {
    await waitForServer(`${ORIGIN}/story/response-sources-semantic`)

    // 1. Live server media-route negative controls (M-01): arbitrary ?url= and unknown token.
    const openProxyRes = await fetch(
      `${ORIGIN}/api/link-preview/v1/media?url=https://publisher.example.com/tracker.png`,
    )
    const unknownTokenRes = await fetch(
      `${ORIGIN}/api/link-preview/v1/media?token=unknown_token_12345`,
    )

    browser = await chromium.launch({ channel: 'chrome', headless: true })
    const browserVersion = browser.version()

    // Warm up Vite client dependency optimization once.
    {
      const warmCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
      const warmPage = await warmCtx.newPage()
      await warmPage.route('**/api/link-preview/v1/media*', (r) =>
        r.fulfill({ status: 404, body: '' }),
      )
      await warmPage.goto(`${ORIGIN}/story/response-sources-semantic`, {
        waitUntil: 'domcontentloaded',
      })
      await warmPage.waitForSelector('[data-story-ready]', {
        state: 'attached',
        timeout: 90_000,
      })
      await warmCtx.close()
    }

    async function inspectViewport({
      name,
      width,
      height,
      colorScheme,
      customTrackWidthPx,
      interact = false,
    }) {
      const context = await browser.newContext({
        viewport: { width, height },
        colorScheme,
        reducedMotion: 'reduce',
        deviceScaleFactor: 2,
      })
      const page = await context.newPage()
      const pageErrors = []
      const consoleErrors = []
      const allRequests = []
      const mediaRequests = []
      const externalPublisherRequests = []
      const appFontRequests = []

      page.on('pageerror', (err) => {
        pageErrors.push(String(err))
        console.error(`[${name}] pageerror:`, String(err))
      })
      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          consoleErrors.push(msg.text())
          console.error(`[${name}] console.error:`, msg.text())
        }
      })
      page.on('response', async (res) => {
        if (res.status() >= 500 && !res.url().includes('/api/chat/v1/dictation/status')) {
          const text = await res.text().catch(() => '')
          console.error(`[${name}] HTTP ${res.status()} ${res.url()}:\n${text.slice(0, 600)}`)
        }
      })
      page.on('request', (req) => {
        const url = req.url()
        allRequests.push(url)
        try {
          const parsed = new URL(url)
          if (parsed.origin !== ORIGIN && parsed.protocol.startsWith('http')) {
            if (parsed.hostname === 'rsms.me' && parsed.pathname.startsWith('/inter/')) {
              appFontRequests.push(url)
            } else {
              externalPublisherRequests.push(url)
            }
          }
          if (parsed.pathname === '/api/link-preview/v1/media') {
            mediaRequests.push(`${parsed.pathname}${parsed.search}`)
          }
        } catch {
          // data/blob/about URLs
        }
      })

      await page.route('**/api/link-preview/v1/media*', async (route) => {
        const parsed = new URL(route.request().url())
        const token = parsed.searchParams.get('token') ?? ''
        const bytes = mediaFixtures.get(token)
        if (!bytes) {
          await route.fulfill({
            status: 404,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'Unknown fixture token' }),
          })
          return
        }
        await route.fulfill({
          status: 200,
          headers: {
            'content-type': 'image/png',
            'x-content-type-options': 'nosniff',
            'content-security-policy': "default-src 'none'; sandbox",
          },
          body: bytes,
        })
      })

      await page.goto(`${ORIGIN}/story/response-sources-semantic`, {
        waitUntil: 'domcontentloaded',
      })
      await page.waitForSelector('[data-story-ready]', {
        state: 'attached',
        timeout: 90_000,
      })
      await page.addStyleTag({ content: DEV_OVERLAYS })
      if (customTrackWidthPx) {
        // Simulate a split-pane source region narrower than the viewport (AC-02).
        await page.addStyleTag({
          content: `[data-slot="citation-sources"] { max-inline-size: ${customTrackWidthPx}px !important; }`,
        })
      }
      await page.waitForSelector('[data-slot="source-item"]', { timeout: 30_000 })
      await page.waitForTimeout(900)

      const metrics = await page.evaluate(() => {
        const section = document.querySelector('[data-slot="citation-sources"]')
        const items = [...document.querySelectorAll('[data-slot="source-item"]')]
        const cards = [...document.querySelectorAll('[data-slot="link-preview"]')]
        const imgs = [...document.querySelectorAll('[data-slot="link-preview"] img')]
        const firstCard = cards[0]
        const firstIcon = document.querySelector(
          '[data-slot="link-preview-favicon"], [data-slot="link-preview-site-initial"]',
        )
        const titleEl = document.querySelector('[data-slot="link-preview-title"]')
        const descEl = document.querySelector('[data-slot="link-preview-description"]')
        const siteEl = document.querySelector('[data-slot="link-preview-site"]')
        const viewAllEl = document.querySelector('[data-slot="sources-view-all"]')
        const countEl = document.querySelector('[data-slot="sources-count"]')
        const untrustedCard = document.querySelector(
          '[data-slot="source-item"][data-source-id="untrusted-media"]',
        )
        const cardBoxes = cards.map((el) => {
          const r = el.getBoundingClientRect()
          return {
            width: Math.round(r.width),
            height: Math.round(r.height),
            top: Math.round(r.top),
            area: Math.round(r.width * r.height),
          }
        })
        // Check row height uniformity: cards sharing the same row top should match height within 2px.
        const rowsByTop = new Map()
        for (const box of cardBoxes) {
          const key = [...rowsByTop.keys()].find((t) => Math.abs(t - box.top) <= 4) ?? box.top
          const arr = rowsByTop.get(key) ?? []
          arr.push(box.height)
          rowsByTop.set(key, arr)
        }
        const maxRowHeightDeltaPx = Math.max(
          0,
          ...[...rowsByTop.values()].map((hs) => Math.max(...hs) - Math.min(...hs)),
        )

        // Anti-chrome & anti-nesting check: zero bordered descendants or buttons inside any card.
        let nestedBorderedDescendants = 0
        for (const card of cards) {
          for (const child of card.querySelectorAll('*')) {
            const st = getComputedStyle(child)
            if (
              parseFloat(st.borderTopWidth) > 0 ||
              parseFloat(st.borderBottomWidth) > 0
            ) {
              nestedBorderedDescendants += 1
            }
          }
        }

        const cardStyle = firstCard ? getComputedStyle(firstCard) : null
        const iconStyle = firstIcon ? getComputedStyle(firstIcon) : null
        const titleStyle = titleEl ? getComputedStyle(titleEl) : null
        const descStyle = descEl ? getComputedStyle(descEl) : null
        const siteStyle = siteEl ? getComputedStyle(siteEl) : null
        const restingText = section?.innerText ?? ''

        return {
          paneWidthPx: section ? Math.round(section.getBoundingClientRect().width) : 0,
          columns: Number(section?.getAttribute('data-columns') ?? 0),
          totalSources: Number(section?.getAttribute('data-source-count') ?? 0),
          visibleCount: items.length,
          visibleSourceIds: items.map((el) => el.getAttribute('data-source-id')),
          cardWidths: cardBoxes.map((b) => b.width),
          cardHeights: cardBoxes.map((b) => b.height),
          maxCardAreaPx2: Math.max(0, ...cardBoxes.map((b) => b.area)),
          maxRowHeightDeltaPx,
          layouts: items.map((el) =>
            el.querySelector('[data-slot="link-preview"]')?.getAttribute('data-layout'),
          ),
          buttonsInsideCards: document.querySelectorAll('[data-slot="link-preview"] button')
            .length,
          cardFooterChromeCount: document.querySelectorAll('[data-slot="link-preview-footer"]')
            .length,
          nestedBorderedDescendants,
          nestedButtonsInLinks: [...document.querySelectorAll('[data-slot="link-preview"] a button')]
            .length,
          persistentActionsAtRest: document.querySelectorAll('[data-slot="source-actions"]')
            .length,
          leakedPlumbingLabelsAtRest:
            restingText.includes('Search snippet') ||
            restingText.includes('Retained ·') ||
            restingText.includes('Showing ') ||
            restingText.includes('🧬 🧬'),
          countText: countEl?.textContent ?? null,
          viewAllText: viewAllEl?.textContent ?? null,
          horizontalOverflowPx:
            document.documentElement.scrollWidth - document.documentElement.clientWidth,
          untrustedCardImgCount: untrustedCard
            ? untrustedCard.querySelectorAll('img').length
            : null,
          curvature: {
            cardBorderRadiusPx: cardStyle ? parseFloat(cardStyle.borderTopLeftRadius) : 0,
            cardCornerShape: cardStyle?.getPropertyValue('corner-shape')?.trim() || null,
            innerMarkBorderRadiusPx: iconStyle ? parseFloat(iconStyle.borderTopLeftRadius) : 0,
          },
          renderedImages: imgs.map((img) => ({
            slot: img.closest('[data-slot]')?.getAttribute('data-slot'),
            src: img.getAttribute('src'),
            complete: img.complete,
            naturalWidth: img.naturalWidth,
            naturalHeight: img.naturalHeight,
          })),
          typography: {
            title: titleStyle
              ? {
                  fontSize: titleStyle.fontSize,
                  lineHeight: titleStyle.lineHeight,
                  fontWeight: titleStyle.fontWeight,
                  letterSpacing: titleStyle.letterSpacing,
                }
              : null,
            description: descStyle
              ? {
                  fontSize: descStyle.fontSize,
                  lineHeight: descStyle.lineHeight,
                  fontWeight: descStyle.fontWeight,
                  letterSpacing: descStyle.letterSpacing,
                }
              : null,
            site: siteStyle
              ? {
                  fontSize: siteStyle.fontSize,
                  lineHeight: siteStyle.lineHeight,
                  fontWeight: siteStyle.fontWeight,
                  letterSpacing: siteStyle.letterSpacing,
                }
              : null,
          },
        }
      })

      await page.evaluate(() => {
        const el = document.querySelector('[data-slot="citation-sources"]')
        if (el) el.scrollIntoView({ block: 'center' })
      })
      await page.waitForTimeout(250)
      const shotPath = join(OUT_DIR, `${name}.png`)
      await page.screenshot({ path: shotPath })

      const mediaRequestsBeforeExpand = [...mediaRequests]
      let interaction = null
      if (interact) {
        // S-05/S-06/AC-04/AC-05/AC-06: Open the quiet collection-level Sources popover.
        const evidenceBtn = page.locator('[data-slot="evidence-trigger"]')
        await evidenceBtn.click()
        const v2Entry = page.locator(
          '[data-slot="source-entry"][data-source-id="chatsource:retained:source:spec-v2"]',
        )
        const canvasEntry = page.locator(
          '[data-slot="source-entry"][data-source-id="open-canvas"]',
        )
        await v2Entry.waitFor({ state: 'visible' })
        const v2Text = await v2Entry.innerText()
        const canvasText = await canvasEntry.innerText()
        await page.screenshot({
          path: join(OUT_DIR, 'evidence-popover-dark.png'),
        })
        await page.keyboard.press('Escape')
        await v2Entry.waitFor({ state: 'hidden' })
        const escapeRestoredFocus = await evidenceBtn.evaluate(
          (el) => el === document.activeElement,
        )

        // S-04 / P-02 / M-01: Click Show all, verify all 8 render in owner order,
        // untrusted card still renders 0 <img> elements, and duplicate emoji bug is absent.
        const viewAllBtn = page.locator('[data-slot="sources-view-all"]')
        let expandedCount = metrics.visibleCount
        let expandedIds = metrics.visibleSourceIds
        let untrustedCardImgCountAfterExpand = null
        let intlHeroLoadedAfterExpand = false
        let duplicateEmojiPresent = false
        if (await viewAllBtn.isVisible()) {
          await viewAllBtn.click()
          await page.waitForTimeout(500)
          const expandedInfo = await page.evaluate(() => {
            const items = [...document.querySelectorAll('[data-slot="source-item"]')]
            const untrusted = document.querySelector(
              '[data-slot="source-item"][data-source-id="untrusted-media"]',
            )
            const intlCard = document.querySelector(
              '[data-slot="source-item"][data-source-id="intl-cjk-rtl"]',
            )
            const intlImg = intlCard?.querySelector('[data-slot="link-preview-image"] img')
            return {
              ids: items.map((el) => el.getAttribute('data-source-id')),
              untrustedImgCount: untrusted ? untrusted.querySelectorAll('img').length : null,
              intlHeroLoaded: Boolean(
                intlImg &&
                  intlImg.complete &&
                  intlImg.naturalWidth === 768 &&
                  intlImg.naturalHeight === 432,
              ),
              duplicateEmoji: (intlCard?.innerText ?? '').includes('🧬 🧬') ||
                (intlCard?.innerText ?? '').includes('🧬\n🧬'),
            }
          })
          expandedIds = expandedInfo.ids
          expandedCount = expandedIds.length
          untrustedCardImgCountAfterExpand = expandedInfo.untrustedImgCount
          intlHeroLoadedAfterExpand = expandedInfo.intlHeroLoaded
          duplicateEmojiPresent = expandedInfo.duplicateEmoji
          await page
            .locator('[data-slot="citation-sources"]')
            .evaluate((el) => el.scrollIntoView({ block: 'center' }))
          await page.waitForTimeout(200)
          await page.screenshot({ path: join(OUT_DIR, 'expanded-dark.png') })
        }

        const retainedBodyRequestsBeforeOpen = allRequests.filter((u) =>
          u.includes('/citations/'),
        )

        interaction = {
          v2ShowsExactVersion:
            v2Text.includes('blake3:spec-v2') && !v2Text.includes('blake3:spec-v1'),
          v2ShowsByteRange: v2Text.includes('[180, '),
          escapeRestoredFocus,
          canvasNormalizedClean:
            canvasText.includes(
              'Measured p50 = 12.4 ms (≤ 15 ms SLA); use <em>literal</em> & `Vec<u8>` — 🧬 原文.',
            ) &&
            !canvasText.includes('&lt;em&gt;') &&
            !canvasText.includes('&mdash;'),
          expandedCount,
          expandedIds,
          untrustedCardImgCountAfterExpand,
          intlHeroLoadedAfterExpand,
          duplicateEmojiPresent,
          retainedBodyRequestsBeforeOpen: retainedBodyRequestsBeforeOpen.length,
        }
      }

      await context.close()
      return {
        name,
        viewport: { width, height },
        colorScheme,
        screenshot: `docs/plans/evidence/semantic-preview/${name}.png`,
        pageErrors,
        externalPublisherRequests,
        appFontRequests,
        mediaRequestsBeforeExpand,
        mediaRequestsAfterExpand: mediaRequests,
        metrics,
        ...(interaction ? { interaction } : {}),
      }
    }

    const runs = [
      await inspectViewport({
        name: 'wide-dark',
        width: 1280,
        height: 900,
        colorScheme: 'dark',
        interact: true,
      }),
      await inspectViewport({
        name: 'wide-light',
        width: 1280,
        height: 900,
        colorScheme: 'light',
      }),
      await inspectViewport({
        // Same desktop viewport with a 420px split-pane source track -> 2 columns (AC-02).
        name: 'split-dark',
        width: 1280,
        height: 900,
        colorScheme: 'dark',
        customTrackWidthPx: 420,
      }),
      await inspectViewport({
        name: 'narrow-dark',
        width: 390,
        height: 844,
        colorScheme: 'dark',
      }),
    ]

    const report = {
      spec: 'SPEC-THEOREM-UI-SEMANTIC-DESIGN-1.1',
      story: 'response-sources-semantic',
      recordedAt: new Date().toISOString(),
      browser: `Chrome ${browserVersion}`,
      humanVisualAssessment: 'unassessed',
      liveServerMediaRouteChecks: {
        arbitraryUrlParamStatus: openProxyRes.status,
        unknownTokenStatus: unknownTokenRes.status,
      },
      runs,
    }

    writeFileSync(join(OUT_DIR, 'report.json'), JSON.stringify(report, null, 2) + '\n')

    const failures = []
    if (openProxyRes.status !== 400)
      failures.push(`Expected 400 for ?url= passthrough, got ${openProxyRes.status}`)
    if (unknownTokenRes.status !== 404)
      failures.push(`Expected 404 for unknown token, got ${unknownTokenRes.status}`)
    for (const run of runs) {
      if (run.pageErrors.length > 0)
        failures.push(`${run.name}: pageErrors ${run.pageErrors.join('; ')}`)
      if (run.externalPublisherRequests.length > 0)
        failures.push(
          `${run.name}: external publisher requests ${run.externalPublisherRequests.join(', ')}`,
        )
      if (run.metrics.horizontalOverflowPx > 1)
        failures.push(`${run.name}: horizontal overflow ${run.metrics.horizontalOverflowPx}px`)
      if (run.metrics.nestedButtonsInLinks !== 0)
        failures.push(`${run.name}: nested buttons inside <a>`)
      if (run.metrics.buttonsInsideCards !== 0)
        failures.push(`${run.name}: buttons inside cards (${run.metrics.buttonsInsideCards})`)
      if (run.metrics.cardFooterChromeCount !== 0)
        failures.push(`${run.name}: per-card footer chrome present`)
      if (run.metrics.nestedBorderedDescendants !== 0)
        failures.push(
          `${run.name}: box-in-box bordered descendants inside card (${run.metrics.nestedBorderedDescendants})`,
        )
      if (run.metrics.leakedPlumbingLabelsAtRest)
        failures.push(`${run.name}: self-explaining plumbing labels leaked onto resting surface`)
      if (run.metrics.persistentActionsAtRest !== 0)
        failures.push(`${run.name}: persistent source-actions at rest`)
      if (!run.metrics.layouts.every((l) => l === 'card'))
        failures.push(`${run.name}: non-card layout detected`)
      const expectedAtRest = Math.min(run.metrics.totalSources, run.metrics.columns)
      if (run.metrics.visibleCount !== expectedAtRest)
        failures.push(
          `${run.name}: expected 1 initial row (${expectedAtRest} visible cards), got ${run.metrics.visibleCount}`,
        )
      if (run.metrics.columns > 1 && run.metrics.maxRowHeightDeltaPx > 2)
        failures.push(
          `${run.name}: ragged row height delta ${run.metrics.maxRowHeightDeltaPx}px`,
        )
      if (run.metrics.columns === 3 && run.metrics.maxCardAreaPx2 > 42_000)
        failures.push(
          `${run.name}: card footprint ${run.metrics.maxCardAreaPx2}px^2 exceeds compact budget`,
        )
      if (run.metrics.curvature.cardBorderRadiusPx < 12)
        failures.push(
          `${run.name}: card radius ${run.metrics.curvature.cardBorderRadiusPx}px too sharp (<12px)`,
        )
      if (run.metrics.typography.title) {
        const titleWeight = Number(run.metrics.typography.title.fontWeight)
        const titleTracking = parseFloat(run.metrics.typography.title.letterSpacing)
        const titleLeading = parseFloat(run.metrics.typography.title.lineHeight)
        if (titleWeight < 600)
          failures.push(`${run.name}: card title font-weight ${titleWeight} < 600`)
        if (!(titleTracking < 0))
          failures.push(`${run.name}: card title letter-spacing ${titleTracking}px not tightened (<0)`)
        if (titleLeading > 17.5)
          failures.push(`${run.name}: card title line-height ${titleLeading}px too loose (>17.5px)`)
      }
      if (
        run.metrics.curvature.innerMarkBorderRadiusPx >
        run.metrics.curvature.cardBorderRadiusPx
      ) {
        failures.push(`${run.name}: non-concentric inner mark radius exceeds card radius`)
      }
      const decodedHero = run.metrics.renderedImages.filter(
        (img) =>
          img.slot === 'link-preview-image' &&
          img.complete &&
          img.naturalWidth === 768 &&
          img.naturalHeight === 432,
      )
      if (decodedHero.length < 1)
        failures.push(`${run.name}: no decoded 768x432 approved hero image`)
      if (
        run.metrics.untrustedCardImgCount !== null &&
        run.metrics.untrustedCardImgCount !== 0
      ) {
        failures.push(
          `${run.name}: untrusted card rendered ${run.metrics.untrustedCardImgCount} img elements`,
        )
      }
      if (run.interaction) {
        if (!run.interaction.v2ShowsExactVersion)
          failures.push('v2 Sources inspector did not isolate blake3:spec-v2')
        if (!run.interaction.v2ShowsByteRange)
          failures.push('v2 Sources inspector missing [180, ...) byte range')
        if (!run.interaction.escapeRestoredFocus)
          failures.push('Escape did not restore focus to Sources trigger')
        if (!run.interaction.canvasNormalizedClean)
          failures.push('AC-06 display normalization failed in browser')
        if (run.interaction.expandedCount !== 8)
          failures.push(`Expected 8 expanded sources, got ${run.interaction.expandedCount}`)
        if (run.interaction.untrustedCardImgCountAfterExpand !== 0)
          failures.push(
            `Expected 0 imgs on expanded untrusted card, got ${run.interaction.untrustedCardImgCountAfterExpand}`,
          )
        if (!run.interaction.intlHeroLoadedAfterExpand)
          failures.push('Expanded intl hero did not decode 768x432')
        if (run.interaction.duplicateEmojiPresent)
          failures.push('Duplicate leading pictogram emoji rendered in site line')
        if (run.interaction.retainedBodyRequestsBeforeOpen !== 0)
          failures.push('Eager /citations/ fetch detected before Open retained')
      }
    }

    console.log(
      JSON.stringify(
        {
          summary: {
            ok: failures.length === 0,
            failures,
            runs: runs.map((r) => ({
              name: r.name,
              paneWidthPx: r.metrics.paneWidthPx,
              columns: r.metrics.columns,
              visibleCount: r.metrics.visibleCount,
              cardWidths: r.metrics.cardWidths,
              cardHeights: r.metrics.cardHeights,
              maxCardAreaPx2: r.metrics.maxCardAreaPx2,
              curvature: r.metrics.curvature,
              decodedImages: r.metrics.renderedImages.length,
              externalPublisherRequests: r.externalPublisherRequests.length,
              overflowPx: r.metrics.horizontalOverflowPx,
            })),
          },
        },
        null,
        2,
      ),
    )
    if (failures.length > 0) {
      process.exitCode = 1
    }
  } catch (error) {
    process.exitCode = 1
    throw error
  } finally {
    await browser?.close().catch(() => {})
    vite.kill('SIGTERM')
    await new Promise((r) => setTimeout(r, 400))
    if (process.exitCode && viteLog) {
      console.error('--- vite log tail ---\n' + viteLog.slice(-2500))
    }
  }
}

await main()
