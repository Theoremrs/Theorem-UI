import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  mock,
  spyOn,
  test,
} from 'bun:test'
import type { Mock } from 'bun:test'
import type { LookupAddress, LookupAllOptions } from 'node:dns'
import dns from 'node:dns/promises'
import { EventEmitter } from 'node:events'
import type { ClientRequest, IncomingMessage } from 'node:http'
import https from 'node:https'
import { linkPreviewHandler, resolveLinkMetadata } from './link-preview'
import {
  MEDIA_POLICY,
  getMediaBudgetSnapshot,
  inspectRasterImage,
  linkPreviewMediaHandler,
  registerPreviewMedia,
  resetPreviewMediaState,
  setPreviewMediaTranscoder,
} from './link-preview-media'

/** Minimal valid binary PNG header + IHDR chunk with arbitrary width/height. */
function fakePng(width: number, height: number, extraChunk?: string): Uint8Array {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  const ihdr = new Uint8Array(25)
  const view = new DataView(ihdr.buffer)
  view.setUint32(0, 13, false)
  ihdr.set([0x49, 0x48, 0x44, 0x52], 4) // IHDR
  view.setUint32(8, width, false)
  view.setUint32(12, height, false)
  ihdr[16] = 8 // bit depth
  ihdr[17] = 2 // RGB
  const extra = extraChunk
    ? new Uint8Array([
        0,
        0,
        0,
        0,
        ...Array.from(extraChunk).map((c) => c.charCodeAt(0)),
        0,
        0,
        0,
        0,
      ])
    : new Uint8Array(0)
  const iend = new Uint8Array([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0, 0, 0, 0])
  return new Uint8Array([...sig, ...ihdr, ...extra, ...iend])
}

/** Minimal valid JPEG header with SOF0 dimensions. */
function fakeJpeg(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(15)
  const view = new DataView(bytes.buffer)
  bytes.set([0xff, 0xd8, 0xff, 0xc0], 0)
  view.setUint16(4, 9, false)
  bytes[6] = 8
  view.setUint16(7, height, false)
  view.setUint16(9, width, false)
  bytes.set([0xff, 0xd9], 13)
  return bytes
}

/** Minimal valid WebP VP8X header with optional animation flag. */
function fakeWebpVp8x(width: number, height: number, animated = false): Uint8Array {
  const bytes = new Uint8Array(30)
  bytes.set([0x52, 0x49, 0x46, 0x46], 0) // RIFF
  bytes.set([0x57, 0x45, 0x42, 0x50], 8) // WEBP
  bytes.set([0x56, 0x50, 0x38, 0x58], 12) // VP8X
  bytes[20] = animated ? 0x02 : 0x00
  const w = width - 1
  const h = height - 1
  bytes[24] = w & 0xff
  bytes[25] = (w >> 8) & 0xff
  bytes[26] = (w >> 16) & 0xff
  bytes[27] = h & 0xff
  bytes[28] = (h >> 8) & 0xff
  bytes[29] = (h >> 16) & 0xff
  return bytes
}

/** Minimal valid static or animated GIF89a header. */
function fakeGif(width: number, height: number, animated = false): Uint8Array {
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  header.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 0) // GIF89a
  view.setUint16(6, width, true)
  view.setUint16(8, height, true)
  const netscape = animated
    ? new Uint8Array([
        0x21,
        0xff,
        0x0b,
        ...Array.from('NETSCAPE2.0').map((c) => c.charCodeAt(0)),
        0x03,
        0x01,
        0x00,
        0x00,
        0x00,
      ])
    : new Uint8Array(0)
  const frame = new Uint8Array([0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 0, 0x3b])
  return new Uint8Array([...header, ...netscape, ...frame])
}

/** Minimal valid ICO header with one entry. */
function fakeIco(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(22)
  const view = new DataView(bytes.buffer)
  view.setUint16(0, 0, true)
  view.setUint16(2, 1, true)
  view.setUint16(4, 1, true)
  bytes[6] = width === 256 ? 0 : width
  bytes[7] = height === 256 ? 0 : height
  return bytes
}

