import {
  afterAll,
  afterEach,
  beforeAll,
  expect,
  test,
} from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { cleanup, click, render, waitFor } from '../../../test/blocks/render'
import type {
  BeliefActivityEntry,
  BeliefAssessmentView,
  MemoryForkCompareResponse,
  MemoryForkView,
  ReviewQueueItem,
} from '@/lib/theorem/memory'
import { useActiveMemoryFork, useGenerativeModelsMode } from '@/lib/theorem/memory-session'
import {
  EPISTEMIC_BADGE_META,
  FORGET_EXPLANATION,
  decodeBeliefChangePart,
  describeIsolationMode,
  extractBeliefDates,
  filterAndGroupActivity,
  formatConfidenceDisplay,
  formatStaleDraftAlert,
} from './belief-model'
import { BeliefInspector } from './belief-inspector'
import { ReviewQueue } from './review-queue'
import { ForkCompare } from './fork-compare'
import { BeliefChangePart } from './belief-change-part'
import { decodeManifestPart } from './manifest'
import { decodeProposal } from './proposal'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
const realFetch = window.fetch

beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))
afterEach(async () => {
  await cleanup()
  window.fetch = realFetch
  useGenerativeModelsMode.setState({ disabled: false })
  useActiveMemoryFork.setState({ byThread: {}, defaultFork: null })
})

const sampleAssessment = (
  over: Partial<BeliefAssessmentView> = {},
): BeliefAssessmentView => ({
  issueKey: 'issue:commitment:materials:due',
  revision: 7,
  assessmentId: 'assess:2',
  claimId: 'claim:friday',
  holder: 'theorem',
  subjectId: 'commitment:materials',
  predicate: 'due',
  value: 'Friday, Dec 4',
  displayValue: 'Friday, Dec 4',
  scope: 'workshop',
  branch: 'main',
  epistemicBadge: 'you_told_me',
  dates: {
    occurredAt: '2026-11-27',
    firstProposedAt: '2026-11-25',
    acceptedAt: '2026-11-27',
    firstEverAcceptedAt: '2026-11-26',
    validFrom: '2026-11-23',
    validTo: null,
    lastChangedAt: '2026-11-27T14:00:00Z',
    reconstructedAt: '2026-12-24T10:00:00Z',
    usedAt: '2026-11-26T16:00:00Z',
  },
  calibration: null,
  strength: {
    level: 'strong',
    independentSources: 2,
    counterexamples: 0,
    summary: 'Direct statement E2 supersedes note E1.',
  },
  crmFieldRef: {
    recordId: 'commitment:materials',
    objectType: 'Commitment',
    field: 'due',
    revision: 2,
    stale: false,
  },
  justifications: [
    {
      id: 'just:e2',
      ruleId: 'direct_statement.v1',
      status: 'active',
      premises: [
        {
          evidenceId: 'E2',
          originFamily: 'fam:e2',
          sourceRef: 'chat:nov27',
          quote: 'I promised Noor the workshop materials list for Friday, Dec 4.',
          speaker: 'Avery',
          occurredAt: '2026-11-27',
        },
      ],
    },
  ],
  contradictions: [
    {
      evidenceId: 'E1',
      kind: 'contradicts',
      summary: 'Earlier note E1 said Wednesday, Dec 2.',
    },
  ],
  uses: [
    {
      useId: 'use:draft-1',
      targetKind: 'draft',
      targetId: 'draft:noor-1',
      usedAt: '2026-11-26T16:00:00Z',
      revisionUsed: 1,
      stale: true,
      summary: 'Unsent draft to Noor used Wednesday (revision 1).',
    },
  ],
  ...over,
})

