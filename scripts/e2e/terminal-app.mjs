// The terminal app (`theorem tui`) and the browser's workbench on one workspace host, with real
// key presses in both. Cases A09, A13, A29 and the narrow page of A26 of the Theorem TUI 1.1
// acceptance cases.
//
// Start the stack with the host and the scripted model first (see stack.mjs and workbench.mjs),
// then, with the same E2E_* ports and data directory:
//   E2E_TUI_BIN=<built theorem-tui> node scripts/e2e/terminal-app.mjs [--only A29,A13]
//
// The app runs in a terminal of a Herdr core session of its own, so a check can read its screen and
// press its keys. What an agent does is done through the host's own API, as the server does it. A
// case is passed, failed or not run, and <data dir>/terminal-app-report.json says which and why.
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ACCOUNT, DATA_DIR, IDE_HOST, SCRIPTED, UI } from './config.mjs'
import { HOST_ROOT, HOSTS_FILE, herdrEnv, hostApi, hostUp, killHost, setPrincipals, startHost } from './ide-host.mjs'
import { READ, SHOTS, check as tally, finish, log, open } from './lib.mjs'
import { GRID, choose, command, lines, loaded, maximised, openChooser, pause, place, screen, waitFor } from './workbench-page.mjs'

const APP = process.env.E2E_TUI_BIN
if (!APP || !existsSync(APP)) {
  console.error('Set E2E_TUI_BIN to a built theorem-tui.')
  process.exit(2)
}
const ONLY = process.argv.includes('--only')
  ? process.argv[process.argv.indexOf('--only') + 1].split(',')
  : undefined
const RUN = Date.now().toString(36)
const DIR = join(DATA_DIR, 'terminal-app', RUN)
mkdirSync(DIR, { recursive: true, mode: 0o700 })

// ---- the report ------------------------------------------------------------------------------

const records = []
let current = 'setup'
function check(name, passed, seen = '') {
  records.push({ case: current, name, verdict: passed ? 'passed' : 'failed', seen: String(seen).slice(0, 1500) })
  tally(`${current}: ${name}`, passed, String(seen).slice(0, 400))
}
function notRun(name, why) {
  records.push({ case: current, name, verdict: 'not run', seen: why })
  console.log(`NOTRUN ${current}: ${name}  ${why}`)
}
process.on('exit', () =>
  writeFileSync(join(DATA_DIR, 'terminal-app-report.json'), JSON.stringify({ run: RUN, records }, null, 2)),
)

async function until(read, holds, what, ms = 20_000) {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) {
    last = await read()
    if (holds(last)) return last
    await pause(200)
  }
  throw new Error(`Never saw ${what}. Last: ${String(typeof last === 'string' ? last : JSON.stringify(last)).slice(0, 900)}`)
}

// ---- the terminal app ------------------------------------------------------------------------

const HC = join(DATA_DIR, 'bin', 'hc')
const APPS = { ...herdrEnv(), HC_SESSION: 'e2eapp' }
const appCore = (...args) => {
  const done = spawnSync(HC, args, { env: APPS, encoding: 'utf8' })
  return { code: done.status, out: done.stdout ?? '', err: done.stderr ?? '' }
}
const TOKEN_FILE = JSON.parse(readFileSync(HOSTS_FILE, 'utf8'))[ACCOUNT].token_file
const START = join(DIR, 'start.sh')
const PROFILE = join(DIR, 'profile')
mkdirSync(join(DIR, 'home'))
// The token is read by the script that becomes the app, so it is in no argument and no listing.
writeFileSync(
  START,
  `#!/bin/sh
THEOREM_IDE_HOST_TOKEN=$(cat '${TOKEN_FILE}')
HOME='${join(DIR, 'home')}'
THEOREM_TUI_PROFILE_DIR='${PROFILE}'
THEOREM_TUI_CLIPBOARD=off
THEOREM_DISABLE_KEYCHAIN=1
export THEOREM_IDE_HOST_TOKEN HOME THEOREM_TUI_PROFILE_DIR THEOREM_TUI_CLIPBOARD THEOREM_DISABLE_KEYCHAIN
exec '${APP}' "$@"
`,
)
chmodSync(START, 0o700)

