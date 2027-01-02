import {
  afterAll,
  afterEach,
  beforeAll,
  expect,
  test,
} from 'bun:test'
import { releaseAll } from '@/components/crm/held-state'
import { buttonNamed, cleanup, click, waitFor } from '../../../test/blocks/render'
import {
  DEFAULT_GRANTS,
  STARTING_CHOICES,
  describeControlOutcome,
  effectiveAllowRemoteModel,
  formatStageCounts,
  resolveTransportGuard,
  validateConnectGuard,
} from './model'
import { readRequest } from './sources-view'
import { MemoryIndex, mountWithRouter } from '../crm/memory-test-kit'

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

test('starting choices and transport guard enforce explicit permissions and prohibit silent remote fallback', () => {
  expect(STARTING_CHOICES.map((c) => c.preset)).toEqual([
    'coding_history',
    'full_history',
    'start_fresh',
  ])
  expect(STARTING_CHOICES[0]?.leavesOut).toContain('profile of your life')

  expect(DEFAULT_GRANTS.allowServerStorage).toBe(false)
  expect(DEFAULT_GRANTS.allowCrossDeviceSync).toBe(false)
  expect(DEFAULT_GRANTS.allowRemoteModel).toBe(false)
  expect(DEFAULT_GRANTS.allowTraining).toBe(false)

  // Local-only path with unavailable local processor MUST block and offer recovery, never silent remote fallback.
  const blocked = resolveTransportGuard({
    mode: 'local_only',
    hasPairedDevice: false,
    localProcessorAvailable: false,
    grants: DEFAULT_GRANTS,
  })
  expect(blocked.blocked).toBe(true)
  expect(blocked.allowSilentRemoteFallback).toBe(false)
  expect(blocked.recoveryOptions).toEqual([
    'pair_device',
    'wait_for_local',
    'opt_in_hosted',
  ])

  // Paired device path without a paired device MUST block with paired_device_required.
  const pairedMissing = resolveTransportGuard({
    mode: 'paired_device',
    hasPairedDevice: false,
    localProcessorAvailable: true,
    grants: DEFAULT_GRANTS,
  })
  expect(pairedMissing.blocked).toBe(true)
  expect(pairedMissing.reason).toBe('paired_device_required')

  // Paired device path when paired & available allows local/paired transfer without server storage.
  const pairedOk = resolveTransportGuard({
    mode: 'paired_device',
    hasPairedDevice: true,
    localProcessorAvailable: true,
    grants: DEFAULT_GRANTS,
  })
  expect(pairedOk.blocked).toBe(false)
  expect(pairedOk.storageDisclosure).toContain('paired local device')

  // Remote model flag is ONLY allowed on hosted_opt_in when explicitly checked.
  expect(
    effectiveAllowRemoteModel('local_only', {
      ...DEFAULT_GRANTS,
      allowRemoteModel: true,
    }),
  ).toBe(false)
  expect(
    effectiveAllowRemoteModel('paired_device', {
      ...DEFAULT_GRANTS,
      allowRemoteModel: true,
    }),
  ).toBe(false)
  expect(
    effectiveAllowRemoteModel('hosted_opt_in', {
      ...DEFAULT_GRANTS,
      allowRemoteModel: true,
    }),
  ).toBe(true)

  // validateConnectGuard blocks blocked guard, hosted preview on local_only, or undisclosed remote processing.
  expect(
    validateConnectGuard({
      mode: 'local_only',
      guard: blocked,
      preview: { processingLocation: 'local', remoteProcessingDisclosed: true },
    }).blocked,
  ).toBe(true)
  expect(
    validateConnectGuard({
      mode: 'local_only',
      guard: pairedOk,
      preview: { processingLocation: 'hosted', remoteProcessingDisclosed: true },
    }).blocked,
  ).toBe(true)
  expect(
    validateConnectGuard({
      mode: 'hosted_opt_in',
      guard: pairedOk,
      preview: {
        processingLocation: 'hosted',
        remoteProcessingDisclosed: false,
      },
    }).blocked,
  ).toBe(true)
  expect(
    validateConnectGuard({
      mode: 'hosted_opt_in',
      guard: pairedOk,
      preview: {
        processingLocation: 'hosted',
        remoteProcessingDisclosed: true,
      },
    }).blocked,
  ).toBe(false)
  expect(
    validateConnectGuard({
      mode: 'local_only',
      guard: pairedOk,
      preview: {
        processingLocation: 'local',
        remoteProcessingDisclosed: false,
      },
    }).blocked,
  ).toBe(false)

  // Hosted opt-in requires explicit server storage permission checkbox before transfer.
  const hostedNeedsGrant = resolveTransportGuard({
    mode: 'hosted_opt_in',
    hasPairedDevice: false,
    localProcessorAvailable: false,
    grants: DEFAULT_GRANTS,
  })
  expect(hostedNeedsGrant.blocked).toBe(true)
  expect(hostedNeedsGrant.reason).toBe('server_storage_permission_required')

  const hostedOk = resolveTransportGuard({
    mode: 'hosted_opt_in',
    hasPairedDevice: false,
    localProcessorAvailable: false,
    grants: { ...DEFAULT_GRANTS, allowServerStorage: true },
  })
  expect(hostedOk.blocked).toBe(false)
})

