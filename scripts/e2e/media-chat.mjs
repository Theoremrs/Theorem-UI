// SOURCING: scripts/e2e/media-lib.mjs (playwright-core, whose request routing stands in
// for what the server cannot answer yet).
//
// The chat proof: a person asks for the courtyard in chat, gets a program_run card,
// approves it, closes the chat, comes back to the same run with its image and print, and
// opens its graph. Every step is first asked of the server. Where it cannot answer
// (contracts.md C2, C3, C5), the line reads GAP and a fixture stands in for that one
// answer, so the rest of the path is still driven. A line marked (fixture) proves the
// app only. The graph, the picture's bytes and the print are real either way.
//
//   UI_ORIGIN=http://127.0.0.1:3310 E2E_CHROMIUM=<chrome> node scripts/e2e/media-chat.mjs
//
// Once the server can generate, this sends a chat turn to a model and one paid image on
// approval: it stops unless ALLOW_SPEND=1.
import {
  ORIGIN,
  STAMP,
  answerTo,
  buildPrintGraph,
  check,
  finish,
  node,
  open,
  panel,
  readTool,
  rename,
  runToEnd,
  served,
  shot,
  startFrom,
  upload,
} from './media-lib.mjs'

const PRINT = `mixed:chat-${STAMP}`
const PROMPT = `Generate an image of a concrete courtyard as an editable print (${STAMP}).`
const RUN = `run-fixture-${STAMP}`
/** Which answers a fixture had to give, so no line claims more than it saw. */
const stood = new Set()
const marked = (name, step) => (stood.has(step) ? `${name} (fixture)` : name)

const page = await open()
await page.goto(`${ORIGIN}/canvas`, { waitUntil: 'commit' })
const { catalog } = await readTool(page, 'programmable_graph', {
  action: 'catalog',
})
const provider = catalog.entries.find(
  (entry) => entry.id === 'theorem.media.image_generate',
)?.availability?.state
if (provider === 'executable' && process.env.ALLOW_SPEND !== '1') {
  console.log(
    'This server can generate images: running this would spend. Set ALLOW_SPEND=1 to do it.',
  )
  process.exit(2)
}

// A real picture and print, from a run that needs no provider.
await buildPrintGraph(page, `smoke ${STAMP} chat picture`)
await upload(page, node(page, 'image'), 'png')
const own = node(page, 'compose-mixed-artifact').getByRole('textbox', {
  name: 'Artifact ID (optional)',
})
await own.fill(PRINT)
await own.press('Tab')
await page.waitForTimeout(2000)
await runToEnd(page)
const digest = await panel(page)
  .locator('details dl div')
  .evaluateAll(
    (rows) =>
      rows
        .map((row) => [...row.children].map((cell) => cell.textContent))
        .find(([label]) => label === 'Digest')?.[1],
  )
const assetId = `asset:${digest}`

// The graph the card stands for.
await startFrom(page, 'Image to mixed artifact')
await rename(page, `smoke ${STAMP} chat courtyard`)
await page.waitForURL(/program=/)
await page.waitForTimeout(2500)
const nodeId = new URL(page.url()).searchParams.get('program')
const loadGraph = () =>
  readTool(page, 'programmable_graph', { action: 'load', node_id: nodeId })
const graph = await loadGraph()

const card = page.locator('[data-slot="program-run"]')
const part = {
  type: 'program_run',
  partId: `part-${STAMP}`,
  nodeId,
  programId: graph.content_id,
  name: graph.program.name,
  state: 'awaiting_approval',
  proposalId: `proposal-${STAMP}`,
  runId: null,
  outputs: [],
  effects: [
    {
      nodeId: 'generate',
      operation: 'theorem.media.image_generate',
      modelId: 'google/gemini-2.5-flash-image',
      endpointHost: 'openrouter.ai',
      outputCount: 1,
      inputs: [],
      maxCostMicroUsd: 40_000,
      billable: true,
    },
  ],
}
const json = (body, status = 200) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
})
const tool = (result) => json({ ok: true, result: { ok: true, result } })

