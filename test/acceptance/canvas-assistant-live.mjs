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
// Exits 1 when any check fails.
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { chromium } from 'playwright-core'

const BASE = process.env.CANVAS_UI_URL ?? 'http://127.0.0.1:3111'
const MODEL_PORT = Number(process.env.CANVAS_MODEL_PORT ?? 8491)
const MODEL = 'stand-in-model'
const ASKED = 'Put a Merge after this step, then tell me what it made.'
const ANSWER = 'I put a Merge after it and ran it.'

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

const browser = await chromium.launch()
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
const steps = () => page.locator('[data-slot="patch-node"]:not([data-face="input"])')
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
  await settle()
  await page.keyboard.type('a red fox')
  await settle(600)
  await page.mouse.click(1200, 160)
  await settle(600)
  check('there is one input and no step', (await inputs().count()) === 1 && (await steps().count()) === 0)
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
  for (let waited = 0; waited < 90 && !asked.some((request) => request.kind === 'after-program'); waited++)
    await settle(1000)
  await page.getByText(ANSWER).first().waitFor({ timeout: 30_000 }).catch(() => {})
  await settle(1500)
  await shot('assistant-02-after-answer')

  check('the server took the message', answers[0] === 201, { answers, refusals })

  const fromCanvas = asked.find((request) => request.kind === 'from-canvas')
  check('the model was shown a canvas and how to work on it', Boolean(fromCanvas), asked.map((request) => request.kind))
  const told = fromCanvas?.told ?? ''
  const selectedShown = [...told.matchAll(/\\?"selected\\?":\[\\?"([^"\\]+)\\?"\]/g)].map((match) => match[1])
  check('it was shown this canvas and what the input holds', told.includes(canvasId) && told.includes('a red fox'), { canvasId })
  check('it was shown the node that was selected', selectedShown.length >= 1 && selectedShown[0] === inputId, { selectedShown, inputId })
  const afterProgram = asked.find((request) => request.kind === 'after-program')
  const result = typeof afterProgram?.last?.content === 'string' ? afterProgram.last.content.replaceAll('\\', '') : ''
  check('the program changed and ran the canvas', result.includes('"finished":true') && result.includes('"kind":"merge"'), result.slice(0, 600))

  check('the new step is on the open canvas without a reload', (await steps().count()) === 1, {
    steps: await steps().count(),
  })
  check('it is wired from the selected input', (await wires().count()) === 1, await wires().count())
  // What a step made sits beside it, in a node of its own.
  const holding = await page.locator('.react-flow__node').filter({ hasText: 'a red fox' }).count()
  check('what the step made is shown beside it', holding === 2, { nodesShowingTheWords: holding })
  const panel = page.locator('[data-slot="spaces-assistant-panel"], [data-slot="spaces-assistant-pill"]').first()
  const panelText = (await panel.count()) ? await panel.innerText() : ''
  check('the chat box shows the answer', panelText.includes(ANSWER), panelText.slice(0, 300))
  check('the chat box does not show a tool by its internal name', !/codemode|edit_canvas|run_canvas_node/.test(panelText), panelText.slice(0, 300))

  // The assistant's change is one undo on the open canvas, and one redo.
  await page.mouse.click(1200, 160)
  await page.locator('[data-slot="patch-surface"]').first().focus().catch(() => {})
  await settle(300)
  await page.keyboard.press('ControlOrMeta+z')
  await settle(2000)
  check('one undo takes the step and its wire away', (await steps().count()) === 0 && (await wires().count()) === 0, {
    steps: await steps().count(),
    wires: await wires().count(),
  })
  await shot('assistant-02b-undone')
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await settle(2000)
  check('redo puts them back', (await steps().count()) === 1 && (await wires().count()) === 1, {
    steps: await steps().count(),
    wires: await wires().count(),
  })

  // What is drawn is what the server holds.
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-slot="patch-node"]', { timeout: 30_000 }).catch(() => {})
  await settle(2500)
  check('the step is there after opening the canvas again', (await steps().count()) === 1 && (await wires().count()) === 1, {
    steps: await steps().count(),
    wires: await wires().count(),
  })
  await shot('assistant-03-reopened')
  check('the page raised no errors', pageErrors.length === 0, pageErrors.slice(0, 3))
} catch (error) {
  check('the script ran to the end', false, String(error?.stack ?? error))
  await shot('assistant-99-failure').catch(() => {})
} finally {
  await browser.close()
  await new Promise((resolve) => model.close(resolve))
}

const failed = checks.filter((entry) => !entry.ok)
fs.writeFileSync(path.join(OUT, 'canvas-assistant-live.json'), JSON.stringify({ checks, asked: asked.map(({ kind, offered }) => ({ kind, offered })) }, null, 2))
for (const entry of checks) console.log(`${entry.ok ? 'ok  ' : 'FAIL'} ${entry.name}${entry.ok || entry.detail === undefined ? '' : `\n     ${JSON.stringify(entry.detail).slice(0, 900)}`}`)
console.log(`${checks.length - failed.length}/${checks.length} checks passed`)
process.exit(failed.length ? 1 : 0)
