// SOURCING: playwright-core, which the story oracle already drives; the images are drawn
// in the page, so there is no fixture file and nothing personal.
//
// What the media graph scripts share: a browser that records any request leaving the
// UI's host, the tally, and the steps a person takes on the canvas. Each script makes
// graphs on the server behind the UI, so point them at a throwaway one:
//
//   UI_ORIGIN=http://127.0.0.1:3310 E2E_CHROMIUM=<chrome> node scripts/e2e/media-graph.mjs
//
// PASS and FAIL are checks of this app. GAP is something the server does not do yet,
// told apart by the server's own answer; once it does, the same line is checked and
// reads PASS or FAIL.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { DATA_DIR } from './config.mjs'

export const ORIGIN = process.env.UI_ORIGIN ?? 'http://127.0.0.1:3310'
const HOST = new URL(ORIGIN).hostname
export const SHOTS = process.env.SHOTS ?? join(DATA_DIR, 'shots', 'media-graph')
mkdirSync(SHOTS, { recursive: true })
export const DESKTOP = { viewport: { width: 1440, height: 900 } }
export const PHONE = {
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 2,
}
/** Set apart from every earlier run's graphs, prints and slots. */
export const STAMP = Date.now().toString(36)

const failed = []
const gaps = []
export function check(name, passed, detail = '') {
  console.log(
    `${passed ? 'PASS' : 'FAIL'} ${name}${detail ? `  ${detail}` : ''}`,
  )
  if (!passed) failed.push(name)
}
/** A check the server has to make possible: `seen` is what a person meets until then. */
export async function served(name, isServed, seen, then) {
  if (!isServed) {
    console.log(`GAP  ${name}  ${seen}`)
    gaps.push(name)
    return
  }
  const [passed, detail] = then ? await then() : [true]
  check(name, passed, detail)
}

const elsewhere = new Set()
const pageErrors = []
const consoleErrors = new Set()
let browser
const started = Date.now()

/** What Theorem and the page said about each run, printed when a run shows nothing. */
const runTrace = []
function traceRuns(page) {
  const note = (line) =>
    runTrace.push(`${((Date.now() - started) / 1000).toFixed(1)}s ${line}`)
  page.on('requestfailed', (request) => {
    if (request.url().includes('program-'))
      note(`failed ${request.url()} ${request.failure()?.errorText}`)
  })
  page.on('requestfinished', async (request) => {
    const url = request.url()
    const asked = url.endsWith('/call') ? request.postDataJSON() : undefined
    const action = asked?.action
    const wanted =
      url.includes('/program-events/stream') || url.endsWith('/program-runs')
    if (!wanted && !/^(run_receipt|run_result|cancel_run)$/.test(action)) return
    const response = await request.response()
    const body = await response?.text().catch(() => '(body gone)')
    note(
      action
        ? `${action} ${asked.run_id} -> ${response?.status()} ${body?.slice(0, 600)}`
        : url.endsWith('/program-runs')
          ? `start -> ${response?.status()} ${body?.slice(0, 300)}`
          : `stream ${url.split('/runs/')[1]} -> ${response?.status()} ${body?.length} chars, ends ${JSON.stringify(body?.slice(-400))}`,
    )
  })
}

export async function open(options = DESKTOP) {
  browser ??= await chromium.launch({
    ...(process.env.E2E_CHROMIUM
      ? { executablePath: process.env.E2E_CHROMIUM }
      : { channel: 'chromium' }),
    // Nothing but the UI's own host resolves; an attempt is still recorded below.
    args: [`--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE ${HOST}`],
  })
  const context = await browser.newContext(options)
  context.on('request', (request) => {
    const url = new URL(request.url())
    if (url.protocol.startsWith('http') && url.hostname !== HOST)
      elsewhere.add(url.host)
  })
  const page = await context.newPage()
  page.setDefaultTimeout(60_000)
  traceRuns(page)
  // Vite's dev server covers every open page when a reload cuts off a request (as
  // scripts/e2e/lib.mjs handles it). A page that is really broken still fails its checks.
  await page.addLocatorHandler(
    page.locator('vite-error-overlay'),
    async (overlay) => {
      const message = await overlay.locator('.message-body').innerText()
      consoleErrors.add(`Vite overlay: ${message.slice(0, 140)}`)
      await overlay.evaluate((element) => element.remove())
    },
  )
  page.on('pageerror', (error) => pageErrors.push(String(error).slice(0, 300)))
  page.on('console', (message) => {
    if (message.type() === 'error')
      consoleErrors.add(
        `${message.text().slice(0, 140)} ${new URL(message.location().url || ORIGIN).pathname.slice(0, 90)}`,
      )
  })
  return page
}

