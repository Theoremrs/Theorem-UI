import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import {
  buttonNamed,
  cleanup,
  click,
  waitFor,
} from '../../../test/blocks/render'
import type { BeliefAssessmentView } from '@/lib/theorem/memory'
import { fieldMark } from './belief-model'
import { CorrectionQuestion, askAboutCorrection } from './field-belief'
import { createFixtureServer, fixtureFetch } from './fixture'
import {
  byLabel,
  enter,
  mountWithRouter,
  problem,
  sampleAssessment,
  stubTheorem,
} from './memory-test-kit'
import type { StubbedRequest } from './memory-test-kit'
import { IndexRecords, mountAt, pageAt } from './test-harness'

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

// One server for the file: the app remembers its own writes' revisions across
// pages, as it does in one browser tab.
const server = createFixtureServer()
let edits = 0

const belief = (over: Partial<BeliefAssessmentView> = {}) =>
  sampleAssessment({
    crmFieldRef: {
      recordId: 'commitment:materials',
      objectType: 'Commitment',
      field: 'due',
      revision: 2,
      stale: false,
    },
    ...over,
  })

/** A commitment's page, its records from the CRM fixture and its beliefs stubbed. */
async function open(
  held: BeliefAssessmentView,
  decide: (request: StubbedRequest) => object | Response = () => ({
    receipt: { receiptId: 'rcpt:9', issueKey: held.issueKey, summary: 'ok' },
    staleDraftIds: ['draft:noor-1'],
  }),
) {
  const records = fixtureFetch(server)
  const seen = stubTheorem((request) => {
    if (request.url.pathname.endsWith('/decide')) return decide(request)
    if (request.url.pathname === '/api/memory/v1/beliefs')
      return {
        beliefs: [held],
        activity: [],
        queryMeta: { branch: 'main', policyEpoch: 1 },
      }
    return undefined
  })
  const memory = window.fetch
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    String(input instanceof Request ? input.url : input).includes('/graphql')
      ? records(input, init)
      : memory(input, init)) as typeof fetch
  const view = await mountAt(
    pageAt('commitment', 'commitment:materials'),
    () => <IndexRecords />,
  )
  await waitFor(() => view.container.querySelector('[aria-label^="Edit "]'))
  return { ...view, seen }
}

const decisions = (seen: StubbedRequest[]) =>
  seen.filter((r) => r.url.pathname.endsWith('/decide'))

/** Types a new value into the field, and gives it back. */
async function correct(container: HTMLElement) {
  const value = `Monday, Dec ${(edits += 1)}`
  await click(container.querySelector('[aria-label="Edit Due"]')!)
  const input = await waitFor(() =>
    container.querySelector<HTMLInputElement>('[role="listitem"] input'),
  )
  await enter(input, value)
  input.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
  )
  await waitFor(() => buttonNamed(container, 'It was always this'))
  return value
}

test('only a value Theorem is not sure of carries a mark; a stated one has a quiet way to why', async () => {
  expect(fieldMark(belief())).toBeNull()
  expect(fieldMark(belief({ epistemicBadge: 'you_confirmed' }))).toBeNull()
  expect(fieldMark(belief({ epistemicBadge: 'tentative' }))).toBe('Inferred')
  expect(fieldMark(belief({ epistemicBadge: 'disputed' }))).toBe('Disputed')
  expect(fieldMark(belief({ epistemicBadge: 'no_longer_supported' }))).toBe(
    'Out of date since Nov 27, 2026',
  )

  const stated = await open(belief())
  await waitFor(() => stated.container.querySelector('[aria-label="Why Due"]'))
  expect(stated.container.textContent).not.toContain('Disputed')
  await cleanup()

  const disputed = await open(belief({ epistemicBadge: 'disputed' }))
  const mark = await waitFor(() =>
    disputed.container.querySelector('[aria-label="Due: Disputed. Why"]'),
  )
  await click(mark)
  await waitFor(() => disputed.search().item?.startsWith('belief:'))
})

test('E-01: a corrected field asks one question, and "It was always this" says the past was wrong', async () => {
  const { container, seen } = await open(belief())
  await waitFor(() => container.querySelector('[aria-label="Why Due"]'))
  expect(container.textContent).not.toContain('Was it always this')
  const value = await correct(container)
  expect(decisions(seen)).toHaveLength(0)
  await click(buttonNamed(container, 'It was always this')!)
  await waitFor(() => decisions(seen).length === 1)
  expect(decisions(seen)[0]!.body).toMatchObject({
    action: 'edit',
    newValue: value,
    effectiveMode: 'correction',
    expectedRevision: 7,
  })
  await waitFor(() => container.textContent.includes('1 unsent draft used the old value'))
  expect(buttonNamed(container, 'It was always this')).toBeUndefined()
})

test('E-01: "It changed on" needs a date and is sent as a change on that day', async () => {
  const { container, seen } = await open(belief())
  await waitFor(() => container.querySelector('[aria-label="Why Due"]'))
  const value = await correct(container)
  expect(buttonNamed(container, 'It changed on')!.disabled).toBe(true)
  await enter(byLabel(container, 'It changed on')!, '2026-12-04')
  await click(buttonNamed(container, 'It changed on')!)
  await waitFor(() => decisions(seen).length === 1)
  expect(decisions(seen)[0]!.body).toMatchObject({
    action: 'changed_on',
    newValue: value,
    effectiveMode: 'rescheduled',
    effectiveFrom: '2026-12-04',
    expectedRevision: 7,
  })
})

test('E-01: a refused answer says so in plain words and keeps the question', async () => {
  const { container } = await open(belief(), () =>
    problem(409, 'revision_conflict', 'stale_revision'),
  )
  await waitFor(() => container.querySelector('[aria-label="Why Due"]'))
  await correct(container)
  await click(buttonNamed(container, 'It was always this')!)
  await waitFor(() => container.textContent.includes('changed since you read it'))
  expect(buttonNamed(container, 'It was always this')).toBeDefined()
})

test('A3: a correction made in the field offers Undo with no panel open, and says what Undo leaves alone', async () => {
  const { container } = await open(belief())
  await waitFor(() => container.querySelector('[aria-label="Why Due"]'))
  await correct(container)
  await click(buttonNamed(container, 'It was always this')!)
  await waitFor(() => buttonNamed(document.body, 'Undo'))
  expect(document.body.textContent).toContain('The field you edited stays as it is')
})

test('the answer about a correction carries the value as the field holds it, not as text', async () => {
  const seen = stubTheorem((request) =>
    request.url.pathname.endsWith('/decide')
      ? {
          receipt: { receiptId: 'r', issueKey: 'issue:n', summary: 'ok' },
          staleDraftIds: [],
        }
      : undefined,
  )
  askAboutCorrection('person:noor', 'seats', {
    belief: belief({ issueKey: 'issue:n' }),
    value: ['kiln', 'glaze'],
  })
  const { container } = await mountWithRouter(() => (
    <CorrectionQuestion recordId="person:noor" fieldKey="seats" />
  ))
  await click(
    await waitFor(() => buttonNamed(container, 'It was always this')),
  )
  await waitFor(() => decisions(seen).length === 1)
  expect(decisions(seen)[0]!.body).toMatchObject({
    newValue: ['kiln', 'glaze'],
  })
})
