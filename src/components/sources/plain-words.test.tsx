import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { act } from 'react'
import {
  buttonNamed,
  cleanup,
  click,
  waitFor,
} from '../../../test/blocks/render'
import {
  MemoryIndex,
  byLabel,
  mountWithRouter,
  stubTheorem,
} from '../crm/memory-test-kit'
import { clearReceipts } from '@/components/crm/review-decisions'
import { releaseAll } from '@/components/crm/held-state'
import { ImportList } from '@/components/settings/import-list'
import { useImports } from '@/lib/theorem/imports'
import { RestoreArchiveSection } from './archive-panel'
import { endRestorePreview } from './restore-preview'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
const realFetch = window.fetch

beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))
afterEach(async () => {
  clearReceipts()
  releaseAll()
  await cleanup()
  window.fetch = realFetch
})

/** What is read without opening anything. */
function inSight(node: Element) {
  const copy = node.cloneNode(true) as Element
  copy.querySelectorAll('details').forEach((details) => details.remove())
  return copy.textContent
}
const disclosed = (node: Element) =>
  [...node.querySelectorAll('details')].map((d) => d.textContent).join(' ')

/** A source as the joined server may send it: no account, some undated items. */
const source = {
  id: 'src:1',
  adapter: 'chatgpt-export',
  preset: 'full_history',
  processingLocation: 'hosted',
  status: 'error',
  keepUpToDate: false,
  grantRevision: 2,
  policyEpoch: 1,
  lastRunId: 'run:1',
  undatedItems: 3,
  counts: {
    read: 9,
    filed: 9,
    searchable: 9,
    hypothesesPending: 0,
    applied: 0,
    held: 0,
    duplicate: 0,
    excluded: 0,
    quarantined: 1,
    failed: 0,
  },
  coveredIntervals: [],
  gaps: [],
  actionableErrors: [
    {
      code: 'analysis_failed',
      message: 'The model service refused the key. Theorem will try again.',
      detail: 'HTTP 401 Unauthorized from provider',
      reason: 'extraction_setup_key',
    },
    { code: 'filing_failed', detail: 'serde: missing field `ts`' },
  ],
}

const sourceServer = (over: object = {}, connection: object = {}) =>
  stubTheorem(({ url }) => {
    if (url.pathname.endsWith('/sources/adapters'))
      return { localProcessorAvailable: false, adapters: [] }
    if (url.pathname.endsWith('/sources'))
      return { sources: [{ ...source, ...over }] }
    if (url.pathname.includes('/sources/connections/')) return connection
    if (url.pathname.endsWith('/events'))
      return {
        runId: 'run:1',
        nextCursor: 1,
        completed: true,
        events: [
          {
            seq: 1,
            stage: 'quarantined',
            disposition: 'quarantined',
            detail: 'non-authoritative absence cannot infer deletion',
            title: 'Trip notes',
            at: '2026-12-20T00:00:00Z',
          },
          {
            seq: 2,
            stage: 'filed',
            disposition: 'filed',
            at: '2026-12-20T00:00:00Z',
          },
        ],
      }
    if (url.pathname.endsWith('/control'))
      return Response.json(
        {
          title: 'The source could not be saved',
          code: 'storage_unavailable',
          detail: 'redb: lock poisoned',
        },
        { status: 503 },
      )
    return undefined
  })

test('a source with no account says its errors in plain words and keeps the technical text aside', async () => {
  sourceServer()
  const { container } = await mountWithRouter(
    () => <MemoryIndex view="default:sources" />,
    '/index?view=default%3Asources&item=source:src%3A1',
  )
  const panel = await waitFor(() => container.querySelector('aside'))
  await waitFor(() => panel.textContent.includes('Trip notes'))
  expect(inSight(panel)).toContain('The model service refused the key.')
  expect(inSight(panel)).toContain('Something went wrong with this source.')
  expect(inSight(panel)).toContain('Not named')
  expect(inSight(panel)).toContain('3 items carry no date')
  expect(inSight(container)).not.toContain('HTTP 401')
  expect(inSight(container)).not.toContain('serde')
  expect(inSight(container)).not.toContain('extraction_setup_key')
  expect(inSight(container)).not.toContain('non-authoritative')
  for (const technical of ['HTTP 401', 'serde', 'non-authoritative'])
    expect(disclosed(panel)).toContain(technical)
  expect(container.textContent).not.toContain('undefined')
})

