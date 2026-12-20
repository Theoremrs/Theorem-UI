#!/usr/bin/env bun
// RustyWeb 3.0 · RW02 Gate B05 Local Browser Load & Measurement Protocol
//
// Executes >= 30 paired headless Firefox cold and warm loads (Playwright's own build where it starts,
// the installed Firefox otherwise; the report names the one that ran) against a real built Theorem-UI Nitro production server
// (`.output/server/index.mjs`) behind a controlled local reference-broadband edge proxy
// (`40 ms` RTT = 20 ms upstream + 20 ms downstream propagation, `20 Mbps` shared
// downstream bandwidth, `5 Mbps` shared upstream bandwidth, standard `gzip` edge
// transfer encoding, and immutable `/assets/*` caching for warm-cache validation).
//
// Conditions measured (paired cold + warm per trial):
//   1. `workspace_disabled`: `/` with optional workspace wiring disabled (`unconfigured`, `exempt: true`).
//   2. `chat_only_unavailable_env`: `/` (chat-only) while optional workspace host is configured & returning HTTP 503.
//   3. `workspace_requested_unavailable_env`: `/` with docked IDE workbench explicitly requested (`workbench: "side"`)
//      while optional workspace host returns HTTP 503, plus a full 35-second retry-window verification proving
//      bounded retries (`1` initial open + `3` shared automatic retries = `4` opens max, `0` `/live` SSE streams,
//      `0` terminal WebSockets), after which returning to the tab asks for nothing more. Returning to a
//      chat-only tab is checked the same way, with the activity view closed and open. Five paired loads run
//      against a host that never answers, and their median decides.
//
// Everything above goes through the local proxy that stands in for the edge. The direct routes are measured
// beside it and reported apart (`directRoutes`): condition 2 again from the app's own server, and each API
// call that chat makes, timed through the proxy, through the app's own server and at the fixture backend.
// The deployed edge is not measured here.
//
// Any missed limit, the minimum of 30 pairs included, is named and makes the script exit with 1. A load that
// never gets to a chat is one of them, and what was measured by then is saved.
//
// Records earliest usable composer (`p50`, `p95`, worst case), first successful message send
// separately from first model token, HTTP status counts by route, wire & decoded asset bytes,
// main-thread stalls (>50 ms), local UI server RSS memory, and explicit honest status for
// live Cloudflare Worker edge peak-memory telemetry (`ACCEPTANCE.md`: "Missing edge telemetry leaves the memory gate open.").

import { execFileSync, spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import * as http2 from 'node:http2'
import type { AddressInfo } from 'node:net'
import { arch, cpus, loadavg, platform, release, tmpdir, totalmem } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { firefox } from 'playwright-core'
import type { Browser, BrowserContext, Page } from 'playwright-core'
import { libraryRecord } from '../src/components/artifacts/openui/library'
import { INTERFACE_RECORDS } from '../src/lib/artifacts/capabilities/records'
import { sha256Hex } from '../src/lib/blocks/last-run'

type ConditionId =
  | 'workspace_disabled'
  | 'chat_only_unavailable_env'
  | 'workspace_requested_unavailable_env'

type CacheMode = 'cold' | 'warm'

interface RouteRequestTrace {
  method: string
  pathname: string
  routeGroup: string
  status: number
  wireRequestBytes: number
  wireResponseBytes: number
  decodedResponseBytes: number
  durationMs: number
}

interface LoadSample {
  pairIndex: number
  condition: ConditionId
  cacheMode: CacheMode
  /** When the load began and how busy the computer was, so a slow one can be matched with its cause. */
  startedAt: string
  computerLoad1m: number
  usableComposerMs: number
  firstSuccessfulSendMs: number
  firstSuccessfulSendFromNavMs: number
  firstModelTokenFromSendMs: number
  httpStatusByRoute: Record<string, Record<string, number>>
  optionalWorkspaceRequests: {
    workspaceOpens: number
    liveStreamRequests: number
    terminalInventoryRequests: number
    otherWorkspaceRequests: number
    totalOptionalHostRequests: number
    optionalHost503Count: number
  }
  transferBytes: {
    totalWireResponseBytes: number
    totalDecodedResponseBytes: number
    assetWireResponseBytes: number
    assetDecodedResponseBytes: number
    apiWireResponseBytes: number
    documentWireResponseBytes: number
    terminalWasmRequested: boolean
  }
  mainThreadStalls: {
    longTaskCount: number
    longTaskTotalMs: number
    longTaskMaxMs: number
    eventLoopStallCountOver50Ms: number
    eventLoopStallTotalMs: number
    eventLoopStallMaxMs: number
  }
  uiServerRssBytes: number
  pageErrors: string[]
}

interface MetricDistribution {
  count: number
  min: number
  p50: number
  p95: number
  max: number
  mean: number
}

const UI_ROOT = resolve(import.meta.dirname, '..')
const DEFAULT_OUTPUT_PATH =
  '/Users/travisgilbert/Code/Theorem-handoffs/rustyweb-3.0-20261216.6m1bNm/run/RW02/attempt-2/b05-measurements.json'
const FIREFOX_CACHE_DIR =
  '/Users/travisgilbert/Library/Caches/ms-playwright/firefox-1555'

const PROFILE = {
  name: 'reference-broadband-40ms-20mbps-down-5mbps-up',
  rttMs: 40,
  halfRttMs: 20,
  downstreamMbps: 20,
  upstreamMbps: 5,
  downstreamBytesPerMs: (20 * 1_000_000) / 8 / 1_000, // 2,500 B/ms
  upstreamBytesPerMs: (5 * 1_000_000) / 8 / 1_000, // 625 B/ms
  modelFirstTokenDelayMs: 120,
} as const

function parseArgs() {
  const args = process.argv.slice(2)
  const pairsIdx = args.indexOf('--pairs')
  const outIdx = args.indexOf('--output')
  const pairs =
    pairsIdx >= 0 && args[pairsIdx + 1]
      ? Math.max(1, Number.parseInt(args[pairsIdx + 1]!, 10))
      : 30
  const outputPath =
    outIdx >= 0 && args[outIdx + 1]
      ? resolve(args[outIdx + 1]!)
      : DEFAULT_OUTPUT_PATH
  return { pairs, outputPath }
}

const sleep = (ms: number) =>
  ms <= 0
    ? Promise.resolve()
    : new Promise<void>((resolvePromise) => setTimeout(resolvePromise, ms))

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

function summarize(values: readonly number[]): MetricDistribution {
  if (values.length === 0) {
    return { count: 0, min: 0, p50: 0, p95: 0, max: 0, mean: 0 }
  }
  const sorted = [...values].sort((a, b) => a - b)
  const pickQuantile = (q: number): number => {
    const idx = Math.min(
      sorted.length - 1,
      Math.max(0, Math.ceil(q * sorted.length) - 1),
    )
    return sorted[idx] ?? 0
  }
  const sum = sorted.reduce((acc, v) => acc + v, 0)
  return {
    count: sorted.length,
    min: round2(sorted[0] ?? 0),
    p50: round2(pickQuantile(0.5)),
    p95: round2(pickQuantile(0.95)),
    max: round2(sorted[sorted.length - 1] ?? 0),
    mean: round2(sum / sorted.length),
  }
}

function classifyRouteGroup(method: string, pathname: string): string {
  if (pathname === '/') return `${method} /`
  if (pathname.startsWith('/assets/')) return 'GET /assets/*'
  if (pathname.startsWith('/.semantic-q8/') || pathname.startsWith('/semantic-q8/')) {
    return 'GET /semantic-q8/*'
  }
  if (pathname === '/api/chat/v1/bootstrap') return 'GET /api/chat/v1/bootstrap'
  if (pathname === '/api/chat/v1/organization') return 'GET /api/chat/v1/organization'
  if (pathname === '/api/chat/v1/models') return 'GET /api/chat/v1/models'
  if (pathname === '/api/chat/v1/preferences') return `${method} /api/chat/v1/preferences`
  if (pathname === '/api/chat/v1/projects') return 'GET /api/chat/v1/projects'
  if (/^\/api\/chat\/v1\/projects\/[^/]+\/threads$/.test(pathname)) {
    return `${method} /api/chat/v1/projects/:projectId/threads`
  }
  if (/^\/api\/chat\/v1\/threads\/[^/]+\/messages$/.test(pathname)) {
    return `${method} /api/chat/v1/threads/:threadId/messages`
  }
  if (/^\/api\/chat\/v1\/threads\/[^/]+$/.test(pathname)) {
    return `${method} /api/chat/v1/threads/:threadId`
  }
  if (/^\/api\/chat\/v1\/runs\/[^/]+\/events$/.test(pathname)) {
    return 'GET /api/chat/v1/runs/:runId/events'
  }
  if (pathname === '/api/environment/v1/bootstrap') {
    return 'GET /api/environment/v1/bootstrap'
  }
  if (pathname === '/api/environment/v1/readiness') {
    return 'GET /api/environment/v1/readiness'
  }
  if (pathname === '/api/environment/v1/tools') {
    return 'GET /api/environment/v1/tools'
  }
  if (pathname === '/api/environment/v1/workspaces') {
    return `${method} /api/environment/v1/workspaces`
  }
  if (/^\/api\/environment\/v1\/workspaces\/[^/]+\/live$/.test(pathname)) {
    return 'GET /api/environment/v1/workspaces/:id/live'
  }
  if (/^\/api\/environment\/v1\/workspaces\/[^/]+\/terminals$/.test(pathname)) {
    return 'GET /api/environment/v1/workspaces/:id/terminals'
  }
  if (pathname.startsWith('/api/environment/v1/workspaces/')) {
    return `${method} /api/environment/v1/workspaces/:id/*`
  }
  if (pathname.startsWith('/api/artifacts/v1/')) {
    return `${method} ${pathname}`
  }
  if (pathname.startsWith('/api/')) {
    return `${method} ${pathname}`
  }
  return `${method} ${pathname}`
}

function computeBuildDigests() {
  const nitroJsonPath = join(UI_ROOT, '.output/nitro.json')
  const serverIndexPath = join(UI_ROOT, '.output/server/index.mjs')
  const publicAssetsDir = join(UI_ROOT, '.output/public/assets')
  if (!existsSync(serverIndexPath)) {
    throw new Error(
      `Missing ${serverIndexPath}; build Theorem-UI before running rw02-b05-benchmark.ts`,
    )
  }
  const nitroHash = existsSync(nitroJsonPath)
    ? createHash('sha256').update(readFileSync(nitroJsonPath)).digest('hex')
    : 'missing'
  const assetEntries = existsSync(publicAssetsDir)
    ? readdirSync(publicAssetsDir)
        .sort()
        .map((file) => {
          const st = statSync(join(publicAssetsDir, file))
          return `${file}:${st.size}`
        })
    : []
  const assetManifestSha256 = createHash('sha256')
    .update(assetEntries.join('\n'))
    .digest('hex')
  const totalPublicAssetBytes = assetEntries.reduce((acc, entry) => {
    const size = Number(entry.split(':')[1] ?? '0')
    return acc + (Number.isFinite(size) ? size : 0)
  }, 0)
  return {
    nitroConfigSha256: nitroHash,
    assetManifestSha256,
    assetFileCount: assetEntries.length,
    totalPublicAssetBytes,
  }
}

async function sampleProcessRssBytes(pid: number | undefined): Promise<number> {
  if (!pid) return 0
  try {
    const proc = Bun.spawn(['ps', '-o', 'rss=', '-p', String(pid)], {
      stdout: 'pipe',
      stderr: 'ignore',
    })
    const out = (await new Response(proc.stdout).text()).trim()
    await proc.exited
    const kb = Number.parseInt(out, 10)
    return Number.isFinite(kb) && kb > 0 ? kb * 1024 : 0
  } catch {
    return 0
  }
}

async function findFreePort(): Promise<number> {
  const probe = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: () => new Response('ok'),
  })
  const port = probe.port ?? 0
  await probe.stop(true)
  if (!port) throw new Error('Failed to allocate ephemeral loopback port')
  return port
}

