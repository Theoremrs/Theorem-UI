// SOURCING: none upstream. T3's client retries operations through its own server; Theorem's
// SCM owner has no implicit retry (packages/theorem-sdk README) and the spec (§5.3) forbids
// replaying commit/push/PR under a fresh key. This is the phone's durable record of a Git
// intent, so a lost response, a crash or a relaunch leaves an honest "not confirmed" state
// that reconciles through the owner's receipt instead of repeating the effect.
//
// Rules:
//   1. Persist the intent, with its stable operation id and exact request, BEFORE sending.
//      If that write fails, nothing is sent.
//   2. A definite owner refusal ends it `refused` (nothing happened, by the owner's word).
//   3. No definite answer ends it `uncertain`. Only the owner's receipt or authoritative
//      state can settle it. A resend is explicit, uses the SAME operation id and the stored
//      request verbatim (the owner rejects a different payload under that id).
//   4. Never infer "nothing happened" from a missing response.
//   5. Intents are scoped to the account (authority, tenant, principal) and cleared at sign-out.
import type { GitTarget } from './model'
import { targetKey } from './model'
import { type PrOperation, isPrOperation } from './pr-wire'

export type AccountScope = { authority: string; tenantId: string; principalId: string }
export const accountKey = (account: AccountScope) => JSON.stringify([account.authority, account.tenantId, account.principalId])

/** Git writes on a workspace host (scm-wire.ts). */
export type ScmOperation = 'commit' | 'branch' | 'checkout' | 'push' | 'pull'

/** What the journal records: host Git writes, and pull-request writes through Theorem to GitHub (pr-wire.ts). */
export type IntentOperation = ScmOperation | PrOperation

export type ScmIntentState = 'prepared' | 'confirmed' | 'refused' | 'uncertain'

export type ScmIntent = {
  operationId: string
  account: AccountScope
  target: GitTarget
  operation: IntentOperation
  /** Exactly what was (or will be) sent under this id. Never a credential. */
  request: Record<string, unknown>
  /** A compound action (branch → commit → push) shares one workflow id; `phase` orders it. */
  workflowId?: string
  phase?: number
  state: ScmIntentState
  /** The owner's result for a confirmed intent. */
  outcome?: Record<string, unknown>
  /** The owner's refusal code and message for a refused intent, with any typed facts it named. */
  refusal?: { code: string; message: string; facts?: Record<string, unknown> }
  /** Why the outcome is not known, for display. */
  uncertainty?: string
  createdAtMs: number
  updatedAtMs: number
}

export type ScmIntentStore = {
  /** Durable before it returns; throws when it could not persist. */
  put(intent: ScmIntent): void
  get(account: AccountScope, operationId: string): ScmIntent | undefined
  /** Intents for one target without a confirmed or refused answer, oldest first. */
  unresolved(account: AccountScope, target?: GitTarget): ScmIntent[]
  /** Every intent of a workflow, in phase order. */
  workflow(account: AccountScope, workflowId: string): ScmIntent[]
  remove(account: AccountScope, operationId: string): void
}

/** How the transport and owner answered. Produced by scm-client.ts from SDK errors. */
export type SendResult =
  | { kind: 'ok'; result: Record<string, unknown> }
  | { kind: 'refused'; code: string; message: string; facts?: Record<string, unknown> }
  | { kind: 'uncertain'; reason: string }

/** What the owner's receipt says about an operation id (scm.receipt). */
export type ReceiptRead =
  | { kind: 'completed'; outcome: Record<string, unknown> }
  | { kind: 'failed'; code: string; message: string }
  /** Admitted but not completed: in progress, or interrupted and not yet reconciled by the owner. */
  | { kind: 'admitted' }
  /** The owner has no record. This is not proof that nothing happened (the request may still be in flight). */
  | { kind: 'unknown' }
  /** The receipt could not be read (offline, older host without receipts). */
  | { kind: 'unreadable'; reason: string }
  /** Authoritative state was read and does not settle it yet (pull requests, which have no receipt route). */
  | { kind: 'unsettled'; reason: string }

const unresolvedStates: ReadonlySet<ScmIntentState> = new Set(['prepared', 'uncertain'])
export const isUnresolved = (intent: ScmIntent) => unresolvedStates.has(intent.state)

