// SOURCING: bun:test over the section rendered into happy-dom
// (test/blocks/render), against an in-memory stand-in for the generation routes
// that replays idempotency keys and refuses stale changes as the server does.
import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  Outlet,
  RouterProvider,
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import {
  buttonNamed,
  cleanup,
  click,
  render,
  waitFor,
} from '../../../test/blocks/render'
import { HarnessGenerationsSection } from './harness-generations'

const ROOT = '/api/generations/v1'
type Person = 'alice' | 'bob'
/** What returned text says when its save never left. */
const KEPT = 'Nothing was saved. Press Save again to keep it.'
type Kind =
  | { kind: 'genesis_enrollment' | 'owner_activation' }
  | { kind: 'restoration'; restored_from_ordinal: number }
type Generation = {
  ordinal: number
  text: string
  kind: Kind
}
type Write = {
  path: string
  by: Person
  csrf: string | null
  key: string
  body: Record<string, unknown> | undefined
  /** Who the request said it expected to be. */
  expected: [string | null, string | null]
}

let restore: (() => void) | undefined
const clients: QueryClient[] = []
const histories: Array<ReturnType<typeof createBrowserHistory>> = []
const originalUrl = window.location.href

beforeEach(() => {
  window.location.href = 'https://theorem.test/'
})

afterEach(async () => {
  await cleanup()
  histories.splice(0).forEach((history) => history.destroy())
  clients.splice(0).forEach((client) => client.clear())
  restore?.()
  restore = undefined
  window.location.href = originalUrl
})

const digest = (text: string) => `sha256:${text || 'empty'}`
const composition = (text: string) => ({
  composition_digest: digest(text),
  components: text
    ? { 'turn-instructions': { implementation: { instructions: text } } }
    : {},
})
const problem = (status: number, code: string, detail?: string) =>
  Response.json(
    { code, title: code, detail, correlationId: 'ref-123' },
    { status },
  )

/** One server, two people; `signedIn` is what the browser's cookie says. */
function serve(seed: Partial<Record<Person, string[]>> = {}) {
  const harnesses: Partial<Record<Person, Generation[]>> = {}
  for (const [person, texts] of Object.entries(seed))
    harnesses[person as Person] = [
      { ordinal: 1, text: '', kind: { kind: 'genesis_enrollment' } },
      ...texts.map((text, index) => ({
        ordinal: index + 2,
        text,
        kind: { kind: 'owner_activation' } as const,
      })),
    ]
  const state = {
    signedIn: 'alice' as Person,
    /** Renewing a sign-in gives the same person another identifier. */
    renewal: '',
    /** A server that says nothing about who the person is. */
    unnamed: false,
    /** The check of who is signed in fails. */
    bootstrapFails: false,
    harnesses,
    /** Runs in place of the next write; `apply` is what the server would do. */
    onWrite: undefined as
      ((apply: () => Response, write: Write) => Response) | undefined,
    onRead: undefined as (() => Response | undefined) | undefined,
    /** Holds back the answer to "who is signed in". */
    slow: undefined as Promise<void> | undefined,
    /** Runs as "who is signed in" arrives, before it is answered. */
    onBootstrap: undefined as (() => void) | undefined,
    /** Why the server would refuse a turn on the active generation. */
    unavailable: undefined as string | undefined,
    /** Instructions this page cannot read back, as another client's would be. */
    unreadable: undefined as string | undefined,
    /** A server that does not check who the request expected to be. */
    ignoresExpected: false,
  }
  const writes: Write[] = []
  const replays = new Map<string, { intent: string; ordinal: number }>()

  const served = (text: string) =>
    text && text === state.unreadable
      ? { ...composition(text), components: { 'another-component': {} } }
      : composition(text)

  const identity = (person: Person) => {
    const newest = state.harnesses[person]!.at(-1)!
    return {
      harness_id: `hrn_${person}`,
      current_generation_ordinal: newest.ordinal,
      current_adopted_composition_digest: digest(newest.text),
    }
  }
  const generation = (entry: Generation) => ({
    ordinal: entry.ordinal,
    adopted_composition_digest: digest(entry.text),
    adoption_kind: entry.kind,
    adopted_at_unix_ms: 1_700_000_000_000 + entry.ordinal,
  })

  function write(person: Person, path: string, key: string, body: any) {
    if (path === '/enroll') {
      state.harnesses[person] ??= [
        { ordinal: 1, text: '', kind: { kind: 'genesis_enrollment' } },
      ]
      return Response.json({
        generation: generation(state.harnesses[person][0]!),
      })
    }
    const [, id, action] = /^\/harnesses\/([^/]+)\/(\w+)$/.exec(path)!
    const lineage = state.harnesses[person]
    if (id !== `hrn_${person}` || !lineage)
      return problem(404, 'harness_generation_not_found')
    const { authorization_id: _, ...rest } = body
    const intent = JSON.stringify([path, rest])
    const before = replays.get(key)
    if (before) {
      if (before.intent !== intent) return problem(409, 'idempotency_conflict')
      return Response.json({
        generation: generation(lineage[before.ordinal - 1]!),
      })
    }
    const newest = lineage.at(-1)!
    if (
      body.expected_incumbent_ordinal !== newest.ordinal ||
      body.expected_incumbent_digest !== digest(newest.text)
    )
      return problem(409, 'harness_generation_stale')
    const text =
      action === 'activate'
        ? body.instructions.trim()
          ? body.instructions
          : ''
        : lineage[body.restored_from_ordinal - 1]!.text
    if (digest(text) === digest(newest.text))
      return problem(409, 'harness_generation_conflict')
    const entry: Generation = {
      ordinal: newest.ordinal + 1,
      text,
      kind:
        action === 'activate'
          ? { kind: 'owner_activation' }
          : {
              kind: 'restoration',
              restored_from_ordinal: body.restored_from_ordinal,
            },
    }
    lineage.push(entry)
    replays.set(key, { intent, ordinal: entry.ordinal })
    return Response.json({ generation: generation(entry) })
  }

  const fetch = spyOn(window, 'fetch').mockImplementation((async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    const request = new Request(input, init)
    const { pathname } = new URL(request.url)
    if (pathname.endsWith('/bootstrap')) state.onBootstrap?.()
    const person = state.signedIn
    if (pathname.endsWith('/bootstrap')) {
      await state.slow
      if (state.bootstrapFails) return problem(500, 'bootstrap_failed')
      return Response.json({
        csrfToken: `csrf-${person}`,
        tenantId: 'tenant',
        principalId: state.unnamed ? undefined : person + state.renewal,
      })
    }
    const expected = state.ignoresExpected
      ? null
      : request.headers.get('x-theorem-expected-principal')
    // As the server does, ahead of everything else it checks.
    const refused = () =>
      expected && expected !== person + state.renewal
        ? problem(403, 'product_identity_changed')
        : undefined
    const path = pathname.slice(ROOT.length)
    if (request.method === 'GET') {
      const other = refused()
      if (other) return other
      const answer = state.onRead?.()
      if (answer) return answer
      const lineage = state.harnesses[person]
      if (path === '/harnesses')
        return Response.json({
          harnesses: lineage ? [identity(person)] : [],
        })
      if (path.endsWith('/lineage'))
        return Response.json({
          generations: lineage!.map(generation),
          compositions_by_digest: Object.fromEntries(
            lineage!.map((entry) => [digest(entry.text), served(entry.text)]),
          ),
        })
      return Response.json({
        identity: identity(person),
        active_composition: served(lineage!.at(-1)!.text),
        unavailable: state.unavailable,
      })
    }
    const text = await request.text()
    const made: Write = {
      path,
      by: person,
      csrf: request.headers.get('x-csrf-token'),
      key: request.headers.get('idempotency-key')!,
      body: text ? JSON.parse(text) : undefined,
      expected: [
        request.headers.get('x-theorem-expected-tenant'),
        request.headers.get('x-theorem-expected-principal'),
      ],
    }
    // Recorded on arrival: a write that was sent counts even when refused.
    writes.push(made)
    const other = refused()
    if (other) return other
    const apply = () => write(person, path, made.key, made.body)
    const hook = state.onWrite
    state.onWrite = undefined
    return hook ? hook(apply, made) : apply()
  }) as typeof window.fetch)
  restore = () => fetch.mockRestore()
  return { state, writes }
}

