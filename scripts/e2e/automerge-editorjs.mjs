#!/usr/bin/env bun
// Slice 2a mounted proof: a page (`automerge/1`) in Editor.js in Chromium and an agent peer, both against a
// real `rustyred-thg-server` binary over `/api/documents/v2`. Nothing is stubbed: the server is the built
// binary on an empty data directory, auth is required, and each peer writes with its own API token.
//
//   THEOREM_RUN_PAGES_SLICE=1 THEOREM_SERVER_BIN=<Theorem>/rustyredcore_THG/target/debug/rustyred-thg-server \
//     bun scripts/e2e/automerge-editorjs.mjs [--check AT-NC-05,AT-NC-08,AT-NC-09] [--out report.json]
//
// Without the gate the run refuses and exits 2: a live row is never claimed by an unexecuted check. No
// model, provider or paid service is called. A step this runner cannot reach is recorded BLOCKED with its
// reason, and a blocked step fails its row.

import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import * as A from '@automerge/automerge'
import {
  actorFor,
  blockView,
  createBlock,
  createPage,
  outline,
  pageCapabilities,
  summary,
} from '../../packages/automerge-editorjs/src/index.ts'
import { openPeer } from './automerge-editorjs/peer.ts'
import { documentClient, sha256 } from './automerge-editorjs/routes.ts'

if (process.env.THEOREM_RUN_PAGES_SLICE !== '1') {
  console.error('refused: set THEOREM_RUN_PAGES_SLICE=1 to run the live page rows')
  process.exit(2)
}
const serverBin = process.env.THEOREM_SERVER_BIN
if (!serverBin) {
  console.error('refused: THEOREM_SERVER_BIN must name a built rustyred-thg-server')
  process.exit(2)
}
const argv = process.argv.slice(2)
const pick = (flag) => {
  const at = argv.indexOf(flag)
  return at >= 0 ? argv[at + 1] : undefined
}
const only = pick('--check')?.split(',').map((s) => s.trim())
const reportPath = pick('--out')

const TENANT = 'pages-e2e'
const PERSON = `person-${crypto.randomUUID()}`
const AGENT = `agent-${crypto.randomUUID()}`
const scopes = `tenant:${TENANT}|tenant:read|tenant:write`

const results = []
const refusedResponses = []
/** The browser peer's Automerge wasm load, one per page load: initialised before, after, and from where. */
const wasmLoads = []
const WASM_PATH = '/automerge.wasm'
const repoRoot = fileURLToPath(new URL('../..', import.meta.url))
const automergeSlim = Bun.resolveSync('@automerge/automerge/slim', repoRoot)
const automergeWasm = Bun.resolveSync('@automerge/automerge/automerge.wasm', repoRoot)
/** Each browser peer's counters, one per page load. */
const browserLoads = []
let currentRow
function row(id, claim) {
  currentRow = { id, claim, steps: [] }
  results.push(currentRow)
}
function step(name, ok, detail) {
  currentRow.steps.push({ name, status: ok ? 'PASS' : 'FAIL', ...(ok ? {} : { detail }) })
  console.log(`  ${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `: ${JSON.stringify(detail).slice(0, 1500)}`}`)
}
function blocked(name, reason) {
  currentRow.steps.push({ name, status: 'BLOCKED', reason })
  console.log(`  BLOCKED ${name}: ${reason}`)
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(what, fn, ms = 15000) {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) {
    last = await fn()
    if (last) return last
    await sleep(100)
  }
  throw new Error(`timed out waiting for ${what}`)
}

// ------------------------------------------------------------------ server

