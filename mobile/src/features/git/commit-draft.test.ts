// UPSTREAM-TESTS (adapted to the lifted state rules): t3code@f07f6bc789a311ef2c6eb441f0f966399f146c82
//   apps/mobile/src/features/threads/git/GitCommitSheet.test.tsx
// Supports (unit level): MT3-T05 whole-file commit, MT3-T07 stale HEAD precondition, MT3-X02 commit failure and partial branch.
import { describe, expect, test } from 'bun:test'
import {
  afterSubmission,
  commitOutcomeOf,
  commitRequest,
  createDraftRetention,
  emptyDraft,
  filesState,
  followBranch,
  setAll,
  toggleFile,
  type FilesState,
} from './commit-draft'
import type { CommitFile, GitStatusView } from './model'

const HEAD = 'c'.repeat(40)
const view = (refName: string | null, overrides: Partial<GitStatusView> = {}): GitStatusView => ({
  refName,
  headOid: HEAD,
  headShort: HEAD.slice(0, 7),
  unborn: false,
  hasWorkingTreeChanges: true,
  conflictCount: 0,
  hasUpstream: true,
  upstream: null,
  aheadCount: 0,
  behindCount: 0,
  aheadOfDefaultCount: null,
  isDefaultRef: refName === 'main',
  defaultBranch: 'origin/main',
  ...overrides,
})
const file = (path: string, reviewedOid?: string | null): CommitFile => ({
  path,
  originalPath: null,
  status: 'M',
  insertions: 1,
  deletions: 0,
  binary: false,
  ...(reviewedOid !== undefined ? { reviewedOid } : {}),
})
const ready = (refName: string | null, files: CommitFile[], overrides?: Partial<GitStatusView>): FilesState =>
  filesState({ status: view(refName, overrides), filesReadOnBranch: refName, files, error: null })

describe('commit draft (upstream GitCommitSheet regressions)', () => {
  test('keeps excluded files and the message after a failed commit until a commit succeeds', () => {
    const retention = createDraftRetention()
    const files = [file('include.ts', '1'.repeat(40)), file('later.ts', '2'.repeat(40))]
    let draft = toggleFile(emptyDraft('main'), 'later.ts')
    draft = { ...draft, message: '  fix: preserve commit message  ' }
    const first = commitRequest(draft, ready('main', files))
    expect(first).toEqual({
      ok: true,
      request: {
        paths: ['include.ts'],
        message: 'fix: preserve commit message',
        expectedHead: HEAD,
        expectedBranch: 'main',
        expectedContent: { 'include.ts': '1'.repeat(40) },
      },
    })
    retention.set('target', afterSubmission(draft, { kind: 'refused', code: 'stale_head' }, 'main'))
    const reopened = retention.get('target')!
    expect(reopened.excluded.has('later.ts')).toBe(true)
    expect(reopened.message).toBe('  fix: preserve commit message  ')
    // The retry sends the identical reviewed request.
    expect(commitRequest(reopened, ready('main', files))).toEqual(first)
    retention.set('target', afterSubmission(reopened, { kind: 'committed', head: 'd'.repeat(40) }, 'main'))
    expect(retention.get('target')).toBeUndefined()
  })

  test('treats files read for another branch as stale and sends nothing from them', () => {
    const stale = filesState({ status: view('feature/next'), filesReadOnBranch: 'main', files: [file('keep.ts')], error: null })
    expect(stale).toEqual({ kind: 'stale' })
    expect(commitRequest({ ...emptyDraft('main'), message: 'x' }, stale)).toEqual({ ok: false, block: 'files-not-ready' })
    // Once files for the checked-out branch arrive, expectedBranch binds to that branch.
    const fresh = commitRequest({ ...emptyDraft('feature/next'), message: 'x' }, ready('feature/next', [file('feature.ts')]))
    expect(fresh.ok && fresh.request.expectedBranch).toBe('feature/next')
  })

  test('shows a read error without exposing stale files', () => {
    expect(filesState({ status: view('main'), filesReadOnBranch: 'main', files: [file('a')], error: 'host offline' })).toEqual({
      kind: 'error',
      message: 'host offline',
    })
  })

  test('keeps exclusions after a failed feature-branch commit when the created branch is now checked out', () => {
    const files = [file('include.ts'), file('later.ts')]
    let draft = { ...toggleFile(emptyDraft('main'), 'later.ts'), message: 'feature work' }
    const first = commitRequest(draft, ready('main', files), { featureBranch: 'feature/retry' })
    expect(first.ok && first.request.createBranch).toBe('feature/retry')
    // The owner created the branch, then refused the commit.
    draft = afterSubmission(draft, { kind: 'refused', code: 'stale_content', createdBranch: 'feature/retry' }, 'feature/retry')!
    draft = followBranch(draft, 'feature/retry')
    expect(draft.excluded.has('later.ts')).toBe(true)
    // The retry reuses the existing branch: no second branch creation.
    const retry = commitRequest(draft, ready('feature/retry', files), { featureBranch: 'feature/retry-2' })
    expect(retry.ok && retry.request.createBranch).toBeUndefined()
    expect(retry.ok && retry.request.paths).toEqual(['include.ts'])
  })

  test('a branch changed by someone else clears the stale selection', () => {
    const draft = followBranch(toggleFile(emptyDraft('main'), 'later.ts'), 'other')
    expect(draft.excluded.size).toBe(0)
    expect(draft.refName).toBe('other')
  })
})

