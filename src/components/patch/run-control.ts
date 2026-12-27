// SOURCING: @tanstack/react-query (to refresh the run's status after cancelling) and
// lib/program/api (cancelRun). The one rule for whether a block offers Run or Cancel:
// a block with a run of its own going (a patch run in flight, or a media run started
// or parked) offers Cancel and no Run, from its button, the selection toolbar and
// Cmd+Enter alike. An unapproved request is not a run: Run there is a harmless repeat.
import type { QueryClient } from '@tanstack/react-query'
import { isLiveProgramRun } from '@/lib/patch/types'
import type { PatchState, PatchStore } from '@/lib/patch/store'
import { usePatch } from '@/lib/patch/store'
import { cancelRun, programKeys } from '@/lib/program/api'

type RunState = Pick<PatchState, 'running' | 'pendingPrograms' | 'starting'>

/** Does this block have a run going that Run would only repeat and pay for twice? */
export const hasRunGoing = (
  state: RunState,
  nodeId: string,
  /** The block's effect, when the caller knows it: a `pure` block costs nothing and ends by itself. */
  effect?: string,
) =>
  effect !== 'pure' &&
  (nodeId in state.running ||
    isLiveProgramRun(state.pendingPrograms[nodeId]) ||
    // Approve, Grant & start or an auto-start is under way: its run is about to exist.
    Boolean(state.starting[nodeId]) ||
    isGrantedAndStarting(state.pendingPrograms[nodeId]))

/** A request a grant covers: the follower is starting it, though no press is under way. */
const isGrantedAndStarting = (
  pending: RunState['pendingPrograms'][string] | undefined,
) =>
  pending?.state === 'awaiting_approval' &&
  !pending.runId &&
  pending.granted === true

export const useRunGoing = (nodeId: string, effect?: string) =>
  usePatch((state) => hasRunGoing(state, nodeId, effect))

/** Stop what a block is running: its media run if it has one, else its patch run. */
export async function cancelBlockRun(
  store: PatchStore,
  nodeId: string,
  client?: QueryClient | null,
) {
  const pending = store.getState().pendingPrograms[nodeId]
  if (isLiveProgramRun(pending) && pending?.runId) {
    const runId = pending.runId
    try {
      await cancelRun(runId)
    } finally {
      void client?.invalidateQueries({ queryKey: programKeys.result(runId) })
    }
    return
  }
  await store.getState().cancel(nodeId)
}
