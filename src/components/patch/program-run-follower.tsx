// SOURCING: @tanstack/react-query (the same queries the run card reads), lib/program/api
// (runResult, loadProgram, runPointer) and the patch store. Headless: renders nothing.
// One follower per pending media run, mounted once by the canvas, so a paid run's
// picture reaches its block whatever the zoom, the viewport or the inspector shows.
import { QueryClientContext, useQuery } from '@tanstack/react-query'
import { useContext, useEffect, useRef } from 'react'
import { usePatch, usePatchStore } from '@/lib/patch/store'
import type { PendingProgramRun } from '@/lib/patch/types'
import {
  loadProgram,
  programKeys,
  runPointer,
  runResult,
} from '@/lib/program/api'
import {
  isFailedRun,
  isInterruptedRun,
  isLiveRun,
} from '@/lib/program/media-contracts'
import { describeError } from '@/lib/theorem/client'
import { startApprovedRun } from './start-program-run'

/** Milliseconds between reads: while the run is live, and while no read has ever worked. */
export const PROGRAM_POLL = { live: 1200, unread: 5000 }

/**
 * The run a pending entry is about, and what the host says of it. A request not yet
 * approved has no run; anything past approval falls back to the program's last run.
 * The program itself is read for the quote a card shows (`quote`), or to find that run.
 */
export function useProgramRun(pending: PendingProgramRun, quote: boolean) {
  const asking = pending.state === 'awaiting_approval' && !pending.runId
  const saved = useQuery({
    queryKey: programKeys.load(pending.nodeId),
    queryFn: () => loadProgram(pending.nodeId),
    enabled: quote || !asking,
    retry: false,
  })
  const runId = pending.runId ?? (asking ? undefined : runPointer(saved.data))
  const result = useQuery({
    queryKey: programKeys.result(runId),
    queryFn: () => runResult(runId!),
    enabled: Boolean(runId),
    retry: false,
    // Until a read has worked there is no status to go on, so keep trying, slowly: a blip
    // or a record not yet visible must not leave a paid run uncollected.
    refetchInterval: (query) =>
      query.state.data === undefined
        ? PROGRAM_POLL.unread
        : isLiveRun(query.state.data.status)
          ? PROGRAM_POLL.live
          : // Interrupted is not the end: it can be resumed, here or by the engine, and the
            // picture of a run that then finishes must still be collected.
            isInterruptedRun(query.state.data.status)
            ? PROGRAM_POLL.unread
            : false,
  })
  return { saved, runId, result, status: result.data?.status }
}

function ProgramRunFollower({
  nodeId,
  pending,
}: {
  nodeId: string
  pending: PendingProgramRun
}) {
  const store = usePatchStore()
  const { runId, result, status } = useProgramRun(pending, false)
  const tried = useRef<string | undefined>(undefined)

  // Keep the stored entry in step with the run, so a reload picks it back up.
  useEffect(() => {
    if (!runId) return
    const next: PendingProgramRun['state'] | undefined =
      status === 'parked'
        ? 'parked'
        : isLiveRun(status)
          ? 'running'
          : isInterruptedRun(status)
            ? 'interrupted'
            : isFailedRun(status)
              ? 'failed'
              : undefined
    if (next && (pending.state !== next || pending.runId !== runId))
      store.getState().setPendingProgram(nodeId, {
        ...pending,
        state: next,
        runId,
      })
  }, [nodeId, pending, runId, status, store])

  // A request an earlier grant covers (the engine says `granted`) starts by itself, once. Only
  // a request filed in this session: run memory drops `granted` when it is read back.
  const started = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (
      pending.state !== 'awaiting_approval' ||
      pending.runId ||
      !pending.granted ||
      !pending.proposalId
    )
      return
    const key = `${pending.nodeId}:${pending.proposalId}`
    if (started.current === key) return
    started.current = key
    store.getState().setStartError(nodeId, undefined)
    void startApprovedRun({ store, nodeId, pending }).catch(
      (error: unknown) => {
        // Leave the button: the card now offers Approve and run, with the reason beside it.
        store
          .getState()
          .setPendingProgram(nodeId, { ...pending, granted: false })
        store.getState().setStartError(nodeId, describeError(error))
      },
    )
  }, [nodeId, pending, store])

  // A finished run is filed on its block exactly once from here.
  useEffect(() => {
    if (!runId || status !== 'finished' || tried.current === runId) return
    tried.current = runId
    if (result.data?.outputs.length === 0) {
      store
        .getState()
        .abandonProgramRun(nodeId, 'The run finished without a picture.')
      return
    }
    void store.getState().adoptProgramRun(nodeId, runId, pending.programNodeId)
  }, [
    nodeId,
    pending.programNodeId,
    result.data?.outputs.length,
    runId,
    status,
    store,
  ])

  return null
}

/** Follows every pending media run of the open canvas. Needs a query client. */
export function ProgramRunFollowers() {
  const client = useContext(QueryClientContext)
  const pendingPrograms = usePatch((state) => state.pendingPrograms)
  if (!client) return null
  return Object.entries(pendingPrograms).map(([nodeId, pending]) => (
    <ProgramRunFollower
      key={`${nodeId}:${pending.programId}`}
      nodeId={nodeId}
      pending={pending}
    />
  ))
}
