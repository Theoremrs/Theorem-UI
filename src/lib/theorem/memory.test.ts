import { disconnectSourcePairing, pairSourceNode } from '@/lib/machine/source-pairing'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from 'bun:test'
import {
  applyMemoryFork,
  compareMemoryFork,
  connectSource,
  controlSource,
  createMemoryFork,
  decideBelief,
  discardMemoryFork,
  closeIncognitoSession,
  explainTarget,
  exportMemoryArchive,
  getBeliefHistory,
  getSourceConnection,
  listReviews,
  listSourceAdapters,
  markDraftSent,
  previewMemoryFork,
  listSources,
  observeSourceRun,
  previewMemoryArchive,
  previewSource,
  queryBeliefs,
  restoreMemoryArchive,
  runDiscoveryQuery,
  syncSource,
} from './memory'
import {
  clearIncognitoSession,
  createIncognitoAwareStorage,
  isIncognitoTurn,
  memoryTurnOptions,
  shouldSuppressLocalPersistence,
  useActiveMemoryFork,
  useIncognitoMode,
} from './memory-session'

type RecordedCall = {
  method: string
  url: URL
  headers: Headers
  body?: unknown
}

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
const realFetch = window.fetch
let calls: RecordedCall[] = []
let nextResponse: { status: number; body: unknown } = { status: 200, body: {} }

beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

beforeEach(() => {
  calls = []
  nextResponse = { status: 200, body: {} }
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(
      input instanceof Request ? input.url : String(input),
      'http://localhost:3000',
    )
    if (url.pathname === '/api/chat/v1/bootstrap') {
      return Response.json({
        schema: 'theorem.chat.bootstrap.v1',
        csrfToken: 'csrf-test-token',
        tenantId: 'tenant-1',
        principalId: 'principal-1',
      })
    }
    const method =
      init?.method ?? (input instanceof Request ? input.method : 'GET')
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    )
    const rawBody =
      typeof init?.body === 'string'
        ? init.body
        : input instanceof Request
          ? await input.clone().text()
          : undefined
    const body = rawBody ? JSON.parse(rawBody) : undefined
    calls.push({ method, url, headers, body })
    return Response.json(nextResponse.body, { status: nextResponse.status })
  }) as typeof fetch
})

afterEach(() => {
  window.fetch = realFetch
  useIncognitoMode.setState({ byThread: {} })
  useActiveMemoryFork.setState({ byThread: {} })
})

test('the paired lifecycle stays on the device, including after loss', async () => {
  const url = 'http://127.0.0.1:8390'
  nextResponse = { status: 200, body: { id: 'opaque-pair', credential: 'a'.repeat(64), expiresInSeconds: 3600 } }
  const paired = await pairSourceNode(url, 'b'.repeat(64))
  nextResponse = { status: 200, body: { sources: [] } }
  await listSources({ projectId: 'only-local' }, paired)
  await getSourceConnection('same:id', paired)
  await syncSource('same:id', { expectedGrantRevision: 3 }, paired)
  await observeSourceRun('local:run', 5, paired)
  await controlSource('same:id', { command: 'disconnect', retainAllowedHistory: false }, paired)
  expect(calls.slice(-5).every((call) =>
    call.url.origin === url &&
    call.headers.get('x-theorem-source-pairing') === 'a'.repeat(64) &&
    !call.headers.has('authorization'),
  )).toBe(true)
  expect(calls.at(-5)?.url.searchParams.get('projectId')).toBe('only-local')
  await disconnectSourcePairing()
  const sent = calls.length
  await expect(listSources({}, paired)).rejects.toThrow('pairing ended')
  expect(calls).toHaveLength(sent)
})