export function newIntent(input: {
  operationId: string
  account: AccountScope
  target: GitTarget
  operation: IntentOperation
  request: Record<string, unknown>
  workflowId?: string
  phase?: number
  nowMs: number
}): ScmIntent {
  return {
    operationId: input.operationId,
    account: input.account,
    target: input.target,
    operation: input.operation,
    request: input.request,
    ...(input.workflowId !== undefined ? { workflowId: input.workflowId, phase: input.phase ?? 0 } : {}),
    state: 'prepared',
    createdAtMs: input.nowMs,
    updatedAtMs: input.nowMs,
  }
}

function settle(intent: ScmIntent, result: SendResult, nowMs: number): ScmIntent {
  switch (result.kind) {
    case 'ok':
      return { ...intent, state: 'confirmed', outcome: result.result, uncertainty: undefined, updatedAtMs: nowMs }
    case 'refused':
      return {
        ...intent,
        state: 'refused',
        refusal: { code: result.code, message: result.message, ...(result.facts ? { facts: result.facts } : {}) },
        uncertainty: undefined,
        updatedAtMs: nowMs,
      }
    case 'uncertain':
      return { ...intent, state: 'uncertain', uncertainty: result.reason, updatedAtMs: nowMs }
  }
}

/**
 * Sends one intent. The intent is durable before `send` runs. Returns the settled
 * intent; `uncertain` means the effect may exist and must be reconciled.
 */
export async function sendIntent(
  store: ScmIntentStore,
  intent: ScmIntent,
  send: (operationId: string, request: Record<string, unknown>) => Promise<SendResult>,
  now: () => number = Date.now,
): Promise<ScmIntent> {
  if (intent.state !== 'prepared') throw new Error(`An intent in state ${intent.state} is not sent again; reconcile it instead`)
  store.put(intent)
  let result: SendResult
  try {
    result = await send(intent.operationId, intent.request)
  } catch (error) {
    // `send` is expected to classify; anything it throws is, by definition, not a definite answer.
    result = { kind: 'uncertain', reason: error instanceof Error ? error.message : 'No answer from the workspace host' }
  }
  const settled = settle(intent, result, now())
  store.put(settled)
  return settled
}

/** Settles an unresolved intent from the owner's receipt. Never sends the operation. */
export function reconcileIntent(store: ScmIntentStore, intent: ScmIntent, receipt: ReceiptRead, now: () => number = Date.now): ScmIntent {
  if (!isUnresolved(intent)) return intent
  let next: ScmIntent
  switch (receipt.kind) {
    case 'completed':
      next = settle(intent, { kind: 'ok', result: receipt.outcome }, now())
      break
    case 'failed':
      next = settle(intent, { kind: 'refused', code: receipt.code, message: receipt.message }, now())
      break
    case 'admitted':
      next = { ...intent, state: 'uncertain', uncertainty: 'The workspace host admitted this operation and has not recorded its outcome yet.', updatedAtMs: now() }
      break
    case 'unknown':
      next = {
        ...intent,
        state: 'uncertain',
        uncertainty: 'The workspace host has no record of this operation. It may not have arrived; sending it again uses the same request.',
        updatedAtMs: now(),
      }
      break
    case 'unreadable':
      next = { ...intent, state: 'uncertain', uncertainty: `The outcome could not be checked: ${receipt.reason}`, updatedAtMs: now() }
      break
    case 'unsettled':
      next = { ...intent, state: 'uncertain', uncertainty: receipt.reason, updatedAtMs: now() }
      break
  }
  store.put(next)
  return next
}

/**
 * The person explicitly sends an unresolved intent again: the same id and the
 * stored request, so the owner can return the recorded outcome instead of
 * repeating the effect. A confirmed or refused intent is never resent.
 */
export async function resendIntent(
  store: ScmIntentStore,
  intent: ScmIntent,
  send: (operationId: string, request: Record<string, unknown>) => Promise<SendResult>,
  now: () => number = Date.now,
): Promise<ScmIntent> {
  if (!isUnresolved(intent)) throw new Error('Only an unconfirmed operation can be sent again')
  return sendIntent(store, { ...intent, state: 'prepared' }, send, now)
}

/**
 * A compound action (create branch → commit → push → PR) resumes at the first
 * phase without a confirmed outcome. A refused phase stops the workflow; an
 * unresolved phase must be reconciled first, so completed work is never redone.
 */
