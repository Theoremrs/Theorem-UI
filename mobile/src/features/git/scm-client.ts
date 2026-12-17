// SOURCING: @theoremharness/sdk ScmRefusal / ScmOutcomeUncertain (what WorkspaceScm's durable
// mutations throw) and isDefiniteRefusal (the one rule for "the owner answered no" on any other
// error); the SCM owner's typed refusal codes (Theorem theorem-ide-runtime scm guard). No upstream file:
// T3's client talks to its own server, which retries for it; Theorem's owner never retries.
//
// The phone's door to Git on a workspace host. Reads go straight through. Every write
// goes through the intent journal (scm-intents.ts) with a stable operation id and the
// exact preconditions the person reviewed; this module only says how an answer is read.
import { ScmOutcomeUncertain, ScmRefusal, isDefiniteRefusal } from '@theoremharness/sdk'
import type { ReceiptRead, SendResult } from './scm-intents'

// Same reading as lib/theorem's statusOf; kept here so this module loads without the Keychain.
const statusOf = (error: unknown): number | undefined => {
  const status = (error as { statusCode?: unknown } | null)?.statusCode
  return typeof status === 'number' ? status : undefined
}

/**
 * The owner's typed refusals. Each means the host checked and changed nothing.
 * Codes the phone does not know yet still count as refusals when the SDK rule says so.
 */
export const SCM_REFUSALS = {
  stale_head: 'The branch moved since you reviewed it. Refresh and review again.',
  stale_branch: 'The checkout is on a different branch now. Refresh and review again.',
  stale_content: 'A selected file changed since you reviewed it. Refresh and review again.',
  stale_remote_head: 'The remote branch moved since you looked. Refresh and review again.',
  operation_interrupted: 'The earlier attempt stopped before it changed anything. Nothing was applied.',
  non_fast_forward: 'The remote branch has commits this one lacks. Pull first; Theorem never force-pushes for you.',
  push_rejected: 'The remote refused the push.',
  diverged: 'This branch and its upstream have both moved. Pull or rebase on the host, then push.',
  dirty_worktree: 'The checkout has uncommitted changes that this action would overwrite.',
  no_upstream: 'This branch has no upstream to push to or pull from.',
  branch_in_use: 'That branch is checked out in another worktree.',
  nothing_selected: 'No files were selected.',
} as const

export type ScmRefusalCode = keyof typeof SCM_REFUSALS

const bodyOf = (error: unknown) =>
  error !== null && typeof error === 'object' && 'body' in error ? (error as { body: unknown }).body : undefined

function codeAndMessage(error: unknown): { code?: string; message?: string } {
  const body = bodyOf(error)
  if (body === null || typeof body !== 'object') return {}
  const record = body as Record<string, unknown>
  const text = [record.message, record.detail, record.title].find((value) => typeof value === 'string') as string | undefined
  return { code: typeof record.code === 'string' ? record.code : undefined, message: text }
}

/**
 * How a failed write is read. A refusal must come from the owner, typed: a 4xx
 * carrying a code, by the SDK's own rule (which already treats 401/403/408/425/429
 * as "ask again", not "no"). Anything else — a dropped connection, a timeout, a
 * 5xx, a body the phone cannot read — may have reached the host, so it is uncertain.
 */
export function classifyScmFailure(error: unknown): Exclude<SendResult, { kind: 'ok' }> {
  // WorkspaceScm already split its failures: no answer, a timeout or a 5xx is this class.
  if (error instanceof ScmOutcomeUncertain) return noAnswer(statusOf(error.cause))
  const refusal = ScmRefusal.from(error)
  const { code, message } = refusal ? { code: refusal.code as string, message: refusal.message } : codeAndMessage(error)
  // Two owner answers arrive as a 409 with a code, the shape of a refusal, but do not
  // mean "nothing happened". Both leave the intent for the receipt to settle.
  if (code === 'operation_outcome_unknown')
    return { kind: 'uncertain', reason: 'The workspace host could not tell whether this happened. Check its outcome before sending again.' }
  if (code === 'operation_id_reused')
    // This id already names another request on the host, and that request may have run.
    return { kind: 'uncertain', reason: 'The host already holds a different request under this operation id. Check its outcome.' }
  if (refusal || isDefiniteRefusal(error)) {
    const known = code !== undefined && code in SCM_REFUSALS ? SCM_REFUSALS[code as ScmRefusalCode] : undefined
    return { kind: 'refused', code: code ?? 'refused', message: known ?? message ?? 'The workspace host declined this request.' }
  }
  return noAnswer(statusOf(error))
}

function noAnswer(status: number | undefined): Exclude<SendResult, { kind: 'ok' | 'refused' }> {
  if (status === 401 || status === 403)
    return { kind: 'uncertain', reason: 'Theorem asked you to sign in again. After signing in, check the outcome before sending again.' }
  if (status !== undefined && status >= 500)
    return { kind: 'uncertain', reason: 'The workspace host failed while handling this. It may have finished before failing.' }
  return { kind: 'uncertain', reason: 'No answer from the workspace host.' }
}

/** Runs one write and reads its answer. Never retries. */
export async function sendScm(run: () => Promise<unknown>): Promise<SendResult> {
  try {
    const result = await run()
    return { kind: 'ok', result: result !== null && typeof result === 'object' ? (result as Record<string, unknown>) : {} }
  } catch (error) {
    return classifyScmFailure(error)
  }
}

/**
 * The owner's receipt (`theorem-scm-receipt/1`), as the host returns it from `scm.receipt`:
 * `{ state: 'completed', outcome }`, `{ state: 'failed', refusal: {code, message} }`,
 * `{ state: 'admitted', in_progress? }` or `{ state: 'unknown' }` (no record for this actor
 * and workspace, which never means nothing happened). Anything else is unreadable,
 * which keeps the intent uncertain rather than guessing.
 */
export function readReceipt(receipt: unknown): ReceiptRead {
  if (receipt === null || typeof receipt !== 'object') return { kind: 'unreadable', reason: 'The host returned no receipt.' }
  const record = receipt as Record<string, unknown>
  switch (record.state) {
    case 'completed':
      return { kind: 'completed', outcome: (record.outcome as Record<string, unknown> | undefined) ?? {} }
    case 'failed': {
      // `refusal` is `{code, message, detail}`; `code` is null for a plain failure the
      // owner still knows changed nothing.
      const refusal = (record.refusal ?? {}) as Record<string, unknown>
      const code = typeof refusal.code === 'string' ? refusal.code : 'failed'
      const known = code in SCM_REFUSALS ? SCM_REFUSALS[code as ScmRefusalCode] : undefined
      return {
        kind: 'failed',
        code,
        message: known ?? (typeof refusal.message === 'string' && refusal.message ? refusal.message : 'The host recorded this operation as failed.'),
      }
    }
    case 'admitted':
      // Still running (`in_progress`), or interrupted and not yet reconcilable.
      return { kind: 'admitted' }
    case 'unknown':
      return { kind: 'unknown' }
    default:
      return { kind: 'unreadable', reason: 'The host returned a receipt this version of Theorem cannot read.' }
  }
}

/** A receipt read that itself failed. */
export function receiptReadFailure(error: unknown): ReceiptRead {
  const status = statusOf(error)
  if (status === 404) return { kind: 'unreadable', reason: 'This host does not keep Git receipts yet.' }
  return { kind: 'unreadable', reason: error instanceof Error && error.message ? error.message : 'The receipt could not be read.' }
}
