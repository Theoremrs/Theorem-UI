/**
 * Comprehensive SceneryStack 1.1 Acceptance & Multi-View Live Workbench.
 *
 * Reads URL search params:
 *   ?fixture=quadratic-point|constrained-pendulum|paint-field|editable-construction|primitives
 *   &alpha=<number>&rotation=<radians>&cameraRotation=<radians>
 *   &theme=light|dark&surface=focused|panel|inline&views=scene,table
 *
 * Uses ONLY public `@theorem/scenery`, `scenerystack/*`, `@theorem/sdk`, and
 * `@theorem/runtime` APIs. ZERO slider widgets; real Scenery Display DOM receives
 * all pointer and keyboard input directly.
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
import type {
  ArtifactSourceRef,
  EngineRef,
  IntegerText,
  RunRef,
} from '@theorem/runtime'
import {
  ScenerySurface,
  cellsCoveredBySegment,
  createSceneryCompareKeep,
  createSceneryConnection,
  createSceneryGrabHandle,
  createSceneryProbeGate,
  createSceneryRegionBrush,
  createSceneryStructuralEdit,
  createSceneryVectorHandle,
  readSceneryIntegration,
  readSceneryResources,
  reconcileScenerySubjects,
} from '@theorem/scenery'
import type {
  GridCell,
  SceneryCompareKeepInstance,
  SceneryGrabHandleInstance,
  SceneryProbeGateInstance,
  SceneryRegionBrushInstance,
  SceneryStructuralEditInstance,
  ScenerySurfaceHandle,
  ScreenToWorldMatrix,
} from '@theorem/scenery'
import {
  CONSTRUCTION_ACTS,
  Construction,
  RunCoordinator,
  SharedControl,
  defineConstructionOperations,
  instrument,
  modelView,
} from '@theorem/sdk'
import type {
  Attachment,
  Checkpoint,
  ComponentDefinition,
  ExecutionAdapter,
  Intervention,
  MeasurementInstrument,
  ModelView,
  ObjectRef,
  Receipt,
  Relationship,
  Sample,
  SemanticCall,
  SemanticOperation,
  SemanticRequest,
  StateCodec,
  UndoResult,
} from '@theorem/sdk'

// ---------------------------------------------------------------------------
// Types & Query Parsing
// ---------------------------------------------------------------------------

export type WorkbenchFixtureName =
  | 'quadratic-point'
  | 'constrained-pendulum'
  | 'paint-field'
  | 'editable-construction'
  | 'primitives'

export type WorkbenchSurfaceMode = 'focused' | 'panel' | 'inline'
export type WorkbenchViewKind = 'scene' | 'table'

export interface WorkbenchConfig {
  fixture: WorkbenchFixtureName
  alpha: number
  rotationRadians: number
  cameraRotationRadians: number
  theme: 'light' | 'dark' | null
  surface: WorkbenchSurfaceMode
  views: Array<WorkbenchViewKind>
  extensions: Record<string, unknown>
}

export interface JournalEntry {
  seq: number
  kind: 'dispatch' | 'undo' | 'execute'
  phase: 'commit' | 'cancel' | 'rejected' | 'conflict' | 'duplicate'
  operation: string
  operationId: string
  subjectId?: string
  targetId?: string
  actor?: string
  entry?: string
  requestId?: string
  outcome: string
  revision: IntegerText
  expectedRevision?: IntegerText
  refusal?: { code: string; message: string }
  timestamp: number
}

export interface WorkbenchComputationRecord {
  id: string
  inputRevision: IntegerText
  input: { point: [number, number] }
  value: number | null
  status: 'pending' | 'completed' | 'failed'
}

export interface WorkbenchPortableSnapshot {
  identity: {
    artifactId: string
    definitionId: string
    runId: string
    parentRunId?: string
  }
  fixture: WorkbenchFixtureName
  revision: IntegerText
  definitionRevision: IntegerText
  step: number
  extensions: Record<string, unknown>
  objects: Array<{
    id: string
    definition: { id: string; version: string }
    revision: IntegerText
    state: unknown
  }>
  connections: Array<Relationship>
  computations: Array<WorkbenchComputationRecord>
  activeComputationId: string | null
}

const VALID_FIXTURES: ReadonlySet<string> = new Set([
  'quadratic-point',
  'constrained-pendulum',
  'paint-field',
  'editable-construction',
  'primitives',
])

export function parseWorkbenchSearch(search: string): WorkbenchConfig {
  const params = new URLSearchParams(search)
  const rawFixture = params.get('fixture') ?? 'quadratic-point'
  const fixture: WorkbenchFixtureName = VALID_FIXTURES.has(rawFixture)
    ? (rawFixture as WorkbenchFixtureName)
    : 'quadratic-point'

  const parsedAlpha = Number(params.get('alpha'))
  const alpha = params.has('alpha') && Number.isFinite(parsedAlpha) ? parsedAlpha : 0.35

  const parsedRotation = Number(params.get('rotation'))
  const rotationRadians =
    params.has('rotation') && Number.isFinite(parsedRotation) ? parsedRotation : 0

  const parsedCam = Number(params.get('cameraRotation'))
  const cameraRotationRadians =
    params.has('cameraRotation') && Number.isFinite(parsedCam) ? parsedCam : 0

  const rawTheme = params.get('theme')
  const theme = rawTheme === 'light' || rawTheme === 'dark' ? rawTheme : null

  const rawSurface = params.get('surface')
  const surface: WorkbenchSurfaceMode =
    rawSurface === 'panel' || rawSurface === 'inline' ? rawSurface : 'focused'

  const rawViews = params.get('views')
  const views: Array<WorkbenchViewKind> = rawViews
    ? (rawViews
        .split(',')
        .map((v) => v.trim())
        .filter((v): v is WorkbenchViewKind => v === 'scene' || v === 'table'))
    : ['scene']
  if (views.length === 0) views.push('scene')

  let extensions: Record<string, unknown> = {}
  const rawExtensions = params.get('extensions')
  if (rawExtensions) {
    try {
      const parsed = JSON.parse(rawExtensions)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        extensions = parsed as Record<string, unknown>
      }
    } catch {
      // ignore malformed extensions query param
    }
  }

  return {
    fixture,
    alpha,
    rotationRadians,
    cameraRotationRadians,
    theme,
    surface,
    views,
    extensions,
  }
}

// ---------------------------------------------------------------------------
// Exact Domain Math & Evaluations (P-01 .. P-10)
// ---------------------------------------------------------------------------

export interface Point2D {
  x: number
  y: number
}

/** Exact P-01 rotated quadratic energy: E(x,y) = ½ u² + (1/16) v². */
export function quadraticEnergy(point: Point2D, rotationRadians: number): number {
  const c = Math.cos(rotationRadians)
  const s = Math.sin(rotationRadians)
  const u = point.x * c + point.y * s
  const v = -point.x * s + point.y * c
  return 0.5 * u * u + (1 / 16) * v * v
}

/** Exact P-01 rotated quadratic gradient. */
export function quadraticGradient(point: Point2D, rotationRadians: number): Point2D {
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

/** Exact P-01 rotated quadratic gradient-descent step. */
export function quadraticStep(
  point: Point2D,
  alpha: number,
  rotationRadians: number,
): Point2D {
  const g = quadraticGradient(point, rotationRadians)
  return {
    x: point.x - alpha * g.x,
    y: point.y - alpha * g.y,
  }
}

export interface PaintFieldState {
  width: number
  height: number
  cells: Array<Array<number>>
}

/** Exact P-08 paint-field total evaluation: sum of all grid cells. */
export function fieldTotal(state: PaintFieldState): number {
  let sum = 0
  for (const row of state.cells) {
    for (const v of row) sum += v
  }
  return sum
}

export interface GraphNodeState {
  position: Point2D
  weight: number
  note: string
  kind?: string
  properties?: Record<string, unknown>
  extensions?: Record<string, unknown>
}

/** Exact editable-construction total evaluation: sum of live node weights. */
export function constructionTotal(construction: Construction): number {
  let total = 0
  for (const obj of construction.objects()) {
    const st = obj.state as Partial<GraphNodeState> | undefined
    if (typeof st?.weight === 'number' && Number.isFinite(st.weight)) {
      total += st.weight
    }
  }
  return total
}

// ---------------------------------------------------------------------------
// Canonical Definitions & Operations
// ---------------------------------------------------------------------------

export const POINT_ID = 'point:λ'
export const BOB_ID = 'bob:α'
export const FIELD_ID = 'field:μ'
export const NODE_ALPHA_ID = 'node:α'
export const NODE_BETA_ID = 'node:β'
export const EDGE_ALPHA_BETA_ID = 'edge:αβ'

const POINT_DEF_ID = 'theorem.workbench/quadratic-point'
const BOB_DEF_ID = 'theorem.workbench/pendulum-bob'
const FIELD_DEF_ID = 'theorem.workbench/paint-field'
const NODE_DEF_ID = 'theorem.workbench/graph-node'

interface QuadraticPointState {
  position: Point2D
  alpha: number
  rotationRadians: number
  stepCount: number
}

interface PendulumBobState {
  position: Point2D
  pivot: Point2D
  length: number
  omega: number
}

const cleanNum = (v: number) => (v === 0 ? 0 : v)
const clamp4 = (v: number) => Math.max(-4, Math.min(4, cleanNum(v)))

const POINT_CODEC: StateCodec<QuadraticPointState> = {
  name: POINT_DEF_ID,
  version: '1',
  encode: (s) => s,
  decode: (encoded) => {
    const raw = (encoded ?? {}) as Partial<QuadraticPointState>
    const pos = raw.position ?? { x: 2, y: 4 }
    return {
      position: { x: clamp4(pos.x), y: clamp4(pos.y) },
      alpha: typeof raw.alpha === 'number' ? raw.alpha : 0.35,
      rotationRadians: typeof raw.rotationRadians === 'number' ? raw.rotationRadians : 0,
      stepCount: typeof raw.stepCount === 'number' ? raw.stepCount : 0,
    }
  },
}

const POINT_DEF: ComponentDefinition<QuadraticPointState> = {
  id: POINT_DEF_ID,
  version: '1',
  state: { schema: `${POINT_DEF_ID}/state`, codec: POINT_CODEC },
  operations: ['point.move', 'point.step'],
  ports: [],
  dependencies: { definitions: [] },
  initial: (args) => {
    const g = (args ?? {}) as Partial<QuadraticPointState> & Partial<Point2D>
    const x = g.position?.x ?? g.x ?? 2
    const y = g.position?.y ?? g.y ?? 4
    return {
      position: { x: clamp4(x), y: clamp4(y) },
      alpha: g.alpha ?? 0.35,
      rotationRadians: g.rotationRadians ?? 0,
      stepCount: g.stepCount ?? 0,
    }
  },
  accessibility: {
    role: 'application',
    roleDescription: 'quadratic point',
    label: 'Quadratic point λ',
    summary: 'Point on rotated quadratic bowl bounded to [-4, 4].',
    describe: (s) => `(${s.position.x.toFixed(2)}, ${s.position.y.toFixed(2)})`,
    motion: 'meaningful',
    announce: 'polite',
  },
}

const POINT_MOVE_OP: SemanticOperation<{ x: number; y: number }> = {
  name: 'point.move',
  version: '1',
  summary: 'Moves a quadratic point within [-4, 4] × [-4, 4].',
  effect: 'construction',
  target: POINT_DEF_ID,
  input: { type: 'object' },
  output: { type: 'object' },
  representation: { schema: `${POINT_DEF_ID}/move`, version: '1' },
  reproducibility: 'deterministic',
  recovery: ['rerun', 'reopen'],
  preconditions: [
    { kind: 'in-range', argument: 'x', min: -4, max: 4 },
    { kind: 'in-range', argument: 'y', min: -4, max: 4 },
  ],
  accepts: (input): input is SemanticCall<{ x: number; y: number }> =>
    typeof input === 'object' && input !== null && 'args' in input,
  run: (call) => {
    const prev = call.state as QuadraticPointState
    return {
      state: {
        ...prev,
        position: { x: clamp4(call.args.x), y: clamp4(call.args.y) },
      },
    }
  },
}

const POINT_STEP_OP: SemanticOperation<{ alpha?: number; rotationRadians?: number }> = {
  name: 'point.step',
  version: '1',
  summary: 'Advances the point by one exact rotated quadratic gradient-descent step.',
  effect: 'construction',
  target: POINT_DEF_ID,
  input: { type: 'object' },
  output: { type: 'object' },
  representation: { schema: `${POINT_DEF_ID}/step`, version: '1' },
  reproducibility: 'deterministic',
  recovery: ['rerun', 'reopen'],
  accepts: (input): input is SemanticCall<{ alpha?: number; rotationRadians?: number }> =>
    typeof input === 'object' && input !== null && 'args' in input,
  run: (call) => {
    const prev = call.state as QuadraticPointState
    const alpha = call.args.alpha ?? prev.alpha
    const rot = call.args.rotationRadians ?? prev.rotationRadians
    const next = quadraticStep(prev.position, alpha, rot)
    return {
      state: {
        ...prev,
        alpha,
        rotationRadians: rot,
        position: { x: clamp4(next.x), y: clamp4(next.y) },
        stepCount: prev.stepCount + 1,
      },
    }
  },
}

const BOB_LENGTH = 2

function projectRadial(pt: Point2D, pivot: Point2D = { x: 0, y: 0 }, len = BOB_LENGTH): Point2D {
  const dx = pt.x - pivot.x
  const dy = pt.y - pivot.y
  const r = Math.hypot(dx, dy)
  if (r < 1e-9) return { x: pivot.x + len, y: pivot.y }
  return {
    x: cleanNum(pivot.x + (dx / r) * len),
    y: cleanNum(pivot.y + (dy / r) * len),
  }
}

const BOB_CODEC: StateCodec<PendulumBobState> = {
  name: BOB_DEF_ID,
  version: '1',
  encode: (s) => s,
  decode: (encoded) => {
    const raw = (encoded ?? {}) as Partial<PendulumBobState>
    const pivot = raw.pivot ?? { x: 0, y: 0 }
    const length = typeof raw.length === 'number' && raw.length > 0 ? raw.length : BOB_LENGTH
    const position = projectRadial(raw.position ?? { x: length, y: 0 }, pivot, length)
    return {
      position,
      pivot,
      length,
      omega: typeof raw.omega === 'number' ? raw.omega : 0,
    }
  },
}

const BOB_DEF: ComponentDefinition<PendulumBobState> = {
  id: BOB_DEF_ID,
  version: '1',
  state: { schema: `${BOB_DEF_ID}/state`, codec: BOB_CODEC },
  operations: ['bob.move', 'bob.step'],
  ports: [],
  dependencies: { definitions: [] },
  initial: (args) => {
    const g = (args ?? {}) as Partial<PendulumBobState> & Partial<Point2D>
    const pivot = g.pivot ?? { x: 0, y: 0 }
    const length = g.length ?? BOB_LENGTH
    const pos = g.position ?? { x: g.x ?? length, y: g.y ?? 0 }
    return {
      position: projectRadial(pos, pivot, length),
      pivot,
      length,
      omega: g.omega ?? 0,
    }
  },
  accessibility: {
    role: 'application',
    roleDescription: 'constrained pendulum bob',
    label: 'Pendulum bob α',
    summary: 'Bob constrained to a circle of radius 2 around pivot (0, 0).',
    describe: (s) => `(${s.position.x.toFixed(2)}, ${s.position.y.toFixed(2)}), L=${s.length}`,
    motion: 'meaningful',
    announce: 'polite',
  },
}

const BOB_MOVE_OP: SemanticOperation<{ x: number; y: number }> = {
  name: 'bob.move',
  version: '1',
  summary: 'Projects and moves the pendulum bob along its circular arc.',
  effect: 'construction',
  target: BOB_DEF_ID,
  input: { type: 'object' },
  output: { type: 'object' },
  representation: { schema: `${BOB_DEF_ID}/move`, version: '1' },
  reproducibility: 'deterministic',
  recovery: ['rerun', 'reopen'],
  accepts: (input): input is SemanticCall<{ x: number; y: number }> =>
    typeof input === 'object' && input !== null && 'args' in input,
  run: (call) => {
    const prev = call.state as PendulumBobState
    return {
      state: {
        ...prev,
        position: projectRadial(call.args, prev.pivot, prev.length),
        omega: 0,
      },
    }
  },
}

const BOB_STEP_OP: SemanticOperation<{ dt?: number }> = {
  name: 'bob.step',
  version: '1',
  summary: 'Advances the pendulum bob by one symplectic step under gravity.',
  effect: 'construction',
  target: BOB_DEF_ID,
  input: { type: 'object' },
  output: { type: 'object' },
  representation: { schema: `${BOB_DEF_ID}/step`, version: '1' },
  reproducibility: 'deterministic',
  recovery: ['rerun', 'reopen'],
  accepts: (input): input is SemanticCall<{ dt?: number }> =>
    typeof input === 'object' && input !== null && 'args' in input,
  run: (call) => {
    const prev = call.state as PendulumBobState
    const dt = call.args.dt ?? 0.05
    const g = 9.81
    const theta = Math.atan2(prev.position.x - prev.pivot.x, -(prev.position.y - prev.pivot.y))
    const nextOmega = prev.omega - (g / prev.length) * Math.sin(theta) * dt
    const nextTheta = theta + nextOmega * dt
    return {
      state: {
        ...prev,
        omega: nextOmega,
        position: {
          x: cleanNum(prev.pivot.x + prev.length * Math.sin(nextTheta)),
          y: cleanNum(prev.pivot.y - prev.length * Math.cos(nextTheta)),
        },
      },
    }
  },
}

function zeroGrid(w: number, h: number): Array<Array<number>> {
  return Array.from({ length: h }, () => Array.from({ length: w }, () => 0))
}

const FIELD_CODEC: StateCodec<PaintFieldState> = {
  name: FIELD_DEF_ID,
  version: '1',
  encode: (s) => s,
  decode: (encoded) => {
    const raw = (encoded ?? {}) as Partial<PaintFieldState>
    const width = typeof raw.width === 'number' ? raw.width : 5
    const height = typeof raw.height === 'number' ? raw.height : 5
    const cells =
      Array.isArray(raw.cells) && raw.cells.length === height
        ? raw.cells.map((r) =>
            Array.isArray(r) && r.length === width
              ? r.map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0))
              : Array.from({ length: width }, () => 0),
          )
        : zeroGrid(width, height)
    return { width, height, cells }
  },
}

