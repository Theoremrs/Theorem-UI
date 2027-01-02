// The scientific-Python artifact, end to end and on a real interpreter: this
// worktree's page submits an analysis through Theorem's own compute route
// (`/api/compute/v1/calls` over `app-compute.ts`), a real `rustyred-thg-server`
// runs it in Theorem's pinned scientific environment (`theorem-compute`'s
// `env::standard`: ~/.theorem/python/envs/scientific), NumPy prints the
// eigenvalues, SciPy minimises the bowl, Matplotlib draws the figure, and the
// page draws that figure as the whole stage with the numbers beside it.
//
//   node scripts/e2e/immersive-python.mjs
//
// E2E_SERVER_BIN names the server binary; without it the registry build at
// ~/.theorem/e2e/bin and then a pooled cargo slot's debug build are tried. The
// script starts the server and this worktree's own dev server, and stops both.
//
// The backend is reached with a deployment token (`RUSTY_RED_API_TOKENS`), not a
// sign-in: the page's proxy carries it, which is what the UI does for a
// deployment that has no OAuth client. The compute route is the real one either
// way — the same calls a signed-in person's page makes.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { startUi } from './serve.mjs'

const UI_PORT = Number(process.env.E2E_UI_PORT ?? 3473)
const API_PORT = Number(process.env.E2E_API_PORT ?? 3474)
const CHROME =
  process.env.CHROME ??
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const SHOTS = join(process.cwd(), 'docs/plans/evidence/immersive-1.0')
// The backend's own data directory: a throwaway one, outside the worktree.
const DATA = mkdtempSync(join(tmpdir(), 'theorem-python-e2e-'))
const TOKEN = 'e2e-python-deployment-token'
const TENANT = 'e2e-python'
mkdirSync(SHOTS, { recursive: true })
mkdirSync(DATA, { recursive: true })

const checks = []
const check = (name, ok, detail) => {
  checks.push({ name, ok, detail })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`)
}

/** The server binary to run: this checkout's, the registry build, or a slot's. */
function serverBinary() {
  const candidates = [
    process.env.E2E_SERVER_BIN,
    join(homedir(), '.theorem/e2e/bin/rustyred-thg-server'),
    '/Volumes/SSD Samsung/theorem-slots/slot-1/debug/rustyred-thg-server',
  ].filter(Boolean)
  const found = candidates.find((path) => existsSync(path))
  if (!found) {
    console.error(
      'No rustyred-thg-server binary: set E2E_SERVER_BIN to a build that carries /api/compute/v1.',
    )
    process.exit(1)
  }
  return found
}

/** Starts the real backend on `API_PORT`, and answers how to stop it. */
function startServer() {
  const child = spawn(serverBinary(), [], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      RUSTY_RED_PORT: String(API_PORT),
      RUSTY_RED_DATA_DIR: join(DATA, 'store'),
      RUSTY_RED_REQUIRE_AUTH: 'true',
      RUSTY_RED_API_TOKENS: `${TOKEN}@${TENANT}=tenant:read tenant:write`,
      RUSTY_RED_ALLOWED_ORIGINS: `http://localhost:${UI_PORT}`,
      RUSTY_RED_MCP_DEFAULT_TENANT: TENANT,
      RUSTY_RED_WATCHDOG: 'off',
      // A deployment without a web-search provider answers searches from a
      // manifest; nothing in this scenario searches.
      RUSTYWEB_SEARCH_PROVIDERS: 'offline',
      RUSTYWEB_OFFLINE_SEARCH_MANIFEST: join(DATA, 'search.jsonl'),
      THEOREM_HOME: join(homedir(), '.theorem'),
    },
  })
  let log = ''
  child.stdout.on('data', (chunk) => {
    log += String(chunk)
  })
  child.stderr.on('data', (chunk) => {
    log += String(chunk)
  })
  return { child, stop: () => child.kill('SIGTERM'), log: () => log }
}

const server = startServer()
const API = `http://127.0.0.1:${API_PORT}`
for (let attempt = 0; ; attempt++) {
  try {
    const answer = await fetch(`${API}/health`, {
      signal: AbortSignal.timeout(2000),
    })
    if (answer.ok) break
  } catch {
    // Not up yet.
  }
  if (attempt === 120) {
    server.stop()
    console.error(`the backend did not answer:\n${server.log().slice(-4000)}`)
    process.exit(1)
  }
  await new Promise((resolve) => setTimeout(resolve, 500))
}

