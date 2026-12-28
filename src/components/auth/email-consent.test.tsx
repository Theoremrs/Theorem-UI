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
import { describeConsentRedirect } from './consent-redirect'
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

test('describeConsentRedirect handles https, loopback/remote http, custom app schemes, and refuses unsafe or unreadable values', () => {
  expect(describeConsentRedirect(null)).toEqual({ kind: 'missing' })
  expect(describeConsentRedirect('   ')).toEqual({ kind: 'missing' })

  // https: scheme and host (with optional port, without path/query).
  expect(
    describeConsentRedirect('https://callback.example.invalid:8443/done?a=1'),
  ).toEqual({
    kind: 'https',
    address: 'https://callback.example.invalid:8443',
  })

  // http: exact loopback hosts only.
  expect(describeConsentRedirect('http://localhost:4321/cb?x=1')).toEqual({
    kind: 'http-loopback',
    address: 'http://localhost:4321',
  })
  expect(describeConsentRedirect('http://127.0.0.1:4321/cb')).toEqual({
    kind: 'http-loopback',
    address: 'http://127.0.0.1:4321',
  })
  expect(describeConsentRedirect('http://[::1]:4321/cb')).toEqual({
    kind: 'http-loopback',
    address: 'http://[::1]:4321',
  })

  // Any other http: host is flagged as unencrypted.
  expect(describeConsentRedirect('http://127.0.0.2:4321/cb')).toEqual({
    kind: 'http-insecure',
    address: 'http://127.0.0.2:4321',
  })
  expect(
    describeConsentRedirect('http://localhost.example.invalid/cb'),
  ).toEqual({
    kind: 'http-insecure',
    address: 'http://localhost.example.invalid',
  })
  expect(describeConsentRedirect('http://app.example.invalid:8080/cb')).toEqual(
    {
      kind: 'http-insecure',
      address: 'http://app.example.invalid:8080',
    },
  )

  // Any other scheme (with or without //): as written, without query.
  expect(
    describeConsentRedirect('theorem://callback/done?code=secret'),
  ).toEqual({
    kind: 'app',
    address: 'theorem://callback/done',
  })
  expect(
    describeConsentRedirect('rs.theorem.app:/oauth/callback?state=1'),
  ).toEqual({
    kind: 'app',
    address: 'rs.theorem.app:/oauth/callback',
  })
  expect(
    describeConsentRedirect('theorem://bad\u202E.example/cb?foo=1'),
  ).toEqual({
    kind: 'app',
    address: 'theorem://bad\u202E.example/cb',
  })

  // Refused: unparseable, userinfo, fragment, blocked schemes, or empty custom target.
  for (const bad of [
    'not-a-url',
    'https://bad\u202E.example.invalid/cb',
    'https://user@example.invalid/cb',
    'https://user:pass@example.invalid/cb',
    'https://@example.invalid/cb',
    'theorem://user:pass@callback/cb',
    'https://example.invalid/cb#frag',
    'https://example.invalid/cb#',
    'rs.theorem.app:/oauth#frag',
    'javascript://trusted.example/%0aalert(1)',
    'javascript:alert(1)',
    'data:text/html,hi',
    'file:///etc/hosts',
    'blob:https://example.invalid/abc',
    'vbscript:msgbox(1)',
    'about:blank',
    'custom:',
    'custom://',
  ]) {
    expect(describeConsentRedirect(bad)).toEqual({ kind: 'unreadable' })
  }
})

test('EmailConsent shows what the request asks to send access to for each redirect kind and keeps Allow usable with the same consent body', async () => {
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

  // https: shows scheme and host.
  const withHttps = await mountConsent(
    `?sig=abc&client_id=sync-app&redirect_uri=${encodeURIComponent('https://callback.example.invalid:8443/done')}&scope=openid`,
  )
  await waitFor(() => withHttps.container.textContent.includes('Notebook Sync'))
  expect(withHttps.container.textContent).toContain(
    'This request asks to send access to https://callback.example.invalid:8443.',
  )
  const allowBtn = buttonNamed(withHttps.container, 'Allow')!
  await waitFor(() => allowBtn.getAttribute('aria-disabled') !== 'true')
  await click(allowBtn)
  await waitFor(() => consentCalls.length === 1)
  expect(consentCalls).toEqual([{ accept: true }])
  cleanup()

  // http loopback: names an app on this computer plus the address.
  const withLoopback = await mountConsent(
    `?sig=abc&client_id=sync-app&redirect_uri=${encodeURIComponent('http://127.0.0.1:4321/cb')}&scope=openid`,
  )
  await waitFor(() =>
    withLoopback.container.textContent.includes('Notebook Sync'),
  )
  expect(withLoopback.container.textContent).toContain(
    'This request asks to send access to an app on this computer (http://127.0.0.1:4321).',
  )
  cleanup()

  // Non-loopback http: names the address and says the connection is not encrypted.
  const withHttp = await mountConsent(
    `?sig=abc&client_id=sync-app&redirect_uri=${encodeURIComponent('http://remote.example.invalid/cb')}&scope=openid`,
  )
  await waitFor(() => withHttp.container.textContent.includes('Notebook Sync'))
  expect(withHttp.container.textContent).toContain(
    'This request asks to send access to http://remote.example.invalid (the connection is not encrypted).',
  )
  cleanup()

  // Custom scheme with hidden character: spells it out as written without query.
  const withApp = await mountConsent(
    `?sig=abc&client_id=sync-app&redirect_uri=${encodeURIComponent('theorem://bad\u202E.example/cb?secret=1')}&scope=openid`,
  )
  await waitFor(() => withApp.container.textContent.includes('Notebook Sync'))
  expect(withApp.container.textContent).toContain(
    'This request asks to send access to an app on this device (theorem://bad⟨U+202E⟩.example/cb).',
  )
  expect(withApp.container.textContent).not.toContain('secret=1')
  cleanup()

  // Missing redirect_uri says so plainly.
  const missing = await mountConsent('?sig=abc&client_id=sync-app&scope=openid')
  await waitFor(() => missing.container.textContent.includes('Notebook Sync'))
  expect(missing.container.textContent).toContain(
    'This request does not include a redirect address, so where it asks to send access is unknown.',
  )
  cleanup()

  // Unreadable / blocked scheme (e.g. javascript:) refuses to name a place,
  // while Allow stays usable after settle (sign-in service decides).
  const unreadable = await mountConsent(
    `?sig=abc&client_id=sync-app&redirect_uri=${encodeURIComponent('javascript://trusted.example/%0aalert(1)')}&scope=openid`,
  )
  await waitFor(() =>
    unreadable.container.textContent.includes('Notebook Sync'),
  )
  expect(unreadable.container.textContent).toContain(
    'This request’s redirect address could not be read, so where it asks to send access is unknown.',
  )
  expect(unreadable.container.textContent).not.toContain('trusted.example')
  const allowUnreadable = buttonNamed(unreadable.container, 'Allow')!
  await waitFor(() => allowUnreadable.getAttribute('aria-disabled') !== 'true')
  await click(allowUnreadable)
  await waitFor(() => consentCalls.length === 2)
  expect(consentCalls[1]).toEqual({ accept: true })
})
