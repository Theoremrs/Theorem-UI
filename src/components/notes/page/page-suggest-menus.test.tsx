import { afterEach, describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import {
  blockView,
  createBlock,
  marksOf,
  outline,
  setMark,
} from '@theorem/automerge-editorjs'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { pagesServer, seedPage } from '@/lib/sync/automerge/test-pages'
import type { PagesServer } from '@/lib/sync/automerge/test-pages'
import type { Note } from '@/lib/theorem/notes'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import registrationJson from '../../../../src/lib/pages/registry/blocks-registration.json'
import { NotePageEditor } from './note-page-editor'
import { closeEngineDocuments as closePageDocuments } from '../engine/document'
import type { EngineDocumentDeps as PageDocumentDeps } from '../engine/document'
import { NoteLinksContext } from './page-link-api'
import { pageEditorIn } from './page-editors'
import { recordKeys } from '../../records/queries'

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
    referenceBlock: async (_doc, match) => match.id ?? 'b1',
    backlinks: async () => [],
    createObject: async () => undefined,
    ...over,
  }
}
async function mount(
  api: LinkApi,
  text = '',
  page: ReturnType<typeof seedPage> = seedPage('p1', text),
) {
  const server = pagesServer({ documentId: DOCUMENT, page })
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

  test.each([
    {
      name: 'a removed query leaves replacement prose and another copy of the query alone',
      edited: 'Keep [[Road here. Pick something else.',
      expected: 'Keep [[Road here. Pick something else.',
      href: undefined,
    },
    {
      name: 'an insertion before the query follows the original occurrence as it moves',
      edited: 'New prose. Keep [[Road here. Pick [[Road',
      expected: 'New prose. Keep [[Road here. Pick Roadmap',
      href: '/notes/doc-roadmap',
    },
  ])('$name while the lookup is pending', async ({ edited, expected, href }) => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let lookingUp = false
    const { content, container } = await mount(makeApi({
      documentIdOf: async () => {
        lookingUp = true
        await gate
        return 'doc-roadmap'
      },
    }))
    await type(content, 'Keep [[Road here. Pick [[Road')
    await waitFor(() => Array.from(container.querySelectorAll('[role="option"]'))
      .some((option) => option.textContent.includes('Roadmap')))
    await enter(content)
    await waitFor(() => lookingUp)
    await type(content, edited)
    await act(async () => { release() })
    const page = pageEditorIn(PANE)!.page()
    expect(blockView(page, 'p1').text).toBe(expected)
    expect(marksOf(page, 'p1').find((mark) => mark.name === 'link')?.value).toBe(href)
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

describe('a # inside an open [[ or ((', () => {
  // One key at a time, as a person types: each key is the page's text so far, then an input event.
  const typeKeys = async (content: HTMLElement, text: string) => {
    for (let at = 1; at <= text.length; at += 1) await type(content, text.slice(0, at))
    await act(async () => {
      await new Promise((r) => setTimeout(r, 400))
    })
  }
  const options = (container: HTMLElement) =>
    Array.from(container.ownerDocument.querySelectorAll<HTMLElement>('[role="option"]')).map((o) => o.textContent)

  for (const typed of ['See [[#', 'See [[#res', 'See ((#res']) {
    test(`${typed} belongs to the link, never opens the tag menu`, async () => {
      const { content, container } = await mount(makeApi())
      await typeKeys(content, typed)
      expect(options(container).some((text) => text.includes('research/ml'))).toBe(false)
    })
  }

  test('a tag typed after a closed link still opens the tag menu', async () => {
    const { content, container } = await mount(makeApi())
    await typeKeys(content, 'See [[Note]] #res')
    await waitFor(() => options(container).some((text) => text.includes('research/ml')))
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

const press = async (content: HTMLElement, key: string) =>
  act(async () => {
    content.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
    )
    await new Promise((r) => setTimeout(r, 300))
  })
const openOptions = (container: HTMLElement) =>
  Array.from(
    container.ownerDocument.querySelectorAll<HTMLElement>(
      '.ec-insert-menu[data-open] [role="option"]',
    ),
  )
const TWO_NOTES = [
  { title: 'Roadmap', path: 'Roadmap.md', entryId: 'doc:roadmap' },
  { title: 'Roadmap Plan', path: 'RoadmapPlan.md', entryId: 'doc:plan' },
]

describe('the suggestion menu with the keyboard', () => {
  const twoNotes = () =>
    makeApi({
      search: async () => TWO_NOTES,
      documentIdOf: async (ref) => ref.entryId?.replace('doc:', 'doc-'),
    })

  test('the arrow keys move through the options and Enter picks the one they are on', async () => {
    const { content, container } = await mount(twoNotes())
    await type(content, 'See [[Road')
    await waitFor(() => openOptions(container).length >= 2)
    expect(openOptions(container)[0]!.getAttribute('aria-selected')).toBe(
      'true',
    )
    await press(content, 'ArrowDown')
    await press(content, 'ArrowDown')
    await press(content, 'ArrowUp')
    expect(openOptions(container)[1]!.getAttribute('aria-selected')).toBe(
      'true',
    )
    await press(content, 'Enter')
    const ed = pageEditorIn(PANE)!
    expect(blockView(ed.page(), 'p1').text).toBe('See Roadmap Plan')
    expect(marksOf(ed.page(), 'p1').find((m) => m.name === 'link')?.value).toBe(
      '/notes/doc-plan',
    )
  })

  test('Tab picks like Enter', async () => {
    const { content, container } = await mount(twoNotes())
    await type(content, 'See [[Road')
    await waitFor(() => openOptions(container).length >= 2)
    await press(content, 'Tab')
    expect(blockView(pageEditorIn(PANE)!.page(), 'p1').text).toBe('See Roadmap')
  })

  test('Escape closes the menu and keeps the text that was typed', async () => {
    const { content, container } = await mount(twoNotes())
    await type(content, 'See [[Road')
    await waitFor(() => openOptions(container).length >= 2)
    await press(content, 'Escape')
    expect(openOptions(container)).toHaveLength(0)
    expect(content.textContent).toBe('See [[Road')
    expect(marksOf(pageEditorIn(PANE)!.page(), 'p1')).toEqual([])
  })

  test('a |label after the target is what the link shows', async () => {
    const { content, container } = await mount(twoNotes())
    await type(content, '[[Road|the plan')
    await waitFor(() => openOptions(container).length > 0)
    await press(content, 'Enter')
    const ed = pageEditorIn(PANE)!
    expect(blockView(ed.page(), 'p1').text).toBe('the plan')
    expect(
      marksOf(ed.page(), 'p1').find((m) => m.name === 'link'),
    ).toMatchObject({
      value: '/notes/doc-roadmap',
      start: 0,
      end: 8,
    })
  })

  test('![[ on an empty line offers notes and Enter embeds the one picked', async () => {
    const { content, container } = await mount(twoNotes())
    await type(content, '![[Road')
    await waitFor(() => openOptions(container).length >= 2)
    await press(content, 'Enter')
    const ed = pageEditorIn(PANE)!
    const blocks = outline(ed.page()).ordered.map(([id]) =>
      blockView(ed.page(), id),
    )
    expect(blocks.map((b) => b.kind)).toEqual(['code'])
    expect(blocks[0]!.text).toContain('doc-roadmap')
  })
})

describe('links to notes that are not one note', () => {
  const linked = () =>
    A.change(seedPage('p1', 'See Roadmap now'), (doc) => {
      setMark(doc, 'p1', 4, 11, 'link', '/notes?target=Roadmap', 'none')
    })

  test('a link two notes answer to asks which, and opens the one picked', async () => {
    const log = { created: [] as string[], opened: [] as string[] }
    const api = makeApi(
      {
        resolve: async () => ({
          candidates: [
            { path: 'Work/Roadmap.md', entryId: 'doc:work', title: 'Roadmap' },
            { path: 'Home/Roadmap.md', entryId: 'doc:home', title: 'Roadmap' },
          ],
        }),
        documentIdOf: async (ref) => ref.entryId?.replace('doc:', 'doc-'),
      },
      log,
    )
    const { container } = await mount(api, '', linked())
    const anchor = await waitFor(() =>
      container.querySelector<HTMLAnchorElement>(
        'a[href="/notes?target=Roadmap"]',
      ),
    )
    await act(async () => {
      anchor.click()
    })
    const picker = await waitFor(() =>
      document.querySelector('[data-slot="note-link-candidates"]'),
    )
    const rows = Array.from(
      picker.querySelectorAll<HTMLElement>('[role="menuitem"]'),
    )
    expect(rows.map((row) => row.textContent)).toEqual([
      'RoadmapWork/Roadmap.md',
      'RoadmapHome/Roadmap.md',
    ])
    expect(log.created).toEqual([])
    await act(async () => {
      rows[1]!.click()
    })
    await waitFor(() => log.opened.length > 0)
    expect(log.opened).toEqual(['doc-home'])
    expect(log.created).toEqual([])
  })

  test("a link that resolves to a note is the note's address, and one that does not is marked as not there yet", async () => {
    const page = A.change(seedPage('p1', 'Roadmap and Ideas'), (doc) => {
      setMark(doc, 'p1', 0, 7, 'link', '/notes/doc-roadmap', 'none')
      setMark(doc, 'p1', 12, 17, 'link', '/notes?target=Ideas', 'none')
    })
    const { container } = await mount(makeApi(), '', page)
    await waitFor(() =>
      container.querySelector('a[href="/notes?target=Ideas"]'),
    )
    expect(
      container.querySelector('a[href="/notes/doc-roadmap"]'),
    ).not.toBeNull()
  })
})

describe('a block other notes link to', () => {
  const backlink = (from: string, block: string | undefined, line: number) =>
    ({
      from,
      fromEntryId: `doc:${from}`,
      line,
      block,
      context: { text: `see ${from}` },
    }) as never

  test('shows how many notes link to it, and pressing the count lists them, each opening where it is', async () => {
    const log = { created: [] as string[], opened: [] as string[] }
    const api = makeApi(
      {
        backlinks: async () => [
          backlink('Notes/A.md', 'p1', 1),
          backlink('Notes/C.md', 'p1', 4),
          backlink('Notes/D.md', undefined, 2),
        ],
        documentIdOf: async (ref) => ref.entryId?.replace('doc:', 'doc-'),
      },
      log,
    )
    const { container } = await mount(api, 'Setup steps are short.')
    const count = await waitFor(() =>
      container.querySelector<HTMLButtonElement>(
        'button[data-block-refs="p1"]',
      ),
    )
    expect(count.textContent).toBe('2')
    expect(count.getAttribute('aria-label')).toBe('2 notes link here')
    expect(container.querySelectorAll('button[data-block-refs]')).toHaveLength(
      1,
    )
    await act(async () => {
      count.click()
    })
    const rows = await waitFor(() => {
      const found = Array.from(
        document.querySelectorAll<HTMLElement>(
          '[data-slot="note-block-refs"] [role="menuitem"]',
        ),
      )
      return found.length ? found : undefined
    })
    expect(rows.map((row) => row.textContent)).toEqual([
      'Asee Notes/A.md',
      'Csee Notes/C.md',
    ])
    await act(async () => {
      rows[1]!.click()
    })
    await waitFor(() => log.opened.length > 0)
    expect(log.opened).toEqual(['doc-Notes/C.md'])
  })

  test('shows nothing on a block no note links to', async () => {
    const { container } = await mount(makeApi(), 'Plain.')
    await act(async () => {
      await new Promise((r) => setTimeout(r, 300))
    })
    expect(container.querySelector('button[data-block-refs]')).toBeNull()
  })
})

describe('@Person/ creates the person', () => {
  test('naming a class and a new name offers to create it, creates it, and links the name', async () => {
    const made: Array<[string, string]> = []
    const api = makeApi({
      createObject: async (objectType, title) =>
        void made.push([objectType.object_type_id, title]),
    })
    const { content, container, queryClient } = await mount(api)
    queryClient.setQueryData(recordKeys.model, {
      objectTypes: [
        {
          object_type_id: 'person',
          node_label: 'Person',
          name_singular: 'person',
          label_singular: 'Person',
          label_plural: 'People',
          label_identifier_field: 'name',
          system: false,
          retired: false,
          fields: [],
        },
      ],
    })
    await type(content, 'Call @Person/Zed')
    await waitFor(() =>
      openOptions(container).some((o) =>
        o.textContent.includes('Create "Zed" as Person'),
      ),
    )
    await press(content, 'Enter')
    await waitFor(() => made.length > 0)
    expect(made).toEqual([['person', 'Zed']])
    const ed = pageEditorIn(PANE)!
    expect(blockView(ed.page(), 'p1').text).toBe('Call Zed')
    expect(marksOf(ed.page(), 'p1').find((m) => m.name === 'link')?.value).toBe(
      '/notes?target=Zed',
    )
  })
})