const FIELD_DEF: ComponentDefinition<PaintFieldState> = {
  id: FIELD_DEF_ID,
  version: '1',
  state: { schema: `${FIELD_DEF_ID}/state`, codec: FIELD_CODEC },
  operations: ['field.paint'],
  ports: [],
  dependencies: { definitions: [] },
  initial: () => ({ width: 5, height: 5, cells: zeroGrid(5, 5) }),
  accessibility: {
    role: 'application',
    roleDescription: 'scalar paint field',
    label: '5×5 scalar field μ',
    summary: '5 by 5 unit cell grid over [0,5]×[0,5]. Drag or press Space to paint density.',
    describe: (s) => `total ${fieldTotal(s).toFixed(2)}`,
    motion: 'meaningful',
    announce: 'polite',
  },
}

const FIELD_PAINT_OP: SemanticOperation<{
  cells?: ReadonlyArray<GridCell>
  points?: ReadonlyArray<readonly [number, number]>
  radius?: number
  value: number
}> = {
  name: 'field.paint',
  version: '1',
  summary: 'Paints density onto touched grid cells in one canonical operation.',
  effect: 'construction',
  target: FIELD_DEF_ID,
  input: { type: 'object' },
  output: { type: 'object' },
  representation: { schema: `${FIELD_DEF_ID}/paint`, version: '1' },
  reproducibility: 'deterministic',
  recovery: ['rerun', 'reopen'],
  accepts: (
    input,
  ): input is SemanticCall<{
    cells?: ReadonlyArray<GridCell>
    points?: ReadonlyArray<readonly [number, number]>
    radius?: number
    value: number
  }> => typeof input === 'object' && input !== null && 'args' in input,
  run: (call) => {
    const prev = call.state as PaintFieldState
    const nextCells = prev.cells.map((r) => [...r])
    let touched: Array<GridCell> = []
    if (Array.isArray(call.args.cells)) {
      touched = [...call.args.cells]
    } else if (Array.isArray(call.args.points) && call.args.points.length >= 2) {
      const r = typeof call.args.radius === 'number' ? call.args.radius : 0.45
      const bounds = new Bounds2(0, 0, prev.width, prev.height)
      const seen = new Set<string>()
      for (let i = 1; i < call.args.points.length; i++) {
        const a = call.args.points[i - 1]!
        const b = call.args.points[i]!
        for (const hit of cellsCoveredBySegment(
          { x: a[0], y: a[1] },
          { x: b[0], y: b[1] },
          r,
          prev.width,
          prev.height,
          bounds,
        )) {
          const k = `${hit.col},${hit.row}`
          if (!seen.has(k)) {
            seen.add(k)
            touched.push(hit)
          }
        }
      }
    }
    for (const c of touched) {
      if (c.row >= 0 && c.row < prev.height && c.col >= 0 && c.col < prev.width) {
        nextCells[c.row]![c.col] = call.args.value
      }
    }
    return { state: { ...prev, cells: nextCells } }
  },
}

const NODE_CODEC: StateCodec<GraphNodeState> = {
  name: NODE_DEF_ID,
  version: '1',
  encode: (s) => ({
    position: { x: s.position.x, y: s.position.y },
    weight: s.weight,
    note: s.note,
    ...(s.kind !== undefined && { kind: s.kind }),
    ...(s.properties !== undefined && { properties: structuredClone(s.properties) }),
    ...(s.extensions !== undefined && { extensions: structuredClone(s.extensions) }),
  }),
  decode: (encoded) => {
    const raw = (encoded ?? {}) as Partial<GraphNodeState>
    const pos = raw.position ?? { x: 0, y: 0 }
    const props =
      raw.properties && typeof raw.properties === 'object'
        ? structuredClone(raw.properties)
        : undefined
    const weight =
      typeof raw.weight === 'number' && Number.isFinite(raw.weight)
        ? raw.weight
        : typeof props?.weight === 'number' && Number.isFinite(props.weight)
          ? props.weight
          : 1
    const note =
      typeof raw.note === 'string'
        ? raw.note
        : typeof props?.note === 'string'
          ? props.note
          : ''
    return {
      position: { x: clamp4(pos.x), y: clamp4(pos.y) },
      weight,
      note,
      ...(typeof raw.kind === 'string' && { kind: raw.kind }),
      ...(props !== undefined && { properties: props }),
      ...(raw.extensions !== undefined && {
        extensions: structuredClone(raw.extensions),
      }),
    }
  },
}

const NODE_DEF: ComponentDefinition<GraphNodeState> = {
  id: NODE_DEF_ID,
  version: '1',
  state: { schema: `${NODE_DEF_ID}/state`, codec: NODE_CODEC },
  operations: ['node.move', 'node.setWeight'],
  ports: [
    {
      id: 'out',
      shapeId: 'scalar',
      scalar: {
        valueType: 'number',
        unit: '1',
        clock: 'event',
        rate: { kind: 'event-driven' },
      },
      direction: 'out',
      carries: 'value',
      sampling: 'hold',
      writer: { kind: 'owner' },
    },
    {
      id: 'in',
      shapeId: 'scalar',
      scalar: {
        valueType: 'number',
        unit: '1',
        clock: 'event',
        rate: { kind: 'event-driven' },
      },
      direction: 'in',
      carries: 'value',
      sampling: 'hold',
      writer: { kind: 'connection' },
    },
  ],
  dependencies: { definitions: [] },
  initial: (args) => {
    const g = (args ?? {}) as Partial<GraphNodeState> & Partial<Point2D>
    const props =
      g.properties && typeof g.properties === 'object'
        ? structuredClone(g.properties)
        : undefined
    const weight =
      typeof g.weight === 'number'
        ? g.weight
        : typeof props?.weight === 'number'
          ? props.weight
          : 1
    const note =
      typeof g.note === 'string'
        ? g.note
        : typeof props?.note === 'string'
          ? props.note
          : ''
    return {
      position: {
        x: clamp4(g.position?.x ?? g.x ?? 0),
        y: clamp4(g.position?.y ?? g.y ?? 0),
      },
      weight,
      note,
      ...(typeof g.kind === 'string' && { kind: g.kind }),
      ...(props !== undefined && { properties: props }),
      ...(g.extensions !== undefined && { extensions: structuredClone(g.extensions) }),
    }
  },
  accessibility: {
    role: 'application',
    roleDescription: 'weighted graph node',
    label: 'Graph node',
    summary: 'Weighted node with signal input and output ports and preserved metadata.',
    describe: (s) => `weight ${s.weight}, note "${s.note}"`,
    motion: 'meaningful',
    announce: 'polite',
  },
}

const NODE_MOVE_OP: SemanticOperation<{ x: number; y: number }> = {
  name: 'node.move',
  version: '1',
  summary: 'Repositions a graph node while preserving weight, note, and extensions.',
  effect: 'construction',
  target: NODE_DEF_ID,
  input: { type: 'object' },
  output: { type: 'object' },
  representation: { schema: `${NODE_DEF_ID}/move`, version: '1' },
  reproducibility: 'deterministic',
  recovery: ['rerun', 'reopen'],
  accepts: (input): input is SemanticCall<{ x: number; y: number }> =>
    typeof input === 'object' && input !== null && 'args' in input,
  run: (call) => {
    const prev = call.state as GraphNodeState
    return {
      state: {
        ...prev,
        position: { x: clamp4(call.args.x), y: clamp4(call.args.y) },
      },
    }
  },
}

const NODE_WEIGHT_OP: SemanticOperation<{ weight: number }> = {
  name: 'node.setWeight',
  version: '1',
  summary: 'Updates a node weight while preserving note and extensions.',
  effect: 'construction',
  target: NODE_DEF_ID,
  input: { type: 'object' },
  output: { type: 'object' },
  representation: { schema: `${NODE_DEF_ID}/set-weight`, version: '1' },
  reproducibility: 'deterministic',
  recovery: ['rerun', 'reopen'],
  accepts: (input): input is SemanticCall<{ weight: number }> =>
    typeof input === 'object' && input !== null && 'args' in input,
  run: (call) => {
    const prev = call.state as GraphNodeState
    return {
      state: {
        ...prev,
        weight: call.args.weight,
      },
    }
  },
}

// ---------------------------------------------------------------------------
// Deterministic ExecutionAdapter backing RunCoordinator
// ---------------------------------------------------------------------------

function createWorkbenchAdapter(
  construction: Construction,
  fixture: WorkbenchFixtureName,
  config: WorkbenchConfig,
  runId: string,
  source: ArtifactSourceRef,
): ExecutionAdapter {
  const engine: EngineRef = {
    kind: `theorem.workbench/${fixture}`,
    version: '1',
    adapter: { schema: 'theorem.adapters/1', version: '1' },
    observation: { schema: `theorem.workbench/${fixture}/1`, version: '1' },
    capabilities: ['reset', 'step', 'inspect', 'schedule-input', 'checkpoint', 'restore'],
  }

  const run: RunRef = {
    schema: ARTIFACT_RUNTIME_SCHEMA,
    id: runId,
    source,
    engine,
    domains: ['event'],
    reproducibility: 'deterministic',
  }

  let stepTime = 0
  const samples: Array<Sample> = []
  const appliedInterventions: Array<Intervention> = []

  const snapshotState = () => ({
    objects: construction
      .objects()
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((o) => ({
        id: o.id,
        definition: { ...o.definition },
        state: structuredClone(o.state),
      })),
  })

  // Seed initial sample synchronously so probes read immediately
  samples.push({
    at: {
      schema: ARTIFACT_RUNTIME_SCHEMA,
      runId: run.id,
      index: '0',
      domain: 'event',
      time: '0',
      stateDigest: 'sha256:workbench-initial',
    },
    state: snapshotState(),
  })

  const recordSample = async (): Promise<Sample> => {
    const state = snapshotState()
    const stateDigest = await digestOf(state)
    const sample: Sample = {
      at: {
        schema: ARTIFACT_RUNTIME_SCHEMA,
        runId: run.id,
        index: String(samples.length),
        domain: 'event',
        time: String(stepTime),
        stateDigest,
      },
      state,
    }
    samples.push(sample)
    return structuredClone(sample)
  }

  const advanceOne = async () => {
    if (fixture === 'quadratic-point' || fixture === 'primitives') {
      const target = construction.object(POINT_ID)
      if (target) {
        await construction.dispatch('point.step', {
          target: { id: target.id, definition: target.definition },
          args: { alpha: config.alpha, rotationRadians: config.rotationRadians },
          expectedRevision: target.revision,
          entry: 'agent',
        })
      }
    } else if (fixture === 'constrained-pendulum') {
      const bob = construction.object(BOB_ID)
      if (bob) {
        await construction.dispatch('bob.step', {
          target: { id: bob.id, definition: bob.definition },
          args: { dt: 0.08 },
          expectedRevision: bob.revision,
          entry: 'agent',
        })
      }
    }
    stepTime += 1
  }

  return {
    engine,
    limits: {
      staticExport: 'Static export drops live Scenery pointer listeners and RunCoordinator handles.',
      sessionOnly: ['x-pick'],
    },
    run,
    observations: () => samples.map((s) => structuredClone(s)),
    interventions: () => appliedInterventions.map((i) => structuredClone(i)),
    advance: async (count: IntegerText = '1') => {
      const n = Math.max(1, Number.parseInt(count, 10) || 1)
      for (let i = 0; i < n; i++) {
        await advanceOne()
      }
      return recordSample()
    },
    intervene: async (object: ObjectRef, input: unknown) => {
      const sample = await recordSample()
      const intervention: Intervention = {
        at: structuredClone(sample.at),
        object: structuredClone(object),
        input: structuredClone(input),
      }
      appliedInterventions.push(intervention)
      return structuredClone(intervention)
    },
    reset: async () => {
      stepTime = 0
      samples.length = 0
      appliedInterventions.length = 0
      return recordSample()
    },
    capture: async (model: ModelView): Promise<Checkpoint> => {
      const latest = samples[samples.length - 1] ?? (await recordSample())
      const payload = JSON.stringify({ stepTime, objects: model.objects() })
      const bytes = new TextEncoder().encode(payload)
      const blob = await digestOf(payload)
      const inputHistory = await digestOf(appliedInterventions)
      return {
        ref: {
          engine: { kind: engine.kind, version: engine.version },
          codec: { name: 'theorem.workbench/checkpoint', version: '1' },
          runId: run.id,
          index: latest.at.index,
          time: latest.at.time,
          construction: model.revision,
          objects: model.objects().map((o) => ({ id: o.id, definition: o.definition })),
          blob,
          bytes: String(bytes.byteLength),
          inputHistory,
          verified: 'hashed',
        },
        bytes,
      }
    },
    restore: async (checkpoint: Checkpoint) => {
      const parsed = JSON.parse(new TextDecoder().decode(checkpoint.bytes)) as {
        stepTime: number
      }
      stepTime = parsed.stepTime
      return recordSample()
    },
    commit: async (model: Construction, object: ObjectRef): Promise<Receipt> => {
      const cur = model.object(object.id)
      const st = cur?.state as { position?: Point2D } | undefined
      return model.dispatch(
        object.id === BOB_ID ? 'bob.move' : 'point.move',
        {
          target: object,
          args: { x: st?.position?.x ?? 0, y: st?.position?.y ?? 0 },
          ...(cur && { expectedRevision: cur.revision }),
          entry: 'agent',
        },
      )
    },
    dispose: () => {
      // No background handles to tear down.
    },
  }
}

