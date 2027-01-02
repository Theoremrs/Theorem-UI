import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import {
  buttonNamed,
  cleanup,
  click,
  waitFor,
} from '../../../test/blocks/render'
import {
  MemoryIndex,
  mountWithRouter,
  sampleAssessment,
  stubTheorem,
} from './memory-test-kit'
import { releaseAll } from './held-state'
import { clearReceipts } from './review-decisions'
import type { StubbedRequest } from './memory-test-kit'
import type { ReviewQueueItem } from '@/lib/theorem/memory'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
const realFetch = window.fetch

beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))
afterEach(async () => {
  clearReceipts()
  await cleanup()
  window.fetch = realFetch
  releaseAll()
})

const item = (
  issueKey: string,
  prompt: string,
  answer?: NonNullable<ReviewQueueItem['request']>['answer'],
): ReviewQueueItem => ({
  issueKey,
  prompt,
  evidenceSummary: 'Seen in 12 sessions',
  consequenceScore: 0.9,
  affectedDecisionsCount: 2,
  whyNow: answer ? 'An agent asked for this.' : 'New project',
  options: answer ? [answer.action, 'skip'] : ['confirm', 'dislike', 'skip'],
  currentAssessment: sampleAssessment({
    issueKey,
    revision: 4,
    displayValue: 'C++',
    crmFieldRef: undefined,
  }),
  ...(answer
    ? {
        request: {
          answer,
          askedBy: 'Claude Code',
          askedAt: '2026-12-28T10:00:00Z',
        },
      }
    : {}),
})

const scoped = item('issue:scope', 'Use C++ only in the engine?', {
  action: 'only_here',
  scopeOverride: 'project:engine',
})
const forgetting = item('issue:gone', 'Forget that you prefer C++?', {
  action: 'forget',
})
const ordinary = item('issue:cpp', 'Do you prefer C++?')

const server = (items: ReviewQueueItem[]) =>
  stubTheorem(({ url }) =>
    url.pathname === '/api/memory/v1/reviews'
      ? { items }
      : url.pathname.includes('/explain/')
        ? items[0]!.currentAssessment
        : url.pathname.endsWith('/decide')
          ? {
              receipt: {
                receiptId: 'rcpt:1',
                issueKey: items[0]!.issueKey,
                summary: 'Done.',
              },
              staleDraftIds: [],
            }
          : undefined,
  )

const sent = (seen: StubbedRequest[]) =>
  seen.filter((r) => r.url.pathname.endsWith('/decide')).map((r) => r.body!)

const review = (path?: string) =>
  mountWithRouter(() => <MemoryIndex view="default:review" />, path)

const rows = (container: HTMLElement) =>
  [...container.querySelectorAll('tbody tr')] as HTMLElement[]

test('what an agent asked is shown with its own name for itself, first, with two answers', async () => {
  server([scoped, ordinary])
  const { container } = await review()
  await waitFor(() => rows(container).length === 2)
  const row = rows(container)[0]!
  expect(row.textContent).toContain('Use C++ only in the engine?')
  expect(row.textContent).toContain('calls itself “Claude Code”')
  expect(row.textContent).toContain('Nothing changes until you answer')
  expect(buttonNamed(row, 'Agree')).toBeDefined()
  expect(buttonNamed(row, 'No')).toBeDefined()
  expect(buttonNamed(row, 'Yes')).toBeUndefined()
  expect(row.querySelector('[aria-label^="Other answers"]')).toBeNull()
  // A request is answered alone: confirming it in a batch would say something else.
  expect(row.querySelector('[aria-label^="Select "]')).toBeNull()
  expect(
    rows(container)[1]!.querySelector('[aria-label^="Select "]'),
  ).not.toBeNull()
})

test('agreeing sends what was asked, with the revision read', async () => {
  const seen = server([scoped])
  const { container } = await review()
  await click(await waitFor(() => buttonNamed(container, 'Agree')))
  await waitFor(() => sent(seen).length === 1)
  const { operationId, ...body } = sent(seen)[0]!
  expect(operationId).toBeString()
  expect(body).toEqual({
    action: 'only_here',
    scopeOverride: 'project:engine',
    expectedRevision: 4,
  })
  expect(
    seen.find((r) => r.url.pathname.endsWith('/decide'))!.url.pathname,
  ).toContain('issue%3Ascope')
})

test('no sends skip and nothing else, and offers no Undo', async () => {
  const seen = server([scoped])
  const { container } = await review()
  await click(await waitFor(() => buttonNamed(container, 'No')))
  await waitFor(() => sent(seen).length === 1)
  const { operationId: _, ...body } = sent(seen)[0]!
  expect(body).toEqual({ action: 'skip', expectedRevision: 4 })
  await new Promise((resolve) => setTimeout(resolve, 30))
  expect(buttonNamed(document.body, 'Undo')).toBeUndefined()
})

test('agreeing to forget asks first, as forgetting always does', async () => {
  const seen = server([forgetting])
  const { container } = await review()
  await click(await waitFor(() => buttonNamed(container, 'Agree')))
  const dialog = await waitFor(() =>
    document.querySelector<HTMLElement>('[role="dialog"]'),
  )
  expect(dialog.textContent).toContain('Theorem will erase “C++”')
  expect(sent(seen)).toHaveLength(0)
  // Reading the question is not a click on the row behind it.
  await click(dialog.querySelector('[data-slot="dialog-description"], p')!)
  await new Promise((resolve) => setTimeout(resolve, 30))
  expect(container.querySelector('aside')).toBeNull()
  await click(buttonNamed(dialog, 'Forget')!)
  await waitFor(() => sent(seen).length === 1)
  const { operationId: _, ...body } = sent(seen)[0]!
  expect(body).toEqual({ action: 'forget', expectedRevision: 4 })
  await new Promise((resolve) => setTimeout(resolve, 30))
  expect(buttonNamed(document.body, 'Undo')).toBeUndefined()
})

test('the panel shows the same question with the same two answers', async () => {
  const seen = server([scoped])
  const { container } = await review('/index?item=belief:issue%3Ascope')
  const panel = await waitFor(() =>
    container.querySelector<HTMLElement>('aside'),
  )
  await click(await waitFor(() => buttonNamed(panel, 'Agree')))
  expect(panel.textContent).toContain('calls itself “Claude Code”')
  expect(panel.textContent).toContain('Nothing changes until you answer')
  expect(panel.textContent).not.toContain('Use my answer')
  await waitFor(() => sent(seen).length === 1)
  expect(sent(seen)[0]).toMatchObject({
    action: 'only_here',
    scopeOverride: 'project:engine',
  })
})