test('sources preview, connect, list, sync, observe, control, and explain hit exact native contract routes', async () => {
  nextResponse = {
    status: 200,
    body: {
      previewId: 'prev-1',
      expiresAt: '2026-12-25T06:00:00Z',
      adapter: 'cursor-desktop',
      preset: 'coding_history',
      capabilities: {
        liveSync: true,
        fileImportOnly: false,
        incrementalCursor: true,
      },
      approxCounts: { sessions: 12 },
      dateCoverage: { earliest: '2026-11-01', latest: '2026-12-24' },
      overlaps: [],
      mixedContentWarnings: [],
      sensitiveWarnings: [],
      storageLocation: 'Local embedded store',
      processingLocation: 'local',
      remoteProcessingDisclosed: true,
      samples: [],
      destinations: ['coding-memory'],
    },
  }
  const preview = await previewSource({
    adapter: 'cursor-desktop',
    preset: 'coding_history',
    processingMode: 'local_only',
  })
  expect(preview.previewId).toBe('prev-1')
  expect(calls.at(-1)?.method).toBe('POST')
  expect(calls.at(-1)?.url.pathname).toBe('/api/memory/v1/sources/preview')

  nextResponse = {
    status: 201,
    body: {
      connection: { id: 'src:1', status: 'active' },
      initialRunId: 'run:1',
    },
  }
  await connectSource({
    previewId: 'prev-1',
    operationId: 'op-connect-1',
    grants: {
      partitions: ['workspace-a'],
      purposes: ['coding'],
      allowRawStorage: true,
      allowServerStorage: false,
      allowCrossDeviceSync: false,
      allowRemoteModel: false,
      allowTraining: false,
    },
    keepUpToDate: false,
    retention: '90d',
  })
  const connectCall = calls.at(-1)!
  expect(connectCall.method).toBe('POST')
  expect(connectCall.url.pathname).toBe('/api/memory/v1/sources/connect')
  expect(connectCall.headers.get('Idempotency-Key')).toBe('op-connect-1')
  expect(connectCall.headers.get('X-CSRF-Token')).toBe('csrf-test-token')
  expect((connectCall.body as { operationId: string }).operationId).toBe(
    'op-connect-1',
  )

  nextResponse = { status: 200, body: { sources: [] } }
  await listSources({ personId: '', projectId: undefined })
  expect(calls.at(-1)?.url.search).toBe('')
  await listSources({
    personId: 'person:avery',
    projectId: 'proj:1',
    accountRef: 'acct/local',
  })
  const listCall = calls.at(-1)!
  expect(listCall.method).toBe('GET')
  expect(listCall.url.pathname).toBe('/api/memory/v1/sources')
  expect(listCall.url.searchParams.get('personId')).toBe('person:avery')
  expect(listCall.url.searchParams.get('projectId')).toBe('proj:1')
  expect(listCall.url.searchParams.get('accountRef')).toBe('acct/local')

  nextResponse = { status: 200, body: { runId: 'run:2', status: 'completed' } }
  await syncSource('src/with:colon', {
    operationId: 'op-sync-1',
    expectedGrantRevision: 3,
    budget: { maxRecords: 50 },
  })
  const syncCall = calls.at(-1)!
  expect(syncCall.url.pathname).toBe('/api/memory/v1/sources/src%2Fwith%3Acolon/sync')
  expect(syncCall.headers.get('Idempotency-Key')).toBe('op-sync-1')

  nextResponse = {
    status: 200,
    body: { runId: 'run:2', nextCursor: 10, completed: true, events: [] },
  }
  await observeSourceRun('run:2')
  expect(calls.at(-1)?.url.searchParams.get('after')).toBe('0')
  await observeSourceRun('run:2', 5)
  const obsCall = calls.at(-1)!
  expect(obsCall.url.pathname).toBe('/api/memory/v1/runs/run%3A2/events')
  expect(obsCall.url.searchParams.get('after')).toBe('5')

  nextResponse = { status: 200, body: { connection: { id: 'src:1' } } }
  await controlSource('src:1', {
    operationId: 'op-ctrl-1',
    command: 'disconnect',
    retainAllowedHistory: true,
  })
  const ctrlCall = calls.at(-1)!
  expect(ctrlCall.url.pathname).toBe('/api/memory/v1/sources/src%3A1/control')
  expect(ctrlCall.headers.get('Idempotency-Key')).toBe('op-ctrl-1')
  expect(ctrlCall.body).toEqual({
    operationId: 'op-ctrl-1',
    command: 'disconnect',
    retainAllowedHistory: true,
  })

  nextResponse = { status: 200, body: { issueKey: 'issue:due' } }
  await explainTarget('claim:123')
  expect(calls.at(-1)?.url.pathname).toBe('/api/memory/v1/explain/claim%3A123')
})

