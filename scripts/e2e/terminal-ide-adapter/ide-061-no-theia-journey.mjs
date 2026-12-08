// SOURCING: none — the IDE-061 / Gate A no-Theia route and build journey, driven through the acceptance
// adapter (adapter.mjs) over its NDJSON protocol like the other journeys, so every claim is one of the
// adapter's real readbacks with its retained evidence file.
//
// Run against a stack serving the production build (`scripts/e2e/stack.mjs --built`), never the dev
// server: the claim is about what the built app serves and requests.
//
// The journey: the production .output holds no Theia asset or server module; the mounted /code page, a
// file opened from Files and saved, and the legacy /ide link (resolving to /code) make no request to
// /theia and load no frame from it; and /theia/ itself serves no Theia application (whatever the server
// answers, the page loads nothing beneath /theia and mounts no IDE frame). Positive controls: the build
// inventory is non-empty and holds the terminal wasm, and the request log holds the wasm the /code page
// really loaded, so an empty capture cannot pass as "no Theia".
//
//   THEOREM_EVIDENCE_ROOT=<dir> node scripts/e2e/terminal-ide-adapter/ide-061-no-theia-journey.mjs
//
// Exit 0 = every check held; 1 = a check failed; 2 = blocked or infrastructure.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'

const adapterPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'adapter.mjs')
const child = spawn(process.execPath, [adapterPath], { stdio: ['pipe', 'pipe', 'inherit'], env: process.env })
const pending = new Map()
readline.createInterface({ input: child.stdout }).on('line', (line) => {
  const reply = JSON.parse(line)
  pending.get(reply.request_id)?.(reply)
  pending.delete(reply.request_id)
})

function call(method, params) {
  const request_id = randomUUID()
  return new Promise((resolve) => {
    pending.set(request_id, resolve)
    child.stdin.write(`${JSON.stringify({ protocol: 'theorem-ide-acceptance/1', request_id, method, params })}\n`)
  })
}

class Stop extends Error {}
async function must(method, params) {
  const reply = await call(method, params)
  if (reply.error) {
    console.log(JSON.stringify({ step: method, params, error: reply.error }))
    throw new Stop(`${method}: ${reply.error.kind}`)
  }
  return reply.result
}

