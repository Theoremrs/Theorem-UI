// Another tab can sign a different person in. Nothing read or typed for one
// person may be shown to, or written for, the next.
import { pageForCredential } from '../../../test/session-page'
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
import {
  bootstrap,
  startSessionPage,
  readRefusedOriginSend,
  resetSessionBootstrap,
  subscribeSessionOwner,
} from '@/lib/theorem/client'
import { ownerTransition } from './personal-context-owner'
import { PersonalContextSection } from './personal-context'
import {
  AccountChanged,
  listConflicts,
  listNotes,
  listRevisions,
  ownerOf,
  personalKeys,
  readFor,
  readNote,
  readProfile,
  readRevision,
} from './personal-context-api'

const ROOT = '/api/files/v1/personal-context/profiles/personal'
type Person = 'alice' | 'bob'

const personKeyOf = (person: Person) =>
  `sha256:${(person === 'alice' ? 'a' : 'b').repeat(64)}`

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

/**
 * One server, two people; `signedIn` is what the browser's cookie says. A new
 * `token` is a refreshed sign-in, which changes `principalId`; with `personKey`
 * the server also says who the person is, as a newer engine does.
 */
function serve(
  refuseSave?: () => void,
  {
    personKey,
    stay,
  }: { personKey?: (person: Person) => unknown; stay?: boolean } = {},
) {
  const state = {
    signedIn: 'alice' as Person,
    token: 1,
    nextCheck: undefined as Promise<Response> | undefined,
    profileReads: 0,
    profileReply: undefined as Promise<Response> | undefined,
    attempts: [] as Array<number | null>,
    nextSave: undefined as Promise<Response> | undefined,
    conflict: false,
  }
  const writes: Array<{ path: string; by: Person; csrf: string | null }> = []
  const visit = pageForCredential()
  const fetch = spyOn(window, 'fetch').mockImplementation((async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    const request = new Request(input, init)
    const { pathname } = new URL(request.url)
    const person = state.signedIn
    if (pathname.endsWith('/bootstrap')) {
      if (state.nextCheck) {
        const reply = state.nextCheck
        state.nextCheck = undefined
        return reply
      }
      const token = state.token === 1 ? '' : `-${state.token}`
      if (!stay)
        visit(
          ownerOf({
            principalId: `${person}${token}`,
            personKey: personKey?.(person),
          }),
        )
      return Response.json({
        csrfToken: `csrf-${person}${token}`,
        tenantId: 'tenant',
        principalId: `${person}${token}`,
        ...(personKey && { personKey: personKey(person) }),
      })
    }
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
    if (pathname === ROOT && request.method === 'GET') {
      state.profileReads++
      return (
        state.profileReply ??
        Response.json({ revision: 2, documentIds: [`${person}-one`] })
      )
    }
    if (pathname === ROOT) {
      const body = (await request.json()) as { expectedRevision: number | null }
      state.attempts.push(body.expectedRevision)
    }
    writes.push({
      path: pathname,
      by: person,
      csrf: request.headers.get('x-csrf-token'),
    })
    if (pathname === ROOT && state.nextSave) return state.nextSave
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
          conflicts: state.conflict
            ? [{ path: 'other.md', detail: 'changed' }]
            : [],
        },
      })
    return Response.json({ revision: 3, documentIds: [] })
  }) as typeof window.fetch)
  restore = () => fetch.mockRestore()
  return { state, writes, fetch }
}

async function mountSettings() {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  })
  clients.push(client)
  const { container } = await render(
    <QueryClientProvider client={client}>
      <PersonalContextSection />
    </QueryClientProvider>,
  )
  return container
}

