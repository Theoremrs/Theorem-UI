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
import { summarize } from './personal-context-status'

const ROOT = '/api/files/v1/personal-context/profiles/personal'
const CONFLICTS = '/api/files/v1/archive/conflicts'
const NOTE = 'notes/plan.md'

type Sent = {
  method: string
  path: string
  body: any
  ifMatch: string | null
  key: string | null
}
type Reply = Response | undefined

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

const problem = (status: number, code: string) =>
  Response.json({ code, status, title: code, detail: code }, { status })

const profile = {
  revision: 2,
  documentIds: ['doc-plan'],
  goalIds: [],
  spaceIds: [],
}

const content = (text: string) => ({
  entry: {
    path: NOTE,
    readOnly: false,
    document: { documentId: 'doc-plan', documentKind: 'authored' },
  },
  encoding: 'utf8',
  data: text,
  contentHash: `hash:${text}`,
})

/** Answers from `route`; what a test does not name is read as quiet. */
function serve(route: (sent: Sent) => Reply = () => undefined) {
  const sent: Sent[] = []
  const fetch = spyOn(window, 'fetch').mockImplementation((async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    const request = new Request(input, init)
    const url = new URL(request.url)
    const call: Sent = {
      method: request.method,
      path: url.pathname,
      body:
        request.method === 'GET'
          ? undefined
          : await request.json().catch(() => undefined),
      ifMatch: request.headers.get('if-match'),
      key: request.headers.get('idempotency-key'),
    }
    sent.push(call)
    const named = route(call)
    if (named) return named
    if (call.path.endsWith('/bootstrap'))
      return Response.json({
        csrfToken: 'test-csrf',
        tenantId: 't',
        principalId: 'alice',
      })
    if (call.path === ROOT) return Response.json(profile)
    if (call.path === CONFLICTS) return Response.json({ conflicts: [] })
    if (call.path === '/api/files/v1/entries')
      return Response.json({
        entries: [
          {
            path: NOTE,
            document: { documentId: 'doc-plan', documentKind: 'authored' },
          },
        ],
      })
    return problem(404, 'not_found')
  }) as typeof window.fetch)
  restore = () => fetch.mockRestore()
  return sent
}

async function mount() {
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

const says = (container: HTMLElement, text: string) =>
  waitFor(() => container.textContent.includes(text))

const button = (container: HTMLElement, name: string | RegExp) =>
  waitFor(() => buttonNamed(container, name))

const open = (container: HTMLElement, panel: string) =>
  act(async () => {
    const details = container.querySelector<HTMLDetailsElement>(
      `#personal-context-${panel}`,
    )!
    details.open = true
    details.dispatchEvent(new Event('toggle'))
  })

/** What a browser does when a person comes back to this tab. */
const returnToWindow = () =>
  act(async () => {
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 30))
  })

const summary = (over: Partial<Parameters<typeof summarize>[0]> = {}) =>
  summarize({
    saved: true,
    dirty: false,
    selectedCount: 1,
    conflictCount: 0,
    ...over,
  })

test('the status line names the most pressing state the owner reported', () => {
  expect(summary().title).toBe('Selection saved')
  expect(summary({ saved: false, selectedCount: 0 }).title).toBe(
    'Nothing is selected',
  )
  expect(summary({ dirty: true }).title).toBe('Selection not saved')
  const held = summary({ conflictCount: 2, dirty: true })
  expect(held.title).toBe('2 edits are held for review')
  expect(held.tone).toBe('pending')
  expect(summary({ conflictsUnknown: true }).title).toBe(
    'Held edits could not be checked',
  )
})

const unavailable: Array<[string, () => Response, string]> = [
  [
    'has no such route',
    () => new Response(null, { status: 404 }),
    'not available from this Theorem server yet',
  ],
  [
    'answers unknown paths with a page',
    () =>
      new Response('<!doctype html><title>Theorem</title>', {
        headers: { 'content-type': 'text/html' },
      }),
    'not available from this Theorem server yet',
  ],
  [
    'will not serve this sign-in',
    () => problem(403, 'forbidden'),
    'a sign-in that identifies you as a person',
  ],
]

