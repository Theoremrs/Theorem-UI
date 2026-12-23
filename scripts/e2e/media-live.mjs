// SOURCING: scripts/e2e/media-stack.mjs (engine and UI), ./media-guard.mjs (the cap check,
// redaction and the outbound proxy) and ./media-lib.mjs (playwright-core); the steps are
// media-chat.mjs's.
//
// The courtyard through real providers, once: one real chat turn and one generated image
// through OpenRouter, with a hard cap on what they may cost. It does what media-chat.mjs
// does: ask in chat, read the card, approve as the person, close and reopen to the same
// run finished, open its graph, crop, and put the same image in a second slot. No picture
// is sent. Every step but the paid ones is rehearsed by --dry-run.
//
//   --dry-run   the whole flow against the stand-ins (media-stack.mjs's loopback image
//               provider and scripted chat model). The proxy allows nothing outside this
//               machine and the cap check is skipped. Nothing is spent.
//   --live      the real thing. Reads the key from the file OPENROUTER_KEY_FILE names
//               (one line, mode 0600) and puts it into the engine's environment and into
//               no other process's. Before the engine starts it asks OpenRouter for the
//               key's own limit (free) and goes on only if that limit is a cap of its
//               own: a number no larger than $0.50, never resetting, with no more than
//               $0.50 left. After the run it asks again: `usage` after less `usage`
//               before is the authoritative spend.
//
//   E2E_CHROMIUM=<chrome> THEOREM_SERVER=<engine> node scripts/e2e/media-live.mjs --dry-run
//   E2E_CHROMIUM=<chrome> THEOREM_SERVER=<engine> OPENROUTER_KEY_FILE=<file> \
//     node scripts/e2e/media-live.mjs --live
//
//   LIVE_CHAT_MODEL            the chat model, default thinkingmachines/inkling
//   LIVE_IMAGE_MODEL           the image model the request names, default google/gemini-2.5-flash-image
//   LIVE_MAX_CHAT_REQUESTS     the guard's chat cap, default 8
//   LIVE_EVIDENCE_DIR          where the evidence goes, default under ~/.theorem/e2e/live/
//   LIVE_TURN_TIMEOUT_MS       how long the chat turn and the run may take, default 240000
//
// One attempt. A state this script cannot read (a timeout after the image request was sent,
// a provider error) stops it: nothing is retried, and what is known is written down.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DATA_DIR } from './config.mjs'
import {
  CAP_USD,
  capVerdict,
  createGuard,
  keyFigures,
  readKey,
  readKeyFile,
  redactor,
} from './media-guard.mjs'

const DRY = process.argv.includes('--dry-run')
const LIVE = process.argv.includes('--live')
if (DRY === LIVE) {
  console.error(
    'say which: --dry-run (stand-ins, spends nothing) or --live (real providers, up to $0.50)',
  )
  process.exit(2)
}
const CHAT_MODEL = process.env.LIVE_CHAT_MODEL ?? 'thinkingmachines/inkling'
const IMAGE_MODEL =
  process.env.LIVE_IMAGE_MODEL ?? 'google/gemini-2.5-flash-image'
const MAX_CHAT = Number(process.env.LIVE_MAX_CHAT_REQUESTS ?? 8)
const TURN_MS = Number(process.env.LIVE_TURN_TIMEOUT_MS ?? 240_000)
const STAMP = Date.now().toString(36)
const EVIDENCE =
  process.env.LIVE_EVIDENCE_DIR ??
  join(DATA_DIR, 'live', `${DRY ? 'dry' : 'live'}-${STAMP}`)
mkdirSync(join(EVIDENCE, 'shots'), { recursive: true })
process.env.SHOTS = join(EVIDENCE, 'shots')

// Nothing this script prints or writes may carry the key.
let redact = redactor(undefined)
for (const method of ['log', 'error', 'warn']) {
  const write = console[method].bind(console)
  console[method] = (...words) => write(...words.map((word) => redact(word)))
}
const write = (name, value) =>
  writeFileSync(
    join(EVIDENCE, name),
    redact(typeof value === 'string' ? value : JSON.stringify(value, null, 2)) +
      '\n',
  )

const say = (line) => console.log(`media-live | ${line}`)
const abort = (why, code = 2) => {
  console.error(`media-live | ${why}`)
  process.exit(code)
}

