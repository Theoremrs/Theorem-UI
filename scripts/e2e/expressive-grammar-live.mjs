// SOURCING: node:child_process, node:crypto and playwright-core (already a
// devDependency), after scripts/e2e/expressive-grammar.mjs (the store, the UI
// and the browser) and the PlayCanvas pipeline's live exploration (the
// Keychain credential handed only to the server child's environment).
//
// EPG 1.0 mounted acceptance, authored by the Theorem agent itself.
//
//   THEOREM_RUN_EPG_LIVE=1 [EPG_SERVER_BIN=<rustyred-thg-server>] \
//     [EPG_LIVE_MODEL=openrouter/<vendor>/<model>] \
//     node scripts/e2e/expressive-grammar-live.mjs
//
// The scripted run (expressive-grammar.mjs) proves the product path with a
// repeatable model double and Apps written ahead of time. This run proves the
// other half: a real model, reached through the configured provider, builds
// the Atlas of motion and the living Instrument from a person's plain asks.
// The asks name no module, no operation and carry no source; nothing here
// writes an App, patches one or calls an App's controls on the agent's behalf.
// The run only watches: run events, the stored App documents, the mounted
// frames and screenshots, and it does what a person does (expand, press a
// composer control, double-click the picture, reload).
//
// The credential is read from the macOS Keychain (service `theorem-cli`) and
// handed to the server child's environment only. It is never printed, logged,
// written or returned.
//
// Writes report.json and screenshots to EPG_EVIDENCE_DIR (default
// ~/epg-evidence/live-<time>). Exits non-zero when any check fails.
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'

if (process.env.THEOREM_RUN_EPG_LIVE !== '1') {
  console.log('NOT RUN: set THEOREM_RUN_EPG_LIVE=1 to run the live-agent EPG acceptance.')
  process.exit(0)
}

const FRONTEND_ROOT = resolve(import.meta.dirname, '../..')
const SERVER_BIN =
  process.env.EPG_SERVER_BIN ?? join(process.env.HOME ?? tmpdir(), 'epg-evidence', 'bin', 'rustyred-thg-server')
const CHROME = process.env.EPG_CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const EVIDENCE =
  process.env.EPG_EVIDENCE_DIR ??
  join(process.env.HOME ?? tmpdir(), 'epg-evidence', `live-${new Date().toISOString().replace(/[:.]/g, '-')}`)
const TENANT = 'epg-live'
const OWNER_TOKEN = `epg-live-owner-${randomBytes(8).toString('hex')}`
const KEYCHAIN_ACCOUNT = process.env.EPG_LIVE_KEYCHAIN_ACCOUNT ?? 'openrouter'
const MODEL = process.env.EPG_LIVE_MODEL ?? 'openrouter/anthropic/claude-sonnet-5.5'
const TURN_MS = Number(process.env.EPG_LIVE_TURN_MS ?? 900_000)

/**
 * The person's asks. Plain words only: no module, no operation, no code. The
 * negative control below refuses to run if one ever names any of them.
 */
