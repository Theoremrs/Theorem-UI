import { expect, test } from 'bun:test'
import { forwardGenerations } from './generations-proxy'

test('the Settings proxy never forwards worker callbacks, internal endpoints, or admin/assessor routes', async () => {
  for (const [method, url] of [
    ['POST', 'http://ui.test/api/generations/v1/harnesses/h/experiments/e/callback'],
    ['POST', 'http://ui.test/api/generations/v1/internal/callback'],
    ['POST', 'http://ui.test/api/generations/v1/enroll'],
    ['POST', 'http://ui.test/api/generations/v1/harnesses/h/candidates/sha256:abc/evaluate'],
  ] as const) {
    const response = await forwardGenerations({
      request: new Request(url, {
        method,
        headers: { authorization: 'Bearer not-a-worker' },
        body: '{}',
      }),
    })
    expect(response.status).toBe(404)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
  }
})
