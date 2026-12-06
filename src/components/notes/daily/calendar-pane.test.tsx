// SOURCING: none — bun:test over happy-dom with the repo's render helpers; a fake Theorem Files API served through globalThis.fetch
import { afterAll, afterEach, beforeAll, expect, spyOn, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/blocks/render'
import { invalidateNotesIndex } from '@/lib/theorem/notes-index/links'
import { CalendarPane } from './calendar-pane'

const at = (day: string) => new Date(`${day}T12:00:00`).getTime()
const entry = (path: string, day: string, id: string) => ({
  path,
  kind: 'file',
  mtimeMs: at(day),
  document: { documentId: id },
})
const ENTRIES = [
  entry('Daily/2026-11-12.md', '2026-11-12', 'doc:d12'),
  entry('Daily/2026-11-20.md', '2026-11-20', 'doc:d20'),
  entry('Plans/Roadmap.md', '2026-11-12', 'doc:road'),
  entry('Plans/Other.md', '2026-11-03', 'doc:other'),
]
let fetchSpy: ReturnType<typeof spyOn>
const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM

beforeAll(() => {
  page.setURL('http://localhost:3000/')
  fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
    input: RequestInfo | URL,
  ) => {
    const path = new URL(new Request(input).url).pathname
    if (path.endsWith('/entries')) return Response.json({ entries: ENTRIES })
    if (path.endsWith('/backlinks'))
      return Response.json({
        links: [
          {
            from: 'Plans/Other.md',
            target: '2026-11-12',
            kind: 'wikilink',
            line: 3,
          },
        ],
      })
    return Response.json({})
  }) as typeof fetch)
})
afterAll(() => {
  fetchSpy.mockRestore()
  page.setURL('about:blank')
})
afterEach(cleanup)

test('days with a daily note are marked, and clicking one opens it', async () => {
  const days: Date[] = []
  const notes: string[] = []
  const view = await render(
    <QueryClientProvider client={new QueryClient()}>
      <CalendarPane
        today={new Date('2026-11-29T12:00:00')}
        openDay={(d) => days.push(d)}
        openNote={(id) => notes.push(id)}
      />
    </QueryClientProvider>,
  )
  const button = (day: number) =>
    [...view.container.querySelectorAll('button')].find(
      (b) => b.textContent === String(day) && b.closest('td'),
    )!
  await waitFor(() => button(12).closest('td')?.className.includes('underline'))
  expect(button(20).closest('td')!.className).toContain('underline')
  expect(button(13).closest('td')!.className).not.toContain('underline')
  await act(async () => button(12).click())
  expect(days.map((d) => d.getDate())).toEqual([12])
  // The day list: its note, what was edited that day, and what refers to it.
  await waitFor(() => view.container.textContent.includes('Roadmap'))
  const text = view.container.textContent
  expect(text).toContain('2026-11-12')
  expect(text).toContain('Roadmap')
  await waitFor(() => view.container.textContent.includes('Other'))
  const rows = [...view.container.querySelectorAll('section button')]
  await act(async () =>
    (rows.find((r) => r.textContent === 'Roadmap') as HTMLElement).click(),
  )
  expect(notes).toEqual(['doc:road'])
})

test('the calendar reads again when the notes index is invalidated', async () => {
  const client = new QueryClient()
  await render(
    <QueryClientProvider client={client}>
      <CalendarPane
        today={new Date('2026-11-29T12:00:00')}
        openDay={() => {}}
        openNote={() => {}}
      />
    </QueryClientProvider>,
  )
  const entriesCalls = () =>
    fetchSpy.mock.calls.filter(([input]: [RequestInfo | URL]) =>
      new URL(new Request(input).url).pathname.endsWith('/entries'),
    ).length
  await waitFor(() => entriesCalls() > 0)
  const before = entriesCalls()
  await act(async () => void invalidateNotesIndex(client))
  await waitFor(() => entriesCalls() > before)
})
