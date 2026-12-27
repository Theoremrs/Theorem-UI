// SOURCING: @theoremharness/sdk `client.work.pullRequests` (create, merge, comment), generated from
// Theorem rustyred-thg-server theorem_work_pulls.rs (`/api/work/v1/repos/{owner}/{repo}/pulls`). No
// upstream file: T3 opens pull requests through its own server's provider integration, with the
// token on the machine; Theorem keeps the person's GitHub token on the server.
//
// How a journaled pull-request write becomes one SDK call. The server keys each write by its
// Idempotency-Key and digests the request it parsed, so an explicit resend must rebuild the same
// call from the stored request (which has been through JSON in SQLite). The CSRF token is read
// fresh for each send and never stored.
//
// The repository is always named explicitly (owner and name, chosen by the person): a workspace
// carries no repository identity, so the phone never derives one from a checkout or a remote URL.
import type { Theorem, TheoremClient } from '@theoremharness/sdk'
import { isOperationId } from './scm-wire'

export type PrOperation = 'pr.create' | 'pr.merge' | 'pr.comment'

export const isPrOperation = (operation: string): operation is PrOperation =>
  operation === 'pr.create' || operation === 'pr.merge' || operation === 'pr.comment'

export type PrRepository = { owner: string; repo: string }

export type PrCreateRequest = PrRepository & {
  head: string
  base: string
  title: string
  bodyMarkdown: string | null
  draft: boolean
}

/** A merge names the head the person reviewed and the method; the server never forces or changes method. */
export type PrMergeRequest = PrRepository & {
  number: number
  expectedHeadSha: string
  mergeMethod: Theorem.PullRequestMergeMethod
}

/** A review comment on one line of the diff at `commitId`, the head the person was reading. */
export type PrCommentRequest = PrRepository & {
  number: number
  commitId: string
  path: string
  line: number
  side: Theorem.PullRequestDiffSide
  bodyMarkdown: string
}

export type PrWrite =
  | { operation: 'pr.create'; request: PrCreateRequest }
  | { operation: 'pr.merge'; request: PrMergeRequest }
  | { operation: 'pr.comment'; request: PrCommentRequest }

/** The SDK calls a journaled pull-request write may make. */
export type PullRequestWriter = Pick<TheoremClient['work']['pullRequests'], 'create' | 'merge' | 'comment'>

// GitHub's naming rules: an owner is 1–39 letters, digits or inner hyphens; a repository name is
// letters, digits, `.`, `_` and `-`, and never `.` or `..`.
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/
const REPO = /^[A-Za-z0-9._-]{1,100}$/
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const MERGE_METHODS: ReadonlySet<string> = new Set(['merge', 'squash', 'rebase'])

/**
 * Reads what the person typed as a repository: `owner/name`, or a GitHub web or SSH address.
 * undefined when it does not name exactly one repository.
 */
export function parseRepository(text: string): PrRepository | undefined {
  const match = /^(?:https:\/\/github\.com\/|git@github\.com:)?([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(text.trim())
  const owner = match?.[1]
  const repo = match?.[2]
  if (owner === undefined || repo === undefined) return undefined
  if (!OWNER.test(owner) || !REPO.test(repo) || repo === '.' || repo === '..') return undefined
  return { owner, repo }
}

export const repositoryLabel = (repository: PrRepository) => `${repository.owner}/${repository.repo}`

const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0
const positive = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0

/**
 * Throws for a write the server could not take, so the caller refuses it before it is
 * journaled: a check after journaling would leave a "not confirmed" intent for a request
 * that never left the phone.
 */
export function checkPrWrite(operation: PrOperation, operationId: string, request: Record<string, unknown>): void {
  if (!isOperationId(operationId)) throw new Error(`Not a valid operation id: ${operationId}`)
  const named = typeof request.owner === 'string' && typeof request.repo === 'string' ? parseRepository(`${request.owner}/${request.repo}`) : undefined
  if (!named || named.owner !== request.owner || named.repo !== request.repo) throw new Error('A pull request write must name one GitHub repository')
  switch (operation) {
    case 'pr.create':
      if (!text(request.head) || !text(request.base)) throw new Error('Opening a pull request needs a head and a base branch')
      if (request.head === request.base) throw new Error('The head and base branches are the same')
      if (!text(request.title)) throw new Error('A pull request needs a title')
      if (typeof request.draft !== 'boolean') throw new Error('A pull request is either a draft or ready for review')
      return
    case 'pr.merge':
      if (!positive(request.number)) throw new Error('A merge names one pull request')
      if (typeof request.expectedHeadSha !== 'string' || !COMMIT.test(request.expectedHeadSha))
        throw new Error('A merge names the full head commit that was reviewed')
      if (typeof request.mergeMethod !== 'string' || !MERGE_METHODS.has(request.mergeMethod)) throw new Error('A merge names its method')
      return
    case 'pr.comment':
      if (!positive(request.number)) throw new Error('A comment names one pull request')
      if (typeof request.commitId !== 'string' || !COMMIT.test(request.commitId)) throw new Error('A comment names the full commit it was written on')
      if (!text(request.path) || !positive(request.line)) throw new Error('A comment names a file and a line')
      if (request.side !== 'left' && request.side !== 'right') throw new Error('A comment names the side of the diff')
      if (!text(request.bodyMarkdown)) throw new Error('A comment needs words')
      return
  }
}

/** Sends one journaled pull-request write under its operation id as the Idempotency-Key. */
export async function sendPrWrite(
  api: PullRequestWriter,
  operation: PrOperation,
  operationId: string,
  request: Record<string, unknown>,
  csrfToken: string,
): Promise<unknown> {
  checkPrWrite(operation, operationId, request)
  const keys = { owner: request.owner as string, repo: request.repo as string, 'X-CSRF-Token': csrfToken, 'Idempotency-Key': operationId }
  // One attempt: TheoremClient already defaults to no retries; this keeps it so for these writes
  // whatever the client's options, so only the person resends, under the same key.
  const once = { maxRetries: 0 }
  switch (operation) {
    case 'pr.create': {
      const r = request as PrCreateRequest
      return api.create({ ...keys, head: r.head, base: r.base, title: r.title, draft: r.draft, ...(r.bodyMarkdown ? { bodyMarkdown: r.bodyMarkdown } : {}) }, once)
    }
    case 'pr.merge': {
      const r = request as PrMergeRequest
      return api.merge({ ...keys, number: r.number, expectedHeadSha: r.expectedHeadSha, mergeMethod: r.mergeMethod }, once)
    }
    case 'pr.comment': {
      const r = request as PrCommentRequest
      return api.comment({ ...keys, number: r.number, commitId: r.commitId, path: r.path, line: r.line, side: r.side, bodyMarkdown: r.bodyMarkdown }, once)
    }
  }
}
