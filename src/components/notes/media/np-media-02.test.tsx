// SOURCING: bun:test over the real MediaObjectView with a real PDF (pdf.js on @napi-rs/canvas, as the PDF handler's tests draw it), and the shared note cache the body is held in
import {
  afterAll,
  afterEach,
  beforeAll,
  expect,
  spyOn,
  test,
} from 'bun:test'
import { act } from 'react'
import { noteKey } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { mockCanvas } from '../../../../test/canvas'
import { mockLayout } from '../../../../test/layout'
import { cleanup, click, waitFor } from '../../../../test/blocks/render'
import { fakeWorkspace } from '../../../../test/workspace'
import { useHighlightJump } from './highlight-blocks'
import { useMediaPageRequest } from './media-page-request'
import { appendHighlight, appendOnce } from './append-highlight'
import { mintBlockId } from './highlights'
import {
  filesRoutes,
  highlightsOf,
  queries,
  renderWith,
  seedNote,
  seedPageNote,
} from './media-test-kit'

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
  useHighlightJump.setState({ jump: undefined })
  await cleanup()
})

const { MediaObjectView } = await import('./media-object-view')

test('NP-MEDIA-02: a highlight is a block with a six-character id', () => {
  expect(mintBlockId()).toMatch(/^[0-9a-z]{6}$/)
})

test('NP-MEDIA-02: a highlight or a transcript is refused for a body that is not a page, and nothing is written', async () => {
  const client = queries()
  seedNote(client, 'body-pdf', 'Reading notes')
  await expect(
    appendHighlight(client, 'body-pdf', { id: 'abc123', text: 'Inventory' }),
  ).rejects.toThrow('That note cannot be edited here.')
  await expect(
    appendOnce(client, 'body-pdf', 'Transcript', 'spoken words'),
  ).rejects.toThrow('That note cannot be edited here.')
  expect(client.getQueryData<Note>(noteKey('body-pdf'))!.markdown).toBe(
    'Reading notes',
  )
})

/** The PDF object's page, with its body drawing each highlight's block as Editor.js does. */
async function pdfObject(client: ReturnType<typeof queries>) {
  const scrollIntoView = spyOn(Element.prototype, 'scrollIntoView')
  const view = await renderWith(
    client,
    <MediaObjectView
      path="Files/field-notes.pdf"
      client={fakeWorkspace({ 'Files/field-notes.pdf': PDF }).client}
      body={(id) => (
        <div data-body={id}>
          {highlightsOf(client, id).map((h) => (
            <div key={h.id} className="ce-block" data-id={h.id}>
              {h.text}
            </div>
          ))}
        </div>
      )}
    />,
  )
  return { ...view, scrollIntoView }
}

/** Select the first text span of the PDF, as a pointer drag would, and release over its page. */
async function selectPdfText(container: HTMLElement) {
  const span = await waitFor(() =>
    [...container.querySelectorAll('.textLayer span')].find((s) =>
      s.textContent.includes('field'),
    ),
  )
  const selection = window.getSelection()!
  selection.removeAllRanges()
  const range = document.createRange()
  range.selectNodeContents(span)
  selection.addRange(range)
  await act(async () => {
    span
      .closest('[data-page-number]')!
      .parentElement!.dispatchEvent(
        new MouseEvent('mouseup', { bubbles: true }),
      )
  })
  return span
}

test('NP-MEDIA-02: selecting text in the PDF offers a highlight when the body is a page', async () => {
  restore = installFakeTheorem(
    filesRoutes({ properties: { class: 'PDF', body: 'body-pdf' } }),
  )
  const client = queries()
  seedPageNote(client, 'body-pdf')
  const rects = spyOn(Range.prototype, 'getClientRects').mockReturnValue([
    { left: 10, top: 20, width: 100, height: 12 },
  ] as unknown as DOMRectList)
  const box = spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(
    { left: 0, top: 0, width: 400, height: 500 } as DOMRect,
  )
  const { container, scrollIntoView } = await pdfObject(client)
  await selectPdfText(container)
  expect(
    await waitFor(() =>
      container.querySelector<HTMLButtonElement>('[data-highlight-action]'),
    ),
  ).toBeTruthy()
  rects.mockRestore()
  box.mockRestore()
  scrollIntoView.mockRestore()
}, 20_000)

