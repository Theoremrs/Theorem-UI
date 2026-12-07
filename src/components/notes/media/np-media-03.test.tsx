// SOURCING: none — bun:test over the paste plugin, UrlChoice and the weblink's page, answered by installFakeTheorem
import { afterEach, beforeAll, expect, test } from 'bun:test'
import { act } from 'react'
import { installFakeTheorem } from '@/stories/fake-theorem'
import {
  buttonNamed,
  cleanup,
  click,
  waitFor,
} from '../../../../test/blocks/render'
import { fakeWorkspace } from '../../../../test/workspace'
import { MediaObjectView } from './media-object-view'
import { mediaPaste, useMediaPaste } from './media-paste'
import { UrlChoice } from './url-choice'
import { editorWith, filesRoutes, queries, renderWith } from './media-test-kit'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
let restore = () => {}
afterEach(async () => {
  restore()
  useMediaPaste.setState({ choice: undefined, failure: undefined })
  await cleanup()
})

const ARTICLE = 'https://example.com/field-notes'

test('NP-MEDIA-03: a pasted URL offers Weblink, and choosing it swaps the link for the object', async () => {
  let asked: unknown
  restore = installFakeTheorem({
    ...filesRoutes({ properties: {} }),
    'POST /api/media/v1/objects': async (_, request) => {
      asked = Object.fromEntries(await request.formData())
      return {
        object_id: 'obj_w',
        class: 'weblink',
        embed: '![[Weblink/Field notes.md]]',
      }
    },
  })
  const { view, host } = editorWith([mediaPaste()])
  // happy-dom lays nothing out, so the editor cannot say where the caret is.
  view.coordsAtPos = () => ({ left: 8, right: 8, top: 4, bottom: 20 })
  const { container } = await renderWith(queries(), <UrlChoice />)
  const paste = new Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(paste, 'clipboardData', {
    value: {
      types: ['text/plain'],
      files: [],
      getData: (type: string) => (type === 'text/plain' ? ARTICLE : ''),
    },
  })
  await act(async () => {
    view.dom.dispatchEvent(paste)
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
  // The link is there as pasted, with the choice beside it.
  expect(view.state.doc.textContent).toBe(ARTICLE)
  await click(await waitFor(() => buttonNamed(container, 'Weblink')))
  await waitFor(() => !container.querySelector('[data-url-choice]'))
  expect(asked).toEqual({ url: ARTICLE })
  const embeds: string[] = []
  view.state.doc.descendants((node) => {
    if (node.type.name === 'wikiEmbed') embeds.push(node.attrs.value)
  })
  expect(embeds).toEqual(['Weblink/Field notes.md'])
  expect(view.state.doc.textContent).toBe('')
  view.destroy()
  host.remove()
})

test('NP-MEDIA-03: choosing Link keeps the pasted link and asks nothing of Theorem', async () => {
  let posts = 0
  restore = installFakeTheorem({
    ...filesRoutes({ properties: {} }),
    'POST /api/media/v1/objects': () => void posts++,
  })
  const { view, host } = editorWith([mediaPaste()])
  view.coordsAtPos = () => ({ left: 8, right: 8, top: 4, bottom: 20 })
  const { container } = await renderWith(queries(), <UrlChoice />)
  const paste = new Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(paste, 'clipboardData', {
    value: {
      types: ['text/plain'],
      files: [],
      getData: (type: string) => (type === 'text/plain' ? ARTICLE : ''),
    },
  })
  await act(async () => {
    view.dom.dispatchEvent(paste)
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
  await click(await waitFor(() => buttonNamed(container, 'Link')))
  expect(container.querySelector('[data-url-choice]')).toBeNull()
  expect(posts).toBe(0)
  expect(view.state.doc.textContent).toBe(ARTICLE)
  view.destroy()
  host.remove()
})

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
