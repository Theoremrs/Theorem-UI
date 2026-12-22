// SOURCING: playwright-core, which the story oracle already drives, over Vite's
// own createServer.
//
// Watches an app being written, in the real app on a loopback dev server. The
// server behind it is a STAND-IN (live-draft-standin.mjs) that streams scripted
// run events: no Theorem server and no model take part. What this shows is how
// the interface treats those events. Run `bun run build:output-frame` once, then
//
//   node scripts/e2e/live-draft.mjs
//
// E2E_UI_PORT and E2E_STANDIN_PORT pick the ports, E2E_DATA_DIR where
// screenshots and results.json go, E2E_VITE_CACHE_DIR a Vite cache of its own,
// E2E_CHROMIUM an installed Chromium, LIVE_DRAFT_ONLY a comma list of
// scenario names. Exits non-zero when a check fails, when the page throws, or
// when no scenario ran.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { DATA_DIR, STANDIN, STANDIN_PORT, UI, UI_PORT } from './config.mjs'
import { check, finish, log } from './lib.mjs'

const OUT = join(DATA_DIR, 'live-draft')
mkdirSync(OUT, { recursive: true })
const only = process.env.LIVE_DRAFT_ONLY?.split(',')
const timings = {}
const problems = []
const DRAFT = '[data-slot="artifact-draft-stage"]'
const NOTICE = '[data-slot="artifact-update-notice"]'
const OUTCOME = '[data-slot="app-outcome"]'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
// Patience, not speed: a slow machine takes longer and still passes.
const PATIENCE = 60_000
const APP_PATIENCE = 120_000
// Past this, the scenarios left are failed as not run, so that results and
// screenshots are still written when a caller's own time limit is near.
const BUDGET_MS = 10 * 60_000
const started = Date.now()

// ---------------------------------------------------------------- the servers

const standin = spawn('bun', ['scripts/e2e/live-draft-standin.mjs'], {
  stdio: ['ignore', 'inherit', 'inherit'],
  env: { ...process.env, E2E_STANDIN_PORT: String(STANDIN_PORT) },
})
process.on('exit', () => standin.kill())

process.env.THEOREM_API_URL = STANDIN
process.env.THEOREM_API_TOKEN = 'e2e'
delete process.env.THEOREM_OAUTH_CLIENT_ID

const control = async (path, body = {}) => {
  const response = await fetch(`${STANDIN}/__e2e/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return response.json()
}
async function until(what, probe, timeout = PATIENCE) {
  const deadline = Date.now() + timeout
  for (;;) {
    const found = await probe().catch(() => undefined)
    if (found) return found
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`)
    await sleep(100)
  }
}
await until('the stand-in', () => control('state'))

// The terminal and spatial engines are Rust built to WebAssembly, and nothing
// here uses them. A checkout without them gets a stand-in whose start fails.
const unbuiltWasm = {
  name: 'e2e:unbuilt-wasm',
  enforce: 'pre',
  resolveId(id) {
    const engine = /(terminal|spatial)-wasm\/(theorem_\w+)/.exec(id)
    if (engine && !existsSync(`src/${engine[1]}-wasm/${engine[2]}.js`))
      return '\0e2e-unbuilt-wasm'
  },
  load(id) {
    if (id !== '\0e2e-unbuilt-wasm') return
    return [
      "export default async function init() { throw new Error('not built') }",
      'export const render_preview = undefined',
    ].join('\n')
  },
}

const vite = await createServer({
  configFile: 'vite.config.ts',
  plugins: [unbuiltWasm],
  ...(process.env.E2E_VITE_CACHE_DIR && {
    cacheDir: process.env.E2E_VITE_CACHE_DIR,
  }),
  server: { port: UI_PORT, strictPort: true },
  logLevel: 'warn',
})
await vite.listen()
log('dev server on', UI)

// ---------------------------------------------------------------- the app

/**
 * A PlayCanvas scene that holds its own session: what it has been clicked,
 * typed and pointed at, and an id made when it booted. With `handoff` it hands
 * that session to the revision that replaces it.
 */