test('an unfinished removal is running, with its last error aside', async () => {
  sourceServer(
    { status: 'erasing', actionableErrors: [] },
    {
      erasure: {
        state: 'running',
        attempts: 4,
        error: 'index: connection reset',
        derivativesCleared: false,
      },
    },
  )
  const { container } = await mountWithRouter(
    () => <MemoryIndex />,
    '/index?item=source:src%3A1',
  )
  await waitFor(() => container.textContent.includes('Removal is running'))
  const panel = container.querySelector('aside')!
  expect(inSight(panel)).toContain('4 attempts so far')
  expect(inSight(panel)).toContain('The last try did not finish.')
  expect(inSight(panel)).not.toContain('connection reset')
  expect(disclosed(panel)).toContain('connection reset')
  expect(panel.textContent).not.toContain('failed')
})

test('a source change that is refused says the plain title', async () => {
  sourceServer({ status: 'active', actionableErrors: [] })
  const { container } = await mountWithRouter(
    () => <MemoryIndex />,
    '/index?item=source:src%3A1',
  )
  await click(
    await waitFor(() => container.querySelector('[aria-label^="Actions for"]')),
  )
  await click(
    await waitFor(() =>
      [...document.querySelectorAll('[role="menuitem"]')].find((n) =>
        n.textContent.startsWith('Pause'),
      ),
    ),
  )
  const panel = container.querySelector('aside')!
  await waitFor(() =>
    panel.textContent.includes('The source could not be saved'),
  )
  expect(inSight(panel)).not.toContain('redb')
  expect(disclosed(panel)).toContain('redb')
})

const record = {
  importId: 'i1',
  projectId: 'p',
  kind: 'text',
  title: 'Tea notes',
  createdAtMs: 1,
  updatedAtMs: 1,
}

test('an import says what is wrong for the person, and never a code', async () => {
  stubTheorem(({ url }) =>
    url.pathname.endsWith('/imports')
      ? {
          items: [
            {
              ...record,
              status: 'extracting',
              error: {
                code: 'import_model_setup',
                detail: 'The model you chose does not exist. Pick another.',
                technicalDetail: 'HTTP 404 model_not_found',
              },
            },
            {
              ...record,
              importId: 'i2',
              title: 'Old page',
              status: 'failed',
              error: { code: 'import_fetch_status' },
            },
          ],
        }
      : undefined,
  )
  const { container } = await mountWithRouter(() => (
    <ImportList
      projectId="p"
      query={useImports('p')}
      unsearchable={undefined}
      hideRecallPromise={false}
    />
  ))
  await waitFor(() => container.textContent.includes('Old page'))
  expect(inSight(container)).toContain('The model you chose does not exist.')
  expect(inSight(container)).toContain('This import did not finish.')
  expect(container.textContent).not.toContain('import_fetch_status')
  expect(inSight(container)).not.toContain('404')
  expect(disclosed(container)).toContain('404')
})

const staged = {
  stagingId: 'stage:1',
  validIntegrity: true,
  principalRemap: { a: 'b' },
  collisions: [],
  counts: { claims: 3 },
}

