// SOURCING: bun:test mounting the Notes sidebar in the CRM's router harness (components/crm/test-harness) over the in-memory register fixture (components/crm/fixture), with installFakeTheorem answering the Documents list; the selection store and SelectionBar are np-views'. NP-TYPE-06, NP-IO-03
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from 'bun:test'
import { act } from 'react'
import { cleanup, waitFor } from '../../../test/blocks/render'
import { fakeWorkspace } from '../../../test/workspace'
import { NotesVaultContext } from '@/lib/theorem/notes-index/paths'
import { createFixtureServer, fixtureFetch } from '@/components/crm/fixture'
import { mountAt } from '@/components/crm/test-harness'
import { useSelection } from '@/components/objects/views/selection'
import type { WorkspaceEntry } from '@/lib/workspace/types'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { NotesPanel } from './notes-panel'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
const realFetch = window.fetch
let restore = () => {}
/** The export requests' queries, and the files the page handed the browser. */
const exported: URLSearchParams[] = []
const downloads: string[] = []
const anchorClick = HTMLAnchorElement.prototype.click
const SIZES = {
  clientWidth: 1024,
  clientHeight: 900,
  offsetWidth: 1024,
  offsetHeight: 900,
} as const
const realSizes = Object.keys(SIZES).map(
  (key) =>
    [key, Object.getOwnPropertyDescriptor(HTMLElement.prototype, key)] as const,
)
const realObserver = window.ResizeObserver
class StillObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
beforeAll(() => {
  page.setURL('http://localhost:3000/')
  for (const [key, value] of Object.entries(SIZES))
    Object.defineProperty(HTMLElement.prototype, key, {
      configurable: true,
      get: () => value,
    })
  window.ResizeObserver = StillObserver
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    downloads.push(this.download)
  }
})
afterAll(() => {
  page.setURL('about:blank')
  HTMLAnchorElement.prototype.click = anchorClick
  // bun runs every file in one process: a layout stand-in left on the prototype
  // gives later files' detached elements a 1024 x 900 box.
  for (const [key, descriptor] of realSizes)
    if (descriptor)
      Object.defineProperty(HTMLElement.prototype, key, descriptor)
    else
      delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key]
  window.ResizeObserver = realObserver
})

const summary = (n: number) => ({
  actors: [],
  collectionIds: [],
  createdPosition: n,
  documentId: `doc:${n}`,
  documentKind: 'authored',
  origin: { kind: 'user_authored' },
  projectionDigest: 'sha256:p',
  readOnly: false,
  revision: { position: n, contentDigest: 'sha256:c' },
  schema: 'theorem-document/2',
  title: `Note ${n}`,
  updatedPosition: n,
})

/** Theorem's answers for one test; a second install replaces the first. */
const serve = (
  answers: Record<
    string,
    (params: Record<string, string>, request: Request) => unknown
  > = {},
) => {
  restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
    'GET /api/documents/v2/documents': () => ({
      documents: [summary(3), summary(2), summary(1)],
    }),
    'GET /api/files/v1/exports/markdown': (_, request) => {
      exported.push(new URL(request.url).searchParams)
      return new Response(new Blob(['zip']))
    },
    ...answers,
  })
}

beforeEach(() => {
  useSelection.getState().clear()
  window.fetch = fixtureFetch(createFixtureServer())
  serve()
  exported.length = 0
  downloads.length = 0
})
afterEach(async () => {
  restore()
  window.fetch = realFetch
  await cleanup()
})