// --- what the compute interface itself says the environment is --------------

const discovery = await fetch(`${API}/api/compute/v1`, {
  headers: { authorization: `Bearer ${TOKEN}` },
})
if (!discovery.ok) {
  server.stop()
  console.error(
    `The backend answered ${discovery.status} for /api/compute/v1: it carries no compute route. Set E2E_SERVER_BIN to a build that does.`,
  )
  process.exit(1)
}
const catalog = await discovery.json()
const environment = catalog.standard_environment ?? {}
check(
  'the compute interface names a pinned scientific environment',
  environment.id === 'scientific' && Boolean(environment.lock_digest),
  `${environment.id} · python ${environment.python_version} · ${environment.lock_digest}`,
)
// The libraries this analysis imports, as the interface's own package list
// reports them — read through the interface, not probed with a shell.
const packages = environment.packages ?? {}
const wanted = ['numpy', 'scipy', 'matplotlib']
check(
  'the pinned environment carries NumPy, SciPy and Matplotlib',
  wanted.every((name) => Boolean(packages[name])),
  wanted.map((name) => `${name} ${packages[name] ?? 'missing'}`).join(' · '),
)
check(
  'the interpreter is the uv-managed one under the Theorem Python home',
  String(environment.python ?? '').startsWith(
    String(catalog.python_home ?? '~/.theorem/python'),
  ),
  `${environment.python} (home ${catalog.python_home})`,
)

// --- the page, this worktree's own dev server, over the real backend --------

const ui = await startUi(UI_PORT, {
  THEOREM_API_URL: API,
  // A throwaway deployment token: Theorem counts it as an agent, not a person.
  THEOREM_API_TOKEN: TOKEN,
})
const browser = await chromium.launch({ executablePath: CHROME })
const page = await browser.newPage({
  viewport: { width: 1280, height: 900 },
  deviceScaleFactor: 2,
})
const problems = []
page.on('pageerror', (error) => problems.push(String(error)))

/** Every compute call the page made, as the route answered it. */
const computeCalls = []
let jobId
page.on('response', async (response) => {
  const url = response.url()
  if (!url.includes('/api/compute/v1/calls')) return
  let action
  try {
    action = (await response.request().postDataJSON())?.action
  } catch {
    action = undefined
  }
  if (action === 'submit' && response.ok()) {
    try {
      jobId = (await response.json())?.id ?? jobId
    } catch {
      // The body is only read for the job's id; the checks read the page.
    }
  }
  computeCalls.push({ status: response.status(), action })
})

await page.goto(`${ui.url}/story/python-analysis`, {
  waitUntil: 'networkidle',
  timeout: 120_000,
})
await page.waitForSelector('[data-python-stage]', { timeout: 60_000 })
await page.waitForTimeout(500)

check(
  'the stage starts with no result, and says how to get one',
  (await page.getAttribute('[data-python-stage]', 'data-python-shown')) ===
    'false',
)

// One press is one analysis: a boundary, not a frame.
// A press on the artifact's own control: one analysis, at a boundary.
await page.getByRole('button', { name: /Run analysis|Analyse again/ }).click()
await page.waitForSelector('[data-python-figure]', { timeout: 300_000 })
await page.waitForTimeout(1200)

const shown = await page.getAttribute(
  '[data-python-stage]',
  'data-python-shown',
)
check(
  'the artifact shows a settled result',
  shown === 'true',
  shown ?? 'no attribute',
)

const figure = await page.evaluate(() => {
  const image = document.querySelector('[data-python-figure]')
  const stage = document.querySelector('[data-python-stage]')
  if (!image || !stage) return null
  const box = image.getBoundingClientRect()
  const room = stage.getBoundingClientRect()
  return {
    source: image.getAttribute('src')?.slice(0, 5),
    natural: { width: image.naturalWidth, height: image.naturalHeight },
    drawn: { width: Math.round(box.width), height: Math.round(box.height) },
    stage: { width: Math.round(room.width), height: Math.round(room.height) },
  }
})
check(
  'the figure is the Python job output, decoded as an image',
  Boolean(
    figure &&
    figure.source === 'blob:' &&
    figure.natural.width > 400 &&
    figure.natural.height > 300,
  ),
  JSON.stringify(figure),
)
check(
  'the figure occupies the stage full-bleed',
  Boolean(
    figure &&
    figure.stage.width > 600 &&
    figure.drawn.width >= figure.stage.width - 2 &&
    figure.drawn.height >= figure.stage.height - 2,
  ),
  `${figure?.drawn.width}×${figure?.drawn.height} in ${figure?.stage.width}×${figure?.stage.height}`,
)