async function settings() {
  const container = await mountSettings()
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

function savedRefusal() {
  const id = crypto.randomUUID()
  const slot = 'theorem.refused-origin-v1:' + id
  window.sessionStorage.setItem(
    slot,
    JSON.stringify({
      owner: { tenantId: 'tenant', principalId: 'alice' },
      text: 'Earlier message',
      reason: 'Refused',
      origin: { kind: 'app', name: 'Budget' },
      retryKey: crypto.randomUUID(),
      retryBody: JSON.stringify({ text: 'Earlier message' }),
    }),
  )
  return { id, slot }
}

test('cold sign-out cleanup survives blocked storage and finishes before Retry restores Alice', async () => {
  resetSessionBootstrap({ coldStart: true })
  serve()
  const { id, slot } = savedRefusal()
  const key = 'theorem.session-sign-out'
  const marker = crypto.randomUUID()
  window.localStorage.setItem(key, marker)
  const saved = Object.getOwnPropertyDescriptor(window, 'sessionStorage')
  let signedOut = false
  const stop = subscribeSessionOwner((owner, unverified) => {
    if (!owner && !unverified) signedOut = true
  })
  Object.defineProperty(window, 'sessionStorage', {
    configurable: true,
    get() {
      throw new DOMException('Denied', 'SecurityError')
    },
  })
  let container: HTMLElement
  try {
    container = await mountSettings()
    await waitFor(() => buttonNamed(container, 'Retry'))
    expect(signedOut).toBe(true)
  } finally {
    stop()
    if (saved) Object.defineProperty(window, 'sessionStorage', saved)
    else Reflect.deleteProperty(window, 'sessionStorage')
  }
  await click(buttonNamed(container, 'Retry')!)
  await waitFor(() => container.querySelector('details'))
  expect(readRefusedOriginSend(id)).toBeUndefined()
  expect(window.sessionStorage.getItem(slot)).toBeNull()
  expect(window.sessionStorage.getItem(key)).toBe(marker)
})

test('cold start with readable storage restores the verified owner’s refusal', async () => {
  resetSessionBootstrap({ coldStart: true })
  serve()
  const { id, slot } = savedRefusal()
  const key = 'theorem.session-sign-out'
  const marker = crypto.randomUUID()
  window.localStorage.setItem(key, marker)
  window.sessionStorage.setItem(key, marker)
  try {
    await bootstrap(true)
    expect(readRefusedOriginSend(id)?.text).toBe('Earlier message')
  } finally {
    window.sessionStorage.removeItem(slot)
  }
})

test('returning after someone else signed in clears the first person’s screen', async () => {
  const { state, writes } = serve()
  const container = await settings()
  await tickSecondNote(container)
  await reviewAnEdit(container)

  state.signedIn = 'bob'
  await act(async () => {
    window.dispatchEvent(new Event('focus'))
  })
  await waitFor(() => container.textContent.includes('Your sign-in changed.'))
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

test('staying on the old page cannot send the selection or load the new account', async () => {
  let reloads = 0
  startSessionPage(() => {
    reloads++
  })
  const { state, writes } = serve(undefined, { stay: true })
  const container = await settings()
  await tickSecondNote(container)
  state.signedIn = 'bob'
  await returnToTheTab()
  await waitFor(() => reloads === 1)
  const save = buttonNamed(container, 'Save selection')
  if (save) await click(save)
  await returnToTheTab()
  expect(reloads).toBe(1)
  expect(container.textContent).not.toContain('bob/')
  expect(writes).toEqual([])
})

test('a save made after an unnoticed switch is not sent', async () => {
  const { state, writes } = serve()
  const container = await settings()
  await tickSecondNote(container)

  state.signedIn = 'bob'
  await click(buttonNamed(container, 'Save selection')!)
  await waitFor(() => container.textContent.includes('Your sign-in changed.'))
  await waitFor(() => container.textContent.includes('Selection saved'))
  nothingOfAlices(container)
  expect(writes).toEqual([])
})

test('the resend after a 403 is not made under another account', async () => {
  const server: ReturnType<typeof serve> = serve(() => {
    server.state.signedIn = 'bob'
  })
  const container = await settings()
  await tickSecondNote(container)
  await click(buttonNamed(container, 'Save selection')!)
  await waitFor(() => container.textContent.includes('Your sign-in changed.'))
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

const returnToTheTab = () =>
  act(async () => {
    window.dispatchEvent(new Event('focus'))
    await new Promise((resolve) => setTimeout(resolve, 30))
  })

test('a refreshed sign-in keeps the ticks and the review', async () => {
  const { state, writes } = serve(undefined, { personKey: personKeyOf })
  const container = await settings()
  await tickSecondNote(container)
  await reviewAnEdit(container)

  state.token = 2
  await returnToTheTab()
  expect(container.textContent).not.toContain('Your sign-in changed.')
  expect(container.textContent).toContain('Alice private after')
  expect(container.textContent).toContain('Selection not saved')
  expect(buttonNamed(container, 'Apply reviewed changes')).toBeDefined()

  // The save goes out under the new token, with no second return to the tab.
  state.token = 3
  await click(buttonNamed(container, 'Save selection')!)
  await waitFor(() => writes.some((write) => write.path === ROOT))
  expect(writes.find((write) => write.path === ROOT)).toEqual({
    path: ROOT,
    by: 'alice',
    csrf: 'csrf-alice-3',
  })
})

test('with a person key, another person still clears the screen', async () => {
  const { state } = serve(undefined, { personKey: personKeyOf })
  const container = await settings()
  await tickSecondNote(container)
  await reviewAnEdit(container)

  state.signedIn = 'bob'
  await returnToTheTab()
  await waitFor(() => container.textContent.includes('Your sign-in changed.'))
  await waitFor(() => container.textContent.includes('Selection saved'))
  nothingOfAlices(container)
})

test('without a person key, a refreshed sign-in is still taken for a switch', async () => {
  const { state } = serve()
  const container = await settings()
  await tickSecondNote(container)

  state.token = 2
  await returnToTheTab()
  await waitFor(() => container.textContent.includes('Your sign-in changed.'))
  expect(container.textContent).not.toContain('Selection not saved')
})

/** Values that are no person's key, each the same for both accounts here. */
const MALFORMED: Array<[string, unknown]> = [
  ['blank', '  '],
  ['true', true],
  ['an object', {}],
  ['a number', 7],
  ['the word null', 'null'],
  ['too short', `sha256:${'a'.repeat(63)}`],
  ['too long', `sha256:${'a'.repeat(65)}`],
  ['upper case', `sha256:${'A'.repeat(64)}`],
  ['a list holding a key', [`sha256:${'a'.repeat(64)}`]],
]

test.each(MALFORMED)(
  'a shared person key that is %s does not send a save as another account',
  async (_, value) => {
    const { state, writes } = serve(undefined, { personKey: () => value })
    const container = await settings()
    await tickSecondNote(container)

    state.signedIn = 'bob'
    await click(buttonNamed(container, 'Save selection')!)
    await waitFor(() => container.textContent.includes('Your sign-in changed.'))
    expect(writes).toEqual([])
  },
)

test.each(MALFORMED)(
  'a shared person key that is %s does not keep a review on screen',
  async (_, value) => {
    const { state } = serve(undefined, { personKey: () => value })
    const container = await settings()
    await tickSecondNote(container)
    await reviewAnEdit(container)

    state.signedIn = 'bob'
    await returnToTheTab()
    await waitFor(() => container.textContent.includes('Your sign-in changed.'))
    await waitFor(() => container.textContent.includes('Selection saved'))
    nothingOfAlices(container)
  },
)

test('a person key never equals a principal id', () => {
  const key = personKeyOf('alice')
  const byKey = ownerOf({ tenantId: 't', principalId: 'a', personKey: key })
  expect(byKey).not.toBe(ownerOf({ tenantId: 't', principalId: key }))
  // The key names the person whatever the credential, within one tenant.
  expect(ownerOf({ tenantId: 't', principalId: 'b', personKey: key })).toBe(
    byKey,
  )
  expect(ownerOf({ tenantId: 'u', principalId: 'a', personKey: key })).not.toBe(
    byKey,
  )
})

/** Answers every read with the text of whoever is signed in as it arrives. */
function serveReads() {
  const visit = pageForCredential()
  const state = { signedIn: 'alice' as Person, checkTakesMs: 0 }
  const fetch = spyOn(window, 'fetch').mockImplementation((async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    const { pathname } = new URL(new Request(input, init).url)
    const person = state.signedIn
    if (pathname.endsWith('/bootstrap')) {
      await new Promise((resolve) => setTimeout(resolve, state.checkTakesMs))
      visit(person)
      return Response.json({
        csrfToken: `csrf-${person}`,
        tenantId: 'tenant',
        principalId: person,
      })
    }
    if (pathname === '/api/files/v1/archive/conflicts')
      return Response.json({
        conflicts: [
          {
            id: `${person}-held`,
            path: `${person}/one.md`,
            reason: 'canonical_changed',
            detail: 'moved',
            text: `${person} held text`,
          },
        ],
      })
    if (pathname === '/api/files/v1/content')
      return Response.json({
        entry: { path: `${person}/one.md` },
        encoding: 'utf8',
        data: `${person} current note`,
      })
    if (pathname === '/api/files/v1/entries')
      return Response.json({ entries: [] })
    if (pathname === ROOT)
      return Response.json({ revision: 2, documentIds: [`${person}-one`] })
    if (pathname.endsWith('/revisions')) return Response.json({ revisions: [] })
    return Response.json({ markdown: `${person} revision` })
  }) as typeof window.fetch)
  restore = () => fetch.mockRestore()
  return state
}

const alice = ownerOf({ tenantId: 'tenant', principalId: 'alice' })

test('every read refuses an answer made for another account', async () => {
  const state = serveReads()
  const reads = () => [
    readProfile(alice),
    listNotes(alice),
    readNote(alice, 'alice/one.md'),
    listConflicts(alice),
    listRevisions(alice, 'alice-one'),
    readRevision(alice, 'alice-one', 1),
  ]
  expect(await Promise.all(reads())).toHaveLength(6)

  state.signedIn = 'bob'
  const answers = await Promise.allSettled(reads())
  expect(
    answers.map(
      (answer) =>
        answer.status === 'rejected' && answer.reason instanceof AccountChanged,
    ),
  ).toEqual([true, true, true, true, true, true])
  // Let the last check triggered by readFor finish on this simulated page.
  expect((await bootstrap()).principalId).toBe('bob')
})

test('a read answered for the next person is neither shown nor cached for the first', async () => {
  const state = serveReads()
  // The app's own query settings, which read again when the tab is returned to.
  const client = new QueryClient()
  clients.push(client)
  const { container } = await render(
    <QueryClientProvider client={client}>
      <PersonalContextSection />
    </QueryClientProvider>,
  )
  const cached = () =>
    JSON.stringify(
      client.getQueriesData({ queryKey: ['personal-context', alice] }),
    )
  await waitFor(() => container.textContent.includes('alice held text'))
  await waitFor(() => container.textContent.includes('alice current note'))

  // Another tab signs Bob in, and the account check answers slowly.
  state.signedIn = 'bob'
  state.checkTakesMs = 150
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
  })
  await act(() => new Promise((resolve) => setTimeout(resolve, 60)))
  expect(container.textContent).not.toContain('bob')
  expect(cached()).not.toContain('bob')

  await waitFor(() => container.textContent.includes('Your sign-in changed.'))
  await waitFor(() => container.textContent.includes('bob held text'))
  expect(container.textContent).not.toContain('alice')
  // Nothing read for the earlier person is kept.
  await waitFor(() => cached() === '[]')
})

test('page suspension hides personal notes before another account returns', async () => {
  const { state } = serve()
  const container = await settings()
  await tickSecondNote(container)
  expect(container.textContent).toContain('alice/two.md')
  await act(async () => {
    window.dispatchEvent(new Event('pagehide'))
  })
  nothingOfAlices(container)
  state.signedIn = 'bob'
  await act(async () => {
    window.dispatchEvent(
      Object.assign(new Event('pageshow'), { persisted: true }),
    )
  })
  await waitFor(() => container.textContent.includes('Selection saved'))
  nothingOfAlices(container)
})

test.each(['initial', 'visible', 'suspended', 'failed'])(
  'personal owner transitions from %s',
  (phase) => {
    const state = {
      switched: false,
      last: phase === 'initial' ? undefined : 'alice',
      owner: phase === 'visible' ? 'alice' : undefined,
      error: phase === 'failed' ? new Error('offline') : undefined,
    }
    for (const owner of ['alice', 'bob']) {
      expect(ownerTransition(state, { kind: 'verified', owner })).toEqual({
        owner,
        last: owner,
        switched: phase !== 'initial' && owner === 'bob',
      })
    }
    const error = new Error('unavailable')
    const temporary = ownerTransition(state, { kind: 'temporary', error })
    expect(temporary.owner).toBe(state.owner)
    expect(temporary.error).toBe(phase === 'visible' ? undefined : error)
    for (const reason of [undefined, error]) {
      const hidden = ownerTransition(state, { kind: 'hidden', error: reason })
      expect(hidden.owner).toBeUndefined()
      expect(hidden.error).toBe(reason)
      expect(hidden.last).toBe(state.last)
    }
  },
)

test.each([200, 401, 503])(
  'incomplete identity or failed return hides Alice and offers Retry (%s)',
  async (status) => {
    const { state } = serve()
    const container = await settings()
    await tickSecondNote(container)
    await act(async () => {
      if (status !== 200) window.dispatchEvent(new Event('pagehide'))
      state.nextCheck = Promise.resolve(
        Response.json(status === 200 ? { csrfToken: 'unknown' } : {}, {
          status,
        }),
      )
      if (status !== 200)
        window.dispatchEvent(
          Object.assign(new Event('pageshow'), { persisted: true }),
        )
      await bootstrap(status === 200).catch(() => undefined)
    })
    nothingOfAlices(container)
    if (status === 401)
      expect(container.textContent).toContain('Sign in to continue.')
    await click(buttonNamed(container, 'Retry')!)
    if (status === 503) {
      await waitFor(() => container.textContent.includes('Selection not saved'))
      expect(
        container.querySelectorAll<HTMLInputElement>('label input')[1]?.checked,
      ).toBe(true)
    } else
      await waitFor(() => container.textContent.includes('Selection saved'))
  },
)

test.each([401, 503])(
  'a superseded %s cannot hide Bob after an external check',
  async (status) => {
    const { state } = serve()
    const container = await settings()
    await tickSecondNote(container)
    let finish!: (response: Response) => void
    state.nextCheck = new Promise((resolve) => (finish = resolve))
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
      await waitFor(() => !state.nextCheck)
      state.signedIn = 'bob'
      await bootstrap(true)
    })
    await waitFor(() => container.textContent.includes('Selection saved'))
    await act(async () => {
      finish(Response.json({}, { status }))
      await new Promise((resolve) => setTimeout(resolve, 30))
    })
    nothingOfAlices(container)
    expect(container.textContent).toContain('Selection saved')
  },
)

