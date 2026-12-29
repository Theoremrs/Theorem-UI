import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router'
import { cleanup, click, render } from '../../../test/blocks/render'
import type { DelegationPart, ReviewPart } from '@/lib/theorem/delegations'
import { DelegationBody, ReviewCard } from './delegation-parts'

afterEach(cleanup)

const failure = 'agent_iteration_limit: worker reached its step limit before publishing an App'
// The machine code the backend leads with stays out of the card.
const shown = 'Worker reached its step limit before publishing an App'
function work(problem?: string): DelegationPart {
  return {
    delegationId: 'work-test', parentRunId: 'parent', childRunId: 'child',
    roleId: 'code.implementer', roleLabel: 'App builder', model: 'provider/model',
    state: 'failed', objective: 'Build a durable App', fileScope: [], criteria: [],
    intent: { intentId: 'intent', revision: 1 }, updatedAtMs: 1, problem,
    receipt: {
      terminal: { kind: 'failed', code: 'agent_iteration_limit', message: failure },
      changes: [], checks: [], commandCount: 0, contentHash: 'test-receipt',
      reported: { summary: 'Built a self-contained App in the workspace.', completedCriteria: [], skipped: [], deviations: [], assumptions: [], unresolved: [] },
    },
  }
}

async function view(delegation: DelegationPart, detailed = false) {
  const route = createRootRoute({ component: () => <DelegationBody delegation={delegation} detailed={detailed} /> })
  const router = createRouter({ routeTree: route, history: createMemoryHistory({ initialEntries: ['/'] }) })
  await router.load()
  // The card's Open changes resolves the active project's workspace, a query
  // the app's router always provides a client for (setupRouterSsrQueryIntegration).
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

test('a failed worker shows its authoritative failure before its optimistic report', async () => {
  const { container } = await view(work())
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(shown)
  expect(container.textContent).not.toContain('agent_iteration_limit')
  expect(container.textContent.indexOf(shown)).toBeLessThan(container.textContent.indexOf('Built a self-contained App'))
  expect(container.textContent).toContain('Built a self-contained App')
})

test('worker and interpretation failures both remain visible without duplicate alerts', async () => {
  const first = await view(work('The result could not be interpreted.'))
  expect([...first.container.querySelectorAll('[role="alert"]')].map((node) => node.textContent)).toEqual([
    shown, 'Follow-up failed: The result could not be interpreted.',
  ])
  await cleanup()
  const repeated = await view(work(failure))
  expect(repeated.container.querySelectorAll('[role="alert"]')).toHaveLength(1)
  expect(repeated.container.querySelector('[role="alert"]')?.textContent).toBe(shown)
})

test('completed work does not invent a failure', async () => {
  const completed = work()
  completed.state = 'published'
  completed.receipt!.terminal = { kind: 'completed' }
  const { container } = await view(completed)
  expect(container.querySelector('[role="alert"]')).toBeNull()
  expect(container.textContent).toContain('Ready')
})

test('queued work remains visible before a receipt exists', async () => {
  const pending = work()
  pending.state = 'admitted'
  delete pending.receipt
  const { container } = await view(pending)
  expect(container.querySelector('[role="alert"]')).toBeNull()
  expect(container.textContent).toContain('Queued')
})

// The worker and the later conversation-lead assessment are separate outcomes.
test('a ready App labels a failed follow-up without declaring the build failed', async () => {
  const completed = work('agent_service_request_rejected: The service rejected the follow-up.')
  completed.state = 'published'
  completed.receipt!.terminal = { kind: 'completed' }
  const { container } = await view(completed)
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(
    'Follow-up failed: The service rejected the follow-up.',
  )
  expect(container.textContent).toContain('Ready')
  expect(container.textContent).toContain('Built a self-contained App')
  expect(container.querySelectorAll('[role="alert"]').length).toBe(1)
})

test('the card in the conversation keeps backend bookkeeping out of sight', async () => {
  const done = work()
  done.state = 'published'
  done.model = 'openrouter/minimax/minimax-m3'
  done.objective = 'Build a habit tracker App (documentId note:8183258f7f2db3a1c9e0) and keep it offline.'
  done.criteria = ['Build a habit tracker App (documentId note:8183258f7f2db3a1c9e0) and keep it offline.', 'Works offline']
  done.receipt!.terminal = { kind: 'completed' }
  done.receipt!.usage = { promptTokens: 15_000, completionTokens: 976 }
  done.receipt!.changes = [{ path: 'app.html', change: 'add', binary: false, admission: { state: 'admitted' } }]
  const { container } = await view(done)
  const text = container.textContent
  expect(text).toContain('Build a habit tracker App and keep it offline.')
  expect(text).not.toContain('documentId')
  expect(text).not.toContain('8183258f')
  expect(text).not.toContain('minimax-m3')
  expect(text).not.toContain('tokens')
  expect(text).not.toContain('commands')
  expect(text).not.toContain('Admitted')
  expect(text).toContain('Works offline')
  // The criterion that only restates the objective is dropped.
  expect(text.split('habit tracker').length).toBe(2)
})

test('the dock panel keeps the run details the card leaves out', async () => {
  const done = work()
  done.state = 'published'
  done.model = 'openrouter/minimax/minimax-m3'
  done.receipt!.terminal = { kind: 'completed' }
  done.receipt!.usage = { promptTokens: 15_000, completionTokens: 976 }
  const { container } = await view(done, true)
  expect(container.textContent).toContain('minimax-m3')
  expect(container.textContent).toContain('15,976 tokens')
})

test('a reviewed delegation without a verdict reads as reviewed', async () => {
  const reviewed = work()
  reviewed.state = 'reviewed'
  reviewed.receipt!.terminal = { kind: 'completed' }
  const { container } = await view(reviewed)
  expect(container.textContent).toContain('Reviewed')
  expect(container.textContent).not.toContain('Discussed')
})

function reviewPart(overrides?: Partial<ReviewPart>): ReviewPart {
  return {
    reviewId: 'rev-test',
    intent: { intentId: 'intent-1', revision: 1 },
    intentOutcome: 'accepted',
    verdicts: [
      {
        delegationId: '11111111-2222-4333-8444-555555555555',
        verdict: 'accept',
        rationale: 'Checks passed.',
        roleLabel: 'Code implementer',
      },
      {
        delegationId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
        verdict: 'accept',
        rationale: 'Updated docs.',
      },
    ],
    admissions: [],
    summary: 'Changes verified and accepted.',
    reviewerRole: 'front',
    decidedAtMs: 42,
    ...overrides,
  }
}

async function renderReview(data: unknown) {
  return render(
    <ReviewCard
      type="data"
      name="theorem-review"
      data={data}
      status={{ type: 'complete' }}
    />,
  )
}

test('ReviewCard omits uncommitted notice and section when notCommitted is absent or empty', async () => {
  for (const notCommitted of [undefined, []]) {
    const { container } = await renderReview(reviewPart({ notCommitted }))
    expect(container.textContent).toContain('Intent accepted')
    expect(
      container.querySelector('[data-slot="theorem-review-uncommitted-notice"]'),
    ).toBeNull()
    expect(container.textContent).not.toContain('without a commit')

    const trigger = container.querySelector('[data-slot="collapsible-trigger"]')
    expect(trigger).not.toBeNull()
    await click(trigger!)
    expect(container.textContent).not.toContain('Not committed')
    await cleanup()
  }
})

test('ReviewCard surfaces uncommitted changes while collapsed and details sanitized reasons when expanded', async () => {
  const labeledId = '11111111-2222-4333-8444-555555555555'
  const unlabeledId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
  const { container } = await renderReview(
    reviewPart({
      notCommitted: [
        {
          delegationId: labeledId,
          reason: 'Pre-commit hook failed:\u001b[31m lint error\u001b[0m',
        },
        {
          delegationId: unlabeledId,
          reason: 'Commit blocked by \u202Espoofed\u2066 hook\nexit 1',
        },
      ],
    }),
  )

  const notice = container.querySelector(
    '[data-slot="theorem-review-uncommitted-notice"]',
  )
  expect(notice?.textContent).toBe('Changes kept on disk without a commit')
  expect(container.textContent).toContain('Intent accepted')
  expect(container.textContent).not.toContain(labeledId)
  expect(container.textContent).not.toContain(unlabeledId)

  const trigger = container.querySelector('[data-slot="collapsible-trigger"]')
  expect(trigger).not.toBeNull()
  await click(trigger!)

  const sectionHeadings = [...container.querySelectorAll('h4')].map(
    (heading) => heading.textContent,
  )
  expect(sectionHeadings).toContain('Not committed')

  const expandedText = container.textContent
  expect(expandedText.replace(/\s+/g, ' ')).toContain(
    "These changes are still in this run's working copy on the server, but they are not in a commit. Commit them there, or ask whoever runs the server to.",
  )
  expect(expandedText).toContain(
    'Code implementer: Pre-commit hook failed:⟨U+001B⟩[31m lint error⟨U+001B⟩[0m',
  )
  expect(expandedText).toContain(
    'Commit blocked by ⟨U+202E⟩spoofed⟨U+2066⟩ hook\nexit 1',
  )
  expect(expandedText).not.toContain(labeledId)
  expect(expandedText).not.toContain(unlabeledId)
  expect(expandedText).not.toMatch(/(?!\n)[\p{Cc}\p{Cf}]/u)
})

test('ReviewCard ignores malformed notCommitted payloads at runtime', async () => {
  const { container } = await renderReview({
    ...reviewPart(),
    notCommitted: 'malformed',
  })
  expect(container.textContent).toContain('Intent accepted')
  expect(
    container.querySelector('[data-slot="theorem-review-uncommitted-notice"]'),
  ).toBeNull()
})

const oneId = '11111111-2222-4333-8444-555555555555'
const otherId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'

/** An opened review card whose uncommitted entries carry these `paths`. */
async function renderKept(...paths: unknown[]) {
  const { container } = await renderReview({
    ...reviewPart(),
    verdicts: [oneId, otherId].map((delegationId) => ({
      delegationId,
      verdict: 'accept',
      roleLabel: 'Code implementer',
    })),
    notCommitted: paths.map((files, index) => ({
      delegationId: index === 0 ? oneId : otherId,
      reason: 'Hook exited 1',
      paths: files,
    })),
  })
  await click(container.querySelector('[data-slot="collapsible-trigger"]')!)
  return container
}

const files = (root: ParentNode) =>
  [...root.querySelectorAll('code')].map((code) => code.textContent)

const named = (count: number) =>
  Array.from({ length: count }, (_, index) => `src/file-${index + 1}.ts`)

const button = (root: ParentNode, words: RegExp) =>
  [...root.querySelectorAll('button')].find((found) =>
    words.test(found.textContent),
  )

test.each([
  ['absent', undefined],
  ['empty', []],
  ['a string', 'src/a.ts'],
  ['an object', { length: 3 }],
  ['not strings', [1, null, {}, ['a'], '', '   ', '\t']],
])('ReviewCard names no files when paths is %s', async (_, paths) => {
  const container = await renderKept(paths)
  expect(container.textContent).toContain('Code implementer: Hook exited 1')
  expect(files(container)).toEqual([])
  expect(button(container, /files?$/)).toBeUndefined()
})

test('ReviewCard names one file with nothing more to ask for', async () => {
  const container = await renderKept(['src/app.ts'])
  expect(files(container)).toEqual(['src/app.ts'])
  expect(button(container, /files?$/)).toBeUndefined()
})

test('ReviewCard shows three of 50 files until asked for the rest', async () => {
  const container = await renderKept(named(50))
  expect(files(container)).toEqual(named(3))
  const more = button(container, /^Show 47 more files$/)!
  expect(more.getAttribute('aria-expanded')).toBe('false')
  await click(more)
  expect(files(container)).toEqual(named(50))
  expect(container.textContent).not.toContain('not listed')
  const fewer = button(container, /^Show fewer files$/)!
  expect(fewer.getAttribute('aria-expanded')).toBe('true')
  const controls = fewer.getAttribute('aria-controls')
  expect(controls).not.toBeNull()
  expect(
    container.querySelector(`[id="${controls ?? ''}"]`)?.textContent,
  ).toContain('src/file-4.ts')
  await click(fewer)
  expect(files(container)).toEqual(named(3))
})

test('ReviewCard says one more file, and lists no more than 50', async () => {
  const four = await renderKept(named(4))
  expect(button(four, /^Show 1 more file$/)).toBeDefined()
  await cleanup()

  const many = await renderKept(named(60))
  await click(button(many, /^Show 47 more files$/)!)
  expect(files(many)).toEqual(named(50))
  expect(many.textContent).toContain('10 more not listed.')
})

test('ReviewCard keeps both ends of a very long path', async () => {
  const long = `start/${'folder/'.repeat(2000)}end.ts`
  const whole = `${'a'.repeat(995)}/b.ts`
  const container = await renderKept([long, whole])
  const [cut, kept] = files(container)
  expect(cut).toHaveLength(1001)
  expect(cut!.startsWith('start/folder/')).toBe(true)
  expect(cut!.endsWith('/folder/end.ts')).toBe(true)
  expect(kept).toBe(whole)
})

test('ReviewCard tells two workers with the same role apart by file', async () => {
  const container = await renderKept(['api/routes.py'], ['web/panel.tsx', 7])
  const entries = [...container.querySelectorAll('li')].filter((item) =>
    item.textContent.startsWith('Code implementer: Hook'),
  )
  expect(entries.map(files)).toEqual([['api/routes.py'], ['web/panel.tsx']])
})

test('ReviewCard shows control, tab, and bidi characters in a path', async () => {
  const container = await renderKept(['a\u202Egnp.exe\nb\tc'])
  expect(files(container)).toEqual(['a⟨U+202E⟩gnp.exe⟨U+000A⟩b⟨U+0009⟩c'])
})

test('ReviewCard keeps one bulleted list, moves focus on keyboard open, and names each worker when several exist', async () => {
  const { container } = await renderReview({
    ...reviewPart(),
    verdicts: [
      {
        delegationId: oneId,
        verdict: 'accept',
        roleLabel: 'Code implementer',
      },
      {
        delegationId: otherId,
        verdict: 'accept',
        roleLabel: 'Test writer',
      },
    ],
    notCommitted: [
      { delegationId: oneId, reason: 'Hook exited 1', paths: named(5) },
      { delegationId: otherId, reason: 'Hook exited 1', paths: named(4) },
    ],
  })
  await click(container.querySelector('[data-slot="collapsible-trigger"]')!)

  const firstEntry = [...container.querySelectorAll('li')].find((item) =>
    item.textContent.startsWith('Code implementer: Hook'),
  )!
  const firstList = firstEntry.querySelector('ul')!
  expect(firstList.className).toContain('list-disc')
  expect(firstList.className).toContain('pl-4')

  const moreFirst = button(firstEntry, /^Show 2 more files$/)!
  expect(moreFirst.getAttribute('aria-label')).toBe(
    'Show 2 more files for Code implementer',
  )
  const secondEntry = [...container.querySelectorAll('li')].find((item) =>
    item.textContent.startsWith('Test writer: Hook'),
  )!
  const moreSecond = button(secondEntry, /^Show 1 more file$/)!
  expect(moreSecond.getAttribute('aria-label')).toBe(
    'Show 1 more file for Test writer',
  )

  // Keyboard/screen-reader activation (detail === 0) moves focus to the first
  // newly revealed file inside the same single <ul>.
  await click(moreFirst)
  expect(firstEntry.querySelectorAll('ul')).toHaveLength(1)
  expect(document.activeElement?.textContent).toBe('src/file-4.ts')
  expect(moreFirst.getAttribute('aria-label')).toBe(
    'Show fewer files for Code implementer',
  )

  // Pointer activation (detail === 1) opens without stealing focus to the list item.
  moreSecond.focus()
  await act(async () => {
    moreSecond.dispatchEvent(
      new MouseEvent('click', { bubbles: true, detail: 1 }),
    )
  })
  expect(files(secondEntry)).toEqual(named(4))
  expect(document.activeElement === moreSecond).toBe(true)
})

test('ReviewCard cuts long paths between drawn characters without splitting joined emojis or keycaps', async () => {
  const emojiBoundary = `${'a'.repeat(499)}🔥${'b'.repeat(600)}`
  const zwjStart = `${'a'.repeat(498)}👨‍👩‍👧${'b'.repeat(600)}`
  const zwjEnd = `${'a'.repeat(600)}👨‍👩‍👧${'b'.repeat(498)}`
  const keycap = `${'a'.repeat(498)}1\uFE0F\u20E3${'b'.repeat(600)}`
  const container = await renderKept([emojiBoundary, zwjStart, zwjEnd, keycap])
  await click(button(container, /^Show 1 more file$/)!)
  const [cutEmoji, cutStart, cutEnd, cutKeycap] = files(container)
  expect(() => encodeURIComponent(cutEmoji!)).not.toThrow()
  expect(cutEmoji!.startsWith(`${'a'.repeat(499)}🔥…`)).toBe(true)
  expect(cutEmoji!.endsWith('b'.repeat(500))).toBe(true)

  for (const cut of [cutStart!, cutEnd!, cutKeycap!]) {
    expect(cut).not.toContain('⟨U+200D⟩')
    expect(cut).not.toContain('⟨U+FE0F⟩')
  }
  expect(cutStart!.startsWith(`${'a'.repeat(498)}👨‍👩‍👧b…`)).toBe(true)
  expect(cutEnd!.endsWith(`…a👨‍👩‍👧${'b'.repeat(498)}`)).toBe(true)
  expect(cutKeycap!.startsWith(`${'a'.repeat(498)}1\uFE0F\u20E3b…`)).toBe(true)
})

test('ReviewCard bounds oversized single-cluster paths by drawn units while keeping ordinary emoji paths whole', async () => {
  const combining = `a${'\u0301'.repeat(5_000)}`
  const selectors = `a${'\uFE0F\uFE0E'.repeat(2_000)}`
  const asymmetricShort = `a${'\u0301'.repeat(2_000)}\u0302\u0303`
  const asymmetricLong = `a${'\u0301'.repeat(5_000)}\u0302\u0303`
  const ordinary = 'src/🔥/👨‍👩‍👧/file.ts'
  const container = await renderKept([
    combining,
    selectors,
    asymmetricShort,
    asymmetricLong,
    ordinary,
  ])
  await click(button(container, /^Show 2 more files$/)!)
  const [cutCombining, cutSelectors, cutAsymShort, cutAsymLong, keptOrdinary] =
    files(container)

  expect(cutCombining).toContain('…')
  expect(cutCombining!.length).toBeLessThanOrEqual(2_001)
  expect(() => encodeURIComponent(cutCombining!)).not.toThrow()

  expect(cutSelectors).toContain('…')
  expect(cutSelectors!.length).toBeLessThanOrEqual(2_001)
  expect(() => encodeURIComponent(cutSelectors!)).not.toThrow()

  expect(cutAsymShort).toContain('…')
  expect(cutAsymShort!.endsWith('\u0302\u0303')).toBe(true)
  expect(cutAsymLong).toContain('…')
  expect(cutAsymLong!.endsWith('\u0302\u0303')).toBe(true)

  expect(keptOrdinary).toBe(ordinary)
})

test('ReviewCard slices 1 MB paths before segmenting and guards slice boundaries', async () => {
  const oneMbOrdinary = `${'a/'.repeat(500_000)}file.ts`
  const oneMbSelectors = `a${'\uFE0F\uFE0E'.repeat(500_000)}`
  const surrogateHead = `a${'\u{E0100}'.repeat(3_000)}`
  const surrogateTail = `${'\u{E0100}'.repeat(3_000)}\u0301`

  const origSegment = Intl.Segmenter.prototype.segment
  const segmentedInputs: string[] = []
  Intl.Segmenter.prototype.segment = function (input: string) {
    segmentedInputs.push(input)
    return origSegment.call(this, input)
  }
  let bigFiles: string[]
  try {
    const container = await renderKept([
      oneMbOrdinary,
      oneMbSelectors,
      surrogateHead,
      surrogateTail,
    ])
    await click(button(container, /^Show 1 more file$/)!)
    bigFiles = files(container)
  } finally {
    Intl.Segmenter.prototype.segment = origSegment
  }

  expect(segmentedInputs.length).toBeGreaterThan(0)
  for (const input of segmentedInputs) {
    expect(input.length).toBeLessThanOrEqual(2_000)
    expect(() => encodeURIComponent(input)).not.toThrow()
  }
  expect(
    segmentedInputs.reduce((sum, input) => sum + input.length, 0),
  ).toBeLessThanOrEqual(32_000)

  const [cutOrdinary, cutOneMbSelectors, shownSurrHead, shownSurrTail] =
    bigFiles
  expect(cutOrdinary).toHaveLength(1_001)
  expect(cutOrdinary!.startsWith('a/a/')).toBe(true)
  expect(cutOrdinary!.endsWith('/file.ts')).toBe(true)
  expect(cutOneMbSelectors).toContain('…')
  expect(cutOneMbSelectors!.length).toBeLessThanOrEqual(2_001)
  expect(() => encodeURIComponent(cutOneMbSelectors!)).not.toThrow()
  for (const surr of [shownSurrHead!, shownSurrTail!]) {
    expect(() => encodeURIComponent(surr)).not.toThrow()
    expect(surr).not.toContain('⟨U+DB40⟩')
    expect(surr).not.toContain('⟨U+DD00⟩')
  }
  await cleanup()

  // Paths between 1,000 and the slice bound that draw short stay whole,
  // slice boundaries never leave lone marks/joiners on the ellipsis, and cut
  // hidden-character runs keep an ellipsis instead of reporting a slice count
  // as the whole run.
  const wholeEmoji = `${'🔥'.repeat(500)}${'a'.repeat(500)}`
  const wholeCoalesced = `a${'\uFE0F'.repeat(3_000)}`
  const tailCombiningCut = `${'x'.repeat(3_000)}e${'\u0301'.repeat(500)}a${'\uFE0F'.repeat(1_499)}`
  const tailJoinerCut = `${'x'.repeat(3_000)}👨\u200D👩\u200D👧a${'\uFE0F'.repeat(1_993)}`
  const headJoinerCut = `a${'\uFE0F'.repeat(1_996)}👨\u200D👩\u200D👧${'z'.repeat(3_000)}`
  const giantZwsp = '\u200B'.repeat(10_000)
  const giantSelector = `a${'\uFE0F'.repeat(10_000)}`
  const middleSelector = `src/${'\uFE0F'.repeat(10_000)}/file.ts`

  const boundary = await renderKept([
    wholeEmoji,
    wholeCoalesced,
    tailCombiningCut,
    tailJoinerCut,
    headJoinerCut,
    giantZwsp,
    giantSelector,
    middleSelector,
  ])
  await click(button(boundary, /^Show 5 more files$/)!)
  const [
    shownWholeEmoji,
    shownWholeCoalesced,
    shownTailComb,
    shownTailJoiner,
    shownHeadJoiner,
    shownGiantZwsp,
    shownGiantSelector,
    shownMiddleSelector,
  ] = files(boundary)

  expect(shownWholeEmoji).toBe(wholeEmoji)
  expect(shownWholeCoalesced).toBe('a⟨U+FE0F ×3000⟩')

  expect(shownTailComb!.endsWith('…a⟨U+FE0F ×1499⟩')).toBe(true)
  expect(shownTailComb).not.toContain('…\u0301')
  expect(shownTailJoiner!.endsWith('…👩\u200D👧a⟨U+FE0F ×1993⟩')).toBe(true)
  expect(shownTailJoiner).not.toContain('…⟨U+200D⟩')
  expect(shownHeadJoiner!.startsWith('a⟨U+FE0F ×1996⟩…')).toBe(true)
  expect(shownHeadJoiner).not.toContain('⟨U+200D⟩…')

  expect(shownGiantZwsp).toBe('⟨U+200B ×125⟩…⟨U+200B ×125⟩')
  expect(shownGiantSelector).toContain('…')
  expect(shownMiddleSelector).toBe('src…/file.ts')
})

test('ReviewCard replaces a blank hook reason with plain text, spells out Unicode whitespace, and keeps files listed', async () => {
  const { container } = await renderReview({
    ...reviewPart(),
    verdicts: [
      { delegationId: oneId, verdict: 'accept', roleLabel: 'Code implementer' },
      { delegationId: otherId, verdict: 'accept', roleLabel: 'Test writer' },
    ],
    notCommitted: [
      { delegationId: oneId, reason: '\n\n\n', paths: ['src/one.ts'] },
      { delegationId: otherId, reason: '\t   \t', paths: ['src/two.ts'] },
      { delegationId: oneId, reason: '\uFEFF', paths: ['src/three.ts'] },
      { delegationId: otherId, reason: '\u00A0', paths: ['src/four.ts'] },
    ],
  })
  await click(container.querySelector('[data-slot="collapsible-trigger"]')!)
  const blankEntries = [...container.querySelectorAll('li')].filter((item) =>
    item.textContent.includes('No reason given.'),
  )
  expect(blankEntries).toHaveLength(2)
  expect(blankEntries.map(files)).toEqual([['src/one.ts'], ['src/two.ts']])
  expect(container.textContent).toContain('⟨U+FEFF⟩')
  expect(container.textContent).toContain('⟨U+00A0⟩')
})

test('ReviewCard spells out line breaks, tabs, and direction marks in a worker label and its button name', async () => {
  const { container } = await renderReview({
    ...reviewPart(),
    verdicts: [
      {
        delegationId: oneId,
        verdict: 'accept',
        roleLabel: 'Code\nimplementer\t\u202E',
      },
      { delegationId: otherId, verdict: 'accept', roleLabel: 'Test writer' },
    ],
    notCommitted: [
      { delegationId: oneId, reason: 'Hook exited 1', paths: named(5) },
      { delegationId: otherId, reason: 'Hook exited 1', paths: named(4) },
    ],
  })
  await click(container.querySelector('[data-slot="collapsible-trigger"]')!)
  const cleanLabel = 'Code⟨U+000A⟩implementer⟨U+0009⟩⟨U+202E⟩'
  const entry = [...container.querySelectorAll('li')].find((item) =>
    item.textContent.startsWith(`${cleanLabel}: Hook`),
  )!
  expect(entry).toBeDefined()
  const more = button(entry, /^Show 2 more files$/)!
  expect(more.getAttribute('aria-label')).toBe(
    `Show 2 more files for ${cleanLabel}`,
  )
})
