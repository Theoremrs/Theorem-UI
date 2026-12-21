import { setTimeout as delay } from 'node:timers/promises'
import { performance } from 'node:perf_hooks'

// Page requests share the signed-in browser context's cookie jar.
export async function waitForSavedModel(page, modelRef, { timeout = 30_000 } = {}) {
  const deadline = performance.now() + timeout
  const url = new URL('/api/chat/v1/preferences', page.url()).href

  for (let remaining = deadline - performance.now(); remaining > 0;) {
    const response = await page.request.get(url, {
      timeout: Math.ceil(remaining),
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
    remaining = deadline - performance.now()
    // The final timer can wake early. Do not turn that wake into another read.
    if (remaining <= 100) {
      while (remaining > 0) {
        await delay(Math.ceil(remaining))
        remaining = deadline - performance.now()
      }
      break
    }
    await delay(100)
    remaining = deadline - performance.now()
  }

  throw new Error('Timed out waiting for the model preference to be saved')
}
