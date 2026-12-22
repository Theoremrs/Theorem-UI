// Live Backend, Paid-Provider & Multi-Principal Authority Verification Runner
// for Live Computation 1.0 open gates: LC-AC-10, LC-AC-11, and LC-AC-14.
//
// Runs an isolated REAL stack:
//   - the lane's real engine (THEOREM_SERVER; RUSTY_RED_REQUIRE_AUTH=true + OAuth issuer + durable store)
//   - real local OIDC provider (scripts/e2e/identity.mjs)
//   - real Theorem-UI dev server (OAuth sign-in mode, zero THEOREM_API_TOKEN bypass)
//   - real pinned scientific Python env (~/.theorem/python/envs/scientific)
//   - a STAND-IN image provider on loopback (scripts/e2e/media-stack.mjs): nothing here is paid or
//     leaves this machine, and nothing it makes is evidence of real generation. An image is made
//     only through the engine's graph path: save, quote, approve as the person, run, read back.
//
// Security invariant: NEVER logs, prints, or writes any API key, bearer token,
// session cookie, or signing secret into stdout or report files.
//
// Usage:
//   node scripts/e2e/live-computation-live-gates.mjs [--only=10,11,14]
//   Evidence goes to LIVE_GATES_EVIDENCE_DIR, else a throwaway directory: the recorded
//   evidence under docs/plans/evidence is never overwritten by a default run.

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
import { provider, startStandIns, turnedAway } from './media-stack.mjs'

const ROOT = resolve(import.meta.dirname, '../..')
const EVIDENCE_DIR =
  process.env.LIVE_GATES_EVIDENCE_DIR ??
  mkdtempSync(join(tmpdir(), 'theorem-live-gates-evidence-'))
const APPS_DIR = join(ROOT, 'docs/plans/evidence/live-computation-1.0/apps')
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
  process.env.E2E_CHROMIUM ??
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const SERVER_BIN = resolve(
  process.env.THEOREM_SERVER ??
    process.env.E2E_SERVER_BIN ??
    '../demo/rustyred-thg-server-8fd304e0',
)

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
  personToken: `lg-person-${hex(16)}`,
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

/** What the engine and the UI may see of this machine: no provider key, nothing saved. */
const KEYS = /KEY|TOKEN|SECRET|PASSWORD|OPENAI|OPENROUTER|ANTHROPIC/i
const cleanEnv = () =>
  Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !KEYS.test(name)),
  )
let standIns

