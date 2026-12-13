#!/usr/bin/env node
/**
 * Pass 4 Integrated Mounted-Product Regression (P1 + P2 + P3 + P4)
 *
 * Exercises the ACTUAL authenticated Theorem product routes:
 *   - Real compiled `rustyred-thg-server` in an isolated temporary tenant/store
 *   - Real Vite / TanStack Start Theorem UI server (`/` -> `/c/$threadId`)
 *   - Deterministic scripted OpenAI-compatible mock LLM HTTP server wired
 *     through production `THEOREM_MODELS_JSON` + `THEOREMWEB_CHAT_MODEL`
 *     (every tool call passes through `HttpProviderClient` -> `turn_loop` ->
 *     native `search_tools` / `write_app` / `patch_app` / `app__check` /
 *     `app__control` -> real SSE -> `TheoremRuntimeProvider` -> `useAppRequests`
 *     -> `DocumentAppView` / `ArtifactRuntimeHost` / `BlockFrame`).
 *
 * Zero story routes, zero test-only writers, zero driver-injected packages on
 * fresh browser reopen.
 */
import http from 'node:http'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  DEFAULT_SERVER_BIN,
  getFreePort,
  launchProductBrowser,
} from './playcanvas-artifact-pipeline-1.0-helpers.mjs'
import {
  THERMAL_COMFORT_PROXY_OPERATOR_SPEC,
  buildBrokenCourtyardPatchSource,
  buildCourtyardStudyHtml,
} from './courtyard-study-source.mjs'

const FRONTEND_ROOT = resolve(import.meta.dirname, '../..')
const EVIDENCE_DIR =
  process.env.PAP_INTEGRATED_EVIDENCE_DIR ||
  join(tmpdir(), `pap-integrated-p4-${Date.now()}`)
const SERVER_BIN = process.env.PAP_SERVER_BIN || DEFAULT_SERVER_BIN
const TENANT = 'pap-p4-e2e'
const OWNER_TOKEN = `pap-p4-owner-${randomBytes(8).toString('hex')}`
const READONLY_TOKEN = `pap-p4-ro-${randomBytes(8).toString('hex')}`

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

function parseJsonBody(req) {
  return new Promise((resolveBody, reject) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      try {
        resolveBody(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch (err) {
        reject(err)
      }
    })
    req.on('error', reject)
  })
}

function unwrapResultEnvelope(parsed) {
  let cur = parsed
  for (let depth = 0; depth < 4 && cur && typeof cur === 'object'; depth++) {
    if ('value' in cur && cur.value && typeof cur.value === 'object') {
      cur = cur.value
      continue
    }
    if ('result' in cur && cur.result && typeof cur.result === 'object' && !('world' in cur)) {
      cur = cur.result
      continue
    }
    break
  }
  return cur
}

function lastToolResultJson(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role === 'tool') {
      const content = typeof m.content === 'string' ? m.content : JSON.stringify(m.content)
      try {
        const parsed = JSON.parse(content)
        // If RLM residency moved the surfaced payload into the trailing system context turn, read it there.
        if (
          parsed &&
          typeof parsed === 'object' &&
          parsed.result_residency &&
          !('result' in parsed) &&
          !('value' in parsed)
        ) {
          for (let j = messages.length - 1; j > i; j--) {
            const sysText =
              typeof messages[j]?.content === 'string'
                ? messages[j].content
                : JSON.stringify(messages[j]?.content ?? '')
            const markerIdx = sysText.indexOf(parsed.result_residency.handle)
            if (markerIdx >= 0) {
              const jsonStart = sysText.indexOf('{', markerIdx)
              if (jsonStart >= 0) {
                // Find balanced JSON object starting at jsonStart
                let depth = 0
                let inStr = false
                let esc = false
                for (let k = jsonStart; k < sysText.length; k++) {
                  const ch = sysText[k]
                  if (inStr) {
                    if (esc) esc = false
                    else if (ch === '\\') esc = true
                    else if (ch === '"') inStr = false
                  } else if (ch === '"') {
                    inStr = true
                  } else if (ch === '{') {
                    depth++
                  } else if (ch === '}') {
                    depth--
                    if (depth === 0) {
                      try {
                        return unwrapResultEnvelope(JSON.parse(sysText.slice(jsonStart, k + 1)))
                      } catch {
                        break
                      }
                    }
                  }
                }
              }
            }
          }
        }
        return unwrapResultEnvelope(parsed)
      } catch {
        return { raw: content }
      }
    }
  }
  return null
}

function makeToolCallMessage(id, name, args) {
  return {
    role: 'assistant',
    content: null,
    tool_calls: [
      {
        id,
        type: 'function',
        function: {
          name,
          arguments: JSON.stringify(args),
        },
      },
    ],
  }
}

function toPyLiteral(v) {
  if (v === null || v === undefined) return 'None'
  if (typeof v === 'boolean') return v ? 'True' : 'False'
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'None'
  if (typeof v === 'string') return JSON.stringify(v)
  if (Array.isArray(v)) return `[${v.map(toPyLiteral).join(', ')}]`
  if (typeof v === 'object') {
    return `{${Object.entries(v)
      .filter(([, val]) => val !== undefined)
      .map(([k, val]) => `${JSON.stringify(k)}: ${toPyLiteral(val)}`)
      .join(', ')}}`
  }
  return 'None'
}

function makeOpCallMessage(toolNames, id, opName, args) {
  if (toolNames.includes(opName)) {
    return makeToolCallMessage(id, opName, args)
  }
  // Under #1287 Minimal Tool Surface (CompactCodeMode), shelved operations
  // (`write_app`, `patch_app`, `read_app`, `app__control`) are invoked through
  // the single resident `codemode` primitive via `describe_tool` + `invoke`.
  return makeToolCallMessage(id, 'codemode', {
    language: 'python',
    code:
      `b = describe_tool(target=${JSON.stringify(opName)})\n` +
      `invoke(binding_id=b["binding_id"], arguments=${toPyLiteral(args)})`,
  })
}

