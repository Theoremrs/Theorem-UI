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
  blockBeforeSlice,
  findAnchor,
  headingAbove,
  headingFragment,
  headingsOf,
  matchingHeadings,
  moveSection,
  pageSlides,
  recheckSlice,
  resolvePageSlice,
  sectionOf,
  slugify,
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

/** The page's top-level block ids, in the order it shows them. */
const orderOf = (page: PageDocument) => outline(page).ordered.filter(([, depth]) => depth === 0).map(([id]) => id)

// A page of three sections, the first holding a smaller one.
const SECTIONS = pageOf(
  ['top', null, 'before any heading'],
  ['a', 1, 'A'],
  ['a1', null, 'a one'],
  ['a-sub', 2, 'A sub'],
  ['a-sub1', null, 'a sub one'],
  ['b', 1, 'B'],
  ['b1', null, 'b one'],
  ['c', 2, 'C'],
  ['c1', null, 'c one'],
)

test('a section runs from its heading to the next heading of its level or higher', () => {
  const heading = (id: string) => headingsOf(SECTIONS).find((h) => h.id === id)!
  expect(sectionOf(SECTIONS, heading('a'))).toEqual(['a', 'a1', 'a-sub', 'a-sub1'])
  expect(sectionOf(SECTIONS, heading('a-sub'))).toEqual(['a-sub', 'a-sub1'])
  expect(sectionOf(SECTIONS, heading('b'))).toEqual(['b', 'b1', 'c', 'c1'])
  expect(sectionOf(SECTIONS, heading('c'))).toEqual(['c', 'c1'])
  expect(sectionOf(SECTIONS, { id: 'nowhere', level: 1, text: 'x' })).toEqual([])
})

test('slugs are GitHub\'s: lower case, no punctuation, a dash for each space', () => {
  expect(slugify('Next steps: go!')).toBe('next-steps-go')
  expect(slugify('  Ünï  cödé 2  ')).toBe('ünï--cödé-2')
  expect(slugify('A-B c')).toBe('a-b-c')
})

test('the block before a slice is the block above its first block, and none at the top or for no slice', () => {
  expect(blockBeforeSlice(SECTIONS, 'a')).toBe('top')
  expect(blockBeforeSlice(SECTIONS, 'a-sub')).toBe('a1')
  expect(blockBeforeSlice(SECTIONS, 'top')).toBeNull()
  expect(blockBeforeSlice(SECTIONS, 'missing')).toBeNull()
  expect(blockBeforeSlice(SECTIONS, undefined)).toBeNull()
})

test('a section moves with everything in it, above a heading or below the whole section of one', () => {
  const up = new PageSession(A.clone(SECTIONS))
  expect(moveSection(up, 'b', 'a')).toBe(true)
  expect(orderOf(up.doc)).toEqual(['top', 'b', 'b1', 'c', 'c1', 'a', 'a1', 'a-sub', 'a-sub1'])

  const down = new PageSession(A.clone(SECTIONS))
  expect(moveSection(down, 'a', 'b')).toBe(true)
  expect(orderOf(down.doc)).toEqual(['top', 'b', 'b1', 'c', 'c1', 'a', 'a1', 'a-sub', 'a-sub1'])

  // A small section moves past its sibling and stays in one piece.
  const sub = new PageSession(A.clone(SECTIONS))
  expect(moveSection(sub, 'a-sub', 'c')).toBe(true)
  expect(orderOf(sub.doc)).toEqual(['top', 'a', 'a1', 'b', 'b1', 'c', 'c1', 'a-sub', 'a-sub1'])
})

test('a section is not moved onto itself, into itself, or from or to a block that is no heading', () => {
  const session = new PageSession(A.clone(SECTIONS))
  const before = orderOf(session.doc)
  expect(moveSection(session, 'a', 'a')).toBe(false)
  expect(moveSection(session, 'a', 'a-sub')).toBe(false)
  expect(moveSection(session, 'a1', 'b')).toBe(false)
  expect(moveSection(session, 'a', 'b1')).toBe(false)
  expect(moveSection(session, 'ghost', 'b')).toBe(false)
  expect(orderOf(session.doc)).toEqual(before)
})

test('presentation slides begin at each H2 and are cut at each divider; a blank slide is not one', () => {
  const s = new PageSession(createPage('seed'))
  const add = (id: string, spec: Parameters<PageSession['createBlock']>[1]) => s.createBlock(id, spec, null, { at: 'last' })
  add('intro', { kind: 'paragraph', text: 'cover' })
  add('h-a', { kind: 'heading', text: '  One  ', attrs: { level: 2 } })
  add('p-a', { kind: 'paragraph', text: 'first' })
  add('rule', { kind: 'divider', text: '' })
  add('blank', { kind: 'paragraph', text: '   ' })
  add('rule2', { kind: 'divider', text: '' })
  add('h-b', { kind: 'heading', text: 'Two', attrs: { level: 2 } })
  add('h3', { kind: 'heading', text: 'Smaller', attrs: { level: 3 } })
  add('h-c', { kind: 'heading', text: '   ', attrs: { level: 2 } })
  add('p-c', { kind: 'paragraph', text: 'last' })
  expect(pageSlides(s.doc)).toEqual([
    { heading: undefined, blockIds: ['intro'] },
    { heading: 'One', blockIds: ['h-a', 'p-a'] },
    { heading: 'Two', blockIds: ['h-b', 'h3'] },
    { heading: undefined, blockIds: ['h-c', 'p-c'] },
  ])
})