interface AuthorityState {
  condition: ConditionId
  workspaceOpens: number
  liveStreamRequests: number
  terminalInventoryRequests: number
  otherWorkspaceRequests: number
  lastMessageAcceptedAtPerfMs: number | undefined
  /** The workspace host takes requests and never answers them. */
  hostHangs?: boolean
  /** The session calls the host ready, and the host still fails every request. */
  hostSaysReady?: boolean
  /** While set, every call that reaches the backend is kept here as it arrived. */
  calls?: ApiCall[]
  resetCorpus?: () => void
}

interface ApiCall {
  method: string
  path: string
  headers: [string, string][]
  body: string | undefined
}

/** Every request a page made of the optional workspace host. */
const hostRequestsIn = (state: AuthorityState) =>
  state.workspaceOpens +
  state.liveStreamRequests +
  state.terminalInventoryRequests +
  state.otherWorkspaceRequests

async function startLocalAuthorityServer(state: AuthorityState) {
  const openUiLibrary = await libraryRecord()
  const capabilityDigest = await sha256Hex(JSON.stringify(INTERFACE_RECORDS))
  const nowMs = Date.now()
  let nextThreadSeq = 1
  let nextRunSeq = 1
  const threads = new Map<
    string,
    {
      threadId: string
      projectId: string
      title: string
      revision: number
      messages: Array<{
        messageId: string
        role: 'user' | 'assistant'
        parts: Array<{ partId: string; type: 'text'; payload: { text: string } }>
      }>
    }
  >()

  state.resetCorpus = () => {
    threads.clear()
  }

  const projectRecord = {
    schema: 'theorem.chat.project.v1',
    projectId: 'proj-b05',
    tenantId: 'tenant-b05',
    title: 'RW02 Benchmark',
    instructions: '',
    status: 'regular',
    revision: 1,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  }

  const environmentSummaryForCondition = () => {
    if (state.condition === 'workspace_disabled') {
      return {
        status: 'unconfigured',
        exempt: true,
        workspaceHostConfigured: false,
        canOpenWorkspace: false,
        sharedCodeModeAvailable: true,
        authorityEpoch: 'env-epoch:b05-unconfigured',
      }
    }
    const host = {
      exempt: false,
      workspaceHostConfigured: true,
      canOpenWorkspace: true,
      sharedCodeModeAvailable: true,
      authorityEpoch: 'env-epoch:b05-unavailable',
    }
    if (state.hostSaysReady) return { ...host, status: 'ready' }
    return {
      ...host,
      status: 'temporarily_unavailable',
      reason: 'The workspace host is temporarily unavailable.',
    }
  }

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: async (request) => {
      const url = new URL(request.url)
      const { pathname } = url
      const method = request.method
      if (state.calls && pathname.startsWith('/api/')) {
        state.calls.push({
          method,
          path: `${pathname}${url.search}`,
          headers: [...request.headers],
          body: request.body ? await request.clone().text() : undefined,
        })
      }

      if (pathname === '/health') {
        return Response.json({ ok: true })
      }

      if (pathname === '/api/chat/v1/bootstrap') {
        const envSummary = environmentSummaryForCondition()
        return Response.json(
          {
            schema: 'theorem.chat.bootstrap.v1',
            tenantId: 'tenant-b05',
            principalId: 'principal:b05',
            csrfToken: 'csrf-b05-token',
            authorityEpoch: envSummary.authorityEpoch,
            environment: envSummary,
            projects: { items: [projectRecord] },
            uploadLimits: {
              maxCount: 8,
              maxFileBytes: 10 * 1024 * 1024,
              maxTotalBytes: 32 * 1024 * 1024,
            },
          },
          { headers: { 'cache-control': 'no-store' } },
        )
      }

      if (
        pathname === '/api/environment/v1/bootstrap' ||
        pathname === '/api/environment/v1/readiness'
      ) {
        const envSummary = environmentSummaryForCondition()
        return Response.json(
          {
            schema:
              pathname.endsWith('/readiness')
                ? 'theorem-environment-readiness/1'
                : 'theorem-environment/1',
            tenantId: 'tenant-b05',
            principalId: 'principal:b05',
            productPrincipalKey: 'tenant-b05:principal:b05',
            csrfToken: 'csrf-b05-token',
            canDelegate: true,
            authorityEpoch: envSummary.authorityEpoch,
            environment: envSummary,
          },
          { headers: { 'cache-control': 'no-store' } },
        )
      }

      if (pathname.startsWith('/api/environment/v1/workspaces')) {
        if (method === 'POST' && pathname === '/api/environment/v1/workspaces') {
          state.workspaceOpens += 1
        } else if (pathname.endsWith('/live')) {
          state.liveStreamRequests += 1
        } else if (pathname.endsWith('/terminals')) {
          state.terminalInventoryRequests += 1
        } else {
          state.otherWorkspaceRequests += 1
        }
        if (state.hostHangs) {
          await new Promise<void>((resolvePromise) =>
            request.signal.addEventListener('abort', () => resolvePromise(), {
              once: true,
            }),
          )
        }
        return Response.json(
          {
            type: 'about:blank',
            title: 'Workspace host unavailable',
            status: 503,
            code: 'environment_host_unavailable',
            detail: 'Optional workspace host is offline in B05 scenario.',
          },
          {
            status: 503,
            headers: {
              'content-type': 'application/problem+json',
              'cache-control': 'no-store',
            },
          },
        )
      }

      if (pathname === '/api/environment/v1/tools') {
        return Response.json({
          tools: [
            {
              name: 'web_read',
              description: 'Read an authorized link.',
              inputSchema: { type: 'object', properties: {} },
            },
          ],
        })
      }

      if (pathname === '/api/connections/v1/tools') {
        return Response.json({ groups: [] })
      }

      if (pathname === '/api/chat/v1/organization') {
        return Response.json({
          projects: [
            {
              projectId: 'proj-b05',
              title: 'RW02 Benchmark',
              isInbox: true,
              createdBy: 'librarian',
              threadCount: threads.size,
              outputCount: 0,
              brief: false,
            },
          ],
          threads: [...threads.values()].map((t) => ({
            threadId: t.threadId,
            title: t.title,
            homeProjectId: t.projectId,
            revision: t.revision,
            createdAtMs: nowMs,
            lastMessageAtMs: nowMs,
            memberships: [
              {
                projectId: t.projectId,
                by: 'librarian',
                pinned: false,
                why: 'Benchmark thread',
                atMs: nowMs,
              },
            ],
            attention: { reasons: [], running: false },
          })),
          librarian: { state: 'idle', recent: [] },
          complete: true,
          served: true,
        })
      }

      if (pathname === '/api/chat/v1/projects') {
        return Response.json({ items: [projectRecord] })
      }

      const projectThreadsMatch =
        /^\/api\/chat\/v1\/projects\/([^/]+)\/threads$/.exec(pathname)
      if (projectThreadsMatch) {
        const projectId = decodeURIComponent(projectThreadsMatch[1] ?? 'proj-b05')
        if (method === 'GET') {
          return Response.json({ items: [] })
        }
        if (method === 'POST') {
          const threadId = `thread-b05-${nextThreadSeq++}`
          const created = {
            threadId,
            projectId,
            title: 'New chat',
            revision: 1,
            messages: [],
          }
          threads.set(threadId, created)
          return Response.json(
            {
              record: {
                schema: 'theorem.chat.thread.v1',
                threadId,
                tenantId: 'tenant-b05',
                projectId,
                title: created.title,
                status: 'regular',
                selectedBranchId: 'branch-main',
                revision: 1,
                createdAtMs: Date.now(),
                updatedAtMs: Date.now(),
              },
            },
            { status: 201 },
          )
        }
      }

      if (/^\/api\/chat\/v1\/projects\/[^/]+\/context$/.test(pathname)) {
        return Response.json({ items: [], library: [] })
      }

      if (/^\/api\/chat\/v1\/projects\/[^/]+\/outputs$/.test(pathname)) {
        return Response.json({ items: [], total: 0 })
      }

      const threadMatch = /^\/api\/chat\/v1\/threads\/([^/]+)$/.exec(pathname)
      if (threadMatch) {
        const threadId = decodeURIComponent(threadMatch[1] ?? '')
        let stored = threads.get(threadId)
        if (!stored) {
          stored = {
            threadId,
            projectId: 'proj-b05',
            title: 'New chat',
            revision: 1,
            messages: [],
          }
          threads.set(threadId, stored)
        }
        if (method === 'PATCH') {
          const body = (await request.json().catch(() => ({}))) as {
            title?: string
          }
          if (typeof body.title === 'string' && body.title.trim()) {
            stored.title = body.title.trim()
          }
          stored.revision += 1
          return Response.json({
            record: {
              schema: 'theorem.chat.thread.v1',
              threadId: stored.threadId,
              tenantId: 'tenant-b05',
              projectId: stored.projectId,
              title: stored.title,
              status: 'regular',
              selectedBranchId: 'branch-main',
              revision: stored.revision,
              createdAtMs: nowMs,
              updatedAtMs: Date.now(),
            },
          })
        }
        return Response.json({
          thread: {
            schema: 'theorem.chat.thread.v1',
            threadId: stored.threadId,
            tenantId: 'tenant-b05',
            projectId: stored.projectId,
            title: stored.title,
            status: 'regular',
            selectedBranchId: 'branch-main',
            revision: stored.revision,
            createdAtMs: nowMs,
            updatedAtMs: Date.now(),
          },
          project: projectRecord,
          branches: [
            {
              schema: 'theorem.chat.branch.v1',
              branchId: 'branch-main',
              tenantId: 'tenant-b05',
              threadId: stored.threadId,
              createdAtMs: nowMs,
            },
          ],
          selectedBranch: {
            schema: 'theorem.chat.branch.v1',
            branchId: 'branch-main',
            tenantId: 'tenant-b05',
            threadId: stored.threadId,
            createdAtMs: nowMs,
          },
          messages: stored.messages,
        })
      }

      const sendMatch =
        /^\/api\/chat\/v1\/threads\/([^/]+)\/messages$/.exec(pathname)
      if (sendMatch && method === 'POST') {
        const threadId = decodeURIComponent(sendMatch[1] ?? '')
        const payload = (await request.json().catch(() => ({}))) as {
          text?: string
        }
        const text = typeof payload.text === 'string' ? payload.text : 'Ping'
        let stored = threads.get(threadId)
        if (!stored) {
          stored = {
            threadId,
            projectId: 'proj-b05',
            title: 'Benchmark thread',
            revision: 1,
            messages: [],
          }
          threads.set(threadId, stored)
        }
        const messageId = `msg-u-${stored.messages.length + 1}`
        const runId = `run-b05-${nextRunSeq++}`
        stored.revision += 1
        stored.messages.push(
          {
            messageId,
            role: 'user',
            parts: [{ partId: `${messageId}-p1`, type: 'text', payload: { text } }],
          },
          {
            messageId: `msg-a-${stored.messages.length + 1}`,
            role: 'assistant',
            parts: [
              {
                partId: `${runId}-p1`,
                type: 'text',
                payload: { text: 'Benchmark reply.' },
              },
            ],
          },
        )
        state.lastMessageAcceptedAtPerfMs = performance.now()
        return Response.json(
          {
            record: { messageId },
            run: { runId },
          },
          { status: 201 },
        )
      }

      const eventsMatch =
        /^\/api\/chat\/v1\/runs\/([^/]+)\/events$/.exec(pathname)
      if (eventsMatch && method === 'GET') {
        const runId = decodeURIComponent(eventsMatch[1] ?? 'run-b05')
        const encoder = new TextEncoder()
        const stream = new ReadableStream<Uint8Array>({
          async start(controller) {
            await sleep(PROFILE.modelFirstTokenDelayMs)
            const partEvent = {
              schema: 'theorem-chat/1',
              runId,
              seq: 1,
              kind: 'message',
              sourceEventType: 'CHAT.MESSAGE.PART',
              payload: {
                part: {
                  partId: `${runId}-part-1`,
                  type: 'text',
                  text: 'Benchmark reply.',
                },
              },
            }
            const closedEvent = {
              schema: 'theorem-chat/1',
              runId,
              seq: 2,
              kind: 'run',
              sourceEventType: 'RUN.CLOSED',
              payload: {},
            }
            controller.enqueue(
              encoder.encode(
                `event: run.event\nid: 1\ndata: ${JSON.stringify(partEvent)}\n\n`,
              ),
            )
            await sleep(10)
            controller.enqueue(
              encoder.encode(
                `event: run.event\nid: 2\ndata: ${JSON.stringify(closedEvent)}\n\n`,
              ),
            )
            controller.close()
          },
        })
        return new Response(stream, {
          headers: {
            'content-type': 'text/event-stream',
            'cache-control': 'no-cache, no-transform',
          },
        })
      }

      if (pathname === '/api/chat/v1/models') {
        return Response.json({
          defaultRef: 'fixture/scripted',
          models: [
            {
              ref: 'fixture/scripted',
              name: 'Scripted benchmark model',
              source: 'catalog',
              context_length: 128000,
              architecture: { input_modalities: ['text'] },
              supported_parameters: ['tools'],
            },
          ],
        })
      }

      if (pathname === '/api/chat/v1/preferences') {
        return Response.json({
          starredModels: [],
          defaultModel: 'fixture/scripted',
          revision: 1,
        })
      }

      if (pathname === '/api/chat/v1/skills') {
        return Response.json({ skills: [] })
      }
      if (pathname === '/api/chat/v1/skill-installations') {
        return Response.json({ installations: [] })
      }
      if (pathname === '/api/chat/v1/librarian/history') {
        return Response.json({ items: [] })
      }
      if (pathname === '/api/chat/v1/agents') {
        return Response.json({ agents: [] })
      }
      if (pathname.startsWith('/api/chat/v1/response-styles')) {
        return Response.json({
          styles: [],
          frameworks: [],
          selection: { account: null, projects: {}, conversations: {} },
          suggestions: { enabled: false, choice: null, models: [] },
          updatesAvailable: [],
        })
      }
      if (pathname === '/api/chat/v1/dictation/status') {
        return Response.json({ available: false })
      }
      if (pathname === '/api/artifacts/v1/libraries/theorem-artifacts') {
        if (method === 'PUT') {
          return Response.json(await request.json())
        }
        return Response.json(openUiLibrary)
      }
      if (pathname === '/api/artifacts/v1/capabilities') {
        if (method === 'PUT') {
          const body = (await request.json()) as {
            digest?: string
            records?: Array<{ id: string }>
          }
          return Response.json({
            digest: body.digest ?? capabilityDigest,
            ids: (body.records ?? []).map((r) => r.id),
          })
        }
        return Response.json({
          digest: capabilityDigest,
          ids: INTERFACE_RECORDS.map((r) => r.id),
        })
      }
      if (pathname === '/api/artifacts/v1/host') {
        return Response.json({ mode: 'browser', available: true })
      }
      if (pathname === '/api/documents/v2/documents') {
        return Response.json({ documents: [] })
      }
      if (pathname === '/api/documents/v2/collections') {
        return Response.json({ collections: [] })
      }

      return Response.json({ ok: true })
    },
  })

  return server
}