const ASK = {
  atlas:
    'Make me an atlas of motion. Simulate a few hundred wanderers drifting toward a couple of attractors, ' +
    'gather where they spend their time into a density map, and show it as a raised relief with contour lines ' +
    'and hatching. Say plainly that the trajectories are simulated, not measured. I want to be able to point ' +
    'at part of the picture and see how that part was computed.',
  instrument:
    'Now build me a living instrument: a Gray-Scott reaction-diffusion field running on one clock that I can ' +
    'pause, step and scrub. Show it two ways at once, as a shaded surface and as ASCII text, both reading the ' +
    'same clock, so the two views never disagree about the time.',
  reuse:
    'Take the contour lines and the relief from the atlas and use them inside the instrument while it keeps ' +
    'running, without restarting it, and keep that after I reload the page.',
  explain: 'What computes the part of the picture I just selected?',
}
const FORBIDDEN = /@theorem|write_app|patch_app|read_app|app\.control|app__control|ProceduralWorld|<script|import\s|```/i

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const report = {
  schema: 'theorem.epg-live-report/1',
  startedAt: new Date().toISOString(),
  oracleClass: 'mounted-product-e2e-live-provider',
  authorship: 'theorem-agent',
  credentialSource: `macos-keychain:theorem-cli:${KEYCHAIN_ACCOUNT}`,
  requestedModel: MODEL,
  server: { bin: SERVER_BIN, revision: process.env.EPG_SERVER_REVISION ?? null },
  asks: ASK,
  checks: [],
  turns: {},
  apps: {},
  user: {},
  screenshots: [],
}
const failed = []
function check(id, passed, detail = {}) {
  report.checks.push({ id, passed: Boolean(passed), ...detail })
  console.log(`${passed ? 'PASS' : 'FAIL'} ${id}${Object.keys(detail).length ? `  ${JSON.stringify(detail).slice(0, 300)}` : ''}`)
  if (!passed) failed.push(id)
}

// ---------------------------------------------------------------------------
// The store, with the live provider, and the UI
// ---------------------------------------------------------------------------
const freePort = () =>
  new Promise((done, fail) => {
    const s = net.createServer()
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address()
      s.close(() => done(port))
    })
    s.on('error', fail)
  })

/** The provider credential, for the server child's environment and nowhere else. */
function keychainCredential(account) {
  execFileSync('security', ['find-generic-password', '-s', 'theorem-cli', '-a', account], {
    stdio: ['ignore', 'ignore', 'ignore'],
  })
  const value = execFileSync('security', ['find-generic-password', '-s', 'theorem-cli', '-a', account, '-w'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim()
  if (!value) throw new Error(`Keychain entry theorem-cli/${account} is empty`)
  return value
}

const credentialVariable = (account) =>
  ({ openrouter: 'OPENROUTER_API_KEY', openai: 'OPENAI_API_KEY', anthropic: 'ANTHROPIC_API_KEY' })[account] ??
  `${account.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_API_KEY`

async function spawnUntilReady(name, command, args, opts, url, ms) {
  const child = spawn(command, args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'] })
  let logs = ''
  const keep = (c) => {
    logs = (logs + c.toString('utf8')).slice(-24_000)
  }
  child.stdout.on('data', keep)
  child.stderr.on('data', keep)
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`${name} exited (${child.exitCode}): ${logs}`)
    const r = await fetch(url).catch(() => undefined)
    if (r && r.status < 500) {
      return {
        child,
        logs: () => logs,
        async stop() {
          if (child.exitCode !== null) return
          const exited = new Promise((r) => child.once('exit', r))
          child.kill('SIGTERM')
          setTimeout(() => child.exitCode === null && child.kill('SIGKILL'), 3000)
          await exited
        },
      }
    }
    await sleep(250)
  }
  child.kill('SIGKILL')
  throw new Error(`${name} did not become ready at ${url}: ${logs}`)
}

async function spawnBackend(dataDir) {
  const port = await freePort()
  const manifest = join(dataDir, 'offline-search.jsonl')
  await writeFile(manifest, '')
  const variable = credentialVariable(KEYCHAIN_ACCOUNT)
  const env = {
    ...process.env,
    RUSTY_RED_PORT: String(port),
    RUSTY_RED_DATA_DIR: join(dataDir, 'store'),
    RUSTY_RED_STORAGE_MODE: 'embedded',
    RUSTY_RED_DURABILITY: 'aof_always',
    RUSTY_RED_REQUIRE_AUTH: 'true',
    RUSTY_RED_API_TOKENS: `${OWNER_TOKEN}=tenant:${TENANT}|tenant:read|tenant:write|graph:write|models:invoke`,
    RUSTY_RED_MCP_DEFAULT_TENANT: TENANT,
    RUSTY_RED_PREWARM_TENANTS: TENANT,
    RUSTY_RED_TENANT_ADMISSION: 'allowlist',
    RUSTY_RED_TENANT_ALLOWLIST: TENANT,
    RUSTY_RED_SESSION_SIGNING_KEY_HEX: randomBytes(32).toString('hex'),
    THEOREM_PUBLICATION_SIGNING_KEY_HEX: randomBytes(32).toString('hex'),
    RUSTYWEB_SEARCH_PROVIDERS: 'offline',
    RUSTYWEB_OFFLINE_SEARCH_MANIFEST: manifest,
    THEOREMWEB_CHAT_MODEL: MODEL,
    THEOREM_TURN_WALL_DEADLINE_SECS: String(Math.round(TURN_MS / 1000)),
    [variable]: keychainCredential(KEYCHAIN_ACCOUNT),
    RUST_LOG: 'warn',
  }
  delete env.THEOREM_DISABLE_KEYCHAIN
  delete env.THEOREM_MODELS_JSON
  const baseUrl = `http://127.0.0.1:${port}`
  try {
    const backend = await spawnUntilReady('rustyred-thg-server', SERVER_BIN, [], { env }, `${baseUrl}/ready`, 90_000)
    return { ...backend, baseUrl }
  } finally {
    delete env[variable]
  }
}

async function spawnFrontend(backendUrl) {
  const port = await freePort()
  const env = { ...process.env, THEOREM_API_URL: backendUrl, THEOREM_API_TOKEN: OWNER_TOKEN }
  delete env.THEOREM_OAUTH_CLIENT_ID
  delete env.THEOREM_OAUTH_ISSUER
  const baseUrl = `http://127.0.0.1:${port}`
  const ui = await spawnUntilReady(
    'vite',
    'bunx',
    ['vite', 'dev', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    { cwd: FRONTEND_ROOT, env },
    `${baseUrl}/`,
    120_000,
  )
  return { ...ui, baseUrl }
}

async function api(baseUrl, path) {
  const r = await fetch(`${baseUrl}${path}`, { headers: { authorization: `Bearer ${OWNER_TOKEN}` } })
  const raw = await r.text()
  try {
    return { status: r.status, body: JSON.parse(raw) }
  } catch {
    return { status: r.status, body: { raw: raw.slice(0, 400) } }
  }
}

// ---------------------------------------------------------------------------
// What the agent did, read from the run
// ---------------------------------------------------------------------------
/** Every object nested anywhere in `value`. */
function* objects(value) {
  if (!value || typeof value !== 'object') return
  yield value
  for (const child of Array.isArray(value) ? value : Object.values(value)) yield* objects(child)
}

/**
 * A run's durable events. The route is a server-sent-event tail: on a
 * finished run it sends every event and closes, so the body is read whole and
 * each `data:` frame parsed. A run that has not finished is cut off after
 * `EVENTS_MS` with what arrived.
 */
const EVENTS_MS = 20_000
async function runEvents(baseUrl, runId) {
  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(), EVENTS_MS)
  let raw = ''
  try {
    const r = await fetch(`${baseUrl}/api/chat/v1/runs/${encodeURIComponent(runId)}/events`, {
      headers: { authorization: `Bearer ${OWNER_TOKEN}`, accept: 'text/event-stream' },
      signal: stop.signal,
    })
    if (!r.ok) throw new Error(`run events ${r.status}: ${(await r.text()).slice(0, 300)}`)
    const reader = r.body.getReader()
    const decoder = new TextDecoder()
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      raw += decoder.decode(value, { stream: true })
    }
  } catch (error) {
    if (error?.name !== 'AbortError') throw error
  } finally {
    clearTimeout(timer)
  }
  const events = []
  for (const frame of raw.split(/\r?\n\r?\n/)) {
    const data = frame
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''))
      .join('\n')
    if (!data) continue
    try {
      events.push(JSON.parse(data))
    } catch {
      // A frame cut by the abort is incomplete; the rest stand.
    }
  }
  return events
}

