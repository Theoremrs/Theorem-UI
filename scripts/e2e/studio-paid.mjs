// SOURCING: scripts/e2e/media-stack.mjs (real engine, UI, stand-in provider),
// ./media-guard.mjs (redaction, OpenRouter key read, outbound proxy), and
// ./media-lib.mjs (playwright-core).
//
// Studio R2 S11 end-to-end proof:
//   --dry-run   Loopback stand-in image provider + blocked RunPod worker URL
//               ($0 spend, proxy blocks all non-loopback hosts). Proves:
//               1. Preview & Design modes cannot dispatch (UI + openStudioView).
//               2. Paid actions quote first; changed inputs invalidate the quote
//                  (UI + server covered_request + during in-flight live request).
//               3. Uncertain external outcomes reconcile before retry (UI +
//                  openStudioView blocked until reconciled).
//               4. RunPod spatial worker quotes api.runpod.ai, refuses without
//                  approval, and invalidates on tweak / workerUrl changes.
//   --live      Bounded real OpenRouter proof (delta spend cap $0.10, maxImage 1,
//               redacted evidence in studio-r2.local/joint/paid/, 0 key leaks).
//
//   node scripts/e2e/studio-paid.mjs --dry-run
//   node scripts/e2e/studio-paid.mjs --live
import {
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createGuard, keyFigures, readKey, redactor } from './media-guard.mjs'

const DRY = process.argv.includes('--dry-run')
const LIVE = process.argv.includes('--live')
if (DRY === LIVE) {
  console.error(
    'say which: --dry-run (stand-ins, $0 spend) or --live (real OpenRouter, <= $0.10)',
  )
  process.exit(2)
}

const MAX_RUN_SPEND_USD = 0.1
const MAX_QUOTE_MICRO_USD = Math.round(MAX_RUN_SPEND_USD * 1_000_000)
const RUN_TIMEOUT_MS = Number(process.env.LIVE_TURN_TIMEOUT_MS ?? 240_000)
const STAMP = Date.now().toString(36)

const EVIDENCE = LIVE
  ? resolve(process.env.LIVE_EVIDENCE_DIR ?? 'studio-r2.local/joint/paid')
  : resolve(process.env.DRY_EVIDENCE_DIR ?? 'studio-r2.local/joint/paid-dry')
mkdirSync(join(EVIDENCE, 'shots'), { recursive: true })
process.env.SHOTS = join(EVIDENCE, 'shots')

// Wrap all stdout/stderr and evidence writes with secret redaction immediately.
let redact = redactor(undefined)
for (const method of ['log', 'error', 'warn']) {
  const raw = console[method].bind(console)
  console[method] = (...words) => raw(...words.map((word) => redact(word)))
}
const say = (line) => console.log(`studio-paid | ${line}`)
const write = (name, value) =>
  writeFileSync(
    join(EVIDENCE, name),
    redact(
      typeof value === 'string' ? value : JSON.stringify(value, null, 2),
    ) + '\n',
  )
const abort = (why, code = 2) => {
  console.error(`studio-paid | ${why}`)
  process.exit(code)
}