class Terminal {
  static all = []
  constructor(name, checkout, args) {
    this.name = name
    Terminal.all.push(this)
    const made = appCore('run', '--bg', '--json', '--no-parent', '--name', name, '--cwd', checkout, '--', START, ...args)
    if (made.code !== 0) throw new Error(`The terminal app did not start: ${made.err}`)
  }
  screen = () => appCore('read', this.name).out
  keys = (...keys) => appCore('keys', this.name, ...keys)
  async shows(test, what = String(test), ms) {
    return until(this.screen, (text) => (test instanceof RegExp ? test.test(text) : text.includes(test)), what, ms)
  }
  /** The command of this title, from the command list. */
  async runs(title) {
    this.keys('ctrl+]')
    await this.shows('Commands')
    for (const letter of title) this.keys(letter === ' ' ? 'space' : letter)
    // A letter arrives as its key, without the capital.
    await this.shows(new RegExp(`> ?${title.toLowerCase()}[^]*${title}`), `the command ${title}`)
    this.keys('enter')
  }
  live = () => JSON.parse(appCore('get', this.name, '--json').out || '{}')
  kill = () => appCore('kill', this.name)
}

// ---- the page and the host -------------------------------------------------------------------

const session = await open('/')
const { page: a, context, browser } = session
const { principalId } = await (await context.request.get(`${UI}/api/environment/v1/bootstrap`, READ)).json()
setPrincipals([principalId])
await context.addInitScript(() => { try { localStorage.setItem('theorem-ui:workbench', '1') } catch {} })
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: UI })
const theiaAsked = []
context.on('request', (request) => {
  if (/theia/i.test(request.url())) theiaAsked.push(new URL(request.url()).pathname)
})

const shot = async (page, name) => {
  await page.screenshot({ path: join(SHOTS, `terminal-app-${name}.png`) })
  writeFileSync(join(SHOTS, `terminal-app-${name}.txt`), await screen(page))
}
async function workbench(page) {
  await loaded(page, () => page.goto(`${UI}/?workbench=1`, { waitUntil: 'domcontentloaded' }))
}
/** The account has the layout with this in it: it is saved, without a word, once it has held still for some seconds. */
const laidOut = (what) =>
  until(async () => (await context.request.get(`${UI}/api/workbench/v1/${workspace}`, READ)).text(), (record) => record.includes(what), `the saved layout with ${what}`)
/** The message to Theo, which has the keyboard, without what an earlier go left in it. */
async function emptied(page) {
  await page.keyboard.press('Control+e')
  await page.keyboard.press('Control+u')
}
async function restartHost(extra) {
  killHost('SIGTERM')
  for (let i = 0; i < 60 && (await hostUp()); i++) await pause(250)
  startHost(extra)
  for (let i = 0; i < 120 && !(await hostUp()); i++) await pause(250)
}
await workbench(a)
await openChooser(a)
const workspace = (await waitFor(a, /workspace (chatproj_[A-Za-z0-9_-]+)/, 'the workspace', 60_000))[1]
const checkout = join(HOST_ROOT, workspace, 'checkout')
mkdirSync(checkout, { recursive: true })
const git = (...args) =>
  spawnSync('git', ['-C', checkout, '-c', 'user.name=e2e', '-c', 'user.email=e2e@example.invalid', ...args], { encoding: 'utf8' })
const operation = (name, body = {}) => hostApi('POST', `/workspaces/${workspace}/operations/${name}`, body)

/** The other browsers' pages, to be looked at when a case fails. */
const others = []
async function acase(id, run) {
  if (ONLY && !ONLY.includes(id)) return
  current = id
  log(`--- ${id}`)
  try {
    await run()
  } catch (error) {
    check('it ran to its end', false, error.message)
    await shot(a, `${id}-failed`).catch(() => {})
    for (const other of others) if (!other.isClosed()) await shot(other, `${id}-failed-other`).catch(() => {})
    for (const app of Terminal.all) writeFileSync(join(SHOTS, `terminal-app-${id}-failed-${app.name}.txt`), app.screen())
  }
  current = 'setup'
}

// ---- A29: one run in a terminal and a browser ------------------------------------------------