for (const [name, answer, said] of unavailable)
  test(`a server that ${name} is said to be unavailable, once`, async () => {
    const sent = serve((call) => (call.path === ROOT ? answer() : undefined))
    const container = await mount()
    await says(container, said)
    expect(container.textContent).not.toContain('No notes selected.')
    expect(container.querySelector('button')).toBeNull()
    expect(container.querySelector('[role="alert"]')).toBeNull()
    const asked = () =>
      sent
        .map((call) => call.path)
        .filter((path) => !path.endsWith('/bootstrap'))
    expect(asked()).toEqual([ROOT])
    // Returning to the window checks who is signed in, and asks nothing else.
    await returnToWindow()
    expect(asked()).toEqual([ROOT])
  })

test('a profile that was never saved reads as an empty selection', async () => {
  serve((call) => (call.path === ROOT ? problem(404, 'not_found') : undefined))
  const container = await mount()
  await says(container, 'No notes selected.')
  expect(container.textContent).toContain('Nothing is selected')
})

test('a recoverable load error offers a retry that recovers', async () => {
  let down = true
  serve((call) =>
    call.path === ROOT && down ? problem(503, 'unavailable') : undefined,
  )
  const container = await mount()
  const retry = await button(container, 'Retry')
  down = false
  await click(retry)
  await says(container, '1 note selected')
})

const held = {
  id: 'files-conflict:1',
  path: NOTE,
  documentId: 'doc-plan',
  reason: 'canonical_changed',
  detail: 'the note changed after export',
  text: 'incoming text',
}

function conflictServer(
  close: () => Response = () => Response.json({}),
  conflict: object = held,
) {
  let conflicts = [conflict]
  return serve((call) => {
    if (call.path === CONFLICTS) return Response.json({ conflicts })
    if (call.path.startsWith(`${CONFLICTS}/`)) {
      const answer = close()
      if (answer.ok) conflicts = []
      return answer
    }
    if (call.path === '/api/files/v1/content')
      return Response.json(content('current text'))
    return undefined
  })
}

/** Anything sent to a note's content or document: Settings must send nothing. */
const writes = (sent: Sent[]) =>
  sent.filter(
    (call) =>
      call.method !== 'GET' &&
      (call.path === '/api/files/v1/content' ||
        call.path.startsWith('/api/documents/')),
  )

const closes = (sent: Sent[]) =>
  sent.filter((call) => call.path.startsWith(`${CONFLICTS}/`))

test('incoming text can be copied and is never written into the note', async () => {
  const sent = conflictServer()
  const copy = spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  const container = await mount()
  await says(container, '1 edit is held for review')
  await click(await button(container, 'Copy incoming text'))
  await says(container, 'Copied.')
  expect(copy).toHaveBeenCalledWith('incoming text')
  expect(buttonNamed(container, 'Use incoming text')).toBeUndefined()

  // Each command names one folder, key and file, and they belong together. The
  // review step comes first, then the guidance for this held edit.
  const named = () =>
    [...container.querySelectorAll('code')]
      .map((code) => code.textContent)
      .filter((text) => text.includes(' prepare '))
      .map((text) => {
        const [, folder, key, out] =
          /prepare \.\/personal-context-(\S+) --review-key edit-(\S+) --candidate-out proposal-(\S+)\.json/.exec(
            text,
          ) ?? []
        expect([key, out]).toEqual([folder, folder])
        return folder
      })
  const [review, guidance] = named()
  expect(named()).toHaveLength(2)
  expect(review).not.toBe(guidance)

  // Previewing a file moves the review step on, whatever the answer. The
  // guidance being followed for the held edit stays as it was.
  const input = container.querySelector<HTMLInputElement>('input[type=file]')!
  Object.defineProperty(input, 'files', {
    value: [new File(['{}'], 'proposal.json')],
    configurable: true,
  })
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await click(await button(container, 'Preview edit'))
  await says(container, 'does not match your current personal selection')
  await waitFor(() => named()[0] !== review)
  expect(named()[1]).toBe(guidance)

  await click(await button(container, 'Keep Theorem text'))
  // Focus is on the confirmation, and the conflict is still open.
  const confirm = await button(container, 'Keep and close')
  expect(document.activeElement).toBe(confirm)
  await act(async () => {
    confirm.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    )
  })
  expect(buttonNamed(container, 'Keep and close')).toBeUndefined()
  expect(document.activeElement?.textContent).toBe('Keep Theorem text')
  expect(closes(sent)).toHaveLength(0)

  await click(await button(container, 'Keep Theorem text'))
  await click(await button(container, 'Keep and close'))
  await says(container, 'No edits of yours are being held for review.')
  expect(closes(sent)).toHaveLength(1)
  expect(writes(sent)).toHaveLength(0)
  copy.mockRestore()
})

