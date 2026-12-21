// SOURCING: bun:test over the real mounted NotePageEditor and its Editorcn actions; the saved queries the
// picker lists are put in the render harness's query cache, where useSavedViews reads them.
import { afterEach, describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import { blockView, createBlock, outline } from '@theorem/automerge-editorjs'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { pagesServer, seedPage } from '@/lib/sync/automerge/test-pages'
import type { PagesServer } from '@/lib/sync/automerge/test-pages'
import { EMBED_LANGUAGE, parseEmbed } from '@/lib/theorem/embeds'
import type { Note } from '@/lib/theorem/notes'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import registrationJson from '../../../../packages/document-engine/fixtures/blocks-registration.json'
import { NotePageEditor } from './note-page-editor'
import { closeEngineDocuments as closePageDocuments } from '../engine/document'
import type { EngineDocumentDeps as PageDocumentDeps } from '../engine/document'
import { pageEditorIn } from './page-editors'
import type { PageEditor } from './page-editors'

const DOCUMENT = 'page-embed-actions'
const PANE = 'pane-page-embeds'
const VIEWS_KEY = ['theorem', 'objects', 'views']

afterEach(async () => {
  cleanup()
  await closePageDocuments()
})

function depsFor(server: PagesServer): PageDocumentDeps {
  const database = memoryDatabase(new Map())
  return {
    sync: {
      routes: server,
      store: (account) =>
        createLocalStore({
          directory: account,
          account,
          open: async () => database,
        }),
      scope: async () => ({ account: 't1:p1', tenant: 't1' }),
    },
    registration: async () => registrationJson,
    csrfToken: async () => server.csrf,
  }
}
function noteOf(server: PagesServer): Note {
  return {
    documentId: DOCUMENT,
    title: 'Note',
    markdown: '',
    savedMarkdown: '',
    revision: { position: 1n, contentDigest: 'sha256:x' },
    canonical: A.save(server.doc),
    documentKind: 'authored',
    editable: true,
    origin: { kind: 'user_authored' } as Note['origin'],
    retired: false,
  }
}

async function mount(text: string) {
  const server = pagesServer({
    documentId: DOCUMENT,
    page: A.change(seedPage('p1', text), (doc) => {
      createBlock(doc, 'p2', { kind: 'paragraph', text: 'After' }, null, {
        at: 'last',
      })
    }),
  })
  const view = await render(
    <div data-note-pane={PANE}>
      <NotePageEditor note={noteOf(server)} deps={depsFor(server)} />
    </div>,
  )
  const query = {
    scope: 'all',
    classes: [],
    search: '',
    sort: 'updated',
    layout: 'table',
  }
  view.queryClient.setQueryData(VIEWS_KEY, [
    { id: 'v1', title: 'Open tasks', query },
    { id: 'v2', title: 'Reading list', query },
  ])
  await waitFor(() => pageEditorIn(PANE))
  return { server, editor: pageEditorIn(PANE)!, ...view }
}

const insertAt = (
  editor: ReturnType<typeof pageEditorIn> & object,
  action: string,
  offset = 1,
) =>
  editor.controller.execute({
    action,
    target: {
      kind: 'caret',
      documentId: DOCUMENT,
      revision: editor.controller.getState().revision,
      unit: 'utf16',
      at: { blockId: 'p1', offset },
    },
    args: { trigger: { start: 0, end: offset } },
  })

const option = (label: string) =>
  Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find(
    (el) => el.textContent.includes(label),
  )

const shape = (editor: PageEditor) =>
  outline(editor.page()).ordered.map(([id]) => {
    const view = blockView(editor.page(), id)
    return [view.kind, view.text] as const
  })

describe('inserting a saved query from the insert menu', () => {
  test('the picked query replaces the empty line, the typed / goes with it, and one undo brings both back', async () => {
    const { editor } = await mount('/')
    let result: Awaited<ReturnType<typeof insertAt>> | undefined
    const running = act(async () => {
      result = await insertAt(editor, 'insert:saved-query')
    })
    const pick = await waitFor(() => option('Open tasks'))
    await act(async () => {
      pick.click()
    })
    await running
    expect(result?.status).toBe('accepted')
    const blocks = shape(editor)
    expect(blocks.map(([kind]) => kind)).toEqual(['code', 'paragraph'])
    const embed = blockView(
      editor.page(),
      outline(editor.page()).ordered[0]![0],
    )
    expect(embed.attrs.language).toBe(EMBED_LANGUAGE)
    expect(parseEmbed(embed.text)).toMatchObject({
      kind: 'query',
      id: 'v1',
      title: 'Open tasks',
    })

    await act(async () => {
      await editor.controller.execute({ action: 'history:undo', target: null })
    })
    expect(shape(editor)).toEqual([
      ['paragraph', '/'],
      ['paragraph', 'After'],
    ])
  })

  test('a picker that is closed adds nothing and leaves the line as it was', async () => {
    const { editor } = await mount('/')
    let result: Awaited<ReturnType<typeof insertAt>> | undefined
    const running = act(async () => {
      result = await insertAt(editor, 'insert:saved-query')
    })
    await waitFor(() => option('Open tasks'))
    const close = await waitFor(() =>
      document.querySelector<HTMLElement>(
        '[role="dialog"] [data-slot="dialog-close"]',
      ),
    )
    await act(async () => {
      close.click()
    })
    await running
    expect(result).toMatchObject({ status: 'refused', code: 'cancelled' })
    expect(shape(editor)).toEqual([
      ['paragraph', '/'],
      ['paragraph', 'After'],
    ])
  })

  test('a second insert while a picker is open settles the first instead of leaving it waiting', async () => {
    const { editor } = await mount('/')
    let first: Awaited<ReturnType<typeof insertAt>> | undefined
    const firstRun = act(async () => {
      first = await insertAt(editor, 'insert:saved-query')
    })
    await waitFor(() => option('Open tasks'))
    const secondRun = act(async () => {
      void insertAt(editor, 'insert:note-embed')
      await new Promise((resolve) => setTimeout(resolve, 50))
    })
    await secondRun
    await firstRun
    expect(first).toMatchObject({ status: 'refused', code: 'cancelled' })
  })
})
