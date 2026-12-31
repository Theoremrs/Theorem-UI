import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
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
  sampleAssessment,
  stubTheorem,
} from './memory-test-kit'
import { releaseAll } from './held-state'
import { memoryPanel } from './memory-panel'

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

const ISSUE = 'issue:commitment:materials:due'
const RECEIPT = {
  receiptId: 'rcpt:9',
  issueKey: ISSUE,
  holder: 'theorem',
  subjectId: 'commitment:materials',
  predicate: 'due',
  category: 'corrected' as const,
  summary: 'Due date changed.',
  priorValue: 'Wednesday, Dec 2',
  nextValue: 'Friday, Dec 4',
  recordedAt: '2026-11-27T14:00:00Z',
  staleDraftIds: [],
  affectedCount: 0,
}

const meta = { branch: 'main', policyEpoch: 1 }
const answered = (belief = sampleAssessment()) => ({
  beliefs: [belief],
  activity: [],
  queryMeta: meta,
})

const open = () =>
  mountWithRouter(
    () => <MemoryIndex />,
    `/index?item=belief:${encodeURIComponent(ISSUE)}`,
  )

const section = (root: ParentNode, name: string) =>
  click(buttonNamed(root, name)!)

test('it opens with the value, its state, one sentence of where it came from, and sections that open in place', async () => {
  stubTheorem(({ url }) =>
    url.pathname.includes('/explain/') ? sampleAssessment() : undefined,
  )
  const { container } = await open()
  await waitFor(() => container.textContent.includes('Friday, Dec 4'))
  expect(container.textContent).toContain('You told me')
  expect(container.textContent).toContain('From a chat on Nov 27, 2026')
  expect(container.textContent).toContain('Reconstructed')
  expect(container.querySelector('[role="tab"]')).toBeNull()
  for (const name of ['Why', 'History', 'Used in'])
    expect(buttonNamed(container, name)).toBeDefined()
  expect(container.textContent).not.toContain('I promised Noor')
  await section(container, 'Why')
  await waitFor(() => container.textContent.includes('I promised Noor'))
})

test('Why and Used in read in words, open every justification, and link the draft', async () => {
  const base = sampleAssessment()
  const belief = sampleAssessment({
    justifications: [
      base.justifications[0]!,
      {
        id: 'just:2',
        ruleId: 'forwarded_copy.v1',
        status: 'missing_premise',
        premises: [
          {
            evidenceId: 'E3',
            originFamily: 'fam:e2',
            sourceRef: 'mail:nov28',
            speaker: 'Noor',
          },
        ],
      },
    ],
  })
  stubTheorem(({ url }) =>
    url.pathname.includes('/explain/') ? belief : undefined,
  )
  const { container } = await open()
  await waitFor(() => buttonNamed(container, 'Why'))
  await section(container, 'Why')
  await waitFor(() => container.textContent.includes('Supporting notes'))
  expect(container.textContent).toContain('Says otherwise: Earlier note E1')
  expect(container.textContent).not.toContain('direct_statement')
  expect(container.textContent).not.toContain('Missing a piece')
  await click(buttonNamed(container, 'Show both sources')!)
  expect(container.textContent).toContain('Missing a piece')

  await section(container, 'Used in')
  await waitFor(() => container.textContent.includes('Unsent draft to Noor'))
  expect(container.textContent).not.toContain('draft:noor-1')
  expect(container.querySelector('a[href*="draft"]')).not.toBeNull()
})

test('evidence and uses link to what the server names, and stay plain text otherwise', async () => {
  const base = sampleAssessment()
  const use = {
    usedAt: '2026-11-26T15:00:00Z',
    revisionUsed: 1,
    stale: false,
    summary: 'Answered what was due.',
  }
  const belief = sampleAssessment({
    justifications: [
      {
        ...base.justifications[0]!,
        premises: [
          {
            ...base.justifications[0]!.premises[0]!,
            source: { threadId: 'thread-7', label: 'Planning chat' },
          },
          {
            evidenceId: 'E4',
            originFamily: 'note',
            sourceRef: 'mail:nov28',
            speaker: 'Noor',
          },
        ],
      },
    ],
    uses: [
      {
        ...use,
        useId: 'u1',
        targetKind: 'response',
        targetId: 'response:1',
        threadId: 'thread-9',
        runId: 'run-3',
      },
      { ...use, useId: 'u2', targetKind: 'response', targetId: 'response:2' },
      {
        ...use,
        useId: 'u3',
        targetKind: 'draft',
        targetId: 'draft:noor-1',
        title: 'Note to Noor',
      },
    ],
  })
  stubTheorem(({ url }) =>
    url.pathname.includes('/explain/') ? belief : undefined,
  )
  const { container } = await open()
  await waitFor(() => buttonNamed(container, 'Why'))
  await section(container, 'Why')
  await waitFor(() => container.querySelector('a[href="/c/thread-7"]'))
  expect(container.textContent).toContain('mail:nov28')
  expect(container.querySelectorAll('a[href^="/c/"]')).toHaveLength(1)
  await section(container, 'Used in')
  await waitFor(() => container.querySelector('a[href="/c/thread-9"]'))
  expect(
    container.querySelector('a[href="/settings/observe/runs/run-3"]'),
  ).not.toBeNull()
  expect(container.querySelectorAll('a[href^="/c/response"]')).toHaveLength(0)
  expect(container.textContent).toContain('Open draft: Note to Noor')
})

