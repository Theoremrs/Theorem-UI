import { test, expect } from 'bun:test'
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { bootstrap } from '@/lib/theorem/client'
import { createPatch, usePatchWrite } from './api'

test.each([
  'same account',
  'A-B-A',
  'tenant change',
  'pagehide',
  'unmount',
] as const)(
  'overlapping paused Patch submissions using both entry points: %s',
  async (mode) => {
    const originalFetch = window.fetch
    const originalUrl = location.href
    const browser = window as unknown as {
      happyDOM: { setURL: (url: string) => void }
    }
    browser.happyDOM.setURL('https://patch.test/')
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const client = new QueryClient()
    let mounted = true
    let owner = 'A'
    let tenant = 'original'
    const sent: string[] = []
    const effects: string[] = []
    function useProbe() {
      return usePatchWrite(
        (title: string, send) => createPatch({ title }, send),
        (_, title) => {
          effects.push(title)
        },
      )
    }
    let controls: ReturnType<typeof useProbe> | undefined
    function Probe() {
      controls = useProbe()
      return null
    }
    window.fetch = Object.assign(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init)
        if (new URL(request.url).pathname === '/api/chat/v1/bootstrap')
          return Response.json({
            tenantId: tenant,
            principalId: owner,
            csrfToken: 'fixture-csrf',
          })
        const body = await request.json()
        sent.push(body.title)
        return Response.json({
          ok: true,
          result: { result: 'patch', view: { patch: { id: body.title } } },
        })
      },
      { preconnect: originalFetch.preconnect },
    )
    const actEnvironment = Object.getOwnPropertyDescriptor(
      globalThis,
      'IS_REACT_ACT_ENVIRONMENT',
    )
    Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', {
      value: true,
      configurable: true,
    })
    try {
      await bootstrap(true)
      await act(async () => {
        root.render(
          <QueryClientProvider client={client}>
            <Probe />
          </QueryClientProvider>,
        )
      })
      onlineManager.setOnline(false)
      await act(async () => {
        controls?.mutate('first')
        void controls?.mutateAsync('second').catch(() => {})
      })
      const mutations = client.getMutationCache().getAll()
      expect(mutations.map(({ state }) => state.isPaused)).toEqual([true, true])
      expect(mutations.map(({ state }) => state.variables)).toEqual([
        { input: 'first' },
        { input: 'second' },
      ])
      expect(sent).toEqual([])
      if (mode === 'A-B-A') {
        owner = 'B'
        await bootstrap(true)
        owner = 'A'
        await bootstrap(true)
      } else if (mode === 'tenant change') {
        tenant = 'replacement'
        await bootstrap(true)
      } else if (mode === 'pagehide') {
        window.dispatchEvent(new Event('pagehide'))
      } else if (mode === 'unmount') {
        await act(async () => root.unmount())
        mounted = false
      }
      await act(async () => {
        onlineManager.setOnline(true)
        await client.resumePausedMutations()
      })
      const expected = mode === 'same account' ? ['first', 'second'] : []
      expect(sent.sort()).toEqual(expected)
      expect(effects.sort()).toEqual(expected)
      expect(mutations.map(({ state }) => state.status)).toEqual(
        mode === 'same account' ? ['success', 'success'] : ['error', 'error'],
      )
    } finally {
      if (mounted) await act(async () => root.unmount())
      client.clear()
      host.remove()
      window.fetch = originalFetch
      browser.happyDOM.setURL(originalUrl)
      window.dispatchEvent(new Event('pagehide'))
      onlineManager.setOnline(true)
      if (actEnvironment)
        Object.defineProperty(
          globalThis,
          'IS_REACT_ACT_ENVIRONMENT',
          actEnvironment,
        )
      else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT')
    }
  },
)

test('usePatchWrite sends when bootstrap carries a personKey and refuses another principal', async () => {
  const originalFetch = window.fetch
  const originalUrl = location.href
  const browser = window as unknown as {
    happyDOM: { setURL: (url: string) => void }
  }
  browser.happyDOM.setURL('https://patch.test/')
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const client = new QueryClient()
  const ALICE_KEY = `sha256:${'a'.repeat(64)}`
  let principal = 'alice'
  const sent: string[] = []
  function useProbe() {
    return usePatchWrite(
      (title: string, send) => createPatch({ title }, send),
      () => {},
    )
  }
  let controls: ReturnType<typeof useProbe> | undefined
  function Probe() {
    controls = useProbe()
    return null
  }
  window.fetch = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init)
      if (new URL(request.url).pathname === '/api/chat/v1/bootstrap') {
        return Response.json({
          tenantId: 'original',
          principalId: principal,
          personKey: ALICE_KEY,
          csrfToken: `csrf-${principal}`,
        })
      }
      const body = await request.json()
      sent.push(body.title)
      return Response.json({
        ok: true,
        result: { result: 'patch', view: { patch: { id: body.title } } },
      })
    },
    { preconnect: originalFetch.preconnect },
  )
  const actEnvironment = Object.getOwnPropertyDescriptor(
    globalThis,
    'IS_REACT_ACT_ENVIRONMENT',
  )
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', {
    value: true,
    configurable: true,
  })
  try {
    await bootstrap(true)
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <Probe />
        </QueryClientProvider>,
      )
    })
    await act(async () => {
      await controls?.mutateAsync('with-person-key')
    })
    expect(sent).toEqual(['with-person-key'])

    // A paused submission is still refused when the principal changes.
    onlineManager.setOnline(false)
    let pending: Promise<unknown> | undefined
    await act(async () => {
      pending = controls?.mutateAsync('after-principal-change')
      void pending?.catch(() => {})
    })
    principal = 'bob'
    await bootstrap(true)
    await act(async () => {
      onlineManager.setOnline(true)
      await client.resumePausedMutations()
    })
    await expect(pending).rejects.toThrow('no longer current')
    expect(sent).toEqual(['with-person-key'])
  } finally {
    await act(async () => root.unmount())
    client.clear()
    host.remove()
    window.fetch = originalFetch
    browser.happyDOM.setURL(originalUrl)
    window.dispatchEvent(new Event('pagehide'))
    onlineManager.setOnline(true)
    if (actEnvironment)
      Object.defineProperty(
        globalThis,
        'IS_REACT_ACT_ENVIRONMENT',
        actEnvironment,
      )
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT')
  }
})
