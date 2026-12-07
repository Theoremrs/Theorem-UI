// SOURCING: @theoremharness/sdk generated `pullRequests` errors (409 ConflictError carries a
// PullRequestRefusal or a Problem; 502 is pr_outcome_unknown) and the server's contract in Theorem
// rustyred-thg-server theorem_work_pulls.rs: a typed refusal, and GitHub refusing a first attempt,
// mean nothing was written; a 502 leaves the key pending, and the same request under the same key
// looks GitHub up before it writes, never writing twice. Servers before that file's
// could_not_check/could_not_record answered a failed lookup or store write with the cause's own
// code while the key stayed pending, so codes are trusted only as listed below. No upstream file.
//
// How a pull-request write's answer is read, and how GitHub's current state settles an
// unconfirmed one. Never sends anything.
import type { Theorem } from '@theoremharness/sdk'
import type { PrCreateRequest, PrMergeRequest } from './pr-wire'
import type { ReceiptRead, SendResult } from './scm-intents'

const statusOf = (error: unknown): number | undefined => {
  const status = (error as { statusCode?: unknown } | null)?.statusCode
  return typeof status === 'number' ? status : undefined
}

const bodyOf = (error: unknown): Record<string, unknown> | undefined => {
  const body = error !== null && typeof error === 'object' && 'body' in error ? (error as { body: unknown }).body : undefined
  return body !== null && typeof body === 'object' ? (body as Record<string, unknown>) : undefined
}

const short = (sha: unknown) => (typeof sha === 'string' ? sha.slice(0, 7) : 'unknown')

/** What GitHub's mergeable state means for the person, in GitHub's own vocabulary. */
export function describeMergeableState(state: string | undefined, mergeable: boolean | undefined): string | undefined {
  switch (state) {
    case 'dirty':
      return 'The branch has conflicts with its base. Resolve them on a computer and push, then merge.'
    case 'blocked':
      return 'A required review or check has not passed yet.'
    case 'behind':
      return 'The base branch has moved. Update this branch first.'
    case 'unstable':
      return 'Some checks are failing, though they are not required.'
    case 'draft':
      return 'This is a draft. Mark it ready for review on GitHub before merging.'
    case 'unknown':
      return 'GitHub is still working out whether this can merge. Refresh in a moment.'
    case 'clean':
    case 'has_hooks':
      return undefined
    default:
      return mergeable === false ? 'GitHub reports that this pull request cannot be merged as it stands.' : undefined
  }
}

/** The server's typed refusals and GitHub answers that wrote nothing. */
export function refusalMessage(code: string | undefined, body: Record<string, unknown> | undefined): string | undefined {
  switch (code) {
    case 'stale_pr_head':
      return `The pull request has new commits since you reviewed it (reviewed ${short(body?.expectedHeadSha)}, now ${short(body?.actualHeadSha)}). Refresh and review again.`
    case 'pr_not_mergeable':
      // Covers closed, draft, conflicting and blocked pull requests. GitHub's mergeable state says
      // which when it has one; a closed pull request has none, and the server's detail says so.
      return describeMergeableState(body?.mergeableState as string | undefined, undefined)
    case 'merge_method_not_allowed': {
      const allowed = Array.isArray(body?.allowedMergeMethods) ? (body.allowedMergeMethods as string[]).join(', ') : undefined
      return `This repository does not allow ${String(body?.mergeMethod ?? 'that method')} merges${allowed ? `; it allows ${allowed}` : ''}.`
    }
    case 'pr_already_merged':
      return 'This pull request was already merged.'
    case 'pr_already_exists':
      return `An open pull request from this branch into that base already exists${body?.number !== undefined ? ` (#${String(body.number)})` : ''}.`
    case 'repo_not_reachable':
      return 'Theorem cannot reach this repository with your GitHub access. Check its name, or connect GitHub for it in Theorem.'
    case 'work_github_forbidden':
      return 'GitHub refused this with your access. Nothing was written.'
    case 'work_github_rate_limited':
      return 'GitHub is limiting requests right now. Nothing was written; try again in a few minutes.'
    case 'work_github_disabled':
      return 'GitHub is turned off for Theorem’s work tracker.'
    default:
      return undefined
  }
}

/** Refusal facts worth keeping with the intent (numbers and commit ids, never a credential). */
function factsOf(body: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!body) return undefined
  const facts: Record<string, unknown> = {}
  for (const key of ['number', 'expectedHeadSha', 'actualHeadSha', 'mergeCommitSha', 'mergeable', 'mergeableState', 'mergeMethod', 'allowedMergeMethods'])
    if (body[key] !== undefined) facts[key] = typeof body[key] === 'bigint' ? Number(body[key]) : body[key]
  return Object.keys(facts).length ? facts : undefined
}