// ---------------------------------------------------------------------------
// Fixture Bundle Factory
// ---------------------------------------------------------------------------

interface WorkbenchBundle {
  fixture: WorkbenchFixtureName
  config: WorkbenchConfig
  artifactId: string
  definitionId: string
  runId: string
  parentRunId?: string
  runtimeId: string
  extensions: Record<string, unknown>
  definitionRevision: () => IntegerText
  stepCount: () => number
  incrementStep: (n?: number) => void
  source: ArtifactSourceRef
  construction: Construction
  control: SharedControl
  context: ContextSession
  run: RunCoordinator
  primarySubjectId: string
  primaryInstrument: MeasurementInstrument<number>
  journal: Array<JournalEntry>
  recordJournal: (entry: Omit<JournalEntry, 'seq' | 'timestamp' | 'operationId'> & { operationId?: string }) => JournalEntry
  dispatchCanonical: (req: {
    actor: string
    operation: string
    args?: Record<string, unknown>
    expectedRevision?: IntegerText
    requestId?: string
  }) => Promise<{
    status: 'applied' | 'committed' | 'duplicate' | 'rejected' | 'conflict'
    operationId: string
    revision: IntegerText
    receipt?: unknown
    refusal?: { code: string; message: string }
  }>
  computations: Array<WorkbenchComputationRecord>
  activeComputationId: () => string | null
  registerComputeJob: (job: {
    id: string
    inputRevision: IntegerText
    input: { point: [number, number] }
  }) => void
  deliverComputeResult: (result: {
    id: string
    inputRevision: IntegerText
    input: { point: [number, number] }
    value: number
    status: 'completed' | 'failed'
  }) => void
  historicalRuns: Map<string, WorkbenchPortableSnapshot>
  exportSnapshot: () => WorkbenchPortableSnapshot
  evaluateMetrics: () => Record<string, number>
}

let bundleSerial = 0
function nextUid(prefix: string): string {
  bundleSerial += 1
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10)
  return `${prefix}:${bundleSerial}:${rand}`
}

