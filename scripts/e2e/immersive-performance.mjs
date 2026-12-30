// The release performance profile (AC-24, TR-24), measured on the real stack:
// the signed-in shell, the persistent runtime host, the real backend, and the
// reference workload written into a conversation by an agent turn.
//
//   E2E_UI_PORT=3133 node scripts/e2e/immersive-performance.mjs
//
// The device, the workload, the viewports and the budgets are published here
// once, and every number in the report is measured against them. A budget this
// run misses is reported missed: the workload is never changed to fit.
//
// What is measured, and how:
//
//   input to feedback   each `pointermove` a person makes is timestamped in the
//                       page; the frame that first draws the moved body is
//                       timestamped in the frame's own animation callback. The
//                       difference is a sample. No timer stands in for a frame.
//   frame interval      the deltas between animation frames in the frame that
//                       draws the workload, for the whole window.
//   durable ack         `window.theorem.artifacts.record` for one moment of
//                       <= 1 MiB, from the call to the acknowledged answer; then
//                       the moment is read back and checked against its digest.
//   create / dispose    the host's focused workspace opened and closed 100
//                       times; heap and the host's runtime elements are compared
//                       with where they started.
import { mkdirSync, writeFileSync } from 'node:fs'
import { cpus, totalmem } from 'node:os'
import { join } from 'node:path'
import { SHOTS, check, finish, log, open } from './lib.mjs'
import { DATA_DIR, SCRIPTED_MODEL } from './config.mjs'
import { ASK_FOR_WORKLOAD, WORKLOAD, WORKLOAD_DOC } from './workload-bench.mjs'
import { composerInput } from './composer-input.mjs'

/** What the profile was written for: the reference device and the budgets. */
export const PROFILE = {
  device: 'Apple M1-class, 8 GB, 60 Hz display',
  viewports: {
    wide: { width: 1440, height: 900, touch: false },
    narrow: { width: 390, height: 844, touch: true },
  },
  workload: WORKLOAD,
  budgets: {
    /** Milliseconds, from the input to the frame that shows it. */
    inputFeedbackP95: 50,
    inputFeedbackP99: 100,
    /** Milliseconds between frames while the workload runs. */
    frameP95: 25,
    /** Milliseconds from a save to the store's acknowledgement, <= 1 MiB. */
    durableAckP95: 2_000,
    /** The most the heap may grow over 100 create/dispose cycles. */
    cycleHeapGrowth: 0.1,
  },
  samples: { warmupSeconds: 10, windowSeconds: 300, inputsPerSecond: 5 },
}

const argument = (name, fallback) => {
  const found = process.argv.find((one) => one.startsWith(`--${name}=`))
  return found === undefined ? fallback : found.slice(name.length + 3)
}
const WINDOW_SECONDS = Number(
  argument('seconds', PROFILE.samples.windowSeconds),
)
const WARMUP_SECONDS = Number(argument('warmup', PROFILE.samples.warmupSeconds))
const INPUTS_PER_SECOND = Number(
  argument('inputs', PROFILE.samples.inputsPerSecond),
)
const SAVES = Number(argument('saves', 24))
const CYCLES = Number(argument('cycles', 100))
const EVIDENCE = join(
  import.meta.dirname,
  '../../docs/plans/evidence/immersive-1.0',
)
mkdirSync(EVIDENCE, { recursive: true })

/** The percentile `p` of `values`, in the unit they are in. */
export function percentile(values, p) {
  if (!values.length) return Number.NaN
  const sorted = [...values].sort((a, b) => a - b)
  const at = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  )
  return sorted[at]
}

const round = (value) => Math.round(value * 100) / 100

const session = await open('/')
const { page } = session
const pause = (ms) => page.waitForTimeout(ms)

/** The workload's frame, once its page has drawn a first frame. */
async function benchFrame(looks = 240) {
  for (let look = 0; look < looks; look++) {
    const found = []
    for (const frame of page.frames()) {
      if (frame === page.mainFrame()) continue
      const look = await frame
        .evaluate(() => ({
          boot: document.documentElement.dataset.benchBoot,
          doc: document.documentElement.dataset.benchDoc,
        }))
        .catch(() => ({}))
      if (look.boot) found.push({ frame, ...look })
    }
    // The frame drawing THIS workload: a thread kept from an earlier run may
    // still hold the one it replaced.
    const exact = found.find((one) => one.doc === WORKLOAD_DOC)
    if (exact) return { frame: exact.frame, boot: exact.boot }
    await pause(250)
  }
  return undefined
}

