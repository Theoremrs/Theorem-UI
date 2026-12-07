// SOURCING: none — the IDE-068 / IDE-069 editing journey on the mounted /code page, driven through the
// acceptance adapter (adapter.mjs) over its NDJSON protocol the way ide-068-journey.mjs drives it. Every
// claim is one of the adapter's real readbacks: the mounted Editor (dom, a11y), the documents owner
// (theorem-ide-host documents.head / documents.history) and the checkout on disk (fs).
//
// The journey (closeout gap "live save, per-client undo, conflict ... through the mounted UI have no
// adapter journey"): a file opened from Files gets a draft and is saved with the Editor's own Save
// chord, so the bytes reach the disk; the person types, another actor then edits the same document
// through the owner, and the person's Undo takes back only the person's own typing, leaving the other
// actor's text; finally the file changes on disk under an unsaved draft, a Save does not overwrite the
// disk, and the person takes the disk's text.
//
//   THEOREM_EVIDENCE_ROOT=<dir> node scripts/e2e/terminal-ide-adapter/ide-068-editing-journey.mjs
//
// The adapter's environment (THEOREM_IDE_UI_ORIGIN and the rest) is passed through. Exit 0 = every
// check held; 1 = a check failed; 2 = blocked or infrastructure.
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
const text = (o) => Buffer.from(o?.bytes_base64 ?? '', 'base64').toString('utf8')

/** Reads `read` until `done` holds or the time is up; returns the last reading either way. */
async function until(read, done, ms = 15_000) {
  const end = Date.now() + ms
  let last = await read()
  while (!done(last) && Date.now() < end) {
    await wait(500)
    last = await read()
  }
  return last
}

