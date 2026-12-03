/**
 * SceneryStack 1.1 Gradient Descent on a rotated quadratic bowl:
 *   E(x, y) = ½ u² + (1/16) v²
 *   u = x cos θ + y sin θ,  v = -x sin θ + y cos θ
 *   λ₁ = 1 (steep axis), λ₂ = 1/8 (flat axis).
 *
 * Uses ONLY public `@theorem/scenery`, `scenerystack/*`, `@theorem/sdk`, and
 * `@theorem/runtime` APIs. Zero slider widgets, zero permanent sidebars/articles.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Bounds2, Vector2 } from 'scenerystack/dot'
import { Shape } from 'scenerystack/kite'
import { Circle, Node, Path, Rectangle, Text } from 'scenerystack/scenery'
import {
  ARTIFACT_RUNTIME_SCHEMA,
  ContextSession,
  digestOf,
} from '@theorem/runtime'
import type { ArtifactSourceRef } from '@theorem/runtime'
import {
  ScenerySurface,
  createSceneryCompareKeep,
  createSceneryGrabHandle,
  createSceneryProbeGate,
  createSceneryVectorHandle,
} from '@theorem/scenery'
import type {
  SceneryCompareKeepInstance,
  SceneryGrabHandleInstance,
  SceneryProbeGateInstance,
  ScenerySurfaceHandle,
  SceneryVectorHandleInstance,
} from '@theorem/scenery'
import { Construction, SharedControl, instrument } from '@theorem/sdk'
import type {
  ComponentDefinition,
  MeasurementInstrument,
  ObjectRef,
  Sample,
  SemanticCall,
  SemanticOperation,
  StateCodec,
} from '@theorem/sdk'

export interface Vec2 {
  x: number
  y: number
}

/** Exact P-01 rotated quadratic energy: E(x,y) = ½ u² + (1/16) v². */
export function quadraticEnergy(
  point: Vec2,
  rotationRadians: number,
): number {
  const c = Math.cos(rotationRadians)
  const s = Math.sin(rotationRadians)
  const u = point.x * c + point.y * s
  const v = -point.x * s + point.y * c
  return 0.5 * u * u + (1 / 16) * v * v
}

/** Exact gradient ∇E(x,y) of the rotated quadratic bowl. */
export function quadraticGradient(
  point: Vec2,
  rotationRadians: number,
): Vec2 {
  const c = Math.cos(rotationRadians)
  const s = Math.sin(rotationRadians)
  const u = point.x * c + point.y * s
  const v = -point.x * s + point.y * c
  const dEdu = u
  const dEdv = v / 8
  return {
    x: dEdu * c - dEdv * s,
    y: dEdu * s + dEdv * c,
  }
}

/** Exact P-01 mathematical oracle: one gradient-descent step x' = x - α ∇E(x). */
export function quadraticStep(
  point: Vec2,
  alpha: number,
  rotationRadians: number,
): Vec2 {
  const g = quadraticGradient(point, rotationRadians)
  return {
    x: point.x - alpha * g.x,
    y: point.y - alpha * g.y,
  }
}

export const DESCENT_ITERATE_ID = 'descent:iterate'
const DESCENT_DEF_ID = 'theorem.reference/scenery-quadratic-iterate'
const DESCENT_BOUNDS_LIMIT = 4
const DEFAULT_START: Vec2 = { x: 2.1, y: 3.1 }
const DEFAULT_ROTATION = 0.42

export interface DescentIterateState {
  position: Vec2
  start: Vec2
  alpha: number
  rotationRadians: number
  stepCount: number
  trajectory: ReadonlyArray<Vec2>
}

const clampCoord = (v: number) =>
  Math.max(-DESCENT_BOUNDS_LIMIT, Math.min(DESCENT_BOUNDS_LIMIT, v === 0 ? 0 : v))

const DESCENT_CODEC: StateCodec<DescentIterateState> = {
  name: DESCENT_DEF_ID,
  version: '1',
  encode: (s) => s,
  decode: (encoded) => {
    const raw = (encoded ?? {}) as Partial<DescentIterateState>
    const pos = raw.position ?? DEFAULT_START
    const start = raw.start ?? pos
    const position: Vec2 = { x: clampCoord(pos.x), y: clampCoord(pos.y) }
    const startPt: Vec2 = { x: clampCoord(start.x), y: clampCoord(start.y) }
    const alpha = typeof raw.alpha === 'number' && Number.isFinite(raw.alpha)
      ? Math.max(0.05, Math.min(2.1, raw.alpha))
      : 0.35
    const rotationRadians =
      typeof raw.rotationRadians === 'number' && Number.isFinite(raw.rotationRadians)
        ? raw.rotationRadians
        : DEFAULT_ROTATION
    const trajectory =
      Array.isArray(raw.trajectory) && raw.trajectory.length > 0
        ? raw.trajectory.map((p) => ({ x: Number(p.x) || 0, y: Number(p.y) || 0 }))
        : [position]
    return {
      position,
      start: startPt,
      alpha,
      rotationRadians,
      stepCount: typeof raw.stepCount === 'number' ? raw.stepCount : 0,
      trajectory,
    }
  },
}

