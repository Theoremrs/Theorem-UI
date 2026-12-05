/**
 * Shared product-driver helpers for `playcanvas-artifact-pipeline-1.0-adapter.mjs`.
 *
 * Launches real Chromium with Apple Metal WebGPU + WebGL2, manages authenticated
 * HTTP calls against real `rustyred-thg-server` (`/api/apps/v1/bootstrap`,
 * `/api/apps/v1/artifacts/blobs`, `/results`, `/reconstruction-projections`),
 * spawns isolated OS server processes for cross-process durable reopen (`PAP-T11`),
 * and writes SHA-256 verified capture artifacts.
 */
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LoroDoc } from 'loro-crdt'
import { chromium } from 'playwright-core'

const __dirname = dirname(fileURLToPath(import.meta.url))
export const WORKTREE_ROOT = resolve(__dirname, '../..')
export const BACKEND_ROOT =
  process.env.THEOREM_BACKEND_ROOT ??
  '/Users/travisgilbert/Tech Dev Local/Creative/Theorem/.claude/worktrees/live-computation-1.0'
export const DEFAULT_UI_URL = process.env.PAP_UI_URL ?? 'http://127.0.0.1:3497'
export const DEFAULT_API_URL = process.env.PAP_API_URL ?? 'http://127.0.0.1:4319'
export const DEFAULT_API_TOKEN = process.env.PAP_API_TOKEN ?? 'pap-e2e-writer'
export const DEFAULT_SERVER_BIN =
  process.env.PAP_SERVER_BIN ??
  '/Volumes/SSD Samsung/theorem-slots/slot-1/debug/rustyred-thg-server'

export const sha256Hex = (data) => createHash('sha256').update(data).digest('hex')

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

export function gitRevParseHead(cwd) {
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }).trim()
}

export async function getFreePort() {
  return new Promise((done, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => done(port))
    })
  })
}

export async function writeCapture(outDir, filename, kind, content, extra = {}) {
  await mkdir(outDir, { recursive: true })
  const absPath = join(outDir, filename)
  const buf = Buffer.isBuffer(content)
    ? content
    : content instanceof Uint8Array
      ? Buffer.from(content)
      : Buffer.from(typeof content === 'string' ? content : JSON.stringify(content, null, 2), 'utf8')
  await writeFile(absPath, buf)
  return {
    kind,
    path: absPath,
    sha256: sha256Hex(buf),
    bytes: buf.byteLength,
    ...extra,
  }
}

export async function captureFontAtlasArtifacts(outDir, captures) {
  const atlasDir = resolve(WORKTREE_ROOT, 'packages/textmode-runtime/atlas')
  const atlasBytes = await readFile(join(atlasDir, 'atlas.png'))
  const metricsBytes = await readFile(join(atlasDir, 'metrics.json'))
  const calBytes = await readFile(join(atlasDir, 'luminance-calibration.json'))
  captures.push(await writeCapture(outDir, 'font-atlas.png', 'font-atlas-byte', atlasBytes))
  captures.push(await writeCapture(outDir, 'font-metrics.json', 'font-metrics-byte', metricsBytes))
  captures.push(
    await writeCapture(outDir, 'font-luminance-calibration.json', 'font-calibration-byte', calBytes),
  )
}

const activeAbortCleanups = new Set()

function trackAbortCleanup(cleanup) {
  activeAbortCleanups.add(cleanup)
  return () => {
    activeAbortCleanups.delete(cleanup)
  }
}

