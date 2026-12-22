// A canvas text card in a real browser, over an in-memory file client:
//
//   node scripts/e2e/file-cards.mjs [--built]
//
// 1. a card holding front matter and a table opens and writes nothing,
// 2. one paragraph typed into, and the panel closed straight after, is written once with every other byte as it
//    was (no blur, no wait),
// 3. a file that cannot be read says so instead of drawing nothing.
import tailwindcss from '@tailwindcss/vite'
import viteReact from '@vitejs/plugin-react'
import svgr from 'vite-plugin-svgr'
import { chromium } from 'playwright-core'
import { servePage } from './harness.mjs'

const startStub = {
  name: 'e2e-start-server-stub',
  enforce: 'pre',
  resolveId(id) {
    if (
      id === '@tanstack/react-start' ||
      id === '@tanstack/react-start/server' ||
      id === '@tanstack/start-server-core' ||
      id === '#tanstack-start-entry' ||
      id === '#tanstack-router-entry'
    ) {
      return '\0e2e:start-stub'
    }
  },
  load(id) {
    if (id === '\0e2e:start-stub') {
      return `
        const chain = {
          inputValidator() { return chain },
          validator() { return chain },
          middleware() { return chain },
          handler(fn) { return fn },
        };
        export const createServerFn = () => chain;
        export const createMiddleware = () => ({ client() { return this }, server() { return this } });
        export const createIsomorphicFn = () => {
          let clientImpl;
          const fn = (...args) => clientImpl?.(...args);
          fn.client = (impl) => { clientImpl = impl; return fn };
          fn.server = () => fn;
          return fn;
        };
        export const getCookie = () => undefined;
        export const setCookie = () => {};
        export const getRequestHeader = () => undefined;
        export const getRequest = () => undefined;
        export default {};
      `
    }
  },
}

const served = await servePage('file-cards', [
  startStub,
  tailwindcss(),
  viteReact(),
  svgr(),
])
const checks = []
const check = (name, pass, detail) => {
  checks.push(pass)
  console.log(
    `${pass ? 'ok  ' : 'FAIL'} ${name}${detail === undefined ? '' : `: ${JSON.stringify(detail)}`}`,
  )
}
let browser
try {
  browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM })
  const errors = []
  const open = async (search = '') => {
    const page = await (
      await browser.newContext({ viewport: { width: 1440, height: 900 } })
    ).newPage()
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(`${served.url}${search}`)
    return page
  }

  const page = await open()
  const card = page.locator('.react-flow__node[data-id="card"]')
  await card.waitFor({ state: 'attached', timeout: 30000 })
  await page
    .waitForFunction(
      () =>
        document.querySelectorAll('.react-flow__node [contenteditable="true"]')
          .length >= 3,
      undefined,
      { timeout: 30000 },
    )
    .catch(() => undefined)
  await page.waitForTimeout(500)
  const before = await page.evaluate(() => window.files.text('Board.canvas'))
  const editables = await card
    .locator('[contenteditable="true"]')
    .evaluateAll((els) => els.map((el) => el.textContent))
  check(
    'a card with front matter and a table opens as blocks',
    editables.length >= 3 && editables.includes('First paragraph.'),
    editables,
  )
  check(
    'opening it writes nothing',
    (await page.evaluate(() => window.files.writes.length)) === 0,
  )

  const first = card.locator('[contenteditable="true"]', {
    hasText: 'First paragraph.',
  })
  await first.click()
  await page.keyboard.press('End')
  await page.keyboard.type(' Edited', { delay: 15 })
  // The panel is closed straight after typing: no blur, no wait.
  await page.evaluate(() => window.closePanel())
  await page.waitForTimeout(800)
  const after = await page.evaluate(() => window.files.text('Board.canvas'))
  const expected = JSON.stringify(
    {
      ...JSON.parse(before),
      nodes: [
        {
          ...JSON.parse(before).nodes[0],
          text: JSON.parse(before).nodes[0].text.replace(
            'First paragraph.',
            'First paragraph. Edited',
          ),
        },
      ],
    },
    null,
    '\t',
  )
  check(
    'typed text is written when the panel is closed at once, and every other byte is as it was',
    after === expected,
    { after: after.slice(0, 300) },
  )

  // A file that cannot be read.
  const failing = await open('?fail=1')
  await failing.waitForTimeout(1500)
  const said = (await failing.locator('body').innerText()).trim()
  check(
    'a canvas that cannot be read says so',
    /could not be read/i.test(said),
    said.slice(0, 200),
  )
  check('the page raised no browser errors', errors.length === 0, errors)
} finally {
  await browser?.close()
  await served.close()
}
const passed = checks.filter(Boolean).length
console.log(`\n${passed} of ${checks.length} checks passed`)
process.exit(passed === checks.length ? 0 : 1)