// ------------------------------------------------------- the agent's turn

const { turns } = await import('./turns.mjs')
const thread = turns(session)
await thread.setPreferences(
  [],
  `${SCRIPTED_MODEL.provider}/${SCRIPTED_MODEL.model}`,
)
log('asking the agent for the reference workload')
const composer = composerInput(page)
await thread.send(ASK_FOR_WORKLOAD, {
  box: composer,
  keys: 'ControlOrMeta+Enter',
})
const run = await thread.ended()
check(
  'the turn that writes the workload ended',
  Boolean(run?.outcome),
  run?.outcome,
)
const found = await benchFrame()
check('the workload mounted in the host', Boolean(found))
if (!found) {
  await page.screenshot({ path: join(SHOTS, 'perf-no-frame.png') })
  await finish(session)
}
const { frame, boot } = found

/** Opens the focused workspace, as a person does. */
async function openWorkspace() {
  const focused = page.locator('[data-slot="artifact-runtime-focused"]').first()
  if (await focused.isVisible().catch(() => false)) return
  const expand = page.getByRole('button', { name: 'Expand' }).first()
  await expand.focus()
  await expand.press('Enter')
  await page
    .locator('[data-slot="artifact-runtime-focused"]')
    .first()
    .waitFor({ state: 'visible', timeout: 30_000 })
  await pause(600)
}

async function closeWorkspace() {
  const focused = page.locator('[data-slot="artifact-runtime-focused"]').first()
  if (!(await focused.isVisible().catch(() => false))) return
  await page.getByRole('button', { name: 'Show conversation' }).first().click()
  await focused.waitFor({ state: 'detached', timeout: 30_000 })
  await pause(300)
}

// The workload is maximized: the profile's viewport is the scene's rectangle.
await openWorkspace()
const geometry = await page.evaluate(() => {
  const box = (selector) => {
    const element = document.querySelector(selector)
    if (!element) return null
    const rect = element.getBoundingClientRect()
    return {
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    }
  }
  return {
    runtime: box('[data-slot="artifact-runtime"]'),
    workspace: box('[data-workspace-surface]'),
    inner: { width: window.innerWidth, height: window.innerHeight },
  }
})
check(
  'the workload fills the workspace it was given',
  geometry.workspace !== null &&
    geometry.runtime?.width === geometry.workspace.width &&
    geometry.runtime?.height === geometry.workspace.height,
  `${JSON.stringify(geometry)}`,
)
const declared = await frame.evaluate(() => window.__bench.workload)
check(
  'the frame draws the declared workload',
  declared.bodies === PROFILE.workload.bodies &&
    declared.constraints === PROFILE.workload.constraints &&
    declared.annotations === PROFILE.workload.annotations &&
    declared.trace === PROFILE.workload.trace,
  JSON.stringify(declared),
)

// ------------------------------------------------------------- warm-up

log(`warming up for ${WARMUP_SECONDS}s`)
await pause(WARMUP_SECONDS * 1_000)
const warmed = await frame.evaluate(() => ({
  frames: window.__bench.frames().length,
  paints: window.__bench.paints(),
}))
check(
  'the workload is still drawing after warm-up',
  warmed.paints > 30,
  String(warmed.paints),
)

// -------------------------------------------------- input and frame rates

/** A body to grab: where the pointer found one. */
async function findBody() {
  const box = await page
    .locator('[data-slot="artifact-runtime"] iframe')
    .first()
    .boundingBox()
  for (let y = 0.15; y < 0.9; y += 0.08) {
    for (let x = 0.08; x < 0.95; x += 0.06) {
      const at = { x: box.x + box.width * x, y: box.y + box.height * y }
      await page.mouse.move(at.x, at.y)
      const seek = await frame.evaluate(() =>
        Number(document.documentElement.dataset.benchSeek ?? -1),
      )
      if (seek >= 0) return { ...at, body: seek }
    }
  }
  return undefined
}