export async function finish() {
  check(
    `no request leaves ${HOST}`,
    elsewhere.size === 0,
    [...elsewhere].join(' '),
  )
  check(
    'no uncaught page error',
    pageErrors.length === 0,
    pageErrors.join(' | '),
  )
  await browser.close()
  console.log('\nconsole errors seen:')
  for (const line of consoleErrors) console.log(`  ${line}`)
  console.log(
    `\n${failed.length} failed, ${gaps.length} server gaps, ${Math.round((Date.now() - started) / 1000)} s; screenshots in ${SHOTS}`,
  )
  process.exit(failed.length ? 1 : 0)
}

export const shot = (page, name) =>
  page.screenshot({ path: join(SHOTS, `${name}.png`) })
export const node = (page, id) =>
  page.locator(`.react-flow__node[data-id="${id}"]`)
export const panel = (page) => page.locator('[role=tabpanel]').last()
export const panelText = async (page) =>
  (await panel(page).innerText()).replace(/\s+/g, ' ')
export const runButton = (page) =>
  page.getByRole('button', { name: 'Run program' })
export const sizeOf = (image) =>
  image.evaluate((img) => [img.naturalWidth, img.naturalHeight])
export const fit = async (page) => {
  await page.getByRole('button', { name: 'Fit View' }).click()
  await page.waitForTimeout(500)
}

/** The answer to the next request this matches, asked for before the step that sends it. */
export async function answerTo(page, matches, step) {
  const answered = page.waitForResponse(matches)
  await step()
  const response = await answered
  return {
    sent: response.request().postDataJSON(),
    status: response.status(),
    body: await response.json().catch(() => ({})),
  }
}
export const asks = (action) => (response) =>
  response.request().method() === 'POST' &&
  response.url().includes('/tools/programmable_graph') &&
  response.request().postDataJSON()?.action === action

/**
 * A read of Theorem through the page's own session, following a result too large to
 * send in one answer: what the server holds, whatever the screen makes of it.
 */
export const readTool = (page, name, args) =>
  page.evaluate(
    async ([name, args]) => {
      const boot = await (await fetch('/api/chat/v1/bootstrap')).json()
      const call = async (tool, body) => {
        const answer = await fetch(`/api/environment/v1/tools/${tool}/call`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-csrf-token': boot.csrfToken,
            'idempotency-key': crypto.randomUUID(),
          },
          body: JSON.stringify(body),
        })
        const said = await answer.json()
        if (said.result === undefined)
          throw new Error(
            `${tool} answered ${answer.status} without a result: ${JSON.stringify(said).slice(0, 400)}`,
          )
        return said.result
      }
      let result = await call(name, args)
      if (result?.spilled) {
        let text = ''
        for (let offset = 0; offset !== null && offset !== undefined;) {
          const part = await call('tool_result_fetch', {
            fetch_handle: result.fetch_handle,
            offset,
          })
          text += part.content ?? part.text ?? part.body ?? ''
          offset = part.next_offset
        }
        result = JSON.parse(text)
      }
      return result?.result ?? result
    },
    [name, args],
  )

/**
 * Starts a graph from the media graph editor's chooser (/spaces?mediaGraph=new): "New graph"
 * is its Blank graph, anything else a starter by name. Waits for the new graph's editor.
 */
export async function startFrom(page, button) {
  const label = button === 'New graph' ? 'Blank graph' : button
  await page.goto(`${ORIGIN}/spaces?mediaGraph=new`, { waitUntil: 'commit' })
  await page
    .getByRole('button', { name: new RegExp(`^${label}`) })
    .click({ timeout: 120_000 })
  await page.waitForURL(/mediaGraph=(?!new)/, { timeout: 120_000 })
  await page.getByTestId('rf__wrapper').waitFor({ timeout: 120_000 })
}

export async function rename(page, name) {
  await page.getByRole('textbox', { name: 'Graph name' }).fill(name)
}

