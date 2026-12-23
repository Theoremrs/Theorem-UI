// SOURCING: bun:test over the Worker's handler for the harness generation
// routes, called with a bare request as H3 hands it one.
import { afterEach, beforeEach, expect, test } from 'bun:test'
import handler from './generations-nitro'

let configured: string | undefined

beforeEach(() => {
  configured = process.env.THEOREM_API_URL
  delete process.env.THEOREM_API_URL
})

afterEach(() => {
  if (configured !== undefined) process.env.THEOREM_API_URL = configured
})

const call = async (path: string, method = 'GET') => {
  const event = {
    req: new Request(`https://theorem.test${path}`, { method }),
  }
  return await handler(event as never)
}

test('the Worker handler forwards only the harness generation routes', async () => {
  for (const [path, method] of [
    ['/api/generations/v1/anything', 'GET'],
    ['/api/generations/v1/enroll', 'GET'],
    ['/api/generations/v1/harnesses', 'POST'],
  ] as const) {
    const refused = await call(path, method)
    expect(refused.status).toBe(404)
    expect(refused.headers.get('Cache-Control')).toBe('private, no-store')
  }
  // An allowed read reaches the forwarder, which has no backend here.
  const forwarded = await call('/api/generations/v1/harnesses')
  expect(forwarded.status).toBe(503)
  expect(((await forwarded.json()) as { code: string }).code).toBe(
    'theorem_unconfigured',
  )
})