let fixtureId = null
let code = 2
try {
  const hello = await must('hello', { run_id: `ide-068-editing-${Date.now()}`, runtime_target: 'local-mounted', spec_sha256: null, suite_sha256: null })
  console.log(JSON.stringify({ step: 'hello', candidate: hello.candidate ?? null, mounted_ui: hello.environment.mounted_ui }))
  const tag = randomUUID().slice(0, 8)
  const name = `editing-${tag}.txt`
  const initial = `first line ${tag}\nsecond line\n`
  const fixture = await must('fixture.create', { files: { [name]: Buffer.from(initial).toString('base64') } })
  fixtureId = fixture.fixture_id
  const file = fixture.files[name]
  const owner = () => must('observe.file', { fixture_id: fixtureId, resource: file })
  const disk = () => must('observe.disk', { fixture_id: fixtureId, resource: file })

  // 1. Open from Files, type a draft, and save it with the Editor's Save chord.
  const opened = await must('ui.action', { fixture_id: fixtureId, action: 'open', resource: file })
  const view = () => must('observe.view', { fixture_id: fixtureId, view_id: opened.view_id })
  await must('ui.action', { fixture_id: fixtureId, action: 'type', text: 'alpha ' })
  const drafted = await until(owner, (o) => text(o).includes('alpha '))
  const draftedView = await view()
  check('the draft reaches the documents owner, and the Editor shows it modified', text(drafted).includes('alpha ') && draftedView.dirty === true, {
    owner_revision: drafted.revision,
    dirty: draftedView.dirty,
    evidence: ev(drafted, draftedView),
  })
  const diskBefore = await disk()
  check('before Save the disk does not hold the draft', !text(diskBefore).includes('alpha '), { evidence: ev(diskBefore) })

  await must('ui.action', { fixture_id: fixtureId, action: 'save', view_id: opened.view_id })
  const saved = await until(disk, (d) => text(d).includes('alpha '))
  const savedView = await until(view, (v) => v.dirty === false, 10_000)
  const savedOwner = await owner()
  check("Save writes the owner's text to the disk, byte for byte", text(saved) === text(savedOwner) && text(saved).includes('alpha '), {
    disk_sha256: saved.sha256,
    owner_sha256: savedOwner.sha256,
    evidence: ev(saved, savedOwner),
  })
  check('after Save the Editor no longer shows the file modified', savedView.dirty === false, { dirty: savedView.dirty, evidence: ev(savedView) })

  // 2. Per-client undo: the person types, another actor then edits the same document through the owner,
  //    and the person's Undo takes back the person's typing only.
  await must('ui.action', { fixture_id: fixtureId, action: 'type', text: 'beta ' })
  const typed = await until(owner, (o) => text(o).includes('beta '))
  const other = `OTHER-${tag}\n`
  const end = [...text(typed)].length
  const edited = await must('owner.document.edit', {
    fixture_id: fixtureId,
    resource: file,
    actor_id: `agent:other-${tag}`,
    range: { start: end, end },
    text: other,
  })
  check("another actor's edit is accepted by the owner", edited.outcome === 'accepted', { edited })
  const withOther = await until(view, (v) => (v.rendered_text ?? '').includes(`OTHER-${tag}`), 10_000)
  check("the Editor shows the other actor's edit", (withOther.rendered_text ?? '').includes(`OTHER-${tag}`), { evidence: ev(withOther) })

  // One Undo at a time, each waited for until the owner has it (the Editor groups typing, so a word may
  // take more than one): a second press while the first is still on its way would take back more.
  let undone = await owner()
  const presses = []
  for (let i = 0; i < 6 && text(undone).includes('beta'); i += 1) {
    const before = undone.revision
    await must('ui.action', { fixture_id: fixtureId, action: 'undo', view_id: opened.view_id })
    undone = await until(owner, (o) => o.revision !== before, 30_000)
    presses.push({ before, after: undone.revision })
    if (undone.revision === before) break
  }
  console.log(JSON.stringify({ observed: 'undo presses', presses }))
  const undoneView = await view()
  check("Undo takes back the person's typing in the owner", !text(undone).includes('beta'), {
    owner_revision: undone.revision,
    evidence: ev(undone),
  })
  check("Undo leaves the other actor's later edit and the person's saved text in place", text(undone).includes(`OTHER-${tag}`) && text(undone).includes('alpha '), {
    evidence: ev(undone),
  })
  check('the Editor shows what the owner holds after Undo', !(undoneView.rendered_text ?? '').includes('beta') && (undoneView.rendered_text ?? '').includes(`OTHER-${tag}`), {
    evidence: ev(undoneView),
  })
  const history = await must('observe.operations', { fixture_id: fixtureId, resource: file })
  const actors = [...new Set(history.events.map((e) => e.actor_id))]
  check("the owner's history names both actors' operations", actors.length >= 2 && actors.includes(`agent:other-${tag}`), {
    actors,
    operations: history.events.length,
    evidence: ev(history),
  })

  // 3. The file changes on disk under an unsaved draft: Save does not overwrite it, and the person takes the disk.
  await must('ui.action', { fixture_id: fixtureId, action: 'save', view_id: opened.view_id })
  await until(view, (v) => v.dirty === false, 10_000)
  await must('ui.action', { fixture_id: fixtureId, action: 'type', text: 'gamma ' })
  await until(owner, (o) => text(o).includes('gamma '))
  const external = `changed on disk ${tag}\n`
  await must('fixture.external_write', { fixture_id: fixtureId, resource: file, bytes_base64: Buffer.from(external).toString('base64') })
  const conflicted = await until(view, (v) => /changed on disk|conflict|Take the file on disk/i.test(v.rendered_text ?? ''), 15_000)
  check('the Editor tells the person the file changed on disk', /changed on disk|conflict|Take the file on disk/i.test(conflicted.rendered_text ?? ''), {
    evidence: ev(conflicted),
  })
  await must('ui.action', { fixture_id: fixtureId, action: 'save', view_id: opened.view_id })
  await wait(3000)
  const notOverwritten = await disk()
  check("Save under the disk's change does not overwrite the disk", text(notOverwritten) === external, {
    disk_sha256: notOverwritten.sha256,
    evidence: ev(notOverwritten),
  })
  await must('ui.action', { fixture_id: fixtureId, action: 'key', key: 'Alt+d' })
  const tookDisk = await until(owner, (o) => text(o) === external, 10_000)
  const tookView = await view()
  check("taking the disk puts the disk's text in the owner and the Editor", text(tookDisk) === external && (tookView.rendered_text ?? '').includes(`changed on disk ${tag}`), {
    owner_revision: tookDisk.revision,
    evidence: ev(tookDisk, tookView),
  })

  code = checks.every((c) => c.ok) ? 0 : 1
} catch (error) {
  if (!(error instanceof Stop)) console.log(JSON.stringify({ step: 'journey', error: String(error) }))
  code = 2
} finally {
  if (fixtureId) await call('fixture.release', { fixture_id: fixtureId })
  child.stdin.end()
  const failed = checks.filter((c) => !c.ok).map((c) => c.check)
  console.log(JSON.stringify({ summary: { checks: checks.length, failed, exit: code } }))
  setTimeout(() => process.exit(code), 500)
}
