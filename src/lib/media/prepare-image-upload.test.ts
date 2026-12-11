import { describe, expect, test } from 'bun:test'
import { createTrackerClient, TrackerApiError } from '@/lib/tracker/api'
import {
  detectImageMagicType,
  prepareImageForUpload,
} from './prepare-image-upload'

const PNG_HEAD = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
const JPEG_HEAD = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])
const WEBP_HEAD = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])
const GIF_HEAD = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0])

describe('prepareImageForUpload & TrackerApi non-JSON resilience', () => {
  test('detectImageMagicType identifies PNG, JPEG, WebP, GIF and rejects unknown bytes', () => {
    expect(detectImageMagicType(PNG_HEAD)).toBe('image/png')
    expect(detectImageMagicType(JPEG_HEAD)).toBe('image/jpeg')
    expect(detectImageMagicType(WEBP_HEAD)).toBe('image/webp')
    expect(detectImageMagicType(GIF_HEAD)).toBe('image/gif')
    expect(detectImageMagicType(new Uint8Array([0x42, 0x4d, 0, 0, 0, 0, 0, 0]))).toBeNull()
  })

  test('passes valid PNG/JPEG/WebP/GIF through bit-for-bit untouched with canonical contentType, including >16 MiB originals', async () => {
    // Mislabeled MIME type on a real PNG still resolves to image/png via magic bytes.
    const file = new File([PNG_HEAD], 'mislabeled.jpg', { type: 'application/octet-stream' })
    const prepared = await prepareImageForUpload(file)
    expect(prepared.blob).toBe(file)
    expect(prepared.contentType).toBe('image/png')
    expect(prepared.filename).toBe('mislabeled.jpg')

    // Large original assets (>16 MiB) are NEVER silently downscaled or re-encoded on ingest.
    const largeBytes = new Uint8Array(20 * 1024 * 1024)
    largeBytes.set(PNG_HEAD, 0)
    const largeFile = new File([largeBytes], 'hi-res-master.png', { type: 'image/png' })
    const largePrepared = await prepareImageForUpload(largeFile)
    expect(largePrepared.blob).toBe(largeFile)
    expect(largePrepared.blob.size).toBe(20 * 1024 * 1024)
    expect(largePrepared.contentType).toBe('image/png')
  })

  test('uploadMediaAsset surfaces plain-text 413 cleanly instead of JSON.parse SyntaxError', async () => {
    const client = createTrackerClient({
      csrfToken: 'csrf-test',
      fetchImpl: (async () =>
        new Response('Failed to buffer the request body: length limit exceeded', {
          status: 413,
          headers: { 'content-type': 'text/plain; charset=utf-8' },
        })) as unknown as typeof fetch,
    })

    const file = new File([PNG_HEAD], 'large.png', { type: 'image/png' })
    let caught: unknown
    try {
      await client.uploadMediaAsset(file)
    } catch (err) {
      caught = err
    }
    expect(caught).toBeInstanceOf(TrackerApiError)
    const apiErr = caught as TrackerApiError
    expect(apiErr.status).toBe(413)
    expect(apiErr.message).toContain('too large')
    expect(apiErr.message).not.toContain('Unexpected token')
  })

  test('uploadMediaAsset surfaces RFC 9457 title when detail is omitted', async () => {
    const client = createTrackerClient({
      csrfToken: 'csrf-test',
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            code: 'media_provider_error',
            title: 'uploaded file is not a supported PNG, JPEG, WebP, or GIF image',
          }),
          {
            status: 502,
            headers: { 'content-type': 'application/problem+json' },
          },
        )) as unknown as typeof fetch,
    })

    const file = new File([PNG_HEAD], 'odd.png', { type: 'image/png' })
    let caught: unknown
    try {
      await client.uploadMediaAsset(file)
    } catch (err) {
      caught = err
    }
    expect(caught).toBeInstanceOf(TrackerApiError)
    expect((caught as TrackerApiError).message).toContain('not a supported')
  })
})