test('NP-TYPE-06: Shift-click in the sidebar marks a range and the selection bar offers the bulk actions', async () => {
  await mountAt('/', () => <NotesPanel />)
  const row = (n: number) =>
    waitFor(() =>
      document.querySelector<HTMLElement>(
        `[data-notes-nav] [data-note-id="doc:${n}"] button`,
      ),
    )
  const first = await row(3)
  const last = await row(1)
  // A first Shift-click marks that note; the next marks everything between.
  await act(async () =>
    first.dispatchEvent(
      new MouseEvent('click', { bubbles: true, shiftKey: true }),
    ),
  )
  await act(async () =>
    last.dispatchEvent(
      new MouseEvent('click', { bubbles: true, shiftKey: true }),
    ),
  )
  expect([...useSelection.getState().refs].sort()).toEqual([
    'doc:1',
    'doc:2',
    'doc:3',
  ])
  expect(document.querySelectorAll('[data-marked]')).toHaveLength(3)
  await waitFor(() =>
    document.querySelector('[role="toolbar"][aria-label="Selection"]'),
  )
  // With some marked, a plain click unmarks instead of opening.
  await act(async () => (await row(2)).click())
  expect(useSelection.getState().refs.has('doc:2')).toBe(false)
})

test('NP-TYPE-06: a note in two folders is a row in each, and one row in each', async () => {
  serve({
    'GET /api/documents/v2/collections': () => ({
      schema: 'theorem-document/2',
      collections: [
        {
          collectionId: 'coll:garden',
          name: 'Garden',
          kind: 'manual',
          documentIds: ['doc:1'],
        },
        {
          collectionId: 'coll:recipes',
          name: 'Recipes',
          kind: 'manual',
          documentIds: ['doc:1', 'doc:2'],
        },
      ],
      graphVersion: 1,
    }),
  })
  await mountAt('/', () => <NotesPanel />)
  const folderRow = (name: string) =>
    waitFor(() =>
      [...document.querySelectorAll<HTMLElement>('[data-folder-id]')].find(
        (row) => row.textContent === name,
      ),
    )
  const open = async (name: string) => {
    const row = await folderRow(name)
    await act(async () => row.click())
  }
  await open('Garden')
  await open('Recipes')
  // S4-4: the membership is a set, so the note is a row under each folder it
  // holds. It is not collapsed into one of them, and the folder it is not in
  // does not list it twice.
  const rows = () => [
    ...document.querySelectorAll<HTMLElement>('[data-note-id="doc:1"]'),
  ]
  await waitFor(() => rows().length === 2)
  expect(rows().map((row) => row.dataset.inFolder)).toEqual([
    'coll:garden',
    'coll:recipes',
  ])
  const inRecipes = [
    ...document.querySelectorAll<HTMLElement>(
      '[data-note-id][data-in-folder="coll:recipes"]',
    ),
  ].map((row) => row.dataset.noteId)
  expect(inRecipes).toEqual(['doc:2', 'doc:1'])
  // The note is in a folder, so it is not also listed loose beside them.
  expect(
    document.querySelectorAll('[data-note-id="doc:1"]:not([data-in-folder])'),
  ).toHaveLength(0)
})

test("NP-TYPE-06: the folder list in a note's menu asserts one membership and files nothing", async () => {
  const writes: { path: string; body: unknown }[] = []
  serve({
    'GET /api/documents/v2/collections': () => ({
      schema: 'theorem-document/2',
      collections: [
        {
          collectionId: 'coll:garden',
          name: 'Garden',
          kind: 'manual',
          documentIds: ['doc:1'],
        },
        {
          collectionId: 'coll:recipes',
          name: 'Recipes',
          kind: 'manual',
          documentIds: [],
        },
      ],
      graphVersion: 1,
    }),
    'POST /api/documents/v2/documents/:documentId/memberships': async (
      _params,
      request,
    ) => {
      writes.push({
        path: decodeURIComponent(new URL(request.url).pathname),
        body: await request.json(),
      })
      return {
        asserted: true,
        collectionId: 'coll:recipes',
        documentId: 'doc:1',
        generation: 1,
        receiptId: 'membership:doc:1:1',
        reused: false,
        schema: 'theorem-document/2',
      }
    },
  })
  await mountAt('/', () => <NotesPanel />)
  const garden = await waitFor(() =>
    [...document.querySelectorAll<HTMLElement>('[data-folder-id]')].find(
      (row) => row.textContent === 'Garden',
    ),
  )
  await act(async () => garden.click())
  const row = await waitFor(() =>
    document.querySelector<HTMLElement>('[data-note-id="doc:1"] button'),
  )
  await act(async () =>
    row.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true }),
    ),
  )
  const trigger = await waitFor(() =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (item) => item.textContent.startsWith('In folders'),
    ),
  )
  await act(async () => trigger.click())
  const checkbox = (name: string) =>
    waitFor(() =>
      [
        ...document.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]'),
      ].find((item) => item.textContent.startsWith(name)),
    )
  // The check is the membership: Garden is one, Recipes is not yet.
  expect((await checkbox('Garden')).getAttribute('aria-checked')).toBe('true')
  const recipes = await checkbox('Recipes')
  await act(async () => recipes.click())
  await waitFor(() => writes.length > 0)
  expect(writes).toHaveLength(1)
  expect(writes[0]?.path).toBe('/api/documents/v2/documents/doc:1/memberships')
  expect(writes[0]?.body).toMatchObject({ collectionId: 'coll:recipes' })
})