test('a held edit is given the commands for one attempt at a time', async () => {
  conflictServer()
  const container = await mount()
  await says(container, '1 edit is held for review')
  await button(container, 'Start over with new names')

  /** The held edit's two commands, which have to name one folder. */
  const steps = () => {
    const [project, prepare] = [...container.querySelectorAll('code')]
      .map((code) => code.textContent)
      .filter((text) => / (project|prepare) /.test(text))
      .slice(-2)
    const folder =
      /^theorem vault personal project personal --revision 2 \.\/personal-context-(\S+)$/.exec(
        project ?? '',
      )?.[1]
    expect(folder).toBeDefined()
    expect(prepare).toBe(
      `theorem vault personal prepare ./personal-context-${folder} --review-key edit-${folder} --candidate-out proposal-${folder}.json`,
    )
    return folder!
  }
  const previewFile = async (reviewKey: string) => {
    const input = container.querySelector<HTMLInputElement>('input[type=file]')!
    const file = new File(
      [JSON.stringify({ profileId: 'other', candidate: { reviewKey } })],
      'proposal.json',
    )
    Object.defineProperty(input, 'files', {
      value: [file],
      configurable: true,
    })
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await click(await button(container, 'Preview edit'))
    await says(container, 'This proposal is for another selection')
  }

  const first = steps()
  // Another file leaves them alone, while they are being followed.
  await previewFile('edit-another')
  expect(steps()).toBe(first)

  // Once their own file is previewed, a second attempt needs other names.
  await previewFile(`edit-${first}`)
  await waitFor(() => steps() !== first)
  const second = steps()
  // Previewing the same file again is not a further attempt.
  await previewFile(`edit-${first}`)
  expect(steps()).toBe(second)

  const startOver = await button(container, 'Start over with new names')
  expect(startOver.getAttribute('aria-label')).toBe(
    `Start over with new names for ${NOTE}, held edit 1`,
  )
  const announced = () =>
    [...container.querySelectorAll('[role="status"]')]
      .map((status) => status.textContent)
      .filter((text) => text.startsWith('The commands above now use'))
  // Nothing is announced for a change the person did not ask for.
  expect(announced()).toEqual([])
  await click(startOver)
  expect([first, second]).not.toContain(steps())
  expect(announced()).toEqual([
    `The commands above now use review key edit-${steps()}.`,
  ])
})

test('two held edits of one note have buttons told apart by name', async () => {
  serve((call) =>
    call.path === CONFLICTS
      ? Response.json({
          conflicts: [held, { ...held, id: 'second', text: 'Another text.' }],
        })
      : call.path === '/api/files/v1/content'
        ? Response.json(content('The current text.'))
        : undefined,
  )
  const container = await mount()
  await says(container, '2 edits are held for review')
  for (const heading of container.querySelectorAll<HTMLElement>('li summary'))
    await click(heading)
  const names = await waitFor(() => {
    const found = [...container.querySelectorAll('button[aria-label^="Start"]')]
    return (
      found.length === 2 &&
      found.map((control) => control.getAttribute('aria-label'))
    )
  })
  expect(new Set(names).size).toBe(2)
})

test('a conflict that could not be closed stays listed', async () => {
  const sent = conflictServer(() => problem(503, 'unavailable'))
  const container = await mount()
  await click(await button(container, 'Keep Theorem text'))
  await click(await button(container, 'Keep and close'))
  await waitFor(() => closes(sent).length === 1)
  await waitFor(() => container.querySelector('[role="alert"]'))
  expect(container.textContent).toContain('1 edit is held for review')
  expect(container.textContent).not.toContain('The conflict is closed.')
})

