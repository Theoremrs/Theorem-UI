// SOURCING: bun:test, bun:sqlite (the intent journal's store over the same SQL the app runs).
// Supports (unit level): MT3-T18 / MT3-X05 an unconfirmed pull-request write is settled only by
// GitHub's state or stays explicitly unresolved, MT3-T16 a merge settles against the reviewed head.
import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import type { Theorem } from '@theoremharness/sdk'
import { SCHEMA } from '@/lib/local-schema'
import type { GitTarget } from './model'
import { COMMENT_UNSETTLED, describeMergeableState, readCreateOutcome, readMergeOutcome } from './pr-client'
import type { PrCreateRequest, PrMergeRequest } from './pr-wire'
import { type IntentDatabase, createScmIntentStore, describeIntent, newIntent, reconcileIntent, sendIntent } from './scm-intents'

const HEAD = 'c'.repeat(40)
const recordedAt = Date.parse('2026-12-06T10:00:00Z')

const pr = (overrides: Partial<Theorem.PullRequest> = {}): Theorem.PullRequest => ({
  number: 12,
  title: 'Parser fix',
  state: 'open',
  draft: false,
  merged: false,
  head: { branch: 'fix/parser', sha: HEAD, label: 'acme:fix/parser' },
  base: { branch: 'main', sha: 'd'.repeat(40) },
  createdAt: '2026-12-06T10:00:05Z',
  updatedAt: '2026-12-06T10:00:05Z',
  ...overrides,
})

const open: PrCreateRequest = { owner: 'acme', repo: 'widgets', head: 'fix/parser', base: 'main', title: 'Parser fix', bodyMarkdown: null, draft: false }
const merge: PrMergeRequest = { owner: 'acme', repo: 'widgets', number: 12, expectedHeadSha: HEAD, mergeMethod: 'squash' }

describe('settling an unconfirmed open from GitHub', () => {
  test('an open pull request from that head into that base, opened since, is the outcome', () => {
    expect(readCreateOutcome(open, recordedAt, [pr()])).toEqual({
      kind: 'completed',
      outcome: { number: 12, url: null, head: { sha: HEAD, branch: 'fix/parser' } },
    })
    // The phone's clock may run ahead of GitHub's by a little.
    expect(readCreateOutcome(open, recordedAt, [pr({ createdAt: '2026-12-06T09:59:00Z' })]).kind).toBe('completed')
  })

  test('one that was already open means this request opened nothing', () => {
    expect(readCreateOutcome(open, recordedAt, [pr({ createdAt: '2026-12-05T10:00:00Z' })])).toMatchObject({ kind: 'failed', code: 'pr_already_exists' })
  })

  test('none found, or one into another base, leaves it unresolved; a missing answer is not proof', () => {
    expect(readCreateOutcome(open, recordedAt, []).kind).toBe('unsettled')
    expect(readCreateOutcome(open, recordedAt, [pr({ base: { branch: 'develop', sha: 'd'.repeat(40) } })]).kind).toBe('unsettled')
  })

  test('a head named with its owner matches by label', () => {
    expect(readCreateOutcome({ ...open, head: 'acme:fix/parser' }, recordedAt, [pr()]).kind).toBe('completed')
    expect(readCreateOutcome({ ...open, head: 'fork:fix/parser' }, recordedAt, [pr()]).kind).toBe('unsettled')
  })
})

describe('settling an unconfirmed merge from GitHub', () => {
  test('merged at the reviewed head is the outcome', () => {
    expect(readMergeOutcome(merge, pr({ merged: true, state: 'closed', mergeCommitSha: 'e'.repeat(40) }))).toEqual({
      kind: 'completed',
      outcome: { merged: true, number: 12, headSha: HEAD, mergeCommitSha: 'e'.repeat(40) },
    })
  })

  test('merged at another head, closed, or moved: this merge did not and cannot happen', () => {
    expect(readMergeOutcome(merge, pr({ merged: true, head: { branch: 'fix/parser', sha: 'f'.repeat(40) } }))).toMatchObject({ kind: 'failed', code: 'pr_already_merged' })
    expect(readMergeOutcome(merge, pr({ state: 'closed' }))).toMatchObject({ kind: 'failed', code: 'pr_closed' })
    expect(readMergeOutcome(merge, pr({ head: { branch: 'fix/parser', sha: 'f'.repeat(40) } }))).toMatchObject({ kind: 'failed', code: 'stale_pr_head' })
  })

  test('still open at the reviewed head leaves it unresolved', () => {
    expect(readMergeOutcome(merge, pr()).kind).toBe('unsettled')
  })
})