test('beliefs two-time queries, history, decisions, reviews, and discovery match api-contract.md', async () => {
  nextResponse = {
    status: 200,
    body: {
      beliefs: [],
      activity: [],
      queryMeta: { branch: 'main', policyEpoch: 2 },
    },
  }
  await queryBeliefs({
    holder: 'theorem',
    subject: 'commitment:materials',
    predicate: 'due',
    validOn: '2026-11-24',
    knownAt: '2026-11-29T12:00:00Z',
    branch: 'main',
    status: 'all',
    recordId: 'commitment:materials',
    field: 'due',
    activityFilter: 'corrected',
    groupBy: 'issue',
  })
  const qCall = calls.at(-1)!
  expect(qCall.url.pathname).toBe('/api/memory/v1/beliefs')
  expect(qCall.url.searchParams.get('validOn')).toBe('2026-11-24')
  expect(qCall.url.searchParams.get('knownAt')).toBe('2026-11-29T12:00:00Z')
  expect(qCall.url.searchParams.get('activityFilter')).toBe('corrected')
  expect(qCall.url.searchParams.get('groupBy')).toBe('issue')

  nextResponse = {
    status: 200,
    body: { issueKey: 'issue:1', episodes: [], receipts: [] },
  }
  await getBeliefHistory('issue/due:1')
  expect(calls.at(-1)?.url.pathname).toBe(
    '/api/memory/v1/beliefs/issue%2Fdue%3A1/history',
  )

  nextResponse = {
    status: 200,
    body: { receipt: { receiptId: 'r-1' }, staleDraftIds: ['draft:1'] },
  }
  await decideBelief('issue:cpp', {
    action: 'had_to_use',
    allowPersonalization: false,
    rationale: 'Mandatory legacy repo',
  })
  const decideCall = calls.at(-1)!
  expect(decideCall.url.pathname).toBe('/api/memory/v1/beliefs/issue%3Acpp/decide')
  const generatedOp = (decideCall.body as { operationId: string }).operationId
  expect(typeof generatedOp).toBe('string')
  expect(generatedOp.length).toBeGreaterThan(8)
  expect(decideCall.headers.get('Idempotency-Key')).toBe(generatedOp)

  nextResponse = { status: 200, body: { items: [] } }
  await listReviews({ contextTask: 'choose-language', projectId: 'p1', limit: 5 })
  const revCall = calls.at(-1)!
  expect(revCall.url.pathname).toBe('/api/memory/v1/reviews')
  expect(revCall.url.searchParams.get('contextTask')).toBe('choose-language')
  expect(revCall.url.searchParams.get('limit')).toBe('5')

  nextResponse = {
    status: 200,
    body: {
      answer: 'Not enough direct evidence.',
      kind: 'abstain',
      missingContexts: ['academic transcript'],
      citations: [],
      counterexamples: [],
      rivalExplanations: [],
    },
  }
  const disc = await runDiscoveryQuery({
    question: 'What do you think I majored in?',
    temporaryExploration: true,
  })
  expect(disc.kind).toBe('abstain')
  expect(calls.at(-1)?.url.pathname).toBe('/api/memory/v1/discovery/query')
})

