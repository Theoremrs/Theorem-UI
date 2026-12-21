// Mounted browser proof for @nteract/output-frame + Anywidget (AFM) +
// Pages source/view bindings through Theorem's registered ArtifactView
// (`theorem.output` contribution -> lazy `theorem-output` renderer) against a
// real separate-origin credential-free bootstrap server with strict CSP.
//
//   bun run e2e:output-frame            against Vite dev server
//   bun run e2e:output-frame --built    against production Vite build
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import readline from 'node:readline'
import tailwindcss from '@tailwindcss/vite'
import viteReact from '@vitejs/plugin-react'
import { chromium } from 'playwright-core'
import { servePage } from './harness.mjs'

const root = resolve(import.meta.dirname, '../..')
const workerPyPath = process.env.E2E_NOTEBOOK_WORKER ?? resolve(
  root,
  '../Theorem/rustyredcore_THG/crates/theorem-compute/python/notebook_kernel_worker.py',
)

// Spawn the REAL Python notebook_kernel_worker.py subprocess for live AFM comm E2E.
const pyProc = spawn('python3', [workerPyPath], {
  stdio: ['pipe', 'pipe', 'inherit'],
})
const pyRl = readline.createInterface({ input: pyProc.stdout })
let pyReqSeq = 0
const pyPending = new Map()
pyRl.on('line', (line) => {
  const trimmed = line.trim()
  if (!trimmed) return
  const msg = JSON.parse(trimmed)
  const waiter = pyPending.get(msg.id)
  if (waiter) {
    pyPending.delete(msg.id)
    waiter(msg)
  }
})
const pyRpc = (payload) =>
  new Promise((resolveRpc) => {
    const id = `e2e_${++pyReqSeq}`
    pyPending.set(id, resolveRpc)
    pyProc.stdin.write(`${JSON.stringify({ ...payload, id })}\n`)
  })

const initCell = await pyRpc({
  op: 'execute_cell',
  cell_id: 'cell-live-1',
  code: `
import anywidget
class LiveCounter(anywidget.AnyWidget):
    _esm = "export default {}"
    count = 2
    doubled = 4

w = LiveCounter()

@w.on_change("count")
def _on_count(change):
    w.doubled = int(change["new"]) * 2

@w.on_msg
def _on_msg(widget, content, buffers):
    total = sum(buffers[0]) if buffers else 0
    widget.send({"ack": content.get("op"), "total": total}, [bytes([total, 77])])

w
`,
})
assert.equal(initCell.ok, true, `Python kernel init cell failed: ${JSON.stringify(initCell)}`)
const openedComm = initCell.opened_comms[0]
assert.ok(openedComm?.comm_id, 'Expected opened Anywidget comm from Python kernel')

let activeLeaseEpoch = 1
const commStates = new Map([
  [
    openedComm.comm_id,
    {
      commId: openedComm.comm_id,
      targetName: openedComm.target_name,
      modelModule: openedComm.model_module,
      modelName: openedComm.model_name,
      seq: 1,
      state: { ...openedComm.state },
      bufferPaths: [],
      buffers: [],
      closed: false,
    },
  ],
])
const sseClients = new Set()
const broadcastSse = (eventName, dataObj) => {
  const frame = `event: ${eventName}\ndata: ${JSON.stringify(dataObj)}\n\n`
  for (const res of sseClients) {
    res.write(frame)
  }
}
const sha256Digest = (b64) => {
  const raw = Buffer.from(b64, 'base64')
  return {
    digest: `sha256:${createHash('sha256').update(raw).digest('hex')}`,
    bytes: raw.byteLength,
    base64: b64,
  }
}
const readJsonBody = (req) =>
  new Promise((resolveBody, rejectBody) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      try {
        const txt = Buffer.concat(chunks).toString('utf8')
        resolveBody(txt ? JSON.parse(txt) : {})
      } catch (e) {
        rejectBody(e)
      }
    })
    req.on('error', rejectBody)
  })

