// SOURCING: scripts/e2e/index-record-links.mjs's isolated Vite server and playwright-core; a stand-in Theorem answers /api/ from this process
//
// Publishing a graph in a browser at 390 px, dark, with reduced motion, by
// keyboard: where focus goes, what is sent, and that nothing runs off the screen.
//
//   bun run e2e:program-publish
//
// No Theorem server is needed, and none is checked: this is the page's half.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import svgr from 'vite-plugin-svgr'

const root = resolve(import.meta.dirname, '../..')
const shots = resolve(
  process.env.E2E_SHOTS ?? resolve(tmpdir(), 'theorem-program-publish'),
)
mkdirSync(shots, { recursive: true })

let failed = 0
const check = (name, passed, detail = '') => {
  if (!passed) failed++
  console.log(`${passed ? 'ok  ' : 'FAIL'} ${name}${detail && ` (${detail})`}`)
}

const published = []
const sent = []
async function handle(route) {
  const request = route.request()
  const path = new URL(request.url()).pathname
  const json = (status, body) =>
    route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify(body),
    })
  if (path === '/api/chat/v1/bootstrap')
    return json(200, {
      schema: 'theorem.chat.bootstrap.v1',
      tenantId: 'tenant',
      principalId: 'person',
      csrfToken: 'csrf',
      projects: { items: [] },
    })
  if (!path.startsWith('/api/environment/v1/tools/')) return json(404, {})
  const body = request.postDataJSON()
  const answer = (result) =>
    json(200, { ok: true, result: { ok: true, result } })
  if (body.action === 'catalog')
    return answer({
      catalog: { entries: [] },
      published_blocks: published.map((id) => ({
        id: `block:${id}`,
        published_program_id: id,
      })),
    })
  if (body.action === 'publish') {
    sent.push(body.program)
    published.push('program:shown')
    return answer({ program_id: 'program:shown', block_id: 'block:shown' })
  }
  return json(404, {})
}

// The header's note menu imports the note editor, and with it most of the app.
// This page adds no notes, so the menu is left out.
const noNotes = {
  name: 'e2e:no-notes',
  enforce: 'pre',
  resolveId: (id) =>
    id === './program-annotations' ? '\0e2e:no-notes' : undefined,
  load: (id) =>
    id === '\0e2e:no-notes'
      ? 'export const AddNoteMenu = () => null\n'
      : undefined,
}

const cacheDir = mkdtempSync(
  resolve(tmpdir(), 'theorem-program-publish-cache-'),
)
const server = await createServer({
  root,
  configFile: false,
  logLevel: 'error',
  cacheDir,
  resolve: {
    tsconfigPaths: true,
    alias: {
      '@tanstack/start-storage-context': resolve(
        root,
        'scripts/e2e/start-storage.ts',
      ),
    },
  },
  plugins: [noNotes, react(), tailwind(), svgr()],
  optimizeDeps: { entries: ['scripts/e2e/program-publish/index.html'] },
  server: { host: '127.0.0.1', port: 0 },
})