test('forks and portable archive endpoints bind idempotency keys and routes', async () => {
  nextResponse = { status: 201, body: { forkId: 'fork:1', isolationMode: 'strict' } }
  await createMemoryFork({
    operationId: 'op-fork-1',
    excludePersonIds: ['person:noor'],
    mode: 'exclude_connected_evidence',
    strict: true,
  })
  expect(calls.at(-1)?.url.pathname).toBe('/api/memory/v1/forks')
  expect(calls.at(-1)?.headers.get('Idempotency-Key')).toBe('op-fork-1')

  nextResponse = { status: 200, body: { forkId: 'fork:1', stableCount: 14 } }
  await compareMemoryFork('fork:1')
  expect(calls.at(-1)?.url.pathname).toBe('/api/memory/v1/forks/fork%3A1/compare')

  nextResponse = {
    status: 200,
    body: { appliedCount: 1, conflicts: [], newGraphVersion: 12 },
  }
  await applyMemoryFork('fork:1', {
    operationId: 'op-apply-1',
    expectedParentVersion: 11,
    reviewedEdits: [{ issueKey: 'issue:1', value: 'Friday' }],
  })
  expect(calls.at(-1)?.url.pathname).toBe('/api/memory/v1/forks/fork%3A1/apply')
  expect(calls.at(-1)?.headers.get('Idempotency-Key')).toBe('op-apply-1')

  nextResponse = { status: 200, body: { discarded: true, forkId: 'fork:1' } }
  await discardMemoryFork('fork:1')
  expect(calls.at(-1)?.method).toBe('DELETE')
  expect(calls.at(-1)?.url.pathname).toBe('/api/memory/v1/forks/fork%3A1')

  nextResponse = { status: 200, body: { archiveBase64: 'YWJj', manifest: {} } }
  await exportMemoryArchive({
    operationId: 'op-exp-1',
    includeRawPayloads: false,
  })
  expect(calls.at(-1)?.url.pathname).toBe('/api/memory/v1/archive/export')
  expect(calls.at(-1)?.headers.get('Idempotency-Key')).toBe('op-exp-1')

  nextResponse = {
    status: 200,
    body: { stagingId: 'stg-1', validIntegrity: true, principalRemap: {}, collisions: [], counts: {} },
  }
  await previewMemoryArchive({
    archiveBase64: 'YWJj',
    targetOwnerId: 'principal-2',
  })
  expect(calls.at(-1)?.url.pathname).toBe('/api/memory/v1/archive/preview')

  nextResponse = {
    status: 200,
    body: { restoredRevisions: 5, skippedNewerLocal: 1, preservedDeletions: 2, grantsRestored: 0 },
  }
  await restoreMemoryArchive({
    operationId: 'op-res-1',
    stagingId: 'stg-1',
    confirmPrincipalRemap: true,
  })
  expect(calls.at(-1)?.url.pathname).toBe('/api/memory/v1/archive/restore')
  expect(calls.at(-1)?.headers.get('Idempotency-Key')).toBe('op-res-1')
})

test('memory-session tracks per-thread incognito, active fork, models-disabled, and local persistence suppression', () => {
  expect(memoryTurnOptions('local-1', undefined)).toEqual({})
  expect(shouldSuppressLocalPersistence(undefined)).toBe(false)
  expect(shouldSuppressLocalPersistence('local-1')).toBe(false)

  useIncognitoMode.getState().set('local-1', true)
  expect(shouldSuppressLocalPersistence('local-1')).toBe(true)
  // Without a remoteId yet, local-1 remains active and is not adopted onto undefined.
  expect(memoryTurnOptions('local-1', undefined)).toEqual({ incognito: true })
  expect(shouldSuppressLocalPersistence('local-1')).toBe(true)
  // Never both on one turn: the server refuses it.
  expect(memoryTurnOptions('local-1', 'thread-99')).toEqual({ incognito: true })
  // Adopting local -> remote carries incognito forward without losing it.
  expect(shouldSuppressLocalPersistence('thread-99')).toBe(true)

  useActiveMemoryFork.getState().set('thread-99', {
    forkId: 'fork:noor',
    label: 'Without Noor',
    isolationMode: 'strict',
    excludedSummary: '1 person excluded',
    expiresAt: '2999-01-01T00:00:00Z',
  })
  expect(memoryTurnOptions('local-1', 'thread-99')).toEqual({ incognito: true })

  window.sessionStorage.setItem('theorem.pending-send:thread-99', 'secret')
  window.sessionStorage.setItem('theorem.refused-send:thread-99', 'secret')
  window.sessionStorage.setItem('theorem.refused-send:thread-99:agent', 'secret')
  window.sessionStorage.setItem(
    'theorem.refused-send:recipient:["thread-99","agent"]',
    'secret',
  )
  window.sessionStorage.setItem('theorem.run-input.thread-99', 'secret')
  window.sessionStorage.setItem('theorem.run-input.pending:', 'secret')
  window.sessionStorage.setItem('theorem.unrelated:keep', 'keep-me')
  clearIncognitoSession('thread-99')
  expect(shouldSuppressLocalPersistence('thread-99')).toBe(true)
  useActiveMemoryFork.getState().forget('fork:noor')
  expect(shouldSuppressLocalPersistence('thread-99')).toBe(false)
  expect(window.sessionStorage.getItem('theorem.pending-send:thread-99')).toBeNull()
  expect(window.sessionStorage.getItem('theorem.refused-send:thread-99')).toBeNull()
  expect(window.sessionStorage.getItem('theorem.refused-send:thread-99:agent')).toBeNull()
  expect(
    window.sessionStorage.getItem(
      'theorem.refused-send:recipient:["thread-99","agent"]',
    ),
  ).toBeNull()
  expect(window.sessionStorage.getItem('theorem.run-input.thread-99')).toBeNull()
  expect(window.sessionStorage.getItem('theorem.run-input.pending:')).toBeNull()
  expect(window.sessionStorage.getItem('theorem.unrelated:keep')).toBe('keep-me')
  window.sessionStorage.removeItem('theorem.unrelated:keep')

  // isIncognitoTurn covers thread flag, turnOptions, configured, and false/null cases.
  expect(isIncognitoTurn('t-normal', undefined, null)).toBe(false)
  expect(isIncognitoTurn('t-normal', { incognito: false }, { incognito: 'yes' })).toBe(false)
  expect(isIncognitoTurn('t-normal', { incognito: true }, undefined)).toBe(true)
  expect(isIncognitoTurn('t-normal', undefined, { incognito: true })).toBe(true)
  useIncognitoMode.getState().set('t-flagged', true)
  expect(isIncognitoTurn('t-flagged', undefined, undefined)).toBe(true)

  // createIncognitoAwareStorage allows normal reads/writes and blocks when remote threadId is incognito.
  const backingMap = new Map<string, string>()
  const backing = {
    getItem: (k: string) => backingMap.get(k) ?? null,
    setItem: (k: string, v: string) => {
      backingMap.set(k, v)
    },
    removeItem: (k: string) => {
      backingMap.delete(k)
    },
  }
  const normalStorage = createIncognitoAwareStorage('t-local', () => 't-remote', backing)
  normalStorage.setItem('k1', 'v1')
  expect(normalStorage.getItem('k1')).toBe('v1')
  normalStorage.removeItem('k1')
  expect(normalStorage.getItem('k1')).toBeNull()
  useIncognitoMode.getState().set('t-remote', true)
  normalStorage.setItem('k2', 'secret')
  expect(backingMap.has('k2')).toBe(false)
  expect(normalStorage.getItem('k2')).toBeNull()
})

