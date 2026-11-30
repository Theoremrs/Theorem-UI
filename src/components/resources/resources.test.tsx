// SOURCING: bun:test over the shared resource components (this folder) mounted with React into happy-dom through test/blocks/render, against in-memory providers. No network and no Theorem.
import { act } from 'react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { TheoremError } from '@theoremharness/sdk'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import { useContributions } from '@/lib/contributions/registry'
import type { Dependency } from '@/lib/dependencies/dependency'
import { installBackend } from '@/lib/resources/backend'
import { httpBackend } from '@/lib/resources/backend-http'
import {
  registerProvider,
  useResourceProviders,
} from '@/lib/resources/registry'
import type {
  ReferenceOccurrence,
  ResourceProvider,
  SearchPage,
} from '@/lib/resources/provider'
import type { ResourceRef } from '@/lib/resources/types'
import { Embed, EmbedRoot } from './embed'
import { ReferencesPanel } from './references-panel'
import { ResourceChip, chipLabel } from './resource-chip'
import { ResourcePicker } from './resource-picker'
import { ResourcePreview } from './resource-preview'

beforeEach(() => {
  useResourceProviders.setState({ providers: new Map() })
  useContributions.setState({ contributions: new Map(), conflicts: [] })
})
afterEach(async () => {
  await cleanup()
})

const ticket = (id: string): ResourceRef => ({
  resource: { kind: 'extension', extensionKind: 'acme.ticket', id },
  hint: { label: 'Fix the kiln' },
  revision: { mode: 'live' },
})

const provider = (over: Partial<ResourceProvider>): ResourceProvider => ({
  id: 'acme.tickets',
  label: 'Tickets',
  serves: ['acme.ticket'],
  support: {},
  ...over,
})

const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 20))
  })

describe('chip', () => {
  test('shows the hint only while asking, and never after the owner says it is unavailable', async () => {
    let access: 'ready' | 'inaccessible' = 'ready'
    let changed: (() => void) | undefined
    let calls = 0
    // Only the first answer is slow, so the first paint is still asking.
    const slow = () =>
      calls++ === 0 ? new Promise((r) => setTimeout(r, 40)) : undefined
    registerProvider(
      provider({
        support: { resolve: true, changes: true },
        resolve: async () => {
          await slow()
          return access === 'ready'
            ? {
                state: 'ready',
                meta: {
                  title: 'Fix the kiln (verified)',
                  typeLabel: 'Ticket',
                  actions: ['open'],
                },
              }
            : { state: 'inaccessible' }
        },
        subscribe: (_r, onChange) => {
          changed = onChange
          return () => {}
        },
      }),
    )
    const { container } = await render(
      <ResourceChip resourceRef={ticket('1')} />,
    )
    // First paint: the hint, marked as not yet checked.
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull()
    expect(container.textContent).toContain('Fix the kiln')
    await waitFor(() => container.textContent.includes('(verified)'))
    access = 'inaccessible'
    await act(async () => changed?.())
    await waitFor(() =>
      container.querySelector('[data-resource-state="inaccessible"]'),
    )
    expect(container.textContent).not.toContain('Fix the kiln')
    expect(container.textContent).toContain('acme.ticket')
  })

  test('chipLabel marks an unchecked hint and drops it for any non-ready answer', () => {
    expect(chipLabel(ticket('1'), { status: 'loading' })).toEqual({
      text: 'Fix the kiln',
      verified: false,
    })
    expect(chipLabel(ticket('1'), { status: 'deleted' }).text).not.toContain(
      'Fix the kiln',
    )
  })

  test('has explicit open and preview buttons, with no hover needed', async () => {
    registerProvider(
      provider({
        support: { resolve: true },
        resolve: async () => ({
          state: 'ready',
          meta: { title: 'T', typeLabel: 'Ticket', actions: [] },
        }),
      }),
    )
    const { container } = await render(
      <ResourceChip resourceRef={ticket('1')} />,
    )
    await settle()
    const labels = [...container.querySelectorAll('button')].map((b) =>
      b.getAttribute('aria-label'),
    )
    expect(labels).toContain('Open T')
    expect(labels).toContain('Preview T')
  })
})