/** The tool calls a run made and what each answered, by operation name. */
function toolsOf(events) {
  const calls = []
  for (const event of events) {
    const kind = String(event.sourceEventType ?? event.eventType ?? event.kind ?? '')
    const payload = event.payload ?? event.data ?? {}
    for (const part of objects(payload)) {
      const name = part.toolName ?? part.tool_name ?? part.sourceTool
      if (typeof name !== 'string') continue
      const result = part.safeOutput ?? part.result ?? part.output ?? null
      calls.push({ kind, name, result, type: part.type ?? null })
    }
  }
  return calls
}

/** The Apps a run saved: their document id and revision, from the operation receipts. */
function savedApps(calls) {
  const apps = new Map()
  for (const call of calls) {
    for (const found of objects(call.result)) {
      if (typeof found.documentId !== 'string') continue
      const revision = typeof found.revision === 'number' ? found.revision : found.revision?.position
      if (found.saved === false) continue
      apps.set(found.documentId, {
        documentId: found.documentId,
        revision: revision ?? null,
        by: call.name,
        title: found.title ?? null,
        buildCheck: found.outcomes?.buildCheck ?? null,
      })
    }
  }
  return [...apps.values()]
}

async function appSource(baseUrl, documentId) {
  const r = await api(baseUrl, `/api/documents/v2/documents/${encodeURIComponent(documentId)}?schema=theorem-document%2F2`)
  const doc = r.body?.document ?? r.body
  return {
    status: r.status,
    title: doc?.summary?.title ?? doc?.title ?? null,
    revision: doc?.summary?.revision?.position ?? null,
    source: doc?.markdownProjection ?? doc?.markdown_projection ?? doc?.projection?.markdown ?? '',
  }
}

// ---------------------------------------------------------------------------
// The browser, as the person uses it
// ---------------------------------------------------------------------------
const COMPOSER = '[data-appearance-part="composer"] .ProseMirror, .ProseMirror[contenteditable="true"]'
const SEND = 'button.aui-composer-send, button[aria-label*="Send" i]'

async function newPage(browser, ui, { path = '/', viewport = { width: 1440, height: 900 }, colorScheme = 'dark', isMobile = false, hasTouch = false } = {}) {
  const context = await browser.newContext({ viewport, colorScheme, isMobile, hasTouch, deviceScaleFactor: 1 })
  const page = await context.newPage()
  page.setDefaultTimeout(60_000)
  const problems = []
  const runs = []
  page.on('pageerror', (e) => problems.push(String(e).slice(0, 300)))
  page.on('response', async (r) => {
    const url = r.url()
    if (!url.includes('/api/chat/v1/') || r.request().method() !== 'POST') return
    try {
      const body = await r.json()
      for (const found of objects(body)) {
        const id = found.runId ?? (found.run && found.run.id)
        if (typeof id === 'string' && !runs.includes(id)) runs.push(id)
      }
    } catch {
      // a stream or an empty body
    }
  })
  let ready = false
  for (let attempt = 0; attempt < 4 && !ready; attempt++) {
    if (attempt) await sleep(5000)
    await page.goto(`${ui}${path}`, { waitUntil: 'domcontentloaded', timeout: 120_000 })
    ready = await page.waitForSelector(COMPOSER, { timeout: 120_000 }).then(() => true).catch(() => false)
  }
  if (!ready) throw new Error(`No composer at ${page.url()}: ${problems.join(' | ')}`)
  return { context, page, problems, runs }
}

async function runStatus(baseUrl, runId) {
  const body = (await api(baseUrl, `/api/chat/v1/runs/${encodeURIComponent(runId)}`)).body
  return body?.status ?? body?.run?.status ?? null
}

const TERMINAL = new Set(['closed', 'failed', 'cancelled'])

/**
 * Send one ask and wait for its run to end. The end is the run's own status,
 * read from the server: the page's Cancel button is not a reliable signal
 * (it went away while a write was still streaming its source).
 */
