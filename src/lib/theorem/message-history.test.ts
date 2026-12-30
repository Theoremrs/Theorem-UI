import { expect, test } from 'bun:test'
import { CONTEXT_REFERENCES_METADATA, toHistoryMessages, hasTheoremError } from './message-history'
import type { Theorem } from './client'

function assistant(id: string, parts: Theorem.StoredPart[]): Theorem.Message {
  return {
    schema: 'theorem.chat.message.v1', messageId: id, tenantId: 'tenant',
    threadId: 'thread', originBranchId: 'branch', role: 'assistant',
    runId: `run-${id}`, parts, createdAtMs: 1,
  }
}
const failure = {
  partId: 'error-1', type: 'error', payload: {
    code: 'agent_iteration_limit', message: 'The agent reached its step limit.',
    correlationId: 'chatreq-regression', recoverable: true,
  },
}

test('reload restores an earlier failed turn even after a subsequent successful turn', () => {
  const messages = toHistoryMessages([
    assistant('failed', [failure]),
    assistant('completed', [{ partId: 'text-2', type: 'text', payload: { text: 'Done.' } }]),
  ])
  expect(messages[0]?.status).toEqual({
    type: 'incomplete', reason: 'error',
    error: 'The agent reached its step limit. Reference: chatreq-regression',
  })
  expect(messages[1]?.status).toEqual({ type: 'complete', reason: 'unknown' })
  expect(hasTheoremError(messages[0]!.content)).toBe(true)
  expect(hasTheoremError(messages[1]!.content)).toBe(false)
})

test('tool failures alone do not mark a recovered response as failed', () => {
  const [message] = toHistoryMessages([assistant('recovered', [
    { partId: 'tool', type: 'tool_result', payload: { toolCallId: 'call', status: 'failed', safeOutput: { error: 'unavailable' } } },
    { partId: 'text', type: 'text', payload: { text: 'Here is an alternative.' } },
  ])])
  expect(message?.status?.type).toBe('complete')
  expect(hasTheoremError(message!.content)).toBe(false)
})

test('plain runtime errors retain their standard error renderer', () => {
  expect(hasTheoremError([{ type: 'text', text: 'partial response' }])).toBe(false)
  expect(hasTheoremError('partial response')).toBe(false)
})

test('a stored user message brings back the references it was sent with, on its metadata', () => {
  const reference = { label: 'App', location: { resource: { kind: 'graph-object', objectId: 'doc', objectType: 'theorem.app' } }, excerpt: '{}' }
  const asked = {
    schema: 'theorem.chat.message.v1', messageId: 'asked', tenantId: 'tenant', threadId: 'thread',
    originBranchId: 'branch', role: 'user', parts: [{ partId: 'p', type: 'text', payload: { text: 'Why?' } }],
    createdAtMs: 1, contextReferences: [reference],
  } as unknown as Theorem.Message
  const plain = { ...asked, messageId: 'plain', contextReferences: undefined } as unknown as Theorem.Message
  const [withReferences, without] = toHistoryMessages([asked, plain])
  expect(withReferences?.metadata?.custom?.[CONTEXT_REFERENCES_METADATA]).toEqual([reference])
  expect(without?.metadata?.custom?.[CONTEXT_REFERENCES_METADATA]).toBeUndefined()
})