/** Reads OPENROUTER_API_KEY from an owner-only env file without ever logging it. */
function readEnvKey(path, varName) {
  let stat
  try {
    stat = statSync(path)
  } catch {
    throw new Error(`${path} cannot be read`)
  }
  if (!stat.isFile()) throw new Error(`${path} is not a file`)
  if ((stat.mode & 0o077) !== 0)
    throw new Error(
      `${path} is readable by others (mode ${(stat.mode & 0o777).toString(8)}): chmod 600 it`,
    )
  const content = readFileSync(path, 'utf8')
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const match = line.match(
      new RegExp(`^(?:export\\s+)?${varName}\\s*=\\s*(.+)$`),
    )
    if (match) {
      const value = match[1].trim().replace(/^(['"])(.*)\1$/, '$2')
      if (value) return value
    }
  }
  throw new Error(`${varName} not found in ${path}`)
}

/** Finds Playwright's installed Chromium if E2E_CHROMIUM is not set. */
function detectChromium() {
  if (process.env.E2E_CHROMIUM) return process.env.E2E_CHROMIUM
  const cacheDir = join(homedir(), 'Library/Caches/ms-playwright')
  if (existsSync(cacheDir)) {
    const dirs = readdirSync(cacheDir)
      .filter((name) => name.startsWith('chromium-'))
      .sort()
      .reverse()
    for (const dir of dirs) {
      for (const arch of ['chrome-mac-arm64', 'chrome-mac']) {
        const candidate = join(
          cacheDir,
          dir,
          arch,
          'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
        )
        if (existsSync(candidate)) return candidate
      }
    }
  }
  return undefined
}

const detectedChrome = detectChromium()
if (detectedChrome) process.env.E2E_CHROMIUM = detectedChrome

// Clone engine binaries into an isolated temporary directory (never move/delete shared cache).
const CACHE_ROOT =
  process.env.THEOREM_CACHE ??
  '/Users/travisgilbert/.t3/worktrees/Code/studio-r2-graphene-mini-0b3634256182f9b1/Theorem/tools/visual-engines/.cache'
const binDir = mkdtempSync(join(tmpdir(), 'studio-paid-bin-'))
process.on('exit', () =>
  rmSync(binDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }),
)
const cloneBin = (src, destName) => {
  if (!existsSync(src))
    abort(`missing engine binary ${src}; set THEOREM_CACHE or THEOREM_SERVER`)
  const dest = join(binDir, destName)
  try {
    copyFileSync(src, dest, constants.COPYFILE_FICLONE)
  } catch {
    copyFileSync(src, dest)
  }
  return dest
}
const clonedServer = cloneBin(
  process.env.THEOREM_SERVER ??
    join(CACHE_ROOT, 'server-next/rustyred-thg-server'),
  'rustyred-thg-server',
)
cloneBin(join(CACHE_ROOT, 'server-next/theorem-js-cell'), 'theorem-js-cell')
const clonedWorker = cloneBin(
  process.env.THEOREM_GRAPHENE_WORKER ??
    join(CACHE_ROOT, 'bin/theorem-graphite-worker'),
  'theorem-graphite-worker',
)
process.env.THEOREM_SERVER = clonedServer

// Pre-flight key check for --live.
let key
let keyBefore
if (LIVE) {
  const keyFile =
    process.env.OPENROUTER_ENV_FILE ??
    join(homedir(), '.theorem', 'provider-keys.env')
  try {
    key = readEnvKey(keyFile, 'OPENROUTER_API_KEY')
  } catch (error) {
    abort(error.message)
  }
  redact = redactor(key)
  let data
  try {
    data = await readKey(key)
  } catch (error) {
    abort(`could not read OpenRouter key balance (${error.message})`)
  }
  keyBefore = keyFigures(data)
  write('key-before.json', keyBefore)
  if (
    typeof keyBefore.limit_remaining !== 'number' ||
    !Number.isFinite(keyBefore.limit_remaining) ||
    keyBefore.limit_remaining < MAX_RUN_SPEND_USD
  ) {
    abort(
      `insufficient limit_remaining (${keyBefore.limit_remaining}); need at least $${MAX_RUN_SPEND_USD}`,
    )
  }
  say(
    `live pre-flight OK: limit $${keyBefore.limit}, used $${keyBefore.usage}, $${keyBefore.limit_remaining} remaining; per-run delta cap $${MAX_RUN_SPEND_USD}`,
  )
} else {
  say('dry-run: loopback stand-in provider, all external hosts blocked ($0 spend)')
}

// Outbound proxy guard.
const loopback = (host) => host === '127.0.0.1' || host === 'localhost'
const guard = createGuard({
  allowed: LIVE
    ? (host, port) => host === 'openrouter.ai' && port === 443
    : (host) => loopback(host),
  maxImage: LIVE ? 1 : 4,
  maxChat: 4,
  say,
})
const proxy = await guard.listen()

const SERVER_PORT = Number(process.env.STUDIO_PAID_SERVER_PORT ?? 18395)
const UI_PORT = Number(process.env.STUDIO_PAID_UI_PORT ?? 13395)
if ([8392, 3102].includes(SERVER_PORT) || [8392, 3102].includes(UI_PORT))
  abort('refusing to use reserved Theorem Dev ports 8392 or 3102')

const { answerImage, provider, startStack } = await import('./media-stack.mjs')
const stack = await startStack({
  name: DRY ? 'studio-paid-dry' : 'studio-paid-live',
  serverPort: SERVER_PORT,
  uiPort: UI_PORT,
  chat: false,
  outbound: {
    proxy,
    host: 'localhost',
    noProxy: LIVE ? '127.0.0.1,localhost' : '127.0.0.1',
    live: LIVE ? { env: { OPENROUTER_API_KEY: key } } : undefined,
  },
  engine: {
    THEOREM_GRAPHENE_WORKER: clonedWorker,
    ...(DRY
      ? {
          THEOREM_SPATIAL_WORKER_URL:
            'https://api.runpod.ai/v2/studio-s11-check/runsync',
        }
      : {}),
  },
})

const lib = await import('./media-lib.mjs')
const { ORIGIN, answerTo, asks, check, finish, open, readTool, rename, shot, startFrom } =
  lib

const STUDIO_ON = { graph: true, pages: true, canvas: false, native: false }
const runPosts = []
const proposalPosts = []

async function settleSpend(reason) {
  if (!LIVE) return undefined
  try {
    const after = keyFigures(await readKey(key))
    write('key-after.json', after)
    const spentUsd = +(after.usage - keyBefore.usage).toFixed(6)
    say(
      `live post-flight spend = $${spentUsd} (after ${after.usage} - before ${keyBefore.usage}; cap $${MAX_RUN_SPEND_USD})`,
    )
    return { before: keyBefore, after, spentUsd, reason }
  } catch (error) {
    say(`failed to read key after run: ${error.message}`)
    return undefined
  }
}

function scanLeaks(dir) {
  if (!LIVE || !key) return []
  const leaks = []
  const walk = (at) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const full = join(at, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (/\.(json|txt|log|md)$/.test(entry.name)) {
        if (readFileSync(full, 'utf8').includes(key)) leaks.push(full)
      }
    }
  }
  walk(dir)
  return leaks
}

let page
let stopped = false
async function stopHere(reason) {
  if (stopped) return
  stopped = true
  say(`STOPPED: ${reason}`)
  await page
    ?.screenshot({ path: join(EVIDENCE, 'shots', 'stopped.png') })
    .catch(() => {})
  const spend = await settleSpend('stopped')
  if (spend) write('spend.json', spend)
  write('stopped.json', {
    reason: String(reason),
    runPosts: runPosts.length,
    proposalPosts: proposalPosts.length,
    guard: guard.seen,
    providerRequests: provider.requests,
  })
  stack.finished()
  await guard.stop()
  process.exit(3)
}
process.on('unhandledRejection', (error) => stopHere(error?.stack ?? error))
process.on('uncaughtException', (error) => stopHere(error?.stack ?? error))

const enableStudio = (p) =>
  p.evaluate(
    (on) =>
      localStorage.setItem(
        'theorem.studio.settings',
        JSON.stringify({ state: { on }, version: 0 }),
      ),
    STUDIO_ON,
  )