async function ask(view, baseUrl, words) {
  const { page, runs } = view
  const before = runs.length
  await page.locator(COMPOSER).first().click()
  await page.keyboard.type(words, { delay: 2 })
  await page.waitForFunction((sel) => {
    const b = document.querySelector(sel)
    return Boolean(b && !b.hasAttribute('disabled'))
  }, SEND)
  await page.locator(SEND).first().click()
  const started = Date.now()
  while (runs.length === before && Date.now() - started < 60_000) await sleep(250)
  const runId = runs.length > before ? runs.at(-1) : null
  let status = null
  let timedOut = false
  if (runId) {
    for (;;) {
      status = await runStatus(baseUrl, runId).catch(() => null)
      if (TERMINAL.has(status)) break
      if (Date.now() - started > TURN_MS) {
        timedOut = true
        break
      }
      await sleep(2000)
    }
  }
  // The page settles after the run: its reply and any App frame render.
  await page.waitForFunction(() => !document.querySelector('button.aui-composer-cancel'), undefined, { timeout: 60_000 }).catch(() => {})
  await sleep(2000)
  return { runId, elapsedMs: Date.now() - started, timedOut, status }
}

/** Every App frame in the page that has drawn into a canvas, with what it is. */
async function appFrames(page) {
  const found = []
  // An App runs in its own frame. The host page draws canvases of its own,
  // so the main frame is never an App, whatever it contains.
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue
    const info = await frame
      .evaluate(() => {
        const canvas = document.querySelector('canvas')
        if (!canvas) return null
        const r = canvas.getBoundingClientRect()
        return {
          title: document.title,
          canvases: document.querySelectorAll('canvas').length,
          width: Math.round(r.width),
          height: Math.round(r.height),
          text: (document.body?.innerText ?? '').slice(0, 300),
        }
      })
      .catch(() => null)
    if (!info) continue
    // Where the frame is on the page, and whether a person can see it: a
    // conversation keeps every App's frame, so the staged one is the largest
    // frame actually shown, not the last one in the list.
    const host = await frame.frameElement().catch(() => null)
    const shown = host
      ? await host
          .evaluate((el) => {
            const r = el.getBoundingClientRect()
            const w = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0))
            const h = Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0))
            const visible = el.checkVisibility({ visibilityProperty: true, opacityProperty: true })
            return visible ? Math.round(w * h) : 0
          })
          .catch(() => 0)
      : 0
    found.push({ frame, info: { ...info, shown } })
  }
  return found
}

/** The App a person is looking at: the largest frame shown on the page. */
async function stagedApp(page) {
  const frames = (await appFrames(page)).filter(({ info }) => info.shown > 0)
  frames.sort((a, b) => b.info.shown - a.info.shown)
  return frames[0]
}

/**
 * What the host says about the App on screen once it has settled: a newer
 * revision still staging is given time to become the one shown, and then
 * any problem the host lists (a revision that failed, one kept in its place)
 * is read off the page as the person sees it. A page check that passed does
 * not prove the frame runs the newest revision; this does.
 */
async function settledHostProblems(page, ms = 60_000) {
  const read = () =>
    page.evaluate(() => {
      const shown = (el) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true })
      const problems = [...document.querySelectorAll('[data-slot="app-problems"]')]
        .filter(shown)
        .map((el) => el.innerText.trim())
        .filter(Boolean)
      const staging = document.querySelectorAll('[data-slot="block-frame-standby"]').length
      return { problems, staging }
    })
  const deadline = Date.now() + ms
  let last = await read()
  while (Date.now() < deadline && (last.staging > 0 || last.problems.length > 0)) {
    await sleep(1000)
    last = await read()
  }
  return last
}

async function shot(page, name) {
  const path = join(EVIDENCE, `${name}.png`)
  await page.screenshot({ path })
  report.screenshots.push({ name, path })
  return path
}

/** Expand the newest App in the conversation, the way a person does. */
async function expandNewest(page, title) {
  // Without a title this would open whichever App is newest and every check
  // after it would be about the wrong App.
  if (!title) throw new Error('expandNewest needs the title of the App to open')
  const back = page.getByRole('button', { name: /show conversation/i }).first()
  if (await back.isVisible().catch(() => false)) {
    await back.click()
    await sleep(500)
  }
  const holders = page.locator(
    title ? `dialog[data-slot="inline-artifact"][aria-label="${title}"]` : 'dialog[data-slot="inline-artifact"]',
  )
  const holder = holders.last()
  await holder.scrollIntoViewIfNeeded()
  await holder.locator('[data-host-actions] button[aria-expanded="false"]').last().click()
  await sleep(1500)
}

/** Where the shell's parts are while a scene owns the workspace. */
const stageLayout = (page) =>
  page.evaluate(() => {
    const box = (el) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom) }
    }
    const runtime = [...document.querySelectorAll('[data-slot="artifact-runtime"]')].find((el) => {
      const r = el.getBoundingClientRect()
      return r.width > 200 && r.height > 200 && getComputedStyle(el).visibility !== 'hidden'
    })
    const shown = runtime?.querySelector('iframe') ?? runtime
    const navigation = document.querySelector('[data-panel-float-host] [data-appearance-part="navigation"]')
    const composer = document.querySelector('[data-composer-float] [data-appearance-part="composer"]')
    const visible = shown && getComputedStyle(shown).clipPath
    return {
      runtime: box(shown),
      clip: visible ?? null,
      navigation: box(navigation),
      navigationFloats: Boolean(navigation),
      composer: box(composer),
      composerFloats: Boolean(composer),
      composerTools: document.querySelectorAll('[data-app-composer-tools] button, [data-app-composer-tools] input, [data-app-composer-tools] select').length,
      window: { width: innerWidth, height: innerHeight },
    }
  })