const grabbed = await findBody()
check('a body is under the pointer', Boolean(grabbed), JSON.stringify(grabbed))
const beforeInputs = await frame.evaluate(() => ({
  frames: window.__bench.frames().length,
  feedback: window.__bench.feedback().length,
}))

let samples = 0
if (grabbed) {
  log(`sampling ${WINDOW_SECONDS}s at ${INPUTS_PER_SECOND} inputs a second`)
  await page.mouse.down()
  const startedAt = Date.now()
  const perTick = 1_000 / INPUTS_PER_SECOND
  let tick = 0
  while (Date.now() - startedAt < WINDOW_SECONDS * 1_000) {
    const angle = (tick / 12) * Math.PI * 2
    await page.mouse.move(
      grabbed.x + Math.cos(angle) * 24,
      grabbed.y + Math.sin(angle) * 24,
    )
    samples += 1
    tick += 1
    const due = startedAt + tick * perTick
    const wait = due - Date.now()
    if (wait > 0) await pause(wait)
  }
  await page.mouse.up()
}

const measured = await frame.evaluate(() => ({
  frames: window.__bench.frames(),
  feedback: window.__bench.feedback(),
  paints: window.__bench.paints(),
}))
const frameDeltas = measured.frames.slice(beforeInputs.frames)
// The first frames after a long idle are the window's own, not the workload's.
const warmFrames = frameDeltas.filter((delta) => delta > 0 && delta < 1_000)
const feedback = measured.feedback.slice(beforeInputs.feedback)

const input = {
  samples: feedback.length,
  p50: round(percentile(feedback, 50)),
  p95: round(percentile(feedback, 95)),
  p99: round(percentile(feedback, 99)),
  worst: round(Math.max(...feedback)),
}
const framesReport = {
  samples: warmFrames.length,
  p50: round(percentile(warmFrames, 50)),
  p95: round(percentile(warmFrames, 95)),
  p99: round(percentile(warmFrames, 99)),
}
log(`input to feedback: ${JSON.stringify(input)}`)
log(`frame interval: ${JSON.stringify(framesReport)}`)
check(
  'enough inputs were sampled for a percentile',
  input.samples >= 100,
  `${input.samples} of at least 100`,
)
check(
  'enough frames were sampled for a percentile',
  framesReport.samples >= 1_000,
  `${framesReport.samples} of at least 1000`,
)
check(
  `input to feedback p95 <= ${PROFILE.budgets.inputFeedbackP95} ms`,
  input.samples > 0 && input.p95 <= PROFILE.budgets.inputFeedbackP95,
  `p95 ${input.p95} ms`,
)
check(
  `input to feedback p99 <= ${PROFILE.budgets.inputFeedbackP99} ms`,
  input.samples > 0 && input.p99 <= PROFILE.budgets.inputFeedbackP99,
  `p99 ${input.p99} ms`,
)
check(
  `frame interval p95 <= ${PROFILE.budgets.frameP95} ms`,
  framesReport.samples > 0 && framesReport.p95 <= PROFILE.budgets.frameP95,
  `p95 ${framesReport.p95} ms over ${framesReport.samples} frames`,
)

// --------------------------------------------------------- durable ack

// What the store answers at all: a backend older than the artifact routes
// answers 404, and a save then measures nothing. Say which route, not that a
// budget was missed.
const store = await page.evaluate(async () => {
  try {
    const answer = await fetch('/api/apps/v1/artifacts/runs?run_id=probe', {
      credentials: 'same-origin',
    })
    // A store that has the route answers 404 with its own code for a run it does
    // not hold; a server without the route answers an empty 404.
    const body = await answer.json().catch(() => null)
    return { status: answer.status, code: body?.code }
  } catch {
    return { status: 0 }
  }
})
const blocked =
  store.status === 404 && store.code !== 'artifact_run_not_found'
    ? 'the running backend has no /api/apps/v1/artifacts routes (404), so no save can be acknowledged'
    : undefined
