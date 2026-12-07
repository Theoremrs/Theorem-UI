// SOURCING: session.bootstrap (account identity, CSRF token), remoteWorkspaces.list (workspaces the
// person can choose), the local SQLite database (intent journal). The Git calls themselves go
// through a GitHost, implemented over the SDK's WorkspaceScm in scm-host.ts.
//
// One door from the Git screens to a workspace host. Writes always pass through the intent
// journal: a stable operation id, persisted before the request leaves, never resent under a
// fresh id.
import type { ScmWorktree } from '@theoremharness/sdk'
import { config } from '@/lib/config'
import { db } from '@/lib/local-db'
import { theorem } from '@/lib/theorem'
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
import { sendScm } from './scm-client'
import { createScmHost } from './scm-host'
import {
  type AccountScope,
  type ScmIntent,
  type ScmIntentStore,
  type ScmOperation,
  createScmIntentStore,
  newIntent,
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
