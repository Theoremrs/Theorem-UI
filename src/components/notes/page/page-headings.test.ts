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