export function nextWorkflowStep(
  phases: ScmIntent[],
  plannedCount: number,
): { kind: 'run'; phase: number } | { kind: 'reconcile'; intent: ScmIntent } | { kind: 'stopped'; intent: ScmIntent } | { kind: 'done' } {
  const ordered = [...phases].sort((a, b) => (a.phase ?? 0) - (b.phase ?? 0))
  for (let phase = 0; phase < plannedCount; phase++) {
    const intent = ordered.find((entry) => (entry.phase ?? 0) === phase)
    if (!intent) return { kind: 'run', phase }
    if (isUnresolved(intent)) return { kind: 'reconcile', intent }
    if (intent.state === 'refused') return { kind: 'stopped', intent }
  }
  return { kind: 'done' }
}

/** Plain-language status for an intent's row. */
const VERBS: Record<IntentOperation, string> = {
  commit: 'Commit',
  branch: 'Branch',
  checkout: 'Checkout',
  push: 'Push',
  pull: 'Pull',
  'pr.create': 'Opening the pull request',
  'pr.merge': 'Merge',
  'pr.comment': 'Comment',
}

export function describeIntent(intent: ScmIntent): string {
  const verb = VERBS[intent.operation]
  const pr = isPrOperation(intent.operation)
  switch (intent.state) {
    case 'prepared':
      return `${verb} not confirmed: it was recorded on this phone but may not have reached ${pr ? 'Theorem' : 'the host'}.`
    case 'uncertain':
      return `${verb} not confirmed. ${intent.uncertainty ?? ''}`.trim()
    case 'confirmed':
      return `${verb} confirmed by ${pr ? 'GitHub' : 'the workspace host'}.`
    case 'refused':
      return `${verb} refused: ${intent.refusal?.message ?? intent.refusal?.code ?? (pr ? 'Theorem declined it' : 'the host declined it')}`
  }
}

// --- SQLite store ----------------------------------------------------------

/** The subset of expo-sqlite the store uses, so tests run on bun:sqlite. */
export type IntentDatabase = {
  getAllSync<T>(sql: string, params: (string | number)[]): T[]
  runSync(sql: string, params: (string | number)[]): unknown
}

/**
 * Field names that must never be persisted (the journal-store rule). Checked on the
 * request's and outcome's own fields and any `headers` object, not on every nested key:
 * `expectedContent` is keyed by repository path, and a file may well be named `token`.
 */
const CREDENTIAL_KEY = /^(authorization|cookie|x-csrf-token|access_token|refresh_token|token|password)$/i

function carriesCredentials(value: Record<string, unknown> | undefined): boolean {
  if (!value) return false
  for (const [key, field] of Object.entries(value)) {
    if (CREDENTIAL_KEY.test(key)) return true
    if (key.toLowerCase() === 'headers' && field && typeof field === 'object' && carriesCredentials(field as Record<string, unknown>)) return true
  }
  return false
}

export function createScmIntentStore(database: IntentDatabase): ScmIntentStore {
  const rows = (sql: string, params: (string | number)[]) =>
    database.getAllSync<{ body: string }>(sql, params).map((row) => JSON.parse(row.body) as ScmIntent)
  return {
    put(intent) {
      if (carriesCredentials(intent.request) || carriesCredentials(intent.outcome))
        throw new Error('Refusing to persist a Git intent that carries credentials')
      const body = JSON.stringify(intent)
      database.runSync(
        'INSERT OR REPLACE INTO scm_intent (operation_id, account_key, target_key, body, state, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        [intent.operationId, accountKey(intent.account), targetKey(intent.target), body, intent.state, intent.updatedAtMs],
      )
    },
    get(account, operationId) {
      return rows('SELECT body FROM scm_intent WHERE account_key = ? AND operation_id = ?', [accountKey(account), operationId])[0]
    },
    unresolved(account, target) {
      const params: string[] = [accountKey(account)]
      let sql = "SELECT body FROM scm_intent WHERE account_key = ? AND state IN ('prepared', 'uncertain')"
      if (target) {
        sql += ' AND target_key = ?'
        params.push(targetKey(target))
      }
      return rows(sql, params).sort((a, b) => a.createdAtMs - b.createdAtMs)
    },
    workflow(account, workflowId) {
      return rows('SELECT body FROM scm_intent WHERE account_key = ?', [accountKey(account)])
        .filter((intent) => intent.workflowId === workflowId)
        .sort((a, b) => (a.phase ?? 0) - (b.phase ?? 0))
    },
    remove(account, operationId) {
      database.runSync('DELETE FROM scm_intent WHERE account_key = ? AND operation_id = ?', [accountKey(account), operationId])
    },
  }
}