describe('commit draft (Theorem preconditions and uncertainty)', () => {
  test('always sends explicit paths, even when every file is selected', () => {
    const files = [file('a.txt'), file('b.txt')]
    const all = commitRequest({ ...setAll(emptyDraft('main'), files, true), message: 'all' }, ready('main', files))
    expect(all.ok && all.request.paths).toEqual(['a.txt', 'b.txt'])
  })

  test('refuses to send without a selection, a message, or a HEAD precondition', () => {
    const files = [file('a.txt')]
    expect(commitRequest({ ...setAll(emptyDraft('main'), files, false), message: 'm' }, ready('main', files))).toEqual({
      ok: false,
      block: 'nothing-selected',
    })
    expect(commitRequest(emptyDraft('main'), ready('main', files))).toEqual({ ok: false, block: 'message-required' })
    expect(commitRequest({ ...emptyDraft('main'), message: 'm' }, ready('main', files, { headOid: null }))).toEqual({
      ok: false,
      block: 'no-head-precondition',
    })
  })

  test('an unborn repository commits with an explicit null HEAD expectation', () => {
    const result = commitRequest({ ...emptyDraft('main'), message: 'first' }, ready('main', [file('a.txt')], { unborn: true, headOid: null }))
    expect(result.ok && result.request.expectedHead).toBeNull()
  })

  test('a deleted file is reviewed as deleted (null), not as absent', () => {
    const result = commitRequest({ ...emptyDraft('main'), message: 'rm' }, ready('main', [file('gone.txt', null)]))
    expect(result.ok && result.request.expectedContent).toEqual({ 'gone.txt': null })
  })

  test('an uncertain outcome holds the draft and blocks a second submission', () => {
    const files = [file('a.txt')]
    const draft = afterSubmission({ ...emptyDraft('main'), message: 'once' }, { kind: 'uncertain', operationId: 'op-1' }, 'main')!
    expect(draft.pendingOperationId).toBe('op-1')
    expect(draft.message).toBe('once')
    expect(commitRequest(draft, ready('main', files))).toEqual({ ok: false, block: 'unconfirmed-outcome' })
    // Only a definite answer releases it.
    const refused = afterSubmission(draft, { kind: 'refused', code: 'stale_head' }, 'main')!
    expect(refused.pendingOperationId).toBeUndefined()
  })
})

describe('commit intent outcomes', () => {
  test('only a confirmed commit clears the draft; unconfirmed blocks a second commit', () => {
    const draft = { ...emptyDraft('main'), message: 'Fix' }
    expect(afterSubmission(draft, commitOutcomeOf({ operationId: 'op', state: 'confirmed', outcome: { commit: 'def' } }), 'main')).toBeUndefined()
    const refused = afterSubmission(draft, commitOutcomeOf({ operationId: 'op', state: 'refused', refusal: { code: 'stale_head' } }), 'main')
    expect(refused?.message).toBe('Fix')
    expect(refused?.pendingOperationId).toBeUndefined()
    const lost = afterSubmission(draft, commitOutcomeOf({ operationId: 'op', state: 'uncertain' }), 'main')
    expect(lost?.pendingOperationId).toBe('op')
  })
})