test('E-03 and E-04: "as of" a day asks for that day, says so, and History asks for the same', async () => {
  const seen = stubTheorem(({ url }) => {
    if (url.pathname.includes('/explain/')) return sampleAssessment()
    if (url.pathname === '/api/memory/v1/beliefs')
      return answered(sampleAssessment({ displayValue: 'Wednesday, Dec 2' }))
    if (url.pathname.endsWith('/history'))
      return { issueKey: ISSUE, episodes: [], receipts: [RECEIPT] }
    return undefined
  })
  const { container } = await open()
  await waitFor(() => buttonNamed(container, 'History'))
  await section(container, 'History')
  await enter(byLabel(container, 'As of')!, '2026-11-26')
  await waitFor(() => container.textContent.includes('Back to now'))
  await waitFor(
    () => container.querySelector('h2')?.textContent === 'Wednesday, Dec 2',
  )
  const knownAt = new Date('2026-11-26T23:59:59.999').toISOString()
  const query = seen.find(
    (r) =>
      r.url.pathname === '/api/memory/v1/beliefs' &&
      r.url.searchParams.has('validOn'),
  )!
  expect(query.url.searchParams.get('knownAt')).toBe(knownAt)
  expect(query.url.searchParams.get('validOn')).toBe('2026-11-26')
  await waitFor(() =>
    seen.some(
      (r) =>
        r.url.pathname.endsWith('/history') &&
        r.url.searchParams.get('knownAt') === knownAt,
    ),
  )
  // Nothing is decided about a day that is past.
  expect(buttonNamed(container, 'Always wrong…')).toBeUndefined()
  expect(container.querySelector('[aria-label="More"]')).toBeNull()
  await click(buttonNamed(container, 'Back to now')!)
  await waitFor(
    () => container.querySelector('h2')?.textContent === 'Friday, Dec 4',
  )
})

test("E-03: a day with nothing known says so, and a failed day shows the failure, never today's value", async () => {
  let fails = false
  stubTheorem(({ url }) => {
    if (url.pathname.includes('/explain/')) return sampleAssessment()
    if (url.pathname === '/api/memory/v1/beliefs')
      return fails
        ? problem(503, 'Belief store unavailable')
        : { beliefs: [], activity: [], queryMeta: meta }
    if (url.pathname.endsWith('/history'))
      return { issueKey: ISSUE, episodes: [], receipts: [] }
    return undefined
  })
  const { container } = await open()
  await waitFor(() => buttonNamed(container, 'History'))
  await section(container, 'History')
  await enter(byLabel(container, 'As of')!, '2026-11-01')
  await waitFor(() => container.textContent.includes('no belief existed yet'))
  expect(container.querySelector('h2')).toBeNull()

  fails = true
  await enter(byLabel(container, 'As of')!, '2026-11-02')
  await waitFor(() =>
    container.textContent.includes('Belief store unavailable'),
  )
  expect(container.querySelector('h2')).toBeNull()
})

test('the present reading shows every accepted value, what each rests on, and which one a change affects', async () => {
  const shown = sampleAssessment()
  const second = sampleAssessment({
    assessmentId: 'assessment:second',
    value: 'Monday, Dec 7',
    displayValue: 'Monday, Dec 7',
    justifications: [
      {
        id: 'j2',
        ruleId: 'rule',
        status: 'active',
        premises: [
          {
            evidenceId: 'e2',
            originFamily: 'note',
            sourceRef: 'note:2',
            speaker: 'Avery',
            occurredAt: '2026-11-25T10:00:00Z',
          },
        ],
      },
    ],
  })
  const seen = stubTheorem(({ url }) => {
    if (url.pathname.includes('/explain/')) return shown
    if (url.pathname === '/api/memory/v1/beliefs')
      return { beliefs: [shown, second], activity: [], queryMeta: meta }
    return undefined
  })
  const { container } = await open()
  const others = await waitFor(() =>
    container.querySelector('[aria-label="Other values held"]'),
  )
  expect(others.textContent).toContain('Monday, Dec 7')
  expect(others.textContent).toContain('From your note on Nov 25, 2026')
  expect(container.textContent).toContain(
    'A change here affects Friday, Dec 4.',
  )
  const asked = seen.find((r) => r.url.pathname === '/api/memory/v1/beliefs')!
  expect(asked.url.searchParams.get('knownAt')).toBeNull()
})

test('a failed History says why', async () => {
  stubTheorem(({ url }) =>
    url.pathname.includes('/explain/')
      ? sampleAssessment()
      : url.pathname.endsWith('/history')
        ? problem(503, 'History store unavailable')
        : undefined,
  )
  const { container } = await open()
  await waitFor(() => buttonNamed(container, 'History'))
  await section(container, 'History')
  await waitFor(() =>
    container.textContent.includes('History store unavailable'),
  )
})

test('each thing in the menu says what it will do first, then sends it against the revision read', async () => {
  const seen = stubTheorem(({ url }) =>
    url.pathname.includes('/explain/')
      ? sampleAssessment()
      : url.pathname.endsWith('/decide')
        ? { receipt: RECEIPT, staleDraftIds: [] }
        : undefined,
  )
  const decisions = () => seen.filter((r) => r.url.pathname.endsWith('/decide'))
  const { container } = await open()
  for (const [name, action, says] of [
    ['Always wrong', 'always_wrong', 'never true'],
    ['Only here', 'only_here', 'only in workshop'],
    ['Stop using', 'stop_using', 'stop using it'],
    ['Forget', 'forget', 'bring the same statement back'],
  ] as const) {
    await click(
      await waitFor(() => container.querySelector('[aria-label="More"]')),
    )
    await click(
      await waitFor(() =>
        [...document.querySelectorAll('[role="menuitem"]')].find(
          (item) => item.textContent === `${name}…`,
        ),
      ),
    )
    // The Undo toast is a dialog too, so this one is found by what it says.
    const dialog = await waitFor(() =>
      [...document.querySelectorAll('[role="dialog"]')].find((node) =>
        node.textContent.includes(says),
      ),
    )
    const before = decisions().length
    await click(buttonNamed(dialog, name)!)
    await waitFor(() => decisions().length === before + 1)
    expect(decisions().at(-1)!.body).toMatchObject({
      action,
      expectedRevision: 7,
    })
    await waitFor(() => !dialog.isConnected)
  }
})