test.each(['focus', 'another view'])(
  'a cancelled reload clears the private review and its queries after %s',
  async (trigger) => {
    let reloads = 0
    startSessionPage(() => {
      reloads++
    })
    const { state, writes } = serve(undefined, { stay: true })
    const container = await settings()
    await reviewAnEdit(container)
    const client = clients.at(-1)!
    const cached = () =>
      client.getQueriesData({ queryKey: ['personal-context'] })
    expect(cached().length).toBeGreaterThan(0)
    expect(buttonNamed(container, 'Apply reviewed changes')).toBeDefined()
    const beforeSwitch = [...writes]
    state.signedIn = 'bob'
    if (trigger === 'focus') await returnToTheTab()
    else
      await act(async () => {
        await expect(bootstrap(true)).rejects.toThrow('Reload this page')
      })
    await waitFor(() => reloads === 1)
    nothingOfAlices(container)
    expect(container.textContent).toContain(
      'Another account is signed in. Reload this page to continue.',
    )
    expect(cached()).toEqual([])
    await returnToTheTab()
    expect(reloads).toBe(1)
    expect(writes).toEqual(beforeSwitch)
    expect(container.textContent).not.toContain('bob/')
  },
)

test('a retired page cannot start a private read or accept a delayed verification', async () => {
  const { state, fetch } = serve(undefined, { stay: true })
  const original = await bootstrap(true)
  const owner = ownerOf(original)
  const gate = Promise.withResolvers<Response>()
  fetch.mockImplementationOnce(
    Object.assign(() => gate.promise, { preconnect: window.fetch.preconnect }),
  )
  const late = readFor(owner, async () => 'private')
  await waitFor(() => fetch.mock.calls.length === 2)
  state.signedIn = 'bob'
  await expect(bootstrap(true)).rejects.toThrow('Reload this page')
  gate.resolve(Response.json(original))
  await expect(late).rejects.toBeInstanceOf(AccountChanged)
  const requests = fetch.mock.calls.length
  await expect(readProfile(owner)).rejects.toBeInstanceOf(AccountChanged)
  expect(fetch.mock.calls).toHaveLength(requests)
})

