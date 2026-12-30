// A slice is a window on one page; where a new block lands in it is one rule (`scopePlace`), however the
// block came: typed, from the insert menu, pasted or dropped. These are the person's gestures over the real
// session (and, for what the card then shows, the real binding over Editor.js).
import { afterEach, describe, expect, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import { readFileSync } from 'node:fs'
import { mountPage } from '../src/binding.ts'
import type { EditorFactory, PageBinding } from '../src/binding.ts'
import { pageCapabilities, type RegistrationLike } from '../src/capabilities.ts'
import { DEFAULT_HEADING_LEVEL, blockView, createPage, outline } from '../src/page.ts'
import { PageSession } from '../src/session.ts'
import { scopePlace, sectionBlocks } from '../src/slice.ts'

const registration = JSON.parse(
  readFileSync(new URL('../../../src/lib/pages/registry/blocks-registration.json', import.meta.url), 'utf8'),
) as RegistrationLike
const caps = pageCapabilities(registration)

const bindings: PageBinding[] = []
afterEach(() => {
  while (bindings.length > 0) bindings.pop()?.destroy()
  document.body.innerHTML = ''
})

const shownIds = (holder: HTMLElement): string[] =>
  [...holder.querySelectorAll<HTMLElement>('.ce-block[data-id]')].map((el) => el.dataset.id!)

function seed(): PageSession {
  const s = new PageSession(createPage('seed'))
  const add = (id: string, kind: string, text: string, level?: number) =>
    s.createBlock(id, { kind, text, ...(level ? { attrs: { level } } : {}) }, null, { at: 'last' })
  add('intro', 'paragraph', 'Before')
  add('h1', 'heading', 'Setup', 2)
  add('p1', 'paragraph', 'one')
  add('p2', 'paragraph', 'two')
  add('h2', 'heading', 'Usage', 2)
  add('p3', 'paragraph', 'three')
  return s
}

async function mount(session: PageSession, slice: Parameters<typeof mountPage>[0]['slice']) {
  const holder = document.createElement('div')
  document.body.append(holder)
  const binding = await mountPage({
    session,
    holder,
    EditorJS: EditorJS as unknown as EditorFactory,
    capabilities: caps,
    ...(slice !== undefined ? { slice } : {}),
  })
  bindings.push(binding)
  return { holder, binding }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 30))

describe('scopePlace, the one placement rule', () => {
  test('in a block slice a block asked for beside the root becomes the root\'s first child', () => {
    const session = seed()
    const slice = { kind: 'block', blockId: 'p1' } as const
    expect(scopePlace(session.doc, slice, 'paragraph', { parent: null, placement: { at: 'after', block: 'p1' } })).toEqual({
      parent: 'p1',
      placement: { at: 'first' },
    })
    expect(scopePlace(session.doc, slice, 'paragraph', { parent: null, placement: { at: 'first' } })).toEqual({
      parent: 'p1',
      placement: { at: 'first' },
    })
  })

  test('in a block slice a place already inside the root is kept', () => {
    const session = seed()
    session.createBlock('c1', { kind: 'paragraph', text: 'child' }, 'p1', { at: 'last' })
    const slice = { kind: 'block', blockId: 'p1' } as const
    const inside = { parent: 'p1', placement: { at: 'after', block: 'c1' } } as const
    expect(scopePlace(session.doc, slice, 'paragraph', inside)).toEqual(inside)
  })

  test('in a section slice a heading is kept below the root heading, whatever level it was asked for', () => {
    const session = seed()
    const slice = { kind: 'section', headingBlockId: 'h1' } as const
    const ask = { parent: null, placement: { at: 'after', block: 'p1' }, attrs: { level: 2 } } as const
    expect(scopePlace(session.doc, slice, 'heading', ask).attrs).toEqual({ level: 3 })
    expect(scopePlace(session.doc, slice, 'heading', { ...ask, attrs: { level: 1 } }).attrs).toEqual({ level: 3 })
    expect(scopePlace(session.doc, slice, 'heading', { ...ask, attrs: { level: 4 } }).attrs).toEqual({ level: 4 })
    expect(scopePlace(session.doc, slice, 'heading', { ...ask, attrs: undefined }).attrs).toEqual({ level: 3 })
    expect(scopePlace(session.doc, slice, 'paragraph', ask).attrs).toEqual({ level: 2 })
  })

  test('in a section slice a block asked for before the root, or outside the section, goes right after the root', () => {
    const session = seed()
    const slice = { kind: 'section', headingBlockId: 'h1' } as const
    const rightAfter = { parent: null, placement: { at: 'after', block: 'h1' } } as const
    expect(scopePlace(session.doc, slice, 'paragraph', { parent: null, placement: { at: 'before', block: 'h1' } } as const)).toEqual(rightAfter)
    expect(scopePlace(session.doc, slice, 'paragraph', { parent: null, placement: { at: 'first' } } as const)).toEqual(rightAfter)
    expect(scopePlace(session.doc, slice, 'paragraph', { parent: null, placement: { at: 'after', block: 'p3' } } as const)).toEqual(rightAfter)
  })

  test('without a slice nothing changes', () => {
    const session = seed()
    const ask = { parent: null, placement: { at: 'after', block: 'p1' } } as const
    expect(scopePlace(session.doc, undefined, 'paragraph', ask)).toEqual(ask)
  })
})

