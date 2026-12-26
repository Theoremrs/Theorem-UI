import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { buttonNamed, cleanup, click, waitFor } from '../../../test/blocks/render'
import type { MemoryForkCompareResponse } from '@/lib/theorem/memory'
import { useActiveMemoryFork } from '@/lib/theorem/memory-session'
import { ForkCompare } from './fork-compare'
import {
  byLabel,
  enter,
  mountWithRouter,
  problem,
  sampleAssessment,
  stubTheorem,
} from './memory-test-kit'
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
  useActiveMemoryFork.setState({ byThread: {}, nextNewThreadFork: null })
})

const preview = (ambiguous: Array<{ id: string; label: string }> = []) => ({
  isolationMode: 'strict',
  untraceableReasons: [],
  scopePreview: {
    resolvedAliases: ['Noor R.'],
    linkedAccounts: [],
    coauthoredItems: 1,
    indirectDependents: 2,
    ambiguousMatches: ambiguous,
  },
})

const created = {
  forkId: 'fork:noor',
  baseGraphVersion: 4,
  policyEpoch: 1,
  strictIsolationVerified: true,
  isolationMode: 'strict',
  untraceableReasons: [],
  scopePreview: preview().scopePreview,
  expiresAt: '2999-01-01T00:00:00Z',
}

const compare = (over: Partial<MemoryForkCompareResponse> = {}): MemoryForkCompareResponse => ({
  forkId: 'fork:noor',
  isolationMode: 'strict',
  lostAllSupport: [],
  retainedIndependentSupport: [],
  changedScopeOrStrength: [],
  newlyAppeared: [],
  unresolved: [],
  stableCount: 3,
  disclaimer: 'Evidence comparison only.',
  ...over,
})

const named = (seen: StubbedRequest[], path: string) =>
  seen.filter((r) => r.url.pathname === path)

const mount = (activeThreadKey?: string) =>
  mountWithRouter(() => <ForkCompare activeThreadKey={activeThreadKey} />)

test('E-07: the fork is previewed before it exists, and ticking a match changes the request that is created', async () => {
  const seen = stubTheorem(({ url }) => {
    if (url.pathname === '/api/memory/v1/forks/preview')
      return preview([{ id: 'person:noor-2', label: 'Noor Rahman (Kiln Street)' }])
    if (url.pathname === '/api/memory/v1/forks') return created
    if (url.pathname.endsWith('/compare')) return compare()
    return undefined
  })
  const { container } = await mount()
  expect(buttonNamed(container, 'Create isolated fork')).toBeUndefined()

  await enter(byLabel(container, 'Person to leave out')!, 'person:noor')
  await click(buttonNamed(container, 'Preview')!)
  await waitFor(() => container.textContent.includes('Noor Rahman (Kiln Street)'))
  expect(named(seen, '/api/memory/v1/forks')).toHaveLength(0)
  expect(named(seen, '/api/memory/v1/forks/preview')[0]!.body).toMatchObject({
    excludePersonIds: ['person:noor'],
  })

  await click(byLabel(container, 'Also leave out Noor Rahman (Kiln Street)')!)
  await waitFor(() => named(seen, '/api/memory/v1/forks/preview').length === 2)
  expect(named(seen, '/api/memory/v1/forks/preview')[1]!.body).toMatchObject({
    excludePersonIds: ['person:noor', 'person:noor-2'],
  })

  await click(buttonNamed(container, 'Create isolated fork')!)
  await waitFor(() => named(seen, '/api/memory/v1/forks').length === 1)
  expect(named(seen, '/api/memory/v1/forks')[0]!.body).toMatchObject({
    excludePersonIds: ['person:noor', 'person:noor-2'],
  })
  // One fork, and no way to make a second without discarding the first.
  await waitFor(() => container.textContent.includes('Use this fork in chat'))
  expect(buttonNamed(container, 'Create isolated fork')).toBeUndefined()
  expect(buttonNamed(container, 'Preview')).toBeUndefined()
})

test('E-07: a failed preview shows why', async () => {
  stubTheorem(({ url }) =>
    url.pathname === '/api/memory/v1/forks/preview' ? problem(422, 'Nothing to leave out') : undefined,
  )
  const { container } = await mount()
  await enter(byLabel(container, 'Person to leave out')!, 'x')
  await click(buttonNamed(container, 'Preview')!)
  await waitFor(() => container.querySelector('[role="alert"]'))
  expect(container.textContent).toContain('Nothing to leave out')
})

