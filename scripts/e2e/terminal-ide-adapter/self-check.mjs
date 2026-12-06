// Drives the acceptance adapter against a mounted /code page and checks two properties from its
// real readbacks: opening a file yields exactly one mounted view (reopening reuses it), opening it
// moves focus to that view (SPEC 15.8 expected focus target, IDE-028), and a pointer press into the
// opened view puts focus in it. Used for the TR-I04-04 mutation check: run it with
// THEOREM_IDE_ADAPTER_FAULT=duplicate-view or wrong-focus and it must fail; without a fault it
// must pass. Exit 0 = every property held; 1 = a property failed; 2 = blocked or infrastructure.
//
//   node scripts/e2e/terminal-ide-adapter/self-check.mjs
//
// The adapter's own environment (THEOREM_IDE_UI_ORIGIN and the rest) is passed through.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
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
    console.log(JSON.stringify({ step: method, error: reply.error }))
    throw new Stop(`${method}: ${reply.error.kind}`)
  }
  return reply.result
}

const failures = []
function check(name, ok, detail) {
  console.log(JSON.stringify({ check: name, ok, ...detail }))
  if (!ok) failures.push(name)
}

let fixtureId = null
let code = 2
try {
  const hello = await must('hello', { run_id: `self-check-${Date.now()}`, runtime_target: 'local-mounted', spec_sha256: null, suite_sha256: null })
  console.log(JSON.stringify({ step: 'hello', observation_contract: hello.observation_contract ?? null, mounted_ui: hello.environment.mounted_ui }))
  const name = `self-check-${randomUUID().slice(0, 8)}.md`
  const fixture = await must('fixture.create', { files: { [name]: Buffer.from(`# Self check\n\n${name}\n`).toString('base64') } })
  fixtureId = fixture.fixture_id
  const file = fixture.files[name]

  const opened = await must('ui.action', { fixture_id: fixtureId, action: 'open', resource: file })
  const afterOpen = await must('observe.layout', { fixture_id: fixtureId })
  await must('ui.action', { fixture_id: fixtureId, action: 'press_view', view_id: opened.view_id })
  const view = await must('observe.view', { fixture_id: fixtureId, view_id: opened.view_id })
  const layout = await must('observe.layout', { fixture_id: fixtureId })
  const again = await must('ui.action', { fixture_id: fixtureId, action: 'open', resource: file })
  const viewAgain = await must('observe.view', { fixture_id: fixtureId, view_id: again.view_id })
  const instances = await must('observe.instances', { fixture_id: fixtureId })

  check('view shows the opened file', view.mounted === true && view.resource?.resource_id === name, {
    resource: view.resource,
    evidence: view.evidence.uri,
  })
  check('exactly one mounted element carries the view', view.mounted_elements === 1, {
    mounted_elements: view.mounted_elements,
    evidence: view.evidence.uri,
  })
  check('reopening reuses the view without a duplicate', again.view_id === opened.view_id && viewAgain.mounted_elements === 1, {
    first: opened.view_id,
    second: again.view_id,
    mounted_elements: viewAgain.mounted_elements,
    evidence: viewAgain.evidence.uri,
  })
  // An explicit open hands the keyboard to the opened editor (SPEC 15.8: moving and opening keep "the
  // expected focus target"; IDE-028 coherent focus), so typing goes to it without a press first.
  check('opening a file moves focus to the opened view', afterOpen.focus_target === opened.view_id, {
    focus_target: afterOpen.focus_target,
    focus_accessible: afterOpen.focus_accessible,
    evidence: afterOpen.evidence.uri,
  })
  check('a press into the opened view puts focus in it', view.focused === true && layout.focus_target === opened.view_id, {
    focused: view.focused,
    focus_target: layout.focus_target,
    focus_accessible: layout.focus_accessible,
    evidence: layout.evidence.uri,
  })
  check('one workspace runtime instance', instances.instances.length === 1, {
    instances: instances.instances,
    evidence: instances.evidence.uri,
  })
  code = failures.length ? 1 : 0
} catch (err) {
  if (!(err instanceof Stop)) console.log(JSON.stringify({ error: String(err) }))
} finally {
  if (fixtureId) await call('fixture.release', { fixture_id: fixtureId })
  child.stdin.end()
}
console.log(JSON.stringify({ result: code === 0 ? 'held' : code === 1 ? 'failed' : 'blocked', failures, fault: process.env.THEOREM_IDE_ADAPTER_FAULT || null }))
await new Promise((r) => child.once('exit', r))
process.exit(code)
