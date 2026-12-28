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
// scenario names, E2E_SLOW_HOST a number to stretch the time limits by on a
// busy machine. E2E_SHARD (from 0) runs one of the SHARDS below and E2E_SHARDS
// says how many jobs there are, as CI's matrix does. Each scenario has a page
// and a time limit of its own, so a slow one is named and leaves the rest
// theirs. Exits non-zero when a check fails, when the page throws or reloads on
// its own, when a scenario is in no shard or two, or when one given did not run.
import { AsyncLocalStorage } from 'node:async_hooks'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { createLogger, createServer } from 'vite'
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
const SLOW_HOST = Math.max(1, Number(process.env.E2E_SLOW_HOST) || 1)
// Every scenario is in exactly one shard, which the run checks.
const SHARDS = {
  drafts: [
    'write',
    'wholeStage',
    'cancel',
    'rejected',
    'unsaved',
    'interrupted',
    'dismiss',
    'noProgress',
    'oldShape',
    'placeEvents',
    'patchRedraw',
  ],
  recovery: [
    'patchRetry',
    'patchCheckRefused',
    'patchInterrupted',
    'patchNeverRan',
    'patchOneOfTwo',
    'patchRepeated',
    'switchAndReload',
    'patchSaves',
    'patchDebouncedSwap',
  ],
  session: [
    'patchHandoff',
    'patchPlain',
    'patchLate',
    'patchStalled',
    'patchFails',
    'patchUncommitted',
    'looks',
  ],
}
// The most one scenario may take, in seconds: about twice what CI takes.
const LIMIT_SECONDS = 90
const LIMITS = {
  write: 120,
  patchHandoff: 120,
  patchPlain: 120,
  patchLate: 180,
  patchStalled: 120,
  switchAndReload: 120,
  patchSaves: 240,
  patchUncommitted: 240,
  patchDebouncedSwap: 180,
  patchRedraw: 120,
  looks: 240,
}
// A scenario that ran over keeps its promises: they must not drive the next one.
const scope = new AsyncLocalStorage()
function live() {
  if (scope.getStore()?.over) throw new Error('this scenario is over')
}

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
    live()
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

// Warnings and errors, and what the server says about bundling dependencies:
// it reloads the page under a scenario when it does that late.
const logger = createLogger('info')
const { info } = logger
logger.info = (message, options) => {
  if (/optimiz|reloading/.test(message)) info(message, options)
}

const vite = await createServer({
  configFile: 'vite.config.ts',
  plugins: [unbuiltWasm],
  ...(process.env.E2E_VITE_CACHE_DIR && {
    cacheDir: process.env.E2E_VITE_CACHE_DIR,
  }),
  // Closing a scenario's page resets its event stream, which the server reports
  // as an error of its own: it is printed, not laid over the next page.
  server: { port: UI_PORT, strictPort: true, hmr: { overlay: false } },
  customLogger: logger,
})
await vite.listen()
log('dev server on', UI)

// ---------------------------------------------------------------- the app

/**
 * A PlayCanvas scene that holds its own session: what it has been clicked,
 * typed and pointed at, and an id made when it booted. With `handoff` it hands
 * that session to the revision that replaces it.
 */
function appHtml(
  version,
  { handoff = false, aware = false, gated = false } = {},
) {
  // A revision that says it is ready only when the test lets it.
  const gate = gated
    ? 'await new Promise((release) => { (window as any).__release = release })'
    : ''
  // An app that keeps clear of the host's overlays itself asks where they are.
  const asks = aware
    ? 'const forget = (window as any).theorem.presentation.onChange(() => {})'
    : 'const forget = () => {}'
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
  note: '',
  wind: false,
}
Object.assign(window, { __session: session })
const host = (window as any).theorem

