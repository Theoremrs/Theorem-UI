import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { buttonNamed, cleanup, click, waitFor } from '../../../test/blocks/render'
import type { BeliefActivityEntry } from '@/lib/theorem/memory'
import { BeliefActivityFeed } from './belief-activity-feed'
import { BeliefChangeCard } from './belief-change-part'
import {
  mountWithRouter,
  problem,
  sampleAssessment,
  stubTheorem,
} from './memory-test-kit'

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

const entry = (over: Partial<BeliefActivityEntry> = {}): BeliefActivityEntry => ({
  receiptId: 'rcpt:2',
  issueKey: 'issue:commitment:materials:due',
  holder: 'theorem',
  subjectId: 'commitment:materials',
  predicate: 'due',
  category: 'corrected',
  summary: 'Avery moved the due date.',
  priorValue: 'Wednesday, Dec 2',
  nextValue: 'Friday, Dec 4',
  recordedAt: '2026-11-27T14:00:00Z',
  staleDraftIds: ['draft:noor-1'],
  affectedCount: 1,
  ...over,
})

const feed = (activity: BeliefActivityEntry[]) =>
  stubTheorem(({ url }) => {
    if (url.pathname === '/api/memory/v1/beliefs')
      return { beliefs: [], activity, queryMeta: { branch: 'main', policyEpoch: 1 } }
    if (url.pathname.startsWith('/api/memory/v1/explain/'))
      return sampleAssessment({ displayValue: 'Friday, Dec 4', crmFieldRef: null })
    if (url.pathname.endsWith('/dispatch')) return { status: 'marked_sent' }
    return undefined
  })

test('E-05: a failed feed shows the failure, not "no activity"', async () => {
  stubTheorem(() => problem(500, 'Activity store is down'))
  const { container } = await mountWithRouter(() => (
    <BeliefActivityFeed recordId="commitment:materials" />
  ))
  await waitFor(() => container.querySelector('[role="alert"]'))
  expect(container.textContent).toContain('Activity store is down')
  expect(container.textContent).not.toContain('No belief activity')
})

test('a server that predates the contract shows no feed at all', async () => {
  stubTheorem(() => problem(404, 'Not found'))
  const { container } = await mountWithRouter(() => (
    <BeliefActivityFeed recordId="commitment:materials" />
  ))
  await new Promise((r) => setTimeout(r, 50))
  expect(container.textContent).toBe('')
})

test('E-12: a row shows the older and the new value and opens the belief by its issue', async () => {
  const seen = feed([entry()])
  const { container } = await mountWithRouter(() => (
    <BeliefActivityFeed recordId="commitment:materials" />
  ))
  await waitFor(() => container.textContent.includes('Avery moved the due date.'))
  expect(container.textContent).toContain('Wednesday, Dec 2 → Friday, Dec 4')
  await click(buttonNamed(container, 'Open belief')!)
  await waitFor(() => container.textContent.includes('What I think'))
  expect(
    seen.some((r) => r.url.pathname === '/api/memory/v1/explain/issue%3Acommitment%3Amaterials%3Adue'),
  ).toBe(true)
})

test('E-12: a stale draft opens and is marked as sent by the person, with no ids on screen', async () => {
  const seen = feed([entry()])
  const { container } = await mountWithRouter(() => (
    <BeliefActivityFeed recordId="commitment:materials" />
  ))
  await waitFor(() => buttonNamed(container, 'Mark as sent'))
  expect(container.textContent).not.toContain('draft:noor-1')
  expect(container.textContent).toContain('1 unsent draft needs review')
  expect(container.querySelector('a[href*="draft%3Anoor-1"], a[href*="draft:noor-1"]')).not.toBeNull()
  await click(buttonNamed(container, 'Mark as sent')!)
  await waitFor(() => container.textContent.includes('Marked as sent'))
  const dispatch = seen.find((r) => r.url.pathname.endsWith('/dispatch'))!
  expect(dispatch.method).toBe('POST')
  expect(dispatch.url.pathname).toBe('/api/memory/v1/drafts/draft%3Anoor-1/dispatch')
})

test('E-12: a draft built on an older value says why it was not marked as sent', async () => {
  stubTheorem(({ url }) =>
    url.pathname === '/api/memory/v1/beliefs'
      ? { beliefs: [], activity: [entry()], queryMeta: { branch: 'main', policyEpoch: 1 } }
      : url.pathname.endsWith('/dispatch')
        ? problem(409, 'basis superseded', 'draft_basis_stale')
        : undefined,
  )
  const { container } = await mountWithRouter(() => (
    <BeliefActivityFeed recordId="commitment:materials" />
  ))
  await waitFor(() => buttonNamed(container, 'Mark as sent'))
  await click(buttonNamed(container, 'Mark as sent')!)
  await waitFor(() => container.textContent.includes('older value'))
  expect(container.textContent).not.toContain('Marked as sent')
})

test('E-12: the change card in chat opens the belief by its issue even without a record reference', async () => {
  const seen = feed([])
  const { container } = await mountWithRouter(() => (
    <BeliefChangeCard entry={entry({ staleDraftIds: [], predicate: 'not_a_field_key' })} />
  ))
  await click(buttonNamed(container, 'Inspect belief')!)
  await waitFor(() => container.textContent.includes('What I think'))
  expect(seen.some((r) => r.url.pathname.startsWith('/api/memory/v1/explain/'))).toBe(true)
  expect(seen.some((r) => r.url.pathname === '/api/memory/v1/beliefs')).toBe(false)
})

test.each([
  ['draft_grant_revoked', 'was withdrawn'],
  ['draft_not_found', 'no longer exists'],
  ['something_else', 'Refused for another reason'],
])('a %s refusal to mark a draft sent says why', async (code, words) => {
  stubTheorem(({ url }) =>
    url.pathname === '/api/memory/v1/beliefs'
      ? { beliefs: [], activity: [entry()], queryMeta: { branch: 'main', policyEpoch: 1 } }
      : url.pathname.endsWith('/dispatch')
        ? problem(422, 'Refused for another reason', code)
        : undefined,
  )
  const { container } = await mountWithRouter(() => (
    <BeliefActivityFeed recordId="commitment:materials" />
  ))
  await waitFor(() => buttonNamed(container, 'Mark as sent'))
  await click(buttonNamed(container, 'Mark as sent')!)
  await waitFor(() => container.textContent.includes(words))
})
