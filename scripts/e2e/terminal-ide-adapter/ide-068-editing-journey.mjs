// SOURCING: none — the IDE-068 / IDE-069 editing journey on the mounted /code page, driven through the
// acceptance adapter (adapter.mjs) over its NDJSON protocol the way ide-068-journey.mjs drives it. Every
// claim is one of the adapter's real readbacks: the mounted Editor (dom, a11y), the documents owner
// (theorem-ide-host documents.head / documents.history) and the checkout on disk (fs).
//
// The journey: a file with non-ASCII text and CRLF line ends is opened from Files, typed in and saved
// with the Editor's Save chord; the person types, another actor edits the same document through the
// owner, and the person's Undo takes back only the person's typing; an edit whose answer is cut after
// the owner committed it lands once and the Editor goes on sending; the file changes on disk under an
// unsaved draft, a Save does not overwrite it, and the person takes the disk; a second disk change is
// answered with Keep the editor's text and a Save. Owner and disk are compared as exact bytes.
//
//   THEOREM_IDE_SPEC=<SPEC-THEOREM-IDE-0.1.md> THEOREM_EVIDENCE_ROOT=<dir> \
//     node scripts/e2e/terminal-ide-adapter/ide-068-editing-journey.mjs
//
// The adapter's environment (THEOREM_IDE_UI_ORIGIN and the rest) is passed through. Exit 0 = every
// check held; 1 = a check failed; 2 = blocked or infrastructure.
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
    run_id: `ide-068-editing-${Date.now()}`,
    runtime_target: 'local-mounted',
    spec_sha256: sha256(fs.readFileSync(specPath)),
    suite_sha256: sha256(fs.readFileSync(here)),
  })
  console.log(
    JSON.stringify({
      step: 'hello',
      candidate: hello.candidate,
      adapter_sha256: hello.adapter_sha256,
      spec_sha256: hello.spec_sha256,
      suite_sha256: hello.suite_sha256,
      mounted_ui: hello.environment.mounted_ui,
    }),
  )
  if (!hello.candidate?.ui_commit || !hello.candidate?.host_commit || !hello.candidate?.builds?.host || !hello.spec_sha256 || !hello.suite_sha256) {
    throw new Stop('hello did not bind the candidate commits, the host build, the spec and the suite')
  }

  const tag = randomUUID().slice(0, 8)
  const name = `editing-${tag}.txt`
  // Non-ASCII (two-byte and astral) characters and CRLF line ends: the owner and disk must keep them byte for byte.
  const initial = `first line ${tag} café 😀\r\nsecond line\r\n`
  const fixture = await must('fixture.create', { files: { [name]: Buffer.from(initial).toString('base64') } })
  fixtureId = fixture.fixture_id
  const file = fixture.files[name]
  const owner = () => must('observe.file', { fixture_id: fixtureId, resource: file })
  const disk = () => must('observe.disk', { fixture_id: fixtureId, resource: file })
  const operations = () => must('observe.operations', { fixture_id: fixtureId, resource: file })

  // 1. Open from Files, type a draft, and save it with the Editor's Save chord.
  const opened = await must('ui.action', { fixture_id: fixtureId, action: 'open', resource: file })
  const view = () => must('observe.view', { fixture_id: fixtureId, view_id: opened.view_id })
  const typedAlpha = await must('ui.action', { fixture_id: fixtureId, action: 'type', text: 'alpha ' })
  console.log(JSON.stringify({ observed: 'keyboard dispatch', action: 'type alpha', dispatch: typedAlpha }))
  const withAlpha = `alpha ${initial}`
  const drafted = await until(owner, (o) => same(o, withAlpha))
  const draftedView = await view()
  check('the owner accepts the typed draft exactly, CRLF and non-ASCII intact', same(drafted, withAlpha), {
    owner_revision: drafted.revision,
    owner_sha256: sha256(bytes(drafted)),
    expected_sha256: sha256(Buffer.from(withAlpha)),
    evidence: ev(drafted),
  })
  check('the Editor shows the draft modified', draftedView.dirty === true, { dirty: draftedView.dirty, evidence: ev(draftedView) })
  const diskBefore = await disk()
  check('before Save the disk holds the original bytes', same(diskBefore, initial), { evidence: ev(diskBefore) })

  await must('ui.action', { fixture_id: fixtureId, action: 'save', view_id: opened.view_id })
  const saved = await until(disk, (d) => same(d, withAlpha))
  const savedView = await until(view, (v) => v.dirty === false, 10_000)
  const savedOwner = await owner()
  check("Save writes the owner's bytes to the disk exactly", same(saved, withAlpha) && bytes(saved).equals(bytes(savedOwner)), {
    disk_sha256: sha256(bytes(saved)),
    owner_sha256: sha256(bytes(savedOwner)),
    evidence: ev(saved, savedOwner),
  })
  check('after Save the Editor no longer shows the file modified', savedView.dirty === false, { dirty: savedView.dirty, evidence: ev(savedView) })

  // 2. Per-client undo: the person types, another actor then edits the same document through the owner,
  //    and the person's Undo takes back the person's typing only.
  await must('ui.action', { fixture_id: fixtureId, action: 'type', text: 'beta ' })
  const withBeta = `alpha beta ${initial}`
  const typed = await until(owner, (o) => same(o, withBeta))
  check("the person's second word reaches the owner exactly where it was typed", same(typed, withBeta), { evidence: ev(typed) })
  const other = `OTHER-${tag}\n`
  const end = [...withBeta].length
  const edited = await must('owner.document.edit', {
    fixture_id: fixtureId,
    resource: file,
    actor_id: `agent:other-${tag}`,
    range: { start: end, end },
    text: other,
  })
  check("another actor's edit is accepted by the owner", edited.outcome === 'accepted' && Boolean(edited.operation_id), { edited })
  const withOther = withBeta + other
  const afterOther = await until(owner, (o) => same(o, withOther))
  const otherView = await until(view, (v) => shown(v).includes(`OTHER-${tag}`), 10_000)
  check("the owner holds both actors' text exactly", same(afterOther, withOther), { evidence: ev(afterOther) })
  check("the Editor shows the other actor's edit", shown(otherView).includes(`OTHER-${tag}`), { evidence: ev(otherView) })

  // One Undo at a time, each waited for until the owner moves to a new revision (the Editor groups
  // typing, so a word may take more than one press). The loop ends on the exact expected bytes.
  const afterUndo = withAlpha + other
  let undone = afterOther
  const presses = []
  for (let i = 0; i < 6 && !same(undone, afterUndo); i += 1) {
    const before = undone.revision
    await must('ui.action', { fixture_id: fixtureId, action: 'undo', view_id: opened.view_id })
    undone = await until(owner, (o) => o.revision !== before, 30_000)
    presses.push({ before, after: undone.revision })
    if (undone.revision === before) break
  }
  console.log(JSON.stringify({ observed: 'undo presses', presses }))
  const undoneView = await view()
  check("Undo takes back exactly the person's second word: the owner holds the saved text and the other actor's", same(undone, afterUndo), {
    owner_revision: undone.revision,
    owner_sha256: sha256(bytes(undone)),
    expected_sha256: sha256(Buffer.from(afterUndo)),
    evidence: ev(undone),
  })
  check('the Editor shows what the owner holds after Undo', !shown(undoneView).includes('beta') && shown(undoneView).includes(`OTHER-${tag}`) && shown(undoneView).includes('alpha'), {
    evidence: ev(undoneView),
  })
  // A blocked readback is reported, never counted as held or failed.
  console.log(JSON.stringify({ blocked: 'selection after Undo', reason: 'observe.view exposes no caret readback' }))
  const history = await operations()
  const otherEvent = history.events.find((e) => e.operation_id === edited.operation_id)
  check("the owner's history has the other actor's exact operation once, under its actor", otherEvent?.actor_id === `agent:other-${tag}` && otherEvent?.revisions === 1, {
    other: otherEvent ?? null,
    operations: history.events.length,
    evidence: ev(history),
  })
  check('no operation in the history was applied twice', history.events.every((e) => e.revisions === 1), {
    repeated: history.events.filter((e) => e.revisions !== 1),
  })
  const diskAfterUndo = await disk()
  check('the unsaved Undo leaves the disk at the saved bytes', same(diskAfterUndo, withAlpha), { evidence: ev(diskAfterUndo) })

  // 3. A lost answer: the owner commits the edit, the answer is cut before the page reads it.
  await must('ui.action', { fixture_id: fixtureId, action: 'save', view_id: opened.view_id })
  await until(view, (v) => v.dirty === false, 10_000)
  const armed = await must('fault.trigger', { fixture_id: fixtureId, boundary: 'owner-response', mode: 'drop-after-commit', operation: 'documents.edit' })
  console.log(JSON.stringify({ observed: 'fault armed', armed }))
  await must('ui.action', { fixture_id: fixtureId, action: 'type', text: 'delta ' })
  const committed = await until(owner, (o) => text(o).includes('delta '))
  const dropped = (await must('fault.trigger', { fixture_id: fixtureId, boundary: 'owner-response', mode: 'observe' })).dropped
  const cut = dropped.at(-1)
  check("the owner committed the edit whose answer was cut (the owner's own answer, not a fake refusal)", cut?.cut === true && cut?.status === 200 && Boolean(cut?.operation_id) && occurrences(text(committed), 'delta ') === 1, {
    cut: cut ? { cut: cut.cut, cut_error: cut.cut_error, status: cut.status, operation_id: cut.operation_id, base_revision: cut.base_revision, answer: (cut.body ?? '').slice(0, 300) } : null,
    owner_revision: committed.revision,
    evidence: ev(committed),
  })
  const settledView = await until(view, (v) => shown(v).includes('delta '), 15_000)
  console.log(JSON.stringify({ observed: 'editor after the cut answer', rendered_excerpt: shown(settledView).slice(0, 400), dirty: settledView.dirty }))
  // The Editor may hold the edit as unknown until asked; Send the edit again (Alt+R) is its own recovery.
  let resent = null
  await must('ui.action', { fixture_id: fixtureId, action: 'type', text: 'epsilon ' })
  let continued = await until(owner, (o) => text(o).includes('epsilon '), 10_000)
  if (!text(continued).includes('epsilon ')) {
    resent = await must('ui.action', { fixture_id: fixtureId, action: 'key', key: 'Alt+r' })
    continued = await until(owner, (o) => text(o).includes('epsilon '), 15_000)
  }
  const settled = (await must('fault.trigger', { fixture_id: fixtureId, boundary: 'owner-response', mode: 'observe' })).dropped.at(-1)
  console.log(JSON.stringify({ observed: 'recovery', resent_with_alt_r: Boolean(resent), same_operation_answers: settled?.retries ?? [] }))
  const afterCut = await operations()
  const cutEvent = afterCut.events.find((e) => e.operation_id === cut?.operation_id)
  check('the cut edit is in the owner once: one revision under its operation id, its text once', cutEvent?.revisions === 1 && occurrences(text(continued), 'delta ') === 1, {
    event: cutEvent ?? null,
    evidence: ev(afterCut, continued),
  })
  check('the Editor goes on sending after the cut answer: the next word reaches the owner', occurrences(text(continued), 'epsilon ') === 1, {
    owner_revision: continued.revision,
    evidence: ev(continued),
  })
  const cutView = await until(view, (v) => shown(v).includes('epsilon '), 10_000)
  check('the Editor shows each word once, nothing duplicated or lost', occurrences(shown(cutView), 'delta ') === 1 && occurrences(shown(cutView), 'epsilon ') === 1, {
    evidence: ev(cutView),
  })

  // 4. The file changes on disk under an unsaved draft: Save does not overwrite it, and the person takes the disk.
  await must('ui.action', { fixture_id: fixtureId, action: 'save', view_id: opened.view_id })
  await until(view, (v) => v.dirty === false, 10_000)
  await must('ui.action', { fixture_id: fixtureId, action: 'type', text: 'gamma ' })
  await until(owner, (o) => text(o).includes('gamma '))
  const external = `outside edit ${tag} ñ\r\n`
  await must('fixture.external_write', { fixture_id: fixtureId, resource: file, bytes_base64: Buffer.from(external).toString('base64') })
  const conflicted = await until(view, (v) => NOTICE.test(shown(v)), 15_000)
  check('the Editor tells the person the file changed on disk', NOTICE.test(shown(conflicted)), { evidence: ev(conflicted) })
  const ownerBeforeSave = await owner()
  await must('ui.action', { fixture_id: fixtureId, action: 'save', view_id: opened.view_id })
  // No sleep: the disk is read throughout a window after the press, so a late write would be seen.
  const window = await throughout(disk, 5_000)
  check("Save under the disk's change never overwrites the disk, early or late", window.every((d) => same(d, external)), {
    readings: window.length,
    changed: window.filter((d) => !same(d, external)).map((d) => sha256(bytes(d))),
    evidence: ev(window.at(-1)),
  })
  const keptDraft = await owner()
  check('the refused Save keeps the draft in the owner', bytes(keptDraft).equals(bytes(ownerBeforeSave)) && text(keptDraft).includes('gamma '), { evidence: ev(keptDraft) })
  const tookDispatch = await must('ui.action', { fixture_id: fixtureId, action: 'key', key: 'Alt+d' })
  console.log(JSON.stringify({ observed: 'keyboard dispatch', action: 'Alt+D take disk', dispatch: tookDispatch }))
  const tookDisk = await until(owner, (o) => same(o, external), 10_000)
  const tookView = await until(view, (v) => shown(v).includes(`outside edit ${tag}`), 10_000)
  check("taking the disk puts the disk's exact bytes in the owner", same(tookDisk, external), { owner_revision: tookDisk.revision, evidence: ev(tookDisk) })
  check("the Editor shows the disk's text after taking it", shown(tookView).includes(`outside edit ${tag}`) && !shown(tookView).includes('gamma'), { evidence: ev(tookView) })

  // 5. Again, but the person keeps the editor's text and saves it over the disk's change.
  // Where the caret lands after taking the disk is not readable here, so the person's text is what the
  // owner holds once the word arrives: the disk's bytes with 'zeta ' added once, nothing else.
  await must('ui.action', { fixture_id: fixtureId, action: 'type', text: 'zeta ' })
  const typedZeta = await until(owner, (o) => text(o).includes('zeta '))
  const mine = text(typedZeta)
  check("the person's word goes into the disk's text once and nothing else changes", occurrences(mine, 'zeta ') === 1 && mine.replace('zeta ', '') === external, {
    owner_revision: typedZeta.revision,
    evidence: ev(typedZeta),
  })
  const external2 = `second outside edit ${tag}\r\n`
  await must('fixture.external_write', { fixture_id: fixtureId, resource: file, bytes_base64: Buffer.from(external2).toString('base64') })
  const conflicted2 = await until(view, (v) => NOTICE.test(shown(v)), 15_000)
  check('the Editor tells the person about the second disk change', NOTICE.test(shown(conflicted2)), { evidence: ev(conflicted2) })
  const keepDispatch = await must('ui.action', { fixture_id: fixtureId, action: 'key', key: 'Alt+k' })
  console.log(JSON.stringify({ observed: 'keyboard dispatch', action: "Alt+K keep the editor's text", dispatch: keepDispatch }))
  const keptView = await view()
  console.log(JSON.stringify({ observed: 'editor after Keep', dirty: keptView.dirty, notice: (shown(keptView).match(/[^\n]*(disk|Keep|Take|conflict)[^\n]*/gi) ?? []).slice(0, 4) }))
  await must('ui.action', { fixture_id: fixtureId, action: 'save', view_id: opened.view_id })
  const keptDisk = await until(disk, (d) => same(d, mine), 15_000)
  const keptOwner = await owner()
  check("keeping the editor's text and saving writes the person's exact bytes over the disk's change", same(keptDisk, mine) && same(keptOwner, mine), {
    disk_sha256: sha256(bytes(keptDisk)),
    expected_sha256: sha256(Buffer.from(mine)),
    evidence: ev(keptDisk, keptOwner),
  })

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
