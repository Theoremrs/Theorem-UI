// SOURCING: bun:test mounting the page's meta row in the CRM's router harness (components/crm/test-harness) over the in-memory register fixture (components/crm/fixture), with installFakeTheorem answering Documents and test/workspace's fake vault counting whole-tree Files reads, as notes-panel-selection.test does.
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from 'bun:test'
import { cleanup, click, waitFor } from '../../../test/blocks/render'
import { fakeWorkspace } from '../../../test/workspace'
import { createFixtureServer, fixtureFetch } from '@/components/crm/fixture'
import { mountAt } from '@/components/crm/test-harness'
import { withNotesExtension } from '@/lib/objects/classes'
import { NotesVaultContext } from '@/lib/theorem/notes-index/paths'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { ObjectInspector } from '@/components/objects/object-inspector'
import { createBlockRefsStore, useBlockRefs } from './blocks/block-refs'
import { theoremLinkApi } from './editor/link-api'
import { useLocalGraph } from './explore/local-graph'
import { PageMeta, PageRelated } from './page-context'

const realFetch = window.fetch
let restore = () => {}
const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

const documentAt = (documentId: string, title: string) => ({
  actors: [],
  collectionIds: [],
  createdPosition: 1,
  documentId,
  documentKind: 'authored',
  origin: { kind: 'user_authored' },
  projectionDigest: 'sha256:p',
  readOnly: false,
  revision: { position: 1, contentDigest: 'sha256:c' },
  schema: 'theorem-document/2',
  title,
  updatedPosition: 1,
  createdAt: Date.UTC(2026, 11, 1),
  updatedAt: Date.UTC(2026, 11, 2),
})
const TITLES: Record<string, string> = {
  'doc:1': 'Plan',
  'note:engine': 'Engine',
  'note:ada': 'Ada',
}

/** Every Files request, by route and query. */
let asked: string[] = []
/** The variables of every data model read, and the gate that holds each one open. */
let modelReads: Array<Record<string, unknown>> = []
let held: Promise<void> = Promise.resolve()
const link = (over: Record<string, unknown>) => ({
  from: 'Notes/Plan.md',
  from_entry_id: 'doc:doc:1',
  target: 'x',
  resolved: 'Notes/Plan.md',
  resolved_entry_id: 'doc:doc:1',
  kind: 'wikilink',
  line: 1,
  ...over,
})
const filesAnswer = (body: unknown) => (_: unknown, request: Request) => {
  const url = new URL(request.url)
  asked.push(url.pathname.replace('/api/files/v1', '') + url.search)
  return body
}

beforeEach(() => {
  const register = createFixtureServer()
  // The standard library's Page class, which a note is an object of.
  const person = register.state.types.find((t) => t.name_singular === 'Person')!
  register.state.types.push({
    ...person,
    object_type_id: 'schema:object-type:demo:page',
    name_singular: 'Page',
    name_plural: 'Pages',
    label_singular: 'Page',
    label_plural: 'Pages',
    node_label: 'Page',
    extensions: withNotesExtension(person, { native: 'page', standard: true }),
  })
  const served = fixtureFetch(register)
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = String(
      input instanceof Request
        ? await input.clone().text()
        : (init?.body ?? ''),
    )
    if (body.includes('query DataModel(')) {
      modelReads.push(
        (JSON.parse(body) as { variables: Record<string, unknown> }).variables,
      )
      await held
    }
    return served(input, init)
  }) as typeof fetch
  restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
    'GET /api/documents/v2/documents': () => ({
      documents: [documentAt('doc:1', 'Plan')],
    }),
    'GET /api/documents/v2/documents/:id': ({ id }) => {
      const documentId = decodeURIComponent(id!)
      const title = TITLES[documentId]!
      return {
        schema: 'theorem-document/2',
        summary: documentAt(documentId, title),
        canonical: { placement: 'inline', bytesBase64: '' },
        markdownProjection: `# ${title}\n`,
      }
    },
    'GET /api/files/v1/links': filesAnswer({
      links: [
        link({
          resolved: 'Notes/Engine.md',
          resolved_entry_id: 'doc:note:engine',
        }),
      ],
    }),
    'GET /api/files/v1/backlinks': filesAnswer({
      links: [
        link({
          from: 'Notes/Ada.md',
          from_entry_id: 'doc:note:ada',
          block: 'intro',
        }),
      ],
    }),
    'GET /api/files/v1/graph': filesAnswer({ notes: [], links: [] }),
    'GET /api/files/v1/entries': filesAnswer({ entries: [] }),
  })
  asked = []
  modelReads = []
  held = Promise.resolve()
})
afterEach(async () => {
  restore()
  window.fetch = realFetch
  await cleanup()
})

// files-namespace Notes evidence (2026-12-18): an open note's meta row read
// the vault's whole Files tree and link graph, though it shows only what the
// note is and when it was written.
test("a page's meta row draws without listing the vault", async () => {
  const vault = fakeWorkspace(
    Object.fromEntries(
      Array.from({ length: 40 }, (_, n) => [`Notes/Other ${n}.md`, 'x']),
    ),
  )
  await mountAt('/', () => (
    <NotesVaultContext.Provider value={vault.client}>
      <PageMeta documentId="doc:1" />
    </NotesVaultContext.Provider>
  ))
  // What it is and when it was written, both from the note itself.
  const row = await waitFor(() => {
    const meta = document.querySelector('[data-page-meta]')
    return meta?.textContent.includes('Edited') && meta
  })
  expect(row.textContent).toContain('Page')
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(vault.treeReads()).toBe(0)
})