async function settings() {
  // As the app makes it (integrations/tanstack-query/root-provider).
  const client = new QueryClient()
  clients.push(client)
  const root = createRootRoute({ component: Outlet })
  const page = createRoute({
    getParentRoute: () => root,
    path: '/settings/generations',
    component: HarnessGenerationsSection,
  })
  const other = createRoute({
    getParentRoute: () => root,
    path: '/settings/other',
    component: () => <p>Another page</p>,
  })
  window.history.replaceState(null, '', '/settings/generations')
  const history = createBrowserHistory()
  histories.push(history)
  const router = createRouter({
    routeTree: root.addChildren([page, other]),
    history,
  })
  const { container } = await render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await waitFor(
    () =>
      !!container.textContent &&
      !container.textContent.includes('Checking your harness'),
  )
  return { container, client, router }
}

const box = (container: HTMLElement) => container.querySelector('textarea')!

/** The box's text, or nothing while there is no box. */
const written = (container: HTMLElement) =>
  container.querySelector('textarea')?.value

async function type(container: HTMLElement, text: string) {
  const { set } = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    'value',
  )!
  await act(async () => {
    set!.call(box(container), text)
    box(container).dispatchEvent(new Event('input', { bubbles: true }))
  })
}

/** Presses the button, then the one the confirmation asks with. */
async function confirm(
  container: HTMLElement,
  press: string,
  confirmLabel: string,
) {
  await click(buttonNamed(container, press)!)
  const yes = await waitFor(() =>
    [...document.body.querySelectorAll('[role="alertdialog"] button')].find(
      (button) => button.textContent.trim() === confirmLabel,
    ),
  )
  await click(yes)
}

const focusWindow = () =>
  act(async () => {
    window.dispatchEvent(new Event('focus'))
    await new Promise((resolve) => setTimeout(resolve, 30))
  })

const said = (container: HTMLElement, text: string) =>
  waitFor(() => container.textContent.includes(text))

/** The page's words and whatever is in its boxes. */
const everythingShown = (container: HTMLElement) =>
  [
    container.textContent,
    ...[...container.querySelectorAll('textarea')].map((area) => area.value),
  ].join('\n')

/** A reply the test sends when it is ready. */
function held() {
  let answer = (_: Response) => {}
  const reply = new Promise<Response>((resolve) => (answer = resolve))
  // The stand-in's fetch is async, so it can hand back a promised reply.
  return { reply: reply as unknown as Response, answer }
}

const pause = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 60))
  })

const openDialog = () => document.body.querySelector('[role="alertdialog"]')

const theirs = (text: string, ordinal: number) => ({
  ordinal,
  text,
  kind: { kind: 'owner_activation' } as const,
})

test('a server without the routes says so and offers nothing to change', async () => {
  const server = serve()
  server.state.onRead = () => new Response(null, { status: 404 })
  const { container } = await settings()
  await said(container, 'not available from this Theorem server yet')
  expect(buttonNamed(container, 'Turn on')).toBeUndefined()
  expect(box(container)).toBeNull()
  expect(server.writes).toEqual([])
})

// Servers that answer a route they do not have with something other than a 404.
for (const [answer, reply] of [
  ['an empty success', () => new Response(null, { status: 200 })],
  ['a page', () => new Response('<!doctype html>', { status: 200 })],
  ['405', () => new Response(null, { status: 405 })],
] as const)
  test(`a server that answers with ${answer} is not serving them`, async () => {
    const server = serve()
    server.state.onRead = reply
    const { container } = await settings()
    await said(container, 'not available from this Theorem server yet')
    expect(buttonNamed(container, 'Turn on')).toBeUndefined()
  })

test('a save the page could not read back does not mark later text as old', async () => {
  const server = serve({ alice: [] })
  const { container, client } = await settings()
  await type(container, 'Answer briefly.')
  server.state.onWrite = (apply) => {
    const saved = apply()
    server.state.onRead = () => problem(503, 'theorem_unreachable')
    return saved
  }
  await confirm(container, 'Save', 'Save as Generation 2')
  await said(container, 'Theorem recorded Generation 2, but this page has not')
  expect(box(container).value).toBe('Answer briefly.')
  expect(box(container).readOnly).toBe(true)
  server.state.onRead = undefined
  await act(async () => {
    await client.refetchQueries()
  })
  await said(container, 'Generation 2 is active.')
  await type(container, 'Answer at length.')
  expect(container.textContent).not.toContain('became active after you began')
})

test('a sign-in that is not a person’s is told why', async () => {
  const server = serve()
  server.state.onRead = () => problem(403, 'harness_person_required')
  const { container } = await settings()
  await said(container, 'identifies you as a person')
  expect(buttonNamed(container, 'Turn on')).toBeUndefined()
})

test('turning it on starts at Generation 1', async () => {
  const server = serve()
  const { container } = await settings()
  await click(buttonNamed(container, 'Turn on')!)
  await said(container, 'Harness generations are on.')
  await said(container, 'Generation 1 is active.')
  expect(server.writes).toEqual([
    {
      path: '/enroll',
      by: 'alice',
      csrf: 'csrf-alice',
      key: expect.any(String),
      body: undefined,
      expected: ['tenant', 'alice'],
    },
  ])
})

test('the first save is confirmed, sent exactly, and announced', async () => {
  const server = serve({ alice: [] })
  const { container } = await settings()
  expect(buttonNamed(container, 'Save')!.disabled).toBe(true)
  await type(container, 'Answer briefly.')
  await click(buttonNamed(container, 'Save')!)
  const dialog = await waitFor(() =>
    document.body.querySelector('[role="alertdialog"]'),
  )
  expect(dialog.textContent).toContain('has not evaluated')
  expect(server.writes).toEqual([])
  await click(buttonNamed(dialog, 'Save as Generation 2')!)
  await said(container, 'Saved as Generation 2.')
  await said(container, 'Generation 2 is active.')
  const [sent] = server.writes
  expect(sent).toEqual({
    path: '/harnesses/hrn_alice/activate',
    by: 'alice',
    csrf: 'csrf-alice',
    key: sent!.key,
    expected: ['tenant', 'alice'],
    body: {
      authorization_id: sent!.key,
      expected_incumbent_ordinal: 1,
      expected_incumbent_digest: digest(''),
      instructions: 'Answer briefly.',
    },
  })
  expect(container.textContent).toContain('has not evaluated')
  expect(container.textContent).not.toContain('Not saved')
  await waitFor(() => document.activeElement?.textContent.includes('Saved as'))
})

