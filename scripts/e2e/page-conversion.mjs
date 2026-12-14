#!/usr/bin/env bun
// TR-NC-013 mounted proof: the page cutover through the native document owner, on a real
// `rustyred-thg-server` binary over a disposable data directory. Nothing is stubbed: auth is required,
// each peer writes with its own API token, and the cutover is turned on the way a deployment turns it on,
// by restarting the server with `THEOREM_PAGE_CUTOVER_KINDS` over the documents it already holds.
//
//   THEOREM_RUN_PAGES_SLICE=1 THEOREM_SERVER_BIN=<Theorem>/rustyredcore_THG/target/debug/rustyred-thg-server \
//     bun scripts/e2e/page-conversion.mjs [--out report.json]
//
// Without the gate the run refuses and exits 2. No model, provider or paid service is called. A step this
// runner cannot reach is recorded BLOCKED with its reason, and a blocked step fails its row.

import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { LoroDoc } from 'loro-crdt/base64'
import { summary } from '../../packages/automerge-editorjs/src/index.ts'
import { offerFor, pageConversion } from '../../src/lib/theorem/page-conversion.ts'
import { openPeer } from './automerge-editorjs/peer.ts'
import { documentClient, sha256, toBase64 } from './automerge-editorjs/routes.ts'

if (process.env.THEOREM_RUN_PAGES_SLICE !== '1') {
  console.error('refused: set THEOREM_RUN_PAGES_SLICE=1 to run the live conversion rows')
  process.exit(2)
}
const serverBin = process.env.THEOREM_SERVER_BIN
if (!serverBin) {
  console.error('refused: THEOREM_SERVER_BIN must name a built rustyred-thg-server')
  process.exit(2)
}
const argv = process.argv.slice(2)
const reportPath = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : undefined

const TENANT = 'pages-e2e'
const PERSON = `person-${crypto.randomUUID()}`
const AGENT = `agent-${crypto.randomUUID()}`
const scopes = `tenant:${TENANT}|tenant:read|tenant:write`
const SCHEMA = 'theorem-document/2'

const results = []
const refusedResponses = []
let currentRow
const row = (id, claim) => {
  currentRow = { id, claim, steps: [] }
  results.push(currentRow)
  console.log(`\n${id}: ${claim}`)
}
const step = (name, ok, detail) => {
  currentRow.steps.push({ name, status: ok ? 'PASS' : 'FAIL', ...(ok ? {} : { detail }) })
  console.log(`  ${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `: ${JSON.stringify(detail).slice(0, 1500)}`}`)
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(what, fn, ms = 15000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const last = await fn()
    if (last) return last
    await sleep(100)
  }
  throw new Error(`timed out waiting for ${what}`)
}
/** A refused call's status and problem body, or the answer when it was accepted. */
async function outcome(promise) {
  try {
    return { status: 200, body: await promise }
  } catch (error) {
    return { status: error.statusCode, body: error.body }
  }
}
const refusedAs = (result, status, code) => result.status === status && result.body?.code === code

// ------------------------------------------------------------------ server