test('a page with nothing to show still has its first block as its one slide', () => {
  const blank = pageOf(['only', null, '  '])
  expect(pageSlides(blank)).toEqual([{ blockIds: ['only'] }])
  expect(pageSlides(createPage('seed'))).toEqual([])
})

test('a slice is found by block, heading, slide or all of the page, and says why it is not found', () => {
  const block = resolvePageSlice(SECTIONS, { block: '^b1' })
  expect(block).toEqual({ status: 'resolved', spec: { kind: 'block', blockId: 'b1' } })
  expect(resolvePageSlice(SECTIONS, { block: 'b1' })).toEqual(block)
  expect(resolvePageSlice(SECTIONS, { block: 'ghost' })).toEqual({
    status: 'missing',
    reason: 'Block ^ghost is no longer in this note.',
  })
  const named = resolvePageSlice(SECTIONS, { heading: 'b' })
  expect(named).toMatchObject({ status: 'resolved', spec: { kind: 'section', headingBlockId: 'b' }, boundHeading: { id: 'b' } })
  const none = resolvePageSlice(SECTIONS, { heading: 'Nothing here' })
  expect(none).toMatchObject({ status: 'missing', reason: 'No heading "Nothing here" in this note.' })
  expect(none.status === 'missing' && none.choices?.map((h) => h.id)).toEqual(['a', 'a-sub', 'b', 'c'])
  const byBlock = resolvePageSlice(SECTIONS, { heading: 'old name', headingBlockId: 'gone' })
  expect(byBlock).toMatchObject({ status: 'missing', reason: 'Section "old name" is no longer in this note.' })
  expect(resolvePageSlice(SECTIONS, { headingBlockId: 'gone' })).toMatchObject({
    status: 'missing',
    reason: 'Section "gone" is no longer in this note.',
  })
  const everything = resolvePageSlice(SECTIONS, {})
  if (everything.status !== 'resolved' || everything.spec.kind !== 'blocks') throw new Error('not blocks')
  expect(everything.spec.resolve(SECTIONS)).toEqual(orderOf(SECTIONS))
})

test('a slide by position is the nth slide as the page is now, and none past the last', () => {
  const s = new PageSession(createPage('seed'))
  s.createBlock('h1', { kind: 'heading', text: 'One', attrs: { level: 2 } }, null, { at: 'last' })
  s.createBlock('h2', { kind: 'heading', text: 'Two', attrs: { level: 2 } }, null, { at: 'last' })
  const second = resolvePageSlice(s.doc, { slide: 1 })
  if (second.status !== 'resolved' || second.spec.kind !== 'blocks') throw new Error('not blocks')
  expect(second.spec.resolve(s.doc)).toEqual(['h2'])
  const past = resolvePageSlice(s.doc, { slide: 5 })
  if (past.status !== 'resolved' || past.spec.kind !== 'blocks') throw new Error('not blocks')
  expect(past.spec.resolve(s.doc)).toEqual([])
})

test('a mounted slice still holds while its blocks are there, and a locked section holds only by its name', () => {
  const mountedSection = { kind: 'section', headingBlockId: 'b' } as const
  // A block slice is held by its block.
  expect(recheckSlice(SECTIONS, { kind: 'block', blockId: 'b1' }, {})).toMatchObject({ status: 'resolved' })
  expect(recheckSlice(SECTIONS, { kind: 'block', blockId: 'ghost' }, {})).toMatchObject({ status: 'missing' })
  // A view that is not a section or a block is held as it was mounted.
  const whole = { kind: 'blocks', resolve: () => [] } as const
  expect(recheckSlice(SECTIONS, whole, {})).toEqual({ status: 'resolved', spec: whole })
  // A section held by its root block survives a rename of that heading.
  const renamed = new PageSession(A.clone(SECTIONS))
  renamed.deleteText('b', 0, 1)
  renamed.insertText('b', 0, 'B renamed')
  expect(recheckSlice(renamed.doc, mountedSection, { heading: 'B' })).toMatchObject({ status: 'resolved' })
  // A locked one does not: the reference names a heading, and the name is gone.
  const lost = recheckSlice(renamed.doc, mountedSection, { heading: 'B', lockSectionRootHeading: true })
  expect(lost).toMatchObject({
    status: 'missing',
    reason: 'Heading "B" was renamed to "B renamed" in the source note.',
  })
  expect(lost.status === 'missing' && lost.choices?.map((h) => h.id)).toEqual(['a', 'a-sub', 'b', 'c'])
  // Locked, and the name still names the root: held.
  expect(recheckSlice(SECTIONS, mountedSection, { heading: 'B', lockSectionRootHeading: true })).toMatchObject({
    status: 'resolved',
  })
  // Locked with no name to compare to: held by its block.
  expect(recheckSlice(renamed.doc, mountedSection, { lockSectionRootHeading: true })).toMatchObject({ status: 'resolved' })
  // A root that is gone is missing whatever the lock says.
  const gone = new PageSession(A.clone(SECTIONS))
  gone.trashBlock('b')
  expect(recheckSlice(gone.doc, mountedSection, { heading: 'B' })).toMatchObject({ status: 'missing' })
})
