// SOURCING: none: the App document the release profile is measured on, held as
// the source the agent writes with `write_app`. It is the reference WORKLOAD of
// the performance profile (PLAN-IMMERSIVE-ARTIFACT-FRAMEWORK-1.0.md, AC-24):
// 100 bodies, 100 constraints between them, 10 annotations anchored to bodies
// and one trace of 1024 samples, every one of them live, drawn each frame. The
// page measures what a person feels (input to the frame that shows it, and the
// interval between frames) and what a save promises (the acknowledged write),
// and publishes the numbers at `window.__bench`; nothing it reports is
// synthesized from a timer.
//
// It imports nothing: the workload is the scene's own arithmetic and the
// browser's canvas, so a measurement is not a measurement of a library.

/** How many of each thing the reference workload is declared to have. */
export const WORKLOAD = {
  bodies: 100,
  constraints: 100,
  annotations: 10,
  trace: 1024,
}

/** What a person says to get it: the scripted model recognises this line. */
export const ASK_FOR_WORKLOAD = 'Run the reference workload bench.'

/**
 * The document's own name, written on its root: a scenario that keeps a thread
 * from an earlier run finds the frame drawing THIS workload, not that one.
 */
export const WORKLOAD_DOC = 'workload/2'

export const WORKLOAD_TITLE = 'Reference workload: 100 bodies, 100 constraints'

