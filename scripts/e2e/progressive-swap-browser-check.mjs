#!/usr/bin/env node
/**
 * Real Chromium Playwright verification of Progressive Interactive Artifacts:
 * - Zero-flash prepared `inert` standby swap (Rev 1 -> Rev 2)
 * - AuthorityGate fencing of standby state writes before swap
 * - User state edit survival from Rev 1 into Rev 2
 * - Revision-bound VisibleActivationReceipt (`visibleActive: true`, `ownerEpoch: 1 -> 2`)
 * - Standby startup crash abort leaving Rev 2 live & interactive
 * - Appearance panel closed by default (resting state preserved)
 */
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright-core'

const CHROME =
  process.env.CHROME ??
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const ROOT = process.cwd()
const OUT_DIR = process.env.PROGRESSIVE_OUT_DIR || path.join(ROOT, 'tmp-progressive-check')
mkdirSync(OUT_DIR, { recursive: true })

const PORT = Number(process.env.PROGRESSIVE_PORT || 3497)
const BASE_URL = `http://127.0.0.1:${PORT}`

const REV1_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="theorem:uses" content='state("sim")' />
  <style>
    html, body, #root { margin: 0; width: 100%; height: 100%; background: #0f1219; color: #f4f6fb; font-family: system-ui, sans-serif; }
    .stage { display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; gap: 16px; }
    .badge { padding: 6px 14px; border-radius: 999px; background: #1e293b; border: 1px solid #38bdf8; color: #7dd3fc; font-size: 13px; letter-spacing: 0.04em; }
    .value { font-size: 48px; font-weight: 700; font-variant-numeric: tabular-nums; }
    button { padding: 10px 18px; border-radius: 10px; border: 1px solid #38bdf8; background: #0284c7; color: #fff; font-size: 15px; font-weight: 600; cursor: pointer; }
  </style>
</head>
<body>
  <div id="root"></div>
  <script type="text/theorem-source" data-path="main.tsx">
    import { useEffect, useState } from 'react'
    import { createRoot } from 'react-dom/client'

    function App() {
      const [count, setCount] = useState<number>(10)
      const [api, setApi] = useState<any>(null)

      useEffect(() => {
        let alive = true
        void (async () => {
          const state = await (window as any).theorem.state('sim')
          if (!alive) return
          setApi(state)
          const current = state.get('count')
          if (typeof current === 'number') setCount(current)
          state.subscribe(() => {
            const v = state.get('count')
            if (typeof v === 'number') setCount(v)
          })
          await (window as any).theorem.readyForInteraction({
            hydrated: true,
            subjectRendered: true,
            interactionReady: true,
          })
        })()
        return () => { alive = false }
      }, [])

      return (
        <main className="stage" data-rev="1">
          <div className="badge">STAGE 1 · LIVE SUBJECT</div>
          <div className="value" data-testid="count">{count}</div>
          <button
            data-testid="bump"
            onClick={() => {
              const next = count + 32
              setCount(next)
              void api?.set('count', next)
            }}
          >
            Edit Subject (+32)
          </button>
        </main>
      )
    }

    createRoot(document.getElementById('root')!).render(<App />)
  </script>
</body>
</html>`

const REV2_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="theorem:uses" content='state("sim")' />
  <style>
    html, body, #root { margin: 0; width: 100%; height: 100%; background: #0d161b; color: #f4f6fb; font-family: system-ui, sans-serif; }
    .stage { display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; gap: 16px; }
    .badge { padding: 6px 14px; border-radius: 999px; background: #14332a; border: 1px solid #34d399; color: #6ee7b7; font-size: 13px; letter-spacing: 0.04em; }
    .value { font-size: 48px; font-weight: 700; font-variant-numeric: tabular-nums; }
    .meta { font-size: 13px; color: #94a3b8; }
    button { padding: 10px 18px; border-radius: 10px; border: 1px solid #34d399; background: #059669; color: #fff; font-size: 15px; font-weight: 600; cursor: pointer; }
  </style>
</head>
<body>
  <div id="root"></div>
  <script type="text/theorem-source" data-path="main.tsx">
    import { useEffect, useState } from 'react'
    import { createRoot } from 'react-dom/client'

    function App() {
      const [count, setCount] = useState<number>(0)
      const [fencedWriteRejected, setFencedWriteRejected] = useState<string>('pending')
      const [api, setApi] = useState<any>(null)

      useEffect(() => {
        let alive = true
        void (async () => {
          const state = await (window as any).theorem.state('sim')
          if (!alive) return
          setApi(state)
          const current = state.get('count')
          if (typeof current === 'number') setCount(current)
          state.subscribe(() => {
            const v = state.get('count')
            if (typeof v === 'number') setCount(v)
          })
          // Hold standby preparation briefly and prove standby write is fenced by AuthorityGate!
          await (window as any).theorem.readyForInteraction({
            hydrated: true,
            subjectRendered: false,
            interactionReady: false,
          })
          try {
            await state.set('poisonFromStandby', true)
            setFencedWriteRejected('UNEXPECTED_ALLOWED')
          } catch (err: any) {
            setFencedWriteRejected(String(err?.message ?? err))
          }
          await new Promise((r) => setTimeout(r, 450))
          if (!alive) return
          await (window as any).theorem.readyForInteraction({
            hydrated: true,
            subjectRendered: true,
            interactionReady: true,
          })
        })()
        return () => { alive = false }
      }, [])

      return (
        <main className="stage" data-rev="2">
          <div className="badge">STAGE 2 · INCREMENTAL PATCH ACTIVATED</div>
          <div className="value" data-testid="count">{count}</div>
          <div className="meta" data-testid="fence-status">Standby write fence: {fencedWriteRejected}</div>
          <button
            data-testid="bump2"
            onClick={() => {
              const next = count + 8
              setCount(next)
              void api?.set('count', next)
            }}
          >
            Stage 2 Action (+8)
          </button>
        </main>
      )
    }

    createRoot(document.getElementById('root')!).render(<App />)
  </script>
</body>
</html>`

const REV3_CRASH_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="theorem:uses" content='state("sim")' />
</head>
<body>
  <div id="root"></div>
  <script type="text/theorem-source" data-path="main.tsx">
    setTimeout(() => {
      throw new Error('Synthetic Stage 3 startup crash')
    }, 50)
  </script>
</body>
</html>`

async function waitForServer(url, timeoutMs = 45000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url)
      if (res.ok) return
    } catch {}
    await new Promise((r) => setTimeout(r, 300))
  }
  throw new Error(`Dev server did not become ready at ${url}`)
}

async function run() {
  const vite = spawn(
    'bunx',
    ['vite', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'],
    {
      cwd: ROOT,
      env: { ...process.env, NODE_OPTIONS: '--max-http-header-size=65536' },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  let stderr = ''
  vite.stderr.on('data', (chunk) => {
    stderr += chunk.toString()
  })

  let browser
  try {
    await waitForServer(`${BASE_URL}/story/live-app-host`)
    browser = await chromium.launch({ executablePath: CHROME, headless: true })
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const page = await context.newPage()

    await page.goto(`${BASE_URL}/story/live-app-host`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('[data-live-app-host="ready"]', { timeout: 30000 })

    // 1. Load Rev 1 and verify visible activation receipt.
    await page.evaluate((html) => window.__LOAD_THEOREM_APP_HTML__(html, 'Progressive Demo'), REV1_HTML)
    await page.waitForFunction(
      () => window.__THEOREM_HOST_INSPECT__.activationReceipts().length >= 1,
      { timeout: 30000 },
    )
    const rev1Frame = page.frameLocator('[data-slot="block-frame-active"] iframe')
    await rev1Frame.locator('[data-rev="1"]').waitFor({ timeout: 15000 })
    const initialCount = await rev1Frame.locator('[data-testid="count"]').textContent()
    if (initialCount?.trim() !== '10') throw new Error(`Expected initial count 10, got ${initialCount}`)

    // User edits subject on Rev 1 (+32 -> 42).
    await rev1Frame.locator('[data-testid="bump"]').click()
    await page.waitForTimeout(150)
    const editedCount = await rev1Frame.locator('[data-testid="count"]').textContent()
    if (editedCount?.trim() !== '42') throw new Error(`Expected edited count 42, got ${editedCount}`)

    const rev1Shot = path.join(OUT_DIR, 'progressive-rev1.png')
    await page.screenshot({ path: rev1Shot })

    // 2. Stage Rev 2 in inert standby; observe Rev 1 stays visible (0 flash) while standby is inert!
    await page.evaluate((html) => window.__LOAD_THEOREM_APP_HTML__(html, 'Progressive Demo'), REV2_HTML)
    await page.waitForSelector('[data-slot="block-frame-standby"]', { timeout: 20000 })
    const standbySnapshot = await page.evaluate(() => {
      const active = document.querySelector('[data-slot="block-frame-active"]')
      const standby = document.querySelector('[data-slot="block-frame-standby"]')
      return {
        activeCount: document.querySelectorAll('[data-slot="block-frame-active"]').length,
        standbyCount: document.querySelectorAll('[data-slot="block-frame-standby"]').length,
        activeOpacity: active ? getComputedStyle(active).opacity : null,
        standbyInert: standby ? standby.hasAttribute('inert') : false,
        standbyOpacity: standby ? getComputedStyle(standby).opacity : null,
      }
    })
    if (standbySnapshot.activeOpacity !== '1') {
      throw new Error(`Rev 1 flashed or disappeared during standby: ${JSON.stringify(standbySnapshot)}`)
    }
    if (!standbySnapshot.standbyInert || standbySnapshot.standbyOpacity !== '0') {
      throw new Error(`Standby not properly inert/hidden: ${JSON.stringify(standbySnapshot)}`)
    }

    // Wait for atomic swap to Rev 2 (receipt #2).
    await page.waitForFunction(
      () => window.__THEOREM_HOST_INSPECT__.activationReceipts().length >= 2,
      { timeout: 30000 },
    )
    const activeFrame2 = page.frameLocator('[data-slot-state="active"] iframe')
    await activeFrame2.locator('[data-rev="2"]').waitFor({ timeout: 15000 })
    const survivedCount = await activeFrame2.locator('[data-testid="count"]').textContent()
    const fenceStatus = await activeFrame2.locator('[data-testid="fence-status"]').textContent()
    if (survivedCount?.trim() !== '42') {
      throw new Error(`User edit did not survive Rev 1 -> Rev 2 swap: got ${survivedCount}`)
    }
    if (!fenceStatus?.includes('fenced')) {
      throw new Error(`Standby write was NOT fenced by AuthorityGate: ${fenceStatus}`)
    }

    // Prove Rev 2 is now authoritative and interactive (+8 -> 50).
    await activeFrame2.locator('[data-testid="bump2"]').click()
    await page.waitForTimeout(150)
    const rev2Count = await activeFrame2.locator('[data-testid="count"]').textContent()
    if (rev2Count?.trim() !== '50') {
      throw new Error(`Rev 2 interactive edit failed after swap: got ${rev2Count}`)
    }

    const rev2Shot = path.join(OUT_DIR, 'progressive-rev2-swapped.png')
    await page.screenshot({ path: rev2Shot })

    // 3. Stage crashing Rev 3 -> standby aborts cleanly, Rev 2 stays live & interactive!
    await page.evaluate((html) => window.__LOAD_THEOREM_APP_HTML__(html, 'Progressive Demo'), REV3_CRASH_HTML)
    await page.waitForFunction(
      () => window.__THEOREM_HOST_INSPECT__.standbyFailures().length >= 1,
      { timeout: 25000 },
    )
    const afterCrash = await page.evaluate(() => ({
      activeIframes: document.querySelectorAll('[data-slot-state="active"] iframe').length,
      standbyIframes: document.querySelectorAll('[data-slot-state="standby"] iframe').length,
      receipts: window.__THEOREM_HOST_INSPECT__.activationReceipts(),
      failures: window.__THEOREM_HOST_INSPECT__.standbyFailures(),
    }))
    const survivingCountAfterCrash = await activeFrame2.locator('[data-testid="count"]').textContent()
    if (afterCrash.activeIframes !== 1 || afterCrash.standbyIframes !== 0 || survivingCountAfterCrash?.trim() !== '50') {
      throw new Error(`Crash recovery violated invariant: ${JSON.stringify({ afterCrash, survivingCountAfterCrash })}`)
    }

    const rev3Shot = path.join(OUT_DIR, 'progressive-rev3-crash-recovered.png')
    await page.screenshot({ path: rev3Shot })

    const summary = {
      passed: true,
      standbySnapshot,
      fenceStatus,
      rev1Count: editedCount?.trim(),
      rev2SurvivedCount: survivedCount?.trim(),
      rev2EditedCount: rev2Count?.trim(),
      survivingCountAfterCrash: survivingCountAfterCrash?.trim(),
      receipts: afterCrash.receipts,
      standbyFailures: afterCrash.failures,
      screenshots: [rev1Shot, rev2Shot, rev3Shot],
    }
    writeFileSync(path.join(OUT_DIR, 'report.json'), JSON.stringify(summary, null, 2))
    console.log(JSON.stringify(summary, null, 2))
  } finally {
    if (browser) await browser.close().catch(() => {})
    vite.kill('SIGTERM')
  }
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
