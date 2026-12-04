// SOURCING: none — bun:test over MediaHits and the PDF a hit opens (pdf.js on @napi-rs/canvas, as the PDF handler's tests draw it), answered by installFakeTheorem
import { afterAll, afterEach, beforeAll, expect, spyOn, test } from 'bun:test'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { searchMedia } from '@/lib/theorem/notes-index/media'
import { mockCanvas } from '../../../../test/canvas'
import { mockLayout } from '../../../../test/layout'
import { cleanup, click, waitFor } from '../../../../test/blocks/render'
import { fakeWorkspace } from '../../../../test/workspace'
import { MediaHits, OpenedMediaHit, snippetRuns } from './media-search'
import type { MediaTarget } from './media-search'
import { filesRoutes, queries, renderWith } from './media-test-kit'
import { useState } from 'react'

const PDF = await Bun.file(
  new URL(
    '../../../../test/fixtures/handlers/field-notes.pdf',
    import.meta.url,
  ),
).bytes()

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
let undo: Array<() => void> = []
beforeAll(async () => {
  page.setURL('http://localhost:3000/')
  undo = [mockLayout(), mockCanvas()]
  await import('react-pdf/dist/pdf.worker.entry.js')
})
afterAll(() => {
  for (const fn of undo) fn()
  Reflect.deleteProperty(window, 'pdfjsWorker')
})
let restore = () => {}
afterEach(async () => {
  restore()
  await cleanup()
})

const searchRoutes = {
  ...filesRoutes({ properties: {} }),
  'GET /api/files/v1/search': () => ({
    schema: 'theorem-files/1',
    hits: [
      {
        path: 'Files/field-notes.pdf',
        title: 'field-notes',
        score: 3,
        snippet: 'an <mark>inventory</mark> of tools',
        page: 2,
        class: 'PDF',
      },
      {
        path: 'Notes/Plain.md',
        title: 'Plain',
        score: 2,
        snippet: 'a <mark>note</mark> body',
      },
    ],
  }),
}

test('NP-SEARCH-05: only hits inside media come back, a PDF hit with its page', async () => {
  restore = installFakeTheorem(searchRoutes)
  expect(await searchMedia('inventory')).toEqual([
    {
      path: 'Files/field-notes.pdf',
      title: 'field-notes',
      snippet: 'an <mark>inventory</mark> of tools',
      class: 'PDF',
      page: 2,
    },
  ])
  expect(snippetRuns('an <mark>inventory</mark> of tools')).toEqual([
    { text: 'an ', match: false },
    { text: 'inventory', match: true },
    { text: ' of tools', match: false },
  ])
})

test('NP-SEARCH-05: pressing a PDF hit opens the PDF at its page', async () => {
  restore = installFakeTheorem(searchRoutes)
  const scrollTo = spyOn(Element.prototype, 'scrollTo')
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get: () => 2048,
  })
  const client = fakeWorkspace({ 'Files/field-notes.pdf': PDF }).client
  function Pane() {
    const [target, setTarget] = useState<MediaTarget>()
    return (
      <>
        <MediaHits query="inventory" onOpen={setTarget} />
        {target && (
          <div data-opened={target.path}>
            <OpenedMediaHit
              target={target}
              client={client}
              object={() => null}
            />
          </div>
        )}
      </>
    )
  }
  const { container } = await renderWith(queries(), <Pane />)
  const hit = await waitFor(() =>
    container.querySelector<HTMLElement>('[data-media-hit]'),
  )
  expect(hit.dataset.page).toBe('2')
  expect(hit.querySelector('mark')?.textContent).toBe('inventory')
  expect(container.querySelectorAll('[data-media-hit]')).toHaveLength(1)
  await click(hit)
  await waitFor(() => container.textContent.includes('2 pages'))
  const top = await waitFor(() =>
    scrollTo.mock.calls
      .map(([options]) => (options as ScrollToOptions).top ?? 0)
      .find((value) => value > 500),
  )
  expect(top).toBeGreaterThan(500)
  scrollTo.mockRestore()
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollHeight')
}, 20_000)
