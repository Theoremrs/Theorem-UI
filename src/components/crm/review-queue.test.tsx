import { onlineManager } from '@tanstack/react-query'
import { act } from 'react'
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { buttonNamed, cleanup, click, waitFor } from '../../../test/blocks/render'
import type { BeliefActivityEntry, ReviewQueueItem } from '@/lib/theorem/memory'
import {
  MemoryIndex,
  byLabel,
  enter,
  mountWithRouter,
  problem,
  sampleAssessment,
  stubTheorem,
} from './memory-test-kit'
import { useExplorations } from './exploration-store'
import type { StubbedRequest } from './memory-test-kit'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
const realFetch = window.fetch

beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))
afterEach(async () => {
  await cleanup()
  window.fetch = realFetch
})

const item = (issueKey: string, prompt: string, revision = 4): ReviewQueueItem => ({
  issueKey,
  prompt,
  evidenceSummary: 'Seen in 12 sessions',
  consequenceScore: 0.9,
  affectedDecisionsCount: 2,
  whyNow: 'New project',
  options: ['confirm', 'had_to_use', 'dislike', 'it_depends', 'skip'],
  currentAssessment: sampleAssessment({
    issueKey,
    revision,
    displayValue: 'C++',
    epistemicBadge: 'tentative',
    // A preference no record field holds.
    crmFieldRef: undefined,
  }),
})

const receipt = (over: Partial<BeliefActivityEntry> = {}): BeliefActivityEntry => ({
  receiptId: 'rcpt:1',
  issueKey: 'issue:cpp',
  holder: 'theorem',
  subjectId: 'person:avery',
  predicate: 'prefers_cpp',
  category: 'learned',
  summary: 'You confirmed C++.',
  recordedAt: '2026-12-25T06:00:00Z',
  staleDraftIds: [],
  affectedCount: 0,
  ...over,
})

const mountReview = (path?: string) =>
  mountWithRouter(() => <MemoryIndex view="default:review" />, path)
const askAt = (question: string) =>
  `/index?item=ask:${useExplorations.getState().start(question)}`
const panel = (container: HTMLElement) =>
  container.querySelector('aside') as HTMLElement
/** Chooses from the panel's own menu, the one place for these. */
async function pickFromPanelMenu(container: HTMLElement, name: string) {
  await click(
    await waitFor(() => panel(container).querySelector('[aria-label="More"]')),
  )
  await click(
    await waitFor(() =>
      [...document.querySelectorAll('[role="menuitem"]')].find(
        (item) => item.textContent === name,
      ),
    ),
  )
}

const dialogSaying = (words: string) =>
  waitFor(() =>
    [...document.querySelectorAll('[role="dialog"]')].find((node) =>
      node.textContent.includes(words),
    ),
  )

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
  await waitFor(() => (container.querySelector('aside') ?? container).textContent.includes('Use my answer'))
}

const decisions = (seen: StubbedRequest[]) =>
  seen.filter((r) => r.url.pathname.endsWith('/decide'))

test('E-05: a failed review list shows the failure, not a quiet day', async () => {
  stubTheorem(({ url }) =>
    url.pathname === '/api/memory/v1/reviews'
      ? problem(500, 'Review service is down')
      : undefined,
  )
  const { container } = await mountReview()
  await waitFor(() => container.querySelector('[role="alert"]'))
  expect(container.textContent).toContain('Review service is down')
  expect(container.textContent).not.toContain('Nothing needs your answer')
})

test('E-05: a refused decision is shown, and a decision carries the belief revision', async () => {
  const seen = stubTheorem(({ url }) =>
    url.pathname === '/api/memory/v1/reviews'
      ? { items: [item('issue:cpp', 'Do you prefer C++?')] }
      : url.pathname.endsWith('/decide')
        ? problem(409, 'stale')
        : undefined,
  )
  const { container } = await mountReview()
  await waitFor(() => buttonNamed(container, 'Yes'))
  await click(buttonNamed(container, 'Yes')!)
  await waitFor(() => container.querySelector('[role="alert"]'))
  expect(decisions(seen)[0]!.body).toMatchObject({ action: 'confirm', expectedRevision: 4 })
  expect(container.querySelector('[role="alert"]')!.textContent).toContain(
    'changed since you read it',
  )
})

