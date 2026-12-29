// SOURCING: bun:test over what a reply's host calls say (theorem-parts.tsx); the rows they stand in are activity-timeline.test.tsx's.
import { expect, test } from 'bun:test'
import { callWords, hostCallState } from './theorem-parts'

test('a call is done only when the host resolved it', () => {
  expect(hostCallState('resolved', true)).toBe('done')
  expect(hostCallState('failed', false)).toBe('failed')
  expect(hostCallState('pending', true)).toBe('running')
  expect(hostCallState('awaiting_approval', true)).toBe('awaiting')
  // A run that stopped left these unfinished: neither is done.
  expect(hostCallState('pending', false)).toBe('interrupted')
  expect(hostCallState('awaiting_approval', false)).toBe('interrupted')
  expect(hostCallState(undefined, false)).toBe('interrupted')
})

test('a known function is worded by its state', () => {
  expect(callWords('search_memory', 'running')).toBe('Searching memory…')
  expect(callWords('search_memory', 'done')).toBe('Searched memory')
  expect(callWords('search_history', 'failed')).toBe(
    'Could not search conversation history',
  )
  expect(callWords('read_document', 'interrupted')).toBe(
    'Reading a document · did not finish',
  )
  expect(callWords('read_file', 'awaiting')).toBe(
    'Reading a file · waiting for your approval',
  )
})

test('a function outside the table keeps its own name, with its state beside it', () => {
  expect(callWords('linear_create_issue', 'done')).toBe('Linear create issue')
  expect(callWords('linear_create_issue', 'running')).toBe(
    'Linear create issue…',
  )
  expect(callWords('kit_gesture', 'failed')).toBe('Kit gesture · failed')
})
