// SOURCING: @theoremharness/sdk programs.startRun and programs.followRun (the durable
// run-event log and its SSE stream, adopted as-is). Liveness shown on the canvas is what
// these events said; nothing here simulates a node. A stream ends with one of two closing
// frames: the run settled, or the server lost sight of it and says where to read on from.
import { TheoremError } from '@theoremharness/sdk'
import { describeError, mutate, theorem } from '@/lib/theorem/client'
import { NativeToolError } from '@/lib/theorem/native'
import { loadRunReceipt } from './api'
import type { ProgramAuthorization } from './api'
import { computeNodeInputSignatures } from './freshness'
import type { RunBasis } from './freshness'
import { useProgramDoc } from './store'

type Settlement = {
  status?: string
  code?: string | null
  message?: string | null
}

const STREAM_TIMEOUT_SECONDS = 24 * 60 * 60
const UNSETTLED_STATUSES = new Set(['refused', 'failed', 'interrupted'])

let following: AbortController | undefined

export function stopFollowing() {
  following?.abort()
  following = undefined
}

async function followToEnd(
  runId: string,
  signal: AbortSignal,
): Promise<Settlement | undefined> {
  let cursor: number | undefined
  for (;;) {
    const stream = await theorem().programs.followRun(
      { runId, cursor },
      { abortSignal: signal, timeoutInSeconds: STREAM_TIMEOUT_SECONDS },
    )
    let lost: { next_cursor: number; message: string } | undefined
    for await (const frame of stream) {
      if ('sequence' in frame) useProgramDoc.getState().runEvent(frame)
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
  basis?: RunBasis,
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
    const doc = useProgramDoc.getState()
    const resolvedBasis: RunBasis | undefined = basis
      ? {
          ...basis,
          runId: receipt.run_id,
          reattachedMismatch:
            basis.reattached &&
            Boolean(doc.contentId) &&
            Boolean(receipt.program_id) &&
            doc.contentId !== receipt.program_id &&
            !receipt.program_id.startsWith('program-'),
        }
      : undefined
    useProgramDoc.getState().report(receipt, resolvedBasis)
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
  const doc = useProgramDoc.getState()
  if (!doc.program) return
  const program = doc.program
  const basis: RunBasis = {
    definitionRevision: doc.definitionRevision,
    nodeSignatures: computeNodeInputSignatures(
      program,
      doc.tweaks,
      doc.layout.pins,
    ),
  }
  doc.beginRun(undefined, basis)
  try {
    const started = await mutate((headers) =>
      theorem().programs.startRun(
        {
          ...headers,
          program: program,
          ...authorization,
          options: { invocation_id: crypto.randomUUID(), ...options },
        },
        { abortSignal: controller.signal },
      ),
    )
    if (controller.signal.aborted) return
    useProgramDoc.getState().runStarted(started.run_id)
    await settle(
      started.run_id,
      await followToEnd(started.run_id, controller.signal),
      controller.signal,
      { ...basis, runId: started.run_id },
    )
  } catch (error) {
    if (!controller.signal.aborted) {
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
  const doc = useProgramDoc.getState()
  const { program } = doc
  if (!program) return
  const basis: RunBasis = {
    definitionRevision: doc.definitionRevision,
    nodeSignatures: computeNodeInputSignatures(
      program,
      doc.tweaks,
      doc.layout.pins,
    ),
  }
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
  useProgramDoc.getState().beginRun(started.run_id, { ...basis, runId: started.run_id })
  try {
    await settle(
      started.run_id,
      await followToEnd(started.run_id, controller.signal),
      controller.signal,
      { ...basis, runId: started.run_id },
    )
  } catch (error) {
    // settle leaves the document alone once this follow was stopped.
    await settle(
      started.run_id,
      { status: 'failed', message: describeError(error) },
      controller.signal,
      { ...basis, runId: started.run_id },
    )
  }
}

/** Reopening a program picks its last run back up, from a finished receipt or mid-flight. */
export async function reattachProgramRun(runId: string) {
  stopFollowing()
  const controller = new AbortController()
  following = controller
  const doc = useProgramDoc.getState()
  const basis: RunBasis | undefined = doc.program
    ? {
        runId,
        definitionRevision: doc.definitionRevision,
        nodeSignatures: computeNodeInputSignatures(
          doc.program,
          doc.tweaks,
          doc.layout.pins,
        ),
        reattached: true,
      }
    : undefined
  useProgramDoc.getState().beginRun(runId, basis)
  try {
    await settle(
      runId,
      await followToEnd(runId, controller.signal),
      controller.signal,
      basis,
    )
  } catch {
    // The run this pointer names is gone (a reset graph); there is nothing to show.
    if (!controller.signal.aborted) useProgramDoc.getState().forgetRun()
  }
}