const isButtonDisabled = (locator) =>
  locator.evaluate(
    (el) => Boolean(el.disabled) || el.getAttribute('aria-disabled') === 'true',
  )

const operate = (p, args) =>
  p.evaluate(async (args) => {
    const { answerAppRequest } = await import(
      '/src/lib/blocks/app-operations.ts'
    )
    return answerAppRequest({
      runId: 'e2e-s11',
      requestRef: crypto.randomUUID(),
      operation: 'app.control',
      args,
      expectedRevision: 0,
    })
  }, args)

const openViews = (p) =>
  p.evaluate(async () =>
    (await import('/src/lib/blocks/running-apps.ts')).runningApps(),
  )

const invokeView = async (p) => {
  const views = await openViews(p)
  const target = views.find((v) => v.kind === 'interface') ?? views[0]
  if (!target) throw new Error('no open studio view found')
  return operate(p, { action: 'invoke', viewId: target.viewId, name: 'run' })
}

async function createImageInterfaceOnPage(p, name) {
  await startFrom(p, 'Image to mixed artifact')
  await enableStudio(p)
  await rename(p, name)
  // Wait for renamed graph save to settle.
  await p.waitForTimeout(800)
  await p.reload({ waitUntil: 'commit' })
  await p.getByTestId('rf__wrapper').waitFor({ timeout: 120_000 })
  const graphUrl = p.url()

  // Confirm permission allows acting on approval (starter defaults to authorization_commit).
  await p.getByRole('tab', { name: 'Run' }).click()
  const reqBtn = p.getByRole('button', { name: 'Require my approval' })
  if (await reqBtn.isVisible().catch(() => false)) {
    await answerTo(p, asks('save'), () => reqBtn.click())
  }

  // Open Interface tab, make interface, verify Prompt & output, save, and add to page.
  await p.getByRole('tab', { name: 'Interface' }).click()
  const panel = p.locator('[data-slot="interface-panel"]')
  const makeBtn = p.getByRole('button', { name: 'Make interface' })
  await makeBtn.or(panel).first().waitFor({ timeout: 60_000 })
  if (await makeBtn.isVisible().catch(() => false)) await makeBtn.click()
  await panel.waitFor({ timeout: 60_000 })
  const region = panel.locator('[data-slot="studio-region"]').first()
  await region.waitFor({ timeout: 60_000 })
  const hasPrompt =
    (await region.getByRole('textbox', { name: 'Prompt', exact: true }).count()) === 1
  const hasOutput = (await region.locator('output').count()) >= 1
  check(
    'Make interface exposes Prompt text control and output on Image to mixed artifact',
    hasPrompt && hasOutput,
    `prompt=${hasPrompt} outputs=${await region.locator('output').count()}`,
  )

  await panel.getByRole('button', { name: 'Save', exact: true }).click()
  await panel.getByRole('button', { name: 'Add to page' }).waitFor({ timeout: 60_000 })
  await panel.getByRole('button', { name: 'Add to page' }).click()
  await panel.getByRole('button', { name: 'Open page' }).waitFor({ timeout: 60_000 })
  await panel.getByRole('button', { name: 'Open page' }).click()
  await p.waitForURL(/\/pages\//, { timeout: 60_000 })
  const placed = p.locator('[data-slot="studio-region"]:visible').first()
  await placed.getByRole('button', { name: 'Run', exact: true }).waitFor({ timeout: 60_000 })
  const pageUrl = p.url()
  return { graphUrl, pageUrl }
}

async function runDry() {
  page = await open()
  page.on('request', (request) => {
    const url = request.url()
    if (request.method() === 'POST' && url.endsWith('/program-runs'))
      runPosts.push(request.postDataJSON())
    if (
      request.method() === 'POST' &&
      url.includes('/tools/programmable_graph_apply/call') &&
      request.postDataJSON()?.action === 'request_approval'
    )
      proposalPosts.push(request.postDataJSON())
  })

  guard.phase('setup')
  const { graphUrl, pageUrl } = await createImageInterfaceOnPage(
    page,
    `S11 Dry ${STAMP}`,
  )

  // 1. Preview cannot dispatch (Design, ReviewBar candidate, Page "See it here").
  guard.phase('preview-checks')
  await page.goto(graphUrl, { waitUntil: 'commit' })
  await page.getByTestId('rf__wrapper').waitFor({ timeout: 120_000 })
  await page.getByRole('tab', { name: 'Interface' }).click()
  const panel = page.locator('[data-slot="interface-panel"]')
  const panelRegion = panel.locator('[data-slot="studio-region"]').first()
  await panelRegion.waitFor({ timeout: 60_000 })

  // 1a. Design mode.
  await panel.getByRole('button', { name: 'Design', exact: true }).click()
  const designRun = panelRegion.getByRole('button', { name: 'Run', exact: true })
  const designDisabled = await isButtonDisabled(designRun)
  const designInvoke = await invokeView(page)
  check(
    'Design mode disables Run and refuses programmatic invoke (0 proposals, 0 requests)',
    designDisabled &&
      designInvoke.outcome === 'rejected' &&
      proposalPosts.length === 0 &&
      provider.requests === 0,
    `disabled=${designDisabled} invoke=${designInvoke.outcome} (${designInvoke.reason ?? ''})`,
  )

  // 1b. ReviewBar comparison candidate.
  await panel.getByRole('button', { name: 'Point', exact: true }).click()
  await panel
    .getByRole('list', { name: 'Point at' })
    .getByRole('button', { name: 'Prompt', exact: true })
    .click()
  await page.keyboard.press('Escape')
  const pickId = await page.evaluate(async () =>
    (await import('/src/lib/studio/picks.ts')).usePicks.getState().named.at(-1),
  )
  const [ifaceView] = (await openViews(page)).filter((v) => v.kind === 'interface')
  const proposed = await operate(page, {
    action: 'studio.propose',
    viewId: ifaceView.viewId,
    name: 'Compact',
    picks: [pickId],
    changes: [{ layer: 'prompt-label', set: { content: 'Brief prompt' } }],
  })
  const reviewBar = page.getByRole('region', { name: 'Compare versions' })
  await reviewBar.waitFor({ timeout: 30_000 })
  const compareRegion = panel.locator('[data-slot="studio-region"]').first()
  const compareText = (await compareRegion.innerText()).replace(/\s+/g, ' ')
  const compareDisabled = await isButtonDisabled(
    compareRegion.getByRole('button', { name: 'Run', exact: true }),
  )
  const compareInvoke = await invokeView(page)
  check(
    'ReviewBar preview cannot dispatch (UI + invoke refused, 0 proposals, 0 requests)',
    proposed.outcome === 'applied' &&
      compareText.includes('Compared with the values above. Nothing runs here.') &&
      compareDisabled &&
      compareInvoke.outcome === 'rejected' &&
      proposalPosts.length === 0 &&
      provider.requests === 0,
    `disabled=${compareDisabled} invoke=${compareInvoke.outcome}`,
  )
  await reviewBar.getByRole('button', { name: 'Discard', exact: true }).click()
  await reviewBar.waitFor({ state: 'detached' })

  // 1c. Save a label edit so the Page shows "A newer version is saved." -> "See it here".
  await panel
    .getByRole('list', { name: 'Layers' })
    .getByRole('button', { name: /^Prompt Words$/ })
    .first()
    .click()
  const wordsBox = panel.getByRole('textbox', { name: 'Words', exact: true })
  await wordsBox.fill('Image prompt')
  await wordsBox.blur()
  await panel.getByRole('button', { name: 'Save', exact: true }).click()
  await page.waitForFunction(() =>
    [...document.querySelectorAll('[data-slot="interface-panel"] button')].some(
      (b) => b.textContent === 'Save' && b.disabled,
    ),
  )

  await page.goto(pageUrl, { waitUntil: 'commit' })
  await page.getByRole('button', { name: 'See it here' }).waitFor({ timeout: 60_000 })
  await page.getByRole('button', { name: 'See it here' }).click()
  const previewRegion = page.locator('[data-slot="studio-region"]:visible').first()
  const previewText = (await previewRegion.innerText()).replace(/\s+/g, ' ')
  const previewDisabled = await isButtonDisabled(
    previewRegion.getByRole('button', { name: 'Run', exact: true }),
  )
  const previewInvoke = await invokeView(page)
  check(
    'Page "See it here" preview cannot dispatch (UI + invoke refused, 0 proposals, 0 requests)',
    previewText.includes('Compared with the values above. Nothing runs here.') &&
      previewDisabled &&
      previewInvoke.outcome === 'rejected' &&
      proposalPosts.length === 0 &&
      provider.requests === 0,
    `disabled=${previewDisabled} invoke=${previewInvoke.outcome}`,
  )
  await page.getByRole('button', { name: 'Use it on this page' }).click()
  const placed = page.locator('[data-slot="studio-region"]:visible').first()
  const promptField = placed.getByRole('textbox', {
    name: 'Image prompt',
    exact: true,
  })
  await promptField.waitFor({ timeout: 30_000 })

  // 2. Quote & changed-input invalidation on the Page.
  guard.phase('quote-and-invalidation')
  const promptA = 'A quiet stone courtyard A'
  await promptField.fill(promptA)
  await placed.getByRole('button', { name: 'Run', exact: true }).click()
  const approvalCard = placed.locator('[data-slot="studio-approval"]')
  await approvalCard.waitFor({ timeout: 30_000 })
  const quoteAText = (await approvalCard.innerText()).replace(/\s+/g, ' ')
  check(
    'Quote card shows Prompt A and "Nothing has been sent" with 0 provider requests',
    quoteAText.includes(`Prompt: ${promptA}`) &&
      quoteAText.includes('Nothing has been sent') &&
      provider.requests === 0,
    quoteAText.slice(0, 220),
  )
  await shot(page, 'dry-1-quote')

  // Change Prompt A -> Prompt B while quote A is shown.
  const promptB = 'A sunlit cedar pavilion B'
  await promptField.fill(promptB)
  await approvalCard
    .getByText('The inputs changed since this quote', { exact: false })
    .waitFor({ timeout: 15_000 })
  const approveVisible = await approvalCard
    .getByRole('button', { name: 'Approve and run' })
    .isVisible()
    .catch(() => false)
  const getNewQuoteBtn = approvalCard.getByRole('button', {
    name: 'Get new quote',
  })
  check(
    'Changing Prompt A -> B invalidates quote and replaces Approve and run with Get new quote',
    !approveVisible &&
      (await getNewQuoteBtn.isVisible()) &&
      provider.requests === 0,
    `approveVisible=${approveVisible} providerRequests=${provider.requests}`,
  )
  await shot(page, 'dry-2-invalidated')

  // Pre-approved quote invalidation (server covered_request + UI requote).
  const filedB = await answerTo(page, asks('request_approval'), () =>
    getNewQuoteBtn.click(),
  )
  const proposalBId = filedB.body.result.result.proposal_id
  await approvalCard
    .getByRole('button', { name: 'Approve and run' })
    .waitFor({ timeout: 30_000 })
  // Externally approve Prompt B without dispatching it.
  const preApprovedStatus = await page.evaluate(async (proposalId) => {
    const boot = await (await fetch('/api/chat/v1/bootstrap')).json()
    const res = await fetch('/api/environment/v1/program-approvals', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-csrf-token': boot.csrfToken,
        'idempotency-key': crypto.randomUUID(),
      },
      body: JSON.stringify({ proposal_id: proposalId }),
    })
    return res.status
  }, proposalBId)
  check(
    'Prompt B pre-approved externally with 0 provider requests',
    preApprovedStatus < 300 && provider.requests === 0,
    `status=${preApprovedStatus}`,
  )
  // Change to Prompt C and press Get new quote (which tries pre-approved receipt B -> engine refuses approval_does_not_cover_request -> UI requotes C).
  const promptC = 'A misty basalt coastline C'
  await promptField.fill(promptC)
  await approvalCard
    .getByRole('button', { name: 'Get new quote' })
    .waitFor({ timeout: 15_000 })
  await approvalCard.getByRole('button', { name: 'Get new quote' }).click()
  await approvalCard
    .getByRole('button', { name: 'Approve and run' })
    .waitFor({ timeout: 30_000 })
  const quoteCText = (await approvalCard.innerText()).replace(/\s+/g, ' ')
  check(
    'Pre-approved Prompt B does NOT dispatch Prompt C; fresh quote for Prompt C shown',
    quoteCText.includes(`Prompt: ${promptC}`) &&
      (await approvalCard
        .getByRole('button', { name: 'Approve and run' })
        .isVisible()) &&
      provider.requests === 0,
    quoteCText.slice(0, 220),
  )

  // 3. Change inputs during an authorized in-flight live request.
  guard.phase('inflight-edit')
  provider.mode = 'hold'
  await approvalCard.getByRole('button', { name: 'Approve and run' }).click()
  for (let i = 0; i < 120 && provider.held.length === 0; i++)
    await page.waitForTimeout(250)
  check(
    'Approved Prompt C dispatches once and is held in flight',
    provider.requests === 1 && provider.held.length === 1,
    `requests=${provider.requests} held=${provider.held.length}`,
  )
  const promptD = 'A wind-carved granite arch D'
  await promptField.fill(promptD)
  await page.waitForTimeout(400)
  check(
    'Editing Prompt during in-flight request triggers 0 extra runs',
    provider.requests === 1,
    `requests=${provider.requests}`,
  )
  for (const res of provider.held.splice(0)) answerImage(res, true)
  await placed.locator('img').first().waitFor({ timeout: 60_000 })
  await placed
    .getByText('From earlier values', { exact: false })
    .first()
    .waitFor({ timeout: 30_000 })
  const imgReady = await placed
    .locator('img')
    .evaluateAll((all) =>
      all.some((img) => img.naturalWidth === 384 && img.naturalHeight === 256),
    )
  check(
    'In-flight request finishes once, renders image in Studio interface, and marks output stale',
    imgReady && provider.requests === 1,
    `imgReady=${imgReady} requests=${provider.requests}`,
  )
  await shot(page, 'dry-3-inflight-stale')

  // Pressing Run for Prompt D asks for fresh authorization.
  await placed.getByRole('button', { name: 'Run', exact: true }).click()
  await approvalCard.waitFor({ timeout: 30_000 })
  const quoteDText = (await approvalCard.innerText()).replace(/\s+/g, ' ')
  check(
    'Next Run with edited Prompt D requires fresh authorization',
    quoteDText.includes(`Prompt: ${promptD}`) && provider.requests === 1,
    quoteDText.slice(0, 220),
  )

  // 4. Uncertain outcome reconciles before retry.
  guard.phase('uncertain-reconcile')
  provider.mode = 'drop'
  await approvalCard.getByRole('button', { name: 'Approve and run' }).click()
  const settlement = placed.locator('[data-slot="run-settlement"]')
  await settlement.waitFor({ timeout: 60_000 })
  const settlementText = (await settlement.innerText()).replace(/\s+/g, ' ')
  const settlementButtons = (
    await settlement.getByRole('button').allInnerTexts()
  ).join(',')
  const runDisabledWhileUnsettled = await isButtonDisabled(
    placed.getByRole('button', { name: 'Run', exact: true }),
  )
  const tryAgainCount = await placed
    .getByRole('button', { name: 'Try again' })
    .count()
  const invokeWhileUnsettled = await invokeView(page)
  check(
    'Uncertain outcome renders RunSettlement, disables Run, hides Try again, and blocks invoke',
    settlementText.includes('may or may not have been carried out') &&
      settlementButtons ===
        'Check the invoice,It was not carried out,Settle as charged' &&
      runDisabledWhileUnsettled &&
      tryAgainCount === 0 &&
      invokeWhileUnsettled.outcome === 'rejected' &&
      provider.requests === 2,
    `buttons=${settlementButtons} disabled=${runDisabledWhileUnsettled} invoke=${invokeWhileUnsettled.outcome} requests=${provider.requests}`,
  )
  await shot(page, 'dry-4-uncertain')

  await settlement.getByRole('button', { name: 'Check the invoice' }).click()
  await settlement.getByRole('alert').waitFor({ timeout: 30_000 })
  check(
    'Check the invoice shows refusal words without sending',
    (await settlement.getByRole('alert').innerText()).includes(
      'No invoice can be read',
    ) && provider.requests === 2,
  )

  await settlement
    .getByRole('button', { name: 'It was not carried out' })
    .click()
  await settlement
    .getByText('This run ended with your decision', { exact: false })
    .waitFor({ timeout: 30_000 })
  await page.waitForFunction(() => {
    const btn = [
      ...document.querySelectorAll('[data-slot="studio-region"] button'),
    ].find((b) => b.textContent === 'Run')
    return Boolean(
      btn && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true',
    )
  })
  check(
    'Reconciling as not carried out sends no second request and re-enables Run',
    provider.requests === 2,
    `requests=${provider.requests}`,
  )
  await shot(page, 'dry-5-reconciled')

  // 5. RunPod external worker quote & changed-input check.
  guard.phase('runpod-check')
  await startFrom(page, 'Person with fused MHR rig')
  await rename(page, `RunPod S11 ${STAMP}`)
  await page.waitForTimeout(800)
  await page.reload({ waitUntil: 'commit' })
  await page.getByTestId('rf__wrapper').waitFor({ timeout: 120_000 })
  await page.getByRole('tab', { name: 'Interface' }).click()
  const rpPanel = page.locator('[data-slot="interface-panel"]')
  const rpMake = page.getByRole('button', { name: 'Make interface' })
  await rpMake.or(rpPanel).first().waitFor({ timeout: 60_000 })
  if (await rpMake.isVisible().catch(() => false)) await rpMake.click()
  await rpPanel.waitFor({ timeout: 60_000 })
  const rpRegion = rpPanel.locator('[data-slot="studio-region"]').first()
  await rpRegion.waitFor({ timeout: 60_000 })

  const rpRun = rpRegion.getByRole('button', { name: 'Run', exact: true })
  const rpFiled = await answerTo(page, asks('request_approval'), () =>
    rpRun.click(),
  )
  const rpProposalId = rpFiled.body.result.result.proposal_id
  const rpApproval = rpRegion.locator('[data-slot="studio-approval"]')
  await rpApproval.waitFor({ timeout: 30_000 })
  const rpQuoteText = (await rpApproval.innerText()).replace(/\s+/g, ' ')
  check(
    'RunPod spatial graph Studio interface quotes api.runpod.ai and sends nothing without approval',
    rpQuoteText.includes('api.runpod.ai') &&
      rpQuoteText.includes('Nothing has been sent') &&
      guard.seen.refused.every((r) => !r.what.includes('runpod.ai')),
    rpQuoteText.slice(0, 220),
  )
  await shot(page, 'dry-6-runpod-quote')

  // Editing Label prefix invalidates the RunPod quote in UI.
  const labelPrefix = rpRegion.getByRole('textbox', {
    name: 'Label prefix',
    exact: true,
  })
  await labelPrefix.fill('subject_alt')
  await rpApproval
    .getByText('The inputs changed since this quote', { exact: false })
    .waitFor({ timeout: 15_000 })
  check(
    'Changing RunPod input tweak invalidates Studio quote',
    await rpApproval.getByRole('button', { name: 'Get new quote' }).isVisible(),
  )

  // Server-level RunPod workerUrl tweak invalidation (0 outbound requests).
  const rpNodeId = new URL(page.url()).searchParams.get('mediaGraph')
  const loadedRp = await readTool(page, 'programmable_graph', {
    action: 'load',
    node_id: rpNodeId,
  })
  const rpApproved = await page.evaluate(async (proposalId) => {
    const boot = await (await fetch('/api/chat/v1/bootstrap')).json()
    const res = await fetch('/api/environment/v1/program-approvals', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-csrf-token': boot.csrfToken,
        'idempotency-key': crypto.randomUUID(),
      },
      body: JSON.stringify({ proposal_id: proposalId }),
    })
    return res.json()
  }, rpProposalId)
  const rpRefusal = await page.evaluate(
    async ({ program, nodeId, approvalReceiptId }) => {
      const boot = await (await fetch('/api/chat/v1/bootstrap')).json()
      const res = await fetch('/api/environment/v1/program-runs', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-csrf-token': boot.csrfToken,
          'idempotency-key': crypto.randomUUID(),
        },
        body: JSON.stringify({
          program,
          node_id: nodeId,
          approval_receipt_id: approvalReceiptId,
          options: {
            invocation_id: crypto.randomUUID(),
            tweaks: {
              observe: {
                workerUrl: 'https://api.runpod.ai/v2/other-endpoint/runsync',
              },
            },
          },
        }),
      })
      return { status: res.status, body: await res.json() }
    },
    {
      program: loadedRp.program,
      nodeId: rpNodeId,
      approvalReceiptId: rpApproved.approval_receipt_id,
    },
  )
  let rpResult
  if (rpRefusal.status === 202 && rpRefusal.body?.run_id) {
    for (let i = 0; i < 60; i++) {
      rpResult = await readTool(page, 'programmable_graph', {
        action: 'run_result',
        run_id: rpRefusal.body.run_id,
      }).catch(() => undefined)
      if (rpResult && rpResult.status !== 'running') break
      await page.waitForTimeout(250)
    }
  }
  const rpRefused =
    (rpRefusal.status >= 400 &&
      JSON.stringify(rpRefusal.body).includes(
        'approval_does_not_cover_request',
      )) ||
    (['refused', 'failed'].includes(rpResult?.status) &&
      rpResult?.settlement?.code === 'approval_does_not_cover_request' &&
      (rpResult?.effects ?? []).length === 0)
  check(
    'Changed RunPod workerUrl tweak is refused with approval_does_not_cover_request (0 outbound)',
    rpRefused &&
      guard.seen.refused.every((r) => !r.what.includes('runpod.ai')),
    `${rpRefusal.status} result=${JSON.stringify(rpResult ?? rpRefusal.body).slice(0, 220)}`,
  )

  write('dry-summary.json', {
    mode: 'dry-run',
    providerRequests: provider.requests,
    runPosts: runPosts.length,
    proposalPosts: proposalPosts.length,
    guard: guard.seen,
    runpodRefusal: rpRefusal,
    runpodResult: rpResult,
  })
}

