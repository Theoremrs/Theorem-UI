// UPSTREAM-TESTS: t3code@f07f6bc789a311ef2c6eb441f0f966399f146c82
//   packages/client-runtime/src/state/gitActions.test.ts ("git action copy") and
//   apps/mobile/src/features/threads/git/GitConfirmSheet.test.tsx (copy names the checked-out branch).
// Supports (unit level): MT3-T08 push never becomes force; MT3-T16 (phone side) the PR step appears only
// with a chosen repository and Theorem's answer about the branch's open pull request.
// Theorem additions: no PR repository, unknown counts, and repository state classification.
import { describe, expect, test } from 'bun:test'
import {
  buildMenuItems,
  getGitActionDisabledReason,
  NO_PR_PROVIDER,
  requiresDefaultBranchConfirmation,
  resolveDefaultBranchActionDialogCopy,
  resolveQuickAction,
  type PullRequestCapability,
} from './git-actions'
import { classifyRepository, commitFilesFrom, headFence, projectStatus, type GitStatusView, type ScmStatusInput } from './model'

const GITHUB: PullRequestCapability = { available: true, shortLabel: 'PR', openPr: null }

function status(overrides: Partial<GitStatusView> = {}): GitStatusView {
  return {
    refName: 'feature/test',
    headOid: 'a'.repeat(40),
    headShort: 'aaaaaaa',
    unborn: false,
    hasWorkingTreeChanges: false,
    conflictCount: 0,
    hasUpstream: true,
    upstream: 'origin/feature/test',
    aheadCount: 0,
    behindCount: 0,
    aheadOfDefaultCount: null,
    isDefaultRef: false,
    defaultBranch: 'origin/main',
    ...overrides,
  }
}

describe('git action copy (upstream)', () => {
  test('offers creating a PR after the feature branch has been fully pushed', () => {
    const pushed = status({ aheadCount: 0, behindCount: 0, aheadOfDefaultCount: 1 })
    expect(resolveQuickAction(pushed, false, GITHUB)).toMatchObject({ disabled: false, kind: 'run_action', action: 'create_pr' })
    expect(resolveQuickAction({ ...pushed, isDefaultRef: true }, false, GITHUB).disabled).toBe(true)
  })

  for (const hasUpstream of [true, false]) {
    test(`pushes existing commits from a clean default branch ${hasUpstream ? 'with' : 'without'} an upstream`, () => {
      const cleanDefault = status({ refName: 'main', isDefaultRef: true, hasUpstream, aheadCount: 1 })
      expect(resolveQuickAction(cleanDefault, false, GITHUB)).toMatchObject({ disabled: false, kind: 'run_action', action: 'push' })
    })
  }

  test('confirmation copy names the branch that is checked out now', () => {
    const copy = resolveDefaultBranchActionDialogCopy({ action: 'commit_push', branchName: 'main', includesCommit: true, shortLabel: 'PR' })
    expect(copy.title).toBe('Commit & push to default branch?')
    expect(copy.description).toContain('commit and push changes on "main"')
    expect(copy.continueLabel).toBe('Commit & push to main')
    expect(requiresDefaultBranchConfirmation('commit_push', true)).toBe(true)
    expect(requiresDefaultBranchConfirmation('commit', true)).toBe(false)
    expect(requiresDefaultBranchConfirmation('push', false)).toBe(false)
  })

  test('a diverged branch is never pushed or pulled implicitly', () => {
    expect(resolveQuickAction(status({ aheadCount: 2, behindCount: 1 }), false, GITHUB)).toMatchObject({ disabled: true, kind: 'show_hint' })
  })

  test('a branch only behind offers Pull', () => {
    expect(resolveQuickAction(status({ behindCount: 3 }), false, GITHUB)).toMatchObject({ disabled: false, kind: 'run_pull' })
  })
})

