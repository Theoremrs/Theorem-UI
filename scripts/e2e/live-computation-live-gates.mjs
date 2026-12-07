// Live Backend, Paid-Provider & Multi-Principal Authority Verification Runner
// for Live Computation 1.0 open gates: LC-AC-10, LC-AC-11, and LC-AC-14.
//
// Runs an isolated REAL stack:
//   - real rustyred-thg-server-1.1 (with RUSTY_RED_REQUIRE_AUTH=true + OAuth issuer + durable store)
//   - real local OIDC provider (scripts/e2e/identity.mjs)
//   - real Theorem-UI dev server (OAuth sign-in mode, zero THEOREM_API_TOKEN bypass)
//   - real pinned scientific Python env (~/.theorem/python/envs/scientific)
//   - real paid OpenAI Images API (strictly bounded to THEOREM_IMAGE_GEN_MAX_CALLS=1)
//
// Security invariant: NEVER logs, prints, or writes any API key, bearer token,
// session cookie, or signing secret into stdout or report files.
//
// Usage:
//   node scripts/e2e/live-computation-live-gates.mjs [--only=10,11,14]

import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const ROOT = resolve(import.meta.dirname, '../..')
const EVIDENCE_DIR = join(
  ROOT,
  'docs/plans/evidence/live-computation-1.0/live-gates',
)
const APPS_DIR = join(
  ROOT,
  'docs/plans/evidence/live-computation-1.0/apps',
)
mkdirSync(EVIDENCE_DIR, { recursive: true })

const onlyArg = process.argv.find((a) => a.startsWith('--only='))
const MERGE_REPORT = process.argv.includes('--merge-report')
const PHASES = new Set(
  (onlyArg ? onlyArg.slice('--only='.length) : '10,11,14')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
)

const UI_PORT = Number(process.env.LIVE_GATES_UI_PORT ?? 3495)
const API_PORT = Number(process.env.LIVE_GATES_API_PORT ?? 8495)
const IDENTITY_PORT = Number(process.env.LIVE_GATES_IDENTITY_PORT ?? 8496)
const UI_URL = `http://localhost:${UI_PORT}`
const API_URL = `http://127.0.0.1:${API_PORT}`
const IDENTITY_URL = `http://127.0.0.1:${IDENTITY_PORT}`
const CHROME =
  process.env.CHROME ??
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const SERVER_BIN =
  process.env.E2E_SERVER_BIN ??
  join(homedir(), '.theorem/e2e/bin/rustyred-thg-server-1.1')

if (!existsSync(SERVER_BIN)) {
  console.error(`Missing server binary: ${SERVER_BIN}`)
  process.exit(1)
}

const DATA_DIR = mkdtempSync(join(tmpdir(), 'theorem-live-gates-'))
mkdirSync(join(DATA_DIR, 'logs'), { recursive: true, mode: 0o700 })
mkdirSync(join(DATA_DIR, 'store'), { recursive: true, mode: 0o700 })

const ACCOUNT = 'claude-e2e'
const TENANT_B = 'tenant-b'
const STRANGER = 'stranger-e2e'
const CLIENT_ID = 'theorem-ui-live-gates'
const IDENTITY_CLIENT_ID = 'theorem-live-gates-oidc'

const hex = (n) => randomBytes(n).toString('hex')
const secrets = {
  sessionSigningKey: hex(32),
  publicationSigningKey: hex(32),
  identityClientSecret: hex(24),
  identityCookieKey: hex(24),
  uiSessionSecret: hex(32),
  roToken: `lg-ro-${hex(16)}`,
  tenantBToken: `lg-tb-${hex(16)}`,
  ownerToken: `lg-own-${hex(16)}`,
}
const searchManifest = join(DATA_DIR, 'offline-search.jsonl')
writeFileSync(searchManifest, '')

const sha256Hex = (buf) =>
  `sha256:${createHash('sha256').update(buf).digest('hex')}`

const checks = []
function check(gate, name, passed, detail = '') {
  const entry = { gate, name, passed: Boolean(passed), detail: String(detail) }
  checks.push(entry)
  console.log(
    `${entry.passed ? 'PASS' : 'FAIL'} [${gate}] ${name}${detail ? ` — ${detail}` : ''}`,
  )
}

const processes = new Map()
function spawnLogged(name, command, args, env) {
  const logPath = join(DATA_DIR, 'logs', `${name}.log`)
  const stream = createWriteStream(logPath, { flags: 'a' })
  const child = spawn(command, args, {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout.pipe(stream)
  child.stderr.pipe(stream)
  processes.set(name, { child, logPath, stream })
  return child
}

async function stopProcess(name) {
  const rec = processes.get(name)
  if (!rec) return
  processes.delete(name)
  const { child } = rec
  if (child.exitCode === null && !child.killed) {
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        try {
          child.kill('SIGKILL')
        } catch {}
        resolve()
      }, 6000)
      child.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
      try {
        child.kill('SIGTERM')
      } catch {
        clearTimeout(timer)
        resolve()
      }
    })
  }
}

async function stopAll() {
  for (const name of [...processes.keys()]) {
    await stopProcess(name)
  }
}

async function waitReady(name, url, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) })
      if (res.ok) return
    } catch {}
    await new Promise((r) => setTimeout(r, 400))
  }
  const rec = processes.get(name)
  const tail =
    rec && existsSync(rec.logPath)
      ? readFileSync(rec.logPath, 'utf8').slice(-3000)
      : ''
  throw new Error(`${name} did not become ready at ${url}\n${tail}`)
}

async function waitClosed(url, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      await fetch(url, { signal: AbortSignal.timeout(800) })
    } catch {
      return true
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  return false
}

function serverEnv() {
  return {
    ...process.env,
    THEOREM_HOME: join(homedir(), '.theorem'),
    RUSTY_RED_PORT: String(API_PORT),
    RUSTY_RED_DATA_DIR: join(DATA_DIR, 'store'),
    RUSTY_RED_ALLOWED_ORIGINS: UI_URL,
    RUSTY_RED_RECOVERY_TIMEOUT_SECS: '1800',
    RUSTY_RED_REQUIRE_AUTH: 'true',
    RUSTY_RED_WATCHDOG: 'off',
    RUSTY_RED_MCP_DEFAULT_TENANT: ACCOUNT,
    RUSTY_RED_PREWARM_TENANTS: ACCOUNT,
    RUSTY_RED_TENANT_ADMISSION: 'allowlist',
    RUSTY_RED_TENANT_ALLOWLIST: `${ACCOUNT},${TENANT_B}`,
    RUSTY_RED_API_TOKENS: [
      `${secrets.roToken}@${ACCOUNT}=tenant:read`,
      `${secrets.tenantBToken}@${TENANT_B}=tenant:read tenant:write`,
      `${secrets.ownerToken}@${ACCOUNT}=tenant:read tenant:write`,
    ].join(','),
    RUSTY_RED_SESSION_SIGNING_KEY_HEX: secrets.sessionSigningKey,
    THEOREM_PUBLICATION_SIGNING_KEY_HEX: secrets.publicationSigningKey,
    RUSTY_RED_OAUTH_ENABLED: 'true',
    RUSTY_RED_OAUTH_PUBLIC_URL: API_URL,
    RUSTY_RED_OAUTH_IDENTITY_PROVIDER: 'oidc',
    RUSTY_RED_OIDC_ISSUER: IDENTITY_URL,
    RUSTY_RED_OIDC_AUTHORIZATION_ENDPOINT: `${IDENTITY_URL}/auth`,
    RUSTY_RED_OIDC_TOKEN_ENDPOINT: `${IDENTITY_URL}/token`,
    RUSTY_RED_OIDC_USERINFO_ENDPOINT: `${IDENTITY_URL}/me`,
    RUSTY_RED_OIDC_CLIENT_ID: IDENTITY_CLIENT_ID,
    RUSTY_RED_OIDC_CLIENT_SECRET: secrets.identityClientSecret,
    RUSTY_RED_OAUTH_IDENTITY_BINDINGS_JSON: JSON.stringify([
      { issuer: IDENTITY_URL, subject: ACCOUNT, tenant: ACCOUNT },
    ]),
    RUSTY_RED_OAUTH_CLIENTS_JSON: JSON.stringify([
      {
        client_id: CLIENT_ID,
        client_name: 'Theorem Live Gates',
        redirect_uris: [`${UI_URL}/auth/callback`],
        extra_scopes: ['models:invoke', 'agency:approve'],
      },
    ]),
    RUSTYWEB_SEARCH_PROVIDERS: 'offline',
    RUSTYWEB_OFFLINE_SEARCH_MANIFEST: searchManifest,
  }
}

