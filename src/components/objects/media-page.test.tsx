// SOURCING: none — bun:test mounting the real ObjectPage (the CRM router harness over the in-memory register fixture, a Person type declared as the Weblink class) with the real MediaObjectView and the media routes answered by installFakeTheorem; the vault client comes from the link API's useVault, as the page takes it. NP-MEDIA-01, NP-MEDIA-04, NP-MEDIA-05
import { QueryClientProvider } from '@tanstack/react-query'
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
import { cleanup, click, waitFor } from '../../../test/blocks/render'
import { fakeWorkspace } from '../../../test/workspace'
import {
  createFixtureServer,
  fixtureFetch,
  FIXTURE_TYPE,
} from '@/components/crm/fixture'
import { mountAt } from '@/components/crm/test-harness'
import { theoremLinkApi } from '@/components/notes/editor/link-api'
import {
  filesRoutes,
  queries,
  seedNote,
} from '@/components/notes/media/media-test-kit'
import { parseHighlights } from '@/components/notes/media/highlights'
import { noteKey } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { ObjectPage } from './object-page'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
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
const useVault = theoremLinkApi.useVault
const vault = fakeWorkspace({}).client
beforeAll(() => {
  page.setURL('http://localhost:3000/')
  for (const [key, value] of Object.entries(SIZES))
    Object.defineProperty(HTMLElement.prototype, key, {
      configurable: true,
      get: () => value,
    })
  window.ResizeObserver = StillObserver
  Object.assign(theoremLinkApi, { useVault: () => vault })
})
afterAll(() => {
  page.setURL('about:blank')
  for (const [key, descriptor] of realSizes)
    if (descriptor)
      Object.defineProperty(HTMLElement.prototype, key, descriptor)
    else
      delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key]
  window.ResizeObserver = realObserver
  Object.assign(theoremLinkApi, { useVault })
})

let server: ReturnType<typeof createFixtureServer>
const realFetch = window.fetch
let restore: (() => void) | undefined
beforeEach(() => {
  server = createFixtureServer()
  window.fetch = fixtureFetch(server)
})
afterEach(async () => {
  await cleanup()
  restore?.()
  restore = undefined
  window.fetch = realFetch
})

/** A Weblink object: the register's record for it, and the Files index's view of its path. */
function weblink() {
  const type = server.state.types.find(
    (t) => t.object_type_id === FIXTURE_TYPE.person,
  )!
  type.label_singular = 'Weblink'
  for (const key of ['path', 'body'])
    type.fields.push({
      key,
      label: key,
      field_type: { kind: key === 'body' ? 'document' : 'text' } as never,
      required: false,
      system: false,
    })
  server.handle({
    query: 'mutation { invokeRecordVerb }',
    variables: {
      objectTypeId: FIXTURE_TYPE.person,
      verb: 'create_one',
      input: { name: 'Field notes', path: 'Weblink/A.md', body: 'body-web' },
    },
  })
  return server.state.nodes.find((n) => n.properties.name === 'Field notes')!
}

test('NP-MEDIA-01, NP-MEDIA-04: a media class object opens as its media page, with backlinks and OCR/reader text, and a reader highlight lands in its body', async () => {
  restore = installFakeTheorem({
    ...filesRoutes({
      properties: {
        class: 'Weblink',
        body: 'body-web',
        url: 'https://example.com/a',
        extracted_text: 'The quick brown fox jumps over the lazy dog.',
      },
      backlinks: ['Notes/One.md'],
      entries: [{ path: 'Notes/One.md', documentId: 'one' }],
    }),
  })
  const row = weblink()
  const client = queries()
  seedNote(client, 'body-web', 'Notes')
  const scrolled = spyOn(HTMLElement.prototype, 'scrollIntoView')
  const { container } = await mountAt('/', () => (
    <QueryClientProvider client={client}>
      <ObjectPage objectRef={`record:Person/${row.id}`} />
    </QueryClientProvider>
  ))
  const media = await waitFor(() =>
    container.querySelector('[data-media-object="Weblink"]'),
  )
  await waitFor(() => media.querySelector('ul[aria-label="Backlinks"] a'))
  // The page lists the object's properties itself, so the media view does not again.
  expect(media.querySelector('[aria-label="Properties"]')).toBeNull()

  await click(
    await waitFor(() => media.querySelector('[role="tab"]:nth-child(2)')),
  )
  const paragraph = await waitFor(() =>
    media.querySelector('[data-weblink-reader] p'),
  )
  const text = paragraph.firstChild!.firstChild as Text
  const range = document.createRange()
  range.setStart(text, 4)
  range.setEnd(text, 19)
  const selection = window.getSelection()!
  selection.removeAllRanges()
  selection.addRange(range)
  await act(async () => {
    media
      .querySelector('[data-weblink-reader]')!
      .dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  })
  await click(
    await waitFor(() =>
      media.querySelector<HTMLButtonElement>('[data-highlight-action]'),
    ),
  )
  const markdown = client.getQueryData<Note>(noteKey('body-web'))!.markdown
  expect(parseHighlights(markdown).map((h) => h.text)).toEqual([
    'quick brown fox',
  ])
  scrolled.mockRestore()
}, 40_000)