for (const latest of ['alice', 'bob', 'unavailable']) {
  test.each([true, false])(
    `a delayed Bob check follows ${latest} (old first %s)`,
    async (oldFirst) => {
      let reloads = 0
      startSessionPage(() => {
        reloads++
      })
      const { fetch, writes } = serve(undefined, { stay: true })
      const container = await settings()
      await tickSecondNote(container)
      await reviewAnEdit(container)
      const before = [...writes]
      const requests = fetch.mock.calls.length
      const gates = [
        Promise.withResolvers<Response>(),
        Promise.withResolvers<Response>(),
      ] as const
      for (const gate of gates) {
        fetch.mockImplementationOnce(
          Object.assign(() => gate.promise, {
            preconnect: window.fetch.preconnect,
          }),
        )
        await returnToTheTab()
      }
      const kept = () => {
        expect(reloads).toBe(0)
        expect(container.textContent).toContain('Alice private after')
        expect(container.textContent).toContain('Selection not saved')
        expect(buttonNamed(container, 'Apply reviewed changes')).toBeDefined()
        expect(container.textContent).not.toMatch(
          /sign-in changed|another account|reload this page/i,
        )
      }
      for (const index of oldFirst ? [0, 1] : [1, 0]) {
        const person = index === 0 ? 'bob' : latest
        await act(async () => {
          gates[index]!.resolve(
            person === 'unavailable'
              ? new Response(null, { status: 503 })
              : Response.json({
                  tenantId: 'tenant',
                  principalId: person,
                  csrfToken: person,
                }),
          )
        })
        if (index === 0 && oldFirst) kept()
      }
      if (latest === 'bob') {
        expect(reloads).toBe(1)
        nothingOfAlices(container)
      } else kept()
      expect(fetch.mock.calls).toHaveLength(requests + 2)
      expect(writes).toEqual(before)
    },
  )
}

