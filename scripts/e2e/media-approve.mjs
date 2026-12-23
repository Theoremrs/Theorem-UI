// SOURCING: scripts/e2e/media-stack.mjs (engine, UI and stand-in provider) and
// ./media-lib.mjs (playwright-core).
//
// Approve, run and settle against a real engine whose image provider is a STAND-IN served
// by the script: it is never evidence of real generation.
//
//   E2E_CHROMIUM=<chrome> node scripts/e2e/media-approve.mjs
import { answerImage, provider, startStack } from './media-stack.mjs'

const stack = await startStack({
  name: 'media-approve',
  serverPort: 18381,
  uiPort: 3311,
})

const {
  STAMP,
  answerTo,
  asks,
  check,
  finish,
  node,
  open,
  panel,
  panelText,
  readTool,
  rename,
  runButton,
  shot,
  startFrom,
} = await import('./media-lib.mjs')

const page = await open()
await startFrom(page, 'Image to mixed artifact')
await rename(page, `stand-in ${STAMP}`)
await page.waitForURL(/mediaGraph=(?!new)/)
const graphUrl = page.url()
const prompt = () =>
  node(page, 'generate').getByRole('textbox', { name: 'Prompt' })
const write = async (words) => {
  await answerTo(
    page,
    (response) =>
      asks('save')(response) && response.request().postData()?.includes(words),
    async () => {
      await prompt().fill(words)
      await prompt().press('Tab')
    },
  )
}
const runTab = () => page.getByRole('tab', { name: 'Run' }).click()
const approve = () => page.getByRole('button', { name: 'Approve and run' })
const quote = () => page.getByRole('list', { name: 'What this run sends' })
/** Press Run; what the page does next is the approval it asks for, or a run. */
const pressRun = async () => {
  await runTab()
  const required = page.getByRole('button', { name: 'Require my approval' })
  if (await required.isVisible()) await required.click()
  await runButton(page).click()
}
const ran = async () => {
  await runButton(page).waitFor({ timeout: 120_000 })
  await page.waitForTimeout(1000)
}

// 1. The quote, the approval, the run.
await write(`A fictional courtyard with one olive tree ${STAMP}`)
await pressRun()
await quote().first().waitFor()
console.log(
  `quote: ${(await quote().first().innerText()).replace(/\n/g, ' / ')}`,
)
check(
  'the approval shows the prompt it would send',
  (await quote().first().innerText()).includes(
    `Prompt: A fictional courtyard with one olive tree ${STAMP}`,
  ),
)
check(
  'the run waits for a person, with nothing sent',
  (await approve().isVisible()) && provider.requests === 0,
  `${provider.requests} provider requests`,
)
await shot(page, 'a1-quote')
await approve().click()
await panel(page).locator('img').first().waitFor({ timeout: 120_000 })
await ran()
const results = await panelText(page)
/** How many of the pictures shown are the one the provider drew, by its size. */
const drawn = (holder) =>
  holder
    .locator('img')
    .evaluateAll(
      (all) =>
        all.filter((i) => i.naturalWidth === 384 && i.naturalHeight === 256)
          .length,
    )
check(
  'the image and the print appear',
  results.includes('Generate Image') &&
    results.includes('Visual study artifact, revision') &&
    (await drawn(panel(page))) === 2,
)
check(
  'exactly one provider request',
  provider.requests === 1,
  `${provider.requests}`,
)
await shot(page, 'a2-result')

// 2. Reload, reopen, crop, a second slot: nothing is sent again.
await page.goto(graphUrl, { waitUntil: 'commit' })
await node(page, 'generate').waitFor({ timeout: 120_000 })
await runTab()
await panel(page).locator('img').first().waitFor({ timeout: 120_000 })
await panel(page).getByRole('button', { name: 'Edit', exact: true }).click()
const sheet = page.getByRole('dialog').last()
await sheet.getByRole('button', { name: 'Crop', exact: true }).first().click()
await sheet.getByRole('button', { name: 'Right edge' }).focus()
for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowLeft')
const slotAnswer = (response) =>
  response.request().method() === 'POST' && response.url().includes('/slots/')
const cropped = await answerTo(page, slotAnswer, () =>
  sheet.getByRole('button', { name: 'Save crop' }).click(),
)
check(
  'the crop is saved after a reload',
  cropped.status < 300 && Boolean(cropped.body.artifact?.mediaSlots),
)
const name = sheet.getByRole('textbox', { name: /Name of another slot/ })
await name.fill('side')
const placed = await answerTo(page, slotAnswer, () => name.press('Enter'))
check(
  'the same image goes into a second slot',
  Object.keys(placed.body.artifact?.mediaSlots ?? {}).length === 2,
)
check(
  'reload, reopen, crop and a second slot send nothing',
  provider.requests === 1,
  `${provider.requests} provider requests`,
)
await page.keyboard.press('Escape')