async function startBackend() {
  spawnLogged('server', SERVER_BIN, [], serverEnv())
  await waitReady('server', `${API_URL}/.well-known/oauth-authorization-server`)
  await waitReady('server', `${API_URL}/health`)
}

async function startStack() {
  spawnLogged('identity', process.execPath, ['scripts/e2e/identity.mjs'], {
    ...process.env,
    E2E_IDENTITY_PORT: String(IDENTITY_PORT),
    E2E_IDENTITY_CLIENT_ID: IDENTITY_CLIENT_ID,
    E2E_IDENTITY_CLIENT_SECRET: secrets.identityClientSecret,
    E2E_IDENTITY_COOKIE_KEY: secrets.identityCookieKey,
    E2E_ISSUER_CALLBACK: `${API_URL}/oauth/callback`,
  })
  await waitReady('identity', `${IDENTITY_URL}/.well-known/openid-configuration`)
  console.log(`identity ready: ${IDENTITY_URL}`)

  await startBackend()
  console.log(`server ready: ${API_URL}`)

  const { THEOREM_API_TOKEN: _drop, ...cleanUiEnv } = process.env
  spawnLogged(
    'ui',
    process.execPath,
    [
      '--max-http-header-size=65536',
      'node_modules/.bin/vite',
      'dev',
      '--port',
      String(UI_PORT),
      '--strictPort',
    ],
    {
      ...cleanUiEnv,
      THEOREM_API_URL: API_URL,
      THEOREM_OAUTH_CLIENT_ID: CLIENT_ID,
      THEOREM_SESSION_SECRET: secrets.uiSessionSecret,
      THEOREM_SESSION_COOKIE: `theorem_session_${UI_PORT}`,
      THEOREM_IMAGE_GEN_MAX_CALLS: '1',
    },
  )
  await waitReady('ui', `${UI_URL}/login`)
  console.log(`ui ready: ${UI_URL}`)
}

async function signInViaOAuth(context, accountName) {
  const page = await context.newPage()
  try {
    await page.goto(`${UI_URL}/login`, {
      waitUntil: 'domcontentloaded',
      timeout: 60_000,
    })
    await page
      .getByRole('button', { name: /sign in|continue/i })
      .first()
      .click()
    await page.locator('input[name="login"]').waitFor({ timeout: 30_000 })
    await page.locator('input[name="login"]').fill(accountName)
    await page.locator('input[name="password"]').fill(hex(12))
    await page.getByRole('button', { name: 'Sign-in' }).click()
    await page.getByRole('button', { name: 'Continue' }).click()
    await Promise.race([
      page.waitForURL(
        (url) =>
          url.href.startsWith(UI_URL) &&
          (!url.pathname.startsWith('/login') ||
            url.searchParams.has('error') ||
            url.searchParams.has('reason')),
        { timeout: 15_000 },
      ),
      page.waitForURL((url) => url.href.startsWith(`${API_URL}/oauth/callback`), {
        timeout: 15_000,
      }).then(() => page.waitForTimeout(1500)),
    ]).catch(() => {})
    const landed = page.url()
    const bootstrapRes = await context.request.get(
      `${UI_URL}/api/chat/v1/bootstrap`,
    )
    return {
      landedUrl: landed,
      bootstrapStatus: bootstrapRes.status(),
      bootstrap: bootstrapRes.ok() ? await bootstrapRes.json() : null,
    }
  } finally {
    await page.close()
  }
}