test('saving keeps the date window and can drop a note that is gone', async () => {
  const window = { updatedFromMs: 1, updatedBeforeMs: 2 }
  const note = (id: string, path: string, readOnly = false) => ({
    path,
    readOnly,
    document: { documentId: id, documentKind: 'authored' },
  })
  const sent = serve((call) => {
    if (call.path === ROOT)
      return Response.json({
        ...profile,
        documentIds: ['doc-plan', 'doc-gone'],
        window,
      })
    if (call.path === '/api/files/v1/entries')
      return Response.json({
        entries: [
          note('doc-plan', NOTE),
          note('doc-locked', 'notes/locked.md', true),
        ],
      })
    return undefined
  })
  const container = await mount()
  await says(container, 'A date window also applies')
  await click(await button(container, 'Choose notes'))
  await says(container, 'A selected note that is no longer available')
  expect(container.textContent).not.toContain('notes/locked.md')
  const gone = [...container.querySelectorAll('label')].find((label) =>
    label.textContent.includes('doc-gone'),
  )!
  await click(gone.querySelector('input')!)
  await click(await button(container, 'Save selection'))
  const saved = await waitFor(() =>
    sent.find((call) => call.method === 'PUT' && call.path === ROOT),
  )
  expect(saved.body.documentIds).toEqual(['doc-plan'])
  expect(saved.body.window).toEqual(window)
})

test('saving again after a lost reply repeats the same key and body', async () => {
  let lost = true
  const sent = serve((call) => {
    if (call.path === '/api/files/v1/entries')
      return Response.json({
        entries: [NOTE, 'notes/more.md'].map((path, index) => ({
          path,
          document: {
            documentId: ['doc-plan', 'doc-more'][index],
            documentKind: 'authored',
          },
        })),
      })
    if (call.method !== 'PUT' || call.path !== ROOT) return undefined
    if (!lost) return Response.json({ ...profile, revision: 3 })
    return problem(503, 'unavailable')
  })
  const container = await mount()
  await click(await button(container, 'Choose notes'))
  const box = (name: string) =>
    waitFor(() =>
      [...container.querySelectorAll('label')]
        .find((label) => label.textContent.includes(name))
        ?.querySelector('input'),
    )
  const saves = () =>
    sent.filter((call) => call.method === 'PUT' && call.path === ROOT)
  await click(await box('notes/more.md'))
  await click(await button(container, 'Save selection'))
  await waitFor(() => saves().length === 1)
  await click(await button(container, 'Save selection'))
  await waitFor(() => saves().length === 2)
  expect(saves()[1]!.key).toBe(saves()[0]!.key)
  expect(saves()[1]!.body).toEqual(saves()[0]!.body)

  // A different choice is a different write.
  await click(await box('notes/plan.md'))
  lost = false
  await click(await button(container, 'Save selection'))
  await waitFor(() => saves().length === 3)
  expect(saves()[2]!.key).not.toBe(saves()[0]!.key)
})

test('history shows both exact revisions once a panel and a note are opened', async () => {
  const base = '/api/documents/v2/documents/doc-plan/revisions'
  const sent = serve((call) => {
    if (call.path === base)
      return Response.json({
        revisions: [2, 1].map((revision) => ({
          revision,
          at: null,
          author: { kind: 'agent', id: 'helper' },
          summary: `change ${revision}`,
        })),
      })
    if (call.path.startsWith(`${base}/`))
      return Response.json({
        revision: Number(call.path.slice(-1)),
        markdown: `text ${call.path.slice(-1)}`,
      })
    return undefined
  })
  const container = await mount()
  await says(container, '1 note selected')
  expect(sent.some((call) => call.path === base)).toBe(false)
  await open(container, 'history')
  await click(await button(container, NOTE))
  await click(
    await waitFor(() =>
      container.querySelector('[aria-label="Show changes in revision 2"]'),
    ),
  )
  const exact = (label: string) =>
    container.querySelector(`[aria-label="${label}, exact text"]`)?.textContent
  await waitFor(() => exact('Revision 2'))
  expect(exact('Revision 1')).toBe('text 1')
  expect(exact('Revision 2')).toBe('text 2')
  expect(container.textContent).toContain('An agent')
})

