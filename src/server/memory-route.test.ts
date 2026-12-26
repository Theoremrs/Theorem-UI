// The browser calls /api/memory/v1 on the UI's own origin, so a route has to carry
// those calls to Theorem. The components' tests stub fetch and cannot see that.
import { expect, test } from 'bun:test'
import { proxyHandlers } from './theorem-proxy'
import { Route } from '@/routes/api/memory/v1/$'

test('the memory routes go to Theorem through the signed-in proxy, for every method they use', () => {
  const handlers = (Route.options as { server?: { handlers?: unknown } }).server?.handlers
  expect(handlers).toBe(proxyHandlers)
  expect(Object.keys(proxyHandlers)).toEqual(expect.arrayContaining(['GET', 'POST', 'DELETE']))
})

test('the Cloudflare build sends them to the proxy without booting the pages', async () => {
  const config = await Bun.file('vite.config.ts').text()
  expect(config).toContain("'/api/memory/v1/**': { handler: './src/server/api-proxy.ts' }")
})
