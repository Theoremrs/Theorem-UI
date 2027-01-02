import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from 'bun:test'
import { act } from 'react'
import {
  buttonNamed,
  cleanup,
  click,
  waitFor,
} from '../../../test/blocks/render'
import type { MemoryForkCompareResponse } from '@/lib/theorem/memory'
import {
  useActiveMemoryFork,
  useIncognitoMode,
} from '@/lib/theorem/memory-session'
import { createFixtureServer, fixtureFetch } from './fixture'
import { ForkCompare } from './fork-compare'
import { WithoutView, subjectRef } from './without'
import {
  byLabel,
  enter,
  mountWithRouter,
  problem,
  sampleAssessment,
  stubTheorem,
} from './memory-test-kit'
import { releaseAll } from './held-state'
import type { StubbedRequest } from './memory-test-kit'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
const realFetch = window.fetch

beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))
// Comparisons other files left open are not this file's.
beforeEach(releaseAll)
afterEach(async () => {
  await cleanup()
  window.fetch = realFetch
  useActiveMemoryFork.setState({ byThread: {}, nextNewThreadFork: null })
  window.localStorage.clear()
  releaseAll()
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

const compare = (
  over: Partial<MemoryForkCompareResponse> = {},
): MemoryForkCompareResponse => ({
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

/** The person's records are read from the CRM fixture; the memory routes stay stubbed. */
const mount = (activeThreadKey?: string) => {
  const memory = window.fetch
  const records = fixtureFetch(createFixtureServer())
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    String(input instanceof Request ? input.url : input).includes('/graphql')
      ? records(input, init)
      : memory(input, init)) as typeof fetch
  return mountWithRouter(() => (
    <ForkCompare activeThreadKey={activeThreadKey} />
  ))
}

/** The preview is drawn a moment before its button can be pressed. */
const creatable = (container: ParentNode) =>
  waitFor(() => {
    const button = buttonNamed(container, /^Compare without/)
    return button && !button.disabled ? button : undefined
  })

/** A person types a name and picks the record it means. */
async function pickPerson(container: ParentNode, name: string) {
  await enter(byLabel(container, 'Person to leave out')!, name)
  const match = await waitFor(() => buttonNamed(container, name))
  await click(match)
}

test('E-07: the fork is previewed before it exists, and ticking a match changes the request that is created', async () => {
  const seen = stubTheorem(({ url }) => {
    if (url.pathname === '/api/memory/v1/forks/preview')
      return preview([
        { id: 'person:noor-2', label: 'Noor Rahman (Kiln Street)' },
      ])
    if (url.pathname === '/api/memory/v1/forks') return created
    if (url.pathname.endsWith('/compare')) return compare()
    return undefined
  })
  const { container } = await mount()
  expect(buttonNamed(container, /^Compare without/)).toBeUndefined()

  await enter(byLabel(container, 'Person to leave out')!, 'Noor')
  // A typed name that is nobody yet cannot be previewed.
  expect(buttonNamed(container, 'Preview')!.disabled).toBe(true)
  await pickPerson(container, 'Noor')
  expect(container.textContent).not.toContain('person:noor')
  await click(buttonNamed(container, 'Preview')!)
  await waitFor(() =>
    container.textContent.includes('Noor Rahman (Kiln Street)'),
  )
  expect(named(seen, '/api/memory/v1/forks')).toHaveLength(0)
  expect(named(seen, '/api/memory/v1/forks/preview')[0]!.body).toMatchObject({
    excludePersonIds: ['person:noor'],
  })

  await click(byLabel(container, 'Also leave out Noor Rahman (Kiln Street)')!)
  await waitFor(() => named(seen, '/api/memory/v1/forks/preview').length === 2)
  expect(named(seen, '/api/memory/v1/forks/preview')[1]!.body).toMatchObject({
    excludePersonIds: ['person:noor', 'person:noor-2'],
  })

  await click(await creatable(container))
  await waitFor(() => named(seen, '/api/memory/v1/forks').length === 1)
  expect(named(seen, '/api/memory/v1/forks')[0]!.body).toMatchObject({
    label: 'Without Noor',
    excludePersonIds: ['person:noor', 'person:noor-2'],
  })
  // One fork, and no way to make a second without discarding the first.
  await waitFor(() => container.textContent.includes('Chat this way'))
  expect(buttonNamed(container, /^Compare without/)).toBeUndefined()
  expect(buttonNamed(container, 'Preview')).toBeUndefined()
})

test('E-07: a failed preview shows why', async () => {
  stubTheorem(({ url }) =>
    url.pathname === '/api/memory/v1/forks/preview'
      ? problem(422, 'Nothing to leave out')
      : undefined,
  )
  const { container } = await mount()
  await click(buttonNamed(container, 'Preview')!)
  // The unanswered sources list raises an alert of its own, sometimes first.
  await waitFor(() => container.textContent.includes('Nothing to leave out'))
})

const open = async (
  cmp: MemoryForkCompareResponse,
  applyReply?: object | Response,
) => {
  const seen = stubTheorem(({ url }) => {
    if (url.pathname === '/api/memory/v1/forks/preview') return preview()
    if (url.pathname === '/api/memory/v1/forks') return created
    if (url.pathname.endsWith('/compare')) return cmp
    if (url.pathname.endsWith('/apply')) return applyReply
    return undefined
  })
  const view = await mount()
  await pickPerson(view.container, 'Noor')
  await click(buttonNamed(view.container, 'Preview')!)
  await click(await creatable(view.container))
  await waitFor(() =>
    view.container.textContent.includes('Evidence comparison only.'),
  )
  return { ...view, seen }
}

test('E-09: only rows that can be edited can be applied, with the value the person typed, and conflicts are named', async () => {
  const lost = sampleAssessment({
    issueKey: 'issue:lost',
    predicate: 'mentor',
    displayValue: 'Noor',
    value: 'Noor',
  })
  const retained = sampleAssessment({
    issueKey: 'issue:kept',
    predicate: 'city',
    displayValue: 'Lyon',
  })
  const appeared = sampleAssessment({
    issueKey: 'issue:new',
    predicate: 'hobby',
    displayValue: 'Chess',
  })
  const { container, seen } = await open(
    compare({
      lostAllSupport: [lost],
      retainedIndependentSupport: [retained],
      newlyAppeared: [appeared],
    }),
    { appliedCount: 0, conflicts: ['issue:lost'], newGraphVersion: 5 },
  )
  // Rows that would merge nothing, or a guess, have no checkbox.
  expect(container.querySelectorAll('[aria-label^="Change "]')).toHaveLength(1)
  expect(byLabel(container, 'Change City')).toBeNull()
  expect(byLabel(container, 'Change Hobby')).toBeNull()

  expect(buttonNamed(container, /Apply selected edits/)).toBeUndefined()
  await click(byLabel(container, 'Change Mentor')!)
  const applyBtn = () => buttonNamed(container, /Apply selected edits/)!
  // The parent's current value is not an edit.
  expect(applyBtn().disabled).toBe(true)
  await enter(byLabel(container, 'New value for Mentor')!, 'Sam')
  await click(applyBtn())
  await waitFor(
    () => named(seen, '/api/memory/v1/forks/fork%3Anoor/apply').length === 1,
  )
  expect(
    named(seen, '/api/memory/v1/forks/fork%3Anoor/apply')[0]!.body,
  ).toMatchObject({
    expectedParentVersion: 4,
    reviewedEdits: [{ issueKey: 'issue:lost', value: 'Sam' }],
  })
  await waitFor(() => container.textContent.includes('mentor'))
  expect(container.textContent).toContain('could not be applied')
  expect(container.textContent).not.toContain('issue:lost')
})

test('E-09: a successful apply reads the beliefs again', async () => {
  const unresolved = sampleAssessment({
    issueKey: 'issue:u',
    predicate: 'role',
    displayValue: 'Lead',
  })
  const { container, seen } = await open(
    compare({ unresolved: [unresolved] }),
    { appliedCount: 1, conflicts: [], newGraphVersion: 5 },
  )
  await click(byLabel(container, 'Change Role')!)
  await enter(byLabel(container, 'New value for Role')!, 'Advisor')
  await click(buttonNamed(container, /Apply selected edits/)!)
  await waitFor(() => container.textContent.includes('Applied 1 reviewed edit'))
  await waitFor(
    () => named(seen, '/api/memory/v1/forks/fork%3Anoor/compare').length === 2,
  )
})

test('E-08: Chat this way applies to that thread, or waits for the next new one, and a discarded fork is forgotten', async () => {
  const thread = await open(compare())
  await click(buttonNamed(thread.container, 'Chat this way')!)
  expect(useActiveMemoryFork.getState().nextNewThreadFork?.forkId).toBe(
    'fork:noor',
  )
  expect(useActiveMemoryFork.getState().nextNewThreadFork?.expiresAt).toBe(
    '2999-01-01T00:00:00Z',
  )
  await discard(thread.container)
  await waitFor(() => useActiveMemoryFork.getState().nextNewThreadFork === null)

  await cleanup()
  releaseAll()
  stubTheorem(({ url }) =>
    url.pathname === '/api/memory/v1/forks/preview'
      ? preview()
      : url.pathname === '/api/memory/v1/forks'
        ? created
        : url.pathname.endsWith('/compare')
          ? compare()
          : undefined,
  )
  const view = await mount('thread-7')
  await pickPerson(view.container, 'Noor')
  await click(buttonNamed(view.container, 'Preview')!)
  await click(await creatable(view.container))
  await waitFor(
    () =>
      !buttonNamed(view.container, 'Chat this way')?.disabled &&
      buttonNamed(view.container, 'Chat this way'),
  )
  await click(buttonNamed(view.container, 'Chat this way')!)
  expect(useActiveMemoryFork.getState().byThread['thread-7']?.forkId).toBe(
    'fork:noor',
  )
  expect(useActiveMemoryFork.getState().nextNewThreadFork).toBeNull()
})

test('a comparison cannot be joined to an Incognito chat, and it says to end it', async () => {
  useIncognitoMode.getState().set('__LOCALID_new', true)
  try {
    const { container } = await open(compare())
    expect(buttonNamed(container, 'Chat this way')!.disabled).toBe(true)
    expect(container.textContent).toContain('End Incognito to chat this way.')
  } finally {
    useIncognitoMode.setState({ byThread: {} })
  }
})

test('E-07: a source to leave out is chosen from the connected ones, by name', async () => {
  const seen = stubTheorem(({ url }) => {
    if (url.pathname.endsWith('/sources/adapters'))
      return {
        localProcessorAvailable: true,
        adapters: [
          {
            id: 'chatgpt-export',
            label: 'ChatGPT export',
            kind: 'general',
            transport: 'file_only',
            available: true,
          },
        ],
      }
    if (url.pathname.endsWith('/sources'))
      return {
        sources: [
          {
            id: 'src:9',
            adapter: 'chatgpt-export',
            accountRef: 'avery@example.test',
          },
        ],
      }
    if (url.pathname.endsWith('/forks/preview')) return preview()
    return undefined
  })
  const { container } = await mount()
  const option = await waitFor(() =>
    container.querySelector<HTMLOptionElement>('option[value="src:9"]'),
  )
  expect(option.textContent).toBe('ChatGPT export · avery@example.test')
  const select = byLabel(
    container,
    'Source to leave out',
  ) as unknown as HTMLSelectElement
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLSelectElement.prototype,
      'value',
    )!.set!.call(select, 'src:9')
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await click(buttonNamed(container, 'Preview')!)
  await waitFor(() => named(seen, '/api/memory/v1/forks/preview').length === 1)
  expect(named(seen, '/api/memory/v1/forks/preview')[0]!.body).toMatchObject({
    excludeSourceIds: ['src:9'],
    label: 'Without ChatGPT export · avery@example.test',
  })
})

test('E-08: a fork the server says has expired is forgotten in every chat', async () => {
  useActiveMemoryFork.getState().set('thread-9', {
    forkId: 'fork:noor',
    label: 'Without Noor',
    isolationMode: 'strict',
    excludedSummary: 'Noor',
    expiresAt: '2999-01-01T00:00:00Z',
  })
  stubTheorem(({ url }) => {
    if (url.pathname === '/api/memory/v1/forks/preview') return preview()
    if (url.pathname === '/api/memory/v1/forks') return created
    if (url.pathname.endsWith('/compare'))
      return problem(410, 'This fork has expired')
    return undefined
  })
  const { container } = await mount()
  await pickPerson(container, 'Noor')
  await click(buttonNamed(container, 'Preview')!)
  await click(await creatable(container))
  await waitFor(() => container.textContent.includes('This fork has expired'))
  expect(useActiveMemoryFork.getState().byThread['thread-9']).toBeUndefined()
})

test('a fork is strict and excludes connected evidence unless the person changes it, and a changed row can be applied', async () => {
  const changed = sampleAssessment({
    issueKey: 'issue:c',
    predicate: 'pace',
    displayValue: 'Slow',
  })
  const { container, seen } = await open(
    compare({ changedScopeOrStrength: [changed] }),
  )
  expect(named(seen, '/api/memory/v1/forks')[0]!.body).toMatchObject({
    strict: true,
    mode: 'exclude_connected_evidence',
  })
  expect(byLabel(container, 'Change Pace')).not.toBeNull()

  await cleanup()
  releaseAll()
  const again = stubTheorem(({ url }) =>
    url.pathname.endsWith('/forks/preview') ? preview() : undefined,
  )
  const view = await mount()
  const radio = [...view.container.querySelectorAll('label')]
    .find((label) => label.textContent.includes('Only remove mentions'))!
    .querySelector('input')!
  await click(radio)
  await click(buttonNamed(view.container, 'Preview')!)
  await waitFor(() => named(again, '/api/memory/v1/forks/preview').length === 1)
  expect(named(again, '/api/memory/v1/forks/preview')[0]!.body!.mode).toBe(
    'remove_mentions',
  )
})

test('opened on a subject, the comparison is made at once when nothing needs deciding, and names what is left out', async () => {
  const seen = stubTheorem(({ url }) => {
    if (url.pathname === '/api/memory/v1/forks/preview') return preview()
    if (url.pathname === '/api/memory/v1/forks') return created
    if (url.pathname.endsWith('/compare')) return compare()
    return undefined
  })
  const { container } = await mountWithRouter(() => (
    <WithoutView
      subject={subjectRef({ kind: 'person', id: 'person:noor', name: 'Noor' })}
    />
  ))
  await waitFor(() =>
    container.textContent.includes('Evidence comparison only.'),
  )
  expect(container.querySelector('h1')!.textContent).toBe('Without Noor')
  expect(named(seen, '/api/memory/v1/forks/preview')).toHaveLength(1)
  expect(named(seen, '/api/memory/v1/forks')[0]!.body).toMatchObject({
    excludePersonIds: ['person:noor'],
  })
  expect(container.textContent).not.toContain('person:noor')
})

test('opened on a subject with a doubtful match, it asks before making anything', async () => {
  const seen = stubTheorem(({ url }) =>
    url.pathname === '/api/memory/v1/forks/preview'
      ? preview([{ id: 'person:noor-2', label: 'Noor Rahman' }])
      : undefined,
  )
  const { container } = await mountWithRouter(() => (
    <WithoutView
      subject={subjectRef({ kind: 'person', id: 'person:noor', name: 'Noor' })}
    />
  ))
  await waitFor(() => buttonNamed(container, /^Compare without/))
  expect(container.textContent).toContain('Noor Rahman')
  expect(named(seen, '/api/memory/v1/forks')).toHaveLength(0)
})

/** Discarding is asked about before it is done. */
async function discard(container: ParentNode) {
  await click(buttonNamed(container, 'Discard…')!)
  const dialog = await waitFor(() =>
    [...document.querySelectorAll('[role="dialog"]')].find((node) =>
      node.textContent.includes('Discard this comparison'),
    ),
  )
  expect(dialog.textContent).toContain('Edits you already applied stay')
  await click(buttonNamed(dialog, 'Discard')!)
}

const noorSubject = () =>
  subjectRef({ kind: 'person', id: 'person:noor', name: 'Noor' })

const made = (rows: Partial<MemoryForkCompareResponse> = {}) =>
  stubTheorem(({ url }) => {
    if (url.pathname === '/api/memory/v1/forks/preview') return preview()
    if (url.pathname === '/api/memory/v1/forks') return created
    if (url.pathname.endsWith('/compare')) return compare(rows)
    return undefined
  })

const deletes = (seen: StubbedRequest[]) =>
  seen.filter(
    (r) => r.method === 'DELETE' && r.url.pathname.includes('/forks/'),
  )

const openWithout = async () => {
  const subject = noorSubject()
  const view = await mountWithRouter(() => <WithoutView subject={subject} />)
  await waitFor(() =>
    view.container.textContent.includes('Evidence comparison only.'),
  )
  return view
}

test('A9: Keep for later keeps it, Discard asks first and then deletes', async () => {
  const seen = made()
  const first = await openWithout()
  await click(buttonNamed(first.container, 'Keep for later')!)
  expect(deletes(seen)).toHaveLength(0)
  await cleanup()

  const again = await openWithout()
  expect(named(seen, '/api/memory/v1/forks')).toHaveLength(1)
  await discard(again.container)
  await waitFor(() => deletes(seen).length === 1)
})

test('A9: an expired comparison can always be left, without asking the server again', async () => {
  const seen = stubTheorem(({ url }) => {
    if (url.pathname === '/api/memory/v1/forks/preview') return preview()
    if (url.pathname === '/api/memory/v1/forks') return created
    if (url.pathname.endsWith('/compare'))
      return problem(410, 'This fork has expired')
    return undefined
  })
  const subject = noorSubject()
  const { container } = await mountWithRouter(() => (
    <WithoutView subject={subject} />
  ))
  await click(await waitFor(() => buttonNamed(container, 'Leave')))
  expect(deletes(seen)).toHaveLength(0)
  expect(buttonNamed(container, 'Keep for later')).toBeUndefined()
})

test('A9: every identity left out is named, and each extra one can be taken back', async () => {
  const seen = stubTheorem(({ url }) =>
    url.pathname === '/api/memory/v1/forks/preview'
      ? preview([{ id: 'person:noor-2', label: 'Noor Rahman' }])
      : undefined,
  )
  const subject = noorSubject()
  const { container } = await mountWithRouter(() => (
    <WithoutView subject={subject} />
  ))
  await click(
    await waitFor(() => byLabel(container, 'Also leave out Noor Rahman')),
  )
  await waitFor(() => named(seen, '/api/memory/v1/forks/preview').length === 2)
  const remove = await waitFor(() =>
    byLabel(container, 'Stop leaving out Noor Rahman'),
  )
  await click(remove)
  await waitFor(() => named(seen, '/api/memory/v1/forks/preview').length === 3)
  expect(named(seen, '/api/memory/v1/forks/preview')[2]!.body).toMatchObject({
    excludePersonIds: ['person:noor'],
  })
})

test('A7: a change of width keeps the comparison and what was typed into it', async () => {
  const role = sampleAssessment({
    issueKey: 'issue:u',
    predicate: 'role',
    displayValue: 'Lead',
  })
  const seen = made({ unresolved: [role] })
  const first = await openWithout()
  await click(byLabel(first.container, 'Change Role')!)
  await enter(byLabel(first.container, 'New value for Role')!, 'Workshop lead')
  await cleanup()

  const again = await openWithout()
  await waitFor(() => byLabel(again.container, 'New value for Role'))
  expect(byLabel(again.container, 'New value for Role')!.value).toBe(
    'Workshop lead',
  )
  expect(named(seen, '/api/memory/v1/forks/preview')).toHaveLength(1)
  expect(named(seen, '/api/memory/v1/forks')).toHaveLength(1)
})

/* A kept comparison is found again: only its id is stored, per account. */

const KEPT_KEY = 'theorem.kept-forks:t1:p1'
const HELD = 'fork:person:person:noor'

const reopen = async (compareReply: () => Response | object) => {
  const seen = stubTheorem(({ url }) => {
    if (url.pathname.endsWith('/compare')) return compareReply()
    if (url.pathname === '/api/memory/v1/forks/preview') return preview()
    if (url.pathname === '/api/memory/v1/forks') return created
    return undefined
  })
  const records = window.fetch
  const crm = fixtureFetch(createFixtureServer())
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    String(input instanceof Request ? input.url : input).includes('/graphql')
      ? crm(input, init)
      : records(input, init)) as typeof fetch
  const { container } = await mountWithRouter(() => (
    <WithoutView subject="person:person:noor" />
  ))
  return { container, seen }
}

test('after a reload, Try without offers the comparison that was kept', async () => {
  window.localStorage.setItem(KEPT_KEY, JSON.stringify({ [HELD]: 'fork:noor' }))
  const { container, seen } = await reopen(() => compare())
  const openKept = await waitFor(() =>
    buttonNamed(container, 'Open the kept comparison'),
  )
  expect(named(seen, '/api/memory/v1/forks/preview')).toHaveLength(0)
  await click(openKept)
  await waitFor(() =>
    container.textContent.includes('Evidence comparison only.'),
  )
  expect(named(seen, '/api/memory/v1/forks/fork%3Anoor/compare')).toHaveLength(
    1,
  )
})

test('a kept comparison the server dropped is forgotten and said so', async () => {
  window.localStorage.setItem(KEPT_KEY, JSON.stringify({ [HELD]: 'fork:noor' }))
  const { container } = await reopen(() =>
    problem(410, 'This fork has expired'),
  )
  await click(
    await waitFor(() => buttonNamed(container, 'Open the kept comparison')),
  )
  await waitFor(() => buttonNamed(container, 'Leave'))
  expect(window.localStorage.getItem(KEPT_KEY)).toBe('{}')
})

test("another account's kept comparison is not offered", async () => {
  window.localStorage.setItem(
    'theorem.kept-forks:t2:p2',
    JSON.stringify({ [HELD]: 'fork:other' }),
  )
  const { container, seen } = await reopen(() => compare())
  await waitFor(() => named(seen, '/api/memory/v1/forks/preview').length === 1)
  expect(buttonNamed(container, 'Open the kept comparison')).toBeUndefined()
})

test('keeping a comparison with unapplied edits says they are not kept', async () => {
  const unresolved = sampleAssessment({
    issueKey: 'issue:u',
    predicate: 'role',
    displayValue: 'Lead',
  })
  const { container } = await open(compare({ unresolved: [unresolved] }))
  await click(byLabel(container, 'Change Role')!)
  await waitFor(() =>
    container.textContent.includes('Edits you have not applied are not kept.'),
  )
  await click(buttonNamed(container, 'Keep for later')!)
  const stored = window.localStorage.getItem(KEPT_KEY)
  expect(stored ?? '').not.toContain('Lead')
})

test('a reopened comparison says what it covers and until when, read from the server', async () => {
  window.localStorage.setItem(KEPT_KEY, JSON.stringify({ [HELD]: 'fork:noor' }))
  const seen = stubTheorem(({ url }) => {
    if (url.pathname.endsWith('/compare')) return compare()
    if (url.pathname === '/api/memory/v1/forks/fork%3Anoor') return created
    return undefined
  })
  const { container } = await mountWithRouter(() => (
    <WithoutView subject="person:person:noor" />
  ))
  await click(
    await waitFor(() => buttonNamed(container, 'Open the kept comparison')),
  )
  await waitFor(() => container.textContent.includes('Available until Jan 1, 2999'))
  expect(container.textContent).toContain('written together')
  expect(named(seen, '/api/memory/v1/forks/fork%3Anoor')).toHaveLength(1)
})

const directly = async () => {
  made()
  const subject = noorSubject()
  const view = await mountWithRouter(() => <WithoutView subject={subject} />)
  await waitFor(() => view.container.textContent.includes('Evidence comparison only.'))
  return view
}

test('a comparison opened by its address returns to its subject, never to whatever was before it', async () => {
  const view = await directly()
  await click(buttonNamed(view.container, 'Keep for later')!)
  await waitFor(() =>
    JSON.stringify(view.router.state.location.search).includes('person:noor'),
  )
  expect(JSON.stringify(view.router.state.location.search)).toContain('person')
})

test('the notice that one expired is gone once another is previewed', async () => {
  let gone = true
  stubTheorem(({ url }) => {
    if (url.pathname === '/api/memory/v1/forks/preview') return preview([{ id: 'person:noor-2', label: 'Noor Rahman' }])
    if (url.pathname === '/api/memory/v1/forks') return created
    if (url.pathname.endsWith('/compare'))
      return gone ? problem(410, 'This fork has expired') : compare()
    return undefined
  })
  const subject = noorSubject()
  const { container } = await mountWithRouter(() => <WithoutView subject={subject} />)
  await click(await waitFor(() => buttonNamed(container, /^Compare without/)))
  await click(await waitFor(() => buttonNamed(container, 'Leave')))
  gone = false
  await waitFor(() => container.textContent.includes('This comparison has expired'))
  await cleanup()

  // Coming back previews again, and the old notice is not said beside it.
  const again = await mountWithRouter(() => <WithoutView subject={subject} />)
  await waitFor(() => again.container.textContent.includes('Noor Rahman'))
  expect(again.container.textContent).not.toContain('This comparison has expired')
})

test('complete fork comparison shows no incomplete coverage notice when reasons are absent or empty', async () => {
  const first = await open(compare())
  expect(first.container.textContent).not.toContain('Incomplete coverage')
  expect(first.container.querySelector('[role="status"]')).toBeNull()
  await cleanup()
  window.fetch = realFetch
  releaseAll()

  const second = await open(compare({ incompleteCoverageReasons: [] }))
  expect(second.container.textContent).not.toContain('Incomplete coverage')
  expect(second.container.querySelector('[role="status"]')).toBeNull()
})

test('incomplete fork comparison shows an accessible notice for omitted mixed summaries without leaking internal IDs', async () => {
  const { container } = await open(
    compare({
      incompleteCoverageReasons: [
        'omitted mixed summary claim:m08-mixed-insep that cannot be rebuilt from allowed sources',
      ],
    }),
  )
  const notice = container.querySelector('[role="status"]')
  expect(notice).not.toBeNull()
  expect(notice!.textContent).toBe(
    'Incomplete coverage: 1 mixed summary could not be separated and was left out.',
  )
  expect(container.textContent).not.toContain('claim:m08-mixed-insep')
})

test('incomplete fork comparison summarizes multiple and unrecognized reasons in plain language without leaking IDs or raw errors', async () => {
  const { container } = await open(
    compare({
      incompleteCoverageReasons: [
        'omitted mixed summary claim:mix-1 that cannot be rebuilt from allowed sources',
        'omitted mixed summary claim:mix-2 that cannot be rebuilt from allowed sources',
        'fork edit op:secret-op-9 no longer applies: revision conflict at node:42',
        'untraceable_source:secret-token-abc raw internal detail',
      ],
    }),
  )
  const notice = container.querySelector('[role="status"]')
  expect(notice).not.toBeNull()
  expect(notice!.textContent).toBe(
    'Incomplete coverage: 2 mixed summaries could not be separated and were left out; 1 earlier comparison edit no longer applied; 1 other item could not be included.',
  )
  for (const leaked of [
    'claim:mix-1',
    'claim:mix-2',
    'op:secret-op-9',
    'node:42',
    'revision conflict',
    'untraceable_source',
    'secret-token-abc',
    'raw internal detail',
  ]) {
    expect(container.textContent).not.toContain(leaked)
  }
})
