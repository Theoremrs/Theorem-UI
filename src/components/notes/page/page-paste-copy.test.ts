// A copy made inside the page pastes back as the same blocks: kinds, ticks, cells, marks, what is nested, with ids
// of their own, in one undo step; and only for the clipboard it was made for.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { blockView, createPage, marksOf, outline, PageSession, pageCapabilities } from '@theorem/automerge-editorjs'
import registrationJson from '../../../../src/lib/pages/registry/blocks-registration.json'
import type { NoteEngineDocument } from '../engine/document'
import { copiedFrom, recallCopy, rememberCopy } from './page-paste-copy'
import { decidePaste } from './page-paste-plan'
import { pasteBlocks, pasteRich } from './page-paste-write'

const capabilities = pageCapabilities(registrationJson)
const store = new Map<string, string>()
// The browser's storage is put back after each test: other test files in the same run use it.
const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'localStorage', original)
  else delete (globalThis as { localStorage?: unknown }).localStorage
})
beforeEach(() => {
  store.clear()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    },
  })
})
function pageWith(build: (session: PageSession) => void) {
  const session = new PageSession(createPage('person'))
  build(session)
  const fake = {
    capabilities,
    session,
    owner: { edit: (label: string, fn: (s: PageSession) => void) => { session.batch(label, fn); return { status: 'accepted' } } },
  } as unknown as NoteEngineDocument
  return { session, fake }
}
const live = (session: PageSession) =>
  outline(session.doc).ordered.filter(([id]) => !blockView(session.doc, id).trashed)
/** The blocks as the page says them: depth, kind, text, attributes and marks, without ids. */
const shape = (session: PageSession) =>
  live(session).map(([id, depth]) => {
    const view = blockView(session.doc, id)
    return { depth, kind: view.kind, text: view.text, attrs: view.attrs, marks: marksOf(session.doc, id).map((m) => `${m.name}:${m.start}-${m.end}:${String(m.value)}`).sort() }
  })

const MIXED = (session: PageSession) => {
  session.createBlock('h', { kind: 'heading', text: 'Plan', attrs: { level: 2 } }, null, { at: 'last' })
  session.createBlock('p', { kind: 'paragraph', text: 'a bold word and a link' }, null, { at: 'last' })
  session.setMark('p', 2, 6, 'bold', true, 'none')
  session.setMark('p', 18, 22, 'link', 'https://example.com/x', 'none')
  session.createBlock('c', { kind: 'checklist', text: 'one\ntwo\nthree', attrs: { checked: [false, true, false] } }, null, { at: 'last' })
  session.createBlock('k', { kind: 'code', text: 'let a = 1', attrs: { language: 'ts' } }, null, { at: 'last' })
  session.createBlock('t', { kind: 'toggle', text: 'Summary' }, null, { at: 'last' })
  session.createBlock('t1', { kind: 'paragraph', text: 'inside the toggle' }, 't', { at: 'last' })
  session.setMark('t1', 0, 6, 'italic', true, 'none')
  session.createBlock('co', { kind: 'callout', text: 'Careful' }, null, { at: 'last' })
  session.createBlock('tail', { kind: 'paragraph', text: 'after' }, null, { at: 'last' })
}

