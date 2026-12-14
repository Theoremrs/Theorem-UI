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
      schema: 'theorem-personal-context/1' as const,
      profileId: 'personal',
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

test('a scoped offline file is previewed before any native application', async () => {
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
  } finally {
    fetch.mockRestore()
    window.location.href = originalUrl
  }
})

test('remote GitHub pull review renders edited, added, deleted, moved, and same-path unsupported entries via the typed SDK', async () => {
  const originalUrl = window.location.href
  window.location.href = 'https://theorem.test/'
  const operations: Array<{ path: string; body: unknown }> = []
  const githubPath = '/api/files/v1/personal-context/profiles/personal/github'
  const consoleError = spyOn(console, 'error').mockImplementation(() => {})
  const fetch = spyOn(window, 'fetch').mockImplementation((async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    const request = new Request(input, init)
    const { pathname } = new URL(request.url)
    if (pathname.endsWith('/bootstrap'))
      return Response.json({ csrfToken: 'test-csrf' })
    operations.push({ path: pathname, body: await request.json() })
    if (pathname === githubPath)
      return Response.json({
        status: 'needs_review',
        head: 'abc1234567890',
        destination: {
          fullName: 'owner/personal-notes',
          repositoryId: 42,
          branch: 'main',
          head: 'abc1234567890',
        },
        changes: [
          {
            kind: 'edited',
            path: 'context/notes/edited.md',
            localPath: 'notes/edited.md',
            markdown: '# Updated note body',
          },
          {
            kind: 'added',
            path: 'context/notes/new.md',
            localPath: 'notes/new.md',
            markdown: '# Added note body',
          },
          {
            kind: 'moved',
            from: 'context/notes/old.md',
            localFrom: 'notes/old.md',
            path: 'context/notes/renamed.md',
            localPath: 'notes/renamed.md',
          },
          {
            kind: 'unsupported',
            path: 'context/notes/replaced-by-symlink.md',
            reason: 'not a regular file; it was not read',
          },
          {
            kind: 'deleted',
            path: 'context/notes/replaced-by-symlink.md',
            localPath: 'notes/replaced-by-symlink.md',
          },
        ],
      })
    return Response.json({}, { status: 404 })
  }) as typeof window.fetch)
  try {
    const { container } = await settings({
      revision: 3,
      documentIds: ['selected-note'],
    })
    const pullButton = buttonNamed(container, 'Review remote changes')!
    expect(pullButton.disabled).toBe(false)
    await click(pullButton)
    await waitFor(() => buttonNamed(container, 'Verify reviewed revision'))
    expect(operations).toEqual([
      {
        path: githubPath,
        body: {
          schema: 'theorem-personal-context/1',
          profileRevision: 3,
          operation: { type: 'pull' },
        },
      },
    ])
    expect(container.textContent).toContain('Edit context/notes/edited.md')
    expect(container.textContent).toContain('# Updated note body')
    expect(container.textContent).toContain('Add context/notes/new.md')
    expect(container.textContent).toContain('# Added note body')
    expect(container.textContent).toContain(
      'Move context/notes/old.md to context/notes/renamed.md',
    )
    expect(container.textContent).toContain(
      'Remote branch moved notes/old.md to notes/renamed.md.',
    )
    expect(container.textContent).toContain(
      'Unsupported context/notes/replaced-by-symlink.md',
    )
    expect(container.textContent).toContain(
      'not a regular file; it was not read',
    )
    expect(container.textContent).toContain(
      'Delete context/notes/replaced-by-symlink.md',
    )
    expect(container.textContent).toContain(
      'Remote branch removed notes/replaced-by-symlink.md.',
    )
    const keyWarnings = consoleError.mock.calls.filter((args) =>
      args.some((arg) => String(arg).includes('Encountered two children with the same key')),
    )
    expect(keyWarnings).toEqual([])
  } finally {
    consoleError.mockRestore()
    fetch.mockRestore()
    window.location.href = originalUrl
  }
})