const asOfStubs = () =>
  stubTheorem(({ url }) => {
    if (url.pathname.includes('/explain/')) return sampleAssessment()
    if (url.pathname === '/api/memory/v1/beliefs')
      return {
        beliefs: [
          sampleAssessment({ displayValue: 'Wednesday, Dec 2' }),
          sampleAssessment({
            assessmentId: 'assess:3',
            displayValue: 'Thursday, Dec 3',
          }),
        ],
        activity: [],
        queryMeta: meta,
      }
    if (url.pathname.endsWith('/history'))
      return { issueKey: ISSUE, episodes: [], receipts: [] }
    return undefined
  })

test('A8: the day is read as known then or as known now, and every active value shows', async () => {
  const seen = asOfStubs()
  const { container } = await open()
  await waitFor(() => buttonNamed(container, 'History'))
  await section(container, 'History')
  await enter(byLabel(container, 'As of')!, '2026-11-24')
  await waitFor(() => container.textContent.includes('Thursday, Dec 3'))
  expect(container.textContent).toContain('Wednesday, Dec 2')
  const last = () =>
    seen.filter((r) => r.url.pathname === '/api/memory/v1/beliefs').at(-1)!.url
      .searchParams
  expect(last().get('knownAt')).toBe(
    new Date('2026-11-24T23:59:59.999').toISOString(),
  )

  await click(buttonNamed(container, 'What it knows now')!)
  await waitFor(() => last().get('knownAt') === null)
  expect(last().get('validOn')).toBe('2026-11-24')
  await waitFor(() => container.textContent.includes('What Theorem knows now'))
})

test('A7: a change of width keeps the day and the open sections; closing forgets them', async () => {
  asOfStubs()
  const first = await open()
  await waitFor(() => buttonNamed(first.container, 'History'))
  await section(first.container, 'History')
  await enter(byLabel(first.container, 'As of')!, '2026-11-24')
  await cleanup()

  const again = await open()
  await waitFor(() => byLabel(again.container, 'As of'))
  expect(byLabel(again.container, 'As of')!.value).toBe('2026-11-24')
  await click(again.container.querySelector('[aria-label="Close preview"]')!)
  await cleanup()

  const fresh = await open()
  await waitFor(() => buttonNamed(fresh.container, 'History'))
  expect(byLabel(fresh.container, 'As of')).toBeNull()
})

test('A10: a failed history can be tried again where it failed', async () => {
  let fails = true
  stubTheorem(({ url }) =>
    url.pathname.includes('/explain/')
      ? sampleAssessment()
      : url.pathname.endsWith('/history')
        ? fails
          ? problem(503, 'History store unavailable')
          : { issueKey: ISSUE, episodes: [], receipts: [RECEIPT] }
        : undefined,
  )
  const { container } = await open()
  await waitFor(() => buttonNamed(container, 'History'))
  await section(container, 'History')
  await waitFor(() =>
    container.textContent.includes('History store unavailable'),
  )
  fails = false
  await click(buttonNamed(container, 'Try again')!)
  await waitFor(() => container.textContent.includes('Due date changed.'))
})

test('A10: a failed explanation can be tried again in the panel', async () => {
  let fails = true
  stubTheorem(({ url }) =>
    url.pathname.includes('/explain/')
      ? fails
        ? problem(503, 'Belief store unavailable')
        : sampleAssessment()
      : undefined,
  )
  const { container } = await open()
  await waitFor(() =>
    container.textContent.includes('Belief store unavailable'),
  )
  fails = false
  await click(buttonNamed(container, 'Try again')!)
  await waitFor(() => container.textContent.includes('Friday, Dec 4'))
})

test('the server\'s account key reads as you, and its scope word as plain words', async () => {
  const base = sampleAssessment()
  const belief = sampleAssessment({
    scope: 'standing',
    subjectId: 'identity:b73a',
    justifications: [
      {
        ...base.justifications[0]!,
        premises: [
          {
            ...base.justifications[0]!.premises[0]!,
            sourceRef: 'conn:cfd@2416',
            speaker: 'identity:b73a',
          },
        ],
      },
    ],
  })
  stubTheorem(({ url }) =>
    url.pathname.includes('/explain/') ? belief : undefined,
  )
  const { container } = await open()
  await waitFor(() => buttonNamed(container, 'Why'))
  expect(container.textContent).toContain('said by you.')
  expect(container.textContent).toContain('Always')
  await section(container, 'Why')
  await waitFor(() => container.textContent.includes('Supporting notes'))
  expect(container.textContent).not.toContain('identity:b73a')
  expect(container.textContent).not.toContain('standing')
})

