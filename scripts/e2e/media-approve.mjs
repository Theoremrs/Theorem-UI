// SOURCING: scripts/e2e/media-lib.mjs (playwright-core), node:http for the provider and
// node:zlib for its PNG. Nothing here reaches past 127.0.0.1.
//
// Approve, run and settle against a real engine whose image provider is a STAND-IN served
// by this script: it is never evidence of real generation. The script starts its own
// engine (a throwaway data directory and an environment holding nothing of yours) and its
// own UI, and stops both.
//
//   E2E_CHROMIUM=<chrome> THEOREM_SERVER=<binary> node scripts/e2e/media-approve.mjs
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, openSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'

const say = console.log
console.log = (...words) => say('stand-in provider |', ...words)

const SERVER_PORT = Number(process.env.SERVER_PORT ?? 18381)
const UI_PORT = Number(process.env.UI_PORT ?? 3311)
const binary = resolve(
  process.env.THEOREM_SERVER ?? '../demo/rustyred-thg-server-4383547d',
)
process.env.UI_ORIGIN = `http://127.0.0.1:${UI_PORT}`

/** An image of this script's own: a yellow disc on a green ground. */
function picture(width, height) {
  const rows = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const inside = (x - width / 3) ** 2 + (y - height / 3) ** 2 < 900
      rows.set(
        inside ? [240, 200, 40] : [40, 120, 90],
        y * (width * 3 + 1) + 1 + x * 3,
      )
    }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const framed = Buffer.alloc(body.length + 8)
    framed.writeUInt32BE(data.length, 0)
    body.copy(framed, 4)
    framed.writeUInt32BE(crc32(body), body.length + 4)
    return framed
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/** The stand-in provider. `mode` is how it answers the next request. */
const provider = { mode: 'image', requests: 0, held: [] }
const png = picture(384, 256).toString('base64')
const answerImage = (response, cost) => {
  response.writeHead(200, { 'content-type': 'application/json' })
  response.end(
    JSON.stringify({
      id: `gen-standin-${provider.requests}`,
      choices: [
        {
          finish_reason: 'stop',
          message: {
            images: [{ image_url: { url: `data:image/png;base64,${png}` } }],
          },
        },
      ],
      ...(cost && { usage: { cost: 0.012 } }),
    }),
  )
}
const listener = createServer((request, response) => {
  request.resume()
  request.on('end', () => {
    // An invoice it never has: a cost the answer omits stays unstated.
    if (request.method !== 'POST') return response.writeHead(404).end()
    provider.requests += 1
    if (provider.mode === 'hold') return provider.held.push(response)
    if (provider.mode === 'refuse') {
      response.writeHead(200, { 'content-type': 'application/json' })
      return response.end(
        JSON.stringify({
          id: `gen-standin-${provider.requests}`,
          choices: [{ finish_reason: 'content_filter', message: {} }],
          usage: { cost: 0 },
        }),
      )
    }
    answerImage(response, provider.mode !== 'nocost')
  })
})
await new Promise((done) => listener.listen(0, '127.0.0.1', done))

const home = mkdtempSync(join(tmpdir(), 'media-approve-'))
for (const name of ['data', 'home', 'ui-home', 'tmp'])
  mkdirSync(join(home, name))
const token = `standin-${randomUUID()}`
const children = []
const start = (name, command, args, env) => {
  const log = openSync(join(home, `${name}.log`), 'w')
  const child = spawn(command, args, { env, stdio: ['ignore', log, log] })
  children.push(child)
  return child
}
let done = false
process.on('exit', (code) => {
  // Both are throwaways, and neither may still be writing when its data goes.
  for (const child of children) child.kill('SIGKILL')
  // A failed run keeps its server and UI logs.
  if (done && code === 0)
    rmSync(home, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    })
  else say(`stand-in provider | logs kept in ${home}`)
})
const answering = async (url) => {
  for (let i = 0; i < 240; i++) {
    if (await fetch(url).catch(() => undefined)) return
    await new Promise((again) => setTimeout(again, 500))
  }
  throw new Error(`nothing answers at ${url}; see ${home}`)
}

start('server', binary, [], {
  PATH: '/usr/bin:/bin',
  HOME: join(home, 'home'),
  TMPDIR: join(home, 'tmp'),
  RUST_LOG: 'warn',
  RUSTY_RED_HOST: '127.0.0.1',
  RUSTY_RED_PORT: String(SERVER_PORT),
  RUSTY_RED_DATA_DIR: join(home, 'data'),
  RUSTY_RED_REQUIRE_AUTH: 'true',
  RUSTY_RED_API_TOKENS: `${token}=tenant:media-approve|tenant:read|tenant:write|graph:read|graph:write|models:invoke`,
  THEOREM_IMAGE_ENDPOINT: `http://127.0.0.1:${listener.address().port}/api/v1/chat/completions`,
  THEOREM_IMAGE_API_KEY: 'test-key',
})
await answering(`http://127.0.0.1:${SERVER_PORT}/`)
start(
  'ui',
  process.execPath,
  [
    'node_modules/vite/bin/vite.js',
    'dev',
    '--host',
    '127.0.0.1',
    '--port',
    String(UI_PORT),
    '--strictPort',
  ],
  {
    PATH: process.env.PATH,
    HOME: join(home, 'ui-home'),
    TMPDIR: join(home, 'tmp'),
    THEOREM_API_URL: `http://127.0.0.1:${SERVER_PORT}`,
    THEOREM_API_TOKEN: token,
  },
)
await answering(`${process.env.UI_ORIGIN}/`)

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
await page.waitForURL(/program=/)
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
say(
  `stand-in provider | quote: ${(await quote().first().innerText()).replace(/\n/g, ' / ')}`,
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
check(
  'the image and the print appear',
  results.includes('Generate') && results.includes('revision'),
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
say(
  `stand-in provider | after Cancel, connection still held: ${running ? 'the run is still going' : 'the run has ended'}; ${await held(started.body.run_id)}`,
)
say(
  `stand-in provider | the Run section reads: ${shownWhileHeld.slice(0, 200)}`,
)
await shot(page, 'a4-cancel-held')
for (const response of provider.held.splice(0)) answerImage(response, true)
await ran()
const cancelled = await panelText(page)
say(
  `stand-in provider | after the provider answered: ${await held(started.body.run_id)}`,
)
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
const refused = await panelText(page)
check(
  'a policy refusal is shown as one',
  /polic/i.test(refused),
  refused.match(/[^.]*polic[^.]*/i)?.[0] ?? '',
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
say(
  `stand-in provider | an answer without a cost: ${await held(costless.body.run_id)}`,
)
say(`stand-in provider | ${provider.requests} provider requests in all`)

done = true
await finish()
