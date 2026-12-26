import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { act } from 'react'
import {
  buttonNamed,
  cleanup,
  click,
  waitFor,
} from '../../../test/blocks/render'
import {
  MemoryIndex,
  byLabel,
  enter,
  mountWithRouter,
  problem,
  stubTheorem,
} from '../crm/memory-test-kit'
import type { StubbedRequest } from '../crm/memory-test-kit'
import { bootstrap } from '@/lib/theorem/client'
import type { SourceConnectionView } from '@/lib/theorem/memory'
import { useGenerativeModelsMode } from '@/lib/theorem/memory-session'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
const realFetch = window.fetch

beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))
afterEach(async () => {
  await cleanup()
  window.fetch = realFetch
  useGenerativeModelsMode.setState({ disabled: false, pending: [], disabledFor: {} })
})

const HOSTED = 'This Theorem runs on a hosted server, so it cannot read files on your computer.'

const adapters = (local: boolean) => ({
  localProcessorAvailable: local,
  adapters: [
    {
      id: 'claude-code',
      label: 'Claude Code sessions',
      kind: 'coding',
      transport: 'live',
      available: local,
      ...(local ? {} : { unavailableReason: 'Not reachable from a hosted server' }),
    },
    {
      id: 'chatgpt-export',
      label: 'ChatGPT export',
      kind: 'general',
      transport: 'file_only',
      available: true,
    },
  ],
})

const previewReply = {
  previewId: 'pv:1',
  expiresAt: '2999-01-01T00:00:00Z',
  adapter: 'chatgpt-export',
  preset: 'full_history',
  capabilities: { liveSync: false, fileImportOnly: true, incrementalCursor: false },
  approxCounts: { conversations: 4 },
  dateCoverage: {},
  overlaps: [],
  mixedContentWarnings: [],
  sensitiveWarnings: [],
  storageLocation: 'Your hosted workspace',
  processingLocation: 'hosted',
  remoteProcessingDisclosed: true,
  samples: [],
  destinations: [],
}

const source = (over: Partial<SourceConnectionView> = {}): SourceConnectionView => ({
  id: 'src:1',
  adapter: 'chatgpt-export',
  preset: 'full_history',
  accountRef: 'avery@example.test',
  status: 'active',
  keepUpToDate: false,
  grantRevision: 1,
  policyEpoch: 1,
  coveredIntervals: [],
  gaps: [],
  processingLocation: 'hosted',
  counts: {
    read: 4, filed: 4, searchable: 4, hypothesesPending: 0, applied: 0,
    held: 0, duplicate: 0, excluded: 0, quarantined: 0, failed: 0,
  },
  actionableErrors: [],
  ...over,
})

/** The project an upload belongs to. */
const PROJECTS = { items: [{ projectId: 'proj:1', title: 'Chats' }] }

const pathIs = (seen: StubbedRequest[], end: string) =>
  seen.filter((r) => r.url.pathname.endsWith(end))

/** The Sources view in the Index, at the card `request` asks for. */
const mount = (request = '') =>
  mountWithRouter(() => (
    <MemoryIndex view={`default:sources${request && `:${request}`}`} />
  ))
/** Adding, with the choice the first card starts on already made. */
const mountAdding = () => mount('coding_history')

/** Goes on to the next card. */
const next = async (root: ParentNode) => {
  await waitFor(() => buttonNamed(root, 'Next') && !buttonNamed(root, 'Next')!.disabled)
  await click(buttonNamed(root, 'Next')!)
}
/** From the first card to the one where the source is previewed. */
const toRead = async (root: ParentNode) => {
  await next(root)
  await next(root)
}

/** Picks an item of a menu already open, or of the dialog it opened. */
const menuItem = async (name: string) =>
  click(
    await waitFor(() =>
      [...document.querySelectorAll('[role^="menuitem"]')].find(
        (node) => node.textContent === name,
      ),
    ),
  )
/** Opens the menu of the listed source and picks from it. */
async function fromMenu(root: ParentNode, name: string) {
  await click(
    await waitFor(() => root.querySelector('[aria-label^="Actions for ChatGPT export"]')),
  )
  await menuItem(name)
}
const dialogButton = async (name: string) =>
  click(
    await waitFor(() => {
      const dialog = document.querySelector('[role="dialog"]')
      return dialog && buttonNamed(dialog, name)
    }),
  )

