import assert from 'node:assert/strict'
import { Miniflare } from 'miniflare'
import { buildWorker, bodyDigest, digest } from './build.mjs'

const appOrigin = 'https://theorem.rs'
const contents = new TextDecoder().decode(await buildWorker())
let egressAttempts = 0
const config = (bindings, selectedPort) => ({
  host: '127.0.0.1',
  port: selectedPort,
  cf: false,
  workers: [{
    config: {
      name: 'output-frame',
      compatibilityDate: '2025-01-01',
      manifest: { mainModule: 'worker.mjs', modules: { 'worker.mjs': { type: 'esm', contents } } },
      env: Object.fromEntries(Object.entries(bindings).map(([key, value]) => [key, { type: 'text', value }])),
    },
    dev: {
      unsafeRegisterWorker: false,
      outboundService: {
        type: 'fetcher',
        handler() {
          egressAttempts += 1
          throw new Error('Unexpected Worker egress')
        },
      },
    },
  }],
  telemetry: { enabled: false },
})
const framePath = '/__output-frame/v2/'
const server = new Miniflare(config({ APP_ORIGIN: appOrigin }, 0))
try {
  const address = (await server.ready).origin
  for (const path of [framePath, framePath.slice(0, -1)]) {
    const url = address + path
    const response = await fetch(url, {
      headers: { Origin: 'https://foreign.example.test' },
    })
    assert.equal(response.status, 200)
    assert.equal(digest(Buffer.from(await response.arrayBuffer())), bodyDigest)
    assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8')
    assert.equal(response.headers.get('permissions-policy'), 'camera=(), microphone=(), geolocation=(), payment=(), usb=()')
    assert.equal(response.headers.get('content-security-policy'), [
      'sandbox allow-scripts', "default-src 'none'",
      "script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:", "style-src 'unsafe-inline'",
      "connect-src 'none'", 'img-src data: blob:', 'media-src data: blob:', 'font-src data:',
      'worker-src blob:', "object-src 'none'", "frame-src 'none'", "base-uri 'none'",
      "form-action 'none'", 'frame-ancestors ' + appOrigin,
    ].join('; '))
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.equal(response.headers.get('cross-origin-resource-policy'), 'cross-origin')
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer')
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
    for (const header of ['set-cookie', 'access-control-allow-origin', 'access-control-allow-credentials', 'location']) {
      assert.equal(response.headers.get(header), null)
    }
    const head = await fetch(url, { method: 'HEAD' })
    assert.equal(head.status, 200)
    assert.equal(await head.text(), '')
    assert.equal(head.headers.get('content-security-policy'), response.headers.get('content-security-policy'))
    const post = await fetch(url, { method: 'POST' })
    assert.equal(post.status, 405)
    assert.equal(await post.text(), '')
    assert.equal(post.headers.get('allow'), 'GET, HEAD')
  }
  for (const path of ['/', '/api/chat/v1/bootstrap', '/__runtime/app-bridge', '/__output-frame/v1/', framePath + 'extra']) {
    const response = await fetch(address + path)
    assert.equal(response.status, 404)
    assert.equal(await response.text(), '')
  }
  const negative = new Miniflare(config({}, 0))
  try {
    for (const origin of [undefined, '', '*', 'null', 'http://example.test', 'https://user:pw@example.test', 'https://example.test/', 'https://example.test/path', 'https://example.test?x=y', 'https://example.test#x', 'https://example.test;','https://*.example.test', 'https://example.test https://other.test']) {
      await negative.setOptions(config(origin === undefined ? {} : { APP_ORIGIN: origin }, 0))
      const response = await negative.dispatchFetch((await negative.ready).origin + framePath)
      assert.equal(response.status, 503)
      assert.equal(await response.text(), '')
      assert.equal(response.headers.get('content-security-policy'), null)
    }
    await negative.setOptions(config({ APP_ORIGIN: address }, 0))
    assert.equal((await negative.dispatchFetch(address + framePath)).status, 503)
    await negative.setOptions(config({ APP_ORIGIN: appOrigin }, 0))
    const secure = await negative.dispatchFetch('https://frame.example.test' + framePath)
    assert.equal(secure.status, 200)
    assert.match(secure.headers.get('content-security-policy'), /frame-ancestors https:\/\/theorem\.rs$/)

    const localOrigin = 'http://localhost:51611'
    await negative.setOptions(config({ APP_ORIGIN: localOrigin }, 0))
    const local = await negative.dispatchFetch((await negative.ready).origin + framePath)
    assert.equal(local.status, 200)
    assert.ok(local.headers.get('content-security-policy').endsWith('frame-ancestors ' + localOrigin))
  } finally {
    await negative.dispose()
  }
  assert.equal(egressAttempts, 0)
  console.log('PASS workerd bootstrap bytes, security headers, routes, origin validation and zero Worker egress')
} finally {
  await server.dispose()
}