async function startBuiltTheoremUiServer(apiOrigin: string): Promise<{
  child: ChildProcess
  origin: string
  stop: () => Promise<void>
}> {
  const port = await findFreePort()
  const origin = `http://127.0.0.1:${port}`
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'production',
    HOST: '127.0.0.1',
    NITRO_HOST: '127.0.0.1',
    PORT: String(port),
    NITRO_PORT: String(port),
    THEOREM_API_URL: apiOrigin,
    THEOREM_API_TOKEN: 'rw02-b05-local-bearer-token',
  }
  delete env.THEOREM_OAUTH_CLIENT_ID
  delete env.THEOREM_OAUTH_CLIENT_SECRET
  delete env.THEOREM_OAUTH_ISSUER

  const child = spawn('bun', ['run', '.output/server/index.mjs'], {
    cwd: UI_ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  let stderrTail = ''
  child.stderr.on('data', (chunk: Buffer) => {
    stderrTail = (stderrTail + chunk.toString('utf8')).slice(-4000)
  })

  let ready = false
  for (let i = 0; i < 80; i += 1) {
    if (child.exitCode !== null) {
      throw new Error(
        `Built Theorem-UI server exited prematurely (${child.exitCode}): ${stderrTail}`,
      )
    }
    const res = await fetch(`${origin}/`).catch(() => undefined)
    if (res && res.status === 200) {
      ready = true
      break
    }
    await sleep(150)
  }
  if (!ready) {
    child.kill('SIGTERM')
    throw new Error(`Timed out waiting for built Theorem-UI server at ${origin}`)
  }

  return {
    child,
    origin,
    stop: async () => {
      const exited = () => child.exitCode !== null
      if (exited()) return
      child.kill('SIGTERM')
      await Promise.race([
        new Promise<void>((res) => child.once('exit', () => res())),
        sleep(2_000),
      ])
      if (!exited()) {
        child.kill('SIGKILL')
      }
    },
  }
}

function isCompressibleContentType(contentType: string): boolean {
  const lower = contentType.toLowerCase()
  return (
    lower.startsWith('text/') ||
    lower.includes('javascript') ||
    lower.includes('json') ||
    lower.includes('svg+xml') ||
    lower.includes('wasm') ||
    lower.includes('xml')
  )
}

const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-connection',
  'transfer-encoding',
  'upgrade',
  'http2-settings',
])

