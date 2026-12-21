// The page owner of a sliced editor: every way a block comes in (the insert menu, a paste or drop that
// writes through `edit`, a turn-into, a level change) lands where the slice shows it. Over the real session
// and the real registration; the binding's drawing of it is tested with the slice itself (automerge-editorjs
// test/slice-place).
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { PageSession, blockView, createPage, pageCapabilities, sectionBlocks } from '@theorem/automerge-editorjs'
import type { PageSliceSpec, RegistrationLike } from '@theorem/automerge-editorjs'
import { pageOwner } from './editorcn-owner'

const registration = JSON.parse(
  readFileSync(new URL('../../../packages/document-engine/fixtures/blocks-registration.json', import.meta.url), 'utf8'),
) as RegistrationLike
const capabilities = pageCapabilities(registration)

function owned(slice: PageSliceSpec) {
  const session = new PageSession(createPage('seed'))
  const add = (id: string, kind: string, text: string, level?: number) =>
    session.createBlock(id, { kind, text, ...(level ? { attrs: { level } } : {}) }, null, { at: 'last' })
  add('intro', 'paragraph', 'Before')
  add('h1', 'heading', 'Setup', 2)
  add('p1', 'paragraph', 'one')
  add('p2', 'paragraph', 'two')
  add('h2', 'heading', 'Usage', 2)
  const owner = pageOwner({ session, capabilities, slice })
  return { session, owner }
}

const block = { kind: 'block', blockId: 'p1' } as const
const section = { kind: 'section', headingBlockId: 'h1' } as const

describe('in a block slice', () => {
  test('the insert menu puts the new block inside the root', () => {
    const { session, owner } = owned(block)
    const result = owner.insert('paragraph', {}, { after: 'p1', replace: null })
    expect(result.status).toBe('accepted')
    if (result.status !== 'accepted') return
    expect(blockView(session.doc, result.blockId).parent).toBe('p1')
  })

  test('a paste or drop writing through edit puts its blocks, and their children, inside the root', () => {
    const { session, owner } = owned(block)
    owner.edit('paste', (scoped) => {
      scoped.createBlock('a', { kind: 'paragraph', text: 'a' }, null, { at: 'after', block: 'p1' })
      scoped.createBlock('b', { kind: 'paragraph', text: 'b' }, null, { at: 'after', block: 'a' })
      scoped.createBlock('c', { kind: 'paragraph', text: 'c' }, 'b', { at: 'first' })
    })
    expect(['a', 'b'].map((id) => blockView(session.doc, id).parent)).toEqual(['p1', 'p1'])
    expect(blockView(session.doc, 'c').parent).toBe('b')
  })

  test('an insert that would replace the root leaves the root, which is what the card is about', () => {
    const { session, owner } = owned(block)
    session.deleteText('p1', 0, 3)
    const result = owner.insert('heading', { level: 3 }, { after: 'p1', replace: 'p1' })
    expect(result).toMatchObject({ status: 'accepted' })
    expect(blockView(session.doc, 'p1').trashed).toBe(false)
  })
})

describe('in a section slice', () => {
  test('a heading from the insert menu is made smaller than the root', () => {
    const { session, owner } = owned(section)
    const result = owner.insert('heading', { level: 2 }, { after: 'h1', replace: null })
    if (result.status !== 'accepted') throw new Error('refused')
    expect(blockView(session.doc, result.blockId).attrs.level).toBe(3)
  })

  test('a block asked for before the root, or past the section, goes under the root', () => {
    const { session, owner } = owned(section)
    owner.edit('paste', (scoped) => {
      scoped.createBlock('x', { kind: 'paragraph', text: 'x' }, null, { at: 'first' })
      scoped.createBlock('y', { kind: 'paragraph', text: 'y' }, null, { at: 'after', block: 'h2' })
    })
    // Both are in the section the card shows, not before it or in the next one.
    expect(sectionBlocks(session.doc, 'h1')).toEqual(expect.arrayContaining(['x', 'y']))
    expect(sectionBlocks(session.doc, 'h2')).not.toContain('y')
  })

  test('turning a block into a heading, or setting a level, keeps it below the root', () => {
    const { session, owner } = owned(section)
    expect(owner.changeKind('p2', 'heading', { level: 2 }).status).toBe('accepted')
    expect(blockView(session.doc, 'p2').attrs.level).toBe(3)
    expect(owner.setAttrs('p2', { level: 1 }).status).toBe('accepted')
    expect(blockView(session.doc, 'p2').attrs.level).toBe(3)
    // The root is its own: its level is the person's to change.
    expect(owner.setAttrs('h1', { level: 1 }).status).toBe('accepted')
    expect(blockView(session.doc, 'h1').attrs.level).toBe(1)
  })
})

describe('undo from the owner of a slice', () => {
  test('is offered for what this editor wrote, and not for what the page was last written by another', () => {
    const { session, owner } = owned(section)
    expect(owner.history.state().canUndo).toBe(false)
    owner.edit('mine', (scoped) => scoped.insertText('p2', 0, 'x'))
    expect(owner.history.state().canUndo).toBe(true)
    // Another editor (the pane, untagged) writes after it.
    session.insertText('intro', 0, 'y')
    expect(owner.history.state().canUndo).toBe(false)
    expect(owner.history.undo()).toBe(false)
    expect(blockView(session.doc, 'intro').text).toBe('yBefore')
    // The pane's own undo is the whole page's.
    const pane = pageOwner({ session, capabilities })
    expect(pane.history.undo()).toBe(true)
    expect(blockView(session.doc, 'intro').text).toBe('Before')
    expect(owner.history.undo()).toBe(true)
    expect(blockView(session.doc, 'p2').text).toBe('two')
  })
})
