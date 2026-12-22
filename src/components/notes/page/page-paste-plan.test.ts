// SOURCING: ./page-paste-plan and ./page-paste-write, read against a page the sync test server seeds.
import { describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import { createBlock, pageCapabilities, trashBlock } from '@theorem/automerge-editorjs'
import type { SelectionTarget } from 'editorjs-cn/controller'
import registrationJson from '../../../../src/lib/pages/registry/blocks-registration.json'
import { seedPage } from '@/lib/sync/automerge/test-pages'
import type { NoteEngineDocument } from '../engine/document'
import { noteHrefForTag, noteHrefForTarget } from '@/lib/pages/inline-syntax'
import { decidePaste, nearestLiveBlock, placementOf } from './page-paste-plan'
import { placeUploaded } from './page-paste-write'

const capabilities = pageCapabilities(registrationJson)
const page = seedPage('p1', 'Hello world')
const caret = (offset: number): SelectionTarget => ({
  kind: 'caret',
  documentId: 'd',
  revision: 'r',
  unit: 'utf16',
  at: { blockId: 'p1', offset },
})
const range = (start: number, end: number): SelectionTarget => ({
  kind: 'range',
  documentId: 'd',
  revision: 'r',
  unit: 'utf16',
  start: { blockId: 'p1', offset: start },
  end: { blockId: 'p1', offset: end },
})
const decide = (plain: string, selection: SelectionTarget | null) =>
  decidePaste({ plain, selection, focusedId: 'p1', page, capabilities })

describe('what a paste means', () => {
  test('a line of prose is left to the editor', () => {
    expect(decide('just some words', caret(0)).kind).toBe('native')
    expect(decide('   ', caret(0)).kind).toBe('native')
  })

  test('a line with [[Note]] or #tag in it is written as the links typing them makes, at the caret or over the selection', () => {
    const decision = decide('see [[Road|the road]] #trip', caret(3))
    expect(decision).toMatchObject({ kind: 'inline', blockId: 'p1', over: null })
    expect(decision.kind === 'inline' && decision.pieces).toEqual([
      'see ',
      { display: 'the road', href: noteHrefForTarget('Road') },
      ' ',
      { display: '#trip', href: noteHrefForTag('trip') },
    ])
    expect(decide('#trip', range(0, 5))).toMatchObject({ kind: 'inline', over: { start: 0, end: 5 } })
    // Plain words, a number and a word with a hash in it stay the editor's.
    for (const plain of ['no links here', '#2026', 'C#sharp', 'a # b']) expect(decide(plain, caret(0)).kind).toBe('native')
  })

  test('an address becomes a link at the caret, or over the selected text', () => {
    expect(decide('https://example.com/a', caret(3))).toMatchObject({ kind: 'link', blockId: 'p1' })
    expect(decide('https://example.com/a', range(0, 5))).toMatchObject({
      kind: 'link-selection',
      span: { blockId: 'p1', start: 0, end: 5 },
    })
  })

  test('Markdown of more than a line becomes blocks, and the selected text is what they replace', () => {
    const plain = '# Plan\n\n- one\n- two'
    const decision = decide(plain, range(2, 6))
    expect(decision).toMatchObject({ kind: 'blocks', after: 'p1', over: { start: 2, end: 6 } })
    expect(decision.kind === 'blocks' && decision.specs.map((spec) => spec.kind)).toEqual(['heading', 'list'])
  })

  test('one line of text with Markdown marks in it is left to the editor', () => {
    expect(decide('hello **world**', caret(0)).kind).toBe('native')
  })

  test('in a code block nothing is intercepted', () => {
    const code = A.change(page, (doc) => {
      createBlock(doc, 'k', { kind: 'code', text: 'x' }, null, { at: 'last' })
    })
    expect(
      decidePaste({ plain: '# Title\n\nbody', selection: null, focusedId: 'k', page: code, capabilities }).kind,
    ).toBe('native')
  })
})

describe('where a file goes', () => {
  test('an image, a Markdown file, a PDF', () => {
    expect(placementOf(new File([''], 'a.png', { type: 'image/png' }), capabilities)).toBe('image')
    expect(placementOf(new File([''], 'notes.md'), capabilities)).toBe('markdown')
    expect(placementOf(new File([''], 'r.pdf', { type: 'application/pdf' }), capabilities)).toBe('attachment')
  })

  test('a line that is gone gives way to the line before it, then the one after, then the last', () => {
    const three = A.change(seedPage('a', 'A'), (doc) => {
      createBlock(doc, 'b', { kind: 'paragraph', text: 'B' }, null, { at: 'last' })
      createBlock(doc, 'c', { kind: 'paragraph', text: 'C' }, null, { at: 'last' })
    })
    const gone = A.change(three, (doc) => trashBlock(doc, 'b', '2026-01-01T00:00:00Z'))
    expect(nearestLiveBlock(gone, 'b')).toBe('a')
    expect(nearestLiveBlock(gone, 'a')).toBe('a')
    const firstGone = A.change(A.clone(three), (doc) => trashBlock(doc, 'a', '2026-01-01T00:00:00Z'))
    expect(nearestLiveBlock(firstGone, 'a')).toBe('b')
    expect(nearestLiveBlock(firstGone, null)).toBeNull()
    expect(nearestLiveBlock(firstGone, 'never-was')).toBe('c')
  })

  test('an owner that refuses the insert is reported, not ignored', () => {
    const refusing = {
      capabilities,
      session: { doc: page },
      owner: {
        insert: () => ({ status: 'refused', reason: 'read-only', message: 'This note is read-only.' }),
      },
    } as unknown as NoteEngineDocument
    expect(
      placeUploaded(refusing, new File([''], 'a.png', { type: 'image/png' }), 'upl', 'p1'),
    ).toEqual({ error: 'This note is read-only.' })
  })
})
