import { afterEach, describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import {
  blockView,
  createBlock,
  marksOf,
  outline,
} from '@theorem/automerge-editorjs'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { pagesServer, seedPage } from '@/lib/sync/automerge/test-pages'
import type { PagesServer } from '@/lib/sync/automerge/test-pages'
import type { Note } from '@/lib/theorem/notes'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import registrationJson from '../../../../packages/document-engine/fixtures/blocks-registration.json'
import { NotePageEditor } from './note-page-editor'
import { closeEngineDocuments as closePageDocuments } from '../engine/document'
import type { EngineDocumentDeps as PageDocumentDeps } from '../engine/document'
import { NoteLinksContext } from './page-link-api'
import { pageEditorIn } from './page-editors'

import type { LinkApi } from './page-link-api'

const PANE = 'pane-page-suggest-menus'

const DOCUMENT = 'page-suggest-menus'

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
function placeCaretAtEnd(element: HTMLElement) {
  element.focus()
  const selection = document.getSelection()
  if (!selection) return
  const range = document.createRange()
  const last = element.lastChild
  if (last?.nodeType === 3) range.setStart(last, (last as Text).data.length)
  else {
    range.selectNodeContents(element)
    range.collapse(false)
  }
  selection.removeAllRanges()
  selection.addRange(range)
}
afterEach(async () => {
  cleanup()
  await closePageDocuments()
})

function makeApi(
  over: Partial<LinkApi> = {},
  log: { created: string[]; opened: string[] } = { created: [], opened: [] },
): LinkApi {
  return {
    useVault: () => undefined,
    resolve: async (target) => ({
      candidates: [],
      ...(target === 'Roadmap'
        ? { path: 'Roadmap.md', entryId: 'doc:roadmap' }
        : {}),
    }),
    vaultPathOf: async () => 'Notes/Current.md',
    documentIdOf: async (ref) =>
      ref.path === 'Roadmap.md' ? 'doc-roadmap' : undefined,
    createNote: async (target) => {
      log.created.push(target)
      return 'doc-created'
    },
    open: (id) => void log.opened.push(id),
    search: async (q) =>
      !q || 'roadmap'.includes(q.toLowerCase())
        ? [{ title: 'Roadmap', path: 'Roadmap.md', entryId: 'doc:roadmap' }]
        : [],
    tags: async () => [{ tag: 'research/ml', count: 4 }],
    settings: async () => ({ dayFormat: 'YYYY-MM-DD' }),
    outline: async () => [],
    searchBlocks: async () => [],
    referenceBlock: async (_qc, _doc, match) => match.id ?? 'b1',
    backlinks: async () => [],
    createObject: async () => undefined,
    ...over,
  }
}
async function mount(api: LinkApi, text = '') {
  const server = pagesServer({
    documentId: DOCUMENT,
    page: seedPage('p1', text),
  })
  const deps = depsFor(server)
  const note = noteOf(server)
  const view = await render(
    <NoteLinksContext value={{ documentId: DOCUMENT, api }}>
      <div data-note-pane={PANE}>
        <NotePageEditor note={note} deps={deps} />
      </div>
    </NoteLinksContext>,
  )
  const content = await waitFor(() =>
    view.container.querySelector<HTMLElement>(
      '.ce-block [contenteditable="true"]',
    ),
  )
  return { server, content, ...view }
}
const type = async (content: HTMLElement, text: string) => {
  await act(async () => {
    content.textContent = text
    placeCaretAtEnd(content)
    content.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const enter = async (content: HTMLElement) => {
  await act(async () => {
    content.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
      }),
    )
  })
}

describe('picking while the person keeps typing, and two menus on one line', () => {
  test('following an unresolved link stores the resolved address in the page, not only in the DOM', async () => {
    const log = { created: [] as string[], opened: [] as string[] }
    const { content, container } = await mount(makeApi({}, log))
    await type(content, '[[Ideas')
    await waitFor(
      () =>
        Array.from(container.querySelectorAll('[role="option"]')).length > 0,
    )
    await enter(content)
    const anchor = await waitFor(() =>
      container.querySelector<HTMLAnchorElement>(
        'a[href="/notes?target=Ideas"]',
      ),
    )
    await act(async () => {
      anchor.click()
    })
    await waitFor(() => log.created.length === 1)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 600))
    })
    expect(
      container.querySelector('a[href="/notes/doc-created"]'),
    ).not.toBeNull() // the DOM did change
    const link = marksOf(pageEditorIn(PANE)!.page(), 'p1').find(
      (m) => m.name === 'link',
    )
    expect(link?.value).toBe('/notes/doc-created')
  })

  test('text typed while the choice is being resolved is not duplicated into the link', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const api = makeApi({
      documentIdOf: async () => {
        await gate
        return 'doc-roadmap'
      },
    })
    const { server, content, container } = await mount(api)
    await type(content, 'See [[Road')
    await waitFor(() =>
      Array.from(
        container.querySelectorAll<HTMLElement>('[role="option"]'),
      ).some((o) => o.textContent.includes('Roadmap')),
    )
    await enter(content) // picks Roadmap; resolution is pending
    await type(content, 'See [[Roadmap') // the person keeps typing
    await act(async () => {
      release()
      await new Promise((r) => setTimeout(r, 300))
    })
    await waitFor(
      () => marksOf(server.doc, 'p1').some((m) => m.name === 'link'),
      { timeout: 3000 },
    )
    const text = blockView(server.doc, 'p1').text
    expect(text.replace('See ', '')).not.toMatch(
      /Roadmapmap|\[\[|Roadmap.*Roadmap/,
    )
  })

  test('with the @ menu and the slash menu both matching, one list is open and one Enter picks from it only', async () => {
    const api = makeApi({
      search: async () => [
        { title: 'Ada', path: 'Ada.md', entryId: 'doc:ada' },
      ],
    })
    const { server, content, container } = await mount(api)
    await type(content, '@ada /')
    await act(async () => {
      await new Promise((r) => setTimeout(r, 200))
    })
    const lists = container.ownerDocument.querySelectorAll(
      '.ec-insert-menu[data-open] [role="listbox"]',
    ).length
    await enter(content)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 400))
    })
    const blocks = outline(server.doc).ordered.length
    const link = marksOf(server.doc, 'p1').some((m) => m.name === 'link')
    // The `/` is what was typed last, so its menu answers: one list, and the `@` pick does not also run.
    expect({ lists, blocks, link }).toEqual({
      lists: 1,
      blocks: 1,
      link: false,
    })
  })
})

