import { afterAll, expect, test } from 'bun:test'
import { forwardGenerations } from './generations-proxy'

const realFetch = globalThis.fetch
const saved = {
  url: process.env.THEOREM_API_URL,
  token: process.env.THEOREM_API_TOKEN,
  client: process.env.THEOREM_OAUTH_CLIENT_ID,
}
process.env.THEOREM_API_URL = 'https://authority.test'
process.env.THEOREM_API_TOKEN = 'deployment-token'
delete process.env.THEOREM_OAUTH_CLIENT_ID
afterAll(() => {
  globalThis.fetch = realFetch
  for (const [name, value] of [
    ['THEOREM_API_URL', saved.url],
    ['THEOREM_API_TOKEN', saved.token],
    ['THEOREM_OAUTH_CLIENT_ID', saved.client],
  ] as const) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
})

const seen: Request[] = []
const forward = (method: string, path: string) => {
  seen.length = 0
  globalThis.fetch = (async (input: URL | string, init?: RequestInit) => {
    seen.push(new Request(input, init))
    return Response.json({ ok: true })
  }) as typeof fetch
  return forwardGenerations({
    request: new Request(`https://theorem.rs/api/generations/v1${path}`, {
      method,
      headers: { 'x-theorem-expected-principal': 'principal' },
    }),
  })
}

test('only the routes the settings page uses are forwarded', async () => {
  for (const [method, path] of [
    ['GET', '/harnesses'],
    ['GET', '/harnesses/hrn_1'],
    ['GET', '/harnesses/hrn_1/lineage'],
    ['POST', '/enroll'],
    ['POST', '/harnesses/hrn_1/activate'],
    ['POST', '/harnesses/hrn_1/restore'],
  ] as const) {
    const response = await forward(method, path)
    expect([method, path, response.status]).toEqual([method, path, 200])
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(seen[0]!.url).toBe(
      `https://authority.test/api/generations/v1${path}`,
    )
    expect(seen[0]!.headers.get('x-theorem-expected-principal')).toBe(
      'principal',
    )
  }
})

test('anything else is a 404 that never reaches Theorem', async () => {
  for (const [method, path] of [
    ['GET', ''],
    ['GET', '/enroll'],
    ['POST', '/harnesses'],
    ['POST', '/harnesses/hrn_1'],
    ['GET', '/harnesses/hrn_1/activate'],
    ['GET', '/harnesses/hrn_1/candidates'],
    ['POST', '/harnesses/hrn_1/adopt'],
    ['POST', '/harnesses/hrn_1/activate/again'],
    ['GET', '/harnesses/hrn_1/lineage/../../../../admin'],
    ['DELETE', '/harnesses/hrn_1'],
  ] as const) {
    const response = await forward(method, path)
    expect([method, path, response.status]).toEqual([method, path, 404])
    expect(seen).toEqual([])
  }
})
