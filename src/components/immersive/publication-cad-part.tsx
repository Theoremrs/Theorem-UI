// SOURCING: the CADrs kernel (spatial/, cadrs_featurescript on cadrs's b-rep kernel)
// through lib/patch's part model, worker and readings, brought from the canvas
// (claude/unified-spatial-graph) unchanged: part.ts reads and clamps a part,
// part.worker.ts runs it off the page's thread, part-compute.ts finds where each
// length can be taken hold of by nudging it and asking the kernel again. Drawn
// with a 2D canvas in the landing's isometric projection; no other renderer.
//
// A `cad-part` surface of an immersive publication: a part the publication
// carries, run by the host. The visitor drags the kernel's own handles (or uses
// the keyboard on them, or the parameter fields) and the solid, its volume and
// its area are computed again. Nothing here is a model call; asking Theorem
// about the part only fills the composer.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { usePublicationDraft } from '@/components/immersive/publication-draft'
import {
  PART_KIND,
  humanName,
  partWithValue,
  readPart,
  stepOf,
  unitOf,
} from '@/lib/patch/part'
import type { Part, PartParameter } from '@/lib/patch/part'
import type { PartHandle, PartSolid, Vec3 } from '@/lib/patch/part-compute'
import type { JsonValue } from '@/lib/patch/types'

/** The part a publication's page carries under `name`, read as the canvas reads one. */
export function readPublicationPart(
  source: string,
  name: string,
): Part | undefined {
  if (typeof DOMParser === 'undefined') return undefined
  const page = new DOMParser().parseFromString(source, 'text/html')
  const element = [
    ...page.querySelectorAll<HTMLScriptElement>('script[data-part]'),
  ].find(
    (one) =>
      one.dataset.part === name && one.type.trim().toLowerCase() === PART_KIND,
  )
  if (!element) return undefined
  try {
    const value = JSON.parse(element.textContent) as JsonValue
    return readPart({ kind: PART_KIND, body: { at: 'inline', value } })
  } catch {
    return undefined
  }
}

// ---------------------------------------------------------------------------
// The kernel: one worker for the page, the newest request replacing any that
// waits, and a run that takes too long stopped with its worker (the script
// interpreter cannot be stopped from outside).
// ---------------------------------------------------------------------------

const LONGEST_RUN_MS = 15_000
let worker: Worker | undefined
let nextId = 1
type Pending = {
  id: number
  part: Part
  quick: boolean
  resolve: (solid: PartSolid) => void
  reject: (error: Error) => void
}
let running: (Pending & { timer: ReturnType<typeof setTimeout> }) | undefined
let waiting: Pending | undefined

function stopWorker() {
  worker?.terminate()
  worker = undefined
}

function startWorker(): Worker {
  const made = new Worker(
    new URL('./publication-part.worker.ts', import.meta.url),
    { type: 'module' },
  )
  made.onmessage = (
    event: MessageEvent<{ id: number; solid?: PartSolid; error?: string }>,
  ) => {
    const done = running
    if (!done || done.id !== event.data.id) return
    clearTimeout(done.timer)
    running = undefined
    if (event.data.solid) done.resolve(event.data.solid)
    else done.reject(new Error(event.data.error ?? 'The kernel stopped'))
    pump()
  }
  made.onerror = (event) => {
    event.preventDefault()
    const done = running
    running = undefined
    stopWorker()
    if (done) {
      clearTimeout(done.timer)
      done.reject(new Error(event.message || 'The CADrs kernel did not start'))
    }
    pump()
  }
  return made
}

function pump() {
  if (running || !waiting) return
  const next = waiting
  waiting = undefined
  worker ??= startWorker()
  const timer = setTimeout(() => {
    if (running?.id !== next.id) return
    running = undefined
    stopWorker()
    next.reject(
      new Error(
        `The script ran for more than ${LONGEST_RUN_MS / 1000} seconds and was stopped`,
      ),
    )
    pump()
  }, LONGEST_RUN_MS)
  running = { ...next, timer }
  worker.postMessage({ id: next.id, part: next.part, quick: next.quick })
}