const open = async (cmp: MemoryForkCompareResponse, applyReply?: object | Response) => {
  const seen = stubTheorem(({ url }) => {
    if (url.pathname === '/api/memory/v1/forks/preview') return preview()
    if (url.pathname === '/api/memory/v1/forks') return created
    if (url.pathname.endsWith('/compare')) return cmp
    if (url.pathname.endsWith('/apply')) return applyReply
    return undefined
  })
  const view = await mount()
  await enter(byLabel(view.container, 'Person to leave out')!, 'person:noor')
  await click(buttonNamed(view.container, 'Preview')!)
  await waitFor(() => buttonNamed(view.container, 'Create isolated fork'))
  await click(buttonNamed(view.container, 'Create isolated fork')!)
  await waitFor(() => view.container.textContent.includes('Evidence comparison only.'))
  return { ...view, seen }
}

test('E-09: only rows that can be edited can be applied, with the value the person typed, and conflicts are named', async () => {
  const lost = sampleAssessment({ issueKey: 'issue:lost', predicate: 'mentor', displayValue: 'Noor', value: 'Noor' })
  const retained = sampleAssessment({ issueKey: 'issue:kept', predicate: 'city', displayValue: 'Lyon' })
  const appeared = sampleAssessment({ issueKey: 'issue:new', predicate: 'hobby', displayValue: 'Chess' })
  const { container, seen } = await open(
    compare({ lostAllSupport: [lost], retainedIndependentSupport: [retained], newlyAppeared: [appeared] }),
    { appliedCount: 0, conflicts: ['issue:lost'], newGraphVersion: 5 },
  )
  // Rows that would merge nothing, or a guess, have no checkbox.
  expect(container.querySelectorAll('[aria-label^="Change "]')).toHaveLength(1)
  expect(byLabel(container, 'Change city')).toBeNull()
  expect(byLabel(container, 'Change hobby')).toBeNull()

  await click(byLabel(container, 'Change mentor')!)
  const applyBtn = () => buttonNamed(container, /Apply selected edits/)!
  // The parent's current value is not an edit.
  expect(applyBtn().disabled).toBe(true)
  await enter(byLabel(container, 'New value for mentor')!, 'Sam')
  await click(applyBtn())
  await waitFor(() => named(seen, '/api/memory/v1/forks/fork%3Anoor/apply').length === 1)
  expect(named(seen, '/api/memory/v1/forks/fork%3Anoor/apply')[0]!.body).toMatchObject({
    expectedParentVersion: 4,
    reviewedEdits: [{ issueKey: 'issue:lost', value: 'Sam' }],
  })
  await waitFor(() => container.textContent.includes('mentor'))
  expect(container.textContent).toContain('could not be applied')
  expect(container.textContent).not.toContain('issue:lost')
})

test('E-09: a successful apply reads the beliefs again', async () => {
  const unresolved = sampleAssessment({ issueKey: 'issue:u', predicate: 'role', displayValue: 'Lead' })
  const { container, seen } = await open(
    compare({ unresolved: [unresolved] }),
    { appliedCount: 1, conflicts: [], newGraphVersion: 5 },
  )
  await click(byLabel(container, 'Change role')!)
  await enter(byLabel(container, 'New value for role')!, 'Advisor')
  await click(buttonNamed(container, /Apply selected edits/)!)
  await waitFor(() => container.textContent.includes('Applied 1 reviewed edit'))
  await waitFor(() => named(seen, '/api/memory/v1/forks/fork%3Anoor/compare').length === 2)
})

test('E-08: Use this fork in chat applies to that thread, or waits for the next new one, and a discarded fork is forgotten', async () => {
  const thread = await open(compare())
  await click(buttonNamed(thread.container, 'Use this fork in chat')!)
  expect(useActiveMemoryFork.getState().nextNewThreadFork?.forkId).toBe('fork:noor')
  expect(useActiveMemoryFork.getState().nextNewThreadFork?.expiresAt).toBe('2999-01-01T00:00:00Z')
  await click(buttonNamed(thread.container, 'Discard fork')!)
  await waitFor(() => useActiveMemoryFork.getState().nextNewThreadFork === null)

  await cleanup()
  stubTheorem(({ url }) =>
    url.pathname === '/api/memory/v1/forks/preview' ? preview()
    : url.pathname === '/api/memory/v1/forks' ? created
    : url.pathname.endsWith('/compare') ? compare() : undefined,
  )
  const view = await mount('thread-7')
  await enter(byLabel(view.container, 'Person to leave out')!, 'p')
  await click(buttonNamed(view.container, 'Preview')!)
  await waitFor(() => buttonNamed(view.container, 'Create isolated fork'))
  await click(buttonNamed(view.container, 'Create isolated fork')!)
  await waitFor(() => buttonNamed(view.container, 'Use this fork in chat'))
  await click(buttonNamed(view.container, 'Use this fork in chat')!)
  expect(useActiveMemoryFork.getState().byThread['thread-7']?.forkId).toBe('fork:noor')
  expect(useActiveMemoryFork.getState().nextNewThreadFork).toBeNull()
})
