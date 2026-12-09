// SOURCING: node:http, node:child_process and playwright-core (already a
// devDependency); a scripted chat-completions double has no upstream model.
//
// EPG 1.0 mounted acceptance (A14, A15, A17, A18, A19, A20 mounted rows).
//
//   THEOREM_RUN_EPG_MOUNTED=1 [EPG_SERVER_BIN=<rustyred-thg-server>] \
//     node scripts/e2e/expressive-grammar.mjs
//
// The real application, end to end: an isolated authenticated store
// (rustyred-thg-server, embedded, bearer tokens, tenant allowlist), the real
// UI under Vite, Google Chrome, and the native authoring path: the agent turn
// loop calls `write_app`, `patch_app` and `app__control` exactly as it would
// for a real model. Only the model is scripted: an OpenAI-compatible server
// that answers each turn with a fixed sequence of tool calls, so the run is
// repeatable. The Apps it writes are ordinary authored source
// (scripts/e2e/expressive-grammar/*.tsx), built and checked by the person's
// page and kept in the store. Nothing is loaded through a story route.
//
// Writes report.json and screenshots to EPG_EVIDENCE_DIR (default
// $TMPDIR/epg-mounted-<time>). Exits non-zero when any check fails.
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import {
  ATLAS_TITLE,
  BROKEN_EXTENSIONS,
  INSTRUMENT_TITLE,
  atlasHtml,
  durableExtensions,
  instrumentHtml,
} from './expressive-grammar/sources.mjs'

if (process.env.THEOREM_RUN_EPG_MOUNTED !== '1') {
  console.log('NOT RUN: set THEOREM_RUN_EPG_MOUNTED=1 to run the mounted EPG acceptance.')
  process.exit(0)
}

const FRONTEND_ROOT = resolve(import.meta.dirname, '../..')
// Built from the Theorem repository with
//   cargo build --manifest-path rustyredcore_THG/Cargo.toml --locked -p rustyred-thg-server --bin rustyred-thg-server
// at a revision that carries `patch_app` in the conversation App operations.
const SERVER_BIN =
  process.env.EPG_SERVER_BIN ?? join(process.env.HOME ?? tmpdir(), 'epg-evidence', 'bin', 'rustyred-thg-server')
const CHROME =
  process.env.EPG_CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const EVIDENCE =
  process.env.EPG_EVIDENCE_DIR ??
  join(process.env.HOME ?? tmpdir(), 'epg-evidence', `mounted-${new Date().toISOString().replace(/[:.]/g, '-')}`)
const TENANT = 'epg-mounted'
const OWNER_TOKEN = `epg-owner-${randomBytes(8).toString('hex')}`
// A18 "unauthorized writes refused": a read-only member of the tenant and a
// writer for another tenant, both held by the same server.
const READER_TOKEN = `epg-reader-${randomBytes(8).toString('hex')}`
const OUTSIDER_TOKEN = `epg-outsider-${randomBytes(8).toString('hex')}`
const MODEL = 'epg-scripted-v1'

/** The person's asks, one per turn; the scripted model keys on their first words. */
const ASK = {
  atlas: 'Build the atlas of motion: simulated trajectories binned into a density relief.',
  instrument: 'Build the living instrument: a Gray-Scott field on one clock with shaded and ASCII views.',
  reuse:
    'Reuse the atlas density lines and relief inside the running instrument, keep it after reload, and show me tick 40.',
  reopen: 'Reopened: check the instrument kept the reuse and is at the same state at tick 40.',
}
const REUSE_TICK = 40
const OPERATION_KEY = 'epg-reuse-activate'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------
const report = {
  schema: 'theorem.epg-mounted-report/1',
  startedAt: new Date().toISOString(),
  oracleClass: 'mounted-product-e2e-scripted-provider',
  server: { bin: SERVER_BIN, revision: process.env.EPG_SERVER_REVISION ?? null },
  checks: [],
  turns: {},
  user: {},
  screenshots: [],
  resources: {},
  negativeControls: {},
}
const failed = []
function check(id, passed, detail = {}) {
  report.checks.push({ id, passed: Boolean(passed), ...detail })
  console.log(`${passed ? 'PASS' : 'FAIL'} ${id}${Object.keys(detail).length ? `  ${JSON.stringify(detail).slice(0, 300)}` : ''}`)
  if (!passed) failed.push(id)
}

// ---------------------------------------------------------------------------
// The scripted model
// ---------------------------------------------------------------------------
const text = (m) =>
  typeof m?.content === 'string'
    ? m.content
    : (m?.content ?? []).map((p) => p.text ?? '').join('')

/** The parsed JSON somewhere in a tool message. */
function parsed(message) {
  const raw = text(message)
  try {
    return JSON.parse(raw)
  } catch {
    const start = raw.indexOf('{')
    if (start < 0) return { raw }
    try {
      return JSON.parse(raw.slice(start))
    } catch {
      return { raw }
    }
  }
}

/** The first value under `key` anywhere inside `value`. */
function find(value, key) {
  if (!value || typeof value !== 'object') return undefined
  if (Object.hasOwn(value, key)) return value[key]
  for (const inner of Object.values(value)) {
    const found = find(inner, key)
    if (found !== undefined) return found
  }
  return undefined
}
/** An `app__control` world result: `{ ok, status, data, ... }`. */
const worldOf = (result) => find(result, 'world') ?? result

