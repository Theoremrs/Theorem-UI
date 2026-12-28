#!/usr/bin/env node
// Opens the canvas story (the real canvas over the in-browser reference host, no
// server needed) in headless Chromium and saves pictures of it, so a change to how the
// canvas looks can be seen before a person opens it.
//
//   node test/acceptance/canvas-look.mjs [outDir]
//   CANVAS_UI_URL=http://127.0.0.1:3111 (default)
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright-core'

const BASE = process.env.CANVAS_UI_URL ?? 'http://127.0.0.1:3111'
const OUT = path.resolve(process.argv[2] ?? 'test/acceptance/out')
fs.mkdirSync(OUT, { recursive: true })

const browser = await chromium.launch()
const problems = []
try {
  for (const scheme of ['dark', 'light']) {
    const page = await browser.newPage({
      viewport: { width: 1500, height: 900 },
      colorScheme: scheme,
      deviceScaleFactor: 2,
    })
    page.on('pageerror', (error) => problems.push(`${scheme}: ${error.message}`))
    page.on('console', (message) => {
      if (message.type() === 'error')
        problems.push(`${scheme} console: ${message.text().slice(0, 300)}`)
    })
    await page.goto(`${BASE}/story/patch-canvas`, { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await page.waitForSelector('[data-slot="patch-node"]', { timeout: 30_000 })
    // The story runs two nodes before it settles.
    await page.waitForSelector('[data-slot="result-node"]', { timeout: 30_000 })
    await page.waitForTimeout(2500)
    await page.screenshot({ path: path.join(OUT, `story-${scheme}.png`) })

    if (scheme === 'dark') {
      // Open one step's settings, and hover an input to show its quiet controls.
      await page
        .locator('[data-slot="patch-node"][data-node-id="picture"] button[aria-label="Settings"]')
        .click()
      await page.locator('[data-slot="patch-node"][data-node-id="right"]').hover()
      await page.waitForTimeout(300)
      await page.screenshot({ path: path.join(OUT, 'story-open-step.png') })
      // The node list, as "what next" from an input.
      await page.locator('[data-slot="patch-node"][data-node-id="left"]').hover()
      await page
        .locator('[data-slot="patch-node"][data-node-id="left"] button[aria-label="Do something with this"]')
        .click()
      await page.waitForSelector('[data-slot="patch-palette"]')
      await page.waitForTimeout(200)
      await page.screenshot({ path: path.join(OUT, 'story-node-list.png') })
    }
    await page.close()
  }
} finally {
  await browser.close()
}
console.log(JSON.stringify({ out: OUT, problems }, null, 2))
