// SOURCING: none — the IDE-068 Markdown presentation journey on the mounted single-panel /code Editor,
// driven through the acceptance adapter (adapter.mjs) over its NDJSON protocol the way
// ide-068-editing-journey.mjs drives it. Every claim is one of the adapter's real readbacks: the mounted
// panel's semantic overlay and Chrome's accessibility tree (observe.presentation: dom, a11y), the mounted
// module (observe.view: dom, a11y), the documents owner (observe.file: owner), the checkout on disk
// (observe.disk: fs), Git (observe.git: fs) and the PTY's recorder (observe.terminal_recorder).
//
// The journey: the served terminal wasm is the one this run names; a .md file is opened from Files and
// shown another way by the default chords (Mod+Alt+F8 the next way, Mod+Alt+F7 the chooser) and by a
// choice in the chooser, Escape giving the keys back to the panel; a Visual block is typed into and left
// unsaved; the panel is moved (the tab group split, then the tab closed and reopened) and its presentation
// and draft are read back from the real panel. Negative controls: the chords on a .rs file and on a
// terminal do nothing to them; a swap with unsaved edits is refused and keeps the draft; a file revealed
// at a Git revision never mounts writable.
//
//   THEOREM_IDE_SPEC=<SPEC-THEOREM-IDE-0.1.md> THEOREM_EVIDENCE_ROOT=<dir> \
//     node scripts/e2e/terminal-ide-adapter/ide-068-markdown-journey.mjs
//
// The adapter's environment (THEOREM_IDE_UI_ORIGIN, THEOREM_UI_WASM and the rest) is passed through.
// THEOREM_EXPECTED_WASM_SHA256 names the terminal wasm this run is bound to. Exit 0 = every check held;
// 1 = a check failed; 2 = blocked or infrastructure.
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
// The first mount of /code on a large store can take minutes; hello waits for it.
const HELLO_TIMEOUT_MS = Number(process.env.THEOREM_IDE_UI_MOUNT_TIMEOUT_MS || 120_000) + 60_000
const NEXT = 'ControlOrMeta+Alt+F8'
const CHOOSE = 'ControlOrMeta+Alt+F7'

const child = spawn(process.execPath, [adapterPath], { stdio: ['pipe', 'pipe', 'inherit'], env: process.env })
const pending = new Map()
readline.createInterface({ input: child.stdout }).on('line', (line) => {
  const reply = JSON.parse(line)
  pending.get(reply.request_id)?.(reply)
  pending.delete(reply.request_id)
})
let exited = null
child.on('exit', (status) => {
  exited = { kind: 'adapter_exited', status }
  for (const resolve of pending.values()) resolve({ error: { kind: 'adapter_exited', status } })
  pending.clear()
})

function call(method, params, timeoutMs = CALL_TIMEOUT_MS) {
  const request_id = randomUUID()
  if (exited) return Promise.resolve({ error: exited })
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(request_id)
      resolve({ error: { kind: 'timeout', after_ms: timeoutMs } })
    }, timeoutMs)
    pending.set(request_id, (reply) => {
      clearTimeout(timer)
      resolve(reply)
    })
    child.stdin.write(`${JSON.stringify({ protocol: 'theorem-ide-acceptance/1', request_id, method, params })}\n`)
  })
}

class Stop extends Error {}
async function must(method, params, timeoutMs) {
  const reply = await call(method, params, timeoutMs)
  if (reply.error) {
    console.log(JSON.stringify({ step: method, params, error: reply.error }))
    throw new Stop(`${method}: ${reply.error.kind}${reply.error.reason ? ` (${String(reply.error.reason).slice(0, 300)})` : ''}`)
  }
  return reply.result
}

