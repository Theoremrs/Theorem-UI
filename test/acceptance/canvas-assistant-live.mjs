#!/usr/bin/env node
// Drives the real app against a real server in headless Chromium: a person
// makes an input on a canvas, selects it, and asks the chat box for a step
// after it. The assistant's change has to show on the open canvas without a
// reload, be one undo, and be what the server holds.
//
// The model is a stand-in this script serves itself, so the check needs no
// key: it answers a message sent from a canvas with one program that reads the
// canvas, looks up a kind of node, adds it after the selected node and runs
// it. Everything between the chat box and the canvas owner is real.
//
//   node test/acceptance/canvas-assistant-live.mjs [outDir]
//   CANVAS_UI_URL=http://127.0.0.1:3111   a dev server pointed at the server
//   CANVAS_MODEL_PORT=8491                where the stand-in model listens
//
// Start the server with a model list that names the stand-in, for example
//   THEOREM_MODELS_JSON=<file> FIXTURE_API_KEY=anything THEOREM_DISABLE_KEYCHAIN=1
// where the file is what `modelsJson()` below prints with `--models`.
//
// To try a real model instead, give a key and the same server setup:
//   CANVAS_REAL_MODEL_KEY_FILE=<file holding the key>   (or CANVAS_REAL_MODEL_KEY)
//   CANVAS_REAL_MODEL_URL=https://openrouter.ai/api/v1/chat/completions
//   CANVAS_REAL_MODEL=<model id sent upstream; default is the role's model>
// The stand-in then relays every request to that model and records what it was
// offered and what it called, so the run says how a real model went about it.
// The key is read here and sent only upstream; it is never written or printed.
// Exits 1 when any check fails.
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { chromium } from 'playwright-core'

const BASE = process.env.CANVAS_UI_URL ?? 'http://127.0.0.1:3111'
const MODEL_PORT = Number(process.env.CANVAS_MODEL_PORT ?? 8491)
const MODEL = 'stand-in-model'
const ASKED = 'Put a Merge after this input, then tell me what it made.'
const ANSWER = 'I put a Merge after it and ran it.'
/** What the person types into the input. A result is kept by what went into it, so
 *  words the server has seen before can come back already made, with nothing to run. */
const WORDS = process.env.CANVAS_INPUT_TEXT ?? 'a red fox'
const REAL_KEY = (
  process.env.CANVAS_REAL_MODEL_KEY ??
  (process.env.CANVAS_REAL_MODEL_KEY_FILE
    ? fs.readFileSync(process.env.CANVAS_REAL_MODEL_KEY_FILE, 'utf8')
    : '')
).trim()
const REAL = REAL_KEY !== ''
const REAL_URL = process.env.CANVAS_REAL_MODEL_URL ?? 'https://openrouter.ai/api/v1/chat/completions'
const CANVAS_TOOLS = ['read_canvas', 'find_canvas_nodes', 'edit_canvas', 'run_canvas_node']

/**
 * The model list a server needs to reach the stand-in. The chat box names no
 * model, so the turn runs on the model its role is bound to: that id is listed
 * here too, pointed at the stand-in, and nothing leaves the machine.
 */
const ROLE_MODEL = process.env.CANVAS_ROLE_MODEL ?? 'thinkingmachines/inkling'
function modelsJson() {
  const row = (provider, id) => ({
    provider,
    model_id: id,
    request_shape: 'openai_chat_completions',
    context_window: 262144,
    max_output_tokens: 4096,
    sampling: { temperature: 0.2, top_p: 0.8 },
    endpoint: `http://127.0.0.1:${MODEL_PORT}`,
    credential_ref: 'env:FIXTURE_API_KEY',
    native_tools: true,
    supports_streaming: false,
  })
  const rows = (provider) => ({ [MODEL]: row(provider, MODEL), [ROLE_MODEL]: row(provider, ROLE_MODEL) })
  return { models: { fixture: rows('fixture'), openai: rows('openai'), openrouter: rows('openrouter') } }
}

if (process.argv.includes('--models')) {
  process.stdout.write(`${JSON.stringify(modelsJson(), null, 2)}\n`)
  process.exit(0)
}

const OUT = path.resolve(process.argv[2] ?? 'test/acceptance/out')
fs.mkdirSync(OUT, { recursive: true })

