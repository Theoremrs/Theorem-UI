// SOURCING: scripts/e2e/index-record-links.mjs's isolated Vite server and playwright-core; a stand-in Theorem answers /api/ from this process, so its runs outlast a reload of the page
//
// Automatic runs in a browser: start, progress and stop; start and answer; a
// refusal and an older server; a reload and a lost response; a second tab; the
// keyboard at 390 px, dark, with reduced motion.
//
//   bun run e2e:automatic-runs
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
  process.env.E2E_SHOTS ?? resolve(tmpdir(), 'theorem-automatic-runs'),
)
mkdirSync(shots, { recursive: true })

/* ------------------------------------------------------------ stand-in engine */

function standIn() {
  const engine = {
    served: true,
    refusal: undefined,
    /** Accept the next start and never answer it. */
    loseNextStart: false,
    runs: [],
    starts: [],
    stops: 0,
    byKey: new Map(),
  }
  const json = (route, status, body) =>
    route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify(body),
    })
  const summary = ({ goal, model, limits, deadlineAtMs, answer, ...rest }) => {
    delete rest.possiblyPartial
    return rest
  }
  engine.handle = async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const method = request.method()
    if (path === '/api/chat/v1/bootstrap')
      return json(route, 200, {
        tenantId: 'tenant',
        principalId: 'person',
        csrfToken: 'csrf',
      })
    if (path === '/api/chat/v1/models') return json(route, 200, { models: [] })
    const match =
      /^\/api\/chat\/v1\/automatic-runs(?:\/([^/]+))?(\/stop)?$/.exec(path)
    if (!match || !engine.served) return json(route, 404, {})
    const [, id, stop] = match
    const found = engine.runs.find((run) => run.id === decodeURIComponent(id))
    if (!id && method === 'GET')
      return json(route, 200, { automaticRuns: engine.runs.map(summary) })
    if (!id && method === 'POST') {
      const key = request.headers()['idempotency-key']
      const body = request.postDataJSON()
      engine.starts.push({ key, body })
      if (request.headers()['x-csrf-token'] !== 'csrf' || !key)
        return json(route, 403, { code: 'csrf_token_required' })
      if (engine.refusal)
        return json(route, 403, {
          code: 'automatic_run_refused',
          detail: engine.refusal,
        })
      let run = engine.byKey.get(key)
      const replayed = Boolean(run)
      if (!run) {
        const now = Date.now()
        run = {
          id: `automatic-run:${engine.runs.length + 1}`,
          title: body.goal.slice(0, 60),
          goal: body.goal,
          state: 'accepted',
          threadId: `thread-${engine.runs.length + 1}`,
          stopRequested: false,
          reason: null,
          message: null,
          createdAtMs: now,
          finishedAtMs: null,
          model: body.model ?? null,
          limits: body.limits,
          deadlineAtMs: now + body.limits.maxSeconds * 1000,
          possiblyPartial: true,
          answer: null,
        }
        engine.runs.unshift(run)
        engine.byKey.set(key, run)
      }
      if (engine.loseNextStart) {
        engine.loseNextStart = false
        return route.abort('connectionreset')
      }
      return json(route, replayed ? 200 : 202, {
        replayed,
        automaticRun: run,
      })
    }
    if (!found) return json(route, 404, { code: 'automatic_run_not_found' })
    if (stop) {
      engine.stops++
      found.stopRequested = true
    }
    return json(route, 200, { automaticRun: found })
  }
  engine.finish = (run, patch) =>
    Object.assign(run, { finishedAtMs: Date.now() }, patch)
  return engine
}

/* ------------------------------------------------------------------ scenarios */

const failed = []
function check(name, passed, detail = '') {
  console.log(
    `${passed ? 'PASS' : 'FAIL'} ${name}${detail ? `  ${detail}` : ''}`,
  )
  if (!passed) failed.push(name)
}

const cacheDir = mkdtempSync(resolve(tmpdir(), 'theorem-automatic-runs-cache-'))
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
  plugins: [react(), tailwind(), svgr()],
  optimizeDeps: { entries: ['scripts/e2e/automatic-runs/index.html'] },
  server: { host: '127.0.0.1', port: 0 },
})

