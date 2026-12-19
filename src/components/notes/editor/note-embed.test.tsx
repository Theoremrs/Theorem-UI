// SOURCING: bun:test over happy-dom with the repo's render helpers (test/blocks/render), a QueryClientProvider as the app has, and a fake LinkApi (resolve, vault client) supplied through NoteLinksContext.
import { afterEach, beforeAll, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/blocks/render'
import { embedSettings } from './embed-settings'
import { NoteLinksContext } from './link-api'
import type { LinkApi } from './link-api'
import { EmbedBody } from './note-embed'

// pdf.js runs its worker in this thread from window.pdfjsWorker, as the
// PDF handler's and media tests load it. Without it pdf.js tries the bundled
// worker URL, fails, and keeps that failure for every later file in the run.
beforeAll(async () => {
  await import('react-pdf/dist/pdf.worker.entry.js')
})
afterEach(cleanup)

const client = {
  workspace: { id: 'vault' },
  subscribe: () => () => undefined,
  read: async () => ({ bytes: new Uint8Array([137, 80, 78, 71]) }),
}

const api = {
  useVault: () => client,
  // Only a link asked from the note it is in leads anywhere.
  resolve: async (target: string, source?: string) => ({
    path: source === 'doc-source' ? `Files/${target}` : undefined,
    entryId: `file:${target}`,
    candidates: [],
  }),
} as unknown as LinkApi

async function embed(
  value: string,
  alias: string | null,
  onResize: (width: number) => void = () => {},
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: 0 } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <NoteLinksContext value={{ documentId: 'doc-source', api }}>
        <EmbedBody value={value} alias={alias} onResize={onResize} />
      </NoteLinksContext>
    </QueryClientProvider>,
  )
}

test('an embed reads its size and its page', () => {
  expect(embedSettings('img.png', '300')).toMatchObject({
    kind: 'image',
    width: 300,
  })
  expect(embedSettings('photo.jpg', '300x200')).toMatchObject({
    width: 300,
    height: 200,
  })
  expect(embedSettings('paper.pdf#page=3', null)).toMatchObject({
    target: 'paper.pdf',
    kind: 'pdf',
    page: 3,
  })
  expect(embedSettings('Other note#Setup', null)).toMatchObject({
    kind: 'note',
    heading: 'Setup',
  })
})

test('an image is shown at its width, and dragging its edge reports the new one', async () => {
  const widths: number[] = []
  const { container } = await embed('img.png', '300', (w) => widths.push(w))
  const image = await waitFor(() => container.querySelector('img'))
  expect(image.getAttribute('width')).toBe('300')
  const handle = container.querySelector('[role="separator"]')!
  await act(async () => {
    handle.dispatchEvent(pointer('pointerdown', 100))
    handle.dispatchEvent(pointer('pointermove', 160))
    handle.dispatchEvent(pointer('pointerup', 160))
  })
  expect(widths).toEqual([360])
})

/** A pointer event as the captured handle receives it. */
const pointer = (type: string, clientX: number) =>
  new PointerEvent(type, { bubbles: true, clientX, pointerId: 1 })

test('a cancelled drag reports nothing and puts the image back at its width', async () => {
  const widths: number[] = []
  const { container } = await embed('img.png', '300', (w) => widths.push(w))
  const image = await waitFor(() => container.querySelector('img'))
  const handle = container.querySelector('[role="separator"]')!
  await act(async () => {
    handle.dispatchEvent(pointer('pointerdown', 100))
    handle.dispatchEvent(pointer('pointermove', 160))
    handle.dispatchEvent(pointer('pointercancel', 160))
  })
  expect(widths).toEqual([])
  expect(image.getAttribute('width')).toBe('300')
})

test('an image unmounted mid-drag leaves nothing listening on the window', async () => {
  const widths: number[] = []
  const { container } = await embed('img.png', '300', (w) => widths.push(w))
  await waitFor(() => container.querySelector('img'))
  const handle = container.querySelector('[role="separator"]')!
  await act(async () => {
    handle.dispatchEvent(pointer('pointerdown', 100))
    handle.dispatchEvent(pointer('pointermove', 160))
  })
  await cleanup()
  window.dispatchEvent(pointer('pointermove', 220))
  window.dispatchEvent(pointer('pointerup', 220))
  expect(widths).toEqual([])
})

test('a PDF opens at the page its fragment names', async () => {
  const { container } = await embed('paper.pdf#page=3', null)
  const pdf = await waitFor(() => container.querySelector('[data-pdf-page]'))
  expect(pdf.getAttribute('data-pdf-page')).toBe('3')
})
