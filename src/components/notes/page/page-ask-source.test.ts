import { describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import {
  createBlock,
  createPage,
  PageSession,
} from '@theorem/automerge-editorjs'
import { pagesServer } from '@/lib/sync/automerge/test-pages'
import {
  askRangeResolver,
  askTextOf,
  matchesAskSnapshot,
} from './page-ask-marks'

const DOCUMENT = 'page-asks'

describe('a Page Ask source', () => {
  const sourcePage = () =>
    A.change(createPage('seed'), (doc) => {
      for (const id of ['first', 'second'])
        createBlock(
          doc,
          id,
          { kind: 'paragraph', text: 'A 🦊 and a 🦊' },
          null,
          { at: 'last' },
        )
    })

  test('follows the selected emoji when the block moves and text before it changes', () => {
    const session = new PageSession(sourcePage())
    const source = {
      heads: A.getHeads(session.doc),
      passage: { from: 2, to: 4 },
    }
    session.moveBlock('first', null, { at: 'after', block: 'second' })
    session.insertText('first', 2, 'little ')
    const current = askTextOf(session.doc)
    const resolve = askRangeResolver(session, current, source)
    const from = current.spans[1]!.start + 'A little '.length
    expect(resolve?.({ exact: '🦊' })).toEqual({ from, to: from + 2 })
  })

  test('an ambiguous quote needs context from the original selection, even after a duplicate is deleted', () => {
    const session = new PageSession(sourcePage())
    const source = {
      heads: A.getHeads(session.doc),
      passage: { from: 0, to: 'A 🦊 and a 🦊'.length },
    }
    session.deleteText('first', 2, 2)
    const current = askTextOf(session.doc)
    const resolve = askRangeResolver(session, current, source)
    expect(resolve?.({ exact: '🦊' })).toBeUndefined()
    expect(resolve?.({ exact: '🦊', prefix: ' and a ' })).toEqual({
      from: 9,
      to: 11,
    })
    expect(
      askRangeResolver(session, current, {
        ...source,
        passage: { from: 2, to: 4 },
      })?.({ exact: 'and' }),
    ).toBeUndefined()
  })

  test('retyping an identical character inside one block invalidates the quoted range', () => {
    const session = new PageSession(sourcePage())
    const original = askTextOf(session.doc)
    const source = {
      heads: A.getHeads(session.doc),
      passage: { from: 0, to: original.spans[0]!.end },
    }
    const quote = {
      exact: original.fullText.slice(source.passage.from, source.passage.to),
    }
    expect(askRangeResolver(session, original, source)?.(quote)).toEqual(
      source.passage,
    )
    session.deleteText('first', 5, 1)
    session.insertText('first', 5, 'a')
    const current = askTextOf(session.doc)
    expect(current.fullText).toBe(original.fullText)
    expect(askRangeResolver(session, current, source)?.(quote)).toBeUndefined()
  })

  test('matches only the cited canonical heads, even if another revision has the same Markdown', async () => {
    const original = sourcePage()
    const server = pagesServer({ documentId: DOCUMENT, page: original })
    const source = { heads: A.getHeads(original), passage: { from: 2, to: 4 } }
    const snapshot = await server.snapshot({
      documentId: DOCUMENT,
      schema: 'theorem-document/2',
    })
    expect(matchesAskSnapshot(DOCUMENT, source, snapshot)).toBe(true)
    const session = new PageSession(original)
    session.moveBlock('first', null, { at: 'after', block: 'second' })
    const changed = await pagesServer({
      documentId: DOCUMENT,
      page: session.doc,
    }).snapshot({ documentId: DOCUMENT, schema: 'theorem-document/2' })
    expect(changed.markdownProjection).toBe(snapshot.markdownProjection)
    expect(matchesAskSnapshot(DOCUMENT, source, changed)).toBe(false)
  })
})
