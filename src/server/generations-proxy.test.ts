import { expect, test } from 'bun:test'
import { forwardGenerations } from './generations-proxy'

test('the Settings proxy never forwards worker callbacks, even with browser-supplied headers', async () => {
  const response = await forwardGenerations({
    request: new Request(
      'http://ui.test/api/generations/v1/harnesses/h/experiments/e/callback',
      {
        method: 'POST',
        headers: { authorization: 'Bearer not-a-worker' },
        body: '{}',
      },
    ),
  })
  expect(response.status).toBe(404)
  expect(response.headers.get('cache-control')).toBe('private, no-store')
})
