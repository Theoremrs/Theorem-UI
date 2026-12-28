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
  mountWithRouter,
  problem,
  stubTheorem,
} from '../crm/memory-test-kit'
import { setMachinePairing } from '@/lib/machine/machine'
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
async function setUp(answers: boolean) {
  setMachinePairing({ url: NODE, token: 't'.repeat(32) })
  const seen = stubTheorem(({ url }) => {
    if (url.origin === NODE) {
      if (!answers) return Response.json({}, { status: 404 })
      if (url.pathname.endsWith('/sources/adapters')) return adapters
      if (url.pathname.endsWith('/sources/preview'))
        return Response.json({ title: 'seen' }, { status: 422 })
    }
    if (url.pathname.endsWith('/sources/adapters')) return adapters
    if (url.pathname.endsWith('/sources')) return { sources: [] }
    return undefined
  })
  const { container } = await mountWithRouter(() => (
    <MemoryIndex view="default:sources" />
  ))
  await click(await waitFor(() => buttonNamed(container, 'Next'), 10_000))
  await waitFor(() => container.textContent.includes('Read by:'))
  await waitFor(() => seen.some((r) => r.url.origin === NODE))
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
  expect(preview.headers.get('Authorization')).toBe(`Bearer ${'t'.repeat(32)}`)
  expect(preview.body).toMatchObject({ processingMode: 'paired_device' })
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