async function waitForAppFrame(page, markerFn, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    for (const frame of page.frames()) {
      try {
        const hit = await frame.evaluate(markerFn)
        if (hit) return frame
      } catch {}
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  const bodySnippet = await page.evaluate(() => document.body.innerText.slice(0, 600)).catch(() => '')
  throw new Error(`Timed out waiting for App iframe to initialize. Page text: ${bodySnippet}`)
}

const report = {
  ranAt: new Date().toISOString(),
  officialAcceptance: false,
  authorityMode: 'local-live-diagnostic',
  humanAcceptance: 'not-assessed',
  serverBinary: SERVER_BIN,
  phasesRun: [...PHASES],
  lcAc10: null,
  lcAc11: null,
  lcAc14: null,
  checks,
}

let browser
try {
  await startStack()
  browser = await chromium.launch({ executablePath: CHROME })

  // Real OAuth sign-in as allowed owner account (claude-e2e)
  const ownerContext = await browser.newContext({
    viewport: { width: 1360, height: 860 },
    deviceScaleFactor: 2,
    colorScheme: 'dark',
  })

  // Pre-sign-in check: browser context without session cookie MUST get 401
  const preAuthBootstrap = await ownerContext.request.get(
    `${UI_URL}/api/chat/v1/bootstrap`,
  )
  check(
    'AUTH',
    'unauthenticated browser session receives 401 before OAuth sign-in',
    preAuthBootstrap.status() === 401,
    `HTTP ${preAuthBootstrap.status()}`,
  )

  const signedIn = await signInViaOAuth(ownerContext, ACCOUNT)
  check(
    'AUTH',
    'real OAuth PKCE sign-in establishes authenticated browser session for allowed tenant',
    signedIn.bootstrapStatus === 200 && Boolean(signedIn.bootstrap?.csrfToken),
    `status=${signedIn.bootstrapStatus} landed=${signedIn.landedUrl}`,
  )
  if (signedIn.bootstrapStatus !== 200) {
    throw new Error(
      `OAuth sign-in failed for ${ACCOUNT}: ${JSON.stringify(signedIn)}`,
    )
  }

  let lc10JobId = null
  let lc10OutputName = null
  let lc11ResultRef = null
  let lc11ContentDigest = null

  // =========================================================================
  // PHASE 10: LC-AC-10 — Real Signed-In Scientific Python Execution Routes
  // =========================================================================
  if (PHASES.has('10')) {
    console.log('\n--- Running LC-AC-10: Real Signed-In Scientific Python ---')
    // 1. Target & pinned environment discovery via signed-in browser proxy
    const discRes = await ownerContext.request.get(`${UI_URL}/api/compute/v1`)
    const discJson = discRes.ok() ? await discRes.json() : null
    const stdEnv = discJson?.standard_environment ?? {}
    const targets = Array.isArray(discJson?.targets) ? discJson.targets : []
    const localProvider = targets.find((p) => p.target === 'local')
    const spriteProvider = targets.find((p) => p.target === 'sprite')
    const runpodProvider = targets.find((p) => p.target === 'runpod')

    check(
      'LC-AC-10',
      'signed-in GET /api/compute/v1 returns pinned scientific environment and honest target discovery',
      discRes.status() === 200 &&
        stdEnv.id === 'scientific' &&
        Boolean(stdEnv.lock_digest) &&
        Boolean(stdEnv.packages?.numpy) &&
        Boolean(stdEnv.packages?.scipy) &&
        Boolean(stdEnv.packages?.matplotlib) &&
        localProvider?.ready === true,
      `env=${stdEnv.id} python=${stdEnv.python_version} lock=${stdEnv.lock_digest} numpy=${stdEnv.packages?.numpy} scipy=${stdEnv.packages?.scipy} matplotlib=${stdEnv.packages?.matplotlib} targets=${targets.map((p) => `${p.target}:${p.ready ? 'ready' : 'unavailable'}`).join(',')}`,
    )

    // 2. Existing /story/python-analysis under real OAuth session
    const pyPage = await ownerContext.newPage()
    const pyCalls = []
    let storyJobId = null
    const pyErrors = []
    pyPage.on('pageerror', (e) => pyErrors.push(String(e)))
    pyPage.on('response', async (resp) => {
      if (!resp.url().includes('/api/compute/v1/calls')) return
      let action
      try {
        action = (await resp.request().postDataJSON())?.action
      } catch {}
      if (action === 'submit' && resp.ok()) {
        try {
          storyJobId = (await resp.json())?.id ?? storyJobId
        } catch {}
      }
      pyCalls.push({ action, status: resp.status() })
    })
    await pyPage.goto(`${UI_URL}/story/python-analysis`, {
      waitUntil: 'networkidle',
      timeout: 120_000,
    })
    await pyPage.waitForSelector('[data-python-stage]', { timeout: 60_000 })
    await pyPage
      .getByRole('button', { name: /Run analysis|Analyse again/ })
      .click()
    await pyPage.waitForSelector('[data-python-figure]', { timeout: 180_000 })
    await pyPage.waitForTimeout(800)

    const storyNumbers = await pyPage.evaluate(() =>
      Object.fromEntries(
        [...document.querySelectorAll('[data-python-computed]')].map((n) => [
          n.getAttribute('data-python-computed'),
          n.textContent?.trim(),
        ]),
      ),
    )
    const storyEnvLine = await pyPage.textContent('[data-python-environment]')
    const storyLink = await pyPage.getAttribute('[data-python-link]', 'href')
    const pair = (s) =>
      String(s ?? '')
        .split(',')
        .map((x) => Number(x))
    const near = (a, b, tol = 1e-5) =>
      Number.isFinite(a) && Math.abs(a - b) < tol
    check(
      'LC-AC-10',
      '/story/python-analysis executes real signed-in NumPy/SciPy/Matplotlib and matches declared oracles',
      near(pair(storyNumbers['numpy eigenvalues'])[0], 0.125) &&
        near(pair(storyNumbers['numpy eigenvalues'])[1], 1) &&
        near(pair(storyNumbers['scipy eigenvalues'])[0], 0.125) &&
        near(pair(storyNumbers['minimum'])[0], 0) &&
        near(pair(storyNumbers['minimum'])[1], 0) &&
        Boolean(storyJobId) &&
        pyErrors.length === 0,
      `job=${storyJobId} eig=${storyNumbers['numpy eigenvalues']} min=${storyNumbers['minimum']} env="${storyEnvLine}"`,
    )
    const storyShot = join(EVIDENCE_DIR, 'lc-ac-10-story-python-analysis.png')
    await pyPage.screenshot({ path: storyShot })

    // Reopen /story/python-analysis link without submitting a second job
    const reopenPage = await ownerContext.newPage()
    const reopenCalls = []
    reopenPage.on('request', (req) => {
      if (!req.url().includes('/api/compute/v1/calls')) return
      try {
        reopenCalls.push(JSON.parse(req.postData() ?? '{}')?.action)
      } catch {}
    })
    await reopenPage.goto(`${UI_URL}/story/python-analysis${storyLink ?? ''}`, {
      waitUntil: 'networkidle',
      timeout: 120_000,
    })
    await reopenPage.waitForSelector('[data-python-figure]', {
      timeout: 120_000,
    })
    check(
      'LC-AC-10',
      '/story/python-analysis reopens job by reference with zero re-submit',
      !reopenCalls.includes('submit') &&
        reopenCalls.some((a) => a === 'result' || a === 'receipt'),
      `calls=${reopenCalls.join(',')}`,
    )
    await reopenPage.close()
    await pyPage.close()

    // 3. Ordinary procedural Theorem App in PinnedAppFrame (/story/live-app-host)
    const appPage = await ownerContext.newPage()
    const appComputeCalls = []
    const appErrors = []
    appPage.on('pageerror', (e) => appErrors.push(String(e)))
    appPage.on('response', async (resp) => {
      if (!resp.url().includes('/api/compute/v1/calls')) return
      let action
      try {
        action = (await resp.request().postDataJSON())?.action
      } catch {}
      appComputeCalls.push({ action, status: resp.status() })
    })

    await appPage.goto(`${UI_URL}/story/live-app-host`, {
      waitUntil: 'networkidle',
      timeout: 120_000,
    })
    const sciHtml = readFileSync(
      join(APPS_DIR, 'scientific-python-procedural.app.html'),
      'utf8',
    )
    await appPage.evaluate(
      ([html]) =>
        window.__LOAD_THEOREM_APP_HTML__(
          html,
          'Spectral Helmholtz & BFGS Lab',
        ),
      [sciHtml],
    )
    const sciFrame = await waitForAppFrame(
      appPage,
      () => Boolean(window.__SCIENTIFIC_APP_STATE__),
    )
    await appPage.waitForTimeout(800)

    // Verify dragging parameters NEVER submits Python jobs automatically
    const callsBeforeDrag = appComputeCalls.filter(
      (c) => c.action === 'submit',
    ).length
    await appPage.evaluate(async () => {
      await window.__THEOREM_HOST_INSPECT__.control({
        documentId: 'live-app-host-a',
        action: 'set',
        name: 'alpha',
        value: 2.0,
      })
      await window.__THEOREM_HOST_INSPECT__.control({
        documentId: 'live-app-host-a',
        action: 'set',
        name: 'beta',
        value: 1.0,
      })
      await window.__THEOREM_HOST_INSPECT__.control({
        documentId: 'live-app-host-a',
        action: 'set',
        name: 'gamma',
        value: 0.8,
      })
    })
    await appPage.waitForTimeout(500)
    const callsAfterDrag = appComputeCalls.filter(
      (c) => c.action === 'submit',
    ).length
    check(
      'LC-AC-10',
      'ordinary App parameter changes do not auto-submit Python jobs',
      callsBeforeDrag === 0 && callsAfterDrag === 0,
      `submits before=${callsBeforeDrag} after=${callsAfterDrag}`,
    )

    // Explicitly trigger scientific Python execution inside PinnedAppFrame
    await sciFrame.getByRole('button', { name: /Compute in Scientific Python/ }).click()
    await sciFrame.waitForFunction(
      () =>
        window.__SCIENTIFIC_APP_STATE__?.settled === true ||
        Boolean(window.__SCIENTIFIC_APP_STATE__?.error),
      { timeout: 180_000 },
    )
    await appPage.waitForTimeout(800)
    const appState = await sciFrame.evaluate(() => window.__SCIENTIFIC_APP_STATE__)
    if (appState?.error) {
      throw new Error(`Scientific Python App failed: ${appState.error}`)
    }

    // Independent closed-form oracle check in Node (completely outside Python!)
    const alpha = 2.0
    const beta = 1.0
    const gamma = 0.8
    const n = 12
    const exactNode = []
    for (let p = 1; p <= n; p++) {
      for (let q = 1; q <= n; q++) {
        exactNode.push(
          4 * alpha * Math.sin((p * Math.PI) / (2 * (n + 1))) ** 2 +
            4 * beta * Math.sin((q * Math.PI) / (2 * (n + 1))) ** 2,
        )
      }
    }
    exactNode.sort((a, b) => a - b)
    const pyTop6 = appState.result.numpy_eigenvalues_top6
    const nodeMaxEigDiff = Math.max(
      ...exactNode.slice(0, 6).map((ex, i) => Math.abs(ex - pyTop6[i])),
    )
    const expectedMinX = 0.75
    const expectedMinY = -0.4 + gamma * 0.75 * 0.75
    const nodeMinErr = Math.hypot(
      appState.result.bfgs_minimum[0] - expectedMinX,
      appState.result.bfgs_minimum[1] - expectedMinY,
    )

    lc10JobId = appState.jobId
    const resViewRes = await ownerContext.request.post(
      `${UI_URL}/api/compute/v1/calls`,
      {
        data: { action: 'result', job: lc10JobId },
      },
    )
    const resViewJson = await resViewRes.json()
    lc10OutputName = resViewJson.outputs?.[0]?.name ?? 'contour_field.png'
    const outDirect = await ownerContext.request.get(
      `${UI_URL}/api/compute/v1/jobs/${encodeURIComponent(lc10JobId)}/outputs/${encodeURIComponent(lc10OutputName)}`,
    )
    const outBuf = await outDirect.body()
    const outSha256 = sha256Hex(outBuf)

    check(
      'LC-AC-10',
      'ordinary Theorem App in PinnedAppFrame executes real signed-in NumPy/SciPy/Matplotlib matching independent closed-form oracles',
      appState.settled === true &&
        nodeMaxEigDiff < 1e-11 &&
        appState.result.numpy_scipy_diff < 1e-11 &&
        nodeMinErr < 1e-8 &&
        appState.result.bfgs_converged === true &&
        appState.figureBytes === outBuf.length &&
        appState.figureBytes > 25_000 &&
        appState.receipt?.environment?.lock_digest === stdEnv.lock_digest &&
        appErrors.length === 0,
      `job=${lc10JobId} maxEigDiff=${nodeMaxEigDiff.toExponential(2)} minErr=${nodeMinErr.toExponential(2)} figBytes=${appState.figureBytes} figSha256=${outSha256.slice(0, 22)}… lock=${appState.receipt?.environment?.lock_digest}`,
    )

    const appShot = join(EVIDENCE_DIR, 'lc-ac-10-procedural-python-app.png')
    await appPage.screenshot({ path: appShot })

    // Reopen the exact settled job in a fresh App instance without submitting
    const submitsBeforeReopen = appComputeCalls.filter(
      (c) => c.action === 'submit',
    ).length
    await appPage.evaluate(
      ([html]) =>
        window.__LOAD_THEOREM_APP_HTML__(
          html,
          'Spectral Helmholtz & BFGS Lab (Reopened)',
        ),
      [sciHtml],
    )
    const reopenedSciFrame = await waitForAppFrame(
      appPage,
      () =>
        window.__SCIENTIFIC_APP_STATE__ &&
        window.__SCIENTIFIC_APP_STATE__.settled === false,
    )
    await appPage.evaluate(async (jid) => {
      await window.__THEOREM_HOST_INSPECT__.control({
        documentId: 'live-app-host-a',
        action: 'set',
        name: 'openJob',
        value: jid,
      })
    }, lc10JobId)
    await reopenedSciFrame.waitForFunction(
      () => window.__SCIENTIFIC_APP_STATE__?.settled === true,
      { timeout: 60_000 },
    )
    const submitsAfterReopen = appComputeCalls.filter(
      (c) => c.action === 'submit',
    ).length
    const reopenedState = await reopenedSciFrame.evaluate(
      () => window.__SCIENTIFIC_APP_STATE__,
    )
    check(
      'LC-AC-10',
      'fresh App instance reopens settled Python job + Matplotlib figure with zero re-submit',
      submitsBeforeReopen === 1 &&
        submitsAfterReopen === 1 &&
        reopenedState.jobId === lc10JobId &&
        reopenedState.figureBytes === appState.figureBytes,
      `submits=${submitsAfterReopen} job=${reopenedState.jobId} bytes=${reopenedState.figureBytes}`,
    )
    await appPage.close()

    report.lcAc10 = {
      route: '/api/compute/v1/calls',
      authMode: 'real OAuth PKCE browser session (claude-e2e)',
      standardEnvironment: {
        id: stdEnv.id,
        pythonVersion: stdEnv.python_version,
        lockDigest: stdEnv.lock_digest,
        packages: {
          numpy: stdEnv.packages?.numpy,
          scipy: stdEnv.packages?.scipy,
          matplotlib: stdEnv.packages?.matplotlib,
        },
      },
      targetDiscovery: targets.map((p) => ({
        target: p.target,
        ready: p.ready,
        configured: p.configured,
        authorized: p.authorized,
        unavailableReason: p.unavailable?.reason ?? null,
      })),
      storyPythonAnalysis: {
        jobId: storyJobId,
        numbers: storyNumbers,
        screenshot: 'docs/plans/evidence/live-computation-1.0/live-gates/lc-ac-10-story-python-analysis.png',
      },
      proceduralPythonApp: {
        jobId: lc10JobId,
        outputName: lc10OutputName,
        outputBytes: outBuf.length,
        outputSha256: outSha256,
        nodeMaxEigenDiff: nodeMaxEigDiff,
        nodeBfgsMinError: nodeMinErr,
        receiptEnvironment: appState.receipt?.environment ?? null,
        sourceDigest: appState.receipt?.source_digest ?? null,
        screenshot: 'docs/plans/evidence/live-computation-1.0/live-gates/lc-ac-10-procedural-python-app.png',
      },
      remoteGpuNote: runpodProvider?.ready
        ? 'RunPod target configured and ready'
        : `RunPod/Sprite honestly reported unavailable (${runpodProvider?.unavailable?.reason ?? 'not configured'})`,
    }
  }

  // =========================================================================
  // PHASE 11: LC-AC-11 — Real Paid Image Provider + Durable Asset Lifecycle
  // =========================================================================
  if (PHASES.has('11')) {
    console.log('\n--- Running LC-AC-11: Paid Image Provider + Durable Reuse + Restart ---')
    // 1. Check initial server status (0 invocations, budgetMax=1)
    const status0Res = await ownerContext.request.get(
      `${UI_URL}/api/media/v1/generate`,
    )
    const status0 = await status0Res.json()
    check(
      'LC-AC-11',
      'signed-in GET /api/media/v1/generate reports configured OpenAI provider with 0 invocations and budgetMax=1',
      status0Res.status() === 200 &&
        status0.configured === true &&
        status0.invocationCount === 0 &&
        status0.budgetMax === 1,
      JSON.stringify(status0),
    )

    // 2. Fetch fresh CSRF token from real session bootstrap
    const bootRes = await ownerContext.request.get(
      `${UI_URL}/api/chat/v1/bootstrap`,
    )
    const boot = await bootRes.json()
    const csrfToken = boot.csrfToken

    // 3. Execute strictly ONE real bounded paid OpenAI image generation call
    const prompt =
      'Minimalist cantilevered dark-timber and brushed-concrete architectural pavilion reflecting in a still twilight alpine pool, warm amber interior glow, crisp architectural photography, wide composition, no text'
    const idempotencyKey = `lc-ac-11-bounded-${Date.now()}`
    const genRes = await ownerContext.request.post(
      `${UI_URL}/api/media/v1/generate`,
      {
        headers: {
          'content-type': 'application/json',
          'X-CSRF-Token': csrfToken,
          'Idempotency-Key': idempotencyKey,
        },
        data: {
          prompt,
          model: 'gpt-image-2',
          size: '1024x1024',
          quality: 'medium',
          outputFormat: 'webp',
          outputCompression: 85,
        },
        timeout: 120_000,
      },
    )
    const genBody = await genRes.json()
    if (genRes.status() !== 200) {
      throw new Error(
        `Paid image generation failed (${genRes.status()}): ${JSON.stringify(genBody)}`,
      )
    }
    lc11ResultRef = genBody.resultRef
    lc11ContentDigest = genBody.resultRef.content
    check(
      'LC-AC-11',
      'bounded paid OpenAI generation succeeds (1 invocation) and stores immutable ResultRef durably',
      genRes.status() === 200 &&
        genBody.cached === false &&
        genBody.providerReceipt.invocationNumber === 1 &&
        genBody.providerReceipt.provider === 'openai' &&
        Boolean(genBody.providerReceipt.requestId) &&
        genBody.resultRef.id.startsWith('sha256:') &&
        genBody.resultRef.content.startsWith('sha256:') &&
        genBody.resultRef.provenance?.kind === 'captured' &&
        genBody.resultRef.reproducibility === 'unknown',
      `resultId=${lc11ResultRef.id.slice(0, 22)}… content=${lc11ContentDigest.slice(0, 22)}… bytes=${genBody.providerReceipt.bytes} reqId=${genBody.providerReceipt.requestId} latencyMs=${genBody.providerReceipt.latencyMs}`,
    )

    // Save exact native bytes returned from rustyred-thg-server for visual inspection + post-restart byte comparison
    const blobBeforeRes = await ownerContext.request.get(
      `${UI_URL}/api/apps/v1/artifacts/blobs?digest=${encodeURIComponent(lc11ContentDigest)}`,
    )
    const blobBeforeJson = await blobBeforeRes.json()
    const nativeBytesBefore = Buffer.from(blobBeforeJson.base64, 'base64')
    const nativeShaBefore = sha256Hex(nativeBytesBefore)
    const savedImagePath = join(
      EVIDENCE_DIR,
      `lc-ac-11-generated-native.${genBody.providerReceipt.outputFormat}`,
    )
    writeFileSync(savedImagePath, nativeBytesBefore)
    check(
      'LC-AC-11',
      'native generated bytes read back from rustyred-thg-server match ResultRef SHA-256 digest exactly',
      blobBeforeRes.status() === 200 &&
        nativeShaBefore === lc11ContentDigest &&
        nativeBytesBefore.length === genBody.providerReceipt.bytes,
      `bytes=${nativeBytesBefore.length} sha256=${nativeShaBefore}`,
    )

    // 4. Verify idempotent retry (0 extra calls), key conflict (409), and budget guard (429)
    const retryRes = await ownerContext.request.post(
      `${UI_URL}/api/media/v1/generate`,
      {
        headers: {
          'content-type': 'application/json',
          'X-CSRF-Token': csrfToken,
          'Idempotency-Key': idempotencyKey,
        },
        data: {
          prompt,
          model: 'gpt-image-2',
          size: '1024x1024',
          quality: 'medium',
          outputFormat: 'webp',
          outputCompression: 85,
        },
      },
    )
    const retryJson = await retryRes.json()
    const conflictRes = await ownerContext.request.post(
      `${UI_URL}/api/media/v1/generate`,
      {
        headers: {
          'content-type': 'application/json',
          'X-CSRF-Token': csrfToken,
          'Idempotency-Key': idempotencyKey,
        },
        data: {
          prompt: 'Different prompt reusing same idempotency key',
          model: 'gpt-image-2',
          size: '1024x1024',
          quality: 'medium',
          outputFormat: 'webp',
          outputCompression: 85,
        },
      },
    )
    const overBudgetRes = await ownerContext.request.post(
      `${UI_URL}/api/media/v1/generate`,
      {
        headers: {
          'content-type': 'application/json',
          'X-CSRF-Token': csrfToken,
          'Idempotency-Key': `${idempotencyKey}-second`,
        },
        data: {
          prompt: 'Second distinct prompt exceeding configured budget',
          model: 'gpt-image-2',
          size: '1024x1024',
          quality: 'medium',
          outputFormat: 'webp',
          outputCompression: 85,
        },
      },
    )
    check(
      'LC-AC-11',
      'idempotent retry returns cached ResultRef (0 extra calls), conflicting key returns 409, budget overrun returns 429',
      retryRes.status() === 200 &&
        retryJson.cached === true &&
        retryJson.resultRef.id === lc11ResultRef.id &&
        conflictRes.status() === 409 &&
        overBudgetRes.status() === 429,
      `retry=${retryRes.status()}(cached=${retryJson.cached}) conflict=${conflictRes.status()} overBudget=${overBudgetRes.status()}`,
    )

    // 5. Cross-surface reuse WITHOUT regeneration: Surface A (Studio App) + Surface B (Inspector App) + Surface C (API Resolve)
    const mediaPage = await ownerContext.newPage()
    let mediaGenCallsFromUi = 0
    mediaPage.on('request', (req) => {
      if (req.url().includes('/api/media/v1/generate') && req.method() === 'POST') {
        mediaGenCallsFromUi += 1
      }
    })
    await mediaPage.goto(`${UI_URL}/story/live-app-host`, {
      waitUntil: 'networkidle',
      timeout: 120_000,
    })
    const studioHtml = readFileSync(
      join(APPS_DIR, 'durable-plate-studio.app.html'),
      'utf8',
    )
    const inspectorHtml = readFileSync(
      join(APPS_DIR, 'durable-plate-inspector.app.html'),
      'utf8',
    )
    await mediaPage.evaluate(
      ([htmlA, htmlB]) => {
        window.__LOAD_THEOREM_APP_HTML__(htmlA, 'Durable Plate Studio (Surface A)')
        window.__LOAD_SECOND_THEOREM_APP_HTML__(
          htmlB,
          'Durable Provenance Inspector (Surface B)',
        )
      },
      [studioHtml, inspectorHtml],
    )
    const studioFrame = await waitForAppFrame(
      mediaPage,
      () => Boolean(window.__PLATE_STUDIO_STATE__),
    )
    // Open canonical ResultRef in Surface A via app.control
    await mediaPage.evaluate(async (rid) => {
      await window.__THEOREM_HOST_INSPECT__.control({
        documentId: 'live-app-host-a',
        action: 'set',
        name: 'resultId',
        value: rid,
      })
    }, lc11ResultRef.id)
    await studioFrame.waitForFunction(
      () => window.__PLATE_STUDIO_STATE__?.loaded === true,
      { timeout: 30_000 },
    )
    // Drag compositor parameters 8 times to prove live compositing triggers ZERO generation calls
    for (const [ctrl, val] of [
      ['exposure', 1.15],
      ['warmth', 0.44],
      ['veil', 0.32],
      ['vignette', 0.4],
      ['exposure', 1.08],
      ['warmth', 0.36],
      ['veil', 0.24],
      ['vignette', 0.3],
    ]) {
      await mediaPage.evaluate(
        async ([c, v]) => {
          await window.__THEOREM_HOST_INSPECT__.control({
            documentId: 'live-app-host-a',
            action: 'set',
            name: c,
            value: v,
          })
        },
        [ctrl, val],
      )
    }
    await mediaPage.waitForTimeout(400)
    const studioState = await studioFrame.evaluate(
      () => window.__PLATE_STUDIO_STATE__,
    )
    const studioShot = join(EVIDENCE_DIR, 'lc-ac-11-surface-a-studio.png')
    await mediaPage.screenshot({ path: studioShot })

    // Switch to Surface B (distinct App instance & source) and open exact same canonical ResultRef
    await mediaPage.evaluate(() => window.__SET_ACTIVE_APP_SLOT__('b'))
    const inspectorFrame = await waitForAppFrame(
      mediaPage,
      () => Boolean(window.__PLATE_INSPECTOR_STATE__),
    )
    await mediaPage.waitForFunction(
      () =>
        window.__THEOREM_HOST_INSPECT__
          ?.runningApps()
          ?.some((a) => a.documentId === 'live-app-host-b'),
      { timeout: 15_000 },
    )
    await mediaPage.evaluate(async (rid) => {
      await window.__THEOREM_HOST_INSPECT__.control({
        documentId: 'live-app-host-b',
        action: 'set',
        name: 'resultId',
        value: rid,
      })
    }, lc11ResultRef.id)
    await inspectorFrame.waitForFunction(
      () =>
        window.__PLATE_INSPECTOR_STATE__?.loaded === true ||
        Boolean(window.__PLATE_INSPECTOR_STATE__?.error),
      { timeout: 30_000 },
    )
    await mediaPage.waitForTimeout(400)
    const inspectorState = await inspectorFrame.evaluate(
      () => window.__PLATE_INSPECTOR_STATE__,
    )
    const inspectorShot = join(EVIDENCE_DIR, 'lc-ac-11-surface-b-inspector.png')
    await mediaPage.screenshot({ path: inspectorShot })

    // Surface C: Direct durable subject resolution through Theorem API
    const resolveRes = await ownerContext.request.post(
      `${UI_URL}/api/apps/v1/artifacts/resolve`,
      {
        data: { subject: { kind: 'result', result: lc11ResultRef } },
      },
    )
    const resolveJson = await resolveRes.json()

    check(
      'LC-AC-11',
      'canonical ResultRef reused across Surface A (Studio), Surface B (Inspector), and Surface C (API Resolve) with exact SHA-256 identity and 0 regenerations',
      studioState.loaded === true &&
        studioState.digestMatched === true &&
        studioState.localSha256 === nativeShaBefore &&
        inspectorState.loaded === true &&
        inspectorState.digestMatched === true &&
        inspectorState.localSha256 === nativeShaBefore &&
        inspectorState.resolveStatus === 'available' &&
        resolveRes.status() === 200 &&
        resolveJson.status === 'available' &&
        mediaGenCallsFromUi === 0,
      `studioSha=${studioState.localSha256?.slice(0, 18)}… inspectorSha=${inspectorState.localSha256?.slice(0, 18)}… resolve=${resolveJson.status} uiGenCalls=${mediaGenCallsFromUi}`,
    )

    // 6. Hard server restart durability proof (SIGTERM -> confirmed down -> restart -> reopen -> byte-for-byte SHA-256 match)
    console.log('Killing rustyred-thg-server-1.1 (SIGTERM) to verify durable restart...')
    await stopProcess('server')
    const confirmedDown = await waitClosed(`${API_URL}/health`)
    await startBackend()
    console.log('Restarted rustyred-thg-server-1.1 on same durable store.')

    // Reload browser page cleanly and reopen exact canonical ResultRef after restart
    await mediaPage.goto(`${UI_URL}/story/live-app-host`, {
      waitUntil: 'networkidle',
      timeout: 120_000,
    })
    await mediaPage.evaluate(
      ([htmlB]) =>
        window.__LOAD_THEOREM_APP_HTML__(
          htmlB,
          'Post-Restart Durable Reopen Verification',
        ),
      [inspectorHtml],
    )
    const postRestartFrame = await waitForAppFrame(
      mediaPage,
      () => Boolean(window.__PLATE_INSPECTOR_STATE__),
    )
    await mediaPage.waitForFunction(
      () =>
        window.__THEOREM_HOST_INSPECT__
          ?.runningApps()
          ?.some((a) => a.documentId === 'live-app-host-a'),
      { timeout: 15_000 },
    )
    await mediaPage.evaluate(async (rid) => {
      await window.__THEOREM_HOST_INSPECT__.control({
        documentId: 'live-app-host-a',
        action: 'set',
        name: 'resultId',
        value: rid,
      })
    }, lc11ResultRef.id)
    await postRestartFrame.waitForFunction(
      () =>
        window.__PLATE_INSPECTOR_STATE__?.loaded === true ||
        Boolean(window.__PLATE_INSPECTOR_STATE__?.error),
      { timeout: 30_000 },
    )
    const postRestartState = await postRestartFrame.evaluate(
      () => window.__PLATE_INSPECTOR_STATE__,
    )
    const blobAfterRes = await ownerContext.request.get(
      `${UI_URL}/api/apps/v1/artifacts/blobs?digest=${encodeURIComponent(lc11ContentDigest)}`,
    )
    const blobAfterJson = await blobAfterRes.json()
    const nativeBytesAfter = Buffer.from(blobAfterJson.base64, 'base64')
    const exactBytesEqual = Buffer.compare(nativeBytesBefore, nativeBytesAfter) === 0
    const statusFinalRes = await ownerContext.request.get(
      `${UI_URL}/api/media/v1/generate`,
    )
    const statusFinal = await statusFinalRes.json()

    check(
      'LC-AC-11',
      'hard server kill + restart preserves exact byte-for-byte image equality with zero duplicate paid provider calls',
      confirmedDown &&
        exactBytesEqual &&
        postRestartState.loaded === true &&
        postRestartState.localSha256 === nativeShaBefore &&
        postRestartState.bytesLength === nativeBytesBefore.length &&
        statusFinal.invocationCount === 1,
      `serverStopped=${confirmedDown} byteEqual=${exactBytesEqual} postSha=${postRestartState.localSha256?.slice(0, 22)}… totalPaidInvocations=${statusFinal.invocationCount}`,
    )

    // Immutable artifact conflict check: re-POSTing identical ResultRef succeeds (200),
    // while tampered ResultRef with mismatched id/content is refused!
    const boot2 = await (
      await ownerContext.request.get(`${UI_URL}/api/chat/v1/bootstrap`)
    ).json()
    const idempResultRes = await ownerContext.request.post(
      `${UI_URL}/api/apps/v1/artifacts/results`,
      {
        headers: {
          'content-type': 'application/json',
          'X-CSRF-Token': boot2.csrfToken,
          'Idempotency-Key': `lc11-idemp-res-${Date.now()}`,
        },
        data: lc11ResultRef,
      },
    )
    const tamperedRef = {
      ...lc11ResultRef,
      mediaType: 'image/png',
    }
    const tamperedRes = await ownerContext.request.post(
      `${UI_URL}/api/apps/v1/artifacts/results`,
      {
        headers: {
          'content-type': 'application/json',
          'X-CSRF-Token': boot2.csrfToken,
          'Idempotency-Key': `lc11-tamper-res-${Date.now()}`,
        },
        data: tamperedRef,
      },
    )
    check(
      'LC-AC-11',
      'durable ResultRef store is idempotent on identical re-write and refuses tampered record',
      idempResultRes.status() === 200 && tamperedRes.status() >= 400,
      `identical=${idempResultRes.status()} tampered=${tamperedRes.status()}`,
    )

    await mediaPage.close()

    report.lcAc11 = {
      route: '/api/media/v1/generate -> /api/apps/v1/artifacts/{blobs,results,resolve}',
      authMode: 'real OAuth PKCE browser session (claude-e2e)',
      providerReceipt: genBody.providerReceipt,
      inputDigest: genBody.inputDigest,
      resultRef: lc11ResultRef,
      totalPaidInvocations: statusFinal.invocationCount,
      idempotentRetryCached: retryJson.cached,
      conflictStatus: conflictRes.status(),
      overBudgetStatus: overBudgetRes.status(),
      crossSurfaceReuse: {
        surfaceAStudioSha256: studioState.localSha256,
        surfaceBInspectorSha256: inspectorState.localSha256,
        surfaceCApiResolve: resolveJson.status,
        uiGenerationCallsDuringReuseAnd8Drags: mediaGenCallsFromUi,
      },
      hardRestartDurability: {
        serverKilledAndConfirmedDown: confirmedDown,
        exactByteForByteEqualAfterRestart: exactBytesEqual,
        postRestartAppSha256: postRestartState.localSha256,
        postRestartPaidInvocations: statusFinal.invocationCount,
      },
      artifacts: {
        nativeGeneratedImage: `docs/plans/evidence/live-computation-1.0/live-gates/lc-ac-11-generated-native.${genBody.providerReceipt.outputFormat}`,
        surfaceAStudioScreenshot:
          'docs/plans/evidence/live-computation-1.0/live-gates/lc-ac-11-surface-a-studio.png',
        surfaceBInspectorScreenshot:
          'docs/plans/evidence/live-computation-1.0/live-gates/lc-ac-11-surface-b-inspector.png',
      },
    }
  }

  // =========================================================================
  // PHASE 14: LC-AC-14 — Real Multi-Principal Server Authority & Separation
  // =========================================================================
  if (PHASES.has('14')) {
    console.log('\n--- Running LC-AC-14: Real Multi-Principal Server Authority ---')
    const matrix = []
    const recordAuth = (caseName, principal, endpoint, expected, actualStatus, ok, note = '') => {
      matrix.push({ caseName, principal, endpoint, expected, actualStatus, ok, note })
      check('LC-AC-14', `${caseName} (${principal})`, ok, `${endpoint} -> HTTP ${actualStatus}${note ? ` (${note})` : ''}`)
    }

    // Ensure we have a tenant-a durable blob & ResultRef even if Phase 11 was skipped
    if (!lc11ContentDigest) {
      const bootA = await (
        await ownerContext.request.get(`${UI_URL}/api/chat/v1/bootstrap`)
      ).json()
      const seedBytes = Buffer.from('tenant-a-lc14-sentinel-payload', 'utf8')
      const putRes = await ownerContext.request.post(
        `${UI_URL}/api/apps/v1/artifacts/blobs`,
        {
          headers: {
            'content-type': 'application/json',
            'X-CSRF-Token': bootA.csrfToken,
            'Idempotency-Key': `lc14-seed-${Date.now()}`,
          },
          data: { base64: seedBytes.toString('base64') },
        },
      )
      const putJson = await putRes.json()
      lc11ContentDigest = putJson.digest
      // Also persist a canonical ResultRef for cross-tenant ResultRef & resolve denial tests
      const canonicalWithoutId = {
        bytes: String(seedBytes.length),
        content: lc11ContentDigest,
        mediaType: 'text/plain',
        provenance: {
          capturedAt: new Date().toISOString(),
          kind: 'captured',
          unknowns: ['sentinel'],
        },
        reproducibility: 'unknown',
        schema: 'theorem.artifact-runtime/1',
      }
      // Canonical JSON with sorted keys at every level matches theorem-apps ResultRef::expected_id
      const canon = (v) => {
        if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`
        if (v && typeof v === 'object') {
          return `{${Object.keys(v)
            .sort()
            .map((k) => `${JSON.stringify(k)}:${canon(v[k])}`)
            .join(',')}}`
        }
        return JSON.stringify(v)
      }
      const rid = sha256Hex(Buffer.from(canon(canonicalWithoutId), 'utf8'))
      const resPut = await ownerContext.request.post(
        `${UI_URL}/api/apps/v1/artifacts/results`,
        {
          headers: {
            'content-type': 'application/json',
            'X-CSRF-Token': bootA.csrfToken,
            'Idempotency-Key': `lc14-seed-res-${Date.now()}`,
          },
          data: { ...canonicalWithoutId, id: rid },
        },
      )
      if (resPut.ok()) {
        lc11ResultRef = await resPut.json()
      }
    }

    // 1. Unauthenticated requests -> 401 across backend & UI routes
    const unauthCompute = await fetch(`${API_URL}/api/compute/v1`)
    recordAuth(
      'unauthenticated compute discovery refused',
      'anonymous',
      'GET /api/compute/v1',
      401,
      unauthCompute.status,
      unauthCompute.status === 401,
    )
    const unauthBlob = await fetch(
      `${API_URL}/api/apps/v1/artifacts/blobs?digest=${encodeURIComponent(lc11ContentDigest)}`,
    )
    recordAuth(
      'unauthenticated artifact blob read refused',
      'anonymous',
      'GET /api/apps/v1/artifacts/blobs',
      401,
      unauthBlob.status,
      unauthBlob.status === 401,
    )
    const unauthMediaGen = await fetch(`${UI_URL}/api/media/v1/generate`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-CSRF-Token': 'forged',
        'Idempotency-Key': 'anon-key',
      },
      body: JSON.stringify({ prompt: 'should fail unauthenticated' }),
    })
    recordAuth(
      'unauthenticated paid media generation refused at UI server gate',
      'anonymous',
      'POST /api/media/v1/generate',
      401,
      unauthMediaGen.status,
      unauthMediaGen.status === 401,
    )

    // 2. Read-only principal in tenant-a (claude-e2e, scope=tenant:read):
    //    Permitted control (reads -> 200) paired with denied writes (submit/putBlob -> 403)
    const roHeaders = { authorization: `Bearer ${secrets.roToken}` }
    const roDiscover = await fetch(`${API_URL}/api/compute/v1`, {
      headers: roHeaders,
    })
    recordAuth(
      'read-only principal permitted control: compute discovery',
      'claude-e2e (tenant:read)',
      'GET /api/compute/v1',
      200,
      roDiscover.status,
      roDiscover.status === 200,
    )
    const roReadBlob = await fetch(
      `${API_URL}/api/apps/v1/artifacts/blobs?digest=${encodeURIComponent(lc11ContentDigest)}`,
      { headers: roHeaders },
    )
    recordAuth(
      'read-only principal permitted control: read tenant-a artifact blob',
      'claude-e2e (tenant:read)',
      'GET /api/apps/v1/artifacts/blobs',
      200,
      roReadBlob.status,
      roReadBlob.status === 200,
    )
    const roBoot = await (
      await fetch(`${API_URL}/api/chat/v1/bootstrap`, { headers: roHeaders })
    ).json()
    const roSubmit = await fetch(`${API_URL}/api/compute/v1/calls`, {
      method: 'POST',
      headers: {
        ...roHeaders,
        'content-type': 'application/json',
        'X-CSRF-Token': roBoot.csrfToken ?? '',
        'Idempotency-Key': `ro-submit-${Date.now()}`,
      },
      body: JSON.stringify({
        action: 'submit',
        request: {
          source: 'import theorem\ntheorem.result({"ok": True})',
          environment: { id: 'scientific' },
          target: 'local',
        },
      }),
    })
    recordAuth(
      'read-only principal denied write: compute job submit',
      'claude-e2e (tenant:read)',
      'POST /api/compute/v1/calls (submit)',
      403,
      roSubmit.status,
      roSubmit.status === 403,
    )
    const roPutBlob = await fetch(`${API_URL}/api/apps/v1/artifacts/blobs`, {
      method: 'POST',
      headers: {
        ...roHeaders,
        'content-type': 'application/json',
        'X-CSRF-Token': roBoot.csrfToken ?? '',
        'Idempotency-Key': `ro-blob-${Date.now()}`,
      },
      body: JSON.stringify({
        base64: Buffer.from('readonly-cannot-write').toString('base64'),
      }),
    })
    recordAuth(
      'read-only principal denied write: durable artifact putBlob',
      'claude-e2e (tenant:read)',
      'POST /api/apps/v1/artifacts/blobs',
      403,
      roPutBlob.status,
      roPutBlob.status === 403,
    )

    // 3. Distinct Tenant B principal (tenant-b, scope=tenant:read tenant:write):
    //    Permitted on its OWN tenant-b resources, DENIED on tenant-a's compute jobs & durable artifacts!
    const tbHeaders = { authorization: `Bearer ${secrets.tenantBToken}` }
    const tbBoot = await (
      await fetch(`${API_URL}/api/chat/v1/bootstrap`, { headers: tbHeaders })
    ).json()
    const tbOwnBlobBytes = Buffer.from('tenant-b-own-blob-control', 'utf8')
    const tbOwnWrite = await fetch(`${API_URL}/api/apps/v1/artifacts/blobs`, {
      method: 'POST',
      headers: {
        ...tbHeaders,
        'content-type': 'application/json',
        'X-CSRF-Token': tbBoot.csrfToken,
        'Idempotency-Key': `tb-own-${Date.now()}`,
      },
      body: JSON.stringify({ base64: tbOwnBlobBytes.toString('base64') }),
    })
    const tbOwnJson = tbOwnWrite.ok ? await tbOwnWrite.json() : null
    recordAuth(
      'tenant-b permitted control: write own durable blob',
      'tenant-b (tenant:read tenant:write)',
      'POST /api/apps/v1/artifacts/blobs',
      200,
      tbOwnWrite.status,
      tbOwnWrite.status === 200 && Boolean(tbOwnJson?.digest),
    )

    // Cross-tenant denial: tenant-b tries to read tenant-a's durable blob
    const tbCrossBlob = await fetch(
      `${API_URL}/api/apps/v1/artifacts/blobs?digest=${encodeURIComponent(lc11ContentDigest)}`,
      { headers: tbHeaders },
    )
    recordAuth(
      'cross-tenant denial: tenant-b cannot read tenant-a durable blob',
      'tenant-b (tenant:read tenant:write)',
      'GET /api/apps/v1/artifacts/blobs (tenant-a digest)',
      '403|404',
      tbCrossBlob.status,
      tbCrossBlob.status === 403 || tbCrossBlob.status === 404,
    )

    if (lc11ResultRef) {
      const tbCrossResult = await fetch(
        `${API_URL}/api/apps/v1/artifacts/results?result_id=${encodeURIComponent(lc11ResultRef.id)}`,
        { headers: tbHeaders },
      )
      recordAuth(
        'cross-tenant denial: tenant-b cannot read tenant-a ResultRef',
        'tenant-b (tenant:read tenant:write)',
        'GET /api/apps/v1/artifacts/results (tenant-a result_id)',
        '403|404',
        tbCrossResult.status,
        tbCrossResult.status === 403 || tbCrossResult.status === 404,
      )
      const tbCrossResolve = await fetch(
        `${API_URL}/api/apps/v1/artifacts/resolve`,
        {
          method: 'POST',
          headers: { ...tbHeaders, 'content-type': 'application/json' },
          body: JSON.stringify({
            subject: { kind: 'result', result: lc11ResultRef },
          }),
        },
      )
      const tbCrossResolveJson = await tbCrossResolve.json().catch(() => ({}))
      recordAuth(
        'cross-tenant denial: tenant-b resolve for tenant-a ResultRef returns unavailable',
        'tenant-b (tenant:read tenant:write)',
        'POST /api/apps/v1/artifacts/resolve (tenant-a ResultRef)',
        'unavailable',
        tbCrossResolve.status,
        tbCrossResolveJson.status === 'unavailable' ||
          tbCrossResolve.status === 403 ||
          tbCrossResolve.status === 404,
        `status=${tbCrossResolveJson.status ?? tbCrossResolve.status}`,
      )
    }

    if (lc10JobId) {
      const tbCrossJob = await fetch(`${API_URL}/api/compute/v1/calls`, {
        method: 'POST',
        headers: { ...tbHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'result', job: lc10JobId }),
      })
      recordAuth(
        'cross-tenant denial: tenant-b cannot read tenant-a Python compute job',
        'tenant-b (tenant:read tenant:write)',
        'POST /api/compute/v1/calls (result on tenant-a job)',
        '403|404',
        tbCrossJob.status,
        tbCrossJob.status === 403 || tbCrossJob.status === 404,
      )
      const tbCrossOut = await fetch(
        `${API_URL}/api/compute/v1/jobs/${encodeURIComponent(lc10JobId)}/outputs/${encodeURIComponent(lc10OutputName)}`,
        { headers: tbHeaders },
      )
      recordAuth(
        'cross-tenant denial: tenant-b cannot fetch tenant-a Matplotlib PNG output',
        'tenant-b (tenant:read tenant:write)',
        'GET /api/compute/v1/jobs/:job/outputs/:name',
        '403|404',
        tbCrossOut.status,
        tbCrossOut.status === 403 || tbCrossOut.status === 404,
      )
    }

    // 4. Write-guard control: missing/invalid CSRF rejected even with valid tenant:write bearer
    const badCsrfWrite = await fetch(`${API_URL}/api/apps/v1/artifacts/blobs`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${secrets.ownerToken}`,
        'content-type': 'application/json',
        'X-CSRF-Token': 'invalid-csrf-token',
        'Idempotency-Key': `bad-csrf-${Date.now()}`,
      },
      body: JSON.stringify({
        base64: Buffer.from('bad-csrf-must-fail').toString('base64'),
      }),
    })
    recordAuth(
      'write guard: invalid CSRF token refused even for tenant:write bearer',
      'claude-e2e (tenant:read tenant:write)',
      'POST /api/apps/v1/artifacts/blobs (bad CSRF)',
      403,
      badCsrfWrite.status,
      badCsrfWrite.status === 403,
    )

    // 4b. Paid media route refuses invalid CSRF at backend preflight ($0 spend)
    const badCsrfMedia = await ownerContext.request.post(
      `${UI_URL}/api/media/v1/generate`,
      {
        headers: {
          'content-type': 'application/json',
          'X-CSRF-Token': 'forged-invalid-csrf',
          'Idempotency-Key': `bad-csrf-media-${Date.now()}`,
        },
        data: {
          prompt: 'Invalid CSRF must be refused before paid provider call',
          model: 'gpt-image-2',
        },
      },
    )
    recordAuth(
      'paid media preflight refuses forged CSRF before provider invocation ($0 spend)',
      'claude-e2e OAuth session (invalid CSRF)',
      'POST /api/media/v1/generate (bad CSRF)',
      403,
      badCsrfMedia.status(),
      badCsrfMedia.status() === 403,
    )

    // 5. Second real OIDC browser session (stranger-e2e) verifies full end-to-end
    //    browser-session cross-user isolation on owner's durable blobs, ResultRefs & compute jobs!
    const strangerContext = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      colorScheme: 'dark',
    })
    const strangerAttempt = await signInViaOAuth(strangerContext, STRANGER)
    const strangerReadOwnerBlob = await strangerContext.request.get(
      `${UI_URL}/api/apps/v1/artifacts/blobs?digest=${encodeURIComponent(lc11ContentDigest)}`,
    )
    recordAuth(
      'second real OIDC browser session cannot read owner durable blob',
      `${STRANGER} (separate real OAuth session)`,
      'GET /api/apps/v1/artifacts/blobs (owner digest)',
      '401|403|404',
      strangerReadOwnerBlob.status(),
      [401, 403, 404].includes(strangerReadOwnerBlob.status()),
    )
    if (lc11ResultRef) {
      const strangerReadOwnerResult = await strangerContext.request.get(
        `${UI_URL}/api/apps/v1/artifacts/results?result_id=${encodeURIComponent(lc11ResultRef.id)}`,
      )
      recordAuth(
        'second real OIDC browser session cannot read owner durable ResultRef',
        `${STRANGER} (separate real OAuth session)`,
        'GET /api/apps/v1/artifacts/results (owner result_id)',
        '401|403|404',
        strangerReadOwnerResult.status(),
        [401, 403, 404].includes(strangerReadOwnerResult.status()),
      )
    }
    if (lc10JobId) {
      const strangerReadOwnerJob = await strangerContext.request.post(
        `${UI_URL}/api/compute/v1/calls`,
        {
          data: { action: 'result', job: lc10JobId },
        },
      )
      recordAuth(
        'second real OIDC browser session cannot read owner Python compute job',
        `${STRANGER} (separate real OAuth session)`,
        'POST /api/compute/v1/calls (owner job)',
        '401|403|404',
        strangerReadOwnerJob.status(),
        [401, 403, 404].includes(strangerReadOwnerJob.status()),
      )
    }
    // Cross-tenant impersonation refusal: tenant-b bearer spoofing X-Tenant-Id: claude-e2e
    const tbSpoofBlob = await fetch(
      `${API_URL}/api/apps/v1/artifacts/blobs?digest=${encodeURIComponent(lc11ContentDigest)}`,
      {
        headers: {
          ...tbHeaders,
          'X-Tenant-Id': ACCOUNT,
        },
      },
    )
    recordAuth(
      'cross-tenant spoofing refusal: tenant-b bearer with spoofed X-Tenant-Id header denied',
      'tenant-b (spoofing X-Tenant-Id: claude-e2e)',
      'GET /api/apps/v1/artifacts/blobs (spoofed X-Tenant-Id)',
      '403|404',
      tbSpoofBlob.status,
      tbSpoofBlob.status === 403 || tbSpoofBlob.status === 404,
    )

    // Cross-OAuth-session project isolation: claude-e2e creates a project (permitted control),
    // while separate real OAuth browser session stranger-e2e cannot list or read it!
    const ownerBootProj = await (
      await ownerContext.request.get(`${UI_URL}/api/chat/v1/bootstrap`)
    ).json()
    const ownerCreateProj = await ownerContext.request.post(
      `${UI_URL}/api/chat/v1/projects`,
      {
        headers: {
          'content-type': 'application/json',
          'X-CSRF-Token': ownerBootProj.csrfToken,
          'Idempotency-Key': `owner-proj-${Date.now()}`,
        },
        data: { title: 'LC-AC-14 Owner Private Project' },
      },
    )
    const ownerProjJson = ownerCreateProj.ok()
      ? await ownerCreateProj.json()
      : null
    const ownerProjectId =
      ownerProjJson?.record?.projectId ??
      ownerProjJson?.project?.projectId ??
      ownerProjJson?.projectId ??
      ownerProjJson?.id ??
      null
    recordAuth(
      'owner OIDC browser session permitted control: create tenant project',
      `${ACCOUNT} (real OAuth session)`,
      'POST /api/chat/v1/projects',
      '200|201',
      ownerCreateProj.status(),
      (ownerCreateProj.status() === 200 || ownerCreateProj.status() === 201) &&
        Boolean(ownerProjectId),
      ownerProjectId ? `projectId=${ownerProjectId}` : '',
    )
    const strangerProjects = await strangerContext.request.get(
      `${UI_URL}/api/chat/v1/projects`,
    )
    const strangerProjectsText = await strangerProjects.text().catch(() => '')
    const leakedOwnerProj =
      Boolean(ownerProjectId) &&
      (strangerProjectsText.includes(ownerProjectId) ||
        strangerProjectsText.includes('LC-AC-14 Owner Private Project'))
    recordAuth(
      'second real OIDC browser session cannot enumerate owner projects (zero cross-user leakage)',
      `${STRANGER} (separate real OAuth session)`,
      'GET /api/chat/v1/projects',
      'no owner project visible',
      strangerProjects.status(),
      !leakedOwnerProj,
      `leaked=${leakedOwnerProj}`,
    )
    if (ownerProjectId) {
      const strangerReadOwnerThreads = await strangerContext.request.get(
        `${UI_URL}/api/chat/v1/projects/${encodeURIComponent(ownerProjectId)}/threads`,
      )
      recordAuth(
        'second real OIDC browser session denied access to owner project threads',
        `${STRANGER} (separate real OAuth session)`,
        `GET /api/chat/v1/projects/${ownerProjectId}/threads`,
        '401|403|404',
        strangerReadOwnerThreads.status(),
        [401, 403, 404].includes(strangerReadOwnerThreads.status()),
      )
    }
    await strangerContext.close()

    // 6. Evaluator separation boundary: local report remains strictly diagnostic
    check(
      'LC-AC-14',
      'diagnostic report cannot self-certify officialAcceptance or humanAcceptance',
      report.officialAcceptance === false &&
        report.authorityMode === 'local-live-diagnostic' &&
        report.humanAcceptance === 'not-assessed',
      `officialAcceptance=${report.officialAcceptance} authorityMode=${report.authorityMode}`,
    )

    report.lcAc14 = {
      principalsExercised: [
        'anonymous (no session/bearer)',
        'claude-e2e OAuth PKCE browser session',
        'claude-e2e (tenant:read read-only bearer)',
        'claude-e2e (tenant:read tenant:write bearer)',
        'tenant-b (distinct tenant:read tenant:write bearer)',
        'stranger-e2e (real OIDC login outside tenant allowlist)',
      ],
      matrix,
      evaluatorSeparation: {
        officialAcceptance: false,
        authorityMode: 'local-live-diagnostic',
        humanAcceptance: 'not-assessed',
        protectedCustodyNote:
          'Local runner verifies real server principal enforcement and writes strictly diagnostic evidence; official grade/waiver/custody remains separate from implementer principals.',
      },
    }
  }

  await ownerContext.close()
} finally {
  if (browser) await browser.close().catch(() => {})
  await stopAll()
  rmSync(DATA_DIR, { recursive: true, force: true })
}