function buildWorkbenchBundle(
  config: WorkbenchConfig,
  restored?: {
    snapshot: WorkbenchPortableSnapshot
    runtimeId?: string
    historicalRuns?: Map<string, WorkbenchPortableSnapshot>
  },
): WorkbenchBundle {
  const artifactId = restored?.snapshot.identity.artifactId ?? nextUid(`art:workbench:${config.fixture}`)
  const definitionId = restored?.snapshot.identity.definitionId ?? `def:workbench:${config.fixture}`
  const runId = restored?.snapshot.identity.runId ?? nextUid(`run:${config.fixture}`)
  const parentRunId = restored?.snapshot.identity.parentRunId
  const runtimeId = restored?.runtimeId ?? nextUid(`runtime:${config.fixture}`)
  const extensions: Record<string, unknown> = structuredClone(
    restored?.snapshot.extensions ?? config.extensions ?? {},
  )
  let defRevCount = restored ? BigInt(restored.snapshot.definitionRevision || '0') : 0n
  let stepCounter = restored ? restored.snapshot.step : 0

  const source: ArtifactSourceRef = {
    kind: 'document',
    documentId: `scenery-workbench:${config.fixture}`,
    position: '1',
    contentDigest: `sha256:scenery-workbench-${config.fixture}`,
  }

  const construction = restored
    ? new Construction({
        definitions: [POINT_DEF, BOB_DEF, FIELD_DEF, NODE_DEF],
        source,
        revision: restored.snapshot.revision,
        restore: restored.snapshot.objects.map((o) => ({
          id: o.id,
          definition: o.definition,
          revision: o.revision,
          state: o.state,
        })),
        related: restored.snapshot.connections,
      })
    : new Construction({
        definitions: [POINT_DEF, BOB_DEF, FIELD_DEF, NODE_DEF],
        source,
      })
  defineConstructionOperations(construction)
  construction.define(POINT_MOVE_OP)
  construction.define(POINT_STEP_OP)
  construction.define(BOB_MOVE_OP)
  construction.define(BOB_STEP_OP)
  construction.define(FIELD_PAINT_OP)
  construction.define(NODE_MOVE_OP)
  construction.define(NODE_WEIGHT_OP)

  let primarySubjectId = POINT_ID
  let primaryInstrument: MeasurementInstrument<number>

  if (config.fixture === 'quadratic-point') {
    const inst =
      construction.object(POINT_ID) ??
      construction.instantiate({
        id: POINT_ID,
        definition: { id: POINT_DEF.id, version: POINT_DEF.version },
        args: {
          position: { x: 2, y: 4 },
          alpha: config.alpha,
          rotationRadians: config.rotationRadians,
        },
      })
    primarySubjectId = inst.id
    primaryInstrument = instrument<number>({
      id: 'quadratic-energy',
      name: 'Quadratic Energy E(x, y)',
      unit: 'E',
      subject: { id: inst.id, definition: inst.definition },
      assumes: 'E(x,y) = ½u² + 1/16 v² over [-4, 4]²',
      read: ({ state }) => {
        const s = state as QuadraticPointState
        return quadraticEnergy(s.position, s.rotationRadians)
      },
    })
  } else if (config.fixture === 'constrained-pendulum') {
    const inst =
      construction.object(BOB_ID) ??
      construction.instantiate({
        id: BOB_ID,
        definition: { id: BOB_DEF.id, version: BOB_DEF.version },
        args: {
          position: { x: 2, y: 0 },
          pivot: { x: 0, y: 0 },
          length: 2,
        },
      })
    primarySubjectId = inst.id
    primaryInstrument = instrument<number>({
      id: 'pendulum-radius',
      name: 'Radial Distance r',
      unit: 'm',
      subject: { id: inst.id, definition: inst.definition },
      assumes: 'Rigid massless rod L = 2 around pivot (0, 0)',
      read: ({ state }) => {
        const s = state as PendulumBobState
        return Math.hypot(s.position.x - s.pivot.x, s.position.y - s.pivot.y)
      },
    })
  } else if (config.fixture === 'paint-field') {
    const inst =
      construction.object(FIELD_ID) ??
      construction.instantiate({
        id: FIELD_ID,
        definition: { id: FIELD_DEF.id, version: FIELD_DEF.version },
        args: {},
      })
    primarySubjectId = inst.id
    primaryInstrument = instrument<number>({
      id: 'field-total',
      name: 'Field Total Σ',
      unit: 'mass',
      subject: { id: inst.id, definition: inst.definition },
      assumes: '5×5 unit cells over [0,5]×[0,5], brush r = 0.45, density = 2',
      read: ({ state }) => fieldTotal(state as PaintFieldState),
    })
  } else if (config.fixture === 'editable-construction') {
    let alphaNode = construction.object(NODE_ALPHA_ID)
    if (!alphaNode) {
      alphaNode = construction.instantiate({
        id: NODE_ALPHA_ID,
        definition: { id: NODE_DEF.id, version: NODE_DEF.version },
        args: {
          position: { x: 1, y: 1 },
          weight: 2,
          note: 'preserve me',
          kind: 'weighted-node',
          properties: { weight: 2, note: 'preserve me' },
        },
      })
    }
    let betaNode = construction.object(NODE_BETA_ID)
    if (!betaNode) {
      betaNode = construction.instantiate({
        id: NODE_BETA_ID,
        definition: { id: NODE_DEF.id, version: NODE_DEF.version },
        args: {
          position: { x: 3, y: 1 },
          weight: 3,
          note: '',
          kind: 'weighted-node',
          properties: { weight: 3 },
        },
      })
    }
    if (!construction.connections().some((c) => c.id === EDGE_ALPHA_BETA_ID)) {
      construction.relate({
        kind: 'signal-connection',
        id: EDGE_ALPHA_BETA_ID,
        from: {
          object: { id: alphaNode.id, definition: alphaNode.definition },
          port: 'out',
        },
        to: {
          object: { id: betaNode.id, definition: betaNode.definition },
          port: 'in',
        },
      })
    }
    primarySubjectId = alphaNode.id
    primaryInstrument = instrument<number>({
      id: 'construction-total',
      name: 'Construction Weight Total',
      unit: 'wt',
      subject: { id: alphaNode.id, definition: alphaNode.definition },
      assumes: 'Sum of canonical live node weights with preserved extensions',
      read: () => constructionTotal(construction),
    })
  } else {
    // 'primitives': all 6 Scenery primitive roles mounted live on one stage!
    const pt =
      construction.object(POINT_ID) ??
      construction.instantiate({
        id: POINT_ID,
        definition: { id: POINT_DEF.id, version: POINT_DEF.version },
        args: {
          position: { x: -2.6, y: 1.6 },
          alpha: config.alpha,
          rotationRadians: config.rotationRadians,
        },
      })
    if (!construction.object(FIELD_ID)) {
      construction.instantiate({
        id: FIELD_ID,
        definition: { id: FIELD_DEF.id, version: FIELD_DEF.version },
        args: {},
      })
    }
    const nAlpha =
      construction.object(NODE_ALPHA_ID) ??
      construction.instantiate({
        id: NODE_ALPHA_ID,
        definition: { id: NODE_DEF.id, version: NODE_DEF.version },
        args: {
          position: { x: -3.2, y: -1.8 },
          weight: 2,
          note: 'preserve me',
          kind: 'weighted-node',
          properties: { weight: 2, note: 'preserve me' },
        },
      })
    const nBeta =
      construction.object(NODE_BETA_ID) ??
      construction.instantiate({
        id: NODE_BETA_ID,
        definition: { id: NODE_DEF.id, version: NODE_DEF.version },
        args: {
          position: { x: -0.6, y: -1.8 },
          weight: 3,
          note: '',
          kind: 'weighted-node',
          properties: { weight: 3 },
        },
      })
    if (!construction.connections().some((c) => c.id === EDGE_ALPHA_BETA_ID)) {
      construction.relate({
        kind: 'signal-connection',
        id: EDGE_ALPHA_BETA_ID,
        from: {
          object: { id: nAlpha.id, definition: nAlpha.definition },
          port: 'out',
        },
        to: {
          object: { id: nBeta.id, definition: nBeta.definition },
          port: 'in',
        },
      })
    }
    primarySubjectId = pt.id
    primaryInstrument = instrument<number>({
      id: 'primitives-energy',
      name: 'Stage Energy E',
      unit: 'E',
      subject: { id: pt.id, definition: pt.definition },
      assumes: 'All 6 SceneryStack primitive roles live on one stage',
      read: ({ state }) => {
        const s = state as QuadraticPointState
        return quadraticEnergy(s.position, s.rotationRadians)
      },
    })
  }

  const control = new SharedControl({ construction })
  const context = new ContextSession()
  context.set({
    schema: ARTIFACT_RUNTIME_SCHEMA,
    presentation: { source },
  })

  const adapter = createWorkbenchAdapter(
    construction,
    config.fixture,
    config,
    runId,
    source,
  )
  const run = new RunCoordinator({
    adapter,
    model: modelView(construction),
    open: async (forkedRun) =>
      createWorkbenchAdapter(construction, config.fixture, config, forkedRun.id, source),
  })

  const journal: Array<JournalEntry> = []
  let seq = 0
  let opSeq = 0
  let suppressInnerJournal = false
  const seenRequests = new Map<
    string,
    {
      operationId: string
      status: 'applied' | 'committed' | 'rejected' | 'conflict'
      revision: IntegerText
      receipt?: unknown
    }
  >()

  const recordJournal = (
    entry: Omit<JournalEntry, 'seq' | 'timestamp' | 'operationId'> & {
      operationId?: string
    },
  ): JournalEntry => {
    seq += 1
    const opId = entry.operationId ?? `op:${++opSeq}`
    const full: JournalEntry = {
      ...entry,
      operationId: opId,
      seq,
      timestamp: Date.now(),
    }
    journal.push(full)
    return full
  }

  // Wrap construction.dispatch so EVERY direct pointer/keyboard/agent dispatch is journaled
  const origDispatch = construction.dispatch.bind(construction)
  construction.dispatch = (async <TArgs = unknown>(
    name: string,
    request: SemanticRequest<TArgs>,
  ): Promise<Receipt> => {
    const revBefore = construction.revision
    const receipt = await origDispatch(name, request)
    if (
      receipt.outcome === 'accepted' &&
      (name === CONSTRUCTION_ACTS.create ||
        name === CONSTRUCTION_ACTS.delete ||
        name === CONSTRUCTION_ACTS.connect ||
        name === CONSTRUCTION_ACTS.disconnect)
    ) {
      defRevCount += 1n
    }
    if (!suppressInnerJournal) {
      const phase: JournalEntry['phase'] =
        receipt.outcome === 'accepted'
          ? construction.revision === revBefore
            ? 'duplicate'
            : 'commit'
          : receipt.outcome === 'superseded'
            ? 'conflict'
            : 'rejected'
      recordJournal({
        kind: 'dispatch',
        phase,
        operation: name,
        subjectId: request.target.id,
        targetId: request.target.id,
        actor: request.entry,
        entry: request.entry,
        outcome: receipt.outcome,
        revision: construction.revision,
        ...(request.expectedRevision !== undefined && {
          expectedRevision: request.expectedRevision,
        }),
        ...(receipt.refusal && { refusal: receipt.refusal }),
      })
    }
    return receipt
  }) as typeof construction.dispatch

  const origUndo = construction.undo.bind(construction)
  construction.undo = ((): UndoResult | undefined => {
    const result = origUndo()
    if (result) {
      if (
        result.removed.length > 0 ||
        result.returned.length > 0 ||
        result.operation.name === CONSTRUCTION_ACTS.create ||
        result.operation.name === CONSTRUCTION_ACTS.delete ||
        result.operation.name === CONSTRUCTION_ACTS.connect ||
        result.operation.name === CONSTRUCTION_ACTS.disconnect
      ) {
        defRevCount += 1n
      }
      if (!suppressInnerJournal) {
        recordJournal({
          kind: 'undo',
          phase: 'commit',
          operation: `undo:${result.operation.name}`,
          subjectId: result.restored[0]?.object.id ?? result.removed[0]?.id,
          actor: 'person',
          outcome: 'accepted',
          revision: construction.revision,
        })
      }
    }
    return result
  }) as typeof construction.undo

  const dispatchCanonical: WorkbenchBundle['dispatchCanonical'] = async (req) => {
    const actor = req.actor || 'agent'
    const entryMap = (actor === 'person' ? 'pointer' : actor === 'keyboard' ? 'keyboard' : 'agent') as
      | 'pointer'
      | 'keyboard'
      | 'agent'
    if (req.requestId && seenRequests.has(req.requestId)) {
      const prev = seenRequests.get(req.requestId)!
      return {
        status: 'duplicate',
        operationId: prev.operationId,
        revision: prev.revision,
        receipt: prev.receipt,
      }
    }

    if (
      req.expectedRevision !== undefined &&
      String(req.expectedRevision) !== construction.revision
    ) {
      const refusal = {
        code: 'stale-revision',
        message: `Construction is at revision ${construction.revision}, not expected ${req.expectedRevision}.`,
      }
      const j = recordJournal({
        kind: 'dispatch',
        phase: 'conflict',
        operation: req.operation,
        subjectId: String(req.args?.subjectId ?? primarySubjectId),
        actor,
        entry: entryMap,
        ...(req.requestId !== undefined && { requestId: req.requestId }),
        outcome: 'superseded',
        revision: construction.revision,
        expectedRevision: String(req.expectedRevision),
        refusal,
      })
      return {
        status: 'conflict',
        operationId: j.operationId,
        revision: construction.revision,
        refusal,
      }
    }

    suppressInnerJournal = true
    try {
      const args = req.args ?? {}
      if (req.operation === 'undo') {
        const res = construction.undo()
        if (!res) {
          const refusal = { code: 'nothing-to-undo', message: 'Undo stack is empty.' }
          const j = recordJournal({
            kind: 'undo',
            phase: 'rejected',
            operation: 'undo',
            actor,
            ...(req.requestId !== undefined && { requestId: req.requestId }),
            outcome: 'rejected',
            revision: construction.revision,
            refusal,
          })
          return {
            status: 'rejected',
            operationId: j.operationId,
            revision: construction.revision,
            refusal,
          }
        }
        const j = recordJournal({
          kind: 'undo',
          phase: 'commit',
          operation: 'undo',
          subjectId: res.restored[0]?.object.id ?? res.removed[0]?.id,
          actor,
          ...(req.requestId !== undefined && { requestId: req.requestId }),
          outcome: 'accepted',
          revision: construction.revision,
        })
        if (req.requestId) {
          seenRequests.set(req.requestId, {
            operationId: j.operationId,
            status: 'committed',
            revision: construction.revision,
            receipt: res,
          })
        }
        return {
          status: 'committed',
          operationId: j.operationId,
          revision: construction.revision,
          receipt: res,
        }
      }

      if (req.operation === 'move') {
        const subjectId = String(args.subjectId ?? primarySubjectId)
        const point = args.point as [number, number]
        const obj = construction.object(subjectId)
        if (!obj) {
          const refusal = { code: 'unknown-target', message: `Unknown subject ${subjectId}` }
          const j = recordJournal({
            kind: 'dispatch',
            phase: 'rejected',
            operation: 'move',
            subjectId,
            actor,
            ...(req.requestId !== undefined && { requestId: req.requestId }),
            outcome: 'rejected',
            revision: construction.revision,
            refusal,
          })
          return { status: 'rejected', operationId: j.operationId, revision: construction.revision, refusal }
        }
        const opName =
          obj.definition.id === BOB_DEF_ID
            ? 'bob.move'
            : obj.definition.id === NODE_DEF_ID
              ? 'node.move'
              : 'point.move'
        const receipt = await construction.dispatch(opName, {
          target: { id: obj.id, definition: obj.definition },
          args: { x: point[0], y: point[1] },
          expectedRevision: obj.revision,
          entry: entryMap,
        })
        const status =
          receipt.outcome === 'accepted'
            ? 'committed'
            : receipt.outcome === 'superseded'
              ? 'conflict'
              : 'rejected'
        const j = recordJournal({
          kind: 'dispatch',
          phase: status === 'committed' ? 'commit' : status,
          operation: opName,
          subjectId: obj.id,
          targetId: obj.id,
          actor,
          entry: entryMap,
          ...(req.requestId !== undefined && { requestId: req.requestId }),
          outcome: receipt.outcome,
          revision: construction.revision,
          ...(req.expectedRevision !== undefined && { expectedRevision: String(req.expectedRevision) }),
          ...(receipt.refusal && { refusal: receipt.refusal }),
        })
        if (req.requestId && status === 'committed') {
          seenRequests.set(req.requestId, {
            operationId: j.operationId,
            status: 'committed',
            revision: construction.revision,
            receipt,
          })
        }
        return {
          status,
          operationId: j.operationId,
          revision: construction.revision,
          receipt,
          ...(receipt.refusal && { refusal: receipt.refusal }),
        }
      }

      if (req.operation === 'paint') {
        const subjectId = String(args.subjectId ?? FIELD_ID)
        const obj = construction.object(subjectId)
        if (!obj) {
          const refusal = { code: 'unknown-target', message: `Unknown field ${subjectId}` }
          const j = recordJournal({
            kind: 'dispatch',
            phase: 'rejected',
            operation: 'field.paint',
            subjectId,
            actor,
            ...(req.requestId !== undefined && { requestId: req.requestId }),
            outcome: 'rejected',
            revision: construction.revision,
            refusal,
          })
          return { status: 'rejected', operationId: j.operationId, revision: construction.revision, refusal }
        }
        const receipt = await construction.dispatch('field.paint', {
          target: { id: obj.id, definition: obj.definition },
          args: {
            ...(Array.isArray(args.cells) ? { cells: args.cells } : {}),
            ...(Array.isArray(args.points) ? { points: args.points } : {}),
            ...(typeof args.radius === 'number' ? { radius: args.radius } : {}),
            value: typeof args.value === 'number' ? args.value : 2,
          },
          expectedRevision: obj.revision,
          entry: entryMap,
        })
        const status = receipt.outcome === 'accepted' ? 'committed' : 'rejected'
        const j = recordJournal({
          kind: 'dispatch',
          phase: status === 'committed' ? 'commit' : 'rejected',
          operation: 'field.paint',
          subjectId: obj.id,
          targetId: obj.id,
          actor,
          entry: entryMap,
          ...(req.requestId !== undefined && { requestId: req.requestId }),
          outcome: receipt.outcome,
          revision: construction.revision,
          ...(receipt.refusal && { refusal: receipt.refusal }),
        })
        if (req.requestId && status === 'committed') {
          seenRequests.set(req.requestId, {
            operationId: j.operationId,
            status: 'committed',
            revision: construction.revision,
            receipt,
          })
        }
        return { status, operationId: j.operationId, revision: construction.revision, receipt }
      }

      if (req.operation === 'construct') {
        const subj = args.subject as {
          id: string
          kind?: string
          properties?: Record<string, unknown>
          position?: [number, number]
        }
        const pos = subj.position ?? [0, 0]
        const receipt = await construction.dispatch(CONSTRUCTION_ACTS.create, {
          target: { id: subj.id, definition: { id: NODE_DEF.id, version: NODE_DEF.version } },
          args: {
            position: { x: pos[0], y: pos[1] },
            weight: typeof subj.properties?.weight === 'number' ? subj.properties.weight : 1,
            note: typeof subj.properties?.note === 'string' ? subj.properties.note : '',
            kind: subj.kind ?? 'weighted-node',
            properties: subj.properties ? structuredClone(subj.properties) : { weight: 1 },
          },
          entry: entryMap,
        })
        const status = receipt.outcome === 'accepted' ? 'committed' : 'rejected'
        const j = recordJournal({
          kind: 'dispatch',
          phase: status === 'committed' ? 'commit' : 'rejected',
          operation: CONSTRUCTION_ACTS.create,
          subjectId: subj.id,
          targetId: subj.id,
          actor,
          entry: entryMap,
          ...(req.requestId !== undefined && { requestId: req.requestId }),
          outcome: receipt.outcome,
          revision: construction.revision,
          ...(receipt.refusal && { refusal: receipt.refusal }),
        })
        if (req.requestId && status === 'committed') {
          seenRequests.set(req.requestId, {
            operationId: j.operationId,
            status: 'committed',
            revision: construction.revision,
            receipt,
          })
        }
        return { status, operationId: j.operationId, revision: construction.revision, receipt }
      }

      if (req.operation === 'remove') {
        const subjectId = String(args.subjectId ?? '')
        const obj = construction.object(subjectId)
        if (!obj) {
          const refusal = { code: 'unknown-target', message: `Unknown subject ${subjectId}` }
          const j = recordJournal({
            kind: 'dispatch',
            phase: 'rejected',
            operation: CONSTRUCTION_ACTS.delete,
            subjectId,
            actor,
            ...(req.requestId !== undefined && { requestId: req.requestId }),
            outcome: 'rejected',
            revision: construction.revision,
            refusal,
          })
          return { status: 'rejected', operationId: j.operationId, revision: construction.revision, refusal }
        }
        const receipt = await construction.dispatch(CONSTRUCTION_ACTS.delete, {
          target: { id: obj.id, definition: obj.definition },
          args: {},
          expectedRevision: obj.revision,
          entry: entryMap,
        })
        const status = receipt.outcome === 'accepted' ? 'committed' : 'rejected'
        const j = recordJournal({
          kind: 'dispatch',
          phase: status === 'committed' ? 'commit' : 'rejected',
          operation: CONSTRUCTION_ACTS.delete,
          subjectId: obj.id,
          targetId: obj.id,
          actor,
          entry: entryMap,
          ...(req.requestId !== undefined && { requestId: req.requestId }),
          outcome: receipt.outcome,
          revision: construction.revision,
          ...(receipt.refusal && { refusal: receipt.refusal }),
        })
        if (req.requestId && status === 'committed') {
          seenRequests.set(req.requestId, {
            operationId: j.operationId,
            status: 'committed',
            revision: construction.revision,
            receipt,
          })
        }
        return { status, operationId: j.operationId, revision: construction.revision, receipt }
      }

      const refusal = { code: 'unknown-operation', message: `Unsupported canonical op: ${req.operation}` }
      const j = recordJournal({
        kind: 'dispatch',
        phase: 'rejected',
        operation: req.operation,
        actor,
        ...(req.requestId !== undefined && { requestId: req.requestId }),
        outcome: 'rejected',
        revision: construction.revision,
        refusal,
      })
      return { status: 'rejected', operationId: j.operationId, revision: construction.revision, refusal }
    } finally {
      suppressInnerJournal = false
    }
  }

  const computations: Array<WorkbenchComputationRecord> = restored
    ? structuredClone(restored.snapshot.computations ?? [])
    : []
  let activeCompId: string | null = restored ? restored.snapshot.activeComputationId ?? null : null
  const historicalRuns = restored?.historicalRuns ?? new Map<string, WorkbenchPortableSnapshot>()

  const registerComputeJob: WorkbenchBundle['registerComputeJob'] = (job) => {
    const existing = computations.find((c) => c.id === job.id)
    if (existing) return
    computations.push({
      id: job.id,
      inputRevision: job.inputRevision,
      input: structuredClone(job.input),
      value: null,
      status: 'pending',
    })
  }

  const deliverComputeResult: WorkbenchBundle['deliverComputeResult'] = (result) => {
    const idx = computations.findIndex((c) => c.id === result.id)
    const record: WorkbenchComputationRecord = {
      id: result.id,
      inputRevision: result.inputRevision,
      input: structuredClone(result.input),
      value: result.value,
      status: result.status,
    }
    if (idx >= 0) computations[idx] = record
    else computations.push(record)

    // Only promote to activeComputationId if this job's inputRevision is >= the currently active job's inputRevision!
    const currentActive = activeCompId
      ? computations.find((c) => c.id === activeCompId)
      : undefined
    const incomingRev = BigInt(result.inputRevision)
    const activeRev = currentActive ? BigInt(currentActive.inputRevision) : -1n
    if (incomingRev >= activeRev) {
      activeCompId = result.id
    }
  }

  const evaluateMetrics = (): Record<string, number> => {
    const out: Record<string, number> = {}
    const pt = construction.object(POINT_ID)?.state as QuadraticPointState | undefined
    if (pt) {
      out.energy = quadraticEnergy(pt.position, pt.rotationRadians)
      const g = quadraticGradient(pt.position, pt.rotationRadians)
      out.gradNorm = Math.hypot(g.x, g.y)
      out.x = pt.position.x
      out.y = pt.position.y
    }
    const bob = construction.object(BOB_ID)?.state as PendulumBobState | undefined
    if (bob) {
      out.radius = Math.hypot(bob.position.x - bob.pivot.x, bob.position.y - bob.pivot.y)
      out.x = bob.position.x
      out.y = bob.position.y
    }
    const fld = construction.object(FIELD_ID)?.state as PaintFieldState | undefined
    if (fld) {
      out.fieldTotal = fieldTotal(fld)
    }
    if (
      config.fixture === 'editable-construction' ||
      config.fixture === 'primitives'
    ) {
      out.constructionTotal = constructionTotal(construction)
      out.edgeCount = construction.connections().length
    }
    return out
  }

  const exportSnapshot = (): WorkbenchPortableSnapshot => ({
    identity: {
      artifactId,
      definitionId,
      runId,
      ...(parentRunId !== undefined && { parentRunId }),
    },
    fixture: config.fixture,
    revision: construction.revision,
    definitionRevision: String(defRevCount),
    step: stepCounter,
    extensions: structuredClone(extensions),
    objects: construction
      .objects()
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((o) => ({
        id: o.id,
        definition: { ...o.definition },
        revision: o.revision,
        state: structuredClone(o.state),
      })),
    connections: construction.connections(),
    computations: structuredClone(computations),
    activeComputationId: activeCompId,
  })

  return {
    fixture: config.fixture,
    config,
    artifactId,
    definitionId,
    runId,
    ...(parentRunId !== undefined && { parentRunId }),
    runtimeId,
    extensions,
    definitionRevision: () => String(defRevCount),
    stepCount: () => stepCounter,
    incrementStep: (n = 1) => {
      stepCounter += n
    },
    source,
    construction,
    control,
    context,
    run,
    primarySubjectId,
    primaryInstrument,
    journal,
    recordJournal,
    dispatchCanonical,
    computations,
    activeComputationId: () => activeCompId,
    registerComputeJob,
    deliverComputeResult,
    historicalRuns,
    exportSnapshot,
    evaluateMetrics,
  }
}

