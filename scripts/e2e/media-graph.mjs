// SOURCING: playwright-core, which the story oracle already drives; the images are drawn
// in the page, so there is no fixture file and nothing personal.
//
// The media graph in a real browser against a running UI and Theorem server: a person
// wires Image, Transform and Compose Mixed on a blank canvas, runs it, edits the print,
// reloads, and meets the refusal a server without an image provider gives. Needs a UI
// with a server behind it; it makes new graphs there, so point it at a throwaway one:
//
//   UI_ORIGIN=http://127.0.0.1:3310 E2E_CHROMIUM=<chrome> node scripts/e2e/media-graph.mjs
//
// PASS and FAIL are checks of this app. GAP is something the server does not do yet: it
// is printed with what the person sees, and does not fail the run.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { DATA_DIR } from './config.mjs'

const ORIGIN = process.env.UI_ORIGIN ?? 'http://127.0.0.1:3310'
const HOST = new URL(ORIGIN).hostname
const SHOTS = process.env.SHOTS ?? join(DATA_DIR, 'shots', 'media-graph')
mkdirSync(SHOTS, { recursive: true })

const failed = []
const gaps = []
function check(name, passed, detail = '') {
  console.log(
    `${passed ? 'PASS' : 'FAIL'} ${name}${detail ? `  ${detail}` : ''}`,
  )
  if (!passed) failed.push(name)
}
function gap(name, missing, seen) {
  if (!missing) return console.log(`PASS ${name}`)
  console.log(`GAP  ${name}  ${seen}`)
  gaps.push(name)
}

const browser = await chromium.launch({
  ...(process.env.E2E_CHROMIUM
    ? { executablePath: process.env.E2E_CHROMIUM }
    : { channel: 'chromium' }),
  // Nothing but the UI's own host resolves; an attempt is still recorded below.
  args: [`--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE ${HOST}`],
})

const elsewhere = new Set()
const pageErrors = []
const consoleErrors = new Set()
const runPosts = []
const streams = []
const slotWrites = []
async function open(options) {
  const context = await browser.newContext(options)
  context.on('request', (request) => {
    const url = new URL(request.url())
    if (url.protocol.startsWith('http') && url.hostname !== HOST)
      elsewhere.add(url.host)
    if (request.method() === 'POST' && url.pathname.endsWith('/program-runs'))
      runPosts.push(request.postDataJSON())
    if (url.pathname.endsWith('/program-events/stream'))
      streams.push(decodeURIComponent(url.pathname).split('/runs/')[1])
  })
  context.on('response', async (response) => {
    const path = new URL(response.url()).pathname
    if (path.includes('/slots/'))
      slotWrites.push({
        slot: path.split('/slots/')[1],
        sent: response.request().postDataJSON(),
        status: response.status(),
        artifact: (await response.json().catch(() => ({}))).artifact,
      })
  })
  const page = await context.newPage()
  page.setDefaultTimeout(60_000)
  page.on('pageerror', (error) => pageErrors.push(String(error).slice(0, 300)))
  page.on('console', (message) => {
    if (message.type() === 'error')
      consoleErrors.add(
        `${message.text().slice(0, 140)} ${new URL(message.location().url || ORIGIN).pathname.slice(0, 90)}`,
      )
  })
  return page
}

const shot = (page, name) =>
  page.screenshot({ path: join(SHOTS, `${name}.png`) })
const node = (page, id) => page.locator(`.react-flow__node[data-id="${id}"]`)
const panel = (page) => page.locator('[role=tabpanel]').last()
const panelText = async (page) =>
  (await panel(page).innerText()).replace(/\s+/g, ' ')
const runButton = (page) => page.getByRole('button', { name: 'Run program' })
const fit = async (page) => {
  await page.getByRole('button', { name: 'Fit View' }).click()
  await page.waitForTimeout(500)
}
const sizeOf = (image) =>
  image.evaluate((img) => [img.naturalWidth, img.naturalHeight])

/** A synthetic picture: red block top left, a grid, a level word. */
const picture = (page, type) =>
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