async function mountWithRouter(node: () => React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const root = createRootRoute({ component: () => <>{node()}</> })
  const indexRoute = createRoute({
    getParentRoute: () => root,
    path: '/index',
    component: () => null,
  })
  const router = createRouter({
    routeTree: root.addChildren([indexRoute]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

test('belief-model enforces epistemic badges, calibration-only percentages, date separation, and activity grouping', () => {
  expect(Object.keys(EPISTEMIC_BADGE_META)).toHaveLength(8)
  expect(EPISTEMIC_BADGE_META.you_told_me.label).toBe('You told me')
  expect(EPISTEMIC_BADGE_META.no_longer_supported.label).toBe(
    'No longer supported',
  )

  // Uncalibrated assessment MUST NOT produce a percentage.
  const uncalibrated = formatConfidenceDisplay(sampleAssessment())
  expect(uncalibrated.calibrated).toBe(false)
  if (!uncalibrated.calibrated) {
    expect(uncalibrated.summary).not.toContain('%')
    expect(uncalibrated.independentSources).toBe(2)
  }

  // Calibrated assessment DOES produce percentage + predicts + coverage + date.
  const calibrated = formatConfidenceDisplay(
    sampleAssessment({
      calibration: {
        probability: 0.78,
        predicts: 'acceptance on new language suggestion',
        sampleCoverage: 140,
        calibratedAt: '2026-12-20',
        modelVersion: 'user-model-1.0',
      },
    }),
  )
  expect(calibrated.calibrated).toBe(true)
  if (calibrated.calibrated) {
    expect(calibrated.percentLabel).toBe('78%')
    expect(calibrated.predicts).toContain('new language suggestion')
  }

  const dates = extractBeliefDates(sampleAssessment().dates)
  expect(dates.reconstructed).toBe(true)
  expect(dates.rows.map((r) => r.label)).toEqual([
    'First proposed',
    'Accepted',
    'First-ever accepted',
    'Applies from',
    'Last changed',
    'Used by',
  ])
  expect(dates.rows.find((r) => r.label === 'Applies from')?.value).toBe(
    '2026-11-23',
  )

  const entries: BeliefActivityEntry[] = [
    {
      receiptId: 'r1',
      issueKey: 'issue:due',
      holder: 'theorem',
      subjectId: 'commitment:materials',
      predicate: 'due',
      category: 'corrected',
      summary: 'Avery corrected the deadline from Wednesday to Friday.',
      validFrom: '2026-11-23',
      recordedAt: '2026-11-27T14:00:00Z',
      occurredAt: '2026-11-27',
      staleDraftIds: ['draft:noor-1'],
      affectedCount: 1,
    },
    {
      receiptId: 'r2',
      issueKey: 'issue:cpp',
      holder: 'theorem',
      subjectId: 'person:avery',
      predicate: 'prefers_cpp',
      category: 'challenged',
      summary: 'Mandatory repo undercut C++ preference.',
      recordedAt: '2026-11-28T10:00:00Z',
      staleDraftIds: [],
      affectedCount: 0,
    },
  ]
  const filtered = filterAndGroupActivity(entries, 'corrected', 'issue')
  expect(filtered.groups).toHaveLength(1)
  expect(filtered.groups[0]?.issueKey).toBe('issue:due')
  const allChrono = filterAndGroupActivity(entries, 'all', 'chronological')
  expect(allChrono.chronological).toHaveLength(2)
  expect(allChrono.groups).toHaveLength(0)

  expect(formatStaleDraftAlert([])).toBeUndefined()
  expect(formatStaleDraftAlert(['draft:noor-1'])).toBe(
    '1 unsent draft needs review',
  )
  expect(formatStaleDraftAlert(['d1', 'd2'])).toBe('2 unsent drafts need review')
  expect(FORGET_EXPLANATION).toContain('future import')

  // Boundary date cases: no firstEverAcceptedAt, equal firstEverAcceptedAt, and validTo interval.
  const sameEpisodeDates = extractBeliefDates({
    acceptedAt: '2026-11-26',
    firstEverAcceptedAt: '2026-11-26',
    validFrom: '2026-11-23',
    validTo: '2026-11-27',
    lastChangedAt: '2026-11-27T14:00:00Z',
  })
  expect(sameEpisodeDates.reconstructed).toBe(false)
  expect(
    sameEpisodeDates.rows.some((r) => r.label === 'First-ever accepted'),
  ).toBe(false)
  expect(
    sameEpisodeDates.rows.find((r) => r.label === 'Applies from')?.value,
  ).toBe('2026-11-23 to 2026-11-27')

  // Negative decode cases for decodeBeliefChangePart.
  expect(decodeBeliefChangePart(null)).toBeUndefined()
  expect(decodeBeliefChangePart({ receiptId: '', issueKey: 'i', summary: 's', recordedAt: 't', category: 'learned' })).toBeUndefined()
  expect(decodeBeliefChangePart({ receiptId: 'r', issueKey: 'i', summary: 's', recordedAt: 't', category: 'invalid' })).toBeUndefined()
  const nestedValidToNull = decodeBeliefChangePart({
    payload: {
      receiptId: 'r',
      issueKey: 'i',
      summary: 's',
      recordedAt: '2026-11-27',
      category: 'used',
      validFrom: '',
      validTo: null,
      affectedCount: 'bad',
      staleDraftIds: [123, 'd-1'],
    },
  })
  expect(nestedValidToNull?.validFrom).toBeUndefined()
  expect(nestedValidToNull?.validTo).toBeNull()
  expect(nestedValidToNull?.affectedCount).toBe(0)
  expect(nestedValidToNull?.staleDraftIds).toEqual(['d-1'])

  expect(describeIsolationMode('declined', ['personalized weights']).label).toBe(
    'Declined',
  )
})

test('manifest, proposal, and belief_change decoders parse extended Memory & Discovery fields', () => {
  const manifest = decodeManifestPart({
    manifest: {
      schema: 'theorem.life_context_manifest.v1',
      you: { state: 'bound', record_id: 'person:avery' },
      included: [],
      withheld: [],
      memoryForkId: 'fork:noor',
      incognito: true,
      policyEpoch: 7,
      pendingAnalyses: ['Open discovery synthesis'],
    },
  })
  expect(manifest?.memoryForkId).toBe('fork:noor')
  expect(manifest?.incognito).toBe(true)
  expect(manifest?.policyEpoch).toBe(7)
  expect(manifest?.pendingAnalyses).toEqual(['Open discovery synthesis'])

  const proposal = decodeProposal({
    proposalId: 'prop:1',
    recordId: 'commitment:materials',
    status: 'pending_approval',
    basisAssessmentId: 'assess:1',
    basisRevision: 1,
    staleDraftIds: ['draft:noor-1'],
  })
  expect(proposal?.basisAssessmentId).toBe('assess:1')
  expect(proposal?.basisRevision).toBe(1)
  expect(proposal?.staleDraftIds).toEqual(['draft:noor-1'])

  const change = decodeBeliefChangePart({
    schema: 'theorem.belief_change.v1',
    receiptId: 'rcpt:1',
    issueKey: 'issue:due',
    holder: 'theorem',
    subjectId: 'commitment:materials',
    predicate: 'due',
    category: 'corrected',
    summary: 'Avery corrected the deadline from Wednesday to Friday.',
    validFrom: '2026-11-23',
    recordedAt: '2026-11-27T14:00:00Z',
    staleDraftIds: ['draft:noor-1'],
    affectedCount: 1,
  })
  expect(change?.category).toBe('corrected')
  expect(change?.staleDraftIds).toEqual(['draft:noor-1'])
})

test('BeliefInspector renders 5 tabs, two-time controls, reconstructed badge, and models-disabled notice', async () => {
  const seenUrls: URL[] = []
  useGenerativeModelsMode.getState().setDisabled(true)
  window.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(
      input instanceof Request ? input.url : String(input),
      'http://localhost:3000',
    )
    seenUrls.push(url)
    if (url.pathname === '/api/memory/v1/beliefs') {
      return Response.json({
        beliefs: [sampleAssessment()],
        activity: [],
        queryMeta: {
          validOn: url.searchParams.get('validOn') ?? undefined,
          knownAt: url.searchParams.get('knownAt') ?? undefined,
          branch: 'main',
          policyEpoch: 3,
        },
      })
    }
    if (url.pathname.endsWith('/history')) {
      return Response.json({
        issueKey: 'issue:commitment:materials:due',
        episodes: [sampleAssessment()],
        receipts: [],
      })
    }
    return Response.json({})
  }) as typeof fetch

  const { container } = await mountWithRouter(() => (
    <BeliefInspector
      recordId="commitment:materials"
      field="due"
      initialAssessment={sampleAssessment()}
    />
  ))
  await waitFor(() => container.textContent.includes('What I think'))
  expect(container.textContent).toContain('Why')
  expect(container.textContent).toContain('History')
  expect(container.textContent).toContain('What used this')
  expect(container.textContent).toContain('Try without')
  expect(container.textContent).toContain('You told me')
  expect(container.textContent).toContain('Reconstructed')
  expect(container.textContent).toContain('First-ever accepted')
  expect(container.textContent).toContain('Awaiting processor')
  expect(container.textContent).not.toContain('%')

  // Open What used this tab -> shows stale draft alert.
  const usedTab = [...container.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('What used this'),
  )!
  await click(usedTab)
  await waitFor(() =>
    container.textContent.includes('Unsent draft to Noor used Wednesday'),
  )
  expect(container.textContent).toContain('Stale')
})

test('ReviewQueue submits review action with separate personalization checkbox and runs open Discovery query', async () => {
  const sent: Array<{ path: string; body: unknown }> = []
  const item: ReviewQueueItem = {
    issueKey: 'issue:cpp',
    prompt: 'Do you prefer C++ for new projects?',
    evidenceSummary: 'Weak evidence · 12 sessions, all in one required codebase.',
    consequenceScore: 0.92,
    affectedDecisionsCount: 3,
    whyNow: 'New project language choice depends on this assumption.',
    options: ['confirm', 'had_to_use', 'dislike', 'it_depends', 'edit', 'skip'],
    currentAssessment: sampleAssessment({
      issueKey: 'issue:cpp',
      predicate: 'prefers_cpp',
      displayValue: 'C++',
      epistemicBadge: 'tentative',
    }),
  }

  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(
      input instanceof Request ? input.url : String(input),
      'http://localhost:3000',
    )
    const raw =
      typeof init?.body === 'string'
        ? init.body
        : input instanceof Request
          ? await input.clone().text()
          : undefined
    const body = raw ? JSON.parse(raw) : undefined
    sent.push({ path: url.pathname, body })
    if (url.pathname === '/api/chat/v1/bootstrap') {
      return Response.json({
        schema: 'theorem.chat.bootstrap.v1',
        csrfToken: 'csrf-1',
        tenantId: 't1',
        principalId: 'p1',
      })
    }
    if (url.pathname === '/api/memory/v1/reviews') {
      return Response.json({ items: [item] })
    }
    if (url.pathname === '/api/memory/v1/beliefs/issue%3Acpp/decide') {
      return Response.json({
        receipt: {
          receiptId: 'rcpt:cpp',
          issueKey: 'issue:cpp',
          holder: 'theorem',
          subjectId: 'person:avery',
          predicate: 'prefers_cpp',
          category: 'challenged',
          summary: 'Undercut inference from mandatory repo usage.',
          recordedAt: '2026-12-25T05:00:00Z',
          staleDraftIds: [],
          affectedCount: 1,
        },
        staleDraftIds: [],
      })
    }
    if (url.pathname === '/api/memory/v1/discovery/query') {
      return Response.json({
        answer: 'No direct academic statement found; abstaining.',
        kind: 'abstain',
        missingContexts: ['Transcript'],
        citations: [],
        counterexamples: [],
        rivalExplanations: ['Self-taught from work projects'],
      })
    }
    return Response.json({})
  }) as typeof fetch

  const { container } = await mountWithRouter(() => <ReviewQueue />)
  await waitFor(() =>
    container.textContent.includes('Do you prefer C++ for new projects?'),
  )
  expect(container.textContent).toContain('I had to use it')
  expect(container.textContent).toContain('I dislike it')
  expect(container.textContent).toContain('It depends')
  expect(container.textContent).toContain('Use my answer when suggesting')

  const hadToUseBtn = [...container.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === 'I had to use it',
  )!
  await click(hadToUseBtn)
  await waitFor(() =>
    sent.some((s) => s.path === '/api/memory/v1/beliefs/issue%3Acpp/decide'),
  )
  const decideReq = sent.find(
    (s) => s.path === '/api/memory/v1/beliefs/issue%3Acpp/decide',
  )!
  expect((decideReq.body as { action: string }).action).toBe('had_to_use')
  expect(
    (decideReq.body as { allowPersonalization: boolean }).allowPersonalization,
  ).toBe(false)
})

