// SOURCING: scripts/e2e/media-stack.mjs (engine, UI, stand-in image provider and stand-in
// chat model) and ./media-lib.mjs (playwright-core).
//
// The chat proof, with no fixture part: a person asks for the courtyard in chat, gets the
// program_run card the engine wrote, approves it, closes the chat at once, comes back to
// the same run with its image and print, opens its graph, crops, and fills a second slot.
// Then the image alone. Both the chat model and the image provider are STAND-INS served by
// the script, so this is never evidence of what a model would decide or make.
//
//   E2E_CHROMIUM=<chrome> node scripts/e2e/media-chat.mjs
import { chatModel, provider, startStack, turnedAway } from './media-stack.mjs'

const stack = await startStack({
  name: 'media-chat',
  serverPort: 18382,
  uiPort: 3312,
  chat: true,
})
const { ORIGIN, answerTo, check, finish, node, open, panel, shot } =
  await import('./media-lib.mjs')

const ASK = 'Make a warm afternoon photograph of a concrete courtyard.'
const BOTH = `${ASK} Return the image and an editable print.`
const ALONE = `${ASK} Return the image only.`

const runPosts = []
let page, card, approve
/** A browser of its own: nothing carries over from the one before but the server. */
async function browse() {
  page = await open()
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/program-runs'))
      runPosts.push(request.postDataJSON())
  })
  card = page.locator('[data-slot="program-run"]')
  approve = card.getByRole('button', { name: 'Approve and run' })
}
await browse()
/** How many pictures shown are the one the provider drew, by its size. */
const drawn = (holder) =>
  holder
    .locator('img')
    .evaluateAll(
      (all) =>
        all.filter((i) => i.naturalWidth === 384 && i.naturalHeight === 256)
          .length,
    )
/** Waits for the run on the card to finish and its pictures to load. */
const finished = async () => {
  await card
    .getByText('finished', { exact: true })
    .waitFor({ timeout: 120_000 })
  await card.locator('img').first().waitFor({ timeout: 120_000 })
  await page.waitForTimeout(1500)
}

/** Types the request and waits for the card the engine's reply carries. */
async function ask(words) {
  const composer = page.getByRole('textbox', { name: 'Message input' })
  await composer.fill(words)
  const sent = await answerTo(
    page,
    (response) =>
      response.request().method() === 'POST' &&
      response.url().endsWith('/messages'),
    () => composer.press('Enter'),
  )
  await card
    .first()
    .waitFor({ timeout: 120_000 })
    .catch(async (error) => {
      const last = chatModel.requests.at(-1)
      console.log(
        `no card. message answered ${sent.status} ${JSON.stringify(sent.body).slice(0, 300)}`,
      )
      console.log(
        `the chat model was asked ${chatModel.requests.length} times; tools offered: ${last?.tools?.map((tool) => tool.function.name).join(', ')}; last message: ${JSON.stringify(last?.messages.at(-1)).slice(0, 900)}`,
      )
      console.log((await page.locator('body').innerText()).slice(0, 600))
      throw error
    })
  // The card can be read once its graph has loaded, which is when it can be approved.
  await approve.waitFor()
  await page.waitForFunction(() =>
    [...document.querySelectorAll('[data-slot="program-run"] button')].some(
      (button) => button.textContent === 'Approve and run' && !button.disabled,
    ),
  )
}

// Ask in real chat.
await page.goto(`${ORIGIN}/`, { waitUntil: 'commit' })
await ask(BOTH)
const chat = page.url()
const quoted = (await card.innerText()).replace(/\s+/g, ' ')
check(
  'the card says what would be sent: prompt, model and price',
  quoted.includes(`Prompt: ${ASK}`) &&
    quoted.includes('google/gemini-2.5-flash-image') &&
    quoted.includes('Not billed'),
  quoted.slice(0, 220),
)
check(
  'and nothing is sent until the person approves',
  quoted.includes('Nothing has been sent') &&
    runPosts.length === 0 &&
    provider.requests === 0,
)
await shot(page, '11-card-waiting')

// Approve, and close the tab as soon as the start is accepted.
const started = page.waitForResponse((response) =>
  response.url().endsWith('/program-runs'),
)
await approve.click()
const run = (await (await started).json()).run_id
await page.close()
await browse()
await page.goto(chat, { waitUntil: 'commit' })
await card
  .first()
  .waitFor({ timeout: 120_000 })
  .catch(async (error) => {
    console.log(`no card on reopening ${chat}, now ${page.url()}`)
    console.log(
      await page.evaluate(async () => {
        const id = decodeURIComponent(location.pathname.split('/c/')[1])
        const thread = await (
          await fetch(`/api/chat/v1/threads/${encodeURIComponent(id)}`)
        ).json()
        return JSON.stringify(
          thread.messages
            .flatMap((message) => message.parts)
            .filter((part) => part.type === 'program_run'),
        )
      }),
    )
    await shot(page, '11b-reopen-failed')
    throw error
  })
await finished()
check(
  'closed and reopened, the card shows the same run, finished',
  (await card.getAttribute('data-run')) === run && runPosts.length === 1,
  `${runPosts.length} program-runs POST`,
)
check(
  'with the image and the editable print',
  (await drawn(card)) === 2 &&
    (await card.getByRole('button', { name: 'Edit' }).count()) === 1,
  `${await drawn(card)} pictures`,
)
await shot(page, '12-card-finished')

// Its graph: change the crop, put the image in a second slot.
await card.getByRole('button', { name: 'Open graph' }).click()
await node(page, 'generate').waitFor({ timeout: 120_000 })
await page.getByRole('tab', { name: 'Run' }).click()
await panel(page).locator('img').first().waitFor({ timeout: 120_000 })
await page.waitForTimeout(1500)
check(
  'Open graph shows the graph and the run’s results',
  (await drawn(panel(page))) === 2,
)
await shot(page, '13-open-graph')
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
  'the crop is kept on the slot',
  Boolean(cropped.body.artifact?.mediaSlots?.hero?.crop),
  JSON.stringify(cropped.body.artifact?.mediaSlots?.hero?.crop ?? cropped.body),
)
const slot = sheet.getByRole('textbox', { name: /Name of another slot/ })
await slot.fill('side')
const placed = await answerTo(page, slotAnswer, () => slot.press('Enter'))
await sheet.getByText('side', { exact: true }).waitFor()
check(
  'the image is in a second slot',
  Object.keys(placed.body.artifact?.mediaSlots ?? {}).includes('side'),
)
await shot(page, '14-crop-and-slot')
check(
  'all of that asked the image provider once',
  provider.requests === 1,
  `${provider.requests} image requests`,
)

// The image alone, with no print asked for.
await page.goto(`${ORIGIN}/`, { waitUntil: 'commit' })
await page.getByRole('button', { name: 'New thread' }).first().click()
await card.first().waitFor({ state: 'detached', timeout: 30_000 })
await ask(ALONE)
await approve.click()
await finished()
check(
  'asked for the image alone, the card shows it and no print',
  (await drawn(card)) === 1 &&
    (await card.getByRole('button', { name: 'Edit' }).count()) === 0 &&
    provider.requests === 2,
  `${await drawn(card)} picture, ${provider.requests} image requests in all`,
)
await shot(page, '15-image-alone')

console.log(
  `${chatModel.requests.length} chat model requests, ${provider.requests} image requests`,
)
console.log(
  `refused on the way out of the engine: ${[...turnedAway].join(', ') || 'nothing'}`,
)
stack.finished()
await finish()