// ---------------------------------------------------------------------------
// Palette & Theme Synchronization
// ---------------------------------------------------------------------------

interface WorkbenchPalette {
  isDark: boolean
  ground: string
  surfaceAlpha: string
  ink: string
  muted: string
  accent: string
  teal: string
  gold: string
  gridLine: string
  border: string
  cellOff: string
  mono: string
  sans: string
}

function readWorkbenchPalette(): WorkbenchPalette {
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

  return {
    isDark,
    ground: token('--surface-neutral') || (isDark ? '#171614' : '#f7f4ed'),
    surfaceAlpha: isDark ? 'rgba(30, 27, 24, 0.88)' : 'rgba(255, 253, 249, 0.92)',
    ink: token('--ink') || (isDark ? '#ece7dd' : '#1b1917'),
    muted: token('--ink-muted') || (isDark ? '#a39c92' : '#655f57'),
    accent: token('--redwood') || (isDark ? '#dd7a5c' : '#c05337'),
    teal: token('--teal') || (isDark ? '#65b4a1' : '#267867'),
    gold: isDark ? '#e6b86a' : '#b7791f',
    gridLine: isDark ? 'rgba(236, 231, 221, 0.08)' : 'rgba(27, 25, 23, 0.08)',
    border: isDark ? 'rgba(236, 231, 221, 0.14)' : 'rgba(27, 25, 23, 0.14)',
    cellOff: isDark ? '#24211d' : '#ede8dd',
    mono: token('--font-mono') || 'ui-monospace, SFMono-Regular, Menlo, monospace',
    sans: token('--font-sans') || 'ui-sans-serif, system-ui, -apple-system, sans-serif',
  }
}

// ---------------------------------------------------------------------------
// Window Bridge Types (`window.__theoremWorkbench`)
// ---------------------------------------------------------------------------

export interface TheoremWorkbenchBridge {
  readonly fixture: WorkbenchFixtureName
  readonly surface: WorkbenchSurfaceMode
  readonly views: ReadonlyArray<WorkbenchViewKind>
  readonly construction: Construction
  readonly control: SharedControl
  readonly context: ContextSession
  readonly run: RunCoordinator
  identity: () => {
    artifactId: string
    definitionId: string
    runId: string
    parentRunId?: string
  }
  runtimeId: () => string
  state: () => {
    fixture: WorkbenchFixtureName
    revision: IntegerText
    definitionRevision: IntegerText
    step: number
    extensions: Record<string, unknown>
    canUndo: boolean
    undoDepth: number
    objects: ReturnType<Construction['objects']>
    connections: ReturnType<Construction['connections']>
    constraints: ReturnType<Construction['constraints']>
    containment: ReturnType<Construction['containment']>
    tombstones: ReturnType<Construction['tombstones']>
    evaluations: Record<string, number>
    computations: ReadonlyArray<WorkbenchComputationRecord>
    activeComputationId: string | null
  }
  journal: () => ReadonlyArray<JournalEntry>
  integration: () => {
    integration: ReturnType<typeof readSceneryIntegration>
    resources: ReturnType<typeof readSceneryResources>
  }
  screenToWorldMatrix: () => ScreenToWorldMatrix | null
  worldToScreen: (x: number, y: number) => { clientX: number; clientY: number } | null
  readRenderedPositions: () => Record<string, [number, number]>
  activeEditLeases: () => ReadonlyArray<unknown>
  getAddButtonScreenCenter: () => { clientX: number; clientY: number } | null
  setPendingAddition: (
    addition: {
      subject: {
        id: string
        kind: string
        properties: Record<string, unknown>
        position: [number, number]
      }
      connection?: { id: string; from: string; to: string }
    } | null,
  ) => void
  focusSubjectHandle: (subjectId: string) => boolean
  waitForSettled: () => Promise<void>
  dispatch: <TArgs = unknown>(
    name: string,
    request: SemanticRequest<TArgs>,
  ) => Promise<Receipt>
  dispatchCanonical: WorkbenchBundle['dispatchCanonical']
  execute: (steps?: number) => Promise<{
    sample: Sample
    evaluations: Record<string, number>
  }>
  enterStructure: (action: {
    kind: 'create' | 'delete' | 'edit' | 'undo' | 'connect' | 'disconnect'
    id?: string
    definitionId?: string
    operation?: string
    args?: unknown
    expectedRevision?: IntegerText
    relationship?: Relationship
    entry?: 'pointer' | 'keyboard' | 'agent'
  }) => Promise<Receipt | UndoResult | undefined>
  exportSnapshot: () => WorkbenchPortableSnapshot
  restoreSnapshot: (snapshot: WorkbenchPortableSnapshot) => void
  importPortablePackage: (snapshot: WorkbenchPortableSnapshot) => void
  activateRevision: (addition: {
    subject: {
      id: string
      kind: string
      properties: Record<string, unknown>
      position: [number, number]
    }
    connection?: { id: string; from: string; to: string }
  }) => Promise<{ parentRunId: string; runId: string }>
  readHistoricalRun: (runId: string) => WorkbenchPortableSnapshot | null
  registerComputeJob: WorkbenchBundle['registerComputeJob']
  deliverComputeResult: WorkbenchBundle['deliverComputeResult']
  openView: (view: WorkbenchViewKind) => ReadonlyArray<WorkbenchViewKind>
  present: (
    mode: WorkbenchSurfaceMode,
    theme?: 'light' | 'dark',
  ) => {
    mode: WorkbenchSurfaceMode
    composer: ReturnType<TheoremWorkbenchBridge['composerState']>
  }
  readView: (view: WorkbenchViewKind) => {
    view: WorkbenchViewKind
    mounted: boolean
    revision: IntegerText
    objects: ReadonlyArray<{ id: string; revision: IntegerText; state: unknown }>
    evaluations: Record<string, number>
    domRows?: ReadonlyArray<string>
  }
  composerState: () => {
    instanceId: string | null
    draft: string
    selection: { start: number; end: number } | null
    focused: boolean
    exclusionRect: { left: number; top: number; width: number; height: number } | null
    workspaceRect: { left: number; top: number; width: number; height: number } | null
    sceneRect: { left: number; top: number; width: number; height: number } | null
    stageCoversWorkspace: boolean
  }
  disposeSurface: () => void
  selectFixture: (fixture: WorkbenchFixtureName) => void
  undo: () => UndoResult | undefined
}

declare global {
  interface Window {
    __theoremWorkbench?: TheoremWorkbenchBridge
  }
}

// ---------------------------------------------------------------------------
// Composer Continuity Inspector (reads real floating composer DOM cleanly)
// ---------------------------------------------------------------------------

const composerIds = new WeakMap<Element, string>()
let composerIdSeq = 0

function readComposerSnapshot(stageHost: HTMLElement | null) {
  const exclusionEl =
    typeof document !== 'undefined'
      ? document.querySelector<HTMLElement>('[data-appearance-part="composer"][data-runtime-exclusion]') ??
        document.querySelector<HTMLElement>('[data-runtime-exclusion]')
      : null

  let instanceId: string | null = null
  if (exclusionEl) {
    let id = composerIds.get(exclusionEl)
    if (!id) {
      composerIdSeq += 1
      id = `composer-instance-${composerIdSeq}`
      composerIds.set(exclusionEl, id)
    }
    instanceId = id
  }

  const editable =
    exclusionEl?.querySelector<HTMLElement>(
      'textarea, [contenteditable="true"], [role="textbox"]',
    ) ?? null

  let draft = ''
  let selection: { start: number; end: number } | null = null
  if (editable instanceof HTMLTextAreaElement || editable instanceof HTMLInputElement) {
    draft = editable.value
    selection = {
      start: editable.selectionStart ?? 0,
      end: editable.selectionEnd ?? 0,
    }
  } else if (editable) {
    draft = (editable.textContent ?? '').replace(/\u200b/g, '').replace(/\u00a0/g, ' ')
    const sel = window.getSelection()
    if (sel && sel.rangeCount > 0 && editable.contains(sel.anchorNode)) {
      const range = sel.getRangeAt(0)
      const preStart = document.createRange()
      preStart.selectNodeContents(editable)
      preStart.setEnd(range.startContainer, range.startOffset)
      const preEnd = document.createRange()
      preEnd.selectNodeContents(editable)
      preEnd.setEnd(range.endContainer, range.endOffset)
      const start = preStart.toString().replace(/\u200b/g, '').length
      const end = preEnd.toString().replace(/\u200b/g, '').length
      selection = { start, end }
    }
  }

  const focused = Boolean(
    exclusionEl &&
      document.activeElement &&
      exclusionEl.contains(document.activeElement),
  )

  const rectOf = (el: Element | null) => {
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { left: r.left, top: r.top, width: r.width, height: r.height }
  }

  const workspaceEl =
    typeof document !== 'undefined'
      ? document.querySelector<HTMLElement>('[data-workspace-area]')
      : null
  const workspaceRect = rectOf(workspaceEl)
  const sceneRect = rectOf(stageHost)
  const exclusionRect = rectOf(exclusionEl)

  const stageCoversWorkspace = Boolean(
    workspaceRect &&
      sceneRect &&
      Math.abs(workspaceRect.left - sceneRect.left) <= 0.5 &&
      Math.abs(workspaceRect.top - sceneRect.top) <= 0.5 &&
      Math.abs(workspaceRect.width - sceneRect.width) <= 0.5 &&
      Math.abs(workspaceRect.height - sceneRect.height) <= 0.5,
  )

  return {
    instanceId,
    draft,
    selection,
    focused,
    exclusionRect,
    workspaceRect,
    sceneRect,
    stageCoversWorkspace,
  }
}

// ---------------------------------------------------------------------------
// Main Workbench Component
// ---------------------------------------------------------------------------