/** The numbers the stage printed, by quantity. */
const numbers = () =>
  page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll('[data-python-computed]')].map((node) => [
        node.getAttribute('data-python-computed'),
        node.textContent?.trim(),
      ]),
    ),
  )

const printed = await numbers()
const pair = (text) =>
  String(text ?? '')
    .split(',')
    .map((one) => Number(one))
const near = (value, expected, places = 5) =>
  Number.isFinite(value) && Math.abs(value - expected) < 10 ** -places

check(
  'NumPy and SciPy answer the declared eigenvalues (1/8 and 1)',
  near(pair(printed['numpy eigenvalues'])[0], 0.125) &&
    near(pair(printed['numpy eigenvalues'])[1], 1) &&
    near(pair(printed['scipy eigenvalues'])[0], 0.125) &&
    near(pair(printed['scipy eigenvalues'])[1], 1),
  `${printed['numpy eigenvalues']} · ${printed['scipy eigenvalues']}`,
)
check(
  'the multipliers are the declared ones (0.65/0.95625 and −0.6/0.8)',
  near(pair(printed['multipliers at η 0.35'])[0], 0.65) &&
    near(pair(printed['multipliers at η 0.35'])[1], 0.95625) &&
    near(pair(printed['multipliers at η 1.6'])[0], -0.6) &&
    near(pair(printed['multipliers at η 1.6'])[1], 0.8),
  `${printed['multipliers at η 0.35']} · ${printed['multipliers at η 1.6']}`,
)
check(
  'the steep-error ratio keeps the smallest multiplier, and SciPy lands on the minimum',
  near(pair(printed['steep-error ratio'])[0], 0.65) &&
    near(pair(printed['minimum'])[0], 0, 5) &&
    near(pair(printed['minimum'])[1], 0, 5),
  `${printed['steep-error ratio']} · ${printed['minimum']}`,
)
const agreed = await page.evaluate(
  () =>
    [...document.querySelectorAll('[data-python-result] .flex')].filter((row) =>
      row.textContent?.includes('✓'),
    ).length,
)
check(
  'every number agrees with the value declared for it on the stage',
  agreed === Object.keys(printed).length,
  `${agreed}/${Object.keys(printed).length} rows marked ✓`,
)

const binding = await page.textContent('[data-python-binding]')
const environmentLine = await page.textContent('[data-python-environment]')
check(
  'the result names the object, its revision, its run and its inputs',
  /descent\/point @ revision \d+ · run\/gradient-descent · inputs [0-9a-f]{12}/.test(
    binding ?? '',
  ),
  binding ?? '',
)
check(
  'the result names the environment and the lock it was produced under',
  /scientific/.test(environmentLine ?? '') &&
    /lock [0-9a-f]{12}/.test(environmentLine ?? ''),
  environmentLine ?? '',
)

check(
  'the page submitted, polled and read the job on the real compute route',
  computeCalls.some((one) => one.action === 'submit' && one.status === 200) &&
    computeCalls.some((one) => one.action === 'result' && one.status === 200),
  computeCalls.map((one) => `${one.action}:${one.status}`).join(' '),
)
if (!environment.lock_digest) process.exitCode = 1
if (environment.lock_digest)
  check(
    'the lock the page shows is the interface discovery reported',
    String(environmentLine).includes(
      String(environment.lock_digest).slice(7, 19),
    ),
    String(environment.lock_digest),
  )

const link = await page.getAttribute('[data-python-link]', 'href')
check(
  'the stage offers the result as a link another page can open',
  Boolean(link?.includes('receipt=')),
  (link ?? '').slice(0, 48),
)

await page.screenshot({ path: join(SHOTS, 'python-artifact.png') })

// --- a page that did not make the result opens it, and runs nothing ---------