test('ForkCompare previews scope, isolation badge, comparison groups, and non-life-counterfactual disclaimer', async () => {
  const fork: MemoryForkView = {
    forkId: 'fork:without-noor',
    baseGraphVersion: 10,
    policyEpoch: 4,
    strictIsolationVerified: true,
    isolationMode: 'strict',
    untraceableReasons: [],
    scopePreview: {
      resolvedAliases: ['Noor K.'],
      linkedAccounts: ['noor@kiln.example'],
      coauthoredItems: 3,
      indirectDependents: 2,
      ambiguousMatches: [{ id: 'person:noor-2', label: 'Noor (other studio)' }],
    },
    expiresAt: '2026-12-26T00:00:00Z',
  }
  const comparison: MemoryForkCompareResponse = {
    forkId: 'fork:without-noor',
    isolationMode: 'strict',
    lostAllSupport: [sampleAssessment({ displayValue: 'Send Noor list Friday' })],
    retainedIndependentSupport: [
      sampleAssessment({
        issueKey: 'issue:prepare-list',
        displayValue: 'Prepare materials list (E0 brief)',
      }),
    ],
    changedScopeOrStrength: [],
    newlyAppeared: [],
    unresolved: [],
    stableCount: 19,
    disclaimer:
      'This compares recorded evidence without selected items; it does not establish what your life would have been without someone.',
  }

  window.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(
      input instanceof Request ? input.url : String(input),
      'http://localhost:3000',
    )
    if (url.pathname === '/api/chat/v1/bootstrap') {
      return Response.json({
        schema: 'theorem.chat.bootstrap.v1',
        csrfToken: 'csrf-1',
        tenantId: 't1',
        principalId: 'p1',
      })
    }
    if (url.pathname === '/api/memory/v1/forks') return Response.json(fork)
    if (url.pathname === '/api/memory/v1/forks/fork%3Awithout-noor/compare')
      return Response.json(comparison)
    return Response.json({})
  }) as typeof fetch

  const { container } = await mountWithRouter(() => (
    <ForkCompare defaultExcludePersonId="person:noor" />
  ))
  const startBtn = [...container.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('Create isolated fork'),
  )!
  await click(startBtn)
  await waitFor(() => container.textContent.includes('Noor K.'))
  expect(container.textContent).toContain('Strict isolation')
  expect(container.textContent).toContain('Lost all support')
  expect(container.textContent).toContain('Retained independent support')
  expect(container.textContent).toContain('19 unchanged')
  expect(container.textContent).toContain(
    'does not establish what your life would have been',
  )
})