await acase('A29', async () => {
  if (!existsSync(join(checkout, '.git'))) git('init', '-q')
  writeFileSync(join(checkout, 'a.md'), 'the page\n')
  const args = ['--open', 'a.md', '--account', ACCOUNT, '--host-url', IDE_HOST, '--host-workspace', workspace]
  const step = (text) => {
    const found = text.match(/([A-Z][a-z]+)\s+day\s+[\d.]+\s+step\s+(\d+)/)
    return found && { plays: found[1] === 'Playing', step: Number(found[2]) }
  }
  const runs = async () => (await operation('studio.run.list')).json.runs
  // What an earlier go of this script left.
  for (const { id } of await runs()) await (id === 'orbits' ? operation('studio.run.control', { run: id, change: 'pause' }) : operation('studio.run.end', { run: id }))
  const app = new Terminal(`a29-${RUN}`, checkout, args)
  await app.shows('the page', 'the page in the app', 40_000)
  // Text typed and not saved, and a message typed and not sent: each is there again after its client is.
  for (const letter of 'draft-') app.keys(letter)
  await app.shows('draft-the page')
  await workbench(a)
  await command(a, 'Theo')
  const message = `not sent ${RUN}`
  await emptied(a)
  await a.keyboard.type(message)
  await waitFor(a, new RegExp(message), 'the message typed in the browser')
  await app.runs('Orbit')
  await app.shows('O-05')
  await command(a, 'Orbit')
  // The layout may still have the tab of a run that an earlier go ended. It leads to the runs there are.
  const orbit = await waitFor(a, /O-05|Enter try again {2}l the runs that are here/, 'the orbits in the browser, or a run that is gone')
  if (orbit[0] !== 'O-05') {
    await a.keyboard.type('l')
    await waitFor(a, /> Five orbits/, 'the runs in the list')
    await a.keyboard.press('Enter')
  }
  await waitFor(a, /O-05/, 'the orbits in the browser')
  const started = await runs()
  check('both show the one run the workspace has', started.length === 1, started.map((run) => `${run.id} ${run.title}`).join(' / '))

  const rest = (await until(() => screen(a).then(step), (now) => now && !now.plays, 'the run at rest in the browser')).step
  app.keys('space')
  await waitFor(a, (text) => step(text)?.plays && step(text).step > rest + 20, 'the run playing in the browser')
  check('what the terminal plays plays in the browser', true, JSON.stringify(step(await screen(a))))
  await shot(a, 'a29-playing')
  await a.keyboard.press('Space')
  await until(() => step(app.screen()), (now) => now && !now.plays, 'the terminal standing still')
  const here = step(await screen(a))
  const there = step(app.screen())
  check('pausing it in the browser pauses it in the terminal, at one step', here.step === there.step && !here.plays, `browser ${here.step}, terminal ${there.step}`)

  // The current run switched: one command in the browser makes one run, and the terminal opens it by name.
  // A run that was ended may still be a tab of the account's layout, so this go makes one of its own.
  // Two decimals: a tab has no room for more.
  const taken = await screen(a)
  const eccentricity = Array.from({ length: 80 }, (_, i) => `0.${i + 11}`).find((e) => !taken.includes(`e ${e}`))
  const NEW = `O-01 at e ${eccentricity}`
  await a.keyboard.press('b')
  await waitFor(a, /New eccentricity/, 'the question for the new run')
  await a.keyboard.type(eccentricity)
  await a.keyboard.press('Enter')
  await waitFor(a, new RegExp(NEW), 'the new run in the browser')
  const made = (await until(runs, (now) => now.length > started.length, 'the new run at its owner')).filter((run) => !started.some((old) => old.id === run.id))
  check('one command makes one run', made.length === 1, made.map((run) => `${run.id} ${run.title}`).join(' / '))
  app.keys('l')
  await app.shows('Runs in this workspace')
  app.keys('home')
  for (let i = 0; i <= started.length && !new RegExp(`> [^\\n]*${NEW}`).test(app.screen()); i++) {
    await pause(700) // Pressed sooner, the key counts as held.
    app.keys('down')
  }
  app.keys('enter')
  await until(app.screen, (text) => text.includes(NEW) && !text.includes('Runs in this workspace'), 'the new run in the terminal')
  const was = (await runs()).find((run) => run.id === 'orbits')
  app.keys('space')
  await waitFor(a, (text) => text.includes(NEW) && step(text)?.plays, 'the new run playing in the browser')
  const now = await runs()
  check('what is done there is done to the run both show, and the other stays as it was',
    now.find((run) => run.id === made[0].id)?.playing === true && now.find((run) => run.id === 'orbits')?.playing === was.playing && !was.playing,
    now.map((run) => `${run.id} ${run.playing ? 'plays' : 'stands'}`).join(' / '))
  await a.keyboard.press('Space')
  await until(() => step(app.screen()), (there) => there && !there.plays, 'the terminal standing still again')
  const left = step(await screen(a)).step
  await laidOut(made[0].id)

  // Each closed and opened again.
  app.keys('ctrl+q')
  await pause(700)
  app.keys('ctrl+q')
  await until(() => app.live().status ?? app.live().state, (state) => state !== 'running', 'the app ending').catch((error) => log(error.message, JSON.stringify(app.live()).slice(0, 400)))
  await shot(a, 'a29-app-closed')
  await workbench(a)
  await waitFor(a, (text) => text.includes(NEW) && step(text)?.step === left, 'the same run and step in the browser after a reload')
  check('opened again, the browser is at the same run and step', true, String(left))
  await command(a, 'Theo')
  await waitFor(a, new RegExp(message), 'the message still there')
  check('the message typed there is still there, not sent', true)
  await emptied(a)
  const again = new Terminal(`a29b-${RUN}`, checkout, args)
  await again.shows('draft-the page', 'the text typed in the app', 40_000).catch((error) => log(error.message))
  check('opened again, the app has the text that was not saved', again.screen().includes('draft-the page') && readFileSync(join(checkout, 'a.md'), 'utf8') === 'the page\n', again.screen().split('\n').filter((line) => /draft|unsaved|recover/i.test(line)).join(' / '))
  await again.runs('Orbit')
  await again.shows('O-05')
  again.keys('l')
  await again.shows(NEW)
  check('and the new run in its list', again.screen().includes(NEW))
  check('nothing was run twice', (await runs()).length === started.length + 1, (await runs()).map((run) => run.id).join(' '))
  again.kill()
  notRun('the same with a Platinum client', 'no Platinum adapter for this workbench exists to connect: its pull request #33 is open')
  await operation('studio.run.end', { run: made[0].id })
})

