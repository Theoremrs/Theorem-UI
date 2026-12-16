// SOURCING: none — the IDE-068 launch/debug journey through the mounted /code Debug module, driven through
// the acceptance adapter (adapter.mjs) over its NDJSON protocol like the other journeys, so every claim is
// one of the adapter's real readbacks (the mounted page, the workspace host's debug session, or disk) with
// its retained evidence file.
//
// Run against a stack serving the production build (`scripts/e2e/stack.mjs --built`) whose host binding
// offers the installed lldb-dap as the `lldb-dap` debug adapter profile (scripts/e2e/ide-host.mjs).
//
// The journey: a small C program is put in the sandbox workspace and built with `cc -g -O0` in the mounted
// Terminal. /code is arranged with a Debug panel (setup: the mode page file Modes/code.page.json written
// into the vault through the Files API; this session's credential holds no pages:* scope for the page owner).
// In the Debug panel: an unknown adapter profile is refused, the offered lldb-dap profile launches the
// program with a breakpoint in add(), the stop is read from the page and from the host's session, the
// variables are a=2 b=3, Step over moves to the next line with sum=5, the stopped frame opens in the Editor
// at its file and line, a remounted Debug panel re-reads the same stopped session from the host (its
// debug.request posts seen in the browser's own request record), a request
// naming a raw executable is refused by the server with the host's session untouched, and Continue runs the
// program to its exit (its output and exit code observed).
//
//   THEOREM_EVIDENCE_ROOT=<dir> node scripts/e2e/terminal-ide-adapter/ide-068-debug-journey.mjs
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
const note = (what, detail) => console.log(JSON.stringify({ observed: what, ...detail }))

/** Reads until `ok(reading)` or the time runs out; the last reading either way. */
async function until(read, ok, timeoutMs = 30_000, everyMs = 500) {
  const end = Date.now() + timeoutMs
  let last
  for (;;) {
    last = await read()
    if (ok(last) || Date.now() > end) return last
    await wait(everyMs)
  }
}

const ADAPTER = 'lldb-dap'
const SESSION = `debug:${ADAPTER}`

// The program under debug. The breakpoint is on add's first line (BREAK_LINE); Step over moves to STEP_LINE.
const SOURCE = [
  '#include <stdio.h>', //                                  1
  '', //                                                    2
  'int add(int a, int b) {', //                             3
  '  int sum = a + b;', //                                  4  BREAK_LINE
  '  return sum;', //                                       5  STEP_LINE
  '}', //                                                   6
  '', //                                                    7
  'int main(void) {', //                                    8
  '  int total = add(2, 3);', //                            9
  '  printf("sum=%d\\n", total);', //                       10
  '  fflush(stdout);', //                                   11
  '  return total;', //                                     12
  '}', //                                                   13
  '',
].join('\n')
const BREAK_LINE = 4
const STEP_LINE = 5

const top = (frames) => frames?.[0] ?? null
// A host reading with its lists present even when the host refused the read (the refusal stays in ok/status).
const hostOf = (h) => ({ process: [], threads: [], stopped: [], exited: [], output: [], frames: [], variables: [], event_names: [], ...h })
const varsOf = (list) => Object.fromEntries((list ?? []).map((v) => [v.name, v.value]))

