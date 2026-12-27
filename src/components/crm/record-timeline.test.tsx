import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import {
  buttonNamed,
  cleanup,
  click,
  waitFor,
} from '../../../test/blocks/render'
import type { BeliefActivityEntry } from '@/lib/theorem/memory'
import type { ObjectType } from '@/components/records/contract'
import type { CrmRecord } from './api'
import { createFixtureServer, fixtureFetch } from './fixture'
import { RecordTimeline } from './record-timeline'
import { BeliefChangeCard } from './belief-change-part'
import {
  MemoryIndex,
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

/** The record's changes come from the CRM fixture; memory routes stay stubbed. */
function mountTimeline() {
  const memory = window.fetch
  const records = fixtureFetch(createFixtureServer())
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    String(input instanceof Request ? input.url : input).includes('/graphql')
      ? records(input, init)
      : memory(input, init)) as typeof fetch
  const type = {
    object_type_id: 'commitment',
    name_singular: 'Commitment',
    label_singular: 'Commitment',
    label_plural: 'Commitments',
    node_label: 'Commitment',
    fields: [],
  } as unknown as ObjectType
  const record = {
    id: 'commitment:materials',
    values: {},
  } as unknown as CrmRecord
  return mountWithRouter(() => (
    <MemoryIndex>
      <RecordTimeline type={type} record={record} />
    </MemoryIndex>
  ))
}

const entry = (
  over: Partial<BeliefActivityEntry> = {},
): BeliefActivityEntry => ({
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
      return {
        beliefs: [],
        activity,
        queryMeta: { branch: 'main', policyEpoch: 1 },
      }
    if (url.pathname.startsWith('/api/memory/v1/explain/'))
      return sampleAssessment({
        displayValue: 'Friday, Dec 4',
        crmFieldRef: null,
      })
    if (url.pathname.endsWith('/dispatch')) return { status: 'marked_sent' }
    if (url.pathname.endsWith('/history'))
      return {
        issueKey: 'issue:commitment:materials:due',
        episodes: [],
        receipts: [],
      }
    return undefined
  })

test('E-05: a failed feed shows the failure, not "no activity"', async () => {
  stubTheorem(() => problem(500, 'Activity store is down'))
  const { container } = await mountTimeline()
  await waitFor(() => container.querySelector('[role="alert"]'))
  expect(container.textContent).toContain('Activity store is down')
  expect(container.textContent).not.toContain('No belief activity')
})

test('a server that predates the contract shows the record changes and nothing about beliefs', async () => {
  stubTheorem(() => problem(404, 'Not found'))
  const { container } = await mountTimeline()
  await waitFor(() => container.textContent.includes('You added this'))
  expect(
    container.querySelector('[aria-label="Filter the timeline"]'),
  ).toBeNull()
  expect(container.querySelector('[role="alert"]')).toBeNull()
})

test('E-12: a row shows the older and the new value and opens the belief by its issue', async () => {
  const seen = feed([entry()])
  const { container } = await mountTimeline()
  await waitFor(() =>
    container.textContent.includes('Avery moved the due date.'),
  )
  expect(container.textContent).toContain('Wednesday, Dec 2 → Friday, Dec 4')
  await click(buttonNamed(container, 'Open belief')!)
  await waitFor(() => buttonNamed(container, 'Used in'))
  expect(
    seen.some(
      (r) =>
        r.url.pathname ===
        '/api/memory/v1/explain/issue%3Acommitment%3Amaterials%3Adue',
    ),
  ).toBe(true)
})

test('E-12: a stale draft opens and is marked as sent by the person, with no ids on screen', async () => {
  const seen = feed([entry()])
  const { container } = await mountTimeline()
  await waitFor(() => buttonNamed(container, 'Mark as sent'))
  expect(container.textContent).not.toContain('draft:noor-1')
  expect(container.textContent).toContain('1 unsent draft needs review')
  expect(
    container.querySelector(
      'a[href*="draft%3Anoor-1"], a[href*="draft:noor-1"]',
    ),
  ).not.toBeNull()
  await click(buttonNamed(container, 'Mark as sent')!)
  await waitFor(() => container.textContent.includes('Marked as sent'))
  const dispatch = seen.find((r) => r.url.pathname.endsWith('/dispatch'))!
  expect(dispatch.method).toBe('POST')
  expect(dispatch.url.pathname).toBe(
    '/api/memory/v1/drafts/draft%3Anoor-1/dispatch',
  )
})