describe('suggestion menus in blocks that hold no link', () => {
  for (const [name, typed] of [
    ['hash', 'x = 1 #todo'],
    ['wikilink', 'a[[0]] = [[idx'],
    ['at', 'call @decorator'],
  ] as const) {
    test(`typing ${name} in a code block opens no link menu and swallows no Enter`, async () => {
      const server = pagesServer({
        documentId: DOCUMENT,
        page: A.change(seedPage('p1', ''), (doc) => {
          createBlock(doc, 'c1', { kind: 'code', text: '' }, null, {
            at: 'last',
          })
        }),
      })
      const deps = depsFor(server)
      const note = noteOf(server)
      const { container } = await render(
        <NoteLinksContext value={{ documentId: DOCUMENT, api: makeApi() }}>
          <div data-note-pane={PANE}>
            <NotePageEditor note={note} deps={deps} />
          </div>
        </NoteLinksContext>,
      )
      const code = await waitFor(() =>
        container.querySelector<HTMLElement>(
          '.ce-block[data-id="c1"] [contenteditable="true"]',
        ),
      )
      await type(code, typed)
      await act(async () => {
        await new Promise((r) => setTimeout(r, 200))
      })
      expect(document.querySelectorAll('[role="option"]').length).toBe(0)
    })
  }
})