test('reload keeps every non-person origin shape while leaving absent or null unlabelled', () => {
  const sent = (id: string, payload: Theorem.StoredPart['payload']): Theorem.Message => ({
    ...assistant(id, [{ partId: `text-${id}`, type: 'text', payload }]),
    role: 'user',
  })
  const [fromApp, unnamedApp, fromWorkflow, fromPlace, malformed, nullOrigin, typed] =
    toHistoryMessages([
      sent('app', {
        text: 'Plan the second day.',
        origin: {
          kind: 'app',
          name: 'Trip planner',
          from: 'the App "Trip planner"',
          place: 'app',
          agentCarried: 'outside_text',
        },
      }),
      sent('unnamed-app', {
        text: 'Nameless app message.',
        origin: { kind: 'app', name: '\u2800' },
      }),
      sent('workflow', {
        text: 'Automated check-in.',
        origin: { from: 'Nightly workflow', place: 'workflow', agentCarried: 'outside_text' },
      }),
      sent('place', {
        text: 'External note.',
        origin: { from: 'Connector', place: 'webhook' },
      }),
      sent('malformed', {
        text: 'Unexpected origin value.',
        origin: { unexpected: true },
      }),
      sent('null-origin', {
        text: 'Explicit null.',
        origin: null,
      }),
      sent('typed', { text: 'Thanks.' }),
    ])
  expect(fromApp?.metadata?.custom?.theoremOrigin).toEqual({
    kind: 'app',
    name: 'Trip planner',
  })
  expect(unnamedApp?.metadata?.custom?.theoremOrigin).toEqual({ kind: 'app' })
  expect(fromWorkflow?.metadata?.custom?.theoremOrigin).toEqual({
    kind: 'other',
    from: 'Nightly workflow',
  })
  expect(fromPlace?.metadata?.custom?.theoremOrigin).toEqual({
    kind: 'other',
    from: 'Connector',
  })
  expect(malformed?.metadata?.custom?.theoremOrigin).toEqual({ kind: 'other' })
  expect(nullOrigin?.metadata?.custom?.theoremOrigin).toBeUndefined()
  expect(typed?.metadata?.custom?.theoremOrigin).toBeUndefined()

  // Message-level ORIGIN_METADATA is omitted ONLY when every part is a
  // rendered user_input part carrying its own origin. Multi-part messages or
  // empty/non-string user_input parts keep ORIGIN_METADATA so nothing renders
  // unlabelled or editable.
  const [
    withUserInputOnly,
    withTextAndUserInput,
    withEmptyUserInput,
    withNonStringUserInput,
    withOnlyEmptyUserInput,
  ] = toHistoryMessages([
    {
      ...assistant('user-input-only', [
        {
          partId: 'ui-1',
          type: 'user_input',
          payload: {
            text: 'External comment',
            status: 'delivered',
            origin: { from: 'hubot', place: 'a GitHub comment on octo/app#1' },
          },
        },
      ]),
      role: 'user',
    },
    {
      ...assistant('user-text-and-input', [
        {
          partId: 't-1',
          type: 'text',
          payload: { text: 'Body', origin: { kind: 'app', name: 'Board' } },
        },
        {
          partId: 'ui-2',
          type: 'user_input',
          payload: {
            text: 'External comment',
            status: 'delivered',
            origin: { from: 'hubot', place: 'a GitHub comment on octo/app#1' },
          },
        },
      ]),
      role: 'user',
    },
    {
      ...assistant('user-text-and-empty-input', [
        {
          partId: 't-2',
          type: 'text',
          payload: { text: 'Body', origin: { kind: 'app', name: 'Board' } },
        },
        {
          partId: 'ui-3',
          type: 'user_input',
          payload: {
            text: '',
            status: 'delivered',
            origin: { from: 'hubot' },
          },
        },
      ]),
      role: 'user',
    },
    {
      ...assistant('user-text-and-bad-input', [
        {
          partId: 't-3',
          type: 'text',
          payload: { text: 'Visible text' },
        },
        {
          partId: 'ui-4',
          type: 'user_input',
          payload: {
            text: 42,
            status: 'delivered',
            origin: { from: 'hubot' },
          },
        },
      ]),
      role: 'user',
    },
    {
      ...assistant('user-only-empty-input', [
        {
          partId: 'ui-5',
          type: 'user_input',
          payload: {
            text: '',
            status: 'delivered',
            origin: { kind: 'app', name: 'Board' },
          },
        },
      ]),
      role: 'user',
    },
  ])
  expect(withUserInputOnly?.metadata?.custom?.theoremOrigin).toBeUndefined()
  expect(withTextAndUserInput?.metadata?.custom?.theoremOrigin).toEqual({
    kind: 'app',
    name: 'Board',
  })
  expect(withEmptyUserInput?.metadata?.custom?.theoremOrigin).toEqual({
    kind: 'app',
    name: 'Board',
  })
  expect(withNonStringUserInput?.metadata?.custom?.theoremOrigin).toEqual({
    kind: 'other',
    from: 'hubot',
  })
  expect(withOnlyEmptyUserInput?.metadata?.custom?.theoremOrigin).toEqual({
    kind: 'app',
    name: 'Board',
  })
})
