// SOURCING: none — bun:test over the real MediaObjectView, the real route functions and the paste plugin, answered by installFakeTheorem and the in-memory workspace
import { afterEach, beforeAll, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, waitFor } from '../../../../test/blocks/render'
import { fakeWorkspace } from '../../../../test/workspace'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { createMediaObject, embedPath } from '@/lib/theorem/notes-index/media'
import { MediaObjectView } from './media-object-view'
import { mediaPaste } from './media-paste'
import {
  editorWith,
  filesRoutes,
  queries,
  renderWith,
  seedNote,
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

test('NP-MEDIA-01: an upload is sent as multipart and answers an object with its embed', async () => {
  let sent: { name: string; type: string } | undefined
  restore = installFakeTheorem({
    ...filesRoutes({ properties: {} }),
    'POST /api/media/v1/objects': async (_, request) => {
      const file = (await request.formData()).get('file') as File
      sent = { name: file.name, type: file.type }
      return { object_id: 'obj_1', class: 'PDF', embed: '![[PDF/Report.pdf]]' }
    },
  })
  const object = await createMediaObject(
    new File(['%PDF'], 'Report.pdf', { type: 'application/pdf' }),
  )
  expect(sent).toEqual({ name: 'Report.pdf', type: 'application/pdf' })
  expect(object).toEqual({
    objectId: 'obj_1',
    class: 'PDF',
    embed: '![[PDF/Report.pdf]]',
  })
  expect(embedPath(object.embed)).toBe('PDF/Report.pdf')
})

test('NP-MEDIA-01: a media object shows its properties, its backlinks from two notes, and its body', async () => {
  restore = installFakeTheorem(
    filesRoutes({
      properties: {
        class: 'File',
        body: 'body-1',
        size: '12 KB',
        extracted_text: '',
      },
      backlinks: ['Notes/One.md', 'Notes/Two.md', 'Notes/Two.md'],
      entries: [
        { path: 'Notes/One.md', documentId: 'one' },
        { path: 'Notes/Two.md', documentId: 'two' },
      ],
    }),
  )
  const client = queries()
  seedNote(client, 'body-1', 'My notes on the file')
  const { container } = await renderWith(
    client,
    <MediaObjectView
      path="Files/Report.bin"
      client={fakeWorkspace({ 'Files/Report.bin': 'x' }).client}
      body={(id) => <div data-body={id}>body takes notes</div>}
    />,
  )
  const links = await waitFor(() => {
    const found = container.querySelectorAll('ul[aria-label="Backlinks"] a')
    return found.length === 2 ? [...found] : null
  })
  await waitFor(() => links.every((a) => a.getAttribute('href')))
  expect(links.map((a) => a.getAttribute('href'))).toEqual([
    '/notes/one',
    '/notes/two',
  ])
  expect(
    container.querySelector('dl[aria-label="Properties"]')?.textContent,
  ).toContain('12 KB')
  expect(container.querySelector('[data-body="body-1"]')?.textContent).toBe(
    'body takes notes',
  )
})

test('NP-MEDIA-01: a file dropped into a note becomes an object and its embed in the note', async () => {
  restore = installFakeTheorem({
    ...filesRoutes({ properties: {} }),
    'POST /api/media/v1/objects': () => ({
      object_id: 'obj_2',
      class: 'PDF',
      embed: '![[PDF/Paper.pdf]]',
    }),
  })
  const { view, host } = editorWith([mediaPaste()], 'before')
  const drop = new Event('drop', { bubbles: true, cancelable: true })
  Object.defineProperty(drop, 'dataTransfer', {
    value: {
      types: ['Files'],
      getData: () => '',
      files: [new File(['%PDF'], 'Paper.pdf', { type: 'application/pdf' })],
    },
  })
  Object.defineProperty(drop, 'clientX', { value: 0 })
  Object.defineProperty(drop, 'clientY', { value: 0 })
  await act(async () => {
    view.dom.dispatchEvent(drop)
  })
  const embeds: string[] = []
  await waitFor(() => {
    view.state.doc.descendants((node) => {
      if (node.type.name === 'wikiEmbed') embeds.push(node.attrs.value)
    })
    return embeds.length > 0
  })
  expect(embeds).toEqual(['PDF/Paper.pdf'])
  view.destroy()
  host.remove()
})