const work = mkdtempSync(join(tmpdir(), 'pages-conversion-e2e-'))
const freePort = () => {
  const probe = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
  const port = probe.port
  probe.stop(true)
  return port
}
let server
async function startServer(cutoverKinds) {
  const port = freePort()
  const env = {
    PATH: process.env.PATH,
    HOME: work,
    RUSTY_RED_HOST: '127.0.0.1',
    RUSTY_RED_PORT: String(port),
    RUSTY_RED_DATA_DIR: join(work, 'data'),
    RUSTY_RED_REQUIRE_AUTH: 'true',
    RUSTY_RED_API_TOKENS: `${PERSON}=${scopes},${AGENT}=${scopes}`,
    RUSTY_RED_MCP_ENABLED: 'false',
    RUST_LOG: process.env.RUST_LOG ?? 'info',
  }
  if (cutoverKinds !== undefined) env.THEOREM_PAGE_CUTOVER_KINDS = cutoverKinds
  const proc = spawn(serverBin, [], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  const started = { proc, api: `http://127.0.0.1:${port}`, log: '' }
  proc.stdout.on('data', (d) => (started.log += d))
  proc.stderr.on('data', (d) => (started.log += d))
  // `/ready`, not `/health`: after a restart the listener answers before startup recovery finishes, and
  // until then every document route answers 503 `store_not_ready`.
  await until('the server to answer /ready', async () => {
    if (proc.exitCode !== null) throw new Error(`server exited ${proc.exitCode}: ${started.log.slice(-3000)}`)
    try {
      return (await fetch(`${started.api}/ready`)).ok
    } catch {
      return false
    }
  }, 120000)
  console.log(`server up on ${started.api} (cutover ${cutoverKinds ?? 'unset'})`)
  return started
}
async function stopServer() {
  if (!server) return
  const exited = new Promise((resolve) => server.proc.once('exit', resolve))
  server.proc.kill('SIGTERM')
  await Promise.race([exited, sleep(20000)])
  server = undefined
}

/** A person's client over plain fetch, plus the three conversion routes in the SDK's request shape. */
function clientFor(api, token) {
  const client = documentClient(api, token ? { authorization: `Bearer ${token}` } : {})
  const write = (route) => (request) =>
    client.call(
      'POST',
      `/api/documents/v2/documents/${encodeURIComponent(request.documentIdPath)}/${route}`,
      {
        schema: request.schema,
        idempotencyKey: request.idempotencyKey,
        documentId: request.documentId,
        expectedRevision: request.expectedRevision,
        ...(request.reviewedPageDigest !== undefined
          ? { reviewedPageDigest: request.reviewedPageDigest }
          : { reviewedRestoreDigest: request.reviewedRestoreDigest }),
      },
      {
        ...(request['X-CSRF-Token'] ? { 'X-CSRF-Token': request['X-CSRF-Token'] } : {}),
        'Idempotency-Key': request['Idempotency-Key'],
        'If-Match': request['If-Match'],
      },
    )
  const conversionRoutes = {
    conversion: (request) =>
      client.call(
        'GET',
        `/api/documents/v2/documents/${encodeURIComponent(request.documentId)}/conversion?schema=${encodeURIComponent(request.schema)}`,
      ),
    convert: write('conversions'),
    rollbackConversion: write('conversion-rollbacks'),
  }
  const mutation = async (run) =>
    run({ 'X-CSRF-Token': await client.csrf(), 'Idempotency-Key': crypto.randomUUID() })
  const conversion = (id) => pageConversion(id, { routes: conversionRoutes, mutation })
  const read = (id) => client.call('GET', `/api/documents/v2/documents/${encodeURIComponent(id)}?schema=${SCHEMA}`)
  const snapshot = (id) =>
    client.call('GET', `/api/documents/v2/documents/${encodeURIComponent(id)}/snapshot?schema=${SCHEMA}`)
  /** One reviewed write sent by hand, for the refusal probes the consumer never sends. */
  const raw = async (id, route, revision, reviewed, { csrf = true, key = crypto.randomUUID(), ifMatch } = {}) =>
    outcome(
      (route === 'conversions' ? conversionRoutes.convert : conversionRoutes.rollbackConversion)({
        ...(typeof csrf === 'string' ? { 'X-CSRF-Token': csrf } : csrf ? { 'X-CSRF-Token': await client.csrf() } : {}),
        'Idempotency-Key': key,
        'If-Match': String(ifMatch ?? revision.position),
        documentIdPath: id,
        schema: SCHEMA,
        idempotencyKey: key,
        documentId: id,
        expectedRevision: revision,
        ...(route === 'conversions' ? { reviewedPageDigest: reviewed } : { reviewedRestoreDigest: reviewed }),
      }),
    )
  return { client, conversion, read, snapshot, raw, conversionRoutes }
}

/** A Loro document in the layout Theorem stores (theorem-doc-session): a `blocks` tree, `attrs:`/`text:`. */
function loroDocument(blocks) {
  const doc = new LoroDoc()
  const root = doc.getTree('blocks').createNode()
  for (const block of blocks) {
    const node = root.createNode()
    const attrs = doc.getMap(`attrs:${node.id}`)
    for (const [key, value] of Object.entries(block.attrs)) attrs.set(key, value)
    if (block.text) doc.getText(`text:${node.id}`).insert(0, block.text)
  }
  doc.commit()
  return doc.export({ mode: 'snapshot' })
}

async function createLoro(client, title, blocks, markdown) {
  const canonical = loroDocument(blocks)
  const key = crypto.randomUUID()
  const created = await client.call(
    'POST',
    '/api/documents/v2/documents',
    {
      schema: SCHEMA,
      idempotencyKey: key,
      body: {
        title,
        documentKind: 'authored',
        canonical: {
          placement: 'inline',
          bytesBase64: toBase64(canonical),
          size: canonical.length,
          digest: await sha256(canonical),
        },
        markdownProjection: markdown,
      },
    },
    { 'X-CSRF-Token': await client.csrf(), 'Idempotency-Key': key },
  )
  return created.document
}

/** The note's vault path and content hash, as the Files owner holds them. */
async function filesEntry(client, documentId) {
  const page = await client.call('GET', '/api/files/v1/entries?schema=theorem-files%2F1')
  const entry = (page.entries ?? []).find((candidate) => candidate.document?.documentId === documentId)
  if (!entry) return { missing: (page.entries ?? []).map((candidate) => [candidate.path, candidate.document?.documentId ?? null]) }
  const content = await client.call('GET', `/api/files/v1/content?schema=theorem-files%2F1&path=${encodeURIComponent(entry.path)}`)
  return { path: entry.path, hash: content.contentHash }
}

let browser
const cleanup = async () => {
  await browser?.close().catch(() => {})
  await stopServer()
  rmSync(work, { recursive: true, force: true })
}

const evidence = {}
try {
  // ------------------------------------------------- written before the cutover

  server = await startServer(undefined)
  let person = clientFor(server.api, PERSON)
  const plain = await createLoro(person.client, 'Plain note', [
    { attrs: { kind: 'paragraph' }, text: 'First paragraph' },
    { attrs: { kind: 'paragraph' }, text: 'Second paragraph' },
  ], 'First paragraph\n\nSecond paragraph')
  const custom = await createLoro(person.client, 'Custom block note', [
    { attrs: { kind: 'paragraph' }, text: 'Before the widget' },
    { attrs: { kind: 'theorem.future_widget', config: '{ "z": 1, "a": [true] }', size: 3 } },
    { attrs: { kind: 'paragraph' }, text: 'After the widget' },
  ], 'Before the widget\n\nAfter the widget')
  const edited = await createLoro(person.client, 'Edited after conversion', [
    { attrs: { kind: 'paragraph' }, text: 'Edit me as a page' },
  ], 'Edit me as a page')
  evidence.documents = { plain: plain.documentId, custom: custom.documentId, edited: edited.documentId }

  row('NC-CONV-01', 'With the cutover unset on a real server, nothing is legacy and nothing converts')
  {
    const status = await person.conversion(plain.documentId).status()
    step('status: loro/2, cutover off, not legacy', status.crdtFormat === 'loro/2' && !status.cutoverActive && !status.legacyReadOnly, status)
    step('the summary is not legacy', (await person.read(plain.documentId)).summary.legacyReadOnly === false)
    step('the consumer offers nothing', offerFor(status).kind === 'off', offerFor(status))
    const refused = await person.raw(plain.documentId, 'conversions', status.revision, status.preview.pageDigest)
    step('a reviewed conversion refuses 409 page_cutover_inactive', refusedAs(refused, 409, 'page_cutover_inactive'), refused)
    step('the head is unchanged', same((await person.read(plain.documentId)).summary.revision, plain.revision))
  }
  await stopServer()

  // ------------------------------------------------- the deployment turns the cutover on

  server = await startServer('authored')
  person = clientFor(server.api, PERSON)
  const agent = clientFor(server.api, AGENT)
  const anonymous = clientFor(server.api, undefined)

  row('NC-CONV-02', 'A Loro document of a cut-over kind is legacy read-only on every write path')
  const loroBefore = await person.snapshot(plain.documentId)
  {
    step('the server logged the cutover', server.log.includes('page cutover ON'), server.log.slice(-1500))
    const status = await person.conversion(plain.documentId).status()
    step('status: loro/2, cutover on, legacy', status.crdtFormat === 'loro/2' && status.cutoverActive && status.legacyReadOnly, status)
    step('the summary says legacyReadOnly', (await person.read(plain.documentId)).summary.legacyReadOnly === true)
    const entry = await filesEntry(person.client, plain.documentId)
    if (entry.path) {
      const write = await outcome(
        person.client.call(
          'PUT',
          '/api/files/v1/content',
          { schema: 'theorem-files/1', path: entry.path, data: 'Rewritten through Files', encoding: 'utf8' },
          { 'X-CSRF-Token': await person.client.csrf(), 'Idempotency-Key': crypto.randomUUID(), 'If-Match': entry.hash },
        ),
      )
      step('a Files (Notes) save refuses 422 read_only, not unavailable', refusedAs(write, 422, 'read_only'), write)
    } else {
      step('the note has a Files entry to save through', false, entry.missing)
    }
    const revise = await outcome(
      (async () => {
        const key = crypto.randomUUID()
        const canonical = loroDocument([{ attrs: { kind: 'paragraph' }, text: 'Rewritten in Loro' }])
        return person.client.call(
          'PUT',
          `/api/documents/v2/documents/${plain.documentId}`,
          {
            schema: SCHEMA,
            idempotencyKey: key,
            documentId: plain.documentId,
            expectedRevision: plain.revision,
            body: {
              title: 'Plain note',
              documentKind: 'authored',
              canonical: { placement: 'inline', bytesBase64: toBase64(canonical), size: canonical.length, digest: await sha256(canonical) },
              markdownProjection: 'Rewritten in Loro',
            },
          },
          { 'X-CSRF-Token': await person.client.csrf(), 'Idempotency-Key': key, 'If-Match': String(plain.revision.position) },
        )
      })(),
    )
    step('a Loro revise refuses 409 (writer format)', revise.status === 409 && /to a page first/.test(revise.body?.detail ?? ''), revise)
    const created = await outcome(createLoro(person.client, 'New Loro note', [{ attrs: { kind: 'paragraph' }, text: 'x' }], 'x'))
    step('a new Loro document of the kind is refused too', created.status === 409, created)
    step('the head is unchanged', same((await person.read(plain.documentId)).summary.revision, plain.revision))
  }

  row('NC-CONV-03', 'Every conversion admission refusal leaves the document unchanged')
  {
    const status = await person.conversion(plain.documentId).status()
    const digest = status.preview.pageDigest
    const checks = [
      ['without a bearer: 401', await anonymous.raw(plain.documentId, 'conversions', status.revision, digest, { csrf: await person.client.csrf() }), 401],
      ['without CSRF: 403 tenant_scope', await person.raw(plain.documentId, 'conversions', status.revision, digest, { csrf: false }), 403, 'tenant_scope'],
      ['If-Match disagreeing with the body: 412', await person.raw(plain.documentId, 'conversions', status.revision, digest, { ifMatch: status.revision.position + 1 }), 412, 'revision_conflict'],
      ['an unreviewed digest: 409 conversion_review_stale', await person.raw(plain.documentId, 'conversions', status.revision, status.revision.contentDigest), 409, 'conversion_review_stale'],
      ['a stale revision: 409 revision_conflict', await person.raw(plain.documentId, 'conversions', { ...status.revision, position: status.revision.position + 9 }, digest), 409, 'revision_conflict'],
      ['a rollback of a Loro document: 409 not_converted', await person.raw(plain.documentId, 'conversion-rollbacks', status.revision, status.revision.contentDigest), 409, 'not_converted'],
    ]
    for (const [name, result, status_, code] of checks)
      step(name, result.status === status_ && (code === undefined || result.body?.code === code), result)
    step('the head is unchanged', same((await person.read(plain.documentId)).summary.revision, plain.revision))
  }

  row('NC-CONV-04', 'Reviewed conversion and exact rollback through the UI consumer')
  {
    const conversion = person.conversion(plain.documentId)
    const reviewed = await conversion.status()
    const preview = reviewed.preview
    evidence.preview = { blocks: preview.blocks, differences: preview.differences, pageDigest: preview.pageDigest, pageBytes: preview.pageBytes }
    step('the preview converts every block without differences', preview.blocks.length === 2 && preview.differences.length === 0, preview)
    const receipt = await conversion.convert(reviewed)
    step('the receipt is the reviewed page, after the reviewed revision',
      receipt.document.revision.contentDigest === preview.pageDigest && same(receipt.previousRevision, reviewed.revision), receipt)
    const replayKey = crypto.randomUUID()
    const converted = await person.conversion(plain.documentId).status()
    step('status: automerge/1, not legacy, rollback restores the reviewed Loro revision',
      converted.crdtFormat === 'automerge/1' && !converted.legacyReadOnly && same(converted.rollbackRestores, reviewed.revision), converted)
    const again = await person.raw(plain.documentId, 'conversions', converted.revision, preview.pageDigest, { key: replayKey })
    step('converting again refuses 409 already_converted', refusedAs(again, 409, 'already_converted'), again)
    const unreviewed = await person.raw(plain.documentId, 'conversion-rollbacks', converted.revision, converted.revision.contentDigest)
    step('an unreviewed rollback refuses 409 conversion_review_stale', refusedAs(unreviewed, 409, 'conversion_review_stale'), unreviewed)
    const rolled = await conversion.rollback(converted)
    step('the rollback receipt restores the Loro digest', rolled.document.revision.contentDigest === reviewed.revision.contentDigest, rolled)
    const loroAfter = await person.snapshot(plain.documentId)
    step('the Loro bytes return exactly', same(loroAfter.canonical, loroBefore.canonical), {
      before: loroBefore.canonical?.digest,
      after: loroAfter.canonical?.digest,
    })
    const back = await person.conversion(plain.documentId).status()
    step('status: legacy Loro again', back.crdtFormat === 'loro/2' && back.legacyReadOnly, back)
  }

  row('NC-CONV-05', 'An unregistered custom block converts byte-preserved and rolls back exactly')
  {
    const before = await person.snapshot(custom.documentId)
    const reviewed = await person.conversion(custom.documentId).status()
    const unknown = reviewed.preview.blocks.filter((block) => block.unknown)
    step('the preview marks the custom block unknown, and nothing else', unknown.length === 1 && unknown[0].kind === 'theorem.future_widget', reviewed.preview.blocks)
    step('without differences', reviewed.preview.differences.length === 0, reviewed.preview.differences)
    await person.conversion(custom.documentId).convert(reviewed)
    const peer = await openPeer(agent.client, custom.documentId, 'agent')
    const block = summary(peer.session.doc).blocks[unknown[0].logicalId]
    evidence.customBlock = block
    step('the page holds the block with its stored attributes as its payload',
      block?.kind === 'theorem.future_widget' &&
        JSON.stringify(block).replace(/\\/g, '').includes('{ "z": 1, "a": [true] }'), block)
    const probeHeads = peer.session.heads()
    peer.session.createBlock('future-2', { kind: 'theorem.future_widget', unknownPayload: '{}' }, null, { at: 'last' })
    const refusal = await peer.pushRaw(peer.session.exportSince(probeHeads))
    step('a NEW unregistered block written by a client is still refused (registry unchanged)', refusal !== undefined, refusal)
    const status = await person.conversion(custom.documentId).status()
    await person.conversion(custom.documentId).rollback(status)
    const after = await person.snapshot(custom.documentId)
    step('rollback restores the Loro bytes exactly', same(after.canonical, before.canonical))
  }

  row('NC-CONV-06', 'A converted page mounts in Editor.js, takes an edit, and then refuses rollback')
  {
    const reviewed = await person.conversion(edited.documentId).status()
    await person.conversion(edited.documentId).convert(reviewed)
    const converted = await person.conversion(edited.documentId).status()
    const built = await Bun.build({
      entrypoints: [new URL('./automerge-editorjs/harness.ts', import.meta.url).pathname],
      target: 'browser',
      conditions: ['webpack'],
      format: 'esm',
      plugins: [
        {
          name: 'vite-url-stub',
          setup(build) {
            build.onResolve({ filter: /\?url$/ }, (args) => ({ path: args.path, namespace: 'url-stub' }))
            build.onLoad({ filter: /.*/, namespace: 'url-stub' }, () => ({ contents: 'export default ""', loader: 'js' }))
          },
        },
      ],
    })
    if (!built.success) throw new Error(`harness bundle failed: ${built.logs.join('\n')}`)
    const bundle = await built.outputs[0].text()
    const uiPort = freePort()
    const api = server.api
    Bun.serve({
      hostname: '127.0.0.1',
      port: uiPort,
      async fetch(request) {
        const url = new URL(request.url)
        if (url.pathname.startsWith('/api/')) {
          const headers = new Headers(request.headers)
          headers.set('authorization', `Bearer ${PERSON}`)
          headers.delete('host')
          return fetch(`${api}${url.pathname}${url.search}`, {
            method: request.method,
            headers,
            body: request.method === 'GET' ? undefined : await request.arrayBuffer(),
          })
        }
        if (url.pathname === '/harness.js') return new Response(bundle, { headers: { 'content-type': 'text/javascript' } })
        return new Response(
          '<!doctype html><meta charset="utf-8"><body><div id="editor"></div><script type="module" src="/harness.js"></script></body>',
          { headers: { 'content-type': 'text/html' } },
        )
      },
    })
    browser = await chromium.launch(process.env.E2E_CHROMIUM ? { executablePath: process.env.E2E_CHROMIUM } : {})
    const page = await browser.newPage()
    page.on('response', async (response) => {
      if (response.status() < 400) return
      let body
      try {
        body = await response.json()
      } catch {}
      refusedResponses.push({ row: currentRow.id, method: response.request().method(), path: new URL(response.url()).pathname, status: response.status(), code: body?.code })
    })
    await page.goto(`http://127.0.0.1:${uiPort}/?document=${encodeURIComponent(edited.documentId)}`)
    await page.waitForFunction(() => document.body.dataset.ready === 'true' || document.body.dataset.error, null, { timeout: 30000 })
    const error = await page.evaluate(() => document.body.dataset.error)
    step('Editor.js mounts the converted page', !error, error)
    const [only] = reviewed.preview.blocks
    const selector = `.ce-block[data-id="${only.logicalId}"] [contenteditable="true"]`
    step('the block renders under its logical id with its text',
      (await page.locator(selector).innerText().catch(() => '')).includes('Edit me as a page'))
    await page.click(selector)
    await page.keyboard.press('End')
    await page.keyboard.type(' and edited', { delay: 20 })
    await page.evaluate(() => window.__page.sync())
    const written = await until('the edit to reach the server', async () => {
      const status = await person.conversion(edited.documentId).status()
      return status.revision.position > converted.revision.position ? status : undefined
    })
    step('the page head moved and no longer offers rollback', written.rollbackRestores === undefined && offerFor(written).kind === 'page', written)
    const stale = await outcome(person.conversion(edited.documentId).rollback(converted))
    step('rolling back the reviewed (now stale) status refuses 409 revision_conflict', refusedAs(stale, 409, 'revision_conflict'), stale)
    const atHead = await person.raw(edited.documentId, 'conversion-rollbacks', written.revision, reviewed.revision.contentDigest)
    step('rolling back at the head refuses 409 conversion_rollback_unavailable', refusedAs(atHead, 409, 'conversion_rollback_unavailable'), atHead)
    const markdown = (await person.snapshot(edited.documentId)).markdownProjection
    step('the edit is in the server projection', markdown.includes('Edit me as a page and edited'), markdown)
    evidence.editedMarkdown = markdown
  }

  row('NC-CONV-07', 'Every format survives a restart with the cutover still on')
  {
    await browser?.close().catch(() => {})
    browser = undefined
    await stopServer()
    server = await startServer('authored')
    person = clientFor(server.api, PERSON)
    const formats = {}
    for (const [name, id] of Object.entries(evidence.documents)) {
      const status = await person.conversion(id).status()
      formats[name] = [status.crdtFormat, status.legacyReadOnly]
    }
    step('plain and custom are legacy Loro, edited is a page', same(formats, {
      plain: ['loro/2', true],
      custom: ['loro/2', true],
      edited: ['automerge/1', false],
    }), formats)
    step('the edited page kept its edit', (await person.snapshot(edited.documentId)).markdownProjection.includes('and edited'))
  }
} catch (error) {
  console.error(error)
  if (currentRow) step('the row ran to completion', false, String(error?.stack ?? error))
  else results.push({ id: 'setup', steps: [{ name: 'setup', status: 'FAIL', detail: String(error) }] })
} finally {
  const failed = results.filter((r) => r.steps.some((s) => s.status !== 'PASS'))
  const report = { results, refusedResponses, evidence, serverLogTail: server?.log.slice(-4000) }
  if (reportPath) writeFileSync(reportPath, JSON.stringify(report, null, 2))
  console.log(`\n${results.length - failed.length}/${results.length} rows passed`)
  await cleanup()
  process.exit(failed.length === 0 ? 0 : 1)
}
