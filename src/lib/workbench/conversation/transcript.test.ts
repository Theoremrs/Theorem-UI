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
