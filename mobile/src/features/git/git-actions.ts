// UPSTREAM-ADAPTED: t3code@f07f6bc789a311ef2c6eb441f0f966399f146c82 packages/client-runtime/src/state/gitActions.ts
//   (buildMenuItems, resolveQuickAction, getGitActionDisabledReason,
//   requiresDefaultBranchConfirmation, resolveDefaultBranchActionDialogCopy). MIT, (c) 2026 T3 Tools Inc.
// Departures (IMPORT-MANIFEST.md):
//   - gt-i18n message resolution replaced by English strings (Theorem mobile has no i18n layer).
//   - Counts may be unknown (an older Theorem host omits ahead/behind/upstream). Unknown is
//     never shown as "0 commits"; a push the owner can refuse safely stays available.
//   - Pull requests depend on a capability the screen computes: a GitHub repository the person
//     chose for the checkout, and Theorem's answer about the branch's open pull request. Without
//     it, no "…& create PR" step is offered as runnable and the PR item names what is missing
//     (spec §3.1: a disabled control is not parity, but it must not pretend either).
//   - Theorem's commit requires a message: there is no automatic message generator.
import type { GitStatusView } from './model'

export type GitStackedAction = 'commit' | 'push' | 'create_pr' | 'commit_push' | 'commit_push_pr'
export type GitActionIconName = 'commit' | 'push' | 'pr'
export type GitDialogAction = 'commit' | 'push' | 'create_pr'

/** What Theorem can do with pull requests for this repository. */
export type PullRequestCapability =
  | { available: true; shortLabel: string; openPr: { number: number; state: 'open' | 'closed' | 'merged' } | null }
  | { available: false; shortLabel: string; reason: string }

export const NO_PR_PROVIDER: PullRequestCapability = {
  available: false,
  shortLabel: 'PR',
  reason: 'Choose the GitHub repository for this checkout to see and open its pull requests.',
}

export interface GitActionMenuItem {
  id: 'commit' | 'push' | 'pr'
  label: string
  disabled: boolean
  icon: GitActionIconName
  kind: 'open_dialog' | 'open_pr'
  dialogAction?: GitDialogAction
}

export interface GitQuickAction {
  label: string
  disabled: boolean
  kind: 'run_action' | 'run_pull' | 'open_pr' | 'show_hint'
  action?: GitStackedAction
  hint?: string
}

const hasOpenPr = (pr: PullRequestCapability) => pr.available && pr.openPr?.state === 'open'
const isPositive = (count: number | null) => count === null || count > 0

export function buildMenuItems(
  status: GitStatusView | null,
  isBusy: boolean,
  pr: PullRequestCapability = NO_PR_PROVIDER,
  hasOriginRemote = true,
): GitActionMenuItem[] {
  if (!status) return []
  const hasBranch = status.refName !== null
  const hasChanges = status.hasWorkingTreeChanges
  const openPr = hasOpenPr(pr)
  const isBehind = (status.behindCount ?? 0) > 0
  const canPushWithoutUpstream = hasOriginRemote && status.hasUpstream === false
  const upstreamOk = status.hasUpstream !== false || canPushWithoutUpstream
  const canCommit = !isBusy && hasChanges
  const canPush = !isBusy && hasBranch && !hasChanges && !isBehind && isPositive(status.aheadCount) && upstreamOk
  const canCreatePr =
    pr.available && !isBusy && hasBranch && !openPr && isPositive(status.aheadOfDefaultCount ?? status.aheadCount) && !isBehind && upstreamOk
  return [
    { id: 'commit', label: 'Commit', disabled: !canCommit, icon: 'commit', kind: 'open_dialog', dialogAction: 'commit' },
    { id: 'push', label: 'Push', disabled: !canPush, icon: 'push', kind: 'open_dialog', dialogAction: 'push' },
    openPr
      ? { id: 'pr', label: `View ${pr.shortLabel}`, disabled: isBusy, icon: 'pr', kind: 'open_pr' }
      : { id: 'pr', label: `Create ${pr.shortLabel}`, disabled: !canCreatePr, icon: 'pr', kind: 'open_dialog', dialogAction: 'create_pr' },
  ]
}