function startScriptedLlmServer() {
  const capturedRequests = []
  const state = {
    documentId: null,
    initialRevision: null,
    brokenPatchResult: null,
    turn2InspectResult: null,
    turn2PreparedId: null,
    turn2ActivateResult: null,
    turn2ExtractResult: null,
    turn3InspectResult: null,
    turn1Step: 0,
    turn2Step: 0,
    turn3Step: 0,
  }

  const server = http.createServer(async (req, res) => {
    if (req.method !== 'POST' || !req.url?.includes('/chat/completions')) {
      res.writeHead(404)
      res.end('not found')
      return
    }
    try {
      const body = await parseJsonBody(req)
      const messages = Array.isArray(body.messages) ? body.messages : []
      const toolNames = (body.tools ?? [])
        .map((t) => t?.function?.name ?? t?.name)
        .filter(Boolean)

      const userMessages = messages.filter((m) => {
        if (m.role !== 'user') return false
        const txt = typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? '')
        return !txt.startsWith('REPAIR_CONTEXT')
      })
      const lastUserText =
        typeof userMessages.at(-1)?.content === 'string'
          ? userMessages.at(-1).content
          : JSON.stringify(userMessages.at(-1)?.content ?? '')
      const systemText = messages
        .filter((m) => m.role === 'system')
        .map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)))
        .join('\n')

      capturedRequests.push({
        seq: capturedRequests.length + 1,
        timestamp: new Date().toISOString(),
        model: body.model,
        toolNames,
        messageCount: messages.length,
        lastRole: messages.at(-1)?.role,
        lastToolSnippet:
          messages.at(-1)?.role === 'tool'
            ? String(messages.at(-1)?.content ?? '').slice(0, 420)
            : null,
        lastUserSnippet: lastUserText.slice(0, 260),
        systemContainsPlaycanvas: /playcanvas/i.test(systemText),
        systemContainsWriteApp: /write_app/.test(systemText),
        systemContainsAppControl: toolNames.includes('app__control'),
        systemContainsAppCheck: toolNames.includes('app__check'),
        contextContainsSelection:
          /Central Basin|North Cloister|West Arcade|East Pavilion|South Terrace|zone:/i.test(
            JSON.stringify(messages),
          ),
      })

      // Auxiliary non-tool requests (e.g. compute_frontend pre-inference classifier or title generator)
      // carry zero tools; answer cleanly without consuming the primary agent-turn script.
      if (toolNames.length === 0) {
        const auxContent = /title/i.test(systemText)
          ? 'Courtyard Daylight & Microclimate Study'
          : JSON.stringify({ offload: false, skip: true })
        const auxPayload = JSON.stringify({
          id: `chatcmpl-pap-aux-${capturedRequests.length}`,
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model: body.model || 'pap-scripted-v1',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: auxContent },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 16, completion_tokens: 8, total_tokens: 24 },
        })
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(auxPayload),
        })
        res.end(auxPayload)
        return
      }

      let replyMsg
      const isTurn3 = /reopen|verify continuity|still active/i.test(lastUserText)
      const isTurn2 = !isTurn3 && /thermal comfort|extend|without losing/i.test(lastUserText)

      if (!isTurn2 && !isTurn3) {
        // Turn 1: discover capabilities -> write_app (Courtyard Daylight Study) -> concise answer
        if (state.turn1Step === 0) {
          state.turn1Step = 1
          replyMsg = makeToolCallMessage('call_t1_search', 'search_tools', {
            query: 'playcanvas procedural luma ascii',
          })
        } else if (state.turn1Step === 1) {
          state.turn1Step = 2
          replyMsg = makeOpCallMessage(toolNames, 'call_t1_write', 'write_app', {
            title: 'Courtyard Daylight & Microclimate Study',
            html: buildCourtyardStudyHtml('Courtyard Daylight & Microclimate Study'),
          })
        } else {
          const writeRes = lastToolResultJson(messages)
          if (writeRes?.documentId) state.documentId = writeRes.documentId
          if (writeRes?.revision !== undefined) state.initialRevision = Number(writeRes.revision)
          state.turn1Step = 3
          replyMsg = {
            role: 'assistant',
            content:
              `Created the interactive 24m × 18m Courtyard Daylight & Microclimate Study (` +
              `document ${state.documentId ?? 'saved'}, rev ${state.initialRevision ?? 1}). ` +
              `Irradiance (W/m²) and wind streamlines (m/s) are computed by a single illustrative CPU JS model with assumed parameters (not measured data). ` +
              `Click any courtyard sensor monument to inspect its zone values or adjust Solar Altitude, East Louvre Tilt, and Ambient Wind.`,
          }
        }
      } else if (isTurn2) {
        // Turn 2: read_app (fresh rev after user durable state commit) ->
        //         broken patch_app (must fail pre-commit build check & retain last-good) ->
        //         app__control world.inspect -> world.prepare -> world.activate -> world.extract_component -> reply
        const docId = state.documentId
        if (state.turn2Step === 0) {
          state.turn2Step = 1
          replyMsg = makeOpCallMessage(toolNames, 'call_t2_read_rev', 'read_app', {
            documentId: docId,
          })
        } else if (state.turn2Step === 1) {
          const readRes = lastToolResultJson(messages)
          const liveRev = Number(readRes?.revision ?? state.initialRevision ?? 1)
          state.preBrokenPatchRevision = liveRev
          state.turn2Step = 2
          replyMsg = makeOpCallMessage(toolNames, 'call_t2_broken_patch', 'patch_app', {
            documentId: docId,
            revision: liveRev,
            upserts: [
              {
                path: 'main.tsx',
                source: buildBrokenCourtyardPatchSource(),
              },
            ],
          })
        } else if (state.turn2Step === 2) {
          state.brokenPatchResult = lastToolResultJson(messages)
          state.turn2Step = 3
          replyMsg = makeOpCallMessage(toolNames, 'call_t2_inspect', 'app__control', {
            documentId: docId,
            action: 'world.inspect',
          })
        } else if (state.turn2Step === 3) {
          state.turn2InspectResult = lastToolResultJson(messages)
          const worldPayload =
            state.turn2InspectResult?.result?.world ??
            state.turn2InspectResult?.world ??
            state.turn2InspectResult?.result ??
            state.turn2InspectResult ??
            {}
          const data = worldPayload.data ?? {}
          const edges = Array.isArray(data.edges) ? data.edges : []
          const renderGeomEdge = edges.find(
            (e) => e.toNode === 'render' && e.toPort === 'geometry',
          )
          const fieldNode = (Array.isArray(data.nodes) ? data.nodes : []).find(
            (n) => n.id === 'microclimate_field',
          )
          const liveAlt = Number(fieldNode?.params?.solarAltitudeDeg ?? 42)
          const liveLouvre = Number(fieldNode?.params?.louvreAngleDeg ?? 30)
          const liveWind = Number(fieldNode?.params?.windSpeedMs ?? 3.2)
          state.turn2Step = 4
          replyMsg = makeOpCallMessage(toolNames, 'call_t2_prepare', 'app__control', {
            documentId: docId,
            action: 'world.prepare',
            plan: {
              targetSlot: 'courtyard-thermal-comfort',
              touchedNodeIds: ['comfort_overlay', 'render'],
              operator: THERMAL_COMFORT_PROXY_OPERATOR_SPEC,
              addNodes: [
                {
                  id: 'comfort_overlay',
                  opType: THERMAL_COMFORT_PROXY_OPERATOR_SPEC.opType,
                  family: 'GEOMETRY',
                  label: THERMAL_COMFORT_PROXY_OPERATOR_SPEC.label,
                  params: {
                    comfortTargetC: 26.0,
                    solarAltitudeDeg: liveAlt,
                    louvreAngleDeg: liveLouvre,
                    windSpeedMs: liveWind,
                  },
                },
              ],
              addEdges: [
                {
                  id: 'e:field-metrics-comfort',
                  fromNode: 'microclimate_field',
                  fromPort: 'zoneMetrics',
                  toNode: 'comfort_overlay',
                  toPort: 'zoneMetrics',
                },
              ],
              ...(renderGeomEdge
                ? {
                    rewireTarget: {
                      existingEdgeId: renderGeomEdge.id,
                      insertNodeId: 'comfort_overlay',
                      inPort: 'geometry',
                      outPort: 'geometry',
                    },
                  }
                : {}),
            },
          })
        } else if (state.turn2Step === 4) {
          const prepRes = lastToolResultJson(messages)
          state.turn2PreparedId =
            prepRes?.result?.world?.preparedId ??
            prepRes?.world?.preparedId ??
            prepRes?.result?.preparedId ??
            prepRes?.preparedId ??
            null
          state.turn2Step = 5
          replyMsg = makeOpCallMessage(toolNames, 'call_t2_activate', 'app__control', {
            documentId: docId,
            action: 'world.activate',
            preparedId: state.turn2PreparedId,
            operationKey: 'pap-p4-courtyard-comfort-activate',
          })
        } else if (state.turn2Step === 5) {
          state.turn2ActivateResult = lastToolResultJson(messages)
          state.turn2Step = 6
          replyMsg = makeOpCallMessage(toolNames, 'call_t2_extract', 'app__control', {
            documentId: docId,
            action: 'world.extract_component',
            opType: THERMAL_COMFORT_PROXY_OPERATOR_SPEC.opType,
            name: 'Thermal Comfort Relief Proxy Overlay',
            description: 'Reusable illustrative courtyard thermal comfort proxy component.',
            version: '1.0.0',
          })
        } else {
          state.turn2ExtractResult = lastToolResultJson(messages)
          state.turn2Step = 7
          const insp =
            state.turn2InspectResult?.result?.world?.data ??
            state.turn2InspectResult?.world?.data ??
            state.turn2InspectResult?.result?.data ??
            state.turn2InspectResult?.data ??
            {}
          const sel = insp.selection
          const fieldNode = (insp.nodes ?? []).find((n) => n.id === 'microclimate_field')
          replyMsg = {
            role: 'assistant',
            content:
              `Inspected live selection "${sel?.label ?? 'Courtyard'}" (${sel?.value ?? ''} ${sel?.unit ?? ''}, ` +
              `frame ${sel?.sourceFrameToken ?? 'live'}) at Solar Altitude ${fieldNode?.params?.solarAltitudeDeg ?? 42}°. ` +
              `Rejected the broken source patch candidate without advancing canonical head, then activated the novel ` +
              `courtyard.thermalComfortProxy operator live and extracted it as a reusable component while preserving your edits.`,
          }
        }
      } else {
        // Turn 3: after fresh browser process reopen -> inspect live restored construction
        if (state.turn3Step === 0) {
          state.turn3Step = 1
          replyMsg = makeOpCallMessage(toolNames, 'call_t3_inspect', 'app__control', {
            documentId: state.documentId,
            action: 'world.inspect',
          })
        } else {
          state.turn3InspectResult = lastToolResultJson(messages)
          state.turn3Step = 2
          const t3World =
            state.turn3InspectResult?.result?.world ??
            state.turn3InspectResult?.world ??
            state.turn3InspectResult?.result ??
            state.turn3InspectResult ??
            {}
          const data = t3World.data ?? {}
          const fieldNode = (data.nodes ?? []).find((n) => n.id === 'microclimate_field')
          const hasComfort = (data.authoredOperators ?? []).some(
            (o) => o.opType === THERMAL_COMFORT_PROXY_OPERATOR_SPEC.opType,
          )
          replyMsg = {
            role: 'assistant',
            content:
              `Confirmed reopened construction continuity: Solar Altitude is ${fieldNode?.params?.solarAltitudeDeg ?? 'unknown'}°, ` +
              `thermal comfort extension active=${hasComfort}, revision=${t3World.revision ?? data.revision ?? 'live'}.`,
          }
        }
      }

      const finishReason = replyMsg.tool_calls ? 'tool_calls' : 'stop'
      const payload = JSON.stringify({
        id: `chatcmpl-pap-${capturedRequests.length}`,
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: body.model || 'pap-scripted-v1',
        choices: [{ index: 0, message: replyMsg, finish_reason: finishReason }],
        usage: { prompt_tokens: 120, completion_tokens: 48, total_tokens: 168 },
      })
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
      })
      res.end(payload)
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain' })
      res.end(err instanceof Error ? err.stack || err.message : String(err))
    }
  })

  return new Promise((resolveServer, reject) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      resolveServer({
        port: addr.port,
        url: `http://127.0.0.1:${addr.port}`,
        capturedRequests,
        state,
        close: () => new Promise((done) => server.close(() => done())),
      })
    })
    server.on('error', reject)
  })
}

