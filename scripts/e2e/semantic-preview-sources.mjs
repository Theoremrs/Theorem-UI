#!/usr/bin/env node
// SOURCING: Focused real-Chrome browser verification for Slice 1 of
// SPEC-THEOREM-UI-SEMANTIC-DESIGN-1.1 (AC-01 through AC-08, S-01..S-07, M-01, P-02).
// Launches one isolated Vite dev server (no Rust/Cargo build) and one headless
// Chrome instance via playwright-core, verifies live server media route guards,
// measures real pane widths/columns/typography/images/network traffic, and saves
// rendered screenshots + report.json under docs/plans/evidence/semantic-preview/.
// Human visual fidelity assessment (V-03 / AC-24) remains explicitly unassessed.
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

/** Build a real valid binary PNG of exact dimensions for approved story tokens. */
async function solidPng(width, height, bg, accent) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="100%" height="100%" fill="${bg}"/>
    <rect x="${Math.round(width * 0.08)}" y="${Math.round(height * 0.14)}" width="${Math.round(width * 0.84)}" height="${Math.round(height * 0.72)}" rx="${Math.round(height * 0.06)}" fill="${accent}" opacity="0.22"/>
    <circle cx="${Math.round(width * 0.22)}" cy="${Math.round(height * 0.5)}" r="${Math.round(height * 0.18)}" fill="${accent}" opacity="0.85"/>
    <rect x="${Math.round(width * 0.38)}" y="${Math.round(height * 0.36)}" width="${Math.round(width * 0.44)}" height="${Math.round(height * 0.09)}" rx="6" fill="#ffffff" opacity="0.85"/>
    <rect x="${Math.round(width * 0.38)}" y="${Math.round(height * 0.52)}" width="${Math.round(width * 0.32)}" height="${Math.round(height * 0.07)}" rx="5" fill="#ffffff" opacity="0.55"/>
  </svg>`
  return sharp(Buffer.from(svg)).png().toBuffer()
}

const DEV_OVERLAYS =
  'body > div:not(:has([data-story])):not([data-story]):not(:has([data-slot="popover-positioner"], [data-slot="dialog-popup"], [role="dialog"], [role="menu"])) { display: none !important; }'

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
    ['story_hero_canvas_01', await solidPng(768, 432, '#1e293b', '#38bdf8')],
    ['story_icon_canvas_01', await solidPng(32, 32, '#0ea5e9', '#ffffff')],
    ['story_hero_spec_02', await solidPng(768, 432, '#272033', '#a78bfa')],
    ['story_icon_spec_02', await solidPng(32, 32, '#7c3aed', '#ffffff')],
    ['story_hero_intl_06', await solidPng(768, 432, '#1c2b27', '#34d399')],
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

    // Warm up Vite client dependency optimization once so the recorded viewports
    // do not capture cold-start 504 Outdated Optimize Dep reloads.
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

    async function inspectViewport({ name, width, height, colorScheme, interact = false }) {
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
      await page.waitForSelector('[data-slot="source-item"]', { timeout: 30_000 })
      // Allow ResizeObserver + approved media PNG decode to settle.
      await page.waitForTimeout(900)

      const metrics = await page.evaluate(() => {
        const section = document.querySelector('[data-slot="citation-sources"]')
        const items = [...document.querySelectorAll('[data-slot="source-item"]')]
        const imgs = [...document.querySelectorAll('[data-slot="link-preview"] img')]
        const titleEl = document.querySelector('[data-slot="link-preview-title"]')
        const descEl = document.querySelector('[data-slot="link-preview-description"]')
        const siteEl = document.querySelector('[data-slot="link-preview-site"]')
        const viewAllEl = document.querySelector('[data-slot="sources-view-all"]')
        const countEl = document.querySelector('[data-slot="sources-count"]')
        const untrustedCard = document.querySelector(
          '[data-slot="source-item"][data-source-id="untrusted-media"]',
        )
        const cardWidths = items.map((el) => Math.round(el.getBoundingClientRect().width))
        const layouts = items.map((el) =>
          el.querySelector('[data-slot="link-preview"]')?.getAttribute('data-layout'),
        )
        const nestedButtonsInLinks = [
          ...document.querySelectorAll('[data-slot="link-preview"] a button'),
        ].length
        const titleStyle = titleEl ? getComputedStyle(titleEl) : null
        const descStyle = descEl ? getComputedStyle(descEl) : null
        const siteStyle = siteEl ? getComputedStyle(siteEl) : null
        return {
          paneWidthPx: section ? Math.round(section.getBoundingClientRect().width) : 0,
          columns: Number(section?.getAttribute('data-columns') ?? 0),
          totalSources: Number(section?.getAttribute('data-source-count') ?? 0),
          visibleCount: items.length,
          visibleSourceIds: items.map((el) => el.getAttribute('data-source-id')),
          cardWidths,
          layouts,
          nestedButtonsInLinks,
          persistentActionsAtRest:
            document.querySelectorAll('[data-slot="source-actions"]').length,
          countText: countEl?.textContent ?? null,
          viewAllText: viewAllEl?.textContent ?? null,
          horizontalOverflowPx:
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
          untrustedCardImgCount: untrustedCard
            ? untrustedCard.querySelectorAll('img').length
            : null,
          renderedImages: imgs.map((img) => ({
            slot: img.closest('[data-slot]')?.getAttribute('data-slot'),
            src: img.getAttribute('src'),
            complete: img.complete,
            naturalWidth: img.naturalWidth,
            naturalHeight: img.naturalHeight,
          })),
          typography: {
            title: titleStyle
              ? { fontSize: titleStyle.fontSize, lineHeight: titleStyle.lineHeight, fontWeight: titleStyle.fontWeight }
              : null,
            description: descStyle
              ? { fontSize: descStyle.fontSize, lineHeight: descStyle.lineHeight }
              : null,
            site: siteStyle
              ? { fontSize: siteStyle.fontSize, lineHeight: siteStyle.lineHeight }
              : null,
          },
        }
      })

      // Frame the entire source collection cleanly from its top edge.
      await page.evaluate(() => {
        const el = document.querySelector('[data-slot="citation-sources"]')
        if (el) {
          el.scrollIntoView({ block: 'start' })
        }
      })
      await page.waitForTimeout(250)
      const shotPath = join(OUT_DIR, `${name}.png`)
      await page.screenshot({ path: shotPath })

      const mediaRequestsBeforeExpand = [...mediaRequests]
      let interaction = null
      if (interact) {
        // S-05/S-06/AC-04/AC-05/AC-06: Inspect Evidence on Capture v2 (same URL as v1!)
        const v2Card = page.locator(
          '[data-slot="source-item"][data-source-id="chatsource:retained:source:spec-v2"]',
        )
        const v2EvidenceBtn = v2Card.locator('[data-slot="evidence-trigger"]')
        await v2EvidenceBtn.click()
        const v2Entry = page.locator(
          '[data-slot="source-entry"][data-source-id="chatsource:retained:source:spec-v2"]',
        )
        await v2Entry.waitFor({ state: 'visible' })
        const v2Text = await v2Entry.innerText()
        await page.screenshot({
          path: join(OUT_DIR, 'evidence-popover-dark.png'),
        })
        await page.keyboard.press('Escape')
        await v2Entry.waitFor({ state: 'hidden' })
        const escapeRestoredFocus = await v2EvidenceBtn.evaluate(
          (el) => el === document.activeElement,
        )

        // Inspect AC-06 normalized display on Open Canvas discovery card.
        const canvasCard = page.locator(
          '[data-slot="source-item"][data-source-id="open-canvas"]',
        )
        await canvasCard.locator('[data-slot="evidence-trigger"]').click()
        const canvasEntry = page.locator(
          '[data-slot="source-entry"][data-source-id="open-canvas"]',
        )
        await canvasEntry.waitFor({ state: 'visible' })
        const canvasText = await canvasEntry.innerText()
        await page.keyboard.press('Escape')
        await canvasEntry.waitFor({ state: 'hidden' })

        // S-04 / P-02 / M-01: Click View all sources (8), verify all 8 render in owner order,
        // untrusted card still renders 0 <img> elements, and intl approved image loads on demand.
        const viewAllBtn = page.locator('[data-slot="sources-view-all"]')
        let expandedCount = metrics.visibleCount
        let expandedIds = metrics.visibleSourceIds
        let untrustedCardImgCountAfterExpand = null
        let intlHeroLoadedAfterExpand = false
        if (await viewAllBtn.isVisible()) {
          await viewAllBtn.click()
          await page.waitForTimeout(500)
          const expandedInfo = await page.evaluate(() => {
            const items = [...document.querySelectorAll('[data-slot="source-item"]')]
            const untrusted = document.querySelector(
              '[data-slot="source-item"][data-source-id="untrusted-media"]',
            )
            const intlImg = document.querySelector(
              '[data-slot="source-item"][data-source-id="intl-cjk-rtl"] [data-slot="link-preview-image"] img',
            )
            return {
              ids: items.map((el) => el.getAttribute('data-source-id')),
              untrustedImgCount: untrusted ? untrusted.querySelectorAll('img').length : null,
              intlHeroLoaded: Boolean(
                intlImg &&
                  intlImg.complete &&
                  intlImg.naturalWidth === 768 &&
                  intlImg.naturalHeight === 432,
              ),
            }
          })
          expandedIds = expandedInfo.ids
          expandedCount = expandedIds.length
          untrustedCardImgCountAfterExpand = expandedInfo.untrustedImgCount
          intlHeroLoadedAfterExpand = expandedInfo.intlHeroLoaded
          await page.locator('[data-slot="source-item"][data-source-id="intl-cjk-rtl"]').scrollIntoViewIfNeeded()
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
            canvasText.includes('Measured p50 = 12.4 ms (≤ 15 ms SLA); use <em>literal</em> & `Vec<u8>` — 🧬 原文.') &&
            !canvasText.includes('&lt;em&gt;') &&
            !canvasText.includes('&mdash;'),
          expandedCount,
          expandedIds,
          untrustedCardImgCountAfterExpand,
          intlHeroLoadedAfterExpand,
          intlHeroSkippedBeforeExpand: !mediaRequestsBeforeExpand.some((u) =>
            u.includes('story_hero_intl_06'),
          ),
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
        name: 'split-dark',
        width: 720,
        height: 900,
        colorScheme: 'dark',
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

    writeFileSync(
      join(OUT_DIR, 'report.json'),
      JSON.stringify(report, null, 2) + '\n',
    )

    // Assert key contract predicates so the script exits non-zero on failure.
    const failures = []
    if (openProxyRes.status !== 400) failures.push(`Expected 400 for ?url= passthrough, got ${openProxyRes.status}`)
    if (unknownTokenRes.status !== 404) failures.push(`Expected 404 for unknown token, got ${unknownTokenRes.status}`)
    for (const run of runs) {
      if (run.pageErrors.length > 0) failures.push(`${run.name}: pageErrors ${run.pageErrors.join('; ')}`)
      if (run.externalPublisherRequests.length > 0) failures.push(`${run.name}: external publisher requests ${run.externalPublisherRequests.join(', ')}`)
      if (run.metrics.horizontalOverflowPx > 1) failures.push(`${run.name}: horizontal overflow ${run.metrics.horizontalOverflowPx}px`)
      if (run.metrics.nestedButtonsInLinks !== 0) failures.push(`${run.name}: nested buttons inside <a>`)
      if (run.metrics.persistentActionsAtRest !== 0) failures.push(`${run.name}: persistent source-actions at rest`)
      if (!run.metrics.layouts.every((l) => l === 'card')) failures.push(`${run.name}: non-card layout detected`)
      const decodedHero = run.metrics.renderedImages.filter(
        (img) => img.slot === 'link-preview-image' && img.complete && img.naturalWidth === 768 && img.naturalHeight === 432,
      )
      if (decodedHero.length < 1) failures.push(`${run.name}: no decoded 768x432 approved hero image`)
      if (run.metrics.untrustedCardImgCount !== null && run.metrics.untrustedCardImgCount !== 0) {
        failures.push(`${run.name}: untrusted card rendered ${run.metrics.untrustedCardImgCount} img elements`)
      }
      if (run.interaction) {
        if (!run.interaction.v2ShowsExactVersion) failures.push('v2 Evidence inspector did not isolate blake3:spec-v2')
        if (!run.interaction.v2ShowsByteRange) failures.push('v2 Evidence inspector missing [180, ...) byte range')
        if (!run.interaction.escapeRestoredFocus) failures.push('Escape did not restore focus to Evidence trigger')
        if (!run.interaction.canvasNormalizedClean) failures.push('AC-06 display normalization failed in browser')
        if (run.interaction.expandedCount !== 8) failures.push(`Expected 8 expanded sources, got ${run.interaction.expandedCount}`)
        if (run.interaction.untrustedCardImgCountAfterExpand !== 0) failures.push(`Expected 0 imgs on expanded untrusted card, got ${run.interaction.untrustedCardImgCountAfterExpand}`)
        if (!run.interaction.intlHeroSkippedBeforeExpand) failures.push('Folded intl hero was eagerly downloaded before View all')
        if (!run.interaction.intlHeroLoadedAfterExpand) failures.push('Expanded intl hero did not decode 768x432 on demand')
        if (run.interaction.retainedBodyRequestsBeforeOpen !== 0) failures.push('Eager /citations/ fetch detected before Open retained')
      }
    }

    console.log(JSON.stringify({ summary: { ok: failures.length === 0, failures, runs: runs.map((r) => ({ name: r.name, paneWidthPx: r.metrics.paneWidthPx, columns: r.metrics.columns, visibleCount: r.metrics.visibleCount, cardWidths: r.metrics.cardWidths, decodedImages: r.metrics.renderedImages.length, externalPublisherRequests: r.externalPublisherRequests.length, overflowPx: r.metrics.horizontalOverflowPx })) } }, null, 2))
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