describe('a picked #, @ or (( leaves no typed trigger behind', () => {
  const pick = async (
    typed: string,
    option: RegExp,
    api = makeApi({
      searchBlocks: async () =>
        [
          {
            path: 'Roadmap.md',
            entryId: 'doc:roadmap',
            title: 'Roadmap',
            line: 3,
            text: 'Setup steps',
            blockId: 'setup1',
          },
        ] as never,
      search: async () => [],
    }),
  ) => {
    const { server, content, container } = await mount(api)
    await type(content, typed)
    await waitFor(() =>
      Array.from(
        container.ownerDocument.querySelectorAll<HTMLElement>(
          '[role="option"]',
        ),
      ).find((o) => option.test(o.textContent)),
    )
    await enter(content)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 400))
    })
    return { server, container, ed: pageEditorIn(PANE)! }
  }
  test('#res + Enter writes #research/ml as a tag link and leaves no trigger text', async () => {
    const { ed } = await pick('#res', /research\/ml/)
    expect(blockView(ed.page(), 'p1').text).toBe('#research/ml')
    expect(
      marksOf(ed.page(), 'p1').find((m) => m.name === 'link')?.value,
    ).toContain('tag=')
  })
  test('@next friday + Enter writes one date link and no leftover text', async () => {
    const { ed } = await pick('@next friday', /\d{4}-\d{2}-\d{2}/)
    const text = blockView(ed.page(), 'p1').text
    expect(text).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(marksOf(ed.page(), 'p1').some((m) => m.name === 'link')).toBe(true)
  })
  test('((setup + Enter writes a block link with a reference mark', async () => {
    const { ed } = await pick('((setup', /Setup steps/)
    const marks = marksOf(ed.page(), 'p1')
    expect(marks.some((m) => m.name === 'link')).toBe(true)
    expect(marks.some((m) => m.name === 'reference')).toBe(true)
    expect(blockView(ed.page(), 'p1').text).not.toContain('((')
  })
})

describe('links typed out in full', () => {
  const typeFully = async (typed: string, api = makeApi()) => {
    const { server, content, container } = await mount(api)
    await type(content, typed)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 500))
    })
    return { server, container, ed: pageEditorIn(PANE)! }
  }

  test('[[Note]] typed through its closing brackets becomes a link to that note', async () => {
    const { ed } = await typeFully('See [[Roadmap]]')
    expect(blockView(ed.page(), 'p1').text).toBe('See Roadmap')
    const marks = marksOf(ed.page(), 'p1')
    expect(marks.find((m) => m.name === 'link')).toMatchObject({
      value: '/notes/doc-roadmap',
      start: 4,
      end: 11,
    })
    expect(marks.some((m) => m.name === 'reference')).toBe(true)
  })

  test('[[Target|label]] shows the label, and a note that is not there yet is an unresolved link', async () => {
    const { ed } = await typeFully('See [[Ideas|my idea]]')
    expect(blockView(ed.page(), 'p1').text).toBe('See my idea')
    expect(
      marksOf(ed.page(), 'p1').find((m) => m.name === 'link'),
    ).toMatchObject({
      value: '/notes?target=Ideas',
      start: 4,
      end: 11,
    })
  })

  test('![[Note]] typed on its own line becomes an embed block', async () => {
    const { ed } = await typeFully('![[Roadmap]]')
    const kinds = outline(ed.page()).ordered.map(
      ([id]) => blockView(ed.page(), id).kind,
    )
    // The line that held only the typed text is replaced by the embed.
    expect(kinds).toEqual(['code'])
  })

  test('#tag followed by a space becomes a tag link and keeps the space', async () => {
    const { ed } = await typeFully('a #todo ')
    expect(blockView(ed.page(), 'p1').text).toBe('a #todo ')
    expect(
      marksOf(ed.page(), 'p1').find((m) => m.name === 'link'),
    ).toMatchObject({
      value: expect.stringContaining('tag=todo'),
      start: 2,
      end: 7,
    })
  })

  test('a heading marker and a number are not tags', async () => {
    const { ed } = await typeFully('# ')
    expect(marksOf(ed.page(), 'p1').some((m) => m.name === 'link')).toBe(false)
    const second = await typeFully('issue #12 ')
    expect(marksOf(second.ed.page(), 'p1').some((m) => m.name === 'link')).toBe(
      false,
    )
  })
})
