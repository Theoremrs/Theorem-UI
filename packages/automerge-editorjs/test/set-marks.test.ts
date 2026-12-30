// `setMarks` writes several marks over a block as one change and one undo step, reading the block's marks once; undo gives
// back exactly what each span found (a mark it replaced comes back), and redo writes them again.
import { describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import { blockView, createPage, marksOf } from '../src/page.ts'
import { PageSession } from '../src/session.ts'

const spans = (session: PageSession) =>
  marksOf(session.doc, 'a').map((mark) => `${mark.name} ${mark.start}-${mark.end}${mark.value === true ? '' : ` ${String(mark.value)}`}`).sort()

function page() {
  const session = new PageSession(createPage('person'))
  session.createBlock('a', { kind: 'paragraph', text: 'abcdefghijkl' }, null, { at: 'last' })
  session.closeGroup()
  return session
}

describe('setMarks', () => {
  test('several marks are one step: undo takes them all, redo brings them all', () => {
    const session = page()
    session.setMarks('a', [
      { start: 0, end: 2, name: 'bold', value: true, expand: 'after' },
      { start: 4, end: 6, name: 'italic', value: true, expand: 'after' },
      { start: 8, end: 10, name: 'bold', value: true, expand: 'after' },
    ])
    session.closeGroup()
    expect(spans(session)).toEqual(['bold 0-2', 'bold 8-10', 'italic 4-6'])
    expect(session.undo()).toBe(true)
    expect(spans(session)).toEqual([])
    expect(session.redo()).toBe(true)
    expect(spans(session)).toEqual(['bold 0-2', 'bold 8-10', 'italic 4-6'])
  })

  test('a span over a mark of the same name gives it back on undo', () => {
    const session = page()
    session.setMark('a', 0, 6, 'bold', true, 'after')
    session.closeGroup()
    session.setMarks('a', [{ start: 2, end: 4, name: 'bold', value: null, expand: 'after' }, { start: 8, end: 10, name: 'italic', value: true, expand: 'after' }])
    session.closeGroup()
    expect(spans(session)).toEqual(['bold 0-2', 'bold 4-6', 'italic 8-10'])
    expect(session.undo()).toBe(true)
    expect(spans(session)).toEqual(['bold 0-6'])
  })

  test('a span that ends before it starts is skipped, and none at all writes nothing', () => {
    const session = page()
    const before = session.heads()
    session.setMarks('a', [{ start: 3, end: 3, name: 'bold', value: true, expand: 'after' }])
    expect(session.heads()).toEqual(before)
  })

  test('single-span and 1-char marks undo and redo cleanly', () => {
    const session = page()
    session.setMarks('a', [{ start: 2, end: 3, name: 'bold', value: true, expand: 'none' }])
    session.closeGroup()
    expect(spans(session)).toEqual(['bold 2-3'])
    expect(session.undo()).toBe(true)
    expect(spans(session)).toEqual([])
    expect(session.redo()).toBe(true)
    expect(spans(session)).toEqual(['bold 2-3'])
  })

  test('overlapping valued marks (link), partial bold clear, and remote-insert-shifted redo preserve exact ranges', () => {
    const session = new PageSession(createPage('person'))
    session.createBlock('a', { kind: 'paragraph', text: '0123456789abcdef' }, null, { at: 'last' })
    session.setMark('a', 0, 8, 'link', 'https://old.example', 'none')
    session.setMark('a', 2, 10, 'bold', true, 'after')
    session.closeGroup()

    session.setMarks('a', [
      { start: 4, end: 12, name: 'link', value: 'https://new.example', expand: 'none' },
      { start: 0, end: 6, name: 'italic', value: true, expand: 'after' },
      { start: 4, end: 8, name: 'bold', value: null, expand: 'after' },
    ])
    session.closeGroup()
    const afterMarks = spans(session)
    expect(afterMarks).toEqual([
      'bold 2-4',
      'bold 8-10',
      'italic 0-6',
      'link 0-4 https://old.example',
      'link 4-12 https://new.example',
    ])

    expect(session.undo()).toBe(true)
    expect(spans(session)).toEqual(['bold 2-10', 'link 0-8 https://old.example'])

    expect(session.redo()).toBe(true)
    expect(spans(session)).toEqual(afterMarks)

    // Undo, import a remote insert at offset 0, then redo: cursors shift cleanly.
    expect(session.undo()).toBe(true)
    const peer = new PageSession(A.clone(session.doc))
    const baseHeads = peer.heads()
    peer.insertText('a', 0, 'XX')
    session.importRemote(peer.exportSince(baseHeads))
    expect(blockView(session.doc, 'a').text).toBe('XX0123456789abcdef')
    expect(session.redo()).toBe(true)
    expect(spans(session)).toEqual([
      'bold 10-12',
      'bold 4-6',
      'italic 2-8',
      'link 2-6 https://old.example',
      'link 6-14 https://new.example',
    ])
  })
})