/** A digest of what the frame shows: its words and a screenshot of its box. */
async function frameFingerprint(page, frame) {
  const outer = await (await frame.frameElement()).boundingBox()
  const words = await frame.evaluate(() => document.body?.innerText ?? '').catch(() => '')
  const pixels = outer ? await page.screenshot({ clip: outer }) : Buffer.alloc(0)
  return createHash('sha256').update(words).update(pixels).digest('hex')
}

/**
 * Press the App's composer controls one at a time until one is shown to act.
 * A control whose pressed state or label changes, when it held still before
 * the press, acted on the App: the composer draws it from the App's registry. A command acted when the picture held
 * still before the press and changed after it.
 */
async function operateAComposerControl(page, frame) {
  const tried = []
  const buttons = page.locator('[data-app-composer-tools] button[data-app-control]')
  const count = Math.min(await buttons.count(), 6)
  const order = []
  for (let i = 0; i < count; i++) {
    const pressed = await buttons.nth(i).getAttribute('aria-pressed')
    order.push({ i, toggle: pressed !== null })
  }
  order.sort((a, b) => Number(b.toggle) - Number(a.toggle))
  for (const { i, toggle } of order) {
    const button = buttons.nth(i)
    if (!(await button.isVisible().catch(() => false)) || (await button.isDisabled().catch(() => true))) continue
    const name = await button.getAttribute('data-app-control')
    const label = ((await button.textContent()) ?? '').trim()
    // The pressed control's own state, as the App reports it back. Other
    // controls may drift with a running clock; this one must hold still
    // until it is pressed.
    const own = async () =>
      JSON.stringify({
        pressed: await button.getAttribute('aria-pressed'),
        named: await button.getAttribute('aria-label'),
        label: ((await button.textContent()) ?? '').trim(),
      })
    const settled = await own()
    const a = await frameFingerprint(page, frame)
    await sleep(900)
    const b = await frameFingerprint(page, frame)
    const before = await own()
    await button.click()
    await sleep(1200)
    const after = await own()
    const c = await frameFingerprint(page, frame)
    const controlsMoved = settled === before && before !== after
    const stillBefore = a === b
    const pictureMoved = stillBefore && c !== b
    tried.push({ name, label, toggle, before, after, controlsMoved, stillBefore, pictureMoved })
    if (toggle) {
      await button.click().catch(() => {})
      await sleep(400)
    }
    if (controlsMoved || pictureMoved) return { operated: true, by: { name, label }, tried }
  }
  return { operated: false, reason: count ? 'no control changed the App' : 'no control in the composer', tried }
}

/** Drawn share of a frame's first canvas, from a screenshot crop of what is shown. */
async function inkShare(page, frame) {
  const host = await frame.frameElement()
  const outer = await host.boundingBox()
  const inner = await frame.evaluate(() => {
    const r = document.querySelector('canvas').getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height }
  })
  if (!outer || inner.width < 4 || inner.height < 4) return 0
  const clip = {
    x: Math.max(0, outer.x + inner.x),
    y: Math.max(0, outer.y + inner.y),
    width: Math.min(inner.width, outer.width),
    height: Math.min(inner.height, outer.height),
  }
  const png = await page.screenshot({ clip })
  return page.evaluate(async (b64) => {
    const img = new Image()
    img.src = `data:image/png;base64,${b64}`
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.width
    c.height = img.height
    const g = c.getContext('2d')
    g.drawImage(img, 0, 0)
    const d = g.getImageData(0, 0, c.width, c.height).data
    const bins = new Map()
    for (let i = 0; i < d.length; i += 4) {
      const k = ((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3)
      bins.set(k, (bins.get(k) ?? 0) + 1)
    }
    let mode = 0
    let best = -1
    for (const [k, n] of bins) if (n > best) [mode, best] = [k, n]
    const bg = [((mode >> 10) & 31) * 8 + 4, ((mode >> 5) & 31) * 8 + 4, (mode & 31) * 8 + 4]
    let ink = 0
    for (let i = 0; i < d.length; i += 4)
      if (Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) + Math.abs(d[i + 2] - bg[2]) > 36) ink++
    return ink / (d.length / 4)
  }, png.toString('base64'))
}

/** The text-entry points of a frame that do not fit inside it. */
const overflowingInputs = (frame) =>
  frame.evaluate(() => {
    const width = document.documentElement.clientWidth
    return [...document.querySelectorAll('input, select, textarea, [contenteditable="true"]')]
      .map((el) => {
        const r = el.getBoundingClientRect()
        return { tag: el.tagName.toLowerCase(), left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width) }
      })
      .filter((r) => r.width > 0 && (r.left < -1 || r.right > width + 1))
  })

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------
/** A run the model provider dropped: the product reports it as recoverable
 * and asks the person to try again, which is what a person does. */
const providerDropped = (events) => {
  const failed = events.findLast((event) => event.sourceEventType === 'RUN.FAILED')
  return failed?.payload?.error_code === 'agent_model_failed'
}