const shiftClick = (element: HTMLElement) =>
  act(async () =>
    element.dispatchEvent(
      new MouseEvent('click', { bubbles: true, shiftKey: true }),
    ),
  )

test('NP-IO-03: Export in the selection bar downloads the marked notes as Markdown', async () => {
  await mountAt('/', () => <NotesPanel />)
  const row = (n: number) =>
    waitFor(() =>
      document.querySelector<HTMLElement>(
        `[data-notes-nav] [data-note-id="doc:${n}"] button`,
      ),
    )
  await shiftClick(await row(3))
  await shiftClick(await row(2))
  const bar = await waitFor(() =>
    document.querySelector('[role="toolbar"][aria-label="Selection"]'),
  )
  const button = await waitFor(() =>
    [...bar.querySelectorAll('button')].find((b) => b.textContent === 'Export'),
  )
  await act(async () => button.click())
  await waitFor(() => downloads.length > 0)
  // No vault tree in this fixture, so each note goes under its title.
  expect(exported[0]!.getAll('paths').sort()).toEqual([
    'Note 2.md',
    'Note 3.md',
  ])
  expect(exported[0]!.get('scope')).toBeNull()
  expect(downloads).toEqual(['notes.zip'])
})

/** A vault holding the three notes under Work/, whose listing waits on `gate`. */
function notesVault(gate: () => Promise<void> = async () => {}) {
  const vault = fakeWorkspace({
    'Work/Note 1.md': '1',
    'Work/Note 2.md': '2',
    'Work/Note 3.md': '3',
  })
  const { tree } = vault.client
  vault.client.tree = async () => {
    const entries = await tree()
    await gate()
    // Theorem names the document behind an entry; the fake's ids do not.
    return entries.map((entry) => {
      const n = /Note (\d)\.md$/.exec(entry.path)?.[1]
      return n ? { ...entry, id: `doc:${n}`, theorem: theoremFacts(n) } : entry
    })
  }
  return vault
}
const theoremFacts = (n: string): WorkspaceEntry['theorem'] => ({
  backing: 'document',
  documentId: `doc:${n}`,
  agent: false,
  readOnly: false,
  placed: true,
})

const mountSidebar = (vault: ReturnType<typeof notesVault>) =>
  mountAt('/', () => (
    <NotesVaultContext.Provider value={vault.client}>
      <NotesPanel />
    </NotesVaultContext.Provider>
  ))
const noteRow = (n: number) =>
  waitFor(() =>
    document.querySelector<HTMLElement>(
      `[data-notes-nav] [data-note-id="doc:${n}"] button`,
    ),
  )
const exportButton = () =>
  [
    ...document.querySelectorAll<HTMLButtonElement>(
      '[role="toolbar"][aria-label="Selection"] button',
    ),
  ].find((b) => b.textContent === 'Export')
/** Clicks Export once it can be clicked, and answers the paths it asked for. */
const exportMarked = async () => {
  const button = await waitFor(() => {
    const found = exportButton()
    return found && !found.disabled && found
  })
  await act(async () => button.click())
  await waitFor(() => exported.length > 0)
  return exported.at(-1)!.getAll('paths')
}