test('Used in lets a current draft be marked as sent, and says so when it has gone out of date', async () => {
  const use = {
    useId: 'use:1',
    targetKind: 'draft' as const,
    targetId: 'draft:noor-1',
    title: 'Workshop materials',
    usedAt: '2026-11-26T15:00:00Z',
    revisionUsed: 1,
    stale: false,
    summary: 'Unsent draft to Noor.',
  }
  const seen = stubTheorem(({ url, body }) =>
    url.pathname.includes('/explain/')
      ? sampleAssessment({
          uses: [use, { ...use, useId: 'use:2', targetId: 'draft:old', title: 'Old list', stale: true }],
        })
      : url.pathname.endsWith('/dispatch')
        ? body?.acknowledgeStale
          ? { status: 'marked_sent' }
          : problem(409, 'basis superseded', 'draft_basis_stale')
        : undefined,
  )
  const { container } = await open()
  await waitFor(() => buttonNamed(container, 'Used in'))
  await section(container, 'Used in')
  await waitFor(() => container.textContent.includes('Open draft: Workshop materials'))
  // The one built on an older value is already called out of date.
  expect(container.querySelectorAll('[aria-label^="Mark as sent"]')).toHaveLength(1)
  expect(container.querySelectorAll('[aria-label^="I already sent"]')).toHaveLength(1)
  await click(buttonNamed(container, 'Mark as sent')!)
  await waitFor(() => container.querySelectorAll('[aria-label^="I already sent"]').length === 2)
  expect(container.textContent).toContain('older value')
  expect(seen.filter((r) => r.url.pathname.endsWith('/dispatch'))).toHaveLength(1)
})

test('Used in shows only a transient Marked as sent status after refetch removes a stale draft, without resurrecting its link or details', async () => {
  let sent = false
  let explainsAfterSent = 0
  const staleUse = {
    useId: 'use:stale-draft',
    targetKind: 'draft' as const,
    targetId: 'draft:noor-1',
    title: 'Materials list',
    usedAt: '2026-11-26T15:00:00Z',
    revisionUsed: 1,
    targetRevision: 4,
    stale: true,
    summary: 'Unsent draft to Noor.',
  }
  const seen = stubTheorem(({ url, body }) => {
    if (url.pathname.includes('/explain/')) {
      if (sent) explainsAfterSent += 1
      return sampleAssessment({ uses: sent ? [] : [staleUse] })
    }
    if (url.pathname === '/api/memory/v1/beliefs')
      return { beliefs: [], activity: [], queryMeta: meta }
    if (url.pathname.endsWith('/history'))
      return { issueKey: ISSUE, episodes: [], receipts: [] }
    if (url.pathname.endsWith('/dispatch')) {
      if (body?.acknowledgeStale !== true)
        return problem(409, 'basis superseded', 'draft_basis_stale')
      sent = true
      return { status: 'marked_sent', basis: 'revoked' }
    }
    return undefined
  })
  const { container } = await open()
  await waitFor(() => buttonNamed(container, 'Used in'))
  await section(container, 'Used in')
  await waitFor(() => buttonNamed(container, 'I already sent it'))
  expect(buttonNamed(container, 'Mark as sent')).toBeUndefined()

  await click(buttonNamed(container, 'I already sent it')!)
  await waitFor(() => explainsAfterSent >= 1)
  // Wait for the refetched empty `uses: []` response to remove the retired row.
  await waitFor(() => !container.textContent.includes('Materials list'))
  expect(seen.filter((r) => r.url.pathname.endsWith('/dispatch'))).toHaveLength(1)
  expect(
    seen.find((r) => r.url.pathname.endsWith('/dispatch'))!.body,
  ).toMatchObject({ acknowledgeStale: true })
  const status = container.querySelector('[role="status"]')
  expect(status?.textContent).toBe('Marked as sent')
  // Server is authoritative for links and uses: nothing from the removed row is resurrected.
  expect(container.querySelectorAll('a[href*="noor-1"]')).toHaveLength(0)
  expect(container.textContent).not.toContain('Materials list')
  expect(container.textContent).not.toContain('Unsent draft to Noor.')
  expect(container.textContent).not.toContain('draft version 4')
  expect(container.textContent).not.toContain('Nothing has used this yet.')
  expect(buttonNamed(container, 'I already sent it')).toBeUndefined()
  expect(buttonNamed(container, 'Mark as sent')).toBeUndefined()

  // A historical cutoff never shows the transient confirmation or resurrects the draft.
  await section(container, 'History')
  await enter(byLabel(container, 'As of')!, '2026-11-01')
  await waitFor(() => container.textContent.includes('no belief existed yet'))
  expect(container.textContent).toContain('Nothing has used this yet.')
  expect(container.textContent).not.toContain('Marked as sent')
  expect(container.querySelectorAll('a[href*="noor-1"]')).toHaveLength(0)

  // Returning to now after leaving the present view does not resurrect the removed row or transient notice.
  await click(buttonNamed(container, 'Back to now')!)
  await waitFor(() => container.querySelector('h2')?.textContent === 'Friday, Dec 4')
  expect(container.textContent).toContain('Nothing has used this yet.')
  expect(container.textContent).not.toContain('Marked as sent')
  expect(container.querySelectorAll('a[href*="noor-1"]')).toHaveLength(0)
})

