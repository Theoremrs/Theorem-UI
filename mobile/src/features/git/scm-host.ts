// SOURCING: @theoremharness/sdk WorkspaceScm (status with blob ids, branchesPage, changes, diff,
// worktrees, receipt, and the durable commitSelected / branch / push / pull) over the person's
// TheoremClient and session CSRF token. The host fills in the repository; the phone names none.
//
// The real GitHost: reads straight through, writes through scm-wire.ts under the operation id
// the intent journal already persisted.
import { WorkspaceScm } from '@theoremharness/sdk'
import { theorem } from '@/lib/theorem'
import type { GitHost } from './host'
import type { GitTarget, ScmBranchInput } from './model'
import { sendWrite } from './scm-wire'

/** Owner `scm.branches` pages bytewise; the phone reads every page and filters locally (branch-list.ts). */
const BRANCH_PAGE_LIMIT = 1000
const MAX_BRANCH_PAGES = 20

export function createScmHost(target: GitTarget, csrfToken: string): GitHost {
  const scm = new WorkspaceScm({ client: theorem(), workspaceId: target.workspaceId, csrfToken })
  return {
    // Blob ids let a commit fence exactly the content the person reviewed.
    status: () => scm.status({ oids: true }),

    branchList: async () => {
      const branches: ScmBranchInput[] = []
      let cursor: string | null = null
      let defaultBranch: string | null = null
      for (let page = 0; page < MAX_BRANCH_PAGES; page++) {
        const result = await scm.branchesPage({ limit: BRANCH_PAGE_LIMIT, cursor })
        branches.push(...result.branches)
        defaultBranch = result.default_branch ?? defaultBranch
        cursor = result.next_cursor
        if (!cursor) return { branches, default_branch: defaultBranch }
      }
      throw new Error(`This repository has more than ${BRANCH_PAGE_LIMIT * MAX_BRANCH_PAGES} branches; the phone does not list them all.`)
    },

    changes: () => scm.changes(),
    diff: ({ path, staged, maxLines }) => scm.diff({ path, staged, maxLines }),
    worktrees: () => scm.worktrees(),
    write: (operation, operationId, request) => sendWrite(scm, operation, operationId, request),
    receipt: (operationId) => scm.receipt(operationId),
  }
}
