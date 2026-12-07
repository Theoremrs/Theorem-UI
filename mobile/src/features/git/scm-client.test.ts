// SOURCING: bun:test. Errors are shaped as the Fern client throws them: { statusCode, body }.
// Supports (unit level): MT3-T18 unknown outcomes are never read as refused, MT3-T07/T08 stale and non-fast-forward refusals are typed.
import { describe, expect, test } from 'bun:test'
import { ScmOutcomeUncertain, ScmRefusal } from '@theoremharness/sdk'
import { classifyScmFailure, readReceipt, receiptReadFailure, sendScm } from './scm-client'

const httpError = (statusCode: number, body?: unknown) => Object.assign(new Error(`HTTP ${statusCode}`), { statusCode, body })

describe('SCM answers', () => {
  test('a typed owner refusal is definite and explained in plain words', () => {
    expect(classifyScmFailure(httpError(409, { code: 'stale_head', message: 'HEAD is def, expected abc' }))).toEqual({
      kind: 'refused',
      code: 'stale_head',
      message: 'The branch moved since you reviewed it. Refresh and review again.',
    })
    // An unknown code still counts, with the owner's own words.
    expect(classifyScmFailure(httpError(422, { code: 'path_outside_repository', message: 'No such path' }))).toEqual({
      kind: 'refused',
      code: 'path_outside_repository',
      message: 'No such path',
    })
  })

  test('nothing without a definite owner answer is read as "nothing happened"', () => {
    // A 4xx without a code is a proxy or gateway talking, not the owner.
    expect(classifyScmFailure(httpError(409)).kind).toBe('uncertain')
    expect(classifyScmFailure(httpError(500, { code: 'internal' })).kind).toBe('uncertain')
    expect(classifyScmFailure(httpError(503)).kind).toBe('uncertain')
    expect(classifyScmFailure(httpError(401, { code: 'unauthorized' })).kind).toBe('uncertain')
    expect(classifyScmFailure(httpError(429, { code: 'rate_limited' })).kind).toBe('uncertain')
    expect(classifyScmFailure(new TypeError('Network request failed')).kind).toBe('uncertain')
    expect(classifyScmFailure(undefined).kind).toBe('uncertain')
  })

  test('owner answers shaped like refusals that do not mean "nothing happened" stay uncertain', () => {
    // The owner could not confirm or rule out the effect (a push whose transport died).
    expect(classifyScmFailure(httpError(409, { code: 'operation_outcome_unknown', message: 'read scm.receipt' })).kind).toBe('uncertain')
    // The id already names another request on the host, which may have run.
    expect(classifyScmFailure(httpError(409, { code: 'operation_id_reused', message: 'different request' })).kind).toBe('uncertain')
    // Reconciliation proved the earlier attempt applied nothing: that one is definite.
    expect(classifyScmFailure(httpError(409, { code: 'operation_interrupted', message: 'nothing applied' }))).toMatchObject({
      kind: 'refused',
      code: 'operation_interrupted',
    })
  })

  test("the SDK's durable-mutation errors keep their meaning", () => {
    // WorkspaceScm decoded the owner's 409: definite, with the plain-language text.
    expect(classifyScmFailure(new ScmRefusal('non_fast_forward', 'rejected', { operation_id: 'op' }))).toEqual({
      kind: 'refused',
      code: 'non_fast_forward',
      message: 'The remote branch has commits this one lacks. Pull first; Theorem never force-pushes for you.',
    })
    // Decoded, but it says the owner cannot tell: never "nothing happened".
    expect(classifyScmFailure(new ScmRefusal('operation_outcome_unknown', 'unknown', {})).kind).toBe('uncertain')
    // No answer, a timeout or a 5xx.
    expect(classifyScmFailure(new ScmOutcomeUncertain('op', new TypeError('Network request failed')))).toEqual({
      kind: 'uncertain',
      reason: 'No answer from the workspace host.',
    })
    expect(classifyScmFailure(new ScmOutcomeUncertain('op', httpError(502))).kind).toBe('uncertain')
  })

  test('sendScm runs once and never retries', async () => {
    let calls = 0
    const result = await sendScm(async () => {
      calls += 1
      throw new TypeError('Network request failed')
    })
    expect(result.kind).toBe('uncertain')
    expect(calls).toBe(1)
    expect(await sendScm(async () => ({ commit: 'def' }))).toEqual({ kind: 'ok', result: { commit: 'def' } })
    expect(await sendScm(async () => undefined)).toEqual({ kind: 'ok', result: {} })
  })

  test('receipts settle only on states the owner names', () => {
    expect(readReceipt({ state: 'completed', outcome: { commit: 'def' } })).toEqual({ kind: 'completed', outcome: { commit: 'def' } })
    // theorem-scm-receipt/1: a failure carries `refusal: {code, message, detail}`.
    expect(readReceipt({ state: 'failed', refusal: { code: 'stale_head', message: 'moved', detail: {} } })).toEqual({
      kind: 'failed',
      code: 'stale_head',
      message: 'The branch moved since you reviewed it. Refresh and review again.',
    })
    // A plain failure has a null code; the owner still recorded that nothing was done.
    expect(readReceipt({ state: 'failed', refusal: { code: null, message: 'git failed' } })).toEqual({ kind: 'failed', code: 'failed', message: 'git failed' })
    expect(readReceipt({ state: 'admitted' })).toEqual({ kind: 'admitted' })
    expect(readReceipt({ state: 'admitted', in_progress: true })).toEqual({ kind: 'admitted' })
    expect(readReceipt({ state: 'unknown' })).toEqual({ kind: 'unknown' })
    expect(readReceipt({ state: 'done' }).kind).toBe('unreadable')
    expect(readReceipt(null).kind).toBe('unreadable')
    expect(receiptReadFailure(httpError(404)).kind).toBe('unreadable')
  })
})
