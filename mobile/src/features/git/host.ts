// SOURCING: session.bootstrap (account identity, CSRF token), remoteWorkspaces.list (workspaces the
// person can choose), work.pullRequests (pull requests through Theorem, the GitHub token kept on
// the server), the local SQLite database (intent journal). The Git calls themselves go through a
// GitHost, implemented over the SDK's WorkspaceScm in scm-host.ts.
//
// One door from the Git screens to a workspace host and to pull requests. Writes always pass
// through the intent journal: a stable operation id, persisted before the request leaves, never
// resent under a fresh id.
import type { ScmWorktree } from '@theoremharness/sdk'
import { config } from '@/lib/config'
import { db } from '@/lib/local-db'
import { describeError, theorem } from '@/lib/theorem'
import type { OwnerCommitRequest } from './commit-draft'
import type {
  GitTarget,
  ScmBranchInput,
  ScmBranchRequest,
  ScmChangedFileInput,
  ScmDiffInput,
  ScmPullRequest,
  ScmPushRequest,
  ScmStatusInput,
} from './model'
import { COMMENT_UNSETTLED, readCreateOutcome, readMergeOutcome, refusalMessage, sendPr } from './pr-client'
import { type PrCreateRequest, type PrMergeRequest, type PrOperation, type PrWrite, checkPrWrite, isPrOperation, sendPrWrite } from './pr-wire'
import { readReceipt, receiptReadFailure, sendScm } from './scm-client'
import { createScmHost } from './scm-host'
import {
  type AccountScope,
  type ReceiptRead,
  type ScmIntent,
  type ScmIntentStore,
  type ScmOperation,
  type SendResult,
  createScmIntentStore,
  newIntent,
  reconcileIntent,
  resendIntent,
  sendIntent,
} from './scm-intents'
import { checkWrite } from './scm-wire'

export type { ScmBranchInput, ScmDiffInput } from './model'

/** What the Git screens need from a workspace host. Each write carries the operation id it is journaled under. */
export type GitHost = {
  status(): Promise<ScmStatusInput>
  branchList(): Promise<{ branches: ScmBranchInput[]; default_branch: string | null }>
  changes(): Promise<{ files: ScmChangedFileInput[]; additions: number; deletions: number }>
  diff(input: { path?: string; staged?: boolean; maxLines?: number }): Promise<ScmDiffInput>
  worktrees(): Promise<ScmWorktree[]>
  /** Sends one journaled write: the SDK call is rebuilt from the stored request (scm-wire.ts). */
  write(operation: ScmOperation, operationId: string, request: Record<string, unknown>): Promise<unknown>
  /** The owner's record of an operation id (scm.receipt). */
  receipt(operationId: string): Promise<unknown>
}

export type HostAvailability = { kind: 'ready'; host: GitHost } | { kind: 'unavailable'; reason: string }

export async function gitHost(target: GitTarget): Promise<HostAvailability> {
  const session = await theorem().session.bootstrap()
  return { kind: 'ready', host: createScmHost(target, session.csrfToken) }
}

export async function currentAccount(): Promise<AccountScope> {
  const session = await theorem().session.bootstrap()
  return { authority: config.authority, tenantId: session.tenantId, principalId: session.principalId }
}

/**
 * Workspaces the person can choose a checkout in. The phone never derives one from a
 * project id or a folder string: the list is the owner's, and the choice is explicit.
 */
export async function chooseableTargets(account: AccountScope): Promise<GitTarget[]> {
  const workspaces = await theorem().remoteWorkspaces.list()
  return workspaces.map((workspace): GitTarget => ({
    ...account,
    // One environment API per authority (/api/environment/v1); its workspaces are the hosts.
    environmentId: 'environment',
    workspaceId: workspace.workspace_id,
    // The host fills in its own checkout; the phone sends no repository path.
    repository: '',
    label: workspace.active ? workspace.workspace_id : `${workspace.workspace_id} (not running)`,
    role: 'primary',
  }))
}

let intents: ScmIntentStore | undefined
export function scmIntents(): ScmIntentStore {
  intents ??= createScmIntentStore(db())
  return intents
}

type WriteRequest =
  | { operation: 'commit'; request: OwnerCommitRequest }
  | { operation: 'branch' | 'checkout'; request: ScmBranchRequest }
  | { operation: 'push'; request: ScmPushRequest }
  | { operation: 'pull'; request: ScmPullRequest }