describe('a heading without a level', () => {
  test('is drawn as, and sectioned as, the default level', () => {
    const s = new PageSession(createPage('seed'))
    s.createBlock('hA', { kind: 'heading', text: 'A' }, null, { at: 'last' })
    s.createBlock('pA', { kind: 'paragraph', text: 'a' }, null, { at: 'last' })
    s.createBlock('hB', { kind: 'heading', text: 'B', attrs: { level: DEFAULT_HEADING_LEVEL } }, null, { at: 'last' })
    s.createBlock('pB', { kind: 'paragraph', text: 'b' }, null, { at: 'last' })
    expect(sectionBlocks(s.doc, 'hA')).toEqual(['hA', 'pA'])
  })
})

describe('what a card shows after a block comes in by the insert menu', () => {
  test('a block inserted after the root of a block slice is shown in the card', async () => {
    const session = seed()
    const { holder } = await mount(session, { kind: 'block', blockId: 'p1' })
    session.insertBlock('new1', 'paragraph', caps, {
      after: 'p1',
      slice: { kind: 'block', blockId: 'p1' },
    })
    await settle()
    expect(blockView(session.doc, 'new1').parent).toBe('p1')
    expect(shownIds(holder)).toEqual(['p1', 'new1'])
  })

  test('a heading inserted in an H2 section card keeps the rest of the section in the card', async () => {
    const session = seed()
    const slice = { kind: 'section', headingBlockId: 'h1' } as const
    const { holder } = await mount(session, slice)
    expect(shownIds(holder)).toEqual(['h1', 'p1', 'p2'])
    session.insertBlock('nh', 'heading', caps, { attrs: { level: 2 }, after: 'h1', slice })
    await settle()
    expect(blockView(session.doc, 'nh').attrs.level).toBe(3)
    expect(shownIds(holder)).toEqual(['h1', 'nh', 'p1', 'p2'])
  })
})

describe('typed headings take the same rule', () => {
  test('a heading made in a section card is below the root', async () => {
    const session = seed()
    const slice = { kind: 'section', headingBlockId: 'h1' } as const
    const { holder, binding } = await mount(session, slice)
    binding.editor.blocks.insert('header', { text: 'New', level: 2 }, undefined, 3, false, false, 'typed')
    await settle()
    binding.flush()
    expect(blockView(session.doc, 'typed').attrs.level).toBe(3)
    expect(outline(session.doc).ordered.map(([id]) => id)).toContain('typed')
    expect(shownIds(holder)).toContain('p2')
  })
})

describe('deleting the root of a slice', () => {
  test('the delete tune on a block card\'s only block is refused, and writes nothing', async () => {
    const session = seed()
    const before = outline(session.doc).ordered.map(([id]) => id)
    const { holder, binding } = await mount(session, { kind: 'block', blockId: 'p1' })
    binding.editor.blocks.delete(0)
    await settle()
    binding.flush()
    await settle()
    expect(outline(session.doc).ordered.map(([id]) => id)).toEqual(before)
    expect(blockView(session.doc, 'p1').trashed).toBe(false)
    expect(shownIds(holder)).toEqual(['p1'])
  })

  test('deleting every block of a section card leaves the heading, and nothing outside changes', async () => {
    const session = seed()
    const { holder, binding } = await mount(session, { kind: 'section', headingBlockId: 'h1' })
    for (let i = 2; i >= 0; i -= 1) binding.editor.blocks.delete(i)
    await settle()
    binding.flush()
    await settle()
    expect(blockView(session.doc, 'h1').trashed).toBe(false)
    for (const id of ['intro', 'h2', 'p3']) expect(blockView(session.doc, id).trashed).toBe(false)
    expect(shownIds(holder)[0]).toBe('h1')
    // The body the person deleted is trashed, and no block was made that the card does not show.
    expect(outline(session.doc).ordered.map(([id]) => id)).toEqual(['intro', 'h1', 'h2', 'p3'])
  })
})
