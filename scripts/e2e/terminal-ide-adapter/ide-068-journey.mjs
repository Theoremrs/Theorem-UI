// SOURCING: none — the IDE-068 / TR-I04-03 route journey, driven through the acceptance adapter (adapter.mjs)
// over its NDJSON protocol the way self-check.mjs drives it, so every claim is one of the adapter's real
// readbacks (dom, a11y, hit_test, pty, process, owner, fs) with its retained evidence file; nothing here
// reads the page itself or keeps a model of it.
//
// The journey: the legacy /ide link with a target resolves to /code keeping its query and fragment; a
// file opened from Files takes the keyboard and gets an unsaved draft; the Terminal attaches to a real
// Herdr PTY; the panels split, maximize and restore, then the Editor and the Terminal are closed and
// reopened (their panels unmount and mount again). The draft (view and owner), the PTY (process
// identity and the bytes it reads) and the view identities survive, the composer stays reachable beside
// the panels, and a second project's workspace gets its own runtime that shows none of the first's state.
//
//   THEOREM_EVIDENCE_ROOT=<dir> node scripts/e2e/terminal-ide-adapter/ide-068-journey.mjs
//
// The adapter's environment (THEOREM_IDE_UI_ORIGIN and the rest) is passed through. Exit 0 = every
// check held; 1 = a check failed; 2 = blocked or infrastructure.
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
const composerReachable = (layout) => layout.composer.visible && layout.composer.center_hit_target === 'composer-input'
const attached = (view) => Boolean(view.rendered_text) && !/Nothing has started|Choose a session or a profile/.test(view.rendered_text)
/** The runtime key's project half (`<account>\0<project>`); none when the key has no project half. */
const projectOf = (instanceId) => instanceId.split('\0')[1] ?? null