async function runLive() {
  page = await open()
  page.on('request', (request) => {
    const url = request.url()
    if (request.method() === 'POST' && url.endsWith('/program-runs'))
      runPosts.push(request.postDataJSON())
  })

  guard.phase('setup')
  const { graphUrl, pageUrl } = await createImageInterfaceOnPage(
    page,
    `S11 Live ${STAMP}`,
  )

  // Verify Design preview cannot dispatch (0 tunnels / 0 runs).
  guard.phase('preview-check')
  await page.goto(graphUrl, { waitUntil: 'commit' })
  await page.getByTestId('rf__wrapper').waitFor({ timeout: 120_000 })
  await page.getByRole('tab', { name: 'Interface' }).click()
  const panel = page.locator('[data-slot="interface-panel"]')
  await panel.waitFor({ timeout: 60_000 })
  await panel.getByRole('button', { name: 'Design', exact: true }).click()
  const designDisabled = await isButtonDisabled(
    panel
      .locator('[data-slot="studio-region"]')
      .first()
      .getByRole('button', { name: 'Run', exact: true }),
  )
  const designInvoke = await invokeView(page)
  check(
    'Live preview (Design) cannot dispatch (0 runs, 0 image dispatches)',
    designDisabled &&
      designInvoke.outcome === 'rejected' &&
      runPosts.length === 0,
    `disabled=${designDisabled} invoke=${designInvoke.outcome} tunnels=${guard.seen.tunnels}`,
  )

  // Return to Page for real OpenRouter quote, invalidation, requote, and single paid run.
  guard.phase('quote-1')
  await page.goto(pageUrl, { waitUntil: 'commit' })
  const placed = page.locator('[data-slot="studio-region"]:visible').first()
  const promptField = placed.getByRole('textbox', { name: 'Prompt', exact: true })
  await promptField.waitFor({ timeout: 60_000 })

  const prompt1 = 'A quiet stone courtyard in morning light'
  await promptField.fill(prompt1)
  await placed.getByRole('button', { name: 'Run', exact: true }).click()
  const approvalCard = placed.locator('[data-slot="studio-approval"]')
  await approvalCard.waitFor({ timeout: 60_000 })
  const quote1CardText = (await approvalCard.innerText()).replace(/\s+/g, ' ')

  const proposals1 = await readTool(page, 'agency_proposals', { limit: 100 })
  const prop1 = (proposals1.proposals ?? []).find((row) =>
    row.effects?.some((e) => e.operation?.endsWith('image_generate')),
  )
  const quote1 = prop1?.effects?.find((e) =>
    e.operation?.endsWith('image_generate'),
  )
  write('quote-1.json', { proposalId: prop1?.id, quote: quote1 })
  const quote1Ok =
    quote1?.billable === true &&
    /^openrouter\.ai(:443)?$/.test(quote1.endpointHost) &&
    Number.isInteger(quote1.maxCostMicroUsd) &&
    quote1.maxCostMicroUsd > 0 &&
    quote1.maxCostMicroUsd <= MAX_QUOTE_MICRO_USD
  check(
    `Prompt 1 returns real billable OpenRouter quote <= $${MAX_RUN_SPEND_USD} with 0 dispatches`,
    quote1Ok &&
      quote1CardText.includes(`Prompt: ${prompt1}`) &&
      quote1CardText.includes('Nothing has been sent') &&
      runPosts.length === 0,
    `${quote1?.endpointHost} billable=${quote1?.billable} ceiling=${quote1?.maxCostMicroUsd}`,
  )
  await shot(page, 'live-1-quote')
  if (!quote1Ok)
    throw new Error(
      `Prompt 1 quote not safe to approve: ${JSON.stringify(quote1)}`,
    )

  // Change Prompt 1 -> Prompt 2 -> verify invalidation -> Get new quote.
  guard.phase('requote-2')
  const prompt2 = 'A minimalist stone sundial in warm morning light'
  await promptField.fill(prompt2)
  await approvalCard
    .getByText('The inputs changed since this quote', { exact: false })
    .waitFor({ timeout: 15_000 })
  const approveGone = !(await approvalCard
    .getByRole('button', { name: 'Approve and run' })
    .isVisible()
    .catch(() => false))
  check(
    'Editing Prompt 1 -> Prompt 2 invalidates Quote 1 with 0 dispatches',
    approveGone && runPosts.length === 0,
    `approveGone=${approveGone} runPosts=${runPosts.length}`,
  )

  const filed2 = await answerTo(page, asks('request_approval'), () =>
    approvalCard.getByRole('button', { name: 'Get new quote' }).click(),
  )
  const prop2Id = filed2.body.result.result.proposal_id
  await approvalCard
    .getByRole('button', { name: 'Approve and run' })
    .waitFor({ timeout: 60_000 })
  const proposals2 = await readTool(page, 'agency_proposals', { limit: 100 })
  const prop2 = (proposals2.proposals ?? []).find((row) => row.id === prop2Id)
  const quote2 = prop2?.effects?.find((e) =>
    e.operation?.endsWith('image_generate'),
  )
  write('quote.json', { proposalId: prop2Id, quote: quote2 })
  const quote2Ok =
    quote2?.billable === true &&
    /^openrouter\.ai(:443)?$/.test(quote2.endpointHost) &&
    Number.isInteger(quote2.maxCostMicroUsd) &&
    quote2.maxCostMicroUsd > 0 &&
    quote2.maxCostMicroUsd <= MAX_QUOTE_MICRO_USD
  check(
    `Prompt 2 returns fresh billable OpenRouter quote <= $${MAX_RUN_SPEND_USD}`,
    quote2Ok &&
      (await approvalCard.innerText()).includes(`Prompt: ${prompt2}`) &&
      runPosts.length === 0,
    `${quote2?.endpointHost} billable=${quote2?.billable} ceiling=${quote2?.maxCostMicroUsd}`,
  )
  await shot(page, 'live-2-requoted')
  if (!quote2Ok)
    throw new Error(
      `Prompt 2 quote not safe to approve: ${JSON.stringify(quote2)}`,
    )

  // Approve and run ONCE.
  guard.phase('live-run')
  say('approving ONE paid OpenRouter image request inside $0.10 cap')
  const startWait = page.waitForResponse((res) =>
    res.url().endsWith('/program-runs'),
  )
  await approvalCard.getByRole('button', { name: 'Approve and run' }).click()
  const startRes = await startWait
  const runId = (await startRes.json()).run_id
  say(`live run started: ${startRes.status()} ${runId}`)

  await placed.locator('img').first().waitFor({ timeout: RUN_TIMEOUT_MS })
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll('[data-slot="studio-region"] img')].some(
        (img) => img.complete && img.naturalWidth > 0,
      ),
    undefined,
    { timeout: RUN_TIMEOUT_MS },
  )
  const imgDims = await placed
    .locator('img')
    .evaluateAll((all) =>
      all.map((img) => ({
        w: img.naturalWidth,
        h: img.naturalHeight,
        complete: img.complete,
      })),
    )
  check(
    'Real OpenRouter image rendered inside Studio interface on the Page',
    imgDims.some((d) => d.complete && d.w > 0 && d.h > 0),
    JSON.stringify(imgDims),
  )
  await shot(page, 'live-3-generated')

  // Inspect engine records.
  const resultRecord = await readTool(page, 'programmable_graph', {
    action: 'run_result',
    run_id: runId,
  })
  const receiptRecord = await readTool(page, 'programmable_graph', {
    action: 'run_receipt',
    run_id: runId,
  })
  write('engine-records.json', {
    runId,
    result: resultRecord,
    receipt: receiptRecord,
  })
  const effects = resultRecord?.effects ?? []
  check(
    'Engine recorded 1 run and 1 settled effect with reservedMicroUsd',
    runPosts.length === 1 &&
      effects.length === 1 &&
      Number.isInteger(effects[0].reservedMicroUsd),
    `runPosts=${runPosts.length} effects=${JSON.stringify(effects).slice(0, 260)}`,
  )

  // Edit an interface label in Design without causing a second run.
  guard.phase('design-edit-after-live')
  await page.goto(graphUrl, { waitUntil: 'commit' })
  await page.getByTestId('rf__wrapper').waitFor({ timeout: 120_000 })
  await page.getByRole('tab', { name: 'Interface' }).click()
  await panel.waitFor({ timeout: 60_000 })
  await panel.getByRole('button', { name: 'Design', exact: true }).click()
  await panel
    .getByRole('list', { name: 'Layers' })
    .getByRole('button', { name: /^Prompt Words$/ })
    .first()
    .click()
  const wordsBox = panel.getByRole('textbox', { name: 'Words', exact: true })
  await wordsBox.fill('Scene prompt')
  await wordsBox.blur()
  await page.waitForTimeout(500)
  check(
    'Editing an interface label in Design after live run causes 0 additional runs',
    runPosts.length === 1,
    `runPosts=${runPosts.length}`,
  )

  // Post-flight spend & secret leak scan.
  guard.phase('done')
  const spend = await settleSpend('finished')
  write('guard.json', guard.seen)
  write('spend.json', {
    mode: 'live',
    runId,
    maxRunSpendUsd: MAX_RUN_SPEND_USD,
    keyBefore,
    keyAfter: spend?.after,
    spentUsd: spend?.spentUsd ?? null,
    quote: {
      proposalId: prop2Id,
      endpointHost: quote2?.endpointHost,
      modelId: quote2?.modelId,
      maxCostMicroUsd: quote2?.maxCostMicroUsd,
      billable: quote2?.billable,
    },
    effects,
    guard: {
      tunnels: guard.seen.tunnels,
      refused: guard.seen.refused,
    },
  })
  check(
    `Live OpenRouter spend stayed <= $${MAX_RUN_SPEND_USD}`,
    spend !== undefined && spend.spentUsd <= MAX_RUN_SPEND_USD,
    `$${spend?.spentUsd}`,
  )
  const allowedTraffic = guard.seen.log.filter((entry) => !entry.refused)
  check(
    'Outbound proxy allowed ONLY openrouter.ai:443 traffic (and blocked any other host)',
    allowedTraffic.length > 0 &&
      allowedTraffic.every(
        (entry) =>
          entry.target === 'openrouter.ai:443' || entry.host === 'openrouter.ai',
      ) &&
      guard.seen.refused.every((r) => !r.what.includes('openrouter.ai')),
    `allowed=${allowedTraffic.length} refused=${guard.seen.refused.map((r) => r.what).join(', ') || 'none'}`,
  )
  const leaks = scanLeaks(EVIDENCE)
  check(
    'Zero occurrences of API key across all saved evidence files',
    leaks.length === 0,
    leaks.join(', '),
  )
  say(`live evidence saved to ${EVIDENCE}`)
}

try {
  if (DRY) await runDry()
  else await runLive()
} catch (error) {
  await stopHere(error?.stack ?? error)
}
stack.finished()
await guard.stop()
await finish()