async function turn(view, baseUrl, name, words) {
  const dropped = []
  let attempt = await ask(view, baseUrl, words)
  let events = attempt.runId ? await runEvents(baseUrl, attempt.runId) : []
  // One more try after a dropped provider stream, recorded in the report so a
  // retried turn is never mistaken for a clean one. The retry is the same ask.
  if (providerDropped(events)) {
    dropped.push({ runId: attempt.runId, elapsedMs: attempt.elapsedMs, diagnostic: events.findLast((e) => e.sourceEventType === 'RUN.FAILED')?.payload?.diagnostic ?? null })
    await writeFile(join(EVIDENCE, `events-${name}.dropped-1.json`), JSON.stringify(events, null, 2))
    console.log(`turn ${name}: the model provider dropped run ${attempt.runId}; asking again`)
    attempt = await ask(view, baseUrl, words)
    events = attempt.runId ? await runEvents(baseUrl, attempt.runId) : []
  }
  const { runId, elapsedMs, timedOut, status } = attempt
  if (timedOut) await shot(view.page, `live-${name}-still-running`)
  await writeFile(join(EVIDENCE, `events-${name}.json`), JSON.stringify(events, null, 2))
  const calls = toolsOf(events)
  // An App the run emitted into the thread counts as well as one a tool
  // receipt names: both are the agent's own write.
  const artifacts = events
    .filter((event) => event.sourceEventType === 'CHAT.ARTIFACT.EMITTED' || event.kind === 'artifact')
    .map((event) => ({ name: 'artifact', result: event.payload }))
  const apps = savedApps([...calls, ...artifacts])
  const last = events.at(-1)
  report.turns[name] = {
    runId,
    elapsedMs,
    timedOut,
    status,
    eventCount: events.length,
    lastEvent: last ? { type: last.sourceEventType, diagnostic: last.payload?.diagnostic ?? last.payload?.error ?? null } : null,
    operations: [...new Set(calls.map((c) => c.name))],
    apps,
    providerDropped: dropped,
  }
  console.log(`turn ${name}: ${elapsedMs} ms, run ${runId}, operations ${report.turns[name].operations.join(', ')}`)
  return { runId, calls, apps }
}

