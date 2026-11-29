// SOURCING: bun:test over the viewer scope (./viewer) with a real QueryClient and the Work keys that read it.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { QueryClient } from '@tanstack/react-query'
import { workKeys } from '@/components/work/cache'
import {
  SESSION_VIEWER,
  holdViewer,
  setViewer,
  useViewer,
  viewerKey,
} from './viewer'

// Another file's screens may have named a viewer; every test starts unnamed.
const unnamed = () => useViewer.setState({ key: SESSION_VIEWER })
beforeEach(unnamed)
afterEach(unnamed)

describe('the viewer a query key is scoped to (DATA-03)', () => {
  test('Work keys name the viewer before the source', () => {
    expect(workKeys('theorem', 't1:p1').root).toEqual([
      'theorem',
      'work',
      't1:p1',
      'theorem',
    ])
    expect(workKeys('theorem').root[2]).toBe(SESSION_VIEWER)
  })

  test('a new viewer drops what was cached for anyone else, and keeps its own', () => {
    const client = new QueryClient()
    client.setQueryData(workKeys('theorem', 't1:alice').items, ['alice'])
    client.setQueryData(workKeys('theorem', 't1:bob').items, ['bob'])
    client.setQueryData(['theorem', 'chat', 'run', 'r1'], 'other owner')
    setViewer(client, 't1:bob')
    expect(viewerKey()).toBe('t1:bob')
    expect(
      client.getQueryData(workKeys('theorem', 't1:alice').items),
    ).toBeUndefined()
    expect(client.getQueryData(workKeys('theorem', 't1:bob').items)).toEqual([
      'bob',
    ])
    // Only the roots scoped by viewer are touched.
    expect(client.getQueryData(['theorem', 'chat', 'run', 'r1'])).toBe(
      'other owner',
    )
  })

  test('the first identification keeps what the same session read under no viewer; a later change drops it', () => {
    const client = new QueryClient()
    const settings = ['theorem', 'work', 'settings']
    client.setQueryData(settings, { enabled: true })
    client.setQueryData(workKeys('theorem').items, ['session'])
    setViewer(client, 't1:alice')
    // Same cookie session: the tracker's gate does not reload.
    expect(client.getQueryData(settings)).toEqual({ enabled: true })
    expect(client.getQueryData(workKeys('theorem').items)).toBeUndefined()
    setViewer(client, 't1:bob')
    expect(client.getQueryData(settings)).toBeUndefined()
  })

  test('signing out is a viewer of its own', () => {
    const client = new QueryClient()
    client.setQueryData(workKeys('theorem', 't1:alice').items, ['alice'])
    setViewer(client, 't1:alice')
    setViewer(client, undefined)
    expect(viewerKey()).toBe('signed-out')
    expect(
      client.getQueryData(workKeys('theorem', 't1:alice').items),
    ).toBeUndefined()
  })

  test('holding the viewer reads the session and names who is signed in', async () => {
    const client = new QueryClient()
    const release = holdViewer(client, async () => ({
      tenantId: 't9',
      principalId: 'p9',
    }))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(viewerKey()).toBe('t9:p9')
    release()
  })

  test('a session that cannot be read changes nothing', async () => {
    const client = new QueryClient()
    const release = holdViewer(client, async () => {
      throw new Error('offline')
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(viewerKey()).toBe(SESSION_VIEWER)
    release()
  })
})
