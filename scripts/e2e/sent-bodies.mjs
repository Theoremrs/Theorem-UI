// SOURCING: playwright-core's addInitScript and exposeBinding.
//
// Every write a page makes, with its body. Chromium hands Playwright no body
// for some requests (a chat message among them), so the page's own fetch is
// read instead. Install before the page is loaded.

/** @returns the writes, as they are made: { method, path, body }. */
export async function sentBodies(context) {
  const writes = []
  await context.exposeBinding('__wrote', (_source, write) => writes.push(write))
  await context.addInitScript(() => {
    const send = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const request = new Request(input, init)
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        const copy = request.clone()
        const path = new URL(request.url).pathname
        const body = await copy.text().catch(() => '')
        await window.__wrote({ method: request.method, path, body })
      }
      return send(request)
    }
  })
  return writes
}