let browser
try {
  await server.listen()
  const { port } = server.httpServer.address()
  const origin = `http://127.0.0.1:${port}`
  const url = `${origin}/scripts/e2e/automatic-runs/index.html`
  browser = await chromium.launch(
    process.env.E2E_CHROMIUM
      ? { executablePath: process.env.E2E_CHROMIUM }
      : { channel: 'chromium' },
  )

  const errors = []
  async function open(engine, options = {}, theme = 'light') {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      colorScheme: theme,
      ...options,
    })
    await context.route('**/*', (route) => {
      const target = new URL(route.request().url())
      if (target.origin !== origin) return route.abort('blockedbyclient')
      return target.pathname.startsWith('/api/')
        ? engine.handle(route)
        : route.continue()
    })
    const tab = async () => {
      const page = await context.newPage()
      page.setDefaultTimeout(30_000)
      page.on('pageerror', (error) => errors.push(error.message))
      // Vite transforms the app on the first load, which is slow on a busy host.
      await page.goto(`${url}?theme=${theme}`, {
        waitUntil: 'networkidle',
        timeout: 240_000,
      })
      return page
    }
    return { context, page: await tab(), tab }
  }

  const trigger = (page) =>
    page.getByRole('button', { name: 'Automatic run', exact: true })
  const dialog = (page) => page.getByRole('dialog')
  const state = (page) => page.locator('[data-slot="automatic-run-state"]')
  const reads = (page, text) =>
    state(page).filter({ hasText: new RegExp(`^${text}$`) })
  const shot = (page, name) =>
    page.screenshot({
      path: resolve(shots, `${name}.png`),
      animations: 'disabled',
    })
  const focusInDialog = (page) =>
    page.evaluate(() =>
      Boolean(document.activeElement?.closest('[role="dialog"]')),
    )

  /* start → progress → stop, seen by a second tab */
  {
    const engine = standIn()
    const { context, page, tab } = await open(engine)
    await trigger(page).click()
    await dialog(page).getByLabel('Goal').fill('Count the files in the project')
    await shot(page, '01-form')
    await dialog(page).getByRole('button', { name: 'Start run' }).dblclick()
    await reads(page, 'Waiting to start').waitFor()
    check('a double click starts one run', engine.runs.length === 1)
    check(
      'the limits shown are the limits sent',
      JSON.stringify(engine.starts[0].body.limits) ===
        JSON.stringify({
          maxSteps: 20,
          maxOutputTokens: 50000,
          maxSeconds: 600,
        }),
    )
    engine.runs[0].state = 'running'
    await reads(page, 'Working').waitFor()
    check('progress follows the engine', true)
    const second = await tab()
    await trigger(second).click()
    await second.locator('[data-run-id="automatic-run:1"]').click()
    await reads(second, 'Working').waitFor()
    await shot(page, '02-working')
    await dialog(page).getByRole('button', { name: 'Stop run' }).click()
    await reads(page, 'Stopping').waitFor()
    await reads(second, 'Stopping').waitFor()
    check('the other tab shows the stop being asked', true)
    engine.finish(engine.runs[0], { state: 'stopped' })
    await reads(page, 'Stopped').waitFor()
    await reads(second, 'Stopped').waitFor()
    check(
      'both tabs show it stopped, after one request',
      engine.stops === 1 &&
        (await page.getByRole('button', { name: /Stop/ }).count()) === 0,
      `stops ${engine.stops}`,
    )
    check('focus stays in the dialog after a stop', await focusInDialog(page))
    await shot(page, '03-stopped')
    await context.close()
  }

  /* start → answer, then the conversation */
  {
    const engine = standIn()
    const { context, page } = await open(engine)
    await trigger(page).click()
    await dialog(page).getByLabel('Goal').fill('How many files are there?')
    await dialog(page).getByRole('button', { name: 'Start run' }).click()
    await reads(page, 'Waiting to start').waitFor()
    check(
      'accepted is not finished',
      (await dialog(page).getByText('Finished').count()) === 0,
    )
    engine.finish(engine.runs[0], {
      state: 'done',
      possiblyPartial: false,
      answer: 'There are **four** files.\n\n- a\n- b\n- c\n- d',
    })
    await reads(page, 'Finished').waitFor()
    await dialog(page).getByRole('heading', { name: 'Answer' }).waitFor()
    check(
      'a finished answer is not marked partial',
      (await dialog(page).getByText('may be partial').count()) === 0,
    )
    await shot(page, '04-answer')
    await dialog(page)
      .getByRole('button', { name: 'Open conversation' })
      .click()
    await page.getByRole('heading', { name: 'Conversation thread-1' }).waitFor()
    check('Open conversation goes to the run’s thread', true)
    await context.close()
  }

  /* an answer cut short, a failure */
  {
    const engine = standIn()
    const { context, page } = await open(engine)
    await trigger(page).click()
    await dialog(page).getByLabel('Goal').fill('Summarise everything')
    await dialog(page).getByRole('button', { name: 'Start run' }).click()
    await reads(page, 'Waiting to start').waitFor()
    engine.finish(engine.runs[0], {
      state: 'out_of_budget',
      reason: 'step_limit',
      message: 'The run used up its budget, so its answer may be incomplete.',
      answer: 'So far: two parts of five.',
    })
    await reads(page, 'Reached its limit').waitFor()
    await dialog(page)
      .getByRole('heading', { name: 'Answer (may be partial)' })
      .waitFor()
    await shot(page, '05-partial')
    Object.assign(engine.runs[0], {
      state: 'failed',
      message: 'Theorem restarted during the run. It was not run again.',
      answer: null,
    })
    await page.reload({ waitUntil: 'networkidle' })
    await reads(page, 'Failed').waitFor()
    await dialog(page)
      .getByText('Theorem restarted during the run. It was not run again.')
      .waitFor()
    check('a reload keeps the run open, with why it failed', true)
    await shot(page, '06-failed')
    await context.close()
  }

  /* refusal, then an older server */
  {
    const engine = standIn()
    engine.refusal =
      'Your Theorem credential cannot start an Automatic run without graph:write.'
    const { context, page } = await open(engine)
    await trigger(page).click()
    await dialog(page).getByLabel('Goal').fill('Count the files')
    await dialog(page).getByRole('button', { name: 'Start run' }).click()
    await dialog(page)
      .getByRole('alert')
      .filter({ hasText: engine.refusal })
      .waitFor()
    check(
      'a refusal is said plainly and keeps the goal',
      (await dialog(page).getByLabel('Goal').inputValue()) ===
        'Count the files' && engine.runs.length === 0,
    )
    await shot(page, '07-refused')
    engine.served = false
    await page.reload({ waitUntil: 'networkidle' })
    await dialog(page)
      .getByText('This Theorem server does not offer automatic runs.')
      .waitFor()
    check(
      'an older server gets no form',
      (await dialog(page)
        .getByRole('button', { name: 'Start run' })
        .count()) === 0,
    )
    await context.close()
  }

  /* a lost response, a reload, and the keyboard at 390 px, dark, reduced motion */
  {
    const engine = standIn()
    engine.loseNextStart = true
    const { context, page } = await open(
      engine,
      { viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' },
      'dark',
    )
    await trigger(page).focus()
    await page.keyboard.press('Enter')
    await dialog(page).waitFor()
    await page.waitForFunction(
      () => document.activeElement?.tagName === 'TEXTAREA',
    )
    await page.keyboard.type('A goal typed without a mouse')
    const tabTo = async (name) => {
      for (let step = 0; step < 20; step++) {
        await page.keyboard.press('Tab')
        const at = await page.evaluate(() =>
          document.activeElement?.textContent?.trim(),
        )
        if (at === name) return true
      }
      return false
    }
    check('Start run is reached with Tab', await tabTo('Start run'))
    await page.keyboard.press('Enter')
    await dialog(page)
      .getByText('did not confirm that the run started')
      .waitFor()
    await shot(page, '08-phone-lost')
    await page.reload({ waitUntil: 'networkidle' })
    await dialog(page).getByRole('button', { name: 'Start run' }).click()
    await reads(page, 'Waiting to start').waitFor()
    check(
      'a lost response and a reload still make one run',
      engine.runs.length === 1 &&
        new Set(engine.starts.map((start) => start.key)).size === 1,
      `runs ${engine.runs.length}`,
    )
    check('focus moves into the run', await focusInDialog(page))
    const overflow = await dialog(page).evaluate(
      (element) => element.scrollWidth - element.clientWidth,
    )
    check('nothing scrolls sideways at 390 px', overflow <= 0, `${overflow} px`)
    await shot(page, '09-phone-run')
    await dialog(page).getByRole('button', { name: 'All runs' }).focus()
    await page.keyboard.press('Enter')
    await page.waitForFunction(
      () => document.activeElement?.getAttribute('data-run-id') !== null,
    )
    check('going back returns focus to the run’s row', true)
    await shot(page, '10-phone-list')
    await page.keyboard.press('Escape')
    await dialog(page).waitFor({ state: 'detached' })
    // Opened from the control on this page load, so there is somewhere to return.
    await trigger(page).focus()
    await page.keyboard.press('Enter')
    await dialog(page).waitFor()
    await page.keyboard.press('Escape')
    await dialog(page).waitFor({ state: 'detached' })
    await page.waitForFunction(
      () => document.activeElement?.textContent === 'Automatic run',
    )
    check(
      'Escape closes and gives focus back',
      await trigger(page).evaluate(
        (element) => element === document.activeElement,
      ),
    )
    await context.close()
  }

  check('no page errors', errors.length === 0, errors.join('; '))
} finally {
  await browser?.close()
  await server.close()
  rmSync(cacheDir, { recursive: true, force: true })
}

console.log(`Screenshots: ${shots}`)
if (failed.length) {
  console.error(`${failed.length} failed`)
  process.exit(1)
}