const notebookApiMiddleware = async (req, res, next) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1')
  if (req.method === 'GET' && url.pathname === '/api/chat/v1/bootstrap') {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(
      JSON.stringify({
        schema: 'theorem.chat.bootstrap.v1',
        tenantId: 'e2e-tenant',
        csrfToken: 'e2e-csrf-token',
        principalId: 'e2e-principal',
        projects: { items: [] },
        uploadLimits: { maxCount: 10, maxTotalBytes: 1048576 },
      }),
    )
    return
  }
  if (
    req.method === 'GET' &&
    url.pathname === '/api/artifacts/v1/notebooks/nb-e2e/sessions/sess-e2e'
  ) {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(
      JSON.stringify({
        schema: 'theorem.notebook-runtime-session/1',
        notebookId: 'nb-e2e',
        sessionId: 'sess-e2e',
        leaseEpoch: activeLeaseEpoch,
        ownerPrincipal: 'e2e-principal',
        actorLabel: 'theorem:e2e-tenant/principal:e2e-principal',
        status: activeLeaseEpoch === 1 ? 'running' : 'superseded',
        runtimeHeads: ['rt-head-1'],
        commsHeads: ['cm-head-1'],
        executions: [],
        comms: Object.fromEntries(commStates.entries()),
      }),
    )
    return
  }
  if (
    req.method === 'GET' &&
    url.pathname === '/api/artifacts/v1/notebooks/nb-e2e/sessions/sess-e2e/events'
  ) {
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      connection: 'keep-alive',
    })
    res.write(': connected\n\n')
    sseClients.add(res)
    req.on('close', () => sseClients.delete(res))
    return
  }
  if (
    req.method === 'POST' &&
    url.pathname === '/api/artifacts/v1/notebooks/nb-e2e/sessions'
  ) {
    const body = await readJsonBody(req)
    if (body.takeover && body.expectedLeaseEpoch === activeLeaseEpoch) {
      const prev = activeLeaseEpoch
      activeLeaseEpoch += 1
      broadcastSse('session_superseded', {
        type: 'session_superseded',
        sessionId: 'sess-e2e',
        leaseEpoch: prev,
        supersededByEpoch: activeLeaseEpoch,
      })
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ leaseEpoch: activeLeaseEpoch }))
      return
    }
    res.writeHead(409, { 'content-type': 'application/json' })
    res.end(
      JSON.stringify({
        code: 'notebook_kernel_lease_conflict',
        detail: 'Active kernel lease already held.',
      }),
    )
    return
  }
  const commMatch =
    /^\/api\/artifacts\/v1\/notebooks\/nb-e2e\/sessions\/sess-e2e\/comms\/([^/]+)$/.exec(
      url.pathname,
    )
  if (req.method === 'POST' && commMatch) {
    if (req.headers['x-csrf-token'] !== 'e2e-csrf-token') {
      res.writeHead(403, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ code: 'csrf_invalid', detail: 'Missing CSRF token' }))
      return
    }
    const commId = decodeURIComponent(commMatch[1])
    const body = await readJsonBody(req)
    if (body.leaseEpoch !== activeLeaseEpoch) {
      res.writeHead(409, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          code: 'artifact_outputs_superseded',
          detail: `Kernel lease epoch ${body.leaseEpoch} superseded by epoch ${activeLeaseEpoch}`,
        }),
      )
      return
    }
    const held = commStates.get(commId)
    if (!held || held.closed) {
      res.writeHead(410, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ code: 'notebook_comm_closed', detail: 'Comm closed' }))
      return
    }
    if (body.action === 'update') {
      const delta = body.stateDelta ?? {}
      const bufsB64 = (body.buffers ?? []).map((b) => b.base64)
      const ans = await pyRpc({
        op: 'comm_update',
        comm_id: commId,
        state_delta: delta,
        buffer_paths: body.bufferPaths ?? [],
        buffers: bufsB64,
      })
      held.state = { ...held.state, ...delta, ...(ans.state_delta ?? {}) }
      const wireBufs = (ans.buffers ?? []).map(sha256Digest)
      const wireCustom = (ans.custom_messages ?? []).map((m) => ({
        content: m.content,
        buffers: (m.buffers ?? []).map(sha256Digest),
      }))
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          comm: held,
          stateDelta: { ...delta, ...(ans.state_delta ?? {}) },
          bufferPaths: ans.buffer_paths ?? [],
          buffers: wireBufs,
          customMessages: wireCustom,
          commsHeads: ['cm-head-2'],
        }),
      )
      return
    }
    if (body.action === 'custom') {
      const bufsB64 = (body.buffers ?? []).map((b) => b.base64)
      const ans = await pyRpc({
        op: 'comm_custom',
        comm_id: commId,
        content: body.content,
        buffers: bufsB64,
      })
      if (ans.state_delta && Object.keys(ans.state_delta).length > 0) {
        held.state = { ...held.state, ...ans.state_delta }
      }
      const wireBufs = (ans.buffers ?? []).map(sha256Digest)
      const wireCustom = (ans.custom_messages ?? []).map((m) => ({
        content: m.content,
        buffers: (m.buffers ?? []).map(sha256Digest),
      }))
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          comm: held,
          stateDelta: ans.state_delta ?? {},
          bufferPaths: ans.buffer_paths ?? [],
          buffers: wireBufs,
          customMessages: wireCustom,
          commsHeads: ['cm-head-2'],
        }),
      )
      return
    }
  }
  next()
}

