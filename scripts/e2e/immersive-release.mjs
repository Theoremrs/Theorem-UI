// The release capstone (AC-24, TR-24): one journey through the CURRENT shell —
// the sign-in, the conversation, the persistent runtime host, the floating
// composer, the real backend and its store — with an agent turn writing the
// artifact and the person operating it. It is not a story fixture, and it is
// not a unit test of the wiring: it is the product, driven like a person.
//
//   node scripts/e2e/immersive-release.mjs            a fresh stack of its own
//   node scripts/e2e/immersive-release.mjs --reuse    the stack already up
//
// The stack is started and stopped by this script, so the durable half can
// KILL it after an acknowledged save and start it again over the same store
// (AC-16). The model is scripts/e2e/scripted-model.mjs: a turn that follows a
// rule, so what the journey asserts is the wiring and not a model's choice.
// What a real provider decides is the user's to test, and is reported as not
// run here.
//
// Receipts are kept apart: what the shell did, what the store kept, what the
// process death proved. Anything this boundary cannot show is reported
// UNAVAILABLE with the reason, never claimed.
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SHOTS, check, finish, log, open } from './lib.mjs'
import { composerInput } from './composer-input.mjs'

const REUSE = process.argv.includes('--reuse')
const ROOT = join(import.meta.dirname, '../..')
const STACK = join(import.meta.dirname, 'stack.mjs')
const DATA = join(
  process.env.HOME ?? '/tmp',
  '.theorem',
  'e2e-release-scripted',
)
/** Its own port set, unless the environment names another: a stack per scenario. */
const DEFAULTS = {
  E2E_UI_PORT: '3133',
  E2E_API_PORT: '8422',
  E2E_IDENTITY_PORT: '8423',
  E2E_STANDIN_PORT: '8424',
  E2E_NEON_PORT: '8425',
  E2E_SCRIPTED_PORT: '8426',
  E2E_IDE_HOST_PORT: '8427',
}
const PORTS = Object.fromEntries(
  Object.entries(DEFAULTS).map(([name, fallback]) => [
    name,
    process.env[name] ?? fallback,
  ]),
)
const UI_URL = `http://localhost:${PORTS.E2E_UI_PORT}`
const SERVER = join(
  process.env.HOME ?? '/tmp',
  '.theorem',
  'e2e',
  'bin',
  'rustyred-thg-server',
)

// The stack's own modules read these at import time.
for (const [name, value] of Object.entries(PORTS))
  process.env[name] = process.env[name] ?? value
process.env.E2E_DATA_DIR = process.env.E2E_DATA_DIR ?? DATA
const { ASK_FOR_CONTROL, ASK_FOR_APP } = await import('./presentation-app.mjs')
const { SCRIPTED_MODEL, UI } = await import('./config.mjs')

mkdirSync(SHOTS, { recursive: true })
const receipts = {}
const receipt = (name, what) => {
  receipts[name] = what
  log(`receipt ${name}: ${what}`)
}
const unavailable = (name, why) => {
  receipts[name] = `unavailable: ${why}`
  log(`UNAVAILABLE ${name}: ${why}`)
}

// ----------------------------------------------------------------- the stack

let stack