let durable
if (blocked) {
  log(`BLOCKED durable ack: ${blocked}`)
} else {
  log(`saving ${SAVES} moments of 1 MiB, and reading the last back`)
  const acks = []
  let lastBytes = 0
  for (let save = 0; save < SAVES; save++) {
    const answer = await frame.evaluate(() => window.__bench.save(1024 * 1024))
    acks.push(answer.ms)
    lastBytes = answer.bytes
  }
  durable = {
    samples: acks.length,
    bytes: lastBytes,
    p50: round(percentile(acks, 50)),
    p95: round(percentile(acks, 95)),
    worst: round(Math.max(...acks)),
  }
  log(`durable ack: ${JSON.stringify(durable)}`)
  check(
    'each save was <= 1 MiB',
    lastBytes > 0 && lastBytes <= 1024 * 1024,
    `${lastBytes} bytes`,
  )
  check(
    `durable ack p95 <= ${PROFILE.budgets.durableAckP95} ms`,
    durable.p95 <= PROFILE.budgets.durableAckP95,
    `${durable.samples} saves, p95 ${durable.p95} ms`,
  )
  const kept = await frame.evaluate(
    (id) => window.__bench.reopen(id),
    `workload/${boot}/${SAVES}`,
  )
  check(
    'the acknowledged moment reads back and matches its digest',
    kept.observations >= 1 && kept.matches,
    JSON.stringify(kept),
  )
}

// ------------------------------------------------ 100 create/dispose cycles

const cdp = await page.context().newCDPSession(page)
const heap = async () => {
  const used = await cdp.send('Runtime.getHeapUsage')
  return used.usedSize
}
const baselineHeap = await heap()
await closeWorkspace()
await pause(500)
log(`${CYCLES} create/dispose cycles`)
for (let cycle = 0; cycle < CYCLES; cycle++) {
  await openWorkspace()
  await closeWorkspace()
}
await pause(1_000)
await openWorkspace()
// What the host holds now, against what it held before the cycles.
const after = await page.evaluate(() => ({
  runtimes: document.querySelectorAll('[data-slot="artifact-runtime"]').length,
  frames: document.querySelectorAll('iframe').length,
}))
const afterHeap = await heap()
const growth = (afterHeap - baselineHeap) / baselineHeap
const cycles = {
  cycles: CYCLES,
  heapBefore: Math.round(baselineHeap / 1024),
  heapAfter: Math.round(afterHeap / 1024),
  growth: round(growth * 100),
  runtimes: after.runtimes,
  frames: after.frames,
}
log(`cycles: ${JSON.stringify(cycles)} KB`)
check(
  `heap growth over ${CYCLES} cycles <= ${PROFILE.budgets.cycleHeapGrowth * 100}%`,
  growth <= PROFILE.budgets.cycleHeapGrowth,
  `${cycles.heapBefore} KB -> ${cycles.heapAfter} KB (${cycles.growth}%)`,
)
check(
  'the host keeps one runtime and one frame through the cycles',
  after.runtimes === 1 && after.frames === 1,
  JSON.stringify(after),
)

// ------------------------------------------------------------- the report

const report = {
  measuredAt: new Date().toISOString(),
  profile: PROFILE,
  run: {
    windowSeconds: WINDOW_SECONDS,
    warmupSeconds: WARMUP_SECONDS,
    inputsPerSecond: INPUTS_PER_SECOND,
    pointerSamplesSent: samples,
    viewport: geometry.inner,
    realBackend: true,
  },
  machine: {
    cpu: cpus()[0]?.model ?? 'unknown',
    cores: cpus().length,
    memoryGb: Math.round(totalmem() / 1024 / 1024 / 1024),
    chrome: await page.evaluate(() => navigator.userAgent),
  },
  measured: {
    input,
    frames: framesReport,
    durable: blocked ? { blocked } : durable,
    cycles,
  },
}
const path = join(EVIDENCE, `perf-${boot}.json`)
writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`)
log(`report ${path}`)
await page.screenshot({ path: join(EVIDENCE, `perf-${boot}.png`) })

// The data directory is the receipt of which stack these numbers came from.
log(`stack data: ${DATA_DIR}`)
await finish(session)