/** Turns the generative models switch in the view's options. */
async function toggleModels(root: ParentNode) {
  await click(await waitFor(() => buttonNamed(root, 'Options')))
  const item = await waitFor(() =>
    [...document.querySelectorAll('[role="menuitemcheckbox"]')].find((n) =>
      n.textContent.includes('Generative models off'),
    ),
  )
  await click(item)
}

const radio = (root: ParentNode, name: string) =>
  root.querySelector<HTMLInputElement>(`input[type="radio"][aria-label="${name}"]`)

const choose = async (root: ParentNode, label: string, file: File) => {
  const input = byLabel(root, label)!
  await act(async () => {
    Object.defineProperty(input, 'files', { value: [file], configurable: true })
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

test('E-10: the choices are the adapters the server lists, and an unavailable one says why', async () => {
  const seen = stubTheorem(({ url }) =>
    url.pathname.endsWith('/sources/adapters') ? adapters(false)
    : url.pathname.endsWith('/sources') ? { sources: [] } : undefined,
  )
  const { container } = await mountAdding()
  await waitFor(() => radio(container, 'Claude Code sessions'))
  expect(radio(container, 'Claude Code sessions')!.disabled).toBe(true)
  expect(container.textContent).toContain('Not reachable from a hosted server')
  expect(container.textContent).not.toContain('cursor-desktop')
  // A hosted server says so plainly, offers the ways on and sends nothing.
  await next(container)
  await waitFor(() => container.textContent.includes(HOSTED))
  expect(buttonNamed(container, 'Next')!.disabled).toBe(true)
  expect(container.textContent).toContain('Pair a local device')
  const before = pathIs(seen, '/sources/adapters').length
  await click(buttonNamed(container, 'Wait for local processor')!)
  await waitFor(() => pathIs(seen, '/sources/adapters').length === before + 1)
  expect(pathIs(seen, '/preview')).toHaveLength(0)
})

test('E-10: a chat export is uploaded only after the storage permission, then previewed by its upload id', async () => {
  const seen = stubTheorem(({ url }) => {
    if (url.pathname === '/api/chat/v1/projects') return PROJECTS
    if (url.pathname.endsWith('/sources/adapters')) return adapters(false)
    if (url.pathname.endsWith('/sources')) return { sources: [] }
    if (url.pathname.endsWith('/uploads')) return { record: { uploadId: 'up:1' } }
    if (url.pathname.endsWith('/sources/preview')) return previewReply
    return undefined
  })
  const { container } = await mount()
  await waitFor(() => buttonNamed(container, /Bring my full history/))
  await click(
    [...container.querySelectorAll('[role="radio"]')].find((n) =>
      n.textContent.includes('Bring my full history'),
    )!,
  )
  await waitFor(() => radio(container, 'ChatGPT export'))
  await click(radio(container, 'ChatGPT export')!)
  await next(container)
  await waitFor(() => buttonNamed(container, 'Switch to explicit hosted opt-in'))
  await click(buttonNamed(container, 'Switch to explicit hosted opt-in')!)
  // No file can be picked before server storage is allowed.
  expect(byLabel(container, 'Chat export file')).toBeNull()
  expect(buttonNamed(container, 'Next')!.disabled).toBe(true)
  expect(container.textContent).toContain('Where bytes live')
  await click(container.querySelector('[aria-label="Allow server storage"]')!)
  await next(container)
  await waitFor(() => byLabel(container, 'Chat export file'))
  expect(buttonNamed(container, 'Preview source')!.disabled).toBe(true)
  await choose(container, 'Chat export file', new File(['{}'], 'conversations.json'))
  expect(pathIs(seen, '/uploads')).toHaveLength(0)
  await click(buttonNamed(container, 'Preview source')!)
  await waitFor(() => pathIs(seen, '/sources/preview').length === 1)
  expect(pathIs(seen, '/uploads')[0]!.url.pathname).toBe(
    '/api/chat/v1/projects/proj%3A1/uploads',
  )
  expect(pathIs(seen, '/sources/preview')[0]!.body).toMatchObject({
    adapter: 'chatgpt-export',
    preset: 'full_history',
    processingMode: 'hosted_opt_in',
    uploadIds: ['up:1'],
  })
})

test('E-10: on the person\'s own machine the folders, account and time window go in the preview', async () => {
  const seen = stubTheorem(({ url }) =>
    url.pathname.endsWith('/sources/adapters') ? adapters(true)
    : url.pathname.endsWith('/sources') ? { sources: [] }
    : url.pathname.endsWith('/preview') ? { ...previewReply, adapter: 'claude-code', processingLocation: 'local' }
    : undefined,
  )
  const { container } = await mountAdding()
  await waitFor(() => radio(container, 'Claude Code sessions'))
  await toRead(container)
  await enter(byLabel(container, 'Folders to read')!, '/work/a, /work/b')
  await enter(byLabel(container, 'Account')!, 'avery@example.test')
  await enter(byLabel(container, 'From date')!, '2026-01-01')
  await enter(byLabel(container, 'To date')!, '2026-02-01')
  await click(buttonNamed(container, 'Preview source')!)
  await waitFor(() => pathIs(seen, '/preview').length === 1)
  expect(pathIs(seen, '/preview')[0]!.body).toMatchObject({
    adapter: 'claude-code',
    roots: ['/work/a', '/work/b'],
    accountRef: 'avery@example.test',
    since: '2026-01-01',
    until: '2026-02-01',
  })
})

test('E-05: a failed adapter list shows the failure and offers nothing', async () => {
  stubTheorem(({ url }) =>
    url.pathname.endsWith('/sources/adapters')
      ? problem(500, 'Adapter list unavailable')
      : { sources: [] },
  )
  const { container } = await mountAdding()
  await waitFor(() => container.textContent.includes('Adapter list unavailable'))
  expect(container.querySelector('input[type="radio"]')?.getAttribute('name')).not.toBe('source-adapter')
})

const connected = (rows: SourceConnectionView[]) =>
  stubTheorem(({ url, method }) => {
    if (url.pathname.endsWith('/sources/adapters')) return adapters(false)
    if (url.pathname.endsWith('/sources') && method === 'GET') return { sources: rows }
    if (url.pathname.endsWith('/control'))
      return { connection: rows[0], erasureScheduled: true }
    if (url.pathname.endsWith('/sync'))
      return { runId: 'run:1', status: 'running', counts: rows[0]!.counts, receiptId: 'r' }
    if (url.pathname.includes('/runs/')) return problem(500, 'Run log unavailable')
    return undefined
  })

test('E-15: stopping use and removing data ask first, and stopped sources cannot sync', async () => {
  const seen = connected([source()])
  const { container } = await mount()
  await waitFor(() => buttonNamed(container, /ChatGPT export/))
  await click(buttonNamed(container, /ChatGPT export/)!)
  for (const [open, confirm, command] of [
    ['Stop using…', 'Yes, stop using it', 'stop_using'],
    ['Remove imported data…', 'Yes, remove it', 'remove_imported_data'],
  ] as const) {
    const before = pathIs(seen, '/control').length
    await fromMenu(container, open)
    expect(pathIs(seen, '/control')).toHaveLength(before)
    await dialogButton(confirm)
    await waitFor(() => pathIs(seen, '/control').length === before + 1)
    expect(pathIs(seen, '/control').at(-1)!.body!.command).toBe(command)
  }
})

test.each(['disconnected', 'stopped', 'erasing', 'paused'] as const)(
  'E-15: a %s source cannot sync',
  async (status) => {
    connected([source({ status })])
    const { container } = await mount()
    await click(
      await waitFor(() => container.querySelector('[aria-label^="Actions for"]')),
    )
    const sync = await waitFor(() =>
      [...document.querySelectorAll('[role="menuitem"]')].find(
        (node) => node.textContent === 'Sync now',
      ),
    )
    expect(sync.getAttribute('aria-disabled')).toBe('true')
  },
)

test('E-05: a sync whose run log cannot be read says so', async () => {
  connected([source()])
  const { container } = await mount()
  await fromMenu(container, 'Sync now')
  await click(buttonNamed(container, 'ChatGPT export')!)
  await waitFor(() => container.textContent.includes('Run log unavailable'))
})

test('E-10: "Import a newer export" asks for a file and previews that source again', async () => {
  const seen = stubTheorem(({ url }) => {
    if (url.pathname === '/api/chat/v1/projects') return PROJECTS
    if (url.pathname.endsWith('/sources/adapters')) return adapters(false)
    if (url.pathname.endsWith('/sources')) return { sources: [source()] }
    if (url.pathname.endsWith('/uploads')) return { record: { uploadId: 'up:2' } }
    if (url.pathname.endsWith('/preview')) return previewReply
    return undefined
  })
  const { container } = await mount()
  await fromMenu(container, 'Import a newer export')
  await waitFor(() => container.querySelector('[aria-label="Allow server storage"]'))
  await click(container.querySelector('[aria-label="Allow server storage"]')!)
  await next(container)
  await waitFor(() => byLabel(container, 'Chat export file'))
  await choose(container, 'Chat export file', new File(['{}'], 'newer.json'))
  await click(buttonNamed(container, 'Preview source')!)
  await waitFor(() => pathIs(seen, '/preview').length === 1)
  expect(pathIs(seen, '/preview')[0]!.body).toMatchObject({
    adapter: 'chatgpt-export',
    accountRef: 'avery@example.test',
    uploadIds: ['up:2'],
  })
  expect(pathIs(seen, '/sync')).toHaveLength(0)
})

test('E-13: the models-off flag survives, belongs to an account, and the waiting analyses are the server\'s own', async () => {
  let principal = 'p1'
  stubTheorem(({ url }) => {
    if (url.pathname.endsWith('/sources/adapters')) return adapters(false)
    if (url.pathname.endsWith('/sources')) return { sources: [] }
    return undefined
  })
  const stubbed = window.fetch
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    String(input instanceof Request ? input.url : input).includes('/bootstrap')
      ? Promise.resolve(
          Response.json({
            schema: 'theorem.chat.bootstrap.v1',
            csrfToken: 'c',
            tenantId: 't1',
            principalId: principal,
          }),
        )
      : stubbed(input, init)) as typeof fetch
  await bootstrap(true)
  const { container } = await mount()
  await click(await waitFor(() => buttonNamed(container, 'Skip for now')))
  await toggleModels(container)
  expect(window.localStorage.getItem('theorem.generative-models')).toContain('t1:p1')
  // Nothing is listed until the server says what waits.
  expect(container.textContent).not.toContain('Awaiting processor')
  await act(async () => {
    useGenerativeModelsMode.getState().notePending(['Summaries of new imports'])
  })
  expect(container.textContent).toContain('Awaiting processor: Summaries of new imports')

  principal = 'p2'
  await act(() => bootstrap(true))
  expect(useGenerativeModelsMode.getState().disabled).toBe(false)
  principal = 'p1'
  await act(() => bootstrap(true))
  expect(useGenerativeModelsMode.getState().disabled).toBe(true)
})

test('E-10: a run shows where each record went and explains one on request', async () => {
  const seen = stubTheorem(({ url }) => {
    if (url.pathname.endsWith('/sources/adapters')) return adapters(false)
    if (url.pathname.endsWith('/sources')) return { sources: [source()] }
    if (url.pathname.endsWith('/sync'))
      return { runId: 'run:1', status: 'completed', counts: source().counts, receiptId: 'r' }
    if (url.pathname.includes('/runs/'))
      return {
        runId: 'run:1',
        nextCursor: 1,
        completed: true,
        events: [{ seq: 1, stage: 'filed', itemRef: 'item:7', disposition: 'held_for_review', detail: 'Looks personal', at: '2026-12-26T00:00:00Z' }],
      }
    if (url.pathname.includes('/explain/')) return problem(404, 'Nothing recorded about this item')
    return undefined
  })
  const { container } = await mount()
  await fromMenu(container, 'Sync now')
  await click(buttonNamed(container, 'ChatGPT export')!)
  await waitFor(() => container.textContent.includes('Held for review'))
  expect(container.textContent).toContain('Looks personal')
  expect(container.textContent).not.toContain('item:7')
  await click(buttonNamed(container, 'Explain')!)
  await waitFor(() => container.textContent.includes('Nothing recorded about this item'))
  expect(pathIs(seen, '/explain/item%3A7')).toHaveLength(1)
  await click(container.querySelector('[aria-label="Close preview"]')!)
  expect(container.textContent).not.toContain('Nothing recorded about this item')
})

test.each([
  ['Retain allowed history', true],
  ['Remove its contributions', false],
])('Disconnect with "%s" says so to the server', async (choice, retain) => {
  const seen = connected([source()])
  const { container } = await mount()
  await fromMenu(container, 'Disconnect…')
  expect(pathIs(seen, '/control')).toHaveLength(0)
  await dialogButton(choice)
  await waitFor(() => pathIs(seen, '/control').length === 1)
  expect(pathIs(seen, '/control')[0]!.body).toMatchObject({
    command: 'disconnect',
    retainAllowedHistory: retain,
  })
})

test('the first run is one card at a time: Start fresh reads nothing, and every card can be skipped', async () => {
  const seen = stubTheorem(({ url }) =>
    url.pathname.endsWith('/sources/adapters') ? adapters(true)
    : url.pathname.endsWith('/sources') ? { sources: [] } : undefined,
  )
  const { container } = await mount()
  await waitFor(() => buttonNamed(container, 'Next'))
  expect(container.querySelector('[aria-label="What to bring"]')).not.toBeNull()
  expect(byLabel(container, 'Folders to read')).toBeNull()
  await click(
    [...container.querySelectorAll('[role="radio"]')].find((n) =>
      n.textContent.includes('Start fresh'),
    )!,
  )
  expect(container.textContent).toContain('Nothing will be imported.')
  expect(buttonNamed(container, 'Next')).toBeUndefined()
  await click(buttonNamed(container, 'Skip for now')!)
  await waitFor(() => container.textContent.includes('No sources connected yet.'))
  expect(buttonNamed(container, /Add source/)).toBeDefined()
  expect(pathIs(seen, '/preview')).toHaveLength(0)
})

test('after connecting, the last card shows what has arrived', async () => {
  let connected = false
  stubTheorem(({ url }) => {
    if (url.pathname.endsWith('/sources/adapters')) return adapters(true)
    if (url.pathname.endsWith('/connect')) {
      connected = true
      return { connection: source({ adapter: 'claude-code' }), initialRunId: 'run:1' }
    }
    if (url.pathname.endsWith('/preview'))
      return { ...previewReply, adapter: 'claude-code', processingLocation: 'local' }
    if (url.pathname.includes('/runs/'))
      return { runId: 'run:1', nextCursor: 1, completed: true, events: [] }
    if (url.pathname.endsWith('/sources'))
      return { sources: connected ? [source({ adapter: 'claude-code' })] : [] }
    return undefined
  })
  const { container } = await mount()
  await toRead(container)
  await click(buttonNamed(container, 'Preview source')!)
  await click(await waitFor(() => buttonNamed(container, 'Connect source')))
  await waitFor(() => container.querySelector('[aria-label="Watch it arrive"]'))
  await waitFor(() =>
    container.textContent.includes('Everything read has been dealt with.'),
  )
  await waitFor(() => container.textContent.includes('Searchable'))
  await click(buttonNamed(container, 'See your sources')!)
  await waitFor(() => container.querySelector('table'))
})

test('a file dropped on the drop area is the one previewed', async () => {
  const seen = stubTheorem(({ url }) => {
    if (url.pathname === '/api/chat/v1/projects') return PROJECTS
    if (url.pathname.endsWith('/sources/adapters')) return adapters(false)
    if (url.pathname.endsWith('/sources')) return { sources: [] }
    if (url.pathname.endsWith('/uploads')) return { record: { uploadId: 'up:drop' } }
    if (url.pathname.endsWith('/preview')) return previewReply
    return undefined
  })
  const { container } = await mount('full_history')
  await waitFor(() => radio(container, 'ChatGPT export'))
  await next(container)
  await click(await waitFor(() => buttonNamed(container, 'Switch to explicit hosted opt-in')))
  await click(container.querySelector('[aria-label="Allow server storage"]')!)
  await next(container)
  await waitFor(() => byLabel(container, 'Chat export file'))
  const area = byLabel(container, 'Chat export file')!.closest('label')!
  const drop = new Event('drop', { bubbles: true, cancelable: true })
  Object.defineProperty(drop, 'dataTransfer', {
    value: { files: [new File(['{}'], 'dropped.json')] },
  })
  await act(async () => void area.dispatchEvent(drop))
  expect(area.textContent).toContain('dropped.json')
  await click(buttonNamed(container, 'Preview source')!)
  await waitFor(() => pathIs(seen, '/preview').length === 1)
  expect(pathIs(seen, '/preview')[0]!.body).toMatchObject({ uploadIds: ['up:drop'] })
})
