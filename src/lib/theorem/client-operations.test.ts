import type { ThreadMessage } from '@assistant-ui/react'
import { describe, expect, test } from 'bun:test'
import { pendingClientOperations } from './client-operations'

const ask = (data: object) => ({
  type: 'data',
  name: 'theorem-client_operation',
  data: { requestRef: 'q1', operation: 'x.do', args: { a: 1 }, ...data },
})
const turn = (
  parts: object[],
  { isRunning = true, role = 'assistant', runId = 'run-1' as unknown } = {},
) => ({
  isRunning,
  messages: [
    { role, content: parts, metadata: { custom: { theoremRunId: runId } } },
  ] as unknown as ThreadMessage[],
})

describe('the requests waiting in a live turn', () => {
  test('are the named operation, still pending', () => {
    expect(
      pendingClientOperations(
        turn([
          { type: 'text', text: 'x.do' },
          ask({}),
          ask({ requestRef: 'q2', state: 'done' }),
          ask({ requestRef: 'q3', operation: 'y.do' }),
          ask({ requestRef: 4 }),
          ask({ requestRef: 'q5', args: null, expectedRevision: 7 }),
        ]),
        'x.do',
      ),
    ).toEqual([
      {
        runId: 'run-1',
        requestRef: 'q1',
        operation: 'x.do',
        args: { a: 1 },
        expectedRevision: 0,
      },
      {
        runId: 'run-1',
        requestRef: 'q5',
        operation: 'x.do',
        args: {},
        expectedRevision: 7,
      },
    ])
  })

  test('are none once the turn has ended, or when it is not the assistant’s', () => {
    for (const other of [
      { isRunning: false },
      { role: 'user' },
      { runId: null },
    ])
      expect(pendingClientOperations(turn([ask({})], other), 'x.do')).toEqual(
        [],
      )
  })
})