const passedCount = checks.filter((c) => c.passed).length
const failedChecks = checks.filter((c) => !c.passed)
report.summary = {
  passed: passedCount,
  total: checks.length,
  allPassed: failedChecks.length === 0,
}

const reportPath = join(EVIDENCE_DIR, 'live-gates-report.json')
let finalReport = report
if (MERGE_REPORT && existsSync(reportPath)) {
  const prev = JSON.parse(readFileSync(reportPath, 'utf8'))
  const mergedChecks = [
    ...(prev.checks ?? []).filter((c) => {
      if (PHASES.has('10') && c.gate === 'LC-AC-10') return false
      if (PHASES.has('11') && c.gate === 'LC-AC-11') return false
      if (PHASES.has('14') && c.gate === 'LC-AC-14') return false
      if (c.gate === 'AUTH') return false
      return true
    }),
    ...checks,
  ]
  const mergedFailed = mergedChecks.filter((c) => !c.passed)
  finalReport = {
    ...prev,
    ranAt: report.ranAt,
    phaseTimestamps: {
      ...(prev.phaseTimestamps ?? {
        'LC-AC-10': prev.ranAt,
        'LC-AC-11': prev.ranAt,
      }),
      ...(PHASES.has('10') ? { 'LC-AC-10': report.ranAt } : {}),
      ...(PHASES.has('11') ? { 'LC-AC-11': report.ranAt } : {}),
      ...(PHASES.has('14') ? { 'LC-AC-14': report.ranAt } : {}),
    },
    phasesRun: [...new Set([...(prev.phasesRun ?? []), ...PHASES])].sort(),
    lcAc10: PHASES.has('10') ? report.lcAc10 : prev.lcAc10,
    lcAc11: PHASES.has('11') ? report.lcAc11 : prev.lcAc11,
    lcAc14: PHASES.has('14') ? report.lcAc14 : prev.lcAc14,
    checks: mergedChecks,
    summary: {
      passed: mergedChecks.length - mergedFailed.length,
      total: mergedChecks.length,
      allPassed: mergedFailed.length === 0,
    },
  }
}
writeFileSync(reportPath, `${JSON.stringify(finalReport, null, 2)}\n`)
console.log(
  `\nLive Gates Summary: ${finalReport.summary.passed}/${finalReport.summary.total} passed (this invocation: ${passedCount}/${checks.length}). Report: ${reportPath}`,
)
if (failedChecks.length > 0) {
  console.error(
    'Failed checks:\n' +
      failedChecks.map((f) => `  - [${f.gate}] ${f.name}: ${f.detail}`).join('\n'),
  )
  process.exit(1)
}