/** What the stand-in writes when a message comes from a canvas. */
const PROGRAM = `read = describe_tool(target="read_canvas")["binding_id"]
canvas = invoke(binding_id=read, arguments={})["result"]
after = canvas["selected"][0]
find = describe_tool(target="find_canvas_nodes")["binding_id"]
kind = invoke(binding_id=find, arguments={"query": "combine things into one list"})["result"]["matches"][0]["kind"]
edit = describe_tool(target="edit_canvas")["binding_id"]
edited = invoke(binding_id=edit, arguments={"revision": canvas["revision"], "edits": [
    {"edit": "add_node", "node": {"id": "all", "op": kind}},
    {"edit": "connect", "wire": {"from": {"node": after}, "to": {"node": "all"}}},
]})["result"]
run = describe_tool(target="run_canvas_node")["binding_id"]
ran = invoke(binding_id=run, arguments={"nodeId": "all"})["result"]
{"after": after, "kind": kind, "revision": edited["revision"], "finished": ran["finished"]}`

/** Every request the server sent the stand-in, and what it was answered. */
const asked = []

/** A call a model made, cut down to what says how it went about the work. */
const brief = (call) => {
  const name = call?.function?.name
  let given = {}
  try {
    given = JSON.parse(call?.function?.arguments ?? '{}')
  } catch {}
  if (name === 'codemode') return { name, code: String(given.code ?? '').slice(0, 1200) }
  return { name, arguments: JSON.stringify(given).slice(0, 700) }
}