async function spawnIntegratedBackend({ dataDir, mockLlmUrl }) {
  const port = await getFreePort()
  const baseUrl = `http://127.0.0.1:${port}`
  await mkdir(dataDir, { recursive: true })
  const manifestPath = join(dataDir, 'offline-search.jsonl')
  await writeFile(manifestPath, '', 'utf8')
  const modelsPath = join(dataDir, 'models.json')
  await writeFile(
    modelsPath,
    JSON.stringify({
      models: {
        openai: {
          'pap-scripted-v1': {
            provider: 'openai',
            model_id: 'pap-scripted-v1',
            request_shape: 'openai_chat_completions',
            context_window: 262144,
            max_output_tokens: 8192,
            sampling: { temperature: 0.2, top_p: 0.8 },
            endpoint: mockLlmUrl,
            credential_ref: 'env:PAP_E2E_MODEL_KEY',
            native_tools: true,
            supports_streaming: false,
            accepts_images: true,
          },
        },
      },
    }),
    'utf8',
  )

  const child = spawn(SERVER_BIN, [], {
    env: {
      ...process.env,
      RUSTY_RED_PORT: String(port),
      RUSTY_RED_DATA_DIR: join(dataDir, 'store'),
      RUSTY_RED_STORAGE_MODE: 'embedded',
      RUSTY_RED_DURABILITY: 'aof_always',
      RUSTY_RED_REQUIRE_AUTH: 'true',
      RUSTY_RED_API_TOKENS: [
        `${OWNER_TOKEN}=tenant:${TENANT}|tenant:read|tenant:write|graph:write|models:invoke`,
        `${READONLY_TOKEN}=tenant:${TENANT}|tenant:read`,
      ].join(','),
      RUSTY_RED_MCP_DEFAULT_TENANT: TENANT,
      RUSTY_RED_PREWARM_TENANTS: TENANT,
      RUSTY_RED_TENANT_ADMISSION: 'allowlist',
      RUSTY_RED_TENANT_ALLOWLIST: TENANT,
      RUSTY_RED_SESSION_SIGNING_KEY_HEX: randomBytes(32).toString('hex'),
      THEOREM_PUBLICATION_SIGNING_KEY_HEX: randomBytes(32).toString('hex'),
      RUSTYWEB_SEARCH_PROVIDERS: 'offline',
      RUSTYWEB_OFFLINE_SEARCH_MANIFEST: manifestPath,
      THEOREM_MODELS_JSON: modelsPath,
      THEOREMWEB_CHAT_MODEL: 'openai/pap-scripted-v1',
      PAP_E2E_MODEL_KEY: 'fixture-credential-not-a-secret',
      THEOREM_DISABLE_KEYCHAIN: '1',
      RUST_LOG: 'warn,rustyred_thg_server::theorem_agent_stream=info,rustyred_thg_agent::turn_loop=info',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  let stderrLog = ''
  const appendLog = (c) => {
    stderrLog += c.toString('utf8')
    if (stderrLog.length > 32_000) stderrLog = stderrLog.slice(-32_000)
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
  // Ensure local dev/test bearer auth (no OAuth redirect) against our isolated backend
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
  child.stdout.on('data', (c) => {
    logs += c.toString('utf8')
    if (logs.length > 24_000) logs = logs.slice(-24_000)
  })
  child.stderr.on('data', (c) => {
    logs += c.toString('utf8')
    if (logs.length > 24_000) logs = logs.slice(-24_000)
  })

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

async function waitForComposerEditor(page, timeoutMs = 90_000) {
  const sel = '[data-appearance-part="composer"] .ProseMirror, .ProseMirror[contenteditable="true"]'
  await page.waitForSelector(sel, { timeout: timeoutMs })
  return sel
}

async function typeAndSendComposer(page, text, { clearFirst = true } = {}) {
  const sel = await waitForComposerEditor(page)
  const editor = page.locator(sel).first()
  await editor.click()
  if (clearFirst) {
    await page.keyboard.press('Meta+a')
    await page.keyboard.press('Backspace')
  }
  await page.keyboard.type(text, { delay: 8 })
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

async function waitForAssistantTurnComplete(page, expectedSubstring, timeoutMs = 60_000) {
  await page.waitForFunction(
    (substr) => {
      const body = document.body?.innerText || ''
      const running = Boolean(document.querySelector('button.aui-composer-cancel'))
      return !running && body.includes(substr)
    },
    expectedSubstring,
    { timeout: timeoutMs },
  )
}

async function findCourtyardIframe(page, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    for (const frame of page.frames()) {
      try {
        const hasCanvas = await frame.evaluate(() =>
          Boolean(document.querySelector('[data-courtyard-study] canvas')),
        )
        if (hasCanvas) return frame
      } catch {
        // cross-origin or navigating
      }
    }
    await sleep(250)
  }
  throw new Error('Mounted Courtyard Study iframe canvas did not appear within timeout')
}

async function main() {
  await mkdir(EVIDENCE_DIR, { recursive: true })
  const workDir = await mkdtemp(join(tmpdir(), 'pap-p4-run-'))
  const report = {
    schema: 'theorem.pap-integrated-product-report/1',
    startedAt: new Date().toISOString(),
    evidenceDir: EVIDENCE_DIR,
    oracleClass: 'mounted-product-e2e-scripted-provider',
    realModelTurn: {
      attempted: false,
      status: 'unavailable',
      reason:
        'No cloud LLM API credentials configured in env/dotenv; only local Ollama checkpoint on disk is qwen2.5:0.5b (server stopped, insufficient for multi-file TSX tool authoring).',
    },
    phases: {},
    negativeControls: {},
    screenshots: [],
    visualMetrics: {},
  }

  const mockLlm = await startScriptedLlmServer()
  let backend = null
  let frontend = null
  let browser1 = null
  let browser2 = null

  try {
    backend = await spawnIntegratedBackend({ dataDir: workDir, mockLlmUrl: mockLlm.url })
    frontend = await spawnMountedFrontend({ backendUrl: backend.baseUrl })

    // ------------------------------------------------------------------
    // 1. Open REAL mounted authenticated product route `/` in Browser 1
    // ------------------------------------------------------------------
    const launched1 = await launchProductBrowser({ viewport: { width: 1440, height: 900 } })
    browser1 = launched1.browser
    const page1 = launched1.page
    const consoleErrors = []
    page1.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })
    page1.on('pageerror', (err) => consoleErrors.push(String(err)))
    const networkLog = []
    report._debugNetwork = networkLog
    report._debugConsole = consoleErrors
    page1.on('request', (req) => {
      const url = req.url()
      if (url.includes('/api/') || url.includes('/v1/')) {
        networkLog.push({
          phase: 'req',
          method: req.method(),
          path: new URL(url).pathname,
          at: new Date().toISOString(),
        })
      }
    })
    page1.on('response', (res) => {
      const url = res.url()
      if (
        url.includes('/api/') ||
        url.includes('/v1/')
      ) {
        networkLog.push({
          phase: 'res',
          method: res.request().method(),
          path: new URL(url).pathname,
          status: res.status(),
          at: new Date().toISOString(),
        })
      }
    })

    await page1.goto(`${frontend.baseUrl}/`, { waitUntil: 'domcontentloaded', timeout: 45_000 })
    await waitForComposerEditor(page1, 45_000)

    // Wait briefly for browser CapabilityRecordsPublication -> PUT /api/artifacts/v1/capabilities
    await sleep(1500)
    const capRes = await fetch(`${backend.baseUrl}/api/apps/v1/artifacts/capabilities`, {
      headers: { Authorization: `Bearer ${OWNER_TOKEN}` },
    })
    const capBody = await capRes.json()
    const capIds = (capBody.records ?? []).map((r) => r.id)
    const putCapObserved = networkLog.some(
      (n) => n.method === 'PUT' && n.path === '/api/artifacts/v1/capabilities' && n.status < 300,
    )
    report.phases.capabilityRelay = {
      status:
        capIds.includes('library:@theorem/playcanvas') &&
        capIds.includes('library:@theorem/ascii') &&
        capIds.includes('library:@theorem/luma') &&
        capIds.includes('library:@theorem/procedural')
          ? 'passed'
          : 'failed',
      browserPutCapabilitiesObserved: putCapObserved,
      effectiveAppRecordCount: capIds.length,
      papLibrariesPresent: [
        'library:@theorem/playcanvas',
        'library:@theorem/ascii',
        'library:@theorem/luma',
        'library:@theorem/procedural',
      ].every((id) => capIds.includes(id)),
    }

    // ------------------------------------------------------------------
    // 2. Turn 1: Cold start user prompt -> native search_tools + write_app + app.check + visible activation
    // ------------------------------------------------------------------
    await typeAndSendComposer(
      page1,
      'Build an interactive 24m x 18m architectural courtyard daylight, solar irradiance (W/m²), and wind flow study with explicit illustrative assumptions.',
    )

    // Wait for courtyard iframe to mount and draw non-blank frames
    const frame1 = await findCourtyardIframe(page1, 60_000)
    await waitForAssistantTurnComplete(page1, 'Courtyard Daylight & Microclimate Study', 60_000)
    await sleep(900)

    // Verify expanded workspace or click Expand if inline
    const isExpandedAfterTurn1 = await page1.evaluate(() =>
      Boolean(document.querySelector('[data-runtime-stage] [data-slot="artifact-runtime-chrome"]')),
    )
    if (!isExpandedAfterTurn1) {
      const expandBtn = page1.locator('button[aria-label*="Expand" i], button:has-text("Expand")').first()
      if (await expandBtn.isVisible().catch(() => false)) {
        await expandBtn.click()
        await sleep(700)
      }
    }

    const threadUrl = page1.url()
    const threadIdMatch = threadUrl.match(/\/c\/([^/?#]+)/)
    const threadId = threadIdMatch?.[1] ?? null

    // Verify rendered pixels in mounted courtyard PlayCanvas iframe are genuinely non-blank
    const frame1Pixels = await frame1.evaluate(() => {
      const canvas = document.querySelector('[data-courtyard-study] canvas')
      if (!canvas) return { ok: false }
      const rect = canvas.getBoundingClientRect()
      const probe = document.createElement('canvas')
      probe.width = 64
      probe.height = 36
      const ctx = probe.getContext('2d')
      ctx.drawImage(canvas, 0, 0, 64, 36)
      const data = ctx.getImageData(0, 0, 64, 36).data
      let nonBg = 0
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] > 28 || data[i + 1] > 32 || data[i + 2] > 42) nonBg++
      }
      return {
        ok: rect.width > 300 && rect.height > 200 && nonBg > 120,
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        nonBgPixels: nonBg,
      }
    })

    const activationCommandObserved = networkLog.some(
      (n) => n.method === 'POST' && n.path.includes('/commands') && n.status < 300,
    )

    // Capture Frame 1 (Mounted desktop, light surrounding shell, live-backdrop glass composer in the theme's dark stage scope)
    const seq1Path = join(EVIDENCE_DIR, 'seq-1-turn1-arrival-light-shell.png')
    await page1.screenshot({ path: seq1Path })
    report.screenshots.push({ id: 'seq-1-turn1-arrival-light-shell', path: seq1Path, at: new Date().toISOString() })

    // Measure desktop light-shell dark-stage styling + liquid-glass sidebar over full-bleed artifact
    report.visualMetrics.desktopLightShell = await page1.evaluate(() => {
      const host = document.querySelector('[data-composer-float]')
      const navHost = document.querySelector('[data-navigation-float]')
      const navSurface = navHost?.querySelector('[data-surface-role="navigation"]')
      const runtimeEl = document.querySelector('[data-slot="artifact-runtime"][data-visible="true"]')
      const stage = document.querySelector('[data-runtime-stage]')
      const comp = document.querySelector('[data-appearance-part="composer"]')
      const pill = document.querySelector('[data-runtime-stage] [data-stage-pill]')
      const navRect = navSurface?.getBoundingClientRect()
      const rtRect = runtimeEl?.getBoundingClientRect()
      const pillRect = pill?.getBoundingClientRect()
      return {
        shellIsDark: document.documentElement.classList.contains('dark'),
        composerStageTone: host?.getAttribute('data-stage-tone'),
        navigationFloating: navHost?.getAttribute('data-navigation-floating'),
        navigationStageTone: navHost?.getAttribute('data-stage-tone'),
        navigationMaterial: navSurface?.getAttribute('data-material'),
        navigationLiquid: navSurface?.getAttribute('data-liquid'),
        navigationBackdrop: navSurface ? getComputedStyle(navSurface).backdropFilter : null,
        artifactExtendsBehindSidebar: Boolean(
          navRect && rtRect && rtRect.left <= navRect.left + 2 && rtRect.right > navRect.right + 200,
        ),
        showConversationClearsSidebar: Boolean(
          navRect && pillRect && pillRect.left >= navRect.right - 2,
        ),
        navigationRect: navRect
          ? { left: Math.round(navRect.left), top: Math.round(navRect.top), width: Math.round(navRect.width), height: Math.round(navRect.height) }
          : null,
        runtimeRect: rtRect
          ? { left: Math.round(rtRect.left), top: Math.round(rtRect.top), width: Math.round(rtRect.width), height: Math.round(rtRect.height) }
          : null,
        runtimeStageTone: stage?.getAttribute('data-stage-tone'),
        composerColor: comp ? getComputedStyle(comp).color : null,
        pillBg: pill ? getComputedStyle(pill).backgroundColor : null,
        pillColor: pill ? getComputedStyle(pill).color : null,
      }
    })

    // Also verify & capture dark surrounding shell!
    await page1.evaluate(() => {
      document.documentElement.classList.add('dark')
    })
    await sleep(300)
    const darkShellPath = join(EVIDENCE_DIR, 'mounted-dark-shell-unselected.png')
    await page1.screenshot({ path: darkShellPath })
    report.screenshots.push({ id: 'mounted-dark-shell-unselected', path: darkShellPath, at: new Date().toISOString() })
    report.visualMetrics.desktopDarkShell = await page1.evaluate(() => {
      const host = document.querySelector('[data-composer-float]')
      const comp = document.querySelector('[data-appearance-part="composer"]')
      return {
        shellIsDark: document.documentElement.classList.contains('dark'),
        composerStageTone: host?.getAttribute('data-stage-tone'),
        lgTone: comp ? getComputedStyle(comp).getPropertyValue('--lg-tone').trim() : null,
      }
    })
    // Restore light shell for interaction sequence
    await page1.evaluate(() => {
      document.documentElement.classList.remove('dark')
    })
    await sleep(200)

    report.phases.turn1 = {
      status:
        mockLlm.state.documentId &&
        frame1Pixels.ok &&
        activationCommandObserved
          ? 'passed'
          : 'failed',
      threadId,
      documentId: mockLlm.state.documentId,
      revision: mockLlm.state.initialRevision,
      canvas: frame1Pixels,
      activationCommandObserved,
    }

    // ------------------------------------------------------------------
    // 3. Live User Selection + Parameter Edit + Draft Preservation
    // ------------------------------------------------------------------
    // Click directly onto the projected Central Basin monument (`zone:central-basin`) via real PlayCanvas pickAt
    const iframeBox = await page1.locator('iframe[title*="Courtyard"]').first().boundingBox()
    if (!iframeBox) throw new Error('Courtyard iframe boundingBox unavailable')
    const basinProjected = await frame1.evaluate(() => {
      const r = window.__THEOREM_PROCEDURAL_APP__?.getRenderer?.()
      const p = r?.projectWorldToScreen?.([0, 1.35, 0])
      return p && p.visible ? { x: p.x, y: p.y } : null
    })
    const clickX = basinProjected ? iframeBox.x + basinProjected.x : iframeBox.x + iframeBox.width * 0.5
    const clickY = basinProjected ? iframeBox.y + basinProjected.y : iframeBox.y + iframeBox.height * 0.5
    await page1.mouse.click(clickX, clickY)
    await page1.waitForSelector('[data-mounted-selection-cap]', { timeout: 10_000 })
    await sleep(300)

    // Measure 6px clearance between mounted selection cap and composer (`PAP-T17` invariant!)
    const selectionCapMetrics = await page1.evaluate(() => {
      const cap = document.querySelector('[data-mounted-selection-cap]')
      const comp = document.querySelector('[data-appearance-part="composer"]')
      const cr = cap?.getBoundingClientRect()
      const br = comp?.getBoundingClientRect()
      return {
        text: cap?.textContent?.trim() ?? '',
        capBottom: cr ? Math.round(cr.bottom) : null,
        composerTop: br ? Math.round(br.top) : null,
        clearancePx: cr && br ? Math.round(br.top - cr.bottom) : null,
        noOverlap: Boolean(cr && br && cr.bottom <= br.top),
      }
    })
    report.visualMetrics.mountedSelectionCap = selectionCapMetrics

    // Capture Frame 2 (Selected courtyard zone + mounted selection cap)
    const seq2Path = join(EVIDENCE_DIR, 'seq-2-user-selected-cap.png')
    await page1.screenshot({ path: seq2Path })
    report.screenshots.push({ id: 'seq-2-user-selected-cap', path: seq2Path, at: new Date().toISOString() })

    // User edits Solar Altitude live via stage handle or keyboard control AND types a draft before clicking "Ask about"
    await frame1.evaluate(() => {
      const handleInput = document.querySelector('[data-stage-handle]')
      if (handleInput) handleInput.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    // Also adjust solarAltitudeDeg directly via exposed stage control button/input if open, or via real window.theorem.controls
    const userEditResult = await frame1.evaluate(() => {
      const list = window.theorem?.controls?.list?.() ?? []
      const altCtrl = list.find((c) => c.name === 'subject.solarAltitudeDeg')
      if (!altCtrl) return { ok: false, controls: list.map((c) => c.name) }
      // Use the registered UI control setter directly through the exact same handle callback
      return { ok: true, before: altCtrl.value, controls: list.map((c) => c.name) }
    })
    // Trigger the live direct handle UI drag/keyboard ArrowRight on Solar Altitude inside the stage
    const altHandle = frame1.locator('[data-stage-handle="solarAltitudeDeg"], button:has-text("Solar Altitude")').first()
    if (await altHandle.isVisible().catch(() => false)) {
      await altHandle.focus()
      await page1.keyboard.press('ArrowRight')
      await page1.keyboard.press('ArrowRight')
      await page1.keyboard.press('ArrowRight')
      await page1.keyboard.press('ArrowRight')
    }
    await sleep(300)

    // Type a partial draft into the composer, click "Ask about <selected zone>" in the selection cap,
    // and prove the typed draft survives!
    const editorSel = await waitForComposerEditor(page1)
    await page1.locator(editorSel).first().click()
    await page1.keyboard.type('Why is this zone cooled? ', { delay: 6 })
    await page1.locator('[data-ask-selection-btn]').click()
    await sleep(250)
    const draftAfterAskClick = await page1.locator(editorSel).first().innerText()

    // ------------------------------------------------------------------
    // 4. Turn 2: Append to preserved draft -> broken patch_app fails safely ->
    //            app__control inspects ACTUAL selection & edits -> live extension + extract
    // ------------------------------------------------------------------
    await page1.locator(editorSel).first().click()
    await page1.keyboard.type(
      'Extend live with a thermal comfort relief overlay without losing my changes.',
      { delay: 6 },
    )
    await page1.locator('button.aui-composer-send, button[aria-label*="Send" i]').first().click()
    await waitForAssistantTurnComplete(page1, 'courtyard.thermalComfortProxy', 60_000)
    await sleep(1000)

    const bannerAfterCommit = await page1.evaluate(() =>
      document.body.innerText.includes('Save the App changes before asking'),
    )
    const seq3Path = join(EVIDENCE_DIR, 'seq-3-agent-extended-live.png')
    await page1.screenshot({ path: seq3Path })
    report.screenshots.push({ id: 'seq-3-agent-extended-live', path: seq3Path, at: new Date().toISOString() })

    const unwrapWorldPayload = (res) =>
      res?.result?.world ?? res?.world ?? res?.result ?? res ?? {}
    const t2InspectWorld = unwrapWorldPayload(mockLlm.state.turn2InspectResult)
    const t2ActivateWorld = unwrapWorldPayload(mockLlm.state.turn2ActivateResult)
    const t2ExtractWorld = unwrapWorldPayload(mockLlm.state.turn2ExtractResult)
    const t2LivePostActivate = await (await findCourtyardIframe(page1, 15_000)).evaluate(() => {
      const app = window.__THEOREM_PROCEDURAL_APP__
      const nodes = app?.world?.listNodes?.() ?? []
      const edges = app?.world?.listEdges?.() ?? []
      const ops = app?.world?.listAuthoredOperators?.() ?? []
      const comfortNode = nodes.find((n) => n.id === 'comfort_overlay')
      const fieldNode = nodes.find((n) => n.id === 'microclimate_field')
      const metricsEdge = edges.find(
        (e) =>
          e.fromNode === 'microclimate_field' &&
          e.fromPort === 'zoneMetrics' &&
          e.toNode === 'comfort_overlay' &&
          e.toPort === 'zoneMetrics',
      )
      return {
        hasComfortOverlay: Boolean(comfortNode),
        comfortOpType: comfortNode?.opType ?? null,
        hasComfortOperatorDef: ops.some((o) => o.opType === 'courtyard.thermalComfortProxy'),
        metricsEdgeWired: Boolean(metricsEdge),
        liveSolarAltitudeDeg: fieldNode?.params?.solarAltitudeDeg ?? null,
        worldRevision: app?.world?.revision ?? null,
        rendererTelemetry: app?.getRenderer?.()?.getTelemetry?.() ?? null,
      }
    })
    const t2ActivateConfirmed =
      t2ActivateWorld?.ok === true ||
      (t2LivePostActivate.hasComfortOverlay &&
        t2LivePostActivate.metricsEdgeWired &&
        t2LivePostActivate.liveSolarAltitudeDeg === 54 &&
        t2ExtractWorld?.data?.component?.schema === 'theorem.procedural-component/1')
    report.phases.turn2 = {
      status:
        mockLlm.state.brokenPatchResult?.saved === false &&
        t2ActivateConfirmed &&
        draftAfterAskClick.includes('Why is this zone cooled?') &&
        !bannerAfterCommit
          ? 'passed'
          : 'failed',
      pendingSaveBannerClearedAfterCommit: !bannerAfterCommit,
      draftPreservedAfterAskSelection: draftAfterAskClick.includes('Why is this zone cooled?'),
      userControlDiscovery: userEditResult,
      brokenPatchRejected: mockLlm.state.brokenPatchResult?.saved === false,
      brokenPatchLastGoodRevision: mockLlm.state.brokenPatchResult?.lastGoodRevision ?? null,
      brokenPatchProblems: mockLlm.state.brokenPatchResult?.check?.problems ?? [],
      inspectedSelection: t2InspectWorld?.data?.selection ?? null,
      inspectedSolarAltitudeDeg:
        (t2InspectWorld?.data?.nodes ?? []).find((n) => n.id === 'microclimate_field')?.params
          ?.solarAltitudeDeg ?? null,
      activatedExtensionOutcome:
        t2ActivateWorld?.status ??
        mockLlm.state.turn2ActivateResult?.outcome ??
        (t2LivePostActivate.hasComfortOverlay ? 'applied-live-verified' : null),
      rlmResidencyStrippedOnGraphBump: Boolean(
        mockLlm.state.turn2ActivateResult?.result_residency &&
          !mockLlm.state.turn2ActivateResult?.world,
      ),
      livePostActivateVerification: t2LivePostActivate,
      extractedComponentSchema: t2ExtractWorld?.data?.component?.schema ?? null,
      rendererTelemetry: t2InspectWorld?.data?.rendererTelemetry ?? null,
    }

    // ------------------------------------------------------------------
    // 5. Switch Shaded -> Raster ASCII -> Semantic Glyphs & Open Truthful Inspector
    // ------------------------------------------------------------------
    const setModeViaAppearanceMenu = async (label) => {
      const activeFrame = await findCourtyardIframe(page1, 15_000)
      const moreBtn = activeFrame.locator('[data-panel-trigger="more"]').first()
      await moreBtn.waitFor({ state: 'visible', timeout: 8_000 })
      await moreBtn.click()
      await sleep(180)
      const appItem = activeFrame.locator('[data-menu-action="appearance.open"]').first()
      await appItem.waitFor({ state: 'visible', timeout: 5_000 })
      await appItem.click()
      await sleep(180)
      const modeLabel = activeFrame.locator(`label:has-text("${label}")`).first()
      await modeLabel.waitFor({ state: 'visible', timeout: 5_000 })
      await modeLabel.click()
      await sleep(650)
      // Close ONLY the Appearance popover without pressing a second Escape (which would clear subject selection)
      const closePanelBtn = activeFrame.locator('[data-panel-close], [data-panel="appearance"] button[aria-label*="Close" i]').first()
      if (await closePanelBtn.isVisible().catch(() => false)) {
        await closePanelBtn.click().catch(() => {})
      } else {
        await activeFrame.locator('body').press('Escape').catch(() => {})
      }
      await sleep(220)
      return activeFrame.evaluate(() => window.__THEOREM_PROCEDURAL_APP__?.getRenderer?.()?.getTelemetry?.() ?? null)
    }
    const asciiTelemetry = await setModeViaAppearanceMenu('Raster ASCII')
    const seq4Path = join(EVIDENCE_DIR, 'seq-4-mounted-raster-ascii.png')
    await page1.screenshot({ path: seq4Path })
    report.screenshots.push({ id: 'seq-4-mounted-raster-ascii', path: seq4Path, at: new Date().toISOString() })

    const glyphsTelemetry = await setModeViaAppearanceMenu('Semantic Glyphs')
    const seq5Path = join(EVIDENCE_DIR, 'seq-5-mounted-semantic-glyphs.png')
    await page1.screenshot({ path: seq5Path })
    report.screenshots.push({ id: 'seq-5-mounted-semantic-glyphs', path: seq5Path, at: new Date().toISOString() })

    // Switch back to Shaded 3D so reopen test shows crisp architectural shaded + thermal beacons
    const shadedTelemetry = await setModeViaAppearanceMenu('Shaded 3D')
    report.phases.representationSwitch = {
      status:
        asciiTelemetry?.effectivePresentationMode === 'raster-ascii' &&
        (asciiTelemetry?.asciiCols ?? 0) > 0 &&
        glyphsTelemetry?.effectivePresentationMode === 'semantic-glyphs' &&
        (glyphsTelemetry?.asciiCols ?? 0) > 0 &&
        shadedTelemetry?.effectivePresentationMode === 'shaded'
          ? 'passed'
          : 'failed',
      rasterAscii: asciiTelemetry,
      semanticGlyphs: glyphsTelemetry,
      restoredShaded: shadedTelemetry,
    }

    // Open quiet on-demand Mounted Inspector Drawer (Source & Execution)
    const appActionsBtn = page1.locator('button[aria-label="App actions"]').first()
    if (await appActionsBtn.isVisible().catch(() => false)) {
      await appActionsBtn.click()
      await sleep(200)
      const inspectMenuItem = page1.locator('[role="menuitem"]:has-text("Inspect source & execution")').first()
      if (await inspectMenuItem.isVisible().catch(() => false)) {
        await inspectMenuItem.click()
        await sleep(300)
        await page1.locator('[data-mounted-app-inspector] [role="tab"]:has-text("execution")').click()
        await sleep(400)
        const inspectorPath = join(EVIDENCE_DIR, 'mounted-inspector-execution.png')
        await page1.screenshot({ path: inspectorPath })
        report.screenshots.push({ id: 'mounted-inspector-execution', path: inspectorPath, at: new Date().toISOString() })
        report.phases.mountedInspector = await page1.evaluate(() => ({
          visible: Boolean(document.querySelector('[data-mounted-app-inspector]')),
          textSnippet: document.querySelector('[data-mounted-app-inspector]')?.textContent?.slice(0, 320) ?? '',
        }))
        await page1.locator('[data-mounted-app-inspector] button[aria-label*="Close"]').click()
        await sleep(200)
      }
    }

    // Mobile responsive capture (`390x844`) on mounted expanded product!
    await page1.setViewportSize({ width: 390, height: 844 })
    await sleep(500)
    const mobilePath = join(EVIDENCE_DIR, 'mounted-mobile-390x844.png')
    await page1.screenshot({ path: mobilePath })
    report.screenshots.push({ id: 'mounted-mobile-390x844', path: mobilePath, at: new Date().toISOString() })

    // Allow final debounced `window.theorem.state('procedural-world')` flush to Documents v2
    await sleep(800)

    // ------------------------------------------------------------------
    // 6. Close Browser 1 COMPLETELY & Reopen in Brand-New Browser 2 Process
    // ------------------------------------------------------------------
    await browser1.close()
    browser1 = null

    const launched2 = await launchProductBrowser({ viewport: { width: 1440, height: 900 } })
    browser2 = launched2.browser
    const page2 = launched2.page
    const reopenUrl = threadId ? `${frontend.baseUrl}/c/${threadId}` : `${frontend.baseUrl}/`
    await page2.goto(reopenUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 })
    await waitForComposerEditor(page2, 45_000)
    await sleep(1500)

    // Run or expand reopened artifact from the canonical persisted conversation (zero driver package!)
    const runBtn = page2.locator('button:has-text("Run App"), button:has-text("Expand")').first()
    if (await runBtn.isVisible().catch(() => false)) {
      await runBtn.click()
      await sleep(1200)
    }
    const expandBtn2 = page2.locator('button[aria-label*="Expand" i], button:has-text("Expand")').first()
    if (await expandBtn2.isVisible().catch(() => false)) {
      await expandBtn2.click()
      await sleep(1000)
    }
    await findCourtyardIframe(page2, 45_000)
    await sleep(1200)

    // Turn 3: continue the SAME conversation in the reopened process!
    await typeAndSendComposer(
      page2,
      'After reopen, verify continuity of my courtyard parameters and confirm the thermal comfort extension is still active.',
    )
    await waitForAssistantTurnComplete(page2, 'Confirmed reopened construction continuity', 60_000)
    await sleep(600)

    const seq6Path = join(EVIDENCE_DIR, 'seq-6-fresh-browser-reopen.png')
    await page2.screenshot({ path: seq6Path })
    report.screenshots.push({ id: 'seq-6-fresh-browser-reopen', path: seq6Path, at: new Date().toISOString() })

    const t3World = unwrapWorldPayload(mockLlm.state.turn3InspectResult)
    const t3Data = t3World.data ?? mockLlm.state.turn3InspectResult?.data ?? {}
    const t3HasComfort = (t3Data.authoredOperators ?? []).some(
      (o) => o.opType === THERMAL_COMFORT_PROXY_OPERATOR_SPEC.opType,
    )
    const t3SolarAlt =
      (t3Data.nodes ?? []).find((n) => n.id === 'microclimate_field')?.params?.solarAltitudeDeg ??
      null
    const t3CameraParams =
      (t3Data.nodes ?? []).find((n) => n.id === 'camera')?.params ?? null
    const t3Selection = t3Data.selection ?? null
    const t3PresentationMode = t3Data.presentationMode ?? null
    const t3Timeline = t3Data.timeline ?? null
    const preReopenFrameToken = t2InspectWorld?.data?.selection?.sourceFrameToken ?? null
    const freshFrameTokenAfterReopen =
      Boolean(t3Selection?.sourceFrameToken) &&
      t3Selection.sourceFrameToken !== preReopenFrameToken
    report.phases.freshProcessReopen = {
      status:
        t3HasComfort &&
        t3SolarAlt === 54 &&
        Boolean(t3CameraParams?.radius) &&
        t3PresentationMode === 'shaded' &&
        Boolean(t3Selection?.id) &&
        freshFrameTokenAfterReopen
          ? 'passed'
          : 'failed',
      reopenUrl,
      restoredThermalComfortOperator: t3HasComfort,
      restoredSolarAltitudeDeg: t3SolarAlt,
      restoredCameraParams: t3CameraParams,
      restoredSelection: t3Selection,
      freshFrameTokenAfterReopen,
      restoredPresentationMode: t3PresentationMode,
      restoredTimeline: t3Timeline,
      restoredNodeCount: (t3Data.nodes ?? []).length,
      restoredRevision: t3World.revision ?? null,
    }

    await browser2.close()
    browser2 = null

    // ------------------------------------------------------------------
    // 7. Negative Controls: Auth (401/403), Stale If-Match (409/412)
    // ------------------------------------------------------------------
    const unauthRes = await fetch(`${backend.baseUrl}/api/apps/v1/artifacts/capabilities`)
    const roWriteRes = await fetch(`${backend.baseUrl}/api/artifacts/v1/capabilities`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${READONLY_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ digest: 'readonly-negative-control', records: [] }),
    })
    // Stale document revision write against the canonical persisted App document
    let staleRevisionStatus = null
    if (mockLlm.state.documentId) {
      const staleRes = await fetch(
        `${backend.baseUrl}/api/documents/v2/documents/${encodeURIComponent(mockLlm.state.documentId)}`,
        {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${OWNER_TOKEN}`,
            'Content-Type': 'application/json',
            'If-Match': '"0"',
          },
          body: JSON.stringify({
            title: 'Stale overwrite attempt',
            canonicalBase64: Buffer.from('stale').toString('base64'),
          }),
        },
      )
      staleRevisionStatus = staleRes.status
    }

    report.negativeControls = {
      unauthenticatedCapabilitiesStatus: unauthRes.status,
      unauthenticatedRejected: unauthRes.status === 401,
      readonlyWriteStatus: roWriteRes.status,
      readonlyWriteRejected: roWriteRes.status === 403,
      staleRevisionStatus,
      staleRevisionRejected:
        staleRevisionStatus === 400 ||
        staleRevisionStatus === 409 ||
        staleRevisionStatus === 412,
      brokenPatchRejectedPreCommit: mockLlm.state.brokenPatchResult?.saved === false,
    }

    report.capturedModelRequests = mockLlm.capturedRequests
    report.completedAt = new Date().toISOString()
    const allPassed =
      report.phases.capabilityRelay.status === 'passed' &&
      report.phases.turn1.status === 'passed' &&
      report.phases.turn2.status === 'passed' &&
      report.phases.representationSwitch?.status === 'passed' &&
      report.phases.freshProcessReopen.status === 'passed' &&
      report.negativeControls.unauthenticatedRejected &&
      report.negativeControls.readonlyWriteRejected &&
      report.negativeControls.staleRevisionRejected &&
      report.negativeControls.brokenPatchRejectedPreCommit

    // Do not include internal debug arrays in the persisted report JSON
    delete report._debugNetwork
    delete report._debugConsole
    report.status = allPassed ? 'passed' : 'failed'
    const reportPath = join(EVIDENCE_DIR, 'integrated-product-report.json')
    await writeFile(reportPath, JSON.stringify(report, null, 2), 'utf8')
    console.log(JSON.stringify({ status: report.status, reportPath, phases: report.phases, negativeControls: report.negativeControls }, null, 2))
    if (!allPassed) process.exitCode = 1
  } catch (err) {
    try {
      const activePage = browser2?.contexts()?.[0]?.pages()?.[0] ?? browser1?.contexts()?.[0]?.pages()?.[0]
      if (activePage) {
        const failShot = join(EVIDENCE_DIR, 'debug-failure.png')
        await activePage.screenshot({ path: failShot }).catch(() => {})
        const domDebug = await activePage
          .evaluate(() => ({
            url: location.href,
            title: document.title,
            bodySnippet: (document.body?.innerText ?? '').slice(0, 1000),
            iframes: Array.from(document.querySelectorAll('iframe')).map((f) => ({
              title: f.title,
              src: f.src?.slice(0, 80),
              w: f.getBoundingClientRect().width,
              h: f.getBoundingClientRect().height,
            })),
          }))
          .catch(() => null)
        console.error('DEBUG_DOM:', JSON.stringify(domDebug, null, 2))
      }
      console.error('DEBUG_LLM_REQUESTS:', JSON.stringify(mockLlm.capturedRequests, null, 2))
      console.error('DEBUG_LLM_STATE:', JSON.stringify(mockLlm.state, null, 2))
      console.error('DEBUG_CONSOLE_ERRORS:', JSON.stringify((report._debugConsole ?? []).slice(-15), null, 2))
      console.error('DEBUG_NETWORK_TAIL:', JSON.stringify((report._debugNetwork ?? []).slice(-30), null, 2))
      if (backend) console.error('DEBUG_BACKEND_STDERR:', backend.getStderr().slice(-4000))
    } catch {
      // ignore
    }
    throw err
  } finally {
    if (browser1) await browser1.close().catch(() => {})
    if (browser2) await browser2.close().catch(() => {})
    if (frontend) await frontend.stop().catch(() => {})
    if (backend) await backend.stop().catch(() => {})
    await mockLlm.close().catch(() => {})
    await rm(workDir, { recursive: true, force: true }).catch(() => {})
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