const DESCENT_DEFINITION: ComponentDefinition<DescentIterateState> = {
  id: DESCENT_DEF_ID,
  version: '1',
  state: { schema: `${DESCENT_DEF_ID}/state`, codec: DESCENT_CODEC },
  operations: ['descent.move', 'descent.step', 'descent.setAlpha', 'descent.reset'],
  ports: [],
  dependencies: { definitions: [] },
  initial: (args) => {
    const given = (args ?? {}) as Partial<DescentIterateState>
    const pos = given.position ?? DEFAULT_START
    const rot = given.rotationRadians ?? DEFAULT_ROTATION
    return {
      position: { x: clampCoord(pos.x), y: clampCoord(pos.y) },
      start: { x: clampCoord(pos.x), y: clampCoord(pos.y) },
      alpha: given.alpha ?? 0.35,
      rotationRadians: rot,
      stepCount: 0,
      trajectory: [{ x: clampCoord(pos.x), y: clampCoord(pos.y) }],
    }
  },
  accessibility: {
    role: 'application',
    roleDescription: 'gradient descent iterate',
    label: 'Quadratic bowl iterate',
    summary:
      'Draggable iterate on the rotated quadratic bowl E(x,y) = ½u² + 1/16 v². Drag to reposition, use arrow keys to nudge, or drag the descent vector tip to change step size α.',
    describe: (s) => {
      const e = quadraticEnergy(s.position, s.rotationRadians)
      return `at (${s.position.x.toFixed(2)}, ${s.position.y.toFixed(2)}), energy ${e.toFixed(3)}, alpha ${s.alpha.toFixed(2)}, step ${s.stepCount}`
    },
    motion: 'meaningful',
    announce: 'polite',
  },
}

const DESCENT_MOVE_OP: SemanticOperation<{ x: number; y: number }> = {
  name: 'descent.move',
  version: '1',
  summary: 'Places the iterate directly on the rotated quadratic landscape.',
  effect: 'construction',
  target: DESCENT_DEF_ID,
  input: { type: 'object' },
  output: { type: 'object' },
  representation: { schema: `${DESCENT_DEF_ID}/move`, version: '1' },
  reproducibility: 'deterministic',
  recovery: ['rerun', 'reopen'],
  preconditions: [
    { kind: 'in-range', argument: 'x', min: -DESCENT_BOUNDS_LIMIT, max: DESCENT_BOUNDS_LIMIT },
    { kind: 'in-range', argument: 'y', min: -DESCENT_BOUNDS_LIMIT, max: DESCENT_BOUNDS_LIMIT },
  ],
  accepts: (input): input is SemanticCall<{ x: number; y: number }> =>
    typeof input === 'object' && input !== null && 'args' in input,
  run: (call) => {
    const prev = call.state as DescentIterateState
    const nextPt = { x: clampCoord(call.args.x), y: clampCoord(call.args.y) }
    return {
      state: {
        ...prev,
        position: nextPt,
        start: nextPt,
        stepCount: 0,
        trajectory: [nextPt],
      },
    }
  },
}

const DESCENT_STEP_OP: SemanticOperation<{ alpha?: number }> = {
  name: 'descent.step',
  version: '1',
  summary: 'Takes one exact gradient descent step x′ = x − α∇E(x).',
  effect: 'construction',
  target: DESCENT_DEF_ID,
  input: { type: 'object' },
  output: { type: 'object' },
  representation: { schema: `${DESCENT_DEF_ID}/step`, version: '1' },
  reproducibility: 'deterministic',
  recovery: ['rerun', 'reopen'],
  accepts: (input): input is SemanticCall<{ alpha?: number }> =>
    typeof input === 'object' && input !== null && 'args' in input,
  run: (call) => {
    const prev = call.state as DescentIterateState
    const alpha = call.args.alpha ?? prev.alpha
    const raw = quadraticStep(prev.position, alpha, prev.rotationRadians)
    const nextPt = { x: clampCoord(raw.x), y: clampCoord(raw.y) }
    return {
      state: {
        ...prev,
        alpha,
        position: nextPt,
        stepCount: prev.stepCount + 1,
        trajectory: [...prev.trajectory.slice(-64), nextPt],
      },
    }
  },
}

const DESCENT_SET_ALPHA_OP: SemanticOperation<{ alpha: number }> = {
  name: 'descent.setAlpha',
  version: '1',
  summary: 'Adjusts the descent step size α by directly dragging the gradient vector tip.',
  effect: 'construction',
  target: DESCENT_DEF_ID,
  input: { type: 'object' },
  output: { type: 'object' },
  representation: { schema: `${DESCENT_DEF_ID}/set-alpha`, version: '1' },
  reproducibility: 'deterministic',
  recovery: ['rerun', 'reopen'],
  accepts: (input): input is SemanticCall<{ alpha: number }> =>
    typeof input === 'object' && input !== null && 'args' in input,
  run: (call) => {
    const prev = call.state as DescentIterateState
    const alpha = Math.max(0.05, Math.min(1.95, call.args.alpha))
    return {
      state: {
        ...prev,
        alpha,
      },
    }
  },
}

