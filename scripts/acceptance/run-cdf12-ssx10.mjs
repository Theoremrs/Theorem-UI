#!/usr/bin/env node
// SOURCING: Live signed-in diagnostic orchestrator for Composable Design Framework 1.2 &
// Spatial Surface and Xanadu 1.0 (`docs/specs/design-spatial-xanadu-2026-12-10/`).
// Boots the full Theorem signed-in stack (`scripts/e2e/stack.mjs` + `rustyred-thg-server` +
// local OIDC + Vite UI) on isolated ports and an ephemeral data directory, signs in via the
// real OIDC login route, executes `acceptance_runner.py` across all 12 executable probes
// (`CDF12-A01`–`A06`, `SSX10-A01`–`A06`), and captures signed-in product screenshots and
// WebM recordings on `/spaces` and `/settings/appearance` into
// `docs/plans/evidence/design-spatial-xanadu-2026-12-10/`.

import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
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

const UI_PORT = Number(process.env.THEOREM_ACCEPTANCE_PORT || 3142)
const API_PORT = Number(process.env.THEOREM_ACCEPTANCE_API_PORT || UI_PORT + 5200)
const IDENTITY_PORT = Number(
  process.env.THEOREM_ACCEPTANCE_IDENTITY_PORT || UI_PORT + 5206,
)
const SCRIPTED_PORT = Number(
  process.env.THEOREM_ACCEPTANCE_SCRIPTED_PORT || UI_PORT + 5204,
)
const ORIGIN = `http://localhost:${UI_PORT}`

const DEFAULT_SERVER_BIN =
  '/Volumes/SSD Samsung/theorem-slots/slot-1/debug/rustyred-thg-server'
const SERVER_BIN = process.env.E2E_SERVER_BIN || DEFAULT_SERVER_BIN
const SERVER_REPO = '/Volumes/SSD Samsung/theorem-slots/slot-1'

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
      names[nid] = Buffer.from(raw).swap16().toString('utf16le')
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
    version: names[5] || null,
    postscript_name: names[6] || null,
  }
}

async function waitForHttp(url, acceptStatuses = [200], timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url)
      if (acceptStatuses.includes(res.status)) return res.status
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 400))
  }
  return null
}

async function signInAndSaveStorageState(storageStatePath, account = 'claude-e2e') {
  const browser = await chromium.launch({
    headless: true,
    executablePath: CHROME_EXECUTABLE,
    args: ['--force-color-profile=srgb', '--enable-webgl', '--ignore-gpu-blocklist'],
  })
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    })
    const res = await context.request.get(`${ORIGIN}/api/chat/v1/bootstrap`, {
      timeout: 60_000,
    })
    if (res.status() === 401) {
      const page = await context.newPage()
      await page.goto(`${ORIGIN}/login`, {
        waitUntil: 'domcontentloaded',
        timeout: 60_000,
      })
      await page
        .getByRole('button', { name: /sign in|continue/i })
        .first()
        .click()
      await page.locator('input[name="login"]').waitFor({ timeout: 30_000 })
      await page.locator('input[name="login"]').fill(account)
      await page
        .locator('input[name="password"]')
        .fill(randomBytes(12).toString('hex'))
      await page.getByRole('button', { name: 'Sign-in' }).click()
      await page.getByRole('button', { name: 'Continue' }).click()
      await page.waitForURL(
        (url) =>
          url.href.startsWith(ORIGIN) && !url.pathname.startsWith('/login'),
        { timeout: 60_000 },
      )
      await page.waitForFunction(
        () => Boolean(window.__theoremProductRuntime),
        null,
        { timeout: 60_000 },
      )
      await page.close()
    }
    await context.storageState({ path: storageStatePath })
    await context.close()
  } finally {
    await browser.close()
  }
}

const FFMPEG_BIN =
  process.env.FFMPEG_BIN ||
  (existsSync('/opt/homebrew/bin/ffmpeg') ? '/opt/homebrew/bin/ffmpeg' : 'ffmpeg')

