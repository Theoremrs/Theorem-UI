// SOURCING: bun:test mounting the real NotePageEditor in the CRM's router harness (components/crm/test-harness)
// with window.fetch as the in-memory register fixture (components/crm/fixture), as the collection block's
// own test does; the page itself is served by the sync test server.
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from 'bun:test'
import * as A from '@automerge/automerge'
import { blockView, createBlock, outline } from '@theorem/automerge-editorjs'
import { act } from 'react'
import {
  buttonNamed,
  cleanup,
  click,
  waitFor,
} from '../../../../test/blocks/render'
import {
  createFixtureServer,
  fixtureFetch,
  FIXTURE_TYPE,
} from '@/components/crm/fixture'
import { mountAt } from '@/components/crm/test-harness'
import { pagesServer, seedPage } from '@/lib/sync/automerge/test-pages'
import type { PagesServer } from '@/lib/sync/automerge/test-pages'
import { EMBED_LANGUAGE, parseEmbed } from '@/lib/theorem/embeds'
import type { EmbedRef } from '@/lib/theorem/embeds'
import type { Note } from '@/lib/theorem/notes'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import registrationJson from '../../../../packages/document-engine/fixtures/blocks-registration.json'
import { NotePageEditor } from './note-page-editor'
import { closeEngineDocuments as closePageDocuments } from '../engine/document'
import type { EngineDocumentDeps as PageDocumentDeps } from '../engine/document'
import { pageEditorIn } from './page-editors'

const DOCUMENT = 'page-collection'
const PANE = 'pane-page-collection'

const origin = window as unknown as {
  happyDOM: { setURL: (url: string) => void }
}
beforeAll(() => origin.happyDOM.setURL('http://localhost:3000/'))
afterAll(() => origin.happyDOM.setURL('about:blank'))

const realFetch = window.fetch
beforeEach(() => {
  window.fetch = fixtureFetch(createFixtureServer())
})
afterEach(async () => {
  await cleanup()
  await closePageDocuments()
  window.fetch = realFetch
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

const PEOPLE: EmbedRef = {
  kind: 'collection',
  id: `class:${FIXTURE_TYPE.person}`,
  block: 'block:people',
  v: 1,
  settings: { view: 'table', mode: 'live' },
}

async function mountPage(page: ReturnType<typeof seedPage>) {
  const server = pagesServer({ documentId: DOCUMENT, page })
  const view = await mountAt('/', () => (
    <div data-note-pane={PANE}>
      <NotePageEditor note={noteOf(server)} deps={depsFor(server)} />
    </div>
  ))
  await waitFor(() => pageEditorIn(PANE))
  return { server, editor: pageEditorIn(PANE)!, ...view }
}

const withEmbed = (embed: EmbedRef) =>
  A.change(seedPage('p1', 'Before'), (doc) => {
    createBlock(
      doc,
      'e1',
      {
        kind: 'code',
        text: JSON.stringify(embed),
        attrs: { language: EMBED_LANGUAGE },
      },
      null,
      { at: 'last' },
    )
  })

const embedOf = (editor: NonNullable<ReturnType<typeof pageEditorIn>>) =>
  parseEmbed(blockView(editor.page(), 'e1').text)

describe('a collection in a note', () => {
  test('the view buttons and pinning are written back into the block, and only there', async () => {
    const { editor, container } = await mountPage(withEmbed(PEOPLE))
    const block = () => container.querySelector('[data-collection-block]')!
    await waitFor(() => block().textContent.includes('Noor'))

    await click(buttonNamed(block(), 'Gallery')!)
    await waitFor(() => embedOf(editor)?.settings?.view === 'gallery')
    expect(embedOf(editor)).toMatchObject({
      kind: 'collection',
      id: PEOPLE.id,
      settings: { view: 'gallery' },
    })

    await click(buttonNamed(block(), 'Pinned')!)
    await waitFor(() => embedOf(editor)?.settings?.mode === 'pinned')
    const pinned = embedOf(editor)!.settings as {
      view: string
      pinned: { rows: Array<{ title: string }> }
    }
    expect(pinned.view).toBe('gallery')
    expect(pinned.pinned.rows.map((row) => row.title)).toContain('Noor')
    expect(blockView(editor.page(), 'p1').text).toBe('Before')

    await click(buttonNamed(block(), 'Live')!)
    await waitFor(() => embedOf(editor)?.settings?.mode === 'live')
    expect('pinned' in embedOf(editor)!.settings!).toBe(false)
  })

  test("a collection from the insert menu is written as the note's block, one undo step", async () => {
    const { editor } = await mountPage(
      A.change(seedPage('p1', '/'), (doc) => {
        createBlock(doc, 'p2', { kind: 'paragraph', text: 'After' }, null, {
          at: 'last',
        })
      }),
    )
    let result:
      Awaited<ReturnType<typeof editor.controller.execute>> | undefined
    const running = act(async () => {
      result = await editor.controller.execute({
        action: 'insert:collection-kanban',
        target: {
          kind: 'caret',
          documentId: DOCUMENT,
          revision: editor.controller.getState().revision,
          unit: 'utf16',
          at: { blockId: 'p1', offset: 1 },
        },
        args: { trigger: { start: 0, end: 1 } },
      })
    })
    const choice = await waitFor(() =>
      Array.from(
        document.querySelectorAll<HTMLElement>('[role="option"]'),
      ).find((el) => el.textContent.includes('People')),
    )
    await act(async () => {
      choice.click()
    })
    await running
    expect(result?.status).toBe('accepted')
    const blocks = outline(editor.page()).ordered.map(([id]) =>
      blockView(editor.page(), id),
    )
    expect(blocks.map((b) => b.kind)).toEqual(['code', 'paragraph'])
    expect(parseEmbed(blocks[0]!.text)).toMatchObject({
      kind: 'collection',
      id: PEOPLE.id,
      settings: { view: 'kanban', mode: 'live' },
    })
    await act(async () => {
      await editor.controller.execute({ action: 'history:undo', target: null })
    })
    expect(
      outline(editor.page()).ordered.map(
        ([id]) => blockView(editor.page(), id).text,
      ),
    ).toEqual(['/', 'After'])
  })
})