describe('what a copy keeps and a paste writes', () => {
  test('several blocks of different kinds come back whole, under ids of their own, in one undo step', () => {
    const { session } = pageWith(MIXED)
    const before = shape(session)
    const copied = copiedFrom(session.doc, { kind: 'blocks', ids: ['h', 'co'] }, null)!
    expect(copied.inline).toBe(false)
    const target = pageWith((s) => s.createBlock('x', { kind: 'paragraph', text: 'x' }, null, { at: 'last' }))
    pasteBlocks(target.fake, copied.specs, 'x', null)
    // Everything between the first and last marked block, with the toggle's content nested in it.
    expect(shape(target.session).slice(1)).toEqual(before.slice(0, before.length - 1))
    const ids = live(target.session).map(([id]) => id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(target.session.undo()).toBe(true)
    expect(live(target.session).map(([id]) => id)).toEqual(['x'])
  })
  test('pasted into the same page the blocks are copies: their own ids, the originals untouched', () => {
    const { session, fake } = pageWith(MIXED)
    const copied = copiedFrom(session.doc, { kind: 'blocks', ids: ['p', 'c'] }, null)!
    pasteBlocks(fake, copied.specs, 'tail', null)
    const rows = shape(session)
    expect(rows.filter((row) => row.text === 'a bold word and a link').length).toBe(2)
    expect(rows.filter((row) => row.kind === 'checklist' && row.attrs.checked?.toString() === 'false,true,false').length).toBe(2)
    expect(live(session).length).toBe(8 + 2)
  })
  test('a native range keeps the end of the first block, the whole between and the start of the last, with their marks', () => {
    const { session } = pageWith(MIXED)
    const copied = copiedFrom(session.doc, { kind: 'range', from: { blockId: 'p', offset: 2 }, to: { blockId: 'k', offset: 3 } }, null)!
    expect(copied.specs.map((spec) => [spec.kind, spec.text])).toEqual([
      ['paragraph', 'bold word and a link'],
      ['checklist', 'one\ntwo\nthree'],
      ['code', 'let'],
    ])
    expect(copied.specs[0]!.marks).toEqual([
      { start: 0, end: 4, mark: 'bold', value: true },
      { start: 16, end: 20, mark: 'link', value: 'https://example.com/x' },
    ])
  })
  test('part of one line is words with their marks, which join the line the caret is in', () => {
    const { session } = pageWith(MIXED)
    const copied = copiedFrom(session.doc, null, { blockId: 'p', start: 0, end: 10 })!
    expect(copied.inline).toBe(true)
    expect(copied.specs).toEqual([{ kind: 'paragraph', text: 'a bold wor', marks: [{ start: 2, end: 6, mark: 'bold', value: true }] }])
    const target = pageWith((s) => s.createBlock('x', { kind: 'paragraph', text: 'x ' }, null, { at: 'last' }))
    const decision = decidePaste({
      plain: 'a bold wor', copied: { key: 'a bold wor', ...copied }, selection: null, focusedId: 'x',
      page: target.session.doc, capabilities,
    })
    expect(decision).toMatchObject({ kind: 'rich', text: 'a bold wor', marks: [{ start: 2, end: 6, name: 'bold' }] })
  })
  test('copied blocks are what the clipboard that carries their key is, and nothing else', () => {
    const { session } = pageWith(MIXED)
    const copied = copiedFrom(session.doc, { kind: 'blocks', ids: ['c'] }, null)!
    rememberCopy('[{"id":"c"}]', copied)
    expect(recallCopy('[{"id":"c"}]\n')?.specs[0]?.kind).toBe('checklist')
    expect(recallCopy('something copied since')).toBeNull()
  })
  test('an image or an embed (no words) is found by the editor\'s own data, and pastes whole', () => {
    const { session, fake } = pageWith((s) => {
      s.createBlock('i', { kind: 'image', text: '', attrs: { upload_id: 'up1' } }, null, { at: 'last' })
      s.createBlock('e', { kind: 'code', text: '{"kind":"file","id":"f1"}', attrs: { language: 'theorem-embed' } }, null, { at: 'last' })
    })
    const copied = copiedFrom(session.doc, { kind: 'blocks', ids: ['i', 'e'] }, null)!
    const decision = decidePaste({ plain: '', copied: { key: 'k', ...copied }, selection: null, focusedId: 'i', page: session.doc, capabilities })
    expect(decision.kind).toBe('blocks')
    if (decision.kind === 'blocks') pasteBlocks(fake, decision.specs, 'e', null)
    const kinds = shape(session).map((row) => row.kind)
    expect(kinds).toEqual(['image', 'code', 'image', 'code'])
    expect(shape(session)[2]!.attrs.upload_id).toBe('up1')
  })
  test('words pasted at the end of a bold word are not made bold; at the middle of one they stay inside it', () => {
    const { session, fake } = pageWith((s) => {
      s.createBlock('b', { kind: 'paragraph', text: 'hello world' }, null, { at: 'last' })
      s.setMark('b', 6, 11, 'bold', true, 'both')
    })
    pasteRich(fake, { kind: 'rich', blockId: 'b', text: 'AB', marks: [{ start: 1, end: 2, name: 'italic', value: true }], over: null }, 11)
    expect(blockView(session.doc, 'b').text).toBe('hello worldAB')
    expect(marksOf(session.doc, 'b').map((m) => `${m.name}:${m.start}-${m.end}`).sort()).toEqual(['bold:6-11', 'italic:12-13'])
    pasteRich(fake, { kind: 'rich', blockId: 'b', text: 'XY', marks: [{ start: 0, end: 1, name: 'italic', value: true }], over: null }, 8)
    expect(marksOf(session.doc, 'b').find((m) => m.name === 'bold')).toMatchObject({ start: 6, end: 13 })
  })
})