function startScriptedModel() {
  const calls = []
  const state = { atlas: {}, instrument: {}, reuse: {}, reopen: {} }
  const toolCall = (name, args) => ({
    role: 'assistant',
    content: null,
    tool_calls: [
      { id: `call-${calls.length}`, type: 'function', function: { name, arguments: JSON.stringify(args) } },
    ],
  })
  const say = (content) => ({ role: 'assistant', content })

  function reply({ messages = [], tools = [] }) {
    const offered = tools.map((t) => t.function?.name ?? t.name).filter(Boolean)
    if (!offered.length) {
      // Title and classifier side requests carry no tools.
      const system = messages.filter((m) => m.role === 'system').map(text).join('\n')
      return say(/title/i.test(system) ? 'Expressive grammar' : JSON.stringify({ offload: false, skip: true }))
    }
    const control = offered.find((n) => /^app(_|__|\.)control$/.test(n))
    // The turn's ask is the last person message carrying one of the asks; the
    // host may add its own user-role messages after it (a repair request after
    // a refused candidate), which belong to the same turn.
    const isAsk = (m) => m.role === 'user' && Object.values(ASK).some((a) => text(m).includes(a))
    const last = messages.findLastIndex(isAsk)
    const asked = last < 0 ? '' : text(messages[last])
    const hostNotes = messages.slice(last + 1).filter((m) => m.role === 'user').map((m) => text(m).slice(0, 600))
    const results = messages.slice(last + 1).filter((m) => m.role === 'tool').map(parsed)
    const step = results.length
    const prev = results.at(-1)

    if (asked.includes(ASK.atlas)) {
      if (step === 0) return toolCall('write_app', { title: ATLAS_TITLE, html: atlasHtml() })
      state.atlas.write = prev
      return say(`The atlas is written (document ${find(prev, 'documentId')}).`)
    }
    if (asked.includes(ASK.instrument)) {
      if (step === 0) return toolCall('write_app', { title: INSTRUMENT_TITLE, html: instrumentHtml() })
      state.instrument.write = prev
      return say(`The instrument is written (document ${find(prev, 'documentId')}).`)
    }

    const atlas = find(state.atlas.write, 'documentId')
    const instrument = find(state.instrument.write, 'documentId')
    if (asked.includes(ASK.reuse)) {
      const s = state.reuse
      const ctl = (documentId, action, rest = {}) => toolCall(control, { documentId, action, ...rest })
      const lineEdit = (threshold, expectedRevision, operationKey) =>
        ctl(atlas, 'world.set_params', {
          nodeId: 'lines',
          params: { threshold },
          expectedRevision,
          writeSet: ['lines'],
          ...(operationKey && { operationKey }),
        })
      // One entry per model step: each reads what the last tool returned.
      const steps = [
        // patch_app is shelved in this catalog: load it the way a model would.
        () => toolCall('search_tools', { query: 'patch_app incremental App module edit' }),
        () => {
          s.search = { found: JSON.stringify(prev ?? {}).includes('patch_app') }
          // The gateway loads an on-request tool by exact name.
          return toolCall('describe', { tool_name: 'patch_app' })
        },
        () => {
          s.search.described = JSON.stringify(prev ?? {}).slice(0, 400)
          s.search.offeredAfter = offered.includes('patch_app')
          // A candidate that cannot build: the page must refuse it.
          return toolCall('patch_app', {
            documentId: instrument,
            revision: find(state.instrument.write, 'revision'),
            upserts: [{ path: 'extensions.ts', source: BROKEN_EXTENSIONS }],
          })
        },
        () => {
          s.broken = prev
          s.repairRequest = hostNotes
          return ctl(atlas, 'world.inspect')
        },
        () => {
          s.atlasInspect = prev
          s.baseRevision = Number(worldOf(prev).revision)
          return lineEdit(0.5, s.baseRevision, 'epg-atlas-level')
        },
        () => {
          s.edit = prev
          // The same node again, fenced on the revision the first edit moved past.
          return lineEdit(0.62, s.baseRevision, 'epg-atlas-level-2')
        },
        () => {
          s.staleEdit = prev
          // The first edit replayed under its own key is not applied twice.
          return lineEdit(0.5, s.baseRevision, 'epg-atlas-level')
        },
        () => {
          s.replay = prev
          return ctl(atlas, 'world.extract_component', {
            opType: 'density-lines',
            name: 'Density lines',
            version: '1.0.0',
            nodeIds: ['norm', 'lines'],
            inputs: { density: { node: 'norm', port: 'field' } },
            outputs: { field: { node: 'norm', port: 'field' }, lines: { node: 'lines', port: 'contour' } },
            parameters: { level: { node: 'lines', port: 'threshold' }, ceiling: { node: 'norm', port: 'domain' } },
          })
        },
        () => {
          s.graphComponent = prev
          return ctl(atlas, 'world.extract_component', {
            opType: 'atlas.relief',
            name: 'Field relief',
            description: 'Raises a unit field into a lattice relief with its isoline and glyphs.',
            version: '1.0.0',
          })
        },
        () => {
          s.reliefComponent = prev
          return ctl(instrument, 'world.inspect')
        },
        () => {
          s.instrumentInspect = prev
          return ctl(instrument, 'world.install_component', { component: worldOf(s.graphComponent).data.component })
        },
        () => {
          s.installGraph = prev
          return ctl(instrument, 'world.install_component', { component: worldOf(s.reliefComponent).data.component })
        },
        () => {
          s.installRelief = prev
          s.plan = {
            targetSlot: 'reuse',
            touchedNodeIds: ['density', 'relief', 'scene'],
            addNodes: [
              {
                id: 'density',
                opType: worldOf(s.installGraph).data.opType,
                family: 'FIELD',
                label: 'Density lines',
                params: { ceiling: [0, 0.35], level: 0.5 },
              },
              {
                id: 'relief',
                opType: worldOf(s.installRelief).data.opType,
                family: 'GEOMETRY',
                label: 'Field relief',
                params: { height: 1.6, glyphFloor: 0.2 },
              },
            ],
            addEdges: [
              ['rd', 'v', 'density', 'density'],
              ['density', 'field', 'relief', 'field'],
              ['density', 'lines', 'relief', 'contour'],
              ['relief', 'geometry', 'scene', 'g1'],
            ].map(([fromNode, fromPort, toNode, toPort]) => ({
              id: `${fromNode}.${fromPort}->${toNode}.${toPort}`,
              fromNode,
              fromPort,
              toNode,
              toPort,
            })),
          }
          return ctl(instrument, 'world.prepare', { plan: s.plan })
        },
        () => {
          s.prepare = prev
          return ctl(instrument, 'world.activate', { preparedId: worldOf(prev).preparedId, operationKey: OPERATION_KEY })
        },
        () => {
          s.activate = prev
          return ctl(instrument, 'world.advance', { ticks: 12 })
        },
        () => {
          s.advance = prev
          return ctl(instrument, 'world.seek', { tick: REUSE_TICK })
        },
        () => {
          s.seek = prev
          return toolCall('patch_app', {
            documentId: instrument,
            revision: find(state.instrument.write, 'revision'),
            upserts: [
              {
                path: 'extensions.ts',
                source: durableExtensions({
                  packages: [worldOf(s.graphComponent).data.component, worldOf(s.reliefComponent).data.component],
                  plan: s.plan,
                  operationKey: OPERATION_KEY,
                }),
              },
            ],
          })
        },
        () => {
          s.durable = prev
          return say(
            `Reused the atlas density lines and relief in the running instrument; at tick ${REUSE_TICK} its state digest is ${find(worldOf(s.seek), 'checkpointDigest')}. The broken candidate was refused and the extension is now in its source.`,
          )
        },
      ]
      return (steps[step] ?? steps.at(-1))()
    }
    if (asked.includes(ASK.reopen)) {
      const s = state.reopen
      if (step === 0) return toolCall(control, { documentId: instrument, action: 'world.inspect' })
      if (step === 1) {
        s.inspect = prev
        return toolCall(control, { documentId: instrument, action: 'world.seek', tick: REUSE_TICK })
      }
      s.seek = prev
      return say(`After reopening, tick ${REUSE_TICK} has digest ${find(worldOf(prev), 'checkpointDigest')}.`)
    }
    return say('ok')
  }

  const server = http.createServer(async (req, res) => {
    const chunks = []
    for await (const c of req) chunks.push(c)
    let body
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      res.writeHead(400).end()
      return
    }
    const message = reply(body)
    calls.push({
      at: new Date().toISOString(),
      tools: (body.tools ?? []).map((t) => t.function?.name ?? t.name),
      lastUser: text((body.messages ?? []).findLast((m) => m.role === 'user')).slice(0, 160),
      reply: message.tool_calls
        ? { tool: message.tool_calls[0].function.name, args: JSON.parse(message.tool_calls[0].function.arguments).action ?? null }
        : { say: String(message.content).slice(0, 200) },
    })
    const payload = JSON.stringify({
      id: `chatcmpl-epg-${calls.length}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: body.model ?? MODEL,
      choices: [{ index: 0, message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    })
    res.writeHead(200, { 'content-type': 'application/json' }).end(payload)
  })
  return new Promise((done) =>
    server.listen(0, '127.0.0.1', () =>
      done({
        url: `http://127.0.0.1:${server.address().port}`,
        calls,
        state,
        close: () => new Promise((r) => server.close(() => r())),
      }),
    ),
  )
}

