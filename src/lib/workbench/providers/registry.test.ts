import { describe, expect, test } from 'bun:test'
import { createProviderRegistry } from './registry'

describe('createProviderRegistry (replaces Theia multi-provider surface)', () => {
  test('composes workspace-host and external providers and reports degraded providers without hiding healthy ones', async () => {
    const registry = createProviderRegistry()
    const disposePrimary = registry.register({
      id: 'workspace-host',
      domain: 'search',
      label: 'Workspace Host',
      priority: 100,
      query: async (q: string) => [{ title: `host:${q}` }],
    })
    registry.register({
      id: 'semantic-graph',
      domain: 'search',
      label: 'Theorem Semantic Graph',
      priority: 50,
      query: async (q: string) => [{ title: `graph:${q}` }],
    })
    registry.register({
      id: 'offline-index',
      domain: 'search',
      label: 'Offline Index',
      priority: 10,
      query: async () => {
        throw new Error('provider offline')
      },
    })

    const out = await registry.queryDomain<string, { title: string }>(
      'search',
      'auth',
    )
    expect(out.results.map((r) => r.title)).toEqual(['host:auth', 'graph:auth'])
    expect(out.degraded).toEqual([
      { providerId: 'offline-index', reason: 'provider offline' },
    ])

    disposePrimary()
    expect(registry.list('search').map((p) => p.id)).toEqual([
      'semantic-graph',
      'offline-index',
    ])
  })
})
