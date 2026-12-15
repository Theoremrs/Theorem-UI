// SOURCING: lib/theorem/client (mutate with a caller-held Idempotency-Key, bootstrap for the signed-in identity, the SDK passthrough fetch and its RunHandle/MutationReceipt types) and lib/theorem/send-recovery (the owner binding and verdict rule its send journal uses). Wire shape: Theorem CONTRACTS C1, theorem.xanadu-expansion/1.
import { TheoremError } from '@theoremharness/sdk'
import { bootstrap, describeError, mutate, theorem } from './client'
import type { Theorem } from './client'
import { NO_VERDICT } from './send-recovery'
import type { SendOwner } from './send-recovery'

/**
 * Xanadu expansion: one deliberate "Expand here" asks Theorem to elaborate a
 * settled passage in a new branch. The client mints one operation id per
 * deliberate action and sends it as the Idempotency-Key on every retry and
 * after a reload, so one action yields at most one branch, message and run.
 *
 * Until Theorem answers with the branch (or refuses for good), the exact
 * request waits in session storage under its owner, so a reload can offer to
 * resume it. Session storage survives a reload and holds no credentials; only
 * the identity that saved an expansion may replay it.
 */

const PATH = '/api/xanadu/v1/expansions'
const JOURNAL = 'theorem.pending-expansions'

export const XANADU_EXPANSION_SCHEMA = 'theorem.xanadu-expansion/1'

export type ExpansionSeed =
  | {
      kind: 'chat_block'
      threadId: string
      messageId: string
      blockId: string
      revisionId: string
    }
  | { kind: 'chat_message'; threadId: string; messageId: string }

/** Layout metadata only; it never changes what is elaborated. */
export type ExpansionPlacement = {
  surface: 'discussion' | 'immersive'
  slot?: string
}

export type ExpansionInput = {
  projectId: string
  seed: ExpansionSeed
  /** 1..=2000 characters; absent asks for the server's default elaboration. */
  instruction?: string
  placement?: ExpansionPlacement
}

export type ExpansionRequest = ExpansionInput & { operationId: string }

export type XanaduExpansionRecord = {
  schema: string
  operationId: string
  status: 'dispatched'
  /** The seed as Theorem resolved it canonically. */
  seed: ExpansionSeed
  threadId: string
  branchId: string
  messageId: string
  runId: string
  placement: ExpansionPlacement | null
  lineage: unknown[]
}

/** `201`, or `200` with `receipt.reused` when the operation was already done. */
export type XanaduExpansionResponse = {
  record: XanaduExpansionRecord
  receipt: Theorem.MutationReceipt
  run: Theorem.RunHandle
}

export const EXPANSION_FAILURE_CODES = [
  'xanadu_seed_not_settled',
  'xanadu_seed_revision_stale',
  'xanadu_seed_not_found',
  'xanadu_seed_kind_unsupported',
  'xanadu_expansion_instruction_invalid',
  'xanadu_expansion_visitor_unsupported',
  'xanadu_expansion_send_refused',
  'chat_idempotency_conflict',
  'xanadu_expansion_pending',
] as const

/** The problem codes C1 names. `xanadu_expansion_pending` is a 202, not a refusal. */
export type ExpansionFailureCode = (typeof EXPANSION_FAILURE_CODES)[number]
export type ExpansionRefusalCode = Exclude<
  ExpansionFailureCode,
  'xanadu_expansion_pending'
>

export type ExpansionOutcome =
  | ({ status: 'dispatched'; reused: boolean } & XanaduExpansionResponse)
  | {
      status: 'pending'
      operationId: string
      threadId?: string
      branchId?: string
    }

/** An expansion saved for replay, as the identity that saved it may see it. */
export type PendingExpansion = {
  operationId: string
  seed: ExpansionSeed
  threadId?: string
  branchId?: string
  savedAtMs: number
}

type JournalEntry = {
  operationId: string
  /** The exact wire body; a replay sends these bytes again. */
  body: string
  owner: SendOwner
  savedAtMs: number
  threadId?: string
  branchId?: string
}

const isFailureCode = (code: unknown): code is ExpansionFailureCode =>
  typeof code === 'string' &&
  (EXPANSION_FAILURE_CODES as readonly string[]).includes(code)

