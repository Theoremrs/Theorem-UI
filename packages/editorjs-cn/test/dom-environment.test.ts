import { expect, test } from 'bun:test'

// Editor.js asks the document for the state of each inline tool when its inline
// toolbar opens. Without this the answer is an unhandled TypeError that ends a
// run of passing tests with exit code 1.
test('the test DOM answers queryCommandState, and no format is active', () => {
  expect(document.queryCommandState('bold')).toBe(false)
})