/** Drags a wire from an output out to empty canvas and takes the block offered. */
async function wire(page, from, block) {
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

async function runToEnd(page) {
  await page.getByRole('tab', { name: 'Run' }).click()
  await runButton(page).click()
  await page
    .getByRole('button', { name: 'Stop following' })
    .waitFor({ timeout: 15_000 })
    .catch(() => {})
  await runButton(page).waitFor({ timeout: 120_000 })
}

const started = Date.now()
const page = await open({ viewport: { width: 1440, height: 900 } })

// Wire it on a blank canvas.
await page.goto(`${ORIGIN}/canvas`, { waitUntil: 'commit' })
await page
  .getByTestId('rf__wrapper')
  .getByRole('button', { name: 'New graph' })
  .click({ timeout: 120_000 })
await page.getByRole('button', { name: 'Add the first node' }).click()
await page.getByRole('option').first().waitFor()
await page.getByPlaceholder('Add a block').fill('Image')
await page
  .getByRole('option', { name: /^Image/ })
  .first()
  .click()
await node(page, 'image').waitFor()
check(
  'an Image block offers upload and no table',
  (await node(page, 'image').getByText('Upload image').count()) === 1 &&
    (await node(page, 'image').getByText('table', { exact: true }).count()) ===
      0,
)
await wire(page, 'image', 'Transform Image')
await wire(page, 'transform-image', 'Compose Mixed Artifact')
await page.waitForTimeout(2500)
check(
  'Image, Transform and Compose are wired from the palette',
  (await page.locator('.react-flow__edge').count()) === 2,
)
check(
  'the wired graph is accepted',
  (await page.getByText(/must name|cannot feed/).count()) === 0,
)

// Upload, run, follow.
await node(page, 'image')
  .locator('input[type=file]')
  .setInputFiles(await picture(page, 'png'))
await node(page, 'image').locator('img').waitFor()
const width = node(page, 'transform-image').locator('input').first()
await width.fill('320')
await width.press('Tab')
await page.waitForTimeout(2000)
await shot(page, '1-wired')
await page.getByRole('tab', { name: 'Run' }).click()
runPosts.length = 0
await runButton(page).click()
await page.getByRole('button', { name: 'Stop following' }).click()
await shot(page, '2-stopped-following')
check(
  'stopping following says the run continues',
  (await panelText(page)).includes('The run continues in Theorem'),
)
await page.getByRole('button', { name: 'Follow again' }).click()
await runButton(page).waitFor({ timeout: 120_000 })
await panel(page).locator('img').first().waitFor()
await page.waitForTimeout(2000)
check('one Run press sends one program-runs POST', runPosts.length === 1)
check(
  'following again follows the same run',
  streams.length > 0 && new Set(streams).size === 1,
)
const [w, h] = await sizeOf(panel(page).locator('img').first())
check('width 320 alone keeps the aspect', w === 320 && h === 200, `${w}x${h}`)
await shot(page, '3-result')

// The print: crop by keyboard and by mouse, then a second slot.
await panel(page).getByRole('button', { name: 'Edit', exact: true }).click()
const sheet = page.getByRole('dialog').last()
await sheet.getByRole('button', { name: 'Crop', exact: true }).first().focus()
await page.keyboard.press('Enter')
await sheet.locator('.ReactCrop__crop-selection').waitFor()
const image = await sheet.locator('.ReactCrop img').boundingBox()
const surface = await sheet.locator('.ReactCrop').boundingBox()
check(
  'the crop surface is exactly the image',
  Math.abs(image.width - surface.width) < 1 &&
    Math.abs(image.height - surface.height) < 1,
)
await sheet.getByRole('button', { name: 'Right edge' }).focus()
for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowLeft')
const corner = await sheet
  .getByRole('button', { name: 'Top left corner' })
  .boundingBox()
await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2)
await page.mouse.down()
await page.mouse.move(
  corner.x + corner.width / 2 + image.width * 0.2,
  corner.y + corner.height / 2 + image.height * 0.2,
  { steps: 8 },
)
await page.mouse.up()
await shot(page, '4-cropping')
await sheet.getByRole('button', { name: 'Save crop' }).click()
await page.waitForTimeout(2500)
const cropped = slotWrites.at(-1)
const crop = cropped?.sent.crop
check(
  'mouse and keyboard make the crop that is sent',
  crop && Math.abs(crop.x - 0.2) < 0.02 && crop.width < 0.7,
  JSON.stringify(crop),
)
const dropped = !cropped?.artifact?.mediaSlots?.hero?.crop
gap('the crop is kept on the slot', dropped, 'the server saved without it')
if (dropped)
  check(
    'a crop that was not kept is said so',
    (await sheet.getByText('did not keep the crop').count()) === 1,
  )
await shot(page, '5-crop-saved')
// A new graph should start with a print of its own, holding only what it composed.
const held = Object.keys(cropped?.artifact?.mediaSlots ?? {})
gap(
  'a new graph has its own print',
  held.length > 1,
  `it opens a print that already holds ${held.join(', ')}: the id comes from the node id alone`,
)
const slot = `side-${Date.now().toString(36)}`
await sheet
  .getByRole('textbox', { name: 'Name of another slot for the image in hero' })
  .fill(slot)
