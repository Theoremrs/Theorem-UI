// SOURCING: none — bun:test over MediaObjectView's weblink reader and the shared note cache the body is held in
import { afterEach, beforeAll, expect, spyOn, test } from 'bun:test'
import { act } from 'react'
import { noteKey } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { cleanup, click, waitFor } from '../../../../test/blocks/render'
import { fakeWorkspace } from '../../../../test/workspace'
import { MediaObjectView } from './media-object-view'
import {
  filesRoutes,
  highlightsOf,
  queries,
  renderWith,
  seedNote,
  seedPageNote,
} from './media-test-kit'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
let restore = () => {}
afterEach(async () => {
  restore()
  await cleanup()
})

const WEBLINK = filesRoutes({
  properties: {
    class: 'Weblink',
    body: 'body-web',
    url: 'https://example.com/a',
    extracted_text:
      'The quick brown fox jumps over the lazy dog.\n\nAnother paragraph.',
  },
})

/** The weblink object with its body drawing each highlight block as Editor.js does. */
function weblink(client: ReturnType<typeof queries>) {
  return renderWith(
    client,
    <MediaObjectView
      path="Weblink/A.md"
      client={fakeWorkspace({}).client}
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
}

/** Select 'quick brown fox' in the reader and release the pointer over it. */
async function selectInReader(container: HTMLElement) {
  await click(
    await waitFor(() => container.querySelector('[role="tab"]:nth-child(2)')),
  )
  const paragraph = await waitFor(() =>
    container.querySelector('[data-weblink-reader] p'),
  )
  const text = paragraph.firstChild!.firstChild as Text
  const range = document.createRange()
  range.setStart(text, 4)
  range.setEnd(text, 19)
  const selection = window.getSelection()!
  selection.removeAllRanges()
  selection.addRange(range)
  await act(async () => {
    container
      .querySelector('[data-weblink-reader]')!
      .dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  })
}

test('NP-MEDIA-04: a reader selection offers a highlight when the weblink body is a page', async () => {
  restore = installFakeTheorem(WEBLINK)
  const client = queries()
  seedPageNote(client, 'body-web')
  const { container } = await weblink(client)
  await selectInReader(container)
  expect(
    await waitFor(() =>
      container.querySelector<HTMLButtonElement>('[data-highlight-action]'),
    ),
  ).toBeTruthy()
})

test('NP-MEDIA-04: a body that is not a page is shown as saved, and a reader selection offers no highlight', async () => {
  restore = installFakeTheorem(WEBLINK)
  const client = queries()
  seedNote(client, 'body-web', 'Notes')
  const { container } = await weblink(client)
  await selectInReader(container)
  await act(() => new Promise((done) => setTimeout(done, 50)))
  expect(container.querySelector('[data-highlight-action]')).toBeNull()
  expect(client.getQueryData<Note>(noteKey('body-web'))!.markdown).toBe('Notes')
})

test('NP-MEDIA-04: a highlight block of the body is marked in the reader, and the mark jumps to it', async () => {
  restore = installFakeTheorem(WEBLINK)
  const client = queries()
  seedPageNote(client, 'body-web', [{ id: 'k3x9ab', text: 'quick brown fox' }])
  const scrolled = spyOn(Element.prototype, 'scrollIntoView')
  const { container } = await weblink(client)
  await click(
    await waitFor(() => container.querySelector('[role="tab"]:nth-child(2)')),
  )
  const mark = await waitFor(() =>
    container.querySelector<HTMLElement>('mark[data-highlight-id="k3x9ab"]'),
  )
  expect(mark.textContent).toBe('quick brown fox')
  await click(mark)
  expect(scrolled.mock.contexts[0]).toBe(
    container.querySelector('[data-body] [data-id="k3x9ab"]'),
  )
  scrolled.mockRestore()
})