// The key, and the cap that makes spending it safe, before anything starts.
let key
let before
if (LIVE) {
  try {
    key = readKeyFile(process.env.OPENROUTER_KEY_FILE)
  } catch (error) {
    abort(error.message)
  }
  redact = redactor(key)
  if (!Number.isInteger(MAX_CHAT) || MAX_CHAT < 1)
    abort('LIVE_MAX_CHAT_REQUESTS must be a whole number of at least 1')
  let data
  try {
    data = await readKey(key)
  } catch (error) {
    abort(
      `cap not enforceable: the key's limit could not be read (${error.message}). Nothing was spent.`,
    )
  }
  const verdict = capVerdict(data)
  if (!verdict.ok)
    abort(
      `cap not enforceable: ${verdict.problems.join('; ')}. Set a $${CAP_USD} limit that never resets on this key at OpenRouter. Nothing was spent.`,
    )
  before = keyFigures(data)
  write('key-before.json', before)
  say(
    "note: the engine sends its image request directly, not through the proxy (its HTTP client reads no proxy settings; a dry run measures it). The proxy counts chat tunnels and directory reads; the image is bounded by one approval, the quote's ceiling and the key's own limit, and counted by the engine's records.",
  )
  say(
    `cap enforced by the key itself: limit $${before.limit}, used $${before.usage}, $${before.limit_remaining} left, never resetting`,
  )
} else {
  say(
    'dry run: stand-in providers, the proxy allows nothing outside this machine, the cap check is skipped',
  )
}

// The engine's outbound goes through this proxy.
const loopback = (host) => host === '127.0.0.1' || host === 'localhost'
const guard = createGuard({
  allowed: LIVE
    ? (host, port) => host === 'openrouter.ai' && port === 443
    : (host) => loopback(host),
  maxChat: MAX_CHAT,
  say,
})
const proxy = await guard.listen()

const { chatModel, provider, startStack, turnedAway } =
  await import('./media-stack.mjs')
const stack = await startStack({
  name: 'media-live',
  serverPort: 18383,
  uiPort: 3313,
  chat: true,
  outbound: {
    proxy,
    // In a dry run the stand-ins are reached as `localhost`, so they go through the proxy
    // like any other host and what it can see of the engine is measured.
    host: 'localhost',
    noProxy: LIVE ? '127.0.0.1,localhost' : '127.0.0.1',
    live: LIVE
      ? {
          env: { OPENROUTER_API_KEY: key },
          chat: {
            provider: 'openrouter',
            model_id: CHAT_MODEL,
            endpoint: 'https://openrouter.ai/api/v1',
            credential_ref: 'env:OPENROUTER_API_KEY',
          },
          chatModel: `openrouter/${CHAT_MODEL}`,
        }
      : undefined,
  },
})
const lib = await import('./media-lib.mjs')
const { ORIGIN, answerTo, check, finish, node, open, panel, readTool, shot } =
  lib

const ASK = 'Make a warm afternoon photograph of a concrete courtyard.'
const BOTH = `${ASK} Return the image and an editable print.`

let page
let card
let approve
let run
let quote
const runPosts = []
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

/** Pictures in the holder that loaded; in a dry run, the ones the stand-in drew. */
const drawn = (holder) =>
  holder
    .locator('img')
    .evaluateAll(
      (all, standIn) =>
        all.filter((image) =>
          standIn
            ? image.naturalWidth === 384 && image.naturalHeight === 256
            : image.complete && image.naturalWidth > 0,
        ).length,
      DRY,
    )

/** The key endpoint again, and what the whole run cost by it. */
async function settleSpend(reason) {
  if (!LIVE) return undefined
  let after
  try {
    after = keyFigures(await readKey(key))
  } catch (error) {
    say(
      `the key endpoint could not be read after the run (${error.message}): read it by hand`,
    )
    return undefined
  }
  write('key-after.json', after)
  const spent = +(after.usage - before.usage).toFixed(6)
  say(
    `actual spend = $${spent} (usage_after ${after.usage} - usage_before ${before.usage}); the cap is $${CAP_USD}`,
  )
  if (spent > CAP_USD) say(`WARNING: spend is above the $${CAP_USD} approved`)
  return { before, after, spentUsd: spent, reason }
}