test('Used in keeps authorized server rows alongside transient Marked as sent when a stale draft disappears, and clears confirmation on close or navigation', async () => {
  let sent = false
  const staleUse = {
    useId: 'use:stale-draft',
    targetKind: 'draft' as const,
    targetId: 'draft:noor-1',
    title: 'Withheld draft',
    usedAt: '2026-11-26T15:00:00Z',
    revisionUsed: 1,
    stale: true,
    summary: 'Secret draft summary.',
  }
  const authorizedReply = {
    useId: 'use:reply-1',
    targetKind: 'response' as const,
    targetId: 'response:1',
    threadId: 'thread-keep',
    usedAt: '2026-11-27T15:00:00Z',
    revisionUsed: 7,
    stale: false,
    summary: 'Authorized chat answer.',
  }
  stubTheorem(({ url }) => {
    if (url.pathname.includes('/explain/'))
      return sampleAssessment({ uses: sent ? [authorizedReply] : [staleUse, authorizedReply] })
    if (url.pathname.endsWith('/threads/thread-keep'))
      return { thread: { threadId: 'thread-keep', title: 'Planning chat' }, messages: [] }
    if (url.pathname.endsWith('/dispatch')) {
      sent = true
      return { status: 'marked_sent', basis: 'revoked' }
    }
    return undefined
  })
  const first = await open()
  await waitFor(() => buttonNamed(first.container, 'Used in'))
  await section(first.container, 'Used in')
  await waitFor(() => buttonNamed(first.container, 'I already sent it'))
  await click(buttonNamed(first.container, 'I already sent it')!)
  await waitFor(() => !first.container.textContent.includes('Withheld draft'))
  expect(first.container.querySelector('[role="status"]')?.textContent).toBe('Marked as sent')
  expect(first.container.textContent).toContain('Authorized chat answer.')
  expect(first.container.querySelector('a[href="/c/thread-keep"]')).not.toBeNull()
  expect(first.container.querySelectorAll('a[href*="noor-1"]')).toHaveLength(0)
  expect(first.container.textContent).not.toContain('Secret draft summary.')

  // Navigating away to another route clears the transient confirmation; returning shows only server state.
  await first.router.navigate({ to: '/index', search: {} })
  await waitFor(() => !first.container.querySelector('aside'))
  await first.router.navigate({
    to: '/index',
    search: { item: `belief:${ISSUE}` },
  })
  await waitFor(() => first.container.textContent.includes('Authorized chat answer.'))
  expect(first.container.textContent).not.toContain('Marked as sent')
  expect(first.container.textContent).not.toContain('Withheld draft')

  // Closing the panel also forgets held state cleanly.
  await click(first.container.querySelector('[aria-label="Close preview"]')!)
  await cleanup()
  const reopened = await open()
  await waitFor(() => buttonNamed(reopened.container, 'Used in'))
  await section(reopened.container, 'Used in')
  await waitFor(() => reopened.container.textContent.includes('Authorized chat answer.'))
  expect(reopened.container.textContent).not.toContain('Marked as sent')
  expect(reopened.container.textContent).not.toContain('Withheld draft')
})

test('Used in keeps authorized server draft rows without duplicating Marked as sent, and never marks a failed dispatch as sent', async () => {
  const currentUse = {
    useId: 'use:current-draft',
    targetKind: 'draft' as const,
    targetId: 'draft:current-1',
    title: 'Current draft',
    usedAt: '2026-11-26T15:00:00Z',
    revisionUsed: 7,
    stale: false,
    summary: 'Current unsent draft.',
  }
  const failingUse = {
    useId: 'use:failing-draft',
    targetKind: 'draft' as const,
    targetId: 'draft:fail-1',
    title: 'Failing draft',
    usedAt: '2026-11-26T15:00:00Z',
    revisionUsed: 1,
    stale: true,
    summary: 'Stale draft whose dispatch fails.',
  }
  stubTheorem(({ url }) => {
    if (url.pathname.includes('/explain/'))
      return sampleAssessment({ uses: [currentUse, failingUse] })
    if (url.pathname.endsWith('/draft%3Acurrent-1/dispatch'))
      return { status: 'marked_sent', basis: 'current' }
    if (url.pathname.endsWith('/draft%3Afail-1/dispatch'))
      return problem(422, 'Dispatch refused by server', 'draft_unavailable')
    return undefined
  })
  const { container } = await open()
  await waitFor(() => buttonNamed(container, 'Used in'))
  await section(container, 'Used in')
  await waitFor(() => buttonNamed(container, 'Mark as sent'))

  await click(buttonNamed(container, 'Mark as sent')!)
  await waitFor(() => container.textContent.includes('Marked as sent'))
  expect(container.querySelectorAll('a[href*="current-1"]')).toHaveLength(1)
  expect(container.querySelectorAll('[role="status"]')).toHaveLength(1)

  await click(buttonNamed(container, 'I already sent it')!)
  await waitFor(() => container.textContent.includes('Dispatch refused by server'))
  expect(buttonNamed(container, 'I already sent it')).toBeDefined()
})