test('a reply lost after the server saved is found by reading again', async () => {
  const server = serve({ alice: [] })
  const { container } = await settings()
  await type(container, 'Answer briefly.')
  server.state.onWrite = (apply) => {
    apply()
    throw new TypeError('Failed to fetch')
  }
  await confirm(container, 'Save', 'Save as Generation 2')
  await said(container, 'Saved as Generation 2.')
  expect(server.state.harnesses.alice).toHaveLength(2)
  expect(container.textContent).not.toContain('did not confirm')
})

test('a reply lost before the server saved claims nothing and repeats the key', async () => {
  const server = serve({ alice: [] })
  const { container } = await settings()
  await type(container, 'Answer briefly.')
  // Every try of this one request fails, however often the transport repeats it.
  const lose = () => {
    server.state.onWrite = lose
    throw new TypeError('Failed to fetch')
  }
  server.state.onWrite = lose
  await confirm(container, 'Save', 'Save as Generation 2')
  await said(container, 'Theorem did not confirm the change')
  expect(container.textContent).not.toContain('Saved as')
  expect(box(container).value).toBe('Answer briefly.')
  server.state.onWrite = undefined
  await confirm(container, 'Save', 'Save as Generation 2')
  await said(container, 'Saved as Generation 2.')
  expect(new Set(server.writes.map((write) => write.key)).size).toBe(1)
  expect(server.state.harnesses.alice).toHaveLength(2)
})

test('a change made elsewhere refuses the save and keeps the text', async () => {
  const server = serve({ alice: ['First.'] })
  const { container } = await settings()
  await type(container, 'Mine.')
  server.state.harnesses.alice!.push({
    ordinal: 3,
    text: 'Theirs.',
    kind: { kind: 'owner_activation' },
  })
  await confirm(container, 'Save', 'Save as Generation 3')
  await said(container, 'nothing was changed')
  expect(box(container).value).toBe('Mine.')
  expect(server.state.harnesses.alice).toHaveLength(3)
  await said(container, 'Generation 3 became active after you began')
  expect(container.querySelector('pre')!.textContent).toBe('Theirs.')
  await confirm(container, 'Save over Generation 3', 'Save as Generation 4')
  await said(container, 'Saved as Generation 4.')
  expect(server.state.harnesses.alice!.at(-1)!.text).toBe('Mine.')
  expect(server.writes.at(-1)!.key).not.toBe(server.writes[0]!.key)
})

test('a refused token is asked for again, with the same key', async () => {
  const server = serve({ alice: [] })
  const { container } = await settings()
  await type(container, 'Answer briefly.')
  server.state.onWrite = () => problem(403, 'csrf_token_refused')
  await confirm(container, 'Save', 'Save as Generation 2')
  await said(container, 'Saved as Generation 2.')
  expect(server.writes).toHaveLength(2)
  expect(server.writes[1]!.key).toBe(server.writes[0]!.key)
})

test('a server fault shows fixed words and the reference, never its detail', async () => {
  const server = serve({ alice: [] })
  const { container } = await settings()
  await type(container, 'Answer briefly.')
  const fail = () => {
    server.state.onWrite = fail
    return problem(500, 'harness_generation_store_failed', 'secret internals')
  }
  server.state.onWrite = fail
  await confirm(container, 'Save', 'Save as Generation 2')
  await said(container, 'Reference: ref-123')
  expect(document.body.textContent).not.toContain('secret internals')
  expect(container.textContent).not.toContain('Saved as')
  expect(box(container).value).toBe('Answer briefly.')
})

test('a success the server did not describe is not reported as one', async () => {
  const server = serve({ alice: [] })
  const { container } = await settings()
  await type(container, 'Answer briefly.')
  server.state.onWrite = () => Response.json({})
  await confirm(container, 'Save', 'Save as Generation 2')
  await said(container, 'Theorem did not confirm the change')
  expect(container.textContent).not.toContain('Saved as')
})

test('unsaved text stays through a failed background read', async () => {
  const server = serve({ alice: [] })
  const { container, client } = await settings()
  await type(container, 'Half a thought')
  server.state.onRead = () => problem(503, 'theorem_unreachable', 'internal')
  await act(async () => {
    await client.refetchQueries()
  })
  await said(container, 'could not complete this')
  expect(box(container).value).toBe('Half a thought')
  // And through an older server answering during a rollout.
  server.state.onRead = () => new Response(null, { status: 404 })
  await act(async () => {
    await client.refetchQueries()
  })
  await said(container, 'not available')
  server.state.onRead = undefined
  await click(buttonNamed(container, 'Check again')!)
  await waitFor(() => written(container) === 'Half a thought')
})

test('another account never sees unsaved text, which returns to its owner', async () => {
  const server = serve({ alice: ['Alice private.'], bob: ['Bob private.'] })
  const { container } = await settings()
  await type(container, 'Alice private draft')

  server.state.signedIn = 'bob'
  await focusWindow()
  await said(container, 'Your sign-in changed')
  await waitFor(() => written(container) === 'Bob private.')
  expect(everythingShown(container)).not.toContain('Alice')
  expect(server.writes).toEqual([])

  // The control: the same harness read again brings the text back.
  server.state.signedIn = 'alice'
  server.state.renewal = '-again'
  await focusWindow()
  await waitFor(() => written(container) === 'Alice private draft')
  await said(container, KEPT)
  expect(everythingShown(container)).not.toContain('Bob')
  expect(server.writes).toEqual([])
})

const ownerKey = (person: Person) => [
  'harness-generations',
  JSON.stringify(['tenant', person]),
]

for (const ignoresExpected of [false, true])
  test(`returning to the tab after a switch never shows the other account here${ignoresExpected ? ', even if the server answers for them' : ''}`, async () => {
    const server = serve({ alice: ['Alice private.'], bob: ['Bob private.'] })
    server.state.ignoresExpected = ignoresExpected
    const { container, client } = await settings()
    await type(container, 'Alice private draft')
    server.state.signedIn = 'bob'
    let answer = () => {}
    server.state.slow = new Promise<void>((resolve) => (answer = resolve))
    const shown: string[] = []
    const watch = new MutationObserver(() => shown.push(container.textContent))
    watch.observe(container, { childList: true, subtree: true })
    // What a return to the tab fires: the app's queries read again at once,
    // long before anyone has heard who is signed in.
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
      await new Promise((resolve) => setTimeout(resolve, 60))
    })
    expect(container.textContent).not.toContain('Bob')
    expect(
      JSON.stringify(client.getQueryData(ownerKey('alice')) ?? null),
    ).not.toContain('Bob')
    await act(async () => answer())
    await said(container, 'Your sign-in changed')
    await waitFor(() => written(container) === 'Bob private.')
    watch.disconnect()
    // Never one screen holding both people's words, and nothing kept.
    expect(
      shown.filter((text) => text.includes('Alice') && text.includes('Bob')),
    ).toEqual([])
    expect(container.textContent).not.toContain('Alice')
    expect(client.getQueryData(ownerKey('alice'))).toBeUndefined()
    expect(server.writes).toEqual([])
  })