describe('picker', () => {
  test('shows a failed provider and incomplete coverage rather than a clean list', async () => {
    const page: SearchPage = {
      hits: [{ ref: ticket('1'), title: 'Fix the kiln', typeLabel: 'Ticket' }],
    }
    registerProvider(
      provider({ support: { search: true }, search: async () => page }),
    )
    registerProvider(
      provider({
        id: 'acme.broken',
        label: 'Broken',
        serves: ['acme.broken'],
        support: { search: true },
        search: async () => {
          throw new Error('down')
        },
      }),
    )
    const { container } = await render(<ResourcePicker onPick={() => {}} />)
    await waitFor(() => container.textContent.includes('Fix the kiln'))
    expect(container.textContent).toContain('Broken could not be searched.')
    expect(container.textContent).toContain('incomplete')
  })

  test('picks a hit and cancels the previous query when typing on', async () => {
    const queries: Array<{ q: string; aborted: () => boolean }> = []
    registerProvider(
      provider({
        support: { search: true },
        search: async ({ query }, { signal }) => {
          queries.push({ q: query, aborted: () => signal?.aborted ?? false })
          await new Promise((r) => setTimeout(r, 30))
          return {
            hits: [
              {
                ref: ticket(query || 'x'),
                title: `T ${query}`,
                typeLabel: 'Ticket',
              },
            ],
          }
        },
      }),
    )
    const picked: string[] = []
    const { container } = await render(
      <ResourcePicker onPick={(h) => picked.push(h.title)} />,
    )
    await act(async () => {
      await new Promise((r) => setTimeout(r, 160))
    })
    const input = container.querySelector('input')!
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!
      setter.call(input, 'k')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await waitFor(
      () =>
        container.querySelector('[data-option]') &&
        container.textContent.includes('T k'),
    )
    expect(queries[0]!.aborted()).toBe(true)
    await act(async () =>
      (container.querySelector('[data-option]') as HTMLElement).click(),
    )
    expect(picked).toEqual(['T k'])
  })
})

describe('references panel', () => {
  const occurrence = (id: string, source: string): ReferenceOccurrence => ({
    id,
    source: {
      resource: { kind: 'extension', extensionKind: 'acme.ticket', id: source },
    },
    target: ticket('t'),
    relationship: 'authored-mention',
    destination: {
      resource: { kind: 'extension', extensionKind: 'acme.ticket', id: source },
      location: { anchor: id },
    },
  })

  test('a failed first page is a failure, not an empty list', async () => {
    registerProvider(
      provider({
        support: { references: true },
        references: async () => {
          throw new Error('down')
        },
      }),
    )
    const { container } = await render(<ReferencesPanel target={ticket('t')} />)
    await waitFor(() => container.querySelector('[role="alert"]'))
    expect(container.textContent).toContain('not the same as having none')
    expect(container.textContent).not.toContain('Nothing references this')
  })

  test('a failed later page keeps its rows and retries', async () => {
    let fail = true
    registerProvider(
      provider({
        support: { references: true },
        references: async (_r, { cursor }) => {
          if (!cursor)
            return { occurrences: [occurrence('o1', 's1')], next: 'p2' }
          if (fail) throw new Error('page 2 failed')
          return { occurrences: [occurrence('o2', 's2')] }
        },
      }),
    )
    const { container } = await render(<ReferencesPanel target={ticket('t')} />)
    await waitFor(() => container.textContent.includes('Load more'))
    const click = (text: string) =>
      act(async () =>
        [...container.querySelectorAll('button')]
          .find((b) => b.textContent.includes(text))!
          .click(),
      )
    await click('Load more')
    await waitFor(() =>
      container.textContent.includes('What was loaded is still here'),
    )
    expect(container.querySelectorAll('ul > li').length).toBeGreaterThan(0)
    expect(container.textContent).toContain('Mentioned')
    fail = false
    await click('Try again')
    await waitFor(() => !container.textContent.includes('still here'))
    await settle()
    expect(container.textContent).toContain('2 visible sources')
  })

  test('says references are not available when no owner serves them', async () => {
    registerProvider(provider({}))
    const { container } = await render(<ReferencesPanel target={ticket('t')} />)
    await waitFor(() =>
      container.textContent.includes('not available here yet'),
    )
  })
})

