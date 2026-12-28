// Browser oracle for bytes placed by stage.mjs. Playwright fulfills every
// allowed request in-process. No server or remote origin is contacted.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const [unit, cwd] = process.argv.slice(2)
assert.ok(['spatial', 'studio'].includes(unit))
const dir = cwd ?? JSON.parse(await readFile('.cad-release.json', 'utf8')).units[unit].target
const base = unit === 'studio' ? 'theorem_studio' : 'theorem_spatial_cadrs'
const origin = 'https://cad-qualification.invalid'
const js = `/${base}.js`
const wasm = `/${base}_bg.wasm${unit === 'studio' ? '.gz' : ''}`
const files = new Map([
  ['/', ['text/html', '<!doctype html><title>CAD qualification</title>']],
  [js, ['text/javascript', await readFile(join(dir, js.slice(1)))]],
  [wasm, [unit === 'studio' ? 'application/gzip' : 'application/wasm',
    await readFile(join(dir, wasm.slice(1)))]],
])
const browser = await chromium.launch({
  headless: true,
  ...(process.env.E2E_CHROMIUM
    ? { executablePath: process.env.E2E_CHROMIUM }
    : { channel: 'chrome' }),
  args: ['--disable-background-networking', '--disable-quic', '--proxy-server=http://127.0.0.1:9'],
})
try {
  const context = await browser.newContext({ serviceWorkers: 'block' })
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    const file = url.origin === origin && files.get(url.pathname)
    if (!file) return route.abort()
    return route.fulfill({ contentType: file[0], body: file[1] })
  })
  const page = await context.newPage()
  await page.goto(origin)
  const result = await page.evaluate(async ({ unit, js, wasm }) => {
    const binding = await import(js)
    const response = await fetch(wasm)
    if (!response.ok || response.headers.has('content-encoding'))
      throw new Error('WASM response is missing or transformed')
    if (unit === 'studio') {
      const raw = new Uint8Array(await response.arrayBuffer())
      if (raw[0] !== 0x1f || raw[1] !== 0x8b) throw new Error('Studio is not raw gzip')
      const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))
      await binding.default({ module_or_path: new Response(stream, {
        headers: { 'content-type': 'application/wasm' },
      }) })
      const features = JSON.parse(binding.addable())
      const blank = binding.blank_document('Part')
      const run = JSON.parse(binding.rebuild(blank.document, blank.blobs))
      if (!Array.isArray(features) || !features.length ||
          !Array.isArray(run.bodies) || run.bodies.length)
        throw new Error('Studio blank rebuild failed')
      return { features: features.length, bodies: run.bodies.length }
    }
    await binding.default({ module_or_path: response })
    const front = JSON.parse(binding.cadrs_standard_view_json('front'))
    const step = binding.cadrs_grid_step_for(1, 8)
    if (!front || typeof front !== 'object' || !Number.isFinite(step) || step <= 0)
      throw new Error('Spatial view or grid probe failed')
    return { gridStep: step }
  }, { unit, js, wasm })
  console.log(JSON.stringify({ unit, chromium: browser.version(), ...result }))
} finally {
  await browser.close()
}