/** Drags a wire from an output out to empty canvas and takes the block offered. */
export async function wire(page, from, block) {
  const box = await node(page, from)
    .locator('.react-flow__handle[data-handleid^="out:"]')
    .boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + 220, box.y, { steps: 10 })
  await page.mouse.up()
  const before = await page.locator('.react-flow__node').count()
  await page.getByRole('option', { name: new RegExp(`^${block}`) }).click()
  await page.locator('.react-flow__node').nth(before).waitFor()
  await fit(page)
}

// Fit View may put a wide graph into its overview, where the canvas
// deliberately hides inline controls. Zoom back in before editing a node.
export async function showControls(page, id) {
  const frame = node(page, id).locator('[data-zoom-tier]').first()
  await frame.waitFor({ timeout: 120_000 })
  await page.waitForTimeout(500)
  for (
    let i = 0;
    i < 9 && (await frame.getAttribute('data-zoom-tier')) === 'far';
    i++
  ) {
    await page.getByRole('button', { name: 'Zoom In', exact: true }).click()
    await page.waitForTimeout(400)
  }
}

/** Image, Transform and Compose Mixed, wired from the palette on a blank canvas. */
export async function buildPrintGraph(page, name) {
  await startFrom(page, 'New graph')
  await rename(page, name)
  await page.getByRole('button', { name: 'Add to canvas' }).click()
  await page.getByRole('option').first().waitFor()
  await page
    .getByPlaceholder('Add objects, documents, programs, or artifacts…')
    .fill('Image')
  await page
    .getByRole('option', { name: /^Image/ })
    .first()
    .click()
  await node(page, 'image').waitFor()
  await wire(page, 'image', 'Transform Image')
  await wire(page, 'transform-image', 'Compose Mixed Artifact')
  await showControls(page, 'image')
}

/** A synthetic picture: red block top left, a grid, a level word. */
export const picture = (page, type) =>
  page
    .evaluate((type) => {
      const scene = (w, h) => {
        const c = Object.assign(document.createElement('canvas'), {
          width: w,
          height: h,
        })
        const g = c.getContext('2d')
        g.fillStyle = '#32609e'
        g.fillRect(0, 0, w, h)
        g.fillStyle = '#fff'
        for (let x = 0; x < w; x += 40) g.fillRect(x, 0, 2, h)
        for (let y = 0; y < h; y += 40) g.fillRect(0, y, w, 2)
        g.font = 'bold 72px sans-serif'
        g.textAlign = 'center'
        g.fillText('UP ▲', w / 2, h / 2)
        g.fillStyle = '#dc3c28'
        g.fillRect(0, 0, w / 3, h / 4)
        return c
      }
      if (type === 'png') return scene(640, 400).toDataURL('image/png')
      // Upright 400x640, stored turned a quarter to the left.
      const stored = Object.assign(document.createElement('canvas'), {
        width: 640,
        height: 400,
      })
      const g = stored.getContext('2d')
      g.translate(0, 400)
      g.rotate(-Math.PI / 2)
      g.drawImage(scene(400, 640), 0, 0)
      return stored.toDataURL('image/jpeg', 0.92)
    }, type)
    .then((url) => {
      const bytes = Buffer.from(url.split(',')[1], 'base64')
      if (type === 'png')
        return { name: 'grid.png', mimeType: 'image/png', buffer: bytes }
      // An Exif APP1 block with one tag, Orientation = 6.
      const exif = Buffer.from(
        'ffe10022457869660000' +
          '4d4d002a000000080001011200030000000100060000' +
          '00000000',
        'hex',
      )
      return {
        name: 'turned.jpg',
        mimeType: 'image/jpeg',
        buffer: Buffer.concat([bytes.subarray(0, 2), exif, bytes.subarray(2)]),
      }
    })

export async function upload(page, holder, type) {
  await holder
    .locator('input[type=file]')
    .setInputFiles(await picture(page, type))
  await holder.locator('img').waitFor()
}

export async function runToEnd(page) {
  await page.getByRole('tab', { name: 'Run' }).click()
  await runButton(page).click()
  await page
    .getByRole('button', { name: 'Stop following' })
    .waitFor({ timeout: 15_000 })
    .catch(() => {})
  await runButton(page).waitFor({ timeout: 120_000 })
  await panel(page)
    .locator('img')
    .first()
    .waitFor()
    .catch((error) => {
      console.log(`no image after the run:\n  ${runTrace.join('\n  ')}`)
      throw error
    })
}