describe('embed', () => {
  const live = () =>
    registerProvider(
      provider({
        support: { resolve: true, preview: true },
        resolve: async () => ({
          state: 'ready',
          meta: { title: 'T', typeLabel: 'Ticket', actions: [] },
        }),
        preview: async () => ({
          state: 'ready',
          preview: { title: 'Ticket body', typeLabel: 'Ticket' },
        }),
      }),
    )

  test('labels live and pinned, and is read only by default', async () => {
    live()
    const pinned: ResourceRef = {
      ...ticket('1'),
      revision: { mode: 'pinned', revision: 7 },
    }
    const { container } = await render(
      <EmbedRoot>
        <Embed resourceRef={ticket('1')} mode="embedded" />
        <Embed resourceRef={pinned} mode="compact" />
      </EmbedRoot>,
    )
    await waitFor(
      () => (container.textContent.match(/Ticket body/g)?.length ?? 0) === 2,
    )
    expect(container.textContent).toContain('Live: follows the current version')
    expect(container.textContent).toContain('Pinned to revision 7')
    expect(container.textContent).toContain('Read only')
  })

  test('collapses a self embed with a route to the original', async () => {
    live()
    const { container } = await render(
      <EmbedRoot>
        <Embed resourceRef={ticket('1')} mode="embedded">
          <Embed resourceRef={ticket('1')} mode="embedded" />
        </Embed>
      </EmbedRoot>,
    )
    await waitFor(() =>
      container.querySelector('[data-embed-collapsed="cycle"]'),
    )
    const collapsed = container.querySelector('[data-embed-collapsed="cycle"]')!
    expect(collapsed.textContent).toContain('Open original')
  })

  test('an unavailable embed says so and shows nothing it remembered', async () => {
    registerProvider(
      provider({
        support: { preview: true },
        preview: async () => ({ state: 'inaccessible' }),
      }),
    )
    const { container } = await render(
      <Embed resourceRef={ticket('1')} mode="compact" />,
    )
    await waitFor(() => container.textContent.includes('Unavailable.'))
    expect(container.textContent).not.toContain('Fix the kiln')
  })
})

describe('registerResourceLayer', () => {
  test('registers the first-slice kinds once and removes them on request', async () => {
    const { registerResourceLayer } = await import('./register')
    const { listProviders } = await import('@/lib/resources/registry')
    const remove = registerResourceLayer()
    expect(registerResourceLayer()).toBe(remove)
    const ids = listProviders()
      .map((p) => p.id)
      .sort()
    expect(ids).toEqual([
      'theorem.artifacts',
      'theorem.documents',
      'theorem.files',
      'theorem.records',
      'theorem.runs',
      'theorem.threads',
      'theorem.work',
    ])
    remove()
    expect(listProviders()).toHaveLength(0)
  })
})

describe('preview', () => {
  test('an artifact shows what it was made from, read only when asked', async () => {
    const asked: string[] = []
    const result: ResourceRef = {
      resource: { kind: 'artifact', artifactId: 'a1' },
      revision: { mode: 'live' },
    }
    registerProvider(
      provider({
        id: 'theorem.artifacts',
        serves: ['artifact'],
        support: { preview: true, references: true },
        preview: async () => ({
          state: 'ready',
          preview: { title: 'kiln.gltf', typeLabel: 'Artifact result' },
        }),
        references: async (_target, { direction }) => {
          asked.push(direction)
          return {
            occurrences: [occurrenceTo(result, 'run-7')],
          }
        },
      }),
    )
    const { container } = await render(<ResourcePreview resourceRef={result} />)
    await waitFor(() => container.textContent.includes('kiln.gltf'))
    expect(asked).toEqual([])
    await act(async () =>
      [...container.querySelectorAll('button')]
        .find((b) => b.textContent === 'Made from')!
        .click(),
    )
    await waitFor(() => asked.length > 0)
    expect(asked).toEqual(['outgoing'])
  })

  test('shows the dependencies its owner reports, each with its status', async () => {
    registerProvider(
      provider({
        support: { preview: true },
        preview: async () => ({
          state: 'ready',
          preview: {
            title: 'Fix the kiln',
            typeLabel: 'Ticket',
            dependencies: [
              {
                id: 'github',
                label: 'GitHub',
                status: 'partial',
                detail: 'Token expired',
              },
            ],
          },
        }),
      }),
    )
    const { container } = await render(
      <ResourcePreview resourceRef={ticket('t1')} />,
    )
    await waitFor(() => container.textContent.includes('Fix the kiln'))
    const listed = container.querySelector('[aria-label="Depends on"]')
    expect(listed?.textContent).toContain('Partly available: GitHub.')
    expect(
      container.querySelector('[aria-label="GitHub: Partly available"]')
        ?.textContent,
    ).toContain('Token expired')
  })

  test('an unavailable resource still says which dependency is missing, and none is shown when the owner names none', async () => {
    let answer: 'gone' | 'plain' = 'gone'
    registerProvider(
      provider({
        support: { preview: true },
        preview: async () =>
          answer === 'gone'
            ? {
                state: 'unavailable',
                dependencies: [
                  { id: 'github', label: 'GitHub', status: 'unavailable' },
                ],
              }
            : {
                state: 'ready',
                preview: { title: 'Fix the kiln', typeLabel: 'Ticket' },
              },
      }),
    )
    const gone = await render(<ResourcePreview resourceRef={ticket('t1')} />)
    await waitFor(() =>
      gone.container.textContent.includes('Unavailable: GitHub.'),
    )
    expect(
      gone.container.querySelector('[aria-label="GitHub: Unavailable"]'),
    ).not.toBeNull()
    await cleanup()
    answer = 'plain'
    const plain = await render(<ResourcePreview resourceRef={ticket('t2')} />)
    await waitFor(() => plain.container.textContent.includes('Fix the kiln'))
    expect(
      plain.container.querySelector('[aria-label="Depends on"]'),
    ).toBeNull()
  })
})