test.each(['same', 'outage', 'signed out', 'other'])(
  'suspended review returns only for its owner (%s)',
  async (mode) => {
    const { state, writes } = serve()
    const container = await settings()
    await reviewAnEdit(container)
    const apply = buttonNamed(container, 'Apply reviewed changes')!
    const before = [...writes]
    await act(async () => {
      window.dispatchEvent(new Event('pagehide'))
      nothingOfAlices(container)
      apply.click()
    })
    nothingOfAlices(container)
    await act(async () => apply.click())
    expect(writes).toEqual(before)
    if (mode === 'other') state.signedIn = 'bob'
    if (mode === 'outage' || mode === 'signed out')
      state.nextCheck = Promise.resolve(
        Response.json({}, { status: mode === 'outage' ? 503 : 401 }),
      )
    await act(async () => {
      window.dispatchEvent(
        Object.assign(new Event('pageshow'), { persisted: true }),
      )
      await bootstrap().catch(() => undefined)
    })
    if (mode === 'outage' || mode === 'signed out') {
      nothingOfAlices(container)
      await click(buttonNamed(container, 'Retry')!)
    }
    await waitFor(() => container.textContent.includes('Selection saved'))
    if (mode === 'same' || mode === 'outage')
      expect(buttonNamed(container, 'Apply reviewed changes') === apply).toBe(
        true,
      )
    else nothingOfAlices(container)
    expect(writes).toEqual(before)
  },
)