test('filter parsing, stage counts, and control outcomes format truthfully', () => {
  // The view's address narrows only to a person it names; anything else is ignored.
  expect(readRequest('person:person:avery').filter).toEqual({
    personId: 'person:avery',
  })
  expect(readRequest('person:').filter).toEqual({})
  expect(readRequest('something:else')).toEqual({
    preset: undefined,
    newerId: undefined,
    filter: {},
  })
  expect(readRequest('newer:src:1').newerId).toBe('src:1')
  expect(readRequest('full_history').preset).toBe('full_history')

  const stages = formatStageCounts({
    read: 10,
    filed: 9,
    searchable: 8,
    hypothesesPending: 3,
    applied: 2,
    duplicate: 1,
    excluded: 1,
    quarantined: 1,
    held: 0,
    failed: 0,
  })
  expect(stages).toHaveLength(10)
  expect(stages.find((s) => s.key === 'hypothesesPending')?.value).toBe(3)
  expect(stages.find((s) => s.key === 'quarantined')?.value).toBe(1)

  const baseConnection = {
    id: 'src:1',
    adapter: 'cursor-desktop',
    preset: 'coding_history',
    accountRef: 'local',
    status: 'erasing' as const,
    keepUpToDate: false,
    grantRevision: 2,
    policyEpoch: 4,
    coveredIntervals: [],
    gaps: [],
    processingLocation: 'local',
    counts: {
      read: 10,
      filed: 9,
      searchable: 8,
      hypothesesPending: 0,
      applied: 2,
      duplicate: 0,
      excluded: 0,
      quarantined: 0,
      held: 0,
      failed: 0,
    },
    actionableErrors: [],
  }

  const outcome = describeControlOutcome('remove_imported_data', {
    connection: baseConnection,
    survivingIndependentRecords: ['commitment:materials'],
    erasureScheduled: true,
    replicaStatus: {
      localCleared: true,
      derivativesCleared: true,
      pendingBackups: 1,
    },
  })
  expect(outcome).toContain('will be removed')
  expect(outcome).toContain('1 record supported by another source remains')
  expect(outcome).toContain('1 backup expires later')

  const pluralOutcome = describeControlOutcome('pause', {
    connection: { ...baseConnection, status: 'paused' },
    replicaStatus: {
      localCleared: false,
      derivativesCleared: false,
      pendingBackups: 2,
    },
  })
  expect(pluralOutcome).toContain('Paused. Nothing new is read')
  // Pausing erases nothing, so backups holding removed data are not its news.
  expect(pluralOutcome).not.toContain('backups')
})

/** What a server on the person's own machine lists. */
const listedAdapters = (localProcessorAvailable: boolean) => ({
  localProcessorAvailable,
  adapters: [
    { id: 'cursor-desktop', label: 'cursor-desktop', kind: 'coding', transport: 'live', available: localProcessorAvailable },
    { id: 'chat-archive', label: 'chat-archive', kind: 'general', transport: 'file_only', available: true },
  ],
})

