// A paste over a selection that spans several blocks: what is selected goes, what is pasted takes its place,
// and one undo gives the selection back.
import { describe, expect, test } from 'bun:test'
import { blockView, createPage, outline, PageSession, pageCapabilities } from '@theorem/automerge-editorjs'
import registrationJson from '../../../../src/lib/pages/registry/blocks-registration.json'
import type { NoteEngineDocument } from '../engine/document'
import { acrossOf, acrossSpecs, decidePaste } from './page-paste-plan'
import { pasteAcross } from './page-paste-write'

const capabilities = pageCapabilities(registrationJson)
function docWith(...texts: string[]) {
  const session = new PageSession(createPage('person'))
  texts.forEach((text, index) => {
    session.createBlock(`p${index + 1}`, { kind: 'paragraph', text }, null, { at: 'last' })
  })
  const fake = {
    capabilities,
    session,
    owner: { edit: (label: string, fn: (s: PageSession) => void) => { session.batch(label, fn); return { status: 'accepted' } } },
  } as unknown as NoteEngineDocument
  return { session, fake }
}
const rows = (session: PageSession) =>
  outline(session.doc).ordered
    .map(([id]) => id)
    .filter((id) => !blockView(session.doc, id).trashed)
    .map((id) => `${blockView(session.doc, id).kind}:${blockView(session.doc, id).text}`)
const para = (text: string) => ({ kind: 'paragraph', text }) as never

describe('paste over blocks that were selected by dragging across them', () => {
  test('whole blocks selected: they go, the pasted blocks stand in their place, one undo restores them', () => {
    const { session, fake } = docWith('one', 'two', 'three', 'four')
    const placed = pasteAcross(fake, { kind: 'blocks', ids: ['p1', 'p2'] }, [para('A1'), para('A2')])
    expect('error' in placed).toBe(false)
    expect(rows(session)).toEqual(['paragraph:A1', 'paragraph:A2', 'paragraph:three', 'paragraph:four'])
    expect(session.undo()).toBe(true)
    expect(rows(session)).toEqual(['paragraph:one', 'paragraph:two', 'paragraph:three', 'paragraph:four'])
  })
  test('only the first and last block marked (as a drag marks them): the blocks between go too', () => {
    const { session, fake } = docWith('one', 'two', 'three', 'four')
    pasteAcross(fake, { kind: 'blocks', ids: ['p1', 'p3'] }, [para('X')])
    expect(rows(session)).toEqual(['paragraph:X', 'paragraph:four'])
    expect(session.undo()).toBe(true)
    expect(rows(session)).toEqual(['paragraph:one', 'paragraph:two', 'paragraph:three', 'paragraph:four'])
  })
  test('every block of the page selected: the page still has the pasted blocks, one undo gives the page back', () => {
    const { session, fake } = docWith('one', 'two')
    pasteAcross(fake, { kind: 'blocks', ids: ['p1', 'p2'] }, [para('X')])
    expect(rows(session)).toEqual(['paragraph:X'])
    expect(session.undo()).toBe(true)
    expect(rows(session)).toEqual(['paragraph:one', 'paragraph:two'])
  })
  test('a native range from the middle of one block to the middle of another, with one line pasted: the words join', () => {
    const { session, fake } = docWith('one', 'two', 'three')
    pasteAcross(
      fake,
      { kind: 'range', from: { blockId: 'p1', offset: 1 }, to: { blockId: 'p3', offset: 2 } },
      [para('XY')],
    )
    expect(rows(session)).toEqual(['paragraph:oXYree'])
    expect(session.undo()).toBe(true)
    expect(rows(session)).toEqual(['paragraph:one', 'paragraph:two', 'paragraph:three'])
  })
  test('the same with several blocks pasted: what is left of the first and last stands either side', () => {
    const { session, fake } = docWith('one', 'two', 'three')
    pasteAcross(
      fake,
      { kind: 'range', from: { blockId: 'p1', offset: 1 }, to: { blockId: 'p3', offset: 2 } },
      [para('A1'), para('A2')],
    )
    expect(rows(session)).toEqual(['paragraph:o', 'paragraph:A1', 'paragraph:A2', 'paragraph:ree'])
    expect(session.undo()).toBe(true)
    expect(rows(session)).toEqual(['paragraph:one', 'paragraph:two', 'paragraph:three'])
  })
  test('a range from the start of the first block to the end of the last leaves only what was pasted', () => {
    const { session, fake } = docWith('one', 'two', 'three')
    pasteAcross(
      fake,
      { kind: 'range', from: { blockId: 'p1', offset: 0 }, to: { blockId: 'p3', offset: 5 } },
      [para('A1'), para('A2')],
    )
    expect(rows(session)).toEqual(['paragraph:A1', 'paragraph:A2'])
  })
  test('a range given backwards (end before start) is the same selection', () => {
    const { session, fake } = docWith('one', 'two', 'three')
    pasteAcross(
      fake,
      { kind: 'range', from: { blockId: 'p3', offset: 2 }, to: { blockId: 'p1', offset: 1 } },
      [para('XY')],
    )
    expect(rows(session)).toEqual(['paragraph:oXYree'])
  })
})

const caret = { kind: 'caret' } as never
describe('what a paste over several blocks is', () => {
  test('a native range across blocks, or the blocks the editor marked, else nothing', () => {
    const range = {
      kind: 'range',
      start: { blockId: 'p1', offset: 1 },
      end: { blockId: 'p3', offset: 2 },
    } as never
    expect(acrossOf(range, [])).toEqual({
      kind: 'range',
      from: { blockId: 'p1', offset: 1 },
      to: { blockId: 'p3', offset: 2 },
    })
    expect(acrossOf(caret, ['p1', 'p2'])).toEqual({ kind: 'blocks', ids: ['p1', 'p2'] })
    expect(acrossOf(caret, [])).toBeNull()
    expect(acrossOf(null, [])).toBeNull()
    const same = { kind: 'range', start: { blockId: 'p1', offset: 0 }, end: { blockId: 'p1', offset: 2 } } as never
    expect(acrossOf(same, [])).toBeNull()
  })
  test('lines are paragraphs; formatted words keep their marks; linked words keep their links', () => {
    const { session } = docWith('one')
    const input = { selection: null, focusedId: 'p1', page: session.doc, capabilities, own: false }
    const lines = decidePaste({ ...input, plain: 'A1\nA2' })
    expect(acrossSpecs(lines, 'A1\nA2')).toEqual([
      { kind: 'paragraph', text: 'A1' },
      { kind: 'paragraph', text: 'A2' },
    ])
    const rich = decidePaste({ ...input, plain: 'bold word', html: '<b>bold</b> word' })
    expect(acrossSpecs(rich, 'bold word')).toEqual([
      { kind: 'paragraph', text: 'bold word', marks: [{ start: 0, end: 4, mark: 'bold', value: true }] },
    ])
    expect(acrossSpecs({ kind: 'native' }, '')).toEqual([])
  })
})
