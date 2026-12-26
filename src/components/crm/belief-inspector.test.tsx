import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { cleanup, buttonNamed, click, waitFor } from '../../../test/blocks/render'
import { BeliefInspector } from './belief-inspector'
import {
  byLabel,
  enter,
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

const mount = () =>
  mountWithRouter(() => (
    <BeliefInspector
      recordId="commitment:materials"
      field="due"
      initialAssessment={sampleAssessment()}
    />
  ))

test('E-01: a person can correct a value or record that it changed on a date, and the request carries the mode and the belief revision', async () => {
  const seen = stubTheorem(({ url }) =>
    url.pathname === '/api/memory/v1/beliefs'
      ? { beliefs: [sampleAssessment()], activity: [], queryMeta: { branch: 'main', policyEpoch: 1 } }
      : url.pathname.endsWith('/decide')
        ? { receipt: RECEIPT, staleDraftIds: ['draft:noor-1'] }
        : undefined,
  )
  const { container } = await mount()
  await waitFor(() => byLabel(container, 'New value'))

  await enter(byLabel(container, 'New value')!, 'Friday, Dec 4')
  await click(buttonNamed(container, 'Correct it')!)
  await waitFor(() => seen.some((r) => r.url.pathname.endsWith('/decide')))
  const correction = seen.find((r) => r.url.pathname.endsWith('/decide'))!
  expect(correction.url.pathname).toBe(
    '/api/memory/v1/beliefs/issue%3Acommitment%3Amaterials%3Adue/decide',
  )
  expect(correction.body).toMatchObject({
    action: 'edit',
    newValue: 'Friday, Dec 4',
    effectiveMode: 'correction',
    expectedRevision: 7,
  })
  await waitFor(() => container.textContent.includes('1 unsent draft used the old value'))

  // "It changed on" cannot be sent without a date.
  await enter(byLabel(container, 'New value')!, 'Monday, Dec 7')
  expect(buttonNamed(container, 'It changed on')!.disabled).toBe(true)
  await enter(byLabel(container, 'Changed on')!, '2026-12-04')
  await click(buttonNamed(container, 'It changed on')!)
  await waitFor(
    () => seen.filter((r) => r.url.pathname.endsWith('/decide')).length === 2,
  )
  expect(seen.filter((r) => r.url.pathname.endsWith('/decide'))[1]!.body).toMatchObject({
    action: 'changed_on',
    newValue: 'Monday, Dec 7',
    effectiveMode: 'rescheduled',
    effectiveFrom: '2026-12-04',
    expectedRevision: 7,
  })
})

test('E-01: a refused decision says so in plain words', async () => {
  stubTheorem(({ url }) =>
    url.pathname.endsWith('/decide')
      ? problem(409, 'revision_conflict', 'stale_revision')
      : { beliefs: [sampleAssessment()], activity: [], queryMeta: { branch: 'main', policyEpoch: 1 } },
  )
  const { container } = await mount()
  await waitFor(() => byLabel(container, 'New value'))
  await enter(byLabel(container, 'New value')!, 'Friday, Dec 4')
  await click(buttonNamed(container, 'Correct it')!)
  await waitFor(() => container.querySelector('[role="alert"]'))
  expect(container.querySelector('[role="alert"]')!.textContent).toContain(
    'changed since you opened it',
  )
})

test('E-03: when the time-travel query fails the inspector shows the failure, never today\'s value', async () => {
  stubTheorem(({ url }) =>
    url.pathname === '/api/memory/v1/beliefs'
      ? problem(503, 'Belief store unavailable')
      : undefined,
  )
  const { container } = await mountWithRouter(() => (
    <BeliefInspector
      recordId="commitment:materials"
      field="due"
      initialAssessment={sampleAssessment()}
      defaultKnownAt="2026-11-26T12:00:00Z"
    />
  ))
  await waitFor(() => container.querySelector('[role="alert"]'))
  expect(container.textContent).toContain('Belief store unavailable')
  expect(container.textContent).not.toContain('Friday, Dec 4')
})

test('E-03: the cutoff is chosen with date inputs and named in the panel header', async () => {
  const seen = stubTheorem(({ url }) =>
    url.pathname === '/api/memory/v1/beliefs'
      ? { beliefs: [sampleAssessment({ displayValue: 'Wednesday, Dec 2' })], activity: [], queryMeta: { branch: 'main', policyEpoch: 1 } }
      : undefined,
  )
  const { container } = await mount()
  const known = byLabel(container, 'Known as of')!
  expect(known.type).toBe('datetime-local')
  expect(byLabel(container, 'Applies on')!.type).toBe('date')
  await enter(known, '2026-11-26T12:00')
  await waitFor(() => container.textContent.includes('Wednesday, Dec 2'))
  const query = seen.filter((r) => r.url.pathname === '/api/memory/v1/beliefs').at(-1)!
  expect(query.url.searchParams.get('knownAt')).toBe(
    new Date('2026-11-26T12:00').toISOString(),
  )
  expect(container.textContent).toContain('As known on')
  // No decisions are offered about a time that is already past.
  expect(byLabel(container, 'New value')).toBeNull()
})

test('E-04: History asks for the same cutoff and shows what changed, not later episodes', async () => {
  const seen = stubTheorem(({ url }) => {
    if (url.pathname === '/api/memory/v1/beliefs')
      return { beliefs: [sampleAssessment()], activity: [], queryMeta: { branch: 'main', policyEpoch: 1 } }
    if (url.pathname.endsWith('/history'))
      return {
        issueKey: ISSUE,
        episodes: [sampleAssessment({ assessmentId: 'a:1', displayValue: 'Wednesday, Dec 2' })],
        receipts: [RECEIPT],
      }
    return undefined
  })
  const { container } = await mountWithRouter(() => (
    <BeliefInspector
      recordId="commitment:materials"
      field="due"
      initialAssessment={sampleAssessment()}
      defaultKnownAt="2026-11-26T12:00:00Z"
    />
  ))
  await waitFor(() => container.textContent.includes('Friday, Dec 4'))
  await click(buttonNamed(container, 'History')!)
  await waitFor(() => seen.some((r) => r.url.pathname.endsWith('/history')))
  const history = seen.find((r) => r.url.pathname.endsWith('/history'))!
  expect(history.url.searchParams.get('knownAt')).toBe('2026-11-26T12:00:00Z')
  await waitFor(() => container.textContent.includes('Wednesday, Dec 2'))
  // The receipt shows the value before and after.
  expect(container.textContent).toContain('Wednesday, Dec 2')
  expect(container.textContent).toContain('Friday, Dec 4')
})

test('Why and What used this read in words, open every justification, and link the draft', async () => {
  const base = sampleAssessment()
  const belief = sampleAssessment({
    justifications: [
      base.justifications[0]!,
      {
        id: 'just:2',
        ruleId: 'forwarded_copy.v1',
        status: 'missing_premise',
        premises: [{ evidenceId: 'E3', originFamily: 'fam:e2', sourceRef: 'mail:nov28', speaker: 'Noor' }],
      },
    ],
  })
  stubTheorem(({ url }) =>
    url.pathname === '/api/memory/v1/beliefs'
      ? { beliefs: [belief], activity: [], queryMeta: { branch: 'main', policyEpoch: 1 } }
      : undefined,
  )
  const { container } = await mount()
  await waitFor(() => buttonNamed(container, 'Why'))
  await click(buttonNamed(container, 'Why')!)
  await waitFor(() => container.textContent.includes('Holds'))
  expect(container.textContent).toContain('Contradicts: Earlier note E1')
  expect(container.textContent).not.toContain('direct_statement')
  expect(container.textContent).not.toContain('Missing a premise')
  await click(buttonNamed(container, /Show all 2/)!)
  expect(container.textContent).toContain('Missing a premise')

  await click(buttonNamed(container, 'What used this')!)
  await waitFor(() => container.textContent.includes('Unsent draft to Noor'))
  expect(container.textContent).not.toContain('draft:noor-1')
  expect(container.querySelector('a[href*="draft"]')).not.toBeNull()
})