async function previewThen(restore: () => Response) {
  const seen = stubTheorem(({ url }) =>
    url.pathname.endsWith('/archive/preview')
      ? staged
      : url.pathname.endsWith('/archive/restore')
        ? restore()
        : undefined,
  )
  const { container } = await mountWithRouter(() => <RestoreArchiveSection />)
  const input = byLabel(container, 'Archive file')!
  await act(async () => {
    Object.defineProperty(input, 'files', {
      value: [new File([new Uint8Array([1, 2])], 'memory.archive')],
      configurable: true,
    })
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await click(
    await waitFor(() => {
      const button = buttonNamed(container, 'Preview restore')
      return button && !button.disabled ? button : undefined
    }),
  )
  await waitFor(() => container.textContent.includes('Integrity verified'))
  return { container, seen }
}

async function restoreNow(container: HTMLElement) {
  await click(container.querySelector('[aria-label^="Confirm"]')!)
  await click(buttonNamed(container, 'Restore archive')!)
}

const UNFINISHED = 'The restore did not finish. Restore the file again'

test('a restore that stopped says so, keeps the technical text aside and can be run again', async () => {
  const { container } = await previewThen(() =>
    Response.json(
      {
        title: `${UNFINISHED}: until then you may see statements you had set aside or excluded`,
        code: 'archive_restore_unfinished',
        detail: 'redb: write failed',
      },
      { status: 500 },
    ),
  )
  await restoreNow(container)
  await waitFor(() => container.textContent.includes(UNFINISHED))
  expect(inSight(container)).not.toContain('redb')
  expect(disclosed(container)).toContain('redb')
  expect(buttonNamed(container, 'Restore archive')!.disabled).toBe(false)
})

test('a restore with no answer is treated as unfinished', async () => {
  const { container } = await previewThen(() => {
    throw new TypeError('Failed to fetch')
  })
  await restoreNow(container)
  await waitFor(() =>
    container.textContent.includes('The restore may not have finished.'),
  )
  expect(inSight(container)).not.toContain('Failed to fetch')
})

/** Nothing of the old preview is left, and the file is asked for again. */
async function askedForAgain(container: HTMLElement, why: RegExp) {
  await waitFor(
    () => buttonNamed(container, 'Choose the file again')?.disabled === false,
  )
  expect(container.textContent).toMatch(why)
  expect(container.textContent).not.toContain('Integrity verified')
  expect(container.textContent).not.toContain('memory.archive')
  expect(buttonNamed(container, 'Restore archive')).toBeUndefined()
  expect(buttonNamed(container, 'Preview restore')!.disabled).toBe(true)
  let asked = 0
  byLabel(container, 'Archive file')!.addEventListener(
    'click',
    () => (asked += 1),
  )
  await click(buttonNamed(container, 'Choose the file again')!)
  expect(asked).toBe(1)
}

const FORGOT = /Forgetting something removes/
const EXPIRED = /keeps a chosen file for only 10 minutes/
const notStaged = () =>
  Response.json(
    { title: 'No such staged archive', code: 'archive_staging_not_found' },
    { status: 404 },
  )

test('a preview the server has dropped ends, without blaming a forget', async () => {
  const { container } = await previewThen(notStaged)
  await restoreNow(container)
  await askedForAgain(container, EXPIRED)
  expect(container.textContent).not.toMatch(/forg[eo]t/i)
  expect(container.textContent).not.toContain('No such staged archive')
})

test('forgetting something in this app ends an open preview at once', async () => {
  const { container } = await previewThen(() => Response.json({}))
  await act(async () => endRestorePreview('forgot'))
  await askedForAgain(container, FORGOT)
})

test('a forget while the restore is on its way is still the reason given', async () => {
  const { container } = await previewThen(() => {
    endRestorePreview('forgot')
    return notStaged()
  })
  await restoreNow(container)
  await askedForAgain(container, FORGOT)
  expect(container.textContent).not.toMatch(EXPIRED)
})

test('a forget after a finished restore says nothing about a preview', async () => {
  const { container } = await previewThen(() =>
    Response.json({
      restoredRevisions: 2,
      skippedNewerLocal: 0,
      preservedDeletions: 0,
      grantsRestored: 0,
    }),
  )
  await restoreNow(container)
  await waitFor(() => container.textContent.includes('Restored 2 revisions'))
  await act(async () => endRestorePreview('forgot'))
  expect(container.textContent).toContain('Restored 2 revisions')
  expect(container.textContent).not.toContain('This preview is over')
})

test('the same technical text sent twice is shown once', async () => {
  sourceServer({
    actionableErrors: [
      {
        code: 'x',
        message: 'An item could not be filed.',
        detail: 'boom: 17',
        technicalDetail: 'boom: 17',
      },
    ],
  })
  const { container } = await mountWithRouter(
    () => <MemoryIndex />,
    '/index?item=source:src%3A1',
  )
  await waitFor(() =>
    container.textContent.includes('An item could not be filed.'),
  )
  expect(
    disclosed(container.querySelector('aside')!).split('boom: 17'),
  ).toHaveLength(2)
})
