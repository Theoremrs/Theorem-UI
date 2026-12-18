import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import { KeysSettings } from '@/routes/settings/keys'
import type { Credential } from '@/lib/theorem/credentials'
import type { ComputeMachine } from '@/lib/theorem/machines'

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

describe('Settings -> API keys & Machines', () => {
  test('renders clean API keys without verbose paragraphs and manages generic compute machines via Add a machine', async () => {
    const credentials: Credential[] = [
      {
        provider: 'openrouter',
        name: 'OpenRouter',
        configured: true,
        source: 'personal',
        last4: '9999',
        verified: true,
      },
      {
        provider: 'openai',
        name: 'OpenAI',
        configured: false,
        source: null,
        verified: false,
      },
    ]

    let machines: ComputeMachine[] = []
    const requests: Array<{ method: string; url: string; body?: string }> = []

    const mockFetch = async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ): Promise<Response> => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url
      const method = (
        init?.method ?? (input instanceof Request ? input.method : 'GET')
      ).toUpperCase()
      const bodyText =
        typeof init?.body === 'string'
          ? init.body
          : input instanceof Request && method !== 'GET' && method !== 'HEAD'
            ? await input.clone().text()
            : undefined
      requests.push({ method, url, body: bodyText })

      if (url.endsWith('/api/chat/v1/bootstrap')) {
        return new Response(JSON.stringify({ csrfToken: 'csrf-test-token' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.endsWith('/api/chat/v1/credentials') && method === 'GET') {
        return new Response(
          JSON.stringify({ credentials, keysStorable: true }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        )
      }
      if (url.endsWith('/api/chat/v1/machines') && method === 'GET') {
        return new Response(
          JSON.stringify({ machines, storable: true }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        )
      }
      if (url.endsWith('/api/chat/v1/machines') && method === 'POST') {
        const parsed = bodyText ? JSON.parse(bodyText) : {}
        const parsedHost = (() => {
          try {
            return new URL(String(parsed.url ?? '')).hostname
          } catch {
            return ''
          }
        })()
        const isRunPod =
          parsedHost === 'runpod.io' || parsedHost.endsWith('.runpod.io')
        const created: ComputeMachine = {
          id: isRunPod ? 'runpod' : 'gpu-studio',
          name: parsed.name || (isRunPod ? 'RunPod' : 'gpu-studio'),
          url: parsed.url,
          hasToken: Boolean(parsed.token),
          last4: parsed.token ? String(parsed.token).slice(-4) : null,
          capabilities: isRunPod
            ? ['runpod']
            : ['spatial_conditioning', 'diffvg', 'mitsuba'],
          status: 'ready',
          updatedAtMs: Date.now(),
        }
        machines = [...machines.filter((m) => m.id !== created.id), created]
        return new Response(JSON.stringify(created), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.endsWith('/api/chat/v1/machines/runpod') && method === 'DELETE') {
        machines = machines.filter((machine) => machine.id !== 'runpod')
        return new Response(null, { status: 204 })
      }
      if (url.endsWith('/api/chat/v1/machines/gpu-studio') && method === 'DELETE') {
        machines = machines.filter((machine) => machine.id !== 'gpu-studio')
        return new Response(null, { status: 204 })
      }
      return new Response('{}', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    window.fetch = mockFetch as unknown as typeof fetch

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    })
    const { container } = await render(
      <QueryClientProvider client={client}>
        <KeysSettings />
      </QueryClientProvider>,
    )

    await waitFor(
      () =>
        container.textContent?.includes('OpenRouter key') &&
        container.textContent?.includes('Machines') &&
        container.textContent?.includes('RunPod key') &&
        container.textContent?.includes('Add a machine'),
    )

    // Ensure hyper-specific worker language and verbose helper paragraphs are gone.
    expect(container.textContent).not.toContain('Spatial GPU Worker')
    expect(container.textContent).not.toContain('Dedicated GPU workers')
    expect(container.textContent).not.toContain('SAM 3D Body')
    expect(container.textContent).not.toContain('Keys and GPU worker endpoints')
    expect(container.textContent).not.toContain('AES-256-GCM')

    const setValue = (el: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set
      setter?.call(el, value)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }

    // 1. Add a RunPod key with the same single-button "Add key" flow as Anthropic/OpenAI.
    const addKeyButtons = Array.from(container.querySelectorAll('button')).filter(
      (btn) => btn.textContent?.trim() === 'Add key',
    )
    expect(addKeyButtons.length).toBeGreaterThanOrEqual(2)
    await act(async () => {
      addKeyButtons.at(-1)?.click()
    })

    const runpodInput = container.querySelector<HTMLInputElement>(
      'input[name="runpodApiKey"]',
    )
    expect(runpodInput).toBeTruthy()
    await act(async () => {
      setValue(runpodInput!, 'rpa_test_secret_4321')
    })
    const runpodForm = runpodInput!.closest('form')
    expect(runpodForm).toBeTruthy()
    await act(async () => {
      runpodForm?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    await waitFor(() => container.textContent?.includes('Your key, ending 4321'))
    expect(container.textContent).not.toContain('rpa_test_secret_4321')
    const runpodPost = requests.find(
      (req) =>
        req.method === 'POST' &&
        req.url.endsWith('/api/chat/v1/machines') &&
        Boolean(req.body) &&
        (JSON.parse(req.body!) as { url?: string }).url ===
          'https://api.runpod.io/v2',
    )
    expect(runpodPost).toBeTruthy()
    expect(JSON.parse(runpodPost!.body!)).toEqual({
      name: 'RunPod',
      url: 'https://api.runpod.io/v2',
      token: 'rpa_test_secret_4321',
    })

    // 2. Also verify generic custom compute machine via "Add a machine".
    const addButton = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent?.trim() === 'Add a machine',
    )
    expect(addButton).toBeTruthy()
    await act(async () => {
      addButton?.click()
    })

    const nameInput = container.querySelector<HTMLInputElement>('input[name="name"]')
    const urlInput = container.querySelector<HTMLInputElement>('input[name="url"]')
    const tokenInput = container.querySelector<HTMLInputElement>('input[name="token"]')
    expect(nameInput).toBeTruthy()
    expect(urlInput).toBeTruthy()
    expect(tokenInput).toBeTruthy()

    await act(async () => {
      setValue(nameInput!, 'Studio Box')
      setValue(urlInput!, 'https://compute.example.net')
      setValue(tokenInput!, 'secret-machine-token-9876')
    })

    const form = nameInput!.closest('form')
    expect(form).toBeTruthy()
    await act(async () => {
      form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })

    await waitFor(
      () =>
        container.textContent?.includes('Studio Box') &&
        container.textContent?.includes('Connected · ····9876') &&
        Array.from(container.querySelectorAll('*')).some(
          (el) =>
            el.children.length === 0 &&
            el.textContent?.trim() === 'https://compute.example.net',
        ) &&
        container.textContent?.includes('spatial_conditioning') &&
        container.textContent?.includes('mitsuba'),
    )

    // Secret token must never appear in rendered DOM.
    expect(container.textContent).not.toContain('secret-machine-token-9876')

    const postReq = requests.find(
      (req) =>
        req.method === 'POST' &&
        req.url.endsWith('/api/chat/v1/machines') &&
        Boolean(req.body) &&
        (JSON.parse(req.body!) as { url?: string }).url ===
          'https://compute.example.net',
    )
    expect(postReq).toBeTruthy()
    expect(JSON.parse(postReq!.body!)).toEqual({
      name: 'Studio Box',
      url: 'https://compute.example.net',
      token: 'secret-machine-token-9876',
    })

    // Remove the custom machine cleanly.
    const removeButtons = Array.from(container.querySelectorAll('button')).filter(
      (btn) => btn.textContent?.trim() === 'Remove',
    )
    await act(async () => {
      removeButtons.at(-1)?.click()
    })

    await waitFor(() =>
      requests.some(
        (req) =>
          req.method === 'DELETE' &&
          req.url.endsWith('/api/chat/v1/machines/gpu-studio'),
      ),
    )
  })
})