test('E-06: Undo sends a revert of that receipt, never a skip or an edit, and clears the receipt only when it worked', async () => {
  let undoFails = true
  const seen = stubTheorem(({ url, body }) => {
    if (url.pathname === '/api/memory/v1/reviews')
      return { items: [item('issue:cpp', 'Do you prefer C++?')] }
    if (url.pathname.endsWith('/decide'))
      return body?.action === 'revert' && undoFails
        ? problem(409, 'receipt_not_revertible')
        : {
            receipt: receipt(),
            assessment: sampleAssessment({ issueKey: 'issue:cpp', revision: 5 }),
            staleDraftIds: [],
          }
    return undefined
  })
  const { container } = await mountReview()
  await waitFor(() => buttonNamed(container, 'Yes'))
  await click(buttonNamed(container, 'Yes')!)
  await waitFor(() => buttonNamed(document.body, 'Undo'))
  expect(container.textContent).not.toContain('rcpt:1')

  await click(buttonNamed(document.body, 'Undo')!)
  await waitFor(() => document.body.textContent.includes('changed since you read it'))
  expect(decisions(seen)[1]!.body).toMatchObject({
    action: 'revert',
    revertsReceiptId: 'rcpt:1',
    expectedRevision: 5,
  })
  expect(buttonNamed(document.body, 'Undo')).toBeDefined()

  undoFails = false
  await click(buttonNamed(document.body, 'Undo')!)
  await waitFor(() => !buttonNamed(document.body, 'Undo'))
  expect(decisions(seen).map((r) => r.body!.action)).toEqual(['confirm', 'revert', 'revert'])
})

test('E-01: "Changed on" needs a date and is sent as a change on that day', async () => {
  const seen = stubTheorem(({ url }) =>
    url.pathname === '/api/memory/v1/reviews'
      ? { items: [item('issue:cpp', 'Do you prefer C++?')] }
      : url.pathname.endsWith('/decide')
        ? { receipt: receipt({ category: 'corrected' }), staleDraftIds: [] }
        : undefined,
  )
  const { container } = await mountReview()
  await openAnswer(container)
  expect(buttonNamed(container, 'Scope & forget…')).toBeUndefined()
  expect(buttonNamed(container, 'Forget')).toBeUndefined()
  await pickFromPanelMenu(container, 'Changed on…')
  const dialog = await dialogSaying('until that day')
  expect(buttonNamed(dialog, 'Changed on')!.disabled).toBe(true)
  await enter(byLabel(dialog, 'Changed on date')!, '2026-12-04')
  // The server takes no change without the value it changed to.
  expect(buttonNamed(dialog, 'Changed on')!.disabled).toBe(true)
  await enter(byLabel(dialog, 'New value')!, 'Rust')
  await click(buttonNamed(dialog, 'Changed on')!)
  await waitFor(() => decisions(seen).length === 1)
  expect(decisions(seen)[0]!.body).toMatchObject({
    action: 'changed_on',
    effectiveFrom: '2026-12-04',
    effectiveMode: 'rescheduled',
    newValue: 'Rust',
    expectedRevision: 4,
  })
})