test('a switch and back within one read never brings the other account’s words', async () => {
  const server = serve({ alice: ['Alice private.'], bob: ['Bob private.'] })
  const { container, client } = await settings()
  server.state.signedIn = 'bob'
  // Back before anyone asks who is signed in, so only the reads themselves
  // were ever made under the other account.
  server.state.onBootstrap = () => (server.state.signedIn = 'alice')
  await act(async () => {
    await client.refetchQueries()
  })
  await said(container, 'the request was refused')
  expect(container.textContent).not.toContain('Bob')
  expect(
    JSON.stringify(client.getQueryData(ownerKey('alice')) ?? null),
  ).not.toContain('Bob')
})

test('a save made after an unnoticed switch is not sent', async () => {
  const server = serve({ alice: [], bob: [] })
  const { container } = await settings()
  await type(container, 'Alice private draft')
  server.state.signedIn = 'bob'
  await confirm(container, 'Save', 'Save as Generation 2')
  await said(container, 'Your sign-in changed')
  await waitFor(() => written(container) === '')
  expect(server.writes).toEqual([])
  expect(container.textContent).not.toContain('Alice')
})

test('the resend after a refused token is not made under another account', async () => {
  const server = serve({ alice: [], bob: [] })
  const { container } = await settings()
  await type(container, 'Alice private draft')
  server.state.onWrite = () => {
    server.state.signedIn = 'bob'
    return problem(403, 'csrf_token_refused')
  }
  await confirm(container, 'Save', 'Save as Generation 2')
  await said(container, 'Your sign-in changed')
  expect(server.writes.map((write) => write.by)).toEqual(['alice'])
  expect(server.state.harnesses.bob).toHaveLength(1)
})

test('restoring an earlier generation is confirmed and marked active', async () => {
  const server = serve({ alice: ['First.', 'Second.'] })
  const { container } = await settings()
  const rows = () => [...container.querySelectorAll('li')]
  expect(rows().map((row) => !!row.querySelector('[aria-current]'))).toEqual([
    true,
    false,
    false,
  ])
  // The active generation offers no restore.
  expect(rows()[0]!.querySelector('button')).toBeNull()
  await click(rows()[1]!.querySelector('button')!)
  const dialog = await waitFor(() =>
    document.body.querySelector('[role="alertdialog"]'),
  )
  expect(dialog.textContent).toContain('does not undo')
  expect(server.writes).toEqual([])
  await click(buttonNamed(dialog, 'Restore Generation 2')!)
  await said(container, 'Restored as Generation 4.')
  await said(container, 'Restored from Generation 2')
  expect(box(container).value).toBe('First.')
  expect(server.writes[0]!.body).toEqual({
    authorization_id: server.writes[0]!.key,
    expected_incumbent_ordinal: 3,
    expected_incumbent_digest: digest('Second.'),
    restored_from_ordinal: 2,
    target_composition_digest: digest('First.'),
  })
})

test('a generation the server cannot run says so and can be left', async () => {
  const server = serve({ alice: ['First.', 'Second.'] })
  server.state.unavailable = 'internal reason'
  const { container } = await settings()
  await said(container, 'your chat turns are refused')
  expect(container.textContent).not.toContain('internal reason')
  expect(container.querySelector('li button')).not.toBeNull()
})

test('text the server would refuse cannot be saved', async () => {
  serve({ alice: [] })
  const { container } = await settings()
  await type(container, 'é'.repeat(8 * 1024 + 1))
  await said(container, 'at most 16 KiB')
  expect(buttonNamed(container, 'Save')!.disabled).toBe(true)
  await type(container, 'é'.repeat(8 * 1024))
  expect(buttonNamed(container, 'Save')!.disabled).toBe(false)
})

const renewals = {
  'the window is returned to': async () => {
    await focusWindow()
  },
  'Save is pressed': async ({ container }: { container: HTMLElement }) => {
    await confirm(container, 'Save', 'Save as Generation 3')
  },
  'the page reads again': async ({ client }: { client: QueryClient }) => {
    await act(async () => {
      await client.refetchQueries()
    })
  },
}

for (const [how, notice] of Object.entries(renewals))
  test(`a renewed sign-in keeps unsaved text when ${how}`, async () => {
    const server = serve({ alice: ['First.'] })
    const page = await settings()
    const { container } = page
    await type(container, 'An hour of careful writing')
    server.state.renewal = '-renewed'
    await notice(page)
    await said(container, KEPT)
    expect(written(container)).toBe('An hour of careful writing')
    expect(server.writes).toEqual([])
    await confirm(container, 'Save', 'Save as Generation 3')
    await said(container, 'Saved as Generation 3.')
    expect(server.writes[0]!.expected).toEqual(['tenant', 'alice-renewed'])
    expect(server.state.harnesses.alice!.at(-1)!.text).toBe(
      'An hour of careful writing',
    )
  })

test('a sign-out and back in brings unsaved text back', async () => {
  const server = serve({ alice: ['First.'] })
  const { container } = await settings()
  await type(container, 'Unsaved words')
  const answered = window.fetch
  window.fetch = (async () =>
    problem(401, 'theorem_signed_out')) as unknown as typeof window.fetch
  await focusWindow()
  await said(container, 'Sign in to continue')
  expect(everythingShown(container)).not.toContain('Unsaved words')
  window.fetch = answered
  server.state.renewal = '-again'
  await focusWindow()
  await waitFor(() => written(container) === 'Unsaved words')
})

test('someone who has not turned it on never sees another’s unsaved text', async () => {
  const server = serve({ alice: ['First.'] })
  const { container } = await settings()
  await type(container, 'Alice private draft')
  server.state.signedIn = 'bob'
  await focusWindow()
  await said(container, 'Turning this on changes nothing')
  expect(everythingShown(container)).not.toContain('Alice')
  // Their own harness is another one, so it starts empty.
  await click(buttonNamed(container, 'Turn on')!)
  await said(container, 'Generation 1 is active.')
  expect(written(container)).toBe('')
  expect(everythingShown(container)).not.toContain('Alice')
  server.state.signedIn = 'alice'
  server.state.renewal = '-again'
  await focusWindow()
  await waitFor(() => written(container) === 'Alice private draft')
})

test('a renewal before it is turned on has no text to keep', async () => {
  const server = serve()
  const { container } = await settings()
  expect(box(container)).toBeNull()
  server.state.renewal = '-renewed'
  await focusWindow()
  await said(container, 'Your sign-in changed')
  await said(container, 'Turning this on changes nothing')
  expect(container.textContent).not.toContain('Nothing was saved')
  await click(buttonNamed(container, 'Turn on')!)
  await said(container, 'Harness generations are on.')
  expect(server.writes.at(-1)!.expected).toEqual(['tenant', 'alice-renewed'])
})