const DESCENT_RESET_OP: SemanticOperation<{ alpha?: number }> = {
  name: 'descent.reset',
  version: '1',
  summary: 'Resets the iterate back to the initial point of the trajectory.',
  effect: 'construction',
  target: DESCENT_DEF_ID,
  input: { type: 'object' },
  output: { type: 'object' },
  representation: { schema: `${DESCENT_DEF_ID}/reset`, version: '1' },
  reproducibility: 'deterministic',
  recovery: ['rerun', 'reopen'],
  accepts: (input): input is SemanticCall<{ alpha?: number }> =>
    typeof input === 'object' && input !== null && 'args' in input,
  run: (call) => {
    const prev = call.state as DescentIterateState
    return {
      state: {
        ...prev,
        position: { ...prev.start },
        alpha: call.args.alpha ?? prev.alpha,
        stepCount: 0,
        trajectory: [{ ...prev.start }],
      },
    }
  },
}

interface DescentPalette {
  isDark: boolean
  ground: string
  surfaceAlpha: string
  ink: string
  muted: string
  accent: string
  teal: string
  gold: string
  contour: string
  axis: string
  border: string
  mono: string
  sans: string
}

function readDescentPalette(): DescentPalette {
  const root = typeof document !== 'undefined' ? document.documentElement : null
  const style = root ? getComputedStyle(root) : null
  const token = (name: string) => style?.getPropertyValue(name).trim() || ''
  const isDark = root
    ? root.classList.contains('dark') ||
      root.getAttribute('data-theme') === 'dark' ||
      (!root.getAttribute('data-theme') &&
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-color-scheme: dark)').matches)
    : true

  const ground = token('--surface-neutral') || (isDark ? '#171614' : '#f7f4ed')
  const ink = token('--ink') || (isDark ? '#ece7dd' : '#1b1917')
  const muted = token('--ink-muted') || (isDark ? '#a39c92' : '#655f57')
  const accent = token('--redwood') || (isDark ? '#dd7a5c' : '#c05337')
  const teal = token('--teal') || (isDark ? '#65b4a1' : '#267867')
  const mono = token('--font-mono') || 'ui-monospace, SFMono-Regular, Menlo, monospace'
  const sans = token('--font-sans') || 'ui-sans-serif, system-ui, -apple-system, sans-serif'

  return {
    isDark,
    ground,
    surfaceAlpha: isDark ? 'rgba(30, 27, 24, 0.85)' : 'rgba(255, 253, 249, 0.88)',
    ink,
    muted,
    accent,
    teal,
    gold: isDark ? '#e6b86a' : '#b7791f',
    contour: isDark ? 'rgba(236, 231, 221, 0.24)' : 'rgba(27, 25, 23, 0.22)',
    axis: isDark ? 'rgba(101, 180, 161, 0.42)' : 'rgba(38, 120, 103, 0.38)',
    border: isDark ? 'rgba(236, 231, 221, 0.14)' : 'rgba(27, 25, 23, 0.14)',
    mono,
    sans,
  }
}

function useDescentPalette(): DescentPalette {
  const [palette, setPalette] = useState<DescentPalette>(() => readDescentPalette())
  useEffect(() => {
    if (typeof document === 'undefined') return
    const refresh = () => setPalette(readDescentPalette())
    const observer = new MutationObserver(refresh)
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme', 'data-palette', 'data-material'],
    })
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    media.addEventListener('change', refresh)
    return () => {
      observer.disconnect()
      media.removeEventListener('change', refresh)
    }
  }, [])
  return palette
}

const DESCENT_SOURCE: ArtifactSourceRef = {
  kind: 'document',
  documentId: 'scenery-gradient-descent',
  position: '1',
  contentDigest: 'sha256:scenery-gradient-descent-v1',
}

const DESCENT_ASSUMPTION =
  'Rotated quadratic E(x,y) = ½u² + 1/16 v², λ₁ = 1, λ₂ = 1/8'

interface DescentController {
  construction: Construction
  control: SharedControl
  context: ContextSession
  subjectRef: ObjectRef
  energyInstrument: MeasurementInstrument<number>
  gradNormInstrument: MeasurementInstrument<number>
  stepsInstrument: MeasurementInstrument<number>
  sampleCurrent: (runId?: string) => Promise<Sample>
  observations: () => ReadonlyArray<Sample>
  bumpRun: (label?: string) => string
}

