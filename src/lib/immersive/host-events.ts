// SOURCING: crypto.getRandomValues (opaque refs), events.ts (every envelope is
// parsed before it leaves), theorem/client's TERMINAL_RUN_EVENTS (the run
// stream's terminal events, read the way runtime.tsx `tailRun` reads them) and
// theorem/xanadu-expansion's ExpansionOutcome (C1). CONTRACTS.md C5: "the
// envelope ... is produced by a thin host adapter". This is that adapter's
// fold: the host feeds it what its existing producers already give it (an
// expansion's outcome, a run's events, a settled message, a readback) and it
// answers with envelopes. It subscribes to nothing and calls nothing.
//
// What it guarantees:
// - One adapter is one workspace. `seq` starts at 1 in each epoch and rises by
//   one per envelope, in the order the host fed them.
// - No real ID leaves it. Thread, branch, message, run and operation IDs are
//   swapped for refs minted here (128 random bits); `resolve` maps one back,
//   for the host only. A ref is stable for the adapter's life, across epochs,
//   so a projection rebuilt from a replay names the same things.
// - A live expansion is the person's: `origin: 'user'` with its operation ref.
//   A run's status is the agent's, caused by the operation that dispatched it
//   when the adapter saw that dispatch. A readback is `replay`, which a
//   projector folds but never turns into an intent.
// - Feeding the same thing twice says it once: an expansion per operation, a
//   run event per run `seq`, a status per change, a settle per message.
import type { Theorem } from '@theoremharness/sdk'
import { TERMINAL_RUN_EVENTS } from '@/lib/theorem/client'
import type { ExpansionOutcome } from '@/lib/theorem/xanadu-expansion'
import { parseImmersiveEvent } from './events'
import type {
  ImmersiveEvent,
  ImmersiveEventKind,
  ImmersiveEventOrigin,
} from './events'
import type { RunStatus } from './work-projection'

/** What a ref stands for. Only the host reads this back. */
export type HostRefRole =
  'workspace' | 'operation' | 'branch' | 'message' | 'run'

export interface HostRef {
  role: HostRefRole
  id: string
}

/** What the host read back from the owners, to replay into a fresh projection. */
export interface HostReadback {
  branches?: ReadonlyArray<{ branchId: string }>
  messages?: ReadonlyArray<{
    messageId: string
    branchId?: string
    role: 'user' | 'assistant'
    /** An assistant message that finished; a person's message is admitted once persisted. */
    settled: boolean
  }>
  /** A run's snapshot status as Theorem reports it (`RunSnapshot.status`). */
  runs?: ReadonlyArray<{ runId: string; status: string }>
}

/** One event of a run's stream (`Theorem.RunEvent`), as much of it as the adapter reads. */
export type HostRunEvent = Pick<
  Theorem.RunEvent,
  'seq' | 'sourceEventType' | 'payload'
>

export interface HostEventAdapterOptions {
  /** The epoch to start in; 0 when absent. */
  epoch?: number
  /** Mints a ref. Defaults to 128 random bits; a test may pass a deterministic one. */
  mint?: () => string
}

export interface HostEventAdapter {
  /** The opaque handle of this adapter's workspace, as every envelope names it. */
  readonly workspace: string
  epoch: () => number
  /** Starts a new epoch; the next envelope is `seq` 1 in it. Refs are kept. */
  nextEpoch: () => number
  /** A dispatched expansion: `branch.created` and `message.admitted`, the person's. A pending one says nothing. */
  expansion: (outcome: ExpansionOutcome) => ReadonlyArray<ImmersiveEvent>
  /** One event of a run's stream: `run.status` when the status changes, `message.settled` when the reply finishes. */
  runEvent: (
    runId: string,
    event: HostRunEvent,
  ) => ReadonlyArray<ImmersiveEvent>
  /** A message that settled, read from its owner. */
  settled: (message: {
    messageId: string
    branchId?: string
    runId?: string
  }) => ReadonlyArray<ImmersiveEvent>
  /** A readback, as `replay` envelopes: what happened, never a request for more. */
  replay: (readback: HostReadback) => ReadonlyArray<ImmersiveEvent>
  /** Host only: what a ref stands for. */
  resolve: (ref: string) => HostRef | undefined
}