const work = mkdtempSync(join(tmpdir(), 'pages-e2e-'))
const freePort = () => {
  const probe = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
  const port = probe.port
  probe.stop(true)
  return port
}
const apiPort = freePort()
const api = `http://127.0.0.1:${apiPort}`
const server = spawn(serverBin, [], {
  env: {
    PATH: process.env.PATH,
    HOME: work,
    RUSTY_RED_HOST: '127.0.0.1',
    RUSTY_RED_PORT: String(apiPort),
    RUSTY_RED_DATA_DIR: join(work, 'data'),
    RUSTY_RED_REQUIRE_AUTH: 'true',
    RUSTY_RED_API_TOKENS: `${PERSON}=${scopes},${AGENT}=${scopes}`,
    RUSTY_RED_MCP_ENABLED: 'false',
    RUST_LOG: process.env.RUST_LOG ?? 'warn',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let serverLog = ''
server.stdout.on('data', (d) => (serverLog += d))
server.stderr.on('data', (d) => (serverLog += d))
let browser
const cleanup = async () => {
  await browser?.close().catch(() => {})
  server.kill('SIGTERM')
  rmSync(work, { recursive: true, force: true })
}

try {
  await until('the server to answer /health', async () => {
    if (server.exitCode !== null) throw new Error(`server exited ${server.exitCode}: ${serverLog.slice(-3000)}`)
    try {
      return (await fetch(`${api}/health`)).ok
    } catch {
      return false
    }
  }, 120000)
  console.log(`server up on ${api}`)

  // -------------------------------------------------------------- harness

  const built = await Bun.build({
    entrypoints: [fileURLToPath(new URL('./automerge-editorjs/harness.ts', import.meta.url))],
    target: 'browser',
    format: 'esm',
    plugins: [
      {
        // As the app ships pages: the bare specifier becomes the fork's `/slim` entry, which shares
        // `low_level.js` with every other entry and initialises nothing, and the wasm is a URL the harness
        // fetches before the first load. The fork's `browser` entry imports its .wasm as an ES module,
        // which no bundler here loads; its `webpack` entry inlines it as base64 and initialises itself.
        name: 'automerge-slim',
        setup(build) {
          build.onResolve({ filter: /^@automerge\/automerge$/ }, () => ({ path: automergeSlim }))
          build.onResolve({ filter: /^@automerge\/automerge\/automerge\.wasm\?url$/ }, () => ({
            path: 'automerge.wasm',
            namespace: 'automerge-wasm-url',
          }))
          build.onLoad({ filter: /.*/, namespace: 'automerge-wasm-url' }, () => ({
            contents: `export default ${JSON.stringify(WASM_PATH)}`,
            loader: 'js',
          }))
        },
      },
      {
        // The shared transport reaches the workbench checkpoint module, which lazily imports a Vite
        // `?url` asset. The harness never takes that path; Bun's bundler has no `?url` loader.
        name: 'vite-url-stub',
        setup(build) {
          build.onResolve({ filter: /\?url$/ }, (args) => ({ path: args.path, namespace: 'url-stub' }))
          build.onLoad({ filter: /.*/, namespace: 'url-stub' }, () => ({
            contents: 'export default ""',
            loader: 'js',
          }))
        },
      },
    ],
  })
  if (!built.success) throw new Error(`harness bundle failed: ${built.logs.join('\n')}`)
  const bundle = await built.outputs[0].text()
  // Negative control for the alias: no self-initialising entry may reach the bundle, or the harness
  // would pass on base64 wasm whatever the slim path does.
  const selfInitialising = ['entrypoints/fullfat_', 'automerge_wasm_bg_base64', 'wasm_bindgen_output/bundler'].filter(
    (marker) => bundle.includes(marker),
  )
  // Positive control in the same bundle: Automerge's shared core is there, with the harness's wasm URL.
  if (!bundle.includes('automerge/dist/mjs/low_level.js') || !bundle.includes(JSON.stringify(WASM_PATH)) || selfInitialising.length > 0)
    throw new Error(`harness bundle is not slim-only: self-initialising ${JSON.stringify(selfInitialising)}`)
  const wasmBytes = readFileSync(automergeWasm)
  const uiPort = freePort()
  const ui = Bun.serve({
    hostname: '127.0.0.1',
    port: uiPort,
    async fetch(request) {
      const url = new URL(request.url)
      if (url.pathname.startsWith('/api/') || url.pathname === '/health') {
        const headers = new Headers(request.headers)
        headers.set('authorization', `Bearer ${PERSON}`)
        headers.delete('host')
        return fetch(`${api}${url.pathname}${url.search}`, {
          method: request.method,
          headers,
          body: request.method === 'GET' ? undefined : await request.arrayBuffer(),
        })
      }
      if (url.pathname === WASM_PATH) {
        return new Response(wasmBytes, { headers: { 'content-type': 'application/wasm' } })
      }
      if (url.pathname === '/harness.js') {
        return new Response(bundle, { headers: { 'content-type': 'text/javascript' } })
      }
      return new Response(
        '<!doctype html><meta charset="utf-8"><title>page</title><body><div id="editor"></div><script type="module" src="/harness.js"></script></body>',
        { headers: { 'content-type': 'text/html' } },
      )
    },
  })

  // ------------------------------------------------------------- the page

  const agentClient = documentClient(api, { authorization: `Bearer ${AGENT}` })
  let founding = createPage(actorFor('agent'))
  founding = A.change(founding, (d) => {
    createBlock(d, 'A', { kind: 'paragraph', text: 'Alpha block' }, null, { at: 'last' })
    createBlock(d, 'blk_b', { kind: 'paragraph', text: 'Bravo text' }, null, { at: 'last' })
    createBlock(d, 'C', { kind: 'paragraph', text: 'Charlie' }, null, { at: 'last' })
    // A registered kind this binding has no tool for yet: shown read-only and kept byte-identical.
    createBlock(d, 'E', { kind: 'embed', attrs: { url: 'https://example.test/no-browser-tool' } }, null, { at: 'last' })
    createBlock(d, 'U', { kind: 'paragraph', text: '' }, null, { at: 'last' })
    createBlock(d, 'Q', { kind: 'quote', text: 'Quoted words' }, null, { at: 'last' })
    createBlock(d, 'K', { kind: 'code', text: 'let x = 1', attrs: { language: 'rust' } }, null, { at: 'last' })
    createBlock(d, 'D', { kind: 'divider' }, null, { at: 'last' })
    createBlock(d, 'LI', { kind: 'list', text: 'one\ntwo', attrs: { style: 'unordered' } }, null, { at: 'last' })
    createBlock(d, 'T', { kind: 'checklist', text: 'task a\ntask b' }, null, { at: 'last' })
  })
  const canonical = A.save(founding)
  const created = await agentClient.create('Pages slice proof', canonical, await sha256(canonical))
  const documentId = created?.document?.id ?? created?.document?.documentId ?? created?.documentId
  if (typeof documentId !== 'string') throw new Error(`create answered no id: ${JSON.stringify(created)}`)
  console.log(`page ${documentId} created over HTTP`)
  const agent = await openPeer(agentClient, documentId, 'agent')

  browser = await chromium.launch(
    process.env.E2E_CHROMIUM ? { executablePath: process.env.E2E_CHROMIUM } : {},
  )
  const page = await browser.newPage()
  const consoleLines = []
  page.on('console', (m) => consoleLines.push(`${m.type()}: ${m.text()}`))
  // Every refused browser request, kept as evidence: a console "Failed to load resource" line says only
  // the status, so the method, path, problem body and the row that was running are recorded here.
  page.on('response', async (response) => {
    if (response.status() < 400) return
    const request = response.request()
    let body
    try {
      body = await response.json()
    } catch {
      body = undefined
    }
    refusedResponses.push({
      row: currentRow?.id ?? 'setup',
      method: request.method(),
      path: new URL(response.url()).pathname,
      status: response.status(),
      code: body?.code,
      detail: body?.detail,
    })
  })
  const openBrowser = async () => {
    await page.goto(`http://127.0.0.1:${uiPort}/?document=${encodeURIComponent(documentId)}`)
    await page.waitForFunction(() => document.body.dataset.ready === 'true' || document.body.dataset.error, null, {
      timeout: 30000,
    })
    const error = await page.evaluate(() => document.body.dataset.error)
    if (error) throw new Error(`harness failed: ${error}`)
    const loaded = await page.evaluate(() => window.__page.wasm())
    wasmLoads.push(loaded)
    if (loaded.before !== false || loaded.after !== true || loaded.url !== WASM_PATH)
      throw new Error(`automerge wasm did not load through the slim path: ${JSON.stringify(loaded)}`)
  }
  await openBrowser()
  const human = {
    summary: () => page.evaluate(() => window.__page.summary()),
    sync: () => page.evaluate(() => window.__page.sync()),
    setOnline: (v) => page.evaluate((x) => window.__page.setOnline(x), v),
    status: () => page.evaluate(() => window.__page.status()),
  }
  const editable = (id) => `.ce-block[data-id="${id}"] [contenteditable="true"]`
  const focusEnd = async (id) => {
    await page.click(editable(id))
    await page.keyboard.press('End')
  }
  const converge = async () => {
    await until('both peers to hold one state', async () => {
      await human.sync()
      await agent.pull()
      return same(await human.summary(), summary(agent.session.doc))
    })
  }
  const wants = (id) => !only || only.some((o) => id === o || id.startsWith(o))

  // ------------------------------------------------------------ AT-NC-05

  if (wants('AT-NC-05')) {
    row('AT-NC-05', 'Mounted Editor.js human and native agent: granular edits and a concurrent move converge')
    const beforeTextId = A.getObjectId(agent.session.doc.blocks.blk_b, 'richText')
    await human.setOnline(false)
    await focusEnd('blk_b')
    await page.keyboard.type(' from the human', { delay: 25 })
    agent.session.moveBlock('blk_b', null, { at: 'after', block: 'C' })
    agent.session.insertText('blk_b', 0, 'Agent: ')
    await agent.push()
    await human.setOnline(true)
    await converge()
    const humanState = await human.summary()
    const text = humanState.blocks.blk_b?.text
    step('both peers hold identical state', same(humanState, summary(agent.session.doc)))
    step(
      'the text holds both edits',
      text === 'Agent: Bravo text from the human',
      { text },
    )
    step(
      'the block moved after C on both peers',
      same(humanState.order.map(([id]) => id).slice(0, 3), ['A', 'C', 'blk_b']),
      humanState.order,
    )
    step(
      'same logical id and the same richText object',
      A.getObjectId(agent.session.doc.blocks.blk_b, 'richText') === beforeTextId,
      { before: beforeTextId, after: A.getObjectId(agent.session.doc.blocks.blk_b, 'richText') },
    )
    try {
      const read = await agentClient.block(documentId, 'blk_b')
      step('the server resolves blk_b after the move', JSON.stringify(read).includes('from the human'), read)
    } catch (error) {
      step('the server resolves blk_b after the move', false, String(error))
    }
    blocked(
      'Xanadu link and transclusion to blk_b resolve after the move',
      'No Xanadu link or transclusion can target a page block over /api/documents/v2 at this revision; Xanadu 1.1 is owned by another thread. Block identity is checked above through the server block read.',
    )
  }

  // ------------------------------------------------------------ AT-NC-06

  if (wants('AT-NC-06')) {
    row('AT-NC-06', 'A registered block with no browser tool and an unknown block round-trip intact')
    const embedBefore = summary(agent.session.doc).blocks.E
    await focusEnd('A')
    await page.keyboard.type(' edited', { delay: 25 })
    agent.session.insertText('A', 0, '» ')
    await agent.push()
    await converge()
    // The reload starts a new browser peer with fresh counters; keep the first load's.
    browserLoads.push(await human.status())
    await openBrowser() // reopen: a fresh bootstrap from the server
    const reopened = await human.summary()
    step('the adjacent paragraph holds both edits after reopen', reopened.blocks.A?.text === '» Alpha block edited', reopened.blocks.A)
    step('the embed (registered, no browser tool) is byte-identical', same(reopened.blocks.E, embedBefore), {
      before: embedBefore,
      after: reopened.blocks.E,
    })
    step(
      'the browser shows it read-only',
      (await page.locator('.ce-block[data-id="E"] .page-unknown-block').count()) === 1,
    )
    // A newer client's kind this roster does not declare (decided 2026-12-16): the batch that
    // creates the block may write it with a JSON payload; without one it is still refused.
    const payload = '{ "z": 1, "a": [true] }'
    const probe = await openPeer(agentClient, documentId, 'probe')
    const bare = probe.session.heads()
    probe.session.createBlock('future_bare', { kind: 'theorem.future_widget' }, null, { at: 'last' })
    const bareRefusal = await probe.pushRaw(probe.session.exportSince(bare))
    step(
      'an unknown custom block written by a client without its payload is refused (unregistered_kind)',
      bareRefusal?.admission === 'unregistered_kind',
      bareRefusal ? `${bareRefusal.code ?? ''} admission=${bareRefusal.admission ?? '-'}` : 'admitted',
    )
    const writer = await openPeer(agentClient, documentId, 'probe-future')
    const heads = writer.session.heads()
    writer.session.createBlock('future', { kind: 'theorem.future_widget', unknownPayload: payload }, null, {
      at: 'last',
    })
    const refusal = await writer.pushRaw(writer.session.exportSince(heads))
    step(
      'an unknown custom block (theorem.future_widget) written by a client with its payload is admitted',
      refusal === undefined,
      refusal ? `${refusal.code ?? ''} ${refusal.reason} admission=${refusal.admission ?? '-'}: ${refusal.detail ?? ''}` : 'admitted',
    )
    await converge()
    browserLoads.push(await human.status())
    await openBrowser()
    const withFuture = await human.summary()
    step(
      'after a reopen its kind and payload are byte-identical',
      withFuture.blocks.future?.kind === 'theorem.future_widget' && withFuture.blocks.future?.unknownPayload === payload,
      withFuture.blocks.future,
    )
    step(
      'the browser shows it read-only',
      (await page.locator('.ce-block[data-id="future"] .page-unknown-block').count()) === 1,
    )
  }

  // ------------------------------------------------------------ AT-NC-07

  if (wants('AT-NC-07')) {
    row('AT-NC-07', 'Protected writes and foreign history are refused; the live peers keep syncing')
    const probe = await openPeer(agentClient, documentId, 'probe7')
    // A registered projection kind declares an immutable `source` and a
    // derived `body`. The batch that creates the block may place `source`.
    probe.session.createBlock('R', { kind: 'record_table', attrs: { source: 'origin' } }, null, { at: 'last' })
    const placed = await probe.push()
    step(
      'an immutable field placed by the creating batch is admitted',
      placed === undefined,
      placed ? `${placed.code ?? ''} ${placed.reason}: ${placed.detail ?? ''}` : 'admitted',
    )
    await probe.pull()
    const revision = probe.revision()
    const cases = [
      ['an immutable field written after create', 'owner_authored_field', (d) => (d.blocks.R.attrs.source = new A.ImmutableString('forged'))],
      ['a derived field written by a client', 'owner_authored_field', (d) => (d.blocks.R.attrs.body = new A.ImmutableString('computed'))],
      ['a replaced richText object', 'immutable_block_key', (d) => (d.blocks.C.richText = 'replaced')],
      ['a legacy alias write', 'legacy_alias', (d) => (d.legacyAliases['1@9'] = new A.ImmutableString('C'))],
      ['a hard delete', 'block_removed', (d) => delete d.blocks.C],
      ['a root register write', 'protected_root_key', (d) => (d.format = new A.ImmutableString('x'))],
    ]
    for (const [name, code, edit] of cases) {
      const doc = A.clone(probe.session.doc)
      const heads = A.getHeads(doc)
      const next = A.change(doc, (d) => edit(d))
      const refusal = await probe.pushRaw(A.saveSince(next, heads))
      const text = refusal ? `${refusal.code ?? ''} ${refusal.reason}: ${refusal.detail ?? ''}` : 'admitted'
      // The reason is read from the problem's structured `admission` field.
      step(`${name} is refused (${code})`, refusal !== undefined && refusal.admission === code, { text, admission: refusal?.admission })
    }
    const foreign = A.change(A.init(), (d) => {
      d.format = new A.ImmutableString('theorem.page')
      d.blocks = {}
    })
    const foreignRefusal = await probe.pushRaw(A.save(foreign))
    const foreignText = foreignRefusal ? `${foreignRefusal.code ?? ''} ${foreignRefusal.reason}: ${foreignRefusal.detail ?? ''}` : 'admitted'
    step('a foreign history is refused', foreignRefusal?.admission === 'foreign_history', { text: foreignText, admission: foreignRefusal?.admission })
    await probe.pull()
    step('the committed revision is unchanged by the refusals', same(probe.revision(), revision), {
      before: revision,
      after: probe.revision(),
    })
    await focusEnd('C')
    await page.keyboard.type(' still syncing', { delay: 25 })
    await converge()
    step('the browser peer keeps syncing afterwards', blockView(agent.session.doc, 'C').text === 'Charlie still syncing')
  }

  // ------------------------------------------------------------ AT-NC-08

  if (wants('AT-NC-08')) {
    row('AT-NC-08', "Ctrl+Z undoes the person's typing and never the agent's commit")
    await focusEnd('U')
    await page.keyboard.type('alpha', { delay: 30 })
    await converge()
    agent.session.insertText('U', blockView(agent.session.doc, 'U').text.length, ' beta')
    await agent.push()
    await until('the agent edit in the browser', async () => {
      await human.sync()
      return (await human.summary()).blocks.U?.text === 'alpha beta'
    })
    await page.keyboard.press('End')
    await page.keyboard.type(' gamma', { delay: 30 })
    await converge()
    step('typed state', blockView(agent.session.doc, 'U').text === 'alpha beta gamma', blockView(agent.session.doc, 'U').text)
    await page.keyboard.press('Control+z')
    await converge()
    const first = blockView(agent.session.doc, 'U').text
    step('first undo reverts " gamma" and keeps " beta"', first === 'alpha beta', first)
    step(
      'the editor shows it',
      (await page.locator(editable('U')).textContent()) === 'alpha beta',
      await page.locator(editable('U')).textContent(),
    )
    await page.keyboard.press('Control+z')
    await converge()
    const second = blockView(agent.session.doc, 'U').text
    step('second undo reverts "alpha" and still keeps " beta"', second === ' beta', second)
  }

  // ------------------------------------------------------------ AT-NC-09

  if (wants('AT-NC-09')) {
    row('AT-NC-09', 'Quote, code, divider, list and checklist: typed in the mounted editor, written by the agent, admitted and converged')
    const caps = pageCapabilities(await agentClient.registration())
    step(
      'the served registration makes quote, code, divider, list and checklist editable here',
      ['quote', 'code', 'divider', 'list', 'checklist'].every((kind) => caps.kinds.get(kind)?.editable === true),
      ['quote', 'code', 'divider', 'list', 'checklist'].map((kind) => [kind, caps.kinds.get(kind)?.editable]),
    )
    const order = async () => (await human.summary()).order.map(([id]) => id)
    const before = await order()
    const dividerBefore = summary(agent.session.doc).blocks.D
    step('the divider is drawn as a rule', (await page.locator('.ce-block[data-id="D"] hr').count()) === 1)

    await focusEnd('Q')
    await page.keyboard.type(' typed', { delay: 25 })
    await converge()
    step('the quote holds the typing on both peers', blockView(agent.session.doc, 'Q').text === 'Quoted words typed', blockView(agent.session.doc, 'Q').text)

    await focusEnd('K')
    await page.keyboard.press('Enter')
    await page.keyboard.type('x + 1', { delay: 25 })
    await converge()
    const codeText = blockView(agent.session.doc, 'K').text
    step('Enter in code wrote a line break inside the block', codeText === 'let x = 1\nx + 1', codeText)
    step('and made no new block', same(await order(), before), { before, after: await order() })

    agent.session.setAttrs('K', { language: 'typescript' }, caps)
    agent.session.insertText('K', 0, '// agent\n')
    await agent.push()
    await until('the agent language change in the browser', async () => {
      await human.sync()
      return (await page.locator('.ce-block[data-id="K"] pre').getAttribute('data-language')) === 'typescript'
    })
    step(
      'the browser shows the agent code edit',
      (await human.summary()).blocks.K?.text === '// agent\nlet x = 1\nx + 1',
      (await human.summary()).blocks.K,
    )

    // A list: a new item typed after the last one is a new line of the block's text.
    await page.click('.ce-block[data-id="LI"] li:last-child')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('three', { delay: 25 })
    await converge()
    const listText = blockView(agent.session.doc, 'LI').text
    step('a new list item is a new line on both peers', listText === 'one\ntwo\nthree', listText)
    step('and made no new block', same(await order(), before), { before, after: await order() })
    agent.session.setAttrs('LI', { style: 'ordered' }, caps)
    await agent.push()
    await until('the agent list style in the browser', async () => {
      await human.sync()
      return (await page.locator('.ce-block[data-id="LI"] ol').count()) === 1
    })
    step('an agent style change is admitted and drawn', true)

    // A checklist: the person ticks the first item, then the agent the second. (The first write of a
    // checklist's flags is one value: two first ticks made concurrently keep one side's. Later ticks are
    // per item and merge; the package tests cover that.)
    await page.click('.ce-block[data-id="T"] li:first-child .page-check')
    await converge()
    const personFlags = summary(agent.session.doc).blocks.T?.attrs?.checked
    step('the person tick reaches the agent', same(personFlags, [true, false]), personFlags)
    agent.session.setChecked('T', [true, true])
    await agent.push()
    await converge()
    const flags = summary(agent.session.doc).blocks.T?.attrs?.checked
    step('the agent tick is admitted and both stand', same(flags, [true, true]), flags)
    step(
      'the browser draws both boxes ticked',
      same(await page.locator('.ce-block[data-id="T"] .page-check').evaluateAll((boxes) => boxes.map((b) => b.getAttribute('aria-checked'))), ['true', 'true']),
    )

    agent.session.changeKind('C', 'quote', caps)
    await agent.push()
    await until('the agent conversion in the browser', async () => {
      await human.sync()
      return (await page.locator('.ce-block[data-id="C"] blockquote').count()) === 1
    })
    step('an agent conversion to quote is admitted and drawn', blockView(agent.session.doc, 'C').kind === 'quote')

    await converge()
    step('the divider is unchanged', same(summary(agent.session.doc).blocks.D, dividerBefore), {
      before: dividerBefore,
      after: summary(agent.session.doc).blocks.D,
    })
    browserLoads.push(await human.status())
    await openBrowser()
    const reopened = await human.summary()
    step('after reopen the browser holds what the agent holds', same(reopened, summary(agent.session.doc)))
  }

  browserLoads.push(await human.status())
  console.log(`human peer (per page load): ${JSON.stringify(browserLoads)}; agent peer: ${JSON.stringify(agent.status)}`)
  // Every refused browser request must be one the peers accounted for: a head conflict is optimistic
  // concurrency (pull, fold, retry under a new key) and each one is counted; nothing else may be refused.
  row('sync-hygiene', 'Every refused browser request is an accounted head-conflict retry')
  const conflicts = refusedResponses.filter((r) => r.status === 409 && r.code === 'revision_conflict')
  const counted = browserLoads.reduce((sum, load) => sum + load.conflicts, 0)
  step('the only refused browser requests are revision_conflict transactions', conflicts.length === refusedResponses.length, refusedResponses)
  step('the browser peers counted each of them as a conflict and retried', conflicts.length === counted, { refused: conflicts.length, counted })
  step('no browser peer recorded a refusal', browserLoads.every((load) => load.refusals.length === 0), browserLoads)
  if (consoleLines.some((l) => l.startsWith('error'))) console.log(consoleLines.filter((l) => l.startsWith('error')).join('\n'))
  for (const r of refusedResponses) console.log(`browser ${r.method} ${r.path} -> ${r.status} ${r.code ?? ''} (${r.row}): ${r.detail ?? ''}`)
  ui.stop(true)
} catch (error) {
  console.error(error)
  results.push({ id: 'setup', claim: 'the run itself', steps: [{ name: 'run', status: 'FAIL', detail: String(error?.stack ?? error) }] })
} finally {
  await cleanup()
}

let failed = 0
for (const r of results) {
  const status = r.steps.every((s) => s.status === 'PASS') ? 'PASS' : r.steps.some((s) => s.status === 'FAIL') ? 'FAIL' : 'BLOCKED'
  r.status = status
  if (status !== 'PASS') failed += 1
  console.log(`${status} ${r.id}: ${r.claim}`)
}
if (reportPath) writeFileSync(reportPath, JSON.stringify({ server: serverBin, automerge: { entry: 'slim', wasmLoads }, results, refusedResponses }, null, 2))
process.exit(failed === 0 && results.length > 0 ? 0 : 1)