const liveNotebookApiPlugin = {
  name: 'e2e:live-notebook-api',
  configureServer(server) {
    server.middlewares.use(notebookApiMiddleware)
  },
  configurePreviewServer(server) {
    server.middlewares.use(notebookApiMiddleware)
  },
}

// Read the exact pinned bootstrap script constants directly from the extracted
// @nteract/output-frame package (matches src/server/desktop/blocks/listener.ts).
const bootstrapSrc = readFileSync(
  resolve(root, 'packages/output-frame/src/bootstrap.ts'),
  'utf8',
)
const lifecycleSrc = readFileSync(
  resolve(root, 'packages/output-frame/src/lifecycle.ts'),
  'utf8',
)
const extractConst = (src, name) => {
  const m = new RegExp(`export const ${name}\\s*=\\s*"([^"]+)"`).exec(src)
  if (!m) throw new Error(`Could not read ${name}`)
  return m[1]
}
const BOOT_MESSAGE = extractConst(lifecycleSrc, 'BOOT_MESSAGE')
const BOOT_FAILED_MESSAGE = extractConst(lifecycleSrc, 'BOOT_FAILED_MESSAGE')
const RUNTIME_ENTRY = extractConst(lifecycleSrc, 'RUNTIME_ENTRY')
const BOOTSTRAP_SCRIPT = `"use strict";
addEventListener("message", function boot(event) {
  var data = event.data;
  if (event.source !== parent || !data || data.type !== "${BOOT_MESSAGE}" || typeof data.runtime !== "string") return;
  removeEventListener("message", boot);
  try {
    var script = document.createElement("script");
    script.textContent = data.runtime;
    document.body.append(script);
    var start = window.${RUNTIME_ENTRY};
    try { delete window.${RUNTIME_ENTRY}; } catch {}
    start(event);
  } catch {
    parent.postMessage({ type: "${BOOT_FAILED_MESSAGE}" }, "*");
  }
});
`
assert.ok(
  bootstrapSrc.includes('BOOT_MESSAGE'),
  'bootstrap.ts must match lifecycle constants',
)
const BOOTSTRAP_HTML = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><script>${BOOTSTRAP_SCRIPT}</script></body></html>`

// Start a real separate-origin HTTP server (origin B) enforcing exact Host check
// and strict OUTPUT_FRAME_CSP (mirrors src/server/desktop/blocks/listener.ts).
let allowedAppOrigin = ''
let bootstrapHits = 0
const bootstrapServer = createServer((req, res) => {
  const host = req.headers.host
  const addr = bootstrapServer.address()
  const expectedHost = `127.0.0.1:${addr.port}`
  if (host !== expectedHost) {
    res.writeHead(403, { 'content-type': 'text/plain' })
    res.end('Forbidden')
    return
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'content-type': 'text/plain' })
    res.end('Method not allowed')
    return
  }
  const url = new URL(req.url ?? '/', `http://${expectedHost}`)
  if (url.pathname !== '/__output-frame/v2/' && url.pathname !== '/__output-frame/v2') {
    res.writeHead(404, { 'content-type': 'text/plain' })
    res.end('Not found')
    return
  }
  bootstrapHits += 1
  const csp = [
    'sandbox allow-scripts',
    "default-src 'none'",
    "script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:",
    "style-src 'unsafe-inline'",
    "connect-src 'none'",
    'img-src data: blob:',
    'media-src data: blob:',
    'font-src data:',
    'worker-src blob:',
    "object-src 'none'",
    "frame-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors ${allowedAppOrigin}`,
  ].join('; ')
  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': csp,
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'cross-origin-resource-policy': 'cross-origin',
    'cache-control': 'no-store',
    'permissions-policy':
      'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  })
  res.end(req.method === 'HEAD' ? '' : BOOTSTRAP_HTML)
})