test('the sidebar lists no vault until a note is marked, then exports under its Files path', async () => {
  const vault = notesVault()
  await mountSidebar(vault)
  const row = await noteRow(3)
  expect(vault.treeReads()).toBe(0)

  await shiftClick(row)
  expect(await exportMarked()).toEqual(['Work/Note 3.md'])
  expect(vault.treeReads()).toBe(1)
})

test('Export waits for the vault listing instead of guessing where a note is filed', async () => {
  let list = () => {}
  const listed = new Promise<void>((resolve) => (list = resolve))
  const vault = notesVault(() => listed)
  await mountSidebar(vault)
  await shiftClick(await noteRow(3))
  const button = await waitFor(exportButton)
  await act(async () => button.click())
  expect(button.disabled).toBe(true)
  expect(exported).toEqual([])

  list()
  expect(await exportMarked()).toEqual(['Work/Note 3.md'])
})

test('a listing that fails says so and leaves Export off', async () => {
  const vault = notesVault(() => Promise.reject(new Error('no listing')))
  await mountSidebar(vault)
  await shiftClick(await noteRow(3))
  await waitFor(() =>
    document.querySelector(
      '[role="toolbar"][aria-label="Selection"] [role="alert"]',
    ),
  )
  expect(exportButton()?.disabled).toBe(true)
})

test('a note moved while nothing was marked exports from where it went', async () => {
  const vault = notesVault()
  // Notes keeps the event stream open for its lists (useNotesEvents).
  const stop = vault.client.subscribe(() => {})
  await mountSidebar(vault)
  await shiftClick(await noteRow(3))
  expect(await exportMarked()).toEqual(['Work/Note 3.md'])

  await act(async () => useSelection.getState().clear())
  await waitFor(() => !exportButton())
  await act(() => vault.client.rename('Work/Note 3.md', 'Archive/Note 3.md'))
  await shiftClick(await noteRow(3))
  expect(await exportMarked()).toEqual(['Archive/Note 3.md'])
  expect(vault.treeReads()).toBe(1)
  stop()
})

test('NP-IO-03: New, Export as Markdown downloads every note', async () => {
  await mountAt('/', () => <NotesPanel />)
  const trigger = await waitFor(() =>
    document.querySelector<HTMLButtonElement>('[data-new-button]'),
  )
  await act(async () => trigger.click())
  const item = await waitFor(() =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (i) => i.textContent === 'Export as Markdown',
    ),
  )
  await act(async () => item.click())
  await waitFor(() => downloads.length > 0)
  expect(exported[0]!.get('scope')).toBe('all')
  expect(exported[0]!.getAll('paths')).toEqual([])
  expect(downloads).toEqual(['notes.zip'])
})

test.each([
  [
    429,
    'tenant memory quota exceeded: projected 10 > quota 9',
    'Theorem reported that it has reached its storage limit, but the Trash was emptied. Reference: trash-1',
  ],
  [
    503,
    'the document store is busy',
    'The request failed, but the Trash was emptied. Reference: trash-1',
  ],
])(
  'a refused Empty Trash that removed every note still says why (%i)',
  async (status, detail, expected) => {
    let emptied = false
    serve({
      'GET /api/documents/v2/documents': (_, request) => ({
        documents:
          new URL(request.url).searchParams.get('retired') === 'only' &&
          !emptied
            ? [{ ...summary(1), retired: true }]
            : [],
      }),
      'POST /api/documents/v2/trash/emptying': () => {
        emptied = true
        return Response.json(
          {
            code: 'projection_mismatch',
            detail,
            correlationId: 'trash-1',
          },
          { status },
        )
      },
    })
    await mountAt('/', () => <NotesPanel />)
    const press = async (text: string) => {
      const button = await waitFor(() =>
        [...document.querySelectorAll('button')]
          .filter((b) => b.textContent === text)
          .at(-1),
      )
      await act(async () => button.click())
    }
    await press('Trash')
    await press('Empty Trash')
    await waitFor(() => document.querySelector('[role="alertdialog"]'))
    // The dialog's own button, which follows the list's.
    await press('Empty Trash')
    await waitFor(() =>
      document
        .querySelector('nav[aria-label="Trash"]')
        ?.textContent.includes('The Trash is empty.'),
    )
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(expected)
  },
)