function encodeFramesToWebm(framesDir, outputWebmPath, fps = 8) {
  execFileSync(
    FFMPEG_BIN,
    [
      '-y',
      '-framerate',
      String(fps),
      '-i',
      join(framesDir, 'frame-%03d.png'),
      '-c:v',
      'libvpx',
      '-b:v',
      '2M',
      '-pix_fmt',
      'yuv420p',
      outputWebmPath,
    ],
    { stdio: 'pipe' },
  )
}

async function captureProductReviewRenders(storageStatePath) {
  mkdirSync(EVIDENCE_OUT_DIR, { recursive: true })
  const videoScratch = mkdtempSync(join(tmpdir(), 'theorem-spatial-webm-'))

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
    // 1. Real signed-in `/spaces` 3D Spatial View (`SpaceSpatialView`) + WebM interaction recording
    const videoDir1 = join(videoScratch, 'spaces-3d')
    mkdirSync(videoDir1, { recursive: true })
    let frameIdx1 = 0
    const snapFrame1 = async (pg) => {
      const idx = String(frameIdx1++).padStart(3, '0')
      await pg.screenshot({
        path: join(videoDir1, `frame-${idx}.png`),
        type: 'png',
      })
    }
    const wideCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      storageState: storageStatePath,
    })
    const widePage = await wideCtx.newPage()
    await widePage.goto(`${ORIGIN}/spaces`, {
      waitUntil: 'domcontentloaded',
      timeout: 60_000,
    })
    await widePage.waitForFunction(
      () => Boolean(window.__theoremProductRuntime),
      null,
      { timeout: 60_000 },
    )

    // Seed a rich signed-in Space with frameless CADrs solids, a project note, and a pinned Xanadu seed
    const showcaseSpaceId = await widePage.evaluate(async () => {
      const rt = window.__theoremProductRuntime
      const { projectId } = rt.getContext()
      const rootSeed = rt.projectSeed(projectId, 'Project Space')
      const showcase = await rt.createChildSpace(
        rootSeed.spaceId,
        'Actuator Assembly & Xanadu Synthesis',
      )
      const seed = {
        kind: 'custom',
        spaceId: showcase.spaceId,
        parent: rootSeed.spaceId,
        title: showcase.title,
      }
      const bracket = await rt.createCadDocument({
        title: 'Flange Bracket A1',
        solidKind: 'flange-bracket',
        declaredUnit: 'mm',
        parameters: {
          width: 44,
          depth: 32,
          height: 22,
          boreRadius: 6,
          chamfer: true,
          stiffenerRib: true,
        },
      })
      const spool = await rt.createCadDocument({
        title: 'Threaded Spool S2',
        solidKind: 'threaded-spool',
        declaredUnit: 'mm',
        parameters: {
          width: 28,
          depth: 28,
          height: 36,
          boreRadius: 5,
          chamfer: true,
          stiffenerRib: false,
        },
        graphRole: 'output',
      })
      await rt.placeCadDocumentOnSpace({
        seed,
        cadDocumentId: bracket.documentId,
        label: bracket.title,
        rect: { x: -110, y: -40, w: 180, h: 140 },
      })
      const spoolPlace = await rt.placeCadDocumentOnSpace({
        seed,
        cadDocumentId: spool.documentId,
        label: spool.title,
        rect: { x: 90, y: -30, w: 180, h: 140 },
      })
      await rt.placeSettledSeedOnSpace({
        projectId,
        spaceSeed: seed,
        sourceThreadId: 'thread:design-review',
        blockId: 'blk-tolerance-spec',
        objectId: bracket.documentId,
        pinnedRevision: bracket.cadObject.revision,
        markdown:
          'Pinned clearance note: maintain 0.15 mm bore tolerance across thermal sweep.',
        rect: { x: -20, y: 120, w: 240, h: 110 },
      })

      rt.useAppearance.getState().loadSelection({
        preset: 'expressive',
        overrides: {
          cdfProfileId: 'theorem-expressive-v12',
          density: 'comfortable',
        },
      })
      rt.useCanvasView
        .getState()
        .enter({ spaceId: showcase.spaceId, title: showcase.title })
      rt.useCanvasView
        .getState()
        .setSurfaceMode(showcase.spaceId, 'spatial-3d')
      return { spaceId: showcase.spaceId, selectedId: spoolPlace.placementId }
    })

    await widePage.waitForSelector('[data-spatial-stage]', { timeout: 30_000 })
    await widePage.waitForTimeout(450)
    await widePage.evaluate(({ spaceId, selectedId }) => {
      const view = window.__theoremSpatialViews.get(`view:space:${spaceId}`)
      view?.selectPlacement(selectedId)
    }, showcaseSpaceId)
    const stageLoc = widePage.locator('[data-spatial-stage]')
    await stageLoc.getByRole('button', { name: 'Fit to view' }).click()

    // Dark perspective render
    // next-themes reads the colour scheme; a bare class flip leaves its
    // resolvedTheme (and so the 3D stage) on light.
    await widePage.emulateMedia({ colorScheme: 'dark' })
    await widePage.waitForFunction(
      () => document.documentElement.classList.contains('dark'),
    )
    await widePage.waitForTimeout(450)
    await widePage.screenshot({
      path: join(EVIDENCE_OUT_DIR, 'spaces-3d-dark.png'),
      type: 'png',
    })
    for (let k = 0; k < 4; k++) await snapFrame1(widePage)

    // Real pointer orbit drag + projection switch for WebM recording & orbited screenshot
    const stageBox = await stageLoc.boundingBox()
    if (stageBox) {
      const sx = stageBox.x + stageBox.width * 0.48
      const sy = stageBox.y + stageBox.height * 0.52
      await widePage.mouse.move(sx, sy)
      await widePage.mouse.down()
      for (let step = 1; step <= 12; step++) {
        await widePage.mouse.move(
          sx + (180 * step) / 12,
          sy - (85 * step) / 12,
        )
        await snapFrame1(widePage)
      }
      await widePage.mouse.up()
    }
    await widePage.waitForTimeout(300)
    await widePage.screenshot({
      path: join(EVIDENCE_OUT_DIR, 'spaces-3d-orbited-dark.png'),
      type: 'png',
    })
    for (let k = 0; k < 4; k++) await snapFrame1(widePage)

    // Switch to light mode, Home orientation + Fit
    await widePage.evaluate(() => {
      document.documentElement.classList.remove('dark')
    })
    await stageLoc.getByRole('button', { name: 'Home', exact: true }).click()
    await stageLoc.getByRole('button', { name: 'Fit to view' }).click()
    await widePage.waitForTimeout(450)
    await widePage.screenshot({
      path: join(EVIDENCE_OUT_DIR, 'spaces-3d-light.png'),
      type: 'png',
    })
    for (let k = 0; k < 4; k++) await snapFrame1(widePage)

    // Save camera bookmark, flip to 2D board and back to 3D in the WebM video
    await stageLoc.getByRole('button', { name: 'Save view' }).click()
    await widePage.waitForTimeout(250)
    await snapFrame1(widePage)
    await stageLoc.getByRole('button', { name: '2D board' }).click()
    await widePage.waitForTimeout(400)
    for (let k = 0; k < 4; k++) await snapFrame1(widePage)
    await widePage.getByRole('button', { name: '3D', exact: true }).click()
    await widePage.waitForTimeout(450)
    for (let k = 0; k < 4; k++) await snapFrame1(widePage)
    await wideCtx.close()

    encodeFramesToWebm(
      videoDir1,
      join(EVIDENCE_OUT_DIR, 'spaces-3d-interaction.webm'),
      8,
    )

    // 2. Chat-to-Spaces continuity WebM
    const videoDir2 = join(videoScratch, 'chat-continuity')
    mkdirSync(videoDir2, { recursive: true })
    let frameIdx2 = 0
    const snapFrame2 = async (pg) => {
      const idx = String(frameIdx2++).padStart(3, '0')
      await pg.screenshot({
        path: join(videoDir2, `frame-${idx}.png`),
        type: 'png',
      })
    }
    const contCtx = await browser.newContext({
      viewport: { width: 1280, height: 840 },
      deviceScaleFactor: 1,
      storageState: storageStatePath,
    })
    const contPage = await contCtx.newPage()
    await contPage.goto(`${ORIGIN}/`, {
      waitUntil: 'domcontentloaded',
      timeout: 60_000,
    })
    await contPage.waitForFunction(
      () => Boolean(window.__theoremProductRuntime),
      null,
      { timeout: 60_000 },
    )
    await contPage.evaluate(async () => {
      const rt = window.__theoremProductRuntime
      const draft = 'Unsent synthesis draft preserved across Chat → 3D Spaces.'
      rt.aui.composer().setText(draft)
      rt.useComposer.getState().setDraft(draft)
    })
    await contPage.waitForTimeout(350)
    for (let k = 0; k < 4; k++) await snapFrame2(contPage)
    await contPage.keyboard.press('Alt+Shift+KeyL')
    await contPage.waitForTimeout(400)
    for (let k = 0; k < 5; k++) await snapFrame2(contPage)
    await contPage.goto(`${ORIGIN}/spaces`, {
      waitUntil: 'domcontentloaded',
      timeout: 60_000,
    })
    await contPage.waitForFunction(
      () => Boolean(window.__theoremProductRuntime),
      null,
      { timeout: 60_000 },
    )
    await contPage.evaluate((sid) => {
      const rt = window.__theoremProductRuntime
      rt.useCanvasView
        .getState()
        .enter({ spaceId: sid, title: 'Actuator Assembly & Xanadu Synthesis' })
      rt.useCanvasView.getState().setSurfaceMode(sid, 'spatial-3d')
    }, showcaseSpaceId.spaceId)
    await contPage.waitForSelector('[data-spatial-stage]', { timeout: 30_000 })
    await contPage.waitForTimeout(450)
    for (let k = 0; k < 6; k++) await snapFrame2(contPage)
    await contCtx.close()

    encodeFramesToWebm(
      videoDir2,
      join(EVIDENCE_OUT_DIR, 'chat-to-spaces-3d-continuity.webm'),
      6,
    )

    // 3. Narrow mobile viewport (`390x844`) on signed-in `/spaces` 3D view
    const narrowCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      storageState: storageStatePath,
    })
    const narrowPage = await narrowCtx.newPage()
    await narrowPage.goto(`${ORIGIN}/spaces`, {
      waitUntil: 'domcontentloaded',
      timeout: 60_000,
    })
    await narrowPage.waitForFunction(
      () => Boolean(window.__theoremProductRuntime),
      null,
      { timeout: 60_000 },
    )
    await narrowPage.evaluate((sid) => {
      document.documentElement.classList.remove('dark')
      const rt = window.__theoremProductRuntime
      rt.useCanvasView
        .getState()
        .enter({ spaceId: sid, title: 'Actuator Assembly & Xanadu Synthesis' })
      rt.useCanvasView.getState().setSurfaceMode(sid, 'spatial-3d')
    }, showcaseSpaceId.spaceId)
    await narrowPage.waitForSelector('[data-spatial-stage]', {
      timeout: 30_000,
    })
    await narrowPage.waitForTimeout(450)
    await narrowPage.screenshot({
      path: join(EVIDENCE_OUT_DIR, 'spaces-3d-narrow-light.png'),
      type: 'png',
    })
    await narrowCtx.close()

    // 4. Signed-in `/settings/appearance` with CDF 1.2 Design Profile controls (Light & Dark)
    const settingsCtx = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      deviceScaleFactor: 2,
      storageState: storageStatePath,
    })
    const settingsPage = await settingsCtx.newPage()
    await settingsPage.goto(`${ORIGIN}/settings/appearance`, {
      waitUntil: 'domcontentloaded',
      timeout: 60_000,
    })
    await settingsPage.waitForSelector('[aria-label="Design profile"]', {
      timeout: 30_000,
    })
    await settingsPage
      .locator('[aria-label="Design profile"]')
      .scrollIntoViewIfNeeded()
    await settingsPage.evaluate(() => {
      document.documentElement.classList.remove('dark')
    })
    await settingsPage.waitForTimeout(300)
    await settingsPage.screenshot({
      path: join(EVIDENCE_OUT_DIR, 'settings-appearance-cdf12-light.png'),
      type: 'png',
    })

    await settingsPage.emulateMedia({ colorScheme: 'dark' })
    await settingsPage.waitForFunction(
      () => document.documentElement.classList.contains('dark'),
    )
    await settingsPage.waitForTimeout(300)
    await settingsPage.screenshot({
      path: join(EVIDENCE_OUT_DIR, 'settings-appearance-cdf12-dark.png'),
      type: 'png',
    })
    await settingsCtx.close()

    // Remove obsolete story-fixture screenshots so no fixture image sits beside product renders
    for (const oldName of [
      'reference-studio-fixture-dark.png',
      'reference-studio-fixture-orbited-dark.png',
      'reference-studio-fixture-light.png',
      'reference-studio-fixture-narrow-light.png',
    ]) {
      rmSync(join(EVIDENCE_OUT_DIR, oldName), { force: true })
    }
  } finally {
    await browser.close()
    rmSync(videoScratch, { recursive: true, force: true })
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

  if (!existsSync(join(REPO_ROOT, 'src/terminal-wasm/theorem_terminal.js'))) {
    process.stdout.write('Building terminal WASM bindings (terminal/build.sh)...\n')
    execFileSync('sh', ['terminal/build.sh'], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    })
  }
  if (!existsSync(join(REPO_ROOT, 'src/spatial-wasm/theorem_spatial_cadrs.js'))) {
    process.stdout.write('Building CADrs spatial WASM bindings (spatial/build.sh)...\n')
    execFileSync('sh', ['spatial/build.sh'], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    })
  }

  const scratchDir =
    process.env.THEOREM_ACCEPTANCE_SCRATCH_DIR ||
    mkdtempSync(join(tmpdir(), 'theorem-cdf12-ssx10-run-'))
  mkdirSync(scratchDir, { recursive: true })
  const storageStatePath = join(scratchDir, 'storage-state.json')

  const bootstrapStatus = await waitForHttp(
    `${ORIGIN}/api/chat/v1/bootstrap`,
    [200, 401],
    1500,
  )
  let stackProc = null
  let stackDataDir = null

  if (!bootstrapStatus) {
    if (!existsSync(SERVER_BIN)) {
      throw new Error(
        `Built rustyred-thg-server binary not found at "${SERVER_BIN}". Set E2E_SERVER_BIN.`,
      )
    }
    stackDataDir = mkdtempSync(join(tmpdir(), 'theorem-acceptance-e2e-data-'))
    process.stdout.write(
      `Booting full signed-in Theorem stack (UI ${ORIGIN}, API :${API_PORT})...\n`,
    )
    stackProc = spawn(
      process.execPath,
      ['scripts/e2e/stack.mjs'],
      {
        cwd: REPO_ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          BROWSER: 'none',
          E2E_SERVER_BIN: SERVER_BIN,
          E2E_DATA_DIR: stackDataDir,
          E2E_UI_PORT: String(UI_PORT),
          E2E_API_PORT: String(API_PORT),
          E2E_IDENTITY_PORT: String(IDENTITY_PORT),
          E2E_SCRIPTED_PORT: String(SCRIPTED_PORT),
          E2E_SCRIPTED_MODEL: '1',
        },
      },
    )
    let stackErr = ''
    stackProc.stderr.on('data', (d) => {
      stackErr += d.toString()
    })
    const readyStatus = await waitForHttp(
      `${ORIGIN}/api/chat/v1/bootstrap`,
      [200, 401],
      120_000,
    )
    if (!readyStatus) {
      stackProc.kill('SIGTERM')
      throw new Error(
        `Signed-in Theorem stack failed to start at ${ORIGIN}.\n${stackErr}`,
      )
    }
  }

  try {
    process.stdout.write(`Signing in test tenant on ${ORIGIN}...\n`)
    await signInAndSaveStorageState(storageStatePath)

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

    const candidates = [
      {
        repository: 'Theoremrs/Theorem-UI',
        commit: gitCommit,
        build_id: buildId,
      },
    ]
    if (existsSync(join(SERVER_REPO, '.git'))) {
      try {
        const serverCommit = execFileSync('git', ['rev-parse', 'HEAD'], {
          cwd: SERVER_REPO,
          encoding: 'utf-8',
        }).trim()
        if (/^[0-9a-f]{40}$/.test(serverCommit)) {
          candidates.push({
            repository: 'Theoremrs/Theorem',
            commit: serverCommit,
            build_id: `rustyred-thg-server-${serverCommit.slice(0, 12)}`,
          })
        }
      } catch {
        // single repo binding if server git metadata unavailable
      }
    }
    candidates.push({
      repository: 'netrondev/cadrs',
      commit: 'ac77606c3d56cc7627e1b77b8af6b73ee9eb49ec',
      build_id: 'theorem-spatial-cadrs-wasm32-ac77606c3d56',
    })

    const chromeVersion = execFileSync(CHROME_EXECUTABLE, ['--version'], {
      encoding: 'utf-8',
    }).trim()
    const adapterBytes = readFileSync(ADAPTER_MJS)
    const adapterSha256 = sha256Hex(adapterBytes)

    const candidateJsonPath = join(scratchDir, 'candidate.json')
    const fontPinsJsonPath = join(scratchDir, 'font-pins.json')
    const adapterArgvJsonPath = join(scratchDir, 'adapter-argv.json')
    const scratchReportPath = join(scratchDir, 'candidate-probes.json')

    const candidateConfig = {
      schema: 'theorem.acceptance.candidate/1',
      status: 'configured',
      candidates,
      adapter: {
        id: 'theorem-ui-signed-in-playwright-chrome-adapter',
        revision: '2.0.0',
        sha256: adapterSha256,
      },
      environment: {
        id: `darwin-${process.arch}-chrome-webgl2-live-stack`,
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
        THEOREM_ACCEPTANCE_STORAGE_STATE: storageStatePath,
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
        process.stdout.write(
          `    - ${fc.case_id}: ${fc.status} — ${fc.reason || ''}\n`,
        )
      }
    }

    if (onlyArgs.length === 0) {
      mkdirSync(EVIDENCE_OUT_DIR, { recursive: true })
      copyFileSync(
        scratchReportPath,
        join(EVIDENCE_OUT_DIR, 'candidate-probes.json'),
      )
    }

    if (!skipRenders && onlyArgs.length === 0) {
      process.stdout.write(
        'Capturing signed-in product screenshots and WebM recordings...\n',
      )
      await captureProductReviewRenders(storageStatePath)
      process.stdout.write(
        `Saved signed-in renders, WebM videos, and candidate-probes.json to ${EVIDENCE_OUT_DIR}\n`,
      )
    }

    if (exitCode !== 0) {
      process.exitCode = exitCode
    }
  } finally {
    if (stackProc) {
      stackProc.kill('SIGTERM')
      await new Promise((r) => setTimeout(r, 600))
    }
    if (stackDataDir) {
      rmSync(stackDataDir, { recursive: true, force: true })
    }
  }
}

main().catch((err) => {
  process.stderr.write(`${err?.stack || err}\n`)
  process.exit(1)
})
