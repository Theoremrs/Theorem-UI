// A page can put a block with thousands of marks on the clipboard, in our own type or as HTML. Pasting it must not hold
// the tab: marks are written as one change (not one change, and one read of the block's marks, each: quadratic), and a
// block with more marks than a person writes is pasted as its plain words.
import { describe, expect, test } from 'bun:test'
import { blockView, createPage, marksOf, outline, PageSession, pageCapabilities } from '@theorem/automerge-editorjs'
import registrationJson from '../../../lib/pages/registry/blocks-registration.json'
import type { NoteEngineDocument } from '../engine/document'
import { decodeCopied } from './page-paste-copy'
import { htmlBlocks } from './page-paste-html'
import { pasteBlocks, pasteAcross } from './page-paste-write'
import { MAX_MARKS_PER_BLOCK } from '@/lib/pages/write-specs'

const capabilities = pageCapabilities(registrationJson)

function target(text = '') {
  const session = new PageSession(createPage('person'))
  session.createBlock('a', { kind: 'paragraph', text }, null, { at: 'last' })
  session.closeGroup()
  const doc = {
    capabilities,
    session,
    owner: { edit: (label: string, run: (s: PageSession) => void) => { session.batch(label, run); return { status: 'accepted' } } },
  } as unknown as NoteEngineDocument
  return { session, doc }
}
const pasted = (session: PageSession) =>
  outline(session.doc).ordered.filter(([id]) => !blockView(session.doc, id).trashed && id !== 'a').map(([id]) => id)

const own = (n: number) =>
  JSON.stringify({
    v: 1,
    blocks: [{ kind: 'paragraph', text: 'ab'.repeat(n), marks: Array.from({ length: n }, (_, i) => ({ start: i * 2, end: i * 2 + 1, mark: i % 2 ? 'bold' : 'italic', value: true })) }],
  })
const html = (n: number) => `<p>${Array.from({ length: n }, () => `<b>a</b>b`).join('')}</p>`

describe('a block with many marks is pasted without holding the tab', () => {
  test('our own clipboard type: the marks of 3,000 words are not written, the words are', () => {
    const { session, doc } = target()
    const specs = decodeCopied(own(3000), capabilities)!
    const began = performance.now()
    pasteBlocks(doc, specs, 'a')
    expect(performance.now() - began).toBeLessThan(1500)
    const [id] = pasted(session)
    expect(blockView(session.doc, id!).text).toBe('ab'.repeat(3000))
    expect(marksOf(session.doc, id!)).toEqual([])
  })

  test('HTML: the marks of 3,000 runs are not written, the words are', () => {
    const { session, doc } = target()
    const specs = htmlBlocks(html(3000), capabilities)!
    const began = performance.now()
    pasteBlocks(doc, specs, 'a')
    expect(performance.now() - began).toBeLessThan(1500)
    const [id] = pasted(session)
    expect(blockView(session.doc, id!).text).toBe('ab'.repeat(3000))
    expect(marksOf(session.doc, id!)).toEqual([])
  })

  test('up to the limit the marks are written, in one change, and one undo takes them back', () => {
    const { session, doc } = target()
    const specs = decodeCopied(own(MAX_MARKS_PER_BLOCK), capabilities)!
    const began = performance.now()
    pasteBlocks(doc, specs, 'a')
    expect(performance.now() - began).toBeLessThan(1500)
    const [id] = pasted(session)
    expect(marksOf(session.doc, id!)).toHaveLength(MAX_MARKS_PER_BLOCK)
    expect(session.undo()).toBe(true)
    expect(pasted(session)).toEqual([])
  })

  test('one more than the limit is plain words', () => {
    const { session, doc } = target()
    pasteBlocks(doc, decodeCopied(own(MAX_MARKS_PER_BLOCK + 1), capabilities)!, 'a')
    const [id] = pasted(session)
    expect(marksOf(session.doc, id!)).toEqual([])
  })

  test('a lone line with thousands of marks pasted into the middle of a block is plain words too', () => {
    const { session, doc } = target('start end')
    session.createBlock('b', { kind: 'paragraph', text: 'second' }, null, { at: 'last' })
    session.closeGroup()
    const specs = decodeCopied(own(3000), capabilities)!
    const began = performance.now()
    pasteAcross(doc, { kind: 'range', from: { blockId: 'a', offset: 5 }, to: { blockId: 'b', offset: 3 } }, specs)
    expect(performance.now() - began).toBeLessThan(1500)
    expect(blockView(session.doc, 'a').text).toBe(`start${'ab'.repeat(3000)}ond`)
    expect(marksOf(session.doc, 'a')).toEqual([])
  })

  test('a lone line with a few marks keeps them when pasted into the middle of a block', () => {
    const { session, doc } = target('start end')
    session.createBlock('b', { kind: 'paragraph', text: 'second' }, null, { at: 'last' })
    session.closeGroup()
    pasteAcross(doc, { kind: 'range', from: { blockId: 'a', offset: 5 }, to: { blockId: 'b', offset: 3 } }, decodeCopied(own(3), capabilities)!)
    expect(marksOf(session.doc, 'a').map((mark) => [mark.name, mark.start, mark.end]).sort((x, y) => Number(x[1]) - Number(y[1]))).toEqual([
      ['italic', 5, 6],
      ['bold', 7, 8],
      ['italic', 9, 10],
    ])
    expect(session.undo()).toBe(true)
    expect(marksOf(session.doc, 'a')).toEqual([])
    expect(blockView(session.doc, 'a').text).toBe('start end')
  })
})
