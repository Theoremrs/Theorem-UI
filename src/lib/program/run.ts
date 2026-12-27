// SOURCING: @theoremharness/sdk programs.startRun and programs.followRun (the durable
// run-event log and its SSE stream, adopted as-is). Liveness shown on the canvas is what
// these events said; nothing here simulates a node. A stream ends with one of two closing
// frames: the run settled, or the server lost sight of it and says where to read on from.
import { TheoremError } from '@theoremharness/sdk'
import { describeError, hasStatus, mutate, theorem } from '@/lib/theorem/client'
import { NativeToolError } from '@/lib/theorem/native'
import { approveProposal, loadRunReceipt, resumeRun, runResult } from './api'
import type { ProgramAuthorization } from './api'
import type { ProgramDefinition } from './contracts'
import { isFailedRun, isLiveRun, outcomeWords } from './media-contracts'
import { sameDocument, useProgramDoc } from './store'
import type { LiveRunEvent } from './store'

export type Settlement = {
  status?: string
  code?: string | null
  message?: string | null
}

const STREAM_TIMEOUT_SECONDS = 24 * 60 * 60
/** How long to leave a server at its limit before asking it the same thing again. */
const BUSY_WAITS_MS = [500, 1000, 2000, 4000]
const RECONNECT_MS = 1000
/** Modest interval for polling run_result progress while a long node runs. */
export const RUN_PROGRESS_POLL = { live: 3000 }

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

/** Asks again while Theorem says it is too busy to answer, then lets the refusal through. */
async function whenFree<T>(ask: () => Promise<T>): Promise<T> {
  for (const wait of BUSY_WAITS_MS) {
    try {
      return await ask()
    } catch (error) {
      if (!hasStatus(error, 429, 503)) throw error
      await pause(wait)
    }
  }
  return ask()
}

let following: AbortController | undefined
/** Counts runs started here, so a late answer to an older start leaves the newer one. */
let latestStart = 0

/** Stops watching a run. The run goes on in Theorem; cancelling it is cancelRun. */
export function stopFollowing() {
  following?.abort()
  following = undefined
}

/** Reads a run's durable events until it settles, handing each one on. */
export async function followRunEvents(
  runId: string,
  signal: AbortSignal,
  onEvent: (event: LiveRunEvent) => void,
): Promise<Settlement | undefined> {
  let cursor: number | undefined
  for (;;) {
    const asked = cursor
    const stream = await theorem().programs.followRun(
      { runId, cursor },
      { abortSignal: signal, timeoutInSeconds: STREAM_TIMEOUT_SECONDS },
    )
    let gap:
      | { next_cursor: number; message: string; code?: string }
      | undefined
    for await (const frame of stream) {
      if ('sequence' in frame) {
        cursor = frame.sequence
        onEvent(frame)
      } else if ('settlement' in frame)
        // An interrupted run has no settlement of its own, only the frame's status.
        return (
          frame.settlement ??
          ('status' in frame ? { status: frame.status } : undefined)
        )
      else {
        gap = frame
        break
      }
    }
    if (signal.aborted) return undefined
    if (gap) {
      // A quiet node (such as a long render reporting progress via run_result)
      // can hit stream_idle_timeout repeatedly without advancing the cursor.
      // Check the durable record before reconnecting instead of giving up.
      if (
        gap.code === 'stream_idle_timeout' &&
        gap.next_cursor === (asked ?? 0)
      ) {
        cursor = gap.next_cursor
      } else {
        // The run goes on unseen. Read on from where the server stopped, unless the last
        // read brought nothing new: then the server's own words are the answer.
        if (gap.next_cursor === asked) throw new Error(gap.message)
        cursor = gap.next_cursor
        continue
      }
    }
    // Cut before its closing frame, or closed on stream_idle_timeout with no
    // new events. That says nothing about the run, so its record does.
    const record = await whenFree(() => runResult(runId))
    if (!isLiveRun(record.status))
      return record.settlement ?? { status: record.status }
    await pause(RECONNECT_MS)
    signal.throwIfAborted()
  }
}