describe('Theorem departures', () => {
  test('without a PR provider no runnable action includes a PR step', () => {
    const dirtyFeature = status({ hasWorkingTreeChanges: true })
    expect(resolveQuickAction(dirtyFeature, false, NO_PR_PROVIDER)).toMatchObject({ action: 'commit_push', label: 'Commit & push' })
    expect(resolveQuickAction(status({ aheadCount: 2 }), false, NO_PR_PROVIDER)).toMatchObject({ action: 'push' })
    expect(resolveQuickAction(status({ aheadOfDefaultCount: 3 }), false, NO_PR_PROVIDER)).toMatchObject({ disabled: true })
    const pr = buildMenuItems(status({ aheadCount: 1 }), false, NO_PR_PROVIDER).find((item) => item.id === 'pr')!
    expect(pr.disabled).toBe(true)
    expect(getGitActionDisabledReason({ item: pr, status: status({ aheadCount: 1 }), isBusy: false, pr: NO_PR_PROVIDER, hasOriginRemote: true })).toBe(
      NO_PR_PROVIDER.available ? '' : NO_PR_PROVIDER.reason,
    )
  })

  test('with a repository chosen, the PR step follows the branch: commit, push & PR; push & create; view', () => {
    expect(resolveQuickAction(status({ hasWorkingTreeChanges: true }), false, GITHUB)).toMatchObject({ action: 'commit_push_pr', label: 'Commit, push & PR' })
    expect(resolveQuickAction(status({ aheadCount: 2 }), false, GITHUB)).toMatchObject({ action: 'create_pr', label: 'Push & create PR' })
    expect(resolveQuickAction(status({ hasUpstream: false, upstream: null, aheadCount: 1 }), false, GITHUB)).toMatchObject({ action: 'create_pr' })
    const withOpen: PullRequestCapability = { available: true, shortLabel: 'PR', openPr: { number: 12, state: 'open' } }
    // An open pull request for the branch is viewed, never opened twice.
    expect(resolveQuickAction(status({ aheadCount: 0, aheadOfDefaultCount: 2 }), false, withOpen)).toMatchObject({ kind: 'open_pr', label: 'View PR' })
    expect(resolveQuickAction(status({ aheadCount: 2 }), false, withOpen)).toMatchObject({ action: 'push' })
    const menu = buildMenuItems(status({ aheadCount: 0 }), false, withOpen).find((item) => item.id === 'pr')!
    expect(menu).toMatchObject({ kind: 'open_pr', label: 'View PR', disabled: false })
    // The default branch never offers a PR step.
    expect(resolveQuickAction(status({ refName: 'main', isDefaultRef: true, hasWorkingTreeChanges: true }), false, GITHUB)).toMatchObject({ action: 'commit_push' })
  })

  test('a repository Theorem cannot reach disables the PR item with the server’s reason', () => {
    const unreachable: PullRequestCapability = { available: false, shortLabel: 'PR', reason: 'Theorem cannot reach this repository with your GitHub access.' }
    const pr = buildMenuItems(status({ aheadCount: 1 }), false, unreachable).find((item) => item.id === 'pr')!
    expect(pr.disabled).toBe(true)
    expect(getGitActionDisabledReason({ item: pr, status: status({ aheadCount: 1 }), isBusy: false, pr: unreachable, hasOriginRemote: true })).toBe(unreachable.reason)
    expect(resolveQuickAction(status({ hasWorkingTreeChanges: true }), false, unreachable)).toMatchObject({ action: 'commit_push' })
  })

  test('unknown counts are not shown as zero, and the owner-guarded push stays available', () => {
    const olderHost = status({ aheadCount: null, behindCount: null, hasUpstream: null, upstream: null })
    const quick = resolveQuickAction(olderHost, false, NO_PR_PROVIDER)
    expect(quick).toMatchObject({ kind: 'run_action', action: 'push', disabled: false })
    expect(quick.hint).toContain('does not report')
    const push = buildMenuItems(olderHost, false).find((item) => item.id === 'push')!
    expect(push.disabled).toBe(false)
  })

  test('a busy repository disables every action with a reason', () => {
    const items = buildMenuItems(status({ hasWorkingTreeChanges: true }), true, GITHUB)
    expect(items.every((item) => item.disabled)).toBe(true)
    expect(getGitActionDisabledReason({ item: items[0]!, status: status(), isBusy: true, hasOriginRemote: true })).toBe('Git action in progress.')
  })

  test('commit is enabled for a dirty tree (successful control) and refused with a reason when clean', () => {
    expect(buildMenuItems(status({ hasWorkingTreeChanges: true }), false)[0]!.disabled).toBe(false)
    const clean = buildMenuItems(status(), false)[0]!
    expect(getGitActionDisabledReason({ item: clean, status: status(), isBusy: false, hasOriginRemote: true })).toContain('clean')
  })

  test('detached and unborn repositories explain what to do instead of guessing', () => {
    expect(resolveQuickAction(status({ refName: null }), false).hint).toContain('Detached HEAD')
    expect(resolveQuickAction(status({ refName: null, unborn: true, headOid: null, headShort: '' }), false).hint).toContain('no commits yet')
  })
})

