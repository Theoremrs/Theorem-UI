// SOURCING: none — bun:test over happy-dom with the repo's render helpers; a fake Theorem served through globalThis.fetch
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  spyOn,
  test,
} from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/blocks/render'
import { useCapture } from './capture-state'
import { QuickCapture } from './quick-capture'

let appends: Array<Record<string, unknown>>
let fetchSpy: ReturnType<typeof spyOn>
const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM

beforeAll(() => {
  page.setURL('http://localhost:3000/')
  fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    const request = new Request(input, init)
    const path = new URL(request.url).pathname
    if (path.endsWith('/bootstrap'))
      return Response.json({ csrfToken: 'csrf', tenantId: 't' })
    appends.push((await request.json()) as Record<string, unknown>)
    return Response.json({
      schema: 'theorem-files/1',
      path: 'Daily/x.md',
      entryId: 'e',
      documentId: 'd',
      created: false,
      contentHash: 'h',
    })
  }) as typeof fetch)
})
afterAll(() => {
  fetchSpy.mockRestore()
  page.setURL('about:blank')
})
beforeEach(() => {
  appends = []
  useCapture.setState({ open: false, draft: '' })
})
afterEach(cleanup)

const mount = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <QuickCapture />
    </QueryClientProvider>,
  )
const field = () => document.querySelector<HTMLTextAreaElement>('textarea')
const type = (text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )!.set!.call(field(), text)
    field()!.dispatchEvent(new Event('input', { bubbles: true }))
  })
const button = (name: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === name)!

test('type and press Enter: the text is appended to today and the draft is gone', async () => {
  await mount()
  await act(async () => useCapture.getState().show())
  await waitFor(field)
  await type('Call Sam')
  await act(async () => {
    field()!.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
      }),
    )
  })
  await waitFor(() => appends.length)
  expect(appends[0]).toMatchObject({ period: 'day', markdown: 'Call Sam' })
  await waitFor(() => !useCapture.getState().open)
  expect(useCapture.getState().draft).toBe('')
})

test('a draft can be kept, and then discarded', async () => {
  await mount()
  await act(async () => useCapture.getState().show())
  await waitFor(field)
  await type('half a thought')
  await act(async () => button('Keep draft').click())
  expect(useCapture.getState()).toMatchObject({
    open: false,
    draft: 'half a thought',
  })
  await act(async () => useCapture.getState().show())
  await waitFor(() => field()?.value === 'half a thought')
  await act(async () => button('Discard').click())
  expect(useCapture.getState()).toMatchObject({ open: false, draft: '' })
  expect(appends).toEqual([])
})