const EXPANSION_FAILURES: Record<ExpansionFailureCode, string> = {
  xanadu_seed_not_settled:
    'That passage has not settled yet. Expand it once its reply has finished.',
  xanadu_seed_revision_stale:
    'That passage changed after you picked it up. Expand its current version instead.',
  xanadu_seed_not_found: 'That passage is no longer in this conversation.',
  xanadu_expansion_send_refused:
    'The new branch was created, but Theorem refused to start its reply. Fix the cause, then resume the same expansion.',
  xanadu_seed_kind_unsupported:
    'Only a settled reply block or a whole sent message can be expanded.',
  xanadu_expansion_instruction_invalid:
    'The expansion instruction must be between 1 and 2000 characters.',
  xanadu_expansion_visitor_unsupported:
    'Visitors cannot expand passages yet. Sign in to expand into a new branch.',
  chat_idempotency_conflict:
    'This expansion was already used for a different request, so it was not repeated.',
  xanadu_expansion_pending:
    'The expansion has not finished starting. Resume it to continue the same expansion.',
}

/** The human-readable reason for a named expansion failure. */
export function describeExpansionFailure(code: ExpansionFailureCode): string {
  return EXPANSION_FAILURES[code]
}

/** Theorem refused the expansion for good; replaying the same key cannot change that. */
export class XanaduExpansionRefused extends TheoremError {
  constructor(
    readonly operationId: string,
    /**
     * One of C1's named codes, another problem code Theorem answered with, or
     * none when a first send was refused before it reached Theorem's owner.
     */
    readonly code: ExpansionRefusalCode | (string & {}) | undefined,
    statusCode: number,
    body: unknown,
  ) {
    const reason = isFailureCode(code)
      ? describeExpansionFailure(code)
      : code === undefined && (statusCode === 404 || statusCode === 405)
        ? 'This Theorem does not offer expansion yet.'
        : describeError(new TheoremError({ statusCode, body }))
    super({ message: reason, statusCode, body })
    this.reason = reason
  }
  /** Why, for a person: the error's message also carries the status and body. */
  readonly reason: string
}

/** One per deliberate user action; reused on every retry and resume of that action. */
export function mintExpansionOperationId(): string {
  return crypto.randomUUID()
}

const sameOwner = (left: SendOwner, right: SendOwner) =>
  left.tenantId === right.tenantId && left.principalId === right.principalId

const ownerOf = (session: Theorem.Bootstrap): SendOwner => ({
  tenantId: session.tenantId,
  principalId: session.principalId,
})

/** The wire body, in one key order, so the same action always has the same bytes. */
function requestBody({
  projectId,
  seed,
  instruction,
  placement,
}: ExpansionInput): string {
  const canonicalSeed: ExpansionSeed =
    seed.kind === 'chat_block'
      ? {
          kind: 'chat_block',
          threadId: seed.threadId,
          messageId: seed.messageId,
          blockId: seed.blockId,
          revisionId: seed.revisionId,
        }
      : {
          kind: 'chat_message',
          threadId: seed.threadId,
          messageId: seed.messageId,
        }
  return JSON.stringify({
    projectId,
    seed: canonicalSeed,
    ...(instruction === undefined ? {} : { instruction }),
    ...(placement === undefined
      ? {}
      : {
          placement: {
            surface: placement.surface,
            ...(placement.slot === undefined ? {} : { slot: placement.slot }),
          },
        }),
  })
}

const text = (value: unknown) =>
  typeof value === 'string' && value ? value : undefined

function isJournalEntry(value: unknown): value is JournalEntry {
  const entry = value as
    | {
        operationId?: unknown
        body?: unknown
        savedAtMs?: unknown
        owner?: { tenantId?: unknown; principalId?: unknown } | null
      }
    | null
    | undefined
  return (
    typeof entry?.operationId === 'string' &&
    typeof entry.body === 'string' &&
    typeof entry.savedAtMs === 'number' &&
    typeof entry.owner?.tenantId === 'string' &&
    typeof entry.owner.principalId === 'string'
  )
}

function isExpansionResponse(value: unknown): value is XanaduExpansionResponse {
  const result = value as
    | {
        record?: { threadId?: unknown } | null
        run?: { runId?: unknown } | null
        receipt?: unknown
      }
    | undefined
  return (
    typeof result?.record?.threadId === 'string' &&
    typeof result.run?.runId === 'string' &&
    typeof result.receipt === 'object' &&
    result.receipt !== null
  )
}

