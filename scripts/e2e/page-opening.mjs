// How long a page of many blocks takes to open, in real Chromium: from the navigation to the frame after the
// last block is drawn. The page is the `big` scene of scripts/e2e/page-typing (2,000 paragraphs by default).
//
//   bun scripts/e2e/page-opening.mjs [--built] [--blocks 2000] [--runs 7]
//
// Run it in two checkouts to compare them: it prints the median and the range.
import tailwindcss from '@tailwindcss/vite'
import viteReact from '@vitejs/plugin-react'
import { chromium } from 'playwright-core'
import svgr from 'vite-plugin-svgr'
import { servePage } from './harness.mjs'

const argument = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`)
  return at < 0 ? fallback : Number(process.argv[at + 1])
}
const BLOCKS = argument('blocks', 2000)
const RUNS = argument('runs', 7)

const stub = {
  name: 'e2e-start-server-stub',
  enforce: 'pre',
  resolveId(id) {
    if (['@tanstack/react-start', '@tanstack/react-start/server', '@tanstack/start-server-core', '#tanstack-start-entry', '#tanstack-router-entry'].includes(id)) return '\0e2e:start-stub'
  },
  load(id) {
    if (id !== '\0e2e:start-stub') return undefined
    return `const chain = { inputValidator() { return chain }, validator() { return chain }, middleware() { return chain }, handler(fn) { return fn } };
      export const createServerFn = () => chain;
      export const createMiddleware = () => ({ client() { return this }, server() { return this } });
      export const createIsomorphicFn = () => { let c; const f = (...a) => c?.(...a); f.client = (i) => { c = i; return f }; f.server = () => f; return f };
      export const getCookie = () => undefined; export const setCookie = () => {}; export const getRequestHeader = () => undefined; export const getRequest = () => undefined;
      export default {};`
  },
}

const served = await servePage('page-typing', [stub, tailwindcss(), viteReact(), svgr()])
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || undefined })
const times = []
try {
  // One load first, so the build's or the dev server's own warm-up is not in the numbers.
  for (let run = -1; run < RUNS; run += 1) {
    const page = await browser.newPage()
    page.setDefaultTimeout(120_000)
    const started = Date.now()
    await page.goto(`${served.url}?scene=big&blocks=${BLOCKS}`)
    await page.waitForFunction((n) => document.querySelectorAll('.ce-block').length >= n, BLOCKS)
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
    const elapsed = Date.now() - started
    if (run >= 0) times.push(elapsed)
    await page.close()
  }
} finally {
  await browser.close()
  await served.close()
}
times.sort((a, b) => a - b)
console.log(`${BLOCKS} blocks: opened in a median of ${times[Math.floor(times.length / 2)]} ms (range ${times[0]}-${times.at(-1)} ms, ${times.length} runs)`)