test('held edits attached to no person are counted, never listed', async () => {
  let heldWithoutPerson = 2
  serve((call) => {
    if (call.path === CONFLICTS)
      return Response.json({ conflicts: [held], heldWithoutPerson })
    if (call.path === '/api/files/v1/content')
      return Response.json(content('current text'))
    return undefined
  })
  const container = await mount()
  await says(container, '2 held edits are not attached to any person')
  expect(container.textContent).toContain(
    'so Settings cannot show or recover them.',
  )
  expect(container.textContent).not.toContain('administrator')
  // The person's own edit is still the only one listed and counted as theirs.
  expect(container.textContent).toContain('1 edit is held for review')
  expect(container.querySelectorAll('li details')).toHaveLength(1)

  heldWithoutPerson = 1
  await act(async () => {
    await clients.at(-1)!.refetchQueries()
  })
  await says(container, 'One held edit is not attached to any person')
})

test('a closed review panel says how many held edits it cannot show', async () => {
  serve((call) =>
    call.path === CONFLICTS
      ? Response.json({ conflicts: [], heldWithoutPerson: 1 })
      : undefined,
  )
  const container = await mount()
  await says(container, '1 not shown here')
  expect(container.textContent).toContain(
    'No edits of yours are being held for review.',
  )
})

test('a server that reports no count says nothing about unattached edits', async () => {
  serve(() => undefined)
  const container = await mount()
  await says(container, 'No edits of yours are being held for review.')
  expect(container.textContent).not.toContain('not shown here')
  expect(container.textContent).not.toContain('attached to any person')
})

test('a first save says there is no earlier selection', async () => {
  const sent = serve((call) => {
    if (call.path !== ROOT) return undefined
    return call.method === 'PUT'
      ? Response.json({ revision: 1, documentIds: ['doc-plan'] })
      : problem(404, 'not_found')
  })
  const container = await mount()
  await click(await button(container, 'Choose notes'))
  const box = await waitFor(() => container.querySelector('label input'))
  await click(box)
  await click(await button(container, 'Save selection'))
  await says(container, 'Selection saved')
  const saved = sent.find((call) => call.method === 'PUT')!
  expect(saved.body.expectedRevision).toBeNull()
  expect(saved.body.documentIds).toEqual(['doc-plan'])
})

test('a conflict list that fails to load is not counted as none', async () => {
  let down = true
  serve((call) =>
    call.path === CONFLICTS && down
      ? problem(500, 'store detail that stays private')
      : undefined,
  )
  const container = await mount()
  await says(container, 'Held edits could not be checked')
  expect(container.textContent).toContain('Could not check')
  expect(container.textContent).not.toContain('Selection saved')
  expect(container.textContent).not.toContain(
    'No edits of yours are being held',
  )
  expect(container.textContent).not.toContain('store detail')
  down = false
  await click(await button(container, 'Retry conflicts'))
  await says(container, 'No edits of yours are being held for review.')
  expect(container.textContent).toContain('Selection saved')
})

test('a failed re-read keeps unsaved ticks and the conflicts already listed', async () => {
  let down = false
  serve((call) => {
    if (down && (call.path === ROOT || call.path === CONFLICTS))
      return problem(503, 'unavailable')
    if (call.path === CONFLICTS) return Response.json({ conflicts: [held] })
    if (call.path === '/api/files/v1/content')
      return Response.json(content('current text'))
    return undefined
  })
  const container = await mount()
  await click(await button(container, 'Choose notes'))
  const box = () =>
    waitFor(() => container.querySelector<HTMLInputElement>('label input'))
  await click(await box())
  expect((await box()).checked).toBe(false)
  down = true
  await act(async () => {
    await clients.at(-1)!.refetchQueries()
  })
  await says(container, 'Theorem could not complete this just now.')
  expect((await box()).checked).toBe(false)
  expect(buttonNamed(container, 'Save selection')!.disabled).toBe(false)
  expect(container.querySelectorAll('li details')).toHaveLength(1)
})

test('a sign-in check that fails at first can be retried', async () => {
  let down = true
  serve((call) =>
    call.path.endsWith('/bootstrap') && down
      ? problem(503, 'unavailable')
      : undefined,
  )
  const container = await mount()
  const retry = await button(container, 'Retry')
  down = false
  await click(retry)
  await says(container, '1 note selected')
})