/**
 * The solid a part makes; a newer request replaces one that has not started.
 * `quick` is the solid alone, without the handles (see the worker).
 */
function solve(part: Part, quick = false): Promise<PartSolid> {
  return new Promise((resolve, reject) => {
    waiting?.reject(new Error('replaced'))
    waiting = { id: nextId++, part, quick, resolve, reject }
    pump()
  })
}

// ---------------------------------------------------------------------------
// The drawing: the landing's isometric projection (x and y on the ground, z up),
// tone by facing, crease edges in stone, painted far to near.
// ---------------------------------------------------------------------------

const COS30 = Math.cos(Math.PI / 6)
const SIN30 = 0.5
const iso = (p: Vec3): [number, number] => [
  (p[0] - p[1]) * COS30,
  (p[0] + p[1]) * SIN30 - p[2],
]
/** Toward the viewer: larger is nearer. */
const nearness = (x: number, y: number, z: number) => x + y + z
const VIEW: Vec3 = [1 / Math.sqrt(3), 1 / Math.sqrt(3), 1 / Math.sqrt(3)]
const LIGHT: Vec3 = (() => {
  const l: Vec3 = [-0.45, 0.25, 1]
  const n = Math.hypot(...l)
  return [l[0] / n, l[1] / n, l[2] / n]
})()

const INK = '#2f2c27'
const TONE_LIT = [255, 255, 255]
const TONE_MID = [239, 237, 232]
const TONE_DARK = [206, 201, 192]
const BLUE = '#3379b3'

type Fit = { scale: number; cx: number; cy: number }

function boundsOf(solid: PartSolid) {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity
  for (const body of solid.bodies)
    for (let i = 0; i < body.positions.length; i += 3) {
      const [x, y] = iso([
        body.positions[i]!,
        body.positions[i + 1]!,
        body.positions[i + 2]!,
      ])
      minX = Math.min(minX, x)
      maxX = Math.max(maxX, x)
      minY = Math.min(minY, y)
      maxY = Math.max(maxY, y)
    }
  return { minX, minY, maxX, maxY }
}

function fitFor(solid: PartSolid, width: number, height: number): Fit {
  const b = boundsOf(solid)
  const w = Math.max(1e-6, b.maxX - b.minX)
  const h = Math.max(1e-6, b.maxY - b.minY)
  const scale = Math.min((width * 0.8) / w, (height * 0.78) / h)
  return {
    scale,
    cx: width / 2 - ((b.minX + b.maxX) / 2) * scale,
    cy: height / 2 - ((b.minY + b.maxY) / 2) * scale,
  }
}

const toScreen = (fit: Fit, p: Vec3): [number, number] => {
  const [x, y] = iso(p)
  return [fit.cx + x * fit.scale, fit.cy + y * fit.scale]
}

function tone(n: Vec3) {
  const lit = Math.max(0, n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2])
  const mix = (a: Array<number>, b: Array<number>, t: number) =>
    a.map((v, i) => Math.round(v + (b[i]! - v) * t))
  const rgb =
    lit > 0.55
      ? mix(TONE_MID, TONE_LIT, (lit - 0.55) / 0.45)
      : mix(TONE_DARK, TONE_MID, lit / 0.55)
  return `rgb(${rgb[0]} ${rgb[1]} ${rgb[2]})`
}