test('Used in honors durable server sent state on cold load alongside a stale draft without offering Mark as sent or duplicating Marked as sent', async () => {
  let staleSent = false
  let explainsAfterSent = 0
  const durablySentUse = {
    useId: 'use:sent-draft',
    targetKind: 'draft' as const,
    targetId: 'draft:sent-1',
    title: 'Already sent draft',
    usedAt: '2026-11-26T15:00:00Z',
    revisionUsed: 7,
    stale: false,
    sent: true,
    summary: 'Draft recorded as sent before reload.',
  }
  const staleUse = {
    useId: 'use:stale-draft',
    targetKind: 'draft' as const,
    targetId: 'draft:stale-1',
    title: 'Outdated draft',
    usedAt: '2026-11-26T14:00:00Z',
    revisionUsed: 1,
    stale: true,
    sent: false,
    summary: 'Unsent draft built on an older value.',
  }
  const seen = stubTheorem(({ url, body }) => {
    if (url.pathname.includes('/explain/')) {
      if (staleSent) explainsAfterSent += 1
      return sampleAssessment({
        uses: staleSent ? [durablySentUse] : [durablySentUse, staleUse],
      })
    }
    if (url.pathname.endsWith('/draft%3Astale-1/dispatch')) {
      if (body?.acknowledgeStale !== true)
        return problem(409, 'basis superseded', 'draft_basis_stale')
      staleSent = true
      return { status: 'marked_sent', basis: 'revoked' }
    }
    return undefined
  })
  const { container } = await open()
  await waitFor(() => buttonNamed(container, 'Used in'))
  await section(container, 'Used in')
  await waitFor(() => container.textContent.includes('Already sent draft'))

  // Cold load shows durable sent state with no Mark as sent button anywhere.
  expect(container.querySelectorAll('a[href*="sent-1"]')).toHaveLength(1)
  expect(container.querySelectorAll('[aria-label^="Mark as sent"]')).toHaveLength(0)
  expect(container.querySelectorAll('[aria-label^="I already sent"]')).toHaveLength(1)
  const initialStatuses = Array.from(container.querySelectorAll('[role="status"]'))
  expect(initialStatuses.map((el) => el.textContent)).toEqual(['Marked as sent'])

  // Marking the stale draft sent and retiring it on refetch does not add a second
  // transient Marked as sent banner alongside the visible durably sent draft.
  await click(buttonNamed(container, 'I already sent it')!)
  await waitFor(() => explainsAfterSent >= 1)
  await waitFor(() => !container.textContent.includes('Outdated draft'))
  expect(seen.filter((r) => r.url.pathname.endsWith('/dispatch'))).toHaveLength(1)
  expect(container.querySelectorAll('a[href*="sent-1"]')).toHaveLength(1)
  expect(container.querySelectorAll('[aria-label^="Mark as sent"]')).toHaveLength(0)
  expect(container.querySelectorAll('[aria-label^="I already sent"]')).toHaveLength(0)
  const afterStatuses = Array.from(container.querySelectorAll('[role="status"]'))
  expect(afterStatuses.map((el) => el.textContent)).toEqual(['Marked as sent'])
})

test('durable server sent state works outside /index routes and hides stale controls when sent is true', async () => {
  const sentStaleUse = {
    useId: 'use:sent-stale',
    targetKind: 'draft' as const,
    targetId: 'draft:sent-stale-1',
    title: 'Sent stale draft',
    usedAt: '2026-11-26T14:00:00Z',
    revisionUsed: 1,
    stale: true,
    sent: true,
    summary: 'Older draft already recorded as sent.',
  }
  const sentCurrentUse = {
    useId: 'use:sent-current',
    targetKind: 'draft' as const,
    targetId: 'draft:sent-current-1',
    title: 'Sent current draft',
    usedAt: '2026-11-26T15:00:00Z',
    revisionUsed: 7,
    stale: false,
    sent: true,
    summary: 'Current draft already recorded as sent.',
  }
  stubTheorem(({ url }) =>
    url.pathname.includes('/explain/')
      ? sampleAssessment({ uses: [sentStaleUse, sentCurrentUse] })
      : undefined,
  )
  const { container } = await mountWithRouter(
    () => memoryPanel(`belief:${ISSUE}`, () => {}, () => {}),
    '/',
  )
  await waitFor(() => buttonNamed(container, 'Used in'))
  await section(container, 'Used in')
  await waitFor(() => container.textContent.includes('Sent stale draft'))

  expect(container.querySelectorAll('a[href*="sent-stale-1"]')).toHaveLength(1)
  expect(container.querySelectorAll('a[href*="sent-current-1"]')).toHaveLength(1)
  expect(container.querySelectorAll('[aria-label^="Mark as sent"]')).toHaveLength(0)
  expect(container.querySelectorAll('[aria-label^="I already sent"]')).toHaveLength(0)
  expect(container.textContent).not.toContain('Out of date')
  expect(container.textContent).not.toContain('If the message is already out')
  const statuses = Array.from(container.querySelectorAll('[role="status"]'))
  expect(statuses.map((el) => el.textContent)).toEqual([
    'Marked as sent',
    'Marked as sent',
  ])
})

test('a draft use says which version of the draft was written from the belief', async () => {
  stubTheorem(({ url }) =>
    url.pathname.includes('/explain/')
      ? sampleAssessment({
          uses: [{ useId: 'use:1', targetKind: 'draft', targetId: 'draft:noor-1', targetRevision: 4, usedAt: '2026-11-26T15:00:00Z', revisionUsed: 1, stale: false, summary: 'Unsent draft.' }],
        })
      : undefined,
  )
  const { container } = await open()
  await waitFor(() => buttonNamed(container, 'Used in'))
  await section(container, 'Used in')
  await waitFor(() => container.textContent.includes('draft version 4'))
})

test('a belief the server no longer has is said to be gone, without its key', async () => {
  stubTheorem(() =>
    problem(404, 'connection not found: user|identity:abc|record', 'not_found'),
  )
  const { container } = await mountWithRouter(
    () => <MemoryIndex />,
    `/index?item=belief:${encodeURIComponent(ISSUE)}`,
  )
  await waitFor(() =>
    container.textContent.includes('That belief is no longer here.'),
  )
  expect(container.textContent).not.toContain('identity:abc')
})

