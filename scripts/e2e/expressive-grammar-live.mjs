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
import { dirname, join, resolve } from 'node:path'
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
// Callers that must not write the App: a member who may only read, and a
// caller from another tenant.
const READER_TOKEN = `epg-live-reader-${randomBytes(8).toString('hex')}`
const OUTSIDER_TOKEN = `epg-live-outsider-${randomBytes(8).toString('hex')}`
// One set of keys for the store's whole life, so a restarted server process
// reads what the first one wrote.
const SESSION_KEY_HEX = randomBytes(32).toString('hex')
const PUBLICATION_KEY_HEX = randomBytes(32).toString('hex')
// The worker the agent's own JavaScript cells run in, built beside the server.
const JS_CELL = process.env.EPG_JS_CELL_BIN ?? join(dirname(SERVER_BIN), 'theorem-js-cell')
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

/** Every child still running; an exit of this process, however it ends, stops them. */
const spawned = new Set()
const stopAll = () => {
  for (const signalGroup of spawned) signalGroup('SIGKILL')
  spawned.clear()
}
process.on('exit', stopAll)
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(130))

async function spawnUntilReady(name, command, args, opts, url, ms) {
  // Its own process group, so stopping it also stops what it started (bunx
  // starts vite; a killed run must not leave a server holding a port).
  const child = spawn(command, args, { ...opts, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
  const signalGroup = (signal) => {
    try {
      process.kill(-child.pid, signal)
    } catch {
      child.kill(signal)
    }
  }
  spawned.add(signalGroup)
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
          spawned.delete(signalGroup)
          if (child.exitCode !== null || child.signalCode !== null) {
            signalGroup('SIGKILL')
            return
          }
          const exited = new Promise((r) => child.once('exit', r))
          signalGroup('SIGTERM')
          const forced = setTimeout(() => signalGroup('SIGKILL'), 3000)
          await Promise.race([exited, sleep(8000)])
          clearTimeout(forced)
          signalGroup('SIGKILL')
        },
      }
    }
    await sleep(250)
  }
  spawned.delete(signalGroup)
  signalGroup('SIGKILL')
  throw new Error(`${name} did not become ready at ${url}: ${logs}`)
}