// ---------------------------------------------------------------------------
// The store and the UI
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

async function spawnBackend(dataDir, modelUrl) {
  const port = await freePort()
  const manifest = join(dataDir, 'offline-search.jsonl')
  await writeFile(manifest, '')
  const models = join(dataDir, 'models.json')
  await writeFile(
    models,
    JSON.stringify({
      models: {
        openai: {
          [MODEL]: {
            provider: 'openai',
            model_id: MODEL,
            request_shape: 'openai_chat_completions',
            context_window: 262144,
            max_output_tokens: 8192,
            sampling: { temperature: 0, top_p: 1 },
            endpoint: modelUrl,
            credential_ref: 'env:EPG_E2E_MODEL_KEY',
            native_tools: true,
            supports_streaming: false,
            accepts_images: true,
          },
        },
      },
    }),
  )
  const baseUrl = `http://127.0.0.1:${port}`
  const backend = await spawnUntilReady(
    'rustyred-thg-server',
    SERVER_BIN,
    [],
    {
      env: {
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
        RUSTY_RED_SESSION_SIGNING_KEY_HEX: randomBytes(32).toString('hex'),
        THEOREM_PUBLICATION_SIGNING_KEY_HEX: randomBytes(32).toString('hex'),
        RUSTYWEB_SEARCH_PROVIDERS: 'offline',
        RUSTYWEB_OFFLINE_SEARCH_MANIFEST: manifest,
        THEOREM_MODELS_JSON: models,
        THEOREMWEB_CHAT_MODEL: `openai/${MODEL}`,
        EPG_E2E_MODEL_KEY: 'fixture-credential-not-a-secret',
        THEOREM_DISABLE_KEYCHAIN: '1',
        RUST_LOG: 'warn',
      },
    },
    `${baseUrl}/ready`,
    90_000,
  )
  return { ...backend, baseUrl }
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

// ---------------------------------------------------------------------------
// The browser
// ---------------------------------------------------------------------------
const COMPOSER = '[data-appearance-part="composer"] .ProseMirror, .ProseMirror[contenteditable="true"]'
const SEND = 'button.aui-composer-send, button[aria-label*="Send" i]'

async function newPage(browser, ui, { path = '/', viewport = { width: 1440, height: 900 }, colorScheme = 'dark', reducedMotion = 'no-preference', isMobile = false, hasTouch = false } = {}) {
  const context = await browser.newContext({ viewport, colorScheme, reducedMotion, isMobile, hasTouch, deviceScaleFactor: 1 })
  // Fault injection for A19: every GL context a frame creates is kept where the
  // run can lose and restore it, as a GPU reset would. No product code changes.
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
    // A canvas whose owner still listens for loss is one a renderer holds; a
    // disposed renderer (React's development double mount makes one) has let go.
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
  const network = []
  page.on('pageerror', (e) => problems.push(String(e).slice(0, 300)))
  page.on('response', (r) => {
    const url = r.url()
    if (url.includes('/api/')) network.push({ method: r.request().method(), path: new URL(url).pathname, status: r.status() })
    else if (r.status() >= 400) problems.push(`${r.status()} ${new URL(url).pathname}`)
  })
  page.on('requestfailed', (r) => problems.push(`failed ${new URL(r.url()).pathname} ${r.failure()?.errorText ?? ''}`))
  // A cold Vite optimizes dependencies on first import and can fail that load
  // once; a fresh navigation then finds them ready.
  let ready = false
  for (let attempt = 0; attempt < 4 && !ready; attempt++) {
    if (attempt) await sleep(5000)
    await page.goto(`${ui}${path}`, { waitUntil: 'domcontentloaded', timeout: 120_000 })
    ready = await page
      .waitForFunction(
        (sel) => Boolean(document.querySelector(sel)) || /Failed to fetch dynamically imported module|Something went wrong/.test(document.body?.innerText ?? ''),
        COMPOSER,
        { timeout: 120_000 },
      )
      .then(() => page.evaluate((sel) => Boolean(document.querySelector(sel)), COMPOSER))
      .catch(() => false)
  }
  try {
    await page.waitForSelector(COMPOSER, { timeout: 10_000 })
  } catch (error) {
    await page.screenshot({ path: join(EVIDENCE, 'no-composer.png') }).catch(() => {})
    const body = await page.evaluate(() => document.body.innerText.slice(0, 600)).catch(() => '')
    throw new Error(`No composer at ${page.url()}: ${body} | ${problems.join(' | ')} | ${JSON.stringify(network.filter((n) => n.status >= 400))}`)
  }
  return { context, page, problems, network }
}

async function ask(page, words) {
  const editor = page.locator(COMPOSER).first()
  await editor.click()
  await page.keyboard.type(words, { delay: 2 })
  await page.waitForFunction((sel) => {
    const b = document.querySelector(sel)
    return Boolean(b && !b.hasAttribute('disabled'))
  }, SEND)
  await page.locator(SEND).first().click()
}

async function turnDone(page, substring, ms = 180_000) {
  await page.waitForFunction(
    (s) => !document.querySelector('button.aui-composer-cancel') && (document.body?.innerText ?? '').includes(s),
    substring,
    { timeout: ms },
  )
}

/** The App frame whose document carries `[data-epg-construction=<kind>]` and a drawn canvas. */
async function appFrame(page, kind, ms = 90_000) {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    for (const frame of page.frames()) {
      const ok = await frame
        .evaluate((k) => {
          const root = document.querySelector(`[data-epg-construction="${k}"]`)
          return Boolean(root?.querySelector('canvas'))
        }, kind)
        .catch(() => false)
      if (ok) return frame
    }
    await sleep(250)
  }
  await page.screenshot({ path: join(EVIDENCE, `no-${kind}.png`), fullPage: true }).catch(() => {})
  const frames = await Promise.all(
    page.frames().map(async (f) => ({
      url: f.url().slice(0, 120),
      text: await f.evaluate(() => (document.body?.innerText ?? '').slice(0, 300)).catch(() => '(unreadable)'),
    })),
  )
  throw new Error(`The ${kind} App did not mount within ${ms} ms: ${JSON.stringify(frames)}`)
}

/** The iframe element in the page that hosts `frame`. */
const hostOf = async (frame) => frame.frameElement()

/**
 * Put one App on the stage the way a person does: back to the conversation if
 * another App holds the stage, then that App's own Expand control.
 */