test('NP-MEDIA-02: a body that is not a page is shown as saved, and selecting text offers no highlight', async () => {
  restore = installFakeTheorem(
    filesRoutes({ properties: { class: 'PDF', body: 'body-pdf' } }),
  )
  const client = queries()
  seedNote(client, 'body-pdf', 'Reading notes')
  const rects = spyOn(Range.prototype, 'getClientRects').mockReturnValue([
    { left: 10, top: 20, width: 100, height: 12 },
  ] as unknown as DOMRectList)
  const box = spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(
    { left: 0, top: 0, width: 400, height: 500 } as DOMRect,
  )
  const { container, scrollIntoView } = await pdfObject(client)
  await selectPdfText(container)
  await act(() => new Promise((done) => setTimeout(done, 50)))
  expect(container.querySelector('[data-highlight-action]')).toBeNull()
  // Nothing was written to the note.
  expect(client.getQueryData<Note>(noteKey('body-pdf'))!.markdown).toBe(
    'Reading notes',
  )
  rects.mockRestore()
  box.mockRestore()
  scrollIntoView.mockRestore()
}, 20_000)

test('NP-MEDIA-02: a highlight block of the body is marked where its text is, and its mark jumps to the block', async () => {
  restore = installFakeTheorem(
    filesRoutes({ properties: { class: 'PDF', body: 'body-pdf' } }),
  )
  const client = queries()
  seedPageNote(client, 'body-pdf', [{ id: 'abc123', text: 'field', page: 1 }])
  const rects = spyOn(Range.prototype, 'getClientRects').mockReturnValue([
    { left: 10, top: 20, width: 100, height: 12 },
  ] as unknown as DOMRectList)
  const box = spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(
    { left: 0, top: 0, width: 400, height: 500 } as DOMRect,
  )
  const { container, scrollIntoView } = await pdfObject(client)
  const mark = await waitFor(() =>
    container.querySelector<HTMLElement>('button[data-highlight-id="abc123"]'),
  )
  expect(mark.style.left).toBe('2.5%')
  await click(mark)
  expect(scrollIntoView).toHaveBeenCalledTimes(1)
  expect(scrollIntoView.mock.contexts[0]).toBe(
    container.querySelector('div[data-body] [data-id="abc123"]'),
  )

  // Deleting the block removes the mark.
  await act(async () => {
    seedPageNote(client, 'body-pdf')
  })
  await waitFor(() => !container.querySelector('button[data-highlight-id]'))
  rects.mockRestore()
  box.mockRestore()
  scrollIntoView.mockRestore()
}, 20_000)

test('NP-MEDIA-02: pressing a highlight block in the body scrolls the PDF to its page', async () => {
  restore = installFakeTheorem(
    filesRoutes({ properties: { class: 'PDF', body: 'body-pdf' } }),
  )
  const client = queries()
  seedPageNote(client, 'body-pdf', [
    { id: 'abc123', text: 'Inventory', page: 2 },
  ])
  const scrollTo = spyOn(Element.prototype, 'scrollTo')
  // happy-dom has no layout, so a scroller is as tall as nothing; say how tall.
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get: () => 2048,
  })
  const { container, scrollIntoView } = await pdfObject(client)
  await waitFor(() => container.textContent.includes('2 pages'))
  scrollTo.mockClear()
  await act(async () => {
    container.querySelector<HTMLElement>('[data-id="abc123"]')!.click()
  })
  // Page 2 starts below page 1 and the gap between them.
  const top = await waitFor(() =>
    scrollTo.mock.calls
      .map(([options]) => (options as ScrollToOptions).top ?? 0)
      .find((value) => value > 0),
  )
  expect(top).toBeGreaterThan(500)
  scrollTo.mockRestore()
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollHeight')
  scrollIntoView.mockRestore()
}, 20_000)

test('NP-SEARCH-05: a page asked for by a search hit scrolls the PDF object to it', async () => {
  restore = installFakeTheorem(
    filesRoutes({ properties: { class: 'PDF', body: 'body-pdf' } }),
  )
  const client = queries()
  seedNote(client, 'body-pdf', 'Reading notes')
  const scrollTo = spyOn(Element.prototype, 'scrollTo')
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get: () => 2048,
  })
  const { container, scrollIntoView } = await pdfObject(client)
  await waitFor(() => container.textContent.includes('2 pages'))
  scrollTo.mockClear()
  await act(async () => {
    useMediaPageRequest.getState().ask('Files/field-notes.pdf', 2)
  })
  const top = await waitFor(() =>
    scrollTo.mock.calls
      .map(([options]) => (options as ScrollToOptions).top ?? 0)
      .find((value) => value > 0),
  )
  expect(top).toBeGreaterThan(500)
  useMediaPageRequest.setState({ request: undefined })
  scrollTo.mockRestore()
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollHeight')
  scrollIntoView.mockRestore()
}, 20_000)