test('a suspended selection keeps unsaved ticks after a verified return', async () => {
  serve()
  const container = await settings()
  await tickSecondNote(container)
  await act(async () => window.dispatchEvent(new Event('pagehide')))
  nothingOfAlices(container)
  await act(async () => {
    window.dispatchEvent(
      Object.assign(new Event('pageshow'), { persisted: true }),
    )
    await bootstrap()
  })
  expect(container.textContent).toContain('Selection not saved')
  expect(
    container.querySelectorAll<HTMLInputElement>('label input')[1]?.checked,
  ).toBe(true)
})

test.each(['quick', 'slow', 'outage', 'confirmation'])(
  'retained approval needs a fresh visible delay after %s return',
  async (mode) => {
    const { state, writes } = serve()
    state.conflict = mode === 'confirmation'
    const container = await settings()
    await reviewAnEdit(container)
    if (state.conflict)
      await click(buttonNamed(container, 'Apply 1 and hold 1')!)
    const apply = buttonNamed(
      container,
      state.conflict ? 'Apply and hold' : 'Apply reviewed changes',
    )!
    await waitFor(() => apply.getAttribute('aria-disabled') !== 'true')
    const before = [...writes]
    const space = (type: string) =>
      apply.dispatchEvent(
        new KeyboardEvent(type, { key: ' ', bubbles: true, cancelable: true }),
      )
    expect(space('keydown')).toBe(true)
    await act(async () => window.dispatchEvent(new Event('pagehide')))
    const gate = Promise.withResolvers<Response>()
    state.nextCheck = gate.promise
    await act(async () => {
      window.dispatchEvent(
        Object.assign(new Event('pageshow'), { persisted: true }),
      )
      await waitFor(() => !state.nextCheck)
      if (mode !== 'quick')
        await new Promise((resolve) => setTimeout(resolve, 550))
    })
    expect(apply.isConnected).toBe(false)
    const timers: Array<() => void> = []
    const schedule = globalThis.setTimeout
    const timer = spyOn(globalThis, 'setTimeout').mockImplementation(((
      fn: (...args: unknown[]) => void,
      ms?: number,
      ...args: unknown[]
    ) => {
      if (ms !== 500) return schedule(fn, ms, ...args)
      timers.push(() => fn(...args))
      return undefined
    }) as typeof setTimeout)
    try {
      await act(async () => {
        gate.resolve(
          mode === 'outage'
            ? new Response(null, { status: 503 })
            : Response.json({
                tenantId: 'tenant',
                principalId: 'alice',
                csrfToken: 'a',
              }),
        )
        await bootstrap().catch(() => undefined)
      })
      if (mode === 'outage') await click(buttonNamed(container, 'Retry')!)
      await waitFor(() => apply.isConnected)
      expect(apply.getAttribute('aria-disabled')).toBe('true')
      await click(apply)
      expect(writes).toEqual(before)
      expect(timers).toHaveLength(1)
    } finally {
      timer.mockRestore()
    }
    await act(async () => timers[0]!())
    expect(apply.getAttribute('aria-disabled')).not.toBe('true')
    expect(space('keyup')).toBe(false)
    expect(writes).toEqual(before)
  },
)