await new Promise((resolveListen) =>
  bootstrapServer.listen(0, '127.0.0.1', resolveListen),
)
const bootstrapPort = bootstrapServer.address().port
const bootstrapUrl = `http://127.0.0.1:${bootstrapPort}/__output-frame/v2/`

// Inject <meta name="theorem:output-frame-url"> into the E2E page so the app
// resolves the separate-origin bootstrap via its real production path.
const injectBootstrapMeta = {
  name: 'e2e:output-frame-meta',
  transformIndexHtml(html) {
    return html.replace(
      '</head>',
      `  <meta name="theorem:output-frame-url" content="${bootstrapUrl}" />\n  </head>`,
    )
  },
}

// Stub unused sibling renderers imported by artifact-renderers.tsx (which pull
// TanStack Start server functions / terminal-wasm when harness.mjs runs without
// the TanStack Start Vite plugin) while keeping ArtifactView, artifact-registry,
// artifact-renderers, MarkdownDocument, OutputFrameArtifact, OutputFrameView,
// @nteract/output-frame, and frame-runtime.gen.ts 100% real.
const unusedArtifactSiblings = new Map([
  [
    '@/components/blocks/document-app',
    'export const DocumentApp = () => null; export const DocumentAppView = () => null;\n',
  ],
  ['./app-revision-frame', 'export const AppPreview = () => null;\n'],
  ['./document-card', 'export const DocumentCard = () => null;\n'],
  ['./app-history', 'export const AppRevision = () => null;\n'],
  [
    './notebook-artifact',
    'export const NotebookArtifact = () => null; export const NotebookRuntime = () => null;\n',
  ],
  ['./openui/renderer', 'export const OpenUIArtifact = () => null;\n'],
  [
    '@/components/chat/scene-part',
    'export const SceneFromElsewhere = () => null; export const SceneInConversation = () => null; export const SceneInReply = () => null;\n',
  ],
  [
    './artifact-runtime-host',
    'export const HostedArtifact = () => null; export const mountRuntimes = () => {}; export const runtimeElsewhere = () => undefined; export const useRuntimeHostPresent = () => false; export const versionName = () => ({});\n',
  ],
  [
    '@/components/assistant-ui/elements/mermaid-diagram',
    'export const MermaidDiagram = () => null;\n',
  ],
  [
    '@/components/assistant-ui/elements/code-file',
    'export const CodeFile = () => null;\n',
  ],
  [
    '@/components/assistant-ui/elements/dependency-graph',
    'export const DependencyGraph = () => null; export const readGraph = () => undefined;\n',
  ],
])

const unrelatedSiblingStub = {
  name: 'e2e:unrelated-sibling-stub',
  enforce: 'pre',
  resolveId(id, importer) {
    if (
      importer?.endsWith('artifact-renderers.tsx') &&
      unusedArtifactSiblings.has(id)
    ) {
      return `\0e2e:artifact-sibling:${id}`
    }
    if (id === '@/terminal-wasm/theorem_terminal') {
      return '\0e2e:terminal-wasm-stub'
    }
  },
  load(id) {
    if (id.startsWith('\0e2e:artifact-sibling:')) {
      return unusedArtifactSiblings.get(
        id.slice('\0e2e:artifact-sibling:'.length),
      )
    }
    if (id === '\0e2e:terminal-wasm-stub') {
      return 'export default async () => {};\n'
    }
  },
}

const pageServer = await servePage('output-frame', [
  {
    name: 'e2e:output-frame-wasm-dependencies',
    // Use the same URL-based WASM initialization as the app's Vite client.
    config: () => ({
      optimizeDeps: { exclude: ['@automerge/automerge'] },
      resolve: {
        alias: [{
          find: /^@automerge\/automerge$/,
          replacement: resolve(root, 'src/lib/sync/automerge/browser.ts'),
        }],
      },
    }),
  },
  liveNotebookApiPlugin,
  injectBootstrapMeta,
  unrelatedSiblingStub,
  tailwindcss(),
  viteReact(),
])
allowedAppOrigin = new URL(pageServer.url).origin

