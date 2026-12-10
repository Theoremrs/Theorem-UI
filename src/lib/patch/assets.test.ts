import { describe, expect, test } from 'bun:test'
import { assetUrl, itemFromAsset } from './assets'

// The id and routes below are what a running server answered on 2026-12-10:
// upload returns `asset.assetId` with its `asset:` prefix, and the media route
// answers 200 for the whole id and 404 for the id with the prefix cut off.
const ID =
  'asset:sha256:0d34d34110a6a3c1220ff245fbf09c9a4c08439833a95d47a07eb1af7cc5e320'

describe('stored media', () => {
  test('an upload becomes a reference to the id the server gave, unchanged', () => {
    const item = itemFromAsset(
      { assetId: ID, mediaType: 'image/png', byteLength: 71, digest: 'd' },
      { name: 'dot.png', type: 'image/png' },
    )
    expect(item.kind).toBe('image/png')
    expect(item.body).toEqual({ at: 'ref', uri: ID, digest: 'd', bytes: 71 })
    expect(item.meta).toEqual({ name: 'dot.png' })
  })

  test('a reference is shown from the media route under its whole id', () => {
    expect(assetUrl(ID)).toBe(`/api/media/v1/assets/${encodeURIComponent(ID)}`)
    expect(assetUrl(ID, { preview: 256 })).toBe(
      `/api/media/v1/assets/${encodeURIComponent(ID)}?variant=preview&maxEdge=256`,
    )
  })

  test('links the browser can already load pass through, others do not', () => {
    expect(assetUrl('https://example.com/a.png')).toBe(
      'https://example.com/a.png',
    )
    expect(assetUrl('blob:abc')).toBe('blob:abc')
    expect(assetUrl('file:///etc/passwd')).toBeUndefined()
  })
})