/**
 * The server's typed pull-request refusals. It answers one only after checking GitHub, and on a
 * resend only after its lookup found nothing under the key, so one settles a resent write too.
 */
const PR_REFUSALS: ReadonlySet<string> = new Set(['stale_pr_head', 'pr_not_mergeable', 'merge_method_not_allowed', 'pr_already_merged', 'pr_already_exists'])

/**
 * What a first send is refused with when nothing was written: checks made before the key is
 * recorded as pending, and GitHub refusing the write itself. Not here: store failures
 * (`work_write_conflict`, `work_store_unavailable`), which can follow a write GitHub took, and any
 * code this list does not name.
 */
const FIRST_SEND_REFUSALS: ReadonlySet<string> = new Set([
  ...PR_REFUSALS,
  'csrf_token_required',
  'csrf_token_refused',
  'idempotency_key_required',
  'repo_not_reachable',
  'work_disabled',
  'work_invalid',
  'work_not_found',
  'work_github_disabled',
  'work_github_forbidden',
  'work_github_not_found',
  'work_github_rejected',
  'work_github_rate_limited',
])

const detailOf = (body: Record<string, unknown> | undefined) =>
  typeof body?.detail === 'string' ? body.detail : typeof body?.title === 'string' ? body.title : undefined

/** The server's detail as a sentence, so the phone's own words can follow it. */
const sentence = (text: string) => (/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`)

/**
 * How a failed pull-request write is read. `resent` is true when this send repeats an operation
 * id that was sent before, whose write may already be on GitHub.
 *
 * - Any 502, or `pr_outcome_unknown`: the write may have happened. Only the same request under the
 *   same key settles it.
 * - `idempotency_key_reused`: the key already names a different request, which may have run.
 * - `work_request_in_flight`: an earlier send under this key is still running and may yet write.
 * - A typed pull-request refusal: nothing was written, on a first send or a resend.
 * - Another listed code on a first send: nothing was written. On a resend the same code can come
 *   from a lookup that failed while the earlier write stood, so it stays unconfirmed.
 * - Any other code, 401, 408, 425, a 4xx without a code, any other 5xx, or no answer: not known.
 */
export function classifyPrFailure(error: unknown, context: { resent: boolean }): Exclude<SendResult, { kind: 'ok' }> {
  const status = statusOf(error)
  const body = bodyOf(error)
  const code = typeof body?.code === 'string' ? body.code : undefined
  if (status === 502 || code === 'pr_outcome_unknown')
    return {
      kind: 'uncertain',
      reason: 'GitHub did not answer, so this may or may not have happened. Sending it again uses the same key: Theorem looks GitHub up first and writes only if nothing is there.',
    }
  if (code === 'idempotency_key_reused')
    return { kind: 'uncertain', reason: 'Theorem already holds a different request under this key, and it may have run. Check the pull request on GitHub.' }
  // A 409 with a code, shaped like a refusal, but the earlier send under this key has not finished.
  if (code === 'work_request_in_flight')
    return { kind: 'uncertain', reason: 'An earlier send of this request is still running. Check its outcome in a moment.' }
  if (code !== undefined && (PR_REFUSALS.has(code) || (!context.resent && FIRST_SEND_REFUSALS.has(code)))) {
    const facts = factsOf(body)
    return { kind: 'refused', code, message: refusalMessage(code, body) ?? detailOf(body) ?? 'Theorem declined this request. Nothing was written.', ...(facts ? { facts } : {}) }
  }
  if (code !== undefined && context.resent && FIRST_SEND_REFUSALS.has(code))
    return {
      kind: 'uncertain',
      reason: `${sentence(detailOf(body) ?? 'Theorem declined this send')} The earlier send may still have gone through, so check the pull request on GitHub before doing anything else.`,
    }
  if (status === 401)
    return { kind: 'uncertain', reason: 'Theorem asked you to sign in again. After signing in, send it again: the same key never writes twice.' }
  if (status !== undefined && status >= 500)
    return { kind: 'uncertain', reason: 'Theorem failed while handling this. It may have finished before failing.' }
  if (code !== undefined)
    return { kind: 'uncertain', reason: `${sentence(detailOf(body) ?? `Theorem answered ${code}`)} It is not known whether this went through.` }
  return { kind: 'uncertain', reason: 'No answer from Theorem.' }
}

/** Runs one pull-request write and reads its answer. Never retries. */
export async function sendPr(run: () => Promise<unknown>, context: { resent: boolean }): Promise<SendResult> {
  try {
    const result = await run()
    return { kind: 'ok', result: plain(result) }
  } catch (error) {
    return classifyPrFailure(error, context)
  }
}

/** The fields of an answer worth keeping with a confirmed intent, as JSON-safe values. */
function plain(result: unknown): Record<string, unknown> {
  if (result === null || typeof result !== 'object') return {}
  return JSON.parse(JSON.stringify(result, (_key, value: unknown) => (typeof value === 'bigint' ? Number(value) : value))) as Record<string, unknown>
}

/** Clock difference tolerated between the phone and GitHub when matching a pull request to an intent. */
const CLOCK_SKEW_MS = 2 * 60 * 1000

const headMatches = (ref: Theorem.PullRequestRef, head: string) => (head.includes(':') ? ref.label === head : ref.branch === head)

/**
 * Settles an unconfirmed open from GitHub's open pull requests for that head. One opened since
 * the intent was recorded is the outcome. One that was already open means this request could not
 * have opened another (GitHub allows one open pull request per head and base).
 */
export function readCreateOutcome(request: PrCreateRequest, intentCreatedAtMs: number, open: readonly Theorem.PullRequest[]): ReceiptRead {
  const found = open.find((pr) => pr.state === 'open' && headMatches(pr.head, request.head) && pr.base.branch === request.base)
  if (!found)
    return {
      kind: 'unsettled',
      reason: `GitHub shows no open pull request from ${request.head} into ${request.base} yet. Sending again uses the same key and opens it only if Theorem finds none.`,
    }
  const number = Number(found.number)
  if (Date.parse(found.createdAt) >= intentCreatedAtMs - CLOCK_SKEW_MS)
    return { kind: 'completed', outcome: { number, url: found.url ?? null, head: { sha: found.head.sha, branch: found.head.branch } } }
  return {
    kind: 'failed',
    code: 'pr_already_exists',
    message: `Pull request #${number} from this branch was already open, so this request did not open another.`,
  }
}

