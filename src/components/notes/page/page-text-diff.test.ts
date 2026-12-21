// SOURCING: ./page-text-diff, read against a page session as the editor holds it.
import { describe, expect, test } from 'bun:test'
import { PageSession, blockView, createBlock, createPage, marksOf, setMark } from '@theorem/automerge-editorjs'
import * as A from '@automerge/automerge'
import { textDiff, writeTextDiff } from './page-text-diff'

describe('writing a text by its difference', () => {
  test('only the stretch that differs is named', () => {
    expect(textDiff('{"view":"table","pin":false}', '{"view":"board","pin":false}')).toEqual({
      at: 9,
      remove: 5,
      insert: 'board',
    })
    expect(textDiff('same', 'same')).toEqual({ at: 4, remove: 0, insert: '' })
    expect(textDiff('', 'new')).toEqual({ at: 0, remove: 0, insert: 'new' })
    expect(textDiff('old', '')).toEqual({ at: 0, remove: 3, insert: '' })
  })

  test('the characters either side keep their marks, and text typed elsewhere in the block stays', () => {
    const page = A.change(createPage('seed'), (doc) => {
      createBlock(doc, 'b', { kind: 'paragraph', text: 'aa table zz' }, null, { at: 'last' })
      setMark(doc, 'b', 0, 2, 'bold', true, 'after')
    })
    const session = new PageSession(page)
    expect(writeTextDiff(session, 'b', 'aa table zz', 'aa board zz')).toBe(true)
    expect(blockView(session.doc, 'b').text).toBe('aa board zz')
    expect(marksOf(session.doc, 'b')).toContainEqual({ name: 'bold', value: true, start: 0, end: 2 })
    expect(writeTextDiff(session, 'b', 'aa board zz', 'aa board zz')).toBe(false)
  })
})
