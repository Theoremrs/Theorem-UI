import { act, createElement } from 'react'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import type { Node } from '@rustyreddb/browser'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  blockView,
  createBlock,
  createPage,
  outline,
  pageCapabilities,
} from '@theorem/automerge-editorjs'
import type { PageRoot, RegistrationLike } from '@theorem/automerge-editorjs'
import { closeEngineDocuments, openEngineDocument } from '@/components/notes/engine/document'
import type { EngineDocumentDeps } from '@/components/notes/engine/document'
import { editPageNote } from '@/components/notes/page/page-edit'
import registrationJson from '@/lib/pages/registry/blocks-registration.json'
import type { SyncScope } from '@/lib/sync'
import { toBase64 } from '@/lib/sync/base64'
import { pagesServer } from '@/lib/sync/automerge/test-pages'
import type { PagesServer } from '@/lib/sync/automerge/test-pages'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import { cleanup, render } from '../../../../test/blocks/render'
import { noteKey } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import { historyKey, readRevision, useRestoreRevision } from './history'
import type { EditPage } from './history'

test("a note's revisions are cached under note-history, not under the note", async () => {
  expect(historyKey('d1')).toEqual(['theorem', 'note-history', 'd1'])
  const client = new QueryClient()
  client.setQueryData(historyKey('d1'), [{ revision: 1 }])
  client.setQueryData(noteKey('d1'), { markdown: '' })
  await client.invalidateQueries({ queryKey: noteKey('d1') })
  expect(client.getQueryState(historyKey('d1'))?.isInvalidated).toBe(false)
  await client.invalidateQueries({ queryKey: historyKey('d1') })
  expect(client.getQueryState(historyKey('d1'))?.isInvalidated).toBe(true)
})

// SOURCING: bun:test over the in-memory Automerge Documents v2 fake (lib/sync/automerge/test-pages) and the device
// store page-edit.test uses, with `window.fetch` answered in process for the revision route. What these cases
// hold: a revision's page bytes are read only when the server sent them inline, and a page is restored through the
// hook as page operations that keep every block's id, never from the Markdown.
describe('a revision of a note', () => {
  const realFetch = window.fetch
  const page = (
    window as unknown as { happyDOM: { setURL: (url: string) => void } }
  ).happyDOM
  beforeAll(() => page.setURL('http://localhost:3000'))
  afterAll(() => page.setURL('about:blank'))
  afterEach(() => {
    window.fetch = realFetch
  })

  const answer = (body: unknown) => {
    const asked: string[] = []
    window.fetch = Object.assign(
      async (input: RequestInfo | URL) => {
        asked.push(String(input instanceof Request ? input.url : input))
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      },
      { preconnect: realFetch.preconnect },
    )
    return asked
  }

  test('carries the page bytes the server sent inline, and asks for that revision of that note', async () => {
    const bytes = A.save(createPage('author'))
    const asked = answer({
      revision: 7,
      markdown_projection: '# Old',
      snapshot: { canonical: { placement: 'inline', bytesBase64: toBase64(bytes) } },
    })
    const read = await readRevision('doc-1', 7)
    expect(read.revision).toBe(7)
    expect(read.markdown).toBe('# Old')
    expect(read.canonical).toEqual(bytes)
    expect(asked.some((url) => url.includes('doc-1') && url.includes('7'))).toBe(true)
  })

  test('has no page bytes when the server holds the snapshot elsewhere, or sent none', async () => {
    answer({
      revision: 2,
      markdown: 'text',
      snapshot: { canonical: { placement: 'artifact', bytesBase64: toBase64(new Uint8Array([1, 2, 3])) } },
    })
    expect(await readRevision('doc-1', 2)).toEqual({ revision: 2, markdown: 'text' })
    answer({ revision: 3, snapshot: { canonical: { placement: 'inline' } } })
    expect(await readRevision('doc-1', 3)).toEqual({ revision: 3, markdown: '' })
    answer({ revision: 4 })
    expect(await readRevision('doc-1', 4)).toEqual({ revision: 4, markdown: '' })
  })
})

