import { expect, test } from 'bun:test'
import type { ThreadMessage } from '@assistant-ui/react'
import { transcriptOf } from './transcript'

test('a reply view is shown in the workbench as the program it runs', () => {
  const message = {
    id: 'm1',
    role: 'assistant',
    status: { type: 'complete' },
    metadata: { custom: {} },
    content: [
      {
        type: 'data',
        name: 'theorem-client_operation',
        data: {
          operation: 'ui.present',
          args: { _type: 'View', cells: ['Plot.dot(data).plot()'] },
        },
      },
    ],
  } as unknown as ThreadMessage
  const [row] = transcriptOf([message], false).messages
  expect(row?.parts).toEqual([
    {
      type: 'program',
      source: 'Plot.dot(data).plot()',
      language: 'javascript',
      streaming: false,
    },
  ])
})

test('an outside user_input carries its origin through the workbench transcript', () => {
  const origin = {
    from: 'hubot',
    place:
      'a GitHub comment on octo/app#1 (https://github.com/octo/app/issues/1)',
  }
  const message = {
    id: 'm2',
    role: 'assistant',
    status: { type: 'complete' },
    metadata: { custom: {} },
    content: [
      {
        type: 'data',
        name: 'theorem-user_input',
        data: {
          inputId: 'in-outside',
          text: 'Check this',
          status: 'delivered',
          origin,
        },
      },
      {
        type: 'data',
        name: 'theorem-user_input',
        data: {
          inputId: 'in-own',
          text: 'My follow-up',
          status: 'delivered',
        },
      },
    ],
  } as unknown as ThreadMessage
  const [row] = transcriptOf([message], false).messages
  expect(row?.parts).toEqual([
    {
      type: 'input',
      inputId: 'in-outside',
      text: 'Check this',
      status: 'delivered',
      reason: undefined,
      origin,
    },
    {
      type: 'input',
      inputId: 'in-own',
      text: 'My follow-up',
      status: 'delivered',
      reason: undefined,
    },
  ])
})

test('transcriptOf reports the first waiting approval when a toolCallId repeats across calls', () => {
  const waitingCall = (
    approvalId: string,
    command: string,
    summary: string,
  ) => ({
    type: 'tool-call',
    toolCallId: 'dup-1',
    toolName: 'shell',
    args: { command },
    argsText: JSON.stringify({ command }),
    artifact: {
      theoremApproval: {
        approvalId,
        toolCallId: 'dup-1',
        toolName: 'shell',
        summary,
        risk: 'high',
        status: 'pending',
        options: [
          { optionId: 'allow', label: 'Allow', kind: 'allow_once' },
          { optionId: 'deny', label: 'Deny', kind: 'reject_once' },
        ],
      },
    },
  })
  const msg = (id: string, content: unknown[], status = 'running') =>
    ({
      id,
      role: 'assistant',
      status: { type: status },
      metadata: { custom: { theoremRunId: 'run-1' } },
      content,
    }) as unknown as ThreadMessage

  // Older waiting call + newer finished call with the same toolCallId.
  const withFinished = transcriptOf(
    [
      msg('m1', [
        waitingCall('ap-old', 'rm -rf /tmp/danger', 'Delete temp'),
        {
          type: 'tool-call',
          toolCallId: 'dup-1',
          toolName: 'shell',
          args: { command: 'echo harmless' },
          argsText: JSON.stringify({ command: 'echo harmless' }),
          result: 'ok',
        },
      ]),
    ],
    true,
  )
  expect(withFinished.approval?.approvalId).toBe('ap-old')
  expect(withFinished.approval?.toolCallId).toBe('dup-1')
  expect(withFinished.approval?.summary).toBe('Delete temp')
  expect(withFinished.messages[0]?.parts).toMatchObject([
    { type: 'tool', id: 'dup-1', status: 'approval', approvalId: 'ap-old' },
    { type: 'tool', id: 'dup-1', status: 'complete' },
  ])

  // Older waiting call + newer running call with the same toolCallId.
  const withRunning = transcriptOf(
    [
      msg('m1', [
        waitingCall('ap-old', 'rm -rf /tmp/danger', 'Delete temp'),
        {
          type: 'tool-call',
          toolCallId: 'dup-1',
          toolName: 'shell',
          args: { command: 'echo harmless-running' },
          argsText: JSON.stringify({ command: 'echo harmless-running' }),
        },
      ]),
    ],
    true,
  )
  expect(withRunning.approval?.approvalId).toBe('ap-old')
  expect(withRunning.messages[0]?.parts).toMatchObject([
    { type: 'tool', id: 'dup-1', status: 'approval', approvalId: 'ap-old' },
    { type: 'tool', id: 'dup-1', status: 'running' },
  ])

  // Two waiting calls with the same toolCallId and different approvalIds -> first wins.
  const twoWaiting = transcriptOf(
    [
      msg('m1', [
        waitingCall('ap-1', 'rm -rf /tmp/first', 'First request'),
        waitingCall('ap-2', 'echo second', 'Second request'),
      ]),
    ],
    true,
  )
  expect(twoWaiting.approval?.approvalId).toBe('ap-1')
  expect(twoWaiting.approval?.summary).toBe('First request')
  expect(twoWaiting.messages[0]?.parts).toMatchObject([
    { type: 'tool', id: 'dup-1', status: 'approval', approvalId: 'ap-1' },
    { type: 'tool', id: 'dup-1', status: 'approval', approvalId: 'ap-2' },
  ])
})