describe('produced results (ART-02)', () => {
  test('a run opens the results it produced, labeled, and says what could not be read', async () => {
    const asked: Array<{
      direction: string
      relationships?: readonly string[]
    }> = []
    const run: ResourceRef = {
      resource: { kind: 'run', runId: 'run-7' },
      revision: { mode: 'live' },
    }
    registerProvider(
      provider({
        id: 'theorem.runs',
        serves: ['run'],
        support: { preview: true, references: true },
        preview: async () => ({
          state: 'ready',
          preview: {
            title: 'Run 7',
            typeLabel: 'Run',
            fields: [{ key: 'size', label: 'Size', value: '' }],
          },
        }),
        references: async (_target, request) => {
          asked.push({
            direction: request.direction,
            relationships: request.relationships,
          })
          return {
            occurrences: [
              {
                ...occurrenceTo(run, 'kiln-result'),
                relationship: 'citation',
                relationType: 'PRODUCED_BY',
              },
            ],
            limitations: ['some recent changes are not indexed yet'],
          }
        },
      }),
    )
    const { container } = await render(<ResourcePreview resourceRef={run} />)
    await waitFor(() => container.textContent.includes('Run 7'))
    // An empty field is not recorded, not blank.
    expect(container.textContent).toContain('Not recorded')
    await act(async () =>
      [...container.querySelectorAll('button')]
        .find((b) => b.textContent === 'Produced')!
        .click(),
    )
    await waitFor(() =>
      container.querySelector('[aria-label="Produced results"]'),
    )
    await waitFor(() => container.textContent.includes('Produced by'))
    expect(asked).toEqual([
      { direction: 'incoming', relationships: ['citation'] },
    ])
    expect(container.textContent).toContain(
      'Partial: some recent changes are not indexed yet',
    )
  })
})

const occurrenceTo = (
  target: ResourceRef,
  source: string,
): ReferenceOccurrence => ({
  id: `${source}->${canonical(target)}`,
  source: {
    resource: { kind: 'extension', extensionKind: 'acme.ticket', id: source },
  },
  target,
  relationship: 'authored-mention',
  destination: {
    resource: { kind: 'extension', extensionKind: 'acme.ticket', id: source },
  },
})
const canonical = (ref: ResourceRef) => JSON.stringify(ref.resource)

