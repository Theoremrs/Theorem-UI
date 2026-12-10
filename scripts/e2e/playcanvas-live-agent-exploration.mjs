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
const REQUESTED_EFFORT = (process.env.PAP_LIVE_EFFORT || '').trim().toLowerCase()
const TURN_TIMEOUT_MS = Number(process.env.PAP_LIVE_TURN_TIMEOUT_MS || 540_000)
const MAX_TURNS = Math.max(1, Math.min(4, Number(process.env.PAP_LIVE_MAX_TURNS || 4)))
const PER_REQUEST_WALL_SECS = (process.env.PAP_LIVE_PER_REQUEST_WALL_SECS || '').trim()
const BENCHMARK_ARM = (process.env.PAP_BENCHMARK_ARM || 'theorem-pass6').trim()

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

const MODEL_PRICING_PER_M = {
  'openrouter/minimax/minimax-m4': { input: 0.8, output: 3.1 },
  'minimax/minimax-m4': { input: 0.8, output: 3.1 },
  'openrouter/minimax/minimax-m3.1-flash': { input: 0.075, output: 0.3 },
  'minimax/minimax-m3.1-flash': { input: 0.075, output: 0.3 },
  'openrouter/minimax/minimax-m3': { input: 0.3, output: 1.2 },
  'minimax/minimax-m3': { input: 0.3, output: 1.2 },
  'openrouter/qwen/qwen4-max': { input: 1.425, output: 4.275 },
  'qwen/qwen4-max': { input: 1.425, output: 4.275 },
  'openrouter/deepseek/deepseek-v4.1-flash-1017': { input: 0.02, output: 0.2 },
  'deepseek/deepseek-v4.1-flash-1017': { input: 0.02, output: 0.2 },
  'openrouter/anthropic/claude-sonnet-5.5': { input: 2.0, output: 10.0 },
  'anthropic/claude-sonnet-5.5': { input: 2.0, output: 10.0 },
  'openrouter/anthropic/claude-haiku-5.5': { input: 0.1, output: 0.5 },
  'anthropic/claude-haiku-5.5': { input: 0.1, output: 0.5 },
  'openrouter/anthropic/claude-haiku-4.5': { input: 1.0, output: 5.0 },
  'anthropic/claude-haiku-4.5': { input: 1.0, output: 5.0 },
  'openrouter/openai/gpt-5.4': { input: 2.5, output: 15.0 },
  'openai/gpt-5.4': { input: 2.5, output: 15.0 },
  'openrouter/openai/gpt-5.4-mini': { input: 0.75, output: 4.5 },
  'openai/gpt-5.4-mini': { input: 0.75, output: 4.5 },
  'openrouter/openai/gpt-4.1-mini': { input: 0.4, output: 1.6 },
  'openai/gpt-4.1-mini': { input: 0.4, output: 1.6 },
  'openrouter/google/gemini-3.8-flash': { input: 0.825, output: 4.125 },
  'google/gemini-3.8-flash': { input: 0.825, output: 4.125 },
}

function estimateCostUsd(modelRef, inputTokens, outputTokens) {
  const key = String(modelRef || '').toLowerCase()
  const rate =
    MODEL_PRICING_PER_M[key] ||
    Object.entries(MODEL_PRICING_PER_M).find(([k]) => key.endsWith(k))?.[1] ||
    null
  if (!rate) return null
  return Number((((inputTokens || 0) * rate.input + (outputTokens || 0) * rate.output) / 1_000_000).toFixed(5))
}

function logProgress(msg) {
  process.stderr.write(`[pap-live ${new Date().toISOString()}] ${msg}\n`)
}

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
    RUSTY_RED_API_TOKENS: `${OWNER_TOKEN}=tenant:${TENANT}|tenant:read|tenant:write|run:read|run:write|graph:write|models:invoke`,
    RUSTY_RED_MCP_DEFAULT_TENANT: TENANT,
    RUSTY_RED_PREWARM_TENANTS: TENANT,
    RUSTY_RED_TENANT_ADMISSION: 'allowlist',
    ...(PER_REQUEST_WALL_SECS ? { THEOREM_PER_REQUEST_WALL_SECS: PER_REQUEST_WALL_SECS } : {}),
    RUSTY_RED_TENANT_ALLOWLIST: TENANT,
    RUSTY_RED_SESSION_SIGNING_KEY_HEX: randomBytes(32).toString('hex'),
    THEOREM_PUBLICATION_SIGNING_KEY_HEX: randomBytes(32).toString('hex'),
    RUSTYWEB_SEARCH_PROVIDERS: 'offline',
    RUSTYWEB_OFFLINE_SEARCH_MANIFEST: manifestPath,
    THEOREMWEB_CHAT_MODEL: modelRef,
    THEOREM_TURN_WALL_DEADLINE_SECS: String(Math.max(240, Math.ceil(TURN_TIMEOUT_MS / 1000))),
    [envVarName]: secretValue,
    RUST_LOG: 'warn,tantivy=error,rustyred_thg_server::theorem_agent_stream=info,rustyred_thg_server::chat_model_binding=info',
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
  for (let attempt = 0; attempt < 3; attempt++) {
    await editor.click()
    if (clearFirst) {
      await page.keyboard.press('Meta+a')
      await page.keyboard.press('Backspace')
    }
    await page.keyboard.type(text, { delay: 6 })
    await sleep(300)
    const current = (await editor.innerText().catch(() => '')).trim()
    if (current.includes(text.slice(0, 24))) break
    await sleep(600)
  }
  const sendBtn = page.locator('button.aui-composer-send, button[aria-label*="Send" i]').first()
  await sendBtn.waitFor({ state: 'visible', timeout: 15_000 })
  await page.waitForFunction(
    () => {
      const btn = document.querySelector('button.aui-composer-send, button[aria-label*="Send" i]')
      return Boolean(btn && !btn.hasAttribute('disabled'))
    },
    undefined,
    { timeout: 15_000 },
  )
  await sendBtn.click()
}