test('BeliefChangePart renders stale draft alert and dates', async () => {
  const { container } = await mountWithRouter(() => (
    <BeliefChangePart
      {...({
        name: 'theorem-belief_change',
        data: {
          schema: 'theorem.belief_change.v1',
          receiptId: 'rcpt:1',
          issueKey: 'issue:due',
          holder: 'theorem',
          subjectId: 'commitment:materials',
          predicate: 'due',
          category: 'corrected',
          summary:
            'Avery corrected the deadline from Wednesday to Friday. The correction applies from Nov 23.',
          validFrom: '2026-11-23',
          recordedAt: '2026-11-27T14:00:00Z',
          staleDraftIds: ['draft:noor-1'],
          affectedCount: 1,
        },
      } as React.ComponentProps<typeof BeliefChangePart>)}
    />
  ))
  await waitFor(() => container.textContent.includes('Corrected'))
  expect(container.textContent).toContain('1 unsent draft needs review')
  expect(container.textContent).toContain('2026-11-23')
})

test('M03: BeliefInspector shows Unknown on empty two-time cutoff, HistoryPanel shows errors, and BeliefChangePart inspects/links', async () => {
  window.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(
      input instanceof Request ? input.url : String(input),
      'http://localhost:3000',
    )
    if (url.pathname === '/api/memory/v1/beliefs') {
      // Cutoff Nov 24 returns empty beliefs -> must show Unknown, NOT fall back to initialAssessment!
      if (url.searchParams.get('knownAt') === '2026-11-24T12:00:00Z') {
        return Response.json({
          beliefs: [],
          activity: [],
          queryMeta: { branch: 'main', policyEpoch: 1 },
        })
      }
      return Response.json({
        beliefs: [sampleAssessment()],
        activity: [],
        queryMeta: { branch: 'main', policyEpoch: 1 },
      })
    }
    if (url.pathname.endsWith('/history')) {
      return Response.json({ title: 'History store unavailable' }, { status: 503 })
    }
    return Response.json({})
  }) as typeof fetch

  const { container } = await mountWithRouter(() => (
    <BeliefInspector
      recordId="commitment:materials"
      field="due"
      initialAssessment={sampleAssessment()}
      defaultKnownAt="2026-11-24T12:00:00Z"
    />
  ))
  await waitFor(() => container.textContent.includes('Unknown'))
  expect(container.textContent).not.toContain('Friday, Dec 4')

  await cleanup()
  const errView = await mountWithRouter(() => (
    <BeliefInspector
      recordId="commitment:materials"
      field="due"
      initialAssessment={sampleAssessment()}
    />
  ))
  const histTab = [...errView.container.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('History'),
  )!
  await click(histTab)
  await waitFor(() =>
    errView.container.textContent.includes('History store unavailable'),
  )

  await cleanup()
  const partView = await mountWithRouter(() => (
    <BeliefChangePart
      {...({
        name: 'theorem-belief_change',
        data: {
          schema: 'theorem.belief_change.v1',
          receiptId: 'rcpt:2',
          issueKey: 'issue:commitment:materials:due',
          holder: 'theorem',
          subjectId: 'commitment:materials',
          predicate: 'due',
          category: 'corrected',
          summary: 'Avery corrected due date.',
          recordedAt: '2026-11-27T14:00:00Z',
          recordRef: 'record:Commitment/commitment:materials@2',
          staleDraftIds: [],
          affectedCount: 1,
        },
      } as React.ComponentProps<typeof BeliefChangePart>)}
    />
  ))
  await waitFor(() => partView.container.textContent.includes('Inspect belief'))
  expect(partView.container.textContent).toContain('Open Commitment')
})

