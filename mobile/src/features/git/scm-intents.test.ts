// SOURCING: bun:test; bun:sqlite runs the app's own DDL (local-schema.ts) behind the expo-sqlite subset the store uses.
// Supports (unit level, not acceptance evidence): MT3-T18 unknown SCM outcomes reconcile or stay unresolved,
// MT3-P02 one durable command has one effect, MT3-X05 compound recovery, MT3-X09 account scoping and sign-out.
import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { SCHEMA } from '@/lib/local-schema'
import type { GitTarget } from './model'
import {
  type AccountScope,
  type IntentDatabase,
  type SendResult,
  createScmIntentStore,
  describeIntent,
  newIntent,
  nextWorkflowStep,
  reconcileIntent,
  resendIntent,
  sendIntent,
} from './scm-intents'

function database() {
  const sqlite = new Database(':memory:')
  sqlite.exec(SCHEMA.replace('PRAGMA journal_mode = WAL;', ''))
  const db: IntentDatabase = {
    getAllSync: <T>(sql: string, params: (string | number)[]) => sqlite.query(sql).all(...params) as T[],
    runSync: (sql: string, params: (string | number)[]) => sqlite.query(sql).run(...params),
  }
  return { sqlite, db }
}

const account: AccountScope = { authority: 'https://theorem.example', tenantId: 't1', principalId: 'p1' }
const otherAccount: AccountScope = { ...account, principalId: 'p2' }
const target: GitTarget = {
  authority: account.authority,
  tenantId: 't1',
  principalId: 'p1',
  environmentId: 'env',
  workspaceId: 'ws',
  repository: '.',
  label: 'fixture',
  role: 'primary',
}
const request = { paths: ['a.txt'], message: 'Fix', expectedHead: 'abc', expectedBranch: 'main', expectedContent: { 'a.txt': 'blob1' } }
let clock = 1_000
const now = () => ++clock
const commitIntent = (operationId = 'op-1') =>
  newIntent({ operationId, account, target, operation: 'commit', request, nowMs: now() })

