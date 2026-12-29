// SOURCING: @theoremharness/sdk — `client.workbench.get/save` (`/api/workbench/v1/:workspace_id`)
// through ../environment, which owns the session's CSRF token and the client; the record's schema
// string and its If-Match rule come from the backend's theorem_workbench.rs. The device copy is
// ./checkpoint over @rustyreddb/browser, and the outbox is the sync core in `src/lib/sync` through this
// record's own `revisioned` adapter (./sync) — the second real consumer of that core (TR-S10), not a
// second queue. This file is the one owner of the saved workbench record: it keeps the revision with
// every read, refuses a stale save as a conflict, and keeps a save's exact bytes on this device until
// the account has answered for them.

import type { TheoremClient } from '@theoremharness/sdk'
import { createSync } from '@/lib/sync'
import type { SyncState } from '@/lib/sync'
import type { Environment, HostClient } from '../environment/environment'
import {
  accepted,
  codeOf,
  failure,
  refused,
  statusOf,
} from '../environment/result'
import type { Answers, Completion, Outcome } from '../environment/result'
import type { Checkpoint, Checkpoints, LocalStore } from './checkpoint'
import { layoutDiagnostic } from './status'
import type { LayoutOperation, LayoutStatus } from './status'
import { createRevisionedLayout, WORKBENCH_SCHEMA } from './sync'

/** The record's schema as the backend checks it (theorem_workbench.rs `WORKBENCH_SCHEMA`). */
export { WORKBENCH_SCHEMA }

/**
 * The two documents of the record. Opaque JSON: the Rust core owns what is inside, and this module
 * never reads into it.
 */
export interface LayoutDocument {
  current: unknown
  namedLayouts: Record<string, unknown>
}

/** What the server holds for a workspace. `document` is absent until the first save; the revision is then 0. */
export interface LayoutRecord {
  revision: number
  document: LayoutDocument | undefined
  /**
   * `account`: read from the account's record. `device`: the copy this browser kept after its last
   * successful read or save, served because the record could not be read. A device copy is never the
   * account's: saves based on it are for the caller to refuse until an account read has answered.
   */
  source: 'account' | 'device'
}

/** The calls the layout owner makes of a Theorem client; `TheoremClient` satisfies it. */
export type LayoutClient = HostClient & {
  workbench: Pick<TheoremClient['workbench'], 'get' | 'save'>
}

export interface Layout {
  /**
   * Reads the account's record, then sends again any save this device froze and never got an answer
   * for. A resumed save that lands is what the answer carries; one the account refuses leaves the
   * record as it was read.
   */
  load: (request?: { requestId?: string }) => Promise<Completion<LayoutRecord>>
  /**
   * Writes against `baseRevision`, the revision the document was edited from. These exact bytes are
   * kept on this device before the first attempt, so a save whose answer is lost is `uncertain` and is
   * sent again — under the same key, once — rather than dropped. The account refuses the save when the
   * record has moved: `refused` with code `conflict`, never last-write-wins, and the bytes that were not
   * written are retained rather than overwriting whoever won.
   */
  save: (
    document: LayoutDocument,
    options: { baseRevision: number; requestId?: string },
  ) => Promise<Completion<LayoutRecord>>
  /** The device copy for this workspace. Separate from the record: keeping one never implies the other. */
  readCheckpoint: () => Promise<Outcome<Checkpoint | undefined>>
  writeCheckpoint: (
    checkpoint: Omit<Checkpoint, 'savedAtMs'>,
  ) => Promise<Outcome<{ savedAtMs: number }>>
  clearCheckpoint: () => Promise<Outcome<undefined>>
}

