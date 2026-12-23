// SOURCING: scripts/e2e/media-lib.mjs (playwright-core).
//
// The media graph as a person uses it: wire Image, Transform and Compose Mixed on a
// blank canvas, run it, edit the print, meet a change made elsewhere, reload, and open
// it on a phone. It composes into a print of its own, named for this run.
//
//   UI_ORIGIN=http://127.0.0.1:3310 E2E_CHROMIUM=<chrome> node scripts/e2e/media-graph.mjs
import {
  PHONE,
  STAMP,
  answerTo,
  buildPrintGraph,
  check,
  finish,
  node,
  open,
  panel,
  panelText,
  readTool,
  runButton,
  runToEnd,
  served,
  shot,
  showControls,
  sizeOf,
  upload,
} from './media-lib.mjs'

const NAME = `smoke ${STAMP} print`
const PRINT = `mixed:smoke-${STAMP}`
const slotAnswer = (response) =>
  response.request().method() === 'POST' && response.url().includes('/slots/')
const runOf = (url) => decodeURIComponent(url).match(/\/runs\/([^/]+)\//)?.[1]

const page = await open()
const runPosts = []
const streams = []
page.on('request', (request) => {
  if (request.method() === 'POST' && request.url().endsWith('/program-runs'))
    // A start retried while the server is full keeps its key: still one start.
    runPosts.push(request.headers()['idempotency-key'])
  if (request.url().includes('/program-events/stream'))
    streams.push(runOf(request.url()))
})

await buildPrintGraph(page, NAME)
check(
  'an Image block offers upload and no table',
  (await node(page, 'image').getByText('Upload image').count()) === 1 &&
    (await node(page, 'image').getByText('table', { exact: true }).count()) ===
      0,
)
await page.waitForTimeout(2000)
check(
  'Image, Transform and Compose are wired and accepted',
  (await page.locator('.react-flow__edge').count()) === 2 &&
    (await page.getByText(/must name|cannot feed/).count()) === 0,
)

await upload(page, node(page, 'image'), 'png')
const width = node(page, 'transform-image').locator('input').first()
await width.fill('320')
await width.press('Tab')
const own = node(page, 'compose-mixed-artifact').getByRole('textbox', {
  name: 'Artifact ID (optional)',
})
await own.fill(PRINT)
await own.press('Tab')
await page.waitForTimeout(2000)
await shot(page, '1-wired')

await page.getByRole('tab', { name: 'Run' }).click()
runPosts.length = 0
await runButton(page).click()
await page.getByRole('button', { name: 'Stop following' }).click()
check(
  'stopping following says the run continues',
  (await panelText(page)).includes('The run continues in Theorem'),
)
await page.getByRole('button', { name: 'Follow again' }).click()
await runButton(page).waitFor({ timeout: 120_000 })
await panel(page).locator('img').first().waitFor()
await page.waitForTimeout(2000)
check(
  'one Run press starts one run',
  new Set(runPosts).size === 1,
  runPosts.length > 1 ? `${runPosts.length} POSTs under one key` : '',
)
check(
  'following again follows the same run',
  streams.length > 0 && new Set(streams).size === 1,
)
const [w, h] = await sizeOf(panel(page).locator('img').first())
check('width 320 alone keeps the aspect', w === 320 && h === 200, `${w}x${h}`)
const results = await panelText(page)
check(
  'results are called by their blocks, not by node ids or default titles',
  results.includes('Transform Image') &&
    results.includes('Compose Mixed Artifact, revision') &&
    !results.includes('Composed Mixed Artifact'),
)
await shot(page, '2-result')

// The print: crop by keyboard and by mouse.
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
await shot(page, '3-cropping')
const cropped = await answerTo(page, slotAnswer, () =>
  sheet.getByRole('button', { name: 'Save crop' }).click(),
)
const crop = cropped.sent.crop
check(
  'mouse and keyboard make the crop that is sent',
  crop && Math.abs(crop.x - 0.2) < 0.02 && crop.width < 0.7,
  JSON.stringify(crop),
)
check(
  'the print is this run’s own',
  Object.keys(cropped.body.artifact?.mediaSlots ?? {}).join() === 'hero',
)
const kept = Boolean(cropped.body.artifact?.mediaSlots?.hero?.crop)
if (!kept) {
  await sheet.getByText('did not keep the crop').waitFor()
  check('a crop that was not kept is said so', true)
}
await served(
  'the crop is kept on the slot',
  kept,
  'the server answers 200 without it, and the print shows the whole image',
  async () => {
    await sheet.getByRole('button', { name: 'Done' }).click()
    const cropped = sheet.locator('[data-slot="cropped-image"]')
    // Drawn once the print has its bytes again.
    await cropped
      .first()
      .waitFor({ timeout: 15_000 })
      .catch(() => {})
    const shown = await cropped.count()
    return [shown === 1, 'the print draws the crop']
  },
)
await shot(page, '4-crop-saved')

// A second slot, then a change made elsewhere while this editor is open.
const name = sheet.getByRole('textbox', {
  name: 'Name of another slot for the image in hero',
})
await name.fill('side')
const placed = await answerTo(page, slotAnswer, () => name.press('Enter'))
await sheet.getByText('side', { exact: true }).waitFor()
check(
  'the image is in a second slot',
  Object.keys(placed.body.artifact?.mediaSlots ?? {}).includes('side'),
)
// Someone else writes the print; this editor still holds the revision it was shown.
const elsewhere = await page.evaluate(
  async ([print, assetId, revision]) => {
    const boot = await (await fetch('/api/chat/v1/bootstrap')).json()
    const answer = await fetch(
      `/api/artifacts/v1/mixed/${encodeURIComponent(print)}/slots/elsewhere`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-csrf-token': boot.csrfToken,
          'idempotency-key': crypto.randomUUID(),
        },
        body: JSON.stringify({ assetId, expectedRevision: revision }),
      },
    )
    return (await answer.json()).artifact?.revision
  },
  [PRINT, placed.sent.assetId, placed.body.artifact.revision],
)
await name.fill('stale')
const stale = await answerTo(page, slotAnswer, () => name.press('Enter'))
check(
  'an edit is sent against the revision that was shown',
  stale.sent.expectedRevision === elsewhere - 1,
  `sent ${stale.sent.expectedRevision}, print at ${elsewhere}`,
)
await served(
  'an edit to a print changed elsewhere is refused (expectedRevision)',
  stale.status === 409,
  `the server answers ${stale.status} and writes over it, saying nothing`,
  async () => {
    await sheet.getByText('This print changed elsewhere').waitFor()
    return [true, 'and the editor says so']
  },
)
await shot(page, '5-second-slot')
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
const startedRun = await answerTo(
  page,
  (response) => response.url().endsWith('/program-runs'),
  () => runButton(page).click(),
)
const run = startedRun.body.run_id
await page.getByRole('button', { name: 'Stop following' }).waitFor()
streams.length = 0
await page.reload({ waitUntil: 'commit' })
await showControls(page, 'image')
await node(page, 'image').locator('img').waitFor({ timeout: 120_000 })
await page.getByRole('tab', { name: 'Run' }).click()
await page.waitForTimeout(3000)
check(
  'graph, wiring and upload survive a reload',
  page.url() === graph &&
    (await page.locator('.react-flow__edge').count()) === 2 &&
    (await width.inputValue()) === '160',
)
const held = await readTool(page, 'programmable_graph', {
  action: 'load',
  node_id: new URL(graph).searchParams.get('mediaGraph'),
})
check('a reload finds the same run (latest_run)', Boolean(held?.latest_run))
await panel(page).getByText('Results').waitFor({ timeout: 90_000 })
check(
  'and follows no other',
  streams.every((followed) => followed === run),
)
await shot(page, '6-reloaded')