async function startBroadbandEdgeProxy(
  uiOrigin: string,
  activeTraces: RouteRequestTrace[],
) {
  let upstreamFreeAtMs = 0
  let downstreamFreeAtMs = 0

  const reserveUpstreamDelayMs = (wireBytes: number): number => {
    const now = performance.now()
    const serialMs = wireBytes / PROFILE.upstreamBytesPerMs
    const start = Math.max(now, upstreamFreeAtMs)
    upstreamFreeAtMs = start + serialMs
    return PROFILE.halfRttMs + Math.max(0, upstreamFreeAtMs - now)
  }

  const reserveDownstreamDelayMs = (wireBytes: number): number => {
    const now = performance.now()
    const serialMs = wireBytes / PROFILE.downstreamBytesPerMs
    const start = Math.max(now, downstreamFreeAtMs)
    downstreamFreeAtMs = start + serialMs
    return PROFILE.halfRttMs + Math.max(0, downstreamFreeAtMs - now)
  }

  const certDir = mkdtempSync(join(tmpdir(), 'rw02-b05-h2-'))
  const keyPath = join(certDir, 'key.pem')
  const certPath = join(certDir, 'cert.pem')
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:prime256v1',
      '-keyout',
      keyPath,
      '-out',
      certPath,
      '-days',
      '1',
      '-nodes',
      '-subj',
      '/CN=127.0.0.1',
      '-addext',
      'subjectAltName=IP:127.0.0.1,DNS:localhost',
    ],
    { stdio: 'ignore' },
  )

  const h2Server = http2.createSecureServer(
    {
      key: readFileSync(keyPath),
      cert: readFileSync(certPath),
      allowHTTP1: true,
    },
    (req, res) => {
      void (async () => {
        try {
          const startedAt = performance.now()
          const rawUrl = req.url
          const incomingUrl = new URL(rawUrl, 'https://127.0.0.1')
          const { pathname, search } = incomingUrl
          const { method } = req
          const hasBody = method !== 'GET' && method !== 'HEAD'
          const chunks: Buffer[] = []
          if (hasBody) {
            for await (const chunk of req) {
              chunks.push(
                typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk),
              )
            }
          }
          const reqBytes = hasBody
            ? new Uint8Array(Buffer.concat(chunks))
            : new Uint8Array(0)
          const headerApproxBytes = 64
          const wireRequestBytes = reqBytes.byteLength + headerApproxBytes

          // Enforce upstream propagation + 5 Mbps serialization before forwarding to UI origin.
          await sleep(reserveUpstreamDelayMs(wireRequestBytes))

          const targetUrl = `${uiOrigin}${pathname}${search}`
          const forwardHeaders = new Headers()
          for (const [k, v] of Object.entries(req.headers)) {
            if (!v || k.startsWith(':')) continue
            const lower = k.toLowerCase()
            if (
              lower === 'host' ||
              lower === 'accept-encoding' ||
              HOP_BY_HOP_HEADERS.has(lower)
            ) {
              continue
            }
            forwardHeaders.set(k, Array.isArray(v) ? v.join(', ') : v)
          }

          const upstream = await fetch(targetUrl, {
            method,
            headers: forwardHeaders,
            body: hasBody ? reqBytes : undefined,
            redirect: 'manual',
          })

          const contentType = upstream.headers.get('content-type') ?? ''
          const outHeaders: Record<string, string | string[]> = {}
          const setCookies =
            typeof upstream.headers.getSetCookie === 'function'
              ? upstream.headers.getSetCookie()
              : []
          if (setCookies.length > 0) {
            outHeaders['set-cookie'] = setCookies
          }
          upstream.headers.forEach((val, key) => {
            const lower = key.toLowerCase()
            if (
              lower === 'set-cookie' ||
              lower === 'content-encoding' ||
              lower === 'content-length' ||
              HOP_BY_HOP_HEADERS.has(lower)
            ) {
              return
            }
            outHeaders[lower] = val
          })

          // Stream SSE progressively with half-RTT propagation + per-chunk 20 Mbps shaping.
          if (contentType.startsWith('text/event-stream') && upstream.body) {
            outHeaders['cache-control'] = 'no-store'
            res.writeHead(upstream.status, outHeaders)
            let totalSseBytes = 0
            const reader = upstream.body.getReader()
            try {
              for (;;) {
                const { done, value } = await reader.read()
                if (done) break
                totalSseBytes += value.byteLength
                await sleep(reserveDownstreamDelayMs(value.byteLength))
                if (!res.destroyed) res.write(value)
              }
            } finally {
              activeTraces.push({
                method,
                pathname,
                routeGroup: classifyRouteGroup(method, pathname),
                status: upstream.status,
                wireRequestBytes,
                wireResponseBytes: totalSseBytes,
                decodedResponseBytes: totalSseBytes,
                durationMs: round2(performance.now() - startedAt),
              })
              if (!res.destroyed) res.end()
            }
            return
          }

          const decodedBytes = new Uint8Array(await upstream.arrayBuffer())
          const acceptEncodingHeader = req.headers['accept-encoding']
          const acceptEnc = Array.isArray(acceptEncodingHeader)
            ? acceptEncodingHeader.join(', ')
            : (acceptEncodingHeader ?? '')
          const acceptsGzip = acceptEnc.includes('gzip')
          let wireBody: Uint8Array<ArrayBuffer> = decodedBytes
          if (
            acceptsGzip &&
            decodedBytes.byteLength >= 512 &&
            isCompressibleContentType(contentType)
          ) {
            wireBody = new Uint8Array(Bun.gzipSync(decodedBytes))
            outHeaders['content-encoding'] = 'gzip'
            outHeaders['vary'] = 'Accept-Encoding'
          }

          if (pathname.startsWith('/assets/')) {
            outHeaders['cache-control'] = 'public, max-age=31536000, immutable'
          } else if (pathname === '/' || pathname.startsWith('/api/')) {
            outHeaders['cache-control'] = 'no-store'
          }

          outHeaders['content-length'] = String(wireBody.byteLength)
          const wireResponseBytes = wireBody.byteLength + 64
          await sleep(reserveDownstreamDelayMs(wireResponseBytes))

          activeTraces.push({
            method,
            pathname,
            routeGroup: classifyRouteGroup(method, pathname),
            status: upstream.status,
            wireRequestBytes,
            wireResponseBytes,
            decodedResponseBytes: decodedBytes.byteLength,
            durationMs: round2(performance.now() - startedAt),
          })

          if (!res.destroyed) {
            res.writeHead(upstream.status, outHeaders)
            res.end(wireBody)
          }
        } catch {
          if (!res.destroyed) {
            res.writeHead(502, { 'content-type': 'text/plain' })
            res.end('edge proxy error')
          }
        }
      })()
    },
  )

  await new Promise<void>((resolveListen) => {
    h2Server.listen(0, '127.0.0.1', () => resolveListen())
  })
  const port = (h2Server.address() as AddressInfo).port

  return {
    origin: `https://127.0.0.1:${port}`,
    stop: async () => {
      await new Promise<void>((resolveClose) => {
        h2Server.close(() => resolveClose())
      }).catch(() => undefined)
      rmSync(certDir, { recursive: true, force: true })
    },
    resetLinkClocks: () => {
      upstreamFreeAtMs = 0
      downstreamFreeAtMs = 0
    },
  }
}

const INIT_MEASUREMENT_SCRIPT = `
(() => {
  const perf = {
    composerUsableMs: null,
    longTaskCount: 0,
    longTaskTotalMs: 0,
    longTaskMaxMs: 0,
    eventLoopStallCountOver50Ms: 0,
    eventLoopStallTotalMs: 0,
    eventLoopStallMaxMs: 0,
  };
  window.__rw02Perf = perf;

  if (typeof PerformanceObserver === 'function') {
    try {
      const obs = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.duration > 50) {
            perf.longTaskCount += 1;
            perf.longTaskTotalMs += entry.duration;
            if (entry.duration > perf.longTaskMaxMs) {
              perf.longTaskMaxMs = entry.duration;
            }
          }
        }
      });
      obs.observe({ entryTypes: ['longtask'] });
    } catch {}
  }

  // Cross-browser event-loop turn stall detector (>50 ms threshold, covers Firefox where longtask entries may be absent).
  let lastTick = performance.now();
  const STALL_POLL_MS = 10;
  const timer = setInterval(() => {
    const now = performance.now();
    const blocked = now - lastTick - STALL_POLL_MS;
    lastTick = now;
    if (blocked > 50) {
      perf.eventLoopStallCountOver50Ms += 1;
      perf.eventLoopStallTotalMs += blocked;
      if (blocked > perf.eventLoopStallMaxMs) {
        perf.eventLoopStallMaxMs = blocked;
      }
    }
  }, STALL_POLL_MS);
  window.addEventListener('pagehide', () => clearInterval(timer), { once: true });

  const checkComposer = () => {
    if (perf.composerUsableMs !== null) return true;
    const el = document.querySelector('[aria-label="Message input"]');
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    const editable =
      el.getAttribute('contenteditable') === 'true' ||
      el.tagName === 'TEXTAREA' ||
      Boolean(el.querySelector('[contenteditable="true"]'));
    const disabled = el.getAttribute('aria-disabled') === 'true';
    if (rect.width > 0 && rect.height > 0 && editable && !disabled) {
      perf.composerUsableMs = performance.now();
      return true;
    }
    return false;
  };

  const domObserver = new MutationObserver(() => {
    if (checkComposer()) domObserver.disconnect();
  });
  if (document.documentElement) {
    domObserver.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
    });
  } else {
    window.addEventListener('DOMContentLoaded', () => {
      if (!checkComposer() && document.documentElement) {
        domObserver.observe(document.documentElement, {
          childList: true,
          subtree: true,
          attributes: true,
        });
      }
    }, { once: true });
  }
})();
`

function aggregateStatusCounts(
  traces: readonly RouteRequestTrace[],
): Record<string, Record<string, number>> {
  const map: Record<string, Record<string, number>> = {}
  for (const trace of traces) {
    const bucket = map[trace.routeGroup] ?? {}
    const code = String(trace.status)
    bucket[code] = (bucket[code] ?? 0) + 1
    map[trace.routeGroup] = bucket
  }
  return map
}

function mergeStatusTables(
  samples: readonly LoadSample[],
): Record<string, Record<string, number>> {
  const merged: Record<string, Record<string, number>> = {}
  for (const sample of samples) {
    for (const [route, counts] of Object.entries(sample.httpStatusByRoute)) {
      const target = merged[route] ?? {}
      for (const [status, count] of Object.entries(counts)) {
        target[status] = (target[status] ?? 0) + count
      }
      merged[route] = target
    }
  }
  return merged
}