describe('inspectRasterImage (M-03 format & pre-decode pixel guard)', () => {
  test('accepts valid static PNG, JPEG, WebP, GIF, and favicon ICO headers', () => {
    expect(inspectRasterImage(fakePng(640, 360), 'card')).toEqual({
      ok: true,
      info: { format: 'png', contentType: 'image/png', width: 640, height: 360 },
    })
    expect(inspectRasterImage(fakeJpeg(768, 432), 'card')).toEqual({
      ok: true,
      info: {
        format: 'jpeg',
        contentType: 'image/jpeg',
        width: 768,
        height: 432,
      },
    })
    expect(inspectRasterImage(fakeWebpVp8x(320, 180, false), 'card')).toEqual({
      ok: true,
      info: {
        format: 'webp',
        contentType: 'image/webp',
        width: 320,
        height: 180,
      },
    })
    expect(inspectRasterImage(fakeGif(32, 32, false), 'favicon')).toEqual({
      ok: true,
      info: { format: 'gif', contentType: 'image/gif', width: 32, height: 32 },
    })
    expect(inspectRasterImage(fakeIco(32, 32), 'favicon')).toEqual({
      ok: true,
      info: {
        format: 'ico',
        contentType: 'image/x-icon',
        width: 32,
        height: 32,
      },
    })
  })

  test('refuses SVG, HTML, unknown payloads, ICO as card image, and remote animation', () => {
    const encoder = new TextEncoder()
    expect(
      inspectRasterImage(encoder.encode('<svg onload="alert(1)"></svg>'), 'card'),
    ).toEqual({ ok: false, reason: 'unsupported_format' })
    expect(
      inspectRasterImage(encoder.encode('<!doctype html><script>x</script>'), 'card'),
    ).toEqual({ ok: false, reason: 'unsupported_format' })
    expect(inspectRasterImage(fakeIco(32, 32), 'card')).toEqual({
      ok: false,
      reason: 'unsupported_format',
    })
    expect(inspectRasterImage(fakeWebpVp8x(320, 180, true), 'card')).toEqual({
      ok: false,
      reason: 'animated_rejected',
    })
    expect(inspectRasterImage(fakeGif(320, 180, true), 'card')).toEqual({
      ok: false,
      reason: 'animated_rejected',
    })
    expect(inspectRasterImage(fakePng(320, 180, 'acTL'), 'card')).toEqual({
      ok: false,
      reason: 'animated_rejected',
    })
  })

  test('rejects decode bombs exceeding 8M pixels directly from headers before pixel allocation', () => {
    // 4000 x 2500 = 10,000,000 pixels > 8,000,000 from a 45-byte PNG header!
    expect(inspectRasterImage(fakePng(4000, 2500), 'card')).toEqual({
      ok: false,
      reason: 'pixel_limit_exceeded',
    })
    // Highly compressible tall output bomb: 1 x 20000 exceeds maxSingleDimension.
    expect(inspectRasterImage(fakePng(1, 20_000), 'card')).toEqual({
      ok: false,
      reason: 'pixel_limit_exceeded',
    })
  })
})

type LookupAll = (
  hostname: string,
  options: LookupAllOptions,
) => Promise<LookupAddress[]>

function mockLookupAll(): Mock<LookupAll> {
  return spyOn(dns, 'lookup')
}

class MockMediaResponse extends EventEmitter {
  statusCode = 200
  headers: Record<string, string> = { 'content-type': 'image/png' }
  destroyed = false
  destroy() {
    this.destroyed = true
    this.emit('close')
    return this
  }
}

class MockMediaRequest extends EventEmitter {
  destroyed = false
  end() {
    return this
  }
  destroy() {
    this.destroyed = true
    this.emit('close')
    return this
  }
}

interface MockConnection {
  options: https.RequestOptions
  request: MockMediaRequest
  response: MockMediaResponse
}

async function flushPromises() {
  for (let turn = 0; turn < 16; turn++) await Promise.resolve()
}