/** Relay one request to the real model and record what came back. */
async function relay(body, told, last, offered, response) {
  const hasToolAnswer = last.role === 'tool'
  const entry = { kind: 'relayed', told, offered, last, called: [] }
  asked.push(entry)
  try {
    const upstream = await fetch(REAL_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${REAL_KEY}` },
      body: JSON.stringify({ ...body, model: process.env.CANVAS_REAL_MODEL ?? body.model }),
    })
    const text = await upstream.text()
    entry.status = upstream.status
    let answer = {}
    try {
      answer = JSON.parse(text)
    } catch {}
    const message = answer?.choices?.[0]?.message ?? {}
    entry.called = (message.tool_calls ?? []).map(brief)
    entry.said = typeof message.content === 'string' ? message.content.slice(0, 600) : ''
    if (upstream.status >= 400) entry.refused = text.slice(0, 400)
    entry.kind = told.startsWith('Return the formulation')
      ? 'formulation'
      : entry.called.length === 0 && hasToolAnswer
        ? 'after-program'
        : told.includes('The person sent this message from a canvas')
          ? hasToolAnswer
            ? 'working'
            : 'from-canvas'
          : 'no-canvas'
    response.writeHead(upstream.status, { 'Content-Type': 'application/json' })
    response.end(text)
  } catch (error) {
    entry.refused = String(error?.message ?? error).slice(0, 300)
    response.writeHead(502, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ error: { message: 'the model could not be reached' } }))
  }
}

const model = http.createServer((request, response) => {
  let raw = ''
  request.on('data', (chunk) => (raw += chunk))
  request.on('end', () => {
    let body = {}
    try {
      body = JSON.parse(raw)
    } catch {}
    const messages = Array.isArray(body.messages) ? body.messages : []
    const told = messages
      .filter((message) => message.role === 'system')
      .map((message) => (typeof message.content === 'string' ? message.content : ''))
      .join('\n')
    // The server may add to the conversation after a tool's answer, so the
    // program has run when any message carries one, not only the last.
    const last = messages.findLast((message) => message.role === 'tool') ?? messages.at(-1) ?? {}
    const offered = (body.tools ?? []).map((tool) => tool?.function?.name)
    if (REAL) return void relay(body, told, last, offered, response)
    let message
    let kind
    if (told.startsWith('Return the formulation')) {
      kind = 'formulation'
      message = { role: 'assistant', content: '{"operations": []}' }
    } else if (last.role === 'tool') {
      kind = 'after-program'
      message = { role: 'assistant', content: ANSWER }
    } else if (told.includes('The person sent this message from a canvas') && offered.includes('codemode')) {
      kind = 'from-canvas'
      message = {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: `call-${asked.length}`,
            type: 'function',
            function: {
              name: 'codemode',
              arguments: JSON.stringify({ language: 'python', code: PROGRAM }),
            },
          },
        ],
      }
    } else {
      kind = 'no-canvas'
      message = { role: 'assistant', content: 'I was not shown a canvas.' }
    }
    asked.push({ kind, told, offered, last })
    const answer = JSON.stringify({
      choices: [{ index: 0, message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }],
      usage: { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 },
    })
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(answer)
  })
})
await new Promise((resolve) => model.listen(MODEL_PORT, '127.0.0.1', resolve))

const checks = []
const check = (name, ok, detail) => {
  checks.push({ name, ok: Boolean(ok), ...(detail === undefined ? {} : { detail }) })
}

/** The smallest 3D model there is: one triangle, in the binary form CAD tools export. */
function triangleModel() {
  const points = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer)
  let text = JSON.stringify({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
    bufferViews: [{ buffer: 0, byteLength: points.length }],
    buffers: [{ byteLength: points.length }],
  })
  text += ' '.repeat((4 - (text.length % 4)) % 4)
  const words = (...values) => Buffer.from(new Uint32Array(values).buffer)
  const length = 12 + 8 + text.length + 8 + points.length
  return Buffer.concat([
    words(0x46546c67, 2, length),
    words(text.length, 0x4e4f534a),
    Buffer.from(text),
    words(points.length, 0x004e4942),
    points,
  ])
}

// A headless browser draws 3D in software, which it only does when asked.
const browser = await chromium.launch({
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
})
const page = await browser.newPage({
  viewport: { width: 1500, height: 900 },
  colorScheme: 'dark',
  deviceScaleFactor: 2,
})
const pageErrors = []
page.on('pageerror', (error) => pageErrors.push(error.message))
const answers = []
/** What the server said when it did not take a message. */
const refusals = []
page.on('response', (response) => {
  if (response.request().method() !== 'POST' || !/\/threads\/[^/]+\/messages$/.test(new URL(response.url()).pathname)) return
  answers.push(response.status())
  if (response.status() >= 400) void response.text().then((text) => refusals.push(text.slice(0, 600))).catch(() => {})
})

const settle = (ms = 400) => page.waitForTimeout(ms)
const shot = (name) => page.screenshot({ path: path.join(OUT, `${name}.png`) })
const inputs = () => page.locator('[data-slot="patch-node"][data-face="input"]')
const transformers = () => page.locator('[data-slot="patch-node"]:not([data-face="input"])')
const wires = () => page.locator('.react-flow__edge:not([data-id^="made~"])')

try {
  await page.goto(`${BASE}/spaces`, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await page.getByRole('button', { name: /^New canvas$/ }).first().waitFor({ timeout: 60_000 })
  await settle(1500)
  await page.getByRole('button', { name: /^New canvas$/ }).first().click()
  await page.waitForURL(/[?&]patch=/, { timeout: 30_000 })
  const canvasId = new URL(page.url()).searchParams.get('patch')
  await page.locator('[data-slot="patch-surface"] .react-flow__pane').waitFor({ timeout: 60_000 })
  await page.getByText('Double-click and start typing').waitFor({ timeout: 60_000 })
  await settle(1500)

  // One input holding some words, then selected.
  await page.mouse.dblclick(520, 380)
  // The new input takes the cursor a few frames after it is drawn; a key typed before
  // that goes to the canvas. Wait for the cursor, not for a length of time.
  await page.waitForFunction(
    () =>
      document.activeElement?.tagName === 'TEXTAREA' &&
      !!document.activeElement.closest('[data-slot="patch-node"]'),
    null,
    { timeout: 15_000 },
  )
  await page.keyboard.type(WORDS)
  await settle(600)
  await page.mouse.click(1200, 160)
  await settle(600)
  check('there is one input and no transformer', (await inputs().count()) === 1 && (await transformers().count()) === 0)

  // The canvas ground is the whole sheet's ground: it runs under the sidebar
  // and up to the top edge, with no row of chrome above the canvas.
  const ground = await page.evaluate(() => {
    const box = (element) => {
      if (!element) return null
      const rect = element.getBoundingClientRect()
      return [rect.x, rect.y, rect.width, rect.height].map(Math.round)
    }
    const grid = document.querySelector('[data-slot="ground-grid"]')
    return {
      grid: box(grid),
      sheet: box(document.querySelector('.sheet')),
      inHost: Boolean(grid?.closest('[data-slot="ground-host"]')),
      topRow: Boolean(document.querySelector('[data-slot="spaces-breadcrumb-header"]')),
    }
  })
  check(
    'the canvas ground fills the sheet with no row above it',
    ground.inHost && !ground.topRow && Boolean(ground.grid) && String(ground.grid) === String(ground.sheet),
    ground,
  )
  await inputs().first().click({ position: { x: 12, y: 12 } })
  await settle(600)
  await shot('assistant-01-input-selected')
  const inputId = await inputs().first().evaluate((node) => node.closest('[data-id]')?.getAttribute('data-id') ?? node.getAttribute('data-node-id'))

  // Ask from the chat box under the canvas.
  const box = page.locator('[data-aui-composer-type="thread"] [contenteditable="true"]').first()
  await box.waitFor({ timeout: 30_000 })
  await box.click()
  await page.keyboard.type(ASKED)
  await settle(300)
  const send = page.locator('button[aria-label="Send message"]').first()
  if (await send.count()) await send.click()
  else await page.keyboard.press('Enter')

  // The step arrives on the open canvas; nothing reloads the page.
  await page
    .waitForFunction(
      () => document.querySelectorAll('[data-slot="patch-node"]:not([data-face="input"])').length >= 1,
      undefined,
      { timeout: 90_000 },
    )
    .catch(() => {})
  await settle(1500)
  await shot('assistant-02-step-arrived')
  // The canvas changes while the turn is still going; wait for the turn to end.
  // A real model takes as many rounds as it takes, each as long as it takes.
  for (let waited = 0; waited < (REAL ? 300 : 90) && !asked.some((request) => request.kind === 'after-program' || request.refused); waited++)
    await settle(1000)
  if (!REAL) await page.getByText(ANSWER).first().waitFor({ timeout: 30_000 }).catch(() => {})
  await settle(REAL ? 4000 : 1500)
  await shot('assistant-02-after-answer')

  check('the server took the message', answers[0] === 201, { answers, refusals })

  const fromCanvas = asked.find((request) => request.kind === 'from-canvas')
  check('the model was shown a canvas and how to work on it', Boolean(fromCanvas), asked.map((request) => request.kind))
  const told = fromCanvas?.told ?? ''
  const selectedShown = [...told.matchAll(/\\?"selected\\?":\[\\?"([^"\\]+)\\?"\]/g)].map((match) => match[1])
  check('it was shown this canvas and what the input holds', told.includes(canvasId) && told.includes(WORDS), { canvasId })
  check('it was shown the node that was selected', selectedShown.length >= 1 && selectedShown[0] === inputId, { selectedShown, inputId })
  // A message sent from a canvas is offered the canvas tools by name.
  check(
    'it was offered the canvas tools beside its standing ones',
    CANVAS_TOOLS.every((name) => fromCanvas?.offered.includes(name)) && fromCanvas?.offered.includes('codemode'),
    fromCanvas?.offered,
  )
  const afterProgram = asked.find((request) => request.kind === 'after-program')
  const result = typeof afterProgram?.last?.content === 'string' ? afterProgram.last.content.replaceAll('\\', '') : ''
  if (REAL) {
    const refused = asked.filter((request) => request.refused)
    check('the real model answered every request', refused.length === 0, refused.map((request) => `${request.status}: ${request.refused}`))
    check('the real model finished its turn', Boolean(afterProgram), asked.map((request) => request.kind))
  } else {
    check('the program changed and ran the canvas', result.includes('"finished":true') && result.includes('"kind":"merge"'), result.slice(0, 600))
  }

  check('the new transformer is on the open canvas without a reload', (await transformers().count()) === 1, {
    steps: await transformers().count(),
  })
  check('it is wired from the selected input', (await wires().count()) === 1, await wires().count())
  // What a step made sits beside it, in a node of its own.
  const holding = await page.locator('.react-flow__node').filter({ hasText: WORDS }).count()
  check('what the transformer made is shown beside it', holding === 2, { nodesShowingTheWords: holding })
  const panel = page.locator('[data-slot="spaces-assistant-panel"], [data-slot="spaces-assistant-pill"]').first()
  const panelText = (await panel.count()) ? await panel.innerText() : ''
  if (REAL) check('the chat box shows an answer', panelText.includes(afterProgram?.said?.slice(0, 24) || '\u0000'), panelText.slice(0, 400))
  else check('the chat box shows the answer', panelText.includes(ANSWER), panelText.slice(0, 300))
  check('the chat box does not show a tool by its internal name', !/codemode|edit_canvas|run_canvas_node/.test(panelText), panelText.slice(0, 300))

  // The assistant's change is one undo on the open canvas, and one redo.
  await page.mouse.click(1200, 160)
  await page.locator('[data-slot="patch-surface"]').first().focus().catch(() => {})
  await settle(300)
  await page.keyboard.press('ControlOrMeta+z')
  await settle(2000)
  check('one undo takes the transformer and its wire away', (await transformers().count()) === 0 && (await wires().count()) === 0, {
    steps: await transformers().count(),
    wires: await wires().count(),
  })
  await shot('assistant-02b-undone')
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await settle(2000)
  check('redo puts them back', (await transformers().count()) === 1 && (await wires().count()) === 1, {
    steps: await transformers().count(),
    wires: await wires().count(),
  })

  // What is drawn is what the server holds.
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-slot="patch-node"]', { timeout: 30_000 }).catch(() => {})
  await settle(2500)
  check('the transformer is there after opening the canvas again', (await transformers().count()) === 1 && (await wires().count()) === 1, {
    steps: await transformers().count(),
    wires: await wires().count(),
  })
  await shot('assistant-03-reopened')

  // A 3D model dropped on the canvas stands on the ground itself, with no tile round it.
  const kept = page.waitForResponse(
    (response) => response.request().method() === 'POST' && response.url().includes('/assets/upload'),
    { timeout: 30_000 },
  )
  const dropped = await page.evaluateHandle((b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
    const transfer = new DataTransfer()
    transfer.items.add(new File([bytes], 'part.glb', { type: '' }))
    return transfer
  }, triangleModel().toString('base64'))
  for (const event of ['dragover', 'drop'])
    await page.dispatchEvent('.react-flow__pane', event, { dataTransfer: dropped, clientX: 1200, clientY: 180 })
  const upload = await kept.catch(() => null)
  const stored = upload ? await upload.json().catch(() => null) : null
  check('the server keeps a dropped 3D model as a 3D model', upload?.status() === 201 && stored?.asset?.mediaType === 'model/gltf-binary', {
    status: upload?.status(),
    mediaType: stored?.asset?.mediaType,
  })
  await page
    .waitForSelector('[data-slot="patch-node"][data-bare] [data-slot="model-stand"][data-shown="ready"]', { timeout: 30_000 })
    .catch(() => {})
  const stand = await page.evaluate(() => {
    const bare = [...document.querySelectorAll('[data-slot="patch-node"][data-bare]')]
    return {
      bare: bare.length,
      shown: bare[0]?.querySelector('[data-slot="model-stand"]')?.getAttribute('data-shown') ?? null,
      tileRoundIt: bare.some((node) => node.matches('.td-tile') || node.querySelector('.td-tile')),
      // The other input on this canvas is an ordinary one, and keeps its tile.
      tiles: document.querySelectorAll('[data-slot="patch-node"][data-face="input"]:not([data-bare]).td-tile').length,
      connector: Boolean(bare[0]?.querySelector('.react-flow__handle.source')),
      drawnOnTheGround: Boolean(document.querySelector('[data-slot="ground-host"] [data-slot="ground-models"]')),
    }
  })
  check(
    'the model stands on the ground with no tile, drawn, and can be wired',
    stand.bare === 1 && stand.shown === 'ready' && !stand.tileRoundIt && stand.tiles >= 1 && stand.connector && stand.drawnOnTheGround,
    stand,
  )
  await shot('assistant-04-model')
  check('the page raised no errors', pageErrors.length === 0, pageErrors.slice(0, 3))
} catch (error) {
  check('the script ran to the end', false, String(error?.stack ?? error))
  await shot('assistant-99-failure').catch(() => {})
} finally {
  await browser.close()
  await new Promise((resolve) => model.close(resolve))
}

const failed = checks.filter((entry) => !entry.ok)
// How the model went about it, one line a request: what it called, and what each
// call was answered with when that was a refusal.
const rounds = asked.map(({ kind, offered, called, said, status, last }) => ({
  kind,
  offered,
  ...(called ? { called } : {}),
  ...(said ? { said } : {}),
  ...(status ? { status } : {}),
  ...(last?.role === 'tool' && typeof last.content === 'string' ? { answeredWith: last.content.replaceAll('\\', '').slice(0, 500) } : {}),
}))
fs.writeFileSync(path.join(OUT, 'canvas-assistant-live.json'), JSON.stringify({ real: REAL, checks, asked: rounds }, null, 2))
if (REAL)
  for (const [index, round] of rounds.entries())
    console.log(`round ${index + 1} [${round.kind}] ${(round.called ?? []).map((call) => call.name).join(', ') || (round.said ? 'answered' : 'nothing')}`)
for (const entry of checks) console.log(`${entry.ok ? 'ok  ' : 'FAIL'} ${entry.name}${entry.ok || entry.detail === undefined ? '' : `\n     ${JSON.stringify(entry.detail).slice(0, 900)}`}`)
console.log(`${checks.length - failed.length}/${checks.length} checks passed`)
process.exit(failed.length ? 1 : 0)
