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
  createSceneryActionBar,
  createSceneryCompareKeep,
  createSceneryGrabHandle,
  createSceneryProbeGate,
  createSceneryVectorHandle,
  sceneryBreakpoint,
} from '@theorem/scenery'
import type {
  SceneryActionBarInstance,
  SceneryActionSpec,
  SceneryCompareKeepInstance,
  SceneryGrabHandleInstance,
  SceneryProbeGateInstance,
  SceneryRect,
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
  contourMajor: string
  contourMinor: string
  axisSteep: string
  axisFlat: string
  labelPillFill: string
  labelPillStroke: string
  trajectoryHalo: string
  trajectoryStroke: string
  minRing: string
  minCore: string
  elevationBands: ReadonlyArray<{ level: number; fill: string }>
  grid: string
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

  const ink = token('--ink') || (isDark ? '#f1f5f9' : '#0f172a')
  const muted = token('--ink-muted') || (isDark ? '#94a3b8' : '#334155')
  const mono = token('--font-mono') || 'ui-monospace, SFMono-Regular, Menlo, monospace'
  const sans = token('--font-sans') || 'ui-sans-serif, system-ui, -apple-system, sans-serif'

  if (isDark) {
    return {
      isDark: true,
      ground: '#0e141d',
      surfaceAlpha: 'rgba(15, 23, 42, 0.88)',
      ink,
      muted,
      accent: '#f97316',
      teal: '#38bdf8',
      gold: '#fbbf24',
      contourMajor: 'rgba(147, 197, 253, 0.56)',
      contourMinor: 'rgba(147, 197, 253, 0.28)',
      axisSteep: 'rgba(251, 146, 60, 0.65)',
      axisFlat: 'rgba(56, 189, 248, 0.62)',
      labelPillFill: 'rgba(15, 23, 42, 0.82)',
      labelPillStroke: 'rgba(148, 163, 184, 0.28)',
      trajectoryHalo: 'rgba(255, 237, 213, 0.26)',
      trajectoryStroke: '#fb923c',
      minRing: '#e0f2fe',
      minCore: '#0ea5e9',
      elevationBands: [
        { level: 18.0, fill: '#121a28' },
        { level: 12.0, fill: '#152032' },
        { level: 7.8, fill: '#182840' },
        { level: 4.8, fill: '#1b3250' },
        { level: 2.8, fill: '#1e3e64' },
        { level: 1.6, fill: '#204b79' },
        { level: 0.85, fill: '#215b8c' },
        { level: 0.4, fill: '#216e9c' },
        { level: 0.16, fill: '#2383a8' },
        { level: 0.045, fill: '#2da0b6' },
      ],
      grid: 'rgba(148, 163, 184, 0.08)',
      border: 'rgba(148, 163, 184, 0.22)',
      mono,
      sans,
    }
  }

  return {
    isDark: false,
    ground: '#edf4fc',
    surfaceAlpha: 'rgba(255, 255, 255, 0.92)',
    ink,
    muted,
    accent: '#c83e22',
    teal: '#1d4ed8',
    gold: '#d97706',
    contourMajor: 'rgba(30, 58, 109, 0.58)',
    contourMinor: 'rgba(30, 58, 109, 0.32)',
    axisSteep: 'rgba(185, 28, 28, 0.62)',
    axisFlat: 'rgba(15, 76, 129, 0.62)',
    labelPillFill: 'rgba(255, 255, 255, 0.88)',
    labelPillStroke: 'rgba(30, 58, 109, 0.22)',
    trajectoryHalo: 'rgba(255, 253, 249, 0.92)',
    trajectoryStroke: '#c83e22',
    minRing: '#f0f9ff',
    minCore: '#0f2d59',
    elevationBands: [
      { level: 18.0, fill: '#e5effa' },
      { level: 12.0, fill: '#dce9f7' },
      { level: 7.8, fill: '#c8ddf4' },
      { level: 4.8, fill: '#b7d2ee' },
      { level: 2.8, fill: '#9fc3e8' },
      { level: 1.6, fill: '#88b4e2' },
      { level: 0.85, fill: '#689cd4' },
      { level: 0.4, fill: '#4b83c4' },
      { level: 0.16, fill: '#2f65aa' },
      { level: 0.045, fill: '#1e4d8c' },
    ],
    grid: 'rgba(30, 58, 109, 0.085)',
    border: 'rgba(30, 58, 109, 0.18)',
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
    name: 'Loss',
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

const STEP_SIZE_PRESETS: ReadonlyArray<{ alpha: number; label: string; hint: string }> = [
  { alpha: 0.08, label: 'η = 0.08', hint: 'slow creep' },
  { alpha: 0.22, label: 'η = 0.22', hint: 'smooth' },
  { alpha: 0.55, label: 'η = 0.55', hint: 'fast' },
  { alpha: 1.15, label: 'η = 1.15', hint: 'oscillate' },
]

function padRect(rect: SceneryRect, margin: number): SceneryRect {
  return {
    x: rect.x - margin,
    y: rect.y - margin,
    width: rect.width + margin * 2,
    height: rect.height + margin * 2,
  }
}

function addLabelPill(
  layer: Node,
  text: string,
  centerX: number,
  centerY: number,
  textColor: string,
  palette: DescentPalette,
) {
  const lbl = new Text(text, {
    font: `600 12px ${palette.mono}`,
    fill: textColor,
    pickable: false,
  })
  const padX = 7
  const padY = 3
  const w = Math.ceil(lbl.width) + padX * 2
  const h = Math.ceil(lbl.height) + padY * 2
  const bg = new Rectangle(0, 0, w, h, 6, 6, {
    fill: palette.labelPillFill,
    stroke: palette.labelPillStroke,
    lineWidth: 1,
    pickable: false,
  })
  lbl.centerX = w / 2
  lbl.centerY = h / 2
  layer.addChild(
    new Node({
      children: [bg, lbl],
      x: Math.round(centerX - w / 2),
      y: Math.round(centerY - h / 2),
      pickable: false,
    }),
  )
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
  const playingRef = useRef(playing)
  playingRef.current = playing

  const surfaceRef = useRef<ScenerySurfaceHandle | null>(null)
  const grabRef = useRef<SceneryGrabHandleInstance | null>(null)
  const vectorRef = useRef<SceneryVectorHandleInstance | null>(null)
  const probeRef = useRef<SceneryProbeGateInstance<number> | null>(null)
  const compareRef = useRef<SceneryCompareKeepInstance<number> | null>(null)
  const actionBarRef = useRef<SceneryActionBarInstance | null>(null)
  const redrawFieldRef = useRef<(() => void) | null>(null)
  const syncActionBarRef = useRef<(() => void) | null>(null)

  const state = ctrl.construction.state(DESCENT_ITERATE_ID) as DescentIterateState
  const energy = quadraticEnergy(state.position, state.rotationRadians)
  const grad = quadraticGradient(state.position, state.rotationRadians)
  const gradNorm = Math.hypot(grad.x, grad.y)

  useEffect(() => {
    const unsub = ctrl.construction.subscribe(() => {
      setRev((r) => r + 1)
      syncActionBarRef.current?.()
      void ctrl.sampleCurrent().then(() => {
        probeRef.current?.sync()
        compareRef.current?.sync()
        redrawFieldRef.current?.()
        syncActionBarRef.current?.()
      })
    })
    return unsub
  }, [ctrl])

  useEffect(() => {
    syncActionBarRef.current?.()
  }, [playing])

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

  const onStepCurrent = useCallback(() => {
    setPlaying(false)
    const cur = ctrl.construction.state(DESCENT_ITERATE_ID) as DescentIterateState
    void ctrl.construction.dispatch('descent.step', {
      target: ctrl.subjectRef,
      args: { alpha: cur.alpha },
      entry: 'pointer',
    })
  }, [ctrl])

  const onApplyPresetAlpha = useCallback(
    (alpha: number) => {
      setPlaying(false)
      const cur = ctrl.construction.state(DESCENT_ITERATE_ID) as DescentIterateState
      if (Math.abs(cur.alpha - alpha) > 1e-6) {
        ctrl.bumpRun(`η${alpha.toFixed(2)}`)
      }
      void ctrl.construction.dispatch('descent.setAlpha', {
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

  const onToggleRun = useCallback(() => {
    setPlaying((prev) => !prev)
  }, [])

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

      let lastFitKey = ''

      const focusBoundsForViewport = (vw: number): Bounds2 => {
        const bp = sceneryBreakpoint(vw)
        if (bp === 'desktop') return new Bounds2(-3.5, -2.9, 3.7, 3.6)
        if (bp === 'tablet') return new Bounds2(-3.0, -2.6, 3.4, 3.55)
        return new Bounds2(-2.5, -2.2, 3.0, 3.55)
      }

      const basinSubjectRect = (): SceneryRect => {
        const focus = focusBoundsForViewport(surface.transform.viewport.width)
        const tl = surface.transform.modelToViewXY(focus.minX, focus.maxY)
        const br = surface.transform.modelToViewXY(focus.maxX, focus.minY)
        const x = Math.min(tl.x, br.x)
        const y = Math.min(tl.y, br.y)
        return {
          x: Math.round(x),
          y: Math.round(y),
          width: Math.max(1, Math.round(Math.abs(br.x - tl.x))),
          height: Math.max(1, Math.round(Math.abs(br.y - tl.y))),
        }
      }

      const activeHandleRect = (): SceneryRect => {
        const cur = ctrl.construction.state(DESCENT_ITERATE_ID) as DescentIterateState
        const g = quadraticGradient(cur.position, cur.rotationRadians)
        const tip = {
          x: cur.position.x - cur.alpha * g.x,
          y: cur.position.y - cur.alpha * g.y,
        }
        const pts = [
          surface.transform.modelToViewXY(cur.position.x, cur.position.y),
          surface.transform.modelToViewXY(tip.x, tip.y),
          surface.transform.modelToViewXY(0, 0),
        ]
        let minX = Number.POSITIVE_INFINITY
        let minY = Number.POSITIVE_INFINITY
        let maxX = Number.NEGATIVE_INFINITY
        let maxY = Number.NEGATIVE_INFINITY
        for (const pt of pts) {
          minX = Math.min(minX, pt.x)
          minY = Math.min(minY, pt.y)
          maxX = Math.max(maxX, pt.x)
          maxY = Math.max(maxY, pt.y)
        }
        return padRect(
          {
            x: Math.round(minX),
            y: Math.round(minY),
            width: Math.max(24, Math.round(maxX - minX)),
            height: Math.max(24, Math.round(maxY - minY)),
          },
          22,
        )
      }

      const applyFraming = (force = false): boolean => {
        if (surface.disposed) return false
        const { width: vw, height: vh } = surface.transform.viewport
        const exSig = surface.exclusions
          .map((r) => `${r.x},${r.y},${r.width},${r.height}`)
          .join(';')
        const nextKey = `${vw}x${vh}|${exSig}`
        if (!force && nextKey === lastFitKey) return false
        lastFitKey = nextKey

        const bp = sceneryBreakpoint(vw)
        const focus = focusBoundsForViewport(vw)

        if (bp === 'desktop') {
          surface.transform.fitSubject(focus, {
            padding: 14,
            exclusions: surface.exclusions,
            insetLeft: 32,
            insetRight: 32,
            insetTop: 58,
            insetBottom: 86,
          })
        } else if (bp === 'tablet') {
          surface.transform.fitSubject(focus, {
            padding: 14,
            exclusions: surface.exclusions,
            insetLeft: 24,
            insetRight: 24,
            insetTop: 174,
            insetBottom: 192,
          })
        } else {
          // Phone (< 600px): top band clears expanded single tool (170px); `exclusions` already trims composer, so `insetBottom` reserves compact sibling + action bar
          surface.transform.fitSubject(focus, {
            padding: 8,
            exclusions: surface.exclusions,
            insetLeft: 10,
            insetRight: 10,
            insetTop: 174,
            insetBottom: 124,
          })
        }
        return true
      }

      applyFraming(true)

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
        radius: 9,
        fill: paletteRef.current.gold,
        stroke: paletteRef.current.isDark ? '#0f172a' : '#1e293b',
        vectorStroke: paletteRef.current.gold,
        vectorLineWidth: 3,
        headSize: 12,
        label: 'Step vector −α∇E',
        formatReadout: () => {
          const cur = ctrl.construction.state(DESCENT_ITERATE_ID) as DescentIterateState
          return `−α∇E (η=${cur.alpha.toFixed(2)})`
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
        stroke: '#ffffff',
        label: 'Iterate',
        keyboardStep: 0.25,
        keyboardPrecisionStep: 0.05,
        formatReadout: (pt) => {
          const cur = ctrl.construction.state(DESCENT_ITERATE_ID) as DescentIterateState
          const e = quadraticEnergy(pt, cur.rotationRadians)
          return `(${pt.x.toFixed(2)}, ${pt.y.toFixed(2)}) · L=${e.toFixed(2)}`
        },
      })
      grabRef.current = grabHandle

      // Forward-declared handles so avoidRects closures reference siblings cleanly
      let probeHandle: SceneryProbeGateInstance<number> | null = null
      let compareHandle: SceneryCompareKeepInstance<number> | null = null
      let actionBarHandle: SceneryActionBarInstance | null = null

      const buildActionBarSpec = () => {
        const vw = surface.transform.viewport.width
        const isPhone = sceneryBreakpoint(vw) === 'phone'
        const isRunning = playingRef.current
        const cur = ctrl.construction.state(DESCENT_ITERATE_ID) as DescentIterateState

        const secondary: Array<SceneryActionSpec> = [
          {
            id: 'step',
            label: 'Step',
            accessibleName: `Take one gradient descent step with η=${cur.alpha.toFixed(2)}`,
            emphasis: 'secondary',
            icon: 'step',
            visible: !isRunning,
            onPress: onStepCurrent,
          },
        ]
        if (!isPhone && cur.stepCount > 0) {
          secondary.push({
            id: 'reset',
            label: 'Reset',
            accessibleName: 'Reset iterate back to starting point',
            emphasis: 'ghost',
            icon: 'reset',
            onPress: onReset,
          })
        }

        const presetItems: Array<SceneryActionSpec> = STEP_SIZE_PRESETS.map(
          (preset) => {
            const active = Math.abs(cur.alpha - preset.alpha) < 0.015
            return {
              id: `preset-${preset.alpha}`,
              label: `${preset.label} · ${preset.hint}`,
              accessibleName: `Set step size ${preset.label} (${preset.hint})`,
              emphasis: active ? 'primary' : 'secondary',
              icon: active ? 'check' : null,
              onPress: () => onApplyPresetAlpha(preset.alpha),
            }
          },
        )
        presetItems.push(
          {
            id: 'reset-menu',
            label: 'Reset Trajectory',
            accessibleName: 'Reset iterate back to starting point',
            emphasis: 'ghost',
            icon: 'reset',
            onPress: onReset,
          },
          {
            id: 'fit-view',
            label: 'Fit View',
            accessibleName: 'Reframe the gradient descent basin',
            emphasis: 'ghost',
            icon: 'reset',
            onPress: () => applyFraming(true),
          },
        )

        return {
          primary: {
            id: 'run-pause',
            label: isRunning ? 'Pause' : 'Run',
            accessibleName: isRunning
              ? 'Pause continuous gradient descent'
              : 'Run continuous gradient descent',
            emphasis: 'primary' as const,
            icon: isRunning ? ('pause' as const) : ('play' as const),
            onPress: onToggleRun,
          },
          secondary,
          undo: {
            visible: true,
            enabled: ctrl.construction.canUndo,
            label: isPhone ? '' : 'Undo',
            onUndo,
          },
          disclosure: {
            label: 'Presets',
            accessibleName: 'Step size presets and view options',
            items: presetItems,
          },
        }
      }

      // 3. Shared contextual action bar anchored cleanly above composer / below basin
      const actionBar = createSceneryActionBar({
        surface,
        parent: instrumentsLayer,
        subjectId: DESCENT_ITERATE_ID,
        accessibleName: 'Gradient descent actions',
        ...buildActionBarSpec(),
        preferredAnchor: 'subject-below',
        subjectRect: basinSubjectRect,
        avoidRects: () => [activeHandleRect()],
      })
      actionBarHandle = actionBar
      actionBarRef.current = actionBar

      // 4. Compact-by-default Loss Probe with exclusion + obstacle avoidance
      const probe = createSceneryProbeGate<number>({
        surface,
        parent: instrumentsLayer,
        instrument: ctrl.energyInstrument,
        site: () => ({
          run: { observations: ctrl.observations },
          construction: ctrl.construction,
        }),
        initialPosition: { x: 2.1, y: -1.45 },
        dragBounds: new Bounds2(-3.8, -3.2, 3.6, 3.2),
        initiallyExpanded: false,
        preferredAnchor: 'top-end',
        avoidRects: () => {
          const boxes: Array<SceneryRect> = [
            activeHandleRect(),
            ...(sceneryBreakpoint(surface.transform.viewport.width) === 'phone' ? [basinSubjectRect()] : []),
          ]
          if (actionBarHandle) boxes.push(padRect(actionBarHandle.boundsRect(), 6))
          if (compareHandle) boxes.push(padRect(compareHandle.boundsRect(), 6))
          return boxes
        },
        gateHalfHeight: 26,
        accent: paletteRef.current.teal,
      })
      probeHandle = probe
      probeRef.current = probe

      // 5. Keep-first SceneryCompareKeep with exclusion + obstacle avoidance
      const compare = createSceneryCompareKeep<number>({
        surface,
        parent: instrumentsLayer,
        subjectId: DESCENT_ITERATE_ID,
        title: 'Compare Step Size η',
        initiallyExpanded: false,
        preferredAnchor: 'top-start',
        avoidRects: () => {
          const boxes: Array<SceneryRect> = [
            activeHandleRect(),
            ...(sceneryBreakpoint(surface.transform.viewport.width) === 'phone' ? [basinSubjectRect()] : []),
          ]
          if (actionBarHandle) boxes.push(padRect(actionBarHandle.boundsRect(), 6))
          if (probeHandle) boxes.push(padRect(probeHandle.boundsRect(), 6))
          return boxes
        },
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
      compareHandle = compare
      compareRef.current = compare

      // Re-coordinate sibling overlay placement whenever Probe or Compare expands/collapses.
      // On narrow phones (< 600px), keep only one expanded tool open at a time so the landscape stays clear.
      const onCompareExpandChange = (expanded: boolean) => {
        if (surface.disposed) return
        if (expanded && sceneryBreakpoint(surface.transform.viewport.width) === 'phone' && probe.expandedProperty.value) {
          probe.setExpanded(false)
        }
        probe.sync()
        actionBar.sync()
      }
      const onProbeExpandChange = (expanded: boolean) => {
        if (surface.disposed) return
        if (expanded && sceneryBreakpoint(surface.transform.viewport.width) === 'phone' && compare.expandedProperty.value) {
          compare.setExpanded(false)
        }
        compare.sync()
        actionBar.sync()
      }
      compare.expandedProperty.lazyLink(onCompareExpandChange)
      probe.expandedProperty.lazyLink(onProbeExpandChange)

      const syncActionBar = () => {
        if (surface.disposed) return
        actionBar.update(buildActionBarSpec())
      }
      syncActionBarRef.current = syncActionBar

      const buildEllipseShape = (
        level: number,
        cosR: number,
        sinR: number,
      ): Shape => {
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
        return shape
      }

      const redrawField = () => {
        if (surface.disposed) return
        const p = paletteRef.current
        const cur = ctrl.construction.state(DESCENT_ITERATE_ID) as DescentIterateState
        const { width: vw, height: vh } = surface.transform.viewport
        const bp = sceneryBreakpoint(vw)
        const isPhone = bp === 'phone'

        // Never shrink controls via scale transforms
        compare.node.setScaleMagnitude(1)
        probe.node.setScaleMagnitude(1)
        actionBar.node.setScaleMagnitude(1)

        fieldLayer.removeAllChildren()
        trajectoryLayer.removeAllChildren()

        // 1. Full-bleed atmospheric ground behind the floating composer
        fieldLayer.addChild(
          new Rectangle(0, 0, vw, vh, {
            fill: p.ground,
            pickable: false,
          }),
        )

        // 2. Multi-band oceanic/slate topographic elevation shading + crisp iso-contours
        const cosR = Math.cos(cur.rotationRadians)
        const sinR = Math.sin(cur.rotationRadians)
        const majorLevels = new Set([0.16, 0.4, 1.6, 4.8, 12.0])
        const labeledLevels = new Set([0.4, 1.6, 4.8])

        p.elevationBands.forEach(({ level, fill }) => {
          const shape = buildEllipseShape(level, cosR, sinR)
          const isMajor = majorLevels.has(level)
          fieldLayer.addChild(
            new Path(shape, {
              fill,
              stroke: isMajor ? p.contourMajor : p.contourMinor,
              lineWidth: isMajor ? 1.45 : 1.0,
              pickable: false,
            }),
          )
        })

        // 3. Subtle coordinate grid drawn cleanly over the elevation wash
        const gridShape = new Shape()
        for (let k = -8; k <= 8; k++) {
          const h0 = surface.transform.modelToViewXY(-9, k)
          const h1 = surface.transform.modelToViewXY(9, k)
          gridShape.moveTo(h0.x, h0.y).lineTo(h1.x, h1.y)
          const v0 = surface.transform.modelToViewXY(k, -9)
          const v1 = surface.transform.modelToViewXY(k, 9)
          gridShape.moveTo(v0.x, v0.y).lineTo(v1.x, v1.y)
        }
        fieldLayer.addChild(
          new Path(gridShape, {
            stroke: p.grid,
            lineWidth: 1,
            pickable: false,
          }),
        )

        // Contour level labels along positive flat valley axis (where clear of chrome)
        if (!isPhone) {
          for (const level of labeledLevels) {
            const b = Math.sqrt(16 * level)
            const lx = -b * sinR
            const ly = b * cosR
            const lv = surface.transform.modelToViewXY(lx, ly)
            if (lv.x > 48 && lv.x < vw - 56 && lv.y > 76 && lv.y < vh - 160) {
              addLabelPill(
                fieldLayer,
                `L=${level}`,
                lv.x,
                lv.y - 10,
                p.muted,
                p,
              )
            }
          }
        }

        // 4. Principal curvature axes (steep λ₁ = 1 along u, flat λ₂ = 1/8 along v)
        const steepLen = 3.2
        const flatLen = 4.2
        const uNeg = surface.transform.modelToViewXY(-steepLen * cosR, -steepLen * sinR)
        const uPos = surface.transform.modelToViewXY(steepLen * cosR, steepLen * sinR)
        const vNeg = surface.transform.modelToViewXY(flatLen * sinR, -flatLen * cosR)
        const vPos = surface.transform.modelToViewXY(-flatLen * sinR, flatLen * cosR)

        fieldLayer.addChild(
          new Path(new Shape().moveTo(uNeg.x, uNeg.y).lineTo(uPos.x, uPos.y), {
            stroke: p.axisSteep,
            lineWidth: 1.5,
            lineDash: [6, 5],
            pickable: false,
          }),
        )
        fieldLayer.addChild(
          new Path(new Shape().moveTo(vNeg.x, vNeg.y).lineTo(vPos.x, vPos.y), {
            stroke: p.axisFlat,
            lineWidth: 1.5,
            lineDash: [6, 5],
            pickable: false,
          }),
        )

        if (!isPhone) {
          if (uPos.x > 64 && uPos.x < vw - 90 && uPos.y > 76 && uPos.y < vh - 140) {
            addLabelPill(
              fieldLayer,
              'steep λ₁=1',
              uPos.x + 12,
              uPos.y,
              p.accent,
              p,
            )
          }
          if (vPos.x > 64 && vPos.x < vw - 90 && vPos.y > 76 && vPos.y < vh - 140) {
            addLabelPill(
              fieldLayer,
              'flat λ₂=1/8',
              vPos.x + 12,
              vPos.y,
              p.teal,
              p,
            )
          }
        }

        // 5. Minimum valley emphasis at origin (0, 0)
        const originView = surface.transform.modelToViewXY(0, 0)
        fieldLayer.addChild(
          new Circle(11, {
            x: originView.x,
            y: originView.y,
            fill: null,
            stroke: p.minRing,
            opacity: 0.72,
            lineWidth: 1.75,
            pickable: false,
          }),
        )
        fieldLayer.addChild(
          new Circle(5.5, {
            x: originView.x,
            y: originView.y,
            fill: p.minRing,
            stroke: p.minCore,
            lineWidth: 2.25,
            pickable: false,
          }),
        )
        addLabelPill(
          fieldLayer,
          'min (0, 0)',
          originView.x + 54,
          originView.y + 18,
          p.ink,
          p,
        )

        // 6. High-contrast trajectory ribbon with luminous halo
        if (cur.trajectory.length > 0) {
          const trajShape = new Shape()
          cur.trajectory.forEach((pt, i) => {
            const v = surface.transform.modelToViewXY(pt.x, pt.y)
            if (i === 0) trajShape.moveTo(v.x, v.y)
            else trajShape.lineTo(v.x, v.y)
          })
          // Luminous halo underneath
          trajectoryLayer.addChild(
            new Path(trajShape, {
              stroke: p.trajectoryHalo,
              lineWidth: 6.5,
              lineCap: 'round',
              lineJoin: 'round',
              pickable: false,
            }),
          )
          // Crisp foreground descent trajectory ribbon
          trajectoryLayer.addChild(
            new Path(trajShape, {
              stroke: p.trajectoryStroke,
              lineWidth: 3,
              lineCap: 'round',
              lineJoin: 'round',
              pickable: false,
            }),
          )

          // Start marker ring
          const startV = surface.transform.modelToViewXY(
            cur.trajectory[0]!.x,
            cur.trajectory[0]!.y,
          )
          trajectoryLayer.addChild(
            new Circle(7.5, {
              x: startV.x,
              y: startV.y,
              fill: '#ffffff',
              stroke: p.trajectoryStroke,
              lineWidth: 2.5,
              pickable: false,
            }),
          )

          // Intermediate step dots
          cur.trajectory.forEach((pt, idx) => {
            if (idx === 0 || idx === cur.trajectory.length - 1) return
            const v = surface.transform.modelToViewXY(pt.x, pt.y)
            trajectoryLayer.addChild(
              new Circle(4, {
                x: v.x,
                y: v.y,
                fill: p.trajectoryStroke,
                stroke: p.trajectoryHalo,
                lineWidth: 1.5,
                pickable: false,
              }),
            )
          })
        }

        // 7. Crisp screen-sized telemetry pill centered at top on desktop/tablet
        if (!isPhone) {
          const curG = quadraticGradient(cur.position, cur.rotationRadians)
          const gMag = Math.hypot(curG.x, curG.y)
          const summary = `‖∇L‖ = ${gMag.toFixed(2)}  ·  η = ${cur.alpha.toFixed(2)}  ·  Step ${cur.stepCount}`
          addLabelPill(trajectoryLayer, summary, vw / 2, 32, p.ink, p)
        }

        // Re-sync overlays cleanly against updated subject & exclusions
        actionBar.sync()
        compare.sync()
        probe.sync()
        surface.renderNow()
      }

      redrawFieldRef.current = redrawField

      const handleTransformOrExclusionChange = () => {
        if (applyFraming(false)) return
        syncActionBar()
        redrawField()
      }

      const unsubTransform = surface.transform.subscribe(
        handleTransformOrExclusionChange,
      )
      const unsubExclusions = surface.subscribeExclusions(
        handleTransformOrExclusionChange,
      )

      redrawField()

      // Expose read-only diagnostic metrics hook for automated framing/collision verification
      const metricsGetter = () => {
        const cur = ctrl.construction.state(DESCENT_ITERATE_ID) as DescentIterateState
        return {
          scene: 'scenery-gradient-descent',
          viewport: surface.transform.viewport,
          breakpoint: sceneryBreakpoint(surface.transform.viewport.width),
          subjectRect: basinSubjectRect(),
          activeHandleRect: activeHandleRect(),
          cellWidthPx: null,
          memoriesRect: null,
          actionBarRect: actionBar.boundsRect(),
          probeRect: probe.boundsRect(),
          compareRect: compare.boundsRect(),
          exclusions: surface.exclusions,
          composerRect: surface.composerRect,
          constructionRevision: ctrl.construction.revision,
          canUndo: ctrl.construction.canUndo,
          isExpandedProbe: probe.expandedProperty.value,
          isExpandedCompare: compare.expandedProperty.value,
          isDisclosureOpen: actionBar.disclosureOpenProperty.value,
          alpha: cur.alpha,
          stepCount: cur.stepCount,
          playing: playingRef.current,
          scaleFactors: {
            actionBar: actionBar.node.getScaleVector().x,
            probe: probe.node.getScaleVector().x,
            compare: compare.node.getScaleVector().x,
          },
        }
      }
      if (typeof window !== 'undefined') {
        Object.defineProperty(window, '__theoremStoryMetrics', {
          configurable: true,
          enumerable: false,
          get: metricsGetter,
        })
      }

      return () => {
        if (typeof window !== 'undefined') {
          delete (window as unknown as Record<string, unknown>).__theoremStoryMetrics
        }
        unsubTransform()
        unsubExclusions()
        redrawFieldRef.current = null
        syncActionBarRef.current = null
        compare.expandedProperty.unlink(onCompareExpandChange)
        probe.expandedProperty.unlink(onProbeExpandChange)
        compare.dispose()
        probe.dispose()
        actionBar.dispose()
        grabHandle.dispose()
        vectorHandle.dispose()
        compareRef.current = null
        probeRef.current = null
        actionBarRef.current = null
        grabRef.current = null
        vectorRef.current = null
        surfaceRef.current = null
      }
    },
    [
      ctrl,
      dragBounds,
      onApplyPresetAlpha,
      onReset,
      onStepCurrent,
      onToggleRun,
      onUndo,
    ],
  )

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
        padding={14}
        backgroundColor="transparent"
        onMount={handleMount}
      />
    </div>
  )
}