test('a renewal while a save is on its way does not say nothing was sent', async () => {
  const server = serve({ alice: ['First.'] })
  const { container } = await settings()
  await type(container, 'Sent before the renewal')
  const pending = held()
  server.state.onWrite = () => pending.reply
  await confirm(container, 'Save', 'Save as Generation 3')
  await pause()
  server.state.renewal = '-renewed'
  await focusWindow()
  await said(container, 'it may not have happened')
  expect(written(container)).toBe('Sent before the renewal')
  expect(container.textContent).not.toContain('Nothing was saved')
  await act(async () => pending.answer(problem(503, 'theorem_unreachable')))
})

test('a save that was applied is not offered again after a renewal', async () => {
  const server = serve({ alice: ['First.'] })
  const { container } = await settings()
  await type(container, 'Applied before the renewal')
  const pending = held()
  let applied: Response | undefined
  server.state.onWrite = (apply) => {
    applied = apply()
    return pending.reply
  }
  await confirm(container, 'Save', 'Save as Generation 3')
  await pause()
  server.state.renewal = '-renewed'
  await focusWindow()
  await said(container, 'Generation 3 is active.')
  expect(written(container)).toBe('Applied before the renewal')
  expect(container.textContent).not.toContain('Not saved')
  expect(container.textContent).not.toContain('Your sign-in changed.')
  await act(async () => pending.answer(applied!))
})

for (const [refusal, reply, says] of [
  [
    'refused',
    () => problem(409, 'harness_generation_stale'),
    'Nothing was saved. The active generation had changed. Press Save again to keep it.',
  ],
  [
    'refused with a reason',
    () => problem(409, 'harness_generation_history_full'),
    'Nothing was saved. This history has no room for new instructions',
  ],
  ['refused for its token', () => problem(403, 'csrf_token_refused'), KEPT],
] as const)
  test(`text whose save was ${refusal} is described as not saved`, async () => {
    const server = serve({ alice: ['First.'] })
    const { container } = await settings()
    await type(container, 'Refused once')
    server.state.onWrite = () => {
      server.state.renewal = '-renewed'
      return reply()
    }
    await confirm(container, 'Save', 'Save as Generation 3')
    await said(container, says)
    expect(written(container)).toBe('Refused once')
    expect(server.writes).toHaveLength(1)
  })

test('leaving with unsaved text asks first', async () => {
  serve({ alice: ['First.'] })
  const { container, router } = await settings()
  const closing = () => {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  }
  expect(closing()).toBe(false)
  await type(container, 'Half a thought')
  expect(closing()).toBe(true)
  await act(async () => {
    void router.navigate({ href: '/settings/other' })
  })
  await waitFor(() => openDialog()?.textContent.includes('without saving'))
  await click(buttonNamed(openDialog() as HTMLElement, 'Stay on this page')!)
  expect(written(container)).toBe('Half a thought')
  await type(container, 'First.')
  expect(closing()).toBe(false)
  await act(async () => {
    await router.navigate({ href: '/settings/other' })
  })
  await said(container, 'Another page')
})

test('another account is not asked about text it cannot see', async () => {
  const server = serve({ alice: ['First.'] })
  const { container, router } = await settings()
  await type(container, 'Alice private draft')
  server.state.signedIn = 'bob'
  await focusWindow()
  await said(container, 'Turning this on changes nothing')
  await act(async () => {
    await router.navigate({ href: '/settings/other' })
  })
  await said(container, 'Another page')
  expect(openDialog()).toBeNull()
})

test('a newer generation closes an open save confirmation', async () => {
  const server = serve({ alice: ['First.'] })
  const { container, client } = await settings()
  await type(container, 'Mine.')
  await click(buttonNamed(container, 'Save')!)
  await waitFor(() => openDialog()?.textContent.includes('Generation 3'))
  server.state.harnesses.alice!.push(theirs('Theirs.', 3))
  await act(async () => {
    await client.refetchQueries()
  })
  await said(container, 'became active while you were deciding')
  await waitFor(() => !openDialog())
  expect(server.writes).toEqual([])
  expect(container.querySelector('pre')!.textContent).toBe('Theirs.')
  await confirm(container, 'Save over Generation 3', 'Save as Generation 4')
  await said(container, 'Saved as Generation 4.')
  expect(server.writes[0]!.body!.expected_incumbent_ordinal).toBe(3)
})

test('a save replaces only what was active when it was confirmed', async () => {
  const server = serve({ alice: ['First.'] })
  const { container } = await settings()
  await type(container, 'Mine.')
  await click(buttonNamed(container, 'Save')!)
  await waitFor(() => openDialog())
  // Saved elsewhere, and not read by this page before it is confirmed.
  server.state.harnesses.alice!.push(theirs('Theirs.', 3))
  await click(buttonNamed(openDialog() as HTMLElement, 'Save as Generation 3')!)
  await said(container, 'nothing was changed')
  expect(server.writes[0]!.body!.expected_incumbent_ordinal).toBe(2)
  expect(server.state.harnesses.alice!.at(-1)!.text).toBe('Theirs.')
})

test('a newer generation closes an open restore confirmation', async () => {
  const server = serve({ alice: ['First.', 'Second.'] })
  const { container, client } = await settings()
  const restoreTwo = () =>
    container.querySelector<HTMLButtonElement>(
      '[aria-label="Restore Generation 2"]',
    )!
  await click(restoreTwo())
  await waitFor(() => openDialog())
  server.state.harnesses.alice!.push(theirs('Theirs.', 4))
  await act(async () => {
    await client.refetchQueries()
  })
  await said(container, 'nothing was restored')
  await waitFor(() => !openDialog())
  expect(server.writes).toEqual([])
  await click(restoreTwo())
  await waitFor(() => openDialog())
  await click(buttonNamed(openDialog() as HTMLElement, 'Restore Generation 2')!)
  await said(container, 'Restored as Generation 5.')
  expect(server.writes[0]!.body!.expected_incumbent_ordinal).toBe(4)
})

test('a restore replaces only what was active when it was confirmed', async () => {
  const server = serve({ alice: ['First.', 'Second.'] })
  const { container } = await settings()
  await click(
    container.querySelector<HTMLButtonElement>(
      '[aria-label="Restore Generation 2"]',
    )!,
  )
  await waitFor(() => openDialog())
  server.state.harnesses.alice!.push(theirs('Theirs.', 4))
  await click(buttonNamed(openDialog() as HTMLElement, 'Restore Generation 2')!)
  await said(container, 'nothing was changed')
  expect(server.writes[0]!.body!.expected_incumbent_ordinal).toBe(3)
})

test('a lost save is not reported from a generation holding other text', async () => {
  const server = serve({ alice: ['First.'] })
  const { container } = await settings()
  await type(container, 'Mine.')
  const lose = () => {
    server.state.onWrite = lose
    if (server.state.harnesses.alice!.length === 2)
      server.state.harnesses.alice!.push(theirs('Theirs.', 3))
    throw new TypeError('Failed to fetch')
  }
  server.state.onWrite = lose
  await confirm(container, 'Save', 'Save as Generation 3')
  await said(container, 'Theorem did not confirm the change')
  expect(container.textContent).not.toContain('Saved as')
})

