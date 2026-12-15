// SOURCING: none — bun:test over ./maintained and ./everywhere with the owner's serialized answers (components/code/dependency-watch-fixture); no owner is reachable here, so its answers are fixtures, and the picker service is the real one.
import { describe, expect, test } from 'bun:test'
import {
  FRESH_WATCH,
  STALE_WATCH,
  WATCH_PATH,
  WATCH_TOPIC,
} from '@/components/code/dependency-watch-fixture'
import { createEverywhere } from './everywhere'
import type { EverywhereProvider } from './everywhere'
import {
  WATCH_NOT_IN_SCOPE,
  freshnessOf,
  limitsOf,
  maintainedProvider,
  parseWatchView,
} from './maintained'
import type { WatchRead } from './maintained'

const WS = 'story-workspace'
const viewRead = (raw: unknown): WatchRead => ({
  type: 'view',
  view: parseWatchView(raw),
})
const refused: WatchRead = {
  type: 'refused',
  topicId: WATCH_TOPIC,
  code: WATCH_NOT_IN_SCOPE,
  reason: WATCH_NOT_IN_SCOPE,
}

const textProvider: EverywhereProvider = {
  id: 'text',
  category: 'Text',
  search: async () => ({
    results: [
      {
        key: 'Cargo.toml:3',
        kind: 'text',
        title: 'serde = "1"',
        score: 50,
        target: {
          type: 'resource',
          workspaceId: WS,
          resourceId: 'Cargo.toml',
          path: 'Cargo.toml',
        },
      },
    ],
  }),
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('parseWatchView', () => {
  test('reads status, bases, rows with their evidence, receipt and history as the owner states them', () => {
    const view = parseWatchView(FRESH_WATCH)
    expect(view.status).toBe('current')
    expect(view.object).toEqual({
      kind: 'file',
      workspaceId: WS,
      path: WATCH_PATH,
    })
    expect(view.result?.rows).toHaveLength(2)
    expect(view.result?.rows[0]).toMatchObject({
      sourceUrl: 'https://github.com/serde-rs/serde/releases/tag/v1.0.221',
      fetchReceipt: 'fetch:7f3a9c21d04e',
      kept: true,
    })
    expect(view.receipt).toMatchObject({
      generation: 4,
      explicit: false,
      model: 'openrouter/deepseek/deepseek-v4-flash-0731',
      rows: { evaluated: 3, computed: 2, reused: 1 },
    })
    expect(view.history[0]?.outcome).toBe('committed')
  })

  test('a stale watch is not reported fresh, and limits name no confidence the owner does not give', () => {
    const view = parseWatchView(STALE_WATCH)
    expect(freshnessOf(view)).toStartWith('Stale')
    expect(limitsOf(view).join(' ')).toContain('no confidence score')
    expect(limitsOf(view).join(' ')).toContain('not diagnostics')
  })

  test('refuses what is not a watch view', () => {
    expect(() => parseWatchView({ topic_id: 'x', status: 'bogus' })).toThrow()
  })
})

describe('maintainedProvider', () => {
  test('a watch bound to a workspace file opens that file; each row targets its source evidence', async () => {
    const provider = maintainedProvider({
      read: async () => [viewRead(FRESH_WATCH)],
    })
    const answer = await provider.search({
      query: 'serde',
      generation: 1,
      scope: { workspaceId: WS },
      limit: 20,
      signal: new AbortController().signal,
    })
    const watch = answer.results.find((r) => r.kind === 'maintained')
    expect(watch?.target).toEqual({
      type: 'resource',
      workspaceId: WS,
      resourceId: WATCH_PATH,
      path: WATCH_PATH,
    })
    const evidence = answer.results.filter((r) => r.kind === 'evidence')
    expect(evidence).toHaveLength(2)
    expect(evidence[0]?.target).toMatchObject({
      type: 'source',
      fetchReceipt: expect.stringMatching(/^fetch:/),
    })
  })

  test('bounded: never more than the limit, and says when there is more', async () => {
    const provider = maintainedProvider({
      read: async () => [viewRead(FRESH_WATCH)],
    })
    const answer = await provider.search({
      query: 'serde',
      generation: 1,
      scope: { workspaceId: WS },
      limit: 1,
      signal: new AbortController().signal,
    })
    expect(answer.results).toHaveLength(1)
    expect(answer.partial).toBe(true)
  })

  test('cancellable: the read receives the query signal, and an aborted query answers nothing', async () => {
    let seen: AbortSignal | undefined
    const controller = new AbortController()
    const provider = maintainedProvider({
      read: async (signal) => {
        seen = signal
        controller.abort()
        return [viewRead(FRESH_WATCH)]
      },
    })
    const answer = await provider.search({
      query: 'serde',
      generation: 1,
      scope: { workspaceId: WS },
      limit: 20,
      signal: controller.signal,
    })
    expect(seen).toBe(controller.signal)
    expect(answer.results).toEqual([])
  })

  test('a refusal fails only this provider, inspectably, with no rows; the other providers keep their results (IDE-015, IDE-072)', async () => {
    const everywhere = createEverywhere({
      providers: [
        textProvider,
        maintainedProvider({ read: async () => [refused] }),
      ],
      scope: { workspaceId: WS },
    })
    await everywhere.setQuery('serde')
    await settle()
    const state = everywhere.state()
    const maintained = state.providers.find((p) => p.id === 'maintained')
    expect(maintained?.state).toBe('failed')
    expect(maintained?.failure?.reason).toBe(`Refused: ${WATCH_NOT_IN_SCOPE}`)
    expect(state.items.filter((i) => i.providerId === 'maintained')).toEqual([])
    expect(state.items.filter((i) => i.providerId === 'text')).toHaveLength(1)
    expect(state.providers.find((p) => p.id === 'text')?.state).toBe('done')
  })

  test('a watch bound to another workspace is withheld by the picker, not shown', async () => {
    const everywhere = createEverywhere({
      providers: [
        maintainedProvider({ read: async () => [viewRead(FRESH_WATCH)] }),
      ],
      scope: { workspaceId: 'another-workspace' },
    })
    await everywhere.setQuery('Cargo')
    const maintained = everywhere.state().providers[0]
    expect(everywhere.state().items.some((i) => i.kind === 'maintained')).toBe(
      false,
    )
    expect(maintained?.withheld).toBe(1)
  })

  test('opening a source result links the evidence and opens nothing in the workspace', async () => {
    const everywhere = createEverywhere({
      providers: [
        maintainedProvider({ read: async () => [viewRead(FRESH_WATCH)] }),
      ],
      scope: { workspaceId: WS },
    })
    await everywhere.setQuery('serde')
    const item = everywhere.state().items.find((i) => i.kind === 'evidence')!
    const outcome = await everywhere.open(`${item.providerId}:${item.key}`)
    expect(outcome.type).toBe('source')
    const file = everywhere.state().items.find((i) => i.kind === 'maintained')!
    expect(
      await everywhere.open(`${file.providerId}:${file.key}`),
    ).toMatchObject({
      type: 'navigate',
      path: WATCH_PATH,
    })
  })
})
