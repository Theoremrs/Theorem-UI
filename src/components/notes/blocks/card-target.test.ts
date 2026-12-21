import { expect, test } from 'bun:test'
import { cardRef, cardTarget } from './card-target'

test('a section held by its heading block alone is not read as a block, and is written back as it was read', () => {
  const ref = cardRef({ documentId: 'b', slice: { headingBlockId: 'h1' } })
  expect(ref).toBe('b##h1')
  expect(cardTarget(ref)).toEqual({ documentId: 'b', slice: { headingBlockId: 'h1' } })
  expect(cardRef({ documentId: 'b', slice: { heading: '', headingBlockId: 'h1' } })).toBe('b##h1')
})

test('a block, a named section and a named section held by its block each keep their own form', () => {
  expect(cardTarget('b#^k3')).toEqual({ documentId: 'b', slice: { block: 'k3' } })
  expect(cardTarget('b#Setup')).toEqual({ documentId: 'b', slice: { heading: 'Setup' } })
  expect(cardTarget('b#Setup^h1')).toEqual({ documentId: 'b', slice: { heading: 'Setup', headingBlockId: 'h1' } })
  expect(cardTarget(cardRef({ documentId: 'b', slice: { heading: 'A # B', headingBlockId: 'h1' } }))).toEqual({
    documentId: 'b',
    slice: { heading: 'A # B', headingBlockId: 'h1' },
  })
})