const followToEnd = async (runId: string, signal: AbortSignal) => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const poller = new AbortController()
  const stopped = () => poller.signal.aborted || signal.aborted
  const pollProgress = async () => {
    if (stopped()) return
    try {
      const record = await runResult(runId)
      if (stopped()) return
      if (isLiveRun(record.status)) {
        useProgramDoc.getState().setRunProgress(record.progress ?? null)
      } else {
        useProgramDoc.getState().setRunProgress(null)
        poller.abort()
        return
      }
    } catch {
      // Transient read failures leave event streaming untouched.
    }
    if (!stopped()) {
      timer = setTimeout(() => void pollProgress(), RUN_PROGRESS_POLL.live)
    }
  }
  timer = setTimeout(() => void pollProgress(), RUN_PROGRESS_POLL.live)
  try {
    return await followRunEvents(runId, signal, (event) =>
      useProgramDoc.getState().runEvent(event),
    )
  } finally {
    poller.abort()
    clearTimeout(timer)
    useProgramDoc.getState().setRunProgress(null)
  }
}

/** The open graph's own pins and tweaks, which a run of it takes. */
export function openRunOptions() {
  const { layout, tweaks } = useProgramDoc.getState()
  return { pinned_nodes: layout.pins ?? {}, tweaks }
}

/**
 * A person's approval, turned into what a run is admitted with. The canvas and chat both
 * make this call and then start the run with its answer.
 */
export async function authorizationFrom(
  proposalId: string,
  expiresAtMs?: number,
): Promise<ProgramAuthorization> {
  const approved = await approveProposal(proposalId, expiresAtMs)
  return {
    approval_receipt_id: approved.approval_receipt_id,
    agency_proposal_id: proposalId,
  }
}

/** The open graph as it is now, so a start that waits still runs this one and no other. */
export function openGraph() {
  const { program, nodeId } = useProgramDoc.getState()
  return program && { program, nodeId, still: sameDocument() }
}

/**
 * Starts a run and answers its id. The request carries no abort signal: Theorem admits and
 * owns the run whether or not this page is still there to hear the answer, and with the
 * saved program's `node_id` it records the run there before it answers.
 */
export async function startDetachedRun(
  program: ProgramDefinition,
  authorization: ProgramAuthorization,
  options: Record<string, unknown>,
  nodeId: string | undefined,
): Promise<string> {
  const asked = { invocation_id: crypto.randomUUID(), ...options }
  // Every retry is the same start: one idempotency key and one invocation id.
  const started = await mutate((headers) =>
    whenFree(() =>
      theorem().programs.startRun({
        ...headers,
        program,
        ...authorization,
        ...(nodeId && { node_id: nodeId }),
        options: asked,
      }),
    ),
  )
  return started.run_id
}

/**
 * The node that stopped a run says why better than the run's summary of it can. Nodes
 * fed by it are refused after it, so they are named only when nothing else is.
 */
function stoppingEvent() {
  const failed = useProgramDoc
    .getState()
    .run?.events.filter(
      (event) =>
        (event.kind === 'node_error' || event.kind === 'node_refused') &&
        event.message,
    )
  return (
    failed?.findLast((event) => event.refusal_code !== 'upstream_refused') ??
    failed?.at(-1)
  )
}

/**
 * The events said how it went; the receipt holds what each node produced. A follow that
 * was stopped (its graph closed, or another run took over) leaves the document alone.
 */
async function settle(
  runId: string,
  settlement: Settlement | undefined,
  signal: AbortSignal,
) {
  const unsettled = isFailedRun(settlement?.status)
  const stopped = unsettled ? stoppingEvent() : undefined
  const told = stopped
    ? `${stopped.node_id}: ${outcomeWords(stopped.refusal_code) ?? stopped.message}`
    : (settlement?.message ??
      settlement?.code ??
      (settlement?.status === 'interrupted'
        ? 'The run was interrupted before it finished.'
        : undefined))
  // A run a person settled ended by their own decision; the panel says what it was.
  const failure =
    unsettled && settlement?.code !== 'effect_resolved' ? told : undefined
  try {
    const receipt = await whenFree(() => loadRunReceipt(runId))
    if (signal.aborted) return
    useProgramDoc.getState().report(receipt)
    useProgramDoc.getState().runSettled(failure, stopped?.node_id)
  } catch (error) {
    if (signal.aborted) return
    // A run refused before it started leaves a settlement and no receipt.
    useProgramDoc
      .getState()
      .runSettled(
        failure ??
          (error instanceof NativeToolError &&
          error.code === 'program_run_not_found'
            ? undefined
            : describeError(error)),
        stopped?.node_id,
      )
  }
}