test('E-12: a draft built on an older value says why it was not marked as sent', async () => {
  stubTheorem(({ url }) =>
    url.pathname === '/api/memory/v1/beliefs'
      ? {
          beliefs: [],
          activity: [entry()],
          queryMeta: { branch: 'main', policyEpoch: 1 },
        }
      : url.pathname.endsWith('/dispatch')
        ? problem(409, 'basis superseded', 'draft_basis_stale')
        : undefined,
  )
  const { container } = await mountTimeline()
  await waitFor(() => buttonNamed(container, 'Mark as sent'))
  await click(buttonNamed(container, 'Mark as sent')!)
  await waitFor(() => container.textContent.includes('older value'))
  expect(container.textContent).not.toContain('Marked as sent')
})

test('E-12: the change card in chat opens the belief by its issue even without a record reference', async () => {
  const seen = feed([])
  const { container } = await mountWithRouter(() => (
    <MemoryIndex>
      <BeliefChangeCard
        entry={entry({ staleDraftIds: [], predicate: 'not_a_field_key' })}
      />
    </MemoryIndex>
  ))
  await click(buttonNamed(container, 'Open belief')!)
  await waitFor(() => buttonNamed(container, 'Used in'))
  expect(
    seen.some((r) => r.url.pathname.startsWith('/api/memory/v1/explain/')),
  ).toBe(true)
})

test.each([
  ['draft_grant_revoked', 'was withdrawn'],
  ['draft_not_found', 'no longer exists'],
  ['something_else', 'Refused for another reason'],
])('a %s refusal to mark a draft sent says why', async (code, words) => {
  stubTheorem(({ url }) =>
    url.pathname === '/api/memory/v1/beliefs'
      ? {
          beliefs: [],
          activity: [entry()],
          queryMeta: { branch: 'main', policyEpoch: 1 },
        }
      : url.pathname.endsWith('/dispatch')
        ? problem(422, 'Refused for another reason', code)
        : undefined,
  )
  const { container } = await mountTimeline()
  await waitFor(() => buttonNamed(container, 'Mark as sent'))
  await click(buttonNamed(container, 'Mark as sent')!)
  await waitFor(() => container.textContent.includes(words))
})

/** Picks an item of the Timeline's own filter. */
async function pick(container: ParentNode, name: string) {
  // A choice leaves the menu open, to make another.
  if (!document.querySelector('[role="menu"]'))
    await click(container.querySelector('[aria-label="Filter the timeline"]')!)
  await click(
    await waitFor(() =>
      [...document.querySelectorAll('[role^="menuitem"]')].find(
        (item) => item.textContent === name,
      ),
    ),
  )
}

test('the Timeline filter narrows to one kind of belief activity, asks the server for it, and groups by belief', async () => {
  const seen = feed([entry({ staleDraftIds: [] })])
  const { container } = await mountTimeline()
  await waitFor(() =>
    container.textContent.includes('Avery moved the due date.'),
  )
  await pick(container, 'Corrected')
  await waitFor(() =>
    seen.some((r) => r.url.searchParams.get('activityFilter') === 'corrected'),
  )
  await pick(container, 'Group by belief')
  await waitFor(() =>
    seen.some((r) => r.url.searchParams.get('groupBy') === 'issue'),
  )
  await waitFor(() => container.querySelector('h3')?.textContent === 'Due')
  await pick(container, 'Record changes')
  await waitFor(
    () => !container.textContent.includes('Avery moved the due date.'),
  )
})