// ---- A09: two views, a person's hand on it, and what a program says -------------------------

/** A disposable program in a Herdr terminal of the workspace, and the state it keeps for this script. */
async function probe(name) {
  const folder = join(DIR, name)
  mkdirSync(folder, { mode: 0o700 })
  const argv = ['/usr/bin/python3', join(import.meta.dirname, 'workbench-probe.py'), folder]
  const made = await operation('terminal.open', { backend: 'herdr', name: `${name}-${RUN}`, argv, cols: 120, rows: 30 })
  if (made.status !== 200) throw new Error(`terminal.open ${made.status} ${made.text.slice(0, 200)}`)
  const { session: id, binding } = made.json
  const states = () => readdirSync(folder).filter((file) => file.endsWith('.json'))
  const state = () => JSON.parse(readFileSync(join(folder, states()[0]), 'utf8'))
  await until(() => states().length, (count) => count === 1, `${name} starting`)
  const control = (body) => operation('terminal.control', { session: id, epoch: binding.epoch, ...body })
  const claim = async (run) => (await control({ action: 'claim', run_id: run })).json
  const type = (grant, run, input, bytes) =>
    operation('terminal.input', {
      session: id, epoch: binding.epoch, kind: 'agent', run_id: run,
      control_id: grant.control_id, input_id: `${name}-${input}`, bytes,
    })
  const row = async () => (await operation('terminal.list')).json.sessions.find((one) => one.session === id)
  return { id, folder, states, state, control, claim, type, row }
}

/** A second person's browser: its own context, signed in as the same account. */
async function anotherView() {
  const other = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', storageState: await context.storageState() })
  await other.addInitScript(() => { try { localStorage.setItem('theorem-ui:workbench', '1') } catch {} })
  await other.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: UI })
  other.on('request', (request) => {
    if (/theia/i.test(request.url())) theiaAsked.push(new URL(request.url()).pathname)
  })
  const page = await other.newPage()
  page.setDefaultTimeout(30_000)
  others.push(page)
  await workbench(page)
  return page
}
async function attached(page, id) {
  await openChooser(page)
  await waitFor(page, new RegExp(id), 'the terminal in the list', 40_000)
  await choose(page, new RegExp(id))
  await waitFor(page, /probe [0-9a-f]{12} tick/, 'what the program prints', 30_000)
}