const browser = await chromium.launch(
  process.env.E2E_CHROMIUM ? { executablePath: process.env.E2E_CHROMIUM } : undefined,
)

try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 1000 },
  })
  const page = await context.newPage()

  const pageErrors = []
  const hostSecretProbeHits = []
  const runtimeChunkHits = []
  const modelApiHits = []

  page.on('pageerror', (err) => pageErrors.push(err.message))
  page.on('request', (req) => {
    const url = req.url()
    if (url.includes('/host-secret-probe')) hostSecretProbeHits.push(url)
    if (url.includes('frame-runtime') || url.includes('output-frame-renderer')) {
      runtimeChunkHits.push(url)
    }
    if (
      (url.includes('/api/chat') && !url.includes('/api/chat/v1/bootstrap')) ||
      url.includes('/api/models') ||
      url.includes('/mcp')
    ) {
      modelApiHits.push(url)
    }
  })

  await page.goto(pageServer.url, { waitUntil: 'networkidle' })
  await page.locator('#doc-initial article').waitFor()

  // 1. Verify lazy loading: before opening any output artifact, 0 bootstrap hits,
  // 0 iframes, and 0 output-frame-renderer/frame-runtime chunks fetched!
  assert.equal(bootstrapHits, 0, 'bootstrap must not be fetched before output mounts')
  assert.equal(
    runtimeChunkHits.length,
    0,
    `expected zero eager runtime chunk requests before output mounts, got ${JSON.stringify(runtimeChunkHits)}`,
  )
  assert.equal(await page.locator('iframe').count(), 0)

  // 2. Open registered ArtifactView suite.
  await page.locator('#btn-open-outputs').click()

  // Wait for AFM, follow, pin, and code-reload views to reach ready.
  for (const sel of [
    '#view-afm [data-slot="theorem-output-frame"][data-output-state="ready"]',
    '#view-follow [data-slot="theorem-output-frame"][data-output-state="ready"]',
    '#view-pin [data-slot="theorem-output-frame"][data-output-state="ready"]',
    '#view-code-reload [data-slot="theorem-output-frame"][data-output-state="ready"]',
    '#view-module [data-slot="theorem-output-frame"][data-output-state="ready"]',
    '#view-live-comm [data-slot="theorem-output-frame"][data-output-state="ready"]',
    '#view-live-pinned [data-slot="theorem-output-frame"][data-output-state="ready"]',
  ]) {
    try {
      await page.locator(sel).waitFor({ timeout: 20_000 })
    } catch (err) {
      const afmHtml = await page.locator('#view-afm').innerHTML().catch(() => '')
      console.error('DEBUG #view-afm HTML:', afmHtml)
      console.error('DEBUG bootstrapHits:', bootstrapHits)
      console.error('DEBUG pageErrors:', pageErrors)
      throw err
    }
  }

  assert.ok(bootstrapHits >= 4, `expected separate-origin bootstrap hits >= 4, got ${bootstrapHits}`)
  assert.ok(
    runtimeChunkHits.length >= 1,
    'expected lazy output-frame runtime chunk load after opening outputs',
  )

  // 3. Verify AFM widget: real click interaction, local save_changes() no-op,
  // send() refusal, CSP isolation, and theme sync WITHOUT resetting clicked state!
  const afmIframe = page.frameLocator('#view-afm iframe')
  await afmIframe.locator('#count-val').waitFor()
  assert.equal(await afmIframe.locator('#count-val').textContent(), 'count:0')

  await afmIframe.locator('#inc-btn').click()
  await afmIframe.locator('#inc-btn').click()
  assert.equal(await afmIframe.locator('#count-val').textContent(), 'count:2')

  await afmIframe.locator('#probe-send').click()
  const sendText = await afmIframe.locator('#send-result').textContent()
  assert.ok(
    sendText && sendText.startsWith('blocked:'),
    `expected model.send() to fail cleanly with no-backend error, got "${sendText}"`,
  )

  await afmIframe.locator('#probe-security').click()
  await afmIframe.locator('#sec-result').filter({ hasText: 'origin' }).waitFor()
  const secReport = JSON.parse(
    (await afmIframe.locator('#sec-result').textContent()) || '{}',
  )
  assert.equal(secReport.origin, 'null', 'iframe must run in an opaque null origin')
  assert.equal(secReport.parentDomBlocked, true, 'parent DOM access must be blocked')
  assert.equal(secReport.storageBlocked, true, 'storage access must be blocked')
  assert.equal(secReport.fetchBlocked, true, 'outbound fetch must be blocked by connect-src none')
  assert.deepEqual(
    hostSecretProbeHits,
    [],
    'host origin must receive zero fetch requests from sandboxed iframe',
  )

  // Verify iframe sandbox attribute is strictly "allow-scripts" (no allow-same-origin).
  const afmSandbox = await page
    .locator('#view-afm iframe')
    .getAttribute('sandbox')
  assert.equal(afmSandbox, 'allow-scripts')

  // Theme switch light -> dark updates iframe host context WITHOUT remounting or resetting count!
  assert.equal(await afmIframe.locator('#theme-val').textContent(), 'theme:light')
  await page.evaluate(() => document.documentElement.classList.add('dark'))
  await afmIframe.locator('#theme-val').filter({ hasText: 'theme:dark' }).waitFor()
  assert.equal(
    await afmIframe.locator('#count-val').textContent(),
    'count:2',
    'theme switch must NOT reset widget state',
  )
  assert.equal(
    await page
      .locator('#view-afm [data-slot="theorem-output-frame"]')
      .getAttribute('data-mount-count'),
    '1',
    'theme switch must NOT remount the iframe',
  )
  await page.evaluate(() => document.documentElement.classList.remove('dark'))
  await afmIframe.locator('#theme-val').filter({ hasText: 'theme:light' }).waitFor()

  // 4. Verify two views of one retained source: follow vs pin + data-only setData update!
  const followFrame = page.frameLocator('#view-follow iframe')
  const pinFrame = page.frameLocator('#view-pin iframe')
  const moduleFrame = page.frameLocator('#view-module iframe')
  await followFrame.locator('#telemetry-readout').waitFor()
  await pinFrame.locator('#telemetry-readout').waitFor()
  await moduleFrame.locator('#module-readout').waitFor()
  assert.equal(await followFrame.locator('#telemetry-readout').textContent(), 'west:100')
  assert.equal(await pinFrame.locator('#telemetry-readout').textContent(), 'west:100')
  assert.equal(await moduleFrame.locator('#module-readout').textContent(), 'mod:west:100')

  await page.locator('#btn-mutate-data').click()
  await followFrame
    .locator('#telemetry-readout')
    .filter({ hasText: 'west:250' })
    .waitFor({ timeout: 10_000 })
  await moduleFrame
    .locator('#module-readout')
    .filter({ hasText: 'mod:west:250' })
    .waitFor({ timeout: 10_000 })
  assert.equal(
    await page
      .locator('#view-module [data-slot="theorem-output-frame"]')
      .getAttribute('data-mount-count'),
    '1',
    'module view FileObject live refresh must not remount code',
  )

  // Follow updated via setData without re-executing code (mount-count still 1, data-updates = 1)!
  assert.equal(
    await page
      .locator('#view-follow [data-slot="theorem-output-frame"]')
      .getAttribute('data-mount-count'),
    '1',
    'data-only refresh must NOT re-execute code or remount iframe',
  )
  assert.equal(
    await page
      .locator('#view-follow [data-slot="theorem-output-frame"]')
      .getAttribute('data-data-updates'),
    '1',
  )
  // Pin view remained completely unchanged at west:100!
  assert.equal(await pinFrame.locator('#telemetry-readout').textContent(), 'west:100')
  assert.equal(
    await page
      .locator('#view-pin [data-slot="theorem-output-frame"]')
      .getAttribute('data-data-updates'),
    '0',
  )

  // 5. Verify selection, Ask composer reference, and close/reopen identity preservation!
  await page.locator('#view-follow [data-action="toggle-selection"]').click()
  assert.equal(
    await page.locator('#view-follow [data-action="toggle-selection"]').textContent(),
    'Selected',
  )
  await page.locator('#view-follow [data-action="ask-output"]').click()
  const asked = JSON.parse(
    (await page.locator('#asked-refs').textContent()) || '[]',
  )
  assert.equal(asked.length, 1)
  const followView = page.locator('#view-follow [data-slot="theorem-output-frame"]')
  const followViewId = await followView.getAttribute('data-view-id')
  assert.ok(followViewId)
  const { selection } = JSON.parse(asked[0].excerpt)
  assert.equal(selection.state.runId, 'run-live-1')
  assert.equal(selection.state.artifactId, 'telemetry-follow')
  assert.equal(selection.state.viewId, followViewId)
  assert.equal(selection.entityId, followViewId)

  // Close (unmount) Follow view, verify clean teardown (0 iframes inside #view-follow), then reopen!
  await page.locator('#btn-toggle-follow').click()
  await page.locator('#view-follow [data-slot="follow-closed"]').waitFor()
  assert.equal(await page.locator('#view-follow iframe').count(), 0)

  await page.locator('#btn-toggle-follow').click()
  await page
    .locator('#view-follow [data-slot="theorem-output-frame"][data-output-state="ready"]')
    .waitFor({ timeout: 15_000 })
  assert.equal(
    await page.locator('#view-follow [data-action="toggle-selection"]').textContent(),
    'Selected',
    'selection must survive close/reopen',
  )
  assert.equal(await followView.getAttribute('data-view-id'), followViewId)
  assert.equal(
    await page.locator('#view-follow [data-slot="run-ref"]').textContent(),
    'run:run-live-1',
    'run ref must survive close/reopen',
  )
  assert.equal(await page.locator('#view-follow iframe').count(), 1)
  assert.equal(await followFrame.locator('#telemetry-readout').textContent(), 'west:250')

  // 6. Verify explicit code update (allowCodeReload: true) remounts cleanly v1 -> v2.
  const reloadFrame = page.frameLocator('#view-code-reload iframe')
  assert.equal(await reloadFrame.locator('#code-ver').textContent(), 'code:v1')
  await page.locator('#btn-update-code').click()
  await reloadFrame
    .locator('#code-ver')
    .filter({ hasText: 'code:v2' })
    .waitFor({ timeout: 15_000 })
  assert.equal(
    await page
      .locator('#view-code-reload [data-slot="theorem-output-frame"]')
      .getAttribute('data-mount-count'),
    '2',
  )

  // 7. Verify all negative/security states render visibly unavailable with 0 iframes!
  const expectedNegatives = [
    ['#view-tampered', 'tampered'],
    ['#view-unauthorized', 'unauthorized'],
    ['#view-wrong-scope', 'wrong_scope'],
    ['#view-oversized', 'oversized'],
    ['#view-unpinned-code', 'invalid_spec'],
  ]
  for (const [sel, expectedCode] of expectedNegatives) {
    const fig = page.locator(`${sel} [data-slot="theorem-output-frame"]`)
    await fig.waitFor()
    assert.equal(
      await fig.getAttribute('data-output-state'),
      'unavailable',
      `${sel} must be unavailable`,
    )
    assert.equal(
      await fig.getAttribute('data-error-code'),
      expectedCode,
      `${sel} error code mismatch`,
    )
    assert.equal(
      await page.locator(`${sel} iframe`).count(),
      0,
      `${sel} must mount zero iframes`,
    )
  }

  // 8. Delete retained data source -> follow transitions visibly to missing (0 iframes),
  // while pinned view remains rendered on its pinned bytes!
  await page.locator('#btn-delete-data').click()
  await page
    .locator(
      '#view-follow [data-slot="theorem-output-frame"][data-output-state="unavailable"][data-error-code="missing"]',
    )
    .waitFor({ timeout: 10_000 })
  assert.equal(
    await page.locator('#view-follow iframe').count(),
    0,
    'missing follow source must tear down stale iframe',
  )
  assert.equal(
    await pinFrame.locator('#telemetry-readout').textContent(),
    'west:100',
    'pinned view must stay unchanged when live source is deleted',
  )

  // 8b. Verify Slice 2b live kernel-backed AFM comms over separate-origin /__output-frame/v2/
  // against the REAL Python notebook_kernel_worker.py subprocess, while historical
  // pinned revision (`latest={false}`) stays frozen on read-only `local-afm`!
  assert.equal(
    await page
      .locator('#view-live-comm [data-slot="theorem-output-frame"]')
      .getAttribute('data-execution-model'),
    'live-kernel-comm',
  )
  assert.equal(
    await page
      .locator('#view-live-comm [data-slot="execution-badge"]')
      .textContent(),
    'Live Kernel',
  )
  assert.equal(
    await page
      .locator('#view-live-pinned [data-slot="theorem-output-frame"]')
      .getAttribute('data-execution-model'),
    'local-afm',
    'historical pinned revision must downgrade to read-only local-afm',
  )
  assert.equal(
    await page
      .locator('#view-live-pinned [data-slot="execution-badge"]')
      .textContent(),
    'Local AFM',
  )
  assert.equal(
    await page.locator('#view-live-comm iframe').getAttribute('sandbox'),
    'allow-scripts',
  )

  const liveCommFrame = page.frameLocator('#view-live-comm iframe')
  const livePinnedFrame = page.frameLocator('#view-live-pinned iframe')
  await liveCommFrame.locator('#live-state').filter({ hasText: 'count:2/doubled:4' }).waitFor()
  await page.locator('#view-live-comm [data-output-state="ready"][data-comm-state="connected"]').waitFor()
  await livePinnedFrame.locator('#live-state').waitFor()
  assert.equal(
    await liveCommFrame.locator('#live-state').textContent(),
    'count:2/doubled:4',
  )
  assert.equal(
    await livePinnedFrame.locator('#live-state').textContent(),
    'count:-1/doubled:-2',
  )

  // Real save_changes() -> Python @w.on_change("count") computes w.doubled = 22!
  await liveCommFrame.locator('#live-inc-btn').click()
  await liveCommFrame
    .locator('#live-state')
    .filter({ hasText: 'count:11/doubled:22' })
    .waitFor({ timeout: 10_000 })
  // Historical pinned view stays frozen at the published -1/-2.
  assert.equal(
    await livePinnedFrame.locator('#live-state').textContent(),
    'count:-1/doubled:-2',
    'pinned historical revision must not mutate when live kernel comm advances',
  )

  // Real model.send(content, callbacks, [Uint8Array([10, 20, 30])]) -> Python @w.on_msg
  // sums binary buffer (60) and replies with binary DataView [60, 77]!
  await liveCommFrame.locator('#live-send-binary').click()
  await liveCommFrame
    .locator('#live-custom')
    .filter({ hasText: '"total":60' })
    .waitFor({ timeout: 10_000 })
  const customPayload = JSON.parse(
    (await liveCommFrame.locator('#live-custom').textContent()) || '{}',
  )
  assert.deepEqual(customPayload, {
    msg: { ack: 'sum', total: 60 },
    bytes: [60, 77],
  })

  // Secondary runner supersedes kernel lease (epoch 1 -> 2) -> SSE pushes session_superseded,
  // host displays visible superseded alert, and iframe fails closed on subsequent send()!
  await page.locator('#btn-supersede-lease').click()
  await page
    .locator(
      '#view-live-comm [data-slot="output-comm-status"][data-comm-status="superseded"]',
    )
    .waitFor({ timeout: 10_000 })
  assert.equal(await page.locator('#view-live-comm iframe').isVisible(), false)
  await liveCommFrame.locator('#live-send-binary').evaluate((button) => button.click())
  await liveCommFrame
    .locator('#live-err')
    .filter({ hasText: 'err:' })
    .waitFor({ state: 'attached', timeout: 5_000 })

  // 9. Zero page errors & zero unsolicited model/MCP calls!
  assert.deepEqual(pageErrors, [], `unexpected page errors: ${pageErrors.join('; ')}`)
  assert.deepEqual(
    modelApiHits,
    [],
    `expected zero unsolicited model/MCP calls, got ${JSON.stringify(modelApiHits)}`,
  )

  console.log(
    `PASS e2e:output-frame (${pageServer.built ? 'built' : 'dev'}): separate-origin bootstrap (${bootstrapHits} hits), lazy runtime load verified, standalone local-afm + live-kernel-comm (real Python notebook_kernel_worker.py save_changes/@on_change + send/msg:custom binary DataView roundtrip + pinned historical local-afm freeze + 409 lease supersession fail-closed), opaque null origin+CSP isolation, theme sync, follow/pin setData, 0 model calls`,
  )
} finally {
  for (const res of sseClients) {
    try {
      res.end()
    } catch {}
  }
  sseClients.clear()
  pyRl.close()
  try {
    pyProc.stdin.write(`${JSON.stringify({ id: 'shutdown', op: 'shutdown' })}\n`)
  } catch {}
  pyProc.kill('SIGTERM')
  await browser.close()
  await pageServer.close()
  bootstrapServer.close()
}
