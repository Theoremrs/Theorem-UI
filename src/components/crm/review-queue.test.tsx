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
import { RecordsSection } from './crm-panel'
import { ReviewView, mergeReviewQueue } from './review-view'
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

test('later-only review items appear as optional without claiming consequences, support Edit and Undo, and keep counts consistent', async () => {
  const laterItem = {
    issueKey: 'issue:pkg',
    prompt: 'Do you usually use pnpm for installs?',
    evidenceSummary: 'Seen in 1 session',
    options: ['confirm', 'had_to_use', 'dislike', 'it_depends', 'edit', 'skip'],
    currentAssessment: sampleAssessment({
      issueKey: 'issue:pkg',
      predicate: 'package_manager',
      revision: 1,
      displayValue: 'pnpm',
      epistemicBadge: 'tentative',
      crmFieldRef: undefined,
    }),
  }
  let settled = false
  const seen = stubTheorem(({ url, body }) => {
    if (url.pathname === '/graphql')
      return { data: { dataModel: { objectTypes: [] } } }
    if (url.pathname === '/api/memory/v1/reviews')
      return { items: [], later: settled ? [] : [laterItem] }
    if (url.pathname.endsWith('/explain/issue%3Apkg'))
      return {
        ...laterItem.currentAssessment,
        revision: settled ? 2 : 1,
        displayValue: settled ? 'yarn' : 'pnpm',
        epistemicBadge: settled ? 'you_confirmed' : 'tentative',
      }
    if (url.pathname.endsWith('/decide')) {
      if (body?.action === 'revert') {
        settled = false
        return {
          receipt: receipt({ issueKey: 'issue:pkg', category: 'corrected', summary: 'Undid edit.' }),
          assessment: laterItem.currentAssessment,
          staleDraftIds: [],
        }
      }
      settled = true
      return {
        receipt: receipt({ issueKey: 'issue:pkg', category: 'corrected', summary: 'Updated to yarn.' }),
        assessment: { ...laterItem.currentAssessment, revision: 2, displayValue: 'yarn' },
        staleDraftIds: [],
      }
    }
    return undefined
  })

  const { container } = await mountWithRouter(() => (
    <MemoryIndex view="default:review">
      <RecordsSection />
      <ReviewView />
    </MemoryIndex>
  ))
  await waitFor(() => container.textContent.includes('pnpm'))
  await waitFor(() => container.querySelector('[aria-label="1 to review"]'))
  expect(container.querySelector('[aria-label="1 to review"]')?.textContent).toBe('1')
  expect(container.querySelector('[data-crm-region="view-bar"]')?.textContent).toContain('· 1')
  expect(container.textContent).toContain('Optional')
  expect(container.textContent).toContain('Nothing waiting')
  expect(container.textContent).not.toContain('undefined')
  expect(container.textContent).not.toContain('0 decisions')
  expect(container.textContent).not.toContain('Why now:')

  // Opening the belief in the side panel renders ReviewAnswer (Edit) without Why now or dependency claims.
  await click(buttonNamed(container, laterItem.prompt)!)
  await waitFor(() => buttonNamed(panel(container), 'Edit'))
  expect(panel(container).textContent).toContain('Optional')
  expect(panel(container).textContent).not.toContain('Why now:')
  expect(panel(container).textContent).not.toContain('undefined')
  expect(buttonNamed(panel(container), 'Correct')).toBeUndefined()

  // Editing clears the item from both the table and panel, updates both visible counts, and offers Undo.
  await click(buttonNamed(panel(container), 'Edit')!)
  await enter(byLabel(panel(container), 'Edit belief value')!, 'yarn')
  await click(buttonNamed(panel(container), 'Save edit')!)
  await waitFor(() => container.textContent.includes('Nothing needs your answer'))
  expect(decisions(seen)[0]!.body).toMatchObject({
    action: 'edit',
    newValue: 'yarn',
    effectiveMode: 'correction',
    expectedRevision: 1,
  })
  expect(container.querySelector('[aria-label$="to review"]')).toBeNull()
  expect(container.querySelector('[data-crm-region="view-bar"]')?.textContent).toContain('· 0')
  expect(buttonNamed(panel(container), 'Edit')).toBeUndefined()
  await waitFor(() => buttonNamed(panel(container), 'Correct'))

  // Undo reverts the edit and restores the optional question to Review, sidebar badge, and the panel.
  await click(await waitFor(() => buttonNamed(document.body, 'Undo')))
  await waitFor(() => container.textContent.includes(laterItem.prompt))
  expect(container.querySelector('[aria-label="1 to review"]')?.textContent).toBe('1')
  expect(container.querySelector('[data-crm-region="view-bar"]')?.textContent).toContain('· 1')
  await waitFor(() => buttonNamed(panel(container), 'Edit'))
  expect(decisions(seen)[1]!.body).toMatchObject({
    action: 'revert',
    revertsReceiptId: 'rcpt:1',
    expectedRevision: 2,
  })
})