await acase('A09', async () => {
  const one = await probe('one')
  const two = await probe('two')
  const { nonce } = one.state()
  await workbench(a)
  await attached(a, one.id)
  const b = await anotherView()
  await attached(b, one.id)

  const run = `run-${RUN}`
  const first = await one.claim(run)
  const beside = await two.claim(run)
  await one.type(first, run, 1, 'a')
  await until(() => one.state().received, (got) => got === 'a', 'what the agent typed')
  check('the agent types in the terminal it holds', (await one.row()).agent_input === 'agent', one.state().received)

  // Copying is reading: the agent goes on.
  const word = await place(b, nonce)
  await b.mouse.dblclick(word.x, word.y)
  await b.keyboard.press('Meta+c')
  const copied = await until(() => b.evaluate(() => navigator.clipboard.readText()), (text) => text === nonce, 'the copied word').catch((error) => error.message)
  const reading = await one.row()
  const after = await one.type(first, run, 2, 'b')
  check('a person copies a word and the agent goes on', copied === nonce && reading.agent_input === 'agent' && after.json?.accepted === true, `${copied}; ${reading.agent_input}; ${after.text.slice(0, 120)}`)

  // Typing is taking over: this terminal and no other.
  await b.keyboard.type('h')
  await until(() => one.state().received, (got) => got === 'abh', 'what the person typed')
  await until(async () => (await one.row()).agent_input, (who) => who === 'human', 'the person holding it')
  const late = await one.type(first, run, 3, 'X')
  check('what the agent had still to send is refused', late.json?.detail?.reason === 'human_takeover', late.text.slice(0, 200))
  const elsewhere = await two.type(beside, run, 1, 'c')
  await until(() => two.state().received, (got) => got === 'c', 'what the agent typed in the other one')
  check('another terminal is still the agent\'s', elsewhere.json?.accepted === true && (await two.row()).agent_input === 'agent', two.state().received)
  await shot(b, 'a09-held')
  for (const page of [a, b]) await waitFor(page, /A person typed here, so the agent types nothing/, 'who holds it')
  check('each view says who holds it', true, (await lines(b)).filter((line) => /typed here/.test(line)).join(' / '))

  // What a program says about itself and what it started changes none of that.
  writeFileSync(
    join(one.folder, 'reports'),
    [
      { state: 'working', title: 'the whole job', msg: 'two parts running' },
      { id: 'job-a', state: 'working', msg: 'half way' },
      { id: 'job-b', state: 'done', msg: 'approved' },
    ].map((line) => JSON.stringify(line)).join('\n'),
    { mode: 0o600 },
  )
  const told = await until(one.row, (row) => JSON.stringify(row.program_report ?? '').includes('approved'), 'the program\'s report')
  const still = await one.type(first, run, 4, 'X')
  check('a part that says "approved" approves nothing', told.agent_input === 'human' && told.state === 'running' && still.json?.detail?.reason === 'human_takeover', JSON.stringify(told.program_report).slice(0, 600))
  await pause(1500)
  await shot(b, 'a09-report')

  // Resized and closed, it is the same program.
  // The size is the one of the view that was typed in last; the other one only looks on.
  const wide = one.state()
  await b.setViewportSize({ width: 1000, height: 700 })
  const narrow = await until(one.state, (now) => now.cols !== wide.cols, 'the program\'s new size')
  check('the view typed in last sets the program\'s size', narrow.cols < wide.cols, `${wide.cols}x${wide.rows} to ${narrow.cols}x${narrow.rows}`)
  await a.setViewportSize({ width: 1200, height: 800 })
  await pause(2500)
  const same = one.state()
  check('the other view does not', same.cols === narrow.cols && same.rows === narrow.rows, `${same.cols}x${same.rows}`)
  await a.setViewportSize({ width: 1440, height: 900 })

  // Handing back is asked for by name, and what was held before stays void.
  const back = await until(() => place(b, '[Hand back to the agent]'), Boolean, 'the way to hand it back')
  await b.mouse.click(back.x, back.y)
  await until(async () => (await one.row()).agent_input, (who) => who === 'none', 'the terminal handed back')
  const old = await one.type(first, run, 5, 'X')
  const second = await one.claim(run)
  await one.type(second, run, 6, 'd')
  const repeated = await one.type(second, run, 6, 'd')
  await until(() => one.state().received, (got) => got.startsWith('abhd'), 'what the agent typed after that')
  check('handed back, the agent has to ask again', old.json?.detail?.reason === 'stale_claim' && second.control_id !== first.control_id, old.text.slice(0, 200))

  await b.context().close()
  const before = one.state().tick
  await until(one.state, (now) => now.tick > before + 2, 'the program going on')
  await pause(500)
  check('one program, and each key once and in order', one.state().received === 'abhd' && repeated.json?.duplicate === true && one.states().length === 1, one.state().received)
  await waitFor(a, new RegExp(`probe ${nonce} tick \\d+ got abhd`), 'all of it in the first view')
  check('the first view has all of it', true)
  for (const each of [one, two]) await operation('terminal.kill', { session: each.id })
})

