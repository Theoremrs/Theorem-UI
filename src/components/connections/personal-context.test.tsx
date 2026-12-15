import { afterEach, expect, spyOn, test } from 'bun:test'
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

const clients: QueryClient[] = []

afterEach(async () => {
  await cleanup()
  clients.splice(0).forEach((client) => client.clear())
})

async function settings(
  profile: null | { revision: number; documentIds: string[] },
) {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity } },
  })
  clients.push(client)
  client.setQueryData(
    ['personal-context', 'personal'],
    profile && {
      ...profile,
      goalIds: [],
      spaceIds: [],
    },
  )
  return render(
    <QueryClientProvider client={client}>
      <PersonalContextSection />
    </QueryClientProvider>,
  )
}

test('an empty selection does not imply publishing or require a GitHub account', async () => {
  const { container } = await settings(null)
  expect(container.textContent).toContain('No notes selected.')
  expect(container.textContent).toContain('Local use is free')
  expect(buttonNamed(container, 'Save selection')).toBeDefined()
  expect(buttonNamed(container, 'Enable sync')).toBeUndefined()
  expect(buttonNamed(container, 'Sync now')).toBeUndefined()
})

test('a saved selection still requires a destination preview before enabling sync', async () => {
  const { container } = await settings({
    revision: 3,
    documentIds: ['selected-note'],
  })
  expect(container.textContent).toContain('1 note selected')
  expect(buttonNamed(container, 'Preview selection')).toBeDefined()
  expect(buttonNamed(container, 'Enable sync')).toBeUndefined()
  expect(container.textContent).toContain(
    'Stopping sync leaves existing commits and copies in place.',
  )
})

test('an offline file is previewed first, and a lost apply reply is retried as is', async () => {
  const originalUrl = window.location.href
  window.location.href = 'https://theorem.test/'
  const operations: Array<{ path: string; body: unknown }> = []
  const scoped = '/api/files/v1/personal-context/profiles/limited'
  const fetch = spyOn(window, 'fetch').mockImplementation((async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    const request = new Request(input, init)
    const { pathname } = new URL(request.url)
    if (pathname === scoped)
      return Response.json({
        revision: 1,
        parent: { profileId: 'personal', revision: 3 },
      })
    if (pathname.endsWith('/bootstrap'))
      return Response.json({ csrfToken: 'test-csrf' })
    // The status line and the held conflicts are read on arrival.
    if (pathname.endsWith('/github'))
      return Response.json({ status: 'local_only' })
    if (pathname === '/api/files/v1/archive/conflicts')
      return Response.json({ conflicts: [] })
    operations.push({ path: pathname, body: await request.json() })
    if (pathname === `${scoped}/reviews`)
      return Response.json({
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
      })
    if (pathname === `${scoped}/applications` && operations.length === 2)
      return Response.json({ code: 'unavailable' }, { status: 503 })
    if (pathname === `${scoped}/applications`)
      return Response.json({
        changed: 1,
        created: 0,
        renamed: 0,
        quarantined: [],
        conflicts: [],
      })
    return Response.json({}, { status: 404 })
  }) as typeof window.fetch)
  try {
    const { container } = await settings({
      revision: 3,
      documentIds: ['selected-note'],
    })
    const input = container.querySelector<HTMLInputElement>('input[type=file]')!
    const candidate = {
      schema: 'theorem-personal-context/1',
      profileRevision: 1,
      reviewKey: 'offline-key',
      archive: 'exact-edit',
    }
    const file = new File(
      [
        JSON.stringify({
          profileId: 'limited',
          candidate: { ...candidate, reviewedDigest: 'untrusted' },
        }),
      ],
      'proposal.json',
    )
    Object.defineProperty(input, 'files', { value: [file] })
    await act(async () =>
      input.dispatchEvent(new Event('change', { bubbles: true })),
    )
    const preview = buttonNamed(container, 'Preview edit')!
    expect(preview.disabled).toBe(false)
    await click(preview)
    const result = await waitFor(
      () =>
        buttonNamed(container, 'Apply reviewed changes') ??
        container.querySelector('[role=alert]'),
    )
    expect(result.textContent).toBe('Apply reviewed changes')
    expect(container.textContent).toContain('Original selected note')
    expect(container.textContent).toContain('Proposed selected note')
    const apply = await waitFor(() =>
      buttonNamed(container, 'Apply reviewed changes'),
    )
    expect(operations).toEqual([{ path: `${scoped}/reviews`, body: candidate }])
    await click(apply)
    await waitFor(() => operations.length === 2)
    expect(operations[1]).toEqual({
      path: `${scoped}/applications`,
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
  } finally {
    fetch.mockRestore()
    window.location.href = originalUrl
  }
})
