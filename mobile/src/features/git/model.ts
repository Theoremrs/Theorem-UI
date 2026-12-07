// UPSTREAM-ADAPTED: t3code@f07f6bc789a311ef2c6eb441f0f966399f146c82
//   packages/contracts VcsStatusResult (the view model the Git sheets read) and
//   apps/mobile/src/state/thread-git-target.ts (repository targets beside the thread).
// Departure: T3's server computes this shape. Theorem's workspace owner returns
// `scm.status` / `scm.changes` / `scm.branches` (theorem-ide-runtime), so this
// module projects those owner results into the T3-shaped view, keeping every
// unknown as unknown. It never invents a clean tree, an upstream, a count or a PR.

/** Owner `scm.status` change (packages/theorem-sdk src/scm.ts ScmChange, plus opt-in oids). */
export type ScmChangeInput = {
  path: string
  index: string
  worktree: string
  original_path: string | null
  conflict: boolean
  /** Blob ids the owner read, when status was asked for them; null where that side is absent. */
  index_oid?: string | null
  worktree_oid?: string | null
}

/** Owner `scm.status` (ScmStatus). `ahead`/`behind`/`upstream` are absent on an older host. */
export type ScmStatusInput = {
  changes: ScmChangeInput[]
  branch: string | null
  /** Short commit id; empty before the first commit. */
  head: string
  /** Full commit id when the host reports it; null before the first commit. */
  head_oid?: string | null
  upstream?: string | null
  ahead?: number | null
  behind?: number | null
}

/** Owner `scm.changes` file (ScmChangedFile). Binary files have no line counts. */
export type ScmChangedFileInput = {
  path: string
  original_path: string | null
  status: string
  additions: number | null
  deletions: number | null
  binary: boolean
}

/** Owner `scm.branches` entry (ScmBranch). `worktree` is the checkout holding it, when the host reports one. */
export type ScmBranchInput = { name: string; remote: boolean; current: boolean; upstream: string | null; worktree?: string | null }

/** Owner `scm.diff` (ScmDiff): no text when `too_large`. */
export type ScmDiffInput = { diff: string; lines: number; too_large: boolean }

/**
 * Where a Git action runs. Every field is identity: a related repository and the
 * thread's primary checkout are different targets, and the same folder path on
 * two hosts is two targets. The workspace and checkout come from the owner,
 * never from a project id or a typed folder string.
 */
export type GitTarget = {
  authority: string
  tenantId: string
  principalId: string
  /** The execution environment (tenant host) that owns the checkout. */
  environmentId: string
  /** The owner's workspace id, as remoteWorkspaces returns it. */
  workspaceId: string
  /** The owner-reported checkout/repository path inside that workspace. */
  repository: string
  /** Shown to the person; not identity. */
  label: string
  /** The thread this target was opened from, and whether it is that thread's primary checkout. */
  threadId?: string
  role: 'primary' | 'related'
}

export const targetKey = (target: GitTarget) =>
  JSON.stringify([target.authority, target.tenantId, target.principalId, target.environmentId, target.workspaceId, target.repository])

export type RepositoryState =
  | { kind: 'unavailable'; reason: string }
  | { kind: 'unknown'; reason: string }
  | { kind: 'unborn'; branch: string | null }
  | { kind: 'detached'; head: string }
  | { kind: 'clean'; branch: string }
  | { kind: 'dirty'; branch: string | null; changes: number; conflicts: number }

/** A status read that did not return a status: why, in the owner's terms. */
export type StatusFailure = { kind: 'unavailable' | 'unknown'; reason: string }

export function classifyRepository(status: ScmStatusInput | StatusFailure): RepositoryState {
  if ('kind' in status) return status
  const conflicts = status.changes.filter((change) => change.conflict).length
  if (status.head === '' || status.head_oid === null) {
    // Unborn: no commit yet. Changes may exist, but there is no HEAD to compare to.
    return status.changes.length > 0
      ? { kind: 'dirty', branch: status.branch, changes: status.changes.length, conflicts }
      : { kind: 'unborn', branch: status.branch }
  }
  if (status.changes.length > 0) return { kind: 'dirty', branch: status.branch, changes: status.changes.length, conflicts }
  if (status.branch === null) return { kind: 'detached', head: status.head }
  return { kind: 'clean', branch: status.branch }
}

/** The T3-shaped status the ported sheets and action rules read. */
export type GitStatusView = {
  refName: string | null
  /** Full HEAD oid when known: the commit precondition. Null when unborn or not reported. */
  headOid: string | null
  headShort: string
  unborn: boolean
  hasWorkingTreeChanges: boolean
  conflictCount: number
  /** Null when the host does not say (older host), which is not "no upstream". */
  hasUpstream: boolean | null
  upstream: string | null
  /** Null when unknown; never guessed as zero. */
  aheadCount: number | null
  behindCount: number | null
  /** Commits on this branch the default branch lacks; null until the owner reports a comparison. */
  aheadOfDefaultCount: number | null
  isDefaultRef: boolean
  defaultBranch: string | null
}