/** Settles an unconfirmed merge from the pull request as GitHub shows it now. */
export function readMergeOutcome(request: PrMergeRequest, pr: Theorem.PullRequest): ReceiptRead {
  if (pr.merged) {
    if (pr.head.sha === request.expectedHeadSha)
      return { kind: 'completed', outcome: { merged: true, number: request.number, headSha: pr.head.sha, mergeCommitSha: pr.mergeCommitSha ?? null } }
    return { kind: 'failed', code: 'pr_already_merged', message: 'It was merged at a different head, so not by this request.' }
  }
  if (pr.state === 'closed') return { kind: 'failed', code: 'pr_closed', message: 'The pull request was closed without merging.' }
  if (pr.head.sha !== request.expectedHeadSha)
    return {
      kind: 'failed',
      code: 'stale_pr_head',
      message: `The pull request has new commits (reviewed ${short(request.expectedHeadSha)}, now ${short(pr.head.sha)}), so this merge can no longer apply.`,
    }
  return { kind: 'unsettled', reason: 'Not merged yet. Sending again uses the same key and merges only if it still has not happened.' }
}

/** Theorem has no route that lists a pull request's comments, so only a resend can settle one. */
export const COMMENT_UNSETTLED: ReceiptRead = {
  kind: 'unsettled',
  reason: 'Theorem cannot list review comments yet. Sending again uses the same key and posts it only if Theorem finds it was not posted.',
}
