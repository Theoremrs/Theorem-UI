// SOURCING: bun:test mounting the note's properties and the Properties pane with React into happy-dom, over the real note cache and property client, with installFakeTheorem answering the Files routes. NP-PROP-01, NP-PROP-03
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import type { ReactNode } from 'react'
import { cleanup, render, waitFor } from '../../../../test/blocks/render'
import { encodeNote } from '@/lib/theorem/note-canonical'
import { noteKey } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { NoteProperties } from './note-properties'
import { PropertiesPane } from './properties-pane'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))
afterEach(cleanup)

const wrap = (client: QueryClient, node: ReactNode) => (
  <QueryClientProvider client={client}>{node}</QueryClientProvider>
)
const note = (markdown: string): Note => ({
  documentId: 'doc-1',
  title: 'Glaze',
  markdown,
  revision: { position: 1 } as Note['revision'],
  canonical: encodeNote(markdown),
  documentKind: 'note',
  editable: true,
  origin: { kind: 'user_authored' } as Note['origin'],
  retired: false,
})
const setValue = (input: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
const click = (el: Element | null | undefined) => {
  expect(el).toBeTruthy()
  return act(async () => (el as HTMLElement).click())
}
const button = (text: string) =>
  [...document.querySelectorAll('button')].find((b) =>
    b.textContent.trim().startsWith(text),
  )

test('NP-PROP-01: each property shows the control its type calls for', async () => {
  const client = new QueryClient()
  client.setQueryData(
    noteKey('doc-1'),
    note(
      '---\ndue: 2026-12-01\ndone: false\npages: 3\ntags: [a, b]\n---\n\nBody\n',
    ),
  )
  const restore = installFakeTheorem({
    'GET /api/files/v1/properties/catalog': () => ({ properties: [] }),
  })
  try {
    await render(wrap(client, <NoteProperties documentId="doc-1" />))
    const field = (name: string) =>
      document.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!
    await waitFor(() => field('due'))
    expect(field('due').type).toBe('date')
    expect(field('done').type).toBe('checkbox')
    expect(field('pages').type).toBe('number')
    expect(field('tags').value).toBe('a, b')
    expect(document.querySelector('[data-properties-refusal]')).toBeNull()
  } finally {
    restore()
  }
})

test('a change to a property says plainly that a page cannot keep it yet, saves nothing, and puts the old value back', async () => {
  const start =
    '---\ndue: 2026-12-01\ndone: false\npages: 3\n---\n\nBody\n'
  const client = new QueryClient()
  client.setQueryData(noteKey('doc-1'), note(start))
  const requests: string[] = []
  const restore = installFakeTheorem({
    'GET /api/files/v1/properties/catalog': () => ({ properties: [] }),
    'PUT /api/files/v1/content': () => {
      requests.push('write')
      return {}
    },
  })
  try {
    await render(wrap(client, <NoteProperties documentId="doc-1" />))
    const field = (name: string) =>
      document.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!
    await waitFor(() => field('due'))

    await setValue(field('due'), '2026-12-09')
    const refusal = () =>
      document.querySelector('[data-properties-refusal]')?.textContent
    expect(refusal()).toBe("Theorem can't save properties on a page yet.")
    // The control shows the value the note holds again.
    expect(field('due').value).toBe('2026-12-01')

    await click(field('done'))
    expect(field('done').checked).toBe(false)
    await click(document.querySelector('[aria-label="Remove pages"]'))
    expect(field('pages').value).toBe('3')
    await click(button('Add property'))
    expect(document.querySelector('[data-property="pages"]')).toBeTruthy()

    // Nothing was written, and the note is not left unsaved.
    expect(requests).toEqual([])
    expect(client.getQueryData<Note>(noteKey('doc-1'))!.markdown).toBe(start)
  } finally {
    restore()
  }
})

test('a note asks what types the vault gives its properties once it has one, and not before', async () => {
  const client = new QueryClient()
  client.setQueryData(noteKey('doc-1'), note('Body\n'))
  let reads = 0
  const restore = installFakeTheorem({
    'GET /api/files/v1/properties/catalog': () => {
      reads += 1
      return { properties: [{ name: 'due', type: 'date', count: 4 }] }
    },
  })
  try {
    await render(wrap(client, <NoteProperties documentId="doc-1" />))
    await waitFor(() => button('Add property'))
    await act(() => new Promise((done) => setTimeout(done, 20)))
    expect(reads).toBe(0)

    // The note gains a property: only now does it ask what type the vault gives it.
    await act(async () => {
      client.setQueryData(
        noteKey('doc-1'),
        note('---\ndue: 2026-12-01\n---\n\nBody\n'),
      )
    })
    const due = () =>
      document.querySelector<HTMLInputElement>('input[aria-label="due"]')
    await waitFor(() => (due()?.type === 'date' ? due() : undefined))
    expect(reads).toBe(1)
  } finally {
    restore()
  }
})

test('NP-PROP-03: the pane lists names with counts, previews a rename, applies it and undoes it, and retypes', async () => {
  const sent: Record<string, unknown>[] = []
  const restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
    'GET /api/files/v1/properties/catalog': () => ({
      properties: [{ name: 'due', type: 'date', count: 4 }],
    }),
    'PUT /api/files/v1/properties/catalog/:name': async (p, request) => {
      sent.push({ retype: p.name, ...((await request.json()) as object) })
      return {}
    },
    'POST /api/files/v1/properties/renames': async (_p, request) => {
      const body = (await request.json()) as Record<string, unknown>
      sent.push(body)
      return body.dryRun
        ? {
            planId: 'plan-1',
            changes: [{ path: 'a.md', before: 'due: x', after: 'deadline: x' }],
          }
        : { planId: 'plan-1', applied: 1, undoPlanId: 'undo-1' }
    },
  })
  try {
    await render(wrap(new QueryClient(), <PropertiesPane />))
    const row = await waitFor(() => button('due'))
    expect(row.textContent).toContain('4')
    await click(row)
    const name = await waitFor(() =>
      document.querySelector<HTMLInputElement>(
        'input[aria-label="New name for due"]',
      ),
    )
    await setValue(name, 'deadline')
    await click(button('Preview'))
    await waitFor(() => button('Rename in 1 note'))
    expect(document.body.textContent).toContain('a.md')
    await click(button('Rename in 1 note'))
    await waitFor(() => button('Undo'))
    expect(document.body.textContent).toContain(
      'Renamed due to deadline in 1 notes',
    )
    await click(button('Undo'))
    await waitFor(() => sent.length === 3)
    expect(sent[2]).toMatchObject({
      from: 'deadline',
      to: 'due',
      planId: 'undo-1',
    })

    const type = document.querySelector<HTMLSelectElement>(
      'select[aria-label="Type of due"]',
    )!
    await act(async () => {
      type.value = 'datetime'
      type.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await waitFor(() => sent.length === 4)
    expect(sent[3]).toMatchObject({ retype: 'due', type: 'datetime' })
  } finally {
    restore()
  }
})