// 3. An approval covers what it was given for: approved as another client would, spent by
// no run yet, then the prompt changes under it.
/** Approve and run a new prompt, and wait for the provider to have been asked. */
const send = async (words, mode) => {
  provider.mode = mode
  await write(words)
  await pressRun()
  const before = provider.requests
  await approve().click()
  for (let i = 0; i < 120 && provider.requests === before; i++)
    await page.waitForTimeout(500)
  check(
    'the provider is asked once it is approved',
    provider.requests > before,
    provider.requests > before ? '' : await panelText(page),
  )
}
/** What Theorem holds for the run the page last started. */
const held = async (runId) => {
  const result = await readTool(page, 'programmable_graph', {
    action: 'run_result',
    run_id: runId,
  })
  return `run ${result.status}, effects ${JSON.stringify(
    result.effects.map(({ effectId: _, ...effect }) => effect),
  )}`
}
const runStarted = (step) =>
  answerTo(page, (response) => response.url().endsWith('/program-runs'), step)

const covered = `A fictional pier at low tide ${STAMP}`
await write(covered)
const filed = await answerTo(page, asks('request_approval'), pressRun)
const approval = await page.evaluate(async (proposalId) => {
  const boot = await (await fetch('/api/chat/v1/bootstrap')).json()
  const answer = await fetch('/api/environment/v1/program-approvals', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-csrf-token': boot.csrfToken,
      'idempotency-key': crypto.randomUUID(),
    },
    body: JSON.stringify({ proposal_id: proposalId }),
  })
  return answer.status
}, filed.body.result.result.proposal_id)
check('the pier is approved, and nothing has run it', approval < 300)
let before = provider.requests
await write(`A fictional lighthouse ${STAMP}`)
await pressRun()
await approve().first().waitFor()
await page.waitForTimeout(3000)
check(
  'the pier’s approval does not cover the changed prompt',
  provider.requests === before &&
    (await panelText(page)).includes('needs your approval'),
  `${provider.requests - before} new provider requests`,
)
await write(covered)
const spent = await runStarted(pressRun)
await ran()
check(
  'and it does run the pier (the approval was live)',
  spent.status === 202 && provider.requests === before + 1,
  `${provider.requests - before} new provider requests`,
)

// 4. Cancel while the provider holds the connection.
before = provider.requests
const started = await runStarted(() =>
  send(`A fictional greenhouse ${STAMP}`, 'hold'),
)
await answerTo(page, asks('cancel_run'), () =>
  page.getByRole('button', { name: 'Cancel run' }).click(),
)
await page.waitForTimeout(3000)
const running = await page.getByRole('button', { name: 'Running' }).isVisible()
const shownWhileHeld = await panelText(page)
console.log(
  `after Cancel, connection still held: ${running ? 'the run is still going' : 'the run has ended'}; ${await held(started.body.run_id)}`,
)
console.log(`the Run section reads: ${shownWhileHeld.slice(0, 200)}`)
await shot(page, 'a4-cancel-held')
for (const response of provider.held.splice(0)) answerImage(response, true)
await ran()
const cancelled = await panelText(page)
console.log(`after the provider answered: ${await held(started.body.run_id)}`)
check(
  'the page says the run was cancelled',
  /cancel/i.test(cancelled),
  cancelled.match(/[^.]*cancel[^.]*/i)?.[0] ?? '',
)
check('cancel sends nothing more', provider.requests === before + 1)
await shot(page, 'a5-cancelled')

// 5. A refusal under the provider's policy, and an answer that states no cost.
before = provider.requests
await send(`A fictional boathouse ${STAMP}`, 'refuse')
await ran()
await page.waitForTimeout(3000)
const refused = await panel(page).getByRole('alert').first().innerText()
check(
  'a policy refusal is shown as one, where the run says why it failed',
  refused.includes('would not make this under its content policy'),
  refused,
)
check(
  'and no second request is made',
  provider.requests === before + 1,
  `${provider.requests - before} provider requests`,
)
await shot(page, 'a6-refused')

