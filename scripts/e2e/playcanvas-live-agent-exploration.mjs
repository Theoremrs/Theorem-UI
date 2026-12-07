#!/usr/bin/env node
/**
 * Real Unscripted Theorem-Agent Live Authoring Exploration (Pass 5)
 *
 * STRICTLY SEPARATE from the deterministic mounted regression
 * (`playcanvas-integrated-product-flow.mjs`).
 *
 * Rules enforced by construction:
 *  - Uses the REAL compiled `rustyred-thg-server` + REAL Vite Theorem UI (`/` -> `/c/$threadId`)
 *  - Uses a REAL configured LLM provider via macOS Keychain (`service="theorem-cli"`)
 *    handed directly to the isolated server child process's memory env; NEVER prints,
 *    logs, writes, commits, or returns any secret value.
 *  - ZERO `@theorem/*` names, ZERO operation names, ZERO prewritten TSX, ZERO injected
 *    graphs, ZERO predetermined tool arguments in user prompts.
 *  - Passive observer: reads actual `/api/chat/v1/*` run events, usage/tokens,
 *    `/api/documents/v2/documents/*` authored source, DOM/canvas telemetry, and
 *    sequential PNG screenshots. Never modifies generated artifacts behind Theorem's back.
 */
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  DEFAULT_SERVER_BIN,
  getFreePort,
  launchProductBrowser,
} from './playcanvas-artifact-pipeline-1.0-helpers.mjs'

const FRONTEND_ROOT = resolve(import.meta.dirname, '../..')
const EVIDENCE_DIR =
  process.env.PAP_LIVE_EVIDENCE_DIR ||
  join(tmpdir(), `pap-live-agent-${Date.now()}`)
const SERVER_BIN = process.env.PAP_SERVER_BIN || DEFAULT_SERVER_BIN
const TENANT = 'pap-live-agent-e2e'
const OWNER_TOKEN = `pap-live-owner-${randomBytes(8).toString('hex')}`
const KEYCHAIN_PROVIDER = process.env.PAP_LIVE_KEYCHAIN_ACCOUNT || 'openrouter'
const REQUESTED_MODEL =
  process.env.PAP_LIVE_MODEL || 'openrouter/google/gemini-2.5-flash'
const TURN_TIMEOUT_MS = Number(process.env.PAP_LIVE_TURN_TIMEOUT_MS || 240_000)

const PROMPT_TURN_1 =
  process.env.PAP_LIVE_PROMPT_1 ||
  "Make me a small interactive tide-pool ecosystem where waves and organisms respond to each other. I'd like to explore how changes in water depth and flow affect the creatures."
const PROMPT_TURN_2 =
  process.env.PAP_LIVE_PROMPT_2 ||
  'Can you also show the current flow field across the pool, and make clear what parts are simulation assumptions versus measurements?'
const PROMPT_TURN_3 =
  process.env.PAP_LIVE_PROMPT_3 ||
  'I just adjusted the pool while it was running. Please add a gentle temperature or salinity effect on the organisms without losing my current setup.'
const PROMPT_TURN_4 =
  process.env.PAP_LIVE_PROMPT_4 ||
  'Looking at what we built, how does the tide-pool organism or zone I selected respond if the flow gets much stronger?'

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

/**
 * Resolve API key directly from macOS Keychain (`service="theorem-cli"`) for
 * the isolated server child process ONLY. Never printed, logged, or stored.
 */
function readKeychainSecretForChildEnv(account) {
  // Existence check first (zero secret output)
  execFileSync('security', ['find-generic-password', '-s', 'theorem-cli', '-a', account], {
    stdio: ['ignore', 'ignore', 'ignore'],
  })
  const raw = execFileSync(
    'security',
    ['find-generic-password', '-s', 'theorem-cli', '-a', account, '-w'],
    {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    },
  )
  const trimmed = raw.trim()
  if (!trimmed) {
    throw new Error(`Keychain entry theorem-cli/${account} was empty`)
  }
  return trimmed
}

function envVarForProvider(account) {
  switch (account) {
    case 'openrouter':
      return 'OPENROUTER_API_KEY'
    case 'deepseek':
      return 'DEEPSEEK_API_KEY'
    case 'mistral':
      return 'MISTRAL_API_KEY'
    case 'openai':
      return 'OPENAI_API_KEY'
    case 'anthropic':
      return 'ANTHROPIC_API_KEY'
    default:
      return `${account.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_API_KEY`
  }
}