test('an accepted value with no question and no field can still be corrected, and taken back', async () => {
  const seen = stubTheorem(({ url }) =>
    url.pathname.includes('/explain/')
      ? sampleAssessment({ crmFieldRef: null })
      : url.pathname.endsWith('/reviews')
        ? { items: [] }
        : url.pathname.endsWith('/decide')
          ? { receipt: RECEIPT, assessment: sampleAssessment({ crmFieldRef: null, revision: 8 }) }
          : undefined,
  )
  const { container } = await open()
  await waitFor(() => buttonNamed(container, 'Correct'))
  await click(buttonNamed(container, 'Correct')!)
  await enter(byLabel(container, 'Edit belief value') as HTMLInputElement, 'Monday')
  await click(buttonNamed(container, 'Save edit')!)
  await waitFor(() => seen.some((r) => r.url.pathname.endsWith('/decide')))
  expect(seen.find((r) => r.url.pathname.endsWith('/decide'))!.body).toMatchObject({
    action: 'edit',
    effectiveMode: 'correction',
    newValue: 'Monday',
    expectedRevision: 7,
  })
  await waitFor(() => !!buttonNamed(document.body, 'Undo'))
})

test('a value a record holds, or one read as of a past day, offers no correction here', async () => {
  stubTheorem(({ url }) =>
    url.pathname.includes('/explain/')
      ? sampleAssessment()
      : url.pathname.endsWith('/reviews')
        ? { items: [] }
        : undefined,
  )
  const { container } = await open()
  await waitFor(() => container.textContent.includes('Friday, Dec 4'))
  expect(buttonNamed(container, 'Correct')).toBeUndefined()
})

test('Changed on asks what it changed to, and sends both', async () => {
  const seen = stubTheorem(({ url }) =>
    url.pathname.includes('/explain/')
      ? sampleAssessment({ crmFieldRef: null })
      : url.pathname.endsWith('/reviews')
        ? { items: [] }
        : url.pathname.endsWith('/decide')
          ? { receipt: RECEIPT }
        : undefined,
  )
  const { container } = await open()
  await waitFor(() => container.textContent.includes('Friday, Dec 4'))
  await click(byLabel(container, 'More') as HTMLElement)
  await click(
    await waitFor(() =>
      [...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent === 'Changed on…'),
    ),
  )
  await waitFor(() => !!byLabel(document.body, 'Changed on date'))
  const confirm = () => buttonNamed(document.body, 'Changed on') as HTMLButtonElement
  await enter(byLabel(document.body, 'Changed on date') as HTMLInputElement, '2026-12-01')
  expect(confirm().disabled).toBe(true)
  await enter(byLabel(document.body, 'New value') as HTMLInputElement, 'Monday')
  await click(confirm())
  await waitFor(() => seen.some((r) => r.url.pathname.endsWith('/decide')))
  expect(seen.find((r) => r.url.pathname.endsWith('/decide'))!.body).toMatchObject({
    action: 'changed_on',
    effectiveFrom: '2026-12-01',
    effectiveMode: 'rescheduled',
    newValue: 'Monday',
  })
})

test('replies that used a belief are told apart by their time and the chat they were in', async () => {
  const use = { usedAt: '2026-12-27T14:00:00Z', revisionUsed: 2, stale: false, summary: 'A reply was given these records and beliefs.', targetKind: 'response' as const }
  stubTheorem(({ url }) => {
    if (url.pathname.includes('/explain/'))
      return sampleAssessment({
        uses: [
          { ...use, useId: 'u1', targetId: 'r1', threadId: 'thread-a', runId: 'run-a' },
          { ...use, useId: 'u2', targetId: 'r2', threadId: 'thread-b', runId: 'run-b' },
          { ...use, useId: 'u3', targetId: 'r3', threadId: 'thread-b', runId: 'run-c' },
        ],
      })
    if (url.pathname.endsWith('/threads/thread-a'))
      return { thread: { threadId: 'thread-a', title: 'Workshop materials' }, messages: [] }
    if (url.pathname.endsWith('/threads/thread-b'))
      return { thread: { threadId: 'thread-b', title: 'Pricing' }, messages: [] }
    return undefined
  })
  const { container } = await open()
  await waitFor(() => buttonNamed(container, 'Used in'))
  await section(container, 'Used in')
  await waitFor(() => container.textContent.includes('Workshop materials'))
  await waitFor(() => container.textContent.includes('Pricing'))
  const names = (start: string) =>
    [...container.querySelectorAll(`a[aria-label^="${start}"]`)].map((a) => a.getAttribute('aria-label')!)
  for (const start of ['Open the chat', 'Open the run']) {
    expect(names(start)).toHaveLength(3)
    expect(new Set(names(start)).size).toBe(3)
  }
  // The time of day is said, not only the day.
  expect(container.textContent).toMatch(/Dec 27, 2026(,| at) \d{1,2}:\d{2}/)
})

test('a correction being typed survives the panel being drawn again, and Cancel drops it', async () => {
  stubTheorem(({ url }) =>
    url.pathname.includes('/explain/')
      ? sampleAssessment({ crmFieldRef: null })
      : url.pathname.endsWith('/reviews')
        ? { items: [] }
        : undefined,
  )
  const typed = (root: ParentNode) => byLabel(root, 'Edit belief value')
  const first = await open()
  await click(await waitFor(() => buttonNamed(first.container, 'Correct')))
  await enter(typed(first.container)!, 'Monday')
  await cleanup()

  // Another width draws the panel afresh.
  const again = await open()
  await waitFor(() => typed(again.container)?.value === 'Monday')
  await click(buttonNamed(again.container, 'Cancel')!)
  await click(await waitFor(() => buttonNamed(again.container, 'Correct')))
  expect(typed(again.container)!.value).toBe('Friday, Dec 4')
})

