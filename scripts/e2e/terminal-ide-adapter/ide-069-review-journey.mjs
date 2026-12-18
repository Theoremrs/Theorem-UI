// SOURCING: none — the IDE-069 / TR-I04-03 Review journey on the mounted /code page, driven through the
// acceptance adapter (adapter.mjs). Review's own controls stage and commit in the sandbox clone; every
// claim is a readback of the mounted Review panel (dom) or of the repository (git).
//
// The journey: two committed files are changed; Working tree in Review shows both; Review's Stage takes
// one into the index; Staged in Review shows only it; a quick switch away and back never shows the working
// tree under Staged; Review's Commit records exactly the reviewed index, and the unstaged change stays.
//
//   THEOREM_IDE_SPEC=<SPEC-THEOREM-IDE-0.1.md> THEOREM_EVIDENCE_ROOT=<dir> \
//     node scripts/e2e/terminal-ide-adapter/ide-069-review-journey.mjs
//
// Exit 0 = every check held; 1 = a check failed; 2 = blocked or infrastructure.
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(import.meta.url)
const adapterPath = path.join(path.dirname(here), 'adapter.mjs')
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const CALL_TIMEOUT_MS = 120_000

const child = spawn(process.execPath, [adapterPath], { stdio: ['pipe', 'pipe', 'inherit'], env: process.env })
const pending = new Map()
readline.createInterface({ input: child.stdout }).on('line', (line) => {
  const reply = JSON.parse(line)
  pending.get(reply.request_id)?.(reply)
  pending.delete(reply.request_id)
})
// An adapter that exits answers nothing more: every waiting call fails at once instead of hanging.
let exited = null
child.on('exit', (status) => {
  exited = { kind: 'adapter_exited', status }
  for (const resolve of pending.values()) resolve({ error: { kind: 'adapter_exited', status } })
  pending.clear()
})

function call(method, params) {
  const request_id = randomUUID()
  if (exited) return Promise.resolve({ error: exited })
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(request_id)
      resolve({ error: { kind: 'timeout', after_ms: CALL_TIMEOUT_MS } })
    }, CALL_TIMEOUT_MS)
    pending.set(request_id, (reply) => {
      clearTimeout(timer)
      resolve(reply)
    })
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
const bytes = (o) => Buffer.from(o?.bytes_base64 ?? '', 'base64')
const text = (o) => bytes(o).toString('utf8')
const same = (o, expected) => bytes(o).equals(Buffer.from(expected, 'utf8'))
const occurrences = (haystack, needle) => haystack.split(needle).length - 1
const shown = (v) => v?.rendered_text ?? ''
// The Editor's own notice for a disk change; the file's text never contains it.
const NOTICE = /The file changed on disk\.|Take the file on disk/

/** Reads `read` until `done` holds or the time is up; returns the last reading either way. */
async function until(read, done, ms = 15_000) {
  const end = Date.now() + ms
  let last = await read()
  while (!done(last) && Date.now() < end) {
    await wait(250)
    last = await read()
  }
  return last
}

/** Reads `read` for the whole window; returns every reading, so a late change is seen, not slept past. */
async function throughout(read, ms) {
  const end = Date.now() + ms
  const readings = [await read()]
  while (Date.now() < end) {
    await wait(250)
    readings.push(await read())
  }
  return readings
}