describe('GitHub mergeable state', () => {
  test('conflicts, blocks and drafts are named; a clean state needs no words', () => {
    expect(describeMergeableState('dirty', false)).toContain('conflicts')
    expect(describeMergeableState('blocked', false)).toContain('review or check')
    expect(describeMergeableState('draft', false)).toContain('draft')
    expect(describeMergeableState('clean', true)).toBeUndefined()
    expect(describeMergeableState(undefined, undefined)).toBeUndefined()
    expect(describeMergeableState(undefined, false)).toContain('cannot be merged')
  })
})

describe('pull-request intents in the journal', () => {
  const account = { authority: 'https://theorem.test', tenantId: 't', principalId: 'p' }
  const target: GitTarget = { ...account, environmentId: 'environment', workspaceId: 'ws-1', repository: '', label: 'ws-1', role: 'primary' }
  const store = () => {
    const sqlite = new Database(':memory:')
    // The app's own schema, so the journal is tested against the table it really writes.
    sqlite.exec(SCHEMA.replace('PRAGMA journal_mode = WAL;', ''))
    const database: IntentDatabase = {
      getAllSync: <T,>(sql: string, params: (string | number)[]) => sqlite.query(sql).all(...params) as T[],
      runSync: (sql: string, params: (string | number)[]) => sqlite.query(sql).run(...params),
    }
    return createScmIntentStore(database)
  }

  test('a refusal keeps its typed facts, and the words say GitHub, not the workspace host', async () => {
    const intents = store()
    const intent = newIntent({ operationId: 'op-1', account, target, operation: 'pr.create', request: open, nowMs: recordedAt })
    const settled = await sendIntent(intents, intent, async () => ({ kind: 'refused', code: 'pr_already_exists', message: 'Already open (#9).', facts: { number: 9 } }))
    expect(intents.get(account, 'op-1')?.refusal).toEqual({ code: 'pr_already_exists', message: 'Already open (#9).', facts: { number: 9 } })
    expect(describeIntent(settled)).toBe('Opening the pull request refused: Already open (#9).')
  })

  test('GitHub state that does not settle it keeps it unresolved with the reason; a comment can only be resent', async () => {
    const intents = store()
    const intent = newIntent({ operationId: 'op-2', account, target, operation: 'pr.merge', request: merge, nowMs: recordedAt })
    const uncertain = await sendIntent(intents, intent, async () => ({ kind: 'uncertain', reason: 'GitHub did not answer.' }))
    const still = reconcileIntent(intents, uncertain, readMergeOutcome(merge, pr()))
    expect(still.state).toBe('uncertain')
    expect(describeIntent(still)).toContain('Merge not confirmed. Not merged yet.')
    expect(intents.unresolved(account, target).map((entry) => entry.operationId)).toEqual(['op-2'])
    const merged = reconcileIntent(intents, still, readMergeOutcome(merge, pr({ merged: true })))
    expect(merged.state).toBe('confirmed')
    expect(describeIntent(merged)).toBe('Merge confirmed by GitHub.')
    expect(intents.unresolved(account, target)).toEqual([])

    const comment = newIntent({ operationId: 'op-3', account, target, operation: 'pr.comment', request: { owner: 'acme', repo: 'widgets', number: 12 }, nowMs: recordedAt })
    expect(reconcileIntent(intents, comment, COMMENT_UNSETTLED).uncertainty).toContain('same key')
  })

  test('a pull-request intent carrying a CSRF token is never persisted', () => {
    const intents = store()
    const intent = newIntent({ operationId: 'op-4', account, target, operation: 'pr.create', request: { ...open, 'X-CSRF-Token': 'secret' }, nowMs: recordedAt })
    expect(() => intents.put(intent)).toThrow('credentials')
  })
})