/** What the engine itself recorded of the run: the effect, its quote and its settlement. */
async function engineRecords() {
  const records = {}
  const reader = await open().catch(() => undefined)
  const where = reader ?? page
  if (reader) await where.goto(`${ORIGIN}/`, { waitUntil: 'commit' })
  const read = (name, args) =>
    readTool(where, name, args).catch((error) => ({
      unreadable: String(error).slice(0, 200),
    }))
  records.proposals = await read('agency_proposals', { limit: 100 })
  if (run) {
    records.result = await read('programmable_graph', {
      action: 'run_result',
      run_id: run,
    })
    records.receipt = await read('programmable_graph', {
      action: 'run_receipt',
      run_id: run,
    })
  }
  await reader?.close().catch(() => {})
  return records
}

/** Every figure called `cost` in a record, wherever it sits: what providers said they charged. */
const costsIn = (value, found = []) => {
  if (value && typeof value === 'object')
    for (const [name, inner] of Object.entries(value)) {
      if (name === 'cost' && typeof inner === 'number') found.push(inner)
      else costsIn(inner, found)
    }
  return found
}

let spend
let stopped = false
/** The state is not one to go on from: write what is known, spend nothing more, exit. */
async function stopHere(reason) {
  if (stopped) return
  stopped = true
  say(`STOPPED, nothing will be retried: ${reason}`)
  // What the person would have seen.
  const seen = await page
    ?.evaluate(() => document.body.innerText.slice(0, 1500))
    .catch(() => undefined)
  await page
    ?.screenshot({ path: join(EVIDENCE, 'shots', 'stopped.png') })
    .catch(() => {})
  const records = await engineRecords().catch(() => ({}))
  write('stopped.json', {
    pageText: seen,
    reason: String(reason),
    run,
    runPosts: runPosts.length,
    guard: guard.seen,
    standIns: DRY
      ? {
          imageRequests: provider.requests,
          chatRequests: chatModel.requests.length,
        }
      : undefined,
    records,
  })
  spend = await settleSpend('stopped')
  if (spend) write('spend.json', spend)
  stack.finished()
  await guard.stop()
  process.exit(3)
}
process.on('unhandledRejection', (error) => stopHere(error?.stack ?? error))

