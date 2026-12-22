import { expect, test } from 'bun:test'
import { cardRef, cardTarget, cardTitle } from './card-target'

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

test('a whole note, an empty subpath and a subpath of nothing are the whole note', () => {
  for (const ref of ['a', 'a#', 'a##', 'a## ', 'a#^', 'a#^ ', 'a#%5E', 'a#Setup^', 'a#Setup^ ']) {
    const target = cardTarget(ref)
    expect(target.documentId).toBe('a')
    if (!ref.startsWith('a#Setup')) expect(target.slice).toBeUndefined()
  }
  // The heading is kept when what follows the caret names no block.
  expect(cardTarget('a#Setup^')).toEqual({ documentId: 'a', slice: { heading: 'Setup^' } })
  expect(cardTarget('a#Setup^ ')).toEqual({ documentId: 'a', slice: { heading: 'Setup^ ' } })
})

test('a block is named with its caret raw or encoded, trimmed, and an address that cannot be decoded is read as written', () => {
  expect(cardTarget('a#^k3')).toEqual({ documentId: 'a', slice: { block: 'k3' } })
  expect(cardTarget('a#%5Ek3')).toEqual({ documentId: 'a', slice: { block: 'k3' } })
  expect(cardTarget('a#^%20k3%20')).toEqual({ documentId: 'a', slice: { block: 'k3' } })
  expect(cardTarget('a#%E0%A4%A')).toEqual({ documentId: 'a', slice: { heading: '%E0%A4%A' } })
  expect(cardTarget('a#Setup%20steps')).toEqual({ documentId: 'a', slice: { heading: 'Setup steps' } })
  expect(cardTarget('a##%20h1%20')).toEqual({ documentId: 'a', slice: { headingBlockId: 'h1' } })
})

test('a card is named by its whole note, a block, a section or a section held by its block, and read back the same', () => {
  const targets = [
    { documentId: 'a' },
    { documentId: 'a', slice: { block: 'k 3' } },
    { documentId: 'a', slice: { heading: 'Set up & go' } },
    { documentId: 'a', slice: { heading: 'Set up', headingBlockId: 'h 1' } },
    { documentId: 'a', slice: { headingBlockId: 'h 1' } },
  ]
  for (const target of targets) expect(cardTarget(cardRef(target))).toEqual(target)
  expect(cardRef({ documentId: 'a', slice: { block: 'k3', heading: 'ignored', headingBlockId: 'h1' } })).toBe('a#^k3')
  expect(cardRef({ documentId: 'a', slice: {} })).toBe('a')
})

test('a card says which part of a note it shows', () => {
  expect(cardTitle('Note', undefined)).toBe('Note')
  expect(cardTitle(undefined, { heading: 'H' })).toBeUndefined()
  expect(cardTitle('', { heading: 'H' })).toBe('')
  expect(cardTitle('Note', { heading: 'H' })).toBe('Note › H')
  expect(cardTitle('Note', { headingBlockId: 'h1' })).toBe('Note › #h1')
  expect(cardTitle('Note', { heading: 'H', headingBlockId: 'h1' })).toBe('Note › H')
  expect(cardTitle('Note', { block: 'k3' })).toBe('Note › ^k3')
})

test('a subpath with no note before it still reads as a subpath', () => {
  expect(cardTarget('#Setup')).toEqual({ documentId: '', slice: { heading: 'Setup' } })
  expect(cardTarget('#^k3')).toEqual({ documentId: '', slice: { block: 'k3' } })
})
