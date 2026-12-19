// SOURCING: bun:test mounting ObjectGraph in the CRM's router harness (components/crm/test-harness) over the in-memory register fixture (components/crm/fixture), as notes-objects.test does, with the same layout stand-ins (happy-dom lays nothing out). NP-LINK-12: the Tags and Orphans filters, a node's right-click opening the shared context menu at that object, and the PNG export drawn and saved.
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  spyOn,
  test,
} from 'bun:test'
import { act } from 'react'
import {
  buttonNamed,
  cleanup,
  click,
  waitFor,
} from '../../../test/blocks/render'
import { fakeWorkspace } from '../../../test/workspace'
import { createFixtureServer, fixtureFetch } from '@/components/crm/fixture'
import { mountAt } from '@/components/crm/test-harness'
import { useContextMenu } from '@/components/context-actions/context-actions'
import { withNotesExtension } from '@/lib/objects/classes'
import { NotesVaultContext } from '@/lib/theorem/notes-index/paths'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { ObjectGraph } from './object-graph'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
// happy-dom lays nothing out, so here every box is a screen's size, as a
// browser pane would be, and keeps it (happy-dom's ResizeObserver reports
// every box as empty): the virtualized lists then have rows in view.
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
const realRect = Element.prototype.getBoundingClientRect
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
  Element.prototype.getBoundingClientRect = () =>
    ({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 1024,
      bottom: 900,
      width: 1024,
      height: 900,
    }) as DOMRect
  window.ResizeObserver = StillObserver
})
afterAll(() => {
  page.setURL('about:blank')
  for (const [key, descriptor] of realSizes)
    if (descriptor)
      Object.defineProperty(HTMLElement.prototype, key, descriptor)
    else
      delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key]
  Element.prototype.getBoundingClientRect = realRect
  window.ResizeObserver = realObserver
})

let server: ReturnType<typeof createFixtureServer>
const realFetch = window.fetch
beforeEach(() => {
  server = createFixtureServer()
  window.fetch = fixtureFetch(server)
})
afterEach(async () => {
  await cleanup()
  window.fetch = realFetch
})

const pressedState = (root: ParentNode, name: string) =>
  [...root.querySelectorAll<HTMLElement>('button[aria-pressed]')]
    .find((b) => b.textContent.trim() === name)
    ?.getAttribute('aria-pressed')

const SCOPE = 'local:record:Person/person:noor'

test('Orphans and Tags are filters, orphans shown and tags not by default, and toggle', async () => {
  const view = await mountAt('/', () => <ObjectGraph scope={SCOPE} />)
  await waitFor(() => view.container.textContent.includes('Kiln Street Studio'))
  expect(pressedState(view.container, 'Orphans')).toBe('true')
  expect(pressedState(view.container, 'Tags')).toBe('false')
  await click(buttonNamed(view.container, 'Orphans')!)
  expect(pressedState(view.container, 'Orphans')).toBe('false')
  await click(buttonNamed(view.container, 'Tags')!)
  expect(pressedState(view.container, 'Tags')).toBe('true')
  // The object the graph is around stays whatever the filters say.
  expect(view.container.textContent).toContain('Noor')
})

test("a node's right-click opens the shared menu at that object, and the graph can be exported", async () => {
  const view = await mountAt('/', () => <ObjectGraph scope={SCOPE} />)
  await waitFor(() => view.container.querySelector('.react-flow__node'))
  expect(
    view.container.querySelector('[aria-label="Export as PNG"]'),
  ).toBeTruthy()
  const node = view.container.querySelector<HTMLElement>('.react-flow__node')!
  act(() => {
    node.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: 12,
        clientY: 14,
      }),
    )
  })
  const request = useContextMenu.getState().request
  expect(request?.target.origin).toBe('library')
  expect(request?.target.entry?.ref).toBe(node.dataset.id)
  expect(request?.anchor).toEqual({ x: 12, y: 14 })
  act(() => useContextMenu.getState().close())
})