async function openOnStage(page, title, kind) {
  const back = page.getByRole('button', { name: /show conversation/i }).first()
  if (await back.isVisible().catch(() => false)) {
    await back.click()
    await sleep(500)
  }
  const holder = page.locator(`dialog[data-slot="inline-artifact"][aria-label="${title}"]`).last()
  await holder.scrollIntoViewIfNeeded()
  const expand = holder.locator('[data-host-actions] button[aria-expanded="false"]').last()
  await expand.click()
  await sleep(800)
  // Moving an App to the stage can give it a new frame: return the one shown.
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    for (const frame of page.frames()) {
      const mine = await frame
        .evaluate((k) => Boolean(document.querySelector(`[data-epg-construction="${k}"] canvas`)), kind)
        .catch(() => false)
      if (!mine) continue
      const host = await frame.frameElement().catch(() => null)
      const shown = await host
        ?.evaluate((el) => {
          const r = el.getBoundingClientRect()
          if (r.width < 2 || r.height < 2) return false
          const hit = document.elementFromPoint(r.x + r.width / 2, r.y + Math.min(r.height / 2, 200))
          return hit === el || el.contains(hit)
        })
        .catch(() => false)
      if (shown) return frame
    }
    await sleep(250)
  }
  await page.screenshot({ path: join(EVIDENCE, `not-staged-${kind}.png`) }).catch(() => {})
  throw new Error(`The ${kind} App is not shown on the stage after Expand.`)
}

/**
 * Drawn share of a stage canvas, read from a screenshot crop: the share of
 * pixels away from the crop's dominant colour (the stage background or a flat
 * fill), so a subject that fills the frame still counts its lines and glyphs.
 */
async function inkShare(page, frame, selector = 'canvas') {
  const host = await hostOf(frame)
  await host.scrollIntoViewIfNeeded()
  const outer = await host.boundingBox()
  const inner = await frame.evaluate((sel) => {
    const r = document.querySelector(sel).getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height }
  }, selector)
  const clip = {
    x: outer.x + inner.x,
    y: outer.y + inner.y,
    width: Math.min(inner.width, outer.width),
    height: Math.min(inner.height, outer.height),
  }
  // Only pixels this App actually shows count: its frame must be on top there.
  const onTop = await host.evaluate(
    (el, [x, y]) => {
      const hit = document.elementFromPoint(x, y)
      return hit === el || el.contains(hit)
    },
    [clip.x + clip.width / 2, clip.y + clip.height / 2],
  )
  if (!onTop) return 0
  const png = await page.screenshot({ clip })
  // Count distinct-from-corner pixels with the browser's own decoder.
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

/** Whether a stage canvas's shown pixels change over `ms`: it is still drawing. */
async function stillDrawing(page, frame, selector, ms = 1200) {
  const host = await hostOf(frame)
  const outer = await host.boundingBox()
  const inner = await frame.evaluate((sel) => {
    const r = document.querySelector(sel).getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height }
  }, selector)
  const clip = { x: outer.x + inner.x, y: outer.y + inner.y, width: inner.width, height: Math.min(inner.height, outer.height) }
  const a = createHash('sha256').update(await page.screenshot({ clip })).digest('hex')
  await sleep(ms)
  const b = createHash('sha256').update(await page.screenshot({ clip })).digest('hex')
  return a !== b
}

async function shot(page, name) {
  const path = join(EVIDENCE, `${name}.png`)
  await page.screenshot({ path })
  report.screenshots.push({ name, path })
  return path
}

/** Overlap in px² between the composer and an element inside an App frame. */
async function composerOverlap(page, frame, selector) {
  const composer = await page.locator('[data-appearance-part="composer"]').first().boundingBox()
  const host = await (await hostOf(frame)).boundingBox()
  const inner = await frame.evaluate((sel) => {
    const el = document.querySelector(sel)
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height }
  }, selector)
  if (!composer || !host || !inner) return { composer, host, inner, overlap: null }
  const a = { x: host.x + inner.x, y: host.y + inner.y, width: inner.width, height: inner.height }
  const w = Math.max(0, Math.min(a.x + a.width, composer.x + composer.width) - Math.max(a.x, composer.x))
  const h = Math.max(0, Math.min(a.y + a.height, composer.y + composer.height) - Math.max(a.y, composer.y))
  return { overlap: w * h, element: a, composer }
}

