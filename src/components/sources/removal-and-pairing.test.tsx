import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { releaseAll } from '@/components/crm/held-state'
import {
  buttonNamed,
  cleanup,
  click,
  waitFor,
} from '../../../test/blocks/render'
import {
  MemoryIndex,
  byLabel,
  enter,
  mountWithRouter,
  problem,
  stubTheorem,
} from '../crm/memory-test-kit'
import { setMachinePairing } from '@/lib/machine/machine'
import { disconnectSourcePairing, pairSourceNode } from '@/lib/machine/source-pairing'
import type { SourceConnectionView } from '@/lib/theorem/memory'
import { describeControlOutcome } from './model'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
const realFetch = window.fetch

beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))
afterEach(async () => {
  await cleanup()
  await disconnectSourcePairing().catch(() => undefined)
  window.fetch = realFetch
  setMachinePairing(undefined)
  releaseAll()
})

const erasing: SourceConnectionView = {
  id: 'src:1',
  adapter: 'chatgpt-export',
  preset: 'full_history',
  accountRef: 'avery@example.test',
  processingMode: 'hosted_opt_in',
  processingLocation: 'hosted',
  status: 'erasing',
  grantRevision: 2,
  counts: { read: 1, extracted: 1, filed: 1, held: 0, failed: 0 },
  coveredIntervals: [],
  gaps: [],
  actionableErrors: [],
  surviving: [],
} as unknown as SourceConnectionView

const adapters = {
  localProcessorAvailable: true,
  adapters: [
    {
      id: 'claude-code',
      label: 'Claude Code sessions',
      kind: 'coding',
      transport: 'live',
      available: true,
    },
  ],
}

test('a removal is read from the source while it runs, and an uncounted backup is said to be unknown', async () => {
  let reads = 0
  stubTheorem(({ url }) => {
    if (url.pathname.endsWith('/sources/adapters')) return adapters
    if (url.pathname.endsWith('/sources')) return { sources: [erasing] }
    if (
      url.pathname.endsWith('/sources/connections/src%3A1') ||
      url.pathname.endsWith('/sources/connections/src:1')
    ) {
      reads += 1
      return {
        ...erasing,
        erasure:
          reads === 1
            ? { state: 'running', attempts: 1, derivativesCleared: false }
            : {
                state: 'running',
                attempts: 2,
                error: 'The index did not answer',
                derivativesCleared: false,
              },
      }
    }
    return undefined
  })
  const { container } = await mountWithRouter(
    () => <MemoryIndex />,
    '/index?item=source:src%3A1',
  )
  await waitFor(() => container.textContent.includes('Removal is running'))
  expect(container.textContent).toContain(
    'How many backups still hold it is not known.',
  )
  await waitFor(() => container.textContent.includes('The last try did not finish.'), 6000)
  expect(container.textContent).toContain('2 attempts so far.')
  expect(container.querySelector('aside details')!.textContent).toContain('The index did not answer')
})

test('a control answer with no backup count does not print one', () => {
  const said = describeControlOutcome('remove_imported_data', {
    connection: erasing,
    erasureScheduled: true,
    replicaStatus: { localCleared: true, derivativesCleared: false },
  })
  expect(said).toContain('How many backups still hold it is not known.')
  expect(said).not.toContain('undefined')
})

const NODE = 'http://127.0.0.1:47999'

/** The first-run cards, with this computer paired to another at NODE. */
async function setUp(answers: boolean, paired = true) {
  const seen = stubTheorem(({ url }) => {
    if (url.origin === NODE) {
      if (url.pathname.endsWith('/pairing/redeem'))
        return { id: 'fixture-pairing', credential: 'a'.repeat(64), expiresInSeconds: 3600 }
      if (url.pathname.endsWith('/pairing/current'))
        return new Response(null, { status: 204 })
      if (!answers) return Response.json({}, { status: 404 })
      if (url.pathname.endsWith('/sources/adapters')) return adapters
      if (url.pathname.endsWith('/sources')) return { sources: [] }
      if (url.pathname.endsWith('/sources/preview'))
        return Response.json({ title: 'seen' }, { status: 422 })
    }
    if (url.pathname.endsWith('/sources/adapters')) return adapters
    if (url.pathname.endsWith('/sources')) return { sources: [] }
    if (url.pathname.endsWith('/sources/preview')) return problem(422, 'Preview attempted')
    return undefined
  })
  if (paired) await pairSourceNode(NODE, 'b'.repeat(64))
  else setMachinePairing({ url: NODE, token: 't'.repeat(32) })
  const { container } = await mountWithRouter(() => (
    <MemoryIndex view="default:sources" />
  ))
  await click(await waitFor(() => buttonNamed(container, 'Next'), 10_000))
  await waitFor(() => container.textContent.includes('Read by:'))
  if (paired) await waitFor(() => seen.some((r) => r.url.origin === NODE && r.url.pathname.endsWith('/sources/adapters')))
  return { container, seen }
}