/**
 * The HEAD fence a write carries, in the owner's terms: a full oid, or null meaning
 * "expected unborn". When the host reported neither (an older host without `head_oid`),
 * the fence is unknown and the write is not sent: an absent key would go unchecked, and
 * null would claim the branch is unborn.
 */
export function headFence(view: GitStatusView): { known: true; expectedHead: string | null; expectedBranch: string | null } | { known: false } {
  if (view.unborn) return { known: true, expectedHead: null, expectedBranch: view.refName }
  if (view.headOid === null) return { known: false }
  return { known: true, expectedHead: view.headOid, expectedBranch: view.refName }
}

/** Switch to a branch, creating it at HEAD when `create` is set (owner `scm.branch`). */
export type ScmBranchRequest = { name: string; create: boolean; expectedHead: string | null; expectedBranch: string | null }
/** Push the current branch to its upstream (or `<remote>/<branch>`); never forced (owner `scm.push`). */
export type ScmPushRequest = { expectedHead: string | null; expectedBranch: string | null }
/** Fetch and fast-forward only (owner `scm.pull`). */
export type ScmPullRequest = { expectedHead: string | null; expectedBranch: string | null }

/** `origin/main` → `main`: the local name a remote's default branch corresponds to. */
export const localNameOfRemoteBranch = (remoteBranch: string) => remoteBranch.replace(/^[^/]+\//, '')

export function projectStatus(
  status: ScmStatusInput,
  defaultBranch: string | null = null,
  aheadOfDefaultCount: number | null = null,
): GitStatusView {
  const upstreamKnown = status.upstream !== undefined
  const defaultLocal = defaultBranch ? localNameOfRemoteBranch(defaultBranch) : null
  return {
    refName: status.branch,
    headOid: status.head_oid ?? null,
    headShort: status.head,
    unborn: status.head === '' || status.head_oid === null,
    hasWorkingTreeChanges: status.changes.length > 0,
    conflictCount: status.changes.filter((change) => change.conflict).length,
    hasUpstream: upstreamKnown ? status.upstream !== null : null,
    upstream: status.upstream ?? null,
    aheadCount: typeof status.ahead === 'number' ? status.ahead : null,
    behindCount: typeof status.behind === 'number' ? status.behind : null,
    aheadOfDefaultCount,
    isDefaultRef: defaultLocal !== null && status.branch === defaultLocal,
    defaultBranch,
  }
}

/** One file the commit sheet offers: whole-file selection only (the donor's inspected mobile flow). */
export type CommitFile = {
  path: string
  originalPath: string | null
  /** Git's letter: A M D R C T U, or ? for untracked. */
  status: string
  insertions: number | null
  deletions: number | null
  binary: boolean
  /** The worktree blob the person reviewed; null when the file is deleted; undefined when the host did not report it. */
  reviewedOid?: string | null
}

export function commitFilesFrom(changes: ScmChangedFileInput[], status?: ScmStatusInput): CommitFile[] {
  // Only paths whose worktree blob the host actually reported carry a reviewed id. An
  // unreported id (older host, status read without oids) stays undefined: sending null
  // would assert "reviewed as deleted" and the owner would refuse every file as stale.
  const oids = new Map(
    (status?.changes ?? []).filter((change) => change.worktree_oid !== undefined).map((change) => [change.path, change.worktree_oid]),
  )
  return changes.map((file) => ({
    path: file.path,
    originalPath: file.original_path,
    status: file.status,
    insertions: file.binary ? null : file.additions,
    deletions: file.binary ? null : file.deletions,
    binary: file.binary,
    ...(oids.has(file.path) ? { reviewedOid: oids.get(file.path) ?? null } : {}),
  }))
}

/** Plain-language state line for the overview, from owner facts only. */
export function describeRepositoryState(state: RepositoryState): string {
  switch (state.kind) {
    case 'unavailable':
      return `Unavailable: ${state.reason}`
    case 'unknown':
      return `Status unknown: ${state.reason}`
    case 'unborn':
      return state.branch ? `No commits yet on ${state.branch}` : 'No commits yet'
    case 'detached':
      return `Detached at ${state.head}`
    case 'clean':
      return `${state.branch} is clean`
    case 'dirty': {
      const files = `${state.changes} changed ${state.changes === 1 ? 'file' : 'files'}`
      const conflicts = state.conflicts ? `, ${state.conflicts} in conflict` : ''
      return `${files}${conflicts}${state.branch ? ` on ${state.branch}` : ' (detached)'}`
    }
  }
}