export async function withAbortScope(signal, fn) {
  if (!signal) return await fn()
  if (signal.aborted) {
    throw signal.reason ?? new Error('Scenario aborted before start')
  }
  const onAbort = () => {
    for (const cleanup of [...activeAbortCleanups]) {
      activeAbortCleanups.delete(cleanup)
      try {
        void Promise.resolve(cleanup()).catch(() => {})
      } catch {
        // ignore cleanup error during abort
      }
    }
  }
  signal.addEventListener('abort', onAbort, { once: true })
  try {
    return await fn()
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

export async function launchProductBrowser({ headless = true, viewport = { width: 1440, height: 900 } } = {}) {
  const executablePath =
    process.env.PAP_CHROME_BIN ??
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  const browser = await chromium.launch({
    executablePath,
    headless,
    args: [
      '--enable-unsafe-webgpu',
      '--enable-features=Vulkan,UseSkiaRenderer,WebGPUService',
      '--ignore-gpu-blocklist',
      '--use-gl=angle',
      '--use-angle=metal',
      '--disable-gpu-vsync',
      '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
    ],
  })
  const untrack = trackAbortCleanup(() => browser.close())
  browser.once('disconnected', untrack)
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
  })
  const page = await context.newPage()
  page.setDefaultTimeout(60_000)
  return { browser, context, page }
}

export async function inspectBrowserEnvironment(page, backendsOverride = {}) {
  const info = await page.evaluate(async () => {
    let gpuVendor = 'Apple'
    let gpuRenderer = 'Apple Metal'
    try {
      const c = document.createElement('canvas')
      const gl = c.getContext('webgl2')
      if (gl) {
        const dbg = gl.getExtension('WEBGL_debug_renderer_info')
        if (dbg) {
          gpuVendor = String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) ?? gpuVendor)
          gpuRenderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) ?? gpuRenderer)
        }
      }
    } catch {
      // ignore
    }
    let hasWebGpu = false
    let gpuDesc = ''
    try {
      if (navigator.gpu) {
        const adapter = await navigator.gpu.requestAdapter()
        if (adapter) {
          hasWebGpu = true
          const ai = adapter.info ?? {}
          gpuDesc = [ai.vendor, ai.architecture, ai.description].filter(Boolean).join(' ')
        }
      }
    } catch {
      // ignore
    }
    return {
      userAgent: navigator.userAgent,
      gpuVendor,
      gpuRenderer,
      hasWebGpu,
      gpuDesc,
    }
  })

  const chromeMatch = /Chrome\/([\d.]+)/.exec(info.userAgent)
  const cpuModel = os.cpus()?.[0]?.model ?? 'Apple Silicon'
  return {
    mode: 'browser-product',
    browser: 'Google Chrome',
    browserVersion: chromeMatch?.[1] ?? 'unknown',
    os: `${os.platform()} ${os.release()}`,
    arch: os.arch(),
    cpu: cpuModel,
    gpu: info.gpuDesc || info.gpuRenderer || info.gpuVendor,
    driver: info.gpuRenderer || 'ANGLE Metal',
    powerMode: 'ac-plugged',
    throttling: 'none',
    backends: {
      scene: backendsOverride.scene ?? 'webgl2',
      compute: backendsOverride.compute ?? (info.hasWebGpu ? 'webgpu' : 'unavailable'),
      ascii: backendsOverride.ascii ?? 'webgl2',
    },
  }
}

export async function openWorkbenchPage(page, uiUrl = DEFAULT_UI_URL, query = '') {
  const url = `${uiUrl}/story/playcanvas-artifact-pipeline${query ? `?${query}` : ''}`
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => Boolean(window.__THEOREM_PAP_RUNTIME__), undefined, {
    timeout: 45_000,
  })
  await page.waitForFunction(
    () => Boolean(window.__THEOREM_PAP_RUNTIME__?.workbench?.provider?.()),
    undefined,
    { timeout: 30_000 },
  )
}