/** The node a validation refusal names, when it names one. */
function refusedNode(error: unknown) {
  if (!(error instanceof TheoremError)) return undefined
  const { data } = (error.body ?? {}) as { data?: { node_ids?: Array<string> } }
  return data?.node_ids?.[0]
}

/**
 * Start a run in Theorem and follow its events until it settles. `graph` is what was open
 * when the person asked; if another has opened since, the run starts and is left to Theorem.
 */
export async function startProgramRun(
  options: Record<string, unknown>,
  authorization: ProgramAuthorization = {},
  graph = openGraph(),
) {
  if (!graph) return
  const { program, nodeId, still } = graph
  if (!still()) {
    await startDetachedRun(program, authorization, options, nodeId)
    return
  }
  stopFollowing()
  const controller = new AbortController()
  following = controller
  const start = ++latestStart
  useProgramDoc.getState().beginRun()
  let runId: string | undefined
  try {
    runId = await startDetachedRun(program, authorization, options, nodeId)
    // Closed, or a newer start owns the document: this run is left to Theorem.
    if (!still() || start !== latestStart) return
    useProgramDoc.getState().runStarted(runId)
    if (controller.signal.aborted) return
    await settle(
      runId,
      await followToEnd(runId, controller.signal),
      controller.signal,
    )
  } catch (error) {
    if (controller.signal.aborted || !still()) return
    // A run that started goes on whether or not it can be watched.
    if (runId) return lost(error)
    const named = refusedNode(error)
    useProgramDoc.getState().runSettled(describeError(error), named)
    // Theorem named what to fix, so the panel opens on it.
    if (named) useProgramDoc.getState().select(named)
  }
}

function lost(error: unknown) {
  useProgramDoc
    .getState()
    .runLost(`Lost contact with the run. ${describeError(error)}`)
}

/**
 * An answer continues the run that asked, under the same run id, and is followed the same
 * way. A refused answer throws with the question still on screen.
 */
export async function answerParkedRun(
  resumeToken: string,
  options: Record<string, unknown>,
) {
  stopFollowing()
  const controller = new AbortController()
  const { signal } = controller
  following = controller
  const { program } = useProgramDoc.getState()
  if (!program) return
  const started = await mutate((headers) =>
    theorem().programs.startRun(
      {
        ...headers,
        program,
        resume_token: resumeToken,
        options: { invocation_id: crypto.randomUUID(), ...options },
      },
      { abortSignal: controller.signal },
    ),
  )
  if (controller.signal.aborted) return
  useProgramDoc.getState().beginRun(started.run_id)
  try {
    await settle(
      started.run_id,
      await followToEnd(started.run_id, controller.signal),
      controller.signal,
    )
  } catch (error) {
    // A follow that was stopped leaves the document alone.
    if (!signal.aborted) lost(error)
  }
}

/**
 * Reopening a program picks its last run back up, from a finished receipt or mid-flight.
 * It follows that run id and never starts another. Only Theorem saying the run does not
 * exist drops the pointer; a lost connection keeps it, to follow again.
 */
export async function reattachProgramRun(runId: string) {
  stopFollowing()
  const controller = new AbortController()
  following = controller
  useProgramDoc.getState().beginRun(runId)
  try {
    await settle(
      runId,
      await followToEnd(runId, controller.signal),
      controller.signal,
    )
  } catch (error) {
    if (controller.signal.aborted) return
    if (hasStatus(error, 404)) useProgramDoc.getState().forgetRun()
    else lost(error)
  }
}

/**
 * Theorem starts an interrupted run again from the start it kept, under the same run id,
 * and this follows it. A refusal is Theorem's, by name, and leaves the run as it was.
 */
export async function resumeInterruptedRun(runId: string) {
  await whenFree(() => resumeRun(runId))
  await reattachProgramRun(runId)
}

/** Stops watching the open graph's run and says so; the run is not touched. */
export function detachFromRun() {
  stopFollowing()
  useProgramDoc.getState().runDetached()
}