test.each(['ended', 'suspended'])(
  'late selection save while %s',
  async (mode) => {
    const { state, writes } = serve(undefined, { stay: true })
    const container = await settings()
    await tickSecondNote(container)
    const gate = Promise.withResolvers<Response>()
    state.nextSave = gate.promise
    await click(buttonNamed(container, 'Save selection')!)
    await waitFor(() => writes.length > 0)
    await act(async () => window.dispatchEvent(new Event('pagehide')))
    const client = clients.at(-1)!
    const cached = () =>
      client.getQueriesData({ queryKey: ['personal-context'] })
    if (mode === 'ended') {
      state.signedIn = 'bob'
      await act(async () => {
        await expect(bootstrap(true)).rejects.toThrow('Reload this page')
      })
      expect(cached()).toEqual([])
    }
    await act(async () => {
      gate.resolve(
        Response.json({ revision: 3, documentIds: ['alice-one', 'alice-two'] }),
      )
      await waitFor(() => client.isMutating() === 0)
    })
    nothingOfAlices(container)
    if (mode === 'ended') expect(cached()).toEqual([])
    else {
      expect(JSON.stringify(cached())).toContain('"revision":3')
      await act(async () => {
        await bootstrap(true)
      })
      await waitFor(() => container.textContent.includes('Selection saved'))
    }
  },
)

