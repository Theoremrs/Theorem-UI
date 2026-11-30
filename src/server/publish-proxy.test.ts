import { afterAll, expect, test } from 'bun:test'
import { publishHandler } from './publish-proxy'

const realFetch = globalThis.fetch
const savedUrl = process.env.THEOREM_API_URL
process.env.THEOREM_API_URL = 'https://authority.test'
afterAll(() => {
  globalThis.fetch = realFetch
  if (savedUrl === undefined) delete process.env.THEOREM_API_URL
  else process.env.THEOREM_API_URL = savedUrl
})

test('a public read reaches Theorem with no session and no bearer', async () => {
  let seen: Request | undefined
  globalThis.fetch = (async (input: URL | string, init?: RequestInit) => {
    seen = new Request(input, init)
    return Response.json({ title: 'A' }, { headers: { 'set-cookie': 'x=1' } })
  }) as typeof fetch
  const response = await publishHandler({
    request: new Request(
      'https://theorem.rs/api/publish/v1/public/sites/notes/Home',
      { headers: { cookie: 'session=secret', authorization: 'Bearer nope' } },
    ),
  })
  expect(seen?.url).toBe(
    'https://authority.test/api/publish/v1/public/sites/notes/Home',
  )
  expect(seen?.headers.get('authorization')).toBeNull()
  expect(seen?.headers.get('cookie')).toBeNull()
  expect(response.headers.get('set-cookie')).toBeNull()
  expect(await response.json()).toEqual({ title: 'A' })
})