/** Starts the stack, and waits until the shell answers. */
async function startStack() {
  stack = spawn(process.execPath, [STACK], {
    cwd: ROOT,
    env: {
      ...process.env,
      E2E_DATA_DIR: process.env.E2E_DATA_DIR,
      E2E_SERVER_BIN: process.env.E2E_SERVER_BIN ?? SERVER,
      E2E_SCRIPTED_MODEL: '1',
      ...PORTS,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let said = ''
  stack.stdout.on('data', (chunk) => {
    said += String(chunk)
  })
  stack.stderr.on('data', (chunk) => {
    said += String(chunk)
  })
  const deadline = Date.now() + 300_000
  while (Date.now() < deadline) {
    const answer = await fetch(`${UI_URL}/login`).catch(() => undefined)
    if (answer && answer.status < 500) {
      log(`stack ready: ${UI_URL}`)
      return
    }
    if (/did not become ready|exited with/.test(said))
      throw new Error(`the stack did not come up:\n${said.slice(-2_000)}`)
    await new Promise((settle) => setTimeout(settle, 500))
  }
  throw new Error(`the stack did not answer:\n${said.slice(-2_000)}`)
}

/** Stops the stack and waits for it to be gone. */
async function stopStack() {
  if (!stack || stack.exitCode !== null) return
  const gone = new Promise((settle) => stack.once('exit', settle))
  stack.kill('SIGTERM')
  await Promise.race([
    gone,
    new Promise((settle) => setTimeout(settle, 20_000)),
  ])
  log('stack stopped')
}

if (!REUSE) await startStack()

// -------------------------------------------------------------- the session

const session = await open('/')
const { page } = session
const pause = (ms) => page.waitForTimeout(ms)
// A browser that goes away mid-run is the environment's, not the scenario's:
// it is reported where it happened instead of surfacing as a check's failure.
page.on('crash', () => log('the page crashed'))
session.context.on('close', () => log('the browser context closed'))
session.browser.on('disconnected', () => log('the browser disconnected'))

/** Every frame whose page says it is showing the exemplar. */
async function exampleFrames() {
  const shown = []
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue
    const mode = await frame
      .evaluate(() => document.documentElement.dataset.gdMode)
      .catch(() => undefined)
    if (mode === 'mounted') shown.push(frame)
  }
  return shown
}

/** The frame the exemplar runs in (its page marks itself). */
async function exemplarFrame(looks = 200) {
  for (let look = 0; look < looks; look++) {
    const [first] = await exampleFrames()
    if (first) return first
    await pause(250)
  }
  return undefined
}

/** The workload's frame, by the document it says it is. */
async function workloadFrame(looks = 200) {
  for (let look = 0; look < looks; look++) {
    for (const frame of page.frames()) {
      if (frame === page.mainFrame()) continue
      const doc = await frame
        .evaluate(() => document.documentElement.dataset.benchDoc)
        .catch(() => undefined)
      if (doc) return frame
    }
    await pause(250)
  }
  return undefined
}

const { turns } = await import('./turns.mjs')
const { ASK_FOR_WORKLOAD } = await import('./workload-bench.mjs')
const thread = turns(session)
const composer = () =>
  composerInput(page)
const ask = async (text) => {
  await thread.send(text, { box: composer(), keys: 'ControlOrMeta+Enter' })
  return thread.ended()
}

async function openWorkspace() {
  const focused = page.locator('[data-slot="artifact-runtime-focused"]').first()
  if (await focused.isVisible().catch(() => false)) return false
  const expand = page.getByRole('button', { name: 'Expand' }).first()
  await expand.focus()
  await expand.press('Enter')
  await focused.waitFor({ state: 'visible', timeout: 30_000 })
  await pause(600)
  return true
}

async function closeWorkspace() {
  await page.getByRole('button', { name: 'Show conversation' }).first().click()
  await page
    .locator('[data-slot="artifact-runtime-focused"]')
    .first()
    .waitFor({ state: 'detached', timeout: 30_000 })
  await pause(500)
}

/** What the surface, the host and the composer look like, right now. */
const geometry = () =>
  page.evaluate(() => {
    const box = (selector) => {
      const element = document.querySelector(selector)
      if (!element) return null
      const rect = element.getBoundingClientRect()
      return {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      }
    }
    return {
      runtime: box('[data-slot="artifact-runtime"]'),
      workspace: box('[data-workspace-surface]'),
      composer: box('[data-composer-float] [data-appearance-part="composer"]'),
      runtimeId:
        document.querySelector('[data-slot="artifact-runtime"]')?.dataset
          .runtimeId ?? '',
      focused: Boolean(
        document.querySelector('[data-slot="artifact-runtime-focused"]'),
      ),
      dialog: Boolean(document.querySelector('[data-slot="inline-artifact"]')),
      inner: { width: window.innerWidth, height: window.innerHeight },
    }
  })

const same = (a, b) =>
  Boolean(a && b) &&
  a.x === b.x &&
  a.y === b.y &&
  a.width === b.width &&
  a.height === b.height

// --------------------------------------------------------------- the turn

await thread.setPreferences(
  [],
  `${SCRIPTED_MODEL.provider}/${SCRIPTED_MODEL.model}`,
)
log('asking the agent for the reference construction')
const first = await ask(ASK_FOR_APP)
check('the authoring turn ended', Boolean(first?.outcome), first?.outcome)
const exemplar = await exemplarFrame()
check('the construction mounted in the runtime host', Boolean(exemplar))
if (!exemplar) {
  await page.screenshot({ path: join(SHOTS, 'release-no-frame.png') })
  await finish(session)
}

// ------------------------------------------- it opens full-bleed, by itself

await page.screenshot({ path: join(SHOTS, 'release-wide-dark.png') })
let there = await geometry()
const opened = there.focused || (await openWorkspace())
check(
  'the reply\u2019s construction takes the workspace',
  opened && (await geometry()).focused,
  JSON.stringify(there),
)
there = await geometry()
check(
  'the scene is the workspace\u2019s whole rectangle',
  same(there.runtime, there.workspace),
  `${JSON.stringify(there.runtime)} vs ${JSON.stringify(there.workspace)}`,
)
check(
  'the original composer floats over its foot',
  Boolean(there.composer) && there.composer.y > there.inner.height * 0.7,
  JSON.stringify(there.composer),
)
// A scene under the composer is why it floats: the workspace borrows the glass
// for it, whatever the person's appearance chose elsewhere.
const material = await page.evaluate(() => {
  const card = document.querySelector(
    '[data-composer-float] [data-appearance-part="composer"]',
  )
  if (!card) return null
  const style = getComputedStyle(card)
  return {
    material: card.getAttribute('data-material'),
    backdrop: style.backdropFilter || style.webkitBackdropFilter,
  }
})
check(
  'and it is glass, so the scene shows through',
  material?.material === 'glass' && Boolean(material.backdrop),
  JSON.stringify(material),
)
const runtimeId = there.runtimeId
receipt(
  'surface',
  `runtime ${runtimeId}, workspace ${there.workspace.width}\u00d7${there.workspace.height}`,
)

// ------------------------------------------------------------- manipulate

async function pressInFrame(name) {
  const frame = (await exampleFrames())[0]
  if (!frame) return false
  const control = frame.getByRole('button', { name }).first()
  await control.focus()
  await control.press('Enter')
  await pause(400)
  return true
}
/** What the exemplar's page says about itself now, wherever it is mounted. */
const reported = async () => {
  const frame = (await exampleFrames())[0]
  if (!frame) return {}
  return await frame
    .evaluate(() => ({ ...document.documentElement.dataset }))
    .catch(() => ({}))
}
const before = await reported()
const toggle = before.gdState === 'running' ? 'Pause' : 'Play'
await pressInFrame(toggle)
let afterPress = await reported()
if (afterPress.gdState === before.gdState)
  // The run may have restarted itself between the read and the press; the
  // other word is the one that changes it.
  await pressInFrame(toggle === 'Pause' ? 'Play' : 'Pause')
afterPress = await reported()
check(
  'a press inside the scene changes its state',
  afterPress.gdState !== before.gdState,
  `${before.gdState} -> ${afterPress.gdState}`,
)
const stepsBefore = Number(afterPress.gdStep ?? 0)
if (afterPress.gdState === 'running') {
  await pause(1_200)
  const stepped = await reported()
  check(
    'the run advances while it plays',
    Number(stepped.gdStep ?? 0) > stepsBefore,
    `${stepsBefore} -> ${stepped.gdStep}`,
  )
} else {
  await pressInFrame('Play')
  await pause(1_200)
  const stepped = await reported()
  check(
    'the run advances while it plays',
    Number(stepped.gdStep ?? 0) > 0,
    `step ${stepped.gdStep}`,
  )
  await pressInFrame('Pause')
}
receipt('interaction', 'a press inside the scene started and stopped its run')

// ------------------------------------ asking while the scene stays present

const paintsBefore = Number((await reported()).gdPaints ?? 0)
const question = await ask('Why does it zig-zag?')
check(
  'the question reached its own run',
  Boolean(question?.outcome),
  question?.outcome,
)
await pause(1_500)
const whileAsking = await geometry()
const showing = await exampleFrames()
const stillThere = showing.length
  ? await showing[0]
      .evaluate(() => ({ ...document.documentElement.dataset }))
      .catch(() => undefined)
  : undefined
check(
  'the scene is still mounted after the question',
  Boolean(stillThere),
  `${showing.length} scene frame(s), runtime ${whileAsking.runtimeId || 'none'}`,
)
check(
  'and it kept drawing through the question',
  Number(stillThere?.gdPaints ?? 0) > paintsBefore,
  `${paintsBefore} -> ${stillThere?.gdPaints}`,
)

// --------------------------------------------------- close, and come back

const beforeClose = await reported()
await closeWorkspace()
const closed = await geometry()
check('closing the workspace leaves the reading surface', !closed.focused)
await openWorkspace()
const reopened = await geometry()
const afterOpen = await reported()
check(
  'reopening is the same runtime, not a new one',
  reopened.runtimeId === runtimeId,
  `${runtimeId} -> ${reopened.runtimeId}`,
)
check(
  'the scene kept what it showed across close and reopen',
  afterOpen.gdState === beforeClose.gdState &&
    afterOpen.gdStep === beforeClose.gdStep &&
    afterOpen.gdBoot === beforeClose.gdBoot,
  `${beforeClose.gdState}/${beforeClose.gdStep} -> ${afterOpen.gdState}/${afterOpen.gdStep}`,
)
receipt('reopen', `runtime ${reopened.runtimeId} kept boot ${afterOpen.gdBoot}`)

// ---------------------------------------------------------------- revise

log('asking the agent to change one thing in the scene')
// The App's own parameter panel: the agent's change lands where a person's
// does, so the value is read off the control it drove.
const panelShown = async () =>
  Boolean(
    await (async () => {
      const frame = (await exampleFrames())[0]
      return frame
        ? await frame
            .evaluate(() =>
              Boolean(document.querySelector('[data-slot="dock-panel"]')),
            )
            .catch(() => false)
        : false
    })(),
  )
if (!(await panelShown())) await pressInFrame('Parameters')
const rateNow = async () => {
  const frame = (await exampleFrames())[0]
  if (!frame) return undefined
  return await frame
    .evaluate(() => {
      const slider = document.querySelector(
        '[data-slot="dock-panel"] [role="slider"]',
      )
      return (
        slider?.getAttribute('aria-valuetext') ??
        slider?.getAttribute('aria-valuenow') ??
        undefined
      )
    })
    .catch(() => undefined)
}
const rateBefore = await rateNow()
const revised = await ask(ASK_FOR_CONTROL)
check('the revising turn ended', Boolean(revised?.outcome), revised?.outcome)
await pause(1_500)
const rateAfter = await rateNow()
check(
  'the agent\u2019s change reached the control a person also drives',
  rateAfter !== undefined && rateAfter !== rateBefore,
  `learning rate ${rateBefore} -> ${rateAfter}`,
)
receipt('revise', 'the agent set a control the person also reaches')
await page.screenshot({ path: join(SHOTS, 'release-revised.png') })

// ------------------------------------------------------- narrow and light

await page.setViewportSize({ width: 390, height: 844 })
await pause(900)
const narrow = await geometry()
const narrowed = (await exampleFrames())[0]
const narrowFrame = narrowed
  ? await narrowed
      .evaluate(() => ({
        width: window.innerWidth,
        height: window.innerHeight,
        scroll: document.scrollingElement?.scrollHeight ?? 0,
        client: document.scrollingElement?.clientHeight ?? 0,
      }))
      .catch(() => undefined)
  : undefined
check(
  'narrow: the scene is still the whole column',
  same(narrow.runtime, narrow.workspace),
  JSON.stringify(narrow.runtime),
)
check(
  'narrow: no nested page scrollbar',
  Boolean(narrowFrame) && narrowFrame.scroll <= narrowFrame.client + 1,
  JSON.stringify(narrowFrame),
)
await page.screenshot({ path: join(SHOTS, 'release-narrow.png') })
await page.setViewportSize({ width: 1440, height: 900 })
await page.emulateMedia({ colorScheme: 'light' })
await pause(1_000)
const lightFrame = (await exampleFrames())[0]
const lit = lightFrame
  ? await lightFrame
      .evaluate(() => {
        const canvas = document.querySelector('[data-slot="stage"] canvas')
        return {
          mode: document.documentElement.dataset.theoremPresentation,
          canvas: canvas && { width: canvas.width, height: canvas.height },
          background: getComputedStyle(document.body).backgroundColor,
        }
      })
      .catch(() => undefined)
  : undefined
check(
  'light theme: the scene is still drawn, at the room it has',
  Boolean(lit?.canvas?.width) && lit.canvas.width > 0,
  JSON.stringify(lit),
)
await page.screenshot({ path: join(SHOTS, 'release-light.png') })
await page.emulateMedia({ colorScheme: 'dark' })
receipt('themes', 'wide and narrow, dark and light, one runtime throughout')

// --------------------------------------- a durable save, then kill the stack

if (REUSE) {
  unavailable(
    'durable kill and reopen',
    'the stack was not started by this script, so it is not this script\u2019s to kill. Run without --reuse.',
  )
} else {
  log('asking for the reference workload, to save a moment durably')
  const workloadTurn = await ask(ASK_FOR_WORKLOAD)
  check('the workload turn ended', Boolean(workloadTurn?.outcome))
  const bench = await workloadFrame()
  if (!bench) {
    unavailable(
      'durable kill and reopen',
      'the workload\u2019s frame never mounted',
    )
  } else {
    const boot = await bench.evaluate(
      () => document.documentElement.dataset.benchBoot,
    )
    // Whether the running backend has the store at all. A binary older than
    // the artifact routes answers a bare 404 (no artifact code): the routes are
    // simply not there, and nothing here can be ack'd. A 404 that names
    // `artifact_run_not_found` is the store answering for a run it does not hold.
    const store = await page.evaluate(async () => {
      try {
        const answer = await fetch('/api/apps/v1/artifacts/runs?run_id=probe', {
          credentials: 'same-origin',
        })
        const body = await answer.json().catch(() => null)
        return { status: answer.status, code: body?.code }
      } catch {
        return { status: 0 }
      }
    })
    const runId = `workload/${boot}/1`
    if (store.status === 404 && store.code !== 'artifact_run_not_found') {
      unavailable(
        'a durable save acknowledged by the backend',
        'the running server has no /api/apps/v1/artifacts routes (404): it was built before 2026-11-23 (theorem_apps_artifacts_api.rs). Rebuild rustyred-thg-server from this fork to prove it.',
      )
    } else {
      const saved = await bench.evaluate(() => window.__bench.save(1024 * 1024))
      check(
        'a save of <= 1 MiB was acknowledged by the store',
        saved.through !== null && saved.bytes <= 1024 * 1024,
        `${saved.bytes} bytes through ${saved.through} in ${Math.round(saved.ms)} ms`,
      )
      const readBack = await bench.evaluate(
        (id) => window.__bench.reopen(id),
        runId,
      )
      check(
        'the acknowledged moment reads back, checked against its digest',
        readBack.observations >= 1 && readBack.matches,
        JSON.stringify(readBack),
      )
      receipt(
        'durable',
        `run ${runId}: ${saved.bytes} bytes, acknowledged in ${Math.round(saved.ms)} ms`,
      )
    }

    // The process dies with no warning, and comes back over the same store.
    const threadUrl = page.url()
    log('killing the stack')
    await stopStack()
    const dead = await fetch(`${UI_URL}/login`).then(
      () => false,
      () => true,
    )
    check('the stack is gone', dead)
    log('starting it again over the same store')
    await startStack()
    await page.goto(threadUrl, {
      waitUntil: 'domcontentloaded',
      timeout: 120_000,
    })
    // A cold store replays before the shell can draw, so the artifact is read
    // when it is there, not after a fixed wait: this is the first page load of
    // a stack that came back over the store the killed one left.
    await page
      .locator('[data-slot="artifact-runtime"][data-runtime-id]')
      .first()
      .waitFor({ state: 'attached', timeout: 60_000 })
      .catch(() => undefined)
    const restored = await geometry()
    check(
      'the thread opens again after the kill, on its artifact',
      Boolean(restored.runtimeId),
      JSON.stringify(restored.runtimeId),
    )
    await openWorkspace()
    const benchAgain = await workloadFrame()
    if (!benchAgain) {
      unavailable(
        'reopening the saved moment',
        'the App\u2019s frame did not mount after the restart',
      )
    } else if (
      store.status === 404 &&
      store.code !== 'artifact_run_not_found'
    ) {
      unavailable(
        'after the kill',
        'no moment was acknowledged by this backend, so there is nothing to read back; the thread itself did reopen',
      )
    } else {
      const coherent = await benchAgain.evaluate(
        (id) => window.__bench.reopen(id),
        runId,
      )
      check(
        'after the kill, the acknowledged moment is coherent',
        coherent.observations >= 1 && coherent.matches,
        JSON.stringify(coherent),
      )
      receipt(
        'after the kill',
        `run ${runId} read back with ${coherent.observations} observation(s), digest matched ${coherent.matches}`,
      )
    }
    await page.screenshot({ path: join(SHOTS, 'release-after-kill.png') })
  }
}

// --------------------------------------------- the targets a turn can use

const discovery = await page
  .evaluate(async () => {
    const answer = await fetch('/api/compute/v1/calls', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'discover' }),
      credentials: 'same-origin',
    }).catch(() => undefined)
    if (!answer) return { status: 0 }
    return { status: answer.status, body: await answer.text().catch(() => '') }
  })
  .catch(() => ({ status: 0 }))