function App() {
  const canvas = useRef<HTMLCanvasElement | null>(null)
  const [, redraw] = useState(0)
  const [note, setNote] = useState('')
  const [wind, setWind] = useState(false)
  useEffect(() => {
    const onKey = () => {
      session.keys++
      redraw((n) => n + 1)
    }
    addEventListener('keydown', onKey)
    ${keep}
    ${asks}
    return () => {
      forget()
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
    }).then(async (made) => {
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
      ${gate}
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
        <input id="note" aria-label="Note" value={note}
          onChange={(e) => { session.note = e.target.value; setNote(e.target.value) }} />
        <label><input type="checkbox" name="wind" checked={wind}
          onChange={(e) => { session.wind = e.target.checked; setWind(e.target.checked) }} />Wind</label>
        <input name="twin" aria-label="First twin" />
        <input name="twin" aria-label="Second twin" />
        <input type="password" name="secret" aria-label="Secret" />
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
// When the draft first painted, by this machine's clock.
await context.addInitScript(() => {
  if (window !== window.top) return
  new MutationObserver((_, observer) => {
    if (!document.querySelector('[data-slot="artifact-draft-stage"]')) return
    observer.disconnect()
    requestAnimationFrame(() =>
      requestAnimationFrame(() => (window.__draftPaintedAt = Date.now())),
    )
  }).observe(document, { childList: true, subtree: true })
})

let page
// Documents the page loaded, and those a scenario asked for.
let loads = 0
let asked = 0
/** A page of its own, so nothing one scenario left behind reaches the next. */
async function freshPage() {
  const before = page ? [page] : context.pages()
  page = await context.newPage()
  page.setDefaultTimeout(PATIENCE)
  page.on('pageerror', (error) => problems.push(String(error).slice(0, 300)))
  page.on('load', () => loads++)
  for (const old of before) await old.close().catch(() => {})
  loads = asked = 0
}
await freshPage()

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
    live()
    try {
      asked++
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

async function reload() {
  live()
  asked++
  await page.reload({ waitUntil: 'domcontentloaded' })
}

async function ask(threadId, prompt) {
  live()
  await composer().fill(prompt)
  await composer().press('Enter')
  await until('the run to start', async () =>
    (await control('state')).threads.some(
      (thread) => thread.threadId === threadId && thread.activeRunId,
    ),
  )
}
const emit = async (threadId, ...parts) => {
  live()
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

/**
 * What covers the app's button at its own centre, or null when the button is
 * the topmost thing there: on the page over the app's frame, and in the app.
 */
async function coveredBy() {
  const app = await running()
  if (!app) return 'no app is running'
  const button = app.frame.locator('[data-add]')
  await button.scrollIntoViewIfNeeded()
  const inside = await button.evaluate((node) => {
    const box = node.getBoundingClientRect()
    const hit = document.elementFromPoint(
      box.x + box.width / 2,
      box.y + box.height / 2,
    )
    return node.contains(hit) ? null : `in the app, ${hit?.tagName}`
  })
  if (inside) return inside
  const box = await button.boundingBox()
  return (await app.frame.frameElement()).evaluate(
    (frame, [x, y]) => {
      const hit = document.elementFromPoint(x, y)
      return hit === frame
        ? null
        : `${hit?.tagName} ${hit?.dataset.slot ?? hit?.className} at ${x},${y}`
    },
    [Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2)],
  )
}

/** Fails when a person's pointer could not reach the app's button. */
async function reachable(what = "the app's button is uncovered") {
  let found = 'not measured'
  // The host places a frame on its next painted frame: seconds are plenty.
  await until(
    what,
    async () => (found = await coveredBy()) === null,
    10_000,
  ).catch(() => {
    live()
    throw new Error(`the app's button is covered by ${found}`)
  })
}

// After a move, the page can hit the iframe while the press still goes to
// the iframe element itself. Aim once the frame and button have held their
// screen positions across paints, and verify the App sees the pointer.
async function aimAfterMove() {
  await reachable()
  const { frame } = await running()
  const element = await frame.frameElement()
  const button = frame.locator('[data-add]')
  let previous
  let samples = 0
  const target = await until('the frame and button to settle', async () => {
    await painted()
    const box = await element.boundingBox()
    const point = await button.boundingBox()
    const sample = JSON.stringify([box, point])
    samples = box && point && sample === previous ? samples + 1 : 1
    previous = sample
    return samples >= 3 && point
  }, 10_000)
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2)
  await painted()
  check(
    'the App sees the pointer on its button after moving',
    await button.evaluate((node) => node.matches(':hover')),
  )
}

/** One pointer click on the app's button, and how long the app took to hold it. */
async function touch() {
  live()
  await reachable()
  const before = await running()
  const seen = loads
  const started = Date.now()
  await before.frame.locator('[data-add]').click()
  const landed = await until('the click to land', async () => {
    const after = await running()
    // Only a new revision taking over may start a new session.
    if (after.session.boot !== before.session.boot)
      return { restarted: after.session.version === before.session.version }
    return after.session.clicks > before.session.clicks && { restarted: false }
  })
  if (landed.restarted)
    throw new Error(
      `the running app started again around a click (${loads - seen} page loads)`,
    )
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
/**
 * A plain App with no readiness tag, slow to start as one that fetches first:
 * it registers its handoff half a second after it mounts, and renders its
 * fields after a second and a half.
 */
function lateAppHtml(version, { handoff }) {
  const keep = handoff
    ? `setTimeout(() => {
      host.handoff.registerExporter(() => ({ schema: 'e2e.late/1', payload: { clicks: session.clicks } }))
      host.handoff.registerAdopter((snapshot: any) => {
        session.clicks = snapshot.payload.clicks
        redraw((n) => n + 1)
        return { ok: true }
      })
    }, 500)`
    : ''
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Dune notes</title>
</head>
<body>
<div id="root"></div>
<script type="text/theorem-source" data-path="main.tsx">
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

const session = { boot: Math.random().toString(36).slice(2), version: '${version}', clicks: 0, note: '', pick: 'one', readyAt: 0 }
Object.assign(window, { __session: session })
const host = (window as any).theorem

function App() {
  const [, redraw] = useState(0)
  const [fields, setFields] = useState(false)
  const [note, setNote] = useState('')
  const [pick, setPick] = useState('one')
  useEffect(() => {
    ${keep}
    setTimeout(() => {
      setFields(true)
      session.readyAt = Date.now()
    }, 1500)
  }, [])
  return (
    <div>
      <button data-add onClick={() => { session.clicks++; redraw((n) => n + 1) }}>
        Add dune ({session.clicks})
      </button>
      {fields && (
        <>
          <input id="note" aria-label="Note" value={note}
            onChange={(e) => { session.note = e.target.value; setNote(e.target.value) }} />
          <select id="pick" aria-label="Pick" value={pick}
            onChange={(e) => { session.pick = e.target.value; setPick(e.target.value) }}>
            <option>one</option>
            <option>two</option>
          </select>
        </>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
</script>
</body>
</html>`
}

async function written(
  threadId,
  { handoff = false, aware = false, draft = true, ends = true } = {},
) {
  const documentId = `doc-${threadId}`
  await openThread(threadId)
  await ask(threadId, 'Make an interactive dune scene')
  if (draft) await emit(threadId, progress(documentId))
  await save(documentId, appHtml('v1', { handoff, aware }))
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

/**
 * A lookup box that saves as the person types, and notes which revision made a
 * write. `how` is when its change handler writes: into a collection opened when
 * the App started, opening it in the handler, or a moment after the last key.
 * `broken` is a revision whose change handler throws.
 */
function savingAppHtml(version, how, { broken = false } = {}) {
  const save = `const keep = (c: any) => {
      void c.set('last', next)
      if (!(c.get('writers') ?? []).includes('${version}'))
        void c.set('writers', [...(c.get('writers') ?? []), '${version}'])
    }`
  const write = {
    opened: 'keep(collection.current)',
    inHandler: `void host.state('recent').then(keep)`,
    debounced: `clearTimeout(timer.current)
      timer.current = setTimeout(() => void host.state('recent').then(keep), 600)`,
  }[how]
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Lookup</title></head>
<body><div id="root"></div>
<script type="text/theorem-source" data-path="main.tsx">
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'

const session = { boot: Math.random().toString(36).slice(2), version: '${version}', readyAt: 0, saved: null as unknown }
Object.assign(window, { __session: session })
const host = (window as any).theorem

function App() {
  const [query, setQuery] = useState('')
  const collection = useRef<any>(null)
  const timer = useRef<any>(undefined)
  useEffect(() => {
    // What the page holds as this revision starts, before anything is restored.
    void host.state('recent').then((c: any) => {
      collection.current = c
      session.saved = { last: c.get('last') ?? '', writers: c.get('writers') ?? [] }
      session.readyAt = Date.now()
    })
  }, [])
  return (
    <div>
      <h1>Lookup ${version}</h1>
      <input id="query" aria-label="Query" value={query}
        onChange={(e) => {
          const next = e.target.value
          setQuery(next)
          ${
            broken
              ? "throw new Error('the new search box is broken')"
              : `${save}
          ${write}`
          }
        }} />
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
</script></body></html>`
}

/** An accepted edit of the running App: its new revision, then the reply. */
async function patchTo(threadId, documentId, step, html) {
  await ask(threadId, 'Change the heading')
  await save(documentId, html)
  await emit(
    threadId,
    patching(documentId, { step, status: 'complete', streaming: false }),
    toolCall(`patch-call-${documentId}-${step}`, 'patch_app'),
    artifact(documentId, step),
    toolResult(`patch-call-${documentId}-${step}`, 'patch_app'),
  )
}

const scenarios = {}

// Restoring a field fires the new App's own change handler, which saves. The
// revision it replaces saved that when the person typed it.
scenarios.patchSaves = async () => {
  const askToFix = () => page.getByRole('button', { name: 'Ask to fix' })
  for (const how of ['opened', 'inHandler', 'debounced']) {
    const threadId = `saves-${how}`
    const documentId = `doc-${threadId}`
    await openThread(threadId)
    await ask(threadId, 'Make a lookup box')
    await save(documentId, savingAppHtml('v1', how))
    await emit(
      threadId,
      toolCall(`call-${documentId}`, 'write_app'),
      artifact(documentId, 1),
      toolResult(`call-${documentId}`, 'write_app'),
    )
    await end(threadId)
    const first = await usable('v1')
    await first.frame.locator('#query').pressSequentially('invoice 7')
    // Saved by the revision the person typed into, before any other exists.
    const stored = await until(
      'what was typed to be saved',
      async () => {
        const { saved } = await control('saved', { documentId })
        // `last` and `writers` are two saves.
        return (
          saved.recent?.last === 'invoice 7' && saved.recent.writers && saved
        )
      },
      15_000,
    ).catch(() => null)
    check(
      `${threadId}: the first revision saved what was typed`,
      stored?.recent.writers.join() === 'v1',
      JSON.stringify(stored),
    )
    // The third revision reads what the second one's restore left on the page.
    for (const [step, version] of [
      [2, 'v2'],
      [3, 'v3'],
    ]) {
      await patchTo(threadId, documentId, step, savingAppHtml(version, how))
      const next = await usable(version)
      const filled = await next.frame.locator('#query').inputValue()
      // Past the handler's delay and the time it is taken to be answering.
      await sleep(2500)
      check(
        `${threadId}: ${version} takes over with what was typed`,
        filled === 'invoice 7' &&
          (await running()).session.version === version &&
          (await askToFix().count()) === 0,
        JSON.stringify([filled, await askToFix().count()]),
      )
      check(
        `${threadId}: ${version} finds only what the first revision wrote`,
        next.session.saved.last === 'invoice 7' &&
          next.session.saved.writers.join() === 'v1',
        JSON.stringify(next.session.saved),
      )
      await end(threadId)
    }
    const { saved } = await control('saved', { documentId })
    check(
      `${threadId}: the saved document still holds it, from the first revision`,
      saved.recent.last === 'invoice 7' && saved.recent.writers.join() === 'v1',
      JSON.stringify(saved),
    )
    if (how !== 'opened') continue
    // What the App throws of its own, while restoring, still keeps the old one.
    await patchTo(
      threadId,
      documentId,
      4,
      savingAppHtml('v4', how, { broken: true }),
    )
    await until(
      'the failure to show',
      async () => (await askToFix().count()) > 0,
    )
    await end(threadId)
    const kept = await running()
    check(
      `${threadId}: a revision that throws while restoring is not shown`,
      kept.session.version === 'v3' &&
        (await kept.frame.locator('#query').inputValue()) === 'invoice 7',
      kept.session.version,
    )
    const box = kept.frame.locator('#query')
    await box.click()
    await box.press('End')
    await box.pressSequentially(' x')
    const typed = await box.inputValue()
    check(
      `${threadId}: the kept revision is usable`,
      typed === 'invoice 7 x',
      JSON.stringify(typed),
    )
    // The throw this asked for is not a failure of the page.
    for (let at = problems.length - 1; at >= 0; at--)
      if (problems[at].includes('the new search box is broken'))
        problems.splice(at, 1)
    await shot(`${threadId}-kept`)
  }
}

/**
 * A lookup box that saves only when the person commits the field (`change`),
 * never while they are still typing.
 */
function commitAppHtml(version, { stealFocus = false } = {}) {
  const steal = stealFocus
    ? "input.addEventListener('focus', () => (document.getElementById('other') as HTMLButtonElement | null)?.focus(), { once: true })"
    : ''
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Lookup</title></head>
<body><div id="root"></div>
<script type="text/theorem-source" data-path="main.tsx">
const host = (window as any).theorem
const session = { version: '${version}', readyAt: 0, saved: null as unknown, events: [] as string[] }
Object.assign(window, { __session: session })
document.getElementById('root')!.innerHTML =
  '<h1>Lookup ${version}</h1><input id="query" aria-label="Query"><button id="other" type="button">Other</button><p id="status">Nothing to save</p>'
const input = document.getElementById('query') as HTMLInputElement
const out = document.getElementById('status')!
void host.state('recent').then((c: any) => {
  session.saved = { last: c.get('last') ?? '' }
  input.value = c.get('last') ?? ''
  input.addEventListener('change', () => {
    session.events.push('change:' + input.value)
    void c.set('last', input.value).then(() => { out.textContent = 'Saved ' + input.value })
  })
  ${steal}
  session.readyAt = Date.now()
})
</script></body></html>`
}

/**
 * A lookup box that saves on `input` after a short delay, recording which
 * revisions wrote to shared state.
 */
function debouncedInputAppHtml(version, { gated = false } = {}) {
  const gate = gated
    ? 'await new Promise((release) => { (window as any).__release = release })'
    : ''
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="theorem:readiness" content="explicit"><title>Debounced lookup</title></head>
<body><div id="root"></div>
<script type="text/theorem-source" data-path="main.tsx">
const host = (window as any).theorem
const session = { version: '${version}', readyAt: 0, saved: null as unknown, saves: [] as string[] }
Object.assign(window, { __session: session })
document.getElementById('root')!.innerHTML =
  '<h1>Debounced ${version}</h1><input id="query" aria-label="Query"><p id="status">Idle</p>'
const input = document.getElementById('query') as HTMLInputElement
const out = document.getElementById('status')!
let timer: any
void (async () => {
  const c = await host.state('recent')
  session.saved = { last: c.get('last') ?? '', writers: c.get('writers') ?? [] }
  input.value = c.get('last') ?? ''
  input.addEventListener('input', () => {
    const next = input.value
    clearTimeout(timer)
    timer = setTimeout(() => {
      session.saves.push(next)
      const writers = c.get('writers') ?? []
      void c.set('last', next).then(() => { out.textContent = 'Saved ' + next })
      if (!writers.includes('${version}'))
        void c.set('writers', [...writers, '${version}'])
    }, 800)
  })
  ${gate}
  await host.readyForInteraction({ hydrated: true, subjectRendered: true, interactionReady: true })
  session.readyAt = Date.now()
})()
</script></body></html>`
}

// Text typed into a field that saves on `change` must not be reported as saved
// during a swap, and must save once when the person commits (blur, Enter, type
// more and leave, across two quick swaps, or when focus could not return).
scenarios.patchUncommitted = async () => {
  const stored = async (documentId) =>
    (await control('saved', { documentId })).saved?.recent?.last ?? ''
  const startCommit = async (threadId) => {
    const documentId = `doc-${threadId}`
    await openThread(threadId)
    await ask(threadId, 'Make a lookup box')
    await save(documentId, commitAppHtml('v1'))
    await emit(
      threadId,
      toolCall(`call-${documentId}`, 'write_app'),
      artifact(documentId, 1),
      toolResult(`call-${documentId}`, 'write_app'),
    )
    await end(threadId)
    const first = await usable('v1')
    return { documentId, first }
  }
  const inspect = async (app, documentId) => ({
    value: await app.frame.locator('#query').inputValue(),
    status: await app.frame.locator('#status').textContent(),
    events: (await running()).session.events,
    stored: await stored(documentId),
  })

  for (const mode of [
    'control',
    'blur',
    'enter',
    'typeMore',
    'twoSwaps',
    'unfocused',
    'shiftTab',
  ]) {
    const threadId = `uncommitted-${mode}`
    const { documentId, first } = await startCommit(threadId)
    // Start the edit turn BEFORE typing so asking does not blur #query.
    if (mode !== 'control') await ask(threadId, 'Change the heading')
    await first.frame.locator('#query').click()
    await first.frame.locator('#query').pressSequentially('invoice 7')
    await sleep(300)
    let app = first
    if (mode !== 'control') {
      await save(
        documentId,
        commitAppHtml('v2', {
          stealFocus: mode === 'unfocused' || mode === 'shiftTab',
        }),
      )
      await emit(
        threadId,
        patching(documentId, { step: 2, status: 'complete', streaming: false }),
        toolCall(`patch-call-${documentId}-2`, 'patch_app'),
        artifact(documentId, 2),
        toolResult(`patch-call-${documentId}-2`, 'patch_app'),
      )
      app = await usable('v2')
      if (mode === 'twoSwaps') {
        await save(documentId, commitAppHtml('v3'))
        await emit(
          threadId,
          patching(documentId, {
            step: 3,
            status: 'complete',
            streaming: false,
          }),
          toolCall(`patch-call-${documentId}-3`, 'patch_app'),
          artifact(documentId, 3),
          toolResult(`patch-call-${documentId}-3`, 'patch_app'),
        )
        app = await usable('v3')
      }
      await end(threadId)
      await sleep(1800)
    }
    const beforeCommit = await inspect(app, documentId)
    if (mode === 'unfocused' || mode === 'shiftTab') {
      const active = await app.frame.evaluate(
        () => document.activeElement?.id ?? '',
      )
      check(
        `${threadId}: focus did not stay in #query`,
        active !== 'query',
        `active=${JSON.stringify(active)}`,
      )
    }
    check(
      `${threadId}: shown and not reported as saved before commit`,
      beforeCommit.value === 'invoice 7' &&
        beforeCommit.status === 'Nothing to save' &&
        beforeCommit.events.length === 0 &&
        beforeCommit.stored === '',
      JSON.stringify(beforeCommit),
    )
    if (mode === 'blur') {
      // Untrusted script blur must not prematurely commit.
      await app.frame.evaluate(() => {
        document
          .getElementById('query')
          ?.dispatchEvent(new FocusEvent('blur', { relatedTarget: null }))
      })
      await sleep(300)
      const afterUntrusted = await inspect(app, documentId)
      check(
        `${threadId}: untrusted FocusEvent(blur) does not commit`,
        afterUntrusted.events.length === 0 &&
          afterUntrusted.status === 'Nothing to save' &&
          afterUntrusted.stored === '',
        JSON.stringify(afterUntrusted),
      )
    }
    if (mode === 'shiftTab') {
      // Shift+Tab back into #query must not commit it while navigating back.
      await page.keyboard.press('Shift+Tab')
      await sleep(300)
      const activeAfterTab = await app.frame.evaluate(
        () => document.activeElement?.id ?? '',
      )
      const afterShiftTab = await inspect(app, documentId)
      check(
        `${threadId}: Shift+Tab returns focus to #query without committing`,
        activeAfterTab === 'query' &&
          afterShiftTab.events.length === 0 &&
          afterShiftTab.status === 'Nothing to save' &&
          afterShiftTab.stored === '',
        JSON.stringify({ activeAfterTab, afterShiftTab }),
      )
    }
    const expected = mode === 'typeMore' ? 'invoice 78' : 'invoice 7'
    const settled = async () =>
      (await stored(documentId)) === expected &&
      (await app.frame.locator('#status').textContent()) === `Saved ${expected}`
    if (mode === 'enter') {
      await app.frame.locator('#query').press('Enter')
      await until('Enter save', settled)
      // Leaving after Enter must not save a second time.
      await app.frame.locator('h1').click()
      await sleep(800)
    } else if (mode === 'typeMore') {
      await app.frame.locator('#query').press('End')
      await app.frame.locator('#query').pressSequentially('8')
      await app.frame.locator('h1').click()
      await until('typed-more save', settled)
    } else if (mode === 'unfocused') {
      // Documented limit: when focus could not return to #query, acting elsewhere
      // leaves #query uncommitted until the person touches #query.
      await app.frame.locator('h1').click()
      await sleep(400)
      const stillUncommitted = await inspect(app, documentId)
      check(
        `${threadId}: unfocused uncommitted field stays uncommitted on click elsewhere`,
        stillUncommitted.events.length === 0 &&
          stillUncommitted.status === 'Nothing to save' &&
          stillUncommitted.stored === '',
        JSON.stringify(stillUncommitted),
      )
      await app.frame.locator('#query').click()
      await app.frame.locator('h1').click()
      await until('blur save after touching field', settled)
    } else {
      await app.frame.locator('h1').click()
      await until('blur save', settled)
    }
    const afterCommit = await inspect(app, documentId)
    check(
      `${threadId}: commits and stores exactly once`,
      afterCommit.value === expected &&
        afterCommit.status === `Saved ${expected}` &&
        afterCommit.stored === expected &&
        afterCommit.events.length === 1,
      JSON.stringify(afterCommit),
    )
  }
}

// When a patch lands inside an input's debounce delay, the swap waits 3 s for
// recent editing to settle so the old revision's own timer finishes saving once;
// the replacement takes over showing the text and neither it nor a later
// revision repeats the write.
scenarios.patchDebouncedSwap = async () => {
  const readSaved = async (documentId) =>
    (await control('saved', { documentId })).saved?.recent ?? {}
  const threadId = 'debounced-swap'
  const documentId = `doc-${threadId}`
  await openThread(threadId)
  await ask(threadId, 'Make a debounced lookup box')
  await save(documentId, debouncedInputAppHtml('v1'))
  await emit(
    threadId,
    toolCall(`call-${documentId}`, 'write_app'),
    artifact(documentId, 1),
    toolResult(`call-${documentId}`, 'write_app'),
  )
  await end(threadId)
  const first = await usable('v1')
  await ask(threadId, 'Change the heading')
  await save(documentId, debouncedInputAppHtml('v2', { gated: true }))
  await emit(
    threadId,
    patching(documentId, { step: 2, status: 'complete', streaming: false }),
    ...acceptedEdit(documentId, 2),
  )
  const next = await until('debounced v2 to wait', held, APP_PATIENCE)
  await first.frame.locator('#query').click()
  await first.frame.locator('#query').pressSequentially('invoice 7')
  const beforeSwap = await readSaved(documentId)
  await next.evaluate(() => window.__release())
  const second = await usable('v2')
  await end(threadId)
  await sleep(1000)
  const afterV2 = await readSaved(documentId)
  check(
    `${threadId}: swap waits for v1 debounce timer so v1 saves once and v2 shows the text without writing again`,
    (beforeSwap.last ?? '') === '' &&
      afterV2.last === 'invoice 7' &&
      (afterV2.writers ?? []).join() === 'v1' &&
      (await second.frame.locator('#query').inputValue()) === 'invoice 7',
    JSON.stringify({
      beforeSwap,
      afterV2,
      value: await second.frame.locator('#query').inputValue(),
    }),
  )
  await patchTo(threadId, documentId, 3, debouncedInputAppHtml('v3'))
  await usable('v3')
  await end(threadId)
  await sleep(2500)
  const afterV3 = await readSaved(documentId)
  check(
    `${threadId}: a later swap after the delayed write does not write again`,
    afterV3.last === 'invoice 7' && (afterV3.writers ?? []).join() === 'v1',
    JSON.stringify(afterV3),
  )

  // An ordinary try/catch App on an already-saved field must not report a save
  // error or wipe the field when a new revision swaps in.
  const tryCatchHtml = (version) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>TryCatch</title></head>
<body><div id="root"></div>
<script type="text/theorem-source" data-path="main.tsx">
const host = (window as any).theorem
const session = { version: '${version}', readyAt: 0, errors: [] as string[] }
Object.assign(window, { __session: session })
document.getElementById('root')!.innerHTML =
  '<h1>TryCatch ${version}</h1><input id="query" aria-label="Query"><p id="status">Idle</p>'
const input = document.getElementById('query') as HTMLInputElement
const out = document.getElementById('status')!
void host.state('recent').then((c: any) => {
  let prev = ''
  input.addEventListener('input', async () => {
    const val = input.value
    try {
      await c.set('last', val)
      prev = val
      out.textContent = 'Saved ' + val
    } catch (err: any) {
      session.errors.push(String(err))
      input.value = prev
      out.textContent = 'Could not save'
    }
  })
  session.readyAt = Date.now()
})
</script></body></html>`
  const tcThread = 'debounced-trycatch'
  const tcDoc = `doc-${tcThread}`
  await openThread(tcThread)
  await ask(tcThread, 'Make a try/catch lookup box')
  await save(tcDoc, tryCatchHtml('v1'))
  await emit(
    tcThread,
    toolCall(`call-${tcDoc}`, 'write_app'),
    artifact(tcDoc, 1),
    toolResult(`call-${tcDoc}`, 'write_app'),
  )
  await end(tcThread)
  const tc1 = await usable('v1')
  await tc1.frame.locator('#query').pressSequentially('invoice 7')
  await until(
    'try/catch v1 save',
    async () => (await readSaved(tcDoc)).last === 'invoice 7',
    10_000,
  )
  await patchTo(tcThread, tcDoc, 2, tryCatchHtml('v2'))
  const tc2 = await usable('v2')
  await end(tcThread)
  await sleep(2000)
  const tcState = {
    value: await tc2.frame.locator('#query').inputValue(),
    status: await tc2.frame.locator('#status').textContent(),
    errors: (await running()).session.errors,
    saved: await readSaved(tcDoc),
  }
  check(
    `${tcThread}: try/catch App keeps already-saved text with no save error`,
    tcState.value === 'invoice 7' &&
      tcState.status === 'Saved invoice 7' &&
      tcState.errors.length === 0 &&
      tcState.saved.last === 'invoice 7',
    JSON.stringify(tcState),
  )
}

// An App with no framework that holds its text in variables and redraws with
// innerHTML while standing by and again during the hold keeps carried text,
// focus, selection, and saves both fields once the hold ends.
scenarios.patchRedraw = async () => {
  const readSaved = async (documentId) =>
    (await control('saved', { documentId })).saved?.redraw ?? {}
  const redrawHtml = (version, { gated = false } = {}) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Redraw</title>
${gated ? '<meta name="theorem:readiness" content="explicit">' : ''}</head>
<body><div id="root"></div>
<script type="text/theorem-source" data-path="main.tsx">
const host = (window as any).theorem
const state = { a: '', b: '' }
const session = {
  version: '${version}',
  readyAt: 0,
  draws: 0,
  standbyRedraw: false,
  holdRedraw: false,
  state,
}
Object.assign(window, { __session: session })
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
const draw = (withB = true) => {
  session.draws++
  document.getElementById('root')!.innerHTML =
    '<h1>Redraw ${version}</h1>' +
    '<input id="a" aria-label="First" value="' + esc(state.a) + '">' +
    (withB ? '<input id="b" aria-label="Second" value="' + esc(state.b) + '">' : '')
}
void host.state('redraw').then((c: any) => {
  let timer: ReturnType<typeof setTimeout> | undefined
  document.addEventListener('input', (e) => {
    const t = e.target as HTMLInputElement
    if (t.id !== 'a' && t.id !== 'b') return
    state[t.id] = t.value
    clearTimeout(timer)
    timer = setTimeout(() => {
      void c.set('a', state.a)
      void c.set('b', state.b)
      const writers = Array.isArray(c.get('writers')) ? [...c.get('writers')] : []
      if (!writers.includes('${version}')) writers.push('${version}')
      void c.set('writers', writers)
    }, 500)
  })
  if (${gated}) {
    // Render only #a first so restore() paints #a then waits for #b while standing by;
    // the standby redraw replaces #a with an empty node and adds #b, then a second
    // redraw during the hold replaces both nodes again.
    draw(false)
    let holdScheduled = false
    const watch = setInterval(() => {
      const a = document.getElementById('a') as HTMLInputElement | null
      if (!session.standbyRedraw && a && a.value !== '') {
        session.standbyRedraw = true
        draw(true)
      }
      if (
        session.standbyRedraw &&
        !holdScheduled &&
        document.activeElement?.id === 'a'
      ) {
        holdScheduled = true
        clearInterval(watch)
        setTimeout(() => {
          session.holdRedraw = true
          draw(true)
        }, 200)
      }
    }, 30)
    Object.assign(window, {
      __release: () => {
        session.readyAt = Date.now()
        host.readyForInteraction?.()
      },
    })
  } else {
    draw(true)
    session.readyAt = Date.now()
  }
})
</script></body></html>`

  const threadId = 'patch-redraw'
  const documentId = `doc-${threadId}`
  await openThread(threadId)
  await ask(threadId, 'Make a plain innerHTML form')
  await save(documentId, redrawHtml('v1'))
  await emit(
    threadId,
    toolCall(`call-${documentId}`, 'write_app'),
    artifact(documentId, 1),
    toolResult(`call-${documentId}`, 'write_app'),
  )
  await end(threadId)
  const first = await usable('v1')
  await ask(threadId, 'Update the heading')
  await save(documentId, redrawHtml('v2', { gated: true }))
  await emit(
    threadId,
    patching(documentId, { step: 2, status: 'complete', streaming: false }),
    ...acceptedEdit(documentId, 2),
  )
  const next = await until('redraw v2 to wait', held, APP_PATIENCE)
  await first.frame.locator('#b').click()
  await first.frame.locator('#b').pressSequentially('second')
  await first.frame.locator('#a').click()
  await first.frame.locator('#a').pressSequentially('invoice 7')
  await first.frame
    .locator('#a')
    .evaluate((el) => el.setSelectionRange(2, 7, 'forward'))
  await next.evaluate(() => window.__release())
  const second = await usable('v2')
  await end(threadId)
  await until(
    'redraw v2 to finish hold redraw and save both fields',
    async () => {
      const saved = await readSaved(documentId)
      const sess = (await running())?.session
      return sess?.holdRedraw && saved.a === 'invoice 7' && saved.b === 'second'
    },
    10_000,
  )
  const look = await second.frame.evaluate(() => {
    const a = document.getElementById('a')
    const b = document.getElementById('b')
    return {
      a: a?.value ?? '',
      b: b?.value ?? '',
      session: window.__session,
    }
  })
  const saved = await readSaved(documentId)
  check(
    `${threadId}: innerHTML redraw during standby and hold keeps both fields and v1 saves once`,
    look.session.standbyRedraw === true &&
      look.session.holdRedraw === true &&
      look.session.draws >= 3 &&
      look.a === 'invoice 7' &&
      look.b === 'second' &&
      look.session.state.a === 'invoice 7' &&
      look.session.state.b === 'second' &&
      saved.a === 'invoice 7' &&
      saved.b === 'second' &&
      (saved.writers ?? []).join() === 'v1',
    JSON.stringify({ look, saved }),
  )
}

// sandbox/place.ts in real documents, where `click()` fires trusted events.
scenarios.placeEvents = async () => {
  const url = `${UI}/__e2e_place`
  const others = []
  const open = async (html) => {
    const other = await context.newPage()
    others.push(other)
    await other.route(url, (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }),
    )
    await other.goto(url)
    await other.evaluate(async (body) => {
      const { keepPlace } = await import('/src/lib/blocks/sandbox/place.ts')
      // Before the body, as the bridge listens before the App's scripts run.
      window.__place = keepPlace(document)
      document.body.innerHTML = body
      window.__log = []
      document.body.addEventListener('change', (event) =>
        window.__log.push(`change:${event.target.id}`),
      )
      for (const row of document.querySelectorAll('[data-row]'))
        row.addEventListener('click', () => window.__log.push('row action'))
    }, html)
    return other
  }
  const read = (one) => one.evaluate(() => window.__place.read())
  const restore = (one, place, within) =>
    one.evaluate(
      ([what, ms]) => window.__place.restore(what, undefined, ms),
      [place, within],
    )
  const ticked = (one) =>
    one.$$eval('input:checked', (nodes) => nodes.map((node) => node.id))
  const values = (one) =>
    one.$$eval('input', (nodes) => nodes.map((node) => node.value))
  try {
    for (const kind of ['checkbox', 'radio']) {
      const html = `<input type="${kind}" name="r" id="a" value="a"><input type="${kind}" name="r" id="b" value="b">`
      const old = await open(html)
      const next = await open(html)
      await old.locator('#a').check()
      await restore(next, await read(old))
      const once = await ticked(next)
      if (kind === 'checkbox') await old.locator('#a').uncheck()
      await old.locator('#b').check()
      await restore(next, await read(old))
      check(
        `a ${kind} restored twice ends as the person left it`,
        once.join() === 'a' && (await ticked(next)).join() === 'b',
        JSON.stringify([once, await ticked(next)]),
      )
    }

    const unnamed = (labels) =>
      labels.map((label) => `<div>${label} <input></div>`).join('')
    const sizes = await open(unnamed(['Width', 'Height']))
    await sizes.locator('input').first().fill('640')
    const swapped = await open(unnamed(['Height', 'Width']))
    await restore(swapped, await read(sizes))
    check(
      'an unnamed, unlabelled field is not matched by where it is',
      (await values(swapped)).join('') === '',
      JSON.stringify(await values(swapped)),
    )

    const row = (index, what) =>
      `<li>${what} <input type="checkbox" id="task-${index}"></li>`
    const tasks = await open(
      `<ul>${row(0, 'buy milk')}${row(1, 'pay rent')}</ul>`,
    )
    await tasks.locator('#task-0').check()
    const fewer = await open(`<ul>${row(0, 'pay rent')}</ul>`)
    await restore(fewer, await read(tasks), 200)
    check(
      'a tick does not move to the row that took a removed row’s id',
      (await ticked(fewer)).length === 0,
      JSON.stringify(await ticked(fewer)),
    )

    const invoice =
      '<div data-row><input type="checkbox" id="pick"> invoice 7</div>'
    const chosen = await open(invoice)
    await chosen.locator('#pick').check()
    const redrawn = await open(invoice)
    await restore(redrawn, await read(chosen))
    const heard = await redrawn.evaluate(() => window.__log)
    check(
      'a restored tick is heard as a change and does not set off its row',
      (await ticked(redrawn)).join() === 'pick' &&
        heard.join() === 'change:pick',
      JSON.stringify(heard),
    )

    const late = await open('<input type="checkbox" id="c"><input id="note">')
    await late.locator('#c').check()
    await late.locator('#note').fill('too late')
    const empty = await open('')
    await restore(empty, await read(late), 200)
    const after = await empty.evaluate(async () => {
      document.body.insertAdjacentHTML(
        'beforeend',
        '<input type="checkbox" id="c"><input id="note">',
      )
      await new Promise((resolve) => setTimeout(resolve, 500))
      return [
        document.querySelector('#c').checked,
        document.querySelector('#note').value,
        window.__log.length,
      ]
    })
    check(
      'nothing is set in a field that appears after the time to restore',
      JSON.stringify(after) === '[false,"",0]',
      JSON.stringify(after),
    )
  } finally {
    for (const other of others) await other.close().catch(() => {})
  }
}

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
  check(
    "the app's button is the topmost thing at its own centre",
    (await coveredBy()) === null,
    `${await coveredBy()}`,
  )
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
  // By keyboard alone: Tab reaches the button and Enter presses it.
  const button = (await running()).frame.locator('[data-add]')
  await until('Tab to reach the button', async () => {
    if (await button.evaluate((node) => node === document.activeElement))
      return true
    await page.keyboard.press('Tab')
    return false
  })
  await page.keyboard.press('Enter')
  await until(
    'Enter to press it',
    async () => (await running()).session.clicks === 2,
  )
  check('the keyboard presses the app button', true)
  // Moving between the workspace and the reply moves the frame, not the app.
  await page.getByRole('button', { name: /show conversation/i }).click()
  await gone('[data-slot="artifact-runtime-focused"]')
  await aimAfterMove()
  await touch()
  await page.getByRole('button', { name: 'Expand' }).first().click()
  await there('[data-slot="artifact-runtime-focused"]')
  await aimAfterMove()
  await touch()
  const moved = (await running()).session
  check(
    'the same session is in the reply and back in the workspace',
    moved.boot === held.boot && moved.clicks === 4,
    JSON.stringify(moved),
  )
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

scenarios.wholeStage = async () => {
  await written('aware', { aware: true })
  const stage = page.locator('[data-slot="artifact-runtime-focused"]')
  const widths = async () => {
    const app = await running()
    const frame = await (await app.frame.frameElement()).boundingBox()
    return [
      Math.round(frame.width),
      Math.round((await stage.boundingBox()).width),
    ]
  }
  await until('the app to have the whole stage', async () => {
    const [frame, whole] = await widths()
    return frame === whole
  })
  check(
    'an app that asks where the overlays are keeps the whole stage',
    true,
    (await widths()).join(' of '),
  )
  await shot('whole-stage')
}

/** Ask for an edit, stream it while using the app, and report what happened. */
async function patchRun(threadId, documentId, outcome) {
  const room = [await appRoom()]
  await ask(threadId, 'Make the dunes blue')
  const before = (await running()).session
  const stamps = [(await touch()).at]
  const latencies = []
  const press = async (times) => {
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
    await press(3)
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
  await outcome(press)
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
  async (press) => {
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
          await press(1)
          old++
        }
      },
      APP_PATIENCE,
    )
    await end(threadId)
  }

/** A frame of the new revision, built and waiting to be let say it is ready. */
async function held() {
  for (const frame of page.frames()) {
    if (frame === page.mainFrame() || frame.isDetached()) continue
    const waiting = await frame
      .evaluate(() => Boolean(window.__release))
      .catch(() => false)
    if (waiting) return frame
  }
}

/**
 * A successful edit that arrives while the person is in a field: they go on
 * typing while the new revision is prepared, then it takes over.
 */
const acceptInField = (threadId, documentId, handoff) => async (press) => {
  await press(1)
  const { frame } = await running()
  await frame.locator('[aria-label="First twin"]').fill('which one')
  await frame.locator('[name=secret]').fill('hunter2')
  await frame.locator('[name=wind]').check()
  await frame.locator('#note').click()
  await page.keyboard.type('dunes at dusk')
  await save(documentId, appHtml('v2', { handoff, gated: true }))
  await emit(
    threadId,
    patching(documentId, { step: 2, status: 'complete', streaming: false }),
    ...acceptedEdit(documentId, 2),
  )
  const next = await until(
    'the new revision to be prepared',
    held,
    APP_PATIENCE,
  )
  await page.keyboard.type(' now')
  await frame.locator('#note').evaluate((node) => node.setSelectionRange(2, 7))
  await next.evaluate(() => window.__release())
  await usable('v2')
  await end(threadId)
}

/** What the new revision holds of the person's place, after `acceptInField`. */
async function keptPlace(threadId) {
  const { frame } = await usable('v2')
  const look = () =>
    frame.evaluate(() => {
      const value = (selector) => document.querySelector(selector).value
      const active = document.activeElement
      return {
        focused: active?.id,
        selection: [active?.selectionStart, active?.selectionEnd],
        note: value('#note'),
        wind: document.querySelector('[name=wind]').checked,
        app: [window.__session.note, window.__session.wind],
        twins: [...document.querySelectorAll('[name=twin]')].map(
          (node) => node.value,
        ),
        secret: value('[name=secret]'),
      }
    })
  await until(
    'the keyboard to arrive',
    async () => (await look()).focused === 'note',
    10_000,
  ).catch(() => live())
  const found = await look()
  check(
    `${threadId}: the focused field keeps its text, caret and the keyboard`,
    found.focused === 'note' && found.selection.join() === '2,7',
    `${found.focused} ${found.selection}`,
  )
  check(
    `${threadId}: what was typed while the new revision was prepared is kept`,
    found.note === 'dunes at dusk now' && found.app[0] === found.note,
    JSON.stringify([found.note, found.app[0]]),
  )
  check(
    `${threadId}: a ticked box stays ticked, and the app knows it`,
    found.wind && found.app[1] === true,
  )
  check(
    `${threadId}: a field with a twin takes nothing, nor does a password`,
    found.twins.join('') === '' && found.secret === '',
    JSON.stringify([found.twins, found.secret.length]),
  )
  await page.keyboard.type('X')
  const after = await look()
  check(
    `${threadId}: the next key goes where the caret was`,
    after.note === 'duXt dusk now' && after.app[0] === 'duXt dusk now',
    JSON.stringify([after.note, after.app[0]]),
  )
}

scenarios.patchHandoff = async () => {
  const documentId = await written('patch-kept', { handoff: true })
  await touch()
  const { before } = await patchRun(
    'patch-kept',
    documentId,
    acceptInField('patch-kept', documentId, true),
  )
  const after = (await usable('v2')).session
  await gone(NOTICE)
  check(
    'an app that hands its session over keeps it across a successful patch',
    after.boot !== before.boot && after.clicks >= before.clicks + 10,
    `clicks ${before.clicks} before the edit, ${after.clicks} in the new revision`,
  )
  await keptPlace('patch-kept')
  await touch()
  await shot('patch-kept-2-new-revision')
}

scenarios.patchPlain = async () => {
  const documentId = await written('patch-plain')
  await touch()
  const { before, clicks } = await patchRun(
    'patch-plain',
    documentId,
    acceptInField('patch-plain', documentId, false),
  )
  const after = (await usable('v2')).session
  // One click may land on the new revision as it takes over; none carries over.
  check(
    'an app with no handoff restarts from its new source (as main does)',
    after.boot !== before.boot && after.clicks <= 1 && after.keys === 0,
    `${clicks} clicks before, ${after.clicks} after`,
  )
  await keptPlace('patch-plain')
  await shot('patch-plain-2-new-revision')
}

// A revision that is slow to start: its handoff and its fields arrive after it
// has first laid out.
scenarios.patchLate = async () => {
  for (const handoff of [true, false]) {
    const threadId = handoff ? 'late-kept' : 'late-plain'
    const documentId = `doc-${threadId}`
    await openThread(threadId)
    await ask(threadId, 'Make an interactive dune scene')
    await save(documentId, lateAppHtml('v1', { handoff }))
    await emit(
      threadId,
      toolCall(`call-${documentId}`, 'write_app'),
      artifact(documentId, 1),
      toolResult(`call-${documentId}`, 'write_app'),
    )
    await end(threadId)
    const { frame } = await usable('v1')
    await frame.locator('[data-add]').click()
    await frame.locator('[data-add]').click()
    await frame.locator('#note').fill('dunes at dawn')
    // By key, as a person would: a script's choice is not the person's.
    await frame.locator('#pick').press('ArrowDown')
    check(
      `${threadId}: the App holds the choice before the edit`,
      (await frame.evaluate(() => window.__session.pick)) === 'two',
    )
    await ask(threadId, 'Make the dunes blue')
    await save(documentId, lateAppHtml('v2', { handoff }))
    const began = Date.now()
    await emit(
      threadId,
      patching(documentId, {
        step: 2,
        status: 'complete',
        streaming: false,
      }),
      ...acceptedEdit(documentId, 2),
    )
    const next = await usable('v2')
    timings[`${threadId}SwapMs`] = Date.now() - began
    const look = () =>
      next.frame.evaluate(() => ({
        note: document.querySelector('#note').value,
        pick: document.querySelector('#pick').value,
        app: [window.__session.note, window.__session.pick],
        clicks: window.__session.clicks,
      }))
    await until(
      'the late fields to be filled',
      async () => (await look()).note !== '',
      10_000,
    ).catch(() => live())
    // Another render: React must hold what was put in, or it is undone here.
    await next.frame.locator('[data-add]').click()
    const found = await look()
    check(
      `${threadId}: fields rendered late get what the person typed and chose`,
      found.note === 'dunes at dawn' &&
        found.pick === 'two' &&
        found.app.join() === 'dunes at dawn,two',
      JSON.stringify(found),
    )
    check(
      handoff
        ? `${threadId}: a handoff registered late still gets the state`
        : `${threadId}: with no handoff the new revision starts over`,
      found.clicks === (handoff ? 3 : 1),
      `${found.clicks} clicks`,
    )
    await end(threadId)
  }
}

// A revision that never reports ready. Nothing swaps it in by itself: the person
// is told, goes on with the one running, and opens the new one if they choose.
scenarios.patchStalled = async () => {
  const threadId = 'patch-stalled'
  const documentId = await written(threadId, { handoff: true })
  await touch()
  const first = await running()
  await first.frame.locator('#note').fill('dunes at dawn')
  await ask(threadId, 'Make the dunes blue')
  // Gated: it says it is ready only when the test lets it, and it never does.
  await save(documentId, appHtml('v2', { handoff: true, gated: true }))
  await emit(
    threadId,
    patching(documentId, { step: 2, status: 'complete', streaming: false }),
    ...acceptedEdit(documentId, 2),
  )
  await end(threadId)
  const NOT_READY = '[data-slot="revision-not-ready"]'
  await there(NOT_READY, APP_PATIENCE)
  check(
    `${threadId}: the person is told the new version is not ready`,
    /isn’t ready yet\. The current one is still running\..*may lose your progress/.test(
      await words(NOT_READY),
    ),
    await words(NOT_READY),
  )
  await touch()
  await sleep(3000)
  const before = (await running()).session
  check(
    `${threadId}: the running version stays, and takes input`,
    before.version === 'v1' && before.clicks === 2,
    `${before.version}, ${before.clicks} clicks`,
  )
  await shot(`${threadId}-1-not-ready`)
  await page
    .getByRole('button', { name: 'Open the new version anyway' })
    .click()
  await until(
    'the new version to open',
    async () => (await running())?.session.version === 'v2',
    APP_PATIENCE,
  )
  await gone(NOT_READY)
  const { frame } = await running()
  await until(
    'the note to arrive',
    async () => (await frame.locator('#note').inputValue()) !== '',
    10_000,
  ).catch(() => live())
  const after = (await running()).session
  const note = await frame.locator('#note').inputValue()
  check(
    `${threadId}: opened anyway, it still gets what can be carried`,
    after.clicks === 2 && note === 'dunes at dawn',
    `${after.clicks} clicks, note ${JSON.stringify(note)}`,
  )
  await shot(`${threadId}-2-opened`)
}

scenarios.patchFails = async () => {
  const documentId = await written('patch-fails')
  const { before, clicks } = await patchRun(
    'patch-fails',
    documentId,
    async (press) => {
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
      await press(2)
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
  await patchRun('patch-retried', documentId, async (press) => {
    await emit(
      'patch-retried',
      patching(documentId, { step: 2, status: 'complete', streaming: false }),
      toolCall(`patch-call-${documentId}-2`, 'patch_app'),
      toolError(`patch-call-${documentId}-2`, 'patch_app'),
    )
    await until('the failure notice', async () =>
      /not applied/.test(await words(NOTICE)),
    )
    await press(1)
    await save(documentId, appHtml('v2', { handoff: true }))
    // The person has gone to the composer before the edit lands.
    await composer().click()
    await page.keyboard.type('and then')
    await emit(
      'patch-retried',
      patching(documentId, { step: 3, status: 'complete', streaming: false }),
      ...acceptedEdit(documentId, 3),
      text('The dunes are blue now.'),
    )
    await usable('v2')
    await page.keyboard.type(' dusk')
    check(
      'a swap never takes the keyboard from the composer',
      await composer().evaluate(
        (node) =>
          node === document.activeElement &&
          /and then dusk/.test(node.value ?? node.textContent),
      ),
    )
    await composer().fill('')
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
    async (press) => {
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
      await press(2)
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
    async (press) => {
      // The last update still says it is streaming: the run's end decides.
      await end('patch-stopped', 'RUN.CANCELLED')
      await until('the stopped notice', async () =>
        /stopped/.test(await words(NOTICE)),
      )
      await press(2)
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
  await reload()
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
  await reload()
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
      await reachable(`${name}: the app's button to be uncovered`)
      check(
        `${name}: the app's button is the topmost thing at its centre`,
        true,
      )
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

/**
 * The first app run finds libraries the dev server has not bundled yet, and it
 * reloads the page when it has. Run one whole app, then wait until nothing is
 * left to bundle and the page stays put, so no scenario is judged across such a
 * reload.
 */
async function warmUp() {
  await openThread('warm-up')
  log('the app is up')
  await written('warm-app', { handoff: true }).catch((error) =>
    log('warming up:', String(error).slice(0, 200)),
  )
  const bundling = () =>
    Object.keys(
      vite.environments.client.depsOptimizer?.metadata.discovered ?? {},
    ).length
  let seen = loads
  let since = Date.now()
  await until(
    'the page to stay put',
    async () => {
      if (loads !== seen || bundling()) [seen, since] = [loads, Date.now()]
      return Date.now() - since > 8_000
    },
    90_000,
  ).catch((error) => log('warming up:', String(error).slice(0, 200)))
}

const ran = []
try {
  // What the page throws while it is compiled is logged, and the scenarios are
  // judged from here on.
  await warmUp()
  if (problems.length) log('while warming up:', problems.join(' | '))
  problems.length = 0
  for (const name of only ?? []) {
    if (!Object.hasOwn(scenarios, name))
      check(`${name} is a scenario`, false, 'no such name')
  }
  const shards = Object.values(SHARDS)
  const assigned = shards.flat()
  const misplaced = [
    ...Object.keys(scenarios).filter((name) => !assigned.includes(name)),
    ...assigned.filter((name) => !Object.hasOwn(scenarios, name)),
    ...assigned.filter((name, at) => assigned.indexOf(name) !== at),
  ]
  check(
    'every scenario is in exactly one shard',
    misplaced.length === 0,
    misplaced.join(', '),
  )
  const { E2E_SHARD: shard, E2E_SHARDS: jobs } = process.env
  if (jobs !== undefined)
    check(
      'there is a job for every shard',
      Number(jobs) === shards.length,
      `${jobs} jobs for ${shards.length} shards`,
    )
  if (shard !== undefined)
    check(`shard ${shard} exists`, shards[Number(shard)] !== undefined)
  const given =
    only ??
    (shard === undefined
      ? Object.keys(scenarios)
      : (shards[Number(shard)] ?? []))
  const chosen = Object.entries(scenarios).filter(([name]) =>
    given.includes(name),
  )
  for (const [name, scenario] of chosen) {
    const allowed = SLOW_HOST * (LIMITS[name] ?? LIMIT_SECONDS) * 1000
    log('scenario', name)
    const began = Date.now()
    const thrown = problems.length
    const state = { over: false }
    let timer
    try {
      await freshPage()
      const run = scope.run(state, scenario)
      run.catch(() => {})
      await Promise.race([
        run,
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`over its ${Math.round(allowed / 1000)} s`)),
            allowed,
          )
        }),
      ])
    } catch (error) {
      state.over = true
      check(`scenario ${name} finished`, false, String(error).slice(0, 600))
      // The words shown, and each app frame's holder: its state and size.
      const screen = await page
        .evaluate(() => ({
          text: document.body.innerText.slice(0, 400),
          frames: [...document.querySelectorAll('[data-slot-state]')].map(
            (holder) => {
              const { width, height } = holder.getBoundingClientRect()
              return `${holder.dataset.slotState} ${Math.round(width)}x${Math.round(height)} ${holder.querySelector('iframe') ? 'frame' : 'empty'}`
            },
          ),
        }))
        .catch(() => undefined)
      log('on screen:', JSON.stringify(screen))
      await shot(`failed-${name}`).catch(() => {})
    } finally {
      state.over = true
      clearTimeout(timer)
    }
    await page.waitForLoadState('load').catch(() => {})
    check(
      `${name}: the page never reloaded on its own`,
      loads <= asked,
      `${loads} loads, ${asked} asked for`,
    )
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
  check(
    'every scenario given to this run ran',
    ran.length === given.length,
    `${ran.length} of ${given.length}`,
  )
} finally {
  const state = await control('state').catch(() => ({}))
  log('not answered by the stand-in:', JSON.stringify(state.unknown))
  log('timings', JSON.stringify(timings))
  record()
  await vite.close().catch(() => {})
  standin.kill()
}
await finish({ browser: context, problems })