test('a lost save is not reported when no newer generation shows', async () => {
  const server = serve({ alice: ['First.'] })
  const { container } = await settings()
  await type(container, 'Mine.')
  const lose = () => {
    server.state.onWrite = lose
    // A read that shows the text without showing a generation that holds it.
    server.state.onRead = () =>
      Response.json({
        harnesses: [
          {
            harness_id: 'hrn_alice',
            current_generation_ordinal: 2,
            current_adopted_composition_digest: digest('First.'),
          },
        ],
        identity: {
          harness_id: 'hrn_alice',
          current_generation_ordinal: 2,
          current_adopted_composition_digest: digest('First.'),
        },
        active_composition: composition('Mine.'),
        generations: [],
        compositions_by_digest: {},
      })
    throw new TypeError('Failed to fetch')
  }
  server.state.onWrite = lose
  await confirm(container, 'Save', 'Save as Generation 3')
  await said(container, 'Theorem did not confirm the change')
  expect(container.textContent).not.toContain('Saved as')
})

test('a lost restore is not reported from someone’s later save', async () => {
  const server = serve({ alice: ['First.', 'Second.'] })
  const { container } = await settings()
  const lose = () => {
    server.state.onWrite = lose
    if (server.state.harnesses.alice!.length === 3)
      server.state.harnesses.alice!.push(theirs('Theirs.', 4))
    throw new TypeError('Failed to fetch')
  }
  server.state.onWrite = lose
  await click(
    container.querySelector<HTMLButtonElement>(
      '[aria-label="Restore Generation 2"]',
    )!,
  )
  await waitFor(() => openDialog())
  await click(buttonNamed(openDialog() as HTMLElement, 'Restore Generation 2')!)
  await said(container, 'Theorem did not confirm the change')
  expect(container.textContent).not.toContain('Restored as')
})

test('a failed read after a lost reply is not taken from an earlier one', async () => {
  const server = serve({ alice: ['First.'] })
  const { container, client } = await settings()
  await type(container, 'Mine.')
  const pending = held()
  server.state.onWrite = (apply) => {
    apply()
    return pending.reply
  }
  await confirm(container, 'Save', 'Save as Generation 3')
  await pause()
  // Another read lands while the reply is still out, then reading stops working.
  await act(async () => {
    await client.refetchQueries()
  })
  server.state.onRead = () => problem(503, 'theorem_unreachable')
  await act(async () => pending.answer(problem(503, 'theorem_unreachable')))
  await said(container, 'Theorem did not confirm the change')
  expect(container.textContent).not.toContain('Saved as')
})

test('a server fault after saving is checked by reading', async () => {
  const server = serve({ alice: [] })
  const { container } = await settings()
  await type(container, 'Answer briefly.')
  const fail = (apply: () => Response) => {
    server.state.onWrite = fail
    apply()
    return problem(503, 'theorem_unreachable')
  }
  server.state.onWrite = fail
  await confirm(container, 'Save', 'Save as Generation 2')
  await said(container, 'Saved as Generation 2.')
})

test('only a refused token is sent again', async () => {
  const server = serve({ alice: [] })
  const { container } = await settings()
  await type(container, 'Answer briefly.')
  server.state.onWrite = () => problem(403, 'tenant_write_required')
  await confirm(container, 'Save', 'Save as Generation 2')
  await said(container, 'tenant_write_required')
  expect(server.writes).toHaveLength(1)
})

test('nothing can be changed while a change is on its way', async () => {
  const server = serve({ alice: ['First.', 'Second.'] })
  const { container } = await settings()
  await type(container, 'Mine.')
  const pending = held()
  server.state.onWrite = () => pending.reply
  await confirm(container, 'Save', 'Save as Generation 4')
  await said(container, 'Waiting for Theorem')
  expect(box(container).readOnly).toBe(true)
  expect(buttonNamed(container, 'Save')!.disabled).toBe(true)
  expect(buttonNamed(container, 'Discard my changes')!.disabled).toBe(true)
  expect(offButton(container)!.disabled).toBe(true)
  const restores = [
    ...container.querySelectorAll<HTMLButtonElement>('li button'),
  ]
  expect(restores.length).toBeGreaterThan(0)
  expect(restores.every((button) => button.disabled)).toBe(true)
  await act(async () =>
    pending.answer(problem(409, 'harness_generation_stale')),
  )
})

test('turning it on cannot be pressed twice', async () => {
  const server = serve()
  const { container } = await settings()
  const pending = held()
  server.state.onWrite = () => pending.reply
  await click(buttonNamed(container, 'Turn on')!)
  await said(container, 'Waiting for Theorem')
  expect(buttonNamed(container, 'Turn on')!.disabled).toBe(true)
  await act(async () =>
    pending.answer(problem(409, 'harness_generation_conflict')),
  )
})

test('returning to a tab is noticed when nothing is being re-read', async () => {
  const server = serve()
  server.state.onRead = () => new Response(null, { status: 404 })
  const { container } = await settings()
  await said(container, 'not available from this Theorem server yet')
  server.state.signedIn = 'bob'
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 60))
  })
  await said(container, 'Your sign-in changed')
})

test('a failed check of who is signed in leaves the page as it was', async () => {
  const server = serve({ alice: ['First.'] })
  const { container } = await settings()
  await type(container, 'Half a thought')
  server.state.bootstrapFails = true
  await focusWindow()
  await pause()
  expect(written(container)).toBe('Half a thought')
  expect(container.textContent).not.toContain('Retry')
})

test('a full history is explained, and instructions can still be cleared', async () => {
  const server = serve({ alice: ['First.'] })
  const { container } = await settings()
  await type(container, 'One more.')
  server.state.onWrite = () =>
    problem(409, 'harness_generation_history_full', 'internal wording')
  await confirm(container, 'Save', 'Save as Generation 3')
  await said(container, 'no room for new instructions')
  expect(container.textContent).toContain('may still be able to restore')
  expect(container.textContent).not.toContain('internal wording')
  expect(written(container)).toBe('One more.')
  expect(container.textContent).toContain(
    'can still turn your instructions off',
  )
  await turnOff(container)
  await said(container, 'Saved as Generation 3.')
  expect(server.state.harnesses.alice!.at(-1)!.text).toBe('')
  expect(written(container)).toBe('One more.')
})

test('the stale notice announces a sentence, and each history entry is named', async () => {
  const server = serve({ alice: ['First.'] })
  const { container, client } = await settings()
  await type(container, 'Mine.')
  server.state.harnesses.alice!.push(theirs('THEIRS '.repeat(50), 3))
  await act(async () => {
    await client.refetchQueries()
  })
  await said(container, 'became active after you began')
  const announced = [...container.querySelectorAll('[role="status"]')]
  expect(announced.some((node) => node.textContent.includes('THEIRS'))).toBe(
    false,
  )
  expect(
    container.querySelector('pre[role="region"]')!.getAttribute('aria-label'),
  ).toBe('Instructions in Generation 3')
  expect(
    [...container.querySelectorAll('summary')].map((node) => node.textContent),
  ).toEqual([
    'Instructions in Generation 3',
    'Instructions in Generation 2',
    'Instructions in Generation 1',
  ])
})

