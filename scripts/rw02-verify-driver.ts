#!/usr/bin/env bun
// Real product-backed RW02 observation driver for `checks/verify.py --group environment`.
//
// Reads stimulus JSONL records from stdin (`id`, `group`, `gate`, `input`, `inputSha256`)
// emitted by `python3 -B checks/verify.py --inputs --group environment`, drives the real
// Theorem-UI `readEnvironmentReadiness`, `createSharedEnvironmentPool`, `createSharedLivePool`,
// and `connectTerminalHost` modules with a deterministic clock, and emits normalized
// `{"id","inputSha256","observed":[workspaceOpenCount, startedLiveStreams]}` JSONL rows.
//
// Never reads `cases.json`, `expected`, `negative`, or `verify.py`.

import type { TheoremClient } from '@theoremharness/sdk'
import {
  connectTerminalHost,
  createSharedEnvironmentPool,
  createSharedLivePool,
  resetSharedEnvironmentPools,
} from '../src/lib/workbench/environment/connect'
import type { SharedLiveStream } from '../src/lib/workbench/environment/connect'
import {
  readEnvironmentReadiness,
  resolveAccountScope,
  resolveAuthorityEpoch,
} from '../src/lib/workbench/environment/readiness'
import type {
  SessionBootstrapLike,
  WorkspaceAuthorityScope,
} from '../src/lib/workbench/environment/readiness'
import { HttpError, op, stubHost } from '../src/lib/workbench/environment/test-host'
import type { RetryClock } from '../src/lib/workbench/environment/workspace-recovery'

interface EnvironmentStimulus {
  intent: boolean
  host: 'none' | 'legacy' | 'configured'
  script: ReadonlyArray<'permanent' | 'transient' | 'ok'>
}

interface StimulusEnvelope {
  id: string
  group: string
  gate: string
  inputSha256: string
  input: EnvironmentStimulus
}

interface ScheduledTimer {
  id: number
  dueAt: number
  fn: () => void
}

function createDriverClock() {
  let nowMs = 0
  let nextId = 1
  const timers = new Map<number, ScheduledTimer>()

  const clock: RetryClock = {
    now: () => nowMs,
    setTimeout: (fn, ms) => {
      const id = nextId++
      timers.set(id, { id, dueAt: nowMs + Math.max(0, ms), fn })
      return id as unknown as ReturnType<typeof setTimeout>
    },
    clearTimeout: (rawId) => {
      timers.delete(rawId as unknown as number)
    },
    random: () => 0.5,
  }

  async function flushMicrotasks(rounds = 8) {
    for (let i = 0; i < rounds; i += 1) {
      await Promise.resolve()
    }
  }

  async function advanceWindow(windowMs: number) {
    const end = nowMs + windowMs
    await flushMicrotasks()
    while (true) {
      let earliest: ScheduledTimer | undefined
      for (const t of timers.values()) {
        if (t.dueAt <= end && (!earliest || t.dueAt < earliest.dueAt)) {
          earliest = t
        }
      }
      if (!earliest) break
      timers.delete(earliest.id)
      nowMs = earliest.dueAt
      earliest.fn()
      await flushMicrotasks()
    }
    nowMs = end
    await flushMicrotasks()
  }

  return { clock, advanceWindow, flushMicrotasks }
}

function bootstrapPayloadForHost(
  hostMode: EnvironmentStimulus['host'],
): SessionBootstrapLike {
  if (hostMode === 'none') {
    return {
      csrfToken: 'csrf-verify-none',
      tenantId: 'tenant-verify',
      principalId: 'principal-verify',
      authorityEpoch: 'env-epoch:verify-none',
      environment: {
        status: 'unconfigured',
        exempt: true,
        workspaceHostConfigured: false,
        canOpenWorkspace: false,
        sharedCodeModeAvailable: true,
        authorityEpoch: 'env-epoch:verify-none',
      },
    }
  }
  if (hostMode === 'legacy') {
    // Legacy server without additive `environment` readiness summary.
    return {
      csrfToken: 'csrf-verify-legacy',
      tenantId: 'tenant-verify',
      principalId: 'principal-verify',
    }
  }
  return {
    csrfToken: 'csrf-verify-configured',
    tenantId: 'tenant-verify',
    principalId: 'principal-verify',
    authorityEpoch: 'env-epoch:verify-configured',
    environment: {
      status: 'ready',
      exempt: false,
      workspaceHostConfigured: true,
      canOpenWorkspace: true,
      sharedCodeModeAvailable: true,
      authorityEpoch: 'env-epoch:verify-configured',
    },
  }
}

