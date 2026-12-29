// A canvas text card in a real browser, over an in-memory file client:
//
//   node scripts/e2e/file-cards.mjs [--built]
//
// 1. a card holding front matter and a table opens and writes nothing,
// 2. one paragraph typed into, and the panel closed straight after, is written once with every other byte as it
//    was (no blur, no wait),
// 3. a file that cannot be read says so instead of drawing nothing,
// 4. a `.md` file in a folder, four ways: no project open, edamame not installed, a fake edamame on a PATH of this
//    script's making (the real launch script runs under /bin/sh as the desktop host would run it), and edamame
//    quitting. Each is drawn light and dark at 1440 and 390 wide, and saved to E2E_SHOTS (default: the temp
//    folder) to be looked at.
import tailwindcss from '@tailwindcss/vite'
import viteReact from '@vitejs/plugin-react'
import { spawn } from 'node:child_process'
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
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

// The terminal emulator is WebAssembly over the desktop host; this page draws what a program prints as text.
const terminalStandIn = {
  name: 'e2e-terminal-stand-in',
  enforce: 'pre',
  transform(code, id) {
    if (!id.endsWith('handlers/markdown/markdown-handler.tsx')) return
    return code.replace(
      "'@/components/workbench/panel-surface'",
      JSON.stringify(
        resolve(import.meta.dirname, 'file-cards/shims/panel-surface.tsx'),
      ),
    )
  },
}
const served = await servePage('file-cards', [
  startStub,
  terminalStandIn,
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

  // A `.md` file in a folder: edited in a terminal with edamame. The page's host starts the real launch script
  // as the desktop host would (/bin/sh, the arguments as given), with a PATH of this script's making.
  const shots = process.env.E2E_SHOTS ?? join(tmpdir(), 'file-cards-shots')
  mkdirSync(shots, { recursive: true })
  const PLAN = '# Plan\n\nFirst paragraph.\n\n## Details\n\n- one\n- two\n'
  const scenario = async (name, { runtime, edamame }) => {
    const dir = mkdtempSync(join(tmpdir(), 'file-cards-dir-'))
    const bin = join(dir, 'bin')
    mkdirSync(bin)
    writeFileSync(join(dir, 'Plan.md'), PLAN)
    if (edamame !== undefined) {
      writeFileSync(join(bin, 'edamame'), `#!/bin/sh\n${edamame}\n`)
      chmodSync(join(bin, 'edamame'), 0o755)
    }
    const started = []
    const children = []
    const results = []
    for (const theme of ['light', 'dark'])
      for (const width of [1440, 390]) {
        const context = await browser.newContext({
          viewport: { width, height: width === 1440 ? 900 : 844 },
        })
        const page = await context.newPage()
        page.on('pageerror', (error) => errors.push(error.message))
        let count = 0
        await page.exposeFunction('hostOpen', (body) => {
          started.push(body.argv)
          const session = `pty-${name}-${theme}-${width}-${(count += 1)}`
          let screen = ''
          const child = spawn(body.argv[0], body.argv.slice(1), {
            env: { PATH: `${bin}:/usr/bin:/bin`, HOME: dir, SHELL: '/bin/sh' },
            stdio: ['ignore', 'pipe', 'pipe'],
          })
          children.push(child)
          const draw = (chunk) => {
            screen += chunk
            void page
              .evaluate(
                ([id, text]) => window.__screen(id, text),
                [session, screen],
              )
              .catch(() => undefined)
          }
          child.stdout.on('data', (chunk) => draw(String(chunk)))
          child.stderr.on('data', (chunk) => draw(String(chunk)))
          child.on('exit', (code) => {
            void page
              .evaluate((event) => window.__emit(event), {
                kind: 'terminal.exited',
                data: { session, exit_code: code, reason: 'exited' },
              })
              .catch(() => undefined)
          })
          return { session, backend: 'native' }
        })
        const search = `?open=markdown&theme=${theme}&dir=${encodeURIComponent(dir)}&plan=${encodeURIComponent(PLAN)}${runtime ? '&runtime=yes' : ''}`
        await page.goto(`${served.url}${search}`)
        await page.waitForTimeout(2500)
        const text = (await page.locator('body').innerText()).trim()
        await page.screenshot({
          path: join(shots, `${name}-${theme}-${width}.png`),
        })
        results.push(text)
        await context.close()
      }
    for (const child of children) child.kill()
    rmSync(dir, { recursive: true, force: true })
    return { text: results[0], texts: results, started }
  }
  const noProject = await scenario('no-project', { runtime: false })
  check(
    'a .md file with no project open says there is no terminal to edit it in',
    /No project is open/.test(noProject.text) && noProject.started.length === 0,
    noProject.text.slice(0, 200),
  )
  const missing = await scenario('not-installed', { runtime: true })
  check(
    'with edamame not installed, the file says so and what to install, and the launch was one /bin/sh script',
    missing.texts.every(
      (text) =>
        /edamame is not installed/.test(text) && /brew install/.test(text),
    ) &&
      missing.started[0]?.[0] === '/bin/sh' &&
      missing.started[0]?.[1] === '-c',
    { text: missing.text.slice(0, 220), argv: missing.started[0]?.slice(0, 2) },
  )
  const running = await scenario('running', {
    runtime: true,
    edamame: 'echo "fake edamame editing $1"; exec sleep 600',
  })
  check(
    'with edamame on the PATH, it is started on the file, in the panel',
    running.texts.every(
      (text) =>
        /edamame \/.*Plan\.md/.test(text) &&
        /fake edamame editing \/.*Plan\.md/.test(text),
    ),
    running.text.slice(0, 300),
  )
  const quit = await scenario('quit', {
    runtime: true,
    edamame: 'echo bye; exit 0',
  })
  check(
    'a quit by the person says edamame closed the file, and offers to reopen',
    quit.texts.every(
      (text) =>
        /edamame closed Plan\.md/.test(text) && /Reopen in edamame/.test(text),
    ),
    quit.text.slice(0, 300),
  )
  console.log(`screenshots: ${shots}`)
  check('the page raised no browser errors', errors.length === 0, errors)
} finally {
  await browser?.close()
  await served.close()
}
const passed = checks.filter(Boolean).length
console.log(`\n${passed} of ${checks.length} checks passed`)
process.exit(passed === checks.length ? 0 : 1)