const offButton = (container: HTMLElement) =>
  buttonNamed(container, 'Turn instructions off')

const turnOff = (container: HTMLElement) =>
  confirm(container, 'Turn instructions off', 'Turn off')

const closing = () => {
  const event = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(event)
  return event.defaultPrevented
}

const reread = (client: QueryClient) =>
  act(async () => {
    await client.refetchQueries()
  })

test('instructions can be turned off, and unsaved text is left alone', async () => {
  const server = serve({ alice: ['First.'] })
  const { container } = await settings()
  await type(container, 'Still writing this.')
  await turnOff(container)
  await said(container, 'Your instructions are off. Saved as Generation 3.')
  expect(server.writes).toHaveLength(1)
  expect(server.writes[0]!.path).toBe('/harnesses/hrn_alice/activate')
  expect(server.writes[0]!.body!.instructions).toBe('')
  expect(server.writes[0]!.body!.expected_incumbent_ordinal).toBe(2)
  expect(server.writes[0]!.expected).toEqual(['tenant', 'alice'])
  expect(server.state.harnesses.alice!.at(-1)!.text).toBe('')
  expect(written(container)).toBe('Still writing this.')
  expect(container.textContent).toContain('Not saved')
  // Nothing is on, so there is nothing to turn off.
  expect(offButton(container)).toBeUndefined()
})

test('text that was not unsaved does not come back after turning off', async () => {
  serve({ alice: ['First.'] })
  const { container } = await settings()
  await type(container, 'Changed my mind')
  await type(container, 'First.')
  await turnOff(container)
  await said(container, 'Your instructions are off.')
  expect(written(container)).toBe('')
  expect(container.textContent).not.toContain('Not saved')
})

test('instructions this page cannot read can still be turned off', async () => {
  const server = serve({ alice: ['Another client wrote this.'] })
  server.state.unreadable = 'Another client wrote this.'
  const { container } = await settings()
  await turnOff(container)
  await said(container, 'Your instructions are off.')
  expect(server.state.harnesses.alice!.at(-1)!.text).toBe('')
})

test('a generation this page cannot read is not offered for restoring', async () => {
  const server = serve({ alice: ['Another client wrote this.', 'Second.'] })
  server.state.unreadable = 'Another client wrote this.'
  const { container } = await settings()
  const offered = () =>
    [...container.querySelectorAll('button[aria-label]')].map((button) =>
      button.getAttribute('aria-label'),
    )
  expect(offered()).toEqual(['Restore Generation 1'])
  expect(container.textContent).toContain(
    'Instructions in Generation 2 could not be read.',
  )
})

test('turning off replaces only what was active when it was confirmed', async () => {
  const server = serve({ alice: ['First.'] })
  const { container, client } = await settings()
  await click(offButton(container)!)
  await waitFor(openDialog)
  server.state.harnesses.alice!.push(theirs('Theirs.', 3))
  await reread(client)
  await waitFor(() => !openDialog())
  await said(container, 'became active while you were')
  expect(server.writes).toEqual([])
  await turnOff(container)
  await said(container, 'Saved as Generation 4.')
  expect(server.writes[0]!.body!.expected_incumbent_ordinal).toBe(3)
})

test('a lost reply to turning off is found by reading again', async () => {
  const server = serve({ alice: ['First.'] })
  const { container } = await settings()
  server.state.onWrite = (apply) => {
    apply()
    return problem(503, 'theorem_unreachable')
  }
  await turnOff(container)
  await said(container, 'Your instructions are off. Saved as Generation 3.')
})

test('turning off is not reported while a newer generation has instructions', async () => {
  const server = serve({ alice: ['First.'] })
  const { container } = await settings()
  server.state.onWrite = () => {
    server.state.harnesses.alice!.push(theirs('Theirs.', 3))
    return problem(503, 'theorem_unreachable')
  }
  await turnOff(container)
  await said(container, 'did not confirm the change')
  expect(container.textContent).not.toContain('Your instructions are off')
  expect(offButton(container)).toBeDefined()
})

test('a save overtaken before it is read back says so', async () => {
  const server = serve({ alice: ['First.'] })
  const { container } = await settings()
  await type(container, 'Mine.')
  server.state.onWrite = (apply) => {
    const answer = apply()
    server.state.harnesses.alice!.push(theirs('Theirs.', 4))
    return answer
  }
  await confirm(container, 'Save', 'Save as Generation 3')
  await said(container, 'Generation 4 has since become active.')
})

test('typing on does not forget that the text is older than what is active', async () => {
  const server = serve({ alice: ['First.'] })
  const { container, client } = await settings()
  await type(container, 'Mine.')
  server.state.harnesses.alice!.push(theirs('Theirs.', 3))
  await reread(client)
  await said(container, 'became active after you began')
  await type(container, 'Mine, and more.')
  expect(container.textContent).toContain('became active after you began')
  expect(buttonNamed(container, 'Save over Generation 3')).toBeDefined()
})

test('text with a null byte cannot be saved', async () => {
  serve({ alice: ['First.'] })
  const { container } = await settings()
  await type(container, 'a\0b')
  await said(container, 'must be plain text')
  expect(buttonNamed(container, 'Save')!.disabled).toBe(true)
})

test('what one account was told is not shown to the next', async () => {
  const server = serve({ alice: ['First.'], bob: ['Bob private.'] })
  const { container } = await settings()
  await type(container, 'Second.')
  await confirm(container, 'Save', 'Save as Generation 3')
  await said(container, 'Saved as Generation 3.')
  server.state.signedIn = 'bob'
  await focusWindow()
  await waitFor(() => written(container) === 'Bob private.')
  expect(container.textContent).not.toContain('Saved as Generation 3.')
})

test('a read refused for the sign-in hides what was read', async () => {
  const server = serve({ alice: ['First.'] })
  const { container, client } = await settings()
  server.state.onRead = () => problem(401, 'theorem_signed_out')
  await reread(client)
  await said(container, 'Sign in to continue')
  expect(box(container)).toBeNull()
  expect(everythingShown(container)).not.toContain('First.')
})

test('an unavailable answer is not asked for again on return to the tab', async () => {
  const server = serve({ alice: ['First.'] })
  let reads = 0
  let missing = true
  server.state.onRead = () => {
    reads += 1
    return missing ? new Response(null, { status: 404 }) : undefined
  }
  const { container } = await settings()
  await said(container, 'not available')
  const returnToTab = () =>
    act(async () => {
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
      await new Promise((resolve) => setTimeout(resolve, 60))
    })
  const asked = reads
  await returnToTab()
  expect(reads).toBe(asked)
  // The control: the same return reads a harness again.
  missing = false
  await click(buttonNamed(container, 'Check again')!)
  await said(container, 'Generation 2 is active.')
  const read = reads
  await returnToTab()
  expect(reads).toBeGreaterThan(read)
})