test('E-05: a batch that fails part way stops, says so and keeps the rest selected', async () => {
  const seen = stubTheorem(({ url }) =>
    url.pathname === '/api/memory/v1/reviews'
      ? { items: [item('issue:a', 'Prefer A?'), item('issue:b', 'Prefer B?')] }
      : url.pathname.includes('issue%3Ab')
        ? problem(422, 'Access revoked')
        : url.pathname.endsWith('/decide')
          ? { receipt: receipt({ issueKey: 'issue:a' }), staleDraftIds: [] }
          : undefined,
  )
  const unhandled: unknown[] = []
  const onRejection = (e: unknown) => unhandled.push(e)
  process.on('unhandledRejection', onRejection)
  const { container } = await mountReview()
  await waitFor(() => container.querySelector('[aria-label="Select Prefer A?"]'))
  await click(container.querySelector('[aria-label="Select Prefer A?"]')!)
  await click(container.querySelector('[aria-label="Select Prefer B?"]')!)
  await click(buttonNamed(container, /Confirm selected/)!)
  await waitFor(() => container.querySelector('[role="alert"]'))
  expect(decisions(seen)).toHaveLength(2)
  expect(container.textContent).toContain('Access revoked')
  expect(buttonNamed(container, /Confirm selected \(1\)/)).toBeDefined()
  await new Promise((r) => setTimeout(r, 20))
  process.off('unhandledRejection', onRejection)
  expect(unhandled).toHaveLength(0)
})

test('a discovery answer shows its interval, gaps, quotes, rivals, experiment and what depends on it', async () => {
  stubTheorem(({ url }) =>
    url.pathname === '/api/memory/v1/reviews'
      ? { items: [] }
      : url.pathname.endsWith('/discovery/query')
        ? {
            answer: 'You mostly review concisely.',
            kind: 'dependency_audit',
            coveredInterval: { start: '2026-11-01', end: '2026-12-01' },
            missingContexts: ['pair sessions'],
            citations: [{ evidenceId: 'E9', quote: 'Keep it short', occurredAt: '2026-11-18' }],
            counterexamples: ['One long design session'],
            rivalExplanations: ['Deadline pressure'],
            suggestedExperiment: 'Ask for a long review once',
            dependentIssues: [{ issueKey: 'issue:x', predicate: 'review_style', outcomeWithoutScope: 'lost_support' }],
          }
        : undefined,
  )
  const { container } = await mountReview(askAt('How do I review?'))
  await waitFor(() => byLabel(container, 'Discovery question'))
  await enter(byLabel(container, 'Discovery question')!, 'How do I review?')
  await click(buttonNamed(container, 'Ask')!)
  await waitFor(() => container.textContent.includes('You mostly review concisely.'))
  for (const words of ['What depends on this', 'Covered: Nov 1, 2026', 'pair sessions', 'Source 1', 'One long design session', 'Deadline pressure', 'Ask for a long review once', 'Lost support'])
    expect(container.textContent).toContain(words)
  // Its sources are chips.
  await click(container.querySelector('[aria-label="Sources"] button')!)
  expect(container.querySelector('blockquote')!.textContent).toContain('Keep it short')
  expect(container.textContent).not.toContain('issue:x')
})

