import { expect, test } from 'bun:test'
import { editsInCard } from './card-edit'
import { EDIT_ZOOM } from './zoom'

test('a double-click edits any editable note in its card once it is big enough to type in', () => {
  expect(editsInCard({ editable: true }, EDIT_ZOOM)).toBe(true)
  expect(editsInCard({ editable: true }, EDIT_ZOOM / 2)).toBe(false)
  expect(editsInCard({ editable: false }, 1)).toBe(false)
  expect(editsInCard(undefined, 1)).toBe(false)
})