const checks = []
function check(name, ok, detail) {
  const row = { check: name, ok: Boolean(ok), ...detail }
  checks.push(row)
  console.log(JSON.stringify(row))
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const ev = (...observations) => observations.map((o) => o?.evidence?.uri).filter(Boolean)

/** A path segment named theia (any case), in a URL path or a build path. */
const THEIA = /(^|[/\\])theia([/\\._-]|$)/i
const theiaUrl = (url) => {
  try {
    return THEIA.test(new URL(url).pathname)
  } catch {
    return THEIA.test(String(url))
  }
}
const wasmLoaded = (net) => net.requests.some((r) => /theorem_terminal_bg[^/]*\.wasm(\?|$)/.test(r.url) && r.outcome === 'finished')

let fixtureId = null
let code = 2
try {
  const hello = await must('hello', { run_id: `ide-061-${Date.now()}`, runtime_target: 'local-mounted-built', spec_sha256: null, suite_sha256: null })
  console.log(JSON.stringify({ step: 'hello', candidate: hello.candidate ?? null, mounted_ui: hello.environment.mounted_ui }))
  const tag = randomUUID().slice(0, 8)
  const name = `no-theia-${tag}.txt`
  const fixture = await must('fixture.create', { files: { [name]: Buffer.from(`IDE-061 ${tag}\n`).toString('base64') } })
  fixtureId = fixture.fixture_id
  const file = fixture.files[name]

  // 1. The production build: nothing under a theia path, in the client assets or the server modules.
  const build = await must('observe.build', { fixture_id: fixtureId })
  const theiaAssets = build.asset_paths.filter((p) => THEIA.test(p))
  const theiaModules = build.module_names.filter((p) => THEIA.test(p))
  check('positive control: the build inventory is real (assets and server entry present, the terminal wasm among the assets)', build.asset_paths.length > 0 && build.runtime_entrypoints.length > 0 && build.asset_paths.some((p) => /theorem_terminal_bg[^/]*\.wasm$/.test(p)), {
    assets: build.asset_paths.length,
    modules: build.module_names.length,
    entrypoints: build.runtime_entrypoints,
    evidence: ev(build),
  })
  check('the production build holds no Theia asset or server module', theiaAssets.length === 0 && theiaModules.length === 0, {
    theia_assets: theiaAssets.slice(0, 20),
    theia_modules: theiaModules.slice(0, 20),
    evidence: ev(build),
  })

  // 2. A real workflow on the mounted /code page: open a file from Files, type, save; then the legacy link.
  const opened = await must('ui.action', { fixture_id: fixtureId, action: 'open', resource: file })
  await must('ui.action', { fixture_id: fixtureId, action: 'type', text: 'saved-061 ' })
  await wait(800)
  await must('ui.action', { fixture_id: fixtureId, action: 'save', view_id: opened.view_id })
  await wait(1500)
  const disk = await must('observe.disk', { fixture_id: fixtureId, resource: file })
  check('the workflow ran: the edit typed in the mounted Editor was saved to the checkout', Buffer.from(disk.bytes_base64 ?? '', 'base64').toString('utf8').includes('saved-061'), {
    evidence: ev(disk),
  })
  await must('ui.action', { fixture_id: fixtureId, action: 'navigate', path: `/ide?file=${encodeURIComponent(name)}` })
  const resolved = await must('observe.location', { fixture_id: fixtureId })
  check('the legacy /ide link resolves to /code', resolved.pathname === '/code' && resolved.code_modules > 0, {
    to: resolved.href,
    code_modules: resolved.code_modules,
    evidence: ev(resolved),
  })
  await wait(1500)
  const net = await must('observe.network', { fixture_id: fixtureId })
  const theiaRequests = net.requests.filter((r) => theiaUrl(r.url) || (r.frame_url && theiaUrl(r.frame_url)))
  const theiaFrames = [...net.frames.filter((f) => theiaUrl(f.url)), ...net.elements.filter((e) => e.src && theiaUrl(e.src))]
  check('positive control: the capture saw this run (requests recorded, the /code page loaded the terminal wasm)', net.request_count > 0 && wasmLoaded(net), {
    requests: net.request_count,
    evidence: ev(net),
  })
  check('/code, the file workflow and the /ide link made no request under /theia and loaded no frame from it', theiaRequests.length === 0 && theiaFrames.length === 0, {
    theia_requests: theiaRequests.slice(0, 20),
    theia_frames: theiaFrames,
    frames: net.frames,
    frame_elements: net.elements,
    evidence: ev(net),
  })
  const mark = net.now_ms

  // 3. /theia/ asked for directly: whatever the server answers, no Theia application loads.
  await must('ui.action', { fixture_id: fixtureId, action: 'code.leave', path: '/theia/' })
  await wait(2500)
  const atTheia = await must('observe.location', { fixture_id: fixtureId })
  const afterTheia = await must('observe.network', { fixture_id: fixtureId, since_ms: mark })
  const doc = afterTheia.requests.find((r) => r.resource_type === 'document' && r.outcome === 'finished')
  const beneath = afterTheia.requests.filter((r) => r.resource_type !== 'document' && theiaUrl(r.url))
  const frames = [...afterTheia.frames.filter((f) => !f.main && theiaUrl(f.url)), ...afterTheia.elements.filter((e) => e.src && theiaUrl(e.src))]
  check('/theia/ serves no Theia application: nothing beneath /theia is loaded and no IDE frame mounts', beneath.length === 0 && frames.length === 0, {
    document: doc ? { url: doc.url, status: doc.status ?? null } : null,
    landed: atTheia.href,
    beneath_theia: beneath.slice(0, 20),
    frames: afterTheia.frames,
    frame_elements: afterTheia.elements,
    evidence: ev(atTheia, afterTheia),
  })
  code = checks.every((c) => c.ok) ? 0 : 1
} catch (err) {
  if (!(err instanceof Stop)) console.log(JSON.stringify({ error: String(err?.stack ?? err) }))
  code = checks.some((c) => !c.ok) ? 1 : 2
} finally {
  if (fixtureId) await call('fixture.release', { fixture_id: fixtureId })
  child.stdin.end()
}
const summary = {
  result: code === 0 ? 'held' : code === 1 ? 'failed' : 'blocked',
  failures: checks.filter((c) => !c.ok).map((c) => c.check),
  checks: checks.length,
}
if (process.env.THEOREM_EVIDENCE_ROOT) {
  fs.writeFileSync(path.join(process.env.THEOREM_EVIDENCE_ROOT, 'journey-summary.json'), `${JSON.stringify({ ...summary, rows: checks }, null, 2)}\n`)
}
console.log(JSON.stringify(summary))
process.exitCode = code
