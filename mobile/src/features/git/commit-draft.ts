// UPSTREAM-ADAPTED: t3code@f07f6bc789a311ef2c6eb441f0f966399f146c82
//   apps/mobile/src/features/threads/git/GitCommitSheet.tsx (retainedCommitDraftAtom, selection
//   branch tracking, runCommitAction) — the sheet's state rules, lifted out of the component.
// Departures (IMPORT-MANIFEST.md):
//   - Always sends the exact reviewed paths. Upstream omits `filePaths` when everything is
//     selected (meaning "commit all"); Theorem commits only what the person reviewed.
//   - Binds expected HEAD, branch and reviewed blob ids, which the owner revalidates at the
//     effect boundary (theorem-ide-runtime scm.commit). The client check here only avoids
//     sending a request that is already known to be stale.
//   - A message is required (no server-side message generation in Theorem).
//   - An uncertain outcome holds the draft and blocks a second submission until reconciled.
import type { CommitFile, GitStatusView, ScmBranchRequest } from './model'

/** The sheet's retained state for one canonical target (see model.ts targetKey). */
export type CommitDraft = {
  /** The branch the selection was made on; null for detached HEAD. */
  refName: string | null
  /** Paths the person excluded. Whole files only. */
  excluded: ReadonlySet<string>
  /** Kept exactly as typed; trimmed only when sent. */
  message: string
  /**
   * A feature branch an earlier attempt created before its commit failed. A retry
   * commits there instead of creating another branch. Undefined when there is none.
   */
  createdBranch?: string
  /** The operation the last submission used, while its outcome is not confirmed. */
  pendingOperationId?: string
}

export const emptyDraft = (refName: string | null): CommitDraft => ({ refName, excluded: new Set(), message: '' })

/** The files the sheet may show and commit, or why it may not show them yet. */
export type FilesState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  /** Files were read for a different branch than the one checked out now: stale, wait for a fresh read. */
  | { kind: 'stale' }
  | { kind: 'ready'; files: CommitFile[]; status: GitStatusView }

/**
 * Upstream: "treats mismatched full-file status as pending". Files read for one
 * branch are never offered while another branch is checked out.
 */
export function filesState(input: {
  status: GitStatusView | null
  filesReadOnBranch: string | null | undefined
  files: CommitFile[] | null
  error: string | null
}): FilesState {
  if (input.error) return { kind: 'error', message: input.error }
  if (!input.status || input.files === null || input.filesReadOnBranch === undefined) return { kind: 'loading' }
  if (input.filesReadOnBranch !== input.status.refName) return { kind: 'stale' }
  return { kind: 'ready', files: input.files, status: input.status }
}

/**
 * Follows the checked-out branch. A branch change made by this draft's own
 * earlier attempt (the created feature branch) keeps the exclusions; any other
 * branch change starts a fresh selection, because the old one described other content.
 */
export function followBranch(draft: CommitDraft, refName: string | null): CommitDraft {
  if (draft.refName === refName) return draft
  if (draft.createdBranch !== undefined && draft.createdBranch === refName) return { ...draft, refName }
  return { ...draft, refName, excluded: new Set(), createdBranch: undefined }
}

export const toggleFile = (draft: CommitDraft, path: string): CommitDraft => {
  const excluded = new Set(draft.excluded)
  if (excluded.has(path)) excluded.delete(path)
  else excluded.add(path)
  return { ...draft, excluded }
}

export const setAll = (draft: CommitDraft, files: CommitFile[], included: boolean): CommitDraft => ({
  ...draft,
  excluded: included ? new Set() : new Set([...draft.excluded, ...files.map((file) => file.path)]),
})

export const selectedFiles = (draft: CommitDraft, files: CommitFile[]) => files.filter((file) => !draft.excluded.has(file.path))

/** What the owner receives. Every field is a precondition or the reviewed selection. */
export type CommitRequest = {
  paths: string[]
  message: string
  /** Full HEAD oid the person reviewed against; null when the repository has no commit yet. */
  expectedHead: string | null
  expectedBranch: string | null
  /** Reviewed worktree blob per path (null = reviewed as deleted). Only paths the host reported. */
  expectedContent: Record<string, string | null>
  /** Create and switch to this branch first (a compound action with its own receipt). */
  createBranch?: string
}

/** The commit itself, as the owner's `scm.commit` takes it: no compound branch step. */
export type OwnerCommitRequest = Omit<CommitRequest, 'createBranch'>

/**
 * A submission as owner effects, in order. Creating the feature branch is its own
 * `scm.branch` effect with its own operation id and receipt; the commit follows only
 * after the branch is confirmed, fenced on the new branch at the same HEAD.
 */
export function commitPlan(request: CommitRequest): { branch?: ScmBranchRequest; commit: OwnerCommitRequest } {
  const { createBranch, ...commit } = request
  if (createBranch === undefined) return { commit }
  return {
    branch: { name: createBranch, create: true, expectedHead: commit.expectedHead, expectedBranch: commit.expectedBranch },
    commit: { ...commit, expectedBranch: createBranch },
  }
}

