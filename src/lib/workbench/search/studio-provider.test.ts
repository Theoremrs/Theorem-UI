// SOURCING: none: bun:test over studioProvider in ./providers and the existing ./everywhere
// orchestrator. Local model-level evidence for SIM-033; the entries are fixtures, not a Studio host.
import { describe, expect, test } from 'bun:test'
import { createEverywhere } from './everywhere'
import type { ResolvedResource } from './everywhere'
import { studioProvider, studioResourceId } from './providers'
import type { StudioEntry } from './providers'

const entries: Array<StudioEntry> = [
  { kind: 'experiment', id: 'e1', title: 'Mandelbrot sweep' },
  { kind: 'source', id: 's1', title: 'Mandelbrot source', detail: 'doc@4' },
  { kind: 'run', id: 'r1', title: 'Mandelbrot run 1' },
  { kind: 'artifact', id: 'a1', title: 'Mandelbrot glTF' },
  { kind: 'run', id: 'r2', title: 'Unrelated' },
]

function picker(
  held: () => ReadonlyArray<StudioEntry>,
  resolve?: (id: string) => ResolvedResource,
) {
  return createEverywhere({
    providers: [studioProvider({ workspaceId: 'w1', entries: held })],
    scope: { workspaceId: 'w1' },
    resolve: async (target) =>
      (resolve ?? ((id) => ({ status: 'current', resourceId: id })))(
        target.resourceId,
      ),
  })
}

describe('SIM-033 Search Everywhere finds Studio resources', () => {
  test('experiments, sources, runs and artifacts each come back with their own kind and exact resource id', async () => {
    const search = picker(() => entries)
    await search.setQuery('mandelbrot')
    const items = search.state().items
    expect(items.map((i) => i.kind).sort()).toEqual([
      'artifact',
      'experiment',
      'run',
      'source',
    ])
    for (const item of items) {
      expect(item.category).toBe('Studio')
      expect(item.target).toMatchObject({ type: 'resource', workspaceId: 'w1' })
      const entry = entries.find(
        (e) =>
          `studio:${studioResourceId(e)}` === item.providerId + ':' + item.key,
      )!
      expect(item.target).toMatchObject({
        resourceId: `studio:${entry.kind}:${entry.id}`,
      })
    }
    expect(items.some((i) => i.title === 'Unrelated')).toBe(false)
  })

  test('a result opens the exact resource it names', async () => {
    const search = picker(() => entries)
    await search.setQuery('mandelbrot run')
    const key = `studio:${studioResourceId({ kind: 'run', id: 'r1' })}`
    expect(await search.open(key)).toEqual({
      type: 'navigate',
      resourceId: 'studio:run:r1',
    })
  })

  test('a result whose resource has gone reports that it is unavailable instead of opening something else', async () => {
    let held: ReadonlyArray<StudioEntry> = entries
    const search = picker(
      () => held,
      (id) =>
        held.some((e) => studioResourceId(e) === id)
          ? { status: 'current', resourceId: id }
          : { status: 'missing' },
    )
    await search.setQuery('mandelbrot')
    held = entries.filter((e) => e.id !== 'a1')
    const outcome = await search.open(
      `studio:${studioResourceId({ kind: 'artifact', id: 'a1' })}`,
    )
    expect(outcome.type).toBe('gone')
  })

  test('the provider reads the owner at query time and keeps no index', async () => {
    let held: ReadonlyArray<StudioEntry> = []
    const search = picker(() => held)
    await search.setQuery('mandelbrot')
    expect(search.state().items).toEqual([])
    held = entries
    await search.setQuery('mandelbrot')
    expect(search.state().items.length).toBe(4)
  })

  test('another workspace scope does not see the results', async () => {
    const search = createEverywhere({
      providers: [
        studioProvider({ workspaceId: 'w2', entries: () => entries }),
      ],
      scope: { workspaceId: 'w1' },
    })
    await search.setQuery('mandelbrot')
    expect(search.state().items).toEqual([])
  })
})
