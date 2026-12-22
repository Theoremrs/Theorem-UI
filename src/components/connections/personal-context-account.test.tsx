// Another tab can sign a different person in. Nothing read or typed for one
// person may be shown to, or written for, the next.
import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  buttonNamed,
  cleanup,
  click,
  render,
  waitFor,
} from '../../../test/blocks/render'
import { PersonalContextSection } from './personal-context'

const ROOT = '/api/files/v1/personal-context/profiles/personal'
type Person = 'alice' | 'bob'

let restore: (() => void) | undefined
const clients: QueryClient[] = []
const originalUrl = window.location.href

beforeEach(() => {
  window.location.href = 'https://theorem.test/'
})

afterEach(async () => {
  await cleanup()
  clients.splice(0).forEach((client) => client.clear())
  restore?.()
  restore = undefined
  window.location.href = originalUrl
})

/** One server, two people; `signedIn` is what the browser's cookie says. */
function serve(refuseSave?: () => void) {
  const state = { signedIn: 'alice' as Person }
  const writes: Array<{ path: string; by: Person; csrf: string | null }> = []
  const fetch = spyOn(window, 'fetch').mockImplementation((async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    const request = new Request(input, init)
    const { pathname } = new URL(request.url)
    const person = state.signedIn
    if (pathname.endsWith('/bootstrap'))
      return Response.json({
        csrfToken: `csrf-${person}`,
        tenantId: 'tenant',
        principalId: person,
      })
    if (pathname === '/api/files/v1/archive/conflicts')
      return Response.json({ conflicts: [] })
    if (pathname === '/api/files/v1/entries')
      return Response.json({
        entries: ['one', 'two'].map((name) => ({
          path: `${person}/${name}.md`,
          document: {
            documentId: `${person}-${name}`,
            documentKind: 'authored',
          },
        })),
      })
    // Both people are at the same selection revision.
    if (pathname === ROOT && request.method === 'GET')
      return Response.json({ revision: 2, documentIds: [`${person}-one`] })
    writes.push({
      path: pathname,
      by: person,
      csrf: request.headers.get('x-csrf-token'),
    })
    if (pathname === ROOT && refuseSave) {
      refuseSave()
      return Response.json({ code: 'csrf' }, { status: 403 })
    }
    if (pathname === `${ROOT}/reviews`)
      return Response.json({
        digest: 'reviewed',
        preview: [
          {
            oldPath: 'alice/one.md',
            newPath: 'alice/one.md',
            basePosition: 1,
            before: 'Alice private before',
            after: 'Alice private after',
          },
        ],
        plan: {
          edits: ['alice/one.md'],
          creations: [],
          deletions: [],
          renames: {},
          conflicts: [],
        },
      })
    return Response.json({ revision: 3, documentIds: [] })
  }) as typeof window.fetch)
  restore = () => fetch.mockRestore()
  return { state, writes }
}

async function settings() {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  })
  clients.push(client)
  const { container } = await render(
    <QueryClientProvider client={client}>
      <PersonalContextSection />
    </QueryClientProvider>,
  )
  await waitFor(() => container.querySelector('details'))
  return container
}

/** Opens the notes and ticks the second one, without saving. */
async function tickSecondNote(container: HTMLElement) {
  await click(buttonNamed(container, 'Choose notes')!)
  const boxes = await waitFor(() => {
    const found = container.querySelectorAll<HTMLInputElement>('label input')
    return found.length === 2 && found
  })
  await click(boxes[1]!)
  await waitFor(() => container.textContent.includes('Selection not saved'))
}

async function reviewAnEdit(container: HTMLElement) {
  const input = container.querySelector<HTMLInputElement>('input[type=file]')!
  const file = new File(
    [
      JSON.stringify({
        profileId: 'personal',
        candidate: {
          schema: 'theorem-personal-context/1',
          profileRevision: 2,
          reviewKey: 'alice-key',
          archive: 'alice-edit',
        },
      }),
    ],
    'proposal.json',
  )
  Object.defineProperty(input, 'files', { value: [file], configurable: true })
  await act(async () =>
    input.dispatchEvent(new Event('change', { bubbles: true })),
  )
  await click(buttonNamed(container, 'Preview edit')!)
  await waitFor(() => container.textContent.includes('Alice private after'))
}

const nothingOfAlices = (container: HTMLElement) => {
  expect(container.textContent).not.toContain('Alice private')
  expect(container.textContent).not.toContain('alice/')
  expect(buttonNamed(container, 'Apply reviewed changes')).toBeUndefined()
  expect(container.textContent).not.toContain('Selection not saved')
}

test('returning after someone else signed in clears the first person’s screen', async () => {
  const { state, writes } = serve()
  const container = await settings()
  await tickSecondNote(container)
  await reviewAnEdit(container)

  state.signedIn = 'bob'
  await act(async () => {
    window.dispatchEvent(new Event('focus'))
  })
  await waitFor(() =>
    container.textContent.includes('The signed-in account changed.'),
  )
  await waitFor(() => container.textContent.includes('Selection saved'))
  nothingOfAlices(container)
  await tickSecondNote(container)
  expect(container.textContent).toContain('bob/two.md')
  expect(writes.map((write) => write.by)).toEqual(['alice'])

  // Back again: the first person's reads are still cached, so nothing but the
  // owner tells the two screens apart.
  state.signedIn = 'alice'
  await act(async () => {
    window.dispatchEvent(new Event('focus'))
    await new Promise((resolve) => setTimeout(resolve, 30))
  })
  await waitFor(() => container.textContent.includes('Selection saved'))
  expect(container.textContent).not.toContain('bob/')
  expect(container.textContent).not.toContain('Selection not saved')
})

test('a save made after an unnoticed switch is not sent', async () => {
  const { state, writes } = serve()
  const container = await settings()
  await tickSecondNote(container)

  state.signedIn = 'bob'
  await click(buttonNamed(container, 'Save selection')!)
  await waitFor(() =>
    container.textContent.includes('The signed-in account changed.'),
  )
  await waitFor(() => container.textContent.includes('Selection saved'))
  nothingOfAlices(container)
  expect(writes).toEqual([])
})

test('the resend after a 403 is not made under another account', async () => {
  let server: ReturnType<typeof serve>
  server = serve(() => {
    server.state.signedIn = 'bob'
  })
  const container = await settings()
  await tickSecondNote(container)
  await click(buttonNamed(container, 'Save selection')!)
  await waitFor(() =>
    container.textContent.includes('The signed-in account changed.'),
  )
  expect(server.writes).toEqual([
    { path: ROOT, by: 'alice', csrf: 'csrf-alice' },
  ])
})

test('the resend after a 403 is made for the same person', async () => {
  const { writes } = serve(() => {})
  const container = await settings()
  await tickSecondNote(container)
  await click(buttonNamed(container, 'Save selection')!)
  await waitFor(() => writes.length === 2)
  expect(writes.map((write) => write.by)).toEqual(['alice', 'alice'])
})