const reopened = await browser.newPage({
  viewport: { width: 1280, height: 900 },
  deviceScaleFactor: 2,
})
const reopenedProblems = []
const reopenedCalls = []
reopened.on('pageerror', (error) => reopenedProblems.push(String(error)))
reopened.on('request', (request) => {
  const url = request.url()
  if (!url.includes('/api/compute/v1/calls')) return
  let action
  try {
    action = JSON.parse(request.postData() ?? '{}')?.action
  } catch {
    action = undefined
  }
  reopenedCalls.push({ method: request.method(), action })
})
await reopened.goto(`${ui.url}/story/python-analysis${link ?? ''}`, {
  waitUntil: 'networkidle',
  timeout: 120_000,
})
await reopened.waitForSelector('[data-python-figure]', { timeout: 120_000 })
await reopened.waitForTimeout(800)
const reopenedNumbers = await reopened.evaluate(() =>
  Object.fromEntries(
    [...document.querySelectorAll('[data-python-computed]')].map((node) => [
      node.getAttribute('data-python-computed'),
      node.textContent?.trim(),
    ]),
  ),
)
check(
  'a page that did not run it draws the same figure and numbers from the job',
  (await reopened.getAttribute('[data-python-stage]', 'data-python-shown')) ===
    'true' &&
    near(pair(reopenedNumbers['numpy eigenvalues'])[0], 0.125) &&
    near(pair(reopenedNumbers['multipliers at η 1.6'])[1], 0.8),
  JSON.stringify(reopenedNumbers['numpy eigenvalues']),
)
check(
  'opening it submitted nothing: the job was read by id, its figure by reference',
  !reopenedCalls.some((one) => one.action === 'submit') &&
    reopenedCalls.every((one) =>
      ['receipt', 'result'].includes(one.action ?? ''),
    ),
  reopenedCalls.map((one) => `${one.action}`).join(' ') || 'no calls',
)
check(
  'the reopened page reached no uncaught error',
  reopenedProblems.length === 0,
  reopenedProblems.join(' | '),
)
await reopened.screenshot({
  path: join(SHOTS, 'python-artifact-reopened.png'),
})
await reopened.close()

// --- a result about a model that moved on is kept, and not drawn -----------

await page.getByRole('button', { name: 'Step the model' }).click()
await page.waitForTimeout(1500)
const afterStep = await page.getAttribute(
  '[data-python-stage]',
  'data-python-shown',
)
const why = await page.textContent('[data-python-why]')
check(
  'stepping the model withholds the result instead of drawing numbers about what it was',
  afterStep === 'false' &&
    /was computed about descent\/point at revision \d+/.test(why ?? ''),
  why ?? '',
)
check(
  'the withheld result keeps its own record on the stage',
  /descent\/point @ revision \d+/.test(
    (await page.textContent('[data-python-binding]')) ?? '',
  ),
)
await page.screenshot({
  path: join(SHOTS, 'python-artifact-bound-elsewhere.png'),
})

check(
  'no uncaught error reached the page',
  problems.length === 0,
  problems.join(' | '),
)

// The receipt of this run, written beside its pictures: what the interface said
// the environment was, what the job answered, and what the page drew.
writeFileSync(
  join(SHOTS, 'python-artifact.json'),
  `${JSON.stringify(
    {
      ranAt: new Date().toISOString(),
      server: process.env.E2E_SERVER_BIN ?? 'default build',
      route: '/api/compute/v1/calls',
      auth: 'deployment token (RUSTY_RED_API_TOKENS), no sign-in',
      environment: {
        id: environment.id,
        python: environment.python,
        lock: environment.lock_digest,
        packages: Object.fromEntries(
          wanted.map((name) => [name, packages[name] ?? null]),
        ),
      },
      job: jobId ?? null,
      computeCalls,
      numbers: printed,
      figure: {
        bytes: figure?.drawn,
        natural: figure?.natural,
        stage: figure?.stage,
        source: 'the job output, by reference',
      },
      binding: { printed: binding, environmentLine },
      afterStep: { shown: afterStep, why },
      screenshots: [
        'docs/plans/evidence/immersive-1.0/python-artifact.png',
        'docs/plans/evidence/immersive-1.0/python-artifact-bound-elsewhere.png',
      ],
      checks: checks.map(({ name, ok, detail }) => ({ name, ok, detail })),
    },
    null,
    2,
  )}\n`,
)

await browser.close()
ui.stop()
server.stop()

const failed = checks.filter((one) => !one.ok)
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`)
if (failed.length > 0) process.exit(1)
