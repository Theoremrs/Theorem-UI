// SOURCING: scripts/e2e/media-lib.mjs (playwright-core).
//
// The media graph where it rests on the server: a print of each graph's own, results
// while a run goes on, cancel, upright images from a turned photo, and the refusal a
// server without an image provider gives.
//
//   UI_ORIGIN=http://127.0.0.1:3310 E2E_CHROMIUM=<chrome> node scripts/e2e/media-graph-server.mjs
import {
  STAMP,
  answerTo,
  asks,
  buildPrintGraph,
  check,
  finish,
  node,
  open,
  panel,
  panelText,
  readTool,
  rename,
  runButton,
  runToEnd,
  served,
  shot,
  showControls,
  sizeOf,
  startFrom,
  upload,
} from './media-lib.mjs'

const page = await open()

/** The print a run composed, read from the result's provenance. */
const printOf = async () => {
  const rows = await panel(page)
    .locator('details dl div')
    .evaluateAll((all) =>
      all.map((row) => [...row.children].map((cell) => cell.textContent)),
    )
  return rows.find(([label]) => label === 'Artifact')?.[1]
}

// Two graphs whose Compose blocks were left to name their own print.
await buildPrintGraph(page, `smoke ${STAMP} own`)
await upload(page, node(page, 'image'), 'png')
await page.getByRole('tab', { name: 'Run' }).click()
const partial = page
  .waitForResponse(asks('run_result'), { timeout: 30_000 })
  .catch(() => undefined)
await runToEnd(page)
const answered = await partial
check(
  'results can be read while a run goes on (run_result)',
  answered?.status() === 200,
)
const first = await printOf()
await page.getByRole('button', { name: 'Fork' }).click()
await page.waitForFunction(
  () =>
    document.querySelector('[aria-label="Graph name"]')?.value.includes('fork'),
  undefined,
  { timeout: 60_000 },
)
await showControls(page, 'image')
await node(page, 'image').locator('img').waitFor()
await runToEnd(page)
const second = await printOf()
await served(
  'each graph composes a print of its own (own print id)',
  Boolean(first && second) && first !== second,
  `both graphs write ${first}`,
)

// Cancel a run that is going.
const doomed = await answerTo(
  page,
  (response) => response.url().endsWith('/program-runs'),
  () => runButton(page).click(),
)
const cancel = page.getByRole('button', { name: 'Cancel run' })
const cancelled = await answerTo(page, asks('cancel_run'), () => cancel.click())
check(
  'a run can be cancelled (cancel_run)',
  cancelled.status < 400 && cancelled.body.ok !== false,
)
await runButton(page).waitFor({ timeout: 120_000 })
await page.waitForTimeout(1500)
const { status } = await readTool(page, 'programmable_graph', {
  action: 'run_result',
  run_id: doomed.body.run_id,
})
// This run is short, so it can end first: either way the page says what happened.
const late = cancelled.body.result?.result?.cancel_requested === false
const told = await panelText(page)
check(
  'and the page agrees with how the run settled',
  late
    ? told.includes('nothing to cancel')
    : status === 'cancelled' ||
        (status === 'finished' && told.includes('finished before the cancel')),
  `it settled as ${status}${late ? ', already ended when asked' : ''}`,
)
await shot(page, '8-cancel')

// A turned JPEG through the Process an image starter.
await startFrom(page, 'Process an image')
await rename(page, `smoke ${STAMP} turned`)
const source = page.locator('.react-flow__node', {
  has: page.locator('input[type=file]'),
})
await upload(page, source, 'jpeg')
const [pw, ph] = await sizeOf(source.locator('img'))
check('a small EXIF-turned JPEG previews upright', pw < ph, `${pw}x${ph}`)
await runToEnd(page)
await page.waitForTimeout(1500)
const [tw, th] = await sizeOf(panel(page).locator('img').first())
await served(
  'the transform honours EXIF orientation (upright transform)',
  tw < th,
  `the result is ${tw}x${th}, lying on its side`,
)
const turned = await panelText(page)
check(
  'a published page is not opened as a print',
  turned.includes('published as a page') && !turned.includes('Could not open'),
)
await shot(page, '9-turned-jpeg')

// The refusal a server without an image provider gives, with the prompt on its node.
await startFrom(page, 'Image to mixed artifact')
await rename(page, `smoke ${STAMP} courtyard`)
const prompt = node(page, 'generate').getByRole('textbox', { name: 'Prompt' })
const words = `A concrete courtyard with one olive tree ${STAMP}`
check('the Generate node shows its prompt', (await prompt.inputValue()) !== '')
const saved = await answerTo(
  page,
  (response) =>
    asks('save')(response) && response.request().postData()?.includes(words),
  async () => {
    await prompt.fill(words)
    await prompt.press('Tab')
  },
)
check(
  'the edited prompt is what is saved',
  saved.sent.program.nodes.find((made) => made.id === 'generate').parameters
    .prompt === words,
)
await page.getByRole('tab', { name: 'Run' }).click()
await panel(page)
  .getByText(/key in Settings/)
  .first()
  .waitFor()
check(
  'and what is shown as sent outside Theorem',
  (await panelText(page)).includes(`prompt: ${words}`),
)
let posts = 0
page.on('request', (request) => {
  if (request.url().endsWith('/program-runs')) posts += 1
})
await runButton(page).click({ force: true })
await page.waitForTimeout(2000)
check(
  'a graph that cannot run says why, disables Run and sends nothing',
  (await runButton(page).isDisabled()) && posts === 0,
)
await shot(page, '10-refusal')

await finish()