export function createLayout(options: {
  environment: Environment<LayoutClient>
  checkpoints: Checkpoints
  /**
   * The account's own store, from the host: this owner's outbox records live in it beside the device
   * copy and the drafts. It is never opened here, and never closed here either — the host that opened it
   * retires it.
   */
  store: LocalStore
  /** The account and tenant the record belongs to. The workspace comes from the environment. */
  scope: { account: string; tenant: string }
  onStatus?: (status: LayoutStatus) => void
}): Layout {
  const { environment: env, checkpoints, onStatus } = options
  const { workspaceId } = env

  const answers = (requestId: string | undefined): Answers => ({
    workspaceId,
    requestId: requestId ?? crypto.randomUUID(),
  })

  const recordOf = (
    record: Awaited<ReturnType<LayoutClient['workbench']['get']>>,
  ): LayoutRecord => ({
    revision: record.revision,
    document: {
      current: record.current,
      namedLayouts: record.namedLayouts ?? {},
    },
    source: 'account',
  })

  // This record as the sync core's `revisioned` domain: the same core the notes surface pushes through,
  // with what the bytes mean kept here. The route, the Idempotency-Key and the If-Match rule are the
  // ones this owner always used; what the core adds is that the bytes outlive the page.
  const revisioned = createRevisionedLayout({
    scope: { ...options.scope, workspaceId },
    recordId: workspaceId,
    workspaceId,
    routes: env.client.workbench,
    headers: (key) => env.headers(key),
  })
  const sync = createSync({ store: options.store, adapter: revisioned })

  /** The device copy follows every account read and save that carried a document. Best effort: a failure here changes nothing the account holds. */
  async function keepDeviceCopy(record: LayoutRecord) {
    if (record.document) {
      await checkpoints.write(workspaceId, {
        baseRevision: record.revision,
        document: record.document,
      })
    }
  }

  function confirmed(mine: Answers, record: LayoutRecord) {
    onStatus?.({ kind: 'account', revision: record.revision })
    return accepted(mine, record)
  }

  function rejected(
    operation: LayoutOperation,
    mine: Answers,
    result: Outcome<never>,
    error?: unknown,
  ) {
    const uncertain = result.outcome === 'uncertain'
    const conflict = result.outcome === 'refused' && result.code === 'conflict'
    onStatus?.({
      kind: 'failed',
      operation,
      recovery:
        operation === 'restore'
          ? 'restore'
          : uncertain || conflict
            ? 'check'
            : 'save',
      diagnostic: layoutDiagnostic(workspaceId, mine.requestId, error),
    })
    return { ...mine, ...result }
  }

  /** The revision as this owner's contract states it: the sequence number a save is made against. */
  function revisionValue(state: SyncState): number | undefined {
    const position = state.revision?.position
    if (position === undefined) return undefined
    const value = Number(position)
    return Number.isSafeInteger(value) ? value : undefined
  }

  /**
   * The core's state as one save's answer. `idle` is the account holding exactly these bytes — and only
   * when the bytes it recorded are this save's, so a revision another writer advanced is never reported
   * as this document's; material the account refused is the refusal it named; anything else still held
   * here has not been answered for.
   */
  function answeredFrom(
    mine: Answers,
    state: SyncState,
    document: LayoutDocument,
    payload: string,
  ): Completion<LayoutRecord> {
    const revision = revisionValue(state)
    if (state.status === 'idle' && revision !== undefined) {
      if (revisioned.accepted() !== payload) {
        // Another save of this record reached the account in the meantime (a second tab, whose cycle
        // answered first). This save did not become the layout, so it is not this document's revision:
        // the same recovery as any other head this device did not write.
        return rejected(
          'save',
          mine,
          refused(
            mine,
            'conflict',
            'Another save of this layout landed first; reload before saving',
          ),
        )
      }
      onStatus?.({ kind: 'account', revision })
      return accepted(mine, { revision, document, source: 'account' })
    }
    if (state.status === 'refused' && state.refused !== undefined) {
      // The workbench's own conflict, so its recovery is the one it has always offered: restore the
      // account's layout, then save the arrangement shown against the revision that answered.
      const code =
        state.refused.code === 'layout_conflict'
          ? 'conflict'
          : state.refused.code
      return rejected('save', mine, refused(mine, code, state.refused.reason))
    }
    return rejected('save', mine, {
      outcome: 'uncertain',
      reason:
        'The layout is kept on this device; the account has not confirmed it yet',
    })
  }

  /**
   * Bytes this device froze and never got an answer for are sent again before a load answers: the same
   * payload under the same key, so a save that landed is not written twice. Answers the record the
   * account holds once that is done, or nothing when nothing was held or the resumed push did not leave
   * this device idle.
   */
  async function resume(): Promise<LayoutRecord | undefined> {
    // Best effort: a load that read the record still answers it if resuming could not.
    try {
      const opened = await sync.open()
      if (opened.outcome !== 'accepted') return undefined
      const state = opened.value
      if (state.segments.count === 0 && state.inflight === undefined)
        return undefined
      // The intent is what `restore` takes back into the live copy; without it there is nothing to send.
      if ((await sync.restore()).outcome !== 'accepted') return undefined
      const done = await sync.flush()
      if (done.outcome !== 'accepted') return undefined
      const revision = revisionValue(done.value)
      const frozen = revisioned.frozen()
      const document = revisioned.held()?.document
      // The resumed bytes are what the account must hold for this answer to be theirs.
      if (
        done.value.status !== 'idle' ||
        revision === undefined ||
        document === undefined ||
        frozen === undefined ||
        revisioned.accepted() !== frozen
      ) {
        return undefined
      }
      const record: LayoutRecord = { revision, document, source: 'account' }
      await keepDeviceCopy(record)
      return record
    } catch {
      return undefined
    }
  }

  /**
   * One write at a time. The record is one sequence, and a save's answer is about its own bytes: two saves
   * in flight would each read the same head and each answer from the other's cycle, and a load reading the
   * record mid-save would report a revision this device is still writing.
   */
  let writing: Promise<unknown> = Promise.resolve()
  function serial<TResult>(task: () => Promise<TResult>): Promise<TResult> {
    const next = writing.then(task, task)
    writing = next.catch(() => undefined)
    return next
  }

  async function restoreRecord(
    mine: Answers,
  ): Promise<Completion<LayoutRecord>> {
    await env.settled()
    try {
      const record = recordOf(await env.client.workbench.get({ workspaceId }))
      await keepDeviceCopy(record)
      return confirmed(mine, (await resume()) ?? record)
    } catch (error) {
      // No save yet is not a failure: the next save is made against revision 0.
      if (statusOf(error) === 404 && codeOf(error) === 'workbench_not_found') {
        return confirmed(
          mine,
          (await resume()) ?? {
            revision: 0,
            document: undefined,
            source: 'account',
          },
        )
      }
      const lost = failure(mine, error, false)
      // Only a record that could not be reached falls back. A refusal (signed out, forbidden) shows nothing.
      if (lost.outcome !== 'failed' && lost.outcome !== 'uncertain') {
        return rejected('restore', mine, lost, error)
      }
      const device = await checkpoints.read(workspaceId)
      if (device.outcome === 'accepted' && device.value) {
        onStatus?.({
          kind: 'device',
          diagnostic: layoutDiagnostic(workspaceId, mine.requestId, error),
        })
        return accepted(mine, {
          revision: device.value.baseRevision,
          document: device.value.document,
          source: 'device',
        })
      }
      return rejected('restore', mine, lost, error)
    }
  }

  async function writeRecord(
    mine: Answers,
    document: LayoutDocument,
    baseRevision: number,
  ): Promise<Completion<LayoutRecord>> {
    if (!Number.isSafeInteger(baseRevision) || baseRevision < 0) {
      return rejected(
        'save',
        mine,
        refused(
          mine,
          'invalid_revision',
          'A save needs the revision it was edited from',
        ),
      )
    }
    await env.settled()
    const availability = env.availability
    // A session this page no longer speaks for is not a save to keep: the arrangement belongs to an
    // account that is gone, and keeping it would offer it to whoever signs in next. A host that is
    // merely unreachable — or one whose session has not answered yet — is: the bytes are frozen below
    // and sent once a session answers, which is what makes an offline edit survive a reload.
    if (
      availability.status === 'unavailable' &&
      (availability.cause === 'signed_out' ||
        availability.cause === 'account_changed' ||
        availability.cause === 'forbidden')
    ) {
      return rejected(
        'save',
        mine,
        refused(mine, 'environment_unavailable', availability.reason),
      )
    }
    // Durable before the first attempt: these exact bytes and the revision they were edited from are one
    // outbox entry on this device, so a reload or a lost answer re-sends what was frozen rather than
    // whatever the live arrangement holds by then.
    //
    // `supersedes`: a layout batch is a whole document with its own authorized base revision, so a new
    // save is judged on its own bytes and stands in place of a refusal that is now out of date. (A
    // resume never takes this path: it re-sends the frozen intent and appends nothing.)
    const payload = revisioned.hold({ baseRevision, document })
    const kept = await sync.append({ payload, supersedes: true })
    if (kept.outcome !== 'accepted') return rejected('save', mine, kept)
    let done = await sync.flush()
    // A cycle can spend itself re-sending bytes frozen before this save (an answer that was lost), and a
    // head another tab appended to can still list work after this save's own batch. Only this save's
    // bytes not yet on the account ask for a second cycle: once they are the account's, a later segment
    // is somebody else's to send, and sending this intent again would write it a second time.
    if (
      done.outcome === 'accepted' &&
      done.value.status === 'pending' &&
      revisioned.accepted() !== payload
    ) {
      done = await sync.flush()
    }
    if (done.outcome !== 'accepted') return rejected('save', mine, done)
    const answer = answeredFrom(mine, done.value, document, payload)
    if (answer.outcome === 'accepted') await keepDeviceCopy(answer.value)
    return answer
  }

  return {
    load(request) {
      const mine = answers(request?.requestId)
      onStatus?.({ kind: 'pending', operation: 'restore' })
      return serial(() => restoreRecord(mine))
    },

    save(document, { baseRevision, requestId }) {
      const mine = answers(requestId)
      onStatus?.({ kind: 'pending', operation: 'save' })
      return serial(() => writeRecord(mine, document, baseRevision))
    },

    readCheckpoint: () => checkpoints.read(workspaceId),
    writeCheckpoint: (checkpoint) => checkpoints.write(workspaceId, checkpoint),
    clearCheckpoint: () => checkpoints.clear(workspaceId),
  }
}
