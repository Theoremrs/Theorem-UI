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

const clients: QueryClient[] = []
let restore: (() => void) | undefined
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

type Operation = { path: string; body: unknown }
type Saved = null | { revision: number; documentIds: string[] }

/** Answers the reads made on arrival; `write` answers everything sent. */
function serve(
  saved: Saved,
  write: (operation: Operation, count: number) => Response = () =>
    Response.json({}, { status: 404 }),
) {
  const operations: Operation[] = []
  const fetch = spyOn(window, 'fetch').mockImplementation((async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    const request = new Request(input, init)
    const { pathname } = new URL(request.url)
    if (pathname.endsWith('/bootstrap'))
      return Response.json({ csrfToken: 'test-csrf' })
    if (pathname === '/api/files/v1/archive/conflicts')
      return Response.json({ conflicts: [] })
    if (pathname === ROOT && request.method === 'GET')
      return saved
        ? Response.json({ ...saved, goalIds: [], spaceIds: [] })
        : Response.json({ code: 'not_found' }, { status: 404 })
    const operation = { path: pathname, body: await request.json() }
    operations.push(operation)
    return write(operation, operations.length)
  }) as typeof window.fetch)
  restore = () => fetch.mockRestore()
  return operations
}

async function settings() {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  })
  clients.push(client)
  const rendered = await render(
    <QueryClientProvider client={client}>
      <PersonalContextSection />
    </QueryClientProvider>,
  )
  await waitFor(() => rendered.container.querySelector('details'))
  return rendered
}

const candidate = {
  schema: 'theorem-personal-context/1',
  profileRevision: 3,
  reviewKey: 'offline-key',
  archive: 'exact-edit',
}

const reviewed = {
  digest: 'server-review',
  preview: [
    {
      oldPath: 'notes/selected.md',
      newPath: 'notes/selected.md',
      basePosition: 7,
      before: 'Original selected note',
      after: 'Proposed selected note',
    },
  ],
  plan: {
    edits: ['notes/selected.md'],
    creations: [],
    deletions: [],
    renames: {},
    conflicts: [],
  },
}

const applied = {
  changed: 1,
  created: 0,
  renamed: 0,
  quarantined: [],
  conflicts: [],
}

async function chooseFile(container: HTMLElement, contents: object) {
  const input = container.querySelector<HTMLInputElement>('input[type=file]')!
  const file = new File([JSON.stringify(contents)], 'proposal.json')
  Object.defineProperty(input, 'files', { value: [file], configurable: true })
  await act(async () =>
    input.dispatchEvent(new Event('change', { bubbles: true })),
  )
}

/** Chooses a proposal, previews it and waits for the answer. */
async function preview(container: HTMLElement) {
  await chooseFile(container, {
    profileId: 'personal',
    // A digest supplied with the file is never trusted.
    candidate: { ...candidate, reviewedDigest: 'untrusted' },
  })
  const button = buttonNamed(container, 'Preview edit')!
  expect(button.disabled).toBe(false)
  await click(button)
  return waitFor(
    () =>
      buttonNamed(container, 'Apply reviewed changes') ??
      container.querySelector('[role=alert]'),
  )
}

const selected = { revision: 3, documentIds: ['selected-note'] }

test('an empty selection offers a choice and nothing about publishing', async () => {
  serve(null)
  const { container } = await settings()
  expect(container.textContent).toContain('No notes selected.')
  expect(container.textContent).toContain('No model key is needed.')
  expect(buttonNamed(container, 'Save selection')).toBeDefined()
  expect(buttonNamed(container, 'Preview selection')).toBeUndefined()
  expect(container.textContent).not.toContain('GitHub')
})

test('a saved selection can be previewed and reviewed, not published', async () => {
  serve(selected)
  const { container } = await settings()
  expect(container.textContent).toContain('1 note selected')
  expect(buttonNamed(container, 'Preview selection')).toBeDefined()
  expect(buttonNamed(container, 'Enable sync')).toBeUndefined()
  expect(container.textContent).not.toContain('GitHub')
})

test('an offline file is previewed first, and a lost apply reply is retried as is', async () => {
  const operations = serve(selected, ({ path }, count) => {
    if (path === `${ROOT}/reviews`) return Response.json(reviewed)
    if (path === `${ROOT}/applications` && count === 2)
      return Response.json({ code: 'unavailable' }, { status: 503 })
    if (path === `${ROOT}/applications`) return Response.json(applied)
    return Response.json({}, { status: 404 })
  })
  const { container } = await settings()
  const result = await preview(container)
  expect(result.textContent).toBe('Apply reviewed changes')
  expect(container.textContent).toContain('Original selected note')
  expect(container.textContent).toContain('Proposed selected note')
  expect(operations).toEqual([{ path: `${ROOT}/reviews`, body: candidate }])
  await click(buttonNamed(container, 'Apply reviewed changes')!)
  await waitFor(() => operations.length === 2)
  expect(operations[1]).toEqual({
    path: `${ROOT}/applications`,
    body: { ...candidate, reviewedDigest: 'server-review' },
  })
  await waitFor(() =>
    container.textContent.includes('Theorem did not confirm the result'),
  )
  await click(buttonNamed(container, 'Apply reviewed changes')!)
  await waitFor(() =>
    container.textContent.includes('Theorem applied the reviewed changes'),
  )
  // The same bytes and the same review digest, so the owner can replay it.
  expect(operations[2]).toEqual(operations[1])
  expect(operations).toHaveLength(3)
  expect(container.textContent).not.toContain('did not confirm')
})

test('a note changed after review says nothing was written', async () => {
  const operations = serve(selected, ({ path }) =>
    path === `${ROOT}/reviews`
      ? Response.json(reviewed)
      : Response.json(
          { code: 'precondition_failed', detail: 'the review is stale' },
          { status: 412 },
        ),
  )
  const { container } = await settings()
  await preview(container)
  await click(buttonNamed(container, 'Apply reviewed changes')!)
  await waitFor(() => container.textContent.includes('nothing was written'))
  expect(operations).toHaveLength(2)
  // The refused review is no longer offered; previewing again is next.
  expect(buttonNamed(container, 'Apply reviewed changes')).toBeUndefined()
  expect(container.textContent).not.toContain('Proposed selected note')
  expect(document.activeElement?.textContent).toBe('Preview edit')
  // A refusal is an answer, not a lost reply.
  expect(container.textContent).not.toContain('did not confirm')
  expect(container.textContent).not.toContain('Theorem applied')
})

test('a proposal for another selection or revision is not sent', async () => {
  const operations = serve(selected, () => Response.json(reviewed))
  const { container } = await settings()
  await chooseFile(container, { profileId: 'other', candidate })
  await click(buttonNamed(container, 'Preview edit')!)
  await waitFor(() =>
    container.textContent.includes('This proposal is for another selection.'),
  )
  await chooseFile(container, {
    profileId: 'personal',
    candidate: { ...candidate, profileRevision: 2 },
  })
  await click(buttonNamed(container, 'Preview edit')!)
  await waitFor(() =>
    container.textContent.includes('made for an earlier selection'),
  )
  expect(operations).toHaveLength(0)
})