async function spawnLiveBackend({ dataDir, modelRef, keychainAccount }) {
  const port = await getFreePort()
  const baseUrl = `http://127.0.0.1:${port}`
  const manifestPath = join(dataDir, 'offline-search.json')
  await writeFile(manifestPath, JSON.stringify({ queries: [] }), 'utf8')

  const envVarName = envVarForProvider(keychainAccount)
  let secretValue = readKeychainSecretForChildEnv(keychainAccount)
  const childEnv = {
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
    RUSTYWEB_OFFLINE_SEARCH_MANIFEST: manifestPath,
    THEOREMWEB_CHAT_MODEL: modelRef,
    THEOREM_TURN_WALL_DEADLINE_SECS: '240',
    [envVarName]: secretValue,
    RUST_LOG: 'warn,rustyred_thg_server::theorem_agent_stream=info,rustyred_thg_server::chat_model_binding=info',
  }
  delete childEnv.THEOREM_DISABLE_KEYCHAIN
  delete childEnv.THEOREM_MODELS_JSON

  const child = spawn(SERVER_BIN, [], {
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  // Immediately scrub local references to the secret
  delete childEnv[envVarName]
  secretValue = ''

  let stderrLog = ''
  const appendLog = (chunk) => {
    stderrLog += chunk.toString('utf8')
    if (stderrLog.length > 48_000) stderrLog = stderrLog.slice(-48_000)
  }
  child.stdout.on('data', appendLog)
  child.stderr.on('data', appendLog)

  const deadline = Date.now() + 45_000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`rustyred-thg-server exited early (${child.exitCode}): ${stderrLog}`)
    }
    try {
      const r = await fetch(`${baseUrl}/ready`)
      if (r.ok) {
        return {
          port,
          baseUrl,
          child,
          getStderr: () => stderrLog,
          async stop() {
            if (child.exitCode !== null) return
            const done = new Promise((r) => child.once('exit', r))
            child.kill('SIGTERM')
            setTimeout(() => {
              if (child.exitCode === null) child.kill('SIGKILL')
            }, 3000)
            await done
          },
        }
      }
    } catch {
      // retry
    }
    await sleep(200)
  }
  child.kill('SIGKILL')
  throw new Error(`rustyred-thg-server did not become ready: ${stderrLog}`)
}

