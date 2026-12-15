// The immersive public reads (CONTRACTS.md C2) go through the same signed-out
// forwarder as the notes pages: the existing /api/publish/v1/public/ prefix in
// dev (src/routes/api/publish/v1/$.ts) and on the Worker (publish-nitro.ts).
import { afterAll, expect, test } from 'bun:test'
import { isPublicRead, publishHandler } from './publish-proxy'

const realFetch = globalThis.fetch
const savedUrl = process.env.THEOREM_API_URL
process.env.THEOREM_API_URL = 'https://authority.test'
afterAll(() => {
  globalThis.fetch = realFetch
  if (savedUrl === undefined) delete process.env.THEOREM_API_URL
  else process.env.THEOREM_API_URL = savedUrl
})

const REVISION = `sha256:${'b'.repeat(64)}`

test('an immersive projection, active or pinned, is read with no session and no bearer', async () => {
  const seen: Array<Request> = []
  globalThis.fetch = (async (input: URL | string, init?: RequestInit) => {
    seen.push(new Request(input, init))
    return Response.json(
      { slug: 'reference' },
      { headers: { 'set-cookie': 'x=1' } },
    )
  }) as typeof fetch
  for (const path of [
    '/api/publish/v1/public/immersive/reference',
    `/api/publish/v1/public/immersive/reference/revisions/${encodeURIComponent(REVISION)}`,
  ]) {
    const response = await publishHandler({
      request: new Request(`https://theorem.rs${path}`, {
        headers: { cookie: 'session=secret', authorization: 'Bearer nope' },
      }),
    })
    expect(response.headers.get('set-cookie')).toBeNull()
    expect(await response.json()).toEqual({ slug: 'reference' })
  }
  expect(seen.map((request) => request.url)).toEqual([
    'https://authority.test/api/publish/v1/public/immersive/reference',
    `https://authority.test/api/publish/v1/public/immersive/reference/revisions/${encodeURIComponent(REVISION)}`,
  ])
  for (const request of seen) {
    expect(request.headers.get('cookie')).toBeNull()
    expect(request.headers.get('authorization')).toBeNull()
  }
})

test('the owner routes are never the public read', () => {
  for (const [method, path] of [
    ['POST', '/api/publish/v1/immersive/reference/revisions'],
    ['POST', '/api/publish/v1/immersive/reference/activate'],
    ['POST', '/api/publish/v1/immersive/reference/rollback'],
    ['GET', '/api/publish/v1/immersive/reference'],
    ['POST', '/api/publish/v1/public/immersive/reference'],
  ] as const)
    expect(
      isPublicRead(new Request(`https://theorem.rs${path}`, { method })),
    ).toBe(false)
  expect(
    isPublicRead(
      new Request(
        'https://theorem.rs/api/publish/v1/public/immersive/reference',
      ),
    ),
  ).toBe(true)
})