describe("the owner's dependencies in a preview a provider here makes", () => {
  const item: ResourceRef = {
    resource: { kind: 'work-item', itemId: 'i1' },
    revision: { mode: 'live' },
  }
  /** The Work owner's answer for a mirrored item, as the Preview route sends it. */
  const mirrored = {
    resource: {
      reference: { resource: { kind: 'work-item', itemId: 'i1' } },
      state: 'available',
      operations: ['resolve', 'preview'],
    },
    fields: [],
    dependencies: [
      {
        id: 'github',
        kind: 'connector',
        label: 'GitHub',
        status: { state: 'failing', detail: 'Token expired' },
      },
    ],
  }
  let reads = 0
  let uninstall: (() => void) | undefined
  const owner = (answer: () => unknown) => {
    uninstall = installBackend(
      httpBackend(async <T,>() => {
        reads++
        return answer() as T
      }),
    )
  }
  const workItems = (dependencies?: Dependency[]) =>
    registerProvider(
      provider({
        id: 'theorem.work',
        serves: ['work-item'],
        support: { resolve: true, preview: true },
        resolve: async () => ({
          state: 'ready',
          meta: { title: 'Fix the login', typeLabel: 'Work item', actions: [] },
        }),
        preview: async () => ({
          state: 'ready',
          preview: {
            title: 'Fix the login',
            typeLabel: 'Work item',
            ...(dependencies && { dependencies }),
          },
        }),
      }),
    )
  let client: QueryClient
  const shared = (node: ReactNode) => (
    <QueryClientProvider client={client}>{node}</QueryClientProvider>
  )
  beforeEach(() => {
    reads = 0
    client = new QueryClient()
  })
  afterEach(() => {
    uninstall?.()
    uninstall = undefined
  })

  test("a mirrored Work item's chip preview shows its GitHub connector, read once and only when previewed", async () => {
    workItems()
    owner(() => mirrored)
    const { container } = await render(
      shared(<ResourceChip resourceRef={item} />),
    )
    await waitFor(() =>
      container.querySelector('[aria-label="Preview Fix the login"]'),
    )
    await settle()
    // A listed chip reads nothing of its owner's dependencies.
    expect(reads).toBe(0)
    const trigger = container.querySelector<HTMLElement>(
      '[aria-label="Preview Fix the login"]',
    )!
    await act(async () => trigger.click())
    const github = await waitFor(() =>
      document.querySelector('[aria-label="GitHub: Partly available"]'),
    )
    expect(github.textContent).toContain('Token expired')
    expect(reads).toBe(1)
    await cleanup()
    // Previewed again, and a second preview of the same item: one read.
    for (let again = 0; again < 2; again++) {
      const next = await render(shared(<ResourcePreview resourceRef={item} />))
      await waitFor(() =>
        next.container.querySelector('[aria-label="GitHub: Partly available"]'),
      )
      await cleanup()
    }
    expect(reads).toBe(1)
  })

  test("the owner's entries come first and replace the provider's own where both name one", async () => {
    workItems([
      { id: 'github', label: 'GitHub', status: 'available' },
      { id: 'index', label: 'Search index', status: 'available' },
    ])
    owner(() => mirrored)
    const { container } = await render(
      shared(<ResourcePreview resourceRef={item} />),
    )
    await waitFor(() =>
      container.querySelector('[aria-label="GitHub: Partly available"]'),
    )
    const listed = [
      ...container.querySelectorAll('[aria-label="Depends on"] li'),
    ].map((row) => row.getAttribute('aria-label'))
    expect(listed).toEqual([
      'GitHub: Partly available',
      'Search index: Available',
    ])
  })

  test('a 404 or an unserved route adds no row; any other failure is not known, never "nothing"', async () => {
    workItems()
    owner(() => {
      throw new TheoremError({ statusCode: 404, body: {} })
    })
    const silent = await render(shared(<ResourcePreview resourceRef={item} />))
    await waitFor(() => silent.container.textContent.includes('Fix the login'))
    await waitFor(() => reads === 1)
    await settle()
    expect(reads).toBe(1)
    expect(
      silent.container.querySelector('[aria-label="Depends on"]'),
    ).toBeNull()
    await cleanup()
    uninstall?.()
    // No Preview route at all.
    uninstall = installBackend({})
    client = new QueryClient()
    const unserved = await render(
      shared(<ResourcePreview resourceRef={item} />),
    )
    await waitFor(() =>
      unserved.container.textContent.includes('Fix the login'),
    )
    await settle()
    expect(
      unserved.container.querySelector('[aria-label="Depends on"]'),
    ).toBeNull()
    await cleanup()
    uninstall()
    reads = 0
    owner(() => {
      throw new TheoremError({ statusCode: 500, body: {} })
    })
    client = new QueryClient({
      defaultOptions: { queries: { retryDelay: 0 } },
    })
    const failed = await render(shared(<ResourcePreview resourceRef={item} />))
    const unknown = await waitFor(() =>
      failed.container.querySelector(
        '[aria-label="What its owner says it needs: Not known"]',
      ),
    )
    expect(unknown.textContent).toContain('This could not be read.')
    expect(
      failed.container.querySelector('[aria-label="Depends on"]')?.textContent,
    ).not.toContain('It depends on nothing outside itself.')
    // One retry, as the other owner reads have; a 404 is not retried.
    expect(reads).toBe(2)
  })
})