async function spawnMountedFrontend({ backendUrl }) {
  const port = await getFreePort()
  const baseUrl = `http://127.0.0.1:${port}`
  const env = { ...process.env }
  delete env.THEOREM_OAUTH_CLIENT_ID
  delete env.THEOREM_OAUTH_ISSUER
  env.THEOREM_API_URL = backendUrl
  env.THEOREM_API_TOKEN = OWNER_TOKEN

  const child = spawn(
    'bunx',
    ['vite', 'dev', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    {
      cwd: FRONTEND_ROOT,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )

  let logs = ''
  const append = (c) => {
    logs += c.toString('utf8')
    if (logs.length > 24_000) logs = logs.slice(-24_000)
  }
  child.stdout.on('data', append)
  child.stderr.on('data', append)

  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Vite dev server exited early (${child.exitCode}): ${logs}`)
    }
    try {
      const r = await fetch(`${baseUrl}/`)
      if (r.status < 500) {
        return {
          port,
          baseUrl,
          child,
          getLogs: () => logs,
          async stop() {
            if (child.exitCode !== null) return
            const done = new Promise((r) => child.once('exit', r))
            child.kill('SIGTERM')
            setTimeout(() => {
              if (child.exitCode === null) child.kill('SIGKILL')
            }, 3000)
            await done
          },
        }
      }
    } catch {
      // retry
    }
    await sleep(300)
  }
  child.kill('SIGKILL')
  throw new Error(`Vite dev server did not become ready: ${logs}`)
}

async function apiJson(backendUrl, path) {
  const res = await fetch(`${backendUrl}${path}`, {
    headers: { Authorization: `Bearer ${OWNER_TOKEN}` },
  })
  const text = await res.text()
  try {
    return { status: res.status, body: JSON.parse(text) }
  } catch {
    return { status: res.status, body: { raw: text } }
  }
}

async function waitForComposerEditor(page, timeoutMs = 90_000) {
  const sel = '[data-appearance-part="composer"] .ProseMirror, .ProseMirror[contenteditable="true"]'
  await page.waitForSelector(sel, { timeout: timeoutMs })
  return sel
}

async function sendNaturalPrompt(page, text, { clearFirst = true } = {}) {
  const sel = await waitForComposerEditor(page)
  const editor = page.locator(sel).first()
  await editor.click()
  if (clearFirst) {
    await page.keyboard.press('Meta+a')
    await page.keyboard.press('Backspace')
  }
  await page.keyboard.type(text, { delay: 6 })
  const sendBtn = page.locator('button.aui-composer-send, button[aria-label*="Send" i]').first()
  await sendBtn.waitFor({ state: 'visible', timeout: 10_000 })
  await page.waitForFunction(
    () => {
      const btn = document.querySelector('button.aui-composer-send, button[aria-label*="Send" i]')
      return Boolean(btn && !btn.hasAttribute('disabled'))
    },
    undefined,
    { timeout: 10_000 },
  )
  await sendBtn.click()
}

async function waitForRunCompletion({ backendUrl, runId, page, timeoutMs }) {
  const startedAt = Date.now()
  let lastStatus = 'unknown'
  let firstFrameAt = null
  while (Date.now() - startedAt < timeoutMs) {
    if (!firstFrameAt) {
      const hasLiveFrame = await page
        .evaluate(() => {
          const iframes = Array.from(document.querySelectorAll('iframe'))
          return iframes.some((f) => {
            const r = f.getBoundingClientRect()
            return r.width > 120 && r.height > 120
          })
        })
        .catch(() => false)
      if (hasLiveFrame) firstFrameAt = Date.now() - startedAt
    }

    if (runId) {
      const r = await apiJson(backendUrl, `/api/chat/v1/runs/${encodeURIComponent(runId)}`)
      const status =
        r.body?.run?.status ?? r.body?.status ?? r.body?.state ?? 'unknown'
      lastStatus = String(status).toLowerCase()
      if (
        ['completed', 'succeeded', 'done', 'failed', 'error', 'errored', 'cancelled', 'canceled'].includes(
          lastStatus,
        )
      ) {
        // Let UI finish rendering final message/frame cleanly
        await sleep(1200)
        return {
          status: lastStatus,
          elapsedMs: Date.now() - startedAt,
          firstUsefulFrameMs: firstFrameAt,
          runSnapshot: r.body,
        }
      }
    } else {
      const running = await page
        .evaluate(() => Boolean(document.querySelector('button.aui-composer-cancel')))
        .catch(() => false)
      if (!running && Date.now() - startedAt > 3000) {
        await sleep(1000)
        return {
          status: 'ui-settled',
          elapsedMs: Date.now() - startedAt,
          firstUsefulFrameMs: firstFrameAt,
          runSnapshot: null,
        }
      }
    }
    await sleep(750)
  }
  return {
    status: `timeout:${lastStatus}`,
    elapsedMs: Date.now() - startedAt,
    firstUsefulFrameMs: firstFrameAt,
    runSnapshot: null,
  }
}

async function collectRunEvents(backendUrl, runId) {
  if (!runId) return []
  const r = await apiJson(backendUrl, `/api/chat/v1/runs/${encodeURIComponent(runId)}/events?limit=500`)
  const events = Array.isArray(r.body?.events)
    ? r.body.events
    : Array.isArray(r.body)
      ? r.body
      : []
  return events
}

function summarizeRunEvents(events) {
  const toolCalls = []
  const activations = []
  const documentIds = new Set()
  let usage = null
  let modelReported = null
  const errors = []

  for (const ev of events) {
    const kind = ev.eventType ?? ev.event_type ?? ev.type ?? ev.kind ?? ''
    const payload = ev.payload ?? ev.data ?? {}
    if (payload.model && typeof payload.model === 'string') modelReported = payload.model
    if (payload.modelRef && typeof payload.modelRef === 'string') modelReported = payload.modelRef
    if (payload.usage && typeof payload.usage === 'object') usage = payload.usage
    if (payload.tokenUsage && typeof payload.tokenUsage === 'object') usage = payload.tokenUsage
    if (payload.documentId && typeof payload.documentId === 'string') documentIds.add(payload.documentId)
    if (payload.receipt?.documentId) documentIds.add(payload.receipt.documentId)

    if (/TOOL|OPERATION/i.test(kind)) {
      const toolName =
        payload.toolName ?? payload.tool_name ?? payload.name ?? payload.operation ?? kind
      const docId =
        payload.result?.documentId ??
        payload.result?.value?.documentId ??
        payload.output?.documentId ??
        null
      if (docId) documentIds.add(docId)
      toolCalls.push({
        seq: ev.seq ?? null,
        kind,
        toolName,
        status: payload.status ?? payload.disposition ?? payload.outcome ?? null,
        outcomes: payload.result?.outcomes ?? payload.result?.value?.outcomes ?? null,
        checkProblemsCount: Array.isArray(payload.result?.check?.problems)
          ? payload.result.check.problems.length
          : Array.isArray(payload.result?.value?.check?.problems)
            ? payload.result.value.check.problems.length
            : null,
        documentId: docId,
        revision:
          payload.result?.revision ??
          payload.result?.value?.revision ??
          null,
      })
    }
    if (/ARTIFACT\.ACTIVATION/i.test(kind)) {
      activations.push({
        seq: ev.seq ?? null,
        qualification: payload.qualification ?? null,
        outcomes: payload.outcomes ?? null,
        receipt: payload.receipt ?? null,
      })
    }
    if (/ERROR|FAIL|REFUS/i.test(kind) || payload.error) {
      errors.push({
        seq: ev.seq ?? null,
        kind,
        error: payload.error ?? payload.reason ?? payload.message ?? null,
      })
    }
  }
  return {
    eventCount: events.length,
    modelReported,
    usage,
    documentIds: [...documentIds],
    toolCalls,
    activations,
    errors,
  }
}

async function inspectRenderedArtifactFrame(page) {
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue
    try {
      const info = await frame.evaluate(() => {
        const canvases = Array.from(document.querySelectorAll('canvas'))
        const svgs = Array.from(document.querySelectorAll('svg'))
        const stageEl = document.querySelector('[data-procedural-stage]')
        const sceneryEl = document.querySelector('[data-scenery-surface]')
        const canvasMetrics = canvases.map((c) => {
          const rect = c.getBoundingClientRect()
          let nonEmptyPixels = null
          try {
            const probe = document.createElement('canvas')
            probe.width = 32
            probe.height = 32
            const ctx = probe.getContext('2d')
            if (ctx && c.width > 0 && c.height > 0) {
              ctx.drawImage(c, 0, 0, 32, 32)
              const data = ctx.getImageData(0, 0, 32, 32).data
              let distinct = new Set()
              for (let i = 0; i < data.length; i += 4) {
                distinct.add(`${data[i] >> 4},${data[i + 1] >> 4},${data[i + 2] >> 4}`)
              }
              nonEmptyPixels = distinct.size
            }
          } catch {
            // cross-origin or unreadable
          }
          return {
            width: c.width,
            height: c.height,
            cssW: Math.round(rect.width),
            cssH: Math.round(rect.height),
            distinctColorBuckets: nonEmptyPixels,
          }
        })
        const buttons = Array.from(document.querySelectorAll('button')).map((b) =>
          (b.textContent || b.getAttribute('aria-label') || '').trim().slice(0, 48),
        )
        const inputs = Array.from(document.querySelectorAll('input, select')).map((el) => ({
          tag: el.tagName.toLowerCase(),
          type: el.getAttribute('type'),
          label: el.getAttribute('aria-label') || el.getAttribute('name') || '',
        }))
        const procApp = window.__THEOREM_PROCEDURAL_APP__
        return {
          title: document.title,
          textLength: (document.body?.innerText || '').trim().length,
          textSnippet: (document.body?.innerText || '').trim().slice(0, 400),
          isProceduralStage: Boolean(stageEl),
          renderEngine: stageEl?.getAttribute('data-render-engine') ?? null,
          presentationMode: stageEl?.getAttribute('data-presentation-mode') ?? null,
          isScenerySurface: Boolean(sceneryEl),
          canvasCount: canvases.length,
          canvasMetrics,
          svgCount: svgs.length,
          buttons: buttons.slice(0, 12),
          inputs: inputs.slice(0, 12),
          hasSliderInput: inputs.some((i) => i.type === 'range'),
          proceduralTelemetry: procApp?.getRenderer?.()?.getTelemetry?.() ?? null,
          proceduralWorldNodes: procApp?.world?.listNodes?.()?.map((n) => ({
            id: n.id,
            opType: n.opType,
            params: n.params,
          })) ?? null,
        }
      })
      if (info && (info.canvasCount > 0 || info.svgCount > 0 || info.textLength > 0)) {
        return { frame, info }
      }
    } catch {
      // frame not ready
    }
  }
  return null
}

async function fetchDocumentSource(backendUrl, docId) {
  if (!docId) return null
  const r = await apiJson(
    backendUrl,
    `/api/documents/v2/documents/${encodeURIComponent(docId)}?schema=theorem-document/2`,
  )
  const doc = r.body?.document ?? r.body
  return {
    status: r.status,
    title: doc?.title ?? doc?.summary?.title ?? null,
    revision: doc?.revision ?? doc?.summary?.revision ?? null,
    markdownProjection:
      doc?.markdownProjection ?? doc?.markdown_projection ?? null,
  }
}

async function expandArtifactIfVisible(page) {
  const expandBtn = page
    .locator('button[aria-label*="Expand" i], button:has-text("Expand")')
    .first()
  if (await expandBtn.isVisible().catch(() => false)) {
    await expandBtn.click()
    await sleep(900)
    return true
  }
  return false
}

async function main() {
  await mkdir(EVIDENCE_DIR, { recursive: true })
  const workDir = await mkdtemp(join(tmpdir(), 'pap-live-agent-work-'))
  let backend = null
  let frontend = null
  let browser1 = null
  let browser2 = null

  const report = {
    startedAt: new Date().toISOString(),
    mode: 'real-unscripted-theorem-agent',
    credentialSource: `macos-keychain:theorem-cli:${KEYCHAIN_PROVIDER}`,
    requestedModel: REQUESTED_MODEL,
    admittedCatalogDefault: null,
    admittedModelCount: 0,
    prompts: {
      turn1: PROMPT_TURN_1,
      turn2: PROMPT_TURN_2,
      turn3: PROMPT_TURN_3,
      turn4: PROMPT_TURN_4,
    },
    turns: {},
    screenshots: [],
    consoleErrors: [],
  }

  try {
    backend = await spawnLiveBackend({
      dataDir: workDir,
      modelRef: REQUESTED_MODEL,
      keychainAccount: KEYCHAIN_PROVIDER,
    })

    // Query real model catalog to confirm live model admission
    const catalogRes = await apiJson(backend.baseUrl, '/api/chat/v1/models')
    report.admittedCatalogDefault = catalogRes.body?.defaultRef ?? null
    report.admittedModelCount = Array.isArray(catalogRes.body?.models)
      ? catalogRes.body.models.length
      : 0
    if (catalogRes.status !== 200 || report.admittedModelCount === 0) {
      throw new Error(
        `Real model catalog unavailable (status=${catalogRes.status}, models=${report.admittedModelCount}): ${JSON.stringify(catalogRes.body).slice(0, 500)}`,
      )
    }

    frontend = await spawnMountedFrontend({ backendUrl: backend.baseUrl })

    const launched1 = await launchProductBrowser({ viewport: { width: 1440, height: 900 } })
    browser1 = launched1.browser
    const page1 = launched1.page

    const observedRunIds = []
    const observedDocIds = new Set()
    page1.on('console', (msg) => {
      if (msg.type() === 'error') {
        report.consoleErrors.push({ browser: 1, text: msg.text().slice(0, 400) })
      }
    })
    page1.on('response', async (res) => {
      const url = res.url()
      if (url.includes('/api/chat/v1/runs') && res.request().method() === 'POST') {
        try {
          const j = await res.json()
          const id = j?.run?.id ?? j?.runId ?? j?.id
          if (id) observedRunIds.push(id)
        } catch {
          // ignore
        }
      }
      const docMatch = url.match(/\/api\/documents\/v2\/documents\/([^/?]+)/)
      if (docMatch?.[1]) observedDocIds.add(decodeURIComponent(docMatch[1]))
    })

    await page1.goto(`${frontend.baseUrl}/`, { waitUntil: 'domcontentloaded', timeout: 45_000 })
    await waitForComposerEditor(page1, 60_000)

    // ------------------------------------------------------------------
    // TURN 1 — Unscripted novel prompt (Tide-pool ecosystem)
    // ------------------------------------------------------------------
    const beforeT1Runs = observedRunIds.length
    await sendNaturalPrompt(page1, PROMPT_TURN_1)
    // Wait briefly for POST /runs to capture runId
    for (let i = 0; i < 30 && observedRunIds.length === beforeT1Runs; i++) await sleep(250)
    const runId1 = observedRunIds.at(-1) ?? null
    const t1Comp = await waitForRunCompletion({
      backendUrl: backend.baseUrl,
      runId: runId1,
      page: page1,
      timeoutMs: TURN_TIMEOUT_MS,
    })
    const t1Events = await collectRunEvents(backend.baseUrl, runId1)
    const t1Summary = summarizeRunEvents(t1Events)
    for (const d of t1Summary.documentIds) observedDocIds.add(d)
    await expandArtifactIfVisible(page1)
    await sleep(1200)
    const t1Frame = await inspectRenderedArtifactFrame(page1)
    const shot1 = join(EVIDENCE_DIR, 'live-01-initial.png')
    await page1.screenshot({ path: shot1 })
    report.screenshots.push({ id: 'live-01-initial', path: shot1 })

    const primaryDocId = t1Summary.documentIds[0] ?? [...observedDocIds][0] ?? null
    if (primaryDocId) {
      const src1 = await fetchDocumentSource(backend.baseUrl, primaryDocId)
      if (src1?.markdownProjection) {
        await writeFile(join(EVIDENCE_DIR, 'authored-turn1.html'), src1.markdownProjection, 'utf8')
      }
      report.turns.turn1Doc = { documentId: primaryDocId, title: src1?.title, revision: src1?.revision, sourceLength: src1?.markdownProjection?.length ?? 0 }
    }
    report.turns.turn1 = {
      runId: runId1,
      completion: {
        status: t1Comp.status,
        elapsedMs: t1Comp.elapsedMs,
        firstUsefulFrameMs: t1Comp.firstUsefulFrameMs,
      },
      summary: t1Summary,
      renderedFrame: t1Frame?.info ?? null,
      threadUrl: page1.url(),
    }

    // Extract threadId from URL (`/c/$threadId`)
    const threadMatch = page1.url().match(/\/c\/([^/?#]+)/)
    const threadId = threadMatch?.[1] ?? null
    report.threadId = threadId

    // ------------------------------------------------------------------
    // TURN 2 — Ask for current flow field + simulation assumptions vs measurements
    // ------------------------------------------------------------------
    const beforeT2Runs = observedRunIds.length
    await sendNaturalPrompt(page1, PROMPT_TURN_2)
    for (let i = 0; i < 30 && observedRunIds.length === beforeT2Runs; i++) await sleep(250)
    const runId2 = observedRunIds.at(-1) ?? null
    const t2Comp = await waitForRunCompletion({
      backendUrl: backend.baseUrl,
      runId: runId2,
      page: page1,
      timeoutMs: TURN_TIMEOUT_MS,
    })
    const t2Events = await collectRunEvents(backend.baseUrl, runId2)
    const t2Summary = summarizeRunEvents(t2Events)
    for (const d of t2Summary.documentIds) observedDocIds.add(d)
    await expandArtifactIfVisible(page1)
    await sleep(1200)
    const t2Frame = await inspectRenderedArtifactFrame(page1)
    const shot2 = join(EVIDENCE_DIR, 'live-02-flow-and-assumptions.png')
    await page1.screenshot({ path: shot2 })
    report.screenshots.push({ id: 'live-02-flow-and-assumptions', path: shot2 })

    const activeDocId = t2Summary.documentIds[0] ?? primaryDocId ?? [...observedDocIds][0] ?? null
    if (activeDocId) {
      const src2 = await fetchDocumentSource(backend.baseUrl, activeDocId)
      if (src2?.markdownProjection) {
        await writeFile(join(EVIDENCE_DIR, 'authored-turn2.html'), src2.markdownProjection, 'utf8')
      }
      report.turns.turn2Doc = { documentId: activeDocId, title: src2?.title, revision: src2?.revision, sourceLength: src2?.markdownProjection?.length ?? 0 }
    }
    report.turns.turn2 = {
      runId: runId2,
      completion: {
        status: t2Comp.status,
        elapsedMs: t2Comp.elapsedMs,
        firstUsefulFrameMs: t2Comp.firstUsefulFrameMs,
      },
      summary: t2Summary,
      renderedFrame: t2Frame?.info ?? null,
    }

    // ------------------------------------------------------------------
    // LIVE HUMAN INTERACTION — Click subject / adjust live control naturally
    // ------------------------------------------------------------------
    const interactionLog = { clickedCanvas: false, adjustedHandle: false, selectionCapText: null }
    if (t2Frame?.frame) {
      const canvasEl = t2Frame.frame.locator('canvas').first()
      if (await canvasEl.isVisible().catch(() => false)) {
        const box = await canvasEl.boundingBox()
        if (box) {
          await page1.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.48)
          interactionLog.clickedCanvas = true
          await sleep(600)
        }
      }
      const handleBtn = t2Frame.frame.locator('[data-stage-handle]').first()
      if (await handleBtn.isVisible().catch(() => false)) {
        await handleBtn.focus()
        await page1.keyboard.press('ArrowRight')
        await page1.keyboard.press('ArrowRight')
        await page1.keyboard.press('ArrowRight')
        interactionLog.adjustedHandle = true
        await sleep(500)
      }
      const capEl = page1.locator('[data-ask-selection-btn]').first()
      if (await capEl.isVisible().catch(() => false)) {
        interactionLog.selectionCapText = await capEl.innerText().catch(() => null)
      }
    }
    const shot3 = join(EVIDENCE_DIR, 'live-03-user-interacted.png')
    await page1.screenshot({ path: shot3 })
    report.screenshots.push({ id: 'live-03-user-interacted', path: shot3 })
    report.liveUserInteraction = interactionLog

    // ------------------------------------------------------------------
    // TURN 3 — Extend with temperature/salinity effect preserving live setup
    // ------------------------------------------------------------------
    const beforeT3Runs = observedRunIds.length
    await sendNaturalPrompt(page1, PROMPT_TURN_3)
    for (let i = 0; i < 30 && observedRunIds.length === beforeT3Runs; i++) await sleep(250)
    const runId3 = observedRunIds.at(-1) ?? null
    const t3Comp = await waitForRunCompletion({
      backendUrl: backend.baseUrl,
      runId: runId3,
      page: page1,
      timeoutMs: TURN_TIMEOUT_MS,
    })
    const t3Events = await collectRunEvents(backend.baseUrl, runId3)
    const t3Summary = summarizeRunEvents(t3Events)
    await sleep(1200)
    const t3Frame = await inspectRenderedArtifactFrame(page1)
    const shot4 = join(EVIDENCE_DIR, 'live-04-extended-preserving-edits.png')
    await page1.screenshot({ path: shot4 })
    report.screenshots.push({ id: 'live-04-extended-preserving-edits', path: shot4 })

    if (activeDocId) {
      const src3 = await fetchDocumentSource(backend.baseUrl, activeDocId)
      if (src3?.markdownProjection) {
        await writeFile(join(EVIDENCE_DIR, 'authored-turn3.html'), src3.markdownProjection, 'utf8')
      }
      report.turns.turn3Doc = { documentId: activeDocId, title: src3?.title, revision: src3?.revision, sourceLength: src3?.markdownProjection?.length ?? 0 }
    }
    report.turns.turn3 = {
      runId: runId3,
      completion: {
        status: t3Comp.status,
        elapsedMs: t3Comp.elapsedMs,
        firstUsefulFrameMs: t3Comp.firstUsefulFrameMs,
      },
      summary: t3Summary,
      renderedFrame: t3Frame?.info ?? null,
    }

    // Allow durable state persistence to flush before closing Browser 1
    await sleep(1200)
    await browser1.close()
    browser1 = null

    // ------------------------------------------------------------------
    // FRESH BROWSER PROCESS REOPEN + TURN 4
    // ------------------------------------------------------------------
    const launched2 = await launchProductBrowser({ viewport: { width: 1440, height: 900 } })
    browser2 = launched2.browser
    const page2 = launched2.page
    const observedRunIds2 = []
    page2.on('console', (msg) => {
      if (msg.type() === 'error') {
        report.consoleErrors.push({ browser: 2, text: msg.text().slice(0, 400) })
      }
    })
    page2.on('response', async (res) => {
      if (res.url().includes('/api/chat/v1/runs') && res.request().method() === 'POST') {
        try {
          const j = await res.json()
          const id = j?.run?.id ?? j?.runId ?? j?.id
          if (id) observedRunIds2.push(id)
        } catch {
          // ignore
        }
      }
    })

    const reopenUrl = threadId ? `${frontend.baseUrl}/c/${threadId}` : `${frontend.baseUrl}/`
    await page2.goto(reopenUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 })
    await waitForComposerEditor(page2, 60_000)
    await sleep(1500)
    const runBtn = page2.locator('button:has-text("Run App"), button:has-text("Expand")').first()
    if (await runBtn.isVisible().catch(() => false)) {
      await runBtn.click()
      await sleep(1200)
    }
    await expandArtifactIfVisible(page2)
    await sleep(1200)
    const reopenFrame = await inspectRenderedArtifactFrame(page2)
    const shot5 = join(EVIDENCE_DIR, 'live-05-reopened-fresh-browser.png')
    await page2.screenshot({ path: shot5 })
    report.screenshots.push({ id: 'live-05-reopened-fresh-browser', path: shot5 })

    // Turn 4 in reopened browser
    const beforeT4Runs = observedRunIds2.length
    await sendNaturalPrompt(page2, PROMPT_TURN_4)
    for (let i = 0; i < 30 && observedRunIds2.length === beforeT4Runs; i++) await sleep(250)
    const runId4 = observedRunIds2.at(-1) ?? null
    const t4Comp = await waitForRunCompletion({
      backendUrl: backend.baseUrl,
      runId: runId4,
      page: page2,
      timeoutMs: TURN_TIMEOUT_MS,
    })
    const t4Events = await collectRunEvents(backend.baseUrl, runId4)
    const t4Summary = summarizeRunEvents(t4Events)
    await sleep(800)
    const shot6 = join(EVIDENCE_DIR, 'live-06-reopened-followup.png')
    await page2.screenshot({ path: shot6 })
    report.screenshots.push({ id: 'live-06-reopened-followup', path: shot6 })

    report.turns.turn4 = {
      runId: runId4,
      reopenUrl,
      reopenedFrame: reopenFrame?.info ?? null,
      completion: {
        status: t4Comp.status,
        elapsedMs: t4Comp.elapsedMs,
      },
      summary: t4Summary,
    }

    report.completedAt = new Date().toISOString()
    const reportPath = join(EVIDENCE_DIR, 'live-agent-report.json')
    await writeFile(reportPath, JSON.stringify(report, null, 2), 'utf8')
    console.log(JSON.stringify({ status: 'completed', reportPath, summary: {
      model: report.requestedModel,
      credentialSource: report.credentialSource,
      admittedModelCount: report.admittedModelCount,
      turn1Status: report.turns.turn1?.completion?.status,
      turn1Tools: report.turns.turn1?.summary?.toolCalls?.map((t) => t.toolName),
      turn1Canvas: report.turns.turn1?.renderedFrame?.canvasMetrics,
      turn2Status: report.turns.turn2?.completion?.status,
      turn3Status: report.turns.turn3?.completion?.status,
      turn4Status: report.turns.turn4?.completion?.status,
    } }, null, 2))
  } catch (err) {
    report.error = err instanceof Error ? err.message : String(err)
    report.completedAt = new Date().toISOString()
    if (backend) report.backendStderrTail = backend.getStderr().slice(-4000)
    const reportPath = join(EVIDENCE_DIR, 'live-agent-report.json')
    await writeFile(reportPath, JSON.stringify(report, null, 2), 'utf8').catch(() => {})
    throw err
  } finally {
    if (browser1) await browser1.close().catch(() => {})
    if (browser2) await browser2.close().catch(() => {})
    if (frontend) await frontend.stop().catch(() => {})
    if (backend) await backend.stop().catch(() => {})
    await rm(workDir, { recursive: true, force: true }).catch(() => {})
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