test('A5: a draft already sent from an older value can be recorded as sent, once, everywhere it is listed', async () => {
  const seen = stubTheorem(({ url, body }) =>
    url.pathname === '/api/memory/v1/beliefs'
      ? {
          beliefs: [],
          activity: [entry(), entry({ receiptId: 'rcpt:again' })],
          queryMeta: { branch: 'main', policyEpoch: 1 },
        }
      : url.pathname.endsWith('/dispatch')
        ? body?.acknowledgeStale === true
          ? { status: 'marked_sent' }
          : problem(409, 'basis superseded', 'draft_basis_stale')
        : undefined,
  )
  const { container } = await mountTimeline()
  await waitFor(() => buttonNamed(container, 'Mark as sent'))
  expect(buttonNamed(container, 'I already sent it')).toBeUndefined()
  await click(buttonNamed(container, 'Mark as sent')!)
  await click(await waitFor(() => buttonNamed(container, 'I already sent it')))
  await waitFor(() => !container.textContent.includes('unsent draft'))
  expect(container.textContent).not.toContain('Mark as sent')
  expect(
    seen.filter((r) => r.url.pathname.endsWith('/dispatch')).at(-1)!.body,
  ).toMatchObject({
    acknowledgeStale: true,
  })
})

test('A10: one change is one entry, joined by the revision the receipt names, never by its words', async () => {
  feed([
    entry({
      recordRef: 'record:Commitment/commitment:materials@9',
      staleDraftIds: [],
    }),
  ])
  const { container } = await mountTimeline()
  await waitFor(() =>
    container.textContent.includes('Avery moved the due date.'),
  )
  await waitFor(() => container.textContent.includes('You added this'))
  const items = [...container.querySelectorAll('ol > li')]
  expect(items).toHaveLength(2)
  const joined = items.find((item) => item.textContent.includes('Avery moved'))!
  expect(joined.textContent).toContain('You changed')
  expect(joined.textContent).toContain('Edited')
  expect(joined.textContent).toContain('Recorded')
})

test('A10: a receipt naming another revision is its own entry', async () => {
  feed([
    entry({
      recordRef: 'record:Commitment/commitment:materials@12',
      staleDraftIds: [],
    }),
  ])
  const { container } = await mountTimeline()
  await waitFor(() =>
    container.textContent.includes('Avery moved the due date.'),
  )
  await waitFor(() => container.textContent.includes('You added this'))
  expect(container.querySelectorAll('ol > li')).toHaveLength(3)
})

test('A10: opening an event shows that receipt in the belief’s history', async () => {
  const receipt = entry({ staleDraftIds: [] })
  stubTheorem(({ url }) => {
    if (url.pathname === '/api/memory/v1/beliefs')
      return {
        beliefs: [],
        activity: [receipt],
        queryMeta: { branch: 'main', policyEpoch: 1 },
      }
    if (url.pathname.startsWith('/api/memory/v1/explain/'))
      return sampleAssessment({ crmFieldRef: null })
    if (url.pathname.endsWith('/history'))
      return { issueKey: receipt.issueKey, episodes: [], receipts: [receipt] }
    return undefined
  })
  const { container } = await mountTimeline()
  await click(await waitFor(() => buttonNamed(container, 'Open belief')))
  const marked = await waitFor(() =>
    container.querySelector('aside [aria-current="true"]'),
  )
  expect(marked.textContent).toContain('Avery moved the due date.')
})

test('drafts listed under two events are told apart, and a field edit says it is one', async () => {
  feed([
    entry(),
    entry({
      receiptId: 'rcpt:3',
      predicate: 'role',
      recordedAt: '2026-11-25T14:00:00Z',
    }),
  ])
  const { container } = await mountTimeline()
  await waitFor(
    () =>
      container.querySelectorAll('[aria-label^="Mark as sent"]').length === 2,
  )
  const names = [
    ...container.querySelectorAll('[aria-label^="Mark as sent"]'),
  ].map((b) => b.getAttribute('aria-label'))
  expect(new Set(names).size).toBe(2)
  expect(names[0]).toContain('Due')
  expect(container.textContent).toContain('Field edit')
})
