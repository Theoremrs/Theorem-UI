import { expect, test } from 'bun:test'
import { noteUrl } from './references'

// References over an open page: page/page-editors.test.tsx.
test('a note URL carries the anchor, so the route can scroll to it', () => {
  expect(noteUrl('abc', 'Next%20steps')).toEndWith('/notes/abc#Next%20steps')
  expect(noteUrl('abc')).toEndWith('/notes/abc')
})