/** The Sources view in the Index, narrowed to a person unless told not to. */
const mountSources = (request = 'person:person:avery') =>
  mountWithRouter(() => (
    <MemoryIndex view={`default:sources${request && `:${request}`}`} />
  ))

/** Goes on to the next card. */
const next = async (root: ParentNode) => {
  await waitFor(() => buttonNamed(root, 'Next') && !buttonNamed(root, 'Next')!.disabled)
  await click(buttonNamed(root, 'Next')!)
}

/** Opens an archive item of the view's options, and gives its dialog. */
async function openArchive(root: ParentNode, item: string) {
  await click(await waitFor(() => buttonNamed(root, 'Options')))
  await click(
    await waitFor(() =>
      [...document.querySelectorAll('[role="menuitem"]')].find((n) =>
        n.textContent.includes(item),
      ),
    ),
  )
  return waitFor(() => document.querySelector<HTMLElement>('[role="dialog"]'))
}

test('the Sources view renders preview, keep-up-to-date off initially, active source controls, and archive restore preview', async () => {
  const requests: Array<{ path: string; method: string; body?: unknown }> = []
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(
      input instanceof Request ? input.url : String(input),
      'http://localhost:3000',
    )
    const method =
      init?.method ?? (input instanceof Request ? input.method : 'GET')
    const raw =
      typeof init?.body === 'string'
        ? init.body
        : input instanceof Request
          ? await input.clone().text()
          : undefined
    const body = raw ? JSON.parse(raw) : undefined
    requests.push({ path: url.pathname, method, body })

    if (url.pathname === '/api/memory/v1/sources/adapters')
      return Response.json(listedAdapters(true))
    if (url.pathname === '/api/chat/v1/bootstrap') {
      return Response.json({
        schema: 'theorem.chat.bootstrap.v1',
        csrfToken: 'csrf-1',
        tenantId: 't1',
        principalId: 'p1',
      })
    }
    if (url.pathname === '/api/memory/v1/sources' && method === 'GET') {
      return Response.json({
        sources: [
          {
            id: 'src:cursor-1',
            adapter: 'cursor-desktop',
            preset: 'coding_history',
            accountRef: 'local-mac',
            status: 'active',
            keepUpToDate: false,
            grantRevision: 1,
            policyEpoch: 1,
            lastSuccessAt: '2026-12-24T12:00:00Z',
            coveredIntervals: [
              { start: '2026-11-20', end: '2026-12-24' },
            ],
            gaps: [
              {
                start: '2026-12-01',
                end: '2026-12-02',
                reason: 'device_offline',
              },
            ],
            nextCheckAt: '2026-12-25T12:00:00Z',
            processingLocation: 'local',
            counts: {
              read: 12,
              filed: 11,
              searchable: 10,
              hypothesesPending: 2,
              applied: 4,
              duplicate: 1,
              excluded: 1,
              quarantined: 1,
              held: 0,
              failed: 0,
            },
            actionableErrors: [
              {
                code: 'quarantine_parse_error',
                message: '1 session row failed mapping',
                retryRef: 'retry-1',
              },
            ],
          },
        ],
      })
    }
    if (url.pathname === '/api/memory/v1/sources/preview') {
      return Response.json({
        previewId: 'prev-42',
        expiresAt: '2026-12-25T07:00:00Z',
        adapter: 'cursor-desktop',
        preset: 'coding_history',
        capabilities: {
          liveSync: true,
          fileImportOnly: false,
          incrementalCursor: true,
        },
        approxCounts: { sessions: 12, messages: 240 },
        dateCoverage: { earliest: '2026-11-01', latest: '2026-12-24' },
        overlaps: ['Claude Code archive (3 overlapping sessions)'],
        mixedContentWarnings: [
          {
            itemRef: 'session:personal-tax',
            reason: 'Contains personal finance discussion',
            suggestedExclusion: true,
          },
        ],
        sensitiveWarnings: ['API key pattern redacted in 1 snippet'],
        storageLocation: 'Local embedded store (this machine)',
        processingLocation: 'local',
        remoteProcessingDisclosed: true,
        samples: [
          {
            nativeId: 'sess-1',
            summary: 'Refactored C++ build script',
            redacted: true,
          },
        ],
        destinations: ['Coding context'],
      })
    }
    if (url.pathname === '/api/memory/v1/sources/connect') {
      return Response.json({
        connection: { id: 'src:new', status: 'active' },
        initialRunId: 'run:new',
      })
    }
    if (url.pathname === '/api/memory/v1/sources/src%3Acursor-1/control') {
      return Response.json({
        connection: {
          id: 'src:cursor-1',
          adapter: 'cursor-desktop',
          preset: 'coding_history',
          accountRef: 'local-mac',
          status: 'disconnected',
          keepUpToDate: false,
          grantRevision: 2,
          policyEpoch: 2,
          coveredIntervals: [],
          gaps: [],
          processingLocation: 'local',
          counts: {
            read: 12,
            filed: 11,
            searchable: 10,
            hypothesesPending: 0,
            applied: 4,
            duplicate: 1,
            excluded: 1,
            quarantined: 0,
            held: 0,
            failed: 0,
          },
          actionableErrors: [],
        },
        survivingIndependentRecords: ['commitment:materials'],
        erasureScheduled: false,
      })
    }
    return Response.json({})
  }) as typeof fetch

  const { container } = await mountSources()
  await waitFor(() => container.textContent.includes('local-mac'))
  expect(container.textContent).toContain('Showing one person’s sources')
  expect(container.textContent).not.toContain('person:avery')

  // Active source row shows stage counts, errors, and gap info.
  await waitFor(() => container.textContent.includes('cursor-desktop'))
  expect(container.textContent).toContain('1 session row failed mapping')
  await click(buttonNamed(container, 'cursor-desktop')!)
  await waitFor(() => container.textContent.includes('device_offline'))
  expect(
    container.querySelectorAll('[aria-label^="Actions for cursor-desktop"]'),
  ).toHaveLength(2)

  // Adding is the same stack of cards as the first run.
  await click(buttonNamed(container, 'Add source')!)
  await waitFor(() => container.textContent.includes('Bring my coding history'))
  expect(container.textContent).toContain('Bring my full history')
  expect(container.textContent).toContain('Start fresh')
  await next(container)
  await next(container)

  // Run preview and verify keep-up-to-date starts OFF and mixed-content exclusion is shown.
  const previewBtn = [...container.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('Preview source'),
  )!
  await click(previewBtn)
  await waitFor(() => container.textContent.includes('session:personal-tax'))
  expect(container.textContent).toContain('API key pattern redacted')
  expect(container.textContent).toContain('Keep up to date')

  const connectBtn = [...container.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('Connect source'),
  )!
  await click(connectBtn)
  await waitFor(() =>
    requests.some((r) => r.path === '/api/memory/v1/sources/connect'),
  )
  const connectReq = requests.find(
    (r) => r.path === '/api/memory/v1/sources/connect',
  )!
  expect((connectReq.body as { keepUpToDate: boolean }).keepUpToDate).toBe(false)
  expect(
    (connectReq.body as { excludedItems?: string[] }).excludedItems,
  ).toContain('session:personal-tax')
})