async function runSingleNavigationAndSend(params: {
  context: BrowserContext
  edgeOrigin: string
  pairIndex: number
  condition: ConditionId
  cacheMode: CacheMode
  authorityState: AuthorityState
  activeTraces: RouteRequestTrace[]
  resetLinkClocks: () => void
  uiPid: number | undefined
}): Promise<LoadSample> {
  const {
    context,
    edgeOrigin,
    pairIndex,
    condition,
    cacheMode,
    authorityState,
    activeTraces,
    resetLinkClocks,
    uiPid,
  } = params

  authorityState.condition = condition
  authorityState.workspaceOpens = 0
  authorityState.liveStreamRequests = 0
  authorityState.terminalInventoryRequests = 0
  authorityState.otherWorkspaceRequests = 0
  authorityState.lastMessageAcceptedAtPerfMs = undefined
  activeTraces.length = 0
  resetLinkClocks()

  const page = await context.newPage()
  const pageErrors: string[] = []
  page.on('pageerror', (err) => {
    pageErrors.push(err.message)
  })

  try {
    const startedAt = new Date().toISOString()
    const computerLoad1m = round2(loadavg()[0] ?? 0)
    const navStartedAt = performance.now()
    await page.goto(`${edgeOrigin}/`, { waitUntil: 'commit', timeout: 30_000 })

    const input = page.getByRole('textbox', { name: 'Message input' }).first()
    await input.waitFor({ state: 'visible', timeout: 30_000 })

    const inPageUsableMs = await page.evaluate(() => {
      const w = window as unknown as {
        __rw02Perf?: { composerUsableMs: number | null }
      }
      return w.__rw02Perf?.composerUsableMs ?? performance.now()
    })
    // W3C High Resolution Time `performance.now()` inside the top-level document
    // measures directly from `navigationStart` (`performance.timeOrigin`) without
    // adding Playwright BiDi RPC round-trip overhead.
    const usableComposerMs = round2(inPageUsableMs)

    // Focus composer (left edge so any side drawer cannot overlap pointer target) and send first message.
    await input.click({ position: { x: 24, y: 16 } })
    const promptText = `RW02 B05 probe ${condition} ${cacheMode} #${pairIndex}`
    await page.keyboard.type(promptText)

    const sendResponsePromise = page.waitForResponse(
      (res) =>
        res.request().method() === 'POST' &&
        /\/api\/chat\/v1\/threads\/[^/]+\/messages$/.test(
          new URL(res.url()).pathname,
        ),
      { timeout: 20_000 },
    )

    const sendTriggeredAt = performance.now()
    await page.keyboard.press('Enter')
    const sendResponse = await sendResponsePromise
    if (sendResponse.status() >= 400) {
      throw new Error(
        `First message send returned HTTP ${sendResponse.status()}`,
      )
    }
    const firstSuccessfulSendMs = round2(performance.now() - sendTriggeredAt)
    const firstSuccessfulSendFromNavMs = round2(
      performance.now() - navStartedAt,
    )

    // Wait for the delayed SSE model token ("Benchmark reply.") to render in the thread transcript.
    await page
      .getByText('Benchmark reply.', { exact: false })
      .first()
      .waitFor({ state: 'visible', timeout: 20_000 })
    const firstModelTokenFromSendMs = round2(
      performance.now() - sendTriggeredAt,
    )

    // Allow any trailing microtasks or background probes a brief settle beat before reading route counters.
    await sleep(60)

    const perfSnapshot = await page.evaluate(() => {
      const w = window as unknown as {
        __rw02Perf?: {
          longTaskCount: number
          longTaskTotalMs: number
          longTaskMaxMs: number
          eventLoopStallCountOver50Ms: number
          eventLoopStallTotalMs: number
          eventLoopStallMaxMs: number
        }
      }
      return (
        w.__rw02Perf ?? {
          longTaskCount: 0,
          longTaskTotalMs: 0,
          longTaskMaxMs: 0,
          eventLoopStallCountOver50Ms: 0,
          eventLoopStallTotalMs: 0,
          eventLoopStallMaxMs: 0,
        }
      )
    })

    const tracesSnapshot = [...activeTraces]
    const httpStatusByRoute = aggregateStatusCounts(tracesSnapshot)
    const optional503s = tracesSnapshot.filter(
      (t) =>
        t.pathname.startsWith('/api/environment/v1/workspaces') &&
        t.status === 503,
    ).length
    const totalOptionalHostRequests =
      authorityState.workspaceOpens +
      authorityState.liveStreamRequests +
      authorityState.terminalInventoryRequests +
      authorityState.otherWorkspaceRequests

    let totalWireResponseBytes = 0
    let totalDecodedResponseBytes = 0
    let assetWireResponseBytes = 0
    let assetDecodedResponseBytes = 0
    let apiWireResponseBytes = 0
    let documentWireResponseBytes = 0
    let terminalWasmRequested = false

    for (const t of tracesSnapshot) {
      totalWireResponseBytes += t.wireResponseBytes
      totalDecodedResponseBytes += t.decodedResponseBytes
      if (t.pathname.includes('theorem_terminal') && t.pathname.endsWith('.wasm')) {
        terminalWasmRequested = true
      }
      if (t.pathname === '/') {
        documentWireResponseBytes += t.wireResponseBytes
      } else if (t.pathname.startsWith('/api/')) {
        apiWireResponseBytes += t.wireResponseBytes
      } else {
        assetWireResponseBytes += t.wireResponseBytes
        assetDecodedResponseBytes += t.decodedResponseBytes
      }
    }

    const uiServerRssBytes = await sampleProcessRssBytes(uiPid)

    return {
      pairIndex,
      condition,
      cacheMode,
      startedAt,
      computerLoad1m,
      usableComposerMs,
      firstSuccessfulSendMs,
      firstSuccessfulSendFromNavMs,
      firstModelTokenFromSendMs,
      httpStatusByRoute,
      optionalWorkspaceRequests: {
        workspaceOpens: authorityState.workspaceOpens,
        liveStreamRequests: authorityState.liveStreamRequests,
        terminalInventoryRequests: authorityState.terminalInventoryRequests,
        otherWorkspaceRequests: authorityState.otherWorkspaceRequests,
        totalOptionalHostRequests,
        optionalHost503Count: optional503s,
      },
      transferBytes: {
        totalWireResponseBytes,
        totalDecodedResponseBytes,
        assetWireResponseBytes,
        assetDecodedResponseBytes,
        apiWireResponseBytes,
        documentWireResponseBytes,
        terminalWasmRequested,
      },
      mainThreadStalls: {
        longTaskCount: perfSnapshot.longTaskCount,
        longTaskTotalMs: round2(perfSnapshot.longTaskTotalMs),
        longTaskMaxMs: round2(perfSnapshot.longTaskMaxMs),
        eventLoopStallCountOver50Ms: perfSnapshot.eventLoopStallCountOver50Ms,
        eventLoopStallTotalMs: round2(perfSnapshot.eventLoopStallTotalMs),
        eventLoopStallMaxMs: round2(perfSnapshot.eventLoopStallMaxMs),
      },
      uiServerRssBytes,
      pageErrors,
    }
  } finally {
    await page.close().catch(() => undefined)
  }
}

async function runColdWarmPair(params: {
  browser: Browser
  edgeOrigin: string
  pairIndex: number
  condition: ConditionId
  authorityState: AuthorityState
  activeTraces: RouteRequestTrace[]
  resetLinkClocks: () => void
  uiPid: number | undefined
}): Promise<{ cold: LoadSample; warm: LoadSample }> {
  params.authorityState.resetCorpus?.()
  const context = await params.browser.newContext({
    viewport: { width: 1440, height: 900 },
    ignoreHTTPSErrors: true,
  })
  try {
    await context.addInitScript(INIT_MEASUREMENT_SCRIPT)
    if (params.condition === 'workspace_requested_unavailable_env') {
      await context.addInitScript(() => {
        try {
          window.localStorage.setItem('theorem-ui:workbench', '1')
          window.localStorage.setItem(
            'theorem-ui:shell',
            JSON.stringify({
              state: {
                workbench: 'side',
                workbenchAttachment: 'docked',
                lastCompanion: 'side',
              },
              version: 11,
            }),
          )
        } catch {}
      })
    }

    const cold = await runSingleNavigationAndSend({
      ...params,
      context,
      cacheMode: 'cold',
    })
    // Let the closed cold tab finish DOM/WebGL teardown before starting the warm navigation.
    await sleep(250)
    const warm = await runSingleNavigationAndSend({
      ...params,
      context,
      cacheMode: 'warm',
    })
    return { cold, warm }
  } finally {
    await context.close().catch(() => undefined)
    await sleep(100)
  }
}

const TAB_RETURNS = 5
/** Loads over a host that never answers, cold and warm each: one slow load alone decides nothing. */
const HANGING_HOST_PAIRS = 5

/** Hides and shows the tab, as a person who leaves it and comes back does. */
async function returnToTab(page: Page) {
  for (let back = 0; back < TAB_RETURNS; back += 1) {
    await page.evaluate(() => {
      const become = (state: 'hidden' | 'visible') => {
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          get: () => state,
        })
        document.dispatchEvent(
          new Event('visibilitychange', { bubbles: true }),
        )
      }
      become('hidden')
      window.dispatchEvent(new Event('blur'))
      become('visible')
      window.dispatchEvent(new Event('focus'))
    })
    await sleep(500)
  }
}

/**
 * A chat-only page whose workspace host is down is left and returned to: it asks the host for nothing.
 * The same with its activity view open, which lists the terminals of a host that says it is ready: when
 * that fails it is not asked again by a return to the tab.
 */
