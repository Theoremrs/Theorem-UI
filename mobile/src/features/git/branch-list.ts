// UPSTREAM-ADAPTED: pingdotgg/t3code @ f07f6bc7, MIT (c) 2026 T3 Tools Inc. (mobile/THIRD_PARTY_NOTICES.md)
//   apps/mobile/src/features/threads/git/GitBranchesSheet.tsx (+ .occupancy / .pagination tests) →
//   local branches first, current marked, a branch checked out in another worktree is occupied,
//   pages that reach past the first, remote branches check out as their local tracking name.
// Departure: Theorem's owner returns the whole list (scm.branches), so paging is a display window.
import { type ScmBranchInput, localNameOfRemoteBranch } from './model'

export const BRANCH_PAGE = 50

export type BranchRow = {
  name: string
  remote: boolean
  current: boolean
  /** Why it cannot be checked out here; undefined when it can. */
  blocked?: string
  /** What checkout sends: a remote branch becomes its local tracking branch. */
  checkoutName: string
}

export function branchRows(
  branches: readonly ScmBranchInput[],
  options: { query?: string; limit?: number; currentWorktree?: string | null } = {},
): { rows: BranchRow[]; more: boolean } {
  const query = options.query?.trim().toLowerCase() ?? ''
  const localNames = new Set(branches.filter((branch) => !branch.remote).map((branch) => branch.name))
  const all = branches
    .filter((branch) => !query || branch.name.toLowerCase().includes(query))
    // A remote whose local branch already exists is the same choice.
    .filter((branch) => !branch.remote || !localNames.has(localNameOfRemoteBranch(branch.name)))
    .sort((a, b) => Number(b.current) - Number(a.current) || Number(a.remote) - Number(b.remote) || a.name.localeCompare(b.name))
    .map((branch): BranchRow => {
      const elsewhere = !branch.current && branch.worktree != null && branch.worktree !== options.currentWorktree
      return {
        name: branch.name,
        remote: branch.remote,
        current: branch.current,
        checkoutName: branch.remote ? localNameOfRemoteBranch(branch.name) : branch.name,
        ...(elsewhere ? { blocked: `Checked out in another worktree (${branch.worktree})` } : {}),
      }
    })
  const limit = options.limit ?? BRANCH_PAGE
  return { rows: all.slice(0, limit), more: all.length > limit }
}