test.each(['before', 'after', 'newer answer', 'delayed read'])(
  'selection save survives leaving Settings and returning (%s)',
  async (mode) => {
    const { state } = serve()
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    clients.push(client)
    const screen = (show: boolean) => (
      <QueryClientProvider client={client}>
        {show && <PersonalContextSection />}
      </QueryClientProvider>
    )
    const { container, rerender } = await render(screen(true))
    await waitFor(() => buttonNamed(container, 'Choose notes'))
    await tickSecondNote(container)
    const save = Promise.withResolvers<Response>()
    state.nextSave = save.promise
    await click(buttonNamed(container, 'Save selection')!)
    await waitFor(() => state.attempts.length === 1)
    await rerender(screen(false))

    const key = personalKeys(
      ownerOf({ tenantId: 'tenant', principalId: 'alice' }),
    ).profile
    const saved = { revision: 3, documentIds: ['alice-one', 'alice-two'] }
    const newer = { revision: 4, documentIds: ['alice-one'] }
    const oldRead = Promise.withResolvers<Response>()
    const back = async () => {
      await rerender(screen(true))
      await waitFor(() => state.profileReads === 2)
      if (mode !== 'delayed read')
        await waitFor(() => client.isFetching() === 0)
    }
    if (mode === 'delayed read') state.profileReply = oldRead.promise
    if (mode === 'newer answer')
      state.profileReply = Promise.resolve(Response.json(newer))
    if (mode !== 'after') await back()
    await act(async () => {
      save.resolve(Response.json(saved))
      await waitFor(() => client.isMutating() === 0)
    })
    if (mode === 'delayed read') {
      await act(async () => {
        oldRead.resolve(
          Response.json({ revision: 2, documentIds: ['alice-one'] }),
        )
        await waitFor(() => client.isFetching() === 0)
      })
    }
    const expected = mode === 'newer answer' ? newer : saved
    expect(client.getQueryData(key)).toEqual({
      available: true,
      profile: expected,
    })
    if (mode === 'after') {
      state.profileReply = Promise.resolve(Response.json(saved))
      await back()
    }
    await click(await waitFor(() => buttonNamed(container, 'Choose notes')))
    const second = await waitFor(
      () => container.querySelectorAll<HTMLInputElement>('label input')[1],
    )
    expect(second.checked).toBe(mode !== 'newer answer')
    state.nextSave = undefined
    await click(second)
    await click(buttonNamed(container, 'Save selection')!)
    await waitFor(() => state.attempts.length === 2)
    expect(state.attempts).toEqual([2, expected.revision])
  },
)

test.each([2, 4])(
  'a late save leaves the first profile read after a 401 and Retry running (revision %i)',
  async (revision) => {
    const { state } = serve(undefined, { stay: true })
    const container = await settings()
    const client = clients.at(-1)!
    await tickSecondNote(container)
    const save = Promise.withResolvers<Response>()
    state.nextSave = save.promise
    await click(buttonNamed(container, 'Save selection')!)
    await waitFor(() => state.attempts.length === 1)

    state.nextCheck = Promise.resolve(new Response(null, { status: 401 }))
    await act(async () => {
      await bootstrap(true).catch(() => undefined)
    })
    const read = Promise.withResolvers<Response>()
    state.profileReply = read.promise
    await click(await waitFor(() => buttonNamed(container, 'Retry')))
    await waitFor(() => state.profileReads === 2)
    await act(async () => {
      save.resolve(
        Response.json({ revision: 3, documentIds: ['alice-one', 'alice-two'] }),
      )
      await waitFor(() => client.isMutating() === 0)
      read.resolve(Response.json({ revision, documentIds: ['alice-one'] }))
      await waitFor(() => client.isFetching() === 0)
    })
    expect(container.textContent).not.toContain('Checking your selection')
    await waitFor(() => container.textContent.includes('Selection saved'))
    expect(container.textContent).toContain('1 note selected')

    if (revision === 2) {
      await tickSecondNote(container)
      state.nextSave = Promise.resolve(Response.json({}, { status: 412 }))
      await click(buttonNamed(container, 'Save selection')!)
      await waitFor(() =>
        container.textContent.includes('Reload this page, then choose again.'),
      )
      expect(state.attempts).toEqual([2, 2])
    }
  },
)
