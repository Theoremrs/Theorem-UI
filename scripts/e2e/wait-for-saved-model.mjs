import { setTimeout as delay } from 'node:timers/promises'
import { performance } from 'node:perf_hooks'

// Page requests share the signed-in browser context's cookie jar.
export async function waitForSavedModel(page, modelRef, { timeout = 30_000 } = {}) {
  const deadline = performance.now() + timeout
  const url = new URL('/api/chat/v1/preferences', page.url()).href

  while (performance.now() < deadline) {
    const response = await page.request.get(url, {
      timeout: Math.max(1, Math.ceil(deadline - performance.now())),
      maxRedirects: 0,
      headers: { 'Cache-Control': 'no-cache' },
    })
    try {
      if (!response.ok()) {
        throw new Error(`Chat preferences readback refused (HTTP ${response.status()})`)
      }
      if ((await response.json()).defaultModel === modelRef) return
    } finally {
      await response.dispose()
    }
    await delay(Math.min(100, Math.max(0, deadline - performance.now())))
  }

  throw new Error('Timed out waiting for the model preference to be saved')
}