const MAIN = `// The workload's page: bodies moved by their constraints, ten notes following
// the bodies they are about, one trace, and the two measurements the release
// profile names. Every number published here was measured.
const BODIES = ${WORKLOAD.bodies}
const CONSTRAINTS = ${WORKLOAD.constraints}
const ANNOTATIONS = ${WORKLOAD.annotations}
const TRACE = ${WORKLOAD.trace}

interface Body {
  x: number
  y: number
  px: number
  py: number
  r: number
}

interface Pixel {
  width: number
  height: number
  dpr: number
}

const root = document.getElementById('root') as HTMLDivElement
root.style.cssText =
  'position:fixed;inset:0;overflow:hidden;background:#14120f;color:#e8e2d6'
const canvas = document.createElement('canvas')
canvas.setAttribute('role', 'img')
canvas.setAttribute('aria-label', 'A field of 100 bodies joined by 100 constraints')
canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%'
root.append(canvas)

/** The ten notes: one per body, each a live label over what it describes. */
const notes = Array.from({ length: ANNOTATIONS }, (_, index) => {
  const note = document.createElement('div')
  note.setAttribute('data-note', String(index))
  note.style.cssText =
    'position:absolute;translate:-50% -50%;padding:2px 6px;border-radius:999px;' +
    'background:#1e1a15;border:1px solid #3a332a;font:11px ui-sans-serif;' +
    'white-space:nowrap;pointer-events:none'
  note.textContent = 'body ' + index
  root.append(note)
  return note
})

/** Deterministic placement: the same workload on every run. */
const seeded = (seed: number) => () => {
  seed |= 0
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const random = seeded(0x5eed)

const bodies: Body[] = Array.from({ length: BODIES }, () => ({
  x: random(),
  y: random(),
  px: random(),
  py: random(),
  r: 3 + random() * 3,
}))

/** Each constraint joins two bodies at a rest length, one per body. */
const constraints = bodies.map((_, index) => ({
  a: index,
  b: (index * 7 + 11) % BODIES,
  rest: 0.02 + random() * 0.08,
}))

/** One trace of samples, drawn along the foot of the scene. */
const trace = new Float64Array(TRACE)
for (let index = 0; index < TRACE; index++)
  trace[index] = Math.sin(index / 24) * 0.5 + random() * 0.2

let size: Pixel = { width: 0, height: 0, dpr: 1 }
const context = canvas.getContext('2d')

/** What was asked of the scene and not yet drawn. */
const pending: Array<number> = []
const feedback: Array<number> = []
const frames: Array<number> = []
let last = 0
let paints = 0
let dragging = -1

function measure() {
  const box = root.getBoundingClientRect()
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  // The backing buffer is re-made only when the room actually changed: sizing
  // it every frame would allocate a new surface sixty times a second.
  if (
    size.width === box.width &&
    size.height === box.height &&
    size.dpr === dpr
  )
    return
  size = { width: Math.max(1, box.width), height: Math.max(1, box.height), dpr }
  canvas.width = Math.round(size.width * dpr)
  canvas.height = Math.round(size.height * dpr)
}

function step() {
  for (const one of constraints) {
    const a = bodies[one.a]!
    const b = bodies[one.b]!
    const dx = b.x - a.x
    const dy = b.y - a.y
    const length = Math.hypot(dx, dy) || 1e-9
    const pull = (length - one.rest) * 0.5
    const nx = (dx / length) * pull
    const ny = (dy / length) * pull
    a.x += nx
    a.y += ny
    b.x -= nx
    b.y -= ny
    a.x = Math.min(1, Math.max(0, a.x))
    a.y = Math.min(1, Math.max(0, a.y))
    b.x = Math.min(1, Math.max(0, b.x))
    b.y = Math.min(1, Math.max(0, b.y))
  }
}

function draw() {
  if (!context) return
  context.setTransform(size.dpr, 0, 0, size.dpr, 0, 0)
  context.clearRect(0, 0, size.width, size.height)
  context.strokeStyle = '#3a332a'
  context.lineWidth = 1
  context.beginPath()
  for (const one of constraints) {
    const a = bodies[one.a]!
    const b = bodies[one.b]!
    context.moveTo(a.x * size.width, a.y * size.height)
    context.lineTo(b.x * size.width, b.y * size.height)
  }
  context.stroke()
  context.fillStyle = '#dd7a5c'
  for (const one of bodies) {
    context.beginPath()
    context.arc(one.x * size.width, one.y * size.height, one.r, 0, Math.PI * 2)
    context.fill()
  }
  // The trace, along the last eighth of the scene.
  const top = size.height * 0.88
  const room = size.height * 0.1
  context.strokeStyle = '#8ab4a0'
  context.beginPath()
  for (let index = 0; index < TRACE; index++)
    context.lineTo(
      (index / (TRACE - 1)) * size.width,
      top + room / 2 - trace[index]! * room * 0.5,
    )
  context.stroke()
  for (const [index, note] of notes.entries()) {
    const one = bodies[index]!
    note.style.left = one.x * size.width + 'px'
    note.style.top = one.y * size.height - 14 + 'px'
  }
}

function frame(now: number) {
  if (last) frames.push(now - last)
  last = now
  measure()
  step()
  draw()
  paints += 1
  // The clock the frame finished its work at, not the timestamp it started
  // with: what an input waits for is the frame that shows it being drawn.
  const drawn = performance.now()
  for (const asked of pending.splice(0)) feedback.push(drawn - asked)
  document.documentElement.dataset.benchPaints = String(paints)
  document.documentElement.dataset.benchFrames = String(frames.length)
  document.documentElement.dataset.benchFeedback = String(feedback.length)
  requestAnimationFrame(frame)
}

const bodyAt = (x: number, y: number) => {
  let nearest = -1
  let best = 0.02
  for (const [index, one] of bodies.entries()) {
    const dx = (one.x * size.width - x) / size.width
    const dy = (one.y * size.height - y) / size.height
    const distance = Math.hypot(dx, dy)
    if (distance < best) {
      best = distance
      nearest = index
    }
  }
  return nearest
}

const seek = (clientX: number, clientY: number) => {
  const box = canvas.getBoundingClientRect()
  const at = bodyAt(clientX - box.left, clientY - box.top)
  document.documentElement.dataset.benchSeek = String(at)
  return at
}

canvas.addEventListener('pointerdown', (event) => {
  dragging = seek(event.clientX, event.clientY)
  if (dragging >= 0) canvas.setPointerCapture(event.pointerId)
})
canvas.addEventListener('pointermove', (event) => {
  if (dragging < 0) {
    seek(event.clientX, event.clientY)
    return
  }
  const box = canvas.getBoundingClientRect()
  const one = bodies[dragging]!
  one.x = Math.min(1, Math.max(0, (event.clientX - box.left) / size.width))
  one.y = Math.min(1, Math.max(0, (event.clientY - box.top) / size.height))
  pending.push(performance.now())
})
canvas.addEventListener('pointerup', () => {
  dragging = -1
})

const asked = (value: number) => {
  const nums = new Float64Array(256)
  for (let index = 0; index < nums.length; index++)
    nums[index] = Math.sin(value / (index + 1)) * 0.5 + random() * 0.5
  return nums
}

const canonical = (value: unknown): string => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, inner]) => inner !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return '{' + entries.map(([key, inner]) => JSON.stringify(key) + ':' + canonical(inner)).join(',') + '}'
}

const digestOf = async (text: string) => {
  const bytes = new TextEncoder().encode(text)
  const hashed = await crypto.subtle.digest('SHA-256', bytes)
  const hex = [...new Uint8Array(hashed)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
  return { digest: 'sha256:' + hex, bytes: bytes.length }
}

const boot = String(Math.floor(performance.now()))
document.documentElement.dataset.benchBoot = boot
document.documentElement.dataset.benchDoc = 'workload/2'

/**
 * The scene as one moment: every body, every constraint, every note, the trace,
 * and as much sampled detail as the byte budget asks for. This
 * is what a save holds and what a reopen reads back.
 */
function moment(budget: number) {
  const scene = {
    bodies: bodies.map((one) => ({ x: one.x, y: one.y, r: one.r })),
    constraints,
    trace: [...trace],
    samples: [] as Array<number[]>,
  }
  // What the store keeps is the chunk around the state, and a blob holds at most
  // 1 MiB: the state's own budget is what the chunk's frame leaves of it.
  const frame =
    '[{"index":"0","state":,"stateDigest":"sha256:' +
    '0'.repeat(64) +
    '","time":"0"}]'
  const perSample = canonical({ samples: [asked(0)] }).length - 14
  const room = budget - canonical(scene).length - frame.length
  const wanted = Math.max(0, Math.min(4000, Math.floor(room / perSample)))
  for (let index = 0; index < wanted; index++) scene.samples.push([...asked(index)])
  return scene
}

interface Bench {
  workload: { bodies: number; constraints: number; annotations: number; trace: number }
  frames: () => Array<number>
  feedback: () => Array<number>
  paints: () => number
  save: (bytes?: number) => Promise<{ ms: number; bytes: number; through: string | null }>
  reopen: (id: string) => Promise<{ observations: number; matches: boolean }>
  moment: () => unknown
}

let saved = 0
const bench: Bench = {
  workload: { bodies: BODIES, constraints: CONSTRAINTS, annotations: ANNOTATIONS, trace: TRACE },
  frames: () => [...frames],
  feedback: () => [...feedback],
  paints: () => paints,
  save: async (bytes = 0) => {
    saved += 1
    const state = moment(bytes)
    const text = canonical(state)
    const { digest, bytes: length } = await digestOf(text)
    // A RunRef, whole: the store refuses a run that does not say how its state
    // and its observations are written. The page draws the scene and the store
    // only keeps moments of it, so this engine claims no operation of the
    // store's.
    const run = {
      schema: 'theorem.artifact-runtime/1',
      id: 'workload/' + boot + '/' + saved,
      engine: {
        kind: 'theorem.example/workload',
        version: '1',
        adapter: { schema: 'theorem.adapters/1', version: '1' },
        observation: { schema: 'theorem.example/workload-state/1', version: '1' },
        capabilities: [],
      },
      // The domain its observations are recorded in, as the SDK's construction
      // log declares it: a run counts in the domains it names.
      domains: ['x-construction'],
      reproducibility: 'deterministic',
    }
    const at = performance.now()
    const answer = await theorem.artifacts.record(run, 'x-construction', [
      { index: '0', time: '0', stateDigest: digest, state: text },
    ])
    return { ms: performance.now() - at, bytes: length, through: answer.through }
  },
  reopen: async (id: string) => {
    const kept = await theorem.artifacts.run(id)
    const last = kept.observations.at(-1)
    const matches = last?.state
      ? (await digestOf(last.state)).digest === last.stateDigest
      : false
    return { observations: kept.observations.length, matches }
  },
  moment: () => moment(0),
}

;(window as unknown as { __bench: Bench }).__bench = bench
requestAnimationFrame(frame)
`

/** The App document: the workload's page, with the frame's own margins reset. */
export const WORKLOAD_APP = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${WORKLOAD_TITLE}</title>
<style>html,body{margin:0;padding:0;height:100%;overflow:hidden;background:#14120f}</style>
</head><body>
<div id="root"></div>
<script type="text/theorem-source" data-path="main.tsx">${MAIN}</script>
</body></html>
`