async function runChatOnlyTabReturnCheck(params: {
  browser: Browser
  edgeOrigin: string
  authorityState: AuthorityState
  resetLinkClocks: () => void
}) {
  const { authorityState: state } = params
  const check = async (hostSaysReady: boolean) => {
    const context = await params.browser.newContext({
      viewport: { width: 1440, height: 900 },
      ignoreHTTPSErrors: true,
    })
    try {
      state.resetCorpus?.()
      state.condition = 'chat_only_unavailable_env'
      state.hostSaysReady = hostSaysReady
      params.resetLinkClocks()
      let seen = hostRequestsIn(state)
      const sinceLast = () => {
        const before = seen
        seen = hostRequestsIn(state)
        return seen - before
      }
      const page = await context.newPage()
      await page.goto(`${params.edgeOrigin}/`, {
        waitUntil: 'commit',
        timeout: 30_000,
      })
      await page
        .getByRole('textbox', { name: 'Message input' })
        .first()
        .waitFor({ state: 'visible', timeout: 30_000 })
      await sleep(1_000)
      // The activity preview loads after the chat does, and lists them as well.
      for (let waited = 0; hostSaysReady && waited < 10_000; waited += 250) {
        if (hostRequestsIn(state) > seen) break
        await sleep(250)
      }
      const onLoading = sinceLast()
      await returnToTab(page)
      const onTabReturns = sinceLast()
      await page.keyboard.press('ControlOrMeta+k')
      await page.getByRole('option', { name: 'Agent activity' }).first().click()
      await page
        .getByRole('region', { name: 'Agent activity', exact: true })
        .waitFor({ state: 'visible', timeout: 10_000 })
      await sleep(1_000)
      const onOpeningActivity = sinceLast()
      await returnToTab(page)
      await page.close()
      return {
        onLoading,
        onTabReturns,
        onOpeningActivity,
        onTabReturnsWithActivityOpen: sinceLast(),
      }
    } finally {
      state.hostSaysReady = false
      await context.close().catch(() => undefined)
    }
  }
  return {
    tabReturns: TAB_RETURNS,
    hostRequests: {
      hostSaysUnavailable: await check(false),
      hostSaysReadyAndFails: await check(true),
    },
  }
}

const CALLS_PER_ROUTE = 10

/** What a call carries that belongs to one connection, or that each route adds for itself. */
const NOT_REPLAYED = new Set([
  ...HOP_BY_HOP_HEADERS,
  'host',
  'content-length',
  'accept-encoding',
  'authorization',
])

/**
 * The equivalent direct routes. One chat is loaded, sent and answered from the app's own server, with no
 * proxy in between, and the backend keeps every API call it makes. Each is then made again, one at a time,
 * through the stand-in for the edge, through the app's own server, and at the backend.
 */
async function profileDirectRoutes(params: {
  browser: Browser
  pairs: number
  routes: { edgeStandIn: string; appServer: string; backend: string }
  authorityState: AuthorityState
  activeTraces: RouteRequestTrace[]
  resetLinkClocks: () => void
  uiPid: number | undefined
}) {
  const { pairs, routes, authorityState: state } = params
  const loads: LoadSample[] = []
  let calls: ApiCall[] = []
  for (let pairIndex = 1; pairIndex <= pairs; pairIndex += 1) {
    state.calls = calls = []
    const { cold, warm } = await runColdWarmPair({
      ...params,
      edgeOrigin: routes.appServer,
      pairIndex,
      condition: 'chat_only_unavailable_env',
    }).finally(() => (state.calls = undefined))
    loads.push(cold, warm)
  }

  const calledOnce = [
    ...new Map(
      calls.map((call) => [
        classifyRouteGroup(call.method, call.path.split('?')[0]!).replace(
          /\/threads\/thread-b05-\d+/,
          '/threads/:threadId',
        ),
        call,
      ]),
    ),
  ]
  const timed: {
    call: string
    status: number
    ms: Record<keyof typeof routes, MetricDistribution>
  }[] = []
  const notTimed: { call: string; why: string }[] = []
  for (const [name, call] of calledOnce) {
    const kept = call.headers.filter(([key]) => !NOT_REPLAYED.has(key))
    const ask = async (origin: string) => {
      const from = performance.now()
      const answer = await fetch(`${origin}${call.path}`, {
        method: call.method,
        headers: kept,
        body: call.body,
        tls: { rejectUnauthorized: false },
      })
      const streamed = answer.headers
        .get('content-type')
        ?.startsWith('text/event-stream')
      if (streamed) await answer.body?.cancel()
      else await answer.arrayBuffer()
      return { ms: performance.now() - from, status: answer.status, streamed }
    }
    const ways = Object.entries(routes) as [keyof typeof routes, string][]
    // The first of each is not counted: it opens the connection.
    const first = []
    for (const [, origin] of ways) first.push(await ask(origin))
    const statuses = new Set(first.map(({ status }) => status))
    if (statuses.size > 1 || first.some(({ streamed }) => streamed)) {
      notTimed.push({
        call: name,
        why:
          statuses.size > 1
            ? `the routes answered ${first.map(({ status }) => status).join(', ')}`
            : 'a stream, whose length is the scripted model delay',
      })
      continue
    }
    const took = { edgeStandIn: [], appServer: [], backend: [] } as Record<
      keyof typeof routes,
      number[]
    >
    for (let turn = 0; turn < CALLS_PER_ROUTE; turn += 1) {
      for (const [way, origin] of turn % 2 ? [...ways].reverse() : ways)
        took[way].push((await ask(origin)).ms)
    }
    timed.push({
      call: name,
      status: first[0]!.status,
      ms: {
        edgeStandIn: summarize(took.edgeStandIn),
        appServer: summarize(took.appServer),
        backend: summarize(took.backend),
      },
    })
  }
  params.activeTraces.length = 0
  state.resetCorpus?.()
  // Only what the page itself times: bytes and memory of a load are counted in the proxy.
  const pages = (cacheMode: CacheMode) => {
    const { sampleCount, usableComposerMs, firstSuccessfulSendMs, firstModelTokenFromSendMs } =
      summarizeConditionGroup(loads, 'chat_only_unavailable_env', cacheMode)
    return { sampleCount, usableComposerMs, firstSuccessfulSendMs, firstModelTokenFromSendMs }
  }
  return {
    note: 'Local only. The app server and the backend are reached over loopback with no added delay; edgeStandIn is the local proxy with the throttling profile above, not the deployed edge. The backend is a fixture and serves no pages.',
    pagesFromAppServer: { cold: pages('cold'), warm: pages('warm') },
    callsPerRoute: CALLS_PER_ROUTE,
    apiCalls: timed,
    notTimed,
    loads: loads.map(({ cacheMode, startedAt, computerLoad1m, usableComposerMs, firstSuccessfulSendMs }) => ({
      cacheMode,
      startedAt,
      computerLoad1m,
      usableComposerMs,
      firstSuccessfulSendMs,
    })),
  }
}

async function runFullRetryWindowVerification(params: {
  browser: Browser
  edgeOrigin: string
  authorityState: AuthorityState
  activeTraces: RouteRequestTrace[]
  resetLinkClocks: () => void
}) {
  params.authorityState.resetCorpus?.()
  const context = await params.browser.newContext({
    viewport: { width: 1440, height: 900 },
    ignoreHTTPSErrors: true,
  })
  let wsUpgradeAttempts = 0
  try {
    await context.addInitScript(() => {
      try {
        window.localStorage.setItem('theorem-ui:workbench', '1')
        window.localStorage.setItem(
          'theorem-ui:shell',
          JSON.stringify({
            state: { workbench: 'side', lastCompanion: 'side' },
            version: 11,
          }),
        )
      } catch {}
    })

    params.authorityState.condition = 'workspace_requested_unavailable_env'
    params.authorityState.workspaceOpens = 0
    params.authorityState.liveStreamRequests = 0
    params.authorityState.terminalInventoryRequests = 0
    params.authorityState.otherWorkspaceRequests = 0
    params.activeTraces.length = 0
    params.resetLinkClocks()

    const page = await context.newPage()
    page.on('websocket', (ws) => {
      if (ws.url().includes('/api/environment/v1/workspaces/')) {
        wsUpgradeAttempts += 1
      }
    })

    const startedAt = performance.now()
    await page.goto(`${params.edgeOrigin}/`, {
      waitUntil: 'commit',
      timeout: 30_000,
    })
    await page
      .getByRole('textbox', { name: 'Message input' })
      .first()
      .waitFor({ state: 'visible', timeout: 30_000 })

    // Dwell 32 seconds in the foreground to verify 1 initial open + <= 3 shared automatic retries, then full stop.
    await sleep(32_000)
    const elapsedMs = round2(performance.now() - startedAt)
    const workspaceOpensObserved = params.authorityState.workspaceOpens
    // The tries have ended. Coming back to the tab is not a reason to start again.
    const beforeReturns = hostRequestsIn(params.authorityState)
    await returnToTab(page)
    const requestsAfterTabReturns =
      hostRequestsIn(params.authorityState) - beforeReturns
    await page.close()

    return {
      dwellMs: elapsedMs,
      workspaceOpensObserved,
      tabReturns: TAB_RETURNS,
      requestsAfterTabReturns,
      liveStreamRequestsObserved: params.authorityState.liveStreamRequests,
      terminalWebSocketAttemptsObserved: wsUpgradeAttempts,
      boundedWithinFourTotalAttempts:
        workspaceOpensObserved >= 1 && workspaceOpensObserved <= 4,
      zeroStreamsOnFailedOpens:
        params.authorityState.liveStreamRequests === 0 &&
        wsUpgradeAttempts === 0,
    }
  } finally {
    await context.close().catch(() => undefined)
  }
}

