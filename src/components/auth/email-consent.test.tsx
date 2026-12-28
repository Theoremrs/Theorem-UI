import { act } from 'react'
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from '@tanstack/react-router'
import {
  buttonNamed,
  cleanup,
  click,
  render,
  waitFor,
} from '../../../test/blocks/render'
import { EmailConsent } from './email-consent'

const originalFetch = globalThis.fetch
const mockFetch = (
  fn: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
) => {
  globalThis.fetch = Object.assign(fn, { preconnect: originalFetch.preconnect })
}
const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM

beforeAll(() => page.setURL('http://localhost:3000/auth/consent'))
afterAll(() => page.setURL('about:blank'))

afterEach(() => {
  cleanup()
  globalThis.fetch = originalFetch
})

async function mountConsent(search: string, queryClient?: QueryClient) {
  const client =
    queryClient ??
    new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <EmailConsent />
      </QueryClientProvider>
    ),
  })
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({
      initialEntries: [`/auth/consent${search}`],
    }),
  })
  await router.load()
  return render(<RouterProvider router={router} />)
}

test('EmailConsent waits for app details to load and settle, spells out hidden chars, shows permissions separately, and lets Refuse work at once', async () => {
  let resolveClient: ((response: Response) => void) | undefined
  const consentCalls: Array<{ accept: boolean }> = []
  mockFetch(async (input, init) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url
    if (url.includes('public-client')) {
      return new Promise<Response>((resolve) => {
        resolveClient = resolve
      })
    }
    if (url.includes('consent')) {
      consentCalls.push(
        JSON.parse(String(init?.body ?? '{}')) as { accept: boolean },
      )
      return Response.json({ redirect: false })
    }
    return new Response('not found', { status: 404 })
  })

  const search = `?sig=abc&client_id=${encodeURIComponent('client\u202Eid')}&scope=${encodeURIComponent('read\u200Bnotes write\u202Evault')}`
  const { container } = await mountConsent(search)

  // While app details are still loading, Allow is disabled and Refuse works at once.
  const allowBtn = await waitFor(() => buttonNamed(container, 'Allow'))
  expect(allowBtn.disabled).toBe(true)
  expect(allowBtn.getAttribute('aria-disabled')).toBe('true')
  expect(container.textContent).toContain('Loading details')
  expect(container.textContent).toContain('client⟨U+202E⟩id')

  // Permissions are separate items with hidden characters spelled out.
  const scopeItems = [
    ...container.querySelectorAll('ul[aria-label="Requested permissions"] li'),
  ].map((li) => li.textContent)
  expect(scopeItems).toEqual(['read⟨U+200B⟩notes', 'write⟨U+202E⟩vault'])

  // Resolve client details with hidden characters in name and host.
  const finishClient = await waitFor(() => resolveClient)
  finishClient(
    Response.json({
      client_name: 'Notes\u202EApp\u00A0Helper',
      client_uri: 'https://helper.example.invalid/oauth',
    }),
  )

  await waitFor(() =>
    container.textContent.includes('Notes⟨U+202E⟩App⟨U+00A0⟩Helper'),
  )
  expect(container.textContent).toContain('helper.example.invalid')

  // Immediately after details load, Allow is still held by the 500 ms settle wait.
  expect(allowBtn.getAttribute('aria-disabled')).toBe('true')
  await click(allowBtn)
  expect(consentCalls).toEqual([])

  // Refuse works immediately without waiting for settle.
  await click(buttonNamed(container, 'Refuse')!)
  await waitFor(() => consentCalls.length === 1)
  expect(consentCalls).toEqual([{ accept: false }])
})

test('EmailConsent says what is unknown when app details cannot load, and allows ordinary requests after settle', async () => {
  const consentCalls: Array<{ accept: boolean }> = []
  let failLookup = true
  mockFetch(async (input, init) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url
    if (url.includes('public-client')) {
      if (failLookup)
        return Response.json({ message: 'unreachable' }, { status: 500 })
      return Response.json({
        client_name: 'Notebook Sync',
        client_uri: 'https://sync.example.invalid',
      })
    }
    if (url.includes('consent')) {
      consentCalls.push(
        JSON.parse(String(init?.body ?? '{}')) as { accept: boolean },
      )
      return Response.json({ redirect: false })
    }
    return new Response('not found', { status: 404 })
  })

  const failed = await mountConsent(
    '?sig=abc&client_id=unknown-app&scope=openid',
  )
  await waitFor(() =>
    failed.container.textContent.includes(
      'could not load this app’s registered name or website',
    ),
  )
  expect(failed.container.textContent).toContain('unknown-app')
  const allowFailed = buttonNamed(failed.container, 'Allow')!
  expect(allowFailed.getAttribute('aria-disabled')).toBe('true')
  cleanup()

  // Ordinary client renders cleanly without character code marks and allows once settled.
  failLookup = false
  const ok = await mountConsent(
    '?sig=abc&client_id=sync-app&scope=openid%20profile',
  )
  await waitFor(() => ok.container.textContent.includes('Notebook Sync'))
  expect(ok.container.textContent).toContain('sync.example.invalid')
  expect(ok.container.textContent).not.toContain('⟨U+')
  const allowOk = buttonNamed(ok.container, 'Allow')!
  await waitFor(() => allowOk.getAttribute('aria-disabled') !== 'true')
  await click(allowOk)
  await waitFor(() => consentCalls.length === 1)
  expect(consentCalls).toEqual([{ accept: true }])
})

