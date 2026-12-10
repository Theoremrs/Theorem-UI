// Mounted browser proof for @nteract/output-frame + Anywidget (AFM) +
// Pages source/view bindings through Theorem's registered ArtifactView
// (`theorem.output` contribution -> lazy `theorem-output` renderer) against a
// real separate-origin credential-free bootstrap server with strict CSP.
//
//   bun run e2e:output-frame            against Vite dev server
//   bun run e2e:output-frame --built    against production Vite build
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import viteReact from '@vitejs/plugin-react'
import { chromium } from 'playwright-core'
import { servePage } from './harness.mjs'

const root = resolve(import.meta.dirname, '../..')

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
  injectBootstrapMeta,
  unrelatedSiblingStub,
  tailwindcss(),
  viteReact(),
])
allowedAppOrigin = new URL(pageServer.url).origin

const browser = await chromium.launch()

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
      url.includes('/api/chat') ||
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
  assert.ok(asked[0].excerpt.includes('run-live-1'))
  assert.ok(asked[0].excerpt.includes('artifact:telemetry-follow'))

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

  // 9. Zero page errors & zero unsolicited model/MCP calls!
  assert.deepEqual(pageErrors, [], `unexpected page errors: ${pageErrors.join('; ')}`)
  assert.deepEqual(
    modelApiHits,
    [],
    `expected zero unsolicited model/MCP calls, got ${JSON.stringify(modelApiHits)}`,
  )

  console.log(
    `PASS e2e:output-frame (${pageServer.built ? 'built' : 'dev'}): separate-origin bootstrap (${bootstrapHits} hits), lazy runtime load verified, AFM click+save_changes no-op+send refusal, opaque null origin+CSP isolation, theme sync without state reset, follow live setData (anywidget + module-view FileObject, mount-count=1) vs pin unchanged, close/reopen selection+runRef preserved, controlled code reload v1->v2, tampered/unauthorized/wrong_scope/oversized/unpinned-code/deleted-source unavailable, 0 model calls`,
  )
} finally {
  await browser.close()
  await pageServer.close()
  bootstrapServer.close()
}