export function resolveQuickAction(
  status: GitStatusView | null,
  isBusy: boolean,
  pr: PullRequestCapability = NO_PR_PROVIDER,
  hasOriginRemote = true,
): GitQuickAction {
  if (isBusy) return { label: 'Commit', disabled: true, kind: 'show_hint', hint: 'Git action in progress.' }
  if (!status) return { label: 'Commit', disabled: true, kind: 'show_hint', hint: 'Git status is unavailable.' }

  const isDefaultBranch = status.isDefaultRef
  const hasBranch = status.refName !== null
  const hasChanges = status.hasWorkingTreeChanges
  const openPr = hasOpenPr(pr)
  const ahead = status.aheadCount
  const isAhead = isPositive(ahead)
  const isBehind = (status.behindCount ?? 0) > 0
  const isDiverged = (ahead ?? 0) > 0 && isBehind
  // Theorem departure: without a provider, the PR step is not part of any runnable action.
  const withPr = pr.available

  if (!hasBranch)
    return {
      label: 'Commit',
      disabled: true,
      kind: 'show_hint',
      hint: status.unborn
        ? 'This repository has no commits yet. Make the first commit on a branch.'
        : 'Detached HEAD: create and check out a branch before pushing or opening a PR.',
    }

  if (hasChanges) {
    if (isBehind || (status.hasUpstream === false && !hasOriginRemote))
      return { label: 'Commit', disabled: false, kind: 'run_action', action: 'commit' }
    if (!withPr || openPr || isDefaultBranch)
      return { label: 'Commit & push', disabled: false, kind: 'run_action', action: 'commit_push' }
    return { label: `Commit, push & ${pr.shortLabel}`, disabled: false, kind: 'run_action', action: 'commit_push_pr' }
  }

  if (status.hasUpstream === false) {
    if (!hasOriginRemote) {
      if (openPr && !isAhead) return { label: `View ${pr.shortLabel}`, disabled: false, kind: 'open_pr' }
      return { label: 'Push', disabled: true, kind: 'show_hint', hint: 'Add an "origin" remote before pushing or creating a PR.' }
    }
    if (ahead === 0) {
      if (openPr) return { label: `View ${pr.shortLabel}`, disabled: false, kind: 'open_pr' }
      return { label: 'Push', disabled: true, kind: 'show_hint', hint: 'No local commits to push.' }
    }
    if (!withPr || openPr || isDefaultBranch) return { label: 'Push', disabled: false, kind: 'run_action', action: 'push' }
    return { label: `Push & create ${pr.shortLabel}`, disabled: false, kind: 'run_action', action: 'create_pr' }
  }

  if (isDiverged)
    return {
      label: 'Sync branch',
      disabled: true,
      kind: 'show_hint',
      hint: 'Branch has diverged from upstream. Merge or rebase on the computer first.',
    }
  if (isBehind) return { label: 'Pull', disabled: false, kind: 'run_pull' }

  if (ahead === null)
    // An older host did not report the counts: offer the push the owner can refuse safely,
    // without claiming there is something to push.
    return { label: 'Push', disabled: false, kind: 'run_action', action: 'push', hint: 'This host does not report how far the branch is ahead.' }
  if (ahead > 0) {
    if (!withPr || openPr || isDefaultBranch) return { label: 'Push', disabled: false, kind: 'run_action', action: 'push' }
    return { label: `Push & create ${pr.shortLabel}`, disabled: false, kind: 'run_action', action: 'create_pr' }
  }
  if (openPr && status.hasUpstream) return { label: `View ${pr.shortLabel}`, disabled: false, kind: 'open_pr' }
  if (withPr && !isDefaultBranch && (status.aheadOfDefaultCount ?? 0) > 0)
    return { label: `Create ${pr.shortLabel}`, disabled: false, kind: 'run_action', action: 'create_pr' }
  return { label: 'Commit', disabled: true, kind: 'show_hint', hint: 'Branch is up to date. No action needed.' }
}