// ---- A13: a file, what is wrong with it, its difference, and a question about it ---------------

const CLANGD = process.env.E2E_CLANGD ?? '/Library/Developer/CommandLineTools/usr/bin/clangd'
const C_FILE = `orbit-${RUN}.c`
const SOURCE = `/* Distance at the near point of an orbit. */
double nearest(double axis, double eccentricity) {
    return axis * (1.0 - eccentricity);
}

/* Distance at the far point. */
double farthest(double axis, double eccentricity) {
    return axis * (1.0 + eccentricity);
}

int main(void) {
    return nearest(1.0, 0.36) < farthest(1.0, 0.36) ? 0 : 1;
}
`
/** Presses `key` until the status line names `line`: a long line takes several rows, so counting presses will not do. */
async function toLine(page, line, key = 'ArrowDown') {
  for (let i = 0; i < 40; i++) {
    const at = Number((await screen(page)).match(/Ln (\d+), Col/)?.[1])
    if (at === line) return
    await page.keyboard.press(key)
    await until(async () => (await screen(page)).match(/Ln \d+, Col \d+/)?.[0], Boolean, 'where the caret is')
    await pause(60)
  }
  throw new Error(`The caret never came to line ${line}.`)
}
/** Asks for the file to be checked, and again while the owner has not taken the last typing yet: the pane says so. */
async function checked(page, test, what) {
  for (let attempt = 0; attempt < 10; attempt++) {
    await page.keyboard.press('Alt+x')
    const said = await waitFor(page, (text) => /Wait until the owner/.test(text) ? 'later' : test(text), what, 40_000)
    if (said !== 'later') return said
    await pause(1000)
  }
  throw new Error('The typing was never taken by the owner.')
}
const heard = async () => (await context.request.get(`${SCRIPTED}/__calls`, READ)).json()
const asked = async () => (await heard()).length