test('nothing is used for suggestions or kept unless the person says so, and Forget says what it cannot promise', async () => {
  const seen = stubTheorem(({ url }) => {
    if (url.pathname === '/api/memory/v1/reviews')
      return { items: [item('issue:a', 'Prefer A?')] }
    if (url.pathname.endsWith('/decide')) return { receipt: receipt(), staleDraftIds: [] }
    if (url.pathname.endsWith('/discovery/query'))
      return { answer: 'No.', kind: 'abstain', missingContexts: [], citations: [], counterexamples: [], rivalExplanations: [] }
    return undefined
  })
  const { container } = await mountReview()
  await waitFor(() => buttonNamed(container, 'Yes'))
  const lastBody = () => decisions(seen).at(-1)!.body!

  await click(buttonNamed(container, 'Yes')!)
  await waitFor(() => decisions(seen).length === 1)
  expect(lastBody().allowPersonalization).toBe(false)
  await openAnswer(container)

  const words = [...panel(container).querySelectorAll('label')].find((label) =>
    label.textContent.includes('Use my answer'),
  )!
  const allow = words.querySelector('[role="checkbox"]')!
  await click(words)
  await waitFor(() => allow.getAttribute('aria-checked') === 'true')
  await click(buttonNamed(panel(container), 'Yes')!)
  await waitFor(() => decisions(seen).length === 2)
  expect(lastBody().allowPersonalization).toBe(true)

  // A batch never opts anything into personalisation.
  await click(container.querySelector('[aria-label="Select Prefer A?"]')!)
  await click(buttonNamed(container, /Confirm selected/)!)
  await waitFor(() => decisions(seen).length === 3)
  expect(lastBody().allowPersonalization).toBe(false)

  // Forget says what it cannot promise before it is done, and offers no Undo.
  expect(document.body.textContent).not.toContain('bring the same statement back')
  await pickFromPanelMenu(container, 'Forget…')
  const dialog = await dialogSaying('bring the same statement back')
  expect(decisions(seen)).toHaveLength(3)
  await click(buttonNamed(dialog, 'Forget')!)
  await waitFor(() => decisions(seen).length === 4)
  expect(lastBody().action).toBe('forget')

  // Asking is temporary unless the person says otherwise.
  await cleanup()
  const asked = await mountReview(askAt('Did I?'))
  await waitFor(() => byLabel(asked.container, 'Discovery question'))
  await click(buttonNamed(asked.container, 'Ask')!)
  await waitFor(() => asked.container.textContent.includes('Not enough evidence'))
  expect(
    seen.find((r) => r.url.pathname.endsWith('/discovery/query'))!.body,
  ).toMatchObject({ temporaryExploration: true })
})

test('an answer picked in the row is sent, and the question leaves the table and the panel together', async () => {
  let answered = false
  const seen = stubTheorem(({ url }) => {
    if (url.pathname === '/api/memory/v1/reviews')
      return { items: answered ? [] : [item('issue:a', 'Prefer A?')] }
    if (url.pathname.endsWith('/decide')) {
      answered = true
      return { receipt: receipt({ issueKey: 'issue:a' }), staleDraftIds: [] }
    }
    return undefined
  })
  const { container } = await mountReview('/index?item=belief:issue%3Aa')
  await waitFor(() => buttonNamed(container.querySelector('aside') ?? container, 'Skip'))
  await click(
    await waitFor(() =>
      container.querySelector('[aria-label="Other answers to Prefer A?"]'),
    ),
  )
  await click(
    await waitFor(() =>
      [...document.querySelectorAll('[role="menuitem"]')].find(
        (node) => node.textContent === 'I dislike it',
      ),
    ),
  )
  await waitFor(() => container.textContent.includes('Nothing needs your answer'))
  expect(decisions(seen)[0]!.body).toMatchObject({ action: 'dislike' })
  expect(buttonNamed(panel(container), 'Skip')).toBeUndefined()
})

test('A13: offline, answers are off and say why, and nothing is sent later', async () => {
  const seen = stubTheorem(({ url }) =>
    url.pathname === '/api/memory/v1/reviews'
      ? { items: [item('issue:a', 'Prefer A?')] }
      : undefined,
  )
  const { container } = await mountReview()
  await waitFor(() => buttonNamed(container, /^Yes/))
  await act(async () => onlineManager.setOnline(false))
  expect(buttonNamed(container, /^Yes/)!.disabled).toBe(true)
  expect(container.textContent).toContain('Answers are off until you reconnect')
  await click(buttonNamed(container, /^Yes/)!)
  await act(async () => onlineManager.setOnline(true))
  await new Promise((resolve) => setTimeout(resolve, 30))
  expect(decisions(seen)).toHaveLength(0)
})

test.each([
  [403, undefined, 1],
  [403, 'csrf_token_refused', 2],
])('A13: a %d with code %s is sent %d time(s)', async (status, code, times) => {
  const seen = stubTheorem(({ url }) =>
    url.pathname === '/api/memory/v1/reviews'
      ? { items: [item('issue:a', 'Prefer A?')] }
      : url.pathname.endsWith('/decide')
        ? problem(status, 'Refused here', code)
        : undefined,
  )
  const { container } = await mountReview()
  await click(await waitFor(() => buttonNamed(container, /^Yes/)))
  await waitFor(() => container.querySelector('[role="alert"]'))
  expect(decisions(seen)).toHaveLength(times)
})

