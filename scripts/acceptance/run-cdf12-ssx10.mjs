#!/usr/bin/env node
// SOURCING: Live diagnostic orchestrator for Composable Design Framework 1.2 &
// Spatial Surface and Xanadu 1.0 (`docs/specs/design-spatial-xanadu-2026-12-10/`).
// Starts the real Theorem-UI Vite application, writes live candidate/font/adapter
// bindings, executes `acceptance_runner.py` across all 12 executable probes
// (`CDF12-A01`–`A06`, `SSX10-A01`–`A06`; the adapter reports fixture-only probes as
// blocked), and captures reference studio fixture and Settings renders into
// `docs/plans/evidence/design-spatial-xanadu-2026-12-10/`.

import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(__dirname, '../..')
const SPEC_ACCEPTANCE_DIR = join(
  REPO_ROOT,
  'docs/specs/design-spatial-xanadu-2026-12-10/acceptance',
)
const RUNNER_PY = join(SPEC_ACCEPTANCE_DIR, 'acceptance_runner.py')
const ADAPTER_MJS = join(REPO_ROOT, 'scripts/acceptance/cdf12-ssx10-adapter.mjs')
const EVIDENCE_OUT_DIR = join(
  REPO_ROOT,
  'docs/plans/evidence/design-spatial-xanadu-2026-12-10',
)

const PORT = Number(process.env.THEOREM_ACCEPTANCE_PORT || 3138)
const ORIGIN = `http://127.0.0.1:${PORT}`
const CHROME_EXECUTABLE =
  process.env.E2E_CHROMIUM ||
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const FONT_FILE_PATHS = {
  body: '/Library/Fonts/Inter-Regular.ttf',
  title: '/Library/Fonts/Inter-Bold.ttf',
  code: '/Users/travisgilbert/Library/Fonts/JetBrainsMono[wght].ttf',
}

function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex')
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
    const raw = buffer.subarray(nameOff + strOff + soff, nameOff + strOff + soff + len)
    if (pid === 3 && (eid === 1 || eid === 10) && lid === 0x0409 && [1, 4, 5, 6].includes(nid)) {
      names[nid] = Buffer.from(raw).swap16().toString('utf16le')
    } else if (pid === 1 && eid === 0 && !(nid in names) && [1, 4, 5, 6].includes(nid)) {
      names[nid] = raw.toString('latin1')
    }
  }
  return {
    family: names[1] || null,
    version: names[5] || null,
    postscript_name: names[6] || null,
  }
}

async function waitForServer(url, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url)
      if (res.ok) return true
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 350))
  }
  return false
}

