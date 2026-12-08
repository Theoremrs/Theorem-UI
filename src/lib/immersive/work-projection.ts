// SOURCING: zod (each kind's refs and data are read through a schema). The
// visitor's work as an immersive scene may see it (CONTRACTS.md C5): derived
// only from `theorem.immersive-events/1` envelopes, holding nothing but the
// host's opaque refs and counts. Run statuses are the kebab-case `RunStatus`
// of Theorem's mobile-kernel-contract (crates/mobile-kernel-contract/src/
// run_event.rs). It is never a source of truth: the thread, branch, run and
// artifact owners are, and a snapshot from them replaces it.
import { z } from 'zod'
import { deepFreeze } from './bounds'
import { createEventProjector } from './events'
import type { EventProjector, ImmersiveEvent, IntentBinding } from './events'

export const RUN_STATUSES = [
  'pending',
  'running',
  'waiting-on-user',
  'completed',
  'failed',
  'cancelled',
] as const
export type RunStatus = (typeof RUN_STATUSES)[number]

/** One run's status, from the latest event that named it. */
export interface RunReading {
  status: RunStatus
  epoch: number
  seq: number
}

/** What is known of one message: admitted (a person's) and settled (finished). Neither ever reverts. */
export interface MessageReading {
  admitted: boolean
  settled: boolean
}

export interface VisitorWorkProjection {
  v: 1
  /** Branch refs in the order they were created. */
  branches: ReadonlyArray<string>
  messages: Readonly<Record<string, Readonly<MessageReading>>>
  runs: Readonly<Record<string, Readonly<RunReading>>>
  artifact: Readonly<{ changes: number; lastRevision: string | null }>
  selectedObject: string | null
  /** Envelopes whose kind-specific refs or data this projection could not read; they changed nothing else. */
  unreadable: number
}

export const EMPTY_VISITOR_WORK: VisitorWorkProjection = deepFreeze({
  v: 1,
  branches: [],
  messages: {},
  runs: {},
  artifact: { changes: 0, lastRevision: null },
  selectedObject: null,
  unreadable: 0,
})

const ref = z.string()
const payloads = {
  'branch.created': z.object({ refs: z.object({ branch: ref }) }),
  'message.admitted': z.object({ refs: z.object({ message: ref }) }),
  'message.settled': z.object({ refs: z.object({ message: ref }) }),
  'run.status': z.object({
    refs: z.object({ run: ref }),
    data: z.object({ status: z.enum(RUN_STATUSES) }),
  }),
  'artifact.changed': z.object({
    refs: z.object({ artifact: ref, revision: ref.optional() }),
  }),
  /** No `object` ref clears the selection. */
  'object.selected': z.object({ refs: z.object({ object: ref.optional() }) }),
} as const

const own = <T>(
  record: Readonly<Record<string, T>>,
  key: string,
): T | undefined => (Object.hasOwn(record, key) ? record[key] : undefined)

const unreadable = (state: VisitorWorkProjection): VisitorWorkProjection => ({
  ...state,
  unreadable: state.unreadable + 1,
})

const later = (
  a: { epoch: number; seq: number },
  b: { epoch: number; seq: number },
) => a.epoch > b.epoch || (a.epoch === b.epoch && a.seq > b.seq)

const markMessage = (
  state: VisitorWorkProjection,
  message: string,
  flag: keyof MessageReading,
): VisitorWorkProjection => {
  const previous = own(state.messages, message) ?? {
    admitted: false,
    settled: false,
  }
  if (previous[flag]) return state
  return {
    ...state,
    messages: { ...state.messages, [message]: { ...previous, [flag]: true } },
  }
}

/**
 * Folds one envelope into the visitor's work. Pure: it returns a new object
 * (sharing unchanged parts) and never mutates its arguments. Replayed events
 * fold exactly as live ones; whether an event asks for work is not its concern.
 */
export function reduceVisitorWork(
  state: VisitorWorkProjection,
  event: ImmersiveEvent,
): VisitorWorkProjection {
  switch (event.kind) {
    case 'branch.created': {
      const read = payloads[event.kind].safeParse(event)
      if (!read.success) return unreadable(state)
      const { branch } = read.data.refs
      return state.branches.includes(branch)
        ? state
        : { ...state, branches: [...state.branches, branch] }
    }
    case 'message.admitted': {
      const read = payloads[event.kind].safeParse(event)
      return read.success
        ? markMessage(state, read.data.refs.message, 'admitted')
        : unreadable(state)
    }
    case 'message.settled': {
      const read = payloads[event.kind].safeParse(event)
      return read.success
        ? markMessage(state, read.data.refs.message, 'settled')
        : unreadable(state)
    }
    case 'run.status': {
      const read = payloads[event.kind].safeParse(event)
      if (!read.success) return unreadable(state)
      const run = read.data.refs.run
      const next: RunReading = {
        status: read.data.data.status,
        epoch: event.epoch,
        seq: event.seq,
      }
      const previous = own(state.runs, run)
      if (previous && !later(next, previous)) return state
      return { ...state, runs: { ...state.runs, [run]: next } }
    }
    case 'artifact.changed': {
      const read = payloads[event.kind].safeParse(event)
      if (!read.success) return unreadable(state)
      return {
        ...state,
        artifact: {
          changes: state.artifact.changes + 1,
          lastRevision: read.data.refs.revision ?? state.artifact.lastRevision,
        },
      }
    }
    case 'object.selected': {
      const read = payloads[event.kind].safeParse(event)
      if (!read.success) return unreadable(state)
      const selectedObject = read.data.refs.object ?? null
      return selectedObject === state.selectedObject
        ? state
        : { ...state, selectedObject }
    }
  }
}

/** The counts an ending reads (ending.ts). */
export interface WorkMetrics {
  branches: number
  admitted: number
  settled: number
  runs: number
  artifactChanges: number
}

export function workMetrics(work: VisitorWorkProjection): WorkMetrics {
  const messages = Object.values(work.messages)
  return {
    branches: work.branches.length,
    admitted: messages.filter((message) => message.admitted).length,
    settled: messages.filter((message) => message.settled).length,
    runs: Object.keys(work.runs).length,
    artifactChanges: work.artifact.changes,
  }
}

/** The run statuses present now, each once. */
export function runStatuses(
  work: VisitorWorkProjection,
): ReadonlySet<RunStatus> {
  return new Set(Object.values(work.runs).map((run) => run.status))
}

/** A projector of one workspace's visitor work. */
export function createVisitorWorkProjector<TIntent = never>(options: {
  workspace: string
  maxHeld?: number
  intents?: IntentBinding<TIntent>
}): EventProjector<VisitorWorkProjection, TIntent> {
  return createEventProjector<VisitorWorkProjection, TIntent>({
    ...options,
    reduce: reduceVisitorWork,
    initial: EMPTY_VISITOR_WORK,
  })
}