before = provider.requests
const costless = await runStarted(() =>
  send(`A fictional orchard ${STAMP}`, 'nocost'),
)
await panel(page).locator('img').first().waitFor({ timeout: 120_000 })
await ran()
console.log(`an answer without a cost: ${await held(costless.body.run_id)}`)
// 6. No answer at all: the request may or may not have been carried out.
before = provider.requests
const dropped = await runStarted(() =>
  send(`A fictional windmill ${STAMP}`, 'drop'),
)
await ran()
const settlement = page.locator('[data-slot="run-settlement"]')
await settlement.waitFor()
console.log(`the connection dropped: ${await held(dropped.body.run_id)}`)
check(
  'an uncertain request says so and offers the three resolutions',
  (await settlement.innerText()).includes('may or may not') &&
    (await settlement.getByRole('button').allInnerTexts()).join() ===
      'Check the invoice,It was not carried out,Settle as charged',
  (await settlement.innerText()).replace(/\s+/g, ' ').slice(0, 240),
)
await shot(page, 'a7-uncertain')
await settlement.getByRole('button', { name: 'Check the invoice' }).click()
await settlement.getByRole('alert').waitFor()
check(
  'a refusal is said in words',
  (await settlement.getByRole('alert').innerText()).includes(
    'No invoice can be read',
  ),
  await settlement.getByRole('alert').innerText(),
)
await settlement.getByRole('button', { name: 'It was not carried out' }).click()
await settlement.getByText('This run ended with your decision').waitFor()
check(
  'a run that ended on that decision says so, not that it failed',
  (await settlement.innerText()).includes('you said it was not carried out') &&
    !(await panel(page).getByRole('alert').count()),
)
console.log(`settled: ${await held(dropped.body.run_id)}`)
check('settling sends nothing', provider.requests === before + 1)

// 7. The engine dies with the request out. Resume carries on the same run.
before = provider.requests
const dying = await runStarted(() => send(`A fictional ferry ${STAMP}`, 'hold'))
stack.killServer()
for (const response of provider.held.splice(0)) response.socket.destroy()
await new Promise((again) => setTimeout(again, 1000))
await stack.startServer()
provider.mode = 'image'
// A second browser, which never started this run and keeps nothing of it.
const other = await open()
await other.goto(graphUrl, { waitUntil: 'commit' })
await node(other, 'generate').waitFor({ timeout: 120_000 })
await other.getByRole('tab', { name: 'Run' }).click()
const there = other.locator('[data-slot="run-settlement"]')
await there
  .getByRole('button', { name: 'Resume' })
  .waitFor({ timeout: 120_000 })
console.log(`after the restart: ${await held(dying.body.run_id)}`)
check(
  'an interrupted run offers Resume to a browser that never started it',
  provider.requests === before + 1 &&
    !(await there.innerText()).includes('only where it was started'),
  (await there.innerText()).replace(/\s+/g, ' ').slice(0, 240),
)
await shot(other, 'a8-interrupted')
const resumed = await answerTo(
  other,
  (response) => response.url().endsWith('/resume'),
  () => there.getByRole('button', { name: 'Resume' }).click(),
)
await other.waitForTimeout(5000)
console.log(`resumed: ${await held(dying.body.run_id)}`)
check(
  'Resume goes through Theorem’s route, as the same run, sending no second request',
  resumed.status === 202 &&
    resumed.body.run_id === dying.body.run_id &&
    provider.requests === before + 1,
  `${resumed.status}, ${provider.requests - before} provider requests`,
)
// A run that is no longer interrupted is refused by name, in words.
await other.reload({ waitUntil: 'commit' })
await node(other, 'generate').waitFor({ timeout: 120_000 })
console.log(`the page after Resume: ${(await panelText(other)).slice(0, 300)}`)
await shot(other, 'a9-resumed')
// Resumed again, the run is parked on its unknown request: refused by name.
const again = await other.evaluate(async (runId) => {
  const boot = await (await fetch('/api/chat/v1/bootstrap')).json()
  const answer = await fetch(
    `/api/environment/v1/program-runs/${encodeURIComponent(runId)}/resume`,
    {
      method: 'POST',
      headers: {
        'x-csrf-token': boot.csrfToken,
        'idempotency-key': crypto.randomUUID(),
      },
    },
  )
  return { status: answer.status, body: await answer.json() }
}, dying.body.run_id)
check(
  'a second resume is refused by name, in the problem’s code',
  again.status === 409 && again.body.code === 'program_run_parked',
  `${again.status} ${again.body.code}`,
)
check('and sent no request', provider.requests === before + 1)

console.log(`${provider.requests} provider requests in all`)

stack.finished()
await finish()