export type CommitBlock =
  | 'files-not-ready'
  | 'nothing-selected'
  | 'message-required'
  | 'unconfirmed-outcome'
  | 'no-head-precondition'
  | 'busy'

export function commitRequest(
  draft: CommitDraft,
  files: FilesState,
  options: { featureBranch?: string; busy?: boolean } = {},
): { ok: true; request: CommitRequest } | { ok: false; block: CommitBlock } {
  if (options.busy) return { ok: false, block: 'busy' }
  if (draft.pendingOperationId) return { ok: false, block: 'unconfirmed-outcome' }
  if (files.kind !== 'ready') return { ok: false, block: 'files-not-ready' }
  const chosen = selectedFiles(draft, files.files)
  if (chosen.length === 0) return { ok: false, block: 'nothing-selected' }
  const message = draft.message.trim()
  if (!message) return { ok: false, block: 'message-required' }
  // A born repository must carry the HEAD it was reviewed against; without it the owner
  // could not refuse a stale commit, so the request is not sent.
  if (!files.status.unborn && files.status.headOid === null) return { ok: false, block: 'no-head-precondition' }
  const expectedContent: Record<string, string | null> = {}
  for (const file of chosen) if (file.reviewedOid !== undefined) expectedContent[file.path] = file.reviewedOid
  // A branch an earlier attempt already created is reused, never created twice.
  const createBranch =
    options.featureBranch !== undefined && draft.createdBranch === undefined ? options.featureBranch : undefined
  return {
    ok: true,
    request: {
      paths: chosen.map((file) => file.path),
      message,
      expectedHead: files.status.unborn ? null : files.status.headOid,
      expectedBranch: files.status.refName,
      expectedContent,
      ...(createBranch !== undefined ? { createBranch } : {}),
    },
  }
}

export const blockReason: Record<CommitBlock, string> = {
  'files-not-ready': 'Waiting for the current list of changed files.',
  'nothing-selected': 'Select at least one file to commit.',
  'message-required': 'Write a commit message.',
  'unconfirmed-outcome': 'The last commit has not been confirmed yet. Check its outcome before committing again.',
  'no-head-precondition': 'This host did not report the full commit id, so a stale commit could not be refused. Refresh or update the host.',
  busy: 'Another Git action on this repository is in progress.',
}

/** How a submission ended, as the owner and transport established it. */
export type CommitOutcome =
  | { kind: 'committed'; head: string }
  /** The owner refused it; nothing was committed. `createdBranch` when a branch was created first. */
  | { kind: 'refused'; code: string; createdBranch?: string }
  /** No definite answer: the commit may or may not exist. */
  | { kind: 'uncertain'; operationId: string; createdBranch?: string }

/** Upstream: keep message and exclusions after a failure; clear them after success. */
export function afterSubmission(draft: CommitDraft, outcome: CommitOutcome, refNameNow: string | null): CommitDraft | undefined {
  switch (outcome.kind) {
    case 'committed':
      return undefined
    case 'refused':
      return {
        ...draft,
        pendingOperationId: undefined,
        ...(outcome.createdBranch !== undefined ? { createdBranch: outcome.createdBranch, refName: refNameNow } : {}),
      }
    case 'uncertain':
      return {
        ...draft,
        pendingOperationId: outcome.operationId,
        ...(outcome.createdBranch !== undefined ? { createdBranch: outcome.createdBranch } : {}),
      }
  }
}

/** In-memory retention across sheet reopen, keyed by canonical target (upstream: keepAlive atom). */
export function createDraftRetention() {
  const drafts = new Map<string, CommitDraft>()
  return {
    get: (key: string) => drafts.get(key),
    set: (key: string, draft: CommitDraft | undefined) => {
      if (draft) drafts.set(key, draft)
      else drafts.delete(key)
    },
    clear: () => drafts.clear(),
  }
}

/**
 * A settled commit intent as the draft reads it. Only a confirmed intent clears the
 * draft; a refusal keeps it for another try; anything unconfirmed blocks resubmission.
 */
export function commitOutcomeOf(
  intent: {
    operationId: string
    state: 'prepared' | 'confirmed' | 'refused' | 'uncertain'
    outcome?: Record<string, unknown>
    refusal?: { code: string }
  },
  /** The branch this submission's confirmed `scm.branch` step created, if it made one. */
  createdBranch?: string,
): CommitOutcome {
  switch (intent.state) {
    case 'confirmed':
      return { kind: 'committed', head: typeof intent.outcome?.commit === 'string' ? intent.outcome.commit : '' }
    case 'refused':
      return { kind: 'refused', code: intent.refusal?.code ?? 'refused', ...(createdBranch ? { createdBranch } : {}) }
    case 'prepared':
    case 'uncertain':
      return { kind: 'uncertain', operationId: intent.operationId, ...(createdBranch ? { createdBranch } : {}) }
  }
}