// The spatial renders show the reference studio fixture story, not the product
// Spaces view, which needs a signed-in Space owner; file names say so.
async function captureReviewRenders() {
  mkdirSync(EVIDENCE_OUT_DIR, { recursive: true })
  const browser = await chromium.launch({
    headless: true,
    executablePath: CHROME_EXECUTABLE,
    args: ['--force-color-profile=srgb', '--enable-webgl', '--ignore-gpu-blocklist'],
  })

  const hideDevCss = `
    body > div:not(:has([data-story])):not([data-story]) { display: none !important; }
  `

  try {
    // 1. Wide Spatial Xanadu Studio — Dark, Orbited Dark, Orthographic Dark, Light
    const wideCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
    })
    const widePage = await wideCtx.newPage()
    await widePage.goto(`${ORIGIN}/story/spatial-xanadu-studio`, {
      waitUntil: 'domcontentloaded',
    })
    await widePage.addStyleTag({ content: hideDevCss })
    await widePage.waitForSelector('[data-story="spatial-xanadu-studio"]', {
      timeout: 30_000,
    })
    await widePage.waitForSelector('[data-spatial-stage][data-spatial-backend="webgl2"]', {
      timeout: 15_000,
    })

    // Dark baseline perspective
    await widePage.evaluate(() => {
      document.documentElement.classList.add('dark')
    })
    await widePage.waitForTimeout(350)
    await widePage.screenshot({
      path: join(EVIDENCE_OUT_DIR, 'reference-studio-fixture-dark.png'),
      type: 'png',
    })

    // Real pointer orbit drag on empty 3D background to demonstrate 3D world-grid parallax & CAD solids
    const stageBox = await widePage.locator('[data-spatial-stage]').boundingBox()
    if (stageBox) {
      const startX = stageBox.x + 140
      const startY = stageBox.y + 240
      await widePage.mouse.move(startX, startY)
      await widePage.mouse.down()
      await widePage.mouse.move(startX + 165, startY - 90, { steps: 14 })
      await widePage.mouse.up()
    }
    await widePage.waitForTimeout(300)
    await widePage.screenshot({
      path: join(EVIDENCE_OUT_DIR, 'reference-studio-fixture-orbited-dark.png'),
      type: 'png',
    })

    // Switch to light mode and reset to Home isometric framing for clean dark vs light comparison
    await widePage.evaluate(() => {
      document.documentElement.classList.remove('dark')
    })
    await widePage.getByRole('button', { name: 'Home' }).click()
    await widePage.waitForTimeout(350)
    await widePage.screenshot({
      path: join(EVIDENCE_OUT_DIR, 'reference-studio-fixture-light.png'),
      type: 'png',
    })
    await wideCtx.close()

    // 2. Narrow viewport (`390x844`) — Light mode content-aware overlay reflow & safe bottom composer
    const narrowCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
    })
    const narrowPage = await narrowCtx.newPage()
    await narrowPage.goto(`${ORIGIN}/story/spatial-xanadu-studio`, {
      waitUntil: 'domcontentloaded',
    })
    await narrowPage.addStyleTag({ content: hideDevCss })
    await narrowPage.waitForSelector('[data-story="spatial-xanadu-studio"]', {
      timeout: 30_000,
    })
    await narrowPage.waitForSelector(
      '[data-spatial-stage][data-spatial-backend="webgl2"]',
      { timeout: 30_000 },
    )
    await narrowPage.evaluate(() => {
      document.documentElement.classList.remove('dark')
    })
    await narrowPage.waitForTimeout(350)
    await narrowPage.screenshot({
      path: join(EVIDENCE_OUT_DIR, 'reference-studio-fixture-narrow-light.png'),
      type: 'png',
    })
    await narrowCtx.close()

    // 3. Appearance Settings with CDF 1.2 Design Profile Preview/Commit/Import controls (Light & Dark)
    const settingsCtx = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      deviceScaleFactor: 2,
    })
    const settingsPage = await settingsCtx.newPage()
    await settingsPage.goto(`${ORIGIN}/story/settings-appearance`, {
      waitUntil: 'domcontentloaded',
    })
    await settingsPage.addStyleTag({ content: hideDevCss })
    await settingsPage.waitForSelector('[aria-label="Design profile"]', {
      timeout: 30_000,
    })
    await settingsPage.locator('[aria-label="Design profile"]').scrollIntoViewIfNeeded()
    await settingsPage.evaluate(() => {
      document.documentElement.classList.remove('dark')
    })
    await settingsPage.waitForTimeout(300)
    await settingsPage.screenshot({
      path: join(EVIDENCE_OUT_DIR, 'settings-appearance-cdf12-light.png'),
      type: 'png',
    })

    await settingsPage.evaluate(() => {
      document.documentElement.classList.add('dark')
    })
    await settingsPage.waitForTimeout(300)
    await settingsPage.screenshot({
      path: join(EVIDENCE_OUT_DIR, 'settings-appearance-cdf12-dark.png'),
      type: 'png',
    })
    await settingsCtx.close()
  } finally {
    await browser.close()
  }
}

