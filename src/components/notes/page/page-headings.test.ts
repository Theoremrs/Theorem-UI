import { expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import {
  PageSession,
  createBlock,
  createPage,
  outline,
} from '@theorem/automerge-editorjs'
import type { PageDocument } from '@theorem/automerge-editorjs'
import {
  findAnchor,
  headingAbove,
  headingFragment,
  headingsOf,
  matchingHeadings,
  resolvePageSlice,
} from './page-headings'

/** A page of blocks by id: a number is a heading's level. */
const pageOf = (
  ...blocks: [id: string, level: number | null, text: string][]
) =>
  A.change(createPage('seed'), (doc: PageDocument) => {
    for (const [id, level, text] of blocks)
      createBlock(
        doc,
        id,
        level === null
          ? { kind: 'paragraph', text }
          : { kind: 'heading', text, attrs: { level } },
        null,
        { at: 'last' },
      )
  })

const PAGE = pageOf(
  ['plan', 1, 'Plan'],
  ['intro', null, 'intro'],
  ['next', 2, 'Next steps: go!'],
  ['go', null, 'go'],
)

test('the headings, in order, with their levels', () => {
  expect(headingsOf(PAGE)).toEqual([
    { id: 'plan', level: 1, text: 'Plan' },
    { id: 'next', level: 2, text: 'Next steps: go!' },
  ])
  expect(outline(PAGE).ordered).toHaveLength(4)
})

test('the heading a block is under', () => {
  expect(headingAbove(PAGE, 'intro')?.id).toBe('plan')
  expect(headingAbove(PAGE, 'next')?.id).toBe('next')
  expect(headingAbove(PAGE, 'go')?.id).toBe('next')
  expect(headingAbove(PAGE, null)).toBeUndefined()
  expect(headingAbove(pageOf(['a', null, 'a']), 'a')).toBeUndefined()
})

test('an anchor finds its heading by its words or its slug, and a block by its id', () => {
  const next = headingsOf(PAGE)[1]!
  expect(findAnchor(PAGE, decodeURIComponent(headingFragment(next)))).toBe(
    'next',
  )
  expect(findAnchor(PAGE, '#next-steps-go')).toBe('next')
  expect(findAnchor(PAGE, '#^go')).toBe('go')
  expect(findAnchor(PAGE, '#^gone')).toBeUndefined()
  expect(findAnchor(PAGE, '#')).toBeUndefined()
})

test('resolvePageSlice reports duplicate headings as ambiguous unless bound to headingBlockId, and never retargets', () => {
  let dup = pageOf(
    ['h1', 2, 'Setup'],
    ['p1', null, 'First setup'],
    ['h2', 2, 'Setup'],
    ['p2', null, 'Second setup'],
  )
  expect(matchingHeadings(dup, 'Setup').map((h) => h.id)).toEqual(['h1', 'h2'])

  // Unbound heading text with duplicates refuses to guess.
  const unbound = resolvePageSlice(dup, { heading: 'Setup' })
  expect(unbound.status).toBe('ambiguous')
  if (unbound.status === 'ambiguous') {
    expect(unbound.matches.map((h) => h.id)).toEqual(['h1', 'h2'])
  }

  // Bound headingBlockId resolves to h1 even after h1 is renamed and h2 still says 'Setup'.
  const session = new PageSession(dup)
  session.deleteText('h1', 0, 5)
  session.insertText('h1', 0, 'Renamed Setup')
  dup = session.doc
  const bound = resolvePageSlice(dup, {
    heading: 'Setup',
    headingBlockId: 'h1',
  })
  expect(bound).toEqual({
    status: 'resolved',
    spec: { kind: 'section', headingBlockId: 'h1' },
    boundHeading: { id: 'h1', level: 2, text: 'Renamed Setup' },
  })

  // Trashing the bound h1 reports missing rather than silently retargeting h2 ('Setup').
  session.trashBlock('h1')
  dup = session.doc
  const trashed = resolvePageSlice(dup, {
    heading: 'Setup',
    headingBlockId: 'h1',
  })
  expect(trashed.status).toBe('missing')
})

test('a heading nested in a toggle is linked to by name like any other, and its section is its own', () => {
  const s = new PageSession(createPage('seed'))
  s.createBlock('t', { kind: 'toggle', text: 'More' }, null, { at: 'last' })
  s.createBlock('hN', { kind: 'heading', text: 'Nested', attrs: { level: 2 } }, 't', { at: 'last' })
  s.createBlock('pN', { kind: 'paragraph', text: 'inside' }, 't', { at: 'last' })
  const byName = resolvePageSlice(s.doc, { heading: 'Nested' })
  expect(byName).toMatchObject({ status: 'resolved', spec: { kind: 'section', headingBlockId: 'hN' } })
  expect(resolvePageSlice(s.doc, { headingBlockId: 'hN' }).status).toBe('resolved')
  expect(findAnchor(s.doc, 'Nested')).toBe('hN')
  // The page's top-level headings (its folds and outline) are still only those.
  expect(headingsOf(s.doc)).toEqual([])
})

test('a heading with no level is an H2 to every reader of it', () => {
  const s = new PageSession(createPage('seed'))
  s.createBlock('hA', { kind: 'heading', text: 'A' }, null, { at: 'last' })
  expect(headingsOf(s.doc)).toEqual([{ id: 'hA', level: 2, text: 'A' }])
})

test('a slide held by one of its blocks stays that slide when slides before it come and go', () => {
  const s = new PageSession(createPage('seed'))
  s.createBlock('h-one', { kind: 'heading', text: 'One', attrs: { level: 2 } }, null, { at: 'last' })
  s.createBlock('p-one', { kind: 'paragraph', text: 'first' }, null, { at: 'last' })
  s.createBlock('h-two', { kind: 'heading', text: 'Two', attrs: { level: 2 } }, null, { at: 'last' })
  s.createBlock('p-two', { kind: 'paragraph', text: 'second' }, null, { at: 'last' })
  const held = resolvePageSlice(s.doc, { slideBlock: 'h-two' })
  if (held.status !== 'resolved' || held.spec.kind !== 'blocks') throw new Error('not resolved')
  expect(held.spec.resolve(s.doc)).toEqual(['h-two', 'p-two'])
  // A slide is added before it: by position it would now be the third.
  s.createBlock('h-new', { kind: 'heading', text: 'New', attrs: { level: 2 } }, null, { at: 'first' })
  s.createBlock('p-new', { kind: 'paragraph', text: 'new' }, null, { at: 'after', block: 'h-new' })
  expect(held.spec.resolve(s.doc)).toEqual(['h-two', 'p-two'])
  expect(resolvePageSlice(s.doc, { slide: 1 }).status).toBe('resolved')
  // Gone: the slide is reported, not guessed at.
  s.trashBlock('h-two')
  s.trashBlock('p-two')
  expect(resolvePageSlice(s.doc, { slideBlock: 'h-two' })).toMatchObject({ status: 'missing' })
})
