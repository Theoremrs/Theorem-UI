// SOURCING: lib/program/api (loadProgram, programAuthorization) and lib/program/run
// (authorizationFrom, startDetachedRun): the one way a quoted media run is started, for the
// card's Approve and run, its grant, and a request an earlier grant already covers.
import type { LoadedProgram } from '@/lib/program/api'
import { loadProgram, programAuthorization } from '@/lib/program/api'
import { authorizationFrom, startDetachedRun } from '@/lib/program/run'
import type { PatchStore } from '@/lib/patch/store'
import type { PendingProgramRun } from '@/lib/patch/types'

/**
 * Spend an authorization that exists, else approve the proposal, then start the run detached
 * and record it on the block. The invocation id is the block's and the program's, so two
 * starts of one request are one run.
 */
export async function startApprovedRun(args: {
  store: PatchStore
  nodeId: string
  pending: PendingProgramRun
  loaded?: LoadedProgram
}): Promise<string> {
  const { store, nodeId } = args
  // Until this settles the block has a run going, so Run cannot ask for a second one.
  store.getState().beginStart(nodeId)
  try {
    return await start(args)
  } finally {
    store.getState().endStart(nodeId)
  }
}

async function start(args: {
  store: PatchStore
  nodeId: string
  pending: PendingProgramRun
  loaded?: LoadedProgram
}): Promise<string> {
  const { store, nodeId, pending } = args
  const loaded = args.loaded ?? (await loadProgram(pending.nodeId))
  const program = loaded.program
  const authorization =
    (await programAuthorization(program)) ??
    (await authorizationFrom(pending.proposalId!).catch(async (error) => {
      const held = await programAuthorization(program)
      if (!held) throw error
      return held
    }))
  const id = await startDetachedRun(
    program,
    authorization,
    {
      invocation_id: `patch:${nodeId}:${pending.programId}`,
      pinned_nodes: loaded.layout?.pins ?? {},
      tweaks: {},
    },
    pending.nodeId,
  )
  store.getState().setPendingProgram(nodeId, {
    ...pending,
    state: 'started',
    runId: id,
  })
  return id
}