test('a retried request keeps its operationId until it succeeds, then the next one gets a new id (E-14)', async () => {
  const request = { expectedGrantRevision: 3 }
  nextResponse = { status: 504, body: { title: 'timeout' } }
  await syncSource('src:1', request).catch(() => undefined)
  await syncSource('src:1', request).catch(() => undefined)
  nextResponse = { status: 200, body: { runId: 'run:1' } }
  await syncSource('src:1', request)
  await syncSource('src:1', request)
  const ids = calls
    .filter((c) => c.url.pathname.endsWith('/sync'))
    .map((c) => (c.body as { operationId: string }).operationId)
  expect(ids).toHaveLength(4)
  expect(ids[1]).toBe(ids[0])
  expect(ids[2]).toBe(ids[0])
  expect(ids[3]).not.toBe(ids[0])
  // A different request never borrows the id of a failed one.
  nextResponse = { status: 504, body: {} }
  await syncSource('src:1', { expectedGrantRevision: 4 }).catch(() => undefined)
  const failed = calls.at(-1)!.body as { operationId: string }
  nextResponse = { status: 200, body: {} }
  await syncSource('src:2', request)
  expect((calls.at(-1)!.body as { operationId: string }).operationId).not.toBe(
    failed.operationId,
  )
})

test('section 6 routes: adapters, fork preview, history cutoff, revert, incognito delete and draft dispatch', async () => {
  nextResponse = { status: 200, body: { localProcessorAvailable: false, adapters: [] } }
  await listSourceAdapters()
  expect(calls.at(-1)!.url.pathname).toBe('/api/memory/v1/sources/adapters')

  nextResponse = { status: 200, body: { isolationMode: 'strict', untraceableReasons: [], scopePreview: {} } }
  await previewMemoryFork({ mode: 'remove_mentions', strict: true, excludePersonIds: ['p1'] })
  const fp = calls.at(-1)!
  expect(fp.method).toBe('POST')
  expect(fp.url.pathname).toBe('/api/memory/v1/forks/preview')
  expect(fp.body).toEqual({ mode: 'remove_mentions', strict: true, excludePersonIds: ['p1'] })

  nextResponse = { status: 200, body: { issueKey: 'i', episodes: [], receipts: [] } }
  await getBeliefHistory('issue:1', { knownAt: '2026-11-26T00:00:00Z', validOn: '2026-11-24' })
  const hq = calls.at(-1)!
  expect(hq.url.searchParams.get('knownAt')).toBe('2026-11-26T00:00:00Z')
  expect(hq.url.searchParams.get('validOn')).toBe('2026-11-24')

  nextResponse = { status: 200, body: { receipt: {}, staleDraftIds: [] } }
  await decideBelief('issue:1', { action: 'revert', revertsReceiptId: 'rcpt:1', expectedRevision: 4 })
  expect(calls.at(-1)!.body).toMatchObject({ action: 'revert', revertsReceiptId: 'rcpt:1', expectedRevision: 4 })

  nextResponse = { status: 200, body: { purged: true, postExitCatchupQueued: 0 } }
  await closeIncognitoSession('thread:1')
  const del = calls.at(-1)!
  expect(del.method).toBe('DELETE')
  expect(del.url.pathname).toBe('/api/memory/v1/incognito/thread%3A1')

  nextResponse = { status: 200, body: { status: 'marked_sent' } }
  await markDraftSent('draft:1')
  const dd = calls.at(-1)!
  expect(dd.url.pathname).toBe('/api/memory/v1/drafts/draft%3A1/dispatch')
  expect(dd.method).toBe('POST')
})