async function spawnBackend(dataDir, port) {
  port ??= await freePort()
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
    RUSTY_RED_API_TOKENS: [
      `${OWNER_TOKEN}=tenant:${TENANT}|tenant:read|tenant:write|graph:write|models:invoke`,
      `${READER_TOKEN}=tenant:${TENANT}|tenant:read`,
      `${OUTSIDER_TOKEN}=tenant:epg-outsider|tenant:read|tenant:write`,
    ].join(','),
    RUSTY_RED_MCP_DEFAULT_TENANT: TENANT,
    RUSTY_RED_PREWARM_TENANTS: TENANT,
    RUSTY_RED_TENANT_ADMISSION: 'allowlist',
    RUSTY_RED_TENANT_ALLOWLIST: TENANT,
    RUSTY_RED_SESSION_SIGNING_KEY_HEX: SESSION_KEY_HEX,
    THEOREM_PUBLICATION_SIGNING_KEY_HEX: PUBLICATION_KEY_HEX,
    RUSTYWEB_SEARCH_PROVIDERS: 'offline',
    RUSTYWEB_OFFLINE_SEARCH_MANIFEST: manifest,
    THEOREMWEB_CHAT_MODEL: MODEL,
    THEOREM_TURN_WALL_DEADLINE_SECS: String(Math.round(TURN_MS / 1000)),
    [variable]: keychainCredential(KEYCHAIN_ACCOUNT),
    RUST_LOG: 'warn',
  }
  delete env.THEOREM_DISABLE_KEYCHAIN
  delete env.THEOREM_MODELS_JSON
  if (existsSync(JS_CELL)) env.THEOREM_JS_CELL = JS_CELL
  const baseUrl = `http://127.0.0.1:${port}`
  try {
    const backend = await spawnUntilReady('rustyred-thg-server', SERVER_BIN, [], { env }, `${baseUrl}/ready`, 90_000)
    return { ...backend, baseUrl, port }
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

/**
 * The tool calls a run made and what each answered, by operation name. A
 * tool's answer arrives as its own part, named only by the call's id; an
 * operation the page answers (`app.control`, `app.check`) is answered in its
 * own event, named by the request. Both are joined to the call here.
 */
function toolsOf(events) {
  const calls = new Map()
  const answers = new Map()
  const add = (key, call) => {
    if (!calls.has(key)) calls.set(key, call)
    return calls.get(key)
  }
  for (const event of events) {
    const kind = String(event.sourceEventType ?? event.eventType ?? event.kind ?? '')
    const payload = event.payload ?? event.data ?? {}
    if (kind === 'CHAT.CLIENT_OPERATION.ANSWERED') {
      answers.set(payload.requestRef, payload.receipt ?? null)
      continue
    }
    const part = payload.part
    if (!part || typeof part !== 'object') continue
    if (part.type === 'tool_call' && part.toolCallId) {
      const call = add(part.toolCallId, { kind, name: part.toolName, args: null, result: null, status: null })
      call.name ??= part.toolName
      call.args = part.safeArguments ?? call.args
      call.status = part.status ?? call.status
    } else if (part.type === 'tool_result' && part.toolCallId) {
      const call = add(part.toolCallId, { kind, name: null, args: null, result: null, status: null })
      call.result = part.safeOutput ?? null
      call.status = part.status ?? call.status
    } else if (part.type === 'client_operation' && part.requestRef) {
      const call = add(part.requestRef, { kind, name: part.operation, args: part.args ?? null, result: null, status: null })
      call.args = part.args ?? call.args
      call.status = part.state ?? call.status
    }
  }
  for (const [ref, receipt] of answers) add(ref, { kind: 'CHAT.CLIENT_OPERATION.ANSWERED', name: 'client-operation', args: null, result: null }).result = receipt
  return [...calls.values()].filter((call) => call.name)
}

/** The `world` an `app.control` answer carries. */
const worldOf = (receipt) => receipt?.result?.world ?? receipt?.world ?? null

/** A write of the agent's that its check refused: the App kept its last good revision. */
const failedWritesOf = (calls) =>
  calls
    .filter((call) => /^(write_app|patch_app)$/.test(call.name))
    .flatMap((call) => [...objects(call.result)])
    .filter((found) => typeof found.documentId === 'string' && (found.saved === false || found.outcomes?.buildCheck === 'failed'))
    .map((found) => ({
      documentId: found.documentId,
      saved: found.saved ?? null,
      buildCheck: found.outcomes?.buildCheck ?? null,
      lastGoodRevision: found.lastGoodRevision ?? null,
      candidateFailed: found.candidateFailed ?? null,
      problems: (found.check?.problems ?? []).length,
    }))

/** The Apps a run saved: their document id and revision, from the write receipts and the Apps it emitted. */
function savedApps(calls) {
  const apps = new Map()
  for (const call of calls) {
    // Only a write saves an App; a read or a control answer also names one.
    if (!/^(write_app|patch_app|artifact)$/.test(call.name)) continue
    for (const found of objects(call.result)) {
      if (typeof found.documentId !== 'string') continue
      if (found.saved === false) continue
      const revision = typeof found.revision === 'number' ? found.revision : found.revision?.position
      const before = apps.get(found.documentId) ?? {}
      apps.set(found.documentId, {
        documentId: found.documentId,
        revision: revision ?? before.revision ?? null,
        by: before.by ?? call.name,
        title: found.title ?? before.title ?? null,
        buildCheck: found.outcomes?.buildCheck ?? before.buildCheck ?? null,
        problems: Array.isArray(found.check?.problems) ? found.check.problems.length : (before.problems ?? null),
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

async function newPage(
  browser,
  ui,
  { path = '/', viewport = { width: 1440, height: 900 }, colorScheme = 'dark', reducedMotion = 'no-preference', isMobile = false, hasTouch = false } = {},
) {
  const context = await browser.newContext({ viewport, colorScheme, reducedMotion, isMobile, hasTouch, deviceScaleFactor: 1 })
  // Fault injection for device loss: every GL context a frame makes is kept
  // where the run can lose and restore it, as a GPU reset would. No product
  // code changes; a canvas whose owner still listens for loss is one a
  // renderer holds.
  await context.addInitScript(() => {
    const created = (globalThis.__epgGl = [])
    const original = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
      const ctx = original.call(this, kind, ...rest)
      if (ctx && (kind === 'webgl2' || kind === 'webgl') && !created.includes(ctx)) {
        created.push(ctx)
        // Who made it, and whether its owner lets the browser give it back: a
        // context comes back only when the loss event's default is prevented.
        const origin = (new Error().stack ?? '').split('\n').slice(2, 6).map((l) => l.trim()).join(' | ')
        const fate = { origin, lostEvents: 0, prevented: null, restoredEvents: 0 }
        fates.set(ctx, fate)
        const listen = EventTarget.prototype.addEventListener
        listen.call(this, 'webglcontextlost', (event) => {
          fate.lostEvents += 1
          setTimeout(() => { fate.prevented = event.defaultPrevented }, 0)
        })
        listen.call(this, 'webglcontextrestored', () => { fate.restoredEvents += 1 })
      }
      return ctx
    }
    const fates = (globalThis.__epgGlFate = new WeakMap())
    const listening = (globalThis.__epgLossListeners = new WeakMap())
    const add = HTMLCanvasElement.prototype.addEventListener
    const remove = HTMLCanvasElement.prototype.removeEventListener
    HTMLCanvasElement.prototype.addEventListener = function (type, ...rest) {
      if (type === 'webglcontextlost') listening.set(this, (listening.get(this) ?? 0) + 1)
      return add.call(this, type, ...rest)
    }
    HTMLCanvasElement.prototype.removeEventListener = function (type, ...rest) {
      if (type === 'webglcontextlost') listening.set(this, Math.max(0, (listening.get(this) ?? 0) - 1))
      return remove.call(this, type, ...rest)
    }
  })
  const page = await context.newPage()
  page.setDefaultTimeout(60_000)
  const problems = []
  const runs = []
  // Every request the page makes to the API, with when it was made: an App
  // that asked a model once a frame would show here as a stream of posts.
  const network = []
  // Every chat post and what the server answered, so an ask that starts no
  // run says whether it reached the server.
  const chatPosts = []
  page.on('pageerror', (e) => problems.push(String(e).slice(0, 300)))
  page.on('request', (r) => {
    const url = r.url()
    if (url.includes('/api/')) network.push({ at: Date.now(), method: r.method(), path: new URL(url).pathname })
  })
  page.on('response', async (r) => {
    const url = r.url()
    if (!url.includes('/api/chat/v1/') || r.request().method() !== 'POST') return
    chatPosts.push({ at: Date.now(), path: new URL(url).pathname.slice(0, 90), status: r.status() })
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
  return { context, page, problems, runs, network, chatPosts }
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
  const { page, runs, chatPosts } = view
  const before = runs.length
  await page.locator(COMPOSER).first().click()
  await page.keyboard.type(words, { delay: 2 })
  await page.waitForFunction((sel) => {
    const b = document.querySelector(sel)
    return Boolean(b && !b.hasAttribute('disabled'))
  }, SEND)
  const sendLabel = await page.locator(SEND).first().getAttribute('aria-label').catch(() => null)
  await page.locator(SEND).first().click()
  const started = Date.now()
  const waitForRun = async (ms) => {
    const from = Date.now()
    while (runs.length === before && Date.now() - from < ms) await sleep(250)
  }
  await waitForRun(15_000)
  // A send that starts no run is recorded with what the page showed — the
  // button it pressed, the draft still in the composer, any notice — and
  // sent once more by the composer's own key, so a lost click is told apart
  // from a send the page refused.
  const unsent = []
  if (runs.length === before) {
    const seen = await page.evaluate(
      ({ composer, send }) => ({
        draft: (document.querySelector(composer)?.textContent ?? '').slice(0, 120),
        send: document.querySelector(send)?.getAttribute('aria-label') ?? null,
        disabled: document.querySelector(send)?.hasAttribute('disabled') ?? null,
        notices: [...document.querySelectorAll('[role="status"], [role="alert"], [data-toast], [data-sonner-toast]')]
          .map((el) => (el.textContent ?? '').trim())
          .filter(Boolean),
        focused: document.activeElement?.tagName ?? null,
      }),
      { composer: COMPOSER, send: SEND },
    )
    const posts = chatPosts.filter((p) => p.at >= started - 1000).map(({ at, ...p }) => ({ t: at - started, ...p }))
    unsent.push({ at: Date.now() - started, sendLabel, ...seen, posts })
    await shot(page, `live-unsent-${Date.now()}`)
    if (seen.draft.trim()) {
      await page.locator(COMPOSER).first().click()
      await page.keyboard.press('Enter')
      await waitForRun(45_000)
    }
  }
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
  return { runId, elapsedMs: Date.now() - started, timedOut, status, unsent }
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
/**
 * The dev server's error overlay covers the page and takes every click. Its
 * text is recorded. Vite re-optimizing a dependency mid-run is the dev server,
 * not the product, so that one is reloaded once; any other overlay fails the
 * run with its own words.
 */
async function clearDevOverlay(page) {
  const read = () =>
    page
      .evaluate(() => {
        const overlay = document.querySelector('vite-error-overlay')
        return overlay ? (overlay.shadowRoot?.textContent ?? overlay.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 1200) : null
      })
      .catch(() => null)
  const text = await read()
  if (text === null) return
  ;(report.devServerOverlays ??= []).push({ at: new Date().toISOString(), url: page.url(), text })
  if (!/Outdated Optimize Dep|optimized dependencies changed|new dependencies optimized|\b504\b/i.test(text)) {
    throw new Error(`Vite dev-server overlay: ${text}`)
  }
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector(COMPOSER)
  await sleep(3000)
  const again = await read()
  if (again !== null) throw new Error(`Vite dev-server overlay after a reload: ${again}`)
}

async function expandNewest(page, title) {
  // Without a title this would open whichever App is newest and every check
  // after it would be about the wrong App.
  if (!title) throw new Error('expandNewest needs the title of the App to open')
  await clearDevOverlay(page)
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
async function inkShare(page, frame, selector = 'canvas') {
  const host = await frame.frameElement()
  const outer = await host.boundingBox()
  const inner = await frame.evaluate((sel) => {
    const el = document.querySelector(sel)
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height }
  }, selector)
  if (!outer || !inner || inner.width < 4 || inner.height < 4) return 0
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


/** Whether a frame's picture changes on its own over `ms`. */
async function stillDrawing(page, frame, ms = 1200) {
  const a = await frameFingerprint(page, frame)
  await sleep(ms)
  const b = await frameFingerprint(page, frame)
  return a !== b
}

/**
 * Operates a running App's world from the host page, through the same frame
 * bridge `app.control` reaches: an independent reading of the runtime, not
 * the agent's. Node parameters are cut to their numbers so a large field
 * does not travel back.
 */
async function operateWorld(page, documentId, request) {
  return page.evaluate(
    async ({ documentId, request }) => {
      const { runningApp } = await import('/src/lib/blocks/running-apps.ts')
      const rpc = runningApp(documentId)
      if (!rpc) return { ok: false, status: 'not-running', reason: `App ${documentId} is not running on the page` }
      try {
        const result = await rpc.request('world.operate', request)
        const data = result?.data
        if (data && Array.isArray(data.nodes)) {
          data.nodes = data.nodes.map((n) => ({
            id: n.id,
            opType: n.opType,
            family: n.family,
            label: n.label,
            bypass: n.bypass,
            numbers: Object.fromEntries(Object.entries(n.params ?? {}).filter(([, v]) => typeof v === 'number').slice(0, 8)),
          }))
        }
        if (data && Array.isArray(data.traces)) {
          data.traces = data.traces.map((t) => ({ nodeId: t.nodeId, opType: t.opType, label: t.label, summary: String(t.summary ?? '').slice(0, 160) }))
        }
        if (data && Array.isArray(data.edges)) data.edges = data.edges.slice(0, 80)
        delete data?.timeline
        return result
      } catch (error) {
        return { ok: false, status: 'error', reason: String(error?.message ?? error).slice(0, 300) }
      }
    },
    { documentId, request },
  )
}
const inspectWorld = (page, documentId) => operateWorld(page, documentId, { action: 'inspect' })

/** Every App the page is running, by document: what `app.control` can reach. */
const runningOnPage = (page) =>
  page.evaluate(async () => (await import('/src/lib/blocks/running-apps.ts')).runningApps()).catch(() => [])

const STAGE_CANVAS = 'canvas[aria-label*="Double-click"]'
const PROBE = 'section[aria-label="Live operator probe"]'
const INSPECTOR = '[aria-label$=" inspector"]'

/** The probe as the person sees it: which node, at which revision, and its text. */
const readProbe = (frame) =>
  frame.evaluate((sel) => {
    const probe = document.querySelector(sel)
    if (!probe) return null
    const source = probe.querySelector('[data-probe-source] pre[aria-label="Authored operator source"]')
    return {
      node: probe.getAttribute('data-probe-node'),
      revision: Number(probe.getAttribute('data-probe-revision')),
      text: (probe.innerText ?? '').slice(0, 600),
      inputs: [...probe.querySelectorAll('button')].map((b) => b.textContent?.trim()).filter((t) => /\S\.\S/.test(t ?? '')),
      sourceId: probe.querySelector('[data-probe-source]')?.getAttribute('data-probe-source') ?? null,
      source: source?.textContent ?? null,
    }
  }, PROBE)

/**
 * A person double-clicks the picture where it is drawn, at a few points
 * near its middle, until the stage opens the probe on what is there.
 */
async function pickInThePicture(page, frame) {
  const canvas = frame.locator(STAGE_CANVAS).first()
  if (!(await canvas.count())) return { picked: false, reason: 'the App draws no procedural stage canvas' }
  const box = await canvas.boundingBox()
  if (!box) return { picked: false, reason: 'the stage canvas is not shown' }
  const tried = []
  for (const [fx, fy] of [[0.5, 0.45], [0.42, 0.4], [0.58, 0.55], [0.35, 0.6], [0.65, 0.35], [0.5, 0.65]]) {
    const at = { x: Math.round(box.x + box.width * fx), y: Math.round(box.y + box.height * fy) }
    tried.push(at)
    await page.mouse.dblclick(at.x, at.y)
    await sleep(900)
    const probe = await readProbe(frame)
    if (probe) return { picked: true, at, tried, probe }
  }
  return { picked: false, reason: 'no point opened the probe', tried }
}

/**
 * Points on the stage canvas, nearest its centre first, where the canvas is
 * the topmost element in its frame, in page coordinates for a touch.
 */
async function pictureTouchPoints(page, frame, canvases) {
  const frameElement = await frame.frameElement()
  const host = await frameElement.boundingBox()
  if (!host) return []
  // A finger is not a pixel: Chrome's touch adjustment moves a tap onto a
  // control within its contact area, so a point counts only when the picture
  // is what lies under it and a finger's width around it, both inside the App
  // (its captions and controls) and on the host page (composer, navigation).
  const reach = [[0, 0], ...[0, 1, 2, 3, 4, 5, 6, 7].map((k) => [Math.round(FINGER * Math.cos((k * Math.PI) / 4)), Math.round(FINGER * Math.sin((k * Math.PI) / 4))])]
  const fractions = [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8].flatMap((fx) => [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8].map((fy) => [fx, fy]))
  const inner = []
  for (const canvas of await canvases.all()) {
    inner.push(
      ...(await canvas.evaluate(
        (el, { fractions, reach }) => {
          const r = el.getBoundingClientRect()
          return fractions
            .map(([fx, fy]) => ({ x: r.x + r.width * fx, y: r.y + r.height * fy, d: Math.hypot(fx - 0.5, fy - 0.5) }))
            .filter((p) => reach.every(([dx, dy]) => document.elementFromPoint(p.x + dx, p.y + dy) === el))
        },
        { fractions, reach },
      )),
    )
  }
  const onPage = inner.map((p) => ({ x: Math.round(host.x + p.x), y: Math.round(host.y + p.y), d: p.d }))
  const clear = await page.evaluate(
    ({ el, points, reach }) => points.filter((p) => reach.every(([dx, dy]) => document.elementFromPoint(p.x + dx, p.y + dy) === el)),
    { el: frameElement, points: onPage, reach },
  )
  return clear.sort((a, b) => a.d - b.d).map(({ x, y }) => ({ x, y }))
}

/**
 * Clearance around a tap in CSS px. Measured in Chrome 158 with an emulated
 * touchscreen: a tap 24 px from a button still lands on the button, 28 px does not.
 */
const FINGER = 32

/** Walks upstream from the probed node by its input buttons until it reaches authored source. */
async function walkToAuthoredSource(frame) {
  const path = []
  for (let step = 0; step < 8; step++) {
    const probe = await readProbe(frame)
    if (!probe) break
    path.push(probe.node)
    if (probe.source) return { path, probe }
    const next = probe.inputs.find((label) => !path.includes(label.split('.')[0]))
    if (!next) break
    await frame.locator(`${PROBE} button`, { hasText: next }).first().click()
    await sleep(700)
  }
  return { path, probe: null }
}

const sha256Hex = (text) => createHash('sha256').update(text).digest('hex')
const squash = (text) => String(text ?? '').replace(/\s+/g, '')

/** Overlap in px² between host chrome and the box of an element inside an App frame. */
async function chromeOverlap(page, frame, selector) {
  const host = await (await frame.frameElement()).boundingBox()
  const inner = await frame.evaluate((sel) => {
    const el = document.querySelector(sel)
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height }
  }, selector)
  const composer = await page.locator('[data-appearance-part="composer"]').first().boundingBox().catch(() => null)
  if (!host || !inner || !composer) return { overlap: null, host, inner, composer }
  const a = { x: host.x + inner.x, y: host.y + inner.y, width: inner.width, height: inner.height }
  const w = Math.max(0, Math.min(a.x + a.width, composer.x + composer.width) - Math.max(a.x, composer.x))
  const h = Math.max(0, Math.min(a.y + a.height, composer.y + composer.height) - Math.max(a.y, composer.y))
  return { overlap: Math.round(w * h), element: a, composer }
}

/**
 * The App's own text and controls that sit under host chrome: the composer,
 * the navigation, the host's actions and the selection cap. The picture may
 * run beneath glass; what a person reads or presses may not.
 */
async function appUnderChrome(page, frame) {
  const chrome = await page.evaluate(() =>
    [
      '[data-appearance-part="composer"]',
      '[data-appearance-part="navigation"]',
      '[data-host-actions]',
      '[data-mounted-selection-cap]',
    ].flatMap((sel) =>
      [...document.querySelectorAll(sel)]
        .map((el, idx) => ({ el, idx }))
        .filter(({ el }) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
        .map(({ el, idx }) => {
          const r = el.getBoundingClientRect()
          return { sel, idx, x: r.x, y: r.y, right: r.right, bottom: r.bottom }
        })
        .filter((r) => r.right - r.x > 0 && r.bottom - r.y > 0),
    ),
  )
  // Chrome is over a part only where it is the topmost thing at that point.
  // A visible chrome element can sit behind the stage (another App's host
  // actions further up the thread); the browser's own hit test says which.
  const onTop = (points) =>
    page.evaluate(
      (points) =>
        points.map(({ sel, idx, x, y }) => {
          const el = document.querySelectorAll(sel)[idx]
          const hit = document.elementFromPoint(x, y)
          return Boolean(el && hit && el.contains(hit))
        }),
      points,
    )
  // Positive control: at its own centre each chrome element is on top, or
  // the hit test is not measuring anything.
  const control = await onTop(chrome.map((c) => ({ sel: c.sel, idx: c.idx, x: (c.x + c.right) / 2, y: (c.y + c.bottom) / 2 })))
  const host = await (await frame.frameElement()).boundingBox()
  if (!host) return { covered: [], chrome, reason: 'the App frame is not shown' }
  const parts = await frame.evaluate(() => {
    const out = []
    const visible = (el) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true })
    for (const el of document.querySelectorAll('button, input, select, textarea, label, a, [role="button"], [role="slider"], [contenteditable="true"]')) {
      if (!visible(el)) continue
      const r = el.getBoundingClientRect()
      if (r.width > 0 && r.height > 0) out.push({ what: el.tagName.toLowerCase(), text: (el.textContent ?? el.getAttribute('aria-label') ?? '').trim().slice(0, 40), x: r.x, y: r.y, right: r.right, bottom: r.bottom })
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent?.trim() || !node.parentElement || !visible(node.parentElement)) continue
      if (node.parentElement.closest('svg, canvas, [aria-hidden="true"]')) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      const r = range.getBoundingClientRect()
      if (r.width > 0 && r.height > 0) out.push({ what: 'text', text: node.textContent.trim().slice(0, 40), x: r.x, y: r.y, right: r.right, bottom: r.bottom })
    }
    return out.slice(0, 400)
  })
  const overlaps = []
  for (const part of parts) {
    const a = { x: host.x + part.x, y: host.y + part.y, right: host.x + part.right, bottom: host.y + part.bottom }
    // Only what the frame actually shows: an element scrolled outside it is not under anything.
    if (a.bottom <= host.y || a.y >= host.y + host.height || a.right <= host.x || a.x >= host.x + host.width) continue
    for (const c of chrome) {
      const left = Math.max(a.x, c.x)
      const top = Math.max(a.y, c.y)
      const w = Math.min(a.right, c.right) - left
      const h = Math.min(a.bottom, c.bottom) - top
      if (w > 2 && h > 2) overlaps.push({ part, c, x: left + w / 2, y: top + h / 2 })
    }
  }
  const topmost = await onTop(overlaps.map(({ c, x, y }) => ({ sel: c.sel, idx: c.idx, x, y })))
  const covered = overlaps.filter((_, i) => topmost[i]).map(({ part, c }) => ({ ...part, under: c.sel }))
  return {
    covered: covered.slice(0, 20),
    measured: parts.length,
    chrome: chrome.length,
    chromeOnTopAtCentre: control.filter(Boolean).length,
    behindStage: overlaps.length - covered.length,
  }
}

const pageMetrics = async (page) => {
  const cdp = await page.context().newCDPSession(page)
  // Released memory shows only after a collection; the counters lag without one.
  await cdp.send('HeapProfiler.collectGarbage').catch(() => {})
  await cdp.send('Performance.enable')
  const { metrics } = await cdp.send('Performance.getMetrics')
  await cdp.detach()
  return {
    liveFrames: page.frames().length,
    ...Object.fromEntries(metrics.filter((m) => ['JSEventListeners', 'Nodes', 'JSHeapUsedSize'].includes(m.name)).map((m) => [m.name, m.value])),
  }
}

/**
 * Retire attempts against the store by callers that must not write it, then
 * the owner against a revision that is no longer current, and last the owner
 * at the current revision as the positive control (which retires the App, so
 * this runs at the very end).
 */
async function refusesUnauthorizedWrites(baseUrl, documentId) {
  const at = `${baseUrl}/api/documents/v2/documents/${encodeURIComponent(documentId)}`
  const auth = (bearer) => (bearer ? { authorization: `Bearer ${bearer}` } : {})
  const read = async () => {
    const r = await fetch(`${at}?schema=theorem-document%2F2`, { headers: auth(OWNER_TOKEN) })
    return { status: r.status, summary: (await r.json().catch(() => ({}))).summary }
  }
  const csrf = async (bearer) =>
    (await fetch(`${baseUrl}/api/chat/v1/bootstrap`, { headers: auth(bearer) }).catch(() => undefined))?.headers.get('x-csrf-token') ?? undefined
  const ownerCsrf = await csrf(OWNER_TOKEN)
  const before = await read()
  const revision = before.summary?.revision
  const retire = async (name, bearer, expected = revision) => {
    const key = `epg-live-retire-${name}`
    const r = await fetch(`${at}/retirements`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-csrf-token': (bearer && (await csrf(bearer))) || ownerCsrf || '',
        'idempotency-key': key,
        'if-match': `"${expected?.position}"`,
        ...auth(bearer),
      },
      body: JSON.stringify({ schema: 'theorem-document/2', idempotencyKey: key, documentId, expectedRevision: expected }),
    })
    const body = await r.json().catch(() => ({}))
    return { status: r.status, code: body.code, retired: body.document?.retired }
  }
  const attempts = {
    anonymous: await retire('anonymous', null),
    wrongToken: await retire('wrong-token', `epg-forged-${randomBytes(8).toString('hex')}`),
    readOnlyMember: await retire('reader', READER_TOKEN),
    otherTenant: await retire('outsider', OUTSIDER_TOKEN),
  }
  const stale =
    typeof revision?.position === 'number' && revision.position > 1
      ? await retire('owner-stale', OWNER_TOKEN, { ...revision, position: revision.position - 1 })
      : { status: null, reason: 'the App has one revision; there is no older one to name' }
  const after = await read()
  const unchanged =
    after.summary?.revision?.position === revision?.position &&
    after.summary?.revision?.contentDigest === revision?.contentDigest &&
    after.summary?.retired !== true
  const owner = await retire('owner', OWNER_TOKEN)
  return { ownerRead: before.status, revision, attempts, stale, unchanged, owner }
}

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
  const { runId, elapsedMs, timedOut, status, unsent } = attempt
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
    failedWrites: failedWritesOf(calls),
    providerDropped: dropped,
    unsent,
  }
  console.log(`turn ${name}: ${elapsedMs} ms, run ${runId}, operations ${report.turns[name].operations.join(', ')}`)
  return { runId, calls, apps, events }
}

/**
 * The selection a run was given with its ask: the runtime record the App
 * published for a pick, as the server admitted it beside the App's source.
 * Null when the ask carried no selection of that App.
 */
function admittedSelection(events, documentId) {
  const created = events.find((e) => e.sourceEventType === 'RUN.CREATED')
  for (const source of created?.payload?.scope?.admitted_inputs?.sources ?? []) {
    if (source.documentId !== documentId || !source.requestedSelection?.excerpt) continue
    try {
      return JSON.parse(source.requestedSelection.excerpt)?.selection?.state ?? null
    } catch {
      return null
    }
  }
  return null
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
      check(`LIVE.${name}-page-check-passed`, app.buildCheck === 'passed', { buildCheck: app.buildCheck })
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

    // --- The person: the Atlas on the stage, then a pick in the picture (A14).
    const failAll = (ids, reason) => ids.forEach((id) => check(id, false, { reason }))
    const A14_IDS = [
      'A17.no-default-chrome-before-a-pick',
      'A14.pick-opens-the-probe-on-the-picked-node',
      'A14.probe-matches-the-runtime-read-independently',
      'A14.probe-reaches-authored-source-in-the-app',
      'A14.source-span-correct',
      'A14.probe-clear-of-the-composer',
      'A14.stale-pick-reported',
      'A14.selection-attached-to-the-ask',
    ]
    let pickedNode = null
    if (!atlas) {
      failAll(['LIVE.atlas-stage-runs-its-newest-revision', 'LIVE.atlas-draws', 'LIVE.atlas-text-entry-fits', ...A14_IDS], 'the atlas turn wrote no App')
    } else {
    await expandNewest(page, atlas.title ?? report.apps.atlas?.storedTitle)
    await sleep(2500)
    await shot(page, 'live-04-atlas-stage-desktop-dark')
    report.user.atlasHost = await settledHostProblems(page)
    check('LIVE.atlas-stage-runs-its-newest-revision', report.user.atlasHost.problems.length === 0 && report.user.atlasHost.staging === 0, report.user.atlasHost)
    const atlasStaged = (await stagedApp(page))?.frame
    const atlasInk = atlasStaged ? await inkShare(page, atlasStaged) : 0
    check('LIVE.atlas-draws', atlasInk > 0.01, { atlasInk })
    const atlasOverflow = atlasStaged ? await overflowingInputs(atlasStaged) : undefined
    check('LIVE.atlas-text-entry-fits', atlasOverflow?.length === 0, { overflow: atlasOverflow ?? 'no staged App frame' })
    if (!atlasStaged) {
      failAll(A14_IDS, 'no staged Atlas frame')
    } else {
      // The stage shows the picture and nothing else until the person asks for more.
      const chromeBefore = await atlasStaged.evaluate(
        (sel) => ({ inspector: document.querySelectorAll(sel).length, network: document.querySelectorAll('[aria-label="Construction operator network"]').length }),
        INSPECTOR,
      )
      check('A17.no-default-chrome-before-a-pick', chromeBefore.inspector === 0 && chromeBefore.network === 0, chromeBefore)
      // A running clock moves every value; the person stops it first, with
      // Space on the picture, so what the probe shows can be compared.
      const atlasBefore = await inspectWorld(page, atlas.documentId)
      let paused = false
      if (atlasBefore?.data?.temporal?.playing) {
        await atlasStaged.locator(STAGE_CANVAS).first().focus().catch(() => {})
        await page.keyboard.press('Space')
        await sleep(500)
        paused = (await inspectWorld(page, atlas.documentId))?.data?.temporal?.playing === false
      }
      report.user.atlasPaused = { temporal: Boolean(atlasBefore?.data?.temporal), paused }
      const pick = await pickInThePicture(page, atlasStaged)
      await shot(page, 'live-05-atlas-picked')
      const read = await inspectWorld(page, atlas.documentId)
      const selected = read?.data?.selectedOutput ?? null
      const node = (read?.data?.nodes ?? []).find((n) => n.id === pick.probe?.node)
      const trace = (read?.data?.traces ?? []).find((t) => t.nodeId === pick.probe?.node)
      pickedNode = node ?? (pick.probe ? { id: pick.probe.node } : null)
      report.user.atlasPick = { pick, selected, node, trace, revision: read?.revision, telemetry: read?.data?.rendererTelemetry ?? null }
      check('A14.pick-opens-the-probe-on-the-picked-node', Boolean(pick.picked && selected && selected.nodeId === pick.probe.node), {
        picked: pick.picked,
        reason: pick.reason,
        probeNode: pick.probe?.node,
        selectedNode: selected?.nodeId,
      })
      // Read independently, through the frame bridge: the same node, the
      // same revision, its kind and label, and, with the clock stopped, the
      // same summary the probe shows.
      const summaryShown = trace?.summary ? pick.probe?.text.includes(trace.summary.slice(0, 40)) : null
      check(
        'A14.probe-matches-the-runtime-read-independently',
        Boolean(
          pick.picked &&
            node &&
            pick.probe.revision === selected?.revision &&
            selected?.revision === read?.revision &&
            pick.probe.text.includes(node.opType) &&
            (!node.label || pick.probe.text.includes(node.label)) &&
            (summaryShown !== false || !paused),
        ),
        { probeRevision: pick.probe?.revision, selectedRevision: selected?.revision, worldRevision: read?.revision, opType: node?.opType, label: node?.label, summaryShown, paused },
      )
      // The selected record's span, where the picked node is authored: it
      // names the source the probe shows, whole and unchanged.
      const spanOf = (sel, probe) =>
        sel?.sourceSpan && probe?.source
          ? {
              sourceId: sel.sourceSpan.sourceId,
              matchesProbe: sel.sourceSpan.sourceId === probe.sourceId,
              length: sel.sourceSpan.end - sel.sourceSpan.start === probe.source.length,
              sha: String(sel.sourceSpan.sourceSha256 ?? '').replace(/^sha256:/, '') === sha256Hex(probe.source),
            }
          : null
      let span = spanOf(selected, pick.probe)
      // Upstream to the first authored operator, by the probe's own input links.
      const walked = await walkToAuthoredSource(atlasStaged)
      await shot(page, 'live-05b-atlas-probe-source')
      const stored = await appSource(backend.baseUrl, atlas.documentId)
      const words = [...new Set((walked.probe?.source ?? '').match(/[A-Za-z_][A-Za-z0-9_]{3,}/g) ?? [])]
      const found = words.filter((w) => stored.source.includes(w))
      const coverage = words.length ? found.length / words.length : 0
      if (!span && walked.probe) {
        const again = await inspectWorld(page, atlas.documentId)
        span = spanOf(again?.data?.selectedOutput?.nodeId === walked.probe.node ? again.data.selectedOutput : null, walked.probe)
      }
      report.user.atlasSource = { path: walked.path, sourceId: walked.probe?.sourceId, bytes: walked.probe?.source?.length ?? 0, coverage, missing: words.filter((w) => !found.includes(w)).slice(0, 12), span }
      check('A14.probe-reaches-authored-source-in-the-app', Boolean(walked.probe?.source) && coverage >= 0.9 && squash(stored.source).length > 0, report.user.atlasSource)
      check('A14.source-span-correct', Boolean(span?.matchesProbe && span.length && span.sha), { span, reason: span ? undefined : 'no selected record carries a span for the authored node the probe reached' })
      const overlap = await chromeOverlap(page, atlasStaged, INSPECTOR)
      check('A14.probe-clear-of-the-composer', overlap.overlap === 0, overlap)
      // The clock runs again: the pick named a frame that is gone, and the
      // record says so rather than passing it off as current.
      if (paused) {
        await atlasStaged.locator(STAGE_CANVAS).first().focus().catch(() => {})
        await page.keyboard.press('Space')
      }
      await sleep(1500)
      const later = await inspectWorld(page, atlas.documentId)
      const moved = later?.data?.temporal?.tick !== read?.data?.temporal?.tick || later?.stateDigest !== read?.stateDigest
      report.user.atlasStale = { moved, status: later?.data?.selectedOutput?.status, tick: later?.data?.temporal?.tick }
      check(
        'A14.stale-pick-reported',
        moved ? later?.data?.selectedOutput?.status === 'stale-frame' : later?.data?.selectedOutput?.status === 'current',
        report.user.atlasStale,
      )
      // The person asks about it: the selection goes with the next ask.
      const askAbout = page.locator('[data-mounted-selection-cap] [data-ask-selection-btn]').first()
      const capShown = await askAbout.isVisible().catch(() => false)
      const capEnabled = capShown ? await askAbout.isEnabled().catch(() => false) : false
      const attached = capShown && (await askAbout.click({ timeout: 15_000 }).then(() => true).catch(() => false))
      await sleep(600)
      check('A14.selection-attached-to-the-ask', attached, { attached, capShown, capEnabled, selection: (await inspectWorld(page, atlas.documentId))?.data?.selectedOutput?.nodeId ?? null })
    }
    }

    // --- Turn 3: the person asks about what they picked. The agent reads the
    // pick from the running App and names what computed it.
    const explainTurn = await turn(view, backend.baseUrl, 'explain', ASK.explain)
    report.turns.explain.reply = await page.evaluate(() => {
      const messages = document.querySelectorAll('[data-role="assistant"], .aui-assistant-message-root')
      return (messages[messages.length - 1]?.textContent ?? '').slice(0, 1200)
    })
    const agentReads = explainTurn.calls
      .filter((c) => c.name === 'app.control' && c.args?.action === 'world.inspect')
      .map((c) => ({ documentId: c.args?.documentId ?? null, selected: worldOf(c.result)?.data?.selectedOutput?.nodeId ?? null, outcome: c.result?.outcome ?? null }))
    report.turns.explain.reads = agentReads
    // The agent sees the actual object either by reading the running App or
    // by the record the person's ask carried: the runtime's own selection,
    // admitted with the App's source. That record must be the one the
    // runtime reports, read independently: node, world, revision and digest.
    const pickRecord = report.user.atlasPick?.selected ?? null
    const given = admittedSelection(explainTurn.events, atlas?.documentId)
    const sameObject = (rec) =>
      Boolean(rec && pickRecord) &&
      ['nodeId', 'worldId', 'instanceId', 'revision', 'stateDigest'].every((k) => rec[k] !== undefined && rec[k] === pickRecord[k])
    // Negative control: the Instrument's ask carried no selection of the
    // Atlas, and a record naming another node does not match.
    const control = {
      instrumentAskCarriedNone: admittedSelection(instrumentTurn.events, atlas?.documentId) === null,
      otherNodeRefused: !sameObject(given && { ...given, nodeId: `${given.nodeId}-other` }),
    }
    check(
      'A18.agent-reads-the-selected-object',
      Boolean(pickedNode) &&
        control.instrumentAskCarriedNone &&
        control.otherNodeRefused &&
        (agentReads.some((r) => r.documentId === atlas?.documentId && r.selected === pickedNode.id) || (given?.nodeId === pickedNode.id && sameObject(given))),
      {
        picked: pickedNode?.id,
        reads: agentReads,
        given: given && { nodeId: given.nodeId, revision: given.revision, stateDigest: given.stateDigest, worldId: given.worldId },
        runtime: pickRecord && { nodeId: pickRecord.nodeId, revision: pickRecord.revision, stateDigest: pickRecord.stateDigest, worldId: pickRecord.worldId },
        control,
      },
    )
    const reply = report.turns.explain.reply
    check('A14.agent-names-what-computed-the-pick', Boolean(pickedNode) && [pickedNode.id, pickedNode.label, pickedNode.opType].some((w) => w && reply.includes(w)), {
      picked: pickedNode,
      reply: reply.slice(0, 400),
    })

    // --- Turn 4: reuse inside the running Instrument while the person keeps using it.
    const instrumentTitle = instrument?.title ?? report.apps.instrument?.storedTitle
    let instrumentFrame = null
    if (instrumentTitle) {
      await expandNewest(page, instrumentTitle)
      await sleep(2500)
      instrumentFrame = (await stagedApp(page))?.frame ?? null
    }
    const instrumentBefore = instrument ? await inspectWorld(page, instrument.documentId) : null
    report.user.instrumentBefore = { nodes: instrumentBefore?.data?.nodes?.map((n) => n.id), temporal: instrumentBefore?.data?.temporal, telemetry: instrumentBefore?.data?.rendererTelemetry }
    // Space on the stage stops and starts the one clock.
    const spaceToggles = async () => {
      if (!instrument || !instrumentFrame) return { toggled: false, reason: 'no staged Instrument' }
      const before = (await inspectWorld(page, instrument.documentId))?.data?.temporal?.playing
      await instrumentFrame.locator(STAGE_CANVAS).first().focus().catch(() => {})
      await page.keyboard.press('Space')
      await sleep(500)
      const after = (await inspectWorld(page, instrument.documentId))?.data?.temporal?.playing
      await page.keyboard.press('Space')
      await sleep(500)
      const restored = (await inspectWorld(page, instrument.documentId))?.data?.temporal?.playing
      return { before, after, restored, toggled: typeof before === 'boolean' && after === !before && restored === before }
    }
    report.user.instrumentSpace = await spaceToggles()
    check('A17.keyboard-space-toggles-the-clock', report.user.instrumentSpace.toggled, report.user.instrumentSpace)

    const runsBefore = view.runs.length
    const reusing = turn(view, backend.baseUrl, 'reuse', ASK.reuse)
    const during = []
    {
      const sent = Date.now()
      while (view.runs.length === runsBefore && Date.now() - sent < 90_000) await sleep(250)
      const runId = view.runs.at(-1)
      // While the agent works the person reads the clock and stops and starts
      // it; each reading is the running world's own, through the frame bridge.
      for (let i = 0; i < 12 && instrument; i++) {
        const status = runId ? await runStatus(backend.baseUrl, runId).catch(() => null) : null
        if (TERMINAL.has(status)) break
        const w = await inspectWorld(page, instrument.documentId)
        during.push({ at: Date.now() - sent, status, ok: w?.ok, tick: w?.data?.temporal?.tick ?? null, playing: w?.data?.temporal?.playing ?? null, revision: w?.revision })
        if (i === 2) during.push({ space: await spaceToggles() })
        await sleep(2500)
      }
    }
    const reuseTurn = await reusing
    report.user.duringReuse = during
    const ticks = during.filter((d) => typeof d.tick === 'number' && d.status && !TERMINAL.has(d.status)).map((d) => d.tick)
    check(
      'A18.person-operates-while-the-agent-works',
      ticks.length >= 2 && ticks.at(-1) > ticks[0] && during.some((d) => d.space?.toggled),
      { ticks, space: during.find((d) => d.space)?.space ?? null },
    )
    const WORLD_WRITES = /^world\.(set_params|prepare|activate|install_component|input)$/
    const liveWrites = reuseTurn.calls
      .filter((c) => c.name === 'app.control' && WORLD_WRITES.test(String(c.args?.action ?? '')))
      .map((c) => ({ action: c.args.action, documentId: c.args.documentId ?? null, ok: worldOf(c.result)?.ok ?? null, status: worldOf(c.result)?.status ?? c.result?.outcome ?? null }))
    report.turns.reuse.liveWrites = liveWrites
    check('A18.agent-extends-the-running-world-by-the-canonical-control', liveWrites.some((w) => w.ok === true && w.documentId === instrument?.documentId), { liveWrites })
    const changedInstrument = reuseTurn.apps.some((a) => a.documentId === instrument?.documentId)
    check('A18.reuse-kept-as-a-revision', changedInstrument, { apps: reuseTurn.apps })
    if (instrument) {
      const after = await appSource(backend.baseUrl, instrument.documentId)
      report.apps.instrumentAfterReuse = {
        storedRevision: after.revision,
        bytes: after.source.length,
        sourceSha256: createHash('sha256').update(after.source).digest('hex'),
      }
      await writeFile(join(EVIDENCE, 'instrument.after-reuse.source.txt'), after.source)
    }
    // Every write of the agent's that its check refused, across the run: the
    // App kept its last good revision on the stage.
    const failedWrites = Object.entries(report.turns).flatMap(([name, t]) => (t.failedWrites ?? []).map((w) => ({ turn: name, ...w })))
    report.failedWrites = failedWrites
    check('A18.last-good-kept-on-a-failed-source', failedWrites.length > 0 && failedWrites.every((w) => w.saved === false || w.lastGoodRevision !== null), {
      failedWrites,
      reason: failedWrites.length ? undefined : 'not exercised: no write of the agent failed its check in this run',
    })

    const RESTART_IDS = [
      'LIVE.changed-instrument-runs-its-newest-revision',
      'A15.reused-component-has-identity-and-version',
      'A15.parameter-changes-stay-independent',
      'LIVE.instrument-runs-after-reload',
      'A18.reopen-conversation-from-store',
      'A15.reuse-survives-a-fresh-process',
      'A15.checkpoint-matches-after-restart',
      'A19.device-loss-named-degradation',
      'A19.device-loss-recovers-drawing',
      'A19.device-loss-keeps-the-clock',
      'A19.one-renderer-per-canvas',
      'A19.backend-reported',
      'A19.no-per-frame-inference',
      'A19.close-releases-app-frames',
      'A19.close-releases-app-memory',
    ]
    if (!instrumentTitle || !instrument) {
      failAll(RESTART_IDS, 'the instrument turn wrote no App')
    } else {
      await expandNewest(page, instrumentTitle)
      await sleep(2500)
      report.user.instrumentAfterReuseHost = await settledHostProblems(page)
      check('LIVE.changed-instrument-runs-its-newest-revision', report.user.instrumentAfterReuseHost.problems.length === 0 && report.user.instrumentAfterReuseHost.staging === 0, report.user.instrumentAfterReuseHost)
      await shot(page, 'live-06-after-reuse')

      const reused = await inspectWorld(page, instrument.documentId)
      const components = reused?.data?.reusableComponents ?? []
      check('A15.reused-component-has-identity-and-version', components.length > 0 && components.every((c) => c.id && c.version), { components })

      // Independent instances: the person changes a number on a node the
      // Instrument shares with the Atlas; the Atlas keeps its own value.
      const atlasNow = atlas ? await inspectWorld(page, atlas.documentId) : null
      const atlasNodes = atlasNow?.data?.nodes ?? []
      const shared = (reused?.data?.nodes ?? [])
        .filter((n) => Object.keys(n.numbers ?? {}).length)
        .map((n) => ({ n, twin: atlasNodes.find((a) => a.id === n.id) ?? atlasNodes.find((a) => a.opType === n.opType) }))
        .find(({ n, twin }) => twin && Object.keys(n.numbers).some((k) => k in (twin.numbers ?? {})))
      if (!shared) {
        check('A15.parameter-changes-stay-independent', false, { reason: atlasNow?.ok ? 'no node of the Instrument shares a numeric parameter with the Atlas' : 'the Atlas is not running beside the Instrument', atlas: atlasNow?.status })
      } else {
        const key = Object.keys(shared.n.numbers).find((k) => k in shared.twin.numbers)
        const value = shared.n.numbers[key] * 1.25 + 0.01
        const set = await operateWorld(page, instrument.documentId, { action: 'set_params', nodeId: shared.n.id, params: { [key]: value } })
        const inst = (await inspectWorld(page, instrument.documentId))?.data?.nodes?.find((n) => n.id === shared.n.id)?.numbers?.[key]
        const twinAfter = (await inspectWorld(page, atlas.documentId))?.data?.nodes?.find((n) => n.id === shared.twin.id)?.numbers?.[key]
        const independent = { node: shared.n.id, twin: shared.twin.id, key, set: set?.ok, instrument: inst, wanted: value, atlasBefore: shared.twin.numbers[key], atlasAfter: twinAfter }
        // The person puts the number back, so the checkpoint compared across
        // the restart below is the world the agent wrote, not this probe.
        const restore = await operateWorld(page, instrument.documentId, { action: 'set_params', nodeId: shared.n.id, params: { [key]: shared.n.numbers[key] } })
        report.user.independentParams = { ...independent, restored: restore?.ok ?? null }
        check('A15.parameter-changes-stay-independent', set?.ok === true && Math.abs(inst - value) < 1e-9 && twinAfter === shared.twin.numbers[key], independent)
      }
      const SEEK = 40
      const seek = await operateWorld(page, instrument.documentId, { action: 'seek', tick: SEEK })
      const live = {
        nodes: (reused?.data?.nodes ?? []).map((n) => n.id).sort(),
        components: components.map((c) => `${c.id}@${c.version}`).sort(),
        seek: { ok: seek?.ok, status: seek?.status, tick: seek?.data?.temporal?.tick, digest: seek?.data?.temporal?.committedStateDigest ?? null, checkpoint: seek?.data?.temporal?.checkpointDigest ?? null },
      }
      report.user.instrumentLive = live

      const conversationPath = new URL(page.url()).pathname
      report.conversationPath = conversationPath
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.waitForSelector(COMPOSER, { timeout: 120_000 })
      await sleep(4000)
      await expandNewest(page, instrumentTitle)
      await sleep(2500)
      // After a reload the App is checked again before it runs; wait for it to
      // draw, within a bound, and record how long that took.
      const reloadStarted = Date.now()
      let reloadedInk = 0
      while (Date.now() - reloadStarted < 90_000) {
        const reloaded = (await stagedApp(page))?.frame
        reloadedInk = reloaded ? await inkShare(page, reloaded) : 0
        if (reloadedInk > 0.005) break
        await sleep(1500)
      }
      check('LIVE.instrument-runs-after-reload', reloadedInk > 0.005, { reloadedInk, drawnAfterMs: reloadedInk > 0.005 ? Date.now() - reloadStarted : null })
      await shot(page, 'live-07-instrument-after-reload')
      await view.context.close()

      // --- A fresh server process on the same store, and a fresh browser
      // with nothing local: the conversation, the reuse and the clock's
      // checkpoint all come back from what was written.
      await backend.stop()
      backend = await spawnBackend(work, backend.port)
      const fresh = await newPage(browser, ui.baseUrl, { path: conversationPath })
      check('A18.reopen-conversation-from-store', new URL(fresh.page.url()).pathname === conversationPath, { conversationPath, at: new URL(fresh.page.url()).pathname })
      await sleep(3000)
      await expandNewest(fresh.page, instrumentTitle)
      // A cold process and a browser with nothing cached check the App again
      // before it stages; wait for its world within a bound and record how
      // long that took, as the reload check does.
      const restartStarted = Date.now()
      let reopened = null
      while (Date.now() - restartStarted < 120_000) {
        reopened = await inspectWorld(fresh.page, instrument.documentId)
        if (reopened?.ok === true) break
        await sleep(1500)
      }
      report.user.instrumentStagedAfterRestartMs = reopened?.ok === true ? Date.now() - restartStarted : null
      const reSeek = await operateWorld(fresh.page, instrument.documentId, { action: 'seek', tick: SEEK })
      const back = {
        nodes: (reopened?.data?.nodes ?? []).map((n) => n.id).sort(),
        components: (reopened?.data?.reusableComponents ?? []).map((c) => `${c.id}@${c.version}`).sort(),
        seek: { ok: reSeek?.ok, tick: reSeek?.data?.temporal?.tick, digest: reSeek?.data?.temporal?.committedStateDigest ?? null, checkpoint: reSeek?.data?.temporal?.checkpointDigest ?? null },
      }
      report.user.instrumentAfterRestart = back
      check(
        'A15.reuse-survives-a-fresh-process',
        reopened?.ok === true && live.components.length > 0 && JSON.stringify(back.nodes) === JSON.stringify(live.nodes) && JSON.stringify(back.components) === JSON.stringify(live.components),
        { live: { nodes: live.nodes, components: live.components }, back: { nodes: back.nodes, components: back.components } },
      )
      check('A15.checkpoint-matches-after-restart', Boolean(live.seek.digest) && back.seek.digest === live.seek.digest && back.seek.tick === SEEK, { live: live.seek, back: back.seek })
      await shot(fresh.page, 'live-08-instrument-after-restart')

      // --- Device loss on the reopened Instrument: the browser takes its GL
      // contexts and gives them back; the stage names the loss while it
      // lasts, draws again after, and the clock keeps its place.
      const frame = (await stagedApp(fresh.page))?.frame
      if (!frame) {
        failAll(RESTART_IDS.filter((id) => id.startsWith('A19.')), 'no staged Instrument after the restart')
      } else {
        let w = await inspectWorld(fresh.page, instrument.documentId)
        if (w?.data?.temporal && !w.data.temporal.playing) {
          await frame.locator(STAGE_CANVAS).first().focus().catch(() => {})
          await fresh.page.keyboard.press('Space')
          await sleep(500)
          w = await inspectWorld(fresh.page, instrument.documentId)
        }
        const drawingBefore = await stillDrawing(fresh.page, frame)
        const tickBefore = w?.data?.temporal?.tick ?? null
        const lost = await frame.evaluate(async () => {
          const contexts = (globalThis.__epgGl ?? []).filter((gl) => !gl.isContextLost())
          const exts = contexts.map((gl) => gl.getExtension('WEBGL_lose_context')).filter(Boolean)
          globalThis.__epgLost = exts
          for (const ext of exts) ext.loseContext()
          await new Promise((r) => setTimeout(r, 600))
          return {
            contexts: contexts.length,
            canvases: document.querySelectorAll('canvas').length,
            owned: contexts.filter((gl) => (globalThis.__epgLossListeners?.get(gl.canvas) ?? 0) > 0).length,
            wasLost: contexts.length > 0 && contexts.every((gl) => gl.isContextLost()),
          }
        })
        const duringLoss = (await inspectWorld(fresh.page, instrument.documentId))?.data?.rendererTelemetry ?? null
        await frame.evaluate(async () => {
          for (const ext of globalThis.__epgLost ?? []) ext.restoreContext()
          await new Promise((r) => setTimeout(r, 2500))
        })
        const afterRead = await inspectWorld(fresh.page, instrument.documentId)
        const restoredEach = await frame.evaluate(() => (globalThis.__epgGl ?? []).map((gl) => ({ ...globalThis.__epgGlFate?.get(gl), owned: (globalThis.__epgLossListeners?.get(gl.canvas) ?? 0) > 0, restored: !gl.isContextLost() })))
        // Every context a live renderer holds must come back, not only the one the shown view samples.
        const ownedRestored = restoredEach.some((e) => e.owned) && restoredEach.filter((e) => e.owned).every((e) => e.restored)
        const afterLoss = afterRead?.data?.rendererTelemetry ?? null
        const drawingAfter = await stillDrawing(fresh.page, frame)
        const inkAfter = await inkShare(fresh.page, frame)
        const tickAfter = afterRead?.data?.temporal?.tick ?? null
        report.resources = { deviceLoss: { ...lost, duringLoss, afterLoss, drawingBefore, drawingAfter, inkAfter, tickBefore, tickAfter, ownedRestored, each: restoredEach } }
        check('A19.device-loss-named-degradation', lost.wasLost && Boolean(duringLoss?.deviceLost === true || duringLoss?.degradedReason), report.resources.deviceLoss)
        // drawingBefore is the positive control: the comparison sees motion at all.
        check('A19.device-loss-recovers-drawing', lost.wasLost && ownedRestored && drawingBefore && drawingAfter && inkAfter > 0.005 && afterLoss?.deviceLost !== true, report.resources.deviceLoss)
        check('A19.device-loss-keeps-the-clock', typeof tickBefore === 'number' && tickAfter > tickBefore, { tickBefore, tickAfter })
        // A shown canvas is a 2D compositor; the renderer behind it holds its
        // scene device and, for ASCII, a glyph device on canvases of its own.
        // A live context no renderer listens on is one a disposed renderer
        // left behind; more than two per shown canvas is a duplicate renderer.
        check('A19.one-renderer-per-canvas', lost.owned >= 1 && lost.contexts === lost.owned && lost.owned <= 2 * lost.canvases, { ...lost, leaked: lost.contexts - lost.owned })
        check('A19.backend-reported', Boolean(afterLoss?.engine && afterLoss?.backend), { telemetry: afterLoss })

        // No inference per frame: the clock runs and the page asks nothing of the API.
        const quietFrom = Date.now()
        const tickQuiet = (await inspectWorld(fresh.page, instrument.documentId))?.data?.temporal?.tick
        await sleep(5000)
        const tickQuietAfter = (await inspectWorld(fresh.page, instrument.documentId))?.data?.temporal?.tick
        const posts = fresh.network.filter((n) => n.at >= quietFrom && n.method !== 'GET')
        report.resources.idle = { ticks: [tickQuiet, tickQuietAfter], posts }
        check('A19.no-per-frame-inference', tickQuietAfter > tickQuiet && posts.length === 0, report.resources.idle)

        // Leaving the conversation lets the App frames and their memory go.
        const withApps = await pageMetrics(fresh.page)
        await fresh.page.goto(`${ui.baseUrl}/`, { waitUntil: 'domcontentloaded' })
        await fresh.page.waitForSelector(COMPOSER)
        await sleep(2000)
        const closed = await pageMetrics(fresh.page)
        const stillRunning = await runningOnPage(fresh.page)
        report.resources.close = { withApps, closed, stillRunning }
        check('A19.close-releases-app-frames', closed.liveFrames < withApps.liveFrames && stillRunning.length === 0, report.resources.close)
        check('A19.close-releases-app-memory', closed.JSHeapUsedSize < withApps.JSHeapUsedSize, report.resources.close)
      }
      await fresh.context.close()

      // --- A17: the agent's Apps across viewports, themes, motion and input.
      const variants = [
        { name: 'desktop-light', viewport: { width: 1440, height: 900 }, colorScheme: 'light' },
        { name: 'mobile-dark', viewport: { width: 390, height: 844 }, colorScheme: 'dark', isMobile: true, hasTouch: true },
        { name: 'mobile-light-reduced-motion', viewport: { width: 390, height: 844 }, colorScheme: 'light', isMobile: true, hasTouch: true, reducedMotion: 'reduce' },
      ]
      report.variants = {}
      for (const v of variants) {
        const seen = await newPage(browser, ui.baseUrl, { ...v, path: conversationPath })
        const out = (report.variants[v.name] = {})
        for (const [name, app] of [['atlas', atlas], ['instrument', instrument]]) {
          if (!app) continue
          await expandNewest(seen.page, app.title ?? report.apps[name]?.storedTitle)
          await sleep(3000)
          const f = (await stagedApp(seen.page))?.frame
          await shot(seen.page, `live-${v.name}-${name}`)
          if (!f) {
            out[name] = { reason: 'no staged App frame' }
            continue
          }
          const r = { ink: await inkShare(seen.page, f) }
          r.reducedMotion = await f.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
          r.horizontalScroll = await seen.page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
          r.overflow = await overflowingInputs(f)
          r.underChrome = await appUnderChrome(seen.page, f)
          // Keyboard: focus the picture and press Enter; the inspector opens.
          const canvas = f.locator(STAGE_CANVAS).first()
          if (await canvas.count()) {
            await canvas.focus()
            await seen.page.keyboard.press('Enter')
            await sleep(700)
            r.enterOpensInspector = (await f.locator(INSPECTOR).count()) > 0
            await seen.page.keyboard.press('Escape').catch(() => {})
            await sleep(300)
            if (v.hasTouch) {
              // A tap is a click: it selects what is under it, or the subject,
              // and the host shows that selection. A double tap is the
              // double-click: it opens the operator probe on the output there.
              // Only points where the picture is what a finger lands on: the
              // App's own captions may sit over part of its stage.
              const points = await pictureTouchPoints(seen.page, f, f.locator(STAGE_CANVAS))
              r.touchPoints = points.length
              const first = points[0]
              if (first) {
                await seen.page.touchscreen.tap(first.x, first.y)
                await sleep(700)
                r.touchSelects = (await seen.page.locator('[data-mounted-selection-cap]').count()) > 0
                r.doubleTapTried = []
                for (const at of points.slice(0, 6)) {
                  await seen.page.touchscreen.tap(at.x, at.y)
                  await sleep(90)
                  await seen.page.touchscreen.tap(at.x, at.y)
                  await sleep(900)
                  const sel = (await inspectWorld(seen.page, app.documentId))?.data?.selectedOutput ?? null
                  // What the stage said about that point, when it opened no probe.
                  const said = await f.locator('[role="status"]').allInnerTexts().catch(() => [])
                  const probes = await f.locator(PROBE).count()
                  r.doubleTapTried.push({ ...at, probes, pick: sel?.nodeId ?? null, said: said.map((t) => t.trim()).filter(Boolean).slice(0, 3) })
                  r.doubleTapProbes = probes > 0 && Boolean(sel?.nodeId)
                  r.doubleTapPick = sel?.nodeId ?? null
                  if (r.doubleTapProbes) break
                }
              }
            }
          } else {
            r.enterOpensInspector = false
            r.reason = 'the App draws no procedural stage canvas'
          }
          out[name] = r
          check(`A17.${v.name}-${name}-draws`, r.ink > 0.005, { ink: r.ink })
          check(`A17.${v.name}-${name}-keyboard-opens-the-inspector`, r.enterOpensInspector === true, r)
          if (v.hasTouch) check(`A17.${v.name}-${name}-touch-selects`, r.touchSelects === true, r)
          if (v.hasTouch) check(`A17.${v.name}-${name}-double-tap-opens-the-probe`, r.doubleTapProbes === true, r)
          check(`A17.${v.name}-${name}-no-horizontal-scroll`, r.horizontalScroll <= 1, { horizontalScroll: r.horizontalScroll })
          check(`A17.${v.name}-${name}-reduced-motion-honoured`, r.reducedMotion === (v.reducedMotion === 'reduce'), { reducedMotion: r.reducedMotion })
          check(`A17.${v.name}-${name}-text-and-controls-clear-of-chrome`, r.underChrome.covered.length === 0 && r.underChrome.measured > 0 && r.underChrome.chromeOnTopAtCentre > 0, r.underChrome)
          check(`A17.${v.name}-${name}-text-entry-fits`, r.overflow.length === 0, { overflow: r.overflow })
        }
        await seen.context.close()
      }
    }

    // Positive controls for the geometry checks: each sees a fault it is meant to see.
    {
      const probe = await browser.newPage({ viewport: { width: 390, height: 844 } })
      await probe.setContent('<body style="margin:0"><input style="width:600px"><p style="width:900px">wide</p></body>')
      const caught = await overflowingInputs(probe.mainFrame())
      const scroll = await probe.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      check('LIVE.positive-control-overflow-is-seen', caught.length === 1 && scroll > 1, { caught, scroll })
      await probe.close()
    }

    // --- Last of all: writes the store must refuse, and the owner's own
    // current-revision write as the positive control (it retires the App).
    if (instrument) {
      const writes = await refusesUnauthorizedWrites(backend.baseUrl, instrument.documentId)
      report.writes = writes
      const denied = Object.values(writes.attempts).every((a) => [401, 403, 404].includes(a.status))
      check('A18.unauthorized-writes-refused', denied && writes.unchanged, writes)
      check('A18.stale-write-refused', [409, 412].includes(writes.stale.status), { stale: writes.stale })
      check('A18.owner-write-positive-control', writes.owner.status >= 200 && writes.owner.status < 300, { owner: writes.owner })
    } else {
      failAll(['A18.unauthorized-writes-refused', 'A18.stale-write-refused', 'A18.owner-write-positive-control'], 'the instrument turn wrote no App')
    }
    report.pageProblems = view.problems.slice(0, 40)
  } finally {
    report.finishedAt = new Date().toISOString()
    report.failed = failed
    await writeFile(join(EVIDENCE, 'report.json'), JSON.stringify(report, null, 2))
    await Promise.race([browser?.close().catch(() => {}), sleep(15_000)])
    if (ui) await writeFile(join(EVIDENCE, 'vite.log'), ui.logs()).catch(() => {})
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