/** A vault large enough that listing it is what opening a note must not do. */
const largeVault = () =>
  fakeWorkspace(
    Object.fromEntries(
      Array.from({ length: 40 }, (_, n) => [`Notes/Other ${n}.md`, 'x']),
    ),
  )
const ONE_NOTE = [
  '/backlinks?schema=theorem-files%2F1&documentId=doc%3A1',
  '/links?schema=theorem-files%2F1&documentId=doc%3A1',
]

// files-namespace PLAN.md "Still open": the list under a note's last line read
// the vault's whole tree and its whole link graph to show a handful of rows.
test('Related concepts asks for the one note, and lists no vault', async () => {
  const vault = largeVault()
  await mountAt('/', () => (
    <NotesVaultContext.Provider value={vault.client}>
      <PageRelated documentId="doc:1" />
    </NotesVaultContext.Provider>
  ))
  const list = await waitFor(() => {
    const section = document.querySelector('[aria-label="Related concepts"]')
    return section?.querySelectorAll('li').length === 2 && section
  })
  // The note it links to, then the note that links to it.
  expect(
    [...list.querySelectorAll('button')].map((b) => b.textContent),
  ).toEqual(['Engine', 'Ada'])
  expect([...asked].sort()).toEqual(ONE_NOTE)
  expect(vault.treeReads()).toBe(0)
})

test("Info's Connections asks for the one note, and lists no vault", async () => {
  const vault = largeVault()
  await mountAt('/', () => (
    <NotesVaultContext.Provider value={vault.client}>
      <ObjectInspector objectRef="doc:1" bare />
    </NotesVaultContext.Provider>
  ))
  const tab = await waitFor(() =>
    [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find(
      (t) => t.textContent === 'Connections',
    ),
  )
  await click(tab)
  await waitFor(
    () =>
      document.querySelector('[data-object-ref="note:engine"]') &&
      document.querySelector('[data-object-ref="note:ada"]'),
  )
  expect([...asked].sort()).toEqual(ONE_NOTE)
  expect(vault.treeReads()).toBe(0)
})

// Every open note counts the links to its blocks. Asked by path, that count
// listed the vault to learn the path; asked by id, it is the read the list
// under the note already makes.
test("a note's block counts share its one backlinks read, and list no vault", async () => {
  const vault = largeVault()
  const store = createBlockRefsStore()
  const Counts = () => {
    useBlockRefs(store, 'doc:1', theoremLinkApi)
    return <PageRelated documentId="doc:1" />
  }
  await mountAt('/', () => (
    <NotesVaultContext.Provider value={vault.client}>
      <Counts />
    </NotesVaultContext.Provider>
  ))
  await waitFor(
    () =>
      store.getState().byBlock.intro &&
      document.querySelectorAll('[aria-label="Related concepts"] li').length ===
        2,
  )
  expect(store.getState().byBlock.intro?.map((l) => l.from)).toEqual([
    'Notes/Ada.md',
  ])
  expect([...asked].sort()).toEqual(ONE_NOTE)
  expect(vault.treeReads()).toBe(0)
})

// Opening a note on a large vault: the data model read took 4 to 7 s, and the
// note's links, asked only once the class registry built from it existed,
// started after it. The note is its own document id; nothing in the request
// needs the registry.
test("a note's links and backlinks are asked for before the data model has answered, and the rows are the same once it has", async () => {
  let release = () => {}
  held = new Promise<void>((done) => {
    release = done
  })
  const vault = largeVault()
  await mountAt('/', () => (
    <NotesVaultContext.Provider value={vault.client}>
      <PageRelated documentId="doc:1" />
    </NotesVaultContext.Provider>
  ))
  await waitFor(() => asked.length === 2 && modelReads.length > 0)
  expect([...asked].sort()).toEqual(ONE_NOTE)
  expect(document.querySelector('[aria-label="Related concepts"]')).toBeNull()

  release()
  const list = await waitFor(() => {
    const section = document.querySelector('[aria-label="Related concepts"]')
    return section?.querySelectorAll('li').length === 2 && section
  })
  expect(
    [...list.querySelectorAll('button')].map((b) => b.textContent),
  ).toEqual(['Engine', 'Ada'])
  expect([...asked].sort()).toEqual(ONE_NOTE)
  expect(vault.treeReads()).toBe(0)
})

test("a record's key asks for no Files links, though a note beside it does", async () => {
  const vault = largeVault()
  const Both = () => {
    useLocalGraph('record:Person/p1')
    return <PageRelated documentId="doc:1" />
  }
  await mountAt('/', () => (
    <NotesVaultContext.Provider value={vault.client}>
      <Both />
    </NotesVaultContext.Provider>
  ))
  await waitFor(
    () =>
      document.querySelectorAll('[aria-label="Related concepts"] li').length ===
      2,
  )
  await new Promise((resolve) => setTimeout(resolve, 50))
  // The note's two reads are the whole of it: nothing was asked for the record.
  expect([...asked].sort()).toEqual(ONE_NOTE)
})
