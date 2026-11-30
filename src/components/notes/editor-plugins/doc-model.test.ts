// SOURCING: bun:test over real ProseMirror documents (test-doc.ts)
import { expect, test } from 'bun:test'
import {
  dropIndex,
  findAnchor,
  foldsOf,
  headingsOf,
  moveSection,
  slugify,
} from './doc-model'
import { docOf, h, li, p, stateOf, ul } from './test-doc'

const doc = docOf(
  h(1, 'Plan'),
  p('intro'),
  h(2, 'Risks'),
  p('one'),
  h(2, 'Next steps'),
  p('go ^step-1'),
  h(2, 'Risks'),
)

test('slugify is the GitHub heading slug', () => {
  expect(slugify('Next steps!')).toBe('next-steps')
})

test('headings keep a stable key, repeats numbered', () => {
  expect(headingsOf(doc).map((x) => x.key)).toEqual([
    'h1:plan',
    'h2:risks',
    'h2:next-steps',
    'h2:risks-1',
  ])
})

test('findAnchor finds a heading by text or slug and a block by its id', () => {
  const at = (fragment: string) => findAnchor(doc, fragment)
  expect(doc.nodeAt(at('Next%20steps')!)?.textContent).toBe('Next steps')
  expect(doc.nodeAt(at('next-steps')!)?.textContent).toBe('Next steps')
  expect(doc.nodeAt(at('^step-1')!)?.textContent).toBe('go ^step-1')
  expect(at('^nope')).toBeUndefined()
  expect(at('missing')).toBeUndefined()
})

test('moveSection moves a heading with its section in one transaction', () => {
  const state = stateOf(doc)
  const tr = moveSection(state, 1, 3)!
  const after = state.apply(tr)
  expect(headingsOf(after.doc).map((x) => x.text)).toEqual([
    'Plan',
    'Next steps',
    'Risks',
    'Risks',
  ])
  expect(after.doc.child(5).textContent).toBe('one')
  expect(moveSection(state, 0, 0)).toBeUndefined()
  // Into its own section is refused.
  expect(moveSection(state, 0, 1)).toBeUndefined()
})

test('dropIndex puts a downward drop after the row section', () => {
  const headings = headingsOf(doc)
  expect(dropIndex(headings, 3, 1)).toBe(1)
  expect(dropIndex(headings, 1, 2)).toBe(3)
  expect(dropIndex(headings, 1, 3)).toBe(headings.length)
})

test('foldsOf lists foldable headings and list items with their hidden ranges', () => {
  const nested = docOf(
    h(1, 'A'),
    p('x'),
    h(1, 'B'),
    ul(li('top', ul(li('child'))), li('leaf')),
  )
  const folds = foldsOf(nested, new Set(['li:top#0']))
  expect(folds.map((f) => [f.key, f.kind, f.folded])).toEqual([
    ['h1:a', 'heading', false],
    ['h1:b', 'heading', false],
    ['li:top#0', 'item', true],
  ])
  expect(folds[0]!.hidden).toEqual([
    [nested.child(0).nodeSize, nested.child(0).nodeSize + 3],
  ])
})