let fixtureId = null
let code = 2
try {
  const hello = await must('hello', { run_id: `ide-068-debug-${Date.now()}`, runtime_target: 'local-mounted-built', spec_sha256: null, suite_sha256: null })
  console.log(JSON.stringify({ step: 'hello', candidate: hello.candidate ?? null, mounted_ui: hello.environment.mounted_ui }))
  const tag = randomUUID().slice(0, 8)
  const dir = `dbg-${tag}`
  const sourceName = `${dir}/prog.c`
  const programName = `${dir}/prog`
  const fixture = await must('fixture.create', {
    files: { [sourceName]: Buffer.from(SOURCE).toString('base64') },
    // The build's binary and its debug symbols are written beside the source; release removes the folder.
    outputs: [dir],
  })
  fixtureId = fixture.fixture_id
  const ws = fixture.workspace_id
  const res = (name) => ({ kind: 'file', workspace_id: ws, resource_id: name, path: name })

  // Setup: /code arranged with a Debug panel (Debug and Diagnostics in a tab group under the code panels).
  const arranged = await must('ui.action', { fixture_id: fixtureId, action: 'code.arrange_debug' })
  note('arrangement', { path: arranged.path, revision: arranged.revision, replaced_saved_page: arranged.replaced_saved_page })
  const before = await until(
    () => must('observe.debug', { fixture_id: fixtureId }),
    (d) => d.shown && Boolean(d.cwd),
  )
  const root = before.cwd
  note('debug panel mounted', { state: before.state, cwd: root, evidence: ev(before) })

  // 0. The program is built with cc -g -O0 in the mounted Terminal (the workspace host's shell).
  await must('ui.action', { fixture_id: fixtureId, action: 'view.adopt', view_id: 'code:terminal' })
  await must('ui.action', { fixture_id: fixtureId, action: 'tab.show', view_id: 'code:terminal' })
  await wait(1500)
  // The Terminal opens on its chooser; "Start Shell" starts the host's native shell on this workspace.
  await must('ui.action', { fixture_id: fixtureId, action: 'terminal.choose', option: '^Start Shell' })
  await wait(1500)
  await must('ui.action', { fixture_id: fixtureId, action: 'press_view', view_id: 'code:terminal' })
  const terminalText = async () => (await must('observe.view', { fixture_id: fixtureId, view_id: 'code:terminal' })).rendered_text ?? ''
  // The shell is ready when its prompt ends the last line it drew (the panel's own status line aside).
  // The pane's own lines: an input failure and the provenance line (workbench-process bound.rs Provenance::text).
  const paneLine = /^(Input failed:|Started in this pane as program |Adopted a terminal that was started elsewhere |Re-attached to program |Program replaced: |The same program \(|The host repainted this screen |The host reports the origin as )/
  const promptReady = (t) => {
    const lines = t.split('\n').map((l) => l.trim()).filter((l) => l && !paneLine.test(l))
    return /\$$/.test(lines.at(-1) ?? '')
  }
  const quoted = `'${root.replace(/'/g, `'\\''`)}'`
  const command = `cd ${quoted} && cc -g -O0 -o ${programName} ${sourceName} && printf 'built-%s\\n' ${tag}`
  const squash = (t) => t.replace(/\s+/g, '')
  // What stands on the shell's input line now: from the last prompt through the rows it wraps onto, up to
  // the first blank row (the panel's own status line, below the grid, is not part of it).
  const inputLine = (t) => {
    const rows = t.split('\n')
    let at = -1
    for (let i = rows.length - 1; i >= 0 && at < 0; i--) if (rows[i].includes('$ ')) at = i
    if (at < 0) return null
    const taken = [rows[at].slice(rows[at].lastIndexOf('$ ') + 2)]
    for (let i = at + 1; i < rows.length && rows[i].trim() && !paneLine.test(rows[i].trim()); i++) taken.push(rows[i])
    return squash(taken.join(''))
  }
  // The line is sent only once the Terminal shows exactly it on the input line: keys typed while the panel
  // is still opening its input are refused ("Input failed: the terminal is opening."), so a partial line is
  // erased (Ctrl+U, then Backspace if that did not clear it) and typed again.
  const typeLine = async (line) => {
    const typing = []
    for (let attempt = 1; attempt <= 4; attempt++) {
      // Keys typed before the shell's prompt reaches the panel are refused one by one, and a dropped
      // space survives the whitespace-blind comparison below; no prompt is a blocked run, not input.
      const screen = await until(terminalText, promptReady, 60_000)
      if (!promptReady(screen)) {
        const reason = `The mounted Terminal drew no shell prompt within 60 s; last screen: ${JSON.stringify(screen.slice(-400))}`
        console.log(JSON.stringify({ step: 'terminal.prompt', error: { kind: 'infrastructure', reason } }))
        throw new Stop('terminal.prompt: infrastructure')
      }
      await must('ui.action', { fixture_id: fixtureId, action: 'type', text: line })
      await wait(800)
      const drawn = inputLine(await terminalText())
      const whole = drawn === squash(line)
      typing.push({ attempt, whole, line: drawn, expected: squash(line) })
      if (whole) break
      await must('ui.action', { fixture_id: fixtureId, action: 'key', key: 'Control+U' })
      await wait(500)
      if (inputLine(await terminalText())) {
        for (let i = 0; i < line.length + 8; i++) await must('ui.action', { fixture_id: fixtureId, action: 'key', key: 'Backspace' })
        await wait(500)
      }
    }
    note('line typed', { typing })
    await must('ui.action', { fixture_id: fixtureId, action: 'key', key: 'Enter' })
  }
  await typeLine(command)
  // The command line holds 'built-%s' and the tag apart; only the command's own output joins them.
  const termView = await until(
    () => must('observe.view', { fixture_id: fixtureId, view_id: 'code:terminal' }),
    (v) => (v.rendered_text ?? '').includes(`built-${tag}`),
    120_000,
    1000,
  )
  const built = (await call('observe.disk', { fixture_id: fixtureId, resource: res(programName) })).result ?? null
  const magic = built ? Buffer.from(built.bytes_base64, 'base64').subarray(0, 4).toString('hex') : null
  check('the program was built with cc -g -O0 in the mounted Terminal: a Mach-O executable on disk, the build line on screen', magic === 'cffaedfe' && (termView.rendered_text ?? '').includes(`built-${tag}`), {
    program: programName,
    mach_o_magic: magic,
    terminal_says_built: (termView.rendered_text ?? '').includes(`built-${tag}`),
    evidence: ev(built, termView),
  })

  // 1. The adapter profile: an unknown id is refused through the page (a 403 shows as the panel's
  //    `forbidden` notice carrying the server's reason); the binding's lldb-dap is accepted.
  await must('ui.action', {
    fixture_id: fixtureId,
    action: 'debug.configure',
    fields: { adapter: 'no-such-adapter', program: programName, breakpoints: `${sourceName}:${BREAK_LINE}`, stopOnEntry: false },
  })
  await must('ui.action', { fixture_id: fixtureId, action: 'debug.press', control: 'start' })
  const unknown = await must('observe.debug', { fixture_id: fixtureId })
  await must('ui.action', { fixture_id: fixtureId, action: 'debug.configure', fields: { adapter: ADAPTER } })
  await must('ui.action', { fixture_id: fixtureId, action: 'debug.press', control: 'start', session: SESSION, timeout_ms: 90_000 })
  const started = await until(
    () => must('observe.debug', { fixture_id: fixtureId }),
    (d) => d.state === 'stopped' && d.frames.length > 0,
    30_000,
  )
  check('the host binding offers the lldb-dap profile: an unknown profile id is refused on the page, lldb-dap starts a session', unknown.notice?.code === 'forbidden' && /No debug adapter profile with this id is configured/.test(unknown.notice?.text ?? '') && unknown.state === 'idle' && !started.notice && started.state === 'stopped', {
    unknown_profile: { state: unknown.state, notice: unknown.notice },
    lldb_dap: { state: started.state, notice: started.notice },
    evidence: ev(unknown, started),
  })

  // 2 + 3. The session launched the program and stopped at the breakpoint in add: page and host agree.
  const host1 = hostOf(await must('observe.debug_host', { fixture_id: fixtureId, session: SESSION }))
  const pageTop1 = top(started.frames)
  const hostTop1 = top(host1.frames)
  const programPath = `${root.replace(/\/$/, '')}/${programName}`
  const sourcePath = `${root.replace(/\/$/, '')}/${sourceName}`
  check('the session runs the program from the workspace: the host launched it, its process is live and stopped', host1.ok && host1.process.some((p) => p.name === programPath) && host1.threads.length > 0 && started.cwd === root, {
    process: host1.process,
    threads: host1.threads,
    cwd: started.cwd,
    events: host1.event_names,
    evidence: ev(host1, started),
  })
  check(`the breakpoint stops in add at line ${BREAK_LINE}: read on the page and from the host session`, started.stopped_reason === 'breakpoint' && /Stopped \(breakpoint\)/.test(started.status ?? '') && pageTop1?.name === 'add' && pageTop1?.line === BREAK_LINE && pageTop1?.source === sourcePath && host1.stopped.at(-1)?.reason === 'breakpoint' && hostTop1?.name === 'add' && hostTop1?.line === BREAK_LINE && hostTop1?.source === sourcePath, {
    page: { status: started.status, reason: started.stopped_reason, frames: started.frames },
    host: { stopped: host1.stopped, frames: host1.frames },
    evidence: ev(started, host1),
  })

  // 4. The variables view at the stop.
  const pageVars1 = varsOf(started.variables)
  check('the variables at the breakpoint are a=2 b=3 on the page (as the host has them)', pageVars1.a === '2' && pageVars1.b === '3' && varsOf(host1.variables).a === '2' && varsOf(host1.variables).b === '3', {
    page: { scopes: started.scopes, variables: started.variables },
    host: { scope: host1.scope, variables: host1.variables },
    evidence: ev(started, host1),
  })

  // 5. Step over: the next line, and sum computed.
  await must('ui.action', { fixture_id: fixtureId, action: 'debug.press', control: 'next' })
  const stepped = await until(
    () => must('observe.debug', { fixture_id: fixtureId }),
    (d) => d.state === 'stopped' && top(d.frames)?.line === STEP_LINE,
    15_000,
  )
  const host2 = hostOf(await must('observe.debug_host', { fixture_id: fixtureId, session: SESSION }))
  check(`Step over moves add from line ${BREAK_LINE} to ${STEP_LINE} and sum becomes 5, on the page and in the host`, top(stepped.frames)?.name === 'add' && top(stepped.frames)?.line === STEP_LINE && varsOf(stepped.variables).sum === '5' && top(host2.frames)?.line === STEP_LINE && varsOf(host2.variables).sum === '5' && host2.stopped.at(-1)?.reason === 'step', {
    page: { status: stepped.status, frames: stepped.frames, variables: stepped.variables },
    host: { stopped: host2.stopped.at(-1), frames: host2.frames, variables: host2.variables },
    evidence: ev(stepped, host2),
  })

  // 6. The stopped frame opens in the Editor at its file and line.
  await must('ui.action', { fixture_id: fixtureId, action: 'view.adopt', view_id: 'code:editor' })
  const pressed = await must('ui.action', { fixture_id: fixtureId, action: 'debug.frame', index: 0 })
  const editor = await until(
    () => must('observe.view', { fixture_id: fixtureId, view_id: 'code:editor' }),
    (v) => v.visible && v.resource?.resource_id === sourceName && /Ln \d+, Col \d+/.test(v.rendered_text ?? ''),
    20_000,
  )
  const caret = /Ln (\d+), Col (\d+)/.exec(editor.rendered_text ?? '')
  check(`the stopped frame (add, ${sourceName}:${STEP_LINE}) opens in the Editor at that file and line`, editor.visible && editor.resource?.resource_id === sourceName && Number(caret?.[1]) === STEP_LINE, {
    pressed: pressed.pressed,
    editor_path: editor.resource?.resource_id ?? null,
    editor_status: caret?.[0] ?? null,
    evidence: ev(editor),
  })

  // 7. Remount: the Debug tab is closed (the panel unmounts) and reopened; it re-reads the host's session.
  const closed = await must('ui.action', { fixture_id: fixtureId, action: 'tab.close', view_id: 'code:debug' })
  const gone = await must('observe.view', { fixture_id: fixtureId, view_id: 'code:debug' })
  const netBefore = await must('observe.network', { fixture_id: fixtureId })
  await must('ui.action', { fixture_id: fixtureId, action: 'tab.reopen', view_id: 'code:debug', label: closed.label, kind: 'Debug' })
  const remounted = await until(
    () => must('observe.debug', { fixture_id: fixtureId }),
    (d) => d.state === 'stopped' && d.frames.length > 0 && d.variables.length > 0,
    30_000,
  )
  const host3 = hostOf(await must('observe.debug_host', { fixture_id: fixtureId, session: SESSION }))
  // What the reopened panel asked the host for: its debug.request posts since the panel was closed.
  const netAfter = await must('observe.network', { fixture_id: fixtureId, since_ms: netBefore.now_ms })
  const reReads = netAfter.requests.filter((r) => r.outcome === 'finished' && r.method === 'POST' && /\/operations\/debug\.request$/.test(r.url))
  check('a remounted Debug panel re-reads the same stopped session from the host (state, frame, line, variables)', gone.mounted === false && reReads.length > 0 && reReads.every((r) => r.status === 200) && remounted.state === 'stopped' && remounted.stopped_reason === stepped.stopped_reason && top(remounted.frames)?.name === 'add' && top(remounted.frames)?.line === STEP_LINE && varsOf(remounted.variables).sum === '5' && host3.event_names.length === host2.event_names.length && top(host3.frames)?.line === STEP_LINE, {
    unmounted: gone.mounted === false,
    before: { status: stepped.status, top: top(stepped.frames) },
    after: { status: remounted.status, top: top(remounted.frames), variables: remounted.variables },
    host_events: { before: host2.event_names.length, after: host3.event_names.length },
    debug_requests_after_reopen: reReads.map((r) => ({ at_ms: r.at_ms, status: r.status ?? null })),
    evidence: ev(gone, netAfter, remounted, host3),
  })

  // 8. Refusal control: naming an executable instead of a profile is refused by the server, never reaching
  //    the host: the host's session is exactly as it was (a forwarded attach would replace its adapter).
  const refused = await must('ui.action', { fixture_id: fixtureId, action: 'debug.attach_command', command: '/usr/bin/true', args: [] })
  const host4 = hostOf(await must('observe.debug_host', { fixture_id: fixtureId, session: SESSION }))
  check('a debug-adapter request naming a raw command is refused by the server and the host session is untouched', refused.status === 403 && refused.answer?.code === 'environment_debug_adapter_command_refused' && host4.ok && JSON.stringify(host4.event_names) === JSON.stringify(host3.event_names) && JSON.stringify(host4.frames) === JSON.stringify(host3.frames) && JSON.stringify(host4.variables) === JSON.stringify(host3.variables), {
    sent: refused.sent,
    status: refused.status,
    answer: refused.answer,
    host_before: { events: host3.event_names.length, top: top(host3.frames) },
    host_after: { events: host4.event_names.length, top: top(host4.frames) },
    evidence: ev(host4),
  })

  // 9. Continue runs the program to its exit: its output and exit code (add's result, 5).
  await must('ui.action', { fixture_id: fixtureId, action: 'debug.press', control: 'continue' })
  const host5 = await until(
    async () => hostOf(await must('observe.debug_host', { fixture_id: fixtureId, session: SESSION })),
    (h) => h.ok && h.exited.length > 0,
    30_000,
  )
  await must('ui.action', { fixture_id: fixtureId, action: 'debug.press', control: 'refresh' })
  const ended = await until(
    () => must('observe.debug', { fixture_id: fixtureId }),
    (d) => d.state === 'exited' || d.state === 'terminated',
    15_000,
  )
  const stdout = host5.output.filter((o) => o.category === 'stdout' || o.category === null).map((o) => o.output).join('')
  check('Continue runs the program to its exit: it printed sum=5 and exited with code 5 (host session), and the page shows the exit', host5.exited.at(-1)?.exitCode === 5 && stdout.includes('sum=5') && /exit code 5/.test(ended.status ?? ''), {
    host: { exited: host5.exited, output: host5.output, events: host5.event_names },
    page: { state: ended.state, status: ended.status, notice: ended.notice },
    evidence: ev(host5, ended),
  })
  await must('ui.action', { fixture_id: fixtureId, action: 'debug.press', control: 'stop' })
  code = checks.every((c) => c.ok) ? 0 : 1
} catch (err) {
  if (!(err instanceof Stop)) console.log(JSON.stringify({ error: String(err?.stack ?? err) }))
  code = checks.some((c) => !c.ok) ? 1 : 2
} finally {
  if (fixtureId) console.log(JSON.stringify({ step: 'fixture.release', result: (await call('fixture.release', { fixture_id: fixtureId })).result ?? null }))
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
