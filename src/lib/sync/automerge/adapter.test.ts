// SOURCING: the page_wire Rust fixture and Documents v2 sync adapter.
import { readFileSync } from 'node:fs'
import { expect, test } from 'bun:test'
import {
  PageSession,
  blockView,
  loadPage,
  marksOf,
} from '@theorem/automerge-editorjs'
import { fromBase64, toBase64 } from '../base64'
import { createDocumentTransport } from '../document-transport'
import { createPageAdapter, pageCursor } from './adapter'

const bytes = new Uint8Array(
  readFileSync(
    new URL(
      '../../../../packages/automerge-editorjs/test/fixtures/rust-page.am',
      import.meta.url,
    ),
  ),
)

function open(actor: string) {
  const session = new PageSession(loadPage(bytes, actor))
  const unused = async (): Promise<never> => {
    throw new Error('local page operations must not contact the server')
  }
  const transport = createDocumentTransport({
    documentId: 'note',
    schema: 'theorem-document/2',
    routes: { updates: unused, snapshot: unused, transact: unused },
    csrf: unused,
    cursorOf: pageCursor,
  })
  const adapter = createPageAdapter(
    { scope: { tenant: 't', account: 't:a' }, recordId: 'note', session },
    transport,
  )
  return { adapter, session }
}

test('a frozen delivery advances only to the heads of the saved edit', async () => {
  const { adapter, session } = open('editor')
  const peer = open('reader')
  const cursor = pageCursor(bytes)
  const marks = marksOf(session.doc, 'a')
  session.insertText('a', 6, ' saved')
  const kept = await adapter.pending(cursor)
  session.insertText('a', 12, ' pending')
  const frozen = await adapter.delivery!(
    toBase64(bytes),
    [kept.payload],
    cursor,
  )
  expect(frozen.cursorAfter).toBe(kept.cursorAfter)
  expect(frozen.cursorAfter).not.toBe(adapter.cursor())

  const delta = fromBase64(frozen.payload)
  await peer.adapter.applyRemote(delta)
  await peer.adapter.applyRemote(delta)
  expect(peer.adapter.cursor()).toBe(kept.cursorAfter)
  expect(blockView(peer.session.doc, 'a').text).toBe('alpha! saved')
  expect(marksOf(peer.session.doc, 'a')).toEqual(marks)

  const pending = await adapter.pending(kept.cursorAfter)
  await peer.adapter.applyRemote(fromBase64(pending.payload))
  expect(blockView(peer.session.doc, 'a').text).toBe('alpha! saved pending')
  expect(peer.adapter.cursor()).toBe(adapter.cursor())
})

test('an editor missing a peer change cannot export past its cursor', async () => {
  const author = open('author')
  author.session.insertText('a', 6, ' remote')
  const other = open('other')
  await expect(
    other.adapter.pending(author.adapter.cursor()),
  ).rejects.toMatchObject({
    code: 'document_behind_cursor',
  })
})