await acase('A13', async () => {
  if (!existsSync(CLANGD)) return notRun('the case', `it needs a C language server; there is none at ${CLANGD}`)
  if (!existsSync(join(checkout, '.git'))) git('init', '-q')
  // Text that was not saved outlives a go of this script, so each go has a file of its own.
  const file = join(checkout, C_FILE)
  writeFileSync(join(checkout, 'compile_flags.txt'), '-std=c11\n')
  writeFileSync(file, SOURCE)
  // What earlier goes changed is put away, so that the list of changes is short enough to be seen whole.
  git('commit', '-qam', 'Earlier goes')
  git('add', C_FILE, 'compile_flags.txt')
  git('commit', '-qm', 'Two distances', '--', C_FILE, 'compile_flags.txt')
  const head = git('rev-parse', 'HEAD').stdout.trim()
  const servers = join(DIR, 'language-servers.json')
  writeFileSync(servers, JSON.stringify([{ markers: ['compile_flags.txt'], command: CLANGD, args: [] }]))
  await restartHost({ THEOREM_ENVIRONMENT_LANGUAGE_SERVERS_FILE: servers })
  await a.setViewportSize({ width: 1440, height: 900 })
  await workbench(a)
  await command(a, 'Files')
  const row = await until(() => place(a, C_FILE), Boolean, 'the file in Files')
  await a.mouse.dblclick(row.x, row.y)
  await waitFor(a, /double farthest/, 'the file in the editor')
  await toLine(a, 7)
  await laidOut(C_FILE)

  // Another browser, signed in as the same person, with nothing of this one's memory.
  const b = await anotherView()
  await waitFor(b, /double farthest/, 'the file there', 60_000)
  const at = (await screen(b)).match(/Ln (\d+), Col (\d+)/)
  check('a fresh browser opens the file that was open, at its line', at?.[1] === '7', at?.[0] ?? 'no line said')
  await shot(b, 'a13-fresh')

  // Broken, checked, mended, checked again.
  const problem = /undeclared identifier|unknown|expected/i
  const into = await place(b, 'double farthest')
  await b.mouse.click(into.x, into.y)
  await toLine(b, 8)
  await b.keyboard.press('End')
  for (let i = 0; i < 2; i++) await b.keyboard.press('ArrowLeft')
  await b.keyboard.press('Backspace')
  await waitFor(b, /eccentricit\);/, 'the broken name')
  const said = await checked(b, (text) => text.split('\n').find((line) => problem.test(line)), 'what is wrong with it')
  await shot(b, 'a13-diagnostics')
  check('the language server says what is wrong with the text as typed, unsaved', readFileSync(file, 'utf8') === SOURCE, said)
  await b.keyboard.type('y')
  await waitFor(b, /eccentricity\);[^]*eccentricity\);/, 'the mended name')
  await checked(b, (text) => !problem.test(text), 'nothing wrong any more')
  check('checked again after mending, nothing is wrong', true, (await lines(b)).find((line) => /Ln \d+/.test(line)))

  // A real change, saved, and what Git says of it.
  await b.keyboard.press('End')
  await b.keyboard.type(' /* seen */')
  await b.keyboard.press('Meta+s')
  const saved = SOURCE.replace('(1.0 + eccentricity);', '(1.0 + eccentricity); /* seen */')
  await until(() => readFileSync(file, 'utf8'), (text) => text === saved, 'the saved file')
  await command(b, 'Changes')
  // The editor names the file too, so it is asked for as the list writes it.
  await waitFor(b, /^.*\bChanges ×/, 'Changes')
  const changed = await until(() => place(b, `M ${C_FILE}`), Boolean, 'the file in Changes')
  await b.mouse.click(changed.x, changed.y)
  // Beside the list there is only room for a difference when the pane has the whole page.
  await maximised(b, true)
  // What the pane shows of this file: from its name at the left to the next one's.
  const difference = async () => {
    const all = (await lines(b)).map((line) => line.trimStart().replace(/[-−]/g, '-').replace(/\s+/g, ' '))
    const from = all.findIndex((line) => line.startsWith(`M ${C_FILE}`))
    const to = all.findIndex((line, at) => at > from && /^[A-Z] \S+\.\w+ /.test(line))
    return from < 0 ? [] : all.slice(from, to < 0 ? undefined : to)
  }
  const shown = await until(difference, (all) => all.some((line) => line.includes('/* seen */')), 'the difference')
  await shot(b, 'a13-difference')
  const real = git('diff', '--unified=0', '--', C_FILE).stdout.split('\n').filter((line) => /^[+-] /.test(line))
  const drawn = shown.flatMap((line) => line.match(/^8 ([+-] .*?;(?: \/\* seen \*\/)?)(?: |$)/)?.[1] ?? [])
  check('the difference shown is Git\'s own', real.length === 2 && drawn.join('\n') === real.map((line) => line.replace(/\s+/g, ' ')).join('\n'), drawn.join(' | '))
  await maximised(b, false)

  // The three lines of one function go to the conversation that is open, and nothing is sent by that.
  const calls = await asked()
  const sends = []
  const hear = (request) => {
    if (request.method() === 'POST' && /\/threads\/[^/]+\/messages$/.test(new URL(request.url()).pathname)) sends.push(request.url())
  }
  b.on('request', hear)
  await command(b, 'Files')
  const again = await until(() => place(b, C_FILE), Boolean, 'the file in Files')
  await b.mouse.dblclick(again.x, again.y)
  const start = await until(() => place(b, 'double farthest'), Boolean, 'the function')
  await b.mouse.click(start.x, start.y)
  await b.keyboard.press('Home')
  await waitFor(b, /Ln 7, Col 1\b/, 'the start of line 7')
  await toLine(b, 9, 'Shift+ArrowDown')
  await b.keyboard.press('Shift+End')
  await b.keyboard.press('Alt+q')
  // Where Theo is on screen its own pane says it, under the name of who the message is to. Where it is a tab behind
  // another, the window does.
  const told = await waitFor(b, (text) => text.match(/dded \S+ to the message[^\n]*/)?.[0], 'where the lines went')
  const pane = (await screen(b)).match(/To Theo ─[\s\S]*?╰/)?.[0] ?? ''
  check('the person is told which conversation the lines went to', told.includes(`${C_FILE}:7-9`) && (/to Theo\. It is not sent/.test(told) || pane.includes(`@${C_FILE}:7`)), `${told.trim()} | ${pane.split('\n')[1]?.trim() ?? ''}`)
  await shot(b, 'a13-attached')
  await command(b, 'Theo')
  await waitFor(b, new RegExp(`@${C_FILE}:7`), 'the lines in the message')
  await pause(2500)
  await shot(b, 'a13-message')
  check('attached is not sent', (await asked()) === calls && sends.length === 0, `${(await asked()) - calls} calls, ${sends.length} sends`)
  await b.keyboard.type('is this right?')
  await b.keyboard.press('Enter')
  await until(asked, (now) => now > calls, 'the message reaching the model', 60_000)
  await waitFor(b, /^.*\bok\b/m, 'the answer', 60_000)
  await shot(b, 'a13-sent')
  const received = (await heard()).slice(calls)
  const reached = received[0].messages.map((message) => message.text).join('\n')
  const question = received[0].messages.findLast((message) => message.role === 'user').text
  check('sent once, with the file, its lines and the text of them', sends.length === 1 && received.length === 1 && question.endsWith(`@${C_FILE}:7 is this right?`) && reached.includes(`${C_FILE}:7-9`) && reached.includes('return axis * (1.0 + eccentricity); /* seen */'), `${sends.length} sends, ${received.length} calls: ${question}`)
  check('the checkout is the one the file came from', git('rev-parse', 'HEAD').stdout.trim() === head && git('status', '--porcelain', '--', C_FILE).stdout.trim() === `M ${C_FILE}`, git('status', '--porcelain', '--', C_FILE).stdout)
  check('nothing of Theia was asked for', theiaAsked.length === 0, theiaAsked.join(' '))
  b.off('request', hear)
  await b.context().close()
  notRun('the debugger in the browser', 'the server of this branch does not name debug adapters to the browser (that is on origin/feat/terminal-ide-0.3)')
  await restartHost()
})