test('a belief used in many chats reads only the chats on screen, and says when one is gone', async () => {
  const uses = Array.from({ length: 40 }, (_, n) => ({
    useId: `u${n}`,
    targetKind: 'response' as const,
    targetId: `r${n}`,
    usedAt: '2026-12-27T14:00:00Z',
    revisionUsed: 2,
    stale: false,
    summary: 'A reply was given this.',
    threadId: `thread-${n}`,
  }))
  const seen = stubTheorem(({ url }) => {
    if (url.pathname.includes('/explain/')) return sampleAssessment({ uses })
    if (url.pathname.endsWith('/threads/thread-0')) return problem(404, 'Not found')
    const id = /\/threads\/(thread-\d+)$/.exec(url.pathname)?.[1]
    if (id) return { thread: { threadId: id, title: `Chat ${id}` }, messages: [] }
    return undefined
  })
  const reads = () => seen.filter((r) => /\/threads\/thread-\d+$/.test(r.url.pathname))
  const { container } = await open()
  await click(await waitFor(() => buttonNamed(container, 'Used in')))
  await waitFor(() => container.textContent.includes('Chat thread-1'))
  await waitFor(() => container.textContent.includes('This chat is no longer available.'))
  expect(reads()).toHaveLength(10)
  expect(container.querySelectorAll('a[aria-label^="Open the chat"]')).toHaveLength(9)
  await click(buttonNamed(container, 'Show 10 more')!)
  await waitFor(() => reads().length === 20)
})

test('a Changed on being filled in survives the panel being drawn again', async () => {
  stubTheorem(({ url }) =>
    url.pathname.includes('/explain/')
      ? sampleAssessment({ crmFieldRef: null })
      : url.pathname.endsWith('/reviews')
        ? { items: [] }
        : undefined,
  )
  const first = await open()
  await click(await waitFor(() => byLabel(first.container, 'More') as HTMLElement))
  await click(
    await waitFor(() =>
      [...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent === 'Changed on…'),
    ),
  )
  await enter(await waitFor(() => byLabel(document.body, 'New value') as HTMLInputElement), 'Monday')
  await cleanup()

  await open()
  await waitFor(() => (byLabel(document.body, 'New value'))?.value === 'Monday')
  await click(buttonNamed(document.body, 'Cancel')!)
  await waitFor(() => !byLabel(document.body, 'New value'))
})

test('a correction the belief has moved past offers what was typed and what it says now', async () => {
  let refused = false
  const seen = stubTheorem(({ url }) => {
    if (url.pathname.includes('/explain/'))
      return sampleAssessment({ crmFieldRef: null, ...(refused ? { revision: 9, value: 'Tuesday', displayValue: 'Tuesday' } : {}) })
    if (url.pathname.endsWith('/reviews')) return { items: [] }
    if (url.pathname.endsWith('/decide')) {
      if (refused) return { receipt: RECEIPT }
      refused = true
      return problem(409, 'The belief changed', 'belief_revision_conflict')
    }
    return undefined
  })
  const { container } = await open()
  await click(await waitFor(() => buttonNamed(container, 'Correct')))
  await enter(byLabel(container, 'Edit belief value') as HTMLInputElement, 'Monday')
  await click(buttonNamed(container, 'Save edit')!)
  const typed = await waitFor(() => buttonNamed(container, '“Monday” is right'))
  await waitFor(() => buttonNamed(container, '“Tuesday” is right'))
  await click(typed)
  const decided = () => seen.filter((r) => r.url.pathname.endsWith('/decide'))
  await waitFor(() => decided().length === 2)
  expect(decided()[1]!.body).toMatchObject({ newValue: 'Monday', expectedRevision: 9 })
})

const menuItem = (name: string) =>
  waitFor(() =>
    [...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent === name),
  )

const forgetDialog = () =>
  [...document.querySelectorAll('[role="dialog"]')].find((node) => node.textContent.includes('will erase'))

test('a Forget that conflicts stays open on Refresh and asks again about the new value', async () => {
  let moved = false
  const seen = stubTheorem(({ url }) => {
    if (url.pathname.includes('/explain/'))
      return sampleAssessment(moved ? { revision: 9, value: 'Tuesday', displayValue: 'Tuesday' } : {})
    if (url.pathname.endsWith('/decide')) {
      if (moved) return { receipt: RECEIPT }
      moved = true
      return problem(409, 'The belief changed', 'belief_revision_conflict')
    }
    return undefined
  })
  const decided = () => seen.filter((r) => r.url.pathname.endsWith('/decide'))
  const { container } = await open()
  await click(await waitFor(() => byLabel(container, 'More') as HTMLElement))
  await click(await menuItem('Forget…'))
  const dialog = await waitFor(forgetDialog)
  await click(buttonNamed(dialog, 'Forget')!)
  await waitFor(() => buttonNamed(dialog, 'Refresh'))
  // Nothing can be confirmed until what it says now has been shown.
  expect(dialog.textContent).toContain('“Friday, Dec 4”')
  expect((buttonNamed(dialog, 'Forget') as HTMLButtonElement).disabled).toBe(true)

  await click(buttonNamed(dialog, 'Refresh')!)
  await waitFor(() => forgetDialog()?.textContent.includes('“Tuesday”'))
  expect(decided()).toHaveLength(1)
  expect(forgetDialog()!.textContent).toContain('This changed since you first asked')
  await click(buttonNamed(forgetDialog()!, 'Forget')!)
  await waitFor(() => decided().length === 2)
  expect(decided()[1]!.body).toMatchObject({ action: 'forget', expectedRevision: 9 })
})
