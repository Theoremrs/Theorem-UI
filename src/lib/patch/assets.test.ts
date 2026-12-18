import { afterEach, describe, expect, test } from 'bun:test'
import {
  assetUrl,
  itemFromAsset,
  loadSavedAssets,
  setInLibrary,
  uploadFile,
  useSavedAssets,
} from './assets'
import { useCanvasPrefs } from './prefs'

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

describe('adding is not saving', () => {
  const realFetch = globalThis.fetch
  afterEach(() => {
    globalThis.fetch = realFetch
    useCanvasPrefs.setState({ saveWhatIAdd: false })
    useSavedAssets.setState({ saved: {} })
  })

  /** Answer every request as the media route would, and remember what was asked. */
  function recordRequests(inLibrary: (url: URL) => boolean) {
    const seen: Array<{ method: string; url: URL; body?: string }> = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://theorem.test')
      seen.push({
        method: init?.method ?? 'GET',
        url,
        body: typeof init?.body === 'string' ? init.body : undefined,
      })
      return new Response(
        JSON.stringify({
          asset: {
            assetId: ID,
            mediaType: 'image/png',
            byteLength: 71,
            inLibrary: inLibrary(url),
          },
          contentUrl: `/api/media/v1/assets/${encodeURIComponent(ID)}`,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }) as typeof fetch
    return seen
  }
  const asked = (url: URL) => url.searchParams.get('library') === 'true'
  // The eight bytes every PNG starts with: enough to be passed through as a picture.
  const picture = () =>
    new File(
      [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
      'dot.png',
      { type: 'image/png' },
    )
  const sound = () =>
    new File([new Uint8Array([1, 2, 3])], 'clip.wav', { type: 'audio/wav' })

  test('a picture or file added to a canvas is uploaded as not saved', async () => {
    const seen = recordRequests(asked)
    const item = await uploadFile(picture())
    await uploadFile(sound())
    expect(seen.map((request) => request.method)).toEqual(['POST', 'POST'])
    expect(
      seen.map((request) => request.url.searchParams.get('library')),
    ).toEqual(['false', 'false'])
    expect(item.body).toMatchObject({ at: 'ref', uri: ID })
    expect(useSavedAssets.getState().saved[ID]).toBe(false)
  })

  test('with "Save what I add" on, the same uploads ask to be saved', async () => {
    const seen = recordRequests(asked)
    useCanvasPrefs.getState().setSaveWhatIAdd(true)
    await uploadFile(picture())
    await uploadFile(sound())
    expect(
      seen.map((request) => request.url.searchParams.get('library')),
    ).toEqual(['true', 'true'])
    expect(useSavedAssets.getState().saved[ID]).toBe(true)
  })

  test('files saved on another day are learned from the library, under what this session did', async () => {
    const other = 'asset:sha256:older'
    const takenOut = 'asset:sha256:taken-out'
    const urls: Array<string> = []
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      urls.push(String(input))
      return new Response(
        JSON.stringify({
          assets: [
            { assetId: other, inLibrary: true },
            { assetId: takenOut, inLibrary: true },
            { assetId: 'asset:sha256:working', inLibrary: false },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }) as typeof fetch
    // Taken out in this session while the list was on its way: the list must not undo it.
    useSavedAssets.setState({ saved: { [takenOut]: false } })
    await loadSavedAssets()
    expect(urls).toEqual(['/api/media/v1/assets?limit=200'])
    expect(useSavedAssets.getState().saved).toEqual({
      [other]: true,
      [takenOut]: false,
    })

    // A refusal leaves what is known alone.
    globalThis.fetch = (async (_input: RequestInfo | URL) =>
      new Response('no', { status: 503 })) as typeof fetch
    await loadSavedAssets()
    expect(useSavedAssets.getState().saved[other]).toBe(true)
  })

  test('a file that was already saved shows as saved when it is added again', async () => {
    // The server never un-saves on upload: it answers what is true.
    recordRequests(() => true)
    await uploadFile(picture())
    expect(useSavedAssets.getState().saved[ID]).toBe(true)
  })

  test('saving and taking out are their own request, keyed by the whole id', async () => {
    const seen = recordRequests(() => true)
    expect(await setInLibrary(ID, true)).toBe(true)
    expect(seen[0]!.method).toBe('PUT')
    expect(seen[0]!.url.pathname).toBe(
      `/api/media/v1/assets/${encodeURIComponent(ID)}/library`,
    )
    expect(JSON.parse(seen[0]!.body!)).toEqual({ saved: true })
    expect(useSavedAssets.getState().saved[ID]).toBe(true)
  })
})