test('A13: a refused answer is said on its own row, with a way to read it again', async () => {
  let reads = 0
  stubTheorem(({ url }) => {
    if (url.pathname === '/api/memory/v1/reviews') {
      reads += 1
      return { items: [item('issue:a', 'Prefer A?'), item('issue:b', 'Prefer B?')] }
    }
    return url.pathname.endsWith('/decide')
      ? problem(409, 'revision_conflict', 'stale_revision')
      : undefined
  })
  const { container } = await mountReview()
  await waitFor(() => container.querySelector('[aria-label="Select Prefer B?"]'))
  const rowOf = (name: string) =>
    container.querySelector(`[aria-label="Select ${name}"]`)!.closest('tr')!
  await click(rowOf('Prefer B?').querySelector('[aria-label="Yes: Prefer B?"]')!)
  await waitFor(() => rowOf('Prefer B?').querySelector('[role="alert"]'))
  expect(rowOf('Prefer B?').textContent).toContain('This changed since you read it')
  expect(rowOf('Prefer A?').querySelector('[role="alert"]')).toBeNull()
  const before = reads
  await click(buttonNamed(rowOf('Prefer B?'), 'Refresh')!)
  await waitFor(() => reads > before)
})

test('C: a fact about a person is never answered with "I had to use it"; a habit can be', async () => {
  const habit = { ...item('issue:cpp', 'Do you prefer C++?'), options: ['confirm', 'had_to_use', 'dislike', 'it_depends', 'edit', 'skip'] }
  const fact = {
    ...habit,
    issueKey: 'issue:role',
    prompt: 'Does Noor run the glaze workshop?',
    currentAssessment: sampleAssessment({ issueKey: 'issue:role', predicate: 'role', displayValue: 'Runs the glaze workshop' }),
  }
  stubTheorem(({ url }) =>
    url.pathname === '/api/memory/v1/reviews' ? { items: [habit, fact] } : undefined,
  )
  const { container } = await mountReview()
  const offered = async (prompt: string) => {
    await click(await waitFor(() => container.querySelector(`[aria-label="Other answers to ${prompt}"]`)))
    await waitFor(() => document.querySelector('[role="menuitem"]'))
    const words = [...document.querySelectorAll('[role="menuitem"]')].map((node) => node.textContent)
    await act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await waitFor(() => !document.querySelector('[role="menuitem"]'))
    return words
  }
  expect(await offered(habit.prompt)).toEqual(['I had to use it', 'I dislike it', 'It depends', 'Skip', 'More choices…'])
  expect(await offered(fact.prompt)).toEqual(['Correct role', 'I’m not sure', 'Skip', 'More choices…'])
})

test('a question the server could not answer is said in plain words and kept', async () => {
  stubTheorem(({ url }) =>
    url.pathname.endsWith('/discovery/query')
      ? Response.json(
          {
            title: 'The question could not be answered',
            status: 503,
            code: 'discovery_unavailable',
            detail: 'extraction_failed: head standin $.additionalProperties',
          },
          { status: 503 },
        )
      : undefined,
  )
  const { container } = await mountWithRouter(
    () => <MemoryIndex />,
    `/index?item=ask:${useExplorations.getState().start('How do I review?')}`,
  )
  await waitFor(() => byLabel(container, 'Discovery question'))
  await click(buttonNamed(container, 'Ask')!)
  await waitFor(() =>
    container.textContent.includes('Theorem could not answer this just now.'),
  )
  expect(container.textContent).not.toContain('extraction_failed')
  expect((byLabel(container, 'Discovery question') as HTMLInputElement).value)
    .toBe('How do I review?')
})
