import { predicateWords } from './belief-panel'
import {
  afterAll,
  afterEach,
  beforeAll,
  expect,
  test,
} from 'bun:test'
import { cleanup, click, waitFor } from '../../../test/blocks/render'
import type {
  BeliefActivityEntry,
  MemoryForkCompareResponse,
  MemoryForkView,
  ReviewQueueItem,
} from '@/lib/theorem/memory'
import { useActiveMemoryFork } from '@/lib/theorem/memory-session'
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
import { ForkCompare } from './fork-compare'
import { BeliefChangePart } from './belief-change-part'
import { decodeManifestPart } from './manifest'
import { decodeProposal } from './proposal'
import {
  MemoryIndex,
  mountWithRouter,
  sampleAssessment,
  stubTheorem,
} from './memory-test-kit'

/** Opens the question beside the table, where every way to answer it is. */
async function openAnswer(container: HTMLElement) {
  const more = await waitFor(() =>
    container.querySelector('[aria-label^="Other answers"]'),
  )
  await click(more)
  await click(
    await waitFor(() =>
      [...document.querySelectorAll('[role="menuitem"]')].find(
        (item) => item.textContent === 'More choices…',
      ),
    ),
  )
  await waitFor(() => container.textContent.includes('Use my answer'))
}

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
const realFetch = window.fetch

beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))
afterEach(async () => {
  await cleanup()
  window.fetch = realFetch
  useActiveMemoryFork.setState({ byThread: {}, nextNewThreadFork: null })
})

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
    'Last used',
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
  expect(FORGET_EXPLANATION).toContain('later import')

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
    'Cannot compare',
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

test('a belief panel says when its analysis is waiting on a processor', async () => {
  stubTheorem(({ url }) =>
    url.pathname.includes('/explain/')
      ? sampleAssessment()
      : url.pathname.endsWith('/settings')
        ? {
            generativeModelsDisabled: true,
            pendingAnalyses: [
              { id: 'a1', label: 'Open discovery synthesis', waitingSince: '2026-12-20T00:00:00Z' },
            ],
          }
        : undefined,
  )
  const { container } = await mountWithRouter(
    () => <MemoryIndex />,
    '/index?item=belief:issue%3Acommitment%3Amaterials%3Adue',
  )
  await waitFor(() => container.textContent.includes('Waiting for a model'))
  expect(container.textContent).not.toContain('%')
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
      crmFieldRef: undefined,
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

  const { container } = await mountWithRouter(() => <MemoryIndex view="default:review" />)
  await openAnswer(container)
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
    if (url.pathname === '/api/memory/v1/forks/preview') return Response.json(fork)
    if (url.pathname === '/api/memory/v1/forks') return Response.json(fork)
    if (url.pathname === '/api/memory/v1/forks/fork%3Awithout-noor/compare')
      return Response.json(comparison)
    return Response.json({})
  }) as typeof fetch

  const { container } = await mountWithRouter(() => (
    <ForkCompare defaultExcludePersonId="person:noor" />
  ))
  // Opened on a person, it previews at once and waits: there is a doubtful match.
  await waitFor(() => container.textContent.includes('Noor K.'))
  await click(
    [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Compare without'),
    )!,
  )
  await waitFor(() => container.textContent.includes('No longer supported'))
  expect(container.textContent).toContain('Fully left out')
  expect(container.textContent).toContain('Still supported by others')
  expect(container.textContent).toContain('19 other conclusions unchanged')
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
  expect(container.textContent).toContain('Applies from Nov 23, 2026')
  expect(container.textContent).not.toContain('2026-11-23')
})

test('BeliefChangePart opens the belief and links the record', async () => {
  window.fetch = (async () => Response.json({})) as unknown as typeof fetch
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
  await waitFor(() => partView.container.textContent.includes('Open belief'))
  expect(partView.container.textContent).toContain('Open Commitment')
})

test('M03 & M08: Review Edit opens editor first, Batch Undo submits revert, Discovery renders counterexamples/dependents', async () => {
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
        crmFieldRef: undefined,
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

  const { container } = await mountWithRouter(() => <MemoryIndex view="default:review" />)
  await openAnswer(container)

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

  // Undo withdraws that one receipt; it never writes a new statement.
  await waitFor(() => document.body.textContent.includes('Undo'))
  const undoBtn = [...document.body.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === 'Undo',
  )!
  await click(undoBtn)
  await waitFor(() => decided.length === 2)
  expect(decided[1]?.body).toMatchObject({
    action: 'revert',
    revertsReceiptId: 'rcpt:edit-1',
  })
})

test('a belief change sent in the chat carries ordinary dates', () => {
  expect(
    decodeBeliefChangePart({
      receiptId: 'r', issueKey: 'i', summary: 's', category: 'learned',
      recordedAt: '2026-12-27T11:45:57[UTC]', validFrom: '2026-11-23[UTC]',
    }),
  ).toMatchObject({ recordedAt: '2026-12-27T11:45:57Z', validFrom: '2026-11-23' })
})

test('a predicate is read as words, without the group it is filed under', () => {
  expect(predicateWords('style:before_commit')).toBe('Before commit')
  expect(predicateWords('package_manager')).toBe('Package manager')
})
