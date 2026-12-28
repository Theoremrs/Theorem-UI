import { expect, test } from 'bun:test'
import { CONTEXT_REFERENCES_METADATA, toHistoryMessages, hasTheoremError } from './message-history'
import type { Theorem } from './client'
import { progressParts, progressState } from '@/components/artifacts/tool-progress'
import type { ContentPart } from '@/components/artifacts/tool-progress'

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

test("a reloaded call keeps the model's id for it", () => {
  const [message] = toHistoryMessages([assistant('called', [
    { partId: 'call', type: 'tool_call', payload: { toolCallId: 'engine-1', providerCallId: 'model-1', toolName: 'write_app', safeArguments: {} } },
  ])])
  expect(message?.content).toEqual([
    expect.objectContaining({ type: 'tool-call', toolCallId: 'engine-1', providerCallId: 'model-1' }),
  ])
})

const slot = (callIndex: number, partId = 'p' + callIndex, callId?: string) => ({
  type: 'tool_progress', partId, callIndex, callId, toolName: 'patch_app', streaming: false,
})
const start = (id: string, toolName = 'patch_app') => ({
  type: 'tool_call', partId: id, toolName, toolCallId: id, providerCallId: id,
})
function replay(parts: Array<{type: string; partId: string}>) {
  const [message] = toHistoryMessages([assistant('retry', parts.map(payload => ({
    type: payload.type, partId: payload.partId, payload,
  })))])
  const content = message!.content as ReadonlyArray<ContentPart>
  return {
    slots: content.filter(part => part.type === 'tool-call').map(part => part.progressPartId),
    states: progressParts(content).map(({progress,index})=>progressState(content,progress,index,false)),
  }
}

test('a search before a retry counts toward slot one before a new slot two', () => {
  const parts = [
    slot(1), start('search1','search'), start('lake'),
    slot(2), start('search2','search'), start('retry'), start('map'),
  ]
  expect(replay(parts).slots).toEqual([undefined,'p1',undefined,'p1','p2'])
})

test('a missing leading call cannot hand slot one to the only visible call', () => {
  const parts = [slot(1), start('unknown'), {
    type:'tool_result',partId:'end',toolCallId:'unknown',toolName:'patch_app',status:'failed',safeOutput:{saved:false},
  }]
  expect(replay(parts).states).toEqual(['unsaved'])
})

test('named calls count without taking the next unnamed slot', () => {
  const parts=[slot(0,'named','lake'),slot(1),start('lake'),start('map')]
  expect(replay(parts).slots).toEqual([null,'p1'])
})

test('a new segment cannot borrow a previous slot across prose', () => {
  const parts=[slot(0),start('old'),{type:'text',partId:'prose',text:'Next'},slot(1,'new'),start('unknown'),start('map')]
  expect(replay(parts).slots).toEqual(['p0',null,'new'])
})

test('a conflicting tool at the indexed position blocks later order fallback', () => {
  const parts = [slot(0), start('first', 'search'), start('unknown'), {
    type: 'tool_result', partId: 'end', toolCallId: 'unknown', toolName: 'patch_app',
    status: 'failed', safeOutput: { saved: false },
  }]
  expect(replay(parts).states).toEqual(['unsaved'])
})