test('the server\'s calendar times are read as ordinary dates, and words are left alone', async () => {
  nextResponse = {
    status: 200,
    body: {
      beliefs: [
        {
          value: 'see [UTC]',
          dates: {
            validFrom: '2026-11-23[UTC]',
            lastChangedAt: '2026-12-27T11:45:57[UTC]',
            occurredAt: '2026-12-27T11:45:57.5+02:00[Europe/Paris]',
            validTo: null,
          },
        },
      ],
      activity: [{ recordedAt: '2026-12-27T11:45:57[UTC]' }],
    },
  }
  const answer = await queryBeliefs()
  const [belief] = answer.beliefs
  expect(belief!.value).toBe('see [UTC]')
  expect(belief!.dates).toMatchObject({
    validFrom: '2026-11-23',
    lastChangedAt: '2026-12-27T11:45:57Z',
    occurredAt: '2026-12-27T11:45:57.5+02:00',
    validTo: null,
  })
  expect(Date.parse(answer.activity[0]!.recordedAt)).toBe(
    Date.parse('2026-12-27T11:45:57Z'),
  )
})

test('a summary names the signed-in person as you, not by account key', async () => {
  nextResponse = {
    status: 200,
    body: {
      beliefs: [],
      activity: [
        { summary: 'identity:b73a7f1dfab2 corrected the package manager.' },
        { summary: 'Noor told identity:b73a7f1dfab2 the date.' },
      ],
    },
  }
  const answer = await queryBeliefs()
  expect(answer.activity.map((entry) => entry.summary)).toEqual([
    'You corrected the package manager.',
    'Noor told you the date.',
  ])
})

test('a confirmed operation conflict does not poison a later independent attempt', async () => {
  const request = { expectedGrantRevision: 1 }
  nextResponse = { status: 409, body: { code: 'operation_id_conflict' } }
  await syncSource('src:conflict', request).catch(() => undefined)
  nextResponse = { status: 200, body: { runId: 'run:fresh' } }
  await syncSource('src:conflict', request)
  const ids = calls.map((call) => call.headers.get('Idempotency-Key'))
  expect(ids[0]).toBeTruthy()
  expect(ids[1]).not.toBe(ids[0])
})

test('belief values and offset-free non-UTC wall times are not rewritten as UTC', async () => {
  const value = '2026-12-27T11:45:57[UTC]'
  const wall = '2026-12-27T11:45:57[America/Detroit]'
  nextResponse = { status: 200, body: { beliefs: [{ value, dates: { lastChangedAt: wall } }] } }
  expect((await queryBeliefs()).beliefs[0]).toMatchObject({ value, dates: { lastChangedAt: wall } })
})