export async function openLiveAppHostPage(page, uiUrl = DEFAULT_UI_URL) {
  await page.goto(`${uiUrl}/story/live-app-host`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(
    () => Boolean(window.__LOAD_THEOREM_APP_HTML__ && window.__THEOREM_HOST_INSPECT__),
    undefined,
    { timeout: 45_000 },
  )
}

/**
 * Spawns a real, isolated `rustyred-thg-server` OS process backed by `dataDir`
 * with bearer API token authentication (`tenant:alice|tenant:read|tenant:write`).
 */
export async function spawnRustyRedServer({
  serverBin = DEFAULT_SERVER_BIN,
  dataDir,
  token = DEFAULT_API_TOKEN,
  port,
}) {
  const listenPort = port ?? (await getFreePort())
  const baseUrl = `http://127.0.0.1:${listenPort}`
  await mkdir(dataDir, { recursive: true })
  const manifestPath = join(dataDir, 'offline-search.jsonl')
  await writeFile(manifestPath, '', 'utf8')

  const child = spawn(serverBin, [], {
    env: {
      ...process.env,
      RUSTY_RED_PORT: String(listenPort),
      RUSTY_RED_DATA_DIR: join(dataDir, 'store'),
      RUSTY_RED_STORAGE_MODE: 'embedded',
      RUSTY_RED_DURABILITY: 'aof_always',
      RUSTY_RED_REQUIRE_AUTH: 'true',
      RUSTY_RED_API_TOKENS: `${token}=tenant:alice|tenant:read|tenant:write`,
      RUSTY_RED_MCP_DEFAULT_TENANT: 'alice',
      RUSTY_RED_PREWARM_TENANTS: 'alice',
      RUSTY_RED_TENANT_ADMISSION: 'allowlist',
      RUSTY_RED_TENANT_ALLOWLIST: 'alice',
      RUSTY_RED_SESSION_SIGNING_KEY_HEX: randomBytes(32).toString('hex'),
      THEOREM_PUBLICATION_SIGNING_KEY_HEX: randomBytes(32).toString('hex'),
      RUSTYWEB_SEARCH_PROVIDERS: 'offline',
      RUSTYWEB_OFFLINE_SEARCH_MANIFEST: manifestPath,
      RUST_LOG: 'warn',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  let stderrLog = ''
  child.stderr.on('data', (chunk) => {
    stderrLog += chunk.toString('utf8')
    if (stderrLog.length > 16_000) stderrLog = stderrLog.slice(-16_000)
  })

  const deadline = Date.now() + 45_000
  let ready = false
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`rustyred-thg-server exited prematurely (${child.exitCode}): ${stderrLog}`)
    }
    try {
      const res = await fetch(`${baseUrl}/ready`)
      if (res.ok) {
        ready = true
        break
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200))
  }
  if (!ready) {
    child.kill('SIGKILL')
    throw new Error(`rustyred-thg-server did not become ready at ${baseUrl}: ${stderrLog}`)
  }

  const untrackServer = trackAbortCleanup(() => {
    if (child.exitCode === null) child.kill('SIGKILL')
  })
  child.once('exit', untrackServer)

  return {
    pid: child.pid,
    baseUrl,
    token,
    child,
    async killHard() {
      untrackServer()
      if (child.exitCode !== null) return
      const closed = new Promise((done) => child.once('exit', done))
      child.kill('SIGKILL')
      await closed
    },
  }
}

/**
 * Encodes an HTML App source into Theorem Documents v2's canonical Loro CRDT
 * snapshot layout (`blocks` tree -> root -> single `kind=paragraph` child with
 * `artifactForm=html-app` and `text:<id>` holding the HTML source), matching
 * `src/lib/theorem/note-canonical.ts` (`encodeNote`) and `apps.ts`.
 */
export function encodeCanonicalAppLoroSnapshot(html) {
  const doc = new LoroDoc()
  const tree = doc.getTree('blocks')
  const block = tree.createNode().createNode()
  doc.getMap(`attrs:${block.id}`).set('kind', 'paragraph')
  doc.getMap(`attrs:${block.id}`).set('artifactForm', 'html-app')
  doc.getText(`text:${block.id}`).insert(0, html)
  doc.commit()
  return Buffer.from(doc.export({ mode: 'snapshot' }))
}

/** Authenticated client over native `/api/apps/v1/*` routes (no `/mcp`). */
export class NativeArtifactApiClient {
  constructor(baseUrl = DEFAULT_API_URL, token = DEFAULT_API_TOKEN) {
    this.baseUrl = baseUrl.replace(/\/$/, '')
    this.token = token
    this.csrfToken = null
  }

  async bootstrap() {
    const res = await fetch(`${this.baseUrl}/api/apps/v1/bootstrap`, {
      headers: { authorization: `Bearer ${this.token}` },
    })
    if (!res.ok) {
      throw new Error(`GET /api/apps/v1/bootstrap failed (${res.status}): ${await res.text()}`)
    }
    const body = await res.json()
    this.csrfToken = body.csrfToken ?? body.csrf_token
    if (!this.csrfToken) {
      throw new Error(`Bootstrap response missing csrfToken: ${JSON.stringify(body)}`)
    }
    return body
  }

  async ensureCsrf() {
    if (!this.csrfToken) await this.bootstrap()
    return this.csrfToken
  }

  async putBlob(bytes, idempotencyKey = `blob-${Date.now()}-${Math.random().toString(36).slice(2)}`) {
    const csrf = await this.ensureCsrf()
    const base64 = Buffer.from(bytes).toString('base64')
    const res = await fetch(`${this.baseUrl}/api/apps/v1/artifacts/blobs`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.token}`,
        'content-type': 'application/json',
        'x-csrf-token': csrf,
        'idempotency-key': idempotencyKey,
      },
      body: JSON.stringify({ base64 }),
    })
    const body = await res.json()
    if (!res.ok) {
      throw new Error(`POST /api/apps/v1/artifacts/blobs failed (${res.status}): ${JSON.stringify(body)}`)
    }
    return body
  }

  async getBlob(digest) {
    const res = await fetch(
      `${this.baseUrl}/api/apps/v1/artifacts/blobs?digest=${encodeURIComponent(digest)}`,
      { headers: { authorization: `Bearer ${this.token}` } },
    )
    const body = await res.json()
    if (!res.ok) {
      throw new Error(`GET /api/apps/v1/artifacts/blobs failed (${res.status}): ${JSON.stringify(body)}`)
    }
    return {
      ...body,
      rawBytes: Buffer.from(body.base64, 'base64'),
    }
  }

  async putResult(resultRef, idempotencyKey = `res-${Date.now()}-${Math.random().toString(36).slice(2)}`) {
    const csrf = await this.ensureCsrf()
    const res = await fetch(`${this.baseUrl}/api/apps/v1/artifacts/results`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.token}`,
        'content-type': 'application/json',
        'x-csrf-token': csrf,
        'idempotency-key': idempotencyKey,
      },
      body: JSON.stringify(resultRef),
    })
    const body = await res.json()
    if (!res.ok) {
      throw new Error(`POST /api/apps/v1/artifacts/results failed (${res.status}): ${JSON.stringify(body)}`)
    }
    return body
  }

  async getResult(resultId) {
    const res = await fetch(
      `${this.baseUrl}/api/apps/v1/artifacts/results?result_id=${encodeURIComponent(resultId)}`,
      { headers: { authorization: `Bearer ${this.token}` } },
    )
    const body = await res.json()
    if (!res.ok) {
      throw new Error(`GET /api/apps/v1/artifacts/results failed (${res.status}): ${JSON.stringify(body)}`)
    }
    return body
  }

  async postReconstructionProjection(runId, scene, idempotencyKey = `recon-${Date.now()}-${Math.random().toString(36).slice(2)}`) {
    const csrf = await this.ensureCsrf()
    const res = await fetch(`${this.baseUrl}/api/apps/v1/artifacts/reconstruction-projections`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.token}`,
        'content-type': 'application/json',
        'x-csrf-token': csrf,
        'idempotency-key': idempotencyKey,
      },
      body: JSON.stringify({ runId, scene }),
    })
    const body = await res.json()
    if (!res.ok) {
      throw new Error(
        `POST /api/apps/v1/artifacts/reconstruction-projections failed (${res.status}): ${JSON.stringify(body)}`,
      )
    }
    return body
  }

  async getReconstructionProjection(digest) {
    const res = await fetch(
      `${this.baseUrl}/api/apps/v1/artifacts/reconstruction-projections?digest=${encodeURIComponent(digest)}`,
      { headers: { authorization: `Bearer ${this.token}` } },
    )
    const body = await res.json()
    if (!res.ok) {
      throw new Error(
        `GET /api/apps/v1/artifacts/reconstruction-projections failed (${res.status}): ${JSON.stringify(body)}`,
      )
    }
    return body
  }

  async getArtifactCapabilities() {
    const res = await fetch(`${this.baseUrl}/api/apps/v1/artifacts/capabilities`, {
      headers: { authorization: `Bearer ${this.token}` },
    })
    const body = await res.json()
    if (!res.ok) {
      throw new Error(
        `GET /api/apps/v1/artifacts/capabilities failed (${res.status}): ${JSON.stringify(body)}`,
      )
    }
    return body
  }

  async createDocumentV2({
    title,
    html,
    documentKind = 'theorem.app',
    idempotencyKey = `doc-create-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  }) {
    const csrf = await this.ensureCsrf()
    const bytes = encodeCanonicalAppLoroSnapshot(html)
    const res = await fetch(`${this.baseUrl}/api/documents/v2/documents`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.token}`,
        'content-type': 'application/json',
        'x-csrf-token': csrf,
        'idempotency-key': idempotencyKey,
      },
      body: JSON.stringify({
        schema: 'theorem-document/2',
        idempotencyKey,
        body: {
          title,
          documentKind,
          markdownProjection: html,
          canonical: {
            placement: 'inline',
            bytesBase64: bytes.toString('base64'),
            size: bytes.byteLength,
            digest: `sha256:${sha256Hex(bytes)}`,
          },
        },
      }),
    })
    const body = await res.json()
    if (!res.ok) {
      throw new Error(`POST /api/documents/v2/documents failed (${res.status}): ${JSON.stringify(body)}`)
    }
    return body
  }

  async reviseDocumentV2({
    documentId,
    title,
    html,
    canonicalBytes,
    expectedRevision,
    documentKind = 'theorem.app',
    idempotencyKey,
  }) {
    const csrf = await this.ensureCsrf()
    const bytes = canonicalBytes ?? encodeCanonicalAppLoroSnapshot(html)
    const res = await fetch(
      `${this.baseUrl}/api/documents/v2/documents/${encodeURIComponent(documentId)}`,
      {
        method: 'PUT',
        headers: {
          authorization: `Bearer ${this.token}`,
          'content-type': 'application/json',
          'x-csrf-token': csrf,
          'idempotency-key': idempotencyKey,
          'if-match': String(expectedRevision.position),
        },
        body: JSON.stringify({
          schema: 'theorem-document/2',
          documentId,
          idempotencyKey,
          expectedRevision,
          body: {
            title,
            documentKind,
            markdownProjection: html,
            canonical: {
              placement: 'inline',
              bytesBase64: bytes.toString('base64'),
              size: bytes.byteLength,
              digest: `sha256:${sha256Hex(bytes)}`,
            },
          },
        }),
      },
    )
    const body = await res.json()
    if (!res.ok) {
      throw new Error(
        `PUT /api/documents/v2/documents/${documentId} failed (${res.status}): ${JSON.stringify(body)}`,
      )
    }
    return body
  }

  async readDocumentV2(documentId) {
    const res = await fetch(
      `${this.baseUrl}/api/documents/v2/documents/${encodeURIComponent(documentId)}?schema=${encodeURIComponent('theorem-document/2')}`,
      { headers: { authorization: `Bearer ${this.token}` } },
    )
    const body = await res.json()
    if (!res.ok) {
      throw new Error(
        `GET /api/documents/v2/documents/${documentId} failed (${res.status}): ${JSON.stringify(body)}`,
      )
    }
    return body
  }
}

export async function removeDirQuiet(dirPath) {
  await rm(dirPath, { recursive: true, force: true }).catch(() => {})
}
