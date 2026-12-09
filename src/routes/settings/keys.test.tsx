import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import { KeysSettings } from './keys'
import type { Credential } from '@/lib/theorem/credentials'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
const originalWindowFetch = window.fetch

beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

afterEach(() => {
  cleanup()
  window.fetch = originalWindowFetch
})

describe('Settings -> API keys (including Spatial GPU Worker)', () => {
  test('saves and removes a Spatial GPU Worker via /api/chat/v1/credentials/spatial-worker without echoing token', async () => {
    let rows: Credential[] = [
      {
        provider: 'openrouter',
        name: 'OpenRouter',
        kind: 'api_key',
        configured: true,
        source: 'deployment',
        verified: false,
      },
      {
        provider: 'openai',
        name: 'OpenAI',
        kind: 'api_key',
        configured: false,
        source: null,
        verified: false,
      },
      {
        provider: 'spatial-worker',
        name: 'Spatial GPU Worker',
        kind: 'endpoint',
        configured: false,
        source: null,
        verified: false,
      },
    ]
    const requests: Array<{ method: string; url: string; body?: unknown }> = []

    window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        input instanceof Request
          ? input.url
          : typeof input === 'string'
            ? input
            : input.toString()
      const method = (
        init?.method ?? (input instanceof Request ? input.method : 'GET')
      ).toUpperCase()
      const rawBody =
        typeof init?.body === 'string'
          ? init.body
          : input instanceof Request && method !== 'GET' && method !== 'HEAD'
            ? await input.clone().text()
            : ''
      const parsedBody = rawBody ? JSON.parse(rawBody) : undefined
      requests.push({ method, url, body: parsedBody })

      if (url.includes('/api/chat/v1/bootstrap')) {
        return new Response(
          JSON.stringify({ csrfToken: 'csrf-test-1', tenantId: 't1' }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (url.endsWith('/api/chat/v1/credentials') && method === 'GET') {
        return new Response(
          JSON.stringify({ credentials: rows, keysStorable: true }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (
        url.endsWith('/api/chat/v1/credentials/spatial-worker') &&
        method === 'PUT'
      ) {
        const body = parsedBody as { endpointUrl?: string; apiKey?: string }
        const saved: Credential = {
          provider: 'spatial-worker',
          name: 'Spatial GPU Worker',
          kind: 'endpoint',
          configured: true,
          source: 'personal',
          endpointUrl: body.endpointUrl,
          last4: body.apiKey ? body.apiKey.slice(-4) : undefined,
          updatedAtMs: 1_700_000_000_000,
          verified: true,
        }
        rows = rows.map((row) =>
          row.provider === 'spatial-worker' ? saved : row,
        )
        return new Response(JSON.stringify(saved), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (
        url.endsWith('/api/chat/v1/credentials/spatial-worker') &&
        method === 'DELETE'
      ) {
        rows = rows.map((row) =>
          row.provider === 'spatial-worker'
            ? {
                ...row,
                configured: false,
                source: null,
                endpointUrl: undefined,
                last4: undefined,
                verified: false,
              }
            : row,
        )
        return new Response(null, { status: 204 })
      }
      if (url.includes('/api/chat/v1/models')) {
        return new Response(JSON.stringify({ models: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({}), { status: 200 })
    }) as unknown as typeof window.fetch

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    const { container } = await render(
      <QueryClientProvider client={queryClient}>
        <KeysSettings />
      </QueryClientProvider>,
    )

    await waitFor(() =>
      (container.textContent ?? '').includes('Compute & GPU workers'),
    )
    expect(container.textContent).toContain('Spatial GPU Worker')
    expect(container.textContent).toContain('Not configured')

    const addBtn = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent?.trim() === 'Add worker',
    )
    expect(addBtn).toBeDefined()
    await act(async () => {
      addBtn!.click()
    })

    const urlInput = container.querySelector(
      'input[aria-label="Spatial GPU Worker URL"]',
    ) as HTMLInputElement | null
    const tokenInput = container.querySelector(
      'input[aria-label="Spatial GPU Worker bearer token"]',
    ) as HTMLInputElement | null
    expect(urlInput).not.toBeNull()
    expect(tokenInput).not.toBeNull()
    expect(tokenInput!.type).toBe('password')

    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        urlInput!,
        'https://pod123-8080.proxy.runpod.net',
      )
      urlInput!.dispatchEvent(new Event('input', { bubbles: true }))
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        tokenInput!,
        'rpw-super-secret-token-8821',
      )
      tokenInput!.dispatchEvent(new Event('input', { bubbles: true }))
    })

    const form = urlInput!.closest('form')
    expect(form).not.toBeNull()
    await act(async () => {
      form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })

    await waitFor(() =>
      (container.textContent ?? '').includes('https://pod123-8080.proxy.runpod.net'),
    )
    const putReq = requests.find(
      (req) =>
        req.method === 'PUT' &&
        req.url.endsWith('/api/chat/v1/credentials/spatial-worker'),
    )
    expect(putReq).toBeDefined()
    expect(putReq!.body).toEqual({
      endpointUrl: 'https://pod123-8080.proxy.runpod.net',
      apiKey: 'rpw-super-secret-token-8821',
    })
    expect(container.textContent).toContain('Your worker · token ending 8821')
    expect(container.textContent).not.toContain('rpw-super-secret-token-8821')

    const removeBtn = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent?.trim() === 'Remove',
    )
    expect(removeBtn).toBeDefined()
    await act(async () => {
      removeBtn!.click()
    })

    await waitFor(() =>
      requests.some(
        (req) =>
          req.method === 'DELETE' &&
          req.url.endsWith('/api/chat/v1/credentials/spatial-worker'),
      ),
    )
    await waitFor(() => (container.textContent ?? '').includes('Not configured'))
  })
})