function drawSolid(
  context: CanvasRenderingContext2D,
  solid: PartSolid,
  fit: Fit,
  selected: boolean,
) {
  type Item =
    | { kind: 'tri'; depth: number; pts: Array<[number, number]>; fill: string }
    | { kind: 'edge'; depth: number; a: [number, number]; b: [number, number] }
  const items: Array<Item> = []
  for (const body of solid.bodies) {
    const p = body.positions
    for (let t = 0; t < body.indices.length; t += 3) {
      const ia = body.indices[t]! * 3,
        ib = body.indices[t + 1]! * 3,
        ic = body.indices[t + 2]! * 3
      const a: Vec3 = [p[ia]!, p[ia + 1]!, p[ia + 2]!]
      const b: Vec3 = [p[ib]!, p[ib + 1]!, p[ib + 2]!]
      const c: Vec3 = [p[ic]!, p[ic + 1]!, p[ic + 2]!]
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
      const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
      const n: Vec3 = [
        u[1]! * v[2]! - u[2]! * v[1]!,
        u[2]! * v[0]! - u[0]! * v[2]!,
        u[0]! * v[1]! - u[1]! * v[0]!,
      ]
      const length = Math.hypot(...n)
      if (length < 1e-12) continue
      n[0] /= length
      n[1] /= length
      n[2] /= length
      if (n[0] * VIEW[0] + n[1] * VIEW[1] + n[2] * VIEW[2] <= 0) continue
      items.push({
        kind: 'tri',
        depth: Math.max(nearness(...a), nearness(...b), nearness(...c)),
        pts: [toScreen(fit, a), toScreen(fit, b), toScreen(fit, c)],
        fill: tone(n),
      })
    }
    const e = body.edges
    for (let i = 0; i + 5 < e.length; i += 6) {
      const a: Vec3 = [e[i]!, e[i + 1]!, e[i + 2]!]
      const b: Vec3 = [e[i + 3]!, e[i + 4]!, e[i + 5]!]
      items.push({
        kind: 'edge',
        // A crease lies on the faces it bounds: drawn just after them.
        depth: Math.max(nearness(...a), nearness(...b)) + 0.35,
        a: toScreen(fit, a),
        b: toScreen(fit, b),
      })
    }
  }
  items.sort((x, y) => x.depth - y.depth)
  context.lineJoin = 'round'
  context.lineCap = 'round'
  for (const item of items) {
    if (item.kind === 'tri') {
      context.beginPath()
      context.moveTo(...item.pts[0]!)
      context.lineTo(...item.pts[1]!)
      context.lineTo(...item.pts[2]!)
      context.closePath()
      context.fillStyle = item.fill
      context.strokeStyle = item.fill
      context.lineWidth = 0.6
      context.fill()
      context.stroke()
    } else {
      context.beginPath()
      context.moveTo(...item.a)
      context.lineTo(...item.b)
      context.strokeStyle = INK
      context.globalAlpha = 0.82
      context.lineWidth = 1.1
      context.stroke()
      context.globalAlpha = 1
    }
  }
  if (selected) {
    // A CAD selection: corner brackets around the part, in the handles' blue.
    const b = boundsOf(solid)
    const x0 = fit.cx + b.minX * fit.scale - 14,
      x1 = fit.cx + b.maxX * fit.scale + 14
    const y0 = fit.cy + b.minY * fit.scale - 14,
      y1 = fit.cy + b.maxY * fit.scale + 14
    const k = 14
    context.strokeStyle = BLUE
    context.lineWidth = 1.25
    context.beginPath()
    for (const [x, y, dx, dy] of [
      [x0, y0, 1, 1],
      [x1, y0, -1, 1],
      [x0, y1, 1, -1],
      [x1, y1, -1, -1],
    ] as const) {
      context.moveTo(x, y + dy * k)
      context.lineTo(x, y)
      context.lineTo(x + dx * k, y)
    }
    context.stroke()
  }
}

// ---------------------------------------------------------------------------

const valueText = (p: PartParameter) =>
  typeof p.value === 'boolean'
    ? p.value
      ? 'on'
      : 'off'
    : `${Number(p.value.toFixed(2))}${unitOf(p) ? ` ${unitOf(p)}` : ''}`

/** Short CAD callouts for a part's lengths: Ø for the diameters. */
function callout(p: PartParameter) {
  const value = typeof p.value === 'number' ? Number(p.value.toFixed(1)) : 0
  const diameter = /diameter|bore|hole|hub$/i.test(p.name)
  return `${diameter ? 'Ø' : ''}${value}${diameter ? '' : ' mm'} ${(p.label ?? humanName(p.name)).toLowerCase()}`
}

function describePart(part: Part) {
  return part.parameters
    .map(
      (p) => `${(p.label ?? humanName(p.name)).toLowerCase()} ${valueText(p)}`,
    )
    .join(', ')
}