describe('SCM intent journal', () => {
  test('the intent is durable before the request leaves the phone', async () => {
    const { db } = database()
    const store = createScmIntentStore(db)
    let seenDuringSend: string | undefined
    await sendIntent(store, commitIntent(), async () => {
      seenDuringSend = store.get(account, 'op-1')?.state
      return { kind: 'ok', result: { commit: 'def' } }
    }, now)
    expect(seenDuringSend).toBe('prepared')
    expect(store.get(account, 'op-1')).toMatchObject({ state: 'confirmed', outcome: { commit: 'def' } })
  })

  test('nothing is sent when the intent cannot be persisted', async () => {
    let sent = false
    const failing = createScmIntentStore({
      getAllSync: () => [],
      runSync: () => {
        throw new Error('disk full')
      },
    })
    await expect(
      sendIntent(failing, commitIntent(), async () => {
        sent = true
        return { kind: 'ok', result: {} }
      }, now),
    ).rejects.toThrow('disk full')
    expect(sent).toBe(false)
  })

  test('a definite refusal ends refused; a lost answer ends uncertain', async () => {
    const store = createScmIntentStore(database().db)
    const refused = await sendIntent(store, commitIntent('op-r'), async () => ({ kind: 'refused', code: 'stale_head', message: 'HEAD moved' }), now)
    expect(refused).toMatchObject({ state: 'refused', refusal: { code: 'stale_head' } })
    const lost = await sendIntent(store, commitIntent('op-u'), async () => ({ kind: 'uncertain', reason: 'The connection dropped' }), now)
    expect(lost).toMatchObject({ state: 'uncertain', uncertainty: 'The connection dropped' })
    // A throw from the transport is never read as "nothing happened".
    const thrown = await sendIntent(store, commitIntent('op-t'), async () => {
      throw new Error('socket closed')
    }, now)
    expect(thrown.state).toBe('uncertain')
    expect(store.unresolved(account, target).map((intent) => intent.operationId)).toEqual(['op-u', 'op-t'])
  })

  test('an uncertain commit reconciles through the receipt and is never sent again on its own', async () => {
    const store = createScmIntentStore(database().db)
    let sends = 0
    const send = async (): Promise<SendResult> => {
      sends += 1
      return { kind: 'uncertain', reason: 'timeout' }
    }
    const lost = await sendIntent(store, commitIntent(), send, now)
    // Still running at the owner: stays uncertain, no resend.
    expect(reconcileIntent(store, lost, { kind: 'admitted' }, now).state).toBe('uncertain')
    expect(reconcileIntent(store, lost, { kind: 'unreadable', reason: 'offline' }, now).state).toBe('uncertain')
    // No record is not proof of no effect.
    expect(reconcileIntent(store, lost, { kind: 'unknown' }, now).state).toBe('uncertain')
    const settled = reconcileIntent(store, store.get(account, 'op-1')!, { kind: 'completed', outcome: { commit: 'def' } }, now)
    expect(settled).toMatchObject({ state: 'confirmed', outcome: { commit: 'def' } })
    expect(sends).toBe(1)
    // A settled intent ignores later receipts and refuses a resend.
    expect(reconcileIntent(store, settled, { kind: 'failed', code: 'x', message: 'y' }, now).state).toBe('confirmed')
    await expect(resendIntent(store, settled, send, now)).rejects.toThrow()
    await expect(sendIntent(store, settled, send, now)).rejects.toThrow()
  })

  test('an explicit resend reuses the same operation id and the stored request verbatim', async () => {
    const store = createScmIntentStore(database().db)
    const calls: { operationId: string; request: Record<string, unknown> }[] = []
    const lost = await sendIntent(store, commitIntent(), async (operationId, sentRequest) => {
      calls.push({ operationId, request: sentRequest })
      return { kind: 'uncertain', reason: 'timeout' }
    }, now)
    const reread = store.get(account, lost.operationId)!
    await resendIntent(store, reread, async (operationId, sentRequest) => {
      calls.push({ operationId, request: sentRequest })
      return { kind: 'ok', result: { commit: 'def', replayed: true } }
    }, now)
    expect(calls.map((call) => call.operationId)).toEqual(['op-1', 'op-1'])
    expect(calls[1]?.request).toEqual(calls[0]?.request ?? {})
    expect(store.get(account, 'op-1')?.state).toBe('confirmed')
  })

  test('intents are scoped to the account and cleared with the account data', async () => {
    const { sqlite, db } = database()
    const store = createScmIntentStore(db)
    await sendIntent(store, commitIntent(), async () => ({ kind: 'uncertain', reason: 'timeout' }), now)
    expect(store.get(otherAccount, 'op-1')).toBeUndefined()
    expect(store.unresolved(otherAccount)).toEqual([])
    expect(store.unresolved(account)).toHaveLength(1)
    // clearAccountData runs this statement at sign-out (local-db.ts).
    sqlite.exec('DELETE FROM scm_intent;')
    expect(store.unresolved(account)).toEqual([])
  })

  test('an intent that carries a credential is refused, a file named token is not', () => {
    const store = createScmIntentStore(database().db)
    expect(() =>
      store.put({ ...commitIntent('op-c'), request: { ...request, headers: { Authorization: 'Bearer x' } } }),
    ).toThrow('credentials')
    expect(() => store.put({ ...commitIntent('op-c2'), request: { ...request, token: 'x' } })).toThrow('credentials')
    expect(() =>
      store.put({ ...commitIntent('op-ok'), request: { ...request, paths: ['token'], expectedContent: { token: 'blob' } } }),
    ).not.toThrow()
  })

  test('a compound workflow resumes at the first unconfirmed phase and stops at a refusal', () => {
    const store = createScmIntentStore(database().db)
    const phase = (n: number, state: 'confirmed' | 'refused' | 'uncertain', operation: 'branch' | 'commit' | 'push') => {
      const intent = { ...newIntent({ operationId: `wf-${n}`, account, target, operation, request: {}, workflowId: 'wf', phase: n, nowMs: now() }), state }
      store.put(intent)
      return intent
    }
    expect(nextWorkflowStep([], 3)).toEqual({ kind: 'run', phase: 0 })
    phase(0, 'confirmed', 'branch')
    expect(nextWorkflowStep(store.workflow(account, 'wf'), 3)).toEqual({ kind: 'run', phase: 1 })
    const uncertainCommit = phase(1, 'uncertain', 'commit')
    expect(nextWorkflowStep(store.workflow(account, 'wf'), 3)).toEqual({ kind: 'reconcile', intent: uncertainCommit })
    phase(1, 'confirmed', 'commit')
    const refusedPush = phase(2, 'refused', 'push')
    expect(nextWorkflowStep(store.workflow(account, 'wf'), 3)).toEqual({ kind: 'stopped', intent: refusedPush })
    phase(2, 'confirmed', 'push')
    expect(nextWorkflowStep(store.workflow(account, 'wf'), 3)).toEqual({ kind: 'done' })
  })

  test('descriptions never claim an outcome the host did not confirm', () => {
    const prepared = commitIntent()
    expect(describeIntent(prepared)).toContain('not confirmed')
    expect(describeIntent({ ...prepared, state: 'uncertain', uncertainty: 'timeout' })).toBe('Commit not confirmed. timeout')
    expect(describeIntent({ ...prepared, state: 'confirmed' })).toContain('confirmed by the workspace host')
    expect(describeIntent({ ...prepared, state: 'refused', refusal: { code: 'stale_head', message: 'HEAD moved' } })).toBe('Commit refused: HEAD moved')
  })
})
