// SOURCING: none — bun:test over MediaObjectView's analysis, answered by installFakeTheorem as Theorem's ingest would leave the object
import { afterEach, beforeAll, expect, test } from 'bun:test'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { cleanup, waitFor } from '../../../../test/blocks/render'
import { fakeWorkspace } from '../../../../test/workspace'
import { MediaObjectView } from './media-object-view'
import { filesRoutes, queries, renderWith } from './media-test-kit'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
let restore = () => {}
afterEach(async () => {
  restore()
  await cleanup()
})

const view = (path: string) => (
  <MediaObjectView
    path={path}
    client={fakeWorkspace({ [path]: 'bytes' }).client}
  />
)

test('NP-AI-06: a receipt image shows its OCR text and summary', async () => {
  restore = installFakeTheorem(
    filesRoutes({
      properties: {
        class: 'Image',
        extracted_text: 'CORNER CAFE\nTotal 12.40',
        summary: 'A receipt from Corner Cafe for 12.40.',
      },
    }),
  )
  const { container } = await renderWith(queries(), view('Image/receipt.png'))
  const summary = await waitFor(() =>
    container.querySelector('[data-media-summary]'),
  )
  expect(summary.textContent).toBe('A receipt from Corner Cafe for 12.40.')
  expect(container.querySelector('[data-media-text]')?.textContent).toContain(
    'Total 12.40',
  )
})

test('NP-AI-06: a PDF shows its text page by page', async () => {
  restore = installFakeTheorem(
    filesRoutes({
      properties: {
        class: 'PDF',
        extracted_text: [
          { page: 1, text: 'Quarterly field notes' },
          { page: 2, text: 'Inventory of tools' },
        ],
      },
    }),
  )
  const { container } = await renderWith(queries(), view('Files/paper.pdf'))
  const pages = await waitFor(() => {
    const found = container.querySelectorAll('[data-media-text] [data-page]')
    return found.length === 2 ? [...found] : null
  })
  expect(
    pages.map((p) => [p.getAttribute('data-page'), p.textContent]),
  ).toEqual([
    ['1', 'Quarterly field notes'],
    ['2', 'Inventory of tools'],
  ])
})

test('NP-AI-06: an image Theorem is still reading says so, then shows its text when ingest finishes', async () => {
  let ready = false
  const routes = filesRoutes({ properties: {} })
  restore = installFakeTheorem({
    ...routes,
    'GET /api/files/v1/properties': () => ({
      schema: 'theorem-files/1',
      path: 'Image/receipt.png',
      properties: ready
        ? { class: 'Image', extracted_text: 'Total 12.40' }
        : { class: 'Image' },
    }),
  })
  const client = queries()
  const { container } = await renderWith(client, view('Image/receipt.png'))
  await waitFor(() => container.querySelector('[role="status"]'))
  expect(container.querySelector('[data-media-text]')).toBeNull()
  ready = true
  await client.invalidateQueries()
  await waitFor(() => container.querySelector('[data-media-text]'))
  expect(container.querySelector('[role="status"]')).toBeNull()
})
