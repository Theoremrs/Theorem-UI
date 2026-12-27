import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { useRouterState } from '@tanstack/react-router'
import {
  buttonNamed,
  cleanup,
  click,
  waitFor,
} from '../../../test/blocks/render'
import type { ReviewQueueItem } from '@/lib/theorem/memory'
import { createFixtureServer, fixtureFetch } from './fixture'
import { requestCorrection } from './field-belief'
import { releaseAll } from './held-state'
import {
  MemoryIndex,
  mountWithRouter,
  problem,
  sampleAssessment,
  stubTheorem,
} from './memory-test-kit'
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
  releaseAll()
})

const fact: ReviewQueueItem = {
  issueKey: 'issue:role',
  prompt: 'Does Noor run the glaze workshop?',
  evidenceSummary: 'You said so once',
  consequenceScore: 0.9,
  affectedDecisionsCount: 1,
  whyNow: 'A commitment names Noor',
  options: ['confirm', 'it_depends', 'edit', 'skip'],
  currentAssessment: sampleAssessment({
    issueKey: 'issue:role',
    predicate: 'role',
    displayValue: 'Runs the glaze workshop',
    crmFieldRef: {
      recordId: 'person:noor',
      objectType: 'Person',
      field: 'role',
      revision: 4,
      stale: false,
    },
  }),
}

/** The review queue over a CRM whose Role has since moved on. */
function serve(role: string) {
  const crm = createFixtureServer()
  crm.state.nodes.find((node) => node.id === 'person:noor')!.properties.role =
    role
  const records = fixtureFetch(crm)
  const seen = stubTheorem(({ url }) => {
    if (url.pathname === '/api/memory/v1/reviews') return { items: [fact] }
    if (url.pathname.endsWith('/decide'))
      return seen.filter((r) => r.url.pathname.endsWith('/decide')).length === 1
        ? problem(409, 'The record changed', 'belief_revision_conflict')
        : {
            receipt: {
              receiptId: 'r1',
              issueKey: 'issue:role',
              summary: 'Saved',
            },
            staleDraftIds: [],
          }
    return undefined
  })
  const memory = window.fetch
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    String(input instanceof Request ? input.url : input).includes('/graphql')
      ? records(input, init)
      : memory(input, init)) as typeof fetch
  return seen
}

test('a Yes the record has moved past shows both values and asks again', async () => {
  const seen = serve('Glaze lead')
  const { container } = await mountWithRouter(() => (
    <MemoryIndex view="default:review" />
  ))
  await click(
    await waitFor(() => container.querySelector('[aria-label^="Yes:"]')),
  )
  const now = await waitFor(() =>
    buttonNamed(container, '“Glaze lead” is right'),
  )
  expect(
    buttonNamed(container, '“Runs the glaze workshop” is right'),
  ).toBeDefined()
  await click(now)
  const decided = () => seen.filter((r) => r.url.pathname.endsWith('/decide'))
  await waitFor(() => decided().length === 2)
  expect(decided()[1]!.body).toMatchObject({
    action: 'edit',
    newValue: 'Glaze lead',
  })
  await waitFor(() => !buttonNamed(container, '“Glaze lead” is right'))
})

test('a choice between the record and the answer sends the record value untouched', async () => {
  const seen = serve(42 as unknown as string)
  const { container } = await mountWithRouter(() => (
    <MemoryIndex view="default:review" />
  ))
  await click(
    await waitFor(() => container.querySelector('[aria-label^="Yes:"]')),
  )
  await click(await waitFor(() => buttonNamed(container, '“42” is right')))
  const decided = () => seen.filter((r) => r.url.pathname.endsWith('/decide'))
  await waitFor(() => decided().length === 2)
  expect(decided()[1]!.body).toMatchObject({ newValue: 42 })
})

test('Correct role goes to the record to edit that field', async () => {
  serve('Glaze lead')
  function Where() {
    const href = useRouterState({ select: (s) => s.location.href })
    return <output>{decodeURIComponent(href)}</output>
  }
  const { container } = await mountWithRouter(() => (
    <>
      <MemoryIndex view="default:review" />
      <Where />
    </>
  ))
  await click(
    await waitFor(() =>
      container.querySelector('[aria-label^="Other answers"]'),
    ),
  )
  await click(
    await waitFor(() =>
      [...document.querySelectorAll('[role="menuitem"]')].find(
        (i) => i.textContent === 'Correct role',
      ),
    ),
  )
  await waitFor(() =>
    container
      .querySelector('output')!
      .textContent.includes('view=default:record:Person/person:noor'),
  )
})

test('a record asked to correct a field opens its editor with the keyboard in it', async () => {
  serve('Glaze lead')
  requestCorrection('person:noor', 'role')
  const { container } = await mountAt(pageAt('person', 'person:noor'), () => (
    <IndexRecords />
  ))
  const input = await waitFor(() => {
    const active = document.activeElement
    return active instanceof HTMLInputElement && active.value === 'Glaze lead'
      ? active
      : undefined
  })
  expect(container.contains(input)).toBe(true)
})

test('a conflict on a value no record holds shows what it says now and takes either', async () => {
  const unbound: ReviewQueueItem = {
    ...fact,
    currentAssessment: sampleAssessment({
      issueKey: 'issue:role',
      predicate: 'role',
      displayValue: 'Runs the glaze workshop',
      crmFieldRef: null,
    }),
  }
  const seen = stubTheorem(({ url }) => {
    if (url.pathname === '/api/memory/v1/reviews') return { items: [unbound] }
    if (url.pathname.includes('/explain/'))
      return sampleAssessment({ issueKey: 'issue:role', revision: 11, value: 'Glaze lead', displayValue: 'Glaze lead', crmFieldRef: null })
    if (url.pathname.endsWith('/decide'))
      return seen.filter((r) => r.url.pathname.endsWith('/decide')).length === 1
        ? problem(409, 'The belief changed', 'belief_revision_conflict')
        : { receipt: { receiptId: 'r1', issueKey: 'issue:role', summary: 'Saved' } }
    return undefined
  })
  const { container } = await mountWithRouter(() => <MemoryIndex view="default:review" />)
  await click(await waitFor(() => container.querySelector('[aria-label^="Yes:"]')))
  const now = await waitFor(() => buttonNamed(container, '“Glaze lead” is right'))
  expect(buttonNamed(container, '“Runs the glaze workshop” is right')).toBeDefined()
  await click(now)
  const decided = () => seen.filter((r) => r.url.pathname.endsWith('/decide'))
  await waitFor(() => decided().length === 2)
  // Answered against the belief as it is now, not the one first asked about.
  expect(decided()[1]!.body).toMatchObject({ action: 'edit', newValue: 'Glaze lead', expectedRevision: 11 })
})