function createDescentController(): DescentController {
  const params =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search)
      : new URLSearchParams()
  const rotParam = Number(params.get('rotation'))
  const alphaParam = Number(params.get('alpha'))
  const rotationRadians = Number.isFinite(rotParam) && params.has('rotation')
    ? rotParam
    : DEFAULT_ROTATION
  const initialAlpha = Number.isFinite(alphaParam) && params.has('alpha')
    ? alphaParam
    : 0.35

  const construction = new Construction({
    definitions: [DESCENT_DEFINITION],
    source: DESCENT_SOURCE,
  })
  construction.define(DESCENT_MOVE_OP)
  construction.define(DESCENT_STEP_OP)
  construction.define(DESCENT_SET_ALPHA_OP)
  construction.define(DESCENT_RESET_OP)

  const inst = construction.instantiate({
    id: DESCENT_ITERATE_ID,
    definition: { id: DESCENT_DEFINITION.id, version: DESCENT_DEFINITION.version },
    args: {
      position: DEFAULT_START,
      alpha: initialAlpha,
      rotationRadians,
    },
  })
  const subjectRef: ObjectRef = {
    id: inst.id,
    definition: { ...inst.definition },
  }

  const control = new SharedControl({ construction })
  const context = new ContextSession()
  context.set({
    schema: ARTIFACT_RUNTIME_SCHEMA,
    presentation: { source: DESCENT_SOURCE },
  })

  let runCounter = 1
  let currentRunId = `run:descent-α${initialAlpha.toFixed(2)}-${runCounter}`
  const samples: Array<Sample> = [
    {
      at: {
        schema: ARTIFACT_RUNTIME_SCHEMA,
        runId: currentRunId,
        index: '0',
        domain: 'event',
        time: '0',
        stateDigest: 'sha256:descent-initial',
      },
      state: {
        objects: [
          {
            id: inst.id,
            definition: { ...inst.definition },
            state: structuredClone(inst.state),
          },
        ],
      },
    },
  ]

  const sampleCurrent = async (overrideRunId?: string): Promise<Sample> => {
    const cur = construction.object(DESCENT_ITERATE_ID)!
    const runId = overrideRunId ?? currentRunId
    const stateDigest = await digestOf(cur.state)
    const sample: Sample = {
      at: {
        schema: ARTIFACT_RUNTIME_SCHEMA,
        runId,
        index: String(samples.length),
        domain: 'event',
        time: String((cur.state as DescentIterateState).stepCount),
        stateDigest,
      },
      state: {
        objects: [
          {
            id: cur.id,
            definition: { ...cur.definition },
            state: structuredClone(cur.state),
          },
        ],
      },
    }
    samples.push(sample)
    return sample
  }

  const energyInstrument = instrument<number>({
    id: 'quadratic-energy',
    name: 'Energy E(x, y)',
    unit: 'E',
    key: 'energy',
    subject: subjectRef,
    assumes: DESCENT_ASSUMPTION,
    read: ({ state }) => {
      const s = state as DescentIterateState
      return quadraticEnergy(s.position, s.rotationRadians)
    },
  })

  const gradNormInstrument = instrument<number>({
    id: 'quadratic-grad-norm',
    name: '‖∇E(x, y)‖',
    unit: '‖∇E‖',
    key: 'grad-norm',
    subject: subjectRef,
    assumes: DESCENT_ASSUMPTION,
    read: ({ state }) => {
      const s = state as DescentIterateState
      const g = quadraticGradient(s.position, s.rotationRadians)
      return Math.hypot(g.x, g.y)
    },
  })

  const stepsInstrument = instrument<number>({
    id: 'quadratic-steps',
    name: 'Step count',
    unit: 'steps',
    key: 'steps',
    subject: subjectRef,
    assumes: 'Exact fixed-step gradient descent',
    read: ({ state }) => (state as DescentIterateState).stepCount,
  })

  return {
    construction,
    control,
    context,
    subjectRef,
    energyInstrument,
    gradNormInstrument,
    stepsInstrument,
    sampleCurrent,
    observations: () => samples,
    bumpRun: (label) => {
      runCounter += 1
      currentRunId = label ? `run:${label}-${runCounter}` : `run:descent-${runCounter}`
      return currentRunId
    },
  }
}

/**
 * Full-bleed Scenery Gradient Descent scene on a rotated quadratic bowl.
 */