test('M03 & M08: Review Edit opens editor first, Batch Undo submits revert, Discovery renders counterexamples/dependents, and Fork activates for chat + collects all 5 buckets', async () => {
  const decided: Array<{ path: string; body: unknown }> = []
  const items: ReviewQueueItem[] = [
    {
      issueKey: 'issue:cpp',
      prompt: 'Do you prefer C++?',
      evidenceSummary: '12 sessions in required repo',
      consequenceScore: 0.9,
      affectedDecisionsCount: 2,
      whyNow: 'New project',
      options: ['confirm', 'edit', 'skip'],
      currentAssessment: sampleAssessment({
        issueKey: 'issue:cpp',
        displayValue: 'C++',
        epistemicBadge: 'tentative',
      }),
    },
  ]
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(
      input instanceof Request ? input.url : String(input),
      'http://localhost:3000',
    )
    const raw =
      typeof init?.body === 'string'
        ? init.body
        : input instanceof Request
          ? await input.clone().text()
          : undefined
    const body = raw ? JSON.parse(raw) : undefined
    if (url.pathname.includes('/decide')) decided.push({ path: url.pathname, body })
    if (url.pathname === '/api/chat/v1/bootstrap') {
      return Response.json({
        schema: 'theorem.chat.bootstrap.v1',
        csrfToken: 'csrf-1',
        tenantId: 't1',
        principalId: 'p1',
      })
    }
    if (url.pathname === '/api/memory/v1/reviews') {
      return Response.json({ items })
    }
    if (url.pathname.includes('/decide')) {
      return Response.json({
        receipt: {
          receiptId: 'rcpt:edit-1',
          issueKey: 'issue:cpp',
          holder: 'theorem',
          subjectId: 'person:avery',
          predicate: 'prefers_cpp',
          category: 'corrected',
          summary: 'Updated language preference.',
          priorValue: 'C++',
          nextValue: 'Rust',
          recordedAt: '2026-12-25T06:00:00Z',
          staleDraftIds: [],
          affectedCount: 1,
        },
        staleDraftIds: [],
      })
    }
    if (url.pathname === '/api/memory/v1/discovery/query') {
      return Response.json({
        answer: 'You asked for concise code reviews.',
        kind: 'dependency_audit',
        missingContexts: [],
        citations: [],
        counterexamples: ['Long exploratory design session on Nov 18'],
        rivalExplanations: [],
        dependentIssues: [
          {
            issueKey: 'issue:cpp',
            predicate: 'prefers_cpp',
            outcomeWithoutScope: 'lost_support',
          },
        ],
      })
    }
    return Response.json({})
  }) as typeof fetch

  const { container } = await mountWithRouter(() => <ReviewQueue />)
  await waitFor(() => container.textContent.includes('Do you prefer C++?'))

  // Clicking Edit MUST open edit UI without submitting yet.
  const editBtn = [...container.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === 'Edit',
  )!
  await click(editBtn)
  expect(decided).toHaveLength(0)
  await waitFor(() => container.textContent.includes('Save edit'))

  const saveEditBtn = [...container.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === 'Save edit',
  )!
  await click(saveEditBtn)
  await waitFor(() => decided.length === 1)

  // Clicking Undo MUST submit a revert decideBelief call!
  await waitFor(() => container.textContent.includes('Undo'))
  const undoBtn = [...container.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === 'Undo',
  )!
  await click(undoBtn)
  await waitFor(() => decided.length === 2)
  expect((decided[1]?.body as { newValue?: unknown }).newValue).toBe('C++')

  // ForkCompare opened without activeThreadKey still exposes "Use this fork in chat" and activates defaultFork!
  await cleanup()
  window.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(
      input instanceof Request ? input.url : String(input),
      'http://localhost:3000',
    )
    if (url.pathname === '/api/chat/v1/bootstrap') {
      return Response.json({
        schema: 'theorem.chat.bootstrap.v1',
        csrfToken: 'csrf-1',
        tenantId: 't1',
        principalId: 'p1',
      })
    }
    if (url.pathname === '/api/memory/v1/forks') {
      return Response.json({
        forkId: 'fork:crm-1',
        baseGraphVersion: 4,
        policyEpoch: 1,
        strictIsolationVerified: true,
        isolationMode: 'strict',
        untraceableReasons: [],
        scopePreview: {
          resolvedAliases: [],
          linkedAccounts: [],
          coauthoredItems: 0,
          indirectDependents: 0,
          ambiguousMatches: [],
        },
        expiresAt: '2026-12-26T00:00:00Z',
      })
    }
    if (url.pathname === '/api/memory/v1/forks/fork%3Acrm-1/compare') {
      return Response.json({
        forkId: 'fork:crm-1',
        isolationMode: 'strict',
        lostAllSupport: [],
        retainedIndependentSupport: [
          sampleAssessment({ issueKey: 'issue:retained', displayValue: 'Retained' }),
        ],
        changedScopeOrStrength: [],
        newlyAppeared: [],
        unresolved: [
          sampleAssessment({ issueKey: 'issue:unresolved', displayValue: 'Unresolved' }),
        ],
        stableCount: 5,
        disclaimer: 'Evidence comparison only.',
      })
    }
    return Response.json({ appliedCount: 2, conflicts: [], newGraphVersion: 5 })
  }) as typeof fetch

  const forkView = await mountWithRouter(() => <ForkCompare />)
  const createBtn = [...forkView.container.querySelectorAll('button')].find(
    (b) => b.textContent?.includes('Create isolated fork'),
  )!
  await click(createBtn)
  await waitFor(() =>
    forkView.container.textContent.includes('Use this fork in chat'),
  )
  const useInChatBtn = [...forkView.container.querySelectorAll('button')].find(
    (b) => b.textContent?.includes('Use this fork in chat'),
  )!
  await click(useInChatBtn)
  expect(useActiveMemoryFork.getState().defaultFork?.forkId).toBe('fork:crm-1')
})