async function main() {
  await browse()
  /** Waits for the run on the card to end, finished or not, and its pictures to load. */
  const ended = async () => {
    const outcome = await Promise.race([
      card
        .getByText('finished', { exact: true })
        .waitFor({ timeout: TURN_MS })
        .then(() => 'finished'),
      card
        .getByText('failed', { exact: true })
        .waitFor({ timeout: TURN_MS })
        .then(() => 'failed'),
    ])
    if (outcome === 'failed') throw new Error('the run on the card failed')
    await card.locator('img').first().waitFor({ timeout: TURN_MS })
    await page.waitForTimeout(1500)
  }

  // Ask in real chat.
  guard.phase('chat-turn')
  await page.goto(`${ORIGIN}/`, { waitUntil: 'commit' })
  const composer = page.getByRole('textbox', { name: 'Message input' })
  // The first load of a cold dev server is slow; nothing has been spent yet.
  await composer.waitFor({ timeout: 240_000 })
  await composer.fill(BOTH)
  const sent = await answerTo(
    page,
    (response) =>
      response.request().method() === 'POST' &&
      response.url().endsWith('/messages'),
    () => composer.press('Enter'),
  )
  say(`the message was answered ${sent.status}`)
  await card.first().waitFor({ timeout: TURN_MS })
  await approve.waitFor()
  await page.waitForFunction(() =>
    [...document.querySelectorAll('[data-slot="program-run"] button')].some(
      (button) => button.textContent === 'Approve and run' && !button.disabled,
    ),
  )
  const chat = page.url()
  const quoted = (await card.innerText()).replace(/\s+/g, ' ')
  write('card-waiting.txt', quoted)
  check(
    'the card says what would be sent: a courtyard prompt, the image model and a price',
    /courtyard/i.test(quoted) &&
      quoted.includes(IMAGE_MODEL) &&
      (DRY ? quoted.includes('Not billed') : !quoted.includes('Not billed')),
    quoted.slice(0, 260),
  )
  check(
    'and nothing is sent until the person approves',
    quoted.includes('Nothing has been sent') &&
      runPosts.length === 0 &&
      provider.requests === 0 &&
      guard.seen.image === 0,
    `${runPosts.length} runs started, ${guard.seen.image} image requests seen`,
  )
  await shot(page, '11-card-waiting')

  // The engine's own quote, read before the person approves: it must name the real provider
  // and a price ceiling inside what is left of the cap, or nothing is approved.
  const asked = await readTool(page, 'agency_proposals', { limit: 100 })
  const proposal = (asked.proposals ?? []).find((row) =>
    row.effects?.some((effect) => effect.operation?.endsWith('image_generate')),
  )
  quote = proposal?.effects?.find((effect) =>
    effect.operation?.endsWith('image_generate'),
  )
  write('quote.json', { proposalId: proposal?.id, quote })
  const left = LIVE ? Math.floor(before.limit_remaining * 1e6) : 0
  const quoteOk = LIVE
    ? quote?.billable === true &&
      /^openrouter\.ai(:443)?$/.test(quote.endpointHost) &&
      Number.isInteger(quote.maxCostMicroUsd) &&
      quote.maxCostMicroUsd <= left
    : quote?.billable === false &&
      String(quote?.endpointHost).startsWith('localhost:')
  check(
    LIVE
      ? `the quote is billable at openrouter.ai with a ceiling of at most the ${left} micro-USD left`
      : 'the quote is for the stand-in, not billed',
    quoteOk,
    `${quote?.endpointHost} billable=${quote?.billable} ceiling=${quote?.maxCostMicroUsd}`,
  )
  if (!quoteOk)
    throw new Error('the quote is not one to approve; nothing was approved')

  // Approve as the person, and close the tab as soon as the start is accepted. From here
  // on money may be spent, and nothing is retried.
  guard.phase('image-run')
  say('approving: this is the one paid image request')
  const started = page.waitForResponse((response) =>
    response.url().endsWith('/program-runs'),
  )
  await approve.click()
  const startAnswer = await started
  run = (await startAnswer.json()).run_id
  say(`the run was started: ${startAnswer.status()} ${run}`)
  await page.close()
  await browse()
  await page.goto(chat, { waitUntil: 'commit' })
  await card.first().waitFor({ timeout: TURN_MS })
  guard.phase('reopened')
  await ended()
  check(
    'closed and reopened, the card shows the same run, finished',
    (await card.getByText('finished', { exact: true }).count()) > 0 &&
      (await card.getAttribute('data-run')) === run &&
      runPosts.length === 1,
    `${runPosts.length} program-runs POST`,
  )
  const pictures = await drawn(card)
  check(
    'with the image and the editable print',
    pictures >= 2 &&
      (await card.getByRole('button', { name: 'Edit' }).count()) === 1,
    `${pictures} pictures`,
  )
  await shot(page, '12-card-finished')

  // What the engine recorded, now the run is over and before anything else is done.
  const records = await engineRecords()
  write('engine-records.json', records)
  const effects = records.result?.effects ?? []
  check(
    'the engine recorded one effect attempt for the run, settled',
    effects.length === 1 &&
      effects[0].state !== undefined &&
      Number.isInteger(effects[0].reservedMicroUsd),
    JSON.stringify(effects).slice(0, 300),
  )

  // Its graph: change the crop, put the image in a second slot.
  guard.phase('graph-edit')
  await card.getByRole('button', { name: 'Open graph' }).click()
  await node(page, 'generate').waitFor({ timeout: TURN_MS })
  await page.getByRole('tab', { name: 'Run' }).click()
  await panel(page).locator('img').first().waitFor({ timeout: TURN_MS })
  await page.waitForTimeout(1500)
  check(
    'Open graph shows the graph and the run’s results',
    (await drawn(panel(page))) >= 2,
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
    JSON.stringify(
      cropped.body.artifact?.mediaSlots?.hero?.crop ?? cropped.body,
    ).slice(0, 200),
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

  // The same image, with no second generation: by the engine's records and the run starts.
  const after = await engineRecords()
  write('engine-records-after-edit.json', after)
  check(
    'all of that made one image: one run started, one effect attempt, no second effect',
    runPosts.length === 1 && (after.result?.effects ?? []).length === 1,
    `${runPosts.length} run starts, ${(after.result?.effects ?? []).length} effect attempts`,
  )
  if (DRY)
    check(
      'and the stand-in provider was asked once',
      provider.requests === 1,
      `${provider.requests} image requests`,
    )

  // What the guard could see of the engine's outbound. A plain-HTTP request is seen whole;
  // a TLS tunnel is only a target. The engine's own records and the key are the count.
  guard.phase('done')
  const thread = await page.evaluate(async (path) => {
    const id = decodeURIComponent(path.split('/c/')[1] ?? '')
    const answer = await fetch(`/api/chat/v1/threads/${encodeURIComponent(id)}`)
    return answer.ok ? answer.json() : { unreadable: answer.status }
  }, new URL(chat).pathname)
  write('thread.json', thread)
  const reported = [
    ...costsIn(thread),
    ...costsIn(after.result),
    ...costsIn(after.receipt),
  ]
  const seen = guard.seen
  const visibility = {
    guard: {
      directory: seen.directory,
      chat: seen.chat,
      image: seen.image,
      tunnels: seen.tunnels,
      refused: seen.refused,
    },
    standIns: DRY
      ? {
          imageRequests: provider.requests,
          chatRequests: chatModel.requests.length,
        }
      : undefined,
    imagePathThroughProxy: DRY ? seen.image === provider.requests : undefined,
    refusedAtTheEngineOutbound: [...turnedAway],
  }
  write('guard.json', { ...visibility, log: seen.log })
  say(
    `the guard saw ${seen.chat} chat, ${seen.image} image and ${seen.directory} directory requests and ${seen.tunnels} tunnels`,
  )
  if (DRY)
    say(
      provider.requests === seen.image
        ? 'the engine sent its image request through the proxy'
        : `WARNING: the engine sent its image request WITHOUT the proxy (stand-in provider saw ${provider.requests}, the guard ${seen.image}): the proxy cannot count or refuse the paid request, the engine's records and the key are the count`,
    )
  // Live, the engine may ask for openrouter.ai:443 and nothing else, so nothing is refused.
  // In a dry run it asks for the same directory and is turned away, which is the guard
  // working; what must never be refused there is a stand-in.
  check(
    DRY
      ? 'the proxy turned away only hosts outside this machine, and no stand-in'
      : 'nothing but openrouter.ai:443 was asked of the proxy',
    DRY
      ? seen.refused.every(
          (entry) => !/(127\.0\.0\.1|localhost)/.test(entry.what),
        )
      : seen.refused.length === 0,
    seen.refused.map((entry) => entry.what).join(', ') || 'nothing refused',
  )
  if (LIVE)
    check(
      'the guard stayed inside its caps',
      seen.image <= 1 && seen.chat <= MAX_CHAT,
      `chat ${seen.chat}/${MAX_CHAT}, image ${seen.image}/1`,
    )

  spend = await settleSpend('finished')
  const charged = (after.result?.effects ?? []).map((effect) => ({
    reservedMicroUsd: effect.reservedMicroUsd,
    actualCostMicroUsd: effect.actualCostMicroUsd,
    state: effect.state,
    outcome: effect.outcome,
  }))
  write('spend.json', {
    mode: DRY ? 'dry-run' : 'live',
    capUsd: CAP_USD,
    keyBefore: before,
    keyAfter: spend?.after,
    actualSpendUsd: spend?.spentUsd ?? 0,
    quote: {
      ceilingMicroUsd: quote?.maxCostMicroUsd,
      billable: quote?.billable,
    },
    engineEffects: charged,
    providerReportedCostsUsd: reported,
    guardRequests: {
      chat: seen.chat,
      image: seen.image,
      directory: seen.directory,
      tunnels: seen.tunnels,
    },
  })
  if (LIVE)
    check(
      'the key says the run stayed inside the cap',
      spend !== undefined && spend.spentUsd <= CAP_USD,
      `$${spend?.spentUsd} spent`,
    )
  else say('actual spend = $0 (dry run)')

  // Nothing leaves in the evidence that is the key: scan what was written.
  if (LIVE) {
    const leaks = readdirSync(EVIDENCE)
      .filter((name) => /\.(json|txt)$/.test(name))
      .filter((name) =>
        readFileSync(join(EVIDENCE, name), 'utf8').includes(key),
      )
    check('no evidence file holds the key', leaks.length === 0, leaks.join(' '))
  }
  say(`evidence in ${EVIDENCE}`)
}

try {
  await main()
} catch (error) {
  await stopHere(error?.stack ?? error)
}
stack.finished()
await guard.stop()
await finish()
