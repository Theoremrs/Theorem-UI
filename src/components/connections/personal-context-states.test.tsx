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
      return Response.json({ csrfToken: 'test-csrf' })
    if (call.path === ROOT) return Response.json(profile)
    if (call.path === `${ROOT}/github`)
      return Response.json({ status: 'local_only' })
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

const quiet = {
  status: { data: { status: 'local_only' }, error: null, isLoading: false },
  action: { error: null },
  pulled: undefined,
}

const summary = (
  over: Partial<Omit<Parameters<typeof summarize>[0], 'remote'>> & {
    remote?: object
  } = {},
) =>
  summarize({
    saved: true,
    dirty: false,
    selectedCount: 1,
    conflictCount: 0,
    ...over,
    remote: { ...quiet, ...over.remote } as any,
  })

test('the status line names the most pressing state the owner reported', () => {
  expect(summary().title).toBe('Ready, local only')
  expect(summary({ saved: false, selectedCount: 0 }).title).toBe(
    'Nothing is selected',
  )
  expect(summary({ dirty: true }).title).toBe('Selection not saved')
  expect(
    summary({
      remote: {
        status: { data: { status: 'pending_remote_sync' }, isLoading: false },
      },
    }).title,
  ).toBe('Waiting to finish publishing')
  expect(
    summary({
      remote: {
        status: { data: { status: 'needs_review' }, isLoading: false },
      },
    }).title,
  ).toBe('Sync is paused: your selection changed')
  const held = summary({ conflictCount: 2, dirty: true })
  expect(held.title).toBe('2 edits are held for review')
  expect(held.tone).toBe('pending')
  // A status that could not be read is never reported as ready.
  expect(
    summary({
      remote: { status: { error: new Error('down'), isLoading: false } },
    }).title,
  ).toBe('Sync status is unavailable')
})

test('a server without the routes is unavailable, not an empty selection', async () => {
  serve((call) =>
    call.path === ROOT ? new Response(null, { status: 404 }) : undefined,
  )
  const container = await mount()
  await says(container, 'does not offer personal context repositories yet')
  expect(container.textContent).not.toContain('No notes selected.')
  expect(container.querySelector('button')).toBeNull()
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
  expect(container.textContent).toContain('theorem vault personal prepare')
  expect(buttonNamed(container, 'Use incoming text')).toBeUndefined()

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
  await says(container, 'No edits are being held for review.')
  expect(closes(sent)).toHaveLength(1)
  expect(writes(sent)).toHaveLength(0)
  copy.mockRestore()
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

test('a refused GitHub step does not guess that access was lost', async () => {
  serve((call) =>
    call.path !== `${ROOT}/github`
      ? undefined
      : call.body.operation.type === 'sync'
        ? problem(403, 'forbidden')
        : Response.json({ status: 'ready', destination, retention: '' }),
  )
  const container = await mount()
  await click(await button(container, 'Sync now'))
  await says(container, 'Theorem refused this step.')
  await says(container, 'Paused: the last GitHub step was refused')
  expect(container.textContent).not.toContain('could not be verified')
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

const destination = {
  fullName: 'owner/context',
  repositoryId: 1,
  branch: 'main',
  head: 'abc',
}

function syncServer(changes: unknown[] = []) {
  let connected = true
  return serve((call) => {
    if (call.path === '/api/files/v1/content')
      return Response.json(content('current text'))
    if (call.path !== `${ROOT}/github`) return undefined
    const type = call.body.operation.type
    if (type === 'disconnect') connected = false
    if (type === 'pull')
      return Response.json({ status: 'needs_review', head: 'def', changes })
    return Response.json(
      connected
        ? { status: 'ready', destination, retention: '' }
        : { status: 'local_only' },
    )
  })
}

const operations = (sent: Sent[]) =>
  sent
    .filter((call) => call.path === `${ROOT}/github`)
    .map((call) => call.body.operation.type as string)

test('disconnect asks first and says what is kept', async () => {
  const sent = syncServer()
  const container = await mount()
  await click(await button(container, 'Disconnect'))
  expect(container.textContent).toContain('cannot reconnect')
  expect(operations(sent)).not.toContain('disconnect')
  await click(await button(container, 'Stop syncing'))
  await says(container, 'Your notes and local folder are unchanged')
  expect(operations(sent)).toContain('disconnect')
})

test('reviewing GitHub changes applies none of them', async () => {
  const sent = syncServer([
    {
      kind: 'edited',
      path: `context/${NOTE}`,
      localPath: NOTE,
      beforeDigest: 'older',
      markdown: 'remote text',
    },
    { kind: 'deleted', path: 'context/notes/old.md' },
  ])
  const container = await mount()
  await click(await button(container, 'Review GitHub changes'))
  await says(container, '2 changes on GitHub. Nothing has been applied.')
  await says(container, 'Both sides changed since the last publication.')
  expect(container.textContent).toContain(
    'A missing file never deletes a note.',
  )
  expect(buttonNamed(container, 'Copy GitHub text')).toBeDefined()
  expect(buttonNamed(container, 'Use GitHub text')).toBeUndefined()
  expect(writes(sent)).toHaveLength(0)
})
