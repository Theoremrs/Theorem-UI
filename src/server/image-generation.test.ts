import { describe, expect, test } from 'bun:test'
import { digestBytes, resultIdHolds } from '@/lib/blocks/artifact-runtime'
import {
  createImageGenerationLedger,
  handleImageGeneration,
  handleImageGenerationStatus,
} from './image-generation'

function fakeImageBytes(): Uint8Array {
  return new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50])
}

describe('server image generation route', () => {
  test('refuses unauthenticated callers before touching provider', async () => {
    let fetchCalls = 0
    const res = await handleImageGeneration(
      new Request('http://localhost:3495/api/media/v1/generate', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'X-CSRF-Token': 'csrf-1',
          'Idempotency-Key': 'key-1',
        },
        body: JSON.stringify({ prompt: 'Architectural glass pavilion' }),
      }),
      {
        apiBase: () => 'http://127.0.0.1:8495',
        resolveBearer: async () => new Response('signed out', { status: 401 }),
        fetchImpl: (async () => {
          fetchCalls += 1
          return new Response('', { status: 500 })
        }) as unknown as typeof fetch,
      },
    )
    expect(res.status).toBe(401)
    expect(fetchCalls).toBe(0)
  })

  test('refuses read-only principal via backend preflight at $0 provider spend', async () => {
    let providerCalls = 0
    const res = await handleImageGeneration(
      new Request('http://localhost:3495/api/media/v1/generate', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'X-CSRF-Token': 'csrf-1',
          'Idempotency-Key': 'key-ro',
        },
        body: JSON.stringify({ prompt: 'Architectural glass pavilion' }),
      }),
      {
        apiBase: () => 'http://127.0.0.1:8495',
        resolveBearer: async () => 'readonly-bearer',
        readApiKey: () => 'sk-test-never-used',
        budgetMax: () => 1,
        ledger: createImageGenerationLedger(),
        fetchImpl: (async (input: RequestInfo | URL) => {
          const url = String(input)
          if (url.includes('api.openai.com')) {
            providerCalls += 1
            return new Response('', { status: 500 })
          }
          return Response.json({ error: 'app_operation_forbidden' }, { status: 403 })
        }) as unknown as typeof fetch,
      },
    )
    expect(res.status).toBe(403)
    expect(providerCalls).toBe(0)
  })

  test('persists durable blob + ResultRef, serves idempotent retries with 0 extra calls, rejects conflicts and budget overrun', async () => {
    const ledger = createImageGenerationLedger()
    const bytes = fakeImageBytes()
    const expectedImageDigest = await digestBytes(bytes)
    let providerCalls = 0
    const persistedResults: Array<Record<string, unknown>> = []

    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/api/apps/v1/artifacts/blobs')) {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { base64: string }
        const decoded = Buffer.from(parsed.base64, 'base64')
        const d = await digestBytes(new Uint8Array(decoded))
        return Response.json({ digest: d, bytes: String(decoded.length) })
      }
      if (url.includes('/api/apps/v1/artifacts/results')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        persistedResults.push(body)
        return Response.json(body)
      }
      if (url.includes('api.openai.com/v1/images/generations')) {
        providerCalls += 1
        return new Response(
          JSON.stringify({
            data: [
              {
                b64_json: Buffer.from(bytes).toString('base64'),
                revised_prompt: 'Architectural sunlit timber pavilion',
              },
            ],
            usage: { total_tokens: 42 },
          }),
          {
            status: 200,
            headers: {
              'content-type': 'application/json',
              'x-request-id': 'req_test_12345',
            },
          },
        )
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    }) as unknown as typeof fetch

    const deps = {
      apiBase: () => 'http://127.0.0.1:8495',
      resolveBearer: async () => 'owner-bearer',
      readApiKey: () => 'sk-test-secret',
      budgetMax: () => 1,
      ledger,
      fetchImpl,
      now: () => new Date('2026-12-04T21:45:00.000Z'),
    }

    // 1. First real invocation succeeds and persists ResultRef
    const first = await handleImageGeneration(
      new Request('http://localhost:3495/api/media/v1/generate', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'X-CSRF-Token': 'csrf-ok',
          'Idempotency-Key': 'idem-1',
        },
        body: JSON.stringify({
          prompt: 'Sunlit cantilevered concrete pavilion over still water',
          model: 'gpt-image-1',
          outputFormat: 'webp',
        }),
      }),
      deps,
    )
    expect(first.status).toBe(200)
    const body1 = await first.json()
    expect(body1.cached).toBe(false)
    expect(providerCalls).toBe(1)
    expect(body1.resultRef.content).toBe(expectedImageDigest)
    expect(body1.resultRef.reproducibility).toBe('unknown')
    expect(body1.resultRef.provenance.kind).toBe('captured')
    expect(body1.resultRef.provenance.producer.requestId).toBe('req_test_12345')
    expect(await resultIdHolds(body1.resultRef)).toBe(true)
    expect(persistedResults.length).toBe(1)

    // 2. Idempotent retry with same key & prompt returns cached result at 0 extra provider calls
    const retry = await handleImageGeneration(
      new Request('http://localhost:3495/api/media/v1/generate', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'X-CSRF-Token': 'csrf-ok',
          'Idempotency-Key': 'idem-1',
        },
        body: JSON.stringify({
          prompt: 'Sunlit cantilevered concrete pavilion over still water',
          model: 'gpt-image-1',
          outputFormat: 'webp',
        }),
      }),
      deps,
    )
    expect(retry.status).toBe(200)
    const body2 = await retry.json()
    expect(body2.cached).toBe(true)
    expect(body2.resultRef.id).toBe(body1.resultRef.id)
    expect(providerCalls).toBe(1)

    // 3. Reusing the same Idempotency-Key with a DIFFERENT prompt is refused (409)
    const conflict = await handleImageGeneration(
      new Request('http://localhost:3495/api/media/v1/generate', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'X-CSRF-Token': 'csrf-ok',
          'Idempotency-Key': 'idem-1',
        },
        body: JSON.stringify({
          prompt: 'Completely different prompt',
          model: 'gpt-image-1',
          outputFormat: 'webp',
        }),
      }),
      deps,
    )
    expect(conflict.status).toBe(409)
    expect(providerCalls).toBe(1)

    // 4. New key past configured budget (max 1) is refused (429) at 0 extra calls
    const overBudget = await handleImageGeneration(
      new Request('http://localhost:3495/api/media/v1/generate', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'X-CSRF-Token': 'csrf-ok',
          'Idempotency-Key': 'idem-2',
        },
        body: JSON.stringify({
          prompt: 'Second distinct prompt',
          model: 'gpt-image-1',
          outputFormat: 'webp',
        }),
      }),
      deps,
    )
    expect(overBudget.status).toBe(429)
    expect(providerCalls).toBe(1)

    // 5. Status reports exact invocation count & remaining budget, never secrets
    const statusRes = await handleImageGenerationStatus(
      new Request('http://localhost:3495/api/media/v1/generate'),
      deps,
    )
    expect(statusRes.status).toBe(200)
    const statusJson = await statusRes.json()
    expect(statusJson).toEqual({
      configured: true,
      provider: 'openai',
      invocationCount: 1,
      budgetMax: 1,
      budgetRemaining: 0,
    })
    expect(JSON.stringify(statusJson)).not.toContain('sk-test')
  })
})
