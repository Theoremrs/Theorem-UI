// SOURCING: @theoremharness/sdk programs.startRun and programs.followRun (the durable
// run-event log and its SSE stream, adopted as-is). Liveness shown on the canvas is what
// these events said; nothing here simulates a node. A stream ends with one of two closing
// frames: the run settled, or the server lost sight of it and says where to read on from.
import { TheoremError } from '@theoremharness/sdk'
import { describeError, hasStatus, mutate, theorem } from '@/lib/theorem/client'
import { NativeToolError } from '@/lib/theorem/native'
import {
  approveProposal,
  loadProgram,
  loadRunReceipt,
  saveProgram,
} from './api'
import type { ProgramAuthorization } from './api'
import type { ProgramDefinition } from './contracts'
import { sameDocument, useProgramDoc } from './store'
import type { LiveRunEvent } from './store'

export type Settlement = {
  status?: string
  code?: string | null
  message?: string | null
}

const STREAM_TIMEOUT_SECONDS = 24 * 60 * 60
const UNSETTLED_STATUSES = new Set([
  'refused',
  'failed',
  'interrupted',
  'cancelled',
])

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
    const stream = await theorem().programs.followRun(
      { runId, cursor },
      { abortSignal: signal, timeoutInSeconds: STREAM_TIMEOUT_SECONDS },
    )
    let lost: { next_cursor: number; message: string } | undefined
    for await (const frame of stream) {
      if ('sequence' in frame) onEvent(frame)
      else if ('settlement' in frame) return frame.settlement ?? undefined
      else {
        lost = frame
        break
      }
    }
    // The stream closed without a closing frame: there is nothing more to read.
    if (!lost) return undefined
    // The run goes on unseen. Read on from where the server stopped, unless the last
    // read brought nothing new: then the server's own words are the answer.
    if (lost.next_cursor === cursor) throw new Error(lost.message)
    cursor = lost.next_cursor
  }
}

const followToEnd = (runId: string, signal: AbortSignal) =>
  followRunEvents(runId, signal, (event) =>
    useProgramDoc.getState().runEvent(event),
  )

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

/**
 * Starts a run and answers its id. The request carries no abort signal: Theorem admits and
 * owns the run whether or not this page is still there to hear the answer.
 */
export async function startDetachedRun(
  program: ProgramDefinition,
  authorization: ProgramAuthorization,
  options: Record<string, unknown>,
): Promise<string> {
  const started = await mutate((headers) =>
    theorem().programs.startRun({
      ...headers,
      program,
      ...authorization,
      options: { invocation_id: crypto.randomUUID(), ...options },
    }),
  )
  return started.run_id
}

/**
 * Keeps the run on its saved graph, for a run started while that graph is not the open one.
 * The saved program is read first, so nothing edited since is written over.
 */
export async function rememberRun(nodeId: string, runId: string) {
  const saved = await loadProgram(nodeId)
  await saveProgram(
    saved.program,
    { ...saved.layout, last_run_id: runId },
    nodeId,
  )
}

/** The node that stopped a run says why better than the run's summary of it can. */
function stoppingEvent() {
  return useProgramDoc
    .getState()
    .run?.events.findLast(
      (event) =>
        (event.kind === 'node_error' || event.kind === 'node_refused') &&
        event.message,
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
  const unsettled =
    settlement?.status && UNSETTLED_STATUSES.has(settlement.status)
  const stopped = unsettled ? stoppingEvent() : undefined
  const told = stopped
    ? `${stopped.node_id}: ${stopped.message}`
    : (settlement?.message ?? settlement?.code ?? undefined)
  const failure = unsettled ? told : undefined
  try {
    const receipt = await loadRunReceipt(runId)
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
      )
  }
}

/** The node a validation refusal names, when it names one. */
function refusedNode(error: unknown) {
  if (!(error instanceof TheoremError)) return undefined
  const { data } = (error.body ?? {}) as { data?: { node_ids?: Array<string> } }
  return data?.node_ids?.[0]
}

/** Start a run in Theorem and follow its events until it settles. */
export async function startProgramRun(
  options: Record<string, unknown>,
  authorization: ProgramAuthorization = {},
) {
  stopFollowing()
  const controller = new AbortController()
  following = controller
  const { program, nodeId } = useProgramDoc.getState()
  if (!program) return
  const still = sameDocument()
  const start = ++latestStart
  useProgramDoc.getState().beginRun()
  try {
    const runId = await startDetachedRun(program, authorization, options)
    if (!still()) {
      // Closed before the answer: the graph still has to find this run again.
      if (nodeId) await rememberRun(nodeId, runId)
      return
    }
    // A newer start owns the document; this run is left to Theorem.
    if (start !== latestStart) return
    useProgramDoc.getState().runStarted(runId)
    if (controller.signal.aborted) return
    await settle(
      runId,
      await followToEnd(runId, controller.signal),
      controller.signal,
    )
  } catch (error) {
    if (!controller.signal.aborted && still()) {
      const named = refusedNode(error)
      useProgramDoc.getState().runSettled(describeError(error), named)
      // Theorem named what to fix, so the panel opens on it.
      if (named) useProgramDoc.getState().select(named)
    }
  }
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
    // settle leaves the document alone once this follow was stopped.
    await settle(
      started.run_id,
      { status: 'failed', message: describeError(error) },
      controller.signal,
    )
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
    else
      useProgramDoc
        .getState()
        .runLost(`Lost contact with the run. ${describeError(error)}`)
  }
}

/** Stops watching the open graph's run and says so; the run is not touched. */
export function detachFromRun() {
  stopFollowing()
  useProgramDoc.getState().runDetached()
}
