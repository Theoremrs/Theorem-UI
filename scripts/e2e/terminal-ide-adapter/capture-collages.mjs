#!/usr/bin/env node
/**
 * Playwright visual collage + Web Interface Guidelines + Theia cutover verifier
 * for SPEC-THEOREM-IDE-0.1 rev 0.3 (`/ui-graph-plans` + `/web-design-guidelines`).
 */

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import sharp from 'sharp'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const EVIDENCE_DIR =
  process.env.THEOREM_EVIDENCE_DIR ||
  '/Users/travisgilbert/.gemini/antigravity/brain/b47337c4-56df-452e-a274-1b3edcc8d30f/evidence'
const COLLAGE_DIR = path.join(EVIDENCE_DIR, 'collages')
const REF_DIR = path.join(EVIDENCE_DIR, 'refs')

fs.mkdirSync(COLLAGE_DIR, { recursive: true })
fs.mkdirSync(REF_DIR, { recursive: true })

function sha256File(p) {
  return createHash('sha256').update(fs.readFileSync(p)).digest('hex')
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      srv.close(() => resolve(port))
    })
  })
}

async function waitForServer(origin, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${origin}/stories.json`)
      if (res.ok) return
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`Vite dev server did not become ready at ${origin}`)
}

async function composeHorizontalCollage(pngBuffers, outPath, targetHeight = 640) {
  const resized = []
  let totalWidth = 0
  const gap = 16
  for (const buf of pngBuffers) {
    const meta = await sharp(buf).metadata()
    const scale = targetHeight / (meta.height || targetHeight)
    const width = Math.max(1, Math.round((meta.width || 800) * scale))
    const out = await sharp(buf)
      .resize({ width, height: targetHeight, fit: 'contain', background: { r: 18, g: 18, b: 20, alpha: 1 } })
      .png()
      .toBuffer()
    resized.push({ buffer: out, width, height: targetHeight })
    totalWidth += width
  }
  totalWidth += gap * (resized.length + 1)
  const height = targetHeight + gap * 2

  let x = gap
  const composites = resized.map((item) => {
    const entry = { input: item.buffer, left: x, top: gap }
    x += item.width + gap
    return entry
  })

  await sharp({
    create: {
      width: totalWidth,
      height,
      channels: 4,
      background: { r: 18, g: 18, b: 20, alpha: 1 },
    },
  })
    .composite(composites)
    .png()
    .toFile(outPath)

  return sha256File(outPath)
}

async function gotoAndSettle(page, url, readySelector, waitMs = 1500) {
  await page.goto(url, { waitUntil: 'load', timeout: 60000 })
  if (readySelector) {
    await page.waitForSelector(readySelector, { state: 'attached', timeout: 45000 })
  }
  await page.waitForTimeout(waitMs)
  await page.waitForLoadState('load', { timeout: 30000 }).catch(() => {})
}

async function evaluateWithRetry(page, fn) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await page.evaluate(fn)
    } catch (err) {
      if (!String(err).includes('Execution context was destroyed') || attempt === 2) {
        throw err
      }
      await page.waitForLoadState('load', { timeout: 30000 }).catch(() => {})
      await page.waitForTimeout(1000)
    }
  }
}

async function main() {
  const externalOrigin = process.env.THEOREM_UI_ORIGIN?.trim()
  const port = externalOrigin ? null : await freePort()
  const origin = externalOrigin || `http://127.0.0.1:${port}`
  const serverEnv = {
    ...process.env,
    NO_PROXY: '127.0.0.1,localhost',
    no_proxy: '127.0.0.1,localhost',
  }
  delete serverEnv.HTTP_PROXY
  delete serverEnv.HTTPS_PROXY

  const server = externalOrigin
    ? null
    : spawn('node', ['node_modules/vite/bin/vite.js', 'dev', '--host', '127.0.0.1', '--port', String(port)], {
        cwd: ROOT,
        env: serverEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
  let serverLogs = ''
  if (server) {
    server.stdout.on('data', (c) => {
      serverLogs += c.toString()
    })
    server.stderr.on('data', (c) => {
      serverLogs += c.toString()
    })
  }

  let browser
  try {
    await waitForServer(origin)
    browser = await chromium.launch({
      headless: true,
      channel: 'chrome',
    })

    const report = {
      origin,
      captured_at: new Date().toISOString(),
      collages: {},
      checks: {},
    }

    // 1. workbench-dock-a11y across 3 viewports + reduced-motion + ARIA checks
    {
      const shots = []
      const a11yChecks = []
      for (const vp of [
        { width: 1440, height: 900 },
        { width: 1024, height: 768 },
        { width: 390, height: 844 },
      ]) {
        const ctx = await browser.newContext({
          viewport: vp,
          colorScheme: 'dark',
          reducedMotion: 'reduce',
        })
        const page = await ctx.newPage()
        await gotoAndSettle(page, `${origin}/story/workbench-dock-a11y`, 'textarea[name="workbench-input"]', 1800)
        const metrics = await evaluateWithRetry(page, () => {
          const live = document.querySelector('[role="status"][aria-live="polite"]')
          const sep = document.querySelector('[role="separator"][aria-controls]')
          const textarea = document.querySelector('textarea[name="workbench-input"]')
          const animations = document.getAnimations().filter((a) => a.playState === 'running').length
          return {
            hasAriaLivePolite: Boolean(live),
            hasSeparatorAriaControls: Boolean(sep),
            hasNamedWorkbenchInput: Boolean(textarea),
            runningAnimationsUnderReduce: animations,
          }
        })
        a11yChecks.push({ viewport: vp, ...metrics })
        shots.push(await page.screenshot({ type: 'png' }))
        await ctx.close()
      }
      const outPath = path.join(COLLAGE_DIR, 'workbench-dock-a11y.png')
      const sha = await composeHorizontalCollage(shots, outPath, 600)
      report.collages['workbench-dock-a11y'] = { path: outPath, sha256: sha }
      report.checks.dock_a11y = a11yChecks
    }

    // 2. termide-markdown-panel (workbench-markdown-split + workbench-markdown-preview)
    {
      const shots = []
      for (const storyId of ['workbench-markdown-split', 'workbench-markdown-preview']) {
        const ctx = await browser.newContext({
          viewport: { width: 1280, height: 640 },
          colorScheme: 'dark',
          reducedMotion: 'reduce',
        })
        const page = await ctx.newPage()
        await gotoAndSettle(page, `${origin}/story/${storyId}`, `[data-workbench-story="${storyId}"]:not([data-story-pending])`, 600)
        shots.push(await page.screenshot({ type: 'png' }))
        await ctx.close()
      }
      const outPath = path.join(COLLAGE_DIR, 'termide-markdown-panel.png')
      const sha = await composeHorizontalCollage(shots, outPath, 640)
      report.collages['termide-markdown-panel'] = { path: outPath, sha256: sha }
    }

    // 3. termide-editor-panel (workbench-editor + workbench-editor-conflict)
    {
      const shots = []
      for (const storyId of ['workbench-editor', 'workbench-editor-conflict']) {
        const ctx = await browser.newContext({
          viewport: { width: 1280, height: 640 },
          colorScheme: 'dark',
          reducedMotion: 'reduce',
        })
        const page = await ctx.newPage()
        await gotoAndSettle(page, `${origin}/story/${storyId}`, `[data-workbench-story="${storyId}"]:not([data-story-pending])`, 600)
        shots.push(await page.screenshot({ type: 'png' }))
        await ctx.close()
      }
      const outPath = path.join(COLLAGE_DIR, 'termide-editor-panel.png')
      const sha = await composeHorizontalCollage(shots, outPath, 640)
      report.collages['termide-editor-panel'] = { path: outPath, sha256: sha }
    }

    // 4. terminal-ide-cutover: /story/workbench-immersive + live /ide route with ZERO /theia requests & ZERO iframes
    {
      const theiaRequests = []
      const observedRequests = []
      const ctx = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        colorScheme: 'dark',
        reducedMotion: 'reduce',
      })
      const page = await ctx.newPage()
      page.on('request', (req) => {
        observedRequests.push({ url: req.url(), method: req.method() })
        if (req.url().toLowerCase().includes('theia')) {
          theiaRequests.push(req.url())
        }
      })
      page.on('pageerror', (err) => console.error('[workbench-immersive pageerror]', err))
      await gotoAndSettle(page, `${origin}/story/workbench-immersive`, '[data-workbench-story="workbench-immersive"]:not([data-story-pending])', 800)
      const immersiveShot = await page.screenshot({ type: 'png' })

      await gotoAndSettle(page, `${origin}/ide`, 'body', 1800)
      const domCheck = await evaluateWithRetry(page, () => {
        const iframes = [...document.querySelectorAll('iframe')].map((f) => f.src)
        const html = document.documentElement.outerHTML.toLowerCase()
        return {
          iframeCount: iframes.length,
          theiaIframes: iframes.filter((s) => s.toLowerCase().includes('theia')),
          mentionsTheiaInDom: html.includes('/theia'),
        }
      })
      await ctx.close()
      const outPath = path.join(COLLAGE_DIR, 'terminal-ide-cutover.png')
      fs.writeFileSync(outPath, immersiveShot)
      report.collages['terminal-ide-cutover'] = { path: outPath, sha256: sha256File(outPath) }
      report.checks.theia_cutover = {
        totalRequestsObserved: observedRequests.length,
        observedRequestUrls: observedRequests.slice(0, 50),
        theiaRequests,
        ...domCheck,
      }
    }

    const reportPath = path.join(EVIDENCE_DIR, 'browser-visual-report.json')
    fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`)
    console.log(JSON.stringify(report, null, 2))
  } finally {
    if (browser) await browser.close()
    if (server) server.kill('SIGTERM')
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