const offered = (container: ParentNode) =>
  buttonNamed(container, /Paired computer/)

test('a pairing whose node cannot list sources is not offered', async () => {
  const { container } = await setUp(false)
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(offered(container)).toBeUndefined()
})

test('a node that answers is offered, and the setup then goes to it', async () => {
  const { container, seen } = await setUp(true)
  await click(await waitFor(() => offered(container)))
  await click(buttonNamed(container, 'Next')!)
  await click(await waitFor(() => buttonNamed(container, 'Preview source')))
  const preview = await waitFor(() =>
    seen.find((r) => r.url.pathname.endsWith('/sources/preview')),
  )
  expect(preview.url.origin).toBe(NODE)
  expect(preview.headers.get('X-Theorem-Source-Pairing')).toBe('a'.repeat(64))
  expect(preview.headers.has('Authorization')).toBe(false)
  expect(preview.body).toMatchObject({ processingMode: 'paired_device' })
})

test('compute pairing alone does not grant access to Sources', async () => {
  const { container, seen } = await setUp(true, false)
  expect(offered(container)).toBeUndefined()
  expect(seen.some((request) => request.url.origin === NODE)).toBe(false)
})

test('local source IDs, explanations and surviving records stay with the paired computer', async () => {
  const local = {
    ...erasing,
    id: 'local-source-reference',
    adapter: 'claude-code',
    status: 'active',
    lastRunId: 'local-run-reference',
  }
  const seen = stubTheorem(({ url }) => {
    if (url.pathname.endsWith('/sources/adapters')) return adapters
    if (url.pathname.endsWith('/sources'))
      return { sources: url.origin === NODE ? [local] : [] }
    if (url.origin !== NODE) return undefined
    if (url.pathname.endsWith('/pairing/redeem'))
      return { id: 'local-lease', credential: 'a'.repeat(64), expiresInSeconds: 3600 }
    if (url.pathname.includes('/runs/')) return {
      completed: true,
      events: [{ seq: 1, stage: 'filed', disposition: 'filed', explainId: 'local-belief-reference' }],
    }
    if (url.pathname.endsWith('/control')) return {
      connection: local,
      erasureScheduled: true,
      survivingIndependentRecords: ['record:Commitment/local-record-reference'],
    }
  })
  await pairSourceNode(NODE, 'b'.repeat(64))
  const { container, router } = await mountWithRouter(() => <MemoryIndex view="default:sources" />)
  await click(await waitFor(() => buttonNamed(container, 'Claude Code sessions')))
  await waitFor(() => container.textContent.includes('review explanations'))
  expect(router.state.location.href).not.toContain(local.id)
  expect(buttonNamed(container, 'Explain')).toBeUndefined()
  const panel = container.querySelector('aside')!
  await click(await waitFor(() => panel.querySelector('[aria-label^="Actions for"]')))
  const menu = () => [...document.querySelectorAll('[role^="menuitem"]')]
  await waitFor(() => menu().length > 0)
  expect(menu().map((row) => row.textContent)).toContain('Review local records in Platinum')
  expect(menu().map((row) => row.textContent)).not.toContain('Review all questions')
  expect(menu().map((row) => row.textContent)).not.toContain('Try without this source…')
  await click(await waitFor(() => menu().find((row) => row.textContent === 'Remove imported data…')))
  await click(await waitFor(() => buttonNamed(document, 'Yes, remove it')))
  await waitFor(() => panel.textContent.includes('review the records that remain'))
  expect(panel.textContent).not.toContain('local-record-reference')
  expect(panel.querySelector('[aria-label="Records that remain"]')).toBeNull()
  expect(seen.some((request) =>
    request.url.origin === NODE && request.url.pathname.includes('/local-source-reference/control'),
  )).toBe(true)
  expect(seen.filter((request) => request.url.origin !== NODE).some((request) =>
    /local-(?:source|run|belief|record)-reference/.test(request.url.href + JSON.stringify(request.body)),
  )).toBe(false)
})