export function getGitActionDisabledReason(input: {
  item: GitActionMenuItem
  status: GitStatusView | null
  isBusy: boolean
  pr?: PullRequestCapability
  hasOriginRemote: boolean
}): string | null {
  const { item, status, isBusy, hasOriginRemote } = input
  const pr = input.pr ?? NO_PR_PROVIDER
  if (!item.disabled) return null
  if (isBusy) return 'Git action in progress.'
  if (!status) return 'Git status is unavailable.'
  const hasBranch = status.refName !== null
  const hasChanges = status.hasWorkingTreeChanges
  const isBehind = (status.behindCount ?? 0) > 0

  if (item.id === 'commit') return hasChanges ? 'Commit is currently unavailable.' : 'Nothing to commit: the working tree is clean.'
  if (item.id === 'push') {
    if (!hasBranch) return 'Detached HEAD: check out a branch before pushing.'
    if (hasChanges) return 'Commit local changes before pushing.'
    if (isBehind) return 'Branch is behind upstream. Pull before pushing.'
    if (status.hasUpstream === false && !hasOriginRemote) return 'Add an "origin" remote before pushing.'
    if (status.aheadCount === 0) return 'No local commits to push.'
    return 'Push is currently unavailable.'
  }
  if (!pr.available) return pr.reason
  if (hasOpenPr(pr)) return `View ${pr.shortLabel} is currently unavailable.`
  if (!hasBranch) return `Detached HEAD: check out a branch before creating a ${pr.shortLabel}.`
  if (status.hasUpstream === false && !hasOriginRemote) return `Add an "origin" remote before creating a ${pr.shortLabel}.`
  if (status.aheadCount === 0) return `No local commits to include in a ${pr.shortLabel}.`
  if (isBehind) return `Branch is behind upstream. Pull before creating a ${pr.shortLabel}.`
  return `Create ${pr.shortLabel} is currently unavailable.`
}

export function requiresDefaultBranchConfirmation(action: GitStackedAction, isDefaultBranch: boolean): boolean {
  if (!isDefaultBranch) return false
  return action === 'push' || action === 'create_pr' || action === 'commit_push' || action === 'commit_push_pr'
}

export type DefaultBranchConfirmableAction = 'push' | 'create_pr' | 'commit_push' | 'commit_push_pr'

/**
 * Confirmation copy. `branchName` must be the branch the owner reports checked
 * out now, not one carried in from an earlier screen (upstream GitConfirmSheet.test).
 */
export function resolveDefaultBranchActionDialogCopy(input: {
  action: DefaultBranchConfirmableAction
  branchName: string
  includesCommit: boolean
  shortLabel: string
}): { title: string; description: string; continueLabel: string } {
  const branch = input.branchName
  const alternative = 'You can continue on this branch or create a feature branch and run the same action there.'
  if (input.action === 'push' || input.action === 'commit_push') {
    if (input.includesCommit)
      return {
        title: 'Commit & push to default branch?',
        description: `This action will commit and push changes on "${branch}". ${alternative}`,
        continueLabel: `Commit & push to ${branch}`,
      }
    return {
      title: 'Push to default branch?',
      description: `This action will push local commits on "${branch}". ${alternative}`,
      continueLabel: `Push to ${branch}`,
    }
  }
  if (input.includesCommit)
    return {
      title: `Commit, push & create ${input.shortLabel} from default branch?`,
      description: `This action will commit, push, and create a ${input.shortLabel} on "${branch}". ${alternative}`,
      continueLabel: `Commit, push & create ${input.shortLabel}`,
    }
  return {
    title: `Push & create ${input.shortLabel} from default branch?`,
    description: `This action will push local commits and create a ${input.shortLabel} on "${branch}". ${alternative}`,
    continueLabel: `Push & create ${input.shortLabel}`,
  }
}