function summarizeConditionGroup(
  samples: readonly LoadSample[],
  condition: ConditionId,
  cacheMode: CacheMode,
) {
  const subset = samples.filter(
    (s) => s.condition === condition && s.cacheMode === cacheMode,
  )
  return {
    condition,
    cacheMode,
    sampleCount: subset.length,
    usableComposerMs: summarize(subset.map((s) => s.usableComposerMs)),
    firstSuccessfulSendMs: summarize(
      subset.map((s) => s.firstSuccessfulSendMs),
    ),
    firstSuccessfulSendFromNavMs: summarize(
      subset.map((s) => s.firstSuccessfulSendFromNavMs),
    ),
    firstModelTokenFromSendMs: summarize(
      subset.map((s) => s.firstModelTokenFromSendMs),
    ),
    wireTransferBytes: summarize(
      subset.map((s) => s.transferBytes.totalWireResponseBytes),
    ),
    assetWireBytes: summarize(
      subset.map((s) => s.transferBytes.assetWireResponseBytes),
    ),
    assetDecodedBytes: summarize(
      subset.map((s) => s.transferBytes.assetDecodedResponseBytes),
    ),
    eventLoopStallTotalMs: summarize(
      subset.map((s) => s.mainThreadStalls.eventLoopStallTotalMs),
    ),
    eventLoopStallMaxMs: summarize(
      subset.map((s) => s.mainThreadStalls.eventLoopStallMaxMs),
    ),
    uiServerRssBytes: summarize(subset.map((s) => s.uiServerRssBytes)),
    optionalHostTotals: {
      workspaceOpens: subset.reduce(
        (acc, s) => acc + s.optionalWorkspaceRequests.workspaceOpens,
        0,
      ),
      liveStreamRequests: subset.reduce(
        (acc, s) => acc + s.optionalWorkspaceRequests.liveStreamRequests,
        0,
      ),
      terminalInventoryRequests: subset.reduce(
        (acc, s) => acc + s.optionalWorkspaceRequests.terminalInventoryRequests,
        0,
      ),
      otherWorkspaceRequests: subset.reduce(
        (acc, s) => acc + s.optionalWorkspaceRequests.otherWorkspaceRequests,
        0,
      ),
      totalOptionalHostRequests: subset.reduce(
        (acc, s) => acc + s.optionalWorkspaceRequests.totalOptionalHostRequests,
        0,
      ),
      optionalHost503Count: subset.reduce(
        (acc, s) => acc + s.optionalWorkspaceRequests.optionalHost503Count,
        0,
      ),
    },
    terminalWasmDownloads: subset.filter(
      (s) => s.transferBytes.terminalWasmRequested,
    ).length,
    pageErrorCount: subset.reduce((acc, s) => acc + s.pageErrors.length, 0),
    httpStatusByRoute: mergeStatusTables(subset),
  }
}

const CONDITIONS: readonly ConditionId[] = [
  'workspace_disabled',
  'chat_only_unavailable_env',
  'workspace_requested_unavailable_env',
]

/**
 * The order a pair runs its conditions in: rotated by `(pairIndex - 1) % 3`
 * and reversed on alternate three-pair cycles, so every six pairs run all six
 * orders and periodic browser warmup, GC or OS jitter cannot fall on one
 * condition systematically.
 */
function conditionOrderForPair(pairIndex: number): readonly ConditionId[] {
  const shift = (pairIndex - 1) % 3
  const rotated = [...CONDITIONS.slice(shift), ...CONDITIONS.slice(0, shift)]
  return Math.floor((pairIndex - 1) / 3) % 2 === 1 ? rotated.reverse() : rotated
}

const MEMORY_FAILURE = /out of memory|memory limit|allocation failed|exceeded.*memory/i

/**
 * Memory-limit failures observed locally: page errors naming memory, and 5xx
 * answers from the UI server's own routes (documents and assets). The optional
 * workspace host's intentional 503s are not the UI's failures.
 */
function countMemoryLimitFailures(samples: readonly LoadSample[]) {
  let pageErrors = 0
  let serverErrorResponses = 0
  for (const sample of samples) {
    pageErrors += sample.pageErrors.filter((e) => MEMORY_FAILURE.test(e)).length
    for (const [route, statuses] of Object.entries(sample.httpStatusByRoute)) {
      if (!(route === 'GET /' || route === 'GET /assets/*')) continue
      for (const [status, count] of Object.entries(statuses)) {
        if (Number(status) >= 500) serverErrorResponses += count
      }
    }
  }
  return { pageErrors, serverErrorResponses }
}

