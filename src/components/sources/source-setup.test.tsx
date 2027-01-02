import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { releaseAll } from '@/components/crm/held-state'
import { formatStageCounts } from './model'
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
import type { SourceStatus } from '@/lib/theorem/memory'
import type { StubbedRequest } from '../crm/memory-test-kit'
import type { SourceConnectionView } from '@/lib/theorem/memory'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
const realFetch = window.fetch

beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))
afterEach(async () => {
  await cleanup()
  window.fetch = realFetch
  releaseAll()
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
  // With nothing to run, the card waits; a full history has an export to upload.
  expect(buttonNamed(container, 'Next')!.disabled).toBe(true)
  await click(buttonNamed(container, /Bring my full history/)!)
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
  await waitFor(() => buttonNamed(container, 'Upload to my workspace'))
  await click(buttonNamed(container, 'Upload to my workspace')!)
  // No file can be picked before server storage is allowed.
  expect(byLabel(container, 'Chat export file')).toBeNull()
  expect(buttonNamed(container, 'Next')!.disabled).toBe(true)
  expect(container.textContent).toContain('Kept:')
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

/** The commands a source's menu offers, out of those that change it. */
async function commands(status: SourceStatus) {
  connected([source({ status })])
  const { container } = await mount()
  await click(
    await waitFor(() => container.querySelector('[aria-label^="Actions for"]')),
  )
  await waitFor(() => document.querySelector('[role="menuitem"]'))
  const changing = ['Sync now', 'Pause', 'Resume', 'Disconnect…', 'Stop using…', 'Remove imported data…']
  return [...document.querySelectorAll('[role="menuitem"]')]
    .map((node) => node.textContent)
    .filter((name) => changing.includes(name))
}

test.each<[SourceStatus, string[]]>([
  ['active', ['Sync now', 'Pause', 'Disconnect…', 'Stop using…', 'Remove imported data…']],
  ['paused', ['Resume', 'Disconnect…', 'Stop using…', 'Remove imported data…']],
  ['disconnected', ['Stop using…', 'Remove imported data…']],
  ['stopped', ['Remove imported data…']],
  ['erasing', []],
])('A11: a %s source offers only what can still be done to it', async (status, offered) => {
  expect(await commands(status)).toEqual(offered)
})

test('A11: the row says Filed, when it is next checked, where it is read and that a run is going', async () => {
  stubTheorem(({ url }) => {
    if (url.pathname.endsWith('/sources/adapters')) return adapters(false)
    if (url.pathname.endsWith('/sources'))
      return { sources: [source({ lastRunId: 'run:9', nextCheckAt: '2026-12-30T00:00:00Z', processingLocation: 'hosted' })] }
    if (url.pathname.includes('/runs/'))
      return { runId: 'run:9', completed: false, events: [] }
    return undefined
  })
  const { container } = await mount()
  await waitFor(() => container.textContent.includes('Reading now'))
  expect(container.textContent).toContain('Filed')
  expect(container.textContent).not.toContain('New')
  expect(container.textContent).toContain('Dec 30, 2026')
  expect(container.textContent).toContain('Hosted workspace')
})

test('A11: removing imported data names the records that other sources still support', async () => {
  stubTheorem(({ url }) => {
    if (url.pathname.endsWith('/sources/adapters')) return adapters(false)
    if (url.pathname.endsWith('/sources')) return { sources: [source()] }
    if (url.pathname.endsWith('/control'))
      return { connection: source(), erasureScheduled: true, survivingIndependentRecords: ['record:Commitment/commitment:materials'] }
    return undefined
  })
  const { container } = await mount()
  await fromMenu(container, 'Remove imported data…')
  await dialogButton('Yes, remove it')
  const kept = await waitFor(() => container.querySelector('[aria-label="Records that remain"]'))
  expect(kept.textContent).toContain('commitment')
})

test('A11: review from a source says it reviews everything', async () => {
  connected([source()])
  const { container } = await mount()
  await click(await waitFor(() => container.querySelector('[aria-label^="Actions for"]')))
  await waitFor(() => document.querySelector('[role="menuitem"]'))
  const names = [...document.querySelectorAll('[role="menuitem"]')].map((n) => n.textContent)
  expect(names).toContain('Review all questions')
  expect(names).not.toContain('Review assumptions')
})

test('A11: with no reader to run, Next waits and the file path is named', async () => {
  stubTheorem(({ url }) => {
    if (url.pathname.endsWith('/sources/adapters'))
      return { localProcessorAvailable: false, adapters: [{ id: 'codex', label: 'Codex sessions', kind: 'coding', transport: 'live', available: false, unavailableReason: 'This server cannot read your computer.' }] }
    if (url.pathname.endsWith('/sources')) return { sources: [] }
    return undefined
  })
  const { container } = await mount()
  await waitFor(() => container.textContent.includes('This server cannot read your computer.'))
  expect(buttonNamed(container, 'Next')!.disabled).toBe(true)
  expect(container.textContent).toContain('upload an export')
})

test('A11: a server without sources says so and offers no adding', async () => {
  stubTheorem(() => problem(404, 'Not found'))
  const { container } = await mount()
  await waitFor(() => container.textContent.includes('does not support imports'))
  expect(buttonNamed(container, 'Add source')).toBeUndefined()
  expect(buttonNamed(container, 'Try again')).toBeUndefined()
})

test('A11: a paired computer is offered only when one is paired', async () => {
  stubTheorem(({ url }) => {
    if (url.pathname.endsWith('/sources/adapters')) return adapters(true)
    if (url.pathname.endsWith('/sources')) return { sources: [] }
    return undefined
  })
  const { container } = await mount()
  await next(container)
  await waitFor(() => container.textContent.includes('This computer'))
  expect(container.textContent).not.toContain('Paired computer')
})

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
        events: [
          { seq: 1, stage: 'filed', itemRef: 'item:7', explainId: 'explain:x7', disposition: 'held_for_review', detail: 'Looks personal', at: '2026-12-26T00:00:00Z' },
          // Nothing to ask about: the server gave no id to explain it by.
          { seq: 2, stage: 'searchable', itemRef: 'item:8', disposition: 'searchable', at: '2026-12-26T00:00:00Z' },
        ],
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
  expect(container.textContent).not.toContain('Searchable: Searchable')
  expect(
    [...container.querySelectorAll('button')].filter((b) => b.textContent === 'Explain'),
  ).toHaveLength(1)
  await click(buttonNamed(container, 'Explain')!)
  await waitFor(() => container.textContent.includes('Nothing recorded about this item'))
  expect(pathIs(seen, '/explain/explain%3Ax7')).toHaveLength(1)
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
  const seen = stubTheorem(({ url }) => {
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
  // No preview offers parts to choose from, so none is named: the server takes
  // that to mean what was previewed, and refuses any name it did not preview.
  expect(pathIs(seen, '/connect')[0]!.body).toMatchObject({
    grants: { partitions: [] },
  })
  await waitFor(() => container.querySelector('[aria-label="Watch it arrive"]'))
  await waitFor(() =>
    container.textContent.includes('Everything read has been dealt with.'),
  )
  await waitFor(() => container.textContent.includes('Searchable'))
  await click(buttonNamed(container, 'See your sources')!)
  await waitFor(() => container.querySelector('table'))
})

test('where a preview says it is kept is said in words, not the server\'s code', async () => {
  stubTheorem(({ url }) => {
    if (url.pathname.endsWith('/sources/adapters')) return adapters(true)
    if (url.pathname.endsWith('/sources')) return { sources: [] }
    if (url.pathname.endsWith('/preview'))
      return { ...previewReply, adapter: 'claude-code', processingLocation: 'local', storageLocation: 'local_embedded' }
    return undefined
  })
  const { container } = await mountAdding()
  await waitFor(() => radio(container, 'Claude Code sessions'))
  await toRead(container)
  await click(buttonNamed(container, 'Preview source')!)
  await waitFor(() => buttonNamed(container, 'Connect source'))
  expect(container.textContent).toContain('Kept: On this computer')
  expect(container.textContent).not.toContain('local_embedded')
})

test('tools that cannot be read for the same reason are told it once', async () => {
  const reason = 'This node runs away from your computer and cannot read the files on it.'
  stubTheorem(({ url }) => {
    if (url.pathname.endsWith('/sources')) return { sources: [] }
    if (!url.pathname.endsWith('/sources/adapters')) return undefined
    return {
      localProcessorAvailable: false,
      adapters: ['Claude Code', 'Codex', 'Cursor'].map((label) => ({
        id: label, label, kind: 'coding', transport: 'live', available: false, unavailableReason: reason,
      })),
    }
  })
  const { container } = await mountAdding()
  await waitFor(() => radio(container, 'Codex'))
  expect(container.textContent.split(reason)).toHaveLength(2)
  expect(container.textContent).toContain('Claude Code, Codex, Cursor: ' + reason)
})

test('a source with no account named is not called by the server\'s placeholder', async () => {
  stubTheorem(({ url }) => {
    if (url.pathname.endsWith('/sources/adapters')) return adapters(false)
    if (url.pathname.endsWith('/sources'))
      return { sources: [source({ accountRef: 'default:chatgpt-export' })] }
    return undefined
  })
  const { container } = await mount()
  await waitFor(() => container.querySelector('table'))
  expect(container.textContent).toContain('Not named')
  expect(container.innerHTML).not.toContain('default:chatgpt-export')
})

test('a preview of one thing counts it in the singular, and a waiting guess is called to review', async () => {
  stubTheorem(({ url }) => {
    if (url.pathname.endsWith('/sources/adapters')) return adapters(true)
    if (url.pathname.endsWith('/sources')) return { sources: [] }
    if (url.pathname.endsWith('/preview'))
      return { ...previewReply, adapter: 'claude-code', processingLocation: 'local', approxCounts: { sessions: 1, messages: 3 } }
    return undefined
  })
  const { container } = await mountAdding()
  await waitFor(() => radio(container, 'Claude Code sessions'))
  await toRead(container)
  await click(buttonNamed(container, 'Preview source')!)
  await waitFor(() => buttonNamed(container, 'Connect source'))
  expect(container.textContent).toContain('1 session')
  expect(container.textContent).not.toContain('1 sessions')
  expect(container.textContent).toContain('3 messages')
  expect(formatStageCounts(source().counts).map((stage) => stage.label)).toContain('To review')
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
  await click(await waitFor(() => buttonNamed(container, 'Upload to my workspace')))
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

test('C: what is left out is said beside Connect', async () => {
  stubTheorem(({ url }) => {
    if (url.pathname.endsWith('/sources/adapters')) return adapters(true)
    if (url.pathname.endsWith('/sources')) return { sources: [] }
    if (url.pathname.endsWith('/preview'))
      return {
        previewId: 'p1', adapter: 'claude-code', processingLocation: 'local', storageLocation: 'this computer',
        remoteProcessingDisclosed: false, approxCounts: { sessions: 2 }, dateCoverage: {},
        overlaps: [], sensitiveWarnings: [], samples: [], capabilities: { liveSync: true },
        mixedContentWarnings: [{ itemRef: 'taxes.jsonl', reason: 'Looks personal', suggestedExclusion: true }],
      }
    return undefined
  })
  const { container } = await mountAdding()
  await toRead(container)
  await click(await waitFor(() => buttonNamed(container, 'Preview source')))
  await waitFor(() => container.textContent.includes('1 item will be skipped'))
  expect(container.querySelector('[aria-label="Leave out taxes.jsonl"]')).not.toBeNull()
})

const readingPreview = (done: boolean, extra: object = {}) => ({
  ...previewReply,
  adapter: 'claude-code',
  processingLocation: 'local',
  approxCounts: { sessions: done ? 9 : 2 },
  reading: { done, stopped: false, filesRead: done ? 9 : 2, filesTotal: 9, bytesRead: 1, bytesTotal: 2 },
  ...extra,
})

test('a preview still reading says so, is followed to the end, and only then connects', async () => {
  let done = false
  const late = { itemRef: 'Tax questions', reason: 'Not coding work', suggestedExclusion: true }
  const seen = stubTheorem(({ url }) => {
    if (url.pathname.endsWith('/sources/adapters')) return adapters(true)
    if (url.pathname.endsWith('/sources')) return { sources: [] }
    if (url.pathname.endsWith('/sources/preview')) return readingPreview(false)
    if (url.pathname.endsWith('/sources/preview/pv%3A1'))
      return readingPreview(done, done ? { mixedContentWarnings: [late] } : {})
    if (url.pathname.endsWith('/connect'))
      return { connection: source(), initialRunId: 'run:1' }
    return undefined
  })
  const { container } = await mountAdding()
  await waitFor(() => radio(container, 'Claude Code sessions'))
  await toRead(container)
  await click(buttonNamed(container, 'Preview source')!)
  await waitFor(() => container.textContent.includes('Still reading: 2 of 9 files'))
  expect(buttonNamed(container, 'Connect source')!.disabled).toBe(true)
  done = true
  await waitFor(() => container.textContent.includes('9 sessions'))
  expect(container.textContent).not.toContain('Still reading')
  // What was only found later is left out already, as the first ones are.
  await click(buttonNamed(container, 'Connect source')!)
  await waitFor(() => pathIs(seen, '/connect').length === 1)
  expect(pathIs(seen, '/connect')[0]!.body).toMatchObject({
    excludedItems: ['Tax questions'],
  })
})

test.each([
  [{ looked: true, judged: 9, notJudged: 0 }, 'Nothing outside coding work was found.'],
  [{ looked: true, judged: 7, notJudged: 2 }, '2 items were not checked for work that is not coding.'],
  [{ looked: false, judged: 0, notJudged: 9 }, 'Not checked for work that is not coding.'],
])('the preview claims no more than was checked: %o', async (checked, words) => {
  stubTheorem(({ url }) => {
    if (url.pathname.endsWith('/sources/adapters')) return adapters(true)
    if (url.pathname.endsWith('/sources')) return { sources: [] }
    if (url.pathname.endsWith('/sources/preview'))
      return readingPreview(true, { mixedContentCheck: { ...checked, byLocalModel: true } })
    return undefined
  })
  const { container } = await mountAdding()
  await waitFor(() => radio(container, 'Claude Code sessions'))
  await toRead(container)
  await click(buttonNamed(container, 'Preview source')!)
  await waitFor(() => container.textContent.includes(words))
})

const stoppedReading = {
  reading: { done: false, stopped: true, filesRead: 2, filesTotal: 9, bytesRead: 1, bytesTotal: 2 },
}

/** A setup whose preview stands as given, and what was asked of the server. */
async function previewed(
  reply: object,
  connect: (tries: number) => object | Response = () => ({
    connection: source(),
    initialRunId: 'run:1',
  }),
) {
  let tries = 0
  const seen = stubTheorem(({ url }) => {
    if (url.pathname.endsWith('/sources/adapters')) return adapters(true)
    if (url.pathname.endsWith('/sources')) return { sources: [] }
    if (url.pathname.endsWith('/sources/preview')) return reply
    if (url.pathname.endsWith('/sources/preview/pv%3A1'))
      return { ...reply, cancelled: true }
    if (url.pathname.endsWith('/connect')) return connect((tries += 1))
    return undefined
  })
  const { container } = await mountAdding()
  await waitFor(() => radio(container, 'Claude Code sessions'))
  await toRead(container)
  await click(buttonNamed(container, 'Preview source')!)
  await waitFor(() => buttonNamed(container, 'Cancel'))
  return { container, seen }
}

test('a reading that stopped says so, and connects only on accepting what was not checked', async () => {
  const { container, seen } = await previewed(readingPreview(false, stoppedReading))
  await waitFor(() => container.textContent.includes('Reading stopped after 2 of 9 files'))
  expect(container.textContent).not.toContain('Still reading')
  await click(buttonNamed(container, 'Connect without checking the rest')!)
  await waitFor(() => pathIs(seen, '/connect').length === 1)
  expect(pathIs(seen, '/connect')[0]!.body).toMatchObject({ acceptUnchecked: true })
})

test('a finished preview does not accept anything unchecked', async () => {
  const { container, seen } = await previewed(readingPreview(true))
  await click(buttonNamed(container, 'Connect source')!)
  await waitFor(() => pathIs(seen, '/connect').length === 1)
  expect(pathIs(seen, '/connect')[0]!.body).not.toHaveProperty('acceptUnchecked')
})

test('a connect refused as unfinished says how much, and lets the person accept it', async () => {
  const { container, seen } = await previewed(readingPreview(true), (tries) =>
    tries === 1
      ? problem(409, '7 files have not been checked.', 'preview_unfinished')
      : { connection: source(), initialRunId: 'run:1' },
  )
  await click(buttonNamed(container, 'Connect source')!)
  await waitFor(() => container.textContent.includes('7 files have not been checked.'))
  await click(buttonNamed(container, 'Connect without checking the rest')!)
  await waitFor(() => pathIs(seen, '/connect').length === 2)
  expect(pathIs(seen, '/connect')[1]!.body).toMatchObject({ acceptUnchecked: true })
})

test('cancelling a preview still being read tells the server to stop reading', async () => {
  const { container, seen } = await previewed(readingPreview(false))
  await click(buttonNamed(container, 'Cancel')!)
  await waitFor(() =>
    seen.some(
      (r) => r.method === 'DELETE' && r.url.pathname.endsWith('/sources/preview/pv%3A1'),
    ),
  )
})

test('nothing is claimed absent from a list that is only partly read', async () => {
  const { container } = await previewed(
    readingPreview(false, {
      ...stoppedReading,
      mixedContentCheck: { looked: true, judged: 2, notJudged: 0, byLocalModel: true },
    }),
  )
  await waitFor(() => container.textContent.includes('Reading stopped'))
  expect(container.textContent).not.toContain('Nothing outside coding work was found.')
})

test('unavailable readers are counted, with why kept a click away', async () => {
  stubTheorem(({ url }) => {
    if (url.pathname.endsWith('/sources')) return { sources: [] }
    if (!url.pathname.endsWith('/sources/adapters')) return undefined
    return {
      localProcessorAvailable: true,
      adapters: [
        { id: 'claude-code', label: 'Claude Code', kind: 'coding', transport: 'live', available: true },
        ...['Codex', 'Cursor'].map((label) => ({
          id: label, label, kind: 'coding', transport: 'live', available: false,
          unavailableReason: `No sessions under /home/someone/.${label.toLowerCase()}/sessions`,
        })),
      ],
    }
  })
  const { container } = await mountAdding()
  const more = await waitFor(() => container.querySelector('details'))
  expect(more.querySelector('summary')!.textContent).toBe('2 readers are not available here')
  expect(more.hasAttribute('open')).toBe(false)
  expect(more.textContent).toContain('/home/someone/.cursor/sessions')
})