// ---- A26: a narrow page ------------------------------------------------------------------------

await acase('A26', async () => {
  await a.setViewportSize({ width: 390, height: 844 })
  await workbench(a)
  await command(a, 'Theo')
  const calls = await asked()
  const typed = 'größer 漢字 e\u0301 👩‍🚀'
  await a.keyboard.type('größer ')
  await a.keyboard.insertText('漢字 e\u0301 👩‍🚀')
  const text = await waitFor(a, /漢字/, 'the message typed')
  await shot(a, 'a26-narrow')
  const now = await screen(a)
  check('at 390 px the person sees whom the message goes to and what they typed', /To Theo/.test(now) && /größer 漢字/.test(now), now.split('\n').slice(-6).join(' / '))
  const fits = await a.evaluate((grid) => {
    const box = document.querySelector(grid).getBoundingClientRect()
    return { left: box.left, right: box.right, page: document.documentElement.clientWidth, wide: document.documentElement.scrollWidth }
  }, GRID)
  check('nothing is cut off at the side', fits.left >= 0 && fits.right <= fits.page + 1 && fits.wide <= fits.page, JSON.stringify(fits))
  // The page's own buttons stand on the tab row, over cells the workbench leaves free for them.
  const { strip, under } = await a.evaluate((grid) => {
    const box = document.querySelector('[data-slot="workbench-launcher"]').getBoundingClientRect()
    const row = document.querySelector(`${grid} pre`)
    const texts = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
    let under = ''
    for (let node = texts.nextNode(); node; node = texts.nextNode())
      for (let at = 0; at < node.length; at++) {
        const range = document.createRange()
        range.setStart(node, at)
        range.setEnd(node, at + 1)
        const cell = range.getBoundingClientRect()
        if (cell.right > box.left + 1 && cell.left < box.right - 1) under += node.data[at]
      }
    return { strip: row.textContent, under }
  }, GRID)
  check('what the tab row says about hidden tabs and panes is not under the page\'s buttons', /›| more /.test(strip) && under !== '' && under.trim() === '', `${strip} | under them: \"${under}\"`)
  const composers = (now.match(/To Theo/g) ?? []).length
  check('there is one place to type a message', composers === 1, String(composers))
  await command(a, 'Files')
  await waitFor(a, /orbit-\w+\.c|notes\.txt|a\.md/, 'the files')
  await command(a, 'Theo')
  await waitFor(a, /größer 漢字/, 'the message after another tool')
  check('another tool opened and left, the message is as it was and unsent', (await asked()) === calls, text[0])
  await a.setViewportSize({ width: 1440, height: 900 })
  await waitFor(a, /größer 漢字/, 'the message at the larger size')
  for (let i = 0; i < [...typed].length + 4; i++) await a.keyboard.press('Backspace')
  await shot(a, 'a26-wide')
})

writeFileSync(join(DIR, 'done'), '')
appCore('server', 'stop')
await finish(session)
