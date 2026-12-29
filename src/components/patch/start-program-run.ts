// SOURCING: lib/program/api (loadProgram, programAuthorization) and lib/program/run
// (authorizationFrom, startDetachedRun): the one way a quoted media run is started, for the
// card's Approve and run, its grant, and a request an earlier grant already covers.
import type { LoadedProgram } from '@/lib/program/api'
import { loadProgram, programAuthorization } from '@/lib/program/api'
import { authorizationFrom, startDetachedRun } from '@/lib/program/run'
import type { PatchStore } from '@/lib/patch/store'
import type { PendingProgramRun } from '@/lib/patch/types'

/** How long a start may go unanswered before the block says it was not confirmed. */
export const START_DEADLINE = { ms: 60_000 }

/** The start (or the grant before it) got no answer in time: nothing is known to have begun. */
export class StartNotConfirmed extends Error {
  constructor(what = 'start') {
    super(
      `The ${what} was not confirmed. Nothing is known to have started. Pressing Approve and run again asks for the same run, not a second one.`,
    )
    this.name = 'StartNotConfirmed'
  }
}

/** `work`'s answer, or a StartNotConfirmed once the deadline passes; `work` itself is left going. */
export function withStartDeadline<T>(
  work: Promise<T>,
  what = 'start',
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new StartNotConfirmed(what)),
      START_DEADLINE.ms,
    )
    work.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

/**
 * Spend an authorization that exists, else approve the proposal, then start the run detached
 * and record it on the block. The invocation id is the block's and the program's, so two
 * starts of one request are one run: asking again after a start that never answered is the
 * same run, never a second charge. Until it settles, or the deadline passes, the block has a
 * run going; an answer that comes after the deadline still attaches its run.
 */
export async function startApprovedRun(args: {
  store: PatchStore
  nodeId: string
  pending: PendingProgramRun
  loaded?: LoadedProgram
  /** The opening of the canvas the press was made on; a start for another is not sent. */
  epoch?: number
}): Promise<string> {
  const { store, nodeId } = args
  const token = store.getState().beginStart(nodeId)
  try {
    const work = start(args)
    // Once the deadline has passed nobody waits for this: its failure is not another message.
    work.catch(() => undefined)
    return await withStartDeadline(work)
  } finally {
    store.getState().endStart(token)
  }
}

async function start(args: {
  store: PatchStore
  nodeId: string
  pending: PendingProgramRun
  loaded?: LoadedProgram
  epoch?: number
}): Promise<string> {
  const { store, nodeId, pending } = args
  // Taken at the press when the caller has one (a grant is issued first, and the canvas may be
  // switched meanwhile), else as the start begins.
  const epoch = args.epoch ?? store.getState().epoch
  const loaded = args.loaded ?? (await loadProgram(pending.nodeId))
  const program = loaded.program
  const authorization =
    (await programAuthorization(program)) ??
    (await authorizationFrom(pending.proposalId!).catch(async (error) => {
      const held = await programAuthorization(program)
      if (!held) throw error
      return held
    }))
  // Nothing is sent for a canvas that was left: its block of the same id is another's.
  if (store.getState().epoch !== epoch)
    throw new Error('The canvas changed before the start was sent. Nothing was started.')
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
  // The answer may come late, after the person went on: it attaches only to the request it
  // was for, on the canvas it began on, and never over something newer.
  const held = store.getState().pendingPrograms[nodeId]
  const forThisRequest =
    !held ||
    (held.programId === pending.programId &&
      held.proposalId === pending.proposalId &&
      !held.runId)
  if (store.getState().epoch === epoch && forThisRequest)
    store.getState().setPendingProgram(nodeId, {
      ...(held ?? pending),
      state: 'started',
      runId: id,
    })
  return id
}

/** A grant being asked for: what makes one request of it, kept for the same quote until it expires. */
type GrantRequest = { key: string; expiresAtMs: number }
const grantRequests = new Map<string, GrantRequest>()

/**
 * The key and expiry to ask a grant with. Theorem names a grant by its request key, and refuses
 * the same key with another expiry, so an answer that was lost must be asked again with both the
 * same: otherwise the retry is a second grant, and 5 runs become 10. It is kept after an answer
 * too: a start that failed after the grant is then asked again as the same, already made, grant.
 * A request of another quote (proposal, runs or cost) is its own.
 */
export function grantRequestFor(
  proposalId: string,
  runs: number,
  costMicroUsd: number,
  lifetimeMs: number,
): GrantRequest {
  const id = JSON.stringify([proposalId, runs, costMicroUsd])
  const held = grantRequests.get(id)
  if (held && held.expiresAtMs > Date.now()) return held
  const made = {
    key: crypto.randomUUID(),
    expiresAtMs: Date.now() + lifetimeMs,
  }
  grantRequests.set(id, made)
  return made
}