/** Retire attempts against the store by callers that must not write it. */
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
  const retire = async (name, bearer) => {
    const key = `epg-retire-${name}`
    const r = await fetch(`${at}/retirements`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-csrf-token': (bearer && (await csrf(bearer))) || ownerCsrf || '',
        'idempotency-key': key,
        'if-match': `"${revision?.position}"`,
        ...auth(bearer),
      },
      body: JSON.stringify({ schema: 'theorem-document/2', idempotencyKey: key, documentId, expectedRevision: revision }),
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
  const after = await read()
  const unchanged =
    after.summary?.revision?.position === revision?.position &&
    after.summary?.revision?.contentDigest === revision?.contentDigest &&
    after.summary?.retired !== true
  const owner = await retire('owner', OWNER_TOKEN)
  return { ownerRead: before.status, revision, attempts, unchanged, owner }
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

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------
/** The selection `world.inspect` reports for an App, read through the same
 * bridge `app.control` reaches, independently of the scripted agent. */
async function selectedOutputOf(page, documentId) {
  return page.evaluate(async (documentId) => {
    const { runningApp } = await import('/src/lib/blocks/running-apps.ts')
    const rpc = runningApp(documentId)
    if (!rpc) return { running: false }
    try {
      const result = await rpc.request('world.operate', { action: 'inspect' })
      const sel = result?.data?.selectedOutput ?? null
      return { running: true, nodeId: sel?.nodeId ?? null, status: sel?.status ?? null }
    } catch (error) {
      return { running: true, error: String(error?.message ?? error).slice(0, 200) }
    }
  }, documentId)
}

async function main() {
  if (!existsSync(SERVER_BIN)) throw new Error(`No server binary at ${SERVER_BIN}; set EPG_SERVER_BIN.`)
  await mkdir(EVIDENCE, { recursive: true })
  report.evidenceDir = EVIDENCE
  const work = await mkdtemp(join(tmpdir(), 'epg-mounted-store-'))
  const model = await startScriptedModel()
  let backend
  let ui
  let browser
  try {
    backend = await spawnBackend(work, model.url)
    ui = await spawnFrontend(backend.baseUrl)
    report.server.baseUrl = backend.baseUrl
    report.server.sha256 = createHash('sha256').update(await readFile(SERVER_BIN)).digest('hex')
    browser = await chromium.launch({
      executablePath: CHROME,
      headless: true,
      args: ['--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=metal', '--enable-unsafe-webgpu'],
    })
    report.browser = { executable: CHROME, version: browser.version() }

    // --- Turn 1 and 2: the agent writes both Apps through native write_app.
    const one = await newPage(browser, ui.baseUrl)
    const { page } = one
    const baseline = await pageMetrics(page)
    await ask(page, ASK.atlas)
    await turnDone(page, 'The atlas is written')
    let atlasFrame = await appFrame(page, 'atlas')
    await ask(page, ASK.instrument)
    await turnDone(page, 'The instrument is written')
    let instrumentFrame = await appFrame(page, 'instrument')
    const conversationPath = new URL(page.url()).pathname
    report.conversationPath = conversationPath
    const atlasId = find(model.state.atlas.write, 'documentId')
    const instrumentId = find(model.state.instrument.write, 'documentId')
    report.turns.write = {
      atlas: { documentId: atlasId, revision: find(model.state.atlas.write, 'revision'), check: find(model.state.atlas.write, 'check') ?? null },
      instrument: { documentId: instrumentId, revision: find(model.state.instrument.write, 'revision'), check: find(model.state.instrument.write, 'check') ?? null },
    }
    check('A15-mounted.native-write-atlas', typeof atlasId === 'string' && atlasId.length > 0, report.turns.write.atlas)
    check('A15-mounted.native-write-instrument', typeof instrumentId === 'string' && instrumentId.length > 0, report.turns.write.instrument)
    const writeProblems = (w) => {
      const c = find(w, 'check')
      return c && typeof c === 'object' ? (c.problems ?? c.diagnostics ?? []) : []
    }
    check('A15-mounted.page-checked-both-writes', writeProblems(model.state.atlas.write).length === 0 && writeProblems(model.state.instrument.write).length === 0)

    instrumentFrame = await openOnStage(page, INSTRUMENT_TITLE, 'instrument')
    const instrumentInk = await inkShare(page, instrumentFrame, '[data-epg-view="shaded"] canvas')
    check('A15-mounted.instrument-draws', instrumentInk > 0.005, { instrumentInk })

    // --- The person: steps and seeks the Instrument while its clock runs.
    const tickOf = () => instrumentFrame.evaluate(() => Number(document.querySelector('[data-epg-tick]')?.getAttribute('data-epg-tick')))
    await (await hostOf(instrumentFrame)).scrollIntoViewIfNeeded()
    const t0 = await tickOf()
    await sleep(1500)
    const t1 = await tickOf()
    // Keyboard: Space on the stage pauses the one clock both views read.
    const stage = instrumentFrame.locator('[data-epg-view="shaded"] canvas').first()
    await stage.focus()
    await instrumentFrame.page().keyboard.press('Space')
    await sleep(300)
    const paused = await tickOf()
    await sleep(800)
    const stillPaused = await tickOf()
    await shot(page, 'instrument-paused-by-keyboard')
    await instrumentFrame.click('[data-epg-seek-start]')
    await sleep(200)
    const afterSeek = await tickOf()
    await instrumentFrame.click('[data-epg-step]')
    await sleep(200)
    const afterStep = await tickOf()
    const transportError = await instrumentFrame.evaluate(() => document.querySelector('[data-epg-transport] [role="alert"]')?.textContent ?? null)
    await stage.focus()
    await instrumentFrame.page().keyboard.press('Space')
    await sleep(1500)
    const resumed = await tickOf()
    report.user.instrument = { t0, t1, paused, stillPaused, afterSeek, afterStep, resumed, transportError }
    check('A18.clock-advances-while-person-acts', t1 > t0, report.user.instrument)
    check('A17.keyboard-space-pauses-the-clock', stillPaused === paused, report.user.instrument)
    check('A18.person-seek-and-step-on-the-same-clock', afterSeek === 0 && afterStep === 1, report.user.instrument)
    check('A18.clock-resumes-after-person-acts', resumed > afterStep, report.user.instrument)

    // --- The person: picks a region of the Atlas; the probe shows its operator source beside the output.
    // The Instrument holds the stage after the person used it; the host's own
    // control returns to the conversation, where the Atlas is.
    atlasFrame = await openOnStage(page, ATLAS_TITLE, 'atlas')
    const atlasHost = await hostOf(atlasFrame)
    await atlasHost.scrollIntoViewIfNeeded()
    const atlasInk = await inkShare(page, atlasFrame)
    check('A15-mounted.atlas-draws', atlasInk > 0.02, { atlasInk })
    await shot(page, 'desktop-dark-unselected')
    const unselectedChrome = await atlasFrame.evaluate(() => ({
      inspector: Boolean(document.querySelector('[aria-label$=" inspector"]')),
      construction: Boolean(document.querySelector('[aria-label="Construction operator network"]')),
    }))
    check('A17.no-default-new-chrome', !unselectedChrome.inspector && !unselectedChrome.construction, unselectedChrome)
    let probe = null
    const box = await atlasFrame.evaluate(() => {
      const r = document.querySelector('canvas').getBoundingClientRect()
      return { w: r.width, h: r.height }
    })
    for (const [fx, fy] of [[0.5, 0.55], [0.45, 0.6], [0.55, 0.5], [0.4, 0.5], [0.6, 0.62], [0.5, 0.45]]) {
      await atlasFrame.locator('canvas').first().dblclick({ position: { x: box.w * fx, y: box.h * fy } })
      await sleep(600)
      probe = await atlasFrame.evaluate(() => {
        const panel = document.querySelector('[aria-label$=" inspector"]')
        if (!panel) return null
        const textNow = panel.textContent ?? ''
        return { open: true, showsSource: textNow.includes('function evaluate'), text: textNow.slice(0, 400) }
      })
      if (probe?.showsSource) break
      probe = {
        open: false,
        notice: await atlasFrame.evaluate(() => [...document.querySelectorAll('[role="status"], [role="alert"], [aria-live]')].map((n) => n.textContent).filter(Boolean).join(' | ').slice(0, 300)),
      }
    }
    report.user.probe = probe
    check('A14-mounted.probe-opens-on-pick', Boolean(probe?.open), probe ?? {})
    check('A14-mounted.source-beside-output', Boolean(probe?.showsSource))
    const stageStill = await atlasFrame.evaluate(() => Boolean(document.querySelector('canvas')?.getBoundingClientRect().width))
    check('A14-mounted.output-stays-visible-with-probe', stageStill)
    await shot(page, 'desktop-dark-selected-probe')
    const occlusion = await composerOverlap(page, atlasFrame, '[aria-label$=" inspector"]')
    report.user.composerOcclusion = occlusion
    check('A17.no-composer-occlusion-of-probe', occlusion.overlap === 0, { overlap: occlusion.overlap })

    // --- Turn 3: the agent works on both running Apps through the canonical control.
    const requestsBefore = model.calls.length
    await ask(page, ASK.reuse)
    await turnDone(page, 'Reused the atlas density lines', 240_000)
    const s = model.state.reuse
    report.turns.reuse = {
      search: s.search,
      broken: s.broken,
      repairRequest: s.repairRequest,
      replay: worldOf(s.replay),
      atlasInspectSelection: worldOf(s.atlasInspect)?.data?.selectedOutput ?? null,
      staleEdit: worldOf(s.staleEdit),
      edit: worldOf(s.edit),
      graphComponent: { id: worldOf(s.graphComponent)?.data?.component?.id, digest: worldOf(s.graphComponent)?.data?.component?.digest },
      reliefComponent: { id: worldOf(s.reliefComponent)?.data?.component?.id, digest: worldOf(s.reliefComponent)?.data?.component?.digest },
      instrumentInspect: worldOf(s.instrumentInspect)?.data?.temporal,
      installs: [worldOf(s.installGraph)?.data?.opType, worldOf(s.installRelief)?.data?.opType],
      prepare: worldOf(s.prepare),
      activate: worldOf(s.activate),
      advance: worldOf(s.advance)?.data?.temporal,
      seek: worldOf(s.seek)?.data?.temporal,
      durable: s.durable,
    }
    const brokenRevision = find(s.broken, 'revision')
    const brokenText = JSON.stringify(s.broken ?? {})
    const brokenRefused =
      !/not available|not found|deferred register/i.test(brokenText) &&
      (writeProblems(s.broken).length > 0 || /problem|not advanced|preserv/i.test(brokenText))
    check('A18.broken-source-refused', brokenRefused, { broken: JSON.stringify(s.broken).slice(0, 400) })
    // The running App saves its state into the same document, so its revision
    // moves after the first write; what was kept is what the store says it
    // kept: the failed candidate was not saved and the stored revision is the
    // last good one. The good patch below is the positive control: it saves.
    const brokenSaved = find(s.broken, 'saved')
    const lastGood = find(s.broken, 'lastGoodRevision')
    check(
      'A18.last-good-retained',
      brokenSaved === false && find(s.broken, 'candidateFailed') === true && typeof lastGood === 'number' && lastGood === brokenRevision &&
        find(s.durable, 'saved') !== false && find(s.durable, 'revision') > lastGood,
      { brokenRevision, brokenSaved, lastGood, durableSaved: find(s.durable, 'saved') ?? null, durableRevision: find(s.durable, 'revision') ?? null },
    )
    const sel = report.turns.reuse.atlasInspectSelection
    check('A14-mounted.agent-reads-the-person-selection', Boolean(sel?.nodeId) && sel?.status === 'current', sel ?? {})
    check('A15-mounted.patch-app-loaded-through-search', s.search?.found === true && s.durable !== undefined && !/not available/.test(JSON.stringify(s.broken ?? {})), s.search ?? {})
    check('A18.fenced-edit-applied', worldOf(s.edit)?.ok === true, { status: worldOf(s.edit)?.status })
    check('A18.stale-overlapping-edit-refused', worldOf(s.staleEdit)?.ok === false, {
      status: worldOf(s.staleEdit)?.status,
      reason: worldOf(s.staleEdit)?.reason,
    })
    check('A18.idempotent-replay', /already/.test(String(worldOf(s.replay)?.status ?? '')), { status: worldOf(s.replay)?.status })
    check('A15-mounted.graph-component-extracted', /^sha256:/.test(report.turns.reuse.graphComponent.digest ?? ''), report.turns.reuse.graphComponent)
    check('A15-mounted.authored-component-extracted', Boolean(report.turns.reuse.reliefComponent.id), report.turns.reuse.reliefComponent)
    check('A15-mounted.installed-in-a-different-world', report.turns.reuse.installs.every(Boolean), { installs: report.turns.reuse.installs })
    check('A18.extension-activated-while-running', worldOf(s.activate)?.ok === true && report.turns.reuse.instrumentInspect?.playing === true, {
      status: worldOf(s.activate)?.status,
      playingAtInspect: report.turns.reuse.instrumentInspect?.playing,
    })
    check('A18.advance-on-the-one-clock', worldOf(s.advance)?.ok === true)
    const liveDigest = report.turns.reuse.seek?.checkpointDigest
    check('A18.seek-reports-checkpoint', report.turns.reuse.seek?.tick === REUSE_TICK && /^[a-f0-9]{64}$|^sha256:/.test(liveDigest ?? ''), report.turns.reuse.seek ?? {})
    const durableRevision = find(s.durable, 'revision')
    check('A18.durable-patch-applied', typeof durableRevision === 'number' && durableRevision > Number(find(model.state.instrument.write, 'revision')), {
      durableRevision,
      problems: writeProblems(s.durable).length,
    })
    // The patched Instrument rebuilt in place: it draws and carries the reuse.
    await appFrame(page, 'instrument')
    const rebuilt = await openOnStage(page, INSTRUMENT_TITLE, 'instrument')
    const rebuiltInk = await inkShare(page, rebuilt, '[data-epg-view="shaded"] canvas')
    check('A18.patched-instrument-draws', rebuiltInk > 0.005, { rebuiltInk })

    // --- Device loss: the browser takes the shaded view's GL context away and
    // gives it back; the view draws again and the clock keeps its state.
    const SHADED = '[data-epg-view="shaded"] canvas'
    const drawingBeforeLoss = await stillDrawing(page, rebuilt, SHADED)
    const lossTick = Number(await rebuilt.evaluate(() => document.querySelector('[data-epg-tick]')?.getAttribute('data-epg-tick')))
    const lost = await rebuilt.evaluate(async () => {
      // A shown canvas is a 2D compositor; the renderer draws through GL
      // contexts on canvases of its own that never enter the page.
      const all = globalThis.__epgGl ?? []
      const contexts = all.filter((gl) => !gl.isContextLost())
      const seen = { captured: all.length, shownCanvases: document.querySelectorAll('[data-epg-view] canvas').length }
      if (!contexts.length) return { context: 'no-gl-context', ...seen }
      const exts = contexts.map((gl) => gl.getExtension('WEBGL_lose_context')).filter(Boolean)
      if (!exts.length) return { context: 'webgl-without-lose-extension', contexts: contexts.length, ...seen }
      for (const ext of exts) ext.loseContext()
      await new Promise((r) => setTimeout(r, 600))
      const wasLost = contexts.every((gl) => gl.isContextLost())
      for (const ext of exts) ext.restoreContext()
      await new Promise((r) => setTimeout(r, 2000))
      return {
        context: 'webgl',
        ...seen,
        contexts: contexts.length,
        wasLost,
        restored: contexts.every((gl) => !gl.isContextLost()),
        owned: contexts.filter((gl) => (globalThis.__epgLossListeners?.get(gl.canvas) ?? 0) > 0).length,
        ownedRestored: contexts
          .filter((gl) => (globalThis.__epgLossListeners?.get(gl.canvas) ?? 0) > 0)
          .every((gl) => !gl.isContextLost()),
        each: contexts.map((gl) => ({
          ...globalThis.__epgGlFate?.get(gl),
          owned: (globalThis.__epgLossListeners?.get(gl.canvas) ?? 0) > 0,
          size: [gl.canvas.width, gl.canvas.height],
          attached: gl.canvas.isConnected,
          version: gl instanceof WebGL2RenderingContext ? 2 : 1,
          restored: !gl.isContextLost(),
        })),
      }
    })
    const afterLossInk = await inkShare(page, rebuilt, SHADED)
    const drawingAfterLoss = await stillDrawing(page, rebuilt, SHADED)
    const afterLossTick = Number(await rebuilt.evaluate(() => document.querySelector('[data-epg-tick]')?.getAttribute('data-epg-tick')))
    report.resources.deviceLoss = { ...lost, drawingBeforeLoss, drawingAfterLoss, afterLossInk, lossTick, afterLossTick }
    // drawingBeforeLoss is the positive control: the comparison sees motion at all.
    check('A19.device-loss-recovers-drawing', lost.context === 'webgl' && lost.wasLost && lost.owned >= 1 && lost.ownedRestored && drawingBeforeLoss && drawingAfterLoss && afterLossInk > 0.005, report.resources.deviceLoss)
    check('A19.device-loss-keeps-the-clock', afterLossTick > lossTick, report.resources.deviceLoss)

    // --- One world, two views: a pick in either view is the person's one
    // selection, and world.inspect reports it whichever view answers.
    report.user.pickPerView = {}
    for (const view of ['shaded', 'ascii']) {
      const canvas = rebuilt.locator(`[data-epg-view="${view}"] canvas`).first()
      const box = await canvas.boundingBox()
      const tries = []
      for (const [fx, fy] of [[0.5, 0.5], [0.4, 0.55], [0.6, 0.45], [0.35, 0.4], [0.65, 0.6]]) {
        if (!box) break
        await page.keyboard.press('Escape').catch(() => {})
        await canvas.dblclick({ position: { x: box.width * fx, y: box.height * fy } })
        await sleep(700)
        const probe = await rebuilt.locator(`[data-epg-view="${view}"] section[aria-label="Live operator probe"]`).count()
        const sel = await selectedOutputOf(page, instrumentId)
        tries.push({ fx, fy, probe, ...sel })
        if (probe > 0) break
      }
      report.user.pickPerView[view] = tries
      const opened = tries.find((t) => t.probe > 0)
      // The probe opening is the positive control: the pick reached this view.
      check(`A14-mounted.${view}-view-pick-opens-the-probe`, Boolean(opened), { tries })
      check(`A14-mounted.${view}-view-pick-reported-by-inspect`, Boolean(opened?.nodeId), { tries })
    }
    await page.keyboard.press('Escape').catch(() => {})

    // --- A paused clock and a resized window: the stage redraws for the new
    // size and no tick follows, so the frame on screen is the one a pick binds
    // to. The pick in either view still opens the probe. The running-clock
    // picks above are the positive control.
    const rebuiltTick = () => rebuilt.evaluate(() => Number(document.querySelector('[data-epg-tick]')?.getAttribute('data-epg-tick')))
    const shadedStage = rebuilt.locator('[data-epg-view="shaded"] canvas').first()
    const tickA = await rebuiltTick()
    await sleep(700)
    if ((await rebuiltTick()) !== tickA) {
      await shadedStage.focus()
      await page.keyboard.press('Space')
    }
    await sleep(500)
    const pausedAt = await rebuiltTick()
    const size = page.viewportSize()
    await page.setViewportSize({ width: size.width - 48, height: size.height - 32 })
    await sleep(1200)
    // A resize event that changes no size, as a phone's visual viewport sends
    // around a tap: the stage redraws for it with no tick to follow.
    await rebuilt.evaluate(() => window.dispatchEvent(new Event('resize')))
    await sleep(500)
    report.user.pickAfterPauseAndResize = { pausedAt, stillPaused: (await rebuiltTick()) === pausedAt, views: {} }
    for (const view of ['shaded', 'ascii']) {
      const canvas = rebuilt.locator(`[data-epg-view="${view}"] canvas`).first()
      const box = await canvas.boundingBox()
      const tries = []
      for (const [fx, fy] of [[0.5, 0.5], [0.4, 0.55], [0.6, 0.45], [0.35, 0.4], [0.65, 0.6]]) {
        if (!box) break
        await page.keyboard.press('Escape').catch(() => {})
        await canvas.dblclick({ position: { x: box.width * fx, y: box.height * fy } })
        await sleep(700)
        const probe = await rebuilt.locator(`[data-epg-view="${view}"] section[aria-label="Live operator probe"]`).count()
        const said = await rebuilt.locator(`[data-epg-view="${view}"] [role="status"]`).allInnerTexts().catch(() => [])
        tries.push({ fx, fy, probe, said: said.map((t) => t.trim()).filter(Boolean).slice(0, 2), ...(await selectedOutputOf(page, instrumentId)) })
        if (probe > 0) break
      }
      report.user.pickAfterPauseAndResize.views[view] = tries
      check(`A14-mounted.${view}-view-pick-after-pause-and-resize-opens-the-probe`, report.user.pickAfterPauseAndResize.stillPaused && tries.some((t) => t.probe > 0 && t.nodeId), report.user.pickAfterPauseAndResize)
    }
    await page.keyboard.press('Escape').catch(() => {})
    await page.setViewportSize(size)
    await shadedStage.focus()
    await page.keyboard.press('Space')
    await sleep(500)

    // --- No per-frame inference: the clock runs, no model request is made.
    const idleBefore = model.calls.length
    await sleep(4000)
    report.resources.idleModelRequests = model.calls.length - idleBefore
    check('A19.no-per-frame-inference', model.calls.length === idleBefore, { during4sOfTicks: model.calls.length - idleBefore })
    report.turns.reuse.modelRequests = model.calls.length - requestsBefore

    // --- Release on close: leave the conversation; the App frames go with their resources.
    const withApps = await pageMetrics(page)
    await page.goto(`${ui.baseUrl}/`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector(COMPOSER)
    await sleep(1500)
    const closed = await pageMetrics(page)
    const appFramesLeft = (await Promise.all(page.frames().map((f) => f.evaluate(() => Boolean(document.querySelector('[data-epg-construction]'))).catch(() => false)))).filter(Boolean).length
    report.resources.metrics = { baseline, withApps, closed, appFramesLeft }
    check('A19.close-releases-app-frames', appFramesLeft === 0 && closed.liveFrames < withApps.liveFrames, report.resources.metrics)
    check('A19.close-releases-app-memory', closed.JSHeapUsedSize < withApps.JSHeapUsedSize, report.resources.metrics)
    await one.context.close()

    // --- Turn 4: a fresh browser context (no local state) reopens the conversation.
    // Open the conversation by its address: nothing local carries over.
    const two = await newPage(browser, ui.baseUrl, { path: conversationPath })
    check('A18.reopen-conversation-from-store', new URL(two.page.url()).pathname === conversationPath, { conversationPath })
    let reopenedInstrument = await appFrame(two.page, 'instrument', 120_000)
    const fetchedFromStore = two.network.some((n) => n.status < 300 && decodeURIComponent(n.path).includes(instrumentId))
    check('A15-mounted.reopen-reads-the-store', fetchedFromStore, { requests: two.network.filter((n) => n.path.includes('/documents')).slice(0, 8) })
    await ask(two.page, ASK.reopen)
    await turnDone(two.page, 'After reopening', 180_000)
    const r = model.state.reopen
    const nodesAfter = (worldOf(r.inspect)?.data?.nodes ?? []).map((n) => n.id)
    report.turns.reopen = { nodes: nodesAfter, components: worldOf(r.inspect)?.data?.reusableComponents, seek: worldOf(r.seek)?.data?.temporal }
    check('A18.reuse-survives-reopen', nodesAfter.includes('density') && nodesAfter.includes('relief'), { nodes: nodesAfter })
    check('A18.reopened-state-matches-at-tick', report.turns.reopen.seek?.checkpointDigest === liveDigest, {
      live: liveDigest,
      reopened: report.turns.reopen.seek?.checkpointDigest,
    })
    reopenedInstrument = await openOnStage(two.page, INSTRUMENT_TITLE, 'instrument')
    const reopenedInk = await inkShare(two.page, reopenedInstrument, '[data-epg-view="shaded"] canvas')
    check('A18.reopened-instrument-draws', reopenedInk > 0.005, { reopenedInk })
    report.problems = { first: one.problems, reopened: two.problems }

    // --- A17: the mounted Apps across viewports, themes, motion and input.
    const variants = [
      { name: 'desktop-light', viewport: { width: 1440, height: 900 }, colorScheme: 'light' },
      { name: 'mobile-dark', viewport: { width: 390, height: 844 }, colorScheme: 'dark', isMobile: true, hasTouch: true },
      { name: 'mobile-light-reduced-motion', viewport: { width: 390, height: 844 }, colorScheme: 'light', isMobile: true, hasTouch: true, reducedMotion: 'reduce' },
    ]
    await two.context.close()
    for (const v of variants) {
      const view = await newPage(browser, ui.baseUrl, { ...v, path: conversationPath })
      await appFrame(view.page, 'atlas', 120_000)
      await appFrame(view.page, 'instrument', 120_000)
      const atlasView = await openOnStage(view.page, ATLAS_TITLE, 'atlas')
      await shot(view.page, `${v.name}-atlas`)
      // Keyboard: focus the stage and select the subject with Enter.
      await atlasView.locator('canvas').first().focus()
      await view.page.keyboard.press('Enter')
      await sleep(500)
      const keyboard = await atlasView.evaluate(() => ({
        focus: document.activeElement?.tagName ?? null,
        inspector: Boolean(document.querySelector('[aria-label$=" inspector"]')),
      }))
      await shot(view.page, `${v.name}-atlas-keyboard-selected`)
      // Touch: a double tap opens the operator probe on what is under it, as a
      // double-click does; a single tap (the control) does not.
      let touch = null
      if (v.hasTouch) {
        await view.page.keyboard.press('Escape').catch(() => {})
        await sleep(400)
        const probe = atlasView.locator('section[aria-label="Live operator probe"]')
        const box = await atlasView.locator('canvas').first().boundingBox()
        touch = { singleTapProbes: null, tries: [] }
        for (const [fx, fy] of [[0.5, 0.45], [0.5, 0.35], [0.4, 0.45], [0.6, 0.45]]) {
          const at = { x: box.x + box.width * fx, y: box.y + box.height * fy }
          if (touch.singleTapProbes === null) {
            await view.page.touchscreen.tap(at.x, at.y)
            await sleep(900)
            touch.singleTapProbes = await probe.count()
            await view.page.keyboard.press('Escape').catch(() => {})
            await sleep(400)
          }
          await view.page.touchscreen.tap(at.x, at.y)
          await sleep(90)
          await view.page.touchscreen.tap(at.x, at.y)
          await sleep(900)
          const opened = await probe.count()
          touch.tries.push({ ...at, opened, node: opened ? await probe.first().getAttribute('data-probe-node') : null })
          if (opened) break
          await view.page.keyboard.press('Escape').catch(() => {})
          await sleep(400)
        }
        await shot(view.page, `${v.name}-atlas-double-tap`)
        await view.page.keyboard.press('Escape').catch(() => {})
        await sleep(300)
      }
      const ink = await inkShare(view.page, atlasView)
      const instrumentView = await openOnStage(view.page, INSTRUMENT_TITLE, 'instrument')
      if (v.hasTouch) await instrumentView.locator('[data-epg-step]').tap()
      else await instrumentView.locator('[data-epg-step]').click()
      await sleep(500)
      await shot(view.page, `${v.name}-instrument`)
      // The host's element editor opens for any element a person points at in
      // a source-built App, including a control they only operated. Recorded,
      // not judged here: whether operating a control is pointing is the host's
      // policy, and A17's human signoff reviews it.
      const elementEditor = await view.page.getByRole('button', { name: 'Apply to source' }).isVisible().catch(() => false)
      const transport = await composerOverlap(view.page, instrumentView, '[data-epg-transport]')
      const motion = await view.page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
      const width = await view.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)
      report.screenshots.push({ variant: v.name, keyboard, elementEditorAfterOperatingStep: elementEditor, transportOverlap: transport.overlap, ink, reducedMotion: motion, noHorizontalScroll: width })
      check(`A17.${v.name}.draws`, ink > 0.01, { ink })
      check(`A17.${v.name}.keyboard-selects-and-opens-inspector`, keyboard.inspector, keyboard)
      if (touch) {
        check(`A17.${v.name}.single-tap-opens-no-probe`, touch.singleTapProbes === 0, touch)
        check(`A17.${v.name}.double-tap-opens-the-probe`, touch.tries.some((t) => t.opened > 0 && t.node), touch)
      }
      check(`A17.${v.name}.no-composer-occlusion-of-controls`, transport.overlap === 0, { overlap: transport.overlap })
      check(`A17.${v.name}.no-horizontal-scroll`, width)
      if (v.reducedMotion === 'reduce') check(`A17.${v.name}.reduced-motion-honoured-by-page`, motion)
      await view.context.close()
    }

    // --- A20: negative control for "bypass native authoring". The oracle this
    // run uses admits an App only with a native write receipt the store serves;
    // fed a story-loaded App's id (no receipt), it must refuse.
    const admitted = (documentId) =>
      model.calls.some((c) => c.reply.tool === 'write_app') &&
      [model.state.atlas.write, model.state.instrument.write].some((w) => find(w, 'documentId') === documentId)
    const storyId = `story:${randomBytes(6).toString('hex')}`
    report.negativeControls.bypassNativeAuthoring = { positive: admitted(instrumentId), storyLoaded: admitted(storyId) }
    check('A20.bypass-native-authoring-refused', admitted(instrumentId) && !admitted(storyId), report.negativeControls.bypassNativeAuthoring)

    // --- A18: the store refuses an unauthorized write to the App. Each caller
    // tries to retire the Instrument document; the owner's own retirement,
    // made last with the same request shape, is the positive control.
    const unauthorized = await refusesUnauthorizedWrites(backend.baseUrl, instrumentId)
    report.negativeControls.unauthorizedWrites = unauthorized
    check(
      'A18.unauthorized-writes-refused',
      unauthorized.ownerRead === 200 &&
        typeof unauthorized.revision?.position === 'number' &&
        Object.values(unauthorized.attempts).every((a) => a.status === 401 || a.status === 403 || a.status === 404) &&
        unauthorized.unchanged &&
        unauthorized.owner.status === 200 &&
        unauthorized.owner.retired === true,
      unauthorized,
    )

    report.modelCalls = model.calls
  } finally {
    report.modelState = model.state
    report.modelCalls = model.calls
    await browser?.close().catch(() => {})
    await ui?.stop().catch(() => {})
    await backend?.stop().catch(() => {})
    await model.close()
    await rm(work, { recursive: true, force: true }).catch(() => {})
  }
}

try {
  await main()
} catch (error) {
  report.error = String(error?.stack ?? error).slice(0, 4000)
  failed.push('run')
  console.error(report.error)
}
report.finishedAt = new Date().toISOString()
report.failed = failed
report.passed = failed.length === 0
await mkdir(EVIDENCE, { recursive: true })
await writeFile(join(EVIDENCE, 'report.json'), JSON.stringify(report, null, 2))
console.log(`report: ${join(EVIDENCE, 'report.json')}`)
console.log(failed.length ? `FAILED: ${failed.join('; ')}` : 'All checks passed')
process.exit(failed.length ? 1 : 0)
