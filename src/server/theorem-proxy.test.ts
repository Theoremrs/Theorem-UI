// SOURCING: none — bun:test over src/server/theorem-proxy.ts with a stubbed upstream
// fetch verifying Range/206 media passthrough and Content-Length compression safety.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { proxyToTheorem } from './theorem-proxy'

const ENV_KEYS = [
  'THEOREM_API_URL',
  'THEOREM_API_TOKEN',
  'THEOREM_OAUTH_CLIENT_ID',
] as const
const savedEnv = ENV_KEYS.map((key) => process.env[key])
const realFetch = globalThis.fetch

beforeEach(() => {
  process.env.THEOREM_API_URL = 'https://authority.test'
  process.env.THEOREM_API_TOKEN = 'test-token'
  delete process.env.THEOREM_OAUTH_CLIENT_ID
})

afterAll(() => {
  globalThis.fetch = realFetch
  ENV_KEYS.forEach((key, i) => {
    if (savedEnv[i] === undefined) delete process.env[key]
    else process.env[key] = savedEnv[i]
  })
})

describe('theorem-proxy Range and media Content-Length handling', () => {
  test('passes Range, If-Range, 206 status, Accept-Ranges, Content-Range, and Content-Length through for media', async () => {
    const chunk = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
    let seenHeaders: Headers | undefined
    globalThis.fetch = (async (
      input: string | URL | Request,
      init?: RequestInit,
    ) => {
      expect(String(input)).toBe(
        'https://authority.test/api/media/v1/assets/asset%3Asha256%3Aabc',
      )
      seenHeaders = new Headers(init?.headers)
      return new Response(chunk, {
        status: 206,
        statusText: 'Partial Content',
        headers: {
          'content-type': 'video/mp4',
          'accept-ranges': 'bytes',
          'content-range': 'bytes 0-9/1000',
          'content-length': String(chunk.byteLength),
        },
      })
    }) as unknown as typeof fetch

    const response = await proxyToTheorem(
      new Request(
        'https://ui.test/api/media/v1/assets/asset%3Asha256%3Aabc',
        {
          headers: {
            range: 'bytes=0-9',
            'if-range': '"etag-video-1"',
          },
        },
      ),
    )

    expect(seenHeaders?.get('range')).toBe('bytes=0-9')
    expect(seenHeaders?.get('if-range')).toBe('"etag-video-1"')
    expect(seenHeaders?.get('accept-encoding')).toBe('identity')
    expect(seenHeaders?.get('authorization')).toBe('Bearer test-token')

    expect(response.status).toBe(206)
    expect(response.headers.get('accept-ranges')).toBe('bytes')
    expect(response.headers.get('content-range')).toBe('bytes 0-9/1000')
    expect(response.headers.get('content-length')).toBe('10')
    expect(response.headers.get('content-type')).toBe('video/mp4')
    expect(await response.bytes()).toEqual(chunk)
  })

  test('preserves Content-Length for uncompressed 200 media responses', async () => {
    const body = new Uint8Array([10, 20, 30, 40])
    globalThis.fetch = (async () =>
      new Response(body, {
        status: 200,
        headers: {
          'content-type': 'video/mp4',
          'accept-ranges': 'bytes',
          'content-length': String(body.byteLength),
        },
      })) as unknown as typeof fetch

    const response = await proxyToTheorem(
      new Request('https://ui.test/api/media/v1/assets/asset%3Asha256%3Afull'),
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('accept-ranges')).toBe('bytes')
    expect(response.headers.get('content-length')).toBe('4')
  })

  test('strips Content-Length when upstream sent Content-Encoding (fetch decompresses the stream)', async () => {
    globalThis.fetch = (async () =>
      new Response('decompressed payload that is longer than 5 bytes', {
        status: 200,
        headers: {
          'content-type': 'image/svg+xml',
          'content-encoding': 'gzip',
          'content-length': '5',
        },
      })) as unknown as typeof fetch

    const response = await proxyToTheorem(
      new Request('https://ui.test/api/media/v1/assets/asset%3Asha256%3Asvg'),
    )

    expect(response.status).toBe(200)
    expect(response.headers.has('content-encoding')).toBe(false)
    expect(response.headers.has('content-length')).toBe(false)
  })

  test('still strips Content-Length on non-media JSON responses', async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'content-length': '11',
        },
      })) as unknown as typeof fetch

    const response = await proxyToTheorem(
      new Request('https://ui.test/api/environment/v1/status'),
    )

    expect(response.status).toBe(200)
    expect(response.headers.has('content-length')).toBe(false)
  })
})