async function runEnvironmentCase(
  stimulus: EnvironmentStimulus,
): Promise<[number, number]> {
  resetSharedEnvironmentPools()
  const driverClock = createDriverClock()
  const boot = bootstrapPayloadForHost(stimulus.host)

  let workspaceOpenCount = 0
  let startedLiveStreams = 0

  const livePool = createSharedLivePool<TheoremClient>(() => {
    let state: 'connecting' | 'open' | 'closed' = 'closed'
    const stateListeners = new Set<
      (next: 'connecting' | 'open' | 'closed') => void
    >()
    const stream: SharedLiveStream = {
      get state() {
        return state
      },
      on: () => () => {},
      onAny: () => () => {},
      onResync: () => () => {},
      onState(listener) {
        const fn = listener as (next: 'connecting' | 'open' | 'closed') => void
        stateListeners.add(fn)
        return () => void stateListeners.delete(fn)
      },
      async start() {
        startedLiveStreams += 1
        state = 'open'
        for (const fn of [...stateListeners]) fn('open')
      },
      close() {
        state = 'closed'
        for (const fn of [...stateListeners]) fn('closed')
      },
    }
    return stream
  })

  const envPool = createSharedEnvironmentPool<TheoremClient>(livePool)
  const queue = [...stimulus.script]
  const host = stubHost([op('workspace.files.list'), op('terminal.open')])
  host.on('open', () => {
    workspaceOpenCount += 1
    const step = queue.shift() ?? 'transient'
    if (step === 'ok') {
      return { workspace_id: 'ws-verify', active: true, durable: true }
    }
    if (step === 'permanent') {
      throw new HttpError(404, {
        code: 'not_found',
        detail: 'Workspace host unavailable permanently',
      })
    }
    throw new HttpError(503, {
      code: 'environment_host_unavailable',
      detail: 'Workspace host temporarily unavailable',
    })
  })

  // Without foreground workspace intent, chat-only sessions read bootstrap readiness and never open workspaces.
  if (!stimulus.intent) {
    readEnvironmentReadiness(boot)
    await driverClock.advanceWindow(60_000)
    return [workspaceOpenCount, startedLiveStreams]
  }

  // With foreground intent, two concurrent workbench consumers (editor + terminal host) mount for the workspace.
  const scope: WorkspaceAuthorityScope = {
    account: resolveAccountScope(boot),
    workspaceId: 'ws-verify',
    authorityEpoch: resolveAuthorityEpoch(boot),
  }

  const mountA = envPool.acquire({
    workspaceId: 'ws-verify',
    scope,
    initialBootstrap: boot,
    bootstrap: async () => boot,
    createClient: () => host.client as unknown as TheoremClient,
    retryOptions: { clock: driverClock.clock },
  })
  const mountB = envPool.acquire({
    workspaceId: 'ws-verify',
    scope,
    initialBootstrap: boot,
    bootstrap: async () => boot,
    createClient: () => host.client as unknown as TheoremClient,
    retryOptions: { clock: driverClock.clock },
  })

  const liveLeaseA = mountA.acquireLive()
  const terminalB = connectTerminalHost(mountB, { livePool })

  await driverClock.advanceWindow(60_000)

  terminalB.stop()
  liveLeaseA.release()
  mountA.dispose()
  mountB.dispose()
  envPool.clear()

  return [workspaceOpenCount, startedLiveStreams]
}

async function main() {
  const inputFlagIdx = process.argv.indexOf('--input')
  const inputPath =
    inputFlagIdx >= 0 ? process.argv[inputFlagIdx + 1] : undefined
  const stdinText = inputPath
    ? await Bun.file(inputPath).text()
    : await new Response(Bun.stdin.stream()).text()
  const lines = stdinText
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

  for (const line of lines) {
    const envelope = JSON.parse(line) as StimulusEnvelope
    if (envelope.group !== 'environment') {
      throw new Error(`Unsupported stimulus group: ${envelope.group}`)
    }
    const observed = await runEnvironmentCase(envelope.input)
    process.stdout.write(
      `${JSON.stringify({
        id: envelope.id,
        inputSha256: envelope.inputSha256,
        observed,
      })}\n`,
    )
  }
}

await main()
