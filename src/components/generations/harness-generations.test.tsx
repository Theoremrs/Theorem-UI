// SOURCING: bun:test over the section rendered into happy-dom
// (test/blocks/render), against an in-memory stand-in for the generation routes
// that replays idempotency keys and refuses stale changes as the server does.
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
import { HarnessGenerationsSection } from './harness-generations'

const ROOT = '/api/generations/v1'
type Person = 'alice' | 'bob'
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
}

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
    /** A server that does not check who the request expected to be. */
    ignoresExpected: false,
  }
  const writes: Write[] = []
  const replays = new Map<string, { intent: string; ordinal: number }>()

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
      return Response.json({
        csrfToken: `csrf-${person}`,
        tenantId: 'tenant',
        principalId: person,
      })
    }
    const expected = state.ignoresExpected
      ? null
      : request.headers.get('x-theorem-expected-principal')
    // As the server does, ahead of everything else it checks.
    const refused = () =>
      expected && expected !== person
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
            lineage!.map((entry) => [
              digest(entry.text),
              composition(entry.text),
            ]),
          ),
        })
      return Response.json({
        identity: identity(person),
        active_composition: composition(lineage!.at(-1)!.text),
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
  const { container } = await render(
    <QueryClientProvider client={client}>
      <HarnessGenerationsSection />
    </QueryClientProvider>,
  )
  await waitFor(() => !container.textContent.includes('Checking your harness'))
  return { container, client }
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

test('another account clears everything and sees only its own', async () => {
  const server = serve({ alice: ['Alice private.'], bob: ['Bob private.'] })
  const { container } = await settings()
  await type(container, 'Alice private draft')

  server.state.signedIn = 'bob'
  await focusWindow()
  await said(container, 'The signed-in account changed.')
  await waitFor(() => written(container) === 'Bob private.')
  expect(container.textContent).not.toContain('Alice')
  expect(server.writes).toEqual([])

  server.state.signedIn = 'alice'
  await focusWindow()
  await waitFor(() => written(container) === 'Alice private.')
  expect(container.textContent).not.toContain('Bob')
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
    await said(container, 'The signed-in account changed.')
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
  await said(container, 'The signed-in account changed.')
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
  await said(container, 'The signed-in account changed.')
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