const checks = []
function check(name, ok, detail) {
  const row = { check: name, ok: Boolean(ok), ...detail }
  checks.push(row)
  console.log(JSON.stringify(row))
}
const blocked = []
function block(name, reason, detail = {}) {
  const row = { blocked: name, reason, ...detail }
  blocked.push(row)
  console.log(JSON.stringify(row))
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const ev = (...observations) => observations.map((o) => o?.evidence?.uri).filter(Boolean)
const bytes = (o) => Buffer.from(o?.bytes_base64 ?? '', 'base64')
const text = (o) => bytes(o).toString('utf8')
// The swap refusal's own words (terminal/crates/workbench-core/src/presentation.rs). The status line's
// "[kept on this device, not saved to the file]" names the unsaved draft, not the refusal, so a bare
// /not saved/ would pass with no refusal shown at all.
const REFUSAL = /changes that are not saved\. Save or discard them before showing the document another way/i
const drawn = (v) => v?.rendered_text ?? v?.module_text ?? ''
// A React pane (the history view) shows a file in a text area, whose value innerText leaves out: its shown
// text is the module text plus every shown text area's value.
const shownText = (v) => [drawn(v), ...(v?.text_fields ?? []).map((f) => f.value)].join('\n')
const shownAs = (p) => p?.presentation?.[0] ?? null
const loading = (p) => (p?.alerts ?? []).some((a) => /Opening the document/.test(a.name))
const notices = (p) => (p?.alerts ?? []).map((a) => a.name)
const brief = (p) => ({
  presentation: p?.presentation ?? null,
  surface_kind: p?.surface_kind ?? null,
  root_description: p?.root?.description ?? null,
  chooser: p?.chooser?.open ? { name: p.chooser.name, rows: p.chooser.rows.map((r) => ({ name: r.name, selected: r.selected, disabled: r.disabled })) } : { open: false },
  alerts: notices(p),
  input_focused: p?.input_focused ?? null,
  ax_focused: p?.accessible?.focused ?? null,
})

async function until(read, done, ms = 15_000) {
  const end = Date.now() + ms
  let last = await read()
  while (!done(last) && Date.now() < end) {
    await wait(250)
    last = await read()
  }
  return last
}

let fixtureId = null
let code = 2
try {
  const specPath = process.env.THEOREM_IDE_SPEC
  if (!specPath || !fs.existsSync(specPath)) throw new Stop(`THEOREM_IDE_SPEC (${specPath}) does not name the spec this run is bound to`)
  const hello = await must(
    'hello',
    {
      run_id: `ide-068-markdown-${Date.now()}`,
      runtime_target: 'local-mounted',
      spec_sha256: sha256(fs.readFileSync(specPath)),
      suite_sha256: sha256(fs.readFileSync(here)),
    },
    HELLO_TIMEOUT_MS,
  )
  console.log(JSON.stringify({ step: 'hello', candidate: hello.candidate, adapter_sha256: hello.adapter_sha256, spec_sha256: hello.spec_sha256, suite_sha256: hello.suite_sha256, mounted_ui: hello.environment.mounted_ui }))
  if (!hello.candidate?.ui_commit || !hello.spec_sha256 || !hello.suite_sha256) throw new Stop('hello did not bind the candidate, the spec and the suite')

  // 0. The terminal wasm the page is served is the one this run is bound to (read over HTTP, as the page loads it).
  const origin = process.env.THEOREM_IDE_UI_ORIGIN
  const served = Buffer.from(await (await fetch(`${origin}/src/terminal-wasm/theorem_terminal_bg.wasm`, { cache: 'no-store' })).arrayBuffer())
  const onDisk = process.env.THEOREM_UI_WASM && fs.existsSync(process.env.THEOREM_UI_WASM) ? sha256(fs.readFileSync(process.env.THEOREM_UI_WASM)) : null
  const expected = process.env.THEOREM_EXPECTED_WASM_SHA256 ?? null
  check('the page is served the terminal wasm this run is bound to', expected !== null && sha256(served) === expected && onDisk === expected, {
    served_sha256: sha256(served),
    served_bytes: served.length,
    checkout_sha256: onDisk,
    expected_sha256: expected,
    source: `${origin}/src/terminal-wasm/theorem_terminal_bg.wasm`,
  })

  const tag = randomUUID().slice(0, 8)
  const md = `markdown-${tag}.md`
  const refuse = `refuse-${tag}.md`
  const rs = `code-${tag}.rs`
  const mdText = `# Heading ${tag}\n\nFirst paragraph ${tag}.\n`
  const refuseText = `# Refuse ${tag}\n\nBody.\n`
  const rsText = `fn main() {\n    println!("${tag}");\n}\n`
  const fixture = await must('fixture.create', {
    files: {
      [md]: Buffer.from(mdText).toString('base64'),
      [refuse]: Buffer.from(refuseText).toString('base64'),
      [rs]: Buffer.from(rsText).toString('base64'),
    },
    features: { terminal_recorder: true, git_tracked: true },
  })
  fixtureId = fixture.fixture_id
  const session = fixture.terminal?.session_id ?? null
  const owner = (name) => must('observe.file', { fixture_id: fixtureId, resource: fixture.files[name] })
  const disk = (name) => must('observe.disk', { fixture_id: fixtureId, resource: fixture.files[name] })
  const key = (k) => must('ui.action', { fixture_id: fixtureId, action: 'key', key: k })
  const type = (t) => must('ui.action', { fixture_id: fixtureId, action: 'type', text: t })
  const open = (name) => must('ui.action', { fixture_id: fixtureId, action: 'open', resource: fixture.files[name] })
  const view = (id) => must('observe.view', { fixture_id: fixtureId, view_id: id })
  const presentation = (id) => must('observe.presentation', { fixture_id: fixtureId, view_id: id })
  /** Presses the next-way chord until the panel shows another way (a Markdown panel still reading its document refuses the swap and says so). */
  async function swapByChord(id, from) {
    const presses = []
    let p = await presentation(id)
    for (let i = 0; i < 4 && shownAs(p) === from; i += 1) {
      await key(NEXT)
      p = await until(() => presentation(id), (x) => shownAs(x) !== from, 4_000)
      presses.push({ shown: shownAs(p), alerts: notices(p) })
    }
    return { p, presses }
  }
  const settled = (id) => until(() => presentation(id), (x) => shownAs(x) !== null && !loading(x), 20_000)

  // 1. Negative control: a source file has no other way to be shown; the chords do nothing to it.
  const rsOpened = await open(rs)
  const rsP0 = await settled(rsOpened.view_id)
  const rs0 = await until(() => view(rsOpened.view_id), (v) => drawn(v).includes(`println!("${tag}")`), 15_000)
  await key(NEXT)
  await wait(1_200)
  const rsP1 = await presentation(rsOpened.view_id)
  await key(CHOOSE)
  await wait(1_200)
  const rsP2 = await presentation(rsOpened.view_id)
  const rs1 = await view(rsOpened.view_id)
  const rsOwner = await owner(rs)
  // The panel names the one way it can show a source file and says no other can; the chords change neither.
  const only = /No other presentation can show this document/
  check('a .rs file: the chords open no chooser and show it no other way', only.test(rsP0.root?.description ?? '') && JSON.stringify(rsP1.presentation) === JSON.stringify(rsP0.presentation) && JSON.stringify(rsP2.presentation) === JSON.stringify(rsP0.presentation) && !rsP1.chooser.open && !rsP2.chooser.open, {
    before: brief(rsP0),
    after_next: brief(rsP1),
    after_chooser: brief(rsP2),
    evidence: ev(rsP0, rsP1, rsP2),
  })
  check('a .rs file: the chords leave its text, focus and owner bytes as they were', drawn(rs1) === drawn(rs0) && rs1.focused === true && text(rsOwner) === rsText && rs1.dirty === false, {
    text_unchanged: drawn(rs1) === drawn(rs0),
    focused: rs1.focused,
    dirty: rs1.dirty,
    owner_sha256: sha256(bytes(rsOwner)),
    evidence: ev(rs0, rs1, rsOwner),
  })

  // 2. Negative control: with unsaved edits in the editor the swap is refused and the draft stays.
  const rfOpened = await open(refuse)
  const rfP0 = await settled(rfOpened.view_id)
  console.log(JSON.stringify({ observed: `${refuse} as first shown`, ...brief(rfP0), evidence: ev(rfP0) }))
  let rfEditor = rfP0
  if (shownAs(rfP0) !== 'Page') {
    // The refusal is the editor's (the "Page" way): reach it first, the way a person does, by the chord.
    rfEditor = (await swapByChord(rfOpened.view_id, shownAs(rfP0))).p
  }
  if (shownAs(rfEditor) !== 'Page') {
    block('the unsaved-edit refusal', `the ${refuse} panel never showed the Page way to type an unsaved edit in`, { shown: brief(rfEditor), evidence: ev(rfEditor) })
  } else {
    await type(`unsaved-${tag} `)
    const rfOwnerDraft = await until(() => owner(refuse), (o) => text(o) === `unsaved-${tag} ${refuseText}`)
    const rfDirty = await until(() => view(rfOpened.view_id), (v) => v.dirty === true, 10_000)
    await key(NEXT)
    const rfP1 = await until(() => presentation(rfOpened.view_id), (x) => notices(x).some((n) => REFUSAL.test(n)), 4_000)
    const rfAfter = await view(rfOpened.view_id)
    const rfOwnerAfter = await owner(refuse)
    const rfDisk = await disk(refuse)
    check('unsaved edits: the swap chord is refused and the panel stays the editor', shownAs(rfP1) === 'Page' && rfDirty.dirty === true, {
      before: brief(rfEditor),
      after: brief(rfP1),
      evidence: ev(rfEditor, rfDirty, rfP1),
    })
    check('unsaved edits: the refusal says why (not saved), on the panel', notices(rfP1).some((n) => REFUSAL.test(n.replace(/\s+/g, ' '))) || REFUSAL.test(drawn(rfAfter).replace(/\s+/g, ' ')), {
      alerts: notices(rfP1),
      evidence: ev(rfP1, rfAfter),
    })
    check('unsaved edits: the draft is kept in the view and the owner, and the disk is untouched', rfAfter.dirty === true && drawn(rfAfter).includes(`unsaved-${tag}`) && text(rfOwnerAfter) === text(rfOwnerDraft) && text(rfDisk) === refuseText, {
      dirty: rfAfter.dirty,
      owner_sha256: sha256(bytes(rfOwnerAfter)),
      disk_sha256: sha256(bytes(rfDisk)),
      evidence: ev(rfAfter, rfOwnerDraft, rfOwnerAfter, rfDisk),
    })
    // Saved, so the editor carries no unsaved work into the rest of the journey.
    await must('ui.action', { fixture_id: fixtureId, action: 'save', view_id: rfOpened.view_id })
    const rfSaved = await until(() => view(rfOpened.view_id), (v) => v.dirty === false, 10_000)
    console.log(JSON.stringify({ observed: `${refuse} saved after the refusal`, dirty: rfSaved.dirty, evidence: ev(rfSaved) }))
  }

  // 3. The .md file: shown another way by the next-way chord, and back.
  const mdOpened = await open(md)
  const id = mdOpened.view_id
  const p0 = await settled(id)
  const v0 = await view(id)
  const first = shownAs(p0)
  console.log(JSON.stringify({ observed: `${md} as first shown`, ...brief(p0), rect: v0.rect, evidence: ev(p0, v0) }))
  check('a .md file offers more than one way to be shown (its panel names its presentation)', first !== null && /Show as/.test(p0.root?.description ?? ''), {
    root: p0.root,
    evidence: ev(p0),
  })
  const swapped = await swapByChord(id, first)
  const v1 = await view(id)
  const second = shownAs(swapped.p)
  check(`${NEXT} shows the same document the next way, in the same place`, second !== null && second !== first && v1.resource?.resource_id === md && JSON.stringify(v1.rect) === JSON.stringify(v0.rect) && v1.mounted_elements === 1, {
    from: first,
    to: second,
    presses: swapped.presses,
    resource: v1.resource,
    rect_before: v0.rect,
    rect_after: v1.rect,
    evidence: ev(swapped.p, v1),
  })
  const back = await swapByChord(id, second)
  check(`${NEXT} again shows it the first way again`, shownAs(back.p) === first, { to: shownAs(back.p), presses: back.presses, evidence: ev(back.p) })

  // 4. The chooser: it opens over the panel with the ways listed and the current one marked; Escape
  //    closes it and gives the keys back to the panel's input.
  await key(CHOOSE)
  const c1 = await until(() => presentation(id), (x) => x.chooser.open, 4_000)
  const rowNames = c1.chooser.open ? c1.chooser.rows.map((r) => r.name) : []
  const marked = c1.chooser.open ? c1.chooser.rows.filter((r) => r.selected).map((r) => r.name) : []
  check(`${CHOOSE} opens the chooser over the panel listing each way, the current one marked`, c1.chooser.open && rowNames.some((n) => n.includes(first)) && rowNames.some((n) => n.includes(second)) && marked.length === 1 && marked[0].includes(first), {
    chooser: brief(c1).chooser,
    evidence: ev(c1),
  })
  const axChooser = (c1.accessible?.choosers ?? []).find((c) => c.name === c1.chooser.name)
  check("the chooser is in Chrome's accessibility tree with its rows, the current one selected", Boolean(axChooser) && axChooser.rows.length === rowNames.length && axChooser.rows.filter((r) => r.selected).map((r) => r.name).join() === marked.join(), {
    chooser: axChooser ?? null,
    evidence: ev(c1),
  })
  await key('Escape')
  const c2 = await until(() => presentation(id), (x) => !x.chooser.open, 4_000)
  check('Escape closes the chooser, the way is unchanged and the keyboard is the panel input again', !c2.chooser.open && shownAs(c2) === first && c2.input_focused === true && c2.accessible?.focused?.name === c2.input_label, {
    after: brief(c2),
    evidence: ev(c2),
  })

  // 5. A choice in the chooser: typing narrows the rows, Enter chooses.
  async function choose(title) {
    await key(CHOOSE)
    await until(() => presentation(id), (x) => x.chooser.open, 4_000)
    await type(title.replace(/[^A-Za-z]/g, ''))
    const narrowed = await presentation(id)
    await key('Enter')
    const chosen = await until(() => presentation(id), (x) => !x.chooser.open && shownAs(x) === title, 6_000)
    return { narrowed, chosen }
  }
  const toSecond = await choose(second)
  check(`choosing "${second}" in the chooser shows the document that way`, shownAs(toSecond.chosen) === second && !toSecond.chosen.chooser.open, {
    narrowed: brief(toSecond.narrowed).chooser,
    after: brief(toSecond.chosen),
    evidence: ev(toSecond.narrowed, toSecond.chosen),
  })
  const toFirst = await choose(first)
  check(`choosing "${first}" in the chooser shows it that way again`, shownAs(toFirst.chosen) === first, {
    narrowed: brief(toFirst.narrowed).chooser,
    after: brief(toFirst.chosen),
    evidence: ev(toFirst.narrowed, toFirst.chosen),
  })

  // 6. A Visual block typed into and left unsaved, in the Markdown way.
  if (first !== 'Markdown' && second !== 'Markdown') throw new Stop(`no Markdown way was offered for ${md} (${first}, ${second})`)
  if (shownAs(toFirst.chosen) !== 'Markdown') {
    const m = await choose('Markdown')
    if (shownAs(m.chosen) !== 'Markdown') throw new Stop(`the chooser did not show ${md} as Markdown`)
  }
  const draft = `kept-draft-${tag}`
  await key('Enter')
  await type(draft)
  const d1 = await until(() => view(id), (v) => drawn(v).includes(draft), 8_000)
  const dp1 = await presentation(id)
  const dOwner1 = await owner(md)
  const dDisk1 = await disk(md)
  check('the typed Visual block is drawn in the Markdown panel and the disk does not hold it', drawn(d1).includes(draft) && shownAs(dp1) === 'Markdown' && !text(dDisk1).includes(draft), {
    presentation: dp1.presentation,
    status: notices(dp1),
    owner_holds_draft: text(dOwner1).includes(draft),
    disk_holds_draft: text(dDisk1).includes(draft),
    evidence: ev(d1, dp1, dOwner1, dDisk1),
  })
  console.log(JSON.stringify({ observed: 'where the unsaved Visual block lives', owner_holds_draft: text(dOwner1).includes(draft), view_dirty: d1.dirty, evidence: ev(dOwner1, d1) }))
  // The chooser over an open block, then Escape: the block is kept and takes the next keys.
  await key(CHOOSE)
  const dc = await until(() => presentation(id), (x) => x.chooser.open, 4_000)
  await key('Escape')
  await type('+more')
  const d2 = await until(() => view(id), (v) => drawn(v).includes(`${draft}+more`), 6_000)
  check('Escape from the chooser returns the keys to the open Visual block: the next keys extend the draft', dc.chooser.open && drawn(d2).includes(`${draft}+more`), {
    chooser_opened: dc.chooser.open,
    evidence: ev(dc, d2),
  })
  const draftAll = `${draft}+more`

  // 7. Move the panel: split the tab group (the Editor moves to another region), then close the tab and
  //    reopen it (the panel unmounts and mounts again). The presentation and the draft are read back.
  const beforeMove = await view(id)
  const split = await must('ui.action', { fixture_id: fixtureId, action: 'tabs.split' })
  await wait(1_500)
  const sv = await view(id)
  const sp = await presentation(id)
  check('split: the Editor is shown in another region (its rectangle moved)', split.pressed === true && sv.visible === true && JSON.stringify(sv.rect) !== JSON.stringify(beforeMove.rect), {
    rect_before: beforeMove.rect,
    rect_after: sv.rect,
    evidence: ev(beforeMove, sv),
  })
  check('after the split the panel is still shown as Markdown with the unsaved block drawn', shownAs(sp) === 'Markdown' && drawn(sv).includes(draftAll), {
    presentation: sp.presentation,
    draft_drawn: drawn(sv).includes(draftAll),
    evidence: ev(sp, sv),
  })
  // Back to tabs (the tab bar's Reopen control is offered there), then close the tab and reopen it.
  await must('ui.action', { fixture_id: fixtureId, action: 'tabs.split' })
  await wait(800)
  const closed = await must('ui.action', { fixture_id: fixtureId, action: 'tab.close', view_id: id })
  const gone = await view(id)
  await must('ui.action', { fixture_id: fixtureId, action: 'tab.reopen', view_id: id, label: closed.label })
  await must('ui.action', { fixture_id: fixtureId, action: 'tab.show', view_id: id })
  const rp = await until(() => presentation(id), (x) => shownAs(x) !== null && !loading(x), 15_000)
  const rv = await view(id)
  const rOwner = await owner(md)
  check('close then reopen: the panel unmounted and mounted again, one view, the same file', gone.mounted === false && rv.mounted === true && rv.mounted_elements === 1 && rv.resource?.resource_id === md, {
    closed_mounted: gone.mounted,
    reopened: { mounted: rv.mounted, elements: rv.mounted_elements, resource: rv.resource },
    evidence: ev(gone, rv),
  })
  check('after the remount the panel is shown as Markdown again', shownAs(rp) === 'Markdown', { presentation: rp.presentation, evidence: ev(rp) })
  check('after the remount the unsaved Visual block draft is still there', drawn(rv).includes(draftAll), {
    draft_drawn: drawn(rv).includes(draftAll),
    owner_holds_draft: text(rOwner).includes(draft),
    rendered_excerpt: drawn(rv).slice(0, 600),
    evidence: ev(rv, rOwner),
  })

  // 8. Negative control: the file as it was at a Git revision never mounts writable.
  const git = await must('observe.git', { fixture_id: fixtureId })
  const ownerBeforeHistory = await owner(md)
  const diskBeforeHistory = await disk(md)
  const revealed = await must('ui.action', { fixture_id: fixtureId, action: 'reveal.historical', resource: fixture.files[md], revision: git.head })
  // The history pane reads the committed text after it mounts; it is read once the text is in it.
  const hv = await until(() => view(id), (v) => v.editor_kind === 'historical' && shownText(v).includes(`Heading ${tag}`), 20_000)
  const hp = await presentation(id)
  console.log(JSON.stringify({ observed: 'history reveal', revealed, editor_kind: hv.editor_kind, writable_inputs: hv.writable_inputs, readonly_marks: hv.readonly_marks, text_fields: hv.text_fields, evidence: ev(git, hv, hp) }))
  if (hv.editor_kind !== 'historical') {
    block('the history snapshot never mounts writable', `the reveal of ${md} at ${git.head} mounted no historical view in ${id}`, { revealed, editor_kind: hv.editor_kind, evidence: ev(hv) })
  } else {
    const histField = (hv.text_fields ?? []).find((f) => f.value.includes(`Heading ${tag}`)) ?? null
    check('the history view shows the file as committed at the revision, not the live draft, in a read-only field, and offers no writable input', histField !== null && histField.read_only && !shownText(hv).includes(draft) && drawn(hv).includes(`Read-only · ${git.head}`) && (hv.writable_inputs ?? []).length === 0, {
      shown_panel_kind: hv.editor_kind,
      hidden_panels: hv.hidden_panels,
      writable_inputs: hv.writable_inputs,
      readonly_marks: hv.readonly_marks,
      history_field: histField,
      banner_names_revision: drawn(hv).includes(`Read-only · ${git.head}`),
      text_excerpt: drawn(hv).slice(0, 400),
      evidence: ev(git, hv),
    })
    check('the live Markdown panel is not what the history view shows: it is hidden, not remounted as the snapshot', hp.presentation === null && (hv.hidden_panels ?? []).includes('document'), {
      presentation_of_shown: hp.presentation,
      hidden_panels: hv.hidden_panels,
      evidence: ev(hv, hp),
    })
    await must('ui.action', { fixture_id: fixtureId, action: 'press_view', view_id: id })
    await type(`history-write-${tag}`)
    await key(NEXT)
    await wait(1_500)
    const hv2 = await view(id)
    const hp2 = await presentation(id)
    const hOwner = await owner(md)
    const hDisk = await disk(md)
    check('typing and the chords in the history view change nothing: owner and disk bytes stay, nothing is shown another way', text(hOwner) === text(ownerBeforeHistory) && text(hDisk) === text(diskBeforeHistory) && !shownText(hv2).includes(`history-write-${tag}`) && hv2.editor_kind === 'historical' && !hp2.chooser.open && shownAs(hp2) === shownAs(hp), {
      owner_unchanged: text(hOwner) === text(ownerBeforeHistory),
      disk_unchanged: text(hDisk) === text(diskBeforeHistory),
      typed_drawn: shownText(hv2).includes(`history-write-${tag}`),
      presentation: hp2.presentation,
      evidence: ev(hv2, hp2, hOwner, hDisk),
    })
  }
  // The single-panel wasm's own Snapshot state (a history saved with a presentation) is not reachable from /code.
  block('the single-panel wasm Snapshot state ("revision": true) mounted from /code', 'no /code gesture or reveal mounts the wasm document panel with a revision state; /code reveals history in the React CodeEditorPane (src/components/code/code-editor-pane.tsx, rendered by EditorModule in src/components/pages/code-modules.tsx while it hides the live panel), so the wasm path is reached only by its unit test terminal/src/workbench.rs a_single_panel_history_snapshot_never_remounts_as_a_writable_presentation')
  // Back to the current file.
  const reopenedCurrent = await open(md)
  const cv = await until(() => view(reopenedCurrent.view_id), (v) => v.editor_kind !== 'historical' && drawn(v).length > 0, 15_000)
  check('opening the file from Files again reveals the current, editable file', cv.editor_kind !== 'historical' && cv.resource?.resource_id === md, { editor_kind: cv.editor_kind, evidence: ev(cv) })

  // 9. Negative control: a terminal keeps the chords; they reach the terminal program, not a chooser.
  if (!session) {
    block('the chords in a terminal', 'the fixture started no recorded terminal session')
  } else {
    await must('ui.action', { fixture_id: fixtureId, action: 'view.adopt', view_id: 'code:terminal' })
    await must('ui.action', { fixture_id: fixtureId, action: 'tab.show', view_id: 'code:terminal' })
    await wait(1_500)
    await must('ui.action', { fixture_id: fixtureId, action: 'terminal.choose', option: session.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') })
    await wait(2_500)
    const tp0 = await presentation('code:terminal')
    const rec0 = await must('observe.terminal_recorder', { fixture_id: fixtureId, session_id: session })
    await must('ui.action', { fixture_id: fixtureId, action: 'press_view', view_id: 'code:terminal' })
    await key(NEXT)
    await key(CHOOSE)
    await wait(800)
    const tp1 = await presentation('code:terminal')
    await type(`after-chord-${tag}`)
    await key('Enter')
    const rec1 = await until(() => must('observe.terminal_recorder', { fixture_id: fixtureId, session_id: session }), (r) => r.lines.some((l) => String(l).includes(`after-chord-${tag}`)), 8_000)
    const tv = await view('code:terminal')
    const typedLines = rec1.lines.filter((l) => String(l).includes(`after-chord-${tag}`))
    check('a terminal: the chords open no chooser and show it no other way', !tp1.chooser.open && tp1.presentation === null && tv.editor_kind === 'terminal', {
      before: brief(tp0),
      after: brief(tp1),
      editor_kind: tv.editor_kind,
      evidence: ev(tp0, tp1, tv),
    })
    check('a terminal: the keyboard stays the program\'s, the next line reaches the PTY exactly once', typedLines.length === 1, {
      lines_before: rec0.lines.length,
      lines_after: rec1.lines.length,
      typed_line: typedLines.map((l) => JSON.stringify(String(l))),
      evidence: ev(rec0, rec1),
    })
  }

  code = checks.every((c) => c.ok) ? 0 : 1
} catch (error) {
  if (error instanceof Stop) console.log(JSON.stringify({ step: 'journey', blocked: error.message }))
  else console.log(JSON.stringify({ step: 'journey', error: String(error?.stack ?? error) }))
  code = checks.some((c) => !c.ok) ? 1 : 2
} finally {
  if (fixtureId) {
    const released = await call('fixture.release', { fixture_id: fixtureId })
    console.log(JSON.stringify({ step: 'fixture.release', ...(released.result ?? released) }))
  }
  child.stdin.end()
  const summary = {
    // A blocked row is never counted as held: the result names it beside the checks that held.
    result: code === 0 ? (blocked.length ? 'held-except-blocked' : 'held') : code === 1 ? 'failed' : 'blocked',
    checks: checks.length,
    failed: checks.filter((c) => !c.ok).map((c) => c.check),
    blocked: blocked.map((b) => b.blocked),
    exit: code,
  }
  if (process.env.THEOREM_EVIDENCE_ROOT) {
    fs.writeFileSync(path.join(process.env.THEOREM_EVIDENCE_ROOT, 'journey-summary.json'), `${JSON.stringify({ ...summary, rows: checks, blocked_rows: blocked }, null, 2)}\n`)
  }
  console.log(JSON.stringify({ summary }))
  setTimeout(() => process.exit(code), 500)
}