function serverEnv() {
  return {
    ...cleanEnv(),
    // The image provider is the stand-in; the proxy refuses anything bound elsewhere.
    THEOREM_IMAGE_ENDPOINT: standIns.providerEndpoint,
    THEOREM_IMAGE_API_KEY: 'test-key',
    THEOREM_DISABLE_KEYCHAIN: '1',
    HTTPS_PROXY: standIns.proxy,
    HTTP_PROXY: standIns.proxy,
    NO_PROXY: '127.0.0.1,localhost',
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
      // A person's credential, as the engine means it: no head. An OAuth session here carries
      // its client's head, and the engine refuses a head the right to approve (person_required).
      `${secrets.personToken}@${ACCOUNT}=tenant:read tenant:write graph:read graph:write models:invoke agency:approve`,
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
  standIns = await startStandIns()
  // An answer that states no cost: a loopback route is not billed, and none is claimed.
  provider.mode = 'nocost'
  spawnLogged('identity', process.execPath, ['scripts/e2e/identity.mjs'], {
    ...process.env,
    E2E_IDENTITY_PORT: String(IDENTITY_PORT),
    E2E_IDENTITY_CLIENT_ID: IDENTITY_CLIENT_ID,
    E2E_IDENTITY_CLIENT_SECRET: secrets.identityClientSecret,
    E2E_IDENTITY_COOKIE_KEY: secrets.identityCookieKey,
    E2E_ISSUER_CALLBACK: `${API_URL}/oauth/callback`,
  })
  await waitReady(
    'identity',
    `${IDENTITY_URL}/.well-known/openid-configuration`,
  )
  console.log(`identity ready: ${IDENTITY_URL}`)

  await startBackend()
  console.log(`server ready: ${API_URL}`)

  const cleanUiEnv = cleanEnv()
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
      page
        .waitForURL((url) => url.href.startsWith(`${API_URL}/oauth/callback`), {
          timeout: 15_000,
        })
        .then(() => page.waitForTimeout(1500)),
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
  const bodySnippet = await page
    .evaluate(() => document.body.innerText.slice(0, 600))
    .catch(() => '')
  throw new Error(
    `Timed out waiting for App iframe to initialize. Page text: ${bodySnippet}`,
  )
}

/** The signed-in person's CSRF token, from the session bootstrap. */
const csrf = async () =>
  (await (await ownerRequest().get(`${UI_URL}/api/chat/v1/bootstrap`)).json())
    .csrfToken
let ownerRequest = () => {
  throw new Error('not signed in yet')
}

/** A tool of Theorem's, called through the person's session; a spilled answer is read whole. */
async function graphTool(csrfToken, name, args) {
  const call = async (tool, body) =>
    (
      await (
        await ownerRequest().post(
          `${UI_URL}/api/environment/v1/tools/${tool}/call`,
          {
            headers: {
              'content-type': 'application/json',
              'X-CSRF-Token': csrfToken,
              'Idempotency-Key': hex(8),
            },
            data: body,
          },
        )
      ).json()
    ).result
  let result = await call(name, args)
  if (result?.spilled) {
    let text = ''
    for (let offset = 0; offset !== null && offset !== undefined;) {
      const part = await call('tool_result_fetch', {
        fetch_handle: result.fetch_handle,
        offset,
      })
      text += part.content ?? part.text ?? part.body ?? ''
      offset = part.next_offset
    }
    result = JSON.parse(text)
  }
  if (result?.ok === false)
    throw new Error(
      `${name} ${args.action ?? ''} refused: ${JSON.stringify(result).slice(0, 400)}`,
    )
  return result?.result ?? result
}

/** A person's mutation of a Theorem route: its status and what it answered. */
async function jsonPost(csrfToken, path, data, key = hex(8)) {
  const answer = await ownerRequest().post(`${UI_URL}${path}`, {
    headers: {
      'content-type': 'application/json',
      'X-CSRF-Token': csrfToken,
      'Idempotency-Key': key,
    },
    data,
  })
  return {
    status: answer.status(),
    body: await answer.json().catch(() => ({})),
  }
}

/** The same mutation made by the person's own credential, straight to the engine. */
async function personPost(path, data, key = hex(8)) {
  const bearer = { authorization: `Bearer ${secrets.personToken}` }
  const boot = await (
    await fetch(`${API_URL}/api/chat/v1/bootstrap`, { headers: bearer })
  ).json()
  const answer = await fetch(`${API_URL}${path}`, {
    method: 'POST',
    headers: {
      ...bearer,
      'content-type': 'application/json',
      'x-csrf-token': boot.csrfToken,
      'idempotency-key': key,
    },
    body: JSON.stringify(data),
  })
  return {
    status: answer.status,
    body: await answer.json().catch(() => ({})),
  }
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
  // Nothing but this machine resolves; an attempt is recorded and counted.
  browser = await chromium.launch({
    executablePath: CHROME,
    args: [
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
    ],
  })
  // A request to a host past this machine: `blocked` when the browser could not resolve it
  // (a page's web font, say), `outside` only when an answer came back, which must never happen.
  const outside = new Set()
  const blocked = new Set()
  const past = (request) => {
    const { protocol, hostname } = new URL(request.url())
    return /^https?:$/.test(protocol) &&
      !['localhost', '127.0.0.1'].includes(hostname)
      ? hostname
      : null
  }
  const watch = (context) => {
    context.on('requestfailed', (request) => {
      const host = past(request)
      if (host) blocked.add(host)
    })
    context.on('requestfinished', (request) => {
      const host = past(request)
      if (host) outside.add(host)
    })
  }

  // Real OAuth sign-in as allowed owner account (claude-e2e)
  const ownerContext = await browser.newContext({
    viewport: { width: 1360, height: 860 },
    deviceScaleFactor: 2,
    colorScheme: 'dark',
  })
  watch(ownerContext)
  ownerRequest = () => ownerContext.request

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
        window.__LOAD_THEOREM_APP_HTML__(html, 'Spectral Helmholtz & BFGS Lab'),
      [sciHtml],
    )
    const sciFrame = await waitForAppFrame(appPage, () =>
      Boolean(window.__SCIENTIFIC_APP_STATE__),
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
    await sciFrame
      .getByRole('button', { name: /Compute in Scientific Python/ })
      .click()
    await sciFrame.waitForFunction(
      () =>
        window.__SCIENTIFIC_APP_STATE__?.settled === true ||
        Boolean(window.__SCIENTIFIC_APP_STATE__?.error),
      { timeout: 180_000 },
    )
    await appPage.waitForTimeout(800)
    const appState = await sciFrame.evaluate(
      () => window.__SCIENTIFIC_APP_STATE__,
    )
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
        screenshot:
          'docs/plans/evidence/live-computation-1.0/live-gates/lc-ac-10-story-python-analysis.png',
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
        screenshot:
          'docs/plans/evidence/live-computation-1.0/live-gates/lc-ac-10-procedural-python-app.png',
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
    console.log(
      '\n--- Running LC-AC-11: Paid Image Provider + Durable Reuse + Restart ---',
    )
    // 1. The web's own image route is retired: the path now belongs to the engine, whose own
    //    generate answers through a program run. Asked here with no approval, nothing is made.
    const csrfFirst = await csrf()
    const retiredGet = await ownerContext.request.get(
      `${UI_URL}/api/media/v1/generate`,
    )
    const retiredPost = await jsonPost(
      csrfFirst,
      '/api/media/v1/generate',
      {
        modelId: 'black-forest-labs/flux-3-1-image',
        prompt: 'A fictional retired route probe',
      },
    )
    check(
      'LC-AC-11',
      'the web has no image route of its own: /api/media/v1/generate is the engine\'s, and asked with no approval it makes nothing',
      retiredGet.status() === 405 &&
        retiredPost.status === 202 &&
        retiredPost.body.state === 'awaiting_approval' &&
        provider.requests === 0,
      `GET ${retiredGet.status()} POST ${retiredPost.status} ${JSON.stringify(retiredPost.body).slice(0, 300)} providerRequests=${provider.requests}`,
    )

    // 2. The graph path, as the media scripts drive it: save the program, get its quote,
    //    approve as the signed-in person, run it.
    const csrfToken = await csrf()
    const prompt = `A fictional cantilevered timber pavilion over a still alpine pool at dusk (${hex(3)})`
    const starter = (
      await graphTool(csrfToken, 'programmable_graph', { action: 'starters' })
    ).programs.find((program) => program.name === 'Image to mixed artifact')
    starter.name = `live-gates ${hex(3)}`
    starter.nodes.find((node) => node.id === 'generate').parameters.prompt =
      prompt
    const saved = await graphTool(csrfToken, 'programmable_graph_apply', {
      action: 'save',
      program: starter,
    })
    const loaded = await graphTool(csrfToken, 'programmable_graph', {
      action: 'load',
      node_id: saved.node_id,
    })
    const wiring = loaded.program.edges.some(
      (edge) =>
        edge.from_node === 'generate' &&
        edge.from_port === 'asset' &&
        edge.to_node === 'artifact' &&
        edge.to_port === 'media',
    )
    const filed = await graphTool(csrfToken, 'programmable_graph_apply', {
      action: 'request_approval',
      program: loaded.program,
    })
    const quote = (
      await graphTool(csrfToken, 'agency_proposals', { limit: 100 })
    ).proposals.find((row) => row.id === filed.proposal_id)?.effects?.[0]
    check(
      'LC-AC-11',
      'the saved graph is Generate Image.asset -> Compose Mixed.media, and its quote is for loopback, not billed, with nothing sent yet',
      wiring &&
        quote?.operation?.endsWith('image_generate') &&
        quote.billable === false &&
        quote.endpointHost.startsWith('127.0.0.1:') &&
        provider.requests === 0,
      `${quote?.endpointHost} billable=${quote?.billable} ceiling=${quote?.maxCostMicroUsd}`,
    )
    // The signed-in browser session is a head, and a head cannot approve; the person's own
    // credential does, and starts the run.
    const bySession = await jsonPost(
      csrfToken,
      '/api/environment/v1/program-approvals',
      { proposal_id: filed.proposal_id },
    )
    check(
      'LC-AC-11',
      'a head cannot approve: the browser session is refused person_required, and nothing ran',
      bySession.status === 403 &&
        bySession.body.code === 'person_required' &&
        provider.requests === 0,
      `status=${bySession.status} code=${bySession.body.code}`,
    )
    const approved = await personPost('/api/environment/v1/program-approvals', {
      proposal_id: filed.proposal_id,
    })
    const invocation = `lc-ac-11-${hex(4)}`
    const startBody = {
      program: loaded.program,
      node_id: saved.node_id,
      approval_receipt_id: approved.body.approval_receipt_id,
      agency_proposal_id: filed.proposal_id,
      options: { invocation_id: invocation },
    }
    const startKey = `lc-ac-11-start-${hex(4)}`
    const started = await personPost(
      '/api/environment/v1/program-runs',
      startBody,
      startKey,
    )
    let outputs
    for (let tries = 0; tries < 240; tries++) {
      const result = await graphTool(csrfToken, 'programmable_graph', {
        action: 'run_result',
        run_id: started.body.run_id,
      })
      if (result.status !== 'running') {
        outputs = result
        break
      }
      await new Promise((r) => setTimeout(r, 500))
    }
    const imageOutput = outputs?.outputs?.find((out) => out.name === 'image')
    const assetId = imageOutput?.value?.assetId
    check(
      'LC-AC-11',
      'approved as the person, the run finishes with one image request to the stand-in provider and no billed effect',
      approved.status === 200 &&
        started.status === 202 &&
        outputs?.status === 'finished' &&
        Boolean(assetId) &&
        provider.requests === 1 &&
        outputs.effects.every(
          (effect) =>
            effect.reservedMicroUsd === 0 &&
            (effect.actualCostMicroUsd ?? 0) === 0,
        ),
      `run=${started.body.run_id?.slice(0, 24)}… approval=${approved.status} start=${started.status} status=${outputs?.status} providerRequests=${provider.requests}${approved.status < 300 ? '' : ` ${JSON.stringify(approved.body).slice(0, 400)}`}${outputs?.status === 'finished' ? '' : ` ${JSON.stringify(outputs).slice(0, 700)}`}`,
    )

    // The bytes read back from the engine match the digest their id carries.
    const bytesRes = await ownerContext.request.get(
      `${UI_URL}/api/media/v1/assets/${encodeURIComponent(assetId)}`,
    )
    const nativeBytesBefore = Buffer.from(await bytesRes.body())
    const nativeShaBefore = sha256Hex(nativeBytesBefore)
    writeFileSync(
      join(EVIDENCE_DIR, 'lc-ac-11-generated-native.png'),
      nativeBytesBefore,
    )
    check(
      'LC-AC-11',
      'the image bytes read back from the engine match the SHA-256 digest in their asset id exactly',
      bytesRes.status() === 200 &&
        assetId === `asset:${nativeShaBefore}` &&
        nativeBytesBefore.length > 0,
      `bytes=${nativeBytesBefore.length} sha256=${nativeShaBefore}`,
    )

    // 3. The same start again is the same run; a spent approval does not buy another image.
    const again = await personPost(
      '/api/environment/v1/program-runs',
      startBody,
      `${startKey}-again`,
    )
    const second = await personPost(
      '/api/environment/v1/program-runs',
      {
        ...startBody,
        options: { invocation_id: `${invocation}-second` },
      },
      `${startKey}-second`,
    )
    const conflicting = await personPost(
      '/api/environment/v1/program-runs',
      {
        ...startBody,
        options: { invocation_id: `${invocation}-other` },
      },
      startKey,
    )
    const settle = async (runId) => {
      for (let tries = 0; tries < 60; tries++) {
        const result = await graphTool(csrfToken, 'programmable_graph', {
          action: 'run_result',
          run_id: runId,
        })
        if (result.status !== 'running') return result
        await new Promise((r) => setTimeout(r, 500))
      }
    }
    const secondRun = second.body.run_id ? await settle(second.body.run_id) : null
    const reusedRun = conflicting.body.run_id
      ? await settle(conflicting.body.run_id)
      : null
    check(
      'LC-AC-11',
      'the same invocation answers the same run; a second invocation, and a reused idempotency key with another start, each start a run the spent approval fails, and still one image request',
      again.status === 202 &&
        again.body.run_id === started.body.run_id &&
        second.status === 202 &&
        second.body.run_id !== started.body.run_id &&
        secondRun?.status === 'failed' &&
        /already consumed/.test(secondRun.settlement?.message ?? '') &&
        conflicting.status === 202 &&
        conflicting.body.run_id !== started.body.run_id &&
        reusedRun?.status === 'failed' &&
        /already consumed/.test(reusedRun.settlement?.message ?? '') &&
        provider.requests === 1,
      `again=${again.status}(same run=${again.body.run_id === started.body.run_id}) second=${second.status}:${secondRun?.status} reusedKey=${conflicting.status}:${reusedRun?.status} providerRequests=${provider.requests}`,
    )

    // 5. Cross-surface reuse WITHOUT regeneration: Surface A (Studio App) + Surface B (Inspector App) + Surface C (API Resolve)
    const mediaPage = await ownerContext.newPage()
    let mediaGenCallsFromUi = 0
    mediaPage.on('request', (req) => {
      if (
        req.method() === 'POST' &&
        /\/(program-runs|media\/v1\/(generate|edit))/.test(req.url())
      ) {
        mediaGenCallsFromUi += 1
      }
    })
    await mediaPage.goto(`${UI_URL}/story/live-app-host`, {
      waitUntil: 'networkidle',
      timeout: 120_000,
    })
    // The graph's output, captured into the apps artifact store as a ResultRef (the same
    // sha256 as the engine's bytes), so the surfaces below reuse it without another request.
    const captured = await mediaPage.evaluate(
      async ({ base64, csrf, assetId, runId, invocation }) => {
        const { resultRef } =
          await import('/src/lib/blocks/artifact-runtime/index.ts')
        const post = async (path, body, key) => {
          const answer = await fetch(`/api/apps/v1/artifacts/${path}`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'X-CSRF-Token': csrf,
              'Idempotency-Key': key,
            },
            body: JSON.stringify(body),
          })
          return { status: answer.status, body: await answer.json() }
        }
        const blob = await post('blobs', { base64 }, `${invocation}:image`)
        const ref = await resultRef({
          content: blob.body.digest,
          bytes: blob.body.bytes,
          mediaType: 'image/png',
          provenance: {
            kind: 'captured',
            capturedAt: new Date().toISOString(),
            from: {
              system: 'theorem-graph',
              version: 'image_generate',
              locator: assetId,
            },
            producer: { graphRun: runId, invocation },
            unknowns: ['producer-build', 'provider-weights'],
          },
        })
        const stored = await post('results', ref, `${invocation}:result`)
        return { blob, stored }
      },
      {
        base64: nativeBytesBefore.toString('base64'),
        csrf: csrfToken,
        assetId,
        runId: started.body.run_id,
        invocation,
      },
    )
    lc11ResultRef = captured.stored.body
    lc11ContentDigest = lc11ResultRef.content
    const blobBeforeRes = await ownerContext.request.get(
      `${UI_URL}/api/apps/v1/artifacts/blobs?digest=${encodeURIComponent(lc11ContentDigest)}`,
    )
    const blobBeforeJson = await blobBeforeRes.json()
    check(
      'LC-AC-11',
      'the output is captured as an immutable ResultRef whose content digest is the engine bytes, and reads back byte for byte',
      captured.stored.status === 200 &&
        lc11ContentDigest === nativeShaBefore &&
        Buffer.compare(
          Buffer.from(blobBeforeJson.base64, 'base64'),
          nativeBytesBefore,
        ) === 0,
      `resultId=${lc11ResultRef.id?.slice(0, 22)}… content=${lc11ContentDigest.slice(0, 22)}…`,
    )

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
        window.__LOAD_THEOREM_APP_HTML__(
          htmlA,
          'Durable Plate Studio (Surface A)',
        )
        window.__LOAD_SECOND_THEOREM_APP_HTML__(
          htmlB,
          'Durable Provenance Inspector (Surface B)',
        )
      },
      [studioHtml, inspectorHtml],
    )
    const studioFrame = await waitForAppFrame(mediaPage, () =>
      Boolean(window.__PLATE_STUDIO_STATE__),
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
    const inspectorFrame = await waitForAppFrame(mediaPage, () =>
      Boolean(window.__PLATE_INSPECTOR_STATE__),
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
        mediaGenCallsFromUi === 0 &&
        provider.requests === 1,
      `studioSha=${studioState.localSha256?.slice(0, 18)}… inspectorSha=${inspectorState.localSha256?.slice(0, 18)}… resolve=${resolveJson.status} uiGenCalls=${mediaGenCallsFromUi}`,
    )

    // 6. Hard server restart durability proof (SIGTERM -> confirmed down -> restart -> reopen -> byte-for-byte SHA-256 match)
    console.log(
      'Killing rustyred-thg-server-1.1 (SIGTERM) to verify durable restart...',
    )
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
    const postRestartFrame = await waitForAppFrame(mediaPage, () =>
      Boolean(window.__PLATE_INSPECTOR_STATE__),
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
    const exactBytesEqual =
      Buffer.compare(nativeBytesBefore, nativeBytesAfter) === 0

    check(
      'LC-AC-11',
      'hard server kill + restart preserves exact byte-for-byte image equality with zero further image requests',
      confirmedDown &&
        exactBytesEqual &&
        postRestartState.loaded === true &&
        postRestartState.localSha256 === nativeShaBefore &&
        postRestartState.bytesLength === nativeBytesBefore.length &&
        provider.requests === 1,
      `serverStopped=${confirmedDown} byteEqual=${exactBytesEqual} postSha=${postRestartState.localSha256?.slice(0, 22)}… providerRequests=${provider.requests}`,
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
      mediaType: 'image/jpeg',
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
      idempResultRes.status() === 200 && tamperedRes.status() === 400,
      `identical=${idempResultRes.status()} tampered=${tamperedRes.status()}`,
    )

    await mediaPage.close()

    report.lcAc11 = {
      route:
        'graph path: save, quote, approve as the person, run, read back -> /api/apps/v1/artifacts/{blobs,results,resolve}',
      authMode: 'real OAuth PKCE browser session (claude-e2e)',
      standInProvider: true,
      graphRun: started.body.run_id,
      quote,
      assetId,
      resultRef: lc11ResultRef,
      imageRequests: provider.requests,
      sameInvocationSameRun: again.body.run_id === started.body.run_id,
      spentApprovalRun: secondRun?.status,
      reusedKeyRun: reusedRun?.status,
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
        postRestartImageRequests: provider.requests,
      },
      artifacts: {
        nativeGeneratedImage: join(
          EVIDENCE_DIR,
          'lc-ac-11-generated-native.png',
        ),
        surfaceAStudioScreenshot: join(
          EVIDENCE_DIR,
          'lc-ac-11-surface-a-studio.png',
        ),
        surfaceBInspectorScreenshot: join(
          EVIDENCE_DIR,
          'lc-ac-11-surface-b-inspector.png',
        ),
      },
    }
  }

  // =========================================================================
  // PHASE 14: LC-AC-14 — Real Multi-Principal Server Authority & Separation
  // =========================================================================
  if (PHASES.has('14')) {
    console.log(
      '\n--- Running LC-AC-14: Real Multi-Principal Server Authority ---',
    )
    const matrix = []
    const recordAuth = (
      caseName,
      principal,
      endpoint,
      expected,
      actualStatus,
      ok,
      note = '',
    ) => {
      matrix.push({
        caseName,
        principal,
        endpoint,
        expected,
        actualStatus,
        ok,
        note,
      })
      check(
        'LC-AC-14',
        `${caseName} (${principal})`,
        ok,
        `${endpoint} -> HTTP ${actualStatus}${note ? ` (${note})` : ''}`,
      )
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
    const unauthMediaGen = await fetch(
      `${UI_URL}/api/environment/v1/program-runs`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'X-CSRF-Token': 'forged',
          'Idempotency-Key': 'anon-key',
        },
        body: JSON.stringify({ program: {} }),
      },
    )
    recordAuth(
      'unauthenticated graph run (the only image path) refused at UI server gate',
      'anonymous',
      'POST /api/environment/v1/program-runs',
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

    // 4b. The graph run route refuses invalid CSRF before anything can reach a provider
    const badCsrfMedia = await ownerContext.request.post(
      `${UI_URL}/api/environment/v1/program-runs`,
      {
        headers: {
          'content-type': 'application/json',
          'X-CSRF-Token': 'forged-invalid-csrf',
          'Idempotency-Key': `bad-csrf-media-${Date.now()}`,
        },
        data: { program: {} },
      },
    )
    recordAuth(
      'graph run preflight refuses forged CSRF before any provider request',
      'claude-e2e OAuth session (invalid CSRF)',
      'POST /api/environment/v1/program-runs (bad CSRF)',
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
    watch(strangerContext)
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

  // Nothing left this machine: not the browser, not the engine, and no effect was billable.
  const billable = (report.lcAc11?.quote?.billable ?? false) === true
  check(
    'ISOLATION',
    'nothing left this machine: the browser asked no outside host and no effect was billable',
    outside.size === 0 && !billable,
    `browserOutside=${[...outside].join(',')} billable=${billable} (for information: browser requests blocked=${[...blocked].join(',') || 'none'}, engine attempts turned away=${turnedAway.size})`,
  )
  await ownerContext.close()
} finally {
  if (browser) await browser.close().catch(() => {})
  await stopAll()
  await standIns?.stop()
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
      if (c.gate === 'AUTH' || c.gate === 'ISOLATION') return false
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
      failedChecks
        .map((f) => `  - [${f.gate}] ${f.name}: ${f.detail}`)
        .join('\n'),
  )
  process.exit(1)
}