let fixtureId = null
let code = 2
let original = null
try {
  const hello = await must('hello', { run_id: `ide-068-${Date.now()}`, runtime_target: 'local-mounted', spec_sha256: null, suite_sha256: null })
  console.log(JSON.stringify({ step: 'hello', candidate: hello.candidate ?? null, mounted_ui: hello.environment.mounted_ui }))
  const tag = randomUUID().slice(0, 8)
  const name = `journey-${tag}.txt`
  const fixture = await must('fixture.create', {
    files: { [name]: Buffer.from(`IDE-068 journey ${tag}\n`).toString('base64') },
    features: { terminal_recorder: true },
  })
  fixtureId = fixture.fixture_id
  const file = fixture.files[name]
  const session = fixture.terminal.session_id

  // 1. The legacy link: /ide with a target resolves to /code, keeping the query and fragment, replacing history.
  const before = await must('observe.location', { fixture_id: fixtureId })
  const target = `?file=${encodeURIComponent(name)}&line=1&journey=${tag}`
  await must('ui.action', { fixture_id: fixtureId, action: 'navigate', path: `/ide${target}#L1` })
  const resolved = await must('observe.location', { fixture_id: fixtureId })
  check('/ide?<target> resolves to /code keeping the query and fragment', resolved.pathname === '/code' && resolved.search === target && resolved.hash === '#L1', {
    from: `/ide${target}#L1`,
    to: resolved.href,
    evidence: ev(resolved),
  })
  check('the redirect replaces the /ide entry (one history entry for the visit, not two)', resolved.history_length === before.history_length + 1, {
    history_before: before.history_length,
    history_after: resolved.history_length,
    evidence: ev(before, resolved),
  })
  const instances0 = await must('observe.instances', { fixture_id: fixtureId })
  original = instances0.instances[0]?.instance_id ?? null

  // 2. Open from Files: the Editor shows the file and takes the keyboard; type a draft.
  const opened = await must('ui.action', { fixture_id: fixtureId, action: 'open', resource: file })
  const afterOpen = await must('observe.layout', { fixture_id: fixtureId })
  check('opening the file moves focus to the opened Editor', afterOpen.focus_target === opened.view_id, {
    focus_target: afterOpen.focus_target,
    focus_accessible: afterOpen.focus_accessible,
    evidence: ev(afterOpen),
  })
  await must('ui.action', { fixture_id: fixtureId, action: 'type', text: 'draft-068 ' })
  await wait(1500)
  const drafted = await must('observe.view', { fixture_id: fixtureId, view_id: opened.view_id })
  const ownerDrafted = await must('observe.file', { fixture_id: fixtureId, resource: file })
  const diskDrafted = await must('observe.disk', { fixture_id: fixtureId, resource: file })
  const ownerText = (o) => Buffer.from(o.bytes_base64, 'base64').toString('utf8')
  check('the Editor holds an unsaved draft (view dirty, text drawn)', drafted.dirty === true && drafted.rendered_text.includes('draft-068'), {
    dirty: drafted.dirty,
    evidence: ev(drafted),
  })
  check('the documents owner holds the draft and the disk does not', ownerText(ownerDrafted).includes('draft-068') && !Buffer.from(diskDrafted.bytes_base64 ?? '', 'base64').toString('utf8').includes('draft-068'), {
    owner_revision: ownerDrafted.revision,
    evidence: ev(ownerDrafted, diskDrafted),
  })

  // 3. The Terminal attaches to the Herdr PTY the fixture started; a line typed reaches the process once.
  await must('ui.action', { fixture_id: fixtureId, action: 'view.adopt', view_id: 'code:terminal' })
  await must('ui.action', { fixture_id: fixtureId, action: 'tab.show', view_id: 'code:terminal' })
  await wait(1500)
  const chooser = await must('observe.view', { fixture_id: fixtureId, view_id: 'code:terminal' })
  console.log(JSON.stringify({ observed: 'terminal chooser', rendered_text: chooser.rendered_text?.slice(0, 600), evidence: ev(chooser) }))
  // The chooser lists the fixture's running Herdr session under its session id ("Existing sessions (Enter attaches)").
  await must('ui.action', { fixture_id: fixtureId, action: 'terminal.choose', option: session.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') })
  await wait(2500)
  const process0 = await must('observe.process', { fixture_id: fixtureId, session_id: session })
  const recorder0 = await must('observe.terminal_recorder', { fixture_id: fixtureId, session_id: session })
  await must('ui.action', { fixture_id: fixtureId, action: 'type', text: `pty-068-${tag}` })
  await must('ui.action', { fixture_id: fixtureId, action: 'key', key: 'Enter' })
  await wait(1500)
  const recorder1 = await must('observe.terminal_recorder', { fixture_id: fixtureId, session_id: session })
  const termView1 = await must('observe.view', { fixture_id: fixtureId, view_id: 'code:terminal' })
  const typedOnce = (rec) => rec.lines.filter((l) => String(l).includes(`pty-068-${tag}`)).length
  check('the Terminal is attached to the PTY: the typed line reached the process exactly once', typedOnce(recorder1) === 1 && attached(termView1), {
    lines_before: recorder0.lines.length,
    lines_after: recorder1.lines.length,
    evidence: ev(recorder0, recorder1, termView1),
  })

  // 4. Split, maximize and restore the panel group.
  await must('ui.action', { fixture_id: fixtureId, action: 'tab.show', view_id: opened.view_id })
  const split = await must('ui.action', { fixture_id: fixtureId, action: 'tabs.split' })
  await wait(800)
  const splitMounts = await must('observe.instances', { fixture_id: fixtureId })
  const splitEditor = await must('observe.view', { fixture_id: fixtureId, view_id: opened.view_id })
  const splitLayout = await must('observe.layout', { fixture_id: fixtureId })
  check('split: the group shows two panels side by side with the Editor one of them', split.pressed === true && splitEditor.visible === true, {
    editor_rect: splitEditor.rect,
    evidence: ev(splitEditor, splitLayout),
  })
  const maximized = await must('ui.action', { fixture_id: fixtureId, action: 'tabs.maximize' })
  await wait(600)
  const maxEditor = await must('observe.view', { fixture_id: fixtureId, view_id: opened.view_id })
  const restored = await must('ui.action', { fixture_id: fixtureId, action: 'tabs.maximize' })
  await wait(600)
  const restoredLayout = await must('observe.layout', { fixture_id: fixtureId })
  check('maximize then restore: the Editor grows, then the companion composer is reachable again', maximized.pressed === true && restored.pressed === false && maxEditor.rect.width > splitEditor.rect.width && composerReachable(restoredLayout), {
    split_width: splitEditor.rect.width,
    maximized_width: maxEditor.rect.width,
    evidence: ev(maxEditor, restoredLayout),
  })
  await must('ui.action', { fixture_id: fixtureId, action: 'tabs.split' })

  // 5. Move: close the Editor and the Terminal (their panels unmount) and reopen them (they mount again).
  const editorClosed = await must('ui.action', { fixture_id: fixtureId, action: 'tab.close', view_id: opened.view_id })
  const terminalClosed = await must('ui.action', { fixture_id: fixtureId, action: 'tab.close', view_id: 'code:terminal' })
  const gone = await must('observe.view', { fixture_id: fixtureId, view_id: opened.view_id })
  const processClosed = await must('observe.process', { fixture_id: fixtureId, session_id: session })
  await must('ui.action', { fixture_id: fixtureId, action: 'tab.reopen', view_id: opened.view_id, label: editorClosed.label })
  await must('ui.action', { fixture_id: fixtureId, action: 'tab.reopen', view_id: 'code:terminal', label: terminalClosed.label })
  // The tab opened last is the one in front; what the Editor draws is read with the Editor in front.
  await must('ui.action', { fixture_id: fixtureId, action: 'tab.show', view_id: opened.view_id })
  await wait(2500)
  const back = await must('observe.view', { fixture_id: fixtureId, view_id: opened.view_id })
  const ownerBack = await must('observe.file', { fixture_id: fixtureId, resource: file })
  check('closing the tab unmounted the Editor view, reopening mounted the same view again', gone.mounted === false && back.mounted === true && back.mounted_elements === 1, {
    closed_mounted: gone.mounted,
    reopened_mounted_elements: back.mounted_elements,
    evidence: ev(gone, back),
  })
  check('the draft survived the remount: same file, still dirty, drawn, and held by the owner', back.resource?.resource_id === name && back.dirty === true && back.rendered_text.includes('draft-068') && ownerText(ownerBack).includes('draft-068'), {
    resource: back.resource,
    dirty: back.dirty,
    evidence: ev(back, ownerBack),
  })
  await must('ui.action', { fixture_id: fixtureId, action: 'tab.show', view_id: 'code:terminal' })
  await wait(1500)
  const process1 = await must('observe.process', { fixture_id: fixtureId, session_id: session })
  const termBack = await must('observe.view', { fixture_id: fixtureId, view_id: 'code:terminal' })
  check('the PTY survived the remount: same process and incarnation, while closed and after', process1.process_id === process0.process_id && process1.incarnation === process0.incarnation && processClosed.process_id === process0.process_id, {
    before: { pid: process0.process_id, incarnation: process0.incarnation, epoch: process0.binding_epoch },
    closed: { pid: processClosed.process_id, incarnation: processClosed.incarnation },
    after: { pid: process1.process_id, incarnation: process1.incarnation, epoch: process1.binding_epoch },
    evidence: ev(process0, processClosed, process1),
  })
  await must('ui.action', { fixture_id: fixtureId, action: 'press_view', view_id: 'code:terminal' })
  await must('ui.action', { fixture_id: fixtureId, action: 'type', text: `again-068-${tag}` })
  await must('ui.action', { fixture_id: fixtureId, action: 'key', key: 'Enter' })
  await wait(1500)
  const recorder2 = await must('observe.terminal_recorder', { fixture_id: fixtureId, session_id: session })
  check('the reopened Terminal is attached to the same PTY: a new line reaches it exactly once, the old one is not replayed', attached(termBack) && recorder2.lines.filter((l) => String(l).includes(`again-068-${tag}`)).length === 1 && typedOnce(recorder2) === 1, {
    lines: recorder2.lines.length,
    evidence: ev(termBack, recorder2),
  })
  const layoutBack = await must('observe.layout', { fixture_id: fixtureId })
  check('the composer is reachable in companion placement after the moves (hit test)', composerReachable(layoutBack), {
    composer: layoutBack.composer,
    evidence: ev(layoutBack),
  })
  const instancesBack = await must('observe.instances', { fixture_id: fixtureId })
  check('every panel still reads one workspace runtime, the same one', instancesBack.instances.length === 1 && instancesBack.instances[0].instance_id === original && splitMounts.instances.length === 1, {
    instances: instancesBack.instances,
    evidence: ev(splitMounts, instancesBack),
  })

  // 6. Two workspaces: another project of the account binds its own runtime and none of this one's state.
  const second = await must('ui.action', { fixture_id: fixtureId, action: 'project.switch', title: 'IDE-068 second workspace' })
  await wait(1500)
  const instancesB = await must('observe.instances', { fixture_id: fixtureId })
  const editorB = await must('observe.view', { fixture_id: fixtureId, view_id: opened.view_id })
  check('a second project gets its own runtime and workspace, never the first one', second.rebound && instancesB.instances.length === 1 && instancesB.instances[0].instance_id !== original && projectOf(instancesB.instances[0].instance_id) === second.project_id && instancesB.instances[0].workspace_id !== instancesBack.instances[0].workspace_id, {
    rebound: second.rebound,
    first: instancesBack.instances[0],
    second: instancesB.instances[0],
    evidence: ev(instancesB),
  })
  check("the second workspace's Editor shows none of the first's file, draft or unsaved mark", editorB.resource?.resource_id !== name && !(editorB.rendered_text ?? '').includes('draft-068') && editorB.dirty === false, {
    resource: editorB.resource,
    dirty: editorB.dirty,
    evidence: ev(editorB),
  })
  await must('ui.action', { fixture_id: fixtureId, action: 'project.switch', project_id: second.previous_project_id })
  await wait(1500)
  const instancesA = await must('observe.instances', { fixture_id: fixtureId })
  check('switching back binds the first runtime again', instancesA.instances.length === 1 && instancesA.instances[0].instance_id === original, {
    instances: instancesA.instances,
    evidence: ev(instancesA),
  })
  code = checks.every((c) => c.ok) ? 0 : 1
} catch (err) {
  if (!(err instanceof Stop)) console.log(JSON.stringify({ error: String(err?.stack ?? err) }))
  // A step that could not run leaves the journey blocked, unless a check had already failed.
  code = checks.some((c) => !c.ok) ? 1 : 2
} finally {
  if (fixtureId) await call('fixture.release', { fixture_id: fixtureId })
  child.stdin.end()
}
const summary = {
  result: code === 0 ? 'held' : code === 1 ? 'failed' : 'blocked',
  failures: checks.filter((c) => !c.ok).map((c) => c.check),
  checks: checks.length,
  fault: process.env.THEOREM_IDE_ADAPTER_FAULT || null,
}
if (process.env.THEOREM_EVIDENCE_ROOT) {
  fs.writeFileSync(path.join(process.env.THEOREM_EVIDENCE_ROOT, 'journey-summary.json'), `${JSON.stringify({ ...summary, rows: checks }, null, 2)}\n`)
}
console.log(JSON.stringify(summary))
process.exitCode = code
