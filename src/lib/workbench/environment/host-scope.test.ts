import { expect, test } from 'bun:test'
import { createSharedEnvironmentPool } from './connect'
import type { HostClient, LiveLike } from './environment'
import { workspaceHosts } from './host-owner'
import { FakeLive, stubHost } from './test-host'

test('disposing an old owner cannot erase the current account’s workspace status', async () => {
  const pool = createSharedEnvironmentPool<HostClient>()
  const acquire = (principalId: string, authorityEpoch: string) => {
    const identity = { tenantId: 'tenant', principalId, authorityEpoch, csrfToken: principalId }
    const host = stubHost([])
    return pool.acquire({
      workspaceId: 'w1',
      scope: { account: `tenant:${principalId}`, workspaceId: 'w1', authorityEpoch },
      initialBootstrap: identity,
      bootstrap: async () => identity,
      createClient: () => host.client,
      createLive: () => new FakeLive() as unknown as LiveLike,
    })
  }

  const previous = acquire('alice', '1')
  const current = acquire('bob', '2')
  try {
    await new Promise<void>((ready) => {
      const off = current.subscribe((event) => {
        if (event.type !== 'host' || event.state !== 'up') return
        off()
        ready()
      })
    })
    previous.dispose()
    expect(workspaceHosts.stateOf(current.scopeKey)).toBe('up')
    expect(workspaceHosts.stateOf(previous.scopeKey)).toBeUndefined()
  } finally {
    pool.clear()
  }
})