test('PNG saves graph.png with every object drawn and named, and its links', async () => {
  const view = await mountAt('/', () => <ObjectGraph scope={SCOPE} />)
  await waitFor(() => view.container.textContent.includes('Kiln Street Studio'))
  // happy-dom has no 2D canvas: a recording context stands in for it, and the
  // saved file is the anchor the export clicks.
  const drawn: string[] = []
  const ctx = new Proxy(
    {},
    {
      get:
        (_, name) =>
        (...args: unknown[]) =>
          void drawn.push(
            name === 'fillText' ? `text:${String(args[0])}` : String(name),
          ),
      set: () => true,
    },
  )
  const spies = [
    spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      ctx as never,
    ),
    spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(
      (done: BlobCallback) => done(new Blob(['png'], { type: 'image/png' })),
    ),
    spyOn(URL, 'createObjectURL').mockReturnValue('blob:graph'),
    spyOn(URL, 'revokeObjectURL').mockReturnValue(undefined),
  ]
  const saved: string[] = []
  const anchor = spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(
    function (this: HTMLAnchorElement) {
      saved.push(this.download)
    },
  )
  try {
    await click(
      view.container.querySelector<HTMLElement>(
        '[aria-label="Export as PNG"]',
      )!,
    )
    expect(saved).toEqual(['graph.png'])
    const names = drawn.filter((d) => d.startsWith('text:'))
    expect(names).toContain('text:Noor')
    expect(names).toContain('text:Kiln Street Studio')
    expect(drawn.filter((d) => d === 'arc')).toHaveLength(names.length)
    expect(drawn.filter((d) => d === 'lineTo').length).toBeGreaterThan(0)
  } finally {
    for (const spy of [...spies, anchor]) spy.mockRestore()
  }
})

test('a graph around a note draws the links among its neighbours too', async () => {
  const person = server.state.types.find((t) => t.name_singular === 'Person')!
  server.state.types.push({
    ...person,
    object_type_id: 'schema:object-type:demo:page',
    name_singular: 'Page',
    name_plural: 'Pages',
    label_singular: 'Page',
    label_plural: 'Pages',
    node_label: 'Page',
    extensions: withNotesExtension(person, { native: 'page', standard: true }),
  })
  const restore = installFakeTheorem({
    'GET /api/documents/v2/documents/:id': ({ id }) => {
      const documentId = decodeURIComponent(id!)
      return {
        schema: 'theorem-document/2',
        summary: {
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
          title: `Note ${documentId.slice(-1)}`,
          updatedPosition: 1,
        },
        canonical: { placement: 'inline', bytesBase64: '' },
        markdownProjection: '',
      }
    },
    'GET /api/files/v1/graph': () => ({
      notes: [],
      links: [
        { from: 'A.md', to: 'B.md', target: 'B', kind: 'wikilink' },
        { from: 'A.md', to: 'C.md', target: 'C', kind: 'wikilink' },
        { from: 'B.md', to: 'C.md', target: 'C', kind: 'embed' },
      ],
    }),
  })
  // The vault names each note by its document id, as Theorem's entries do.
  const { client } = fakeWorkspace({ 'A.md': '', 'B.md': '', 'C.md': '' })
  const tree = client.tree
  client.tree = async () =>
    (await tree()).map((entry) => ({
      ...entry,
      id: `doc:note:${entry.path[0]!.toLowerCase()}`,
    }))
  try {
    const view = await mountAt('/', () => (
      <NotesVaultContext.Provider value={client}>
        <ObjectGraph scope="local:note:a" />
      </NotesVaultContext.Provider>
    ))
    await waitFor(
      () => view.container.querySelectorAll('.react-flow__node').length === 3,
    )
    // React Flow draws no lines in happy-dom; the list is the same graph as rows.
    await click(buttonNamed(view.container, 'List')!)
    const rows = [...view.container.querySelectorAll('tbody tr')].map((row) =>
      [...row.querySelectorAll('td')]
        .slice(0, 3)
        .map((cell) => cell.textContent)
        .join(' | '),
    )
    expect(rows.toSorted()).toEqual([
      'Note a | Links to | Note b',
      'Note a | Links to | Note c',
      'Note b | Embeds | Note c',
    ])
  } finally {
    restore()
  }
})
