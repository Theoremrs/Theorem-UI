// SOURCING: none — bun:test over the weblink's page, answered by installFakeTheorem
import { afterEach, beforeAll, expect, test } from 'bun:test'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { cleanup, click, waitFor } from '../../../../test/blocks/render'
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

const ARTICLE = 'https://example.com/field-notes'

test('NP-MEDIA-03: the Weblink object has a title, description and image, and its reader tab shows the article', async () => {
  restore = installFakeTheorem(
    filesRoutes({
      properties: {
        class: 'Weblink',
        title: 'Field notes',
        url: ARTICLE,
        site: 'example.com',
        description: 'Notes from the field',
        image: 'https://example.com/cover.png',
        extracted_text: 'First paragraph of the article.\n\nSecond paragraph.',
      },
    }),
  )
  const { container } = await renderWith(
    queries(),
    <MediaObjectView
      path="Weblink/Field notes.md"
      client={fakeWorkspace({}).client}
    />,
  )
  const card = await waitFor(() =>
    container.querySelector('[data-weblink-card]'),
  )
  expect(card.textContent).toContain('Field notes')
  expect(card.textContent).toContain('example.com')
  expect(card.textContent).toContain('Notes from the field')
  expect(card.querySelector('img')?.getAttribute('src')).toBe(
    'https://example.com/cover.png',
  )
  await click(container.querySelector('[role="tab"]:nth-child(2)')!)
  const reader = await waitFor(() =>
    container.querySelector('[data-weblink-reader]'),
  )
  expect([...reader.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
    'First paragraph of the article.',
    'Second paragraph.',
  ])
})