function useStoredPart(authored: Part, storageKey: string) {
  const session = usePublicationDraft()?.study
  const [part, setPart] = useState<Part>(() => {
    try {
      const kept = session
        ? session.dimensions()
        : (JSON.parse(localStorage.getItem(storageKey) ?? 'null') as Record<
            string,
            number | boolean
          > | null)
      if (!kept) return authored
      return Object.entries(kept).reduce(
        (next, [name, value]) => partWithValue(next, name, value),
        authored,
      )
    } catch {
      return authored
    }
  })
  const change = useCallback(
    (next: Part) => {
      setPart(next)
      if (session) return
      try {
        const values = Object.fromEntries(
          next.parameters.map((p) => [p.name, p.value]),
        )
        localStorage.setItem(storageKey, JSON.stringify(values))
      } catch {
        // Without storage the edit lasts this visit.
      }
    },
    [storageKey, session],
  )
  const reset = useCallback(() => {
    setPart(authored)
    if (session) return
    try {
      localStorage.removeItem(storageKey)
    } catch {
      // Nothing kept.
    }
  }, [authored, storageKey, session])
  return [part, change, reset] as const
}

export function PublicationCadPart({
  part: authored,
  storageKey,
  title,
}: {
  part: Part
  /** Where this browser keeps the visitor's values for the part. */
  storageKey: string
  title: string
}) {
  const drafts = usePublicationDraft()
  const [part, setPart, reset] = useStoredPart(authored, storageKey)
  const committed = useRef(part)
  const history = useRef<Part[]>([])
  const [undoable, setUndoable] = useState(false)
  const [refusal, setRefusal] = useState('')
  const [solid, setSolid] = useState<PartSolid | undefined>()
  /** The last solve that finished, and for which part and mode: the status shown is derived from it. */
  const [outcome, setOutcome] = useState<{
    part: Part
    quick: boolean
    status:
      { state: 'ready'; ms: number } | { state: 'failed'; message: string }
  } | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [hot, setHot] = useState<string | null>(null)
  /** The drag in progress: its runs are quick, the other handles hide until it
   *  ends, and it keeps the scale it began with so the handle stays under the pointer. */
  const [drag, setDrag] = useState<{
    handle: PartHandle
    start: number
    x: number
    y: number
    fit: Fit
  } | null>(null)
  const held = drag?.handle ?? null
  const [handlesOf, setHandlesOf] = useState<Array<PartHandle>>([])
  const [hovered, setHovered] = useState(false)
  const panelId = useId()
  const [panelOpen, setPanelOpen] = useState(false)

  useLayoutEffect(() => {
    let current = true
    const began = performance.now()
    const quick = held !== null
    const release =
      part !== committed.current ? drafts?.study?.holdPart() : undefined
    solve(part, quick)
      .then(
        (made) => {
          if (!current) return
          if (!made.problem) {
            setSolid(made)
            if (
              !quick &&
              describePart(part) !== describePart(committed.current)
            ) {
              if (history.current.at(-1) === part) history.current.pop()
              else
                history.current = [
                  ...history.current.slice(-14),
                  committed.current,
                ]
              committed.current = part
              setUndoable(history.current.length > 0)
              drafts?.study?.commitPart(
                describePart(part) === describePart(authored)
                  ? null
                  : Object.fromEntries(
                      part.parameters.map((p) => [p.name, p.value]),
                    ),
              )
            }
          } else if (!quick && part !== committed.current) {
            setRefusal(
              'The kernel refused this edit. The previous dimensions are restored.',
            )
            setPart(committed.current)
            return
          }
          if (!quick) setHandlesOf(made.problem ? [] : made.handles)
          setOutcome({
            part,
            quick,
            status: made.problem
              ? {
                  state: 'failed',
                  message: `${made.problem.message}${made.problem.line ? ` (line ${made.problem.line})` : ''}`,
                }
              : { state: 'ready', ms: Math.round(performance.now() - began) },
          })
        },
        (error: Error) => {
          if (!current || error.message === 'replaced') return
          if (!quick && part !== committed.current) {
            setRefusal(
              'The edit could not be solved. The last solved dimensions are restored.',
            )
            setPart(committed.current)
            return
          }
          setOutcome({
            part,
            quick,
            status: { state: 'failed', message: error.message },
          })
        },
      )
      .finally(() => {
        if (!quick) release?.()
      })
    return () => {
      current = false
      release?.()
    }
  }, [part, held, drafts, authored, setPart])
  const status =
    outcome === null
      ? ({ state: 'starting' } as const)
      : outcome.part === part && outcome.quick === (held !== null)
        ? outcome.status
        : ({ state: 'running' } as const)

  useEffect(() => {
    const element = box.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return
      setSize({
        width: Math.round(entry.contentRect.width),
        height: Math.round(entry.contentRect.height),
      })
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const drawHeight = Math.max(0, size.height - 44)
  const fit = useMemo(() => {
    if (!solid || !size.width || !drawHeight) return null
    // A drag keeps the scale it began with, so the handle stays under the pointer.
    return drag?.fit ?? fitFor(solid, size.width, drawHeight)
  }, [solid, size.width, drawHeight, drag?.fit])

  useEffect(() => {
    const element = canvas.current
    if (!element || !fit || !solid) return
    const ratio = Math.min(2, devicePixelRatio || 1)
    element.width = Math.round(size.width * ratio)
    element.height = Math.round(drawHeight * ratio)
    const context = element.getContext('2d')
    if (!context) return
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    context.clearRect(0, 0, size.width, drawHeight)
    drawSolid(context, solid, fit, hovered || hot !== null)
  }, [solid, fit, size.width, drawHeight, hovered, hot])

  const parameterOf = (name: string) =>
    part.parameters.find((p) => p.name === name)
  const handles = held
    ? handlesOf.filter((one) => one.name === held.name)
    : handlesOf
  const setValue = (name: string, value: number | boolean) => {
    const candidate = partWithValue(part, name, value)
    if (drafts?.study) {
      const { diameter, hub, boltHole, bore, bolts } = Object.fromEntries(
        candidate.parameters.map((p) => [p.name, Number(p.value)]),
      )
      if (
        bore === undefined ||
        hub === undefined ||
        boltHole === undefined ||
        diameter === undefined ||
        bolts === undefined ||
        bore >= hub ||
        hub + 2 * boltHole >= diameter ||
        ((diameter + hub) / 2) * Math.sin(Math.PI / bolts) <= boltHole
      ) {
        setRefusal('Leave room between the bore, hub, bolt holes and rim.')
        return
      }
    }
    setRefusal('')
    setPart(candidate)
  }

  const onHandleDown = (handle: PartHandle) => (event: PointerEvent) => {
    const p = parameterOf(handle.name)
    if (!p || typeof p.value !== 'number' || !fit) return
    event.currentTarget.setPointerCapture(event.pointerId)
    setDrag({ handle, start: p.value, x: event.clientX, y: event.clientY, fit })
    setHot(handle.name)
  }
  const onHandleMove = (event: PointerEvent) => {
    if (!drag) return
    const at = drag.fit
    const [ax, ay] = toScreen(at, drag.handle.at)
    const [bx, by] = toScreen(at, [
      drag.handle.at[0] + drag.handle.dir[0],
      drag.handle.at[1] + drag.handle.dir[1],
      drag.handle.at[2] + drag.handle.dir[2],
    ])
    // Pixels the face moves per mm, along the way it moves on screen.
    const dx = bx - ax,
      dy = by - ay
    const perMm = Math.hypot(dx, dy)
    if (perMm < 1e-6) return
    const along =
      ((event.clientX - drag.x) * dx + (event.clientY - drag.y) * dy) / perMm
    const faceMm = along / perMm
    setValue(drag.handle.name, drag.start + faceMm / drag.handle.rate)
  }
  const onHandleUp = () => {
    setDrag(null)
    setHot(null)
  }
  const onHandleKey = (handle: PartHandle) => (event: KeyboardEvent) => {
    const p = parameterOf(handle.name)
    if (!p || typeof p.value !== 'number') return
    const step = (stepOf(p) ?? 1) * (event.shiftKey ? 10 : 1)
    const delta =
      event.key === 'ArrowUp' || event.key === 'ArrowRight'
        ? step
        : event.key === 'ArrowDown' || event.key === 'ArrowLeft'
          ? -step
          : 0
    if (!delta) return
    event.preventDefault()
    setValue(handle.name, p.value + delta)
  }

  const counts = part.parameters.filter((p) => p.kind === 'count')
  const volume = solid?.bodies.reduce((sum, b) => sum + b.volume, 0) ?? 0
  const area = solid?.bodies.reduce((sum, b) => sum + b.surfaceArea, 0) ?? 0
  const edited = part.parameters.some(
    (p) =>
      authored.parameters.find((a) => a.name === p.name)?.value !== p.value,
  )

  return (
    <figure
      className="relative m-0 flex h-full w-full flex-col"
      aria-label={title}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
    >
      <div ref={box} className="relative min-h-0 flex-1">
        <canvas
          ref={canvas}
          aria-hidden="true"
          className="absolute top-0 left-0"
          style={{ width: size.width, height: drawHeight }}
        />
        {fit &&
          handles.map((handle) => {
            const p = parameterOf(handle.name)
            if (!p) return null
            const moved =
              drag &&
              drag.handle.name === handle.name &&
              typeof p.value === 'number'
                ? (p.value - drag.start) * handle.rate
                : 0
            const [x, y] = toScreen(fit, [
              handle.at[0] + handle.dir[0] * moved,
              handle.at[1] + handle.dir[1] * moved,
              handle.at[2] + handle.dir[2] * moved,
            ])
            const active = hot === handle.name
            const show = active || handle.name === 'diameter'
            return (
              <div
                key={handle.name}
                className="absolute"
                style={{ left: x, top: y }}
              >
                <button
                  type="button"
                  aria-label={`${p.label ?? humanName(p.name)}: ${valueText(p)}. Drag, or use the arrow keys, to change it.`}
                  onPointerDown={onHandleDown(handle)}
                  onPointerMove={onHandleMove}
                  onPointerUp={onHandleUp}
                  onPointerCancel={onHandleUp}
                  onKeyDown={onHandleKey(handle)}
                  onFocus={() => setHot(handle.name)}
                  onBlur={() => !drag && setHot(null)}
                  onPointerEnter={() => !drag && setHot(handle.name)}
                  onPointerLeave={() => !drag && setHot(null)}
                  className="absolute -translate-x-1/2 -translate-y-1/2 cursor-grab touch-none rounded-full p-2 outline-none active:cursor-grabbing"
                >
                  <span
                    className={`block size-2.5 rounded-full border-[1.5px] border-[#3379b3] ${active ? 'bg-[#3379b3]' : 'bg-white'} shadow-[0_0_0_3px_rgb(51_121_179/0.14)] [button:focus-visible_&]:ring-2 [button:focus-visible_&]:ring-[#3379b3]/50`}
                  />
                </button>
                {show && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-[-26px] left-2.5 font-mono text-[11px] whitespace-nowrap text-[#286394]"
                  >
                    {callout(p)}
                  </span>
                )}
              </div>
            )
          })}
        {status.state === 'starting' && (
          <p
            role="status"
            className="absolute inset-0 grid place-items-center font-mono text-[11px] text-[#635c54]"
          >
            Starting the CADrs kernel…
          </p>
        )}
      </div>
      <figcaption className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-1 font-mono text-[11px] leading-5 text-[#635c54]">
        {refusal && (
          <span role="alert" className="text-[#8b484b]">
            {refusal}
          </span>
        )}
        {counts.map((p) => (
          <span
            key={p.name}
            className="inline-flex items-center gap-1 rounded-full border border-[#3379b3]/35 bg-white/80 px-1.5 text-[#286394]"
          >
            <button
              type="button"
              aria-label={`Fewer ${(p.label ?? humanName(p.name)).toLowerCase()}`}
              className="px-1 hover:text-[#3379b3]"
              onClick={() => setValue(p.name, (p.value as number) - 1)}
            >
              −
            </button>
            <span>
              {String(p.value)} {(p.label ?? humanName(p.name)).toLowerCase()}
            </span>
            <button
              type="button"
              aria-label={`More ${(p.label ?? humanName(p.name)).toLowerCase()}`}
              className="px-1 hover:text-[#3379b3]"
              onClick={() => setValue(p.name, (p.value as number) + 1)}
            >
              +
            </button>
          </span>
        ))}
        {status.state === 'failed' ? (
          <span role="alert" className="text-[#8b484b]">
            {status.message}
          </span>
        ) : (
          solid && (
            <span aria-live="polite">
              V {(volume / 1000).toFixed(1)} cm³ · A {(area / 100).toFixed(0)}{' '}
              cm² · {(((volume / 1000) * 7.85) / 1000).toFixed(2)} kg in steel
            </span>
          )
        )}
        <span className="ml-auto flex items-center gap-2">
          <button
            type="button"
            aria-expanded={panelOpen}
            aria-controls={panelId}
            onClick={() => setPanelOpen((open) => !open)}
            className="underline-offset-2 hover:text-[#2f2c27] hover:underline"
          >
            Parameters
          </button>
          {undoable && (
            <button
              type="button"
              onClick={() => {
                const previous = history.current.at(-1)
                if (previous) {
                  setRefusal('')
                  setPart(previous)
                }
              }}
            >
              Undo part edit
            </button>
          )}
          {edited && (
            <button
              type="button"
              onClick={() => {
                setRefusal('')
                reset()
              }}
              className="underline-offset-2 hover:text-[#2f2c27] hover:underline"
            >
              Reset
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              drafts?.offer({
                from: title,
                text: `I'm looking at the flange on this page (${describePart(part)}). `,
              })
            }
            className="rounded-full border border-[#2f2c27]/20 bg-white/85 px-2 text-[#2f2c27] hover:border-[#2f2c27]/45"
          >
            Ask Theorem about it
          </button>
        </span>
      </figcaption>
      {panelOpen && (
        <div
          id={panelId}
          className="absolute right-0 bottom-8 grid max-h-[calc(100%-2.5rem)] overflow-auto w-60 grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1.5 rounded-lg border border-[#e2deda] bg-[#fcfbfb]/95 p-3 font-mono text-[11px] text-[#2f2c27] shadow-[0_12px_32px_-18px_rgb(47_44_39/0.45)] backdrop-blur"
        >
          {part.parameters.map((p) => (
            <label key={p.name} className="contents">
              <span className="text-[#635c54]">
                {p.label ?? humanName(p.name)}
                {unitOf(p) ? ` (${unitOf(p)})` : ''}
              </span>
              <input
                type="number"
                key={String(p.value)}
                defaultValue={typeof p.value === 'number' ? p.value : 0}
                min={p.min}
                max={p.max}
                step={stepOf(p)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.currentTarget.blur()
                  if (event.key === 'Escape') {
                    event.currentTarget.value = String(p.value)
                    event.currentTarget.blur()
                  }
                }}
                onBlur={(event) => {
                  const input = event.currentTarget
                  const value = input.valueAsNumber
                  if (Number.isFinite(value) && input.validity.valid)
                    setValue(p.name, value)
                  else
                    setRefusal('Enter a value within this parameter’s limits.')
                  input.value = String(p.value)
                }}
                className="w-20 rounded border border-[#e2deda] bg-white px-1.5 py-0.5 text-right text-[#286394] focus:border-[#3379b3] focus:outline-none"
              />
            </label>
          ))}
          <p className="col-span-2 mt-1 text-[10px] leading-4 text-[#635c54]">
            {status.state === 'ready'
              ? `${solid?.kernel ?? 'CADrs'} · solved in ${status.ms} ms`
              : status.state === 'failed'
                ? 'The kernel refused these values.'
                : 'Solving…'}
            {' · '}
            {drafts?.study
              ? 'Lengths in mm. Steel density 7.85 g/cm³.'
              : 'Your values stay in this browser.'}
          </p>
        </div>
      )}
    </figure>
  )
}