async function main() {
  const { pairs, outputPath } = parseArgs()
  const buildDigests = computeBuildDigests()

  const authorityState: AuthorityState = {
    condition: 'workspace_disabled',
    workspaceOpens: 0,
    liveStreamRequests: 0,
    terminalInventoryRequests: 0,
    otherWorkspaceRequests: 0,
    lastMessageAcceptedAtPerfMs: undefined,
  }
  const activeTraces: RouteRequestTrace[] = []

  const authorityServer = await startLocalAuthorityServer(authorityState)
  const apiOrigin = `http://127.0.0.1:${authorityServer.port}`
  let uiServer: Awaited<ReturnType<typeof startBuiltTheoremUiServer>> | undefined
  let edgeProxy: Awaited<ReturnType<typeof startBroadbandEdgeProxy>> | undefined
  let browser: Browser | undefined

  const cleanupAll = async () => {
    await browser?.close().catch(() => undefined)
    await edgeProxy?.stop().catch(() => undefined)
    await uiServer?.stop().catch(() => undefined)
    await authorityServer.stop(true).catch(() => undefined)
  }

  const onSignal = () => {
    void cleanupAll().finally(() => process.exit(130))
  }
  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)

  try {
    uiServer = await startBuiltTheoremUiServer(apiOrigin)
    edgeProxy = await startBroadbandEdgeProxy(uiServer.origin, activeTraces)

    const defaultExec = firefox.executablePath()
    const explicitNightly = join(
      FIREFOX_CACHE_DIR,
      'firefox/Nightly.app/Contents/MacOS/firefox',
    )
    const ff1555Exec = existsSync(defaultExec) ? defaultExec : explicitNightly
    const mozFirefoxAppExec = '/Applications/Firefox.app/Contents/MacOS/firefox'
    const launchEnv = Object.fromEntries(
      Object.entries({
        ...process.env,
        MOZ_DISABLE_UPDATE_PROCESSING: '1',
      }).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
    )

    let executablePath = ff1555Exec
    let browserChannel = 'ms-playwright/firefox-1555'
    let useMozChannel = false
    const launchFirefoxInstance = async (): Promise<Browser> => {
      if (!useMozChannel) {
        try {
          return await firefox.launch({
            headless: true,
            executablePath: ff1555Exec,
            timeout: 8_000,
            env: launchEnv,
          })
        } catch {
          useMozChannel = true
          executablePath = mozFirefoxAppExec
          browserChannel = 'moz-firefox (WebDriver BiDi)'
        }
      }
      return firefox.launch({
        channel: 'moz-firefox',
        headless: true,
        args: ['--no-remote'],
        timeout: 20_000,
        env: launchEnv,
      })
    }

    const warmupFirefoxInstance = async (instance: Browser): Promise<void> => {
      authorityState.condition = 'workspace_disabled'
      authorityState.resetCorpus?.()
      const ctx = await instance.newContext({
        viewport: { width: 1440, height: 900 },
        ignoreHTTPSErrors: true,
      })
      try {
        const page = await ctx.newPage()
        await page.goto(`${edgeProxy!.origin}/`, {
          waitUntil: 'commit',
          timeout: 30_000,
        })
        await page
          .getByRole('textbox', { name: 'Message input' })
          .first()
          .waitFor({ state: 'visible', timeout: 30_000 })
        await page.close()
      } finally {
        await ctx.close().catch(() => undefined)
        activeTraces.length = 0
        edgeProxy!.resetLinkClocks()
      }
    }

    browser = await launchFirefoxInstance()
    const browserVersion = browser.version()

    console.log(
      `[rw02-b05] Firefox ${browserVersion} (${executablePath}) -> edge ${edgeProxy.origin} -> UI ${uiServer.origin} -> API ${apiOrigin} (${pairs} paired loads/condition)`,
    )

    // Uncounted JIT/server warmup pass so pair #1 reflects steady server & browser process initialization.
    await warmupFirefoxInstance(browser)

    /** What never got as far as it should, with why. It misses a limit, and the rest is still reported. */
    const unfinished: { what: string; at: string; error: string }[] = []
    const attempt = async <T>(what: string, run: () => Promise<T>) => {
      const at = new Date().toISOString()
      try {
        return await run()
      } catch (error) {
        unfinished.push({ what, at, error: String(error).split('\n')[0]! })
        console.error(`[rw02-b05] unfinished: ${what}: ${String(error)}`)
        return undefined
      }
    }

    const measured = {
      browser,
      edgeOrigin: edgeProxy.origin,
      authorityState,
      activeTraces,
      resetLinkClocks: edgeProxy.resetLinkClocks,
      uiPid: uiServer.child.pid,
    }
    const samples: LoadSample[] = []
    const conditionOrders: Array<{
      pairIndex: number
      order: readonly ConditionId[]
    }> = []
    for (let i = 1; i <= pairs && !unfinished.length; i += 1) {
      // Cycle headless Firefox every 5 pairs (with an uncounted warmup pass) so WebDriver BiDi userContext containers
      // never accumulate across 90 trials and fresh browser launches never pollute measured odd pairs.
      if (i > 1 && (i - 1) % 5 === 0) {
        await browser.close().catch(() => undefined)
        browser = await launchFirefoxInstance()
        await warmupFirefoxInstance(browser)
      }
      const order = conditionOrderForPair(i)
      conditionOrders.push({ pairIndex: i, order })

      for (const condition of order) {
        const pair = await attempt(`pair ${i}, ${condition}`, () =>
          runColdWarmPair({
            ...measured,
            pairIndex: i,
            condition,
          }),
        )
        if (!pair) break
        samples.push(pair.cold, pair.warm)
      }

      if (i === 1 || i % 5 === 0 || i === pairs) {
        console.log(`[rw02-b05] completed pair ${i}/${pairs}`)
      }
    }

    console.log(
      '[rw02-b05] running 32s foreground bounded-retry window verification for workspace_requested_unavailable_env...',
    )
    const boundedRetryWindowCheck = await attempt('the retry window', () =>
      runFullRetryWindowVerification(measured),
    )
    const chatOnlyTabReturnCheck = await attempt('returning to the tab', () =>
      runChatOnlyTabReturnCheck(measured),
    )
    authorityState.hostHangs = true
    const hangingHost: { cold: LoadSample; warm: LoadSample }[] = []
    for (let i = 1; i <= HANGING_HOST_PAIRS; i += 1) {
      const pair = await attempt(
        `a host that never answers, pair ${i}`,
        () =>
          runColdWarmPair({
            ...measured,
            pairIndex: pairs + i,
            condition: 'workspace_requested_unavailable_env',
          }),
      )
      if (!pair) break
      hangingHost.push(pair)
    }
    authorityState.hostHangs = false
    const hangingHostUsable = {
      cold: summarize(hangingHost.map(({ cold }) => cold.usableComposerMs)),
      warm: summarize(hangingHost.map(({ warm }) => warm.usableComposerMs)),
    }
    console.log('[rw02-b05] measuring the direct routes...')
    const directRoutes = await attempt('the direct routes', () =>
      profileDirectRoutes({
        ...measured,
        pairs,
        routes: {
          edgeStandIn: measured.edgeOrigin,
          appServer: uiServer!.origin,
          backend: apiOrigin,
        },
      }),
    )

    const disabledCold = summarizeConditionGroup(
      samples,
      'workspace_disabled',
      'cold',
    )
    const disabledWarm = summarizeConditionGroup(
      samples,
      'workspace_disabled',
      'warm',
    )
    const chatUnavailableCold = summarizeConditionGroup(
      samples,
      'chat_only_unavailable_env',
      'cold',
    )
    const chatUnavailableWarm = summarizeConditionGroup(
      samples,
      'chat_only_unavailable_env',
      'warm',
    )
    const wsRequestedCold = summarizeConditionGroup(
      samples,
      'workspace_requested_unavailable_env',
      'cold',
    )
    const wsRequestedWarm = summarizeConditionGroup(
      samples,
      'workspace_requested_unavailable_env',
      'warm',
    )

    const addedColdP95Ms = round2(
      chatUnavailableCold.usableComposerMs.p95 -
        disabledCold.usableComposerMs.p95,
    )
    const addedWarmP95Ms = round2(
      chatUnavailableWarm.usableComposerMs.p95 -
        disabledWarm.usableComposerMs.p95,
    )

    const chatOnlyOptionalHostRequests =
      disabledCold.optionalHostTotals.totalOptionalHostRequests +
      disabledWarm.optionalHostTotals.totalOptionalHostRequests +
      chatUnavailableCold.optionalHostTotals.totalOptionalHostRequests +
      chatUnavailableWarm.optionalHostTotals.totalOptionalHostRequests

    const memoryLimitFailures = countMemoryLimitFailures(samples)

    const { hostSaysUnavailable: whenDown, hostSaysReadyAndFails: whenItFails } =
      chatOnlyTabReturnCheck?.hostRequests ?? {}
    const localBroadbandGates = {
      minPairedSamplesPerConditionMet:
        disabledCold.sampleCount >= 30 &&
        disabledWarm.sampleCount >= 30 &&
        chatUnavailableCold.sampleCount >= 30 &&
        chatUnavailableWarm.sampleCount >= 30 &&
        wsRequestedCold.sampleCount >= 30 &&
        wsRequestedWarm.sampleCount >= 30,
      coldP95Within2500Ms:
        disabledCold.usableComposerMs.p95 <= 2_500 &&
        chatUnavailableCold.usableComposerMs.p95 <= 2_500,
      warmP95Within1500Ms:
        disabledWarm.usableComposerMs.p95 <= 1_500 &&
        chatUnavailableWarm.usableComposerMs.p95 <= 1_500,
      addedColdP95FromUnavailableEnvWithin150Ms: addedColdP95Ms <= 150,
      addedWarmP95FromUnavailableEnvWithin150Ms: addedWarmP95Ms <= 150,
      zeroOptionalHostTrafficOnChatOnlyLoads:
        chatOnlyOptionalHostRequests === 0,
      boundedRetriesWhenWorkspaceRequested:
        boundedRetryWindowCheck?.boundedWithinFourTotalAttempts === true &&
        boundedRetryWindowCheck.zeroStreamsOnFailedOpens,
      nothingMoreAskedOnTabReturn:
        boundedRetryWindowCheck?.requestsAfterTabReturns === 0 &&
        whenDown !== undefined &&
        Object.values(whenDown).every((requests) => requests === 0) &&
        whenItFails?.onTabReturns === 0 &&
        whenItFails.onTabReturnsWithActivityOpen === 0,
      // Once each, so the zeros above are about a page that does ask.
      failedTerminalListAskedOnLoadingAndOpeningOnly:
        whenItFails?.onLoading === 1 && whenItFails.onOpeningActivity === 1,
      chatUsableWhileWorkspaceHostHangs:
        hangingHost.length === HANGING_HOST_PAIRS &&
        hangingHostUsable.cold.p50 <= 2_500 &&
        hangingHostUsable.warm.p50 <= 1_500,
      firstSendSeparatedFromFirstModelToken:
        chatUnavailableCold.firstModelTokenFromSendMs.p50 >=
        chatUnavailableCold.firstSuccessfulSendMs.p50 + 80,
      zeroMemoryLimitFailuresInLocalSuite:
        memoryLimitFailures.pageErrors === 0 &&
        memoryLimitFailures.serverErrorResponses === 0,
      directRoutesMeasured: Boolean(directRoutes?.apiCalls.length),
      everythingFinished: unfinished.length === 0,
    }
    const missed = Object.entries(localBroadbandGates)
      .filter(([, met]) => !met)
      .map(([name]) => name)
    const browserName = `Firefox ${browserVersion}`

    const report = {
      format: 'rustyweb.rw02-b05-measurements/1',
      specRevision: 'RW-3.0',
      release: 'RW02',
      gate: 'B05',
      recordedAt: new Date().toISOString(),
      frozenEnvironment: {
        browserEngine: 'firefox',
        browserBuild: `${browserName} (${browserChannel})`,
        browserExecutablePath: executablePath,
        viewport: { width: 1440, height: 900 },
        hostPlatform: `${platform()} ${release()} (${arch()})`,
        cpuModel: cpus()[0]?.model ?? 'unknown',
        cpuLogicalCores: cpus().length,
        hostTotalMemoryBytes: totalmem(),
        region: 'local-loopback-controlled-broadband-proxy',
        throttlingProfile: PROFILE,
        buildArtifacts: buildDigests,
      },
      summary: {
        pairsPerCondition: pairs,
        totalMeasuredNavigations: samples.length,
        conditionOrderPolicy:
          'position rotation (pairIndex - 1) % 3, reversed on alternate 3-pair cycles: all 6 orders every 6 pairs, so each condition takes each position equally often',
        conditionOrders,
        memoryLimitFailures,
        addedUsableComposerP95FromUnavailableOptionalEnvMs: {
          cold: addedColdP95Ms,
          warm: addedWarmP95Ms,
        },
        chatOnlyOptionalHostRequestCount: chatOnlyOptionalHostRequests,
        chatOnlyTabReturnCheck,
        hangingHostUsableComposerMs: hangingHostUsable,
        unfinished,
        conditions: {
          workspace_disabled: {
            cold: disabledCold,
            warm: disabledWarm,
          },
          chat_only_unavailable_env: {
            cold: chatUnavailableCold,
            warm: chatUnavailableWarm,
          },
          workspace_requested_unavailable_env: {
            cold: wsRequestedCold,
            warm: wsRequestedWarm,
            full32sForegroundRetryWindowVerification: boundedRetryWindowCheck,
          },
        },
      },
      directRoutes,
      gateEvaluation: {
        // Everything here ran on this computer. What B05 asks of the deployed edge is below, and open.
        localGatesPass: missed.length === 0,
        missed,
        checks: {
          ...localBroadbandGates,
          deployedEdgeProfiled: false,
          liveCloudflareWorkerEdgeMemoryTelemetryCaptured: false,
        },
        edgeMemoryGateStatus: 'open_missing_live_cloudflare_worker_telemetry',
        edgeMemoryGateNote: `${samples.length} loads of the local production build in ${browserName}: ${memoryLimitFailures.pageErrors} page errors naming memory, ${memoryLimitFailures.serverErrorResponses} 5xx answers from the UI server, and ${chatOnlyOptionalHostRequests} requests to the optional host on chat-only loads. Peak memory at the deployed Cloudflare Worker was not measured, and per ACCEPTANCE.md ("Missing edge telemetry leaves the memory gate open.") that gate stays open.`,
      },
      samples,
    }

    mkdirSync(dirname(outputPath), { recursive: true })
    writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')

    console.log(
      JSON.stringify(
        {
          outputPath,
          pairsPerCondition: pairs,
          totalMeasuredNavigations: samples.length,
          disabledColdP50P95Max: [
            disabledCold.usableComposerMs.p50,
            disabledCold.usableComposerMs.p95,
            disabledCold.usableComposerMs.max,
          ],
          disabledWarmP50P95Max: [
            disabledWarm.usableComposerMs.p50,
            disabledWarm.usableComposerMs.p95,
            disabledWarm.usableComposerMs.max,
          ],
          chatUnavailableColdP50P95Max: [
            chatUnavailableCold.usableComposerMs.p50,
            chatUnavailableCold.usableComposerMs.p95,
            chatUnavailableCold.usableComposerMs.max,
          ],
          chatUnavailableWarmP50P95Max: [
            chatUnavailableWarm.usableComposerMs.p50,
            chatUnavailableWarm.usableComposerMs.p95,
            chatUnavailableWarm.usableComposerMs.max,
          ],
          wsRequestedColdP50P95Max: [
            wsRequestedCold.usableComposerMs.p50,
            wsRequestedCold.usableComposerMs.p95,
            wsRequestedCold.usableComposerMs.max,
          ],
          addedColdP95Ms,
          addedWarmP95Ms,
          chatOnlyOptionalHostRequests,
          boundedRetryWindowCheck,
          chatOnlyTabReturnCheck,
          directApiCallsP50Ms: directRoutes?.apiCalls.map(({ call, ms }) => [
            call,
            ms.edgeStandIn.p50,
            ms.appServer.p50,
            ms.backend.p50,
          ]),
          unfinished,
          checks: localBroadbandGates,
        },
        null,
        2,
      ),
    )
    if (missed.length > 0) {
      console.error(`[rw02-b05] missed: ${missed.join(', ')}`)
      process.exitCode = 1
    }
  } finally {
    process.off('SIGINT', onSignal)
    process.off('SIGTERM', onSignal)
    await cleanupAll()
  }
}

await main()