await page.keyboard.press('Enter')
await sheet.getByText(slot, { exact: true }).waitFor()
check(
  'the image is in a second slot',
  Object.keys(slotWrites.at(-1)?.artifact?.mediaSlots ?? {}).includes(slot),
)
await shot(page, '6-second-slot')
await page.keyboard.press('Escape')

// An edited draft, then a reload in the middle of a run.
await width.fill('160')
await width.press('Tab')
await page.waitForTimeout(2500)
check(
  'an older result is labelled as such',
  (await panelText(page)).includes('From an earlier version'),
)
const graph = page.url()
await runButton(page).click()
await page.getByRole('button', { name: 'Stop following' }).waitFor()
await page.reload({ waitUntil: 'commit' })
await page.goto(graph, { waitUntil: 'commit' })
await node(page, 'image').locator('img').waitFor({ timeout: 120_000 })
await page.getByRole('tab', { name: 'Run' }).click()
await page.waitForTimeout(3000)
check(
  'graph, wiring and upload survive a reload',
  (await page.locator('.react-flow__edge').count()) === 2 &&
    (await width.inputValue()) === '160',
)
gap(
  'a reload finds the run again',
  (await page.getByRole('button', { name: 'Stop following' }).count()) === 0 &&
    !(await panelText(page)).includes('Results'),
  'the Run tab looks as if the graph never ran: no run, results or print',
)
await shot(page, '7-reloaded')

// The same graph at phone width.
const phone = await open({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 2,
})
await phone.goto(graph, { waitUntil: 'commit' })
await runButton(phone).waitFor({ timeout: 120_000 })
await runToEnd(phone)
await panel(phone).locator('img').first().waitFor()
await panel(phone).getByRole('button', { name: 'Edit', exact: true }).tap()
await phone.getByRole('dialog').last().locator('img').first().waitFor()
check(
  'phone width has no sideways scroll',
  (await phone.evaluate(() => document.documentElement.scrollWidth)) <= 390,
)
// The sheet slides in; let it arrive before the picture.
await phone.waitForTimeout(800)
await shot(phone, '8-phone-print')
await phone.context().close()

// An upright-tagged JPEG through the Process an image starter.
await page.goto(`${ORIGIN}/canvas`, { waitUntil: 'commit' })
await page
  .getByTestId('rf__wrapper')
  .getByRole('button', { name: 'Process an image' })
  .click()
const source = page.locator('.react-flow__node', {
  has: page.locator('input[type=file]'),
})
await source
  .locator('input[type=file]')
  .setInputFiles(await picture(page, 'jpeg'))
await source.locator('img').waitFor()
await page.waitForTimeout(2000)
const [pw, ph] = await sizeOf(source.locator('img'))
check('a small EXIF-turned JPEG previews upright', pw < ph, `${pw}x${ph}`)
await runToEnd(page)
await panel(page).locator('img').first().waitFor()
await page.waitForTimeout(2000)
const [tw, th] = await sizeOf(panel(page).locator('img').first())
gap(
  'the transform honours EXIF orientation',
  tw > th,
  `the result is ${tw}x${th}, lying on its side`,
)
check(
  'a published page is not opened as a print',
  (await panelText(page)).includes('published as a page') &&
    !(await panelText(page)).includes('Could not open'),
)
await shot(page, '9-turned-jpeg')

// The refusal a server without an image provider gives today.
await page.goto(`${ORIGIN}/canvas`, { waitUntil: 'commit' })
await page
  .getByTestId('rf__wrapper')
  .getByRole('button', { name: 'Image to mixed artifact' })
  .click()
await page.getByRole('tab', { name: 'Run' }).click()
await panel(page)
  .getByText(/key in Settings/)
  .first()
  .waitFor()
runPosts.length = 0
await runButton(page).click({ force: true })
await page.waitForTimeout(2000)
check(
  'a graph that cannot run says why, disables Run and sends nothing',
  (await runButton(page).isDisabled()) && runPosts.length === 0,
)
await shot(page, '10-refusal')

check(
  `no request leaves ${HOST}`,
  elsewhere.size === 0,
  [...elsewhere].join(' '),
)
check('no uncaught page error', pageErrors.length === 0, pageErrors.join(' | '))
await browser.close()

console.log('\nconsole errors seen:')
for (const line of consoleErrors) console.log(`  ${line}`)
console.log(
  `\n${failed.length} failed, ${gaps.length} server gaps, ${Math.round((Date.now() - started) / 1000)} s; screenshots in ${SHOTS}`,
)
process.exit(failed.length ? 1 : 0)