async function main() {
  const onlyArgs = []
  for (let i = 2; i < process.argv.length; i++) {
    if (process.argv[i] === '--only' && process.argv[i + 1]) {
      onlyArgs.push('--only', process.argv[i + 1])
      i++
    }
  }
  const skipRenders = process.argv.includes('--skip-renders')

  const alreadyUp = await waitForServer(`${ORIGIN}/stories.json`, 1200)
  let viteProc = null

  if (!alreadyUp) {
    if (!existsSync(join(REPO_ROOT, 'src/terminal-wasm/theorem_terminal.js'))) {
      process.stdout.write('Building terminal WASM bindings (terminal/build.sh)...\n')
      execFileSync('sh', ['terminal/build.sh'], { cwd: REPO_ROOT, stdio: 'inherit' })
    }
    process.stdout.write(`Starting live Theorem-UI Vite server at ${ORIGIN}...\n`)
    viteProc = spawn(
      process.execPath,
      ['node_modules/vite/bin/vite.js', 'dev', '--host', '127.0.0.1', '--port', String(PORT)],
      {
        cwd: REPO_ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, BROWSER: 'none' },
      },
    )
    const ready = await waitForServer(`${ORIGIN}/stories.json`, 45_000)
    if (!ready) {
      viteProc.kill('SIGTERM')
      throw new Error(`Theorem-UI Vite dev server failed to start at ${ORIGIN}`)
    }
  }

  try {
    const gitCommit = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: REPO_ROOT,
      encoding: 'utf-8',
    }).trim()
    const dirtyStat = execFileSync('git', ['status', '--porcelain'], {
      cwd: REPO_ROOT,
      encoding: 'utf-8',
    }).trim()
    const buildId = dirtyStat
      ? `theorem-ui-worktree-${gitCommit.slice(0, 12)}-dirty`
      : `theorem-ui-${gitCommit.slice(0, 12)}`
    const chromeVersion = execFileSync(CHROME_EXECUTABLE, ['--version'], {
      encoding: 'utf-8',
    }).trim()
    const adapterBytes = readFileSync(ADAPTER_MJS)
    const adapterSha256 = sha256Hex(adapterBytes)

    const scratchDir =
      process.env.THEOREM_ACCEPTANCE_SCRATCH_DIR ||
      mkdtempSync(join(tmpdir(), 'theorem-cdf12-ssx10-run-'))
    mkdirSync(scratchDir, { recursive: true })

    const candidateJsonPath = join(scratchDir, 'candidate.json')
    const fontPinsJsonPath = join(scratchDir, 'font-pins.json')
    const adapterArgvJsonPath = join(scratchDir, 'adapter-argv.json')
    const scratchReportPath = join(scratchDir, 'candidate-probes.json')

    const candidateConfig = {
      schema: 'theorem.acceptance.candidate/1',
      status: 'configured',
      candidates: [
        {
          repository: 'Theoremrs/Theorem-UI',
          commit: gitCommit,
          build_id: buildId,
        },
      ],
      adapter: {
        id: 'theorem-ui-playwright-chrome-adapter',
        revision: '1.0.0',
        sha256: adapterSha256,
      },
      environment: {
        id: `darwin-${process.arch}-chrome-webgl2`,
        platform: `${process.platform}-${process.arch}`,
        host_version: chromeVersion,
        renderer: 'webgl2',
      },
    }
    writeFileSync(candidateJsonPath, JSON.stringify(candidateConfig, null, 2))

    const weights = { body: 400, title: 700, code: 400 }
    const faces = {}
    for (const [role, fp] of Object.entries(FONT_FILE_PATHS)) {
      const buf = readFileSync(fp)
      const meta = parseOpenTypeNames(buf)
      faces[role] = {
        family: meta.family,
        weight: weights[role],
        postscript_name: meta.postscript_name,
        version: meta.version,
        sha256: sha256Hex(buf),
      }
    }
    writeFileSync(
      fontPinsJsonPath,
      JSON.stringify(
        {
          schema: 'theorem.acceptance.font-pins/1',
          status: 'configured',
          faces,
        },
        null,
        2,
      ),
    )

    writeFileSync(
      adapterArgvJsonPath,
      JSON.stringify([process.execPath, ADAPTER_MJS], null, 2),
    )

    process.stdout.write(
      `Executing acceptance_runner.py (${onlyArgs.length ? onlyArgs.join(' ') : 'all 12 executable probes'})...\n`,
    )
    const pyArgs = [
      RUNNER_PY,
      '--candidate',
      candidateJsonPath,
      '--font-pins',
      fontPinsJsonPath,
      '--adapter-argv',
      adapterArgvJsonPath,
      '--seed',
      '215',
      '--timeout',
      '180',
      '--output',
      scratchReportPath,
      ...onlyArgs,
    ]

    const pyProc = spawn('python3', pyArgs, {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        THEOREM_ACCEPTANCE_ORIGIN: ORIGIN,
        E2E_CHROMIUM: CHROME_EXECUTABLE,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    let stdoutStr = ''
    let stderrStr = ''
    pyProc.stdout.on('data', (d) => {
      stdoutStr += d.toString()
    })
    pyProc.stderr.on('data', (d) => {
      stderrStr += d.toString()
    })
    const exitCode = await new Promise((resolveCode) => {
      pyProc.on('close', resolveCode)
    })

    if (stdoutStr) process.stdout.write(stdoutStr)
    if (stderrStr) process.stderr.write(stderrStr)

    const report = JSON.parse(readFileSync(scratchReportPath, 'utf-8'))
    for (const s of report.scenarios) {
      const failedCases = (s.cases || []).filter((c) => c.status !== 'passed')
      process.stdout.write(
        `  [${s.id}] ${s.probe_status.toUpperCase()} (${(s.cases || []).length - failedCases.length}/${(s.cases || []).length} cases)${s.reason ? ` — ${s.reason}` : ''}\n`,
      )
      for (const fc of failedCases) {
        process.stdout.write(`    - ${fc.case_id}: ${fc.status} — ${fc.reason || ''}\n`)
      }
    }

    // Save portable summary report into docs/plans/evidence/design-spatial-xanadu-2026-12-10/
    if (onlyArgs.length === 0) {
      mkdirSync(EVIDENCE_OUT_DIR, { recursive: true })
      copyFileSync(scratchReportPath, join(EVIDENCE_OUT_DIR, 'candidate-probes.json'))
    }

    if (!skipRenders && onlyArgs.length === 0) {
      process.stdout.write('Capturing reference studio fixture and Settings renders...\n')
      await captureReviewRenders()
      process.stdout.write(`Saved renders and candidate-probes.json to ${EVIDENCE_OUT_DIR}\n`)
    }

    if (exitCode !== 0) {
      process.exitCode = exitCode
    }
  } finally {
    if (viteProc) {
      viteProc.kill('SIGTERM')
    }
  }
}

main().catch((err) => {
  process.stderr.write(`${err?.stack || err}\n`)
  process.exit(1)
})
