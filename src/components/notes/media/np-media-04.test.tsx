// SOURCING: none — bun:test over MediaObjectView's weblink reader and the shared note cache the body is held in
import { afterEach, beforeAll, expect, spyOn, test } from 'bun:test'
import { act } from 'react'
import { noteKey } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { cleanup, click, waitFor } from '../../../../test/blocks/render'
import { fakeWorkspace } from '../../../../test/workspace'
import { parseHighlights } from './highlights'
import { MediaObjectView } from './media-object-view'
import { filesRoutes, queries, renderWith, seedNote } from './media-test-kit'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
let restore = () => {}
afterEach(async () => {
  restore()
  await cleanup()
})

test('NP-MEDIA-04: a highlight in the reader becomes a block in the weblink body, marked in the reader, and the mark jumps to it', async () => {
  restore = installFakeTheorem(
    filesRoutes({
      properties: {
        class: 'Weblink',
        body: 'body-web',
        url: 'https://example.com/a',
        extracted_text:
          'The quick brown fox jumps over the lazy dog.\n\nAnother paragraph.',
      },
    }),
  )
  const client = queries()
  seedNote(client, 'body-web', 'Notes')
  const scrolled = spyOn(HTMLElement.prototype, 'scrollIntoView')
  const { container } = await renderWith(
    client,
    <MediaObjectView
      path="Weblink/A.md"
      client={fakeWorkspace({}).client}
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
  await click(
    await waitFor(() =>
      container.querySelector<HTMLButtonElement>('[data-highlight-action]'),
    ),
  )

  const markdown = client.getQueryData<Note>(noteKey('body-web'))!.markdown
  const [highlight] = parseHighlights(markdown)
  expect(highlight).toMatchObject({ text: 'quick brown fox' })
  // A reader highlight has no page.
  expect(highlight?.page).toBeUndefined()
  expect(markdown).toContain('> [!highlight]\n> quick brown fox ^')

  const mark = await waitFor(() =>
    container.querySelector<HTMLElement>(
      `mark[data-highlight-id="${highlight!.id}"]`,
    ),
  )
  expect(mark.textContent).toBe('quick brown fox')
  await click(mark)
  expect(scrolled.mock.contexts[0]).toBe(
    container.querySelector(
      `[data-body] [data-highlight-id="${highlight!.id}"]`,
    ),
  )
  scrolled.mockRestore()
})