let fixtureId = null
let code = 2
try {
  const specPath = process.env.THEOREM_IDE_SPEC
  if (!specPath || !fs.existsSync(specPath)) {
    throw new Stop(`THEOREM_IDE_SPEC (${specPath}) does not name the spec this run is bound to`)
  }
  const hello = await must('hello', {
    run_id: `ide-069-review-${Date.now()}`,
    runtime_target: 'local-mounted',
    spec_sha256: sha256(fs.readFileSync(specPath)),
    suite_sha256: sha256(fs.readFileSync(here)),
  })
  console.log(JSON.stringify({ step: 'hello', candidate: hello.candidate, spec_sha256: hello.spec_sha256, suite_sha256: hello.suite_sha256 }))
  if (!hello.candidate?.ui_commit || !hello.candidate?.host_commit || !hello.spec_sha256 || !hello.suite_sha256) {
    throw new Stop('hello did not bind the candidate commits, the spec and the suite')
  }

  const tag = randomUUID().slice(0, 8)
  const a = `review-a-${tag}.txt`
  const b = `review-b-${tag}.txt`
  const b64 = (t) => Buffer.from(t).toString('base64')
  // Both files are committed in the sandbox clone first (setup, not a claim), then changed, so the
  // working tree holds a change to each.
  const fixture = await must('fixture.create', { files: { [a]: b64('a1\n'), [b]: b64('b1\n') }, features: { git_tracked: true } })
  fixtureId = fixture.fixture_id
  const git = () => must('observe.git', { fixture_id: fixtureId })
  const review = () => must('observe.review', { fixture_id: fixtureId })
  const base = await git()
  await must('fixture.external_write', { fixture_id: fixtureId, resource: fixture.files[a], bytes_base64: b64('a1\na2\n') })
  await must('fixture.external_write', { fixture_id: fixtureId, resource: fixture.files[b], bytes_base64: b64('b1\nb2\n') })

  // 1. The working tree in Review shows both changes.
  await must('ui.action', { fixture_id: fixtureId, action: 'review.show' })
  await must('ui.action', { fixture_id: fixtureId, action: 'review.source', label: 'Working tree' })
  const working = await until(review, (r) => !r.loading && r.text.includes(a) && r.text.includes(b), 30_000)
  check('Working tree in Review shows both changed files', working.source === 'working' && working.text.includes(a) && working.text.includes(b), { evidence: ev(working) })

  // 2. Stage one file with Review's own Stage control; the repository's index takes exactly that file.
  const staged = await must('ui.action', { fixture_id: fixtureId, action: 'review.stage', path: a })
  console.log(JSON.stringify({ observed: 'Review Stage press', staged }))
  const afterStage = await until(git, (g) => g.staged.includes(a), 15_000)
  check("Review's Stage puts exactly that file in the index", afterStage.staged.length === 1 && afterStage.staged[0] === a && afterStage.unstaged.includes(b), {
    staged: afterStage.staged,
    unstaged: afterStage.unstaged,
    evidence: ev(afterStage),
  })

  // 3. Staged in Review shows the staged file and offers a commit; the unstaged one is not shown.
  await must('ui.action', { fixture_id: fixtureId, action: 'review.source', label: 'Staged' })
  const stagedView = await until(review, (r) => !r.loading && r.source === 'staged' && r.text.includes(a), 30_000)
  check('Staged in Review shows the staged file only and offers Commit', stagedView.text.includes(a) && !stagedView.text.includes(b) && stagedView.commit_offered, {
    evidence: ev(stagedView),
  })

  // 4. A quick switch away and back: no reading under Staged ever shows the working-tree-only file.
  await must('ui.action', { fixture_id: fixtureId, action: 'review.source', label: 'Working tree' })
  await must('ui.action', { fixture_id: fixtureId, action: 'review.source', label: 'Staged' })
  const window = await throughout(review, 4000)
  const leaked = window.filter((r) => r.source === 'staged' && r.text.includes(b))
  check('after a quick switch, nothing under Staged shows the working tree', leaked.length === 0 && window.at(-1).source === 'staged' && window.at(-1).text.includes(a), {
    readings: window.length,
    leaked: leaked.length,
    evidence: ev(window.at(-1)),
  })

  // 5. Commit with Review's own bar: the commit holds exactly the index Review showed.
  const reviewedIndex = (await git()).index
  const message = `review commit ${tag}`
  const committed = await must('ui.action', { fixture_id: fixtureId, action: 'review.commit', message })
  console.log(JSON.stringify({ observed: 'Review Commit press', committed }))
  const after = await until(git, (g) => g.head !== base.head, 30_000)
  check("Review's Commit creates one commit on the previous HEAD with the message typed", after.head !== base.head && after.head_parent === base.head && after.head_subject === message, {
    base: base.head,
    head: after.head,
    parent: after.head_parent,
    subject: after.head_subject,
    evidence: ev(after),
  })
  check('the commit holds exactly the reviewed index', after.head_tree === reviewedIndex, { reviewed_index: reviewedIndex, head_tree: after.head_tree })
  const headText = (name) => Buffer.from(after.head_files[name] ?? '', 'base64').toString('utf8')
  check("the committed file holds its change, the unstaged one does not, and the unstaged change stays in the working tree", headText(a) === 'a1\na2\n' && headText(b) === 'b1\n' && after.staged.length === 0 && after.unstaged.includes(b), {
    head_a: headText(a),
    head_b: headText(b),
    staged: after.staged,
    unstaged: after.unstaged,
  })
  const afterView = await until(review, (r) => !r.loading && !r.text.includes(a), 15_000)
  check('Staged in Review is empty after the commit', !afterView.text.includes(a) && !afterView.commit_offered, { evidence: ev(afterView) })

  code = checks.every((c) => c.ok) ? 0 : 1
} catch (error) {
  if (error instanceof Stop) console.log(JSON.stringify({ step: 'journey', blocked: error.message }))
  else console.log(JSON.stringify({ step: 'journey', error: String(error) }))
  code = 2
} finally {
  if (fixtureId) {
    const released = await call('fixture.release', { fixture_id: fixtureId })
    console.log(JSON.stringify({ step: 'fixture.release', ...(released.result ?? released) }))
  }
  child.stdin.end()
  const failed = checks.filter((c) => !c.ok).map((c) => c.check)
  console.log(JSON.stringify({ summary: { checks: checks.length, failed, exit: code } }))
  setTimeout(() => process.exit(code), 500)
}