test('leaving asks while unsaved text is waiting to be shown again', async () => {
  const server = serve({ alice: ['First.'] })
  const { container } = await settings()
  await type(container, 'Half a thought')
  const pending = held()
  server.state.onRead = () => {
    server.state.onRead = undefined
    return pending.reply
  }
  server.state.renewal = '-renewed'
  await focusWindow()
  await said(container, 'Checking your harness')
  expect(box(container)).toBeNull()
  expect(closing()).toBe(true)
  await act(async () =>
    pending.answer(
      Response.json({
        harnesses: [
          {
            harness_id: 'hrn_alice',
            current_generation_ordinal: 2,
            current_adopted_composition_digest: digest('First.'),
          },
        ],
      }),
    ),
  )
  await waitFor(() => written(container) === 'Half a thought')
})

test('a full history offers only what is still possible', async () => {
  const server = serve({ alice: ['First.', ''] })
  const { container } = await settings()
  const full = () => problem(409, 'harness_generation_history_full')
  await type(container, 'One more.')
  server.state.onWrite = full
  await confirm(container, 'Save', 'Save as Generation 4')
  await said(container, 'no room for new instructions')
  // They are off already.
  expect(container.textContent).not.toContain('turn your instructions off')
  server.state.onWrite = full
  await click(
    container.querySelector<HTMLButtonElement>(
      '[aria-label="Restore Generation 2"]',
    )!,
  )
  await waitFor(openDialog)
  await click(buttonNamed(openDialog() as HTMLElement, 'Restore Generation 2')!)
  await said(container, 'no room to restore an earlier generation')
  expect(container.textContent).not.toContain('may still be able to restore')
})

test('the page says where instructions reach and what keeps them', async () => {
  serve({ alice: ['First.'] })
  const { container } = await settings()
  const reach = 'also apply when Theorem works without you'
  const secrets = 'no passwords or other secrets'
  const underWay = 'Work already under way keeps the instructions it has.'
  expect(container.textContent).toContain(reach)
  expect(container.textContent).toContain('can end up in web searches')
  expect(container.textContent).toContain(secrets)
  /** Opens a confirmation, takes its words and closes it. */
  const asked = async (button: HTMLElement) => {
    await click(button)
    await waitFor(openDialog)
    const words = openDialog()!.textContent
    await click(buttonNamed(openDialog() as HTMLElement, 'Cancel')!)
    await waitFor(() => !openDialog())
    return words
  }
  await type(container, 'Mine.')
  const saving = await asked(buttonNamed(container, 'Save')!)
  expect(saving).toContain(reach)
  expect(saving).toContain(secrets)
  expect(saving).not.toContain(underWay)
  expect(await asked(offButton(container)!)).toContain(underWay)
  await type(container, ' ')
  expect(await asked(buttonNamed(container, 'Save')!)).toContain(underWay)
  // Restoring a generation that has none is turning them off.
  expect(
    await asked(
      container.querySelector<HTMLButtonElement>(
        '[aria-label="Restore Generation 1"]',
      )!,
    ),
  ).toContain(underWay)
})

test('a change drops what an earlier closed confirmation said', async () => {
  const server = serve({ alice: ['First.', 'Second.'] })
  const { container, client } = await settings()
  const offered = (ordinal: number) =>
    container.querySelector<HTMLButtonElement>(
      `[aria-label="Restore Generation ${ordinal}"]`,
    )!
  const yes = (label: string) =>
    click(buttonNamed(openDialog() as HTMLElement, label)!)

  // A save's confirmation is closed by a newer generation, then one is restored.
  await type(container, 'Mine.')
  await click(buttonNamed(container, 'Save')!)
  await waitFor(openDialog)
  server.state.harnesses.alice!.push(theirs('Theirs.', 4))
  await reread(client)
  await said(container, 'while you were deciding, so nothing was sent')
  await waitFor(() => !openDialog())
  await click(offered(2))
  await waitFor(openDialog)
  await yes('Restore Generation 2')
  await said(container, 'Restored as Generation 5.')
  expect(container.textContent).not.toContain('while you were deciding')

  // A restore's confirmation is closed that way, then a save, then turning off.
  await click(offered(3))
  await waitFor(openDialog)
  server.state.harnesses.alice!.push(theirs('Theirs again.', 6))
  await reread(client)
  await said(container, 'nothing was restored')
  await waitFor(() => !openDialog())
  await confirm(container, 'Save over Generation 6', 'Save as Generation 7')
  await said(container, 'Saved as Generation 7.')
  expect(container.textContent).not.toContain('while you were deciding')
  await turnOff(container)
  await said(container, 'Your instructions are off. Saved as Generation 8.')
  expect(container.textContent).not.toContain('while you were deciding')
})

test('turning off does not make unsaved text look overtaken', async () => {
  const server = serve({ alice: ['First.'] })
  const { container, client } = await settings()
  await type(container, 'Still writing this.')
  await turnOff(container)
  await said(container, 'Your instructions are off.')
  expect(container.textContent).not.toContain('became active after you began')
  expect(buttonNamed(container, 'Save')).toBeDefined()
  // The control: a change made elsewhere afterwards is still said.
  server.state.harnesses.alice!.push(theirs('Theirs.', 4))
  await reread(client)
  await said(container, 'Generation 4 became active after you began')
})

test('a sign-in that names nobody cannot use the page, and returning rebuilds nothing', async () => {
  const server = serve({ alice: ['Alice private.'] })
  server.state.unnamed = true
  let reads = 0
  server.state.onRead = () => {
    reads++
    return undefined
  }
  const { container } = await settings()
  await said(container, 'needs a sign-in that identifies you as a person')
  const shown = buttonNamed(container, 'Check again')!
  await focusWindow()
  await pause()
  // The same button: nothing was thrown away and built again.
  expect(buttonNamed(container, 'Check again')).toBe(shown)
  expect(reads).toBe(0)
  expect(box(container)).toBeNull()
  // The control: once the sign-in names a person, asking again shows the page.
  server.state.unnamed = false
  await click(shown)
  await waitFor(() => written(container) === 'Alice private.')
})

test('unsaved text waits out a sign-in that names nobody', async () => {
  const server = serve({ alice: ['First.'] })
  const { container } = await settings()
  await type(container, 'Held for later')
  server.state.unnamed = true
  await focusWindow()
  await said(container, 'needs a sign-in that identifies you as a person')
  expect(everythingShown(container)).not.toContain('Held for later')
  server.state.unnamed = false
  await focusWindow()
  await waitFor(() => written(container) === 'Held for later')
})

for (const offFirst of [false, true])
  test(`text refused for space is not offered for saving again${offFirst ? ' after turning off' : ''}`, async () => {
    const server = serve({ alice: ['First.'] })
    const { container } = await settings()
    await type(container, 'Too much to keep')
    server.state.onWrite = () => problem(409, 'harness_generation_history_full')
    await confirm(container, 'Save', 'Save as Generation 3')
    await said(container, 'no room for new instructions')
    if (offFirst) {
      await turnOff(container)
      await said(container, 'Your instructions are off.')
    }
    server.state.renewal = '-renewed'
    await focusWindow()
    await said(container, 'Copy your text if you want to keep it.')
    expect(written(container)).toBe('Too much to keep')
    expect(container.textContent).not.toContain('Press Save again')
    // Turning off is offered only while there is something to turn off.
    expect(container.textContent.includes('turn your instructions off')).toBe(
      !offFirst,
    )
  })