export function SceneryGradientDescentScene() {
  const ctrl = useMemo(() => createDescentController(), [])
  const palette = useDescentPalette()
  const paletteRef = useRef(palette)
  paletteRef.current = palette

  const [rev, setRev] = useState(0)
  const [playing, setPlaying] = useState(false)

  const surfaceRef = useRef<ScenerySurfaceHandle | null>(null)
  const grabRef = useRef<SceneryGrabHandleInstance | null>(null)
  const vectorRef = useRef<SceneryVectorHandleInstance | null>(null)
  const probeRef = useRef<SceneryProbeGateInstance<number> | null>(null)
  const compareRef = useRef<SceneryCompareKeepInstance<number> | null>(null)
  const redrawFieldRef = useRef<(() => void) | null>(null)

  const state = ctrl.construction.state(DESCENT_ITERATE_ID) as DescentIterateState
  const energy = quadraticEnergy(state.position, state.rotationRadians)
  const grad = quadraticGradient(state.position, state.rotationRadians)
  const gradNorm = Math.hypot(grad.x, grad.y)
  const canUndo = ctrl.construction.canUndo

  useEffect(() => {
    const unsub = ctrl.construction.subscribe(() => {
      setRev((r) => r + 1)
      void ctrl.sampleCurrent().then(() => {
        probeRef.current?.sync()
        compareRef.current?.sync()
        redrawFieldRef.current?.()
      })
    })
    return unsub
  }, [ctrl])

  useEffect(() => {
    redrawFieldRef.current?.()
    surfaceRef.current?.renderNow()
  }, [palette])

  useEffect(() => {
    if (!playing) return
    const timer = window.setInterval(() => {
      const cur = ctrl.construction.state(DESCENT_ITERATE_ID) as DescentIterateState
      const e = quadraticEnergy(cur.position, cur.rotationRadians)
      if (cur.stepCount >= 32 || e < 1e-4) {
        setPlaying(false)
        return
      }
      void ctrl.construction.dispatch('descent.step', {
        target: ctrl.subjectRef,
        args: { alpha: cur.alpha },
        entry: 'pointer',
      })
    }, 260)
    return () => window.clearInterval(timer)
  }, [ctrl, playing])

  const domainBounds = useMemo(() => new Bounds2(-5.4, -4.6, 5.4, 4.6), [])
  const dragBounds = useMemo(
    () =>
      new Bounds2(
        -DESCENT_BOUNDS_LIMIT,
        -DESCENT_BOUNDS_LIMIT,
        DESCENT_BOUNDS_LIMIT,
        DESCENT_BOUNDS_LIMIT,
      ),
    [],
  )

  const handleMount = useCallback(
    (surface: ScenerySurfaceHandle) => {
      surfaceRef.current = surface

      const fieldLayer = new Node({ pickable: false })
      const trajectoryLayer = new Node({ pickable: false })
      const handlesLayer = new Node()
      const instrumentsLayer = new Node()

      surface.root.addChild(fieldLayer)
      surface.root.addChild(trajectoryLayer)
      surface.root.addChild(handlesLayer)
      surface.root.addChild(instrumentsLayer)

      // 1. Live descent vector handle (-α ∇E): dragging tip directly tunes α along -∇E!
      const vectorHandle = createSceneryVectorHandle<
        DescentIterateState,
        { alpha: number }
      >({
        surface,
        parent: handlesLayer,
        construction: ctrl.construction,
        control: ctrl.control,
        context: ctrl.context,
        source: DESCENT_SOURCE,
        subjectId: DESCENT_ITERATE_ID,
        operation: 'descent.setAlpha',
        origin: (s) => s.position,
        readPosition: (s) => {
          const g = quadraticGradient(s.position, s.rotationRadians)
          return {
            x: s.position.x - s.alpha * g.x,
            y: s.position.y - s.alpha * g.y,
          }
        },
        mapPosition: (pt) => {
          const cur = ctrl.construction.state(DESCENT_ITERATE_ID) as DescentIterateState
          const g = quadraticGradient(cur.position, cur.rotationRadians)
          const gSq = g.x * g.x + g.y * g.y
          if (gSq < 1e-6) return new Vector2(cur.position.x, cur.position.y)
          const dx = pt.x - cur.position.x
          const dy = pt.y - cur.position.y
          const projAlpha = Math.max(0.05, Math.min(1.95, -(dx * g.x + dy * g.y) / gSq))
          return new Vector2(
            cur.position.x - projAlpha * g.x,
            cur.position.y - projAlpha * g.y,
          )
        },
        toArgs: (pt, s) => {
          const cur = s ?? (ctrl.construction.state(DESCENT_ITERATE_ID) as DescentIterateState)
          const g = quadraticGradient(cur.position, cur.rotationRadians)
          const gSq = g.x * g.x + g.y * g.y
          if (gSq < 1e-6) return { alpha: cur.alpha }
          const dx = pt.x - cur.position.x
          const dy = pt.y - cur.position.y
          const alpha = Math.max(0.05, Math.min(1.95, -(dx * g.x + dy * g.y) / gSq))
          return { alpha }
        },
        radius: 8,
        fill: paletteRef.current.gold,
        stroke: paletteRef.current.ink,
        vectorStroke: paletteRef.current.gold,
        vectorLineWidth: 2.5,
        headSize: 11,
        label: 'Step vector −α∇E',
        formatReadout: () => {
          const cur = ctrl.construction.state(DESCENT_ITERATE_ID) as DescentIterateState
          return `−α∇E (α=${cur.alpha.toFixed(2)})`
        },
      })
      vectorRef.current = vectorHandle

      // 2. Draggable current/start iterate handle (RichDragListener + Escape cancel + 1 undo)
      const grabHandle = createSceneryGrabHandle<
        DescentIterateState,
        { x: number; y: number }
      >({
        surface,
        parent: handlesLayer,
        construction: ctrl.construction,
        control: ctrl.control,
        context: ctrl.context,
        source: DESCENT_SOURCE,
        subjectId: DESCENT_ITERATE_ID,
        operation: 'descent.move',
        dragBounds,
        readPosition: (s) => s.position,
        toArgs: (pt) => ({ x: pt.x, y: pt.y }),
        radius: 13,
        fill: paletteRef.current.accent,
        stroke: '#fffdf9',
        label: 'Iterate',
        keyboardStep: 0.25,
        keyboardPrecisionStep: 0.05,
        formatReadout: (pt) => {
          const cur = ctrl.construction.state(DESCENT_ITERATE_ID) as DescentIterateState
          const e = quadraticEnergy(pt, cur.rotationRadians)
          return `(${pt.x.toFixed(2)}, ${pt.y.toFixed(2)}) · E=${e.toFixed(2)}`
        },
      })
      grabRef.current = grabHandle

      // 3. Live SceneryProbeGate for Energy E(x,y)
      const probe = createSceneryProbeGate<number>({
        surface,
        parent: instrumentsLayer,
        instrument: ctrl.energyInstrument,
        site: () => ({
          run: { observations: ctrl.observations },
          construction: ctrl.construction,
        }),
        initialPosition: { x: 2.35, y: -1.65 },
        dragBounds: new Bounds2(-4.8, -3.8, 3.8, 3.8),
        gateHalfHeight: 34,
        accent: paletteRef.current.teal,
      })
      probeRef.current = probe

      // 4. Live SceneryCompareKeep to keep trajectory/loss at one α and compare another
      const compare = createSceneryCompareKeep<number>({
        surface,
        parent: instrumentsLayer,
        subjectId: DESCENT_ITERATE_ID,
        title: 'Compare Step Size α',
        position: { x: 16, y: 16 },
        readCurrentMeasurements: () => {
          const site = {
            run: { observations: ctrl.observations },
            construction: ctrl.construction,
          }
          const e = ctrl.energyInstrument.latest(site)
          const g = ctrl.gradNormInstrument.latest(site)
          const st = ctrl.stepsInstrument.latest(site)
          return [e, g, st].filter((x): x is NonNullable<typeof x> => x !== undefined)
        },
      })
      compareRef.current = compare

      const redrawField = () => {
        if (surface.disposed) return
        const p = paletteRef.current
        const cur = ctrl.construction.state(DESCENT_ITERATE_ID) as DescentIterateState
        const { width: vw, height: vh } = surface.transform.viewport

        const isCompact = vw < 700
        const isNarrow = vw < 480
        compare.node.setScaleMagnitude(isNarrow ? 0.78 : isCompact ? 0.88 : 1)
        compare.node.setTranslation(14, isNarrow ? 58 : 16)
        probe.node.setScaleMagnitude(isNarrow ? 0.78 : isCompact ? 0.88 : 1)

        fieldLayer.removeAllChildren()
        trajectoryLayer.removeAllChildren()

        // Full-bleed ground
        fieldLayer.addChild(
          new Rectangle(0, 0, vw, vh, {
            fill: p.ground,
            pickable: false,
          }),
        )

        // Subtle background coordinate grid in world space
        const gridShape = new Shape()
        for (let k = -5; k <= 5; k++) {
          const h0 = surface.transform.modelToViewXY(-6, k)
          const h1 = surface.transform.modelToViewXY(6, k)
          gridShape.moveTo(h0.x, h0.y).lineTo(h1.x, h1.y)
          const v0 = surface.transform.modelToViewXY(k, -6)
          const v1 = surface.transform.modelToViewXY(k, 6)
          gridShape.moveTo(v0.x, v0.y).lineTo(v1.x, v1.y)
        }
        fieldLayer.addChild(
          new Path(gridShape, {
            stroke: p.isDark ? 'rgba(236, 231, 221, 0.055)' : 'rgba(27, 25, 23, 0.06)',
            lineWidth: 1,
            pickable: false,
          }),
        )

        // Crisp rotated iso-energy elliptical contours E(x, y) = ½ u² + 1/16 v² = c
        // => u = sqrt(2c) cos t, v = sqrt(16c) sin t
        const cosR = Math.cos(cur.rotationRadians)
        const sinR = Math.sin(cur.rotationRadians)
        const levels = [0.06, 0.2, 0.5, 1.0, 1.8, 3.0, 4.8, 7.2, 10.5]
        const labeledLevels = new Set([0.2, 1.0, 3.0, 7.2])

        levels.forEach((level, idx) => {
          const a = Math.sqrt(2 * level) // semi-axis along steep u
          const b = Math.sqrt(16 * level) // semi-axis along flat v
          const shape = new Shape()
          const segments = 96
          for (let i = 0; i <= segments; i++) {
            const t = (i / segments) * Math.PI * 2
            const u = a * Math.cos(t)
            const v = b * Math.sin(t)
            const wx = u * cosR - v * sinR
            const wy = u * sinR + v * cosR
            const pt = surface.transform.modelToViewXY(wx, wy)
            if (i === 0) shape.moveTo(pt.x, pt.y)
            else shape.lineTo(pt.x, pt.y)
          }
          shape.close()
          fieldLayer.addChild(
            new Path(shape, {
              stroke: idx < 3 ? p.teal : p.contour,
              opacity: idx < 3 ? 0.55 - idx * 0.08 : Math.max(0.22, 0.72 - idx * 0.055),
              lineWidth: idx === 0 ? 1.5 : 1.1,
              pickable: false,
            }),
          )

          if (labeledLevels.has(level) && !isNarrow) {
            // Place subtle contour label along positive flat axis (v = b, u = 0)
            const lx = -b * sinR
            const ly = b * cosR
            const lv = surface.transform.modelToViewXY(lx, ly)
            if (lv.x > 20 && lv.x < vw - 40 && lv.y > 40 && lv.y < vh - 100) {
              fieldLayer.addChild(
                new Text(`E=${level}`, {
                  font: `500 9.5px ${p.mono}`,
                  fill: p.muted,
                  centerX: lv.x,
                  centerY: lv.y - 8,
                  opacity: 0.75,
                  pickable: false,
                }),
              )
            }
          }
        })

        // Principal axes (λ₁ = 1 along u, λ₂ = 1/8 along v)
        const steepLen = 3.6
        const flatLen = 4.5
        const uNeg = surface.transform.modelToViewXY(-steepLen * cosR, -steepLen * sinR)
        const uPos = surface.transform.modelToViewXY(steepLen * cosR, steepLen * sinR)
        const vNeg = surface.transform.modelToViewXY(flatLen * sinR, -flatLen * cosR)
        const vPos = surface.transform.modelToViewXY(-flatLen * sinR, flatLen * cosR)

        fieldLayer.addChild(
          new Path(new Shape().moveTo(uNeg.x, uNeg.y).lineTo(uPos.x, uPos.y), {
            stroke: p.accent,
            opacity: 0.45,
            lineWidth: 1.25,
            lineDash: [5, 5],
            pickable: false,
          }),
        )
        fieldLayer.addChild(
          new Path(new Shape().moveTo(vNeg.x, vNeg.y).lineTo(vPos.x, vPos.y), {
            stroke: p.axis,
            lineWidth: 1.25,
            lineDash: [5, 5],
            pickable: false,
          }),
        )

        fieldLayer.addChild(
          new Text('steep λ₁ = 1', {
            font: `600 10.5px ${p.mono}`,
            fill: p.accent,
            left: uPos.x + 6,
            centerY: uPos.y,
            opacity: 0.85,
            pickable: false,
          }),
        )
        fieldLayer.addChild(
          new Text('flat λ₂ = 1/8', {
            font: `600 10.5px ${p.mono}`,
            fill: p.teal,
            left: vPos.x + 6,
            centerY: vPos.y,
            opacity: 0.85,
            pickable: false,
          }),
        )

        // Minimum marker at origin (0, 0)
        const originView = surface.transform.modelToViewXY(0, 0)
        fieldLayer.addChild(
          new Circle(5, {
            x: originView.x,
            y: originView.y,
            fill: p.teal,
            stroke: p.ground,
            lineWidth: 2,
            pickable: false,
          }),
        )
        fieldLayer.addChild(
          new Text('min (0, 0)', {
            font: `600 10px ${p.mono}`,
            fill: p.teal,
            left: originView.x + 10,
            top: originView.y + 6,
            opacity: 0.82,
            pickable: false,
          }),
        )

        // Trajectory polyline Path from start to current point
        if (cur.trajectory.length > 0) {
          const trajShape = new Shape()
          cur.trajectory.forEach((pt, i) => {
            const v = surface.transform.modelToViewXY(pt.x, pt.y)
            if (i === 0) trajShape.moveTo(v.x, v.y)
            else trajShape.lineTo(v.x, v.y)
          })
          trajectoryLayer.addChild(
            new Path(trajShape, {
              stroke: p.accent,
              lineWidth: 2.4,
              lineCap: 'round',
              lineJoin: 'round',
              opacity: 0.9,
              pickable: false,
            }),
          )

          // Start ring
          const startV = surface.transform.modelToViewXY(
            cur.trajectory[0]!.x,
            cur.trajectory[0]!.y,
          )
          trajectoryLayer.addChild(
            new Circle(7, {
              x: startV.x,
              y: startV.y,
              fill: p.ground,
              stroke: p.accent,
              lineWidth: 2,
              pickable: false,
            }),
          )

          // Intermediate step markers
          cur.trajectory.forEach((pt, idx) => {
            if (idx === 0 || idx === cur.trajectory.length - 1) return
            const v = surface.transform.modelToViewXY(pt.x, pt.y)
            trajectoryLayer.addChild(
              new Circle(3.2, {
                x: v.x,
                y: v.y,
                fill: p.accent,
                opacity: 0.72,
                pickable: false,
              }),
            )
          })
        }

        // Subtle top-center live mathematical readout
        const curE = quadraticEnergy(cur.position, cur.rotationRadians)
        const curG = quadraticGradient(cur.position, cur.rotationRadians)
        const gMag = Math.hypot(curG.x, curG.y)
        const summary = `E = ${curE.toFixed(3)}   ·   ‖∇E‖ = ${gMag.toFixed(3)}   ·   α = ${cur.alpha.toFixed(2)}   ·   Step ${cur.stepCount}`
        trajectoryLayer.addChild(
          new Text(summary, {
            font: `600 ${isNarrow ? 10 : 11}px ${p.mono}`,
            fill: p.ink,
            centerX: vw / 2,
            top: isNarrow ? 154 : 20,
            opacity: 0.9,
            pickable: false,
          }),
        )

        surface.renderNow()
      }

      redrawFieldRef.current = redrawField
      const unsubTransform = surface.transform.subscribe(redrawField)
      redrawField()

      return () => {
        unsubTransform()
        redrawFieldRef.current = null
        compare.dispose()
        probe.dispose()
        grabHandle.dispose()
        vectorHandle.dispose()
        compareRef.current = null
        probeRef.current = null
        grabRef.current = null
        vectorRef.current = null
        surfaceRef.current = null
      }
    },
    [ctrl, dragBounds],
  )

  const stepWithAlpha = useCallback(
    (alpha: number) => {
      setPlaying(false)
      const cur = ctrl.construction.state(DESCENT_ITERATE_ID) as DescentIterateState
      if (Math.abs(cur.alpha - alpha) > 1e-6) {
        ctrl.bumpRun(`α${alpha.toFixed(2)}`)
      }
      void ctrl.construction.dispatch('descent.step', {
        target: ctrl.subjectRef,
        args: { alpha },
        entry: 'pointer',
      })
    },
    [ctrl],
  )

  const onReset = useCallback(() => {
    setPlaying(false)
    ctrl.bumpRun('reset')
    void ctrl.construction.dispatch('descent.reset', {
      target: ctrl.subjectRef,
      args: {},
      entry: 'pointer',
    })
  }, [ctrl])

  const onUndo = useCallback(() => {
    setPlaying(false)
    ctrl.construction.undo()
  }, [ctrl])

  const pillStyle: React.CSSProperties = {
    border: `1px solid ${palette.border}`,
    background: palette.surfaceAlpha,
    color: palette.ink,
    backdropFilter: 'blur(12px)',
    WebkitBackdropFilter: 'blur(12px)',
    borderRadius: 999,
    padding: '6px 12px',
    fontSize: 12,
    fontWeight: 600,
    fontFamily: palette.sans,
    cursor: 'pointer',
    lineHeight: 1.2,
    whiteSpace: 'nowrap',
  }

  return (
    <div
      data-story-scene="scenery-gradient-descent"
      data-revision={rev}
      data-energy={energy.toFixed(4)}
      data-grad-norm={gradNorm.toFixed(4)}
      data-alpha={state.alpha.toFixed(2)}
      data-steps={state.stepCount}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        background: palette.ground,
        overflow: 'hidden',
      }}
    >
      <ScenerySurface
        artifactId="art:scenery-gradient-descent"
        domainBounds={domainBounds}
        padding={28}
        backgroundColor="transparent"
        onMount={handleMount}
      />

      {/* Discrete crisp pill actions in the top-right safe corner (ZERO sliders) */}
      <div
        data-scenery-actions="gradient-descent"
        style={{
          position: 'absolute',
          top: 14,
          right: 14,
          zIndex: 10,
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'flex-end',
          gap: 6,
          maxWidth: 'min(92vw, 520px)',
        }}
      >
        <button
          type="button"
          style={pillStyle}
          onClick={() => stepWithAlpha(0.35)}
        >
          Step α=0.35
        </button>
        <button
          type="button"
          style={pillStyle}
          onClick={() => stepWithAlpha(1.6)}
        >
          Step α=1.6
        </button>
        <button
          type="button"
          style={{
            ...pillStyle,
            background: playing ? palette.teal : palette.accent,
            color: '#fffdf9',
            borderColor: playing ? palette.teal : palette.accent,
          }}
          onClick={() => setPlaying((p) => !p)}
        >
          {playing ? 'Pause' : 'Play'}
        </button>
        <button type="button" style={pillStyle} onClick={onReset}>
          Reset
        </button>
        <button
          type="button"
          disabled={!canUndo}
          style={{
            ...pillStyle,
            opacity: canUndo ? 1 : 0.45,
            cursor: canUndo ? 'pointer' : 'not-allowed',
          }}
          onClick={onUndo}
        >
          Undo
        </button>
      </div>
    </div>
  )
}