async function discoverLatestThreadAndRun(backendUrl, page, observedRunIds, knownRunIds, timeoutMs = 25_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    // 1. Check direct POST /v1/theorem/agent/stream intercepted runIds
    const freshObserved = observedRunIds.find((id) => id && !knownRunIds.has(id))
    const urlMatch = page.url().match(/\/c\/([^/?#]+)/)
    const urlThreadId = urlMatch?.[1] ? decodeURIComponent(urlMatch[1]) : null
    if (freshObserved) {
      return { threadId: urlThreadId, runId: freshObserved }
    }
    // 2. Check current thread snapshot directly if we already have threadId from URL
    const candidateTids = []
    if (urlThreadId) candidateTids.push(urlThreadId)
    const boot = await apiJson(backendUrl, '/api/chat/v1/bootstrap')
    const threads = Array.isArray(boot.body?.threads)
      ? boot.body.threads
      : Array.isArray(boot.body?.recentThreads)
        ? boot.body.recentThreads
        : []
    const projects = Array.isArray(boot.body?.projects) ? boot.body.projects : []
    for (const t of threads) {
      const tid = t?.threadId ?? t?.id
      if (tid && !candidateTids.includes(tid)) candidateTids.push(tid)
    }
    for (const p of projects) {
      if (Array.isArray(p?.threads)) {
        for (const t of p.threads) {
          const tid = t?.threadId ?? t?.id
          if (tid && !candidateTids.includes(tid)) candidateTids.push(tid)
        }
      }
    }
    for (const tid of candidateTids) {
      const snap = await apiJson(backendUrl, `/api/chat/v1/threads/${encodeURIComponent(tid)}`)
      const candidates = [
        snap.body?.liveRun?.runId,
        snap.body?.liveRun?.id,
        snap.body?.activeRun?.runId,
        snap.body?.thread?.lastRun?.runId,
        snap.body?.lastRun?.runId,
        ...(Array.isArray(snap.body?.messages)
          ? [...snap.body.messages].reverse().map((m) => m?.runId)
          : []),
      ].filter(Boolean)
      const fresh = candidates.find((id) => !knownRunIds.has(id))
      if (fresh) {
        return { threadId: tid, runId: fresh }
      }
    }
    await sleep(350)
  }
  const urlMatch = page.url().match(/\/c\/([^/?#]+)/)
  return { threadId: urlMatch?.[1] ? decodeURIComponent(urlMatch[1]) : null, runId: null }
}

async function collectModelRequestsSummary(backendUrl, runId) {
  if (!runId) return []
  const r = await apiJson(backendUrl, `/api/chat/v1/runs/${encodeURIComponent(runId)}/model-requests`)
  const rows = Array.isArray(r.body?.requests)
    ? r.body.requests
    : Array.isArray(r.body?.items)
      ? r.body.items
      : Array.isArray(r.body)
        ? r.body
        : []
  return rows.map((row) => ({
    requestId: row.requestId ?? row.id ?? null,
    model: row.model ?? row.modelRef ?? row.toolRouting?.model ?? null,
    provider: row.provider ?? row.toolRouting?.provider ?? null,
    toolCarrier: row.toolRouting?.carrier ?? row.toolCarrier ?? null,
    toolCount: row.toolCount ?? row.tools?.length ?? null,
    messageCount: row.messageCount ?? null,
    usage: row.usage ?? null,
  }))
}

async function fetchLatestAssistantReply(backendUrl, threadId) {
  if (!threadId) return null
  const snap = await apiJson(backendUrl, `/api/chat/v1/threads/${encodeURIComponent(threadId)}`)
  const msgs = Array.isArray(snap.body?.messages) ? snap.body.messages : []
  const lastAssistant = [...msgs].reverse().find((m) => m.role === 'assistant')
  if (!lastAssistant) return null
  const parts = Array.isArray(lastAssistant.parts) ? lastAssistant.parts : []
  const textParts = parts
    .filter((p) => p?.type === 'text')
    .map((p) => (typeof p.text === 'string' ? p.text : typeof p.payload?.text === 'string' ? p.payload.text : ''))
    .filter(Boolean)
    .join('\n')
  const partSummaries = parts
    .filter((p) => ['tool_call', 'tool_result', 'host_call', 'program', 'artifact', 'usage', 'error', 'completion'].includes(String(p?.type ?? '')))
    .map((p) => {
      const body = p?.payload && typeof p.payload === 'object' ? p.payload : p
      return {
        type: p.type,
        name: body.name ?? body.toolName ?? p.name ?? p.toolName ?? null,
        state: body.state ?? body.status ?? body.stopReason ?? p.state ?? p.status ?? null,
        effect: body.effect ?? p.effect ?? null,
        language: body.language ?? p.language ?? null,
        documentId: body.documentId ?? body.artifact?.documentId ?? p.documentId ?? null,
        inputTokens: body.inputTokens ?? body.promptTokens ?? p.inputTokens ?? null,
        outputTokens: body.outputTokens ?? body.completionTokens ?? p.outputTokens ?? null,
        reasoningTokens: body.reasoningTokens ?? p.reasoningTokens ?? null,
        provider: body.provider ?? p.provider ?? null,
        model: body.model ?? p.model ?? null,
        codeSnippet: typeof (body.code ?? p.code) === 'string' ? (body.code ?? p.code).slice(0, 260) : null,
        error: body.error ?? body.message ?? p.error ?? p.message ?? null,
      }
    })
  return {
    messageId: lastAssistant.id ?? lastAssistant.messageId ?? null,
    runId: lastAssistant.runId ?? null,
    partTypes: parts.map((p) => p?.type ?? 'unknown'),
    partSummaries,
    textSnippet: (textParts || String(lastAssistant.content ?? '')).slice(0, 1200),
  }
}

async function waitForRunCompletion({
  backendUrl,
  runId,
  page,
  timeoutMs,
  label = 'turn',
  evidenceDir = null,
  screenshotsOut = null,
}) {
  const startedAt = Date.now()
  let lastStatus = 'unknown'
  let firstStreamingStageAt = null
  let firstFrameAt = null
  let capturedEarlyStream = false
  let capturedMidStream = false
  let capturedProvisionalCanvas = false
  let capturedRefinementHud = false
  let lastHeartbeat = 0
  let seenSeq = 0
  while (Date.now() - startedAt < timeoutMs) {
    const stageObservation = await page
      .evaluate(() => {
        const provisionalEl = document.querySelector(
          '[data-slot="artifact-provisional-stage"]',
        )
        const hudEl = document.querySelector(
          '[data-slot="artifact-live-refinement-hud"]',
        )
        const iframes = Array.from(document.querySelectorAll('iframe'))
        const hasLiveFrame = iframes.some((f) => {
          const r = f.getBoundingClientRect()
          return r.width > 120 && r.height > 120
        })
        const activeMilestones = provisionalEl
          ? Array.from(provisionalEl.querySelectorAll('[data-milestone]'))
              .filter((el) => el.getAttribute('data-state') !== 'pending')
              .map((el) => el.getAttribute('data-milestone'))
          : []
        return {
          hasProvisionalStage: Boolean(provisionalEl),
          provisionalText: provisionalEl?.textContent?.slice(0, 260) ?? null,
          provisionalTone: provisionalEl?.getAttribute('data-stage-tone') ?? null,
          activeMilestones,
          hasRefinementHud: Boolean(hudEl),
          hudText: hudEl?.textContent?.slice(0, 160) ?? null,
          hasLiveFrame,
        }
      })
      .catch(() => ({
        hasProvisionalStage: false,
        activeMilestones: [],
        hasRefinementHud: false,
        hasLiveFrame: false,
      }))

    if (stageObservation.hasProvisionalStage && firstStreamingStageAt === null) {
      firstStreamingStageAt = Date.now() - startedAt
      logProgress(
        `${label} provisional creation stage opened at ${firstStreamingStageAt}ms (tone=${stageObservation.provisionalTone}, milestones=${JSON.stringify(stageObservation.activeMilestones)})`,
      )
      if (evidenceDir && !capturedEarlyStream) {
        capturedEarlyStream = true
        const p = join(evidenceDir, `${label}-streaming-01-early.png`)
        await page.screenshot({ path: p }).catch(() => {})
        screenshotsOut?.push({
          id: `${label}-streaming-01-early`,
          path: p,
          elapsedMs: firstStreamingStageAt,
          milestones: stageObservation.activeMilestones,
        })
      }
    } else if (
      stageObservation.hasProvisionalStage &&
      evidenceDir &&
      capturedEarlyStream &&
      !capturedMidStream &&
      (stageObservation.activeMilestones.length >= 2 ||
        (firstStreamingStageAt !== null &&
          Date.now() - startedAt - firstStreamingStageAt >= 4000))
    ) {
      capturedMidStream = true
      const elapsedNow = Date.now() - startedAt
      const p = join(evidenceDir, `${label}-streaming-02-progress.png`)
      await page.screenshot({ path: p }).catch(() => {})
      screenshotsOut?.push({
        id: `${label}-streaming-02-progress`,
        path: p,
        elapsedMs: elapsedNow,
        milestones: stageObservation.activeMilestones,
      })
    }

    if (!firstFrameAt && stageObservation.hasLiveFrame) {
      firstFrameAt = Date.now() - startedAt
      logProgress(`${label} first live iframe mounted at ${firstFrameAt}ms`)
      if (evidenceDir && !capturedProvisionalCanvas) {
        capturedProvisionalCanvas = true
        await sleep(800)
        const p = join(evidenceDir, `${label}-streaming-03-first-live-canvas.png`)
        await page.screenshot({ path: p }).catch(() => {})
        screenshotsOut?.push({
          id: `${label}-streaming-03-first-live-canvas`,
          path: p,
          elapsedMs: Date.now() - startedAt,
          hudText: stageObservation.hudText,
        })
      }
    }

    if (
      stageObservation.hasLiveFrame &&
      stageObservation.hasRefinementHud &&
      evidenceDir &&
      !capturedRefinementHud &&
      /Refining live stage/i.test(stageObservation.hudText || '')
    ) {
      capturedRefinementHud = true
      const p = join(evidenceDir, `${label}-streaming-04-live-refinement-hud.png`)
      await page.screenshot({ path: p }).catch(() => {})
      screenshotsOut?.push({
        id: `${label}-streaming-04-live-refinement-hud`,
        path: p,
        elapsedMs: Date.now() - startedAt,
        hudText: stageObservation.hudText,
      })
    }

    if (runId) {
      const r = await apiJson(
        backendUrl,
        `/api/chat/v1/runs/${encodeURIComponent(runId)}?after_seq=${seenSeq}&limit=100`,
      )
      const evs = Array.isArray(r.body?.events) ? r.body.events : []
      for (const ev of evs) {
        if (typeof ev.seq === 'number' && ev.seq > seenSeq) seenSeq = ev.seq
        const p = ev.payload?.part ?? ev.data?.part ?? null
        const pType = p?.type ?? ev.eventType ?? ev.type ?? ''
        if (
          [
            'tool_call',
            'host_call',
            'program',
            'tool_progress',
            'client_operation',
            'artifact',
            'delegation',
            'error',
            'completion',
          ].includes(pType)
        ) {
          const detail =
            pType === 'client_operation'
              ? `${p?.payload?.operation ?? p?.operation ?? '?'} state=${p?.payload?.state ?? p?.state ?? '?'}`
              : pType === 'tool_progress'
                ? `${p?.toolName ?? '?'} streaming=${p?.streaming} bytes=${p?.bytesStreamed ?? 0} tone=${p?.stageTone ?? '-'} milestones=${JSON.stringify(p?.milestones ?? [])}`
                : `${p?.name ?? p?.toolName ?? p?.language ?? p?.documentId ?? p?.title ?? ''} state=${p?.state ?? p?.status ?? p?.stopReason ?? ''}`
          logProgress(`${label} ev#${ev.seq} ${pType} ${detail}`.trim())
        }
      }
      if (typeof r.body?.nextAfterSeq === 'number' && r.body.nextAfterSeq > seenSeq) {
        seenSeq = r.body.nextAfterSeq
      }
      const status =
        r.body?.run?.status ?? r.body?.status ?? r.body?.state ?? 'unknown'
      const isTerminal = r.body?.terminal === true
      lastStatus = String(status).toLowerCase()
      const elapsed = Date.now() - startedAt
      if (elapsed - lastHeartbeat >= 20_000) {
        lastHeartbeat = elapsed
        logProgress(`${label} runId=${runId} status=${lastStatus} seq=${seenSeq} elapsedMs=${elapsed}`)
      }
      if (
        isTerminal ||
        [
          'closed',
          'completed',
          'succeeded',
          'done',
          'failed',
          'error',
          'errored',
          'cancelled',
          'canceled',
        ].includes(lastStatus)
      ) {
        logProgress(
          `${label} finished status=${lastStatus} elapsedMs=${elapsed} firstStreamingStageMs=${firstStreamingStageAt ?? 'none'} firstFrameMs=${firstFrameAt ?? 'none'}`,
        )
        await sleep(1500)
        return {
          status: lastStatus,
          terminal: isTerminal,
          elapsedMs: Date.now() - startedAt,
          firstStreamingStageMs: firstStreamingStageAt,
          firstUsefulFrameMs: firstFrameAt,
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
          terminal: true,
          elapsedMs: Date.now() - startedAt,
          firstUsefulFrameMs: firstFrameAt,
        }
      }
    }
    await sleep(1000)
  }
  logProgress(`${label} TIMEOUT status=${lastStatus} seq=${seenSeq} elapsedMs=${Date.now() - startedAt}`)
  return {
    status: `timeout:${lastStatus}`,
    terminal: false,
    elapsedMs: Date.now() - startedAt,
    firstUsefulFrameMs: firstFrameAt,
  }
}

async function collectRunEvents(backendUrl, runId) {
  if (!runId) return []
  const all = []
  let afterSeq = 0
  for (let page = 0; page < 40; page++) {
    const r = await apiJson(
      backendUrl,
      `/api/chat/v1/runs/${encodeURIComponent(runId)}?after_seq=${afterSeq}&limit=200`,
    )
    const events = Array.isArray(r.body?.events) ? r.body.events : []
    if (events.length === 0) break
    all.push(...events)
    const nextAfterSeq = Number(r.body?.nextAfterSeq ?? 0)
    if (!r.body?.hasMore || nextAfterSeq <= afterSeq) break
    afterSeq = nextAfterSeq
  }
  return all
}

function summarizeRunEvents(events, modelRefHint) {
  const toolCalls = []
  const toolByCallId = new Map()
  const activations = []
  const documentIds = new Set()
  const usageRecords = []
  let totalInputTokens = 0
  let totalOutputTokens = 0
  let totalReasoningTokens = 0
  let totalCachedTokens = 0
  let modelReported = null
  let providerReported = null
  const errors = []

  const scanForDocIds = (obj) => {
    if (!obj || typeof obj !== 'object') return
    if (typeof obj.documentId === 'string' && obj.documentId.length > 0) {
      documentIds.add(obj.documentId)
    }
    if (typeof obj.document_id === 'string' && obj.document_id.length > 0) {
      documentIds.add(obj.document_id)
    }
    if (obj.artifact && typeof obj.artifact === 'object') scanForDocIds(obj.artifact)
    if (obj.receipt && typeof obj.receipt === 'object') scanForDocIds(obj.receipt)
    if (obj.result && typeof obj.result === 'object') scanForDocIds(obj.result)
    if (obj.value && typeof obj.value === 'object') scanForDocIds(obj.value)
  }

  for (const ev of events) {
    const kind = String(ev.eventType ?? ev.event_type ?? ev.type ?? ev.kind ?? '')
    const payload = ev.payload ?? ev.data ?? {}
    scanForDocIds(payload)

    if (typeof payload.model === 'string') modelReported = payload.model
    if (typeof payload.modelRef === 'string') modelReported = payload.modelRef
    if (typeof payload.provider === 'string') providerReported = payload.provider

    // Inspect CHAT.MESSAGE.PART parts (usage, tool-call, tool-result, artifact, error)
    const rawPart = payload.part && typeof payload.part === 'object' ? payload.part : null
    const part = rawPart ? (rawPart.payload && typeof rawPart.payload === 'object' ? { ...rawPart, ...rawPart.payload, type: rawPart.type } : rawPart) : null
    if (part) {
      scanForDocIds(part)
      const pType = String(part.type ?? '')
      if (pType === 'usage' || pType === 'data-usage') {
        const inp = Number(part.inputTokens ?? part.promptTokens ?? 0)
        const out = Number(part.outputTokens ?? part.completionTokens ?? 0)
        const reas = Number(part.reasoningTokens ?? 0)
        const cached = Number(part.cachedTokens ?? 0)
        totalInputTokens += inp
        totalOutputTokens += out
        totalReasoningTokens += reas
        totalCachedTokens += cached
        if (typeof part.model === 'string') modelReported = part.model
        if (typeof part.provider === 'string') providerReported = part.provider
        usageRecords.push({
          seq: ev.seq ?? null,
          provider: part.provider ?? null,
          model: part.model ?? null,
          inputTokens: inp,
          outputTokens: out,
          reasoningTokens: reas,
          cachedTokens: cached,
        })
      } else if (
        pType === 'tool-call' ||
        pType === 'tool_call' ||
        pType === 'host_call' ||
        pType === 'program' ||
        pType === 'dynamic-tool' ||
        pType === 'tool-invocation'
      ) {
        const callId = part.toolCallId ?? part.callId ?? part.partId ?? `seq:${ev.seq}`
        const toolName =
          pType === 'program'
            ? `codemode(${part.language ?? 'code'})`
            : pType === 'host_call'
              ? `host_call:${part.name ?? part.toolName ?? 'unknown'}`
              : part.toolName ?? part.name ?? 'unknown'
        const args = part.args ?? part.input ?? part.arguments ?? null
        let argsPreview = null
        if (pType === 'program') {
          argsPreview = {
            language: part.language ?? null,
            codeSnippet: typeof part.code === 'string' ? part.code.slice(0, 280) : null,
          }
        } else if (args && typeof args === 'object') {
          if (toolName === 'search_tools') {
            argsPreview = {
              query: args.query ?? null,
              tool_name: args.tool_name ?? null,
              section: args.section ?? null,
            }
          } else if (toolName === 'codemode') {
            argsPreview = {
              language: args.language ?? null,
              codeSnippet: typeof args.code === 'string' ? args.code.slice(0, 260) : null,
            }
          } else {
            argsPreview = JSON.stringify(args).slice(0, 220)
          }
        }
        const entry = toolByCallId.get(callId) ?? {
          seq: ev.seq ?? null,
          callId,
          partType: pType,
          toolName,
          argsPreview,
          status: part.state ?? part.status ?? null,
          isError: Boolean(part.isError),
          outcomes: null,
          validated: null,
          checkBuilt: null,
          checkProblemsCount: null,
          checkProblemsSample: null,
          documentId: null,
          revision: null,
          resultSnippet: null,
        }
        if (part.state) entry.status = part.state
        if (!toolByCallId.has(callId)) {
          toolByCallId.set(callId, entry)
          toolCalls.push(entry)
        }
        const res = part.result ?? part.output ?? part.summary ?? null
        if (res != null) {
          const parsedRes =
            typeof res === 'string'
              ? (() => {
                  try {
                    return JSON.parse(res)
                  } catch {
                    return { text: res }
                  }
                })()
              : res
          scanForDocIds(parsedRes)
          const inner = parsedRes?.value ?? parsedRes?.result ?? parsedRes
          if (inner && typeof inner === 'object') {
            entry.documentId = entry.documentId ?? inner.documentId ?? null
            entry.revision = entry.revision ?? inner.revision ?? null
            entry.outcomes = entry.outcomes ?? inner.outcomes ?? null
            if (typeof inner.validated === 'boolean') entry.validated = inner.validated
            const chk = inner.check
            if (chk && typeof chk === 'object') {
              entry.checkBuilt = chk.built ?? null
              if (Array.isArray(chk.problems)) {
                entry.checkProblemsCount = chk.problems.length
                entry.checkProblemsSample = chk.problems.slice(0, 5)
              }
            }
          }
          entry.resultSnippet = JSON.stringify(parsedRes).slice(0, 320)
          if (part.isError) entry.isError = true
          if (part.state) entry.status = part.state
        }
      } else if (pType === 'tool-result' || pType === 'tool_result') {
        const callId = part.toolCallId ?? part.callId ?? `seq:${ev.seq}`
        const entry = toolByCallId.get(callId) ?? {
          seq: ev.seq ?? null,
          callId,
          toolName: part.toolName ?? part.name ?? 'tool-result',
          argsPreview: null,
          status: part.isError ? 'error' : 'result',
          isError: Boolean(part.isError),
          outcomes: null,
          validated: null,
          checkBuilt: null,
          checkProblemsCount: null,
          checkProblemsSample: null,
          documentId: null,
          revision: null,
          resultSnippet: null,
        }
        if (!toolByCallId.has(callId)) {
          toolByCallId.set(callId, entry)
          toolCalls.push(entry)
        }
        const res = part.result ?? part.output ?? null
        if (res != null) {
          scanForDocIds(res)
          const inner = res?.value ?? res?.result ?? res
          if (inner && typeof inner === 'object') {
            entry.documentId = entry.documentId ?? inner.documentId ?? null
            entry.revision = entry.revision ?? inner.revision ?? null
            entry.outcomes = entry.outcomes ?? inner.outcomes ?? null
            if (typeof inner.validated === 'boolean') entry.validated = inner.validated
            const chk = inner.check
            if (chk && typeof chk === 'object') {
              entry.checkBuilt = chk.built ?? null
              if (Array.isArray(chk.problems)) {
                entry.checkProblemsCount = chk.problems.length
                entry.checkProblemsSample = chk.problems.slice(0, 5)
              }
            }
          }
          entry.resultSnippet = JSON.stringify(res).slice(0, 320)
        }
      }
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

  const estCost = estimateCostUsd(
    modelReported || modelRefHint,
    totalInputTokens,
    totalOutputTokens,
  )

  return {
    eventCount: events.length,
    providerReported,
    modelReported,
    usage: {
      inputTokens: totalInputTokens,
      outputTokens: totalOutputTokens,
      reasoningTokens: totalReasoningTokens,
      cachedTokens: totalCachedTokens,
      estimatedCostUsd: estCost,
      records: usageRecords,
    },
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
        const sceneryEl = document.querySelector('[data-theorem-scenery-host], [data-scenery-surface]')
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

async function inspectHostProblemsBanner(page) {
  return page
    .evaluate(() => {
      const text = document.body?.innerText || ''
      const match = text.match(/(\d+)\s+problems?\s+Ask to fix/i)
      const lines = text
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => /^(Build|Types|Runtime)\s+\S+:\d+:\d+|^Running\s*$|(?:TypeError|ReferenceError|SyntaxError|IndexSizeError):/i.test(l))
      return {
        hasProblemsBanner: Boolean(match) || lines.length > 0,
        reportedCount: match ? Number(match[1]) : lines.length,
        sampleLines: lines.slice(0, 8),
      }
    })
    .catch(() => ({ hasProblemsBanner: false, reportedCount: 0, sampleLines: [] }))
}

async function expandArtifactIfVisible(page) {
  // If Theorem already auto-expanded the interactive artifact into its full-workspace
  // runtime-stage dialog, leave it open rather than clicking the occluded button behind it.
  const openStage = page.locator('dialog[open][data-runtime-stage]').first()
  if (await openStage.isVisible().catch(() => false)) {
    return true
  }
  const openLatestBtn = page.locator('button:has-text("Open latest")').first()
  if (await openLatestBtn.isVisible().catch(() => false)) {
    await openLatestBtn.click({ timeout: 5000 }).catch(() => {})
    await sleep(1200)
    return true
  }
  // Always expand the LATEST artifact revision card (.last()), not Turn 1's historical revision.
  const expandBtn = page
    .locator('button[aria-label*="Expand" i], button:has-text("Expand")')
    .last()
  if (await expandBtn.isVisible().catch(() => false)) {
    await expandBtn.click({ timeout: 5000 }).catch(() => {})
    await sleep(1200)
    if (await openLatestBtn.isVisible().catch(() => false)) {
      await openLatestBtn.click({ timeout: 5000 }).catch(() => {})
      await sleep(1200)
    }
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

    // Query real model catalog to confirm live model admission and exact model ref spelling
    const catalogRes = await apiJson(backend.baseUrl, '/api/chat/v1/models')
    report.admittedCatalogDefault = catalogRes.body?.defaultRef ?? null
    report.admittedCatalogDefaultError = catalogRes.body?.defaultError ?? null
    const catalogModels = Array.isArray(catalogRes.body?.models) ? catalogRes.body.models : []
    report.admittedModelCount = catalogModels.length
    report.admittedModelSample = catalogModels
      .filter((m) => /minimax-m4|qwen4-max|deepseek-v4|claude|gpt-4\.1/i.test(String(m?.ref ?? m?.id ?? '')))
      .slice(0, 12)
      .map((m) => ({
        ref: m?.ref ?? m?.id ?? null,
        label: m?.label ?? m?.name ?? null,
        tools: m?.capabilities?.tools ?? m?.tools ?? null,
      }))
    if (catalogRes.status !== 200 || report.admittedModelCount === 0) {
      throw new Error(
        `Real model catalog unavailable (status=${catalogRes.status}, models=${report.admittedModelCount}): ${JSON.stringify(catalogRes.body).slice(0, 500)}`,
      )
    }
    const exactMatch = catalogModels.find(
      (m) => m?.ref === REQUESTED_MODEL || m?.id === REQUESTED_MODEL,
    )
    if (!exactMatch) {
      throw new Error(
        `Requested model "${REQUESTED_MODEL}" is not present in live catalog (${report.admittedModelCount} models). Sample: ${JSON.stringify(report.admittedModelSample)}`,
      )
    }
    const chosenRef = exactMatch.ref ?? exactMatch.id ?? REQUESTED_MODEL
    const modelEffortLevels = exactMatch.effortLevels ?? exactMatch.effort_levels ?? []
    const modelEffortDefault = exactMatch.effortDefault ?? exactMatch.effort_default ?? null
    logProgress(
      `Admitted exact model=${chosenRef} (catalogDefault=${report.admittedCatalogDefault}, total=${report.admittedModelCount}, effortLevels=${JSON.stringify(modelEffortLevels)}, effortDefault=${modelEffortDefault})`,
    )
    report.selectedModelRef = chosenRef
    report.selectedModelEffortLevels = modelEffortLevels
    report.selectedModelEffortDefault = modelEffortDefault
    report.requestedEffort = REQUESTED_EFFORT || null
    if (report.admittedCatalogDefault !== chosenRef) {
      // Restart backend with the exact catalog-admitted model ref so front role resolves cleanly
      await backend.stop()
      backend = await spawnLiveBackend({
        dataDir: workDir,
        modelRef: chosenRef,
        keychainAccount: KEYCHAIN_PROVIDER,
      })
      const recheck = await apiJson(backend.baseUrl, '/api/chat/v1/models')
      report.admittedCatalogDefault = recheck.body?.defaultRef ?? null
      report.admittedCatalogDefaultError = recheck.body?.defaultError ?? null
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
      if (res.status() >= 500) {
        report.consoleErrors.push({ browser: 1, http5xx: res.status(), url })
      }
      if (
        (url.includes('/v1/theorem/agent/stream') || url.includes('/api/chat/v1/runs')) &&
        res.request().method() === 'POST'
      ) {
        const hdrRunId = res.headers()['x-theorem-run-id']
        if (hdrRunId) observedRunIds.push(hdrRunId)
        try {
          const j = await res.json()
          const id = j?.run?.runId ?? j?.run?.id ?? j?.runId ?? j?.id
          if (id && !observedRunIds.includes(id)) observedRunIds.push(id)
        } catch {
          // ignore (may be SSE stream)
        }
      }
      const docMatch = url.match(/\/api\/documents\/v2\/documents\/([^/?]+)/)
      if (docMatch?.[1]) observedDocIds.add(decodeURIComponent(docMatch[1]))
    })

    await page1.goto(`${frontend.baseUrl}/`, { waitUntil: 'domcontentloaded', timeout: 45_000 })
    // Fresh worktrees may trigger one Vite `504 Outdated Optimize Dep` pass on first visit;
    // reload once if the composer hasn't mounted within 20s.
    try {
      await waitForComposerEditor(page1, 20_000)
    } catch {
      await page1.reload({ waitUntil: 'domcontentloaded', timeout: 45_000 })
      await waitForComposerEditor(page1, 60_000)
    }
    // Wait for initial thread/bootstrap hydration so New Chat doesn't clear typed Turn 1 input
    await sleep(2000)
    // Optional ordinary user UI reasoning-effort choice via the composer Model Picker popup
    if (REQUESTED_EFFORT) {
      try {
        const picker = page1.locator('[data-model-picker-trigger]').first()
        if (await picker.isVisible().catch(() => false)) {
          await picker.click()
          await sleep(300)
          const effortBtn = page1.locator('button[aria-label="Reasoning effort"]').first()
          if (await effortBtn.isVisible().catch(() => false)) {
            await effortBtn.click()
            await sleep(250)
            const radio = page1.locator('[role="menuitemradio"]').filter({
              hasText: new RegExp(`^\\s*${REQUESTED_EFFORT}\\s*$`, 'i'),
            }).first()
            if (await radio.isVisible().catch(() => false)) {
              await radio.click()
              await sleep(200)
              report.appliedUiEffort = REQUESTED_EFFORT
              logProgress(`Applied ordinary UI reasoning effort=${REQUESTED_EFFORT}`)
            }
          }
          await page1.keyboard.press('Escape')
          await sleep(200)
        }
      } catch (err) {
        logProgress(`Reasoning effort picker skipped: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    const seenRunIds = new Set()

    // ------------------------------------------------------------------
    // TURN 1 — Unscripted novel prompt
    // ------------------------------------------------------------------
    logProgress(`Sending Turn 1 on model=${chosenRef}`)
    await sendNaturalPrompt(page1, PROMPT_TURN_1)
    const found1 = await discoverLatestThreadAndRun(backend.baseUrl, page1, observedRunIds, seenRunIds, 25_000)
    const runId1 = found1.runId ?? observedRunIds.find((id) => !seenRunIds.has(id)) ?? null
    if (runId1) seenRunIds.add(runId1)
    logProgress(`Turn 1 discovered threadId=${found1.threadId} runId=${runId1}`)
    const t1Comp = await waitForRunCompletion({
      backendUrl: backend.baseUrl,
      runId: runId1,
      page: page1,
      timeoutMs: TURN_TIMEOUT_MS,
      label: 'turn1',
      evidenceDir: EVIDENCE_DIR,
      screenshotsOut: report.screenshots,
    })
    const t1Events = await collectRunEvents(backend.baseUrl, runId1)
    const t1Summary = summarizeRunEvents(t1Events, chosenRef)
    const t1ModelReqs = await collectModelRequestsSummary(backend.baseUrl, runId1)
    for (const d of t1Summary.documentIds) observedDocIds.add(d)
    await expandArtifactIfVisible(page1)
    await sleep(1500)
    const t1Frame = await inspectRenderedArtifactFrame(page1)
    const t1HostProblems = await inspectHostProblemsBanner(page1)
    const shot1 = join(EVIDENCE_DIR, 'live-01-initial.png')
    await page1.screenshot({ path: shot1 })
    report.screenshots.push({ id: 'live-01-initial', path: shot1 })

    const threadMatch = page1.url().match(/\/c\/([^/?#]+)/)
    const threadId = found1.threadId ?? (threadMatch?.[1] ? decodeURIComponent(threadMatch[1]) : null)
    report.threadId = threadId
    const t1Reply = await fetchLatestAssistantReply(backend.baseUrl, threadId)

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
      completion: t1Comp,
      summary: t1Summary,
      modelRequests: t1ModelReqs,
      assistantReply: t1Reply,
      hostProblems: t1HostProblems,
      renderedFrame: t1Frame?.info ?? null,
      threadUrl: page1.url(),
    }

    report.benchmarkArm = BENCHMARK_ARM
    report.maxTurns = MAX_TURNS
    const computeMilestones = ({
      t1,
      t1Problems,
      t1FrameInfo,
      t2,
      t3,
      t4,
      interaction,
      reopenFrameInfo,
      reopenProblems,
    }) => {
      const hasCanvasOrSvg = Boolean(
        t1FrameInfo &&
          ((t1FrameInfo.canvasCount ?? 0) > 0 || (t1FrameInfo.svgCount ?? 0) > 0),
      )
      const nonBlankCanvas = Boolean(
        t1FrameInfo?.canvasMetrics?.some((m) => (m.distinctColorBuckets ?? 0) > 2),
      )
      const firstRender = Boolean(hasCanvasOrSvg || (t1FrameInfo?.textLength ?? 0) > 20)
      const isTerminalSuccess = (comp) =>
        Boolean(comp?.terminal && (comp.status === 'completed' || comp.status === 'closed'))
      const t1Completed = isTerminalSuccess(t1?.completion)
      const zeroBlockingProblems = (t1Problems?.reportedCount ?? 0) === 0
      const firstValidRender = Boolean(
        firstRender &&
          t1Completed &&
          zeroBlockingProblems &&
          (t1FrameInfo?.canvasCount === 0 || nonBlankCanvas),
      )
      const anyPatchRefinement = Boolean(
        t1?.summary?.toolCalls?.some((c) => /patch_app/i.test(c.toolName || '')) ||
          (t1?.summary?.toolCalls?.filter((c) => /write_app/i.test(c.toolName || '')).length ?? 0) >= 2,
      )
      // In Pass 6, write_app / patch_app automatically trigger client_operation app.check
      // with design:true & picture:true (for vision models) on the real sandboxed page.
      const observedVisualCheck = Boolean(
        t1?.summary?.toolCalls?.some((c) => /app__check|app\.check|write_app|patch_app/i.test(c.toolName || '')),
      )
      const primaryInteractionWorked = Boolean(
        interaction?.adjustedSlider ||
          interaction?.adjustedHandle ||
          interaction?.clickedControlButton ||
          interaction?.clickedCanvas ||
          interaction?.clickedSvg,
      )
      const firstUsableArtifact = Boolean(firstValidRender && primaryInteractionWorked)
      const firstUsefulArtifact = Boolean(
        firstUsableArtifact &&
          (Boolean(interaction?.stateChangedAfterInput) ||
            Boolean(interaction?.selectionCapText) ||
            isTerminalSuccess(t2?.completion)),
      )
      // Strict honesty: refinedArtifact requires actual visual observation AND a refinement edit
      // (a single pass with 0 TS errors is firstValidRender, not refinedArtifact). Visual quality
      // itself is still audited by inspecting the screenshots directly.
      const refinedArtifact = Boolean(
        firstValidRender && observedVisualCheck && anyPatchRefinement,
      )
      const durableArtifact = Boolean(
        firstValidRender &&
          reopenFrameInfo &&
          (reopenProblems?.reportedCount ?? 0) === 0 &&
          isTerminalSuccess(t4?.completion),
      )
      return {
        firstRender,
        firstValidRender,
        firstUsableArtifact,
        firstUsefulArtifact,
        refinedArtifact,
        durableArtifact,
        passedCount: [
          firstRender,
          firstValidRender,
          firstUsableArtifact,
          firstUsefulArtifact,
          refinedArtifact,
          durableArtifact,
        ].filter(Boolean).length,
      }
    }

    if (
      t1Comp.status === 'failed' ||
      t1Comp.status.startsWith('timeout:') ||
      (t1Summary.errors.length > 0 && !primaryDocId && !t1Reply?.textSnippet)
    ) {
      logProgress(`Turn 1 did not finish cleanly (status=${t1Comp.status}); stopping run to preserve diagnostics`)
      report.earlyStopReason = `turn1_failed:${t1Comp.status}`
      report.milestones = computeMilestones({
        t1: report.turns.turn1,
        t1Problems: t1HostProblems,
        t1FrameInfo: t1Frame?.info ?? null,
      })
      report.totalUsage = t1Summary.usage
      report.backendStderrTail = backend.getStderr().slice(-8000)
      report.completedAt = new Date().toISOString()
      const reportPath = join(EVIDENCE_DIR, 'live-agent-report.json')
      await writeFile(reportPath, JSON.stringify(report, null, 2), 'utf8')
      console.log(JSON.stringify({ status: 'turn1_failed', reportPath, runId1, t1Comp, milestones: report.milestones, toolCalls: t1Summary.toolCalls, errors: t1Summary.errors, modelRequests: t1ModelReqs }, null, 2))
      return
    }

    if (MAX_TURNS === 1) {
      // Single-turn benchmark mode: test live primary interaction and verify observable state change
      const interactionLog1 = {
        clickedCanvas: false,
        clickedSvg: false,
        adjustedSlider: false,
        adjustedHandle: false,
        clickedControlButton: null,
        selectionCapText: null,
        stateChangedAfterInput: false,
      }
      if (t1Frame?.frame) {
        const snapshotFrame = async () =>
          t1Frame.frame
            .evaluate(() => {
              const text = (document.body?.innerText || '').trim().slice(0, 600)
              const c = document.querySelector('canvas')
              let pixelSum = 0
              try {
                if (c && c.width > 0 && c.height > 0) {
                  const p = document.createElement('canvas')
                  p.width = 24
                  p.height = 24
                  const ctx = p.getContext('2d')
                  if (ctx) {
                    ctx.drawImage(c, 0, 0, 24, 24)
                    const d = ctx.getImageData(0, 0, 24, 24).data
                    for (let i = 0; i < d.length; i += 4) {
                      pixelSum += d[i] + d[i + 1] * 2 + d[i + 2] * 3
                    }
                  }
                }
              } catch {
                // ignore
              }
              return { text, pixelSum }
            })
            .catch(() => ({ text: '', pixelSum: 0 }))

        const before = await snapshotFrame()
        const slider = t1Frame.frame.locator('input[type="range"]').first()
        if (await slider.isVisible().catch(() => false)) {
          await slider
            .evaluate((el) => {
              const min = Number(el.min || 0)
              const max = Number(el.max || 100)
              const cur = Number(el.value || (min + max) / 2)
              const next = cur > (min + max) / 2 ? min + (max - min) * 0.25 : min + (max - min) * 0.8
              const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
              if (setter) setter.call(el, String(next))
              else el.value = String(next)
              el.dispatchEvent(new Event('input', { bubbles: true }))
              el.dispatchEvent(new Event('change', { bubbles: true }))
            })
            .catch(() => {})
          interactionLog1.adjustedSlider = true
          await sleep(600)
        }
        const canvasEl = t1Frame.frame.locator('canvas').first()
        if (await canvasEl.isVisible().catch(() => false)) {
          const box = await canvasEl.boundingBox()
          if (box) {
            await page1.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.48)
            interactionLog1.clickedCanvas = true
            await sleep(500)
          }
        }
        const handleBtn = t1Frame.frame.locator('[data-spatial-handle], button').first()
        if (await handleBtn.isVisible().catch(() => false)) {
          interactionLog1.clickedControlButton = ((await handleBtn.textContent().catch(() => '')) || '').trim().slice(0, 40)
          await handleBtn.click().catch(() => {})
          interactionLog1.adjustedHandle = true
          await sleep(600)
        }
        const cap = page1.locator('[data-selection-cap]').first()
        if (await cap.isVisible().catch(() => false)) {
          interactionLog1.selectionCapText = ((await cap.textContent().catch(() => '')) || '').trim().slice(0, 160)
        }
        const after = await snapshotFrame()
        interactionLog1.stateChangedAfterInput =
          before.text !== after.text || Math.abs(before.pixelSum - after.pixelSum) > 400
        const shot1b = join(EVIDENCE_DIR, 'live-02-after-interaction.png')
        await page1.screenshot({ path: shot1b })
        report.screenshots.push({ id: 'live-02-after-interaction', path: shot1b })
      }
      report.turns.turn1Interaction = interactionLog1
      report.milestones = computeMilestones({
        t1: report.turns.turn1,
        t1Problems: t1HostProblems,
        t1FrameInfo: t1Frame?.info ?? null,
        interaction: interactionLog1,
      })
      report.totalUsage = t1Summary.usage
      report.backendStderrTail = backend.getStderr().slice(-6000)
      report.completedAt = new Date().toISOString()
      const reportPath = join(EVIDENCE_DIR, 'live-agent-report.json')
      await writeFile(reportPath, JSON.stringify(report, null, 2), 'utf8')
      console.log(JSON.stringify({
        status: 'completed_single_turn',
        benchmarkArm: BENCHMARK_ARM,
        reportPath,
        model: chosenRef,
        effort: REQUESTED_EFFORT || 'default',
        milestones: report.milestones,
        totalUsage: report.totalUsage,
        turn1Status: t1Comp.status,
        elapsedMs: t1Comp.elapsedMs,
        firstUsefulFrameMs: t1Comp.firstUsefulFrameMs,
        toolCount: t1Summary.toolCalls.length,
        hostProblems: t1HostProblems.reportedCount,
        surface: {
          isProceduralStage: t1Frame?.info?.isProceduralStage ?? false,
          isScenerySurface: t1Frame?.info?.isScenerySurface ?? false,
          renderEngine: t1Frame?.info?.renderEngine ?? null,
          canvasMetrics: t1Frame?.info?.canvasMetrics ?? [],
        },
      }, null, 2))
      return
    }

    // ------------------------------------------------------------------
    // TURN 2 — Ask for current flow field + simulation assumptions vs measurements
    // ------------------------------------------------------------------
    logProgress(`Sending Turn 2`)
    await sendNaturalPrompt(page1, PROMPT_TURN_2)
    const found2 = await discoverLatestThreadAndRun(backend.baseUrl, page1, observedRunIds, seenRunIds, 25_000)
    const runId2 = found2.runId ?? observedRunIds.find((id) => !seenRunIds.has(id)) ?? null
    if (runId2) seenRunIds.add(runId2)
    const t2Comp = await waitForRunCompletion({
      backendUrl: backend.baseUrl,
      runId: runId2,
      page: page1,
      timeoutMs: TURN_TIMEOUT_MS,
      label: 'turn2',
    })
    const t2Events = await collectRunEvents(backend.baseUrl, runId2)
    const t2Summary = summarizeRunEvents(t2Events, chosenRef)
    const t2ModelReqs = await collectModelRequestsSummary(backend.baseUrl, runId2)
    const t2Reply = await fetchLatestAssistantReply(backend.baseUrl, threadId ?? found2.threadId)
    for (const d of t2Summary.documentIds) observedDocIds.add(d)
    await expandArtifactIfVisible(page1)
    await sleep(1500)
    const t2Frame = await inspectRenderedArtifactFrame(page1)
    const t2HostProblems = await inspectHostProblemsBanner(page1)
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
      completion: t2Comp,
      summary: t2Summary,
      modelRequests: t2ModelReqs,
      assistantReply: t2Reply,
      hostProblems: t2HostProblems,
      renderedFrame: t2Frame?.info ?? null,
    }

    // ------------------------------------------------------------------
    // LIVE HUMAN INTERACTION — Click subject / adjust live control naturally
    // ------------------------------------------------------------------
    const interactionLog = {
      clickedCanvas: false,
      clickedSvg: false,
      adjustedHandle: false,
      clickedControlButton: null,
      selectionCapText: null,
    }
    if (t2Frame?.frame) {
      const canvasEl = t2Frame.frame.locator('canvas').first()
      if (await canvasEl.isVisible().catch(() => false)) {
        const box = await canvasEl.boundingBox()
        if (box) {
          await page1.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.48)
          interactionLog.clickedCanvas = true
          await sleep(600)
        }
      } else {
        const svgEl = t2Frame.frame.locator('svg').first()
        if (await svgEl.isVisible().catch(() => false)) {
          const box = await svgEl.boundingBox()
          if (box) {
            await page1.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.48)
            interactionLog.clickedSvg = true
            await sleep(600)
          }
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
      } else {
        // Fallback for non-procedural apps (e.g. ScenerySurface action buttons): click a real visible control
        const appBtn = t2Frame.frame
          .locator('button:not([disabled])')
          .filter({ hasNotText: /reset|close|hide/i })
          .first()
        if (await appBtn.isVisible().catch(() => false)) {
          interactionLog.clickedControlButton = (await appBtn.innerText().catch(() => '')).trim().slice(0, 60)
          await appBtn.click().catch(() => {})
          await sleep(500)
        }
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
    logProgress(`Sending Turn 3`)
    await sendNaturalPrompt(page1, PROMPT_TURN_3)
    const found3 = await discoverLatestThreadAndRun(backend.baseUrl, page1, observedRunIds, seenRunIds, 25_000)
    const runId3 = found3.runId ?? observedRunIds.find((id) => !seenRunIds.has(id)) ?? null
    if (runId3) seenRunIds.add(runId3)
    const t3Comp = await waitForRunCompletion({
      backendUrl: backend.baseUrl,
      runId: runId3,
      page: page1,
      timeoutMs: TURN_TIMEOUT_MS,
      label: 'turn3',
    })
    const t3Events = await collectRunEvents(backend.baseUrl, runId3)
    const t3Summary = summarizeRunEvents(t3Events, chosenRef)
    const t3ModelReqs = await collectModelRequestsSummary(backend.baseUrl, runId3)
    const t3Reply = await fetchLatestAssistantReply(backend.baseUrl, threadId)
    await sleep(1500)
    const t3Frame = await inspectRenderedArtifactFrame(page1)
    const t3HostProblems = await inspectHostProblemsBanner(page1)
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
      completion: t3Comp,
      summary: t3Summary,
      modelRequests: t3ModelReqs,
      assistantReply: t3Reply,
      hostProblems: t3HostProblems,
      renderedFrame: t3Frame?.info ?? null,
    }

    // Allow durable state persistence to flush before closing Browser 1
    await sleep(1200)
    await browser1.close()
    browser1 = null

    // ------------------------------------------------------------------
    // FRESH BROWSER PROCESS REOPEN + TURN 4
    // ------------------------------------------------------------------
    logProgress(`Reopening thread=${threadId} in fresh Browser 2`)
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
      const url = res.url()
      if (
        (url.includes('/v1/theorem/agent/stream') || url.includes('/api/chat/v1/runs')) &&
        res.request().method() === 'POST'
      ) {
        const hdrRunId = res.headers()['x-theorem-run-id']
        if (hdrRunId) observedRunIds2.push(hdrRunId)
        try {
          const j = await res.json()
          const id = j?.run?.runId ?? j?.run?.id ?? j?.runId ?? j?.id
          if (id && !observedRunIds2.includes(id)) observedRunIds2.push(id)
        } catch {
          // ignore
        }
      }
    })

    const reopenUrl = threadId ? `${frontend.baseUrl}/c/${encodeURIComponent(threadId)}` : `${frontend.baseUrl}/`
    await page2.goto(reopenUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 })
    await waitForComposerEditor(page2, 60_000)
    await sleep(2000)
    const runBtn = page2.locator('button:has-text("Run App"), button:has-text("Open latest"), button:has-text("Expand")').last()
    if (await runBtn.isVisible().catch(() => false)) {
      await runBtn.click().catch(() => {})
      await sleep(1500)
    }
    await expandArtifactIfVisible(page2)
    await sleep(1500)
    const reopenFrame = await inspectRenderedArtifactFrame(page2)
    const reopenHostProblems = await inspectHostProblemsBanner(page2)
    const shot5 = join(EVIDENCE_DIR, 'live-05-reopened-fresh-browser.png')
    await page2.screenshot({ path: shot5 })
    report.screenshots.push({ id: 'live-05-reopened-fresh-browser', path: shot5 })

    // Turn 4 in reopened browser
    logProgress(`Sending Turn 4 in Browser 2`)
    await sendNaturalPrompt(page2, PROMPT_TURN_4)
    const found4 = await discoverLatestThreadAndRun(backend.baseUrl, page2, observedRunIds2, seenRunIds, 25_000)
    const runId4 = found4.runId ?? observedRunIds2.find((id) => !seenRunIds.has(id)) ?? null
    if (runId4) seenRunIds.add(runId4)
    const t4Comp = await waitForRunCompletion({
      backendUrl: backend.baseUrl,
      runId: runId4,
      page: page2,
      timeoutMs: TURN_TIMEOUT_MS,
      label: 'turn4',
    })
    const t4Events = await collectRunEvents(backend.baseUrl, runId4)
    const t4Summary = summarizeRunEvents(t4Events, chosenRef)
    const t4ModelReqs = await collectModelRequestsSummary(backend.baseUrl, runId4)
    const t4Reply = await fetchLatestAssistantReply(backend.baseUrl, threadId)
    await sleep(800)
    const shot6 = join(EVIDENCE_DIR, 'live-06-reopened-followup.png')
    await page2.screenshot({ path: shot6 })
    report.screenshots.push({ id: 'live-06-reopened-followup', path: shot6 })

    report.turns.turn4 = {
      runId: runId4,
      reopenUrl,
      reopenedFrame: reopenFrame?.info ?? null,
      reopenedHostProblems: reopenHostProblems,
      completion: t4Comp,
      summary: t4Summary,
      modelRequests: t4ModelReqs,
      assistantReply: t4Reply,
    }

    const totalInput =
      (t1Summary.usage?.inputTokens ?? 0) +
      (t2Summary.usage?.inputTokens ?? 0) +
      (t3Summary.usage?.inputTokens ?? 0) +
      (t4Summary.usage?.inputTokens ?? 0)
    const totalOutput =
      (t1Summary.usage?.outputTokens ?? 0) +
      (t2Summary.usage?.outputTokens ?? 0) +
      (t3Summary.usage?.outputTokens ?? 0) +
      (t4Summary.usage?.outputTokens ?? 0)
    report.milestones = computeMilestones({
      t1: report.turns.turn1,
      t1Problems: t1HostProblems,
      t1FrameInfo: t1Frame?.info ?? null,
      t2: report.turns.turn2,
      t3: report.turns.turn3,
      t4: report.turns.turn4,
      interaction: interactionLog,
      reopenFrameInfo: reopenFrame?.info ?? null,
      reopenProblems: reopenHostProblems,
    })
    report.totalUsage = {
      inputTokens: totalInput,
      outputTokens: totalOutput,
      estimatedCostUsd: estimateCostUsd(chosenRef, totalInput, totalOutput),
    }

    report.backendStderrTail = backend.getStderr().slice(-6000)
    report.completedAt = new Date().toISOString()
    const reportPath = join(EVIDENCE_DIR, 'live-agent-report.json')
    await writeFile(reportPath, JSON.stringify(report, null, 2), 'utf8')
    console.log(JSON.stringify({ status: 'completed', reportPath, summary: {
      model: chosenRef,
      credentialSource: report.credentialSource,
      admittedModelCount: report.admittedModelCount,
      totalUsage: report.totalUsage,
      turn1Status: report.turns.turn1?.completion?.status,
      turn1Tools: report.turns.turn1?.summary?.toolCalls?.map((t) => `${t.toolName}(${t.checkProblemsCount ?? '-'})`),
      turn1HostProblems: t1HostProblems.reportedCount,
      turn1Canvas: report.turns.turn1?.renderedFrame?.canvasMetrics,
      turn2Status: report.turns.turn2?.completion?.status,
      turn2HostProblems: t2HostProblems.reportedCount,
      turn3Status: report.turns.turn3?.completion?.status,
      turn3HostProblems: t3HostProblems.reportedCount,
      turn4Status: report.turns.turn4?.completion?.status,
    } }, null, 2))
  } catch (err) {
    report.error = err instanceof Error ? err.message : String(err)
    report.backendStderrTail = backend.getStderr().slice(-6000)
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