function appHtml(version, { handoff = false } = {}) {
  const colour =
    version === 'v1' ? '[0.93, 0.66, 0.3, 1]' : '[0.3, 0.75, 0.95, 1]'
  const keep = handoff
    ? `
    const stops = [
      host.handoff.registerExporter(() => ({
        schema: 'e2e.session/1',
        payload: { clicks: session.clicks, keys: session.keys, canvas: session.canvas },
      })),
      host.handoff.registerAdopter((snapshot: any) => {
        Object.assign(session, snapshot.payload)
        redraw((n) => n + 1)
        return { ok: true }
      }),
    ]`
    : 'const stops: Array<() => void> = []'
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theorem:readiness" content="scene">
<title>Dune field</title>
<style>
html, body, #root { margin: 0; width: 100%; height: 100%; background: #0b1020; color: #f4efe6; font: 15px system-ui, sans-serif; }
canvas { display: block; width: 100%; height: 100%; }
.hud { position: absolute; left: 16px; top: 38%; display: grid; gap: 8px; }
button { font: inherit; padding: 10px 14px; border-radius: 10px; border: 0; }
</style>
</head>
<body>
<div id="root"></div>
<script type="text/theorem-source" data-path="main.tsx">
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { PlayCanvasSceneProvider } from '@theorem/playcanvas'

const session = {
  boot: Math.random().toString(36).slice(2),
  version: '${version}',
  clicks: 0,
  keys: 0,
  canvas: 0,
  drawn: 0,
  readyAt: 0,
}
Object.assign(window, { __session: session })
const host = (window as any).theorem

function App() {
  const canvas = useRef<HTMLCanvasElement | null>(null)
  const [, redraw] = useState(0)
  useEffect(() => {
    const onKey = () => {
      session.keys++
      redraw((n) => n + 1)
    }
    addEventListener('keydown', onKey)
    ${keep}
    return () => {
      removeEventListener('keydown', onKey)
      for (const stop of stops) stop()
    }
  }, [])
  useEffect(() => {
    let provider: PlayCanvasSceneProvider | null = null
    let disposed = false
    void PlayCanvasSceneProvider.create(canvas.current!, {
      preferredBackend: 'webgl2',
      preserveDrawingBuffer: true,
      enableDefaultLight: true,
    }).then((made) => {
      if (disposed) return made.dispose()
      provider = made
      made.resize(960, 540, 1)
      const receipt = made.renderScene({
        sceneRevision: 1,
        backgroundColor: [0.04, 0.06, 0.12, 1],
        camera: { position: [0, 1.5, 6], target: [0, 0, 0], fovDeg: 45 },
        meshes: [{
          id: 'dune',
          revision: 1,
          positions: [
            0, 1.2, 0, -1.1, -0.8, 0.9, 1.1, -0.8, 0.9,
            0, 1.2, 0, 1.1, -0.8, 0.9, 0, -0.8, -1.2,
            0, 1.2, 0, 0, -0.8, -1.2, -1.1, -0.8, 0.9,
          ],
          indices: [0, 1, 2, 3, 4, 5, 6, 7, 8],
          primitiveType: 'triangles',
          unlit: false,
          baseColor: ${colour},
          emissiveColor: [0.12, 0.08, 0.05, 1],
        }],
      })
      session.drawn = receipt.drawnPrimitives
      session.readyAt = Date.now()
      void host.readyForInteraction({
        kind: 'scene',
        hydrated: true,
        stateRestored: true,
        subjectRendered: true,
        firstSubjectRendered: true,
        shadersReady: true,
        assetsReady: true,
        drawnPrimitives: receipt.drawnPrimitives,
        interactionReady: true,
      })
    })
    return () => {
      disposed = true
      provider?.dispose()
    }
  }, [])
  return (
    <>
      <canvas ref={canvas} onPointerDown={() => { session.canvas++; redraw((n) => n + 1) }} />
      <div className="hud">
        <strong>Dune field ${version}</strong>
        <button data-add onClick={() => { session.clicks++; redraw((n) => n + 1) }}>
          Add dune ({session.clicks})
        </button>
        <span>keys {session.keys}</span>
      </div>
    </>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
</script>
</body>
</html>`
}

// ---------------------------------------------------------------- the events

const SNEAKY = [
  "import { createRoot } from 'react-dom/client'",
  '<img src=x onerror="window.__ran = 1">',
  '<script>window.__ran = 2</script>',
  'export function Dunes() {',
  '  return <canvas />',
].join('\n')

/** A draft as the current contract says it. */
const progress = (documentId, over = {}) => ({
  type: 'tool_progress',
  partId: `draft-${documentId}-1-0`,
  status: 'running',
  step: 1,
  callIndex: 0,
  callId: `call-${documentId}`,
  toolName: 'write_app',
  streaming: true,
  documentId,
  title: 'Dune field',
  stage: 'provisional',
  stack: 'procedural-3d',
  bytesStreamed: 2048,
  linesStreamed: 60,
  modules: [{ path: 'main.tsx', status: 'streaming', bytes: 2048, lines: 60 }],
  milestones: [],
  sourcePreview: SNEAKY,
  ...over,
})

const patching = (documentId, over = {}) =>
  progress(documentId, {
    partId: `patch-${documentId}-${over.step ?? 1}-0`,
    callId: `patch-call-${documentId}-${over.step ?? 1}`,
    toolName: 'patch_app',
    ...over,
  })

/** A draft as older servers say it: no status, call id, lines or preview. */
const oldProgress = (over = {}) => ({
  type: 'tool_progress',
  partId: 'tool-progress-0',
  callIndex: 0,
  toolName: 'write_app',
  documentId: null,
  title: null,
  bytesStreamed: 900,
  stage: 'receiving_source',
  modules: [{ path: 'main.tsx', bytes: 900, status: 'writing' }],
  streaming: true,
  ...over,
})

const artifact = (documentId, position) => ({
  type: 'artifact',
  partId: `artifact-${documentId}-${position}`,
  artifactId: documentId,
  artifactRevision: String(position),
  artifactKind: 'app',
  rendererId: 'theorem-app',
  contractVersion: '1',
  lifecycle: 'ready',
  patchSequence: position,
  payload: { title: 'Dune field', documentId, revision: { position } },
})

const text = (words) => ({ type: 'text', partId: `text-${words}`, text: words })

const toolCall = (callId, toolName) => ({
  type: 'tool_call',
  partId: `${callId}-call`,
  // The run's own id for the call, beside the model's, as the server sends both.
  toolCallId: `tc-${callId}`,
  providerCallId: callId,
  toolName,
  safeArguments: { title: 'Dune field' },
})

// A result as the server sends it: the call completes, and the receipt's
// `saved` says whether a revision was kept.
const toolResult = (callId, toolName, receipt = { saved: true }) => ({
  type: 'tool_result',
  partId: `${callId}-result`,
  toolCallId: `tc-${callId}`,
  providerCallId: callId,
  toolName,
  safeOutput: receipt,
  status: 'complete',
})

/** A call that came back as an error. */
const toolError = (callId, toolName) => ({
  ...toolResult(callId, toolName, { error: 'the edit did not apply' }),
  status: 'failed',
})

// ---------------------------------------------------------------- the browser

const context = await chromium.launchPersistentContext(
  process.env.E2E_BROWSER_DIR ?? join(DATA_DIR, 'live-draft-profile'),
  {
    ...(process.env.E2E_CHROMIUM
      ? { executablePath: process.env.E2E_CHROMIUM }
      : { channel: 'chromium' }),
    viewport: { width: 1280, height: 800 },
    colorScheme: 'dark',
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  },
)
const page = context.pages()[0] ?? (await context.newPage())
page.setDefaultTimeout(PATIENCE)
page.on('pageerror', (error) => problems.push(String(error).slice(0, 300)))
// When the draft first painted, by this machine's clock.
await page.addInitScript(() => {
  if (window !== window.top) return
  new MutationObserver((_, observer) => {
    if (!document.querySelector('[data-slot="artifact-draft-stage"]')) return
    observer.disconnect()
    requestAnimationFrame(() =>
      requestAnimationFrame(() => (window.__draftPaintedAt = Date.now())),
    )
  }).observe(document, { childList: true, subtree: true })
})

const shot = (name) => page.screenshot({ path: join(OUT, `${name}.png`) })
const count = (selector) => page.locator(selector).count()
// textContent, so a line in the conversation counts while the App covers it.
const words = async (selector) =>
  (await page.locator(selector).allTextContents()).join(' | ')
/** Wait for text to reach the page: the sign that what was sent has arrived. */
const hears = (said) =>
  until(`"${said}" to arrive`, () =>
    page.evaluate((text) => document.body.textContent.includes(text), said),
  )
/** Two painted frames, so layout that follows a change has happened. */
const painted = () =>
  page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  )
const gone = (selector) =>
  until(`${selector} to go`, async () => (await count(selector)) === 0)
const there = (selector, timeout) =>
  until(selector, async () => (await count(selector)) > 0, timeout)

async function openThread(threadId, attempts = 3) {
  // A cold dev server compiles the whole app for the first page it serves, and
  // the page's own requests can time out while it does: load it again then.
  for (let attempt = 1; ; attempt++) {
    try {
      await page.goto(`${UI}/c/${threadId}`, {
        waitUntil: 'domcontentloaded',
        timeout: 3 * PATIENCE,
      })
      await composer().waitFor({ timeout: APP_PATIENCE })
      return
    } catch (error) {
      if (attempt === attempts) throw error
      log('the app was not up yet, loading it again')
    }
  }
}
const composer = () =>
  page.locator('textarea:visible, [role="textbox"]:visible').last()

async function ask(threadId, prompt) {
  await composer().fill(prompt)
  await composer().press('Enter')
  await until('the run to start', async () =>
    (await control('state')).threads.some(
      (thread) => thread.threadId === threadId && thread.activeRunId,
    ),
  )
}
const emit = async (threadId, ...parts) => {
  let at
  for (const part of parts) {
    const answer = await control('emit', { threadId, part })
    if (!answer.ok) throw new Error(`emit: ${answer.reason}`)
    at = answer.at
  }
  return at
}
const end = (threadId, type) => control('end', { threadId, type })
const save = (documentId, html) =>
  control('document', { documentId, title: 'Dune field', html })

/** Every frame the page holds, whatever runs in it: an App runs in one. */
const frames = () =>
  page
    .frames()
    .filter((frame) => frame !== page.mainFrame() && !frame.isDetached()).length

/** The app on screen: the frame a person is using, never a standby one. */
async function running() {
  for (const frame of page.frames()) {
    if (frame === page.mainFrame() || frame.isDetached()) continue
    const session = await frame
      .evaluate(() => window.__session && { ...window.__session })
      .catch(() => undefined)
    if (!session) continue
    const element = await frame.frameElement()
    const slot = await element.evaluate(
      (node) => node.closest('[data-slot-state]')?.dataset.slotState,
    )
    if (slot !== 'standby') return { frame, session }
  }
}
const usable = (version, timeout = APP_PATIENCE) =>
  until(
    `app ${version} to be usable`,
    async () => {
      const app = await running()
      return app?.session.version === version && app.session.readyAt
        ? app
        : null
    },
    timeout,
  )

/** One pointer click on the app's button, and how long the app took to hold it. */
async function touch() {
  const before = await running()
  const started = Date.now()
  await before.frame.locator('[data-add]').click()
  await until('the click to land', async () => {
    const after = await running()
    return (
      after.session.boot !== before.session.boot ||
      after.session.clicks > before.session.clicks
    )
  })
  return { at: Date.now(), latency: Date.now() - started }
}

/** The width the app and its own chrome have, which an update must not take. */
async function appRoom() {
  const chrome = await page.evaluate(() => {
    const box = document
      .querySelector('[data-slot="app-chrome"]')
      ?.getBoundingClientRect()
    return box && `${Math.round(box.left)}+${Math.round(box.width)}`
  })
  const app = await running()
  const frame = await (await app?.frame.frameElement())?.boundingBox()
  return chrome && frame && `chrome ${chrome}, app ${Math.round(frame.width)}`
}

/** The controls around and in the App, and those the notice lies over. */
async function covered() {
  const notice = await page.locator(NOTICE).boundingBox()
  const around = page.locator(
    [
      '[data-slot="artifact-runtime-chrome"] button',
      '[data-slot="app-chrome"] :is(button, a[href], input, select, [role="button"])',
    ].join(', '),
  )
  const app = await running()
  const found = { controls: 0, over: [] }
  for (const one of [
    ...(await around.all()),
    ...(await app.frame.locator('button').all()),
  ]) {
    if (!(await one.isVisible())) continue
    const box = await one.boundingBox()
    if (!box) continue
    found.controls++
    if (
      box.x < notice.x + notice.width &&
      notice.x < box.x + box.width &&
      box.y < notice.y + notice.height &&
      notice.y < box.y + box.height
    )
      found.over.push(
        (await one.getAttribute('aria-label')) ??
          (await one.textContent())?.trim(),
      )
  }
  return found
}

/** A new app on a new thread, written and accepted: the starting point. */
async function written(
  threadId,
  { handoff = false, draft = true, ends = true } = {},
) {
  const documentId = `doc-${threadId}`
  await openThread(threadId)
  await ask(threadId, 'Make an interactive dune scene')
  if (draft) await emit(threadId, progress(documentId))
  await save(documentId, appHtml('v1', { handoff }))
  await emit(
    threadId,
    toolCall(`call-${documentId}`, 'write_app'),
    artifact(documentId, 1),
    toolResult(`call-${documentId}`, 'write_app'),
  )
  if (ends) await end(threadId)
  await usable('v1')
  return documentId
}

const scenarios = {}

scenarios.write = async () => {
  await openThread('write')
  const asked = Date.now()
  await ask('write', 'Make an interactive dune scene')
  await emit('write', text('Writing the scene.'))
  await hears('Writing the scene.')
  check('no draft before the first progress', (await count(DRAFT)) === 0)
  const first = await emit('write', progress('doc-write'))
  await there(DRAFT)
  const paintedAt = await until('the draft to paint', () =>
    page.evaluate(() => window.__draftPaintedAt),
  )
  timings.firstDraftPaintMs = paintedAt - first
  const draft = page.locator(DRAFT)
  check('the draft is up before the app is written', (await count(DRAFT)) === 1)
  check(
    'it says nothing runs',
    /Nothing here runs yet/.test(await words(DRAFT)),
    await words(DRAFT),
  )
  await draft.locator('summary').click()
  check(
    'the source preview is text: no frame, canvas, script or image from it',
    (await draft.locator('iframe, canvas, script, img').count()) === 0 &&
      /onerror/.test(await draft.innerText()),
  )
  check('no frame exists while it is written', frames() === 0, `${frames()}`)
  await shot('write-1-draft')
  for (const [bytes, lines, modules] of [
    [6200, 180, 1],
    [11800, 320, 2],
  ]) {
    await emit(
      'write',
      progress('doc-write', {
        bytesStreamed: bytes,
        linesStreamed: lines,
        modules: [
          { path: 'main.tsx', status: 'ready', bytes: 4000, lines: 120 },
          ...(modules > 1
            ? [
                {
                  path: 'dunes.ts',
                  status: 'streaming',
                  bytes: bytes - 4000,
                  lines: lines - 120,
                },
              ]
            : []),
        ],
        milestones: ['Scene set up'],
      }),
    )
    await until(`the draft to reach ${lines} lines`, async () =>
      (await words(DRAFT)).includes(`${lines} lines`),
    )
  }
  check(
    'it shows files and milestones as they arrive',
    /dunes\.ts/.test(await words(DRAFT)) &&
      /Scene set up/.test(await words(DRAFT)),
  )
  await shot('write-2-draft-grown')
  await emit(
    'write',
    progress('doc-write', {
      status: 'complete',
      streaming: false,
      bytesStreamed: 12400,
      linesStreamed: 336,
    }),
    toolCall('call-doc-write', 'write_app'),
  )
  await until('the complete draft', async () =>
    /not running until Theorem accepts it/.test(await words(DRAFT)),
  )
  check('a complete draft is still not usable', frames() === 0, `${frames()}`)
  // By now the image in the preview would have failed to load and run.
  const marks = []
  for (const frame of page.frames())
    marks.push(await frame.evaluate(() => window.__ran).catch(() => undefined))
  check(
    'none of the partial source ran',
    marks.every((value) => value === undefined),
    JSON.stringify(marks),
  )
  await shot('write-3-draft-complete')
  await save('doc-write', appHtml('v1'))
  const accepted = await emit(
    'write',
    artifact('doc-write', 1),
    toolResult('call-doc-write', 'write_app'),
    text('The scene is ready.'),
  )
  const app = await usable('v1')
  timings.firstUsableFromArtifactMs = app.session.readyAt - accepted
  timings.firstUsableFromPromptMs = app.session.readyAt - asked
  await gone(DRAFT)
  // The control for the frame counts above: it does see a finished App.
  check('control: the finished app runs in a frame', frames() > 0)
  check(
    'PlayCanvas drew the scene',
    app.session.drawn > 0,
    `${app.session.drawn}`,
  )
  await end('write')
  await touch()
  await (
    await running()
  ).frame
    .locator('canvas')
    .click({ position: { x: 300, y: 120 } })
  await page.keyboard.press('Space')
  await until('the key', async () => (await running()).session.keys > 0)
  const held = (await running()).session
  check(
    'pointer and keyboard reach the finished app',
    held.clicks === 1 && held.canvas >= 1 && held.keys === 1,
    JSON.stringify(held),
  )
  await shot('write-4-running')
  // The control for "none of the partial source ran": mounted as markup, the
  // same text does run, so the check above could have failed.
  await page.evaluate((source) => {
    const probe = document.createElement('div')
    probe.hidden = true
    probe.innerHTML = source
    document.body.append(probe)
  }, SNEAKY)
  const mounted = await until('the control to run', () =>
    page.evaluate(() => window.__ran),
  ).catch(() => undefined)
  check('control: the same source runs if mounted', mounted === 1)
}

/** Ask for an edit, stream it while using the app, and report what happened. */
async function patchRun(threadId, documentId, outcome) {
  const room = [await appRoom()]
  await ask(threadId, 'Make the dunes blue')
  const before = (await running()).session
  const stamps = [(await touch()).at]
  const latencies = []
  const use = async (times) => {
    for (let i = 0; i < times; i++) {
      const { at, latency } = await touch()
      stamps.push(at)
      latencies.push(latency)
      await sleep(120)
    }
  }
  for (const bytes of [900, 2600, 4100]) {
    await emit(
      threadId,
      patching(documentId, { step: 2, bytesStreamed: bytes }),
    )
    await use(3)
  }
  await there(NOTICE)
  const during = (await running()).session
  check(
    'the same running session takes input while the patch streams',
    during.boot === before.boot && during.clicks === before.clicks + 10,
    `${before.clicks} -> ${during.clicks}`,
  )
  check('the patch opens no draft stage', (await count(DRAFT)) === 0)
  check(
    'the person is told an update is being written',
    /keep using this/.test(await words(NOTICE)),
    await words(NOTICE),
  )
  room.push(await appRoom())
  await shot(`${threadId}-1-patching`)
  await outcome(use)
  room.push(await appRoom())
  timings[`${threadId}AppRoom`] = room
  check(
    `${threadId}: the update leaves the app's own controls their room`,
    Boolean(room[0]) && new Set(room).size === 1,
    room.join(' | '),
  )
  timings[`${threadId}LongestInputGapMs`] = Math.max(
    ...stamps.slice(1).map((at, i) => at - stamps[i]),
  )
  timings[`${threadId}SlowestClickMs`] = Math.max(...latencies)
  return { before, clicks: before.clicks + stamps.length }
}

/** The parts of an edit that the server accepted, after its new source is saved. */
const acceptedEdit = (documentId, step) => [
  toolCall(`patch-call-${documentId}-${step}`, 'patch_app'),
  artifact(documentId, 2),
  toolResult(`patch-call-${documentId}-${step}`, 'patch_app'),
]

const accept =
  (threadId, documentId, handoff, { drafts = true } = {}) =>
  async (use) => {
    await save(documentId, appHtml('v2', { handoff }))
    const progressed = patching(documentId, {
      step: 2,
      status: 'complete',
      streaming: false,
    })
    await emit(
      threadId,
      ...(drafts ? [progressed] : []),
      ...acceptedEdit(documentId, 2),
    )
    // The old revision stays in use until the new one is ready to take over.
    let old = 0
    await until(
      'the new revision',
      async () => {
        const app = await running()
        if (app?.session.version === 'v2' && app.session.readyAt) return true
        if (app?.session.version === 'v1' && old < 3) {
          await use(1)
          old++
        }
      },
      APP_PATIENCE,
    )
    await end(threadId)
  }

scenarios.patchHandoff = async () => {
  const documentId = await written('patch-kept', { handoff: true })
  await touch()
  const { before } = await patchRun(
    'patch-kept',
    documentId,
    accept('patch-kept', documentId, true),
  )
  const after = (await usable('v2')).session
  await gone(NOTICE)
  check(
    'an app that hands its session over keeps it across a successful patch',
    after.boot !== before.boot && after.clicks >= before.clicks + 10,
    `clicks ${before.clicks} before the edit, ${after.clicks} in the new revision`,
  )
  await touch()
  await shot('patch-kept-2-new-revision')
}

scenarios.patchPlain = async () => {
  const documentId = await written('patch-plain')
  await touch()
  const { before, clicks } = await patchRun(
    'patch-plain',
    documentId,
    accept('patch-plain', documentId, false),
  )
  const after = (await usable('v2')).session
  // One click may land on the new revision as it takes over; none carries over.
  check(
    'an app with no handoff restarts from its new source (as main does)',
    after.boot !== before.boot && after.clicks <= 1 && after.keys === 0,
    `${clicks} clicks before, ${after.clicks} after`,
  )
  await shot('patch-plain-2-new-revision')
}

scenarios.patchFails = async () => {
  const documentId = await written('patch-fails')
  const { before, clicks } = await patchRun(
    'patch-fails',
    documentId,
    async (use) => {
      await emit(
        'patch-fails',
        patching(documentId, { step: 2, status: 'complete', streaming: false }),
        toolCall(`patch-call-${documentId}-2`, 'patch_app'),
        toolError(`patch-call-${documentId}-2`, 'patch_app'),
        text('That edit did not apply.'),
      )
      await until('the failure notice', async () =>
        /not applied/.test(await words(NOTICE)),
      )
      await use(2)
      await end('patch-fails')
    },
  )
  const after = (await running()).session
  check(
    'a failed patch leaves the same session running and usable',
    after.boot === before.boot &&
      after.version === 'v1' &&
      after.clicks === clicks,
    `${after.clicks} of ${clicks}`,
  )
  await there(OUTCOME)
  check(
    'the reply says the edit did not apply',
    /previous version is unchanged/.test(await words(OUTCOME)),
    await words(OUTCOME),
  )
  await shot('patch-fails-2-still-running')
}

scenarios.patchRetry = async () => {
  const documentId = await written('patch-retried', { handoff: true })
  await patchRun('patch-retried', documentId, async (use) => {
    await emit(
      'patch-retried',
      patching(documentId, { step: 2, status: 'complete', streaming: false }),
      toolCall(`patch-call-${documentId}-2`, 'patch_app'),
      toolError(`patch-call-${documentId}-2`, 'patch_app'),
    )
    await until('the failure notice', async () =>
      /not applied/.test(await words(NOTICE)),
    )
    await use(1)
    await save(documentId, appHtml('v2', { handoff: true }))
    await emit(
      'patch-retried',
      patching(documentId, { step: 3, status: 'complete', streaming: false }),
      ...acceptedEdit(documentId, 3),
      text('The dunes are blue now.'),
    )
    await usable('v2')
    await gone(NOTICE)
    await end('patch-retried')
  })
  await hears('The dunes are blue now.')
  check(
    'a successful retry leaves no failure notice or outcome line',
    (await count(NOTICE)) === 0 && (await count(OUTCOME)) === 0,
    `${await words(NOTICE)} ${await words(OUTCOME)}`,
  )
  await touch()
  await shot('patch-retried-2-new-revision')
}

// The server's build check refused the edit: the call completes, unsaved.
scenarios.patchCheckRefused = async () => {
  const documentId = await written('patch-check')
  const { before, clicks } = await patchRun(
    'patch-check',
    documentId,
    async (use) => {
      await emit(
        'patch-check',
        patching(documentId, { step: 2, status: 'complete', streaming: false }),
        toolCall(`patch-call-${documentId}-2`, 'patch_app'),
        toolResult(`patch-call-${documentId}-2`, 'patch_app', {
          saved: false,
          candidateFailed: true,
        }),
        text('That edit did not build.'),
      )
      await until('the failure notice', async () =>
        /not applied/.test(await words(NOTICE)),
      )
      await use(2)
      await end('patch-check')
    },
  )
  const after = (await running()).session
  check(
    'a refused build check leaves the same session running and usable',
    after.boot === before.boot &&
      after.version === 'v1' &&
      after.clicks === clicks,
    `${after.clicks} of ${clicks}`,
  )
  await there(OUTCOME)
  check(
    'the reply says the refused edit did not apply',
    /previous version is unchanged/.test(await words(OUTCOME)),
    await words(OUTCOME),
  )
  await shot('patch-check-2-still-running')
}

scenarios.patchInterrupted = async () => {
  const documentId = await written('patch-stopped')
  const { before, clicks } = await patchRun(
    'patch-stopped',
    documentId,
    async (use) => {
      // The last update still says it is streaming: the run's end decides.
      await end('patch-stopped', 'RUN.CANCELLED')
      await until('the stopped notice', async () =>
        /stopped/.test(await words(NOTICE)),
      )
      await use(2)
    },
  )
  const after = (await running()).session
  check(
    'an interrupted patch leaves the same session running and usable',
    after.boot === before.boot &&
      after.version === 'v1' &&
      after.clicks === clicks,
    `${after.clicks} of ${clicks}`,
  )
  await there(OUTCOME)
  check(
    'the reply says the edit stopped and the previous version stands',
    /stopped before it finished.*previous version is unchanged/.test(
      await words(OUTCOME),
    ),
    await words(OUTCOME),
  )
  await shot('patch-stopped-2-still-running')
}

// The next two stay in the reply that wrote the App, so that reply already
// holds an App of the same document when the patch is judged.

scenarios.patchNeverRan = async () => {
  const documentId = await written('patch-never-ran', { ends: false })
  await touch()
  const before = (await running()).session
  // The source arrived whole, and the run stopped before the call was made.
  await emit(
    'patch-never-ran',
    patching(documentId, { step: 2, status: 'complete', streaming: false }),
  )
  await until('the checking notice', async () =>
    /Checking the update/.test(await words(NOTICE)),
  )
  await end('patch-never-ran', 'RUN.CANCELLED')
  await until('the notice of no update', async () =>
    /No update saved/.test(await words(NOTICE)),
  )
  await touch()
  const after = (await running()).session
  check(
    'a patch that never ran leaves the same session running and usable',
    after.boot === before.boot &&
      after.version === 'v1' &&
      after.clicks === before.clicks + 1,
    `${before.clicks} -> ${after.clicks}`,
  )
  await there(OUTCOME)
  check(
    'the reply says no update was saved from it',
    /No update was saved from this draft/.test(await words(OUTCOME)),
    await words(OUTCOME),
  )
  await shot('patch-never-ran')
}

scenarios.patchOneOfTwo = async () => {
  const documentId = await written('patch-one-of-two', {
    handoff: true,
    ends: false,
  })
  await touch()
  const draft = { step: 2, status: 'complete', streaming: false }
  const second = {
    callIndex: 1,
    partId: `patch-${documentId}-2-1`,
    callId: `patch-call-${documentId}-2b`,
  }
  await save(documentId, appHtml('v2', { handoff: true }))
  await emit(
    'patch-one-of-two',
    patching(documentId, draft),
    patching(documentId, { ...draft, ...second }),
    ...acceptedEdit(documentId, 2),
    toolCall(second.callId, 'patch_app'),
    toolError(second.callId, 'patch_app'),
  )
  await usable('v2')
  await end('patch-one-of-two')
  await there(OUTCOME)
  check(
    'of two patches in a step the refused one is still said',
    (await words(OUTCOME)) === 'One update to Dune field was not applied.',
    await words(OUTCOME),
  )
  check(
    'neither the reply nor the notice calls the App unchanged',
    !/previous version/.test(`${await words(OUTCOME)} ${await words(NOTICE)}`),
    await words(NOTICE),
  )
  await touch()
  await shot('patch-one-of-two')
}

// A call already saved is answered again with `saved: true` and no App of its
// own, so nothing may read it as unsaved.
scenarios.patchRepeated = async () => {
  const documentId = await written('patch-repeated', {
    handoff: true,
    ends: false,
  })
  await save(documentId, appHtml('v2', { handoff: true }))
  await emit(
    'patch-repeated',
    patching(documentId, { step: 2, status: 'complete', streaming: false }),
    ...acceptedEdit(documentId, 2),
  )
  await usable('v2')
  await emit(
    'patch-repeated',
    patching(documentId, { step: 3, status: 'complete', streaming: false }),
    toolCall(`patch-call-${documentId}-3`, 'patch_app'),
    toolResult(`patch-call-${documentId}-3`, 'patch_app'),
    text('Nothing else to change.'),
  )
  await hears('Nothing else to change.')
  // Seen while the run is live, so that its going says the run has ended here.
  const stop = page.getByRole('button', {
    name: 'Stop generating',
    includeHidden: true,
  })
  await until('the run to show', async () => (await stop.count()) > 0)
  await end('patch-repeated')
  await until('the run to end here', async () => (await stop.count()) === 0)
  await painted()
  const quiet = async (when) =>
    check(
      `a repeated saved call is not called unsaved ${when}`,
      (await count(NOTICE)) === 0 && (await count(OUTCOME)) === 0,
      `${await words(NOTICE)} ${await words(OUTCOME)}`,
    )
  await quiet('when the run ends')
  await touch()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await composer().waitFor({ timeout: APP_PATIENCE })
  await hears('Nothing else to change.')
  await painted()
  await quiet('after a reload')
  await shot('patch-repeated')
}

/** A write that ends without an app: the draft leaves and the reply says why. */
async function unfinished(threadId, finishRun, says) {
  await openThread(threadId)
  await ask(threadId, 'Make an interactive dune scene')
  await emit(threadId, progress(`doc-${threadId}`))
  await there(DRAFT)
  await finishRun(`doc-${threadId}`)
  await gone(DRAFT)
  await there(OUTCOME)
  check(
    `${threadId}: the draft goes and the reply says so`,
    says.test(await words(OUTCOME)),
    await words(OUTCOME),
  )
  check(`${threadId}: nothing runs`, frames() === 0, `${frames()}`)
  check(`${threadId}: the composer is usable`, await composer().isEditable())
  await shot(`${threadId}`)
}

scenarios.cancel = async () => {
  await unfinished(
    'cancelled',
    async () => {
      await page.getByRole('button', { name: /show conversation/i }).click()
      await page.getByRole('button', { name: 'Stop generating' }).click()
      await until('the server to hear the stop', async () =>
        (await control('state')).cancelled.includes('cancelled'),
      )
    },
    /stopped before it finished/,
  )
}

scenarios.rejected = async () => {
  await unfinished(
    'rejected',
    async (documentId) => {
      await emit(
        'rejected',
        progress(documentId, { status: 'complete', streaming: false }),
        toolCall(`call-${documentId}`, 'write_app'),
        toolError(`call-${documentId}`, 'write_app'),
      )
      await end('rejected')
    },
    /not accepted/,
  )
}

scenarios.unsaved = async () => {
  await unfinished(
    'unsaved',
    async (documentId) => {
      await emit(
        'unsaved',
        progress(documentId, { status: 'complete', streaming: false }),
      )
      await end('unsaved')
    },
    /No app was saved from this draft/,
  )
}

scenarios.interrupted = async () => {
  await unfinished(
    'interrupted',
    async (documentId) => {
      await emit(
        'interrupted',
        progress(documentId, { status: 'incomplete', streaming: false }),
      )
      await end('interrupted', 'RUN.FAILED')
    },
    /stopped before it finished/,
  )
}

scenarios.dismiss = async () => {
  await openThread('dismiss')
  await ask('dismiss', 'Make an interactive dune scene')
  await emit('dismiss', progress('doc-dismiss'))
  await there(DRAFT)
  // Escape is the draft's own only from inside it, never from the composer.
  await page
    .locator(DRAFT)
    .getByRole('button', { name: /show conversation/i })
    .focus()
  await page.keyboard.press('Escape')
  await gone(DRAFT)
  await emit(
    'dismiss',
    progress('doc-dismiss', { bytesStreamed: 9000 }),
    text('Still writing the scene.'),
  )
  await hears('Still writing the scene.')
  await painted()
  check('a dismissed draft stays dismissed', (await count(DRAFT)) === 0)
  check('the chat is back', await composer().isEditable())
  await end('dismiss', 'RUN.FAILED')
}

scenarios.switchAndReload = async () => {
  await openThread('elsewhere')
  await openThread('switching')
  await ask('switching', 'Make an interactive dune scene')
  await emit('switching', progress('doc-switching'))
  await there(DRAFT)
  // In-app navigation, so nothing is rebuilt from a fresh page.
  await page.evaluate(() => {
    history.pushState({}, '', '/c/elsewhere')
    dispatchEvent(new PopStateEvent('popstate'))
  })
  await gone(DRAFT)
  check('switching threads leaves no stage', (await count(DRAFT)) === 0)
  check('the other thread is usable', await composer().isEditable())
  await shot('switched-away')

  // A fresh page while the draft is still being written.
  await openThread('switching')
  await emit(
    'switching',
    progress('doc-switching', { bytesStreamed: 7000 }),
    text('Back after the reload.'),
  )
  await hears('Back after the reload.')
  await painted()
  timings.draftAfterReload = (await count(DRAFT)) > 0
  log(
    'after a reload mid-stream the draft is',
    timings.draftAfterReload ? 'up again' : 'not reopened',
  )
  check('after a reload mid-draft nothing runs', frames() === 0, `${frames()}`)
  check(
    'after a reload mid-draft any draft still says it is one',
    !timings.draftAfterReload ||
      /Nothing here runs yet/.test(await words(DRAFT)),
  )
  await shot('reloaded-mid-stream')

  await end('switching', 'RUN.FAILED')
  await gone(DRAFT)
  check(
    'after the run ends the composer is usable',
    await composer().isEditable(),
  )
  // And again from the saved reply alone.
  await page.reload({ waitUntil: 'domcontentloaded' })
  await composer().waitFor({ timeout: APP_PATIENCE })
  await there(OUTCOME)
  check(
    'the saved reply says the attempt stopped, with no draft left',
    /stopped before it finished/.test(await words(OUTCOME)) &&
      (await count(DRAFT)) === 0,
    await words(OUTCOME),
  )
  await shot('reloaded-ended')
}

/** A server that sends no drafts: the app arrives and is edited as on main. */
scenarios.noProgress = async () => {
  await openThread('none')
  await ask('none', 'Make an interactive dune scene')
  await emit('none', text('Writing the scene.'))
  await save('doc-none', appHtml('v1', { handoff: true }))
  await emit(
    'none',
    toolCall('call-doc-none', 'write_app'),
    artifact('doc-none', 1),
    toolResult('call-doc-none', 'write_app'),
  )
  await end('none')
  await usable('v1')
  await touch()
  const before = (await running()).session
  await ask('none', 'Make the dunes blue')
  // The edit's call is under way, with no progress part to report it.
  await emit(
    'none',
    toolCall('patch-call-doc-none-2', 'patch_app'),
    text('Changing the colour.'),
  )
  await hears('Changing the colour.')
  await touch()
  check(
    'none: no draft, notice or outcome line',
    (await count(DRAFT)) === 0 &&
      (await count(NOTICE)) === 0 &&
      (await count(OUTCOME)) === 0 &&
      (await page.evaluate(() => window.__draftPaintedAt)) === undefined,
  )
  await accept('none', 'doc-none', true, { drafts: false })(
    async () => void (await touch()),
  )
  const after = (await usable('v2')).session
  check('none: the edit swaps in', after.clicks > before.clicks)
}

/** Older servers: size and files only, one partId reused, no status. */
scenarios.oldShape = async () => {
  await openThread('old')
  await ask('old', 'Make an interactive dune scene')
  await emit('old', oldProgress())
  await there(DRAFT)
  const said = await words(DRAFT)
  check(
    'old: the draft shows only what is known',
    /Nothing here runs yet/.test(said) &&
      /main\.tsx/.test(said) &&
      !/ lines/.test(said),
    said,
  )
  await shot('old-1-draft')
  await emit(
    'old',
    oldProgress({
      bytesStreamed: 2400,
      stage: 'source_received',
      streaming: false,
      modules: [{ path: 'main.tsx', bytes: 2400, status: 'ready' }],
    }),
  )
  await save('doc-old', appHtml('v1'))
  await emit(
    'old',
    toolCall('old-1', 'write_app'),
    artifact('doc-old', 1),
    toolResult('old-1', 'write_app'),
  )
  await usable('v1')
  await gone(DRAFT)
  // A second call under the same partId, in the same run.
  await emit(
    'old',
    oldProgress({
      toolName: 'patch_app',
      documentId: 'doc-old',
      bytesStreamed: 300,
    }),
  )
  await there(NOTICE)
  check(
    'old: a reused partId is read as a new update',
    /keep using this/.test(await words(NOTICE)),
    await words(NOTICE),
  )
  await touch()
  await end('old', 'RUN.CANCELLED')
  await until('the old update to stop', async () =>
    /stopped/.test(await words(NOTICE)),
  )
  check('old: the app still takes input', Boolean(await touch()))
}

scenarios.looks = async () => {
  for (const [width, height] of [
    [1280, 800],
    [390, 844],
  ]) {
    for (const scheme of ['light', 'dark']) {
      const name = `look-${width}-${scheme}`
      await page.setViewportSize({ width, height })
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
      await openThread(name)
      await ask(name, 'Make an interactive dune scene')
      await emit(
        name,
        progress(`doc-${name}`, { milestones: ['Scene set up'] }),
      )
      await there(DRAFT)
      await painted()
      const fit = await page.locator(DRAFT).evaluate((node) => {
        const box = node.getBoundingClientRect()
        return {
          inside: box.left >= -1 && box.right <= innerWidth + 1,
          scrolls: document.documentElement.scrollWidth > innerWidth + 1,
          moving: [...node.querySelectorAll('*')].filter(
            (child) => getComputedStyle(child).animationName !== 'none',
          ).length,
        }
      })
      check(
        `${name}: the draft fits with no sideways scroll`,
        fit.inside && !fit.scrolls,
        JSON.stringify(fit),
      )
      check(
        `${name}: nothing animates with reduced motion`,
        fit.moving === 0,
        `${fit.moving}`,
      )
      await shot(`${name}-1-draft`)
      await save(`doc-${name}`, appHtml('v1'))
      await emit(
        name,
        toolCall(`call-doc-${name}`, 'write_app'),
        artifact(`doc-${name}`, 1),
        toolResult(`call-doc-${name}`, 'write_app'),
      )
      await usable('v1')
      await touch()
      await shot(`${name}-2-running`)
      const room = [await appRoom()]
      await emit(name, patching(`doc-${name}`, { step: 2 }))
      await there(NOTICE)
      await touch()
      room.push(await appRoom())
      await shot(`${name}-3-patching`)
      const writing = await covered()
      await end(name, 'RUN.FAILED')
      await until('the stopped notice', async () =>
        /stopped/.test(await words(NOTICE)),
      )
      await painted()
      room.push(await appRoom())
      for (const [when, found] of [
        ['while it is written', writing],
        ['once it stopped', await covered()],
      ])
        check(
          `${name}: the notice ${when} covers no control`,
          found.controls > 1 && found.over.length === 0,
          JSON.stringify(found),
        )
      timings[`${name}AppRoom`] = room
      check(
        `${name}: before, during and after a failed update the app keeps its room`,
        Boolean(room[0]) && new Set(room).size === 1,
        room.join(' | '),
      )
      await shot(`${name}-4-stopped`)
    }
  }
}

function record() {
  writeFileSync(
    join(OUT, 'results.json'),
    JSON.stringify({ ran, timings, problems: [...new Set(problems)] }, null, 2),
  )
}

const ran = []
try {
  // A cold dev server: what the page throws while it is compiled is logged, and
  // the scenarios are judged from here on.
  await openThread('warm-up')
  log('the app is up')
  if (problems.length) log('while warming up:', problems.join(' | '))
  problems.length = 0
  for (const name of only ?? []) {
    if (!Object.hasOwn(scenarios, name))
      check(`${name} is a scenario`, false, 'no such name')
  }
  for (const [name, scenario] of Object.entries(scenarios)) {
    if (only && !only.includes(name)) continue
    if (Date.now() - started > BUDGET_MS) {
      check(`scenario ${name} ran`, false, 'out of time')
      continue
    }
    log('scenario', name)
    const began = Date.now()
    const thrown = problems.length
    try {
      await scenario()
    } catch (error) {
      check(`scenario ${name} finished`, false, String(error).slice(0, 600))
      log('on screen:', (await words('body').catch(() => '')).slice(0, 600))
      await shot(`failed-${name}`).catch(() => {})
    }
    check(
      `${name}: no uncaught page errors`,
      problems.length === thrown,
      problems.slice(thrown, thrown + 4).join(' | '),
    )
    ran.push({ name, ms: Date.now() - began })
    log('scenario', name, 'took', `${Date.now() - began} ms`)
    record()
  }
  check('at least one scenario ran', ran.length > 0, `${ran.length} ran`)
} finally {
  const state = await control('state').catch(() => ({}))
  log('not answered by the stand-in:', JSON.stringify(state.unknown))
  log('timings', JSON.stringify(timings))
  record()
  await vite.close().catch(() => {})
  standin.kill()
}
await finish({ browser: context, problems })
