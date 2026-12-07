// SOURCING: bun:test over the real MediaObjectView with a real PDF (pdf.js on @napi-rs/canvas, as the PDF handler's tests draw it), the highlight block plugin in a ProseMirror editor, and the shared note cache the body is held in
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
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
import { highlightBlocks, useHighlightJump } from './highlight-blocks'
import { useMediaPageRequest } from './media-page-request'
import { mintBlockId, parseHighlights, withHighlight } from './highlights'
import {
  editorWith,
  filesRoutes,
  queries,
  renderWith,
  seedNote,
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

describe('NP-MEDIA-02 highlight blocks', () => {
  test('a highlight is a block with its id, and the body reads it back', () => {
    const id = mintBlockId()
    expect(id).toMatch(/^[0-9a-z]{6}$/)
    const body = withHighlight('Notes', {
      id,
      text: 'Quarterly  field\nnotes',
      page: 2,
    })
    expect(body).toBe(
      `Notes\n\n> [!highlight] Page 2\n> Quarterly field notes ^${id}\n`,
    )
    expect(parseHighlights(body)).toEqual([
      { id, text: 'Quarterly field notes', page: 2 },
    ])
    // Deleting the block deletes the highlight.
    expect(parseHighlights('Notes\n')).toEqual([])
  })

  test('pressing a highlight block names its page, so the PDF jumps to it', async () => {
    const { view, host, schema } = editorWith([highlightBlocks()])
    const callout = schema.node(
      'callout',
      { kind: 'highlight', title: 'Page 2' },
      [schema.node('paragraph', null, [schema.text('a sentence ^k3x9ab')])],
    )
    await act(async () => {
      view.dispatch(view.state.tr.insert(view.state.doc.content.size, callout))
    })
    const block = host.querySelector<HTMLElement>(
      '[data-highlight-id="k3x9ab"]',
    )!
    expect(block.dataset.highlightPage).toBe('2')
    await act(async () => {
      block.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(useHighlightJump.getState().jump).toEqual({ id: 'k3x9ab', page: 2 })
    view.destroy()
    host.remove()
  })
})

/** The PDF object's page, with its body listing each highlight block by id. */
async function pdfObject(client: ReturnType<typeof queries>) {
  const scrollIntoView = spyOn(HTMLElement.prototype, 'scrollIntoView')
  const view = await renderWith(
    client,
    <MediaObjectView
      path="Files/field-notes.pdf"
      client={fakeWorkspace({ 'Files/field-notes.pdf': PDF }).client}
      body={(id) => (
        <div data-body={id}>
          {parseHighlights(
            client.getQueryData<Note>(noteKey(id))!.markdown,
          ).map((h) => (
            <div key={h.id} data-highlight-id={h.id}>
              {h.text}
            </div>
          ))}
        </div>
      )}
    />,
  )
  return { ...view, scrollIntoView }
}

test('NP-MEDIA-02: selecting text in the PDF adds a highlight block, and its mark jumps to the block', async () => {
  restore = installFakeTheorem(
    filesRoutes({ properties: { class: 'PDF', body: 'body-pdf' } }),
  )
  const client = queries()
  seedNote(client, 'body-pdf', 'Reading notes')
  // happy-dom does no layout: say where the text is.
  const rects = spyOn(Range.prototype, 'getClientRects').mockReturnValue([
    { left: 10, top: 20, width: 100, height: 12 },
  ] as unknown as DOMRectList)
  const box = spyOn(
    HTMLElement.prototype,
    'getBoundingClientRect',
  ).mockReturnValue({ left: 0, top: 0, width: 400, height: 500 } as DOMRect)
  const { container, scrollIntoView } = await pdfObject(client)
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
  await click(
    await waitFor(() =>
      container.querySelector<HTMLButtonElement>('[data-highlight-action]'),
    ),
  )

  const markdown = client.getQueryData<Note>(noteKey('body-pdf'))!.markdown
  const [highlight] = parseHighlights(markdown).slice(-1)
  expect(highlight?.page).toBe(1)
  expect(highlight?.text).toBe(span.textContent.replace(/\s+/g, ' ').trim())
  expect(markdown.startsWith('Reading notes\n\n> [!highlight] Page 1')).toBe(
    true,
  )

  // The mark sits where the text is; pressing it scrolls to the block.
  const mark = await waitFor(() =>
    container.querySelector<HTMLElement>(
      `button[data-highlight-id="${highlight!.id}"]`,
    ),
  )
  expect(mark.style.left).toBe('2.5%')
  await click(mark)
  expect(scrollIntoView).toHaveBeenCalledTimes(1)
  expect(scrollIntoView.mock.contexts[0]).toBe(
    container.querySelector(
      `div[data-body] [data-highlight-id="${highlight!.id}"]`,
    ),
  )

  // Deleting the block removes the mark.
  await act(async () => {
    seedNote(client, 'body-pdf', 'Reading notes')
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
  seedNote(
    client,
    'body-pdf',
    withHighlight('Reading notes', {
      id: 'abc123',
      text: 'Inventory',
      page: 2,
    }),
  )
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
    useHighlightJump.setState({ jump: { id: 'abc123', page: 2 } })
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