test('the Sources view blocks local-only transfer when local processor is unavailable and offers recovery choices', async () => {
  window.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(
      input instanceof Request ? input.url : String(input),
      'http://localhost:3000',
    )
    if (url.pathname === '/api/memory/v1/sources/adapters')
      return Response.json(listedAdapters(false))
    if (url.pathname === '/api/memory/v1/sources') {
      return Response.json({ sources: [] })
    }
    return Response.json({})
  }) as typeof fetch

  const { container } = await mountSources('full_history')
  await next(container)
  await waitFor(() =>
    container.textContent.includes('cannot read files on your computer'),
  )
  expect(container.textContent).toContain('Pair a local device')
  expect(container.textContent).toContain('Wait for local processor')
  expect(container.textContent).toContain('Upload to my workspace')
  expect(buttonNamed(container, 'Next')!.disabled).toBe(true)
})

test('the Sources view clears stale preview on mode change, renders Import a newer export for file-only sources, and offers archive download', async () => {
  const requests: Array<{ path: string; method: string; body?: unknown }> = []
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(
      input instanceof Request ? input.url : String(input),
      'http://localhost:3000',
    )
    const method =
      init?.method ?? (input instanceof Request ? input.method : 'GET')
    const raw =
      typeof init?.body === 'string'
        ? init.body
        : input instanceof Request
          ? await input.clone().text()
          : undefined
    const body = raw ? JSON.parse(raw) : undefined
    requests.push({ path: url.pathname, method, body })
    if (url.pathname === '/api/memory/v1/sources/adapters')
      return Response.json(listedAdapters(true))
    if (url.pathname === '/api/chat/v1/bootstrap') {
      return Response.json({
        schema: 'theorem.chat.bootstrap.v1',
        csrfToken: 'csrf-1',
        tenantId: 't1',
        principalId: 'p1',
      })
    }
    if (url.pathname === '/api/memory/v1/sources') {
      return Response.json({
        sources: [
          {
            id: 'src:file-archive',
            adapter: 'chat-archive',
            preset: 'full_history',
            accountRef: 'exports/chatgpt.json',
            status: 'active',
            keepUpToDate: false,
            grantRevision: 1,
            policyEpoch: 1,
            coveredIntervals: [],
            gaps: [],
            processingLocation: 'local',
            counts: {
              read: 5,
              filed: 5,
              searchable: 5,
              hypothesesPending: 0,
              applied: 1,
              duplicate: 0,
              excluded: 0,
              quarantined: 0,
              held: 0,
              failed: 0,
            },
            actionableErrors: [],
          },
        ],
      })
    }
    if (url.pathname === '/api/memory/v1/sources/preview') {
      return Response.json({
        previewId: 'prev-stale',
        expiresAt: '2026-12-25T07:00:00Z',
        adapter: 'cursor-desktop',
        preset: 'coding_history',
        capabilities: {
          liveSync: true,
          fileImportOnly: false,
          incrementalCursor: true,
        },
        approxCounts: { sessions: 2 },
        dateCoverage: {},
        overlaps: [],
        mixedContentWarnings: [],
        sensitiveWarnings: [],
        storageLocation: 'Local',
        processingLocation: 'local',
        remoteProcessingDisclosed: true,
        samples: [],
        destinations: [],
      })
    }
    if (url.pathname === '/api/memory/v1/archive/export') {
      return Response.json({
        archiveBase64: 'YWJjMTIz',
        manifest: {
          formatVersion: '1.0',
          exportedAt: '2026-12-25T06:00:00Z',
          ownerId: 'p1',
          includeRawPayloads: false,
          encrypted: false,
          counts: { revisions: 3 },
          offlineUnreconstructableRefs: [],
          sha256: 'deadbeef1234567890abcdef',
        },
      })
    }
    return Response.json({ runId: 'run:reimport', status: 'completed', counts: {}, receiptId: 'r1' })
  }) as typeof fetch

  const { container } = await mountSources('')
  await click(
    await waitFor(() => container.querySelector('[aria-label^="Actions for chat-archive"]')),
  )
  await waitFor(() =>
    [...document.querySelectorAll('[role="menuitem"]')].some(
      (node) => node.textContent === 'Import a newer export',
    ),
  )
  await click(buttonNamed(container, 'Add source')!)
  await next(container)
  await next(container)

  // Preview source, then switch transport mode -> stale preview MUST clear.
  const previewBtn = [...container.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('Preview source'),
  )!
  await click(previewBtn)
  await waitFor(() => container.textContent.includes('Preview: cursor-desktop'))

  await click(buttonNamed(container, 'Back')!)
  const hostedBtn = [...container.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('Upload to my workspace'),
  )!
  await click(hostedBtn)
  await click(container.querySelector('[aria-label="Allow server storage"]')!)
  await next(container)
  expect(container.textContent).not.toContain('Preview: cursor-desktop')

  // Export lives in the view's options and offers the archive as a file.
  await click(buttonNamed(container, 'Skip for now')!)
  const dialog = await openArchive(container, 'Export an archive')
  await click(buttonNamed(dialog, 'Export memory')!)
  await waitFor(() => dialog.textContent.includes('Download archive'))
  expect(dialog.textContent).not.toContain('Copy base64')
})