/** Journals and sends one Git write. The returned intent may be `uncertain`; the caller shows it. */
export async function runGitIntent(
  input: WriteRequest & { host: GitHost; target: GitTarget; account: AccountScope; workflowId?: string; phase?: number },
): Promise<ScmIntent> {
  const operationId = globalThis.crypto.randomUUID()
  const request = input.request as Record<string, unknown>
  // A request the owner could not take fails here, before it is journaled, not after.
  checkWrite(input.operation, operationId, request)
  const intent = newIntent({
    operationId,
    account: input.account,
    target: input.target,
    operation: input.operation,
    request,
    ...(input.workflowId !== undefined ? { workflowId: input.workflowId, phase: input.phase ?? 0 } : {}),
    nowMs: Date.now(),
  })
  return sendIntent(scmIntents(), intent, (id, stored) => sendScm(() => input.host.write(input.operation, id, stored)))
}

// --- Pull requests -----------------------------------------------------------

/** Pull requests for a repository the person names, through Theorem with their GitHub token on the server. */
export const pullRequests = () => theorem().work.pullRequests

/** A failed pull-request read in the server's words when it named a reason (403 repo_not_reachable, 429, …). */
export function describePullRequestError(error: unknown): string {
  const body = (error as { body?: Record<string, unknown> } | null)?.body
  const code = typeof body?.code === 'string' ? body.code : undefined
  return refusalMessage(code, body) ?? describeError(error)
}

/**
 * One pull-request write under its operation id, with the CSRF token read before anything was
 * journaled. `resent` says whether the id was sent before, which changes what a refusal proves.
 */
const prSender =
  (operation: PrOperation, csrfToken: string, resent: boolean) =>
  (operationId: string, request: Record<string, unknown>): Promise<SendResult> =>
    sendPr(() => sendPrWrite(pullRequests(), operation, operationId, request, csrfToken), { resent })

/**
 * Journals and sends one pull-request write. The CSRF token is read first: if that read fails,
 * nothing is journaled and nothing is sent. The returned intent may be `uncertain`.
 */
export async function runPrIntent(
  input: PrWrite & { target: GitTarget; account: AccountScope; workflowId?: string; phase?: number },
): Promise<ScmIntent> {
  const operationId = globalThis.crypto.randomUUID()
  const request = input.request as Record<string, unknown>
  checkPrWrite(input.operation, operationId, request)
  const { csrfToken } = await theorem().session.bootstrap()
  const intent = newIntent({
    operationId,
    account: input.account,
    target: input.target,
    operation: input.operation,
    request,
    ...(input.workflowId !== undefined ? { workflowId: input.workflowId, phase: input.phase ?? 0 } : {}),
    nowMs: Date.now(),
  })
  return sendIntent(scmIntents(), intent, prSender(input.operation, csrfToken, false))
}

/**
 * The person sends an unconfirmed intent again: the same id and the stored request, to the
 * workspace host for a Git write or to Theorem for a pull-request write.
 */
export async function resendStoredIntent(intent: ScmIntent, host: GitHost | undefined): Promise<ScmIntent> {
  const operation = intent.operation
  if (isPrOperation(operation)) {
    const { csrfToken } = await theorem().session.bootstrap()
    return resendIntent(scmIntents(), intent, prSender(operation, csrfToken, true))
  }
  if (!host) throw new Error('The workspace host is not available to send this to.')
  return resendIntent(scmIntents(), intent, (id, request) => sendScm(() => host.write(operation, id, request)))
}

/**
 * What settles an unconfirmed intent without sending it: the host's receipt for a Git write, and
 * GitHub's current state for a pull-request write (Theorem keeps no receipt route for those).
 */
export async function readIntentOutcome(intent: ScmIntent, host: GitHost | undefined): Promise<ReceiptRead> {
  const operation = intent.operation
  if (isPrOperation(operation)) {
    try {
      if (operation === 'pr.create') {
        const request = intent.request as PrCreateRequest
        const page = await pullRequests().list({ owner: request.owner, repo: request.repo, state: 'open', head: request.head, base: request.base, limit: 100 })
        return readCreateOutcome(request, intent.createdAtMs, page.pullRequests)
      }
      if (operation === 'pr.merge') {
        const request = intent.request as PrMergeRequest
        return readMergeOutcome(request, await pullRequests().get({ owner: request.owner, repo: request.repo, number: request.number }))
      }
      return COMMENT_UNSETTLED
    } catch (error) {
      return { kind: 'unreadable', reason: describeError(error) }
    }
  }
  if (!host) return { kind: 'unreadable', reason: 'The workspace host is not available to ask.' }
  try {
    return readReceipt(await host.receipt(intent.operationId))
  } catch (error) {
    return receiptReadFailure(error)
  }
}

/** Reads an unconfirmed intent's outcome and records what it says. Never sends the operation. */
export async function checkIntentOutcome(intent: ScmIntent, host: GitHost | undefined): Promise<ScmIntent> {
  return reconcileIntent(scmIntents(), intent, await readIntentOutcome(intent, host))
}
