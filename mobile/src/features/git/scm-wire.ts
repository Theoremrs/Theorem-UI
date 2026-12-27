// SOURCING: @theoremharness/sdk WorkspaceScm durable mutations (commitSelected, branch, push, pull).
// The SDK owns the owner's argument names and sends the operation id both as the body's
// `operation_id` and as the Idempotency-Key header. No upstream file: T3's client talks to its
// own server.
//
// How a journaled phone request becomes one SDK call. Pure and deterministic: the owner binds an
// operation id to the SHA-256 of the request exactly as sent, so an explicit resend must rebuild
// the same call from the stored request (which has been through JSON in SQLite).
//
// The phone never names `repository`, `cwd`, `live`, `workspace_id` or `actor` (the workspace
// host binds them), a remote, a refspec, or a force.
import type { WorkspaceScm } from '@theoremharness/sdk'
import type { OwnerCommitRequest } from './commit-draft'
import type { ScmBranchRequest, ScmPullRequest, ScmPushRequest } from './model'
import type { ScmOperation } from './scm-intents'

/** The SDK calls a journaled write may make. */
export type ScmWriter = Pick<WorkspaceScm, 'commitSelected' | 'branch' | 'push' | 'pull'>

/** Owner grammar for `operation_id` (scm_guard parse_operation_id; the SDK enforces the same). */
const OPERATION_ID = /^[A-Za-z0-9._:-]{1,128}$/

export const isOperationId = (value: string) => OPERATION_ID.test(value)

/**
 * Throws for a write the owner could not take, so the caller refuses it before it is
 * journaled. A check after journaling would leave a "not confirmed" intent for a request
 * that never left the phone.
 */
export function checkWrite(operation: ScmOperation, operationId: string, request: Record<string, unknown>): void {
  if (!isOperationId(operationId)) throw new Error(`"${operationId}" is not an operation id the workspace host accepts.`)
  // A feature branch is its own journaled `scm.branch` effect (commit-draft commitPlan).
  if (operation === 'commit' && 'createBranch' in request)
    throw new Error('A commit that creates a branch must be split into its branch and commit steps.')
}

/**
 * Both fences always go: an undefined fence is not checked by the owner, while
 * `expectedHead: null` means "expected unborn" and `expectedBranch: null` "expected
 * detached". Callers build a request only once the fence is known (model.ts headFence).
 */
const fences = (request: { expectedHead: string | null; expectedBranch: string | null }) => ({
  expectedHead: request.expectedHead,
  expectedBranch: request.expectedBranch,
})

/** Sends one journaled write under its own id through the SDK. Never retries. */
export async function sendWrite(scm: ScmWriter, operation: ScmOperation, operationId: string, request: Record<string, unknown>): Promise<unknown> {
  checkWrite(operation, operationId, request)
  switch (operation) {
    case 'commit': {
      const commit = request as OwnerCommitRequest
      // Exactly the reviewed paths: the owner commits their worktree bytes on top of HEAD
      // from a scratch index and leaves every other staged change alone.
      return scm.commitSelected({
        operationId,
        message: commit.message,
        paths: [...commit.paths],
        ...fences(commit),
        expectedContent: { ...commit.expectedContent },
      })
    }
    case 'branch':
    case 'checkout': {
      // Both switch by name: a remote branch's own name checks out a local branch tracking it.
      const branch = request as ScmBranchRequest
      return scm.branch(branch.name, branch.create, { operationId, ...fences(branch) })
    }
    case 'push':
      // No remote or ref: the owner pushes to the upstream it computes explicitly, never forced.
      return scm.push({ operationId, ...fences(request as ScmPushRequest) })
    case 'pull':
      return scm.pull({ operationId, ...fences(request as ScmPullRequest) })
  }
}
