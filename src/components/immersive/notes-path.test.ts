// Regression: the immersive publication path sits beside the script-free notes
// path and changes nothing about it. The notes body still runs no scripts, its
// site route still renders only in the browser, and host routing never claims
// a notes address. (src/components/notes/publish/publish.test.tsx proves the
// notes frame runs nothing; this pins the pieces the immersive path could have
// disturbed.)
import { expect, test } from 'bun:test'
import { FRAME_SANDBOX } from '@/components/notes/publish/public-body'
import { hostRewrite } from '@/lib/immersive/host-route'
import { BLOCK_SANDBOX } from '@/lib/blocks/executor'
import { Route as SiteRoute } from '@/routes/site.$slug.$'
import { Route as PublicationRoute } from '@/routes/p.$slug'

test('the notes body frame still runs no scripts', () => {
  const tokens = FRAME_SANDBOX.split(/\s+/)
  expect(tokens).not.toContain('allow-scripts')
  expect(tokens).toContain('allow-same-origin')
})

test('the publication frame runs scripts only at an opaque origin', () => {
  const tokens = BLOCK_SANDBOX.split(/\s+/)
  expect(tokens).toContain('allow-scripts')
  expect(tokens).not.toContain('allow-same-origin')
})

test('the notes site route still renders only in the browser; the publication route renders on the server', () => {
  expect(SiteRoute.options.ssr).toBe(false)
  expect(PublicationRoute.options.ssr).toBe(true)
})

test('host routing never rewrites a notes address', () => {
  const rewrite = hostRewrite(() => 'join')
  for (const href of [
    'https://join.example.test/site/notes/Home',
    'https://join.example.test/site/notes/',
  ]) {
    expect(rewrite.input?.({ url: new URL(href) })).toBeUndefined()
    expect(rewrite.output?.({ url: new URL(href) })).toBeUndefined()
  }
})
