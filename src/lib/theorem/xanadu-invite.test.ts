// SOURCING: bun:test over lib/theorem/xanadu's invite words and budget wording, and lib/theorem/client's mutate (the idempotency key a caller keeps).
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { TheoremError } from '@theoremharness/sdk'
import { installFakeTheorem } from '@/stories/fake-theorem'
import {
  describeInviteRefusal,
  formatBudgetMicros,
  inviteParticipant,
} from './xanadu'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

let restore: (() => void) | undefined
afterEach(() => restore?.())

const refused = (statusCode: number, body: unknown) =>
  new TheoremError({
    message: `Theorem answered ${statusCode}`,
    statusCode,
    body,
  })

test('each named refusal reads as a sentence, never as its code', () => {
  for (const code of [
    'xanadu_runtime_session_not_found',
    'xanadu_runtime_session_closed',
    'xanadu_runtime_kind_invalid',
    'xanadu_provider_denied',
    'xanadu_invite_denied',
  ]) {
    const text = describeInviteRefusal(refused(409, { code, title: 'raw' }))
    expect(text).toMatch(/\.$/)
    expect(text).not.toContain(code)
    expect(text).not.toBe('raw')
  }
})

test('a refusal the invite route does not name keeps the server’s own words', () => {
  expect(
    describeInviteRefusal(
      refused(422, {
        code: 'something_else',
        title: 'Budget exceeds the grant',
      }),
    ),
  ).toContain('Budget exceeds the grant')
})

test('budget: zero is no spend allowed, otherwise dollars from millionths', () => {
  expect(formatBudgetMicros(0, 0)).toBe('No spend allowed')
  expect(formatBudgetMicros(500_000, 2_500_000)).toBe('$0.50 of $2.50 spent')
  expect(formatBudgetMicros(1_234, 2_000_000)).toBe('$0.0012 of $2.00 spent')
})

test('the key a caller keeps is the key the invite carries, and a bare call mints its own', async () => {
  const keys: Array<string | null> = []
  restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({
      csrfToken: 'csrf',
      tenantId: 't',
      principalId: 'p',
    }),
    'POST /api/xanadu/v1/threads/:threadId/participants/invite': (
      _p,
      request,
    ) => {
      keys.push(request.headers.get('idempotency-key'))
      return Response.json({ record: {} }, { status: 201 })
    },
  })
  const input = {
    participantId: 'p-1',
    displayName: 'P',
    kind: 'peer_agent' as const,
    modelFamily: 'm',
    modelId: 'm',
    provider: 'x',
    audience: { kind: 'whole_activity' as const },
    requestedCapabilities: ['read_context'],
    budgetLimitMicros: 0,
  }
  await inviteParticipant('thread_a', input, {
    idempotencyKey: 'key-from-dialog',
  })
  await inviteParticipant('thread_a', input, {
    idempotencyKey: 'key-from-dialog',
  })
  await inviteParticipant('thread_a', input)
  expect(keys[0]).toBe('key-from-dialog')
  expect(keys[1]).toBe('key-from-dialog')
  expect(keys[2]).toBeTruthy()
  expect(keys[2]).not.toBe('key-from-dialog')
})
