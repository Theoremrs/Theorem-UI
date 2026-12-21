// SOURCING: scripts/e2e/media-stack.mjs (engine, UI and stand-in image provider) and
// ./media-lib.mjs (playwright-core, whose request routing stands in for the chat model).
//
// The chat proof: a person asks for the courtyard in chat, gets a program_run card,
// approves it, closes the chat, comes back to the same run with its image and print, and
// opens its graph. The engine here has no chat model, so one thing is a fixture: the
// reply that carries the card (contracts.md C2). The proposal on it, the approval, the
// run, the image and the print are the engine's; the image comes from the STAND-IN
// provider, so it is never evidence of real generation.
//
//   E2E_CHROMIUM=<chrome> node scripts/e2e/media-chat.mjs
import { provider, startStack } from './media-stack.mjs'

const stack = await startStack({
  name: 'media-chat',
  serverPort: 18382,
  uiPort: 3312,
})
const {
  ORIGIN,
  STAMP,
  answerTo,
  check,
  finish,
  node,
  open,
  readTool,
  rename,
  served,
  shot,
  startFrom,
} = await import('./media-lib.mjs')

const PROMPT = `Generate an image of a concrete courtyard as an editable print (${STAMP}).`

const page = await open()
// The graph the card stands for, and the request Theorem files for a person to approve.
await startFrom(page, 'Image to mixed artifact')
await rename(page, `stand-in ${STAMP} chat courtyard`)
await page.waitForURL(/program=/)
await page.waitForTimeout(2500)
const nodeId = new URL(page.url()).searchParams.get('program')
const graph = await readTool(page, 'programmable_graph', {
  action: 'load',
  node_id: nodeId,
})
const filed = await readTool(page, 'programmable_graph_apply', {
  action: 'request_approval',
  program: graph.program,
})
const { proposals } = await readTool(page, 'agency_proposals', { limit: 100 })
const proposal = proposals.find((row) => row.id === filed.proposal_id)

const card = page.locator('[data-slot="program-run"]')
const part = {
  type: 'program_run',
  partId: `part-${STAMP}`,
  nodeId,
  programId: graph.content_id,
  name: graph.program.name,
  state: 'awaiting_approval',
  proposalId: proposal.id,
  runId: null,
  outputs: [],
  effects: proposal.effects,
}
/** Whether the reply that carries the card had to be written here. */
let replyIsFixture = false

/** The server's own thread, with the reply it could not write added to it. */
await page.route('**/api/chat/v1/threads/*', async (route) => {
  if (route.request().method() !== 'GET' || !replyIsFixture)
    return route.continue()
  const response = await route.fetch()
  const body = await response.json()
  const asked = body.messages?.findLast((message) => message.role === 'user')
  if (!asked) return route.fulfill({ response })
  body.thread.pendingTurn = null
  body.messages.push({
    ...asked,
    messageId: `chatmsg_fixture_${STAMP}`,
    parentMessageId: asked.messageId,
    role: 'assistant',
    runId: `chatrun_fixture_${STAMP}`,
    createdAtMs: asked.createdAtMs + 1,
    parts: [
      { partId: part.partId, type: 'program_run', payload: part },
      { partId: 'done', type: 'completion', payload: { stopReason: 'stop' } },
    ],
  })
  return route.fulfill({ response, json: body })
})
const runPosts = []
page.on('request', (request) => {
  if (request.method() === 'POST' && request.url().endsWith('/program-runs'))
    runPosts.push(request.postDataJSON())
})

// Ask in real chat.
await page.goto(`${ORIGIN}/`, { waitUntil: 'commit' })
const composer = page.getByRole('textbox', { name: 'Message input' })
await composer.fill(PROMPT)
const sent = await answerTo(
  page,
  (response) =>
    response.request().method() === 'POST' &&
    response.url().endsWith('/messages'),
  () => composer.press('Enter'),
)
const replied =
  sent.status < 300 &&
  (await card
    .first()
    .waitFor({ timeout: 60_000 })
    .then(() => true)
    .catch(() => false))
await served(
  'the chat turn answers with a program_run card (C2)',
  replied,
  `the server answers ${sent.status}: ${(sent.body.detail ?? sent.body.title ?? 'no card').slice(0, 90)}`,
)
if (!replied) {
  replyIsFixture = true
  await page.reload({ waitUntil: 'commit' })
}
await card.first().waitFor()
const chat = page.url()
const approve = card.getByRole('button', { name: 'Approve and run' })
await approve.waitFor()
const quoted = (await card.innerText()).replace(/\s+/g, ' ')
check(
  'the card says what would be sent and waits for the person',
  quoted.includes(proposal.effects[0].endpointHost) &&
    quoted.includes('Not billed') &&
    quoted.includes('Nothing has been sent') &&
    runPosts.length === 0 &&
    provider.requests === 0,
)
await shot(page, '11-card-waiting')

await approve.click()
await card.locator('img').first().waitFor({ timeout: 120_000 })
const run = await card.getAttribute('data-run')
// The starter declares no outputs, so run_result names its sink: the print, which
// holds the generated picture (384 by 256).
const showsPrint = async () => {
  await page.waitForTimeout(1500)
  const drawn = await card
    .locator('img')
    .evaluateAll(
      (all) =>
        all.filter((i) => i.naturalWidth === 384 && i.naturalHeight === 256)
          .length,
    )
  return (
    drawn === 1 &&
    (await card.getByRole('button', { name: 'Edit' }).count()) === 1
  )
}
check(
  'one approval from the card starts one run and asks the provider once',
  Boolean(run) && runPosts.length === 1 && provider.requests === 1,
  `${runPosts.length} program-runs POST, ${provider.requests} provider requests`,
)
check('the card shows the print holding the image', await showsPrint())
await shot(page, '12-card-finished')

// Close the chat and come back.
await page.goto(`${ORIGIN}/canvas`, { waitUntil: 'commit' })
await page.getByTestId('rf__wrapper').waitFor()
await page.goto(chat, { waitUntil: 'commit' })
await card.first().waitFor({ timeout: 120_000 })
await card.locator('img').first().waitFor({ timeout: 120_000 })
check(
  'reopened, it is the same run and starts no other',
  (await card.getAttribute('data-run')) === run &&
    runPosts.length === 1 &&
    provider.requests === 1,
  `${await card.getAttribute('data-run')}`,
)
check('with the print and its image', await showsPrint())
await shot(page, '13-reopened')

await card.getByRole('button', { name: 'Open graph' }).click()
await node(page, 'generate').waitFor({ timeout: 120_000 })
check(
  'Open graph opens the card’s own graph',
  new URL(page.url()).searchParams.get('program') === nodeId &&
    (await node(page, 'generate')
      .getByRole('textbox', { name: 'Prompt' })
      .inputValue()) !== '',
)
await shot(page, '14-open-graph')

console.log(
  `answered by a fixture: ${replyIsFixture ? 'the chat reply' : 'nothing'}`,
)
stack.finished()
await finish()
