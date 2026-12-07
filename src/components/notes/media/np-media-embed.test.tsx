// SOURCING: none — bun:test over the real ![[...]] EmbedBody (note-embed) with a QueryClientProvider, a fake LinkApi through NoteLinksContext and the media routes answered by installFakeTheorem; the highlight is made in the embedded weblink's reader and lands in the object's body. NP-MEDIA-04
import { afterEach, beforeAll, expect, test } from 'bun:test'
import { QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { noteKey } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { cleanup, click, render, waitFor } from '../../../../test/blocks/render'
import { fakeWorkspace } from '../../../../test/workspace'
import { NoteLinksContext } from '../editor/link-api'
import type { LinkApi } from '../editor/link-api'
import { EmbedBody } from '../editor/note-embed'
import { parseHighlights } from './highlights'
import { filesRoutes, queries, seedNote } from './media-test-kit'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
let restore = () => {}
afterEach(async () => {
  restore()
  await cleanup()
})

const vault = fakeWorkspace({}).client
const api = {
  useVault: () => vault,
  vaultPathOf: async () => 'Notes/Source.md',
  resolve: async (target: string) => ({
    path: target,
    entryId: `file:${target}`,
    candidates: [],
  }),
} as unknown as LinkApi

test('NP-MEDIA-04: a weblink embedded in a note offers the highlight button, and the highlight lands in the object body', async () => {
  restore = installFakeTheorem(
    filesRoutes({
      properties: {
        class: 'Weblink',
        body: 'body-web',
        url: 'https://example.com/a',
        extracted_text: 'The quick brown fox jumps over the lazy dog.',
      },
    }),
  )
  const client = queries()
  seedNote(client, 'body-web', 'Notes')
  const { container } = await render(
    <QueryClientProvider client={client}>
      <NoteLinksContext value={{ documentId: 'doc-source', api }}>
        <EmbedBody value="Weblink/A.link" alias={null} onResize={() => {}} />
      </NoteLinksContext>
    </QueryClientProvider>,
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
  expect(parseHighlights(markdown).map((h) => h.text)).toEqual([
    'quick brown fox',
  ])
})