/** The server's own thread, with the reply it could not write added to it. */
await page.route('**/api/chat/v1/threads/*', async (route) => {
  if (route.request().method() !== 'GET' || !stood.has('reply'))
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
/** The server is asked; the fixture answers only where it could not. */
const orFixture = (step, fixture) => async (route) => {
  const response = await route.fetch()
  if (response.ok()) return route.fulfill({ response })
  stood.add(step)
  return route.fulfill(fixture())
}
await page.route(
  '**/api/environment/v1/program-approvals',
  orFixture('approval', () =>
    json({
      approval_receipt_id: `receipt-${STAMP}`,
      proposal_id: part.proposalId,
    }),
  ),
)
const started = () =>
  json(
    {
      run_id: RUN,
      started: true,
      events_url: `/api/environment/v1/runs/${RUN}/program-events/stream`,
    },
    202,
  )
await page.route('**/api/environment/v1/program-runs', async (route) => {
  // The server admits a run and then refuses a receipt it never issued, so a run
  // approved by the fixture is the fixture's too, and is not sent.
  if (!stood.has('approval')) return orFixture('run', started)(route)
  stood.add('run')
  return route.fulfill(started())
})
await page.route(`**/runs/${RUN}/program-events/stream*`, (route) =>
  route.fulfill({
    status: 200,
    contentType: 'text/event-stream',
    body: `data: ${JSON.stringify({ settlement: { status: 'finished' } })}\n\n`,
  }),
)
const outputs = [
  {
    name: 'generate',
    nodeId: 'generate',
    port: 'asset',
    kind: 'media',
    value: { assetId, mediaType: 'image/png' },
  },
  {
    name: 'artifact',
    nodeId: 'artifact',
    port: 'mixed_artifact',
    kind: 'mixed_artifact',
    value: {
      artifactId: PRINT,
      revision: 1,
      title: 'Visual study artifact',
    },
  },
]
await page.route(
  '**/api/environment/v1/tools/programmable_graph/call',
  async (route) => {
    const asked = route.request().postDataJSON()
    if (asked.action === 'run_result' && asked.run_id === RUN) {
      stood.add('result')
      return route.fulfill(
        tool({
          run_id: RUN,
          program_id: graph.content_id,
          status: 'finished',
          outputs,
        }),
      )
    }
    // A server that keeps no latest_run: the fixture's run is added to what it holds.
    if (
      asked.action === 'load' &&
      asked.node_id === nodeId &&
      stood.has('run')
    ) {
      stood.add('latest_run')
      return route.fulfill(
        tool({
          ...graph,
          latest_run: {
            run_id: RUN,
            program_id: graph.content_id,
            started_at_ms: 1,
          },
        }),
      )
    }
    return route.continue()
  },
)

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
  stood.add('reply')
  await page.reload({ waitUntil: 'commit' })
}
await card.first().waitFor()
const chat = page.url()
const approve = card.getByRole('button', { name: 'Approve and run' })
await approve.waitFor()
const quoted = (await card.innerText()).replace(/\s+/g, ' ')
check(
  marked('the card says what would be sent and waits for the person', 'reply'),
  quoted.includes('openrouter.ai') &&
    quoted.includes('$0.04') &&
    quoted.includes('Nothing has been sent') &&
    runPosts.length === 0,
)
await shot(page, '11-card-waiting')

await approve.click()
await card.locator('img').first().waitFor({ timeout: 120_000 })
await served(
  'a person approves from the card (C3)',
  !stood.has('approval'),
  'there is no approval route: no paid run can be approved',
)
await served(
  'the approved run starts and reports its results (C5)',
  !stood.has('run') && !stood.has('result'),
  'the server cannot start this run or read its results',
)
check(
  marked('one approval sends one program-runs POST', 'run'),
  runPosts.length === 1,
)
const run = await card.getAttribute('data-run')
const pictures = async () => {
  await page.waitForTimeout(1500)
  return card
    .locator('img')
    .evaluateAll((all) => all.filter((img) => img.naturalWidth > 0).length)
}
check(
  marked('the card shows the image and the print', 'result'),
  (await pictures()) >= 2 &&
    (await card.getByRole('button', { name: 'Edit' }).count()) === 1,
)
await shot(page, '12-card-finished')

// Close the chat and come back.
await page.goto(`${ORIGIN}/canvas`, { waitUntil: 'commit' })
await page.getByTestId('rf__wrapper').waitFor()
await page.goto(chat, { waitUntil: 'commit' })
await card.first().waitFor({ timeout: 120_000 })
await card.locator('img').first().waitFor({ timeout: 120_000 })
await served(
  'the chat finds the same run when reopened (latest_run)',
  !stood.has('latest_run'),
  'the graph keeps no record of its run, so the card would ask to approve again',
)
check(
  marked('reopened, it is the same run and starts no other', 'latest_run'),
  (await card.getAttribute('data-run')) === run && runPosts.length === 1,
  `${await card.getAttribute('data-run')}`,
)
check(marked('with the image and the print', 'result'), (await pictures()) >= 2)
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

console.log(`\nanswered by a fixture: ${[...stood].join(', ') || 'nothing'}`)
await finish()