async function main() {
  if (!existsSync(SERVER_BIN)) throw new Error(`No server binary at ${SERVER_BIN}; set EPG_SERVER_BIN.`)
  await mkdir(EVIDENCE, { recursive: true })
  report.evidenceDir = EVIDENCE
  // Negative control: the asks themselves carry no module, operation or code.
  const leaks = Object.entries(ASK).filter(([, words]) => FORBIDDEN.test(words)).map(([name]) => name)
  check('LIVE.asks-name-no-module-operation-or-source', leaks.length === 0, { leaks })
  if (leaks.length) throw new Error(`An ask names what the agent must find itself: ${leaks.join(', ')}`)
  check('LIVE.negative-control-detects-a-leak', FORBIDDEN.test('use write_app with @theorem/procedural'))

  const work = await mkdtemp(join(tmpdir(), 'epg-live-store-'))
  let backend
  let ui
  let browser
  try {
    backend = await spawnBackend(work)
    report.server.sha256 = createHash('sha256').update(await readFile(SERVER_BIN)).digest('hex')
    const catalog = await api(backend.baseUrl, '/api/chat/v1/models')
    report.admittedModels = Array.isArray(catalog.body?.models) ? catalog.body.models.length : 0
    report.catalogDefault = catalog.body?.defaultRef ?? null
    const refs = (catalog.body?.models ?? []).map((m) => m.ref).filter(Boolean)
    const named = MODEL.replace(/^openrouter\//, '')
    if (!refs.some((ref) => ref === MODEL || ref === `openrouter/${named}`)) {
      await writeFile(join(EVIDENCE, 'catalog-refs.json'), JSON.stringify(refs, null, 2))
      throw new Error(`${MODEL} is not admitted by this server's catalog; admitted refs are in catalog-refs.json`)
    }
    ui = await spawnFrontend(backend.baseUrl)
    browser = await chromium.launch({
      executablePath: CHROME,
      headless: true,
      args: ['--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=metal', '--enable-unsafe-webgpu'],
    })
    report.browser = { executable: CHROME, version: browser.version() }

    const view = await newPage(browser, ui.baseUrl)
    const { page } = view

    // --- Turn 1: the Atlas, from the ask alone.
    const atlasTurn = await turn(view, backend.baseUrl, 'atlas', ASK.atlas)
    const atlas = atlasTurn.apps.at(-1)
    check('LIVE.agent-wrote-the-atlas', Boolean(atlas?.documentId), { apps: atlasTurn.apps, operations: report.turns.atlas.operations })
    await shot(page, 'live-01-atlas-inline')

    // --- Turn 2: the Instrument.
    const instrumentTurn = await turn(view, backend.baseUrl, 'instrument', ASK.instrument)
    const instrument = instrumentTurn.apps.filter((a) => a.documentId !== atlas?.documentId).at(-1)
    check('LIVE.agent-wrote-the-instrument', Boolean(instrument?.documentId), { apps: instrumentTurn.apps, operations: report.turns.instrument.operations })
    await shot(page, 'live-02-instrument-inline')

    for (const [name, app] of [['atlas', atlas], ['instrument', instrument]]) {
      if (!app) {
        // No App means nothing below can be about it: each check that would
        // have read it fails by name rather than disappearing from the report.
        for (const id of ['built-with-the-procedural-grammar', 'page-check-passed']) {
          check(`LIVE.${name}-${id}`, false, { reason: `the ${name} turn wrote no App` })
        }
        continue
      }
      const stored = await appSource(backend.baseUrl, app.documentId)
      report.apps[name] = {
        ...app,
        storedTitle: stored.title,
        storedRevision: stored.revision,
        bytes: stored.source.length,
        sourceSha256: createHash('sha256').update(stored.source).digest('hex'),
        usesProceduralGrammar: /@theorem\/procedural/.test(stored.source),
        modules: [...new Set(stored.source.match(/@theorem\/[a-z-]+/g) ?? [])],
      }
      await writeFile(join(EVIDENCE, `${name}.source.txt`), stored.source)
      check(`LIVE.${name}-built-with-the-procedural-grammar`, report.apps[name].usesProceduralGrammar, { modules: report.apps[name].modules })
      check(`LIVE.${name}-page-check-passed`, app.buildCheck === 'passed' || app.buildCheck === null, { buildCheck: app.buildCheck })
    }

    // --- The person: the Instrument on the stage. The scene runs under the
    // sidebar and the composer; the App's own controls are the composer's tools.
    if (!instrument) {
      for (const id of ['stage-runs-under-the-sidebar', 'stage-runs-under-the-composer', 'app-controls-in-the-composer',
        'instrument-stage-runs-its-newest-revision', 'instrument-draws', 'instrument-text-entry-fits',
        'composer-control-operates-the-app']) {
        check(`LIVE.${id}`, false, { reason: 'the instrument turn wrote no App' })
      }
    } else {
    await expandNewest(page, instrument.title ?? report.apps.instrument?.storedTitle)
    await sleep(2500)
    const layout = await stageLayout(page)
    report.user.stageLayout = layout
    check('LIVE.stage-runs-under-the-sidebar', Boolean(layout.navigationFloats && layout.runtime && layout.navigation && layout.runtime.left < layout.navigation.right - 8), layout)
    check('LIVE.stage-runs-under-the-composer', Boolean(layout.composerFloats && layout.runtime && layout.composer && layout.runtime.bottom >= layout.composer.bottom - 2), layout)
    check('LIVE.app-controls-in-the-composer', layout.composerTools > 0, { composerTools: layout.composerTools })
    await shot(page, 'live-03-instrument-stage-desktop-dark')
    report.user.instrumentHost = await settledHostProblems(page)
    check('LIVE.instrument-stage-runs-its-newest-revision', report.user.instrumentHost.problems.length === 0 && report.user.instrumentHost.staging === 0, report.user.instrumentHost)
    const staged = await stagedApp(page)
    const stagedFrame = staged?.frame
    const instrumentInk = stagedFrame ? await inkShare(page, stagedFrame) : 0
    check('LIVE.instrument-draws', instrumentInk > 0.005, { instrumentInk, frame: staged?.info })
    const instrumentOverflow = stagedFrame ? await overflowingInputs(stagedFrame) : undefined
    check('LIVE.instrument-text-entry-fits', instrumentOverflow?.length === 0, { overflow: instrumentOverflow ?? 'no staged App frame' })

    // A composer control, pressed as a person presses it. Any control the App
    // put there counts; the proof is the App's own state, read two ways: the
    // control values the App reports back into the composer, and, for a
    // command, the picture itself when it is otherwise still.
    report.user.composerControl = stagedFrame
      ? await operateAComposerControl(page, stagedFrame)
      : { operated: false, reason: 'no staged App frame' }
    check('LIVE.composer-control-operates-the-app', report.user.composerControl.operated, report.user.composerControl)
    }

    // --- The person: the Atlas on the stage, then a pick in the picture.
    if (!atlas) {
      for (const id of ['atlas-stage-runs-its-newest-revision', 'atlas-draws', 'atlas-text-entry-fits']) {
        check(`LIVE.${id}`, false, { reason: 'the atlas turn wrote no App' })
      }
    } else {
    await expandNewest(page, atlas.title ?? report.apps.atlas?.storedTitle)
    await sleep(2500)
    await shot(page, 'live-04-atlas-stage-desktop-dark')
    report.user.atlasHost = await settledHostProblems(page)
    check('LIVE.atlas-stage-runs-its-newest-revision', report.user.atlasHost.problems.length === 0 && report.user.atlasHost.staging === 0, report.user.atlasHost)
    const atlasStaged = (await stagedApp(page))?.frame
    const atlasInk = atlasStaged ? await inkShare(page, atlasStaged) : 0
    check('LIVE.atlas-draws', atlasInk > 0.01, { atlasInk })
    if (atlasStaged) {
      // A person points at the picture: a pointer press where the picture is
      // on the screen, landing on whatever the App put there.
      const outer = await (await atlasStaged.frameElement()).boundingBox()
      if (outer) {
        const at = { x: outer.x + outer.width * 0.5, y: outer.y + outer.height * 0.45 }
        await page.mouse.click(at.x, at.y)
        await sleep(400)
        await page.mouse.dblclick(at.x, at.y)
        await sleep(900)
        report.user.atlasPick = at
      }
      await shot(page, 'live-05-atlas-picked')
    }
    const atlasOverflow = atlasStaged ? await overflowingInputs(atlasStaged) : undefined
    check('LIVE.atlas-text-entry-fits', atlasOverflow?.length === 0, { overflow: atlasOverflow ?? 'no staged App frame' })
    }

    // --- Turn 3: the person asks about what they picked.
    const explainTurn = await turn(view, backend.baseUrl, 'explain', ASK.explain)
    report.turns.explain.reply = await page.evaluate(() => {
      const messages = document.querySelectorAll('[data-role="assistant"], .aui-assistant-message-root')
      return (messages[messages.length - 1]?.textContent ?? '').slice(0, 1200)
    })
    check('LIVE.agent-answers-about-the-selection', explainTurn.calls.length > 0 || report.turns.explain.reply.length > 40, {
      operations: report.turns.explain.operations,
    })

    // --- Turn 4: reuse inside the running Instrument, kept after a reload.
    const reuseTurn = await turn(view, backend.baseUrl, 'reuse', ASK.reuse)
    const changedInstrument = reuseTurn.apps.some((a) => a.documentId === instrument?.documentId)
    const operatedLive = reuseTurn.calls.some((c) => /control/i.test(c.name))
    check('LIVE.agent-changed-the-running-instrument', changedInstrument || operatedLive, {
      operations: report.turns.reuse.operations,
      apps: reuseTurn.apps,
    })
    if (instrument) {
      const after = await appSource(backend.baseUrl, instrument.documentId)
      report.apps.instrumentAfterReuse = {
        storedRevision: after.revision,
        bytes: after.source.length,
        sourceSha256: createHash('sha256').update(after.source).digest('hex'),
      }
      await writeFile(join(EVIDENCE, 'instrument.after-reuse.source.txt'), after.source)
    }
    // The changed Instrument, on the stage, as its newest revision.
    await expandNewest(page, instrument?.title ?? report.apps.instrument?.storedTitle ?? undefined)
    await sleep(2500)
    report.user.instrumentAfterReuseHost = await settledHostProblems(page)
    check('LIVE.changed-instrument-runs-its-newest-revision', report.user.instrumentAfterReuseHost.problems.length === 0 && report.user.instrumentAfterReuseHost.staging === 0, report.user.instrumentAfterReuseHost)
    await shot(page, 'live-06-after-reuse')

    const conversationPath = new URL(page.url()).pathname
    report.conversationPath = conversationPath
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForSelector(COMPOSER, { timeout: 120_000 })
    await sleep(4000)
    await expandNewest(page, instrument?.title ?? report.apps.instrument?.storedTitle ?? undefined)
    await sleep(2500)
    const reloaded = (await stagedApp(page))?.frame
    const reloadedInk = reloaded ? await inkShare(page, reloaded) : 0
    check('LIVE.instrument-runs-after-reload', reloadedInk > 0.005, { reloadedInk })
    await shot(page, 'live-07-instrument-after-reload')

    // --- Light and a phone: the same conversation.
    const light = await newPage(browser, ui.baseUrl, { path: conversationPath, colorScheme: 'light' })
    await sleep(3000)
    await expandNewest(light.page, instrument?.title ?? report.apps.instrument?.storedTitle ?? undefined)
    await sleep(2500)
    report.user.lightLayout = await stageLayout(light.page)
    await shot(light.page, 'live-08-instrument-stage-desktop-light')
    await light.context.close()

    const phone = await newPage(browser, ui.baseUrl, {
      path: conversationPath,
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    })
    await sleep(3000)
    await expandNewest(phone.page, instrument?.title ?? report.apps.instrument?.storedTitle ?? undefined)
    await sleep(2500)
    await shot(phone.page, 'live-09-instrument-stage-mobile')
    const phoneFrame = (await appFrames(phone.page)).filter(({ info }) => info.width > 200).at(-1)?.frame
    if (phoneFrame) {
      const overflow = await overflowingInputs(phoneFrame)
      check('LIVE.mobile-text-entry-fits', overflow.length === 0, { overflow })
    }
    await phone.context.close()
    report.pageProblems = view.problems.slice(0, 40)
  } finally {
    report.finishedAt = new Date().toISOString()
    report.failed = failed
    await writeFile(join(EVIDENCE, 'report.json'), JSON.stringify(report, null, 2))
    await browser?.close().catch(() => {})
    await ui?.stop().catch(() => {})
    if (backend) {
      // Provider keys have a recognisable shape; none is kept even if a log line held one.
      await writeFile(join(EVIDENCE, 'server.log'), backend.logs().replace(/\b(sk|or|key)-[A-Za-z0-9_-]{12,}/g, '[redacted]')).catch(() => {})
      await backend.stop().catch(() => {})
    }
    await rm(work, { recursive: true, force: true }).catch(() => {})
  }
}

main()
  .then(() => {
    console.log(`\n${report.checks.length - failed.length}/${report.checks.length} checks passed; evidence in ${EVIDENCE}`)
    process.exit(failed.length ? 1 : 0)
  })
  .catch(async (error) => {
    console.error(error)
    report.error = String(error?.stack ?? error).slice(0, 4000)
    await writeFile(join(EVIDENCE, 'report.json'), JSON.stringify(report, null, 2)).catch(() => {})
    process.exit(1)
  })
