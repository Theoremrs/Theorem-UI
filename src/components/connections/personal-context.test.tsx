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

const accountResponse = () =>
  Response.json({ csrfToken: 'test-csrf', tenantId: 't', principalId: 'alice' })

/** Answers the reads made on arrival; `write` answers everything sent. */
function serve(
  saved: Saved,
  write: (operation: Operation, count: number) => Response = () =>
    Response.json({}, { status: 404 }),
  account = accountResponse,
) {
  const operations: Operation[] = []
  const fetch = spyOn(window, 'fetch').mockImplementation((async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    const request = new Request(input, init)
    const { pathname } = new URL(request.url)
    if (pathname.endsWith('/bootstrap')) return account()
    if (pathname === '/api/files/v1/archive/conflicts')
      return Response.json({ conflicts: [] })
    if (pathname === ROOT && request.method === 'GET')
      return saved
        ? Response.json({ ...saved, goalIds: [], spaceIds: [] })
        : Response.json({ code: 'not_found' }, { status: 404 })
    if (pathname === '/api/files/v1/entries')
      return Response.json({ entries: [] })
    if (pathname === '/api/files/v1/content')
      return Response.json({
        entry: { path: 'notes/selected.md' },
        encoding: 'utf8',
        data: 'Text in Theorem now',
      })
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
  return waitFor(() => {
    const apply = buttonNamed(container, 'Apply reviewed changes')
    if (apply && apply.getAttribute('aria-disabled') !== 'true') return apply
    return container.querySelector('[role=alert]')
  })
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

/** The text of the last alert, once there is one. */
const alerted = (container: HTMLElement) =>
  waitFor(() => container.querySelector('[role=alert]')?.textContent)

const refusal = (status: number, detail: string, correlationId?: string) =>
  Response.json({ code: 'refused', detail, correlationId }, { status })

const offered = (container: HTMLElement) =>
  buttonNamed(container, 'Apply reviewed changes')

async function submit(container: HTMLElement, over: object = {}) {
  await chooseFile(container, {
    profileId: 'personal',
    candidate: { ...candidate, ...over },
  })
  await click(buttonNamed(container, 'Preview edit')!)
}

/** The review key and output file the screen says to use next. */
function shown(container: HTMLElement) {
  const found = [...container.querySelectorAll('code')]
    .map((code) =>
      code.textContent.match(/--review-key (\S+) --candidate-out (\S+\.json)/),
    )
    .find(Boolean)!
  return { key: found[1]!, file: found[2]! }
}

test('previewing the selection sends the saved revision and lists its notes', async () => {
  const operations = serve(selected, () =>
    Response.json({
      documents: [{ path: 'notes/selected.md', revision: { position: 7 } }],
    }),
  )
  const { container } = await settings()
  await click(buttonNamed(container, 'Preview selection')!)
  await waitFor(() =>
    container.textContent.includes('notes/selected.md · revision 7'),
  )
  expect(operations).toEqual([
    {
      path: `${ROOT}/previews`,
      body: { schema: 'theorem-personal-context/1', profileRevision: 3 },
    },
  ])
  expect(container.textContent).toContain(
    'theorem vault personal project personal --revision 3',
  )
  // The folder written here is the folder the next command prepares.
  const folder =
    /project personal --revision 3 (\.\/personal-context-[\da-f]+)/.exec(
      container.textContent,
    )?.[1]
  expect(container.textContent).toContain(`prepare ${folder} --review-key`)
})

test('an apply whose account check fails says that nothing was sent', async () => {
  let down = false
  const operations = serve(
    selected,
    () => Response.json(reviewed),
    () => (down ? Response.json({}, { status: 503 }) : accountResponse()),
  )
  const { container } = await settings()
  await preview(container)
  down = true
  await click(buttonNamed(container, 'Apply reviewed changes')!)
  await waitFor(() => container.textContent.includes('nothing was sent'))
  expect(container.textContent).not.toContain('did not confirm')
  // No attempt has gone unanswered, so no result is in doubt.
  expect(container.textContent).not.toContain('still unknown')
  expect(operations.map((operation) => operation.path)).toEqual([
    `${ROOT}/reviews`,
  ])
})

test('a retry that sends nothing leaves the lost attempt unknown', async () => {
  let down = false
  let lost = false
  const operations = serve(
    selected,
    ({ path }) => {
      if (path === `${ROOT}/reviews`) return Response.json(reviewed)
      if (lost) return Response.json(applied)
      lost = true
      throw new TypeError('socket hang up')
    },
    () => (down ? Response.json({}, { status: 503 }) : accountResponse()),
  )
  const { container } = await settings()
  await preview(container)
  await click(offered(container)!)
  await waitFor(() => container.textContent.includes('did not confirm'))
  const sent = operations.length

  down = true
  await click(offered(container)!)
  await waitFor(() => container.textContent.includes('nothing was sent'))
  expect(container.textContent).toContain(
    'The result of your earlier attempt is still unknown.',
  )
  expect(document.activeElement?.textContent).toContain('still unknown')
  expect(operations).toHaveLength(sent)

  down = false
  await click(offered(container)!)
  await waitFor(() =>
    container.textContent.includes('Theorem applied the reviewed changes'),
  )
  expect(container.textContent).not.toContain('still unknown')
})

test('conflicting edits are held only after confirming, and the rest applied', async () => {
  const operations = serve(selected, ({ path }) =>
    path === `${ROOT}/reviews`
      ? Response.json({
          ...reviewed,
          plan: {
            ...reviewed.plan,
            conflicts: [{ path: 'notes/other.md', detail: 'it moved on' }],
          },
        })
      : Response.json({
          ...applied,
          conflicts: [{ path: 'notes/other.md', detail: 'it moved on' }],
        }),
  )
  const { container } = await settings()
  await submit(container)
  await waitFor(() => buttonNamed(container, 'Apply 1 and hold 1'))
  // Wait past the initial 500 ms so the review itself is settled BEFORE opening step 2.
  await new Promise((resolve) => setTimeout(resolve, 550))
  // Nothing applies around the conflict without saying what happens to it.
  expect(offered(container)).toBeUndefined()
  expect(container.textContent).toContain('Conflict: notes/other.md')
  expect(container.querySelector('li[role=alert]')).toBeNull()
  await click(buttonNamed(container, 'Apply 1 and hold 1')!)
  const confirm = await waitFor(() => buttonNamed(container, 'Apply and hold'))
  expect(operations).toHaveLength(1)
  expect(
    document.getElementById(confirm.getAttribute('aria-describedby')!)!
      .textContent,
  ).toContain('The conflicting edits are not')
  // Opening the second step restarts the 500 ms settle wait even after reading the review.
  expect(confirm.getAttribute('aria-disabled')).toBe('true')
  await click(confirm)
  expect(operations).toHaveLength(1)
  await waitFor(() => confirm.getAttribute('aria-disabled') !== 'true')
  await click(confirm)
  const done = await waitFor(() =>
    [...container.querySelectorAll('[role=status]')].find((status) =>
      status.textContent.includes(
        'Theorem applied 1 change and did not apply 1.',
      ),
    ),
  )
  expect(document.activeElement).toBe(done)
  expect(operations[1]).toEqual({
    path: `${ROOT}/applications`,
    body: { ...candidate, reviewedDigest: 'server-review' },
  })
})

test('an apply the server calls stale is withdrawn', async () => {
  serve(selected, ({ path }) =>
    path === `${ROOT}/reviews`
      ? Response.json(reviewed)
      : refusal(409, 'review this proposal before applying it'),
  )
  const { container } = await settings()
  await preview(container)
  await click(offered(container)!)
  expect(await alerted(container)).toContain(
    'That review is no longer current. Preview the file again.',
  )
  expect(offered(container)).toBeUndefined()
  expect(document.activeElement?.textContent).toBe('Preview edit')
})

const refusals: Array<[string, () => Response, string[]]> = [
  [
    'a reused review key',
    () => refusal(409, 'this review key already names another proposal'),
    [
      'Theorem would not accept this proposal, and nothing was written.',
      'this review key already names another proposal',
    ],
  ],
  [
    'a selection that moved',
    () => refusal(412, 'the selection changed'),
    ['The selection changed after this file was prepared'],
  ],
  [
    'a proposal the server will not take',
    () => refusal(422, 'this archive was not exported for this selection'),
    ['this archive was not exported for this selection'],
  ],
]

for (const [name, answer, said] of refusals)
  test(`a review refused for ${name} says why and offers no apply`, async () => {
    serve(selected, answer)
    const { container } = await settings()
    await submit(container)
    const alert = await alerted(container)
    for (const text of said) expect(alert).toContain(text)
    expect(offered(container)).toBeUndefined()
  })

test('a server fault shows fixed words and the reference, never its detail', async () => {
  serve(selected, () => refusal(500, 'panic at /srv/store.rs', 'ref-42'))
  const { container } = await settings()
  await submit(container)
  expect(await alerted(container)).toBe(
    'Theorem could not complete this just now. Try again shortly. Reference: ref-42',
  )
  expect(container.textContent).not.toContain('store.rs')
})

test('a request that never got a reply is retried as is', async () => {
  let dropped = false
  const operations = serve(selected, ({ path }) => {
    if (path === `${ROOT}/reviews`) return Response.json(reviewed)
    if (!dropped) {
      dropped = true
      throw new TypeError('socket hang up')
    }
    return Response.json(applied)
  })
  const { container } = await settings()
  await preview(container)
  await click(offered(container)!)
  await waitFor(() =>
    container.textContent.includes('Theorem did not confirm the result'),
  )
  expect(container.textContent).not.toContain('socket hang up')
  expect(document.activeElement?.textContent).toContain('did not confirm')
  await click(offered(container)!)
  await waitFor(() =>
    container.textContent.includes('Theorem applied the reviewed changes'),
  )
  const applications = operations.filter(({ path }) =>
    path.endsWith('/applications'),
  )
  expect(applications.length).toBeGreaterThanOrEqual(2)
  for (const sent of applications) expect(sent).toEqual(applications[0]!)
})

test('each further edit is given its own review key and file', async () => {
  // The server keeps one proposal per review key.
  const filed = new Map<string, string>()
  serve(selected, ({ path, body }) => {
    if (path !== `${ROOT}/reviews`) return Response.json(applied)
    const { reviewKey, archive } = body as typeof candidate
    if ((filed.get(reviewKey) ?? archive) !== archive)
      return refusal(409, 'this review key already names another proposal')
    filed.set(reviewKey, archive)
    return Response.json(reviewed)
  })
  const { container } = await settings()
  const first = shown(container)
  await click(buttonNamed(container, 'Choose notes')!)
  // The same proposal keeps its key while the screen redraws.
  expect(shown(container)).toEqual(first)

  await submit(container, { reviewKey: first.key, archive: 'first edit' })
  await waitFor(() => {
    const btn = offered(container)
    return btn && btn.getAttribute('aria-disabled') !== 'true'
  })
  await click(offered(container)!)
  await waitFor(() =>
    container.textContent.includes('Theorem applied the reviewed changes'),
  )
  const second = shown(container)
  expect(second.key).not.toBe(first.key)
  expect(second.file).not.toBe(first.file)

  await submit(container, { reviewKey: second.key, archive: 'second edit' })
  await waitFor(() => offered(container))
  await click(buttonNamed(container, 'Discard review')!)
  expect(document.activeElement).toBe(
    container.querySelector('input[type=file]'),
  )
  const third = shown(container)
  expect(third.key).not.toBe(second.key)
  expect(third.file).not.toBe(second.file)

  await submit(container, { reviewKey: third.key, archive: 'third edit' })
  await waitFor(() => offered(container))
  expect(container.querySelector('[role=alert]')).toBeNull()

  // The server above does refuse a key used twice.
  await submit(container, { reviewKey: first.key, archive: 'fourth edit' })
  expect(await alerted(container)).toContain('would not accept this proposal')
})

test('a failed re-read keeps the review and the apply still to be retried', async () => {
  const operations = serve(selected, ({ path }, count) => {
    if (path === `${ROOT}/reviews`) return Response.json(reviewed)
    return count === 2 ? refusal(503, 'down') : Response.json(applied)
  })
  const { container } = await settings()
  await preview(container)
  await click(offered(container)!)
  await waitFor(() => container.textContent.includes('did not confirm'))
  restore!()
  const down = spyOn(window, 'fetch').mockImplementation((async () =>
    refusal(503, 'down')) as unknown as typeof window.fetch)
  await act(async () => {
    await clients.at(-1)!.refetchQueries()
  })
  down.mockRestore()
  expect(container.textContent).toContain('Proposed selected note')
  expect(container.textContent).toContain('did not confirm')
  expect(offered(container)).toBeDefined()
  expect(operations).toHaveLength(2)
})

test('multi-file review opens every preview, spells out hidden characters, holds Apply until settled, and lets Discard work at once', async () => {
  const multiReviewed = {
    digest: 'multi-review-digest',
    preview: [
      {
        oldPath: 'notes/a\u202E.md',
        newPath: 'notes/a\u202E.md',
        basePosition: 1,
        before: 'Original\u00A0text',
        after: 'Proposed\u200B\u202Etext',
      },
      {
        oldPath: 'notes/b.md',
        newPath: 'notes/b.md',
        basePosition: 2,
        before: 'Second before',
        after: 'Second after',
      },
    ],
    plan: {
      edits: ['notes/a\u202E.md', 'notes/b.md'],
      creations: [],
      deletions: [],
      renames: {},
      conflicts: [],
    },
  }
  const operations = serve(selected, ({ path }) =>
    path === `${ROOT}/reviews`
      ? Response.json(multiReviewed)
      : Response.json(applied),
  )
  const { container } = await settings()

  // Hold the 500 ms callback from the action that starts the settle window.
  // Other timers (including query notifications) keep running normally.
  async function holdSettle(start: () => Promise<void>) {
    const schedule = globalThis.setTimeout
    const pending: Array<() => void> = []
    const timer = spyOn(globalThis, 'setTimeout').mockImplementation(((
      fn: (...args: unknown[]) => void,
      ms?: number,
      ...args: unknown[]
    ) => {
      if (ms !== 500) return schedule(fn, ms, ...args)
      pending.push(() => fn(...args))
      return undefined
    }) as typeof setTimeout)
    try {
      await start()
    } finally {
      timer.mockRestore()
    }
    expect(pending).toHaveLength(1)
    return pending[0]!
  }

  const settle = await holdSettle(async () => {
    await submit(container)
    const apply = await waitFor(() => offered(container))
    expect(apply.getAttribute('aria-disabled')).toBe('true')
  })
  const applyBtn = offered(container)!

  // Both file previews are open so nothing is hidden behind a closed disclosure.
  const openPreviews = [
    ...container.querySelectorAll<HTMLDetailsElement>(
      '#personal-context-review details[open]',
    ),
  ]
  expect(openPreviews.length).toBeGreaterThanOrEqual(2)
  expect(container.textContent).toContain('notes/a⟨U+202E⟩.md')
  expect(container.textContent).toContain('Original⟨U+00A0⟩text')
  expect(container.textContent).toContain('Proposed⟨U+200B⟩⟨U+202E⟩text')
  expect(container.textContent).toContain('Second after')
  expect(
    container.querySelector(
      'pre[role="region"][aria-label="Before, exact text"]',
    ),
  ).not.toBeNull()

  // Opening Show line changes feeds spelled-out text to the diff view too.
  const diffToggle = buttonNamed(container, 'Show line changes')!
  await click(diffToggle)
  expect(diffToggle.getAttribute('aria-expanded')).toBe('true')

  expect(applyBtn.getAttribute('aria-disabled')).toBe('true')
  await click(applyBtn)
  expect(operations.filter((op) => op.path.endsWith('/applications'))).toEqual(
    [],
  )
  act(settle)
  expect(applyBtn.hasAttribute('aria-disabled')).toBe(false)

  // Discard still works while Apply is held.
  await holdSettle(async () => {
    await act(async () => {
      window.dispatchEvent(new Event('pageshow'))
    })
  })
  expect(applyBtn.getAttribute('aria-disabled')).toBe('true')
  await click(buttonNamed(container, 'Discard review')!)
  expect(offered(container)).toBeUndefined()
})