describe('linkPreviewMediaHandler & F-MEDIA controls (M-01..M-05, AC-08..AC-10)', () => {
  let connections: MockConnection[]
  let nextResponseConfig:
    | { statusCode?: number; headers?: Record<string, string> }
    | undefined

  const callMedia = (query: string) =>
    linkPreviewHandler({
      request: new Request(`https://theorem.test/api/link-preview/v1/media${query}`),
    })

  beforeEach(() => {
    resetPreviewMediaState()
    connections = []
    nextResponseConfig = undefined
    mockLookupAll().mockResolvedValue([{ address: '93.184.215.14', family: 4 }])
    spyOn(https, 'request').mockImplementation(((
      options: https.RequestOptions,
      receive: (response: IncomingMessage) => void,
    ) => {
      const request = new MockMediaRequest()
      const response = new MockMediaResponse()
      if (nextResponseConfig) {
        if (nextResponseConfig.statusCode !== undefined)
          response.statusCode = nextResponseConfig.statusCode
        if (nextResponseConfig.headers)
          response.headers = nextResponseConfig.headers
        nextResponseConfig = undefined
      }
      connections.push({ options, request, response })
      queueMicrotask(() => receive(response as unknown as IncomingMessage))
      return request as unknown as ClientRequest
    }) as typeof https.request)
  })

  afterEach(() => {
    mock.restore()
    if (jest.isFakeTimers()) jest.useRealTimers()
    resetPreviewMediaState()
  })

  test('M-01/M-02/P-02: metadata discovery registers opaque tokens without downloading images, then approved media serves verified bytes with no redirects and caches on reopen', async () => {
    const pageUrl = 'https://media-test.example.test/article'
    nextResponseConfig = { headers: { 'content-type': 'text/html' } }
    const metaPromise = resolveLinkMetadata(pageUrl)
    await flushPromises()
    expect(connections).toHaveLength(1)
    connections[0]!.response.emit(
      'data',
      Buffer.from(
        '<html><head><meta property="og:title" content="Open Canvas"><meta property="og:image" content="https://cdn.example.test/hero.png"><link rel="icon" href="/icon.png"></head></html>',
      ),
    )
    connections[0]!.response.emit('end')
    const meta = await metaPromise

    // Metadata discovery issues zero media downloads!
    expect(connections).toHaveLength(1)
    expect(meta?.media?.image?.url).toMatch(
      /^\/api\/link-preview\/v1\/media\?token=[A-Za-z0-9_-]+$/,
    )
    expect(meta?.media?.image?.status).toBe('pending')
    expect(meta?.media?.favicon?.url).toMatch(
      /^\/api\/link-preview\/v1\/media\?token=[A-Za-z0-9_-]+$/,
    )

    // Visible demand fetches approved card image through the same-origin route.
    const imageQuery = new URL(`https://theorem.test${meta!.media!.image!.url}`)
      .search
    const pngBytes = fakePng(640, 360)
    const mediaPromise = callMedia(imageQuery)
    await flushPromises()
    expect(connections).toHaveLength(2)
    // No cookies or auth headers forwarded to publisher.
    const sentHeaders = connections[1]!.options.headers as Record<string, string>
    expect(sentHeaders.cookie).toBeUndefined()
    expect(sentHeaders.authorization).toBeUndefined()
    connections[1]!.response.emit('data', Buffer.from(pngBytes))
    connections[1]!.response.emit('end')

    const response = await mediaPromise
    expect(response.status).toBe(200)
    expect(response.headers.get('location')).toBeNull()
    expect(response.headers.get('content-type')).toBe('image/png')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('content-security-policy')).toContain(
      "default-src 'none'",
    )
    const body = new Uint8Array(await response.arrayBuffer())
    expect(Array.from(body)).toEqual(Array.from(pngBytes))

    // Reopen serves from resident cache with zero additional publisher fetches.
    const cached = await callMedia(imageQuery)
    expect(cached.status).toBe(200)
    expect(connections).toHaveLength(2)
    expect(getMediaBudgetSnapshot().residentCacheItems).toBe(1)
    expect(getMediaBudgetSnapshot().residentCacheBytes).toBeGreaterThan(0)
  })

  test('M-01/AC-08/AC-10: refuses arbitrary ?url= passthrough, forged tokens, expired tokens, private origins, and redirects to private hosts', async () => {
    const openProxyAttempt = await callMedia(
      '?url=https://publisher.example.com/tracker.png',
    )
    expect(openProxyAttempt.status).toBe(400)

    const unknownToken = await callMedia('?token=not_a_real_token_12345')
    expect(unknownToken.status).toBe(404)

    // Private/loopback media URL cannot even register a token.
    expect(
      registerPreviewMedia(
        'http://127.0.0.1/secret.png',
        'card',
        'https://example.test/',
      ),
    ).toBeUndefined()

    // Redirect from public image host to loopback/private host is refused.
    const descriptor = registerPreviewMedia(
      'https://cdn.example.test/redirect-evil.png',
      'card',
      'https://example.test/',
    )!
    nextResponseConfig = {
      statusCode: 302,
      headers: { location: 'http://169.254.169.254/latest/meta-data' },
    }
    const redirectResponse = await callMedia(
      new URL(`https://theorem.test${descriptor.url}`).search,
    )
    expect(redirectResponse.status).toBe(403)
    expect(redirectResponse.headers.get('location')).toBeNull()

    // Expired token returns 410 Gone and issues no network request.
    jest.useFakeTimers({ now: new Date('2026-12-10T00:00:00Z') })
    resetPreviewMediaState({ tokenTtlMs: 5_000 })
    const expiring = registerPreviewMedia(
      'https://cdn.example.test/expiring.png',
      'card',
      'https://example.test/',
    )!
    jest.advanceTimersByTime(5_001)
    const expiredResp = await callMedia(
      new URL(`https://theorem.test${expiring.url}`).search,
    )
    expect(expiredResp.status).toBe(410)
    expect(connections).toHaveLength(1)
  })

  test('M-03/AC-09: rejects spoofed Content-Type SVG, streaming wire-byte overflow past lied Content-Length, and header decode bombs', async () => {
    // 1. Spoofed Content-Type: image/png carrying SVG script payload -> 415.
    const svgDesc = registerPreviewMedia(
      'https://cdn.example.test/spoofed.png',
      'card',
      'https://example.test/',
    )!
    const svgPromise = callMedia(
      new URL(`https://theorem.test${svgDesc.url}`).search,
    )
    await flushPromises()
    connections[0]!.response.headers = { 'content-type': 'image/png' }
    connections[0]!.response.emit(
      'data',
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'),
    )
    connections[0]!.response.emit('end')
    expect((await svgPromise).status).toBe(415)

    // 2. Streaming wire-byte limit enforced even when Content-Length lies (claims 100 bytes).
    const bigDesc = registerPreviewMedia(
      'https://cdn.example.test/oversized.png',
      'card',
      'https://example.test/',
    )!
    const bigPromise = callMedia(
      new URL(`https://theorem.test${bigDesc.url}`).search,
    )
    await flushPromises()
    connections[1]!.response.headers = {
      'content-type': 'image/png',
      'content-length': '100',
    }
    const chunk = Buffer.alloc(1024 * 1024, 0x41)
    for (let i = 0; i < 5; i++) {
      connections[1]!.response.emit('data', chunk)
      if (connections[1]!.response.destroyed) break
    }
    expect(connections[1]!.response.destroyed).toBe(true)
    expect(connections[1]!.request.destroyed).toBe(true)
    expect((await bigPromise).status).toBe(413)

    // 3. Decode bomb (>8M pixels from small PNG header) -> 422 before transcoder is even called.
    let transcoderCalled = false
    setPreviewMediaTranscoder(async () => {
      transcoderCalled = true
      return null
    })
    const bombDesc = registerPreviewMedia(
      'https://cdn.example.test/bomb.png',
      'card',
      'https://example.test/',
    )!
    const bombPromise = callMedia(
      new URL(`https://theorem.test${bombDesc.url}`).search,
    )
    await flushPromises()
    connections[2]!.response.emit('data', Buffer.from(fakePng(5000, 5000)))
    connections[2]!.response.emit('end')
    expect((await bombPromise).status).toBe(422)
    expect(transcoderCalled).toBe(false)
  })

  test('M-03/AC-09: transcodes oversized valid rasters within derivative caps and rejects unvalidated outputs', async () => {
    // 1200x630 valid PNG (< 8M pixels) exceeds 768x432 card derivative ceiling.
    setPreviewMediaTranscoder(async ({ maxWidth, maxHeight }) => ({
      bytes: fakeWebpVp8x(Math.min(768, maxWidth), Math.min(403, maxHeight)),
      contentType: 'image/webp',
    }))
    const desc = registerPreviewMedia(
      'https://cdn.example.test/large-hero.png',
      'card',
      'https://example.test/',
    )!
    const promise = callMedia(new URL(`https://theorem.test${desc.url}`).search)
    await flushPromises()
    connections[0]!.response.emit('data', Buffer.from(fakePng(1200, 630)))
    connections[0]!.response.emit('end')
    const resp = await promise
    expect(resp.status).toBe(200)
    expect(resp.headers.get('content-type')).toBe('image/webp')

    // If transcoder emits an oversized tall derivative, validation fails closed (422).
    setPreviewMediaTranscoder(async () => ({
      bytes: fakePng(768, 900),
      contentType: 'image/png',
    }))
    const badDesc = registerPreviewMedia(
      'https://cdn.example.test/tall-output.png',
      'card',
      'https://example.test/',
    )!
    const badPromise = callMedia(
      new URL(`https://theorem.test${badDesc.url}`).search,
    )
    await flushPromises()
    connections[1]!.response.emit('data', Buffer.from(fakePng(1200, 1200)))
    connections[1]!.response.emit('end')
    expect((await badPromise).status).toBe(422)
  })

  test('M-03/M-05/AC-09: enforces concurrency, aggregate memory, and descriptor queue bounds, then recovers cleanly after active work settles', async () => {
    resetPreviewMediaState({
      maxConcurrentJobs: 2,
      maxPendingDescriptors: 1,
      jobMemoryReservationBytes: 64 * 1024 * 1024,
      maxAggregateMemoryBytes: 128 * 1024 * 1024,
    })

    const descriptors = Array.from({ length: 4 }, (_, index) =>
      registerPreviewMedia(
        `https://cdn.example.test/slot-${index}.png`,
        'card',
        'https://example.test/',
      )!,
    )

    // Two active jobs occupy full concurrency (2) and aggregate memory (128 MiB).
    const first = callMedia(
      new URL(`https://theorem.test${descriptors[0]!.url}`).search,
    )
    const second = callMedia(
      new URL(`https://theorem.test${descriptors[1]!.url}`).search,
    )
    await flushPromises()
    expect(getMediaBudgetSnapshot().activeJobs).toBe(2)
    expect(getMediaBudgetSnapshot().activeJobMemoryBytes).toBe(
      128 * 1024 * 1024,
    )

    // Third enters the bounded pending descriptor queue (limit 1).
    const third = callMedia(
      new URL(`https://theorem.test${descriptors[2]!.url}`).search,
    )
    await flushPromises()
    expect(getMediaBudgetSnapshot().pendingQueueLength).toBe(1)

    // Fourth exceeds queue cap -> immediate uncached 503 with Retry-After: 1.
    const overloaded = await callMedia(
      new URL(`https://theorem.test${descriptors[3]!.url}`).search,
    )
    expect(overloaded.status).toBe(503)
    expect(overloaded.headers.get('retry-after')).toBe('1')
    expect(overloaded.headers.get('cache-control')).toBe('no-store')

    // Settle jobs 0, 1, and queued job 2; verify reservations release cleanly.
    const validPng = Buffer.from(fakePng(320, 180))
    connections[0]!.response.emit('data', validPng)
    connections[0]!.response.emit('end')
    connections[1]!.response.emit('data', validPng)
    connections[1]!.response.emit('end')
    expect((await first).status).toBe(200)
    expect((await second).status).toBe(200)

    await flushPromises()
    connections[2]!.response.emit('data', validPng)
    connections[2]!.response.emit('end')
    expect((await third).status).toBe(200)

    // Exact previously overloaded descriptor succeeds once capacity returns.
    const retry = callMedia(
      new URL(`https://theorem.test${descriptors[3]!.url}`).search,
    )
    await flushPromises()
    connections[3]!.response.emit('data', validPng)
    connections[3]!.response.emit('end')
    expect((await retry).status).toBe(200)

    const budget = getMediaBudgetSnapshot()
    expect(budget.activeJobs).toBe(0)
    expect(budget.activeJobMemoryBytes).toBe(0)
    expect(budget.pendingQueueLength).toBe(0)
    expect(MEDIA_POLICY.maxInputBytes).toBe(4 * 1024 * 1024)
    expect(MEDIA_POLICY.maxDecodedPixels).toBe(8_000_000)
  })

  test('linkPreviewMediaHandler rejects malformed token formats directly', async () => {
    const resp = await linkPreviewMediaHandler({
      request: new Request(
        'https://theorem.test/api/link-preview/v1/media?token=../../etc/passwd',
      ),
    })
    expect(resp.status).toBe(400)
  })
})