export function SceneryWorkbenchScene() {
  const initialConfig = useMemo(
    () =>
      parseWorkbenchSearch(
        typeof window !== 'undefined' ? window.location.search : '',
      ),
    [],
  )

  const [fixture, setFixture] = useState<WorkbenchFixtureName>(initialConfig.fixture)
  const [surfaceMode, setSurfaceMode] = useState<WorkbenchSurfaceMode>(initialConfig.surface)
  const [openViews, setOpenViews] = useState<Array<WorkbenchViewKind>>(initialConfig.views)
  const [rev, setRev] = useState(0)
  const [stageMounted, setStageMounted] = useState(true)
  const [bundleOverride, setBundleOverride] = useState<WorkbenchBundle | null>(null)
  const [bundleEpoch, setBundleEpoch] = useState(0)
  const [coordEntry, setCoordEntry] = useState<{ subjectId: string; text: string } | null>(null)
  const coordInputRef = useRef<HTMLInputElement | null>(null)

  const activeConfig = useMemo<WorkbenchConfig>(
    () => ({
      ...initialConfig,
      fixture,
      surface: surfaceMode,
      views: openViews,
    }),
    [initialConfig, fixture, surfaceMode, openViews],
  )

  const baseBundle = useMemo(
    () => buildWorkbenchBundle(activeConfig),
    [
      activeConfig.fixture,
      activeConfig.alpha,
      activeConfig.rotationRadians,
    ],
  )
  const bundle = bundleOverride ?? baseBundle

  // Apply explicit ?theme=light|dark query param cleanly
  useEffect(() => {
    if (!initialConfig.theme || typeof document === 'undefined') return
    const root = document.documentElement
    const prevDark = root.classList.contains('dark')
    const prevAttr = root.getAttribute('data-theme')
    root.classList.toggle('dark', initialConfig.theme === 'dark')
    root.setAttribute('data-theme', initialConfig.theme)
    return () => {
      root.classList.toggle('dark', prevDark)
      if (prevAttr === null) root.removeAttribute('data-theme')
      else root.setAttribute('data-theme', prevAttr)
    }
  }, [initialConfig.theme])

  const [palette, setPalette] = useState<WorkbenchPalette>(() => readWorkbenchPalette())
  const paletteRef = useRef(palette)
  paletteRef.current = palette

  useEffect(() => {
    if (typeof document === 'undefined') return
    const refresh = () => setPalette(readWorkbenchPalette())
    refresh()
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
  }, [initialConfig.theme])

  const stageWrapRef = useRef<HTMLDivElement | null>(null)
  const tableRef = useRef<HTMLTableElement | null>(null)
  const surfaceRef = useRef<ScenerySurfaceHandle | null>(null)
  const probeRef = useRef<SceneryProbeGateInstance<number> | null>(null)
  const compareRef = useRef<SceneryCompareKeepInstance<number> | null>(null)
  const editRef = useRef<SceneryStructuralEditInstance | null>(null)
  const brushRef = useRef<SceneryRegionBrushInstance<number> | null>(null)
  const grabHandlesRef = useRef<Map<string, SceneryGrabHandleInstance>>(new Map())
  const pendingAdditionRef = useRef<{
    subject: {
      id: string
      kind: string
      properties: Record<string, unknown>
      position: [number, number]
    }
    connection?: { id: string; from: string; to: string }
  } | null>(null)
  const redrawRef = useRef<(() => void) | null>(null)

  // Keyboard precision coordinate entry affordance: press 'g' while a Scenery subject is focused
  useEffect(() => {
    if (typeof window === 'undefined') return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'g' && event.key !== 'G') return
      const active = document.activeElement
      if (
        active instanceof HTMLTextAreaElement ||
        active instanceof HTMLInputElement ||
        (active instanceof HTMLElement && active.isContentEditable)
      ) {
        return
      }
      const primaryId = bundle.primarySubjectId
      if (!grabHandlesRef.current.has(primaryId)) return
      event.preventDefault()
      setCoordEntry({ subjectId: primaryId, text: '' })
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [bundle])

  useEffect(() => {
    if (coordEntry && coordInputRef.current) {
      coordInputRef.current.focus()
    }
  }, [coordEntry?.subjectId])

  // Keep React & instruments synced with canonical Construction
  useEffect(() => {
    const unsub = bundle.construction.subscribe(() => {
      setRev((r) => r + 1)
      probeRef.current?.sync()
      compareRef.current?.sync()
      editRef.current?.sync()
      redrawRef.current?.()
    })
    return () => {
      unsub()
      bundle.run.dispose()
    }
  }, [bundle])

  useEffect(() => {
    redrawRef.current?.()
    surfaceRef.current?.renderNow()
  }, [palette])

  const domainBounds = useMemo(() => {
    if (fixture === 'paint-field') return new Bounds2(-0.8, -0.8, 5.8, 5.8)
    if (fixture === 'constrained-pendulum') return new Bounds2(-3.6, -3.2, 3.6, 3.2)
    if (fixture === 'editable-construction') return new Bounds2(-4.4, -3.4, 4.4, 3.4)
    if (fixture === 'primitives') return new Bounds2(-5.4, -3.8, 5.4, 3.8)
    return new Bounds2(-4.8, -4.6, 4.8, 4.6)
  }, [fixture])

  const handleMount = useCallback(
    (surface: ScenerySurfaceHandle) => {
      surfaceRef.current = surface
      const disposers: Array<() => void> = []

      const backdropLayer = new Node({ pickable: false })
      const interactiveLayer = new Node()
      const overlayLayer = new Node()
      surface.root.addChild(backdropLayer)
      surface.root.addChild(interactiveLayer)
      surface.root.addChild(overlayLayer)

      let createdCounter = 0

      if (fixture === 'quadratic-point') {
        const dragBounds = new Bounds2(-4, -4, 4, 4)

        const reconciler = reconcileScenerySubjects({
          surface,
          construction: bundle.construction,
          filter: (inst) => inst.definition.id === POINT_DEF.id,
          mount: (inst) => {
            const h: SceneryGrabHandleInstance = createSceneryGrabHandle<
              QuadraticPointState,
              { x: number; y: number }
            >({
              surface,
              parent: interactiveLayer,
              construction: bundle.construction,
              control: bundle.control,
              context: bundle.context,
              source: bundle.source,
              subjectId: inst.id,
              operation: 'point.move',
              dragBounds,
              readPosition: (s) => s.position,
              toArgs: (pt) => ({ x: pt.x, y: pt.y }),
              radius: 13,
              fill: inst.id === POINT_ID ? paletteRef.current.accent : paletteRef.current.teal,
              stroke: '#fffdf9',
              label: inst.id,
              applyOffset: false,
              keyboardStep: 0.25,
              keyboardPrecisionStep: 0.05,
              onCancel: (reason) => {
                bundle.recordJournal({
                  kind: 'dispatch',
                  phase: 'cancel',
                  operation: 'point.move',
                  subjectId: inst.id,
                  targetId: inst.id,
                  actor: 'person',
                  entry: 'pointer',
                  outcome: `cancelled:${reason}`,
                  revision: bundle.construction.revision,
                })
              },
            })
            grabHandlesRef.current.set(inst.id, h)
            return () => {
              grabHandlesRef.current.delete(inst.id)
              h.dispose()
            }
          },
        })
        disposers.push(() => reconciler.dispose())

        const probe = createSceneryProbeGate<number>({
          surface,
          parent: overlayLayer,
          instrument: bundle.primaryInstrument,
          site: () => ({ run: bundle.run, construction: bundle.construction }),
          initialPosition: { x: 2.0, y: -2.0 },
          dragBounds: new Bounds2(-4.2, -3.8, 3.6, 3.8),
          accent: paletteRef.current.teal,
        })
        probeRef.current = probe
        disposers.push(() => probe.dispose())

        const compare = createSceneryCompareKeep<number>({
          surface,
          parent: overlayLayer,
          subjectId: POINT_ID,
          title: 'Compare Outcomes',
          position: { x: 16, y: 16 },
          readCurrentMeasurements: () => {
            const latest = bundle.primaryInstrument.latest({
              run: bundle.run,
              construction: bundle.construction,
            })
            return latest ? [latest] : []
          },
        })
        compareRef.current = compare
        disposers.push(() => compare.dispose())

        const edit = createSceneryStructuralEdit({
          surface,
          parent: overlayLayer,
          construction: bundle.construction,
          subjectId: POINT_ID,
          initialSelectedId: POINT_ID,
          position: { x: 16, y: 136 },
          nextCreateSpec: () => {
            createdCounter += 1
            const px = -2 + ((createdCounter * 0.9) % 4)
            const py = -1.5 + ((createdCounter * 0.7) % 3)
            return {
              id: `point:extra-${createdCounter}`,
              definition: { id: POINT_DEF.id, version: POINT_DEF.version },
              args: {
                position: { x: px, y: py },
                alpha: activeConfig.alpha,
                rotationRadians: activeConfig.rotationRadians,
              },
              previewPosition: { x: px, y: py },
            }
          },
        })
        editRef.current = edit
        disposers.push(() => edit.dispose())
      } else if (fixture === 'constrained-pendulum') {
        const handle = createSceneryGrabHandle<
          PendulumBobState,
          { x: number; y: number }
        >({
          surface,
          parent: interactiveLayer,
          construction: bundle.construction,
          control: bundle.control,
          context: bundle.context,
          source: bundle.source,
          subjectId: BOB_ID,
          operation: 'bob.move',
          mapPosition: (pt) => {
            const projected = projectRadial({ x: pt.x, y: pt.y }, { x: 0, y: 0 }, BOB_LENGTH)
            return new Vector2(projected.x, projected.y)
          },
          readPosition: (s) => s.position,
          toArgs: (pt) => ({ x: pt.x, y: pt.y }),
          radius: 15,
          fill: paletteRef.current.accent,
          stroke: '#fffdf9',
          label: BOB_ID,
          applyOffset: false,
          keyboardStep: 0.25,
          keyboardPrecisionStep: 0.05,
          onCancel: (reason) => {
            bundle.recordJournal({
              kind: 'dispatch',
              phase: 'cancel',
              operation: 'bob.move',
              subjectId: BOB_ID,
              targetId: BOB_ID,
              actor: 'person',
              entry: 'pointer',
              outcome: `cancelled:${reason}`,
              revision: bundle.construction.revision,
            })
          },
        })
        grabHandlesRef.current.set(BOB_ID, handle)
        disposers.push(() => {
          grabHandlesRef.current.delete(BOB_ID)
          handle.dispose()
        })

        const probe = createSceneryProbeGate<number>({
          surface,
          parent: overlayLayer,
          instrument: bundle.primaryInstrument,
          site: () => ({ run: bundle.run, construction: bundle.construction }),
          initialPosition: { x: -2.6, y: 1.6 },
          accent: paletteRef.current.teal,
        })
        probeRef.current = probe
        disposers.push(() => probe.dispose())
      } else if (fixture === 'paint-field') {
        const brush: SceneryRegionBrushInstance<number> = createSceneryRegionBrush<
          PaintFieldState,
          number,
          { cells: ReadonlyArray<GridCell>; value: number }
        >({
          surface,
          parent: interactiveLayer,
          construction: bundle.construction,
          control: bundle.control,
          context: bundle.context,
          source: bundle.source,
          subjectId: FIELD_ID,
          operation: 'field.paint',
          width: 5,
          height: 5,
          gridBounds: new Bounds2(0, 0, 5, 5),
          radius: 0.45,
          brushValue: 2,
          label: '5×5 paint field μ',
          readCell: (st, col, row) => st.cells[row]?.[col] ?? 0,
          toArgs: ({ cells, value }) => ({ cells, value }),
          cellFill: (val, isPreview) => {
            const p = paletteRef.current
            if (isPreview) return p.gold
            return val > 0 ? p.accent : p.cellOff
          },
        })
        brushRef.current = brush
        disposers.push(() => {
          brushRef.current = null
          brush.dispose()
        })

        const probe = createSceneryProbeGate<number>({
          surface,
          parent: overlayLayer,
          instrument: bundle.primaryInstrument,
          site: () => ({ run: bundle.run, construction: bundle.construction }),
          initialPosition: { x: 4.1, y: 4.6 },
          accent: paletteRef.current.teal,
        })
        probeRef.current = probe
        disposers.push(() => probe.dispose())
      } else if (fixture === 'editable-construction') {
        const reconciler = reconcileScenerySubjects({
          surface,
          construction: bundle.construction,
          filter: (inst) => inst.definition.id === NODE_DEF.id,
          mount: (inst) => {
            const h = createSceneryGrabHandle<GraphNodeState, { x: number; y: number }>({
              surface,
              parent: interactiveLayer,
              construction: bundle.construction,
              control: bundle.control,
              context: bundle.context,
              source: bundle.source,
              subjectId: inst.id,
              operation: 'node.move',
              dragBounds: new Bounds2(-3.8, -2.8, 3.8, 2.8),
              readPosition: (s) => s.position,
              toArgs: (pt) => ({ x: pt.x, y: pt.y }),
              radius: 16,
              fill:
                inst.id === NODE_ALPHA_ID
                  ? paletteRef.current.accent
                  : paletteRef.current.teal,
              stroke: '#fffdf9',
              label: inst.id,
              formatReadout: (pt) => {
                const st = bundle.construction.object(inst.id)?.state as
                  | GraphNodeState
                  | undefined
                return `${inst.id} w=${st?.weight ?? 0} (${pt.x.toFixed(1)}, ${pt.y.toFixed(1)})`
              },
            })
            grabHandlesRef.current.set(inst.id, h)
            return () => {
              grabHandlesRef.current.delete(inst.id)
              h.dispose()
            }
          },
        })
        disposers.push(() => reconciler.dispose())

        const alphaObj = bundle.construction.object(NODE_ALPHA_ID)!
        const connection = createSceneryConnection({
          surface,
          parent: interactiveLayer,
          construction: bundle.construction,
          from: { id: alphaObj.id, definition: alphaObj.definition },
          fromPort: 'out',
          kind: 'signal-connection',
          points: (): ReadonlyArray<Attachment> =>
            bundle.construction
              .objects()
              .filter((o) => o.definition.id === NODE_DEF.id)
              .map((o) => ({
                object: { id: o.id, definition: o.definition },
                port: 'in',
              })),
          name: (pt) => `edge:${alphaObj.id}->${pt.object.id}`,
          accepts: (pt, c) => {
            if (pt.object.id === alphaObj.id) {
              return {
                code: 'self-connection',
                message: 'Self-loop refused: connect to a distinct target node.',
              }
            }
            const dup = c
              .connections()
              .some(
                (r) =>
                  r.from.object.id === alphaObj.id &&
                  r.to.object.id === pt.object.id,
              )
            if (dup) {
              return {
                code: 'duplicate-connection',
                message: `${alphaObj.id} is already connected to ${pt.object.id}.`,
              }
            }
            return undefined
          },
          portPosition: (objectId, port) => {
            const st = bundle.construction.object(objectId)?.state as
              | GraphNodeState
              | undefined
            const p = st?.position ?? { x: 0, y: 0 }
            return { x: p.x + (port === 'out' ? 0.45 : -0.45), y: p.y }
          },
        })
        disposers.push(() => connection.dispose())

        const edit = createSceneryStructuralEdit({
          surface,
          parent: overlayLayer,
          construction: bundle.construction,
          subjectId: NODE_ALPHA_ID,
          initialSelectedId: NODE_BETA_ID,
          position: { x: 16, y: 16 },
          nextCreateSpec: () => {
            const pending = pendingAdditionRef.current
            if (pending) {
              const s = pending.subject
              return {
                id: s.id,
                definition: { id: NODE_DEF.id, version: NODE_DEF.version },
                args: {
                  position: { x: s.position[0], y: s.position[1] },
                  weight:
                    typeof s.properties.weight === 'number'
                      ? s.properties.weight
                      : 1,
                  note:
                    typeof s.properties.note === 'string' ? s.properties.note : '',
                  kind: s.kind,
                  properties: structuredClone(s.properties),
                },
                previewPosition: { x: s.position[0], y: s.position[1] },
              }
            }
            createdCounter += 1
            const px = -1.2 + createdCounter * 1.1
            const py = -1.2
            return {
              id: `node:n${createdCounter}`,
              definition: { id: NODE_DEF.id, version: NODE_DEF.version },
              args: {
                position: { x: clamp4(px), y: py },
                weight: 4,
                note: `created #${createdCounter}`,
                kind: 'weighted-node',
                properties: { weight: 4, note: `created #${createdCounter}` },
                extensions: { createdIndex: createdCounter },
              },
              previewPosition: { x: clamp4(px), y: py },
            }
          },
          onCreate: (receipt) => {
            const pending = pendingAdditionRef.current
            if (receipt.outcome === 'accepted' && pending?.connection) {
              const conn = pending.connection
              pendingAdditionRef.current = null
              const fromObj = bundle.construction.object(conn.from)
              const toObj = bundle.construction.object(conn.to)
              if (fromObj && toObj) {
                void bundle.construction.dispatch(CONSTRUCTION_ACTS.connect, {
                  target: { id: fromObj.id, definition: fromObj.definition },
                  args: {
                    relationship: {
                      kind: 'signal-connection',
                      id: conn.id,
                      from: {
                        object: { id: fromObj.id, definition: fromObj.definition },
                        port: 'out',
                      },
                      to: {
                        object: { id: toObj.id, definition: toObj.definition },
                        port: 'in',
                      },
                    },
                  },
                  entry: 'pointer',
                })
              }
            }
          },
        })
        editRef.current = edit
        disposers.push(() => edit.dispose())

        const probe = createSceneryProbeGate<number>({
          surface,
          parent: overlayLayer,
          instrument: bundle.primaryInstrument,
          site: () => ({ run: bundle.run, construction: bundle.construction }),
          initialPosition: { x: 0, y: 2.2 },
          accent: paletteRef.current.teal,
        })
        probeRef.current = probe
        disposers.push(() => probe.dispose())
      } else {
        // 'primitives': ALL 6 rendered Scenery primitives live on one stage!
        // 1. grab (SceneryVectorHandle)
        const vec = createSceneryVectorHandle<
          QuadraticPointState,
          { x: number; y: number }
        >({
          surface,
          parent: interactiveLayer,
          construction: bundle.construction,
          control: bundle.control,
          context: bundle.context,
          source: bundle.source,
          subjectId: POINT_ID,
          operation: 'point.move',
          origin: { x: -4.2, y: 1.6 },
          dragBounds: new Bounds2(-4.8, 0.2, -0.4, 3.2),
          readPosition: (s) => s.position,
          toArgs: (pt) => ({ x: pt.x, y: pt.y }),
          radius: 12,
          fill: paletteRef.current.accent,
          stroke: '#fffdf9',
          vectorStroke: paletteRef.current.gold,
          label: 'Grab/Vector',
          applyOffset: false,
        })
        grabHandlesRef.current.set(POINT_ID, vec)
        disposers.push(() => {
          grabHandlesRef.current.delete(POINT_ID)
          vec.dispose()
        })

        // 2. paint (SceneryRegionBrush)
        const brush = createSceneryRegionBrush<
          PaintFieldState,
          number,
          { cells: ReadonlyArray<GridCell>; value: number }
        >({
          surface,
          parent: interactiveLayer,
          construction: bundle.construction,
          control: bundle.control,
          context: bundle.context,
          source: bundle.source,
          subjectId: FIELD_ID,
          operation: 'field.paint',
          width: 5,
          height: 5,
          gridBounds: new Bounds2(0.8, -0.4, 4.4, 2.8),
          radius: 0.42,
          brushValue: 2,
          label: 'Region Brush',
          readCell: (st, col, row) => st.cells[row]?.[col] ?? 0,
          toArgs: ({ cells, value }) => ({ cells, value }),
          cellFill: (val, isPreview) => {
            const p = paletteRef.current
            if (isPreview) return p.gold
            return val > 0 ? p.teal : p.cellOff
          },
        })
        disposers.push(() => brush.dispose())

        // 3. connect (SceneryConnection)
        const alphaObj = bundle.construction.object(NODE_ALPHA_ID)!
        const conn = createSceneryConnection({
          surface,
          parent: interactiveLayer,
          construction: bundle.construction,
          from: { id: alphaObj.id, definition: alphaObj.definition },
          fromPort: 'out',
          kind: 'signal-connection',
          points: () =>
            bundle.construction
              .objects()
              .filter((o) => o.definition.id === NODE_DEF.id)
              .map((o) => ({
                object: { id: o.id, definition: o.definition },
                port: 'in',
              })),
          name: (pt) => `edge:${alphaObj.id}->${pt.object.id}`,
          accepts: (pt) =>
            pt.object.id === alphaObj.id
              ? { code: 'self-loop', message: 'Cannot connect a port to itself.' }
              : undefined,
          portPosition: (objectId, port) => {
            const st = bundle.construction.object(objectId)?.state as
              | GraphNodeState
              | undefined
            const p = st?.position ?? { x: -2, y: -1.8 }
            return { x: p.x + (port === 'out' ? 0.35 : -0.35), y: p.y }
          },
        })
        disposers.push(() => conn.dispose())

        // 4. probe (SceneryProbeGate)
        const probe = createSceneryProbeGate<number>({
          surface,
          parent: overlayLayer,
          instrument: bundle.primaryInstrument,
          site: () => ({ run: bundle.run, construction: bundle.construction }),
          initialPosition: { x: 1.4, y: -2.0 },
          accent: paletteRef.current.teal,
        })
        probeRef.current = probe
        disposers.push(() => probe.dispose())

        // 5. compare (SceneryCompareKeep)
        const compare = createSceneryCompareKeep<number>({
          surface,
          parent: overlayLayer,
          subjectId: POINT_ID,
          title: 'Compare Outcomes',
          position: { x: 16, y: 16 },
          readCurrentMeasurements: () => {
            const latest = bundle.primaryInstrument.latest({
              run: bundle.run,
              construction: bundle.construction,
            })
            return latest ? [latest] : []
          },
        })
        compareRef.current = compare
        disposers.push(() => compare.dispose())

        // 6. edit (SceneryStructuralEdit)
        const edit = createSceneryStructuralEdit({
          surface,
          parent: overlayLayer,
          construction: bundle.construction,
          subjectId: NODE_ALPHA_ID,
          initialSelectedId: NODE_BETA_ID,
          position: { x: 16, y: 136 },
          nextCreateSpec: () => {
            createdCounter += 1
            return {
              id: `node:prim-${createdCounter}`,
              definition: { id: NODE_DEF.id, version: NODE_DEF.version },
              args: {
                position: { x: -2.0 + createdCounter * 0.7, y: -2.7 },
                weight: 2,
                note: 'primitive stage node',
              },
              previewPosition: { x: -2.0 + createdCounter * 0.7, y: -2.7 },
            }
          },
        })
        editRef.current = edit
        disposers.push(() => edit.dispose())
      }

      const redrawBackdrop = () => {
        if (surface.disposed) return
        const p = paletteRef.current
        const { width: vw, height: vh } = surface.transform.viewport
        backdropLayer.removeAllChildren()

        // Full-bleed ground
        backdropLayer.addChild(
          new Rectangle(0, 0, vw, vh, { fill: p.ground, pickable: false }),
        )

        // Subtle architectural coordinate grid
        const gridShape = new Shape()
        const minX = Math.floor(domainBounds.minX) - 1
        const maxX = Math.ceil(domainBounds.maxX) + 1
        const minY = Math.floor(domainBounds.minY) - 1
        const maxY = Math.ceil(domainBounds.maxY) + 1
        for (let gx = minX; gx <= maxX; gx++) {
          const a = surface.transform.modelToViewXY(gx, minY)
          const b = surface.transform.modelToViewXY(gx, maxY)
          gridShape.moveTo(a.x, a.y).lineTo(b.x, b.y)
        }
        for (let gy = minY; gy <= maxY; gy++) {
          const a = surface.transform.modelToViewXY(minX, gy)
          const b = surface.transform.modelToViewXY(maxX, gy)
          gridShape.moveTo(a.x, a.y).lineTo(b.x, b.y)
        }
        backdropLayer.addChild(
          new Path(gridShape, {
            stroke: p.gridLine,
            lineWidth: 1,
            pickable: false,
          }),
        )

        if (fixture === 'quadratic-point') {
          // Elliptical iso-energy contours rotated by rotationRadians
          const cosR = Math.cos(activeConfig.rotationRadians)
          const sinR = Math.sin(activeConfig.rotationRadians)
          for (const level of [0.15, 0.5, 1.2, 2.5, 4.5, 7.5]) {
            const a = Math.sqrt(2 * level)
            const b = Math.sqrt(16 * level)
            const s = new Shape()
            for (let i = 0; i <= 72; i++) {
              const t = (i / 72) * Math.PI * 2
              const u = a * Math.cos(t)
              const v = b * Math.sin(t)
              const wx = u * cosR - v * sinR
              const wy = u * sinR + v * cosR
              const pt = surface.transform.modelToViewXY(wx, wy)
              if (i === 0) s.moveTo(pt.x, pt.y)
              else s.lineTo(pt.x, pt.y)
            }
            s.close()
            backdropLayer.addChild(
              new Path(s, {
                stroke: p.teal,
                opacity: 0.28,
                lineWidth: 1.1,
                pickable: false,
              }),
            )
          }
          // Bounds box [-4, 4] × [-4, 4]
          const c0 = surface.transform.modelToViewXY(-4, -4)
          const c1 = surface.transform.modelToViewXY(4, -4)
          const c2 = surface.transform.modelToViewXY(4, 4)
          const c3 = surface.transform.modelToViewXY(-4, 4)
          backdropLayer.addChild(
            new Path(
              new Shape()
                .moveTo(c0.x, c0.y)
                .lineTo(c1.x, c1.y)
                .lineTo(c2.x, c2.y)
                .lineTo(c3.x, c3.y)
                .close(),
              {
                stroke: p.border,
                lineWidth: 1.5,
                lineDash: [6, 5],
                pickable: false,
              },
            ),
          )
        } else if (fixture === 'constrained-pendulum') {
          const pivotV = surface.transform.modelToViewXY(0, 0)
          const radiusPx = BOB_LENGTH * surface.transform.pixelsPerUnit
          backdropLayer.addChild(
            new Circle(radiusPx, {
              x: pivotV.x,
              y: pivotV.y,
              fill: null,
              stroke: p.teal,
              opacity: 0.35,
              lineWidth: 1.5,
              lineDash: [6, 5],
              pickable: false,
            }),
          )
          const bobSt = bundle.construction.object(BOB_ID)?.state as
            | PendulumBobState
            | undefined
          if (bobSt) {
            const bobV = surface.transform.modelToViewXY(
              bobSt.position.x,
              bobSt.position.y,
            )
            backdropLayer.addChild(
              new Path(new Shape().moveTo(pivotV.x, pivotV.y).lineTo(bobV.x, bobV.y), {
                stroke: p.ink,
                opacity: 0.72,
                lineWidth: 2.5,
                pickable: false,
              }),
            )
          }
          backdropLayer.addChild(
            new Circle(6, {
              x: pivotV.x,
              y: pivotV.y,
              fill: p.ink,
              stroke: p.ground,
              lineWidth: 2,
              pickable: false,
            }),
          )
          backdropLayer.addChild(
            new Text('pivot (0, 0) · L = 2', {
              font: `600 10.5px ${p.mono}`,
              fill: p.muted,
              centerX: pivotV.x,
              top: pivotV.y + 14,
              pickable: false,
            }),
          )
        } else if (fixture === 'primitives') {
          // Draw subtle node badges for the connect nodes
          for (const obj of bundle.construction.objects()) {
            if (obj.definition.id !== NODE_DEF.id) continue
            const st = obj.state as GraphNodeState
            const v = surface.transform.modelToViewXY(st.position.x, st.position.y)
            backdropLayer.addChild(
              new Circle(18, {
                x: v.x,
                y: v.y,
                fill: p.surfaceAlpha,
                stroke: p.border,
                lineWidth: 1.5,
                pickable: false,
              }),
            )
            backdropLayer.addChild(
              new Text(obj.id, {
                font: `600 10px ${p.mono}`,
                fill: p.ink,
                centerX: v.x,
                top: v.y + 22,
                pickable: false,
              }),
            )
          }
        }

        // Responsive scaling of overlay panels on narrow viewports
        const isNarrow = vw < 520
        if (compareRef.current) {
          compareRef.current.node.setScaleMagnitude(isNarrow ? 0.76 : 1)
          compareRef.current.node.setTranslation(14, isNarrow ? 58 : 16)
        }
        if (editRef.current) {
          editRef.current.node.setScaleMagnitude(isNarrow ? 0.76 : 1)
          if (fixture === 'quadratic-point' || fixture === 'primitives') {
            editRef.current.node.setTranslation(14, isNarrow ? 154 : 136)
          } else {
            editRef.current.node.setTranslation(14, isNarrow ? 58 : 16)
          }
        }

        surface.renderNow()
      }

      redrawRef.current = redrawBackdrop
      const unsubTransform = surface.transform.subscribe(redrawBackdrop)
      redrawBackdrop()

      return () => {
        unsubTransform()
        redrawRef.current = null
        for (const fn of disposers.reverse()) fn()
        probeRef.current = null
        compareRef.current = null
        editRef.current = null
        surfaceRef.current = null
      }
    },
    [bundle, fixture, domainBounds, activeConfig.alpha, activeConfig.rotationRadians],
  )

  // Expose clean read-only + canonical `window.__theoremWorkbench` bridge
  useEffect(() => {
    const bridge: TheoremWorkbenchBridge = {
      get fixture() {
        return fixture
      },
      get surface() {
        return surfaceMode
      },
      get views() {
        return openViews
      },
      construction: bundle.construction,
      control: bundle.control,
      context: bundle.context,
      run: bundle.run,
      identity: () => ({
        artifactId: bundle.artifactId,
        definitionId: bundle.definitionId,
        runId: bundle.runId,
        ...(bundle.parentRunId !== undefined && { parentRunId: bundle.parentRunId }),
      }),
      runtimeId: () => bundle.runtimeId,
      state: () => ({
        fixture,
        revision: bundle.construction.revision,
        definitionRevision: bundle.definitionRevision(),
        step: bundle.stepCount(),
        extensions: structuredClone(bundle.extensions),
        canUndo: bundle.construction.canUndo,
        undoDepth: bundle.construction.undoDepth,
        objects: bundle.construction.objects(),
        connections: bundle.construction.connections(),
        constraints: bundle.construction.constraints(),
        containment: bundle.construction.containment(),
        tombstones: bundle.construction.tombstones(),
        evaluations: bundle.evaluateMetrics(),
        computations: structuredClone(bundle.computations),
        activeComputationId: bundle.activeComputationId(),
      }),
      journal: () => [...bundle.journal],
      integration: () => ({
        integration: readSceneryIntegration(bundle.artifactId),
        resources: readSceneryResources(),
      }),
      screenToWorldMatrix: () => surfaceRef.current?.screenToWorldMatrix() ?? null,
      worldToScreen: (x, y) => {
        const s = surfaceRef.current
        if (!s || s.disposed) return null
        const box = s.display.domElement.getBoundingClientRect()
        const viewPt = s.transform.modelToViewXY(x, y)
        return { clientX: box.left + viewPt.x, clientY: box.top + viewPt.y }
      },
      readRenderedPositions: () => {
        const s = surfaceRef.current
        if (!s || s.disposed) return {}
        const out: Record<string, [number, number]> = {}
        for (const [id, handle] of grabHandlesRef.current.entries()) {
          const domPt = s.transform.viewToModelXY(handle.node.x, handle.node.y)
          out[id] = [domPt.x, domPt.y]
        }
        return out
      },
      activeEditLeases: () =>
        bundle.construction
          .objects()
          .map((o) => bundle.control.holding({ id: o.id, definition: o.definition }))
          .filter((l): l is NonNullable<typeof l> => Boolean(l)),
      getAddButtonScreenCenter: () => {
        const s = surfaceRef.current
        const ed = editRef.current
        if (!s || s.disposed || !ed) return null
        const findAddBtn = (node: Node): Node | null => {
          if (typeof node.accessibleName === 'string' && /add new subject/i.test(node.accessibleName)) {
            return node
          }
          for (const child of node.children) {
            const found = findAddBtn(child)
            if (found) return found
          }
          return null
        }
        const addBtnNode = findAddBtn(ed.node) ?? ed.node.children[1]?.children?.[0] ?? ed.node.children[1]
        if (!addBtnNode) return null
        const box = s.display.domElement.getBoundingClientRect()
        const gb = addBtnNode.getGlobalBounds()
        if (!gb.isFinite()) return null
        return {
          clientX: box.left + gb.centerX,
          clientY: box.top + gb.centerY,
        }
      },
      setPendingAddition: (addition) => {
        pendingAdditionRef.current = addition ? structuredClone(addition) : null
      },
      focusSubjectHandle: (subjectId) => {
        const stage = surfaceRef.current?.display.domElement
        if (!stage) return false
        const handle = grabHandlesRef.current.get(subjectId)
        if (!handle) return false
        const pdom = stage.querySelector<HTMLElement>('[role="application"][tabindex]')
        if (pdom) {
          pdom.focus()
          return true
        }
        return false
      },
      waitForSettled: async () => {
        const pending: Array<Promise<unknown>> = []
        for (const h of grabHandlesRef.current.values()) {
          pending.push(h.whenSettled())
        }
        if (brushRef.current) pending.push(brushRef.current.whenSettled())
        if (editRef.current) pending.push(editRef.current.whenSettled())
        await Promise.all(pending)
      },
      dispatch: (name, request) => bundle.construction.dispatch(name, request),
      dispatchCanonical: (req) => bundle.dispatchCanonical(req),
      execute: async (steps = 1) => {
        const count = Math.max(1, Math.trunc(steps))
        const sample = await bundle.run.step(String(count))
        bundle.incrementStep(count)
        bundle.recordJournal({
          kind: 'execute',
          phase: 'commit',
          operation: `run.step(${count})`,
          actor: 'agent',
          outcome: 'accepted',
          revision: bundle.construction.revision,
        })
        probeRef.current?.sync()
        compareRef.current?.sync()
        redrawRef.current?.()
        return { sample, evaluations: bundle.evaluateMetrics() }
      },
      enterStructure: async (action) => {
        const entry = action.entry ?? 'pointer'
        if (action.kind === 'undo') {
          return bundle.construction.undo()
        }
        if (action.kind === 'create') {
          const defId =
            action.definitionId ??
            (fixture === 'editable-construction' ? NODE_DEF.id : POINT_DEF.id)
          const id = action.id ?? `obj:created-${Date.now()}`
          return bundle.construction.dispatch(CONSTRUCTION_ACTS.create, {
            target: { id, definition: { id: defId, version: '1' } },
            args: action.args ?? {},
            ...(action.expectedRevision !== undefined && {
              expectedRevision: action.expectedRevision,
            }),
            entry,
          })
        }
        if (action.kind === 'delete') {
          const targetId = action.id ?? bundle.primarySubjectId
          const inst = bundle.construction.object(targetId)
          const target: ObjectRef = inst
            ? { id: inst.id, definition: inst.definition }
            : { id: targetId, definition: { id: POINT_DEF.id, version: '1' } }
          return bundle.construction.dispatch(CONSTRUCTION_ACTS.delete, {
            target,
            args: {},
            ...(action.expectedRevision !== undefined && {
              expectedRevision: action.expectedRevision,
            }),
            entry,
          })
        }
        if (action.kind === 'connect' && action.relationship) {
          const target = bundle.construction.object(bundle.primarySubjectId)
          return bundle.construction.dispatch(CONSTRUCTION_ACTS.connect, {
            target: target
              ? { id: target.id, definition: target.definition }
              : { id: NODE_ALPHA_ID, definition: { id: NODE_DEF.id, version: '1' } },
            args: { relationship: action.relationship },
            ...(action.expectedRevision !== undefined && {
              expectedRevision: action.expectedRevision,
            }),
            entry,
          })
        }
        if (action.kind === 'disconnect' && action.relationship) {
          const target = bundle.construction.object(bundle.primarySubjectId)
          return bundle.construction.dispatch(CONSTRUCTION_ACTS.disconnect, {
            target: target
              ? { id: target.id, definition: target.definition }
              : { id: NODE_ALPHA_ID, definition: { id: NODE_DEF.id, version: '1' } },
            args: { relationship: action.relationship },
            ...(action.expectedRevision !== undefined && {
              expectedRevision: action.expectedRevision,
            }),
            entry,
          })
        }
        const targetId = action.id ?? bundle.primarySubjectId
        const inst = bundle.construction.object(targetId)
        const target: ObjectRef = inst
          ? { id: inst.id, definition: inst.definition }
          : { id: targetId, definition: { id: NODE_DEF.id, version: '1' } }
        return bundle.construction.dispatch(action.operation ?? 'node.setWeight', {
          target,
          args: action.args ?? {},
          ...(action.expectedRevision !== undefined && {
            expectedRevision: action.expectedRevision,
          }),
          entry,
        })
      },
      exportSnapshot: () => bundle.exportSnapshot(),
      restoreSnapshot: (snapshot) => {
        const next = buildWorkbenchBundle(
          { ...activeConfig, fixture: snapshot.fixture, extensions: snapshot.extensions },
          { snapshot, historicalRuns: new Map(bundle.historicalRuns) },
        )
        setBundleOverride(next)
        setBundleEpoch((e) => e + 1)
      },
      importPortablePackage: (snapshot) => {
        const next = buildWorkbenchBundle(
          { ...activeConfig, fixture: snapshot.fixture, extensions: snapshot.extensions },
          {
            snapshot,
            runtimeId: bundle.runtimeId,
            historicalRuns: new Map(bundle.historicalRuns),
          },
        )
        setBundleOverride(next)
        setBundleEpoch((e) => e + 1)
      },
      activateRevision: async (addition) => {
        const parentSnap = bundle.exportSnapshot()
        const parentRunId = parentSnap.identity.runId
        const nextHistory = new Map(bundle.historicalRuns)
        nextHistory.set(parentRunId, parentSnap)
        const nextRunId = nextUid(`run:${fixture}:rev`)
        const successorSnap: WorkbenchPortableSnapshot = structuredClone(parentSnap)
        successorSnap.identity.runId = nextRunId
        successorSnap.identity.parentRunId = parentRunId
        const next = buildWorkbenchBundle(
          { ...activeConfig, extensions: parentSnap.extensions },
          {
            snapshot: successorSnap,
            runtimeId: bundle.runtimeId,
            historicalRuns: nextHistory,
          },
        )
        const s = addition.subject
        await next.construction.dispatch(CONSTRUCTION_ACTS.create, {
          target: { id: s.id, definition: { id: NODE_DEF.id, version: NODE_DEF.version } },
          args: {
            position: { x: s.position[0], y: s.position[1] },
            weight: typeof s.properties.weight === 'number' ? s.properties.weight : 1,
            note: typeof s.properties.note === 'string' ? s.properties.note : '',
            kind: s.kind,
            properties: structuredClone(s.properties),
          },
          entry: 'agent',
        })
        if (addition.connection) {
          const fromObj = next.construction.object(addition.connection.from)
          const toObj = next.construction.object(addition.connection.to)
          if (fromObj && toObj) {
            await next.construction.dispatch(CONSTRUCTION_ACTS.connect, {
              target: { id: fromObj.id, definition: fromObj.definition },
              args: {
                relationship: {
                  kind: 'signal-connection',
                  id: addition.connection.id,
                  from: {
                    object: { id: fromObj.id, definition: fromObj.definition },
                    port: 'out',
                  },
                  to: {
                    object: { id: toObj.id, definition: toObj.definition },
                    port: 'in',
                  },
                },
              },
              entry: 'agent',
            })
          }
        }
        setBundleOverride(next)
        setBundleEpoch((e) => e + 1)
        return { parentRunId, runId: nextRunId }
      },
      readHistoricalRun: (runId) => {
        const found = bundle.historicalRuns.get(runId)
        return found ? structuredClone(found) : null
      },
      registerComputeJob: (job) => {
        bundle.registerComputeJob(job)
        setRev((r) => r + 1)
      },
      deliverComputeResult: (result) => {
        bundle.deliverComputeResult(result)
        setRev((r) => r + 1)
      },
      openView: (view) => {
        let next: Array<WorkbenchViewKind> = openViews
        if (!openViews.includes(view)) {
          next = [...openViews, view]
          setOpenViews(next)
        }
        return next
      },
      present: (mode, theme) => {
        if (theme && typeof document !== 'undefined') {
          document.documentElement.classList.toggle('dark', theme === 'dark')
          document.documentElement.setAttribute('data-theme', theme)
        }
        setSurfaceMode(mode)
        return {
          mode,
          composer: readComposerSnapshot(stageWrapRef.current),
        }
      },
      readView: (view) => {
        const objects = bundle.construction.objects().map((o) => ({
          id: o.id,
          revision: o.revision,
          state: o.state,
        }))
        const domRows =
          view === 'table' && tableRef.current
            ? [...tableRef.current.querySelectorAll('tbody tr')].map(
                (tr) => tr.textContent?.trim() ?? '',
              )
            : undefined
        return {
          view,
          mounted: view === 'scene' ? Boolean(surfaceRef.current && !surfaceRef.current.disposed) : openViews.includes('table'),
          revision: bundle.construction.revision,
          objects,
          evaluations: bundle.evaluateMetrics(),
          ...(domRows !== undefined && { domRows }),
        }
      },
      composerState: () => readComposerSnapshot(stageWrapRef.current),
      disposeSurface: () => {
        setStageMounted(false)
      },
      selectFixture: (next) => {
        setBundleOverride(null)
        setFixture(next)
      },
      undo: () => bundle.construction.undo(),
    }

    window.__theoremWorkbench = bridge
    return () => {
      if (window.__theoremWorkbench === bridge) {
        delete window.__theoremWorkbench
      }
    }
  }, [bundle, fixture, surfaceMode, openViews, rev])

  const showTable = openViews.includes('table')
  const metrics = bundle.evaluateMetrics()
  const objects = bundle.construction.objects()

  const stageStyle: React.CSSProperties =
    surfaceMode === 'focused'
      ? {
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
        }
      : surfaceMode === 'panel'
        ? {
            position: 'absolute',
            top: 16,
            left: 16,
            bottom: 112,
            width: 'min(62vw, 760px)',
            borderRadius: 14,
            border: `1px solid ${palette.border}`,
            overflow: 'hidden',
          }
        : {
            position: 'absolute',
            top: 64,
            left: '50%',
            transform: 'translateX(-50%)',
            width: 'min(760px, calc(100vw - 32px))',
            height: 'min(480px, calc(100vh - 200px))',
            borderRadius: 14,
            border: `1px solid ${palette.border}`,
            overflow: 'hidden',
          }

  const pillStyle = (active = false): React.CSSProperties => ({
    border: `1px solid ${active ? palette.accent : palette.border}`,
    background: active ? palette.accent : palette.surfaceAlpha,
    color: active ? '#fffdf9' : palette.ink,
    backdropFilter: 'blur(12px)',
    WebkitBackdropFilter: 'blur(12px)',
    borderRadius: 999,
    padding: '5px 10px',
    fontSize: 11,
    fontWeight: 600,
    fontFamily: palette.sans,
    cursor: 'pointer',
    lineHeight: 1.2,
    whiteSpace: 'nowrap',
  })

  return (
    <div
      data-story-scene="scenery-workbench"
      data-workbench-fixture={fixture}
      data-presentation-mode={surfaceMode}
      data-revision={bundle.construction.revision}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        background: palette.ground,
        overflow: 'hidden',
      }}
    >
      {/* Full-bleed Scenery stage (workspaceRect === sceneRect in focused mode!) */}
      <div
        ref={stageWrapRef}
        data-workbench-stage={fixture}
        style={stageStyle}
      >
        {stageMounted && (
          <ScenerySurface
            key={`${fixture}:${activeConfig.alpha}:${activeConfig.rotationRadians}:${bundleEpoch}`}
            artifactId={bundle.artifactId}
            domainBounds={domainBounds}
            cameraRotationRadians={activeConfig.cameraRotationRadians}
            padding={28}
            backgroundColor="transparent"
            onMount={handleMount}
          />
        )}
      </div>

      {/* Hidden-until-invoked keyboard precision coordinate entry (press 'g' on focused subject; zero sliders) */}
      {coordEntry && (
        <div
          data-keyboard-coord-popover={coordEntry.subjectId}
          style={{
            position: 'absolute',
            top: 16,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 25,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '6px 10px',
            borderRadius: 10,
            background: palette.surfaceAlpha,
            border: `1px solid ${palette.accent}`,
            color: palette.ink,
            fontFamily: palette.mono,
            fontSize: 12,
          }}
        >
          <span>Move {coordEntry.subjectId}:</span>
          <input
            ref={coordInputRef}
            type="text"
            data-keyboard-coord-input=""
            aria-label={`Coordinates for ${coordEntry.subjectId}`}
            value={coordEntry.text}
            placeholder="x, y"
            onChange={(e) =>
              setCoordEntry((prev) => (prev ? { ...prev, text: e.target.value } : null))
            }
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                setCoordEntry(null)
              } else if (e.key === 'Enter') {
                e.preventDefault()
                const parts = coordEntry.text.split(/[,\s]+/).filter(Boolean).map(Number)
                const handle = grabHandlesRef.current.get(coordEntry.subjectId)
                if (handle && parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
                  void handle.moveTo(parts[0]!, parts[1]!, 'keyboard')
                }
                setCoordEntry(null)
              }
            }}
            style={{
              width: 180,
              background: 'transparent',
              border: `1px solid ${palette.border}`,
              borderRadius: 6,
              padding: '3px 6px',
              color: palette.ink,
              fontFamily: palette.mono,
              fontSize: 12,
              outline: 'none',
            }}
          />
        </div>
      )}

      {/* Compact fixture & view switcher pills in top-right safe corner (ZERO sliders) */}
      <div
        data-workbench-controls=""
        style={{
          position: 'absolute',
          top: 14,
          right: 14,
          zIndex: 10,
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'flex-end',
          gap: 5,
          maxWidth: 'min(94vw, 620px)',
        }}
      >
        {(
          [
            ['quadratic-point', 'Quadratic'],
            ['constrained-pendulum', 'Pendulum'],
            ['paint-field', 'Paint Field'],
            ['editable-construction', 'Construction'],
            ['primitives', 'All 6 Primitives'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            style={pillStyle(fixture === id)}
            onClick={() => setFixture(id)}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          style={pillStyle(false)}
          onClick={() => {
            void bundle.run.step('1').then(() => {
              probeRef.current?.sync()
              compareRef.current?.sync()
              redrawRef.current?.()
            })
          }}
        >
          Step
        </button>
        <button
          type="button"
          style={pillStyle(showTable)}
          onClick={() =>
            setOpenViews((prev) =>
              prev.includes('table')
                ? prev.filter((v) => v !== 'table')
                : [...prev, 'table'],
            )
          }
        >
          Table
        </button>
      </div>

      {/* Optional live Table view reading the EXACT same canonical Construction & RunCoordinator */}
      {showTable && (
        <aside
          data-workbench-view="table"
          style={{
            position: 'absolute',
            right: 14,
            top: 56,
            zIndex: 10,
            width: 'min(340px, calc(100vw - 28px))',
            maxHeight: 'calc(100vh - 210px)',
            overflow: 'auto',
            borderRadius: 12,
            background: palette.surfaceAlpha,
            border: `1px solid ${palette.border}`,
            backdropFilter: 'blur(12px)',
            WebkitBackdropFilter: 'blur(12px)',
            padding: '10px 12px',
            color: palette.ink,
            fontFamily: palette.mono,
            fontSize: 11,
            boxShadow: '0 10px 28px rgba(0, 0, 0, 0.18)',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              marginBottom: 8,
              color: palette.muted,
              fontWeight: 600,
            }}
          >
            <span>Canonical Table · rev {bundle.construction.revision}</span>
            <span>steps {bundle.run.steps}</span>
          </div>
          <table
            ref={tableRef}
            style={{ width: '100%', borderCollapse: 'collapse' }}
          >
            <thead>
              <tr style={{ borderBottom: `1px solid ${palette.border}`, textAlign: 'left' }}>
                <th style={{ padding: '4px 4px 4px 0' }}>Subject</th>
                <th style={{ padding: '4px' }}>Rev</th>
                <th style={{ padding: '4px 0 4px 4px' }}>State</th>
              </tr>
            </thead>
            <tbody>
              {objects.map((obj) => (
                <tr
                  key={obj.id}
                  data-table-subject={obj.id}
                  style={{ borderBottom: `1px solid ${palette.gridLine}` }}
                >
                  <td style={{ padding: '5px 4px 5px 0', color: palette.accent }}>
                    {obj.id}
                  </td>
                  <td style={{ padding: '5px 4px', color: palette.muted }}>
                    {obj.revision}
                  </td>
                  <td style={{ padding: '5px 0 5px 4px', wordBreak: 'break-word' }}>
                    {formatCompactState(obj.state)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div
            style={{
              marginTop: 8,
              paddingTop: 6,
              borderTop: `1px solid ${palette.border}`,
              color: palette.teal,
              display: 'flex',
              flexWrap: 'wrap',
              gap: '4px 10px',
            }}
          >
            {Object.entries(metrics).map(([k, v]) => (
              <span key={k}>
                {k}={v.toFixed(3)}
              </span>
            ))}
          </div>
        </aside>
      )}
    </div>
  )
}

function formatCompactState(state: unknown): string {
  if (!state || typeof state !== 'object') return String(state)
  const s = state as Record<string, unknown>
  if (s.position && typeof s.position === 'object') {
    const pos = s.position as Point2D
    const extra =
      typeof s.weight === 'number'
        ? ` w=${s.weight}${s.note ? ` "${String(s.note)}"` : ''}`
        : typeof s.stepCount === 'number'
          ? ` step=${s.stepCount}`
          : ''
    return `(${pos.x.toFixed(2)}, ${pos.y.toFixed(2)})${extra}`
  }
  if (Array.isArray(s.cells)) {
    return `total=${fieldTotal(state as PaintFieldState).toFixed(2)}`
  }
  return JSON.stringify(state)
}