if (discovery.status === 200) {
  let listed = 0
  try {
    const body = JSON.parse(discovery.body)
    listed = Array.isArray(body.targets) ? body.targets.length : 0
  } catch {
    listed = 0
  }
  check(
    'compute discovery answered from the real backend',
    true,
    `${listed} target(s)`,
  )
  receipt(
    'discovery',
    `${listed} compute target(s) listed by the running backend`,
  )
} else {
  unavailable(
    'compute discovery',
    `the backend answered /api/compute/v1/calls discover with ${discovery.status}`,
  )
}
unavailable(
  'a real provider executing the turn',
  'this stack serves scripts/e2e/scripted-model.mjs; a real provider is the user\u2019s to test (see docs/plans/immersive-artifact-framework/REAL-SHELL-STACK.md)',
)
unavailable(
  'export and reimport as a package',
  'no shell flow reads or writes theorem.artifact-package/1 yet: export is the artifact\u2019s Download control, and the package round trip is proven by scripts/e2e/immersive-continuation.mjs and the offline runner',
)

// --------------------------------------------------------------- the report

const report = {
  at: new Date().toISOString(),
  stack: { ui: UI, ports: PORTS, data: process.env.E2E_DATA_DIR },
  runtimeId,
  receipts,
}
const path = join(SHOTS, `release-${Date.now()}.json`)
writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`)
log(`report ${path}`)
if (!REUSE) await stopStack()
await finish(session)