// The same graph on a phone: found in the drawer, which then gets out of the way.
const phone = await open(PHONE)
await phone.goto(`${new URL(graph).origin}/spaces`, { waitUntil: 'commit' })
await phone
  .getByRole('button', { name: 'Open sidebar' })
  .tap({ timeout: 120_000 })
const drawer = phone.getByRole('dialog', { name: 'Navigation' })
await drawer.getByRole('link', { name: new RegExp(`^Edit ${NAME}`) }).tap()
await drawer.waitFor({ state: 'hidden', timeout: 10_000 })
check('the drawer closes after picking a graph', true)
await phone.getByRole('button', { name: 'Open sidebar' }).tap()
await drawer.getByRole('link', { name: new RegExp(`^Edit ${NAME}`) }).tap()
await drawer.waitFor({ state: 'hidden', timeout: 10_000 })
check('and after picking the one already open', true)
await phone.getByRole('button', { name: 'Fork' }).waitFor()
await phone.waitForTimeout(1500)
const cut = await phone.evaluate(() => {
  const canvas = document.querySelector('.react-flow').getBoundingClientRect()
  return [
    ...document.querySelectorAll(
      '[aria-label="Graph"] input, [aria-label="Graph"] button',
    ),
  ]
    .map((part) => part.getBoundingClientRect())
    .filter(
      (box) =>
        box.width > 0 &&
        (box.left < canvas.left - 0.5 || box.right > canvas.right + 0.5),
    ).length
})
check('the graph bar is whole at 390 px', cut === 0, `${cut} parts cut off`)
await runToEnd(phone)
await panel(phone).getByRole('button', { name: 'Edit', exact: true }).tap()
await phone.getByRole('dialog').last().locator('img').first().waitFor()
check(
  'phone width has no sideways scroll',
  (await phone.evaluate(() => document.documentElement.scrollWidth)) <= 390,
)
// The sheet slides in; let it arrive before the picture.
await phone.waitForTimeout(800)
await shot(phone, '7-phone-print')

await finish()