describe('repository state from owner status', () => {
  const base: ScmStatusInput = { changes: [], branch: 'main', head: 'abc1234', head_oid: 'abc1234'.padEnd(40, '0'), upstream: 'origin/main', ahead: 0, behind: 0 }

  test('distinguishes unborn, detached, clean, dirty, unknown and unavailable', () => {
    expect(classifyRepository({ ...base, head: '', head_oid: null })).toEqual({ kind: 'unborn', branch: 'main' })
    expect(classifyRepository({ ...base, branch: null })).toEqual({ kind: 'detached', head: 'abc1234' })
    expect(classifyRepository(base)).toEqual({ kind: 'clean', branch: 'main' })
    expect(
      classifyRepository({ ...base, changes: [{ path: 'a', index: 'U', worktree: 'U', original_path: null, conflict: true }] }),
    ).toEqual({ kind: 'dirty', branch: 'main', changes: 1, conflicts: 1 })
    expect(classifyRepository({ kind: 'unavailable', reason: 'host offline' })).toEqual({ kind: 'unavailable', reason: 'host offline' })
    expect(classifyRepository({ kind: 'unknown', reason: 'no response' }).kind).toBe('unknown')
  })

  test('an older host without upstream fields projects unknown, not "no upstream"', () => {
    const view = projectStatus({ changes: [], branch: 'main', head: 'abc1234' }, 'origin/main')
    expect(view.hasUpstream).toBeNull()
    expect(view.aheadCount).toBeNull()
    expect(view.isDefaultRef).toBe(true)
    expect(view.headOid).toBeNull()
  })

  test('commit files keep renames, binary files without counts, and the reviewed blob', () => {
    const files = commitFilesFrom(
      [
        { path: 'new name.txt', original_path: 'old\tname.txt', status: 'R', additions: 1, deletions: 0, binary: false },
        { path: 'logo.png', original_path: null, status: 'M', additions: 4, deletions: 2, binary: true },
        { path: 'gone.txt', original_path: null, status: 'D', additions: 0, deletions: 3, binary: false },
      ],
      {
        ...base,
        changes: [
          { path: 'new name.txt', index: 'R', worktree: ' ', original_path: 'old\tname.txt', conflict: false, worktree_oid: 'f'.repeat(40) },
          { path: 'gone.txt', index: ' ', worktree: 'D', original_path: null, conflict: false, worktree_oid: null },
        ],
      },
    )
    expect(files[0]).toMatchObject({ originalPath: 'old\tname.txt', status: 'R', reviewedOid: 'f'.repeat(40) })
    expect(files[1]).toMatchObject({ binary: true, insertions: null, deletions: null })
    expect(files[1]!.reviewedOid).toBeUndefined()
    expect(files[2]).toMatchObject({ status: 'D', reviewedOid: null })
  })

  test('a status read without blob ids fences no content (never "reviewed as deleted")', () => {
    // An older host, or a status read without `oids`, reports the change but no worktree blob.
    const files = commitFilesFrom(
      [{ path: 'a.txt', original_path: null, status: 'M', additions: 1, deletions: 0, binary: false }],
      { ...base, changes: [{ path: 'a.txt', index: ' ', worktree: 'M', original_path: null, conflict: false }] },
    )
    expect(files[0]!.reviewedOid).toBeUndefined()
  })

  test('the HEAD fence distinguishes unborn from not reported', () => {
    const full = 'a'.repeat(40)
    expect(headFence(projectStatus({ changes: [], branch: 'main', head: 'aaaaaaa', head_oid: full }))).toEqual({
      known: true,
      expectedHead: full,
      expectedBranch: 'main',
    })
    // Unborn: null is the owner's "expected unborn".
    expect(headFence(projectStatus({ changes: [], branch: 'main', head: '', head_oid: null }))).toEqual({
      known: true,
      expectedHead: null,
      expectedBranch: 'main',
    })
    // An older host without head_oid: the fence is unknown, so no write is sent.
    expect(headFence(projectStatus({ changes: [], branch: 'main', head: 'aaaaaaa' }))).toEqual({ known: false })
  })
})