test('changing how a source is read clears the paired folder before a new preview', async () => {
  const { container, seen } = await setUp(true)
  await click(await waitFor(() => offered(container)))
  await click(buttonNamed(container, 'Next')!)
  await enter(await waitFor(() => byLabel(container, 'Folders to read')), '/private/paired-fixture')
  await click(buttonNamed(container, 'Back')!)
  await click(buttonNamed(container, /Save on this computer/)!)
  await click(buttonNamed(container, 'Next')!)
  expect(await waitFor(() => byLabel(container, 'Folders to read'))).toHaveProperty('value', '')
  await click(await waitFor(() => buttonNamed(container, 'Preview source')))
  const request = await waitFor(() => seen.find((row) => row.url.pathname.endsWith('/sources/preview')))
  expect(request.url.origin).not.toBe(NODE)
  expect(JSON.stringify(request.body)).not.toContain('/private/paired-fixture')
  expect(request.body?.deviceRef).toBeUndefined()
})

test('a command that erases nothing says nothing about clearing', () => {
  const nothingRemoved = {
    connection: erasing,
    erasureScheduled: false,
    replicaStatus: { localCleared: false, derivativesCleared: false },
  }
  for (const command of ['pause', 'resume', 'disconnect', 'stop_using'] as const)
    expect(describeControlOutcome(command, nothingRemoved)).not.toMatch(/clear|backup/i)
  // A disconnect that scheduled no erasure kept what was read.
  expect(describeControlOutcome('disconnect', nothingRemoved)).toContain('History retained.')
  expect(
    describeControlOutcome('disconnect', { ...nothingRemoved, erasureScheduled: true }),
  ).toContain('Still being cleared here.')
})

async function openErasing(read: () => unknown, row = erasing) {
  stubTheorem(({ url }) => {
    if (url.pathname.endsWith('/sources/adapters')) return adapters
    if (url.pathname.endsWith('/sources')) return { sources: [row] }
    if (url.pathname.includes('/sources/connections/')) return read() as object
    return undefined
  })
  return mountWithRouter(() => <MemoryIndex />, '/index?item=source:src%3A1')
}

test('a status read that fails says so and can be tried again, never as finished', async () => {
  let ok = false
  const { container } = await openErasing(() =>
    ok
      ? { erasure: { state: 'running', attempts: 1, derivativesCleared: false } }
      : problem(404, 'Not found'),
  )
  await waitFor(() => container.textContent.includes('could not be checked'))
  expect(container.textContent).not.toContain('Removed.')
  ok = true
  await click(buttonNamed(container, 'Try again')!)
  await waitFor(() => container.textContent.includes('Removal is running'))
  expect(container.textContent).not.toContain('could not be checked')
})

test('a later failed read keeps the last known status and says it is old', async () => {
  let ok = true
  const { container } = await openErasing(() =>
    ok
      ? { erasure: { state: 'running', attempts: 1, derivativesCleared: false } }
      : problem(503, 'Unavailable'),
  )
  await waitFor(() => container.textContent.includes('Removal is running'))
  ok = false
  await waitFor(() => container.textContent.includes('could not be checked'), 8000)
  expect(container.textContent).toContain('Removal is running')
  expect(container.textContent).toContain('Last known')
}, 15_000)

test('a source that is not being removed says nothing of a status it cannot read', async () => {
  let asked = 0
  const { container } = await openErasing(
    () => ((asked += 1), problem(404, 'Not found')),
    { ...erasing, status: 'active' } as SourceConnectionView,
  )
  await waitFor(() => asked > 0)
  await new Promise((resolve) => setTimeout(resolve, 100))
  expect(container.textContent).not.toContain('could not be checked')
})