test('mixed items and later preserve items priority, deduplicate shared issueKeys, handle missing whyNow, and support Skip', async () => {
  const urgentNoWhy = {
    ...item('issue:held', 'Confirm held-context preference?', 2),
    affectedDecisionsCount: 2,
    whyNow: undefined,
  }
  const urgent = {
    ...item('issue:urgent', 'Confirm draft preference?', 3),
    affectedDecisionsCount: 3,
    whyNow: 'Draft waiting',
  }
  const duplicateInLater = {
    issueKey: 'issue:urgent',
    prompt: 'Duplicate later prompt should not appear',
    evidenceSummary: 'Duplicate evidence',
    options: ['confirm', 'skip'],
    currentAssessment: urgent.currentAssessment,
  }
  const optionalLater = {
    issueKey: 'issue:later',
    prompt: 'Settle optional coding style?',
    evidenceSummary: 'Seen once',
    options: ['confirm', 'had_to_use', 'dislike', 'it_depends', 'edit', 'skip'],
    currentAssessment: sampleAssessment({
      issueKey: 'issue:later',
      predicate: 'style:before_commit',
      revision: 1,
      displayValue: 'Run tests',
      epistemicBadge: 'tentative',
      crmFieldRef: undefined,
    }),
  }
  let skippedLater = false
  const seen = stubTheorem(({ url }) => {
    if (url.pathname === '/graphql')
      return { data: { dataModel: { objectTypes: [] } } }
    if (url.pathname === '/api/memory/v1/reviews')
      return {
        items: [urgentNoWhy, urgent],
        later: skippedLater ? [duplicateInLater] : [duplicateInLater, optionalLater],
      }
    if (url.pathname.endsWith('/decide')) {
      skippedLater = true
      return { receipt: receipt({ issueKey: 'issue:later', summary: 'Skipped.' }), staleDraftIds: [] }
    }
    return undefined
  })

  const { container } = await mountWithRouter(() => (
    <MemoryIndex view="default:review">
      <RecordsSection />
      <ReviewView />
    </MemoryIndex>
  ))
  await waitFor(() => container.textContent.includes(optionalLater.prompt))
  await waitFor(() => container.querySelector('[aria-label="3 to review"]'))

  // Deduplicated count is 3 across sidebar badge, view bar, and table rows, with items strictly before later.
  expect(container.querySelector('[aria-label="3 to review"]')?.textContent).toBe('3')
  expect(container.querySelector('[data-crm-region="view-bar"]')?.textContent).toContain('· 3')
  const rows = [...container.querySelectorAll('tbody tr')]
  expect(rows).toHaveLength(3)
  expect(rows[0]!.textContent).toContain(urgentNoWhy.prompt)
  expect(rows[0]!.textContent).toContain('2 decisions')
  expect(rows[0]!.textContent).not.toContain('undefined')
  expect(rows[1]!.textContent).toContain(urgent.prompt)
  expect(rows[1]!.textContent).toContain('3 decisions')
  expect(rows[1]!.textContent).toContain('Draft waiting')
  expect(rows[2]!.textContent).toContain(optionalLater.prompt)
  expect(rows[2]!.textContent).toContain('Optional')
  expect(rows[2]!.textContent).not.toContain('decision')
  expect(container.textContent).not.toContain(duplicateInLater.prompt)
  expect(container.textContent).not.toContain('undefined')

  // Opening an items entry without whyNow omits "Why now:" cleanly.
  await click(buttonNamed(container, urgentNoWhy.prompt)!)
  await waitFor(() => panel(container).textContent.includes(urgentNoWhy.prompt))
  expect(panel(container).textContent).not.toContain('Why now:')
  expect(panel(container).textContent).not.toContain('undefined')

  // Skipping the optional later entry sends action 'skip' and decrements both visible counts to 2.
  await click(container.querySelector(`[aria-label="Other answers to ${optionalLater.prompt}"]`)!)
  await click(
    await waitFor(() =>
      [...document.querySelectorAll('[role="menuitem"]')].find((node) => node.textContent === 'Skip'),
    ),
  )
  await waitFor(() => container.querySelector('[aria-label="2 to review"]')?.textContent === '2')
  expect(container.querySelector('[data-crm-region="view-bar"]')?.textContent).toContain('· 2')
  expect(decisions(seen)[0]!.body).toMatchObject({ action: 'skip', expectedRevision: 1 })
  expect([...container.querySelectorAll('tbody tr')]).toHaveLength(2)
})

test('legacy review responses without a later field continue to render normally', async () => {
  stubTheorem(({ url }) =>
    url.pathname === '/api/memory/v1/reviews'
      ? { items: [item('issue:legacy', 'Legacy review question?')] }
      : undefined,
  )
  expect(
    mergeReviewQueue({ items: [item('issue:legacy', 'Legacy review question?')] }).map(
      (entry) => ({ issueKey: entry.issueKey, optional: Boolean(entry.optional) }),
    ),
  ).toEqual([{ issueKey: 'issue:legacy', optional: false }])
  const { container } = await mountReview()
  await waitFor(() => container.textContent.includes('Legacy review question?'))
  expect(container.querySelector('[data-crm-region="view-bar"]')?.textContent).toContain('· 1')
  expect(container.textContent).toContain('2 decisions')
  expect(container.textContent).toContain('New project')
  expect(container.textContent).not.toContain('Optional')
})