async function readAnswer(response: Response) {
  const raw = await response.text().catch(() => '')
  try {
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : undefined
  } catch {
    // An intermediary can answer without a Theorem problem.
    return undefined
  }
}

/** Over any storage with sessionStorage's shape, so a test can stand in a reload. */
export function createXanaduExpansions(
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
) {
  /** The readable entries; anything else in the slot cannot be replayed. */
  const readAll = (): Record<string, JournalEntry> => {
    try {
      const raw = storage.getItem(JOURNAL)
      const parsed: unknown = raw ? JSON.parse(raw) : {}
      if (!parsed || typeof parsed !== 'object') return {}
      return Object.fromEntries(
        Object.entries(parsed).filter((pair): pair is [string, JournalEntry] =>
          isJournalEntry(pair[1]),
        ),
      )
    } catch {
      return {}
    }
  }
  const writeAll = (entries: Record<string, JournalEntry>) => {
    if (Object.keys(entries).length === 0) storage.removeItem(JOURNAL)
    else storage.setItem(JOURNAL, JSON.stringify(entries))
  }
  const save = (entry: JournalEntry) =>
    writeAll({ ...readAll(), [entry.operationId]: entry })
  const remove = (operationId: string) => {
    const entries = readAll()
    if (!(operationId in entries)) return
    delete entries[operationId]
    writeAll(entries)
  }
  const currentOwner = async () => ownerOf(await bootstrap())
  const seedOf = (entry: JournalEntry): ExpansionSeed | undefined => {
    try {
      const seed = (JSON.parse(entry.body) as Partial<ExpansionInput>).seed
      return typeof seed?.threadId === 'string' ? seed : undefined
    } catch {
      return undefined
    }
  }
  const view = (
    entry: JournalEntry,
    seed: ExpansionSeed,
  ): PendingExpansion => ({
    operationId: entry.operationId,
    seed,
    ...(entry.threadId ? { threadId: entry.threadId } : {}),
    ...(entry.branchId ? { branchId: entry.branchId } : {}),
    savedAtMs: entry.savedAtMs,
  })
  /** This identity's readable entries; another identity's are never offered. */
  const ownedBy = (owner: SendOwner) =>
    Object.values(readAll()).flatMap((entry) => {
      const seed = sameOwner(entry.owner, owner) ? seedOf(entry) : undefined
      return seed ? [view(entry, seed)] : []
    })

  async function send(
    operationId: string,
    body: string,
    owner: SendOwner,
  ): Promise<ExpansionOutcome> {
    const saved = readAll()[operationId]
    if (saved && !sameOwner(saved.owner, owner)) {
      throw new Error(
        'This expansion belongs to another signed-in account, so it was not sent.',
      )
    }
    if (saved && saved.body !== body) {
      throw new Error(
        'An expansion under this operation is awaiting recovery for a different passage. Resume or dismiss it first.',
      )
    }
    const entry: JournalEntry = saved ?? {
      operationId,
      body,
      owner,
      savedAtMs: Date.now(),
    }
    // Saved before the first byte leaves, so a reload mid-flight can resume it.
    if (!saved) save(entry)
    const answer = await mutate(
      async (headers) => {
        // A 403 retry re-bootstraps; the replay must still be this owner's.
        if (!sameOwner(ownerOf(await bootstrap()), owner)) {
          throw new Error(
            'The signed-in account changed, so this expansion was not sent.',
          )
        }
        const response = await theorem().fetch(
          new URL(PATH, window.location.origin).toString(),
          {
            method: 'POST',
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
              ...headers,
            },
            body,
          },
        )
        const payload = await readAnswer(response)
        // A stale CSRF token: mutate refreshes it and retries under the same key.
        if (response.status === 403 && !isFailureCode(payload?.code)) {
          throw new TheoremError({ statusCode: 403, body: payload })
        }
        return { status: response.status, payload }
      },
      { idempotencyKey: operationId },
    )
    const { status, payload } = answer
    if (status === 202) {
      const threadId = text(payload?.threadId)
      const branchId = text(payload?.branchId)
      save({
        ...entry,
        ...(threadId ? { threadId } : {}),
        ...(branchId ? { branchId } : {}),
      })
      return {
        status: 'pending',
        operationId,
        ...(threadId ? { threadId } : {}),
        ...(branchId ? { branchId } : {}),
      }
    }
    if (status === 200 || status === 201) {
      if (!isExpansionResponse(payload)) {
        // Accepted, but the answer is unreadable: resuming reads it back.
        throw new Error(
          'Theorem took the expansion but its answer did not name the new branch. Resume it to read the result.',
        )
      }
      remove(operationId)
      return {
        status: 'dispatched',
        reused: payload.receipt.reused,
        record: payload.record,
        receipt: payload.receipt,
        run: payload.run,
      }
    }
    const code = text(payload?.code)
    // The branch committed but its turn was refused: the branch stays the
    // person's, and the same key completes it once the cause is fixed, so the
    // entry is kept (with the branch it made) for an explicit resume.
    if (code === 'xanadu_expansion_send_refused') {
      const threadId = text(payload?.threadId)
      const branchId = text(payload?.branchId)
      save({
        ...entry,
        ...(threadId ? { threadId } : {}),
        ...(branchId ? { branchId } : {}),
      })
      throw new XanaduExpansionRefused(operationId, code, status, payload)
    }
    // As the send journal reads verdicts: a named refusal or Theorem's own
    // coded 4xx settles the operation, and so does any 4xx to a first send,
    // which cannot have gone in. Auth, throttling and 5xx say nothing, nor does
    // an uncoded answer to a replay (a proxy's 404): keep it for resume.
    if (
      isFailureCode(code) ||
      (status >= 400 &&
        status < 500 &&
        !NO_VERDICT.has(status) &&
        (code !== undefined || !saved))
    ) {
      remove(operationId)
      throw new XanaduExpansionRefused(operationId, code, status, payload)
    }
    throw new TheoremError({
      message: `Theorem answered ${status}`,
      statusCode: status,
      body: payload,
    })
  }

  return {
    /** Sends one expansion; the same operationId always sends the same request. */
    async expand({
      operationId,
      ...input
    }: ExpansionRequest): Promise<ExpansionOutcome> {
      return send(operationId, requestBody(input), await currentOwner())
    },
    /** Replays a saved expansion: the same operationId and the same bytes. */
    async resume(operationId: string): Promise<ExpansionOutcome> {
      const saved = readAll()[operationId]
      if (!saved)
        throw new Error('That expansion is no longer awaiting recovery.')
      return send(operationId, saved.body, await currentOwner())
    },
    /** The current identity's saved expansions, oldest first; another identity's never appear. */
    async listPending(sourceThreadId?: string): Promise<PendingExpansion[]> {
      return ownedBy(await currentOwner())
        .filter(
          (pending) =>
            sourceThreadId === undefined ||
            pending.seed.threadId === sourceThreadId,
        )
        .sort((left, right) => left.savedAtMs - right.savedAtMs)
    },
    /** The saved expansion of exactly this request, if this identity has one. */
    async findPending(
      input: ExpansionInput,
    ): Promise<PendingExpansion | undefined> {
      const body = requestBody(input)
      const entries = readAll()
      return ownedBy(await currentOwner()).find(
        (pending) => entries[pending.operationId]?.body === body,
      )
    },
    /** Forgets a saved expansion here; Theorem's own record is untouched. */
    discard(operationId: string) {
      remove(operationId)
    },
  }
}

let expansions: ReturnType<typeof createXanaduExpansions> | undefined
const journal = () =>
  (expansions ??= createXanaduExpansions(window.sessionStorage))

export function expandIntoBranch(
  request: ExpansionRequest,
): Promise<ExpansionOutcome> {
  return journal().expand(request)
}

export function resumeExpansion(
  operationId: string,
): Promise<ExpansionOutcome> {
  return journal().resume(operationId)
}

export function listPendingExpansions(
  sourceThreadId?: string,
): Promise<PendingExpansion[]> {
  return journal().listPending(sourceThreadId)
}

export function findPendingExpansion(
  input: ExpansionInput,
): Promise<PendingExpansion | undefined> {
  return journal().findPending(input)
}

export function discardPendingExpansion(operationId: string): void {
  journal().discard(operationId)
}

/** Stops an expansion's run through the existing run cancel. */
export function cancelExpansionRun(runId: string) {
  return mutate((headers) =>
    theorem().chat.runs.cancel({
      runId,
      ...headers,
      reason: 'Stopped from a Xanadu expansion',
    }),
  )
}