describe('restoring a revision through the hook', () => {
  const DOCUMENT = 'note-history'
  const SCOPE: SyncScope = { account: 't1:p1', tenant: 't1' }
  const CAPABILITIES = pageCapabilities(registrationJson)

  function wiring(server: PagesServer): EngineDocumentDeps {
    const database = memoryDatabase(new Map<string, Node>())
    return {
      sync: {
        routes: server,
        store: (account) => createLocalStore({ directory: account, account, open: async () => database }),
        scope: async () => SCOPE,
      },
      registration: async () => registrationJson,
      csrfToken: async () => server.csrf,
    }
  }

  const original = () =>
    A.change(createPage('author'), (doc) => {
      createBlock(doc, 'h', { kind: 'heading', text: 'Plan', attrs: { level: 1 } }, null, { at: 'last' })
      createBlock(doc, 'p', { kind: 'paragraph', text: 'First' }, null, { at: 'last' })
      createBlock(doc, 'q', { kind: 'paragraph', text: 'Second' }, null, { at: 'last' })
    })

  const live = (page: PageRoot) =>
    outline(page).ordered.map(([id]) => `${id}:${blockView(page, id).text}`)

  /** A tiny component that exposes the hook's mutation. */
  async function mounted(client: QueryClient, edit: EditPage) {
    const seen: { current?: ReturnType<typeof useRestoreRevision> } = {}
    function Probe() {
      seen.current = useRestoreRevision(DOCUMENT, edit)
      return null
    }
    await render(
      createElement(QueryClientProvider, { client }, createElement(Probe)),
    )
    return seen as { current: ReturnType<typeof useRestoreRevision> }
  }

  afterEach(async () => {
    await closeEngineDocuments()
    await cleanup()
  })

  const noteOf = (canonical: Uint8Array | undefined) =>
    ({ documentId: DOCUMENT, canonical }) as unknown as Note

  test('a page comes back as page operations: every block under its own id, one undo step', async () => {
    const old = original()
    const server = pagesServer({ documentId: DOCUMENT, page: old })
    const deps = wiring(server)
    const editor = await openEngineDocument(DOCUMENT, deps)
    const holding = editor.retain()
    editor.session.batch('later edits', (s) => {
      s.insertText('h', 4, ' changed')
      s.trashBlock('q')
      s.createBlock('n', { kind: 'paragraph', text: 'new' }, null, { at: 'last' })
    })
    await editor.flush()
    expect(live(editor.session.doc)).not.toEqual(live(old))

    const client = new QueryClient()
    client.setQueryData(noteKey(DOCUMENT), noteOf(A.save(old)))
    const edit: EditPage = (id, label, run) => editPageNote(id, label, run, deps)
    const hook = await mounted(client, edit)
    await act(async () => {
      await hook.current.mutateAsync({ revision: 1, markdown: '', canonical: A.save(old) })
    })

    expect(live(editor.session.doc)).toEqual(live(old))
    // The block that was not in the revision is trashed, not gone: history only grows.
    expect(blockView(editor.session.doc, 'n').trashed).toBe(true)
    expect(server.textOf('q')).toBe('Second')
    editor.session.undo()
    expect(live(editor.session.doc)).toContain('h:Plan changed')
    holding()
  })

  test('a revision whose snapshot was not sent inline says it cannot be restored, and changes nothing', async () => {
    const old = original()
    const server = pagesServer({ documentId: DOCUMENT, page: old })
    const deps = wiring(server)
    const editor = await openEngineDocument(DOCUMENT, deps)
    editor.retain()
    const before = live(editor.session.doc)
    const client = new QueryClient()
    client.setQueryData(noteKey(DOCUMENT), noteOf(A.save(old)))
    let ran = 0
    const hook = await mounted(client, async (...args) => {
      ran += 1
      return editPageNote(args[0], args[1], args[2], deps)
    })
    let message = ''
    await act(async () => {
      await hook.current.mutateAsync({ revision: 1, markdown: '# Plan' }).catch((error: Error) => {
        message = error.message
      })
    })
    expect(message).toBe('This revision cannot be restored here.')
    expect(ran).toBe(0)
    expect(live(editor.session.doc)).toEqual(before)
  })

  test('a note that is not a page says it cannot be restored, and changes nothing', async () => {
    const client = new QueryClient()
    client.setQueryData(noteKey(DOCUMENT), noteOf(new Uint8Array([1, 2, 3, 4, 5])))
    let ran = 0
    const hook = await mounted(client, async () => {
      ran += 1
      return undefined as never
    })
    let message = ''
    await act(async () => {
      await hook.current
        .mutateAsync({ revision: 1, markdown: '# Plan', canonical: A.save(original()) })
        .catch((error: Error) => {
          message = error.message
        })
    })
    expect(message).toBe('This revision cannot be restored here.')
    expect(ran).toBe(0)
  })
})