const errors = []
let browser
let page
try {
  await server.listen()
  const { port } = server.httpServer.address()
  const origin = `http://127.0.0.1:${port}`
  browser = await chromium.launch(
    process.env.E2E_CHROMIUM
      ? { executablePath: process.env.E2E_CHROMIUM }
      : { channel: 'chromium' },
  )
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    colorScheme: 'dark',
    reducedMotion: 'reduce',
  })
  await context.route('**/*', (route) => {
    const target = new URL(route.request().url())
    if (target.origin !== origin) return route.abort('blockedbyclient')
    return target.pathname.startsWith('/api/')
      ? handle(route)
      : route.continue()
  })
  page = await context.newPage()
  page.setDefaultTimeout(30_000)
  page.on('pageerror', (error) => errors.push(error.stack ?? error.message))
  // Vite transforms the app on the first load, which is slow on a busy host.
  await page.goto(
    `${origin}/scripts/e2e/program-publish/index.html?theme=dark`,
    {
      waitUntil: 'networkidle',
      timeout: 240_000,
    },
  )

  const dialog = page.getByRole('dialog')
  const focused = () =>
    page.evaluate(() => ({
      inDialog: Boolean(document.activeElement?.closest('[role="dialog"]')),
      name:
        document.activeElement?.getAttribute('aria-label') ??
        document.activeElement?.textContent?.trim(),
    }))
  const shot = (name) =>
    page.screenshot({
      path: resolve(shots, `${name}.png`),
      animations: 'disabled',
    })
  const tabTo = async (name) => {
    for (let step = 0; step < 20; step++) {
      await page.keyboard.press('Tab')
      if ((await focused()).name === name) return true
    }
    return false
  }

  const toolbar = page
    .getByRole('group', { name: 'Graph', exact: true })
    .getByRole('button', { name: 'Publish', exact: true })
  const box = await toolbar.boundingBox()
  check(
    'the toolbar button is on the screen at 390 px',
    box !== null && box.x >= 0 && box.x + box.width <= 390,
    JSON.stringify(box),
  )
  await shot('01-toolbar')

  /* from a refused run */
  const fromRefusal = page.getByRole('button', {
    name: 'Publish this version',
    exact: true,
  })
  await fromRefusal.focus()
  await page.keyboard.press('Enter')
  await dialog.waitFor()
  check('a refused run opens the dialog with the keyboard', true)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  check(
    'Escape returns focus to the button on the refusal',
    await fromRefusal.evaluate((el) => el === document.activeElement),
    JSON.stringify(await focused()),
  )

  /* from the toolbar */
  await toolbar.focus()
  await page.keyboard.press('Enter')
  await dialog.waitFor()
  check('focus moves into the dialog', (await focused()).inDialog)
  await dialog.getByText('Show the code').click()
  const size = await dialog.evaluate((element) => ({
    sideways: element.scrollWidth - element.clientWidth,
    height: element.getBoundingClientRect().height,
  }))
  check(
    'nothing in the dialog scrolls sideways',
    size.sideways <= 0,
    `${size.sideways} px`,
  )
  check('the dialog fits the screen', size.height <= 844, `${size.height} px`)
  await shot('02-dialog')
  check('nothing is sent before Publish is pressed', sent.length === 0)
  check('Publish is reached with Tab', await tabTo('Publish'))
  await page.keyboard.press('Enter')
  await dialog
    .getByText('Published. Run the graph to use this version.')
    .waitFor()
  check(
    'one publish is sent, with the graph on screen',
    sent.length === 1 &&
      sent[0].name ===
        'Weekly digest of every open question across the workspace',
    `sent ${sent.length}`,
  )
  check(
    'focus stays in the dialog after publishing',
    (await focused()).inDialog,
    JSON.stringify(await focused()),
  )
  await page.keyboard.press('Enter')
  check(
    'a second press sends nothing',
    sent.length === 1,
    `sent ${sent.length}`,
  )
  await shot('03-published')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  const after = page
    .getByRole('group', { name: 'Graph', exact: true })
    .getByRole('button', { name: 'Published', exact: true })
  await after.waitFor()
  check(
    'Escape returns focus to the toolbar button, now marked Published',
    await after.evaluate((el) => el === document.activeElement),
    JSON.stringify(await focused()),
  )
  await shot('04-after')

  check('no page errors', errors.length === 0, errors.join('; '))
  await context.close()
} catch (error) {
  // A locator that never appears says nothing about why the page is wrong.
  if (errors.length) console.log(`page errors:\n${errors.join('\n')}`)
  await page
    ?.screenshot({ path: resolve(shots, 'failed.png') })
    .catch(() => undefined)
  throw error
} finally {
  await browser?.close()
  await server.close()
  rmSync(cacheDir, { recursive: true, force: true })
}
console.log(`screenshots in ${shots}`)
if (failed > 0) process.exitCode = 1