test('EmailConsent falls back to identifier for blank app name, spells out hidden-only names, and keeps loaded details on refetch failure', async () => {
  let mode: 'blank' | 'hidden-only' | 'loaded' | 'fail' = 'blank'
  mockFetch(async (input) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url
    if (url.includes('public-client')) {
      if (mode === 'blank') {
        return Response.json({
          client_name: '   ',
          client_uri: 'https://blank.example.invalid',
        })
      }
      if (mode === 'hidden-only') {
        return Response.json({
          client_name: '\u00A0\u200B',
          client_uri: 'https://hidden.example.invalid',
        })
      }
      if (mode === 'loaded') {
        return Response.json({
          client_name: 'Stable App',
          client_uri: 'https://stable.example.invalid',
        })
      }
      return Response.json({ message: 'blip' }, { status: 500 })
    }
    return new Response('not found', { status: 404 })
  })

  // Blank ASCII name falls back to client_id instead of rendering empty.
  const blank = await mountConsent(
    '?sig=abc&client_id=fallback-id&scope=openid',
  )
  await waitFor(() =>
    blank.container.textContent.includes('blank.example.invalid'),
  )
  expect(blank.container.textContent).toContain('fallback-id')
  expect(blank.container.textContent).toContain(
    'This app did not provide a registered name; its identifier is shown above.',
  )
  cleanup()

  // A name made only of hidden characters is still shown spelled out (not dropped as blank).
  mode = 'hidden-only'
  const hiddenOnly = await mountConsent(
    '?sig=abc&client_id=hidden-name-id&scope=openid',
  )
  await waitFor(() =>
    hiddenOnly.container.textContent.includes('⟨U+00A0⟩⟨U+200B⟩'),
  )
  expect(hiddenOnly.container.textContent).not.toContain('hidden-name-id')
  cleanup()

  // A failed background refetch keeps the details already loaded.
  mode = 'loaded'
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const refetched = await mountConsent(
    '?sig=abc&client_id=stable-id&scope=openid',
    queryClient,
  )
  await waitFor(() => refetched.container.textContent.includes('Stable App'))
  mode = 'fail'
  await act(async () => {
    await queryClient.refetchQueries({
      queryKey: ['neon-auth', 'client', 'stable-id'],
    })
    // Flush TanStack Query's notifyManager macrotask so React re-renders with error status.
    await new Promise((resolve) => setTimeout(resolve, 25))
  })
  await waitFor(
    () =>
      queryClient.getQueryState(['neon-auth', 'client', 'stable-id'])
        ?.status === 'error',
  )
  expect(refetched.container.textContent).toContain('Stable App')
  expect(refetched.container.textContent).not.toContain(
    'could not load this app’s registered name or website',
  )
})

test('EmailConsent shows the redirect host spelled out when present, says when it is missing or unreadable, and sends the same consent body', async () => {
  const consentCalls: Array<{ accept: boolean }> = []
  mockFetch(async (input, init) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url
    if (url.includes('public-client')) {
      return Response.json({
        client_name: 'Notebook Sync',
        client_uri: 'https://sync.example.invalid',
      })
    }
    if (url.includes('consent')) {
      consentCalls.push(
        JSON.parse(String(init?.body ?? '{}')) as { accept: boolean },
      )
      return Response.json({ redirect: false })
    }
    return new Response('not found', { status: 404 })
  })

  // Valid redirect_uri shows the host access is sent to.
  const withHost = await mountConsent(
    `?sig=abc&client_id=sync-app&redirect_uri=${encodeURIComponent('https://callback.example.invalid:8443/done')}&scope=openid`,
  )
  await waitFor(() => withHost.container.textContent.includes('Notebook Sync'))
  expect(withHost.container.textContent).toContain(
    'Access will be sent to callback.example.invalid:8443.',
  )
  const allowBtn = buttonNamed(withHost.container, 'Allow')!
  await waitFor(() => allowBtn.getAttribute('aria-disabled') !== 'true')
  await click(allowBtn)
  await waitFor(() => consentCalls.length === 1)
  expect(consentCalls).toEqual([{ accept: true }])
  cleanup()

  // Missing redirect_uri says so plainly.
  const missing = await mountConsent('?sig=abc&client_id=sync-app&scope=openid')
  await waitFor(() => missing.container.textContent.includes('Notebook Sync'))
  expect(missing.container.textContent).toContain(
    'This request does not include a redirect address, so where access will be sent is unknown.',
  )
  cleanup()

  // Unreadable redirect_uri (invalid or hidden bidi char in host) says so plainly.
  const unreadable = await mountConsent(
    `?sig=abc&client_id=sync-app&redirect_uri=${encodeURIComponent('https://bad\u202E.example.invalid/cb')}&scope=openid`,
  )
  await waitFor(() =>
    unreadable.container.textContent.includes('Notebook Sync'),
  )
  expect(unreadable.container.textContent).toContain(
    'This request’s redirect address could not be read, so where access will be sent is unknown.',
  )
})