/** 128 bits from the platform's CSPRNG, as hex; derived from nothing. */
export function mintEventRef(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return `ref-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
}

/**
 * A run snapshot's status as the projection's `RunStatus`, or null when it
 * names none of them. The spellings are the ones runtime.tsx reads.
 */
export function runStatusOf(status: string): RunStatus | null {
  const normalized = status.trim().toLowerCase().replaceAll('_', '-')
  switch (normalized) {
    case 'pending':
    case 'queued':
      return 'pending'
    case 'running':
      return 'running'
    case 'waiting-on-user':
      return 'waiting-on-user'
    case 'completed':
    case 'complete':
    case 'closed':
      return 'completed'
    case 'failed':
    case 'interrupted':
    case 'error':
      return 'failed'
    case 'cancelled':
    case 'canceled':
      return 'cancelled'
    default:
      return null
  }
}

interface RunTrack {
  /** The highest stream `seq` read. */
  seq: number
  status?: RunStatus
  /** The persisted assistant message, once the stream named it. */
  message?: string
  interrupted: boolean
}

export function createHostEventAdapter(
  options: HostEventAdapterOptions = {},
): HostEventAdapter {
  const mint = options.mint ?? mintEventRef
  let epoch = options.epoch ?? 0
  if (!Number.isSafeInteger(epoch) || epoch < 0)
    throw new TypeError('An epoch is a non-negative integer.')
  let seq = 0
  const refs = new Map<string, string>()
  const ids = new Map<string, HostRef>()
  const expanded = new Set<string>()
  /** The operation that dispatched a run, by run ID. */
  const causes = new Map<string, string>()
  const runs = new Map<string, RunTrack>()
  const settledMessages = new Set<string>()

  const ref = (role: HostRefRole, id: string): string => {
    const key = `${role}\u0000${id}`
    const known = refs.get(key)
    if (known) return known
    for (let attempt = 0; attempt < 8; attempt++) {
      const minted = mint()
      if (!ids.has(minted)) {
        refs.set(key, minted)
        ids.set(minted, Object.freeze({ role, id }))
        return minted
      }
    }
    throw new Error('The event ref mint returned no fresh ref.')
  }
  const workspace = ref('workspace', 'workspace')

  /** Seals one envelope: the next `seq`, parsed as any reader parses it. A failure is the adapter's bug. */
  const envelope = (
    kind: ImmersiveEventKind,
    origin: ImmersiveEventOrigin,
    fields: {
      refs: Record<string, string>
      data?: Record<string, string | number | boolean | null>
      operationId?: string
      causationId?: string
    },
  ): ImmersiveEvent => {
    const parsed = parseImmersiveEvent({
      v: 1,
      workspace,
      epoch,
      seq: seq + 1,
      kind,
      origin,
      ...(fields.operationId !== undefined && {
        operationId: fields.operationId,
      }),
      ...(fields.causationId !== undefined && {
        causationId: fields.causationId,
      }),
      refs: fields.refs,
      data: fields.data ?? {},
    })
    if (!parsed.ok)
      throw new Error(
        `The host built an invalid ${kind} envelope: ${parsed.issues.join('; ')}`,
      )
    seq += 1
    return parsed.event
  }

  const track = (runId: string): RunTrack => {
    let run = runs.get(runId)
    if (!run) {
      run = { seq: 0, interrupted: false }
      runs.set(runId, run)
    }
    return run
  }

  const statusEvent = (
    runId: string,
    status: RunStatus,
    origin: ImmersiveEventOrigin,
  ): ImmersiveEvent | null => {
    const run = track(runId)
    if (run.status === status) return null
    run.status = status
    const cause = causes.get(runId)
    return envelope('run.status', origin, {
      refs: { run: ref('run', runId) },
      data: { status },
      ...(cause !== undefined && { causationId: cause }),
    })
  }

  const settleEvent = (
    message: { messageId: string; branchId?: string; runId?: string },
    origin: ImmersiveEventOrigin,
  ): ImmersiveEvent | null => {
    if (settledMessages.has(message.messageId)) return null
    settledMessages.add(message.messageId)
    const cause =
      message.runId === undefined ? undefined : causes.get(message.runId)
    return envelope('message.settled', origin, {
      refs: {
        message: ref('message', message.messageId),
        ...(message.branchId !== undefined && {
          branch: ref('branch', message.branchId),
        }),
        ...(message.runId !== undefined && { run: ref('run', message.runId) }),
      },
      ...(cause !== undefined && { causationId: cause }),
    })
  }

  const present = (events: Array<ImmersiveEvent | null>) =>
    Object.freeze(
      events.filter((event): event is ImmersiveEvent => event !== null),
    )

  const expansion = (
    outcome: ExpansionOutcome,
  ): ReadonlyArray<ImmersiveEvent> => {
    if (outcome.status !== 'dispatched') return present([])
    const { record } = outcome
    if (expanded.has(record.operationId)) return present([])
    expanded.add(record.operationId)
    const operation = ref('operation', record.operationId)
    causes.set(record.runId, operation)
    const branch = ref('branch', record.branchId)
    const placement = record.placement
      ? {
          surface: record.placement.surface,
          ...(record.placement.slot !== undefined && {
            slot: record.placement.slot,
          }),
        }
      : undefined
    return present([
      envelope('branch.created', 'user', {
        refs: { branch },
        data: placement,
        operationId: operation,
      }),
      envelope('message.admitted', 'user', {
        refs: {
          message: ref('message', record.messageId),
          branch,
          run: ref('run', record.runId),
        },
        operationId: operation,
      }),
    ])
  }

  const runEvent = (
    runId: string,
    event: HostRunEvent,
  ): ReadonlyArray<ImmersiveEvent> => {
    const run = track(runId)
    if (event.seq <= run.seq) return present([])
    run.seq = event.seq
    const type = event.sourceEventType
    if (type === 'CHAT.MESSAGE.PERSISTED') {
      const saved = event.payload as { messageId?: unknown; role?: unknown }
      if (saved.role === 'assistant' && typeof saved.messageId === 'string')
        run.message = saved.messageId
    }
    if (type === 'OUTCOME.RECORDED' && event.payload.interrupted != null)
      run.interrupted = true
    if (!TERMINAL_RUN_EVENTS.has(type))
      return present([statusEvent(runId, 'running', 'agent')])
    const status: RunStatus =
      type === 'RUN.CANCELLED'
        ? 'cancelled'
        : type === 'RUN.FAILED' || run.interrupted
          ? 'failed'
          : 'completed'
    return present([
      statusEvent(runId, status, 'agent'),
      status === 'completed' && run.message !== undefined
        ? settleEvent({ messageId: run.message, runId }, 'agent')
        : null,
    ])
  }

  const replay = (readback: HostReadback): ReadonlyArray<ImmersiveEvent> => {
    const events: Array<ImmersiveEvent | null> = []
    for (const { branchId } of readback.branches ?? [])
      events.push(
        envelope('branch.created', 'replay', {
          refs: { branch: ref('branch', branchId) },
        }),
      )
    for (const message of readback.messages ?? []) {
      if (message.role === 'user') {
        events.push(
          envelope('message.admitted', 'replay', {
            refs: {
              message: ref('message', message.messageId),
              ...(message.branchId !== undefined && {
                branch: ref('branch', message.branchId),
              }),
            },
          }),
        )
      } else if (message.settled) {
        events.push(settleEvent(message, 'replay'))
      }
    }
    for (const { runId, status } of readback.runs ?? []) {
      const read = runStatusOf(status)
      if (read) events.push(statusEvent(runId, read, 'replay'))
    }
    return present(events)
  }

  return {
    workspace,
    epoch: () => epoch,
    nextEpoch: () => {
      epoch += 1
      seq = 0
      return epoch
    },
    expansion,
    runEvent,
    settled: (message) => present([settleEvent(message, 'agent')]),
    replay,
    resolve: (handle) => ids.get(handle),
  }
}
