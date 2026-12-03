/**
 * Controlled Hopfield associative memory reference story (SPECIFICATION.md §7.1).
 *
 * Uses ONLY public `@theorem/scenery`, `scenerystack/*`, `@theorem/sdk`, and
 * `@theorem/runtime` APIs. Zero slider widgets, zero permanent sidebars/articles:
 * full-bleed Scenery canvas behind the floating liquid-glass composer.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Bounds2 } from 'scenerystack/dot'
import { Shape } from 'scenerystack/kite'
import {
  Circle,
  FireListener,
  Node,
  Path,
  Rectangle,
  Text,
} from 'scenerystack/scenery'
import { Tandem } from 'scenerystack/tandem'
import {
  ARTIFACT_RUNTIME_SCHEMA,
  ContextSession,
  ENTITY_SELECTOR,
  digestOf,
} from '@theorem/runtime'
import type { ArtifactSourceRef } from '@theorem/runtime'
import {
  ScenerySurface,
  controlTargetHeight,
  createSceneryActionBar,
  createSceneryActionButton,
  createSceneryCompareKeep,
  createSceneryProbeGate,
  createSceneryRegionBrush,
  sceneryBreakpoint,
} from '@theorem/scenery'
import type {
  GridCell,
  SceneryActionBarInstance,
  SceneryActionButtonInstance,
  SceneryActionSpec,
  SceneryCompareKeepInstance,
  SceneryProbeGateInstance,
  SceneryRect,
  SceneryRegionBrushInstance,
  ScenerySurfaceHandle,
} from '@theorem/scenery'
import {
  Construction,
  SharedControl,
  instrument,
} from '@theorem/sdk'
import type {
  ComponentDefinition,
  MeasurementInstrument,
  ObjectRef,
  Sample,
  SemanticCall,
  SemanticOperation,
  StateCodec,
} from '@theorem/sdk'

export const HOPFIELD_GRID = 8
export const HOPFIELD_N = HOPFIELD_GRID * HOPFIELD_GRID
export const HOPFIELD_SUBJECT_ID = 'hopfield:network'
const HOPFIELD_DEF_ID = 'theorem.reference/hopfield-network'

export type Spin = 1 | -1

export interface StoredPattern {
  id: string
  name: string
  bits: ReadonlyArray<Spin>
}

export interface OverlapPoint {
  m1: number
  m2: number
}

export interface HopfieldState {
  bits: ReadonlyArray<Spin>
  memories: ReadonlyArray<StoredPattern>
  stepCount: number
  perturbSeed: number
  trajectory: ReadonlyArray<OverlapPoint>
}

function parsePattern(rowsTopToBottom: ReadonlyArray<string>): Array<Spin> {
  const bits = new Array<Spin>(HOPFIELD_N).fill(-1)
  // Row 0 in Scenery yUp coordinates is the bottom row; map visual top row to row 7.
  for (let visualRow = 0; visualRow < HOPFIELD_GRID; visualRow++) {
    const line = rowsTopToBottom[visualRow] ?? ''
    const row = HOPFIELD_GRID - 1 - visualRow
    for (let col = 0; col < HOPFIELD_GRID; col++) {
      bits[row * HOPFIELD_GRID + col] = line[col] === '#' ? 1 : -1
    }
  }
  return bits
}

/**
 * Three mutually orthogonal 8×8 binary ±1 attractors (m_μν = 0.000 exactly),
 * giving clean non-interfering energy basins under Hebbian weights.
 */
export const DEFAULT_MEMORIES: ReadonlyArray<StoredPattern> = [
  {
    id: 'memory:plus',
    name: 'Plus ξ¹',
    bits: parsePattern([
      '...##...',
      '...##...',
      '.######.',
      '########',
      '########',
      '.######.',
      '...##...',
      '...##...',
    ]),
  },
  {
    id: 'memory:cross',
    name: 'Cross ξ²',
    bits: parsePattern([
      '##....##',
      '###..###',
      '.######.',
      '..####..',
      '..####..',
      '.######.',
      '###..###',
      '##....##',
    ]),
  },
  {
    id: 'memory:quad',
    name: 'Blocks ξ³',
    bits: parsePattern([
      '####....',
      '####....',
      '####....',
      '####....',
      '....####',
      '....####',
      '....####',
      '....####',
    ]),
  },
]

/** Classical Hebbian weight matrix W = (1/N) Σ ξ^μ (ξ^μ)^T with zero diagonal. */
export function computeHebbianWeights(
  memories: ReadonlyArray<StoredPattern>,
): Float64Array {
  const weights = new Float64Array(HOPFIELD_N * HOPFIELD_N)
  for (const mem of memories) {
    const b = mem.bits
    for (let i = 0; i < HOPFIELD_N; i++) {
      const bi = b[i] ?? -1
      const rowOffset = i * HOPFIELD_N
      for (let j = 0; j < HOPFIELD_N; j++) {
        if (i === j) continue
        weights[rowOffset + j] =
          (weights[rowOffset + j] ?? 0) + (bi * (b[j] ?? -1)) / HOPFIELD_N
      }
    }
  }
  return weights
}

/** Exact Hopfield Lyapunov energy E(s) = -½ s^T W s. */
export function hopfieldEnergy(
  bits: ReadonlyArray<Spin>,
  memories: ReadonlyArray<StoredPattern>,
): number {
  const W = computeHebbianWeights(memories)
  let sum = 0
  for (let i = 0; i < HOPFIELD_N; i++) {
    const si = bits[i] ?? -1
    const rowOffset = i * HOPFIELD_N
    let hi = 0
    for (let j = 0; j < HOPFIELD_N; j++) {
      hi += (W[rowOffset + j] ?? 0) * (bits[j] ?? -1)
    }
    sum += si * hi
  }
  return -0.5 * sum
}

/** Local field h_i = Σ_j W_ij s_j for a single neuron. */
export function neuronLocalField(
  bits: ReadonlyArray<Spin>,
  memories: ReadonlyArray<StoredPattern>,
  index: number,
): number {
  const W = computeHebbianWeights(memories)
  const rowOffset = index * HOPFIELD_N
  let hi = 0
  for (let j = 0; j < HOPFIELD_N; j++) {
    hi += (W[rowOffset + j] ?? 0) * (bits[j] ?? -1)
  }
  return hi
}

/** Overlap m_μ = (1/N) Σ_i ξ_i^μ s_i ∈ [-1, 1]. */
export function patternOverlap(
  bits: ReadonlyArray<Spin>,
  memory: ReadonlyArray<Spin>,
): number {
  let dot = 0
  for (let i = 0; i < HOPFIELD_N; i++) {
    dot += (bits[i] ?? -1) * (memory[i] ?? -1)
  }
  return dot / HOPFIELD_N
}

export function allOverlaps(state: HopfieldState): Array<{
  memory: StoredPattern
  overlap: number
}> {
  return state.memories.map((memory) => ({
    memory,
    overlap: patternOverlap(state.bits, memory.bits),
  }))
}

export function bestOverlap(state: HopfieldState): {
  memory: StoredPattern | undefined
  overlap: number
  absOverlap: number
} {
  let best: StoredPattern | undefined
  let bestSigned = 0
  let bestAbs = -1
  for (const memory of state.memories) {
    const m = patternOverlap(state.bits, memory.bits)
    if (Math.abs(m) > bestAbs) {
      bestAbs = Math.abs(m)
      bestSigned = m
      best = memory
    }
  }
  return { memory: best, overlap: bestSigned, absOverlap: Math.max(0, bestAbs) }
}

export function overlapProjection(state: HopfieldState): OverlapPoint {
  const m1 = state.memories[0] ? patternOverlap(state.bits, state.memories[0].bits) : 0
  const m2 = state.memories[1] ? patternOverlap(state.bits, state.memories[1].bits) : 0
  return { m1, m2 }
}

/** Deterministic PRNG for reproducible cue perturbations. */
function deterministicFlips(seed: number, count: number): Set<number> {
  let x = (seed * 1664525 + 1013904223) >>> 0
  const chosen = new Set<number>()
  let guard = 0
  while (chosen.size < Math.min(count, HOPFIELD_N) && guard < 512) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0
    chosen.add(x % HOPFIELD_N)
    guard++
  }
  return chosen
}

function perturbBits(
  bits: ReadonlyArray<Spin>,
  seed: number,
  flipCount: number,
): Array<Spin> {
  const flips = deterministicFlips(seed, flipCount)
  return bits.map((b, idx) => (flips.has(idx) ? ((b === 1 ? -1 : 1) as Spin) : b))
}

/**
 * Steepest asynchronous Hopfield energy descent step: flips up to `maxFlips`
 * strictly frustrated neurons (where s_i * h_i < 0), guaranteeing E(s') <= E(s).
 */
function stepAsynchronous(
  bits: ReadonlyArray<Spin>,
  memories: ReadonlyArray<StoredPattern>,
  maxFlips: number,
): { bits: Array<Spin>; flipped: number } {
  const W = computeHebbianWeights(memories)
  const next = [...bits]
  let flipped = 0

  for (let k = 0; k < maxFlips; k++) {
    let worstIdx = -1
    let worstProduct = -1e-9
    for (let i = 0; i < HOPFIELD_N; i++) {
      const rowOffset = i * HOPFIELD_N
      let hi = 0
      for (let j = 0; j < HOPFIELD_N; j++) {
        hi += (W[rowOffset + j] ?? 0) * (next[j] ?? -1)
      }
      const prod = (next[i] ?? -1) * hi
      if (prod < worstProduct) {
        worstProduct = prod
        worstIdx = i
      }
    }
    if (worstIdx === -1) break
    next[worstIdx] = next[worstIdx] === 1 ? -1 : 1
    flipped++
  }

  return { bits: next, flipped }
}

const HOPFIELD_CODEC: StateCodec<HopfieldState> = {
  name: HOPFIELD_DEF_ID,
  version: '1',
  encode: (state) => state,
  decode: (encoded) => {
    const raw = (encoded ?? {}) as Partial<HopfieldState>
    const memories =
      Array.isArray(raw.memories) && raw.memories.length > 0
        ? raw.memories.map((m) => ({
            id: String(m.id),
            name: String(m.name),
            bits: Array.isArray(m.bits)
              ? m.bits.map((v: number) => (v >= 0 ? 1 : -1) as Spin)
              : DEFAULT_MEMORIES[0]!.bits,
          }))
        : DEFAULT_MEMORIES
    const bits: Array<Spin> =
      Array.isArray(raw.bits) && raw.bits.length === HOPFIELD_N
        ? raw.bits.map((v) => (v >= 0 ? 1 : -1) as Spin)
        : perturbBits(memories[0]!.bits, 7, 12)
    const trajectory = Array.isArray(raw.trajectory)
      ? raw.trajectory.map((pt) => ({
          m1: Number(pt.m1) || 0,
          m2: Number(pt.m2) || 0,
        }))
      : [overlapProjection({ bits, memories, stepCount: 0, perturbSeed: 7, trajectory: [] })]
    return {
      bits,
      memories,
      stepCount: typeof raw.stepCount === 'number' ? raw.stepCount : 0,
      perturbSeed: typeof raw.perturbSeed === 'number' ? raw.perturbSeed : 7,
      trajectory,
    }
  },
}

const HOPFIELD_DEFINITION: ComponentDefinition<HopfieldState> = {
  id: HOPFIELD_DEF_ID,
  version: '1',
  state: { schema: `${HOPFIELD_DEF_ID}/state`, codec: HOPFIELD_CODEC },
  operations: [
    'hopfield.paint',
    'hopfield.perturb',
    'hopfield.step',
    'hopfield.retrieve',
    'hopfield.load',
    'hopfield.store',
  ],
  ports: [],
  dependencies: { definitions: [] },
  initial: () => {
    const memories = DEFAULT_MEMORIES
    const bits = perturbBits(memories[0]!.bits, 11, 13)
    const state: HopfieldState = {
      bits,
      memories,
      stepCount: 0,
      perturbSeed: 12,
      trajectory: [],
    }
    return {
      ...state,
      trajectory: [overlapProjection(state)],
    }
  },
  accessibility: {
    role: 'application',
    roleDescription: 'Hopfield associative memory network',
    label: '8 by 8 Hopfield neuron grid',
    summary:
      'Classical binary ±1 Hopfield network with Hebbian weights. Paint cells directly or use Step and Retrieve to settle into a stored attractor.',
    describe: (state) => {
      const e = hopfieldEnergy(state.bits, state.memories)
      const best = bestOverlap(state)
      return `energy ${e.toFixed(2)}, best overlap ${best.overlap.toFixed(2)}, ${state.memories.length} stored memories`
    },
    motion: 'meaningful',
    announce: 'polite',
  },
}

const HOPFIELD_PAINT_OP: SemanticOperation<{
  cells: ReadonlyArray<GridCell>
  value: 0 | 1 | -1
}> = {
  name: 'hopfield.paint',
  version: '1',
  summary: 'Flips or sets binary ±1 spins on the 8×8 Hopfield grid.',
  effect: 'construction',
  target: HOPFIELD_DEF_ID,
  input: { type: 'object' },
  output: { type: 'object' },
  representation: { schema: `${HOPFIELD_DEF_ID}/paint`, version: '1' },
  reproducibility: 'deterministic',
  recovery: ['rerun', 'reopen'],
  accepts: (input): input is SemanticCall<{ cells: ReadonlyArray<GridCell>; value: 0 | 1 | -1 }> =>
    typeof input === 'object' && input !== null && 'args' in input,
  run: (call) => {
    const prev = call.state as HopfieldState
    const nextBits = [...prev.bits]
    for (const cell of call.args.cells) {
      if (cell.col < 0 || cell.col >= HOPFIELD_GRID || cell.row < 0 || cell.row >= HOPFIELD_GRID) {
        continue
      }
      const idx = cell.row * HOPFIELD_GRID + cell.col
      nextBits[idx] =
        call.args.value === 0
          ? nextBits[idx] === 1
            ? -1
            : 1
          : call.args.value
    }
    const next: HopfieldState = {
      ...prev,
      bits: nextBits,
      trajectory: [...prev.trajectory.slice(-48), overlapProjection({ ...prev, bits: nextBits })],
    }
    return { state: next }
  },
}

const HOPFIELD_PERTURB_OP: SemanticOperation<{ flipCount?: number }> = {
  name: 'hopfield.perturb',
  version: '1',
  summary: 'Perturbs the current network state by flipping a deterministic subset of neurons.',
  effect: 'construction',
  target: HOPFIELD_DEF_ID,
  input: { type: 'object' },
  output: { type: 'object' },
  representation: { schema: `${HOPFIELD_DEF_ID}/perturb`, version: '1' },
  reproducibility: 'deterministic',
  recovery: ['rerun', 'reopen'],
  accepts: (input): input is SemanticCall<{ flipCount?: number }> =>
    typeof input === 'object' && input !== null && 'args' in input,
  run: (call) => {
    const prev = call.state as HopfieldState
    const count = call.args.flipCount ?? 12
    const nextBits = perturbBits(prev.bits, prev.perturbSeed, count)
    const next: HopfieldState = {
      ...prev,
      bits: nextBits,
      perturbSeed: prev.perturbSeed + 1,
      trajectory: [overlapProjection({ ...prev, bits: nextBits })],
      stepCount: 0,
    }
    return { state: next }
  },
}

const HOPFIELD_STEP_OP: SemanticOperation<{ maxFlips?: number }> = {
  name: 'hopfield.step',
  version: '1',
  summary: 'Applies one asynchronous steepest-descent Hopfield update sweep.',
  effect: 'construction',
  target: HOPFIELD_DEF_ID,
  input: { type: 'object' },
  output: { type: 'object' },
  representation: { schema: `${HOPFIELD_DEF_ID}/step`, version: '1' },
  reproducibility: 'deterministic',
  recovery: ['rerun', 'reopen'],
  accepts: (input): input is SemanticCall<{ maxFlips?: number }> =>
    typeof input === 'object' && input !== null && 'args' in input,
  run: (call) => {
    const prev = call.state as HopfieldState
    const { bits: nextBits } = stepAsynchronous(
      prev.bits,
      prev.memories,
      call.args.maxFlips ?? 6,
    )
    const pt = overlapProjection({ ...prev, bits: nextBits })
    const next: HopfieldState = {
      ...prev,
      bits: nextBits,
      stepCount: prev.stepCount + 1,
      trajectory: [...prev.trajectory.slice(-48), pt],
    }
    return { state: next }
  },
}

const HOPFIELD_RETRIEVE_OP: SemanticOperation<Record<string, never>> = {
  name: 'hopfield.retrieve',
  version: '1',
  summary: 'Relaxes the Hopfield network to a local energy minimum fixed point.',
  effect: 'construction',
  target: HOPFIELD_DEF_ID,
  input: { type: 'object' },
  output: { type: 'object' },
  representation: { schema: `${HOPFIELD_DEF_ID}/retrieve`, version: '1' },
  reproducibility: 'deterministic',
  recovery: ['rerun', 'reopen'],
  accepts: (input): input is SemanticCall<Record<string, never>> =>
    typeof input === 'object' && input !== null && 'args' in input,
  run: (call) => {
    const prev = call.state as HopfieldState
    let bits = [...prev.bits]
    let steps = prev.stepCount
    const traj = [...prev.trajectory]
    for (let iter = 0; iter < 16; iter++) {
      const res = stepAsynchronous(bits, prev.memories, 8)
      if (res.flipped === 0) break
      bits = res.bits
      steps += 1
      traj.push(overlapProjection({ ...prev, bits }))
    }
    const next: HopfieldState = {
      ...prev,
      bits,
      stepCount: steps,
      trajectory: traj.slice(-48),
    }
    return { state: next }
  },
}

const HOPFIELD_LOAD_OP: SemanticOperation<{ memoryId: string }> = {
  name: 'hopfield.load',
  version: '1',
  summary: 'Loads a stored memory pattern onto the 8×8 grid.',
  effect: 'construction',
  target: HOPFIELD_DEF_ID,
  input: { type: 'object' },
  output: { type: 'object' },
  representation: { schema: `${HOPFIELD_DEF_ID}/load`, version: '1' },
  reproducibility: 'deterministic',
  recovery: ['rerun', 'reopen'],
  accepts: (input): input is SemanticCall<{ memoryId: string }> =>
    typeof input === 'object' && input !== null && 'args' in input,
  run: (call) => {
    const prev = call.state as HopfieldState
    const mem = prev.memories.find((m) => m.id === call.args.memoryId)
    if (!mem) return { state: prev }
    const bits = [...mem.bits]
    const next: HopfieldState = {
      ...prev,
      bits,
      stepCount: 0,
      trajectory: [overlapProjection({ ...prev, bits })],
    }
    return { state: next }
  },
}

const HOPFIELD_STORE_OP: SemanticOperation<{ name?: string }> = {
  name: 'hopfield.store',
  version: '1',
  summary: 'Stores the currently painted 8×8 pattern into the Hebbian weight matrix.',
  effect: 'construction',
  target: HOPFIELD_DEF_ID,
  input: { type: 'object' },
  output: { type: 'object' },
  representation: { schema: `${HOPFIELD_DEF_ID}/store`, version: '1' },
  reproducibility: 'deterministic',
  recovery: ['rerun', 'reopen'],
  accepts: (input): input is SemanticCall<{ name?: string }> =>
    typeof input === 'object' && input !== null && 'args' in input,
  run: (call) => {
    const prev = call.state as HopfieldState
    const idx = prev.memories.length + 1
    const newMem: StoredPattern = {
      id: `memory:custom-${idx}`,
      name: call.args.name ?? `Stored ξ${idx}`,
      bits: [...prev.bits],
    }
    const memories = [...prev.memories.slice(0, 7), newMem]
    const next: HopfieldState = {
      ...prev,
      memories,
      stepCount: 0,
      trajectory: [overlapProjection({ ...prev, memories })],
    }
    return { state: next }
  },
}

interface Palette {
  isDark: boolean
  ground: string
  surface: string
  surfaceAlpha: string
  ink: string
  muted: string
  accent: string
  accentSoft: string
  teal: string
  gold: string
  gridLine: string
  cellOff: string
  cellOn: string
  cellStroke: string
  mono: string
  sans: string
}

function readPalette(): Palette {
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

  const ground = token('--surface-neutral') || (isDark ? '#171614' : '#f6f3ec')
  const surface = token('--surface-raised') || (isDark ? '#23201d' : '#fffdf9')
  const ink = token('--ink') || (isDark ? '#ece7dd' : '#1b1917')
  const muted = token('--ink-muted') || (isDark ? '#a39c92' : '#655f57')
  const accent = token('--redwood') || (isDark ? '#dd7a5c' : '#c05337')
  const teal = token('--teal') || (isDark ? '#65b4a1' : '#267867')
  const mono = token('--font-mono') || 'ui-monospace, SFMono-Regular, Menlo, monospace'
  const sans = token('--font-sans') || 'ui-sans-serif, system-ui, -apple-system, sans-serif'

  return {
    isDark,
    ground,
    surface,
    surfaceAlpha: isDark ? 'rgba(30, 27, 24, 0.84)' : 'rgba(255, 253, 249, 0.88)',
    ink,
    muted,
    accent,
    accentSoft: isDark ? 'rgba(221, 122, 92, 0.24)' : 'rgba(192, 83, 55, 0.16)',
    teal,
    gold: isDark ? '#e4b363' : '#b47818',
    gridLine: isDark ? 'rgba(236, 231, 221, 0.08)' : 'rgba(27, 25, 23, 0.09)',
    cellOff: isDark ? '#24211d' : '#ece7dc',
    cellOn: accent,
    cellStroke: isDark ? 'rgba(236, 231, 221, 0.14)' : 'rgba(27, 25, 23, 0.14)',
    mono,
    sans,
  }
}

function useThemePalette(): Palette {
  const [palette, setPalette] = useState<Palette>(() => readPalette())
  useEffect(() => {
    if (typeof document === 'undefined') return
    const refresh = () => setPalette(readPalette())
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

const HOPFIELD_SOURCE: ArtifactSourceRef = {
  kind: 'document',
  documentId: 'scenery-hopfield',
  position: '1',
  contentDigest: 'sha256:scenery-hopfield-v1',
}

const HOPFIELD_ASSUMPTION =
  'Classical binary ±1 Hebbian weights, N=64, theoretical capacity ≈ 0.14N'

interface SelectedContextInfo {
  kind: 'cell' | 'memory'
  id: string
  title: string
  detail: string
  metric: string
}

export interface HopfieldSceneController {
  construction: Construction
  control: SharedControl
  context: ContextSession
  subjectRef: ObjectRef
  energyInstrument: MeasurementInstrument<number>
  overlapInstrument: MeasurementInstrument<number>
  stepsInstrument: MeasurementInstrument<number>
  sampleCurrent: (runId?: string) => Promise<Sample>
  observations: () => ReadonlyArray<Sample>
  resetRunId: () => string
}

function createHopfieldController(): HopfieldSceneController {
  const construction = new Construction({
    definitions: [HOPFIELD_DEFINITION],
    source: HOPFIELD_SOURCE,
  })
  construction.define(HOPFIELD_PAINT_OP)
  construction.define(HOPFIELD_PERTURB_OP)
  construction.define(HOPFIELD_STEP_OP)
  construction.define(HOPFIELD_RETRIEVE_OP)
  construction.define(HOPFIELD_LOAD_OP)
  construction.define(HOPFIELD_STORE_OP)

  const instance = construction.instantiate({
    id: HOPFIELD_SUBJECT_ID,
    definition: { id: HOPFIELD_DEFINITION.id, version: HOPFIELD_DEFINITION.version },
  })
  const subjectRef: ObjectRef = {
    id: instance.id,
    definition: { ...instance.definition },
  }

  const control = new SharedControl({ construction })
  const context = new ContextSession()
  context.set({
    schema: ARTIFACT_RUNTIME_SCHEMA,
    presentation: { source: HOPFIELD_SOURCE },
  })

  let runCounter = 1
  let currentRunId = `run:hopfield-${runCounter}`
  const samples: Array<Sample> = []

  const sampleCurrent = async (overrideRunId?: string): Promise<Sample> => {
    const inst = construction.object(HOPFIELD_SUBJECT_ID)!
    const runId = overrideRunId ?? currentRunId
    const index = String(samples.length)
    const stateDigest = await digestOf(inst.state)
    const sample: Sample = {
      at: {
        schema: ARTIFACT_RUNTIME_SCHEMA,
        runId,
        index,
        domain: 'event',
        time: String((inst.state as HopfieldState).stepCount),
        stateDigest,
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
    }
    samples.push(sample)
    return sample
  }

  // Synchronously seed initial sample so probes have immediate reading on first frame
  const initialInst = construction.object(HOPFIELD_SUBJECT_ID)!
  samples.push({
    at: {
      schema: ARTIFACT_RUNTIME_SCHEMA,
      runId: currentRunId,
      index: '0',
      domain: 'event',
      time: '0',
      stateDigest: 'sha256:hopfield-initial',
    },
    state: {
      objects: [
        {
          id: initialInst.id,
          definition: { ...initialInst.definition },
          state: structuredClone(initialInst.state),
        },
      ],
    },
  })

  const energyInstrument = instrument<number>({
    id: 'hopfield-energy',
    name: 'Energy',
    unit: 'E',
    key: 'energy',
    subject: subjectRef,
    assumes: HOPFIELD_ASSUMPTION,
    read: ({ state }) => {
      const st = state as HopfieldState
      return hopfieldEnergy(st.bits, st.memories)
    },
  })

  const overlapInstrument = instrument<number>({
    id: 'hopfield-overlap',
    name: 'Best Overlap |m_μ|',
    unit: 'm',
    key: 'overlap',
    subject: subjectRef,
    assumes: HOPFIELD_ASSUMPTION,
    read: ({ state }) => bestOverlap(state as HopfieldState).absOverlap,
  })

  const stepsInstrument = instrument<number>({
    id: 'hopfield-steps',
    name: 'Descent Steps',
    unit: 'steps',
    key: 'steps',
    subject: subjectRef,
    assumes: 'Steepest asynchronous updates',
    read: ({ state }) => (state as HopfieldState).stepCount,
  })

  return {
    construction,
    control,
    context,
    subjectRef,
    energyInstrument,
    overlapInstrument,
    stepsInstrument,
    sampleCurrent,
    observations: () => samples,
    resetRunId: () => {
      runCounter += 1
      currentRunId = `run:hopfield-${runCounter}`
      return currentRunId
    },
  }
}

function hasFrustratedNeuron(
  bits: ReadonlyArray<Spin>,
  memories: ReadonlyArray<StoredPattern>,
): boolean {
  return stepAsynchronous(bits, memories, 1).flipped > 0
}

function padRect(rect: SceneryRect, margin: number): SceneryRect {
  return {
    x: rect.x - margin,
    y: rect.y - margin,
    width: rect.width + margin * 2,
    height: rect.height + margin * 2,
  }
}

/**
 * Full-bleed Scenery Hopfield Associative Memory interactive scene.
 */
export function SceneryHopfieldScene() {
  const ctrl = useMemo(() => createHopfieldController(), [])
  const palette = useThemePalette()
  const paletteRef = useRef(palette)
  paletteRef.current = palette

  const [rev, setRev] = useState(0)
  const [selectedContext, setSelectedContext] =
    useState<SelectedContextInfo | null>(null)
  const [composerInset, setComposerInset] = useState(112)

  const surfaceRef = useRef<ScenerySurfaceHandle | null>(null)
  const brushRef = useRef<SceneryRegionBrushInstance<0 | 1 | -1> | null>(null)
  const probeRef = useRef<SceneryProbeGateInstance<number> | null>(null)
  const compareRef = useRef<SceneryCompareKeepInstance<number> | null>(null)
  const actionBarRef = useRef<SceneryActionBarInstance | null>(null)
  const storeBtnRef = useRef<SceneryActionButtonInstance | null>(null)
  const redrawBackdropRef = useRef<(() => void) | null>(null)
  const syncActionBarRef = useRef<(() => void) | null>(null)

  const state = ctrl.construction.state(HOPFIELD_SUBJECT_ID) as HopfieldState
  const energy = useMemo(
    () => hopfieldEnergy(state.bits, state.memories),
    [state.bits, state.memories],
  )
  const best = useMemo(() => bestOverlap(state), [state])

  // Subscribe to canonical Construction changes to sample observations & sync instruments
  useEffect(() => {
    const unsub = ctrl.construction.subscribe(() => {
      setRev((r) => r + 1)
      syncActionBarRef.current?.()
      void ctrl.sampleCurrent().then(() => {
        probeRef.current?.sync()
        compareRef.current?.sync()
        redrawBackdropRef.current?.()
        syncActionBarRef.current?.()
      })
    })
    return unsub
  }, [ctrl])

  // Re-render Scenery visuals whenever theme palette changes
  useEffect(() => {
    redrawBackdropRef.current?.()
    brushRef.current?.sync()
    surfaceRef.current?.renderNow()
  }, [palette])

  const gridBounds = useMemo(() => new Bounds2(-3.0, -3.0, 3.0, 3.0), [])
  const activeFocusBounds = useMemo(() => new Bounds2(-3.18, -3.18, 3.18, 3.18), [])

  const onPerturb = useCallback(() => {
    ctrl.resetRunId()
    void ctrl.construction.dispatch('hopfield.perturb', {
      target: ctrl.subjectRef,
      args: { flipCount: 12 },
      entry: 'pointer',
    })
  }, [ctrl])

  const onStep = useCallback(() => {
    void ctrl.construction.dispatch('hopfield.step', {
      target: ctrl.subjectRef,
      args: { maxFlips: 6 },
      entry: 'pointer',
    })
  }, [ctrl])

  const onRetrieve = useCallback(() => {
    void ctrl.construction.dispatch('hopfield.retrieve', {
      target: ctrl.subjectRef,
      args: {},
      entry: 'pointer',
    })
  }, [ctrl])

  const onStore = useCallback(() => {
    void ctrl.construction.dispatch('hopfield.store', {
      target: ctrl.subjectRef,
      args: {},
      entry: 'pointer',
    })
  }, [ctrl])

  const onUndo = useCallback(() => {
    ctrl.construction.undo()
  }, [ctrl])

  const handleMount = useCallback(
    (surface: ScenerySurfaceHandle) => {
      surfaceRef.current = surface

      const backdropLayer = new Node({ pickable: false })
      const brushLayer = new Node()
      const thumbsLayer = new Node()
      const overlayLayer = new Node({ pickable: false })
      const instrumentsLayer = new Node()

      surface.root.addChild(backdropLayer)
      surface.root.addChild(brushLayer)
      surface.root.addChild(thumbsLayer)
      surface.root.addChild(overlayLayer)
      surface.root.addChild(instrumentsLayer)

      let lastFitKey = ''
      let memoriesRect: SceneryRect = { x: 0, y: 0, width: 0, height: 0 }
      let storeButtonRect: SceneryRect = { x: 0, y: 0, width: 0, height: 0 }

      const isSideRailLayout = (vw: number, vh: number) =>
        vw >= 1024 || (vw >= 600 && vh < 720)

      const boardScreenRect = (): SceneryRect => {
        const tl = surface.transform.modelToViewXY(gridBounds.minX, gridBounds.maxY)
        const br = surface.transform.modelToViewXY(gridBounds.maxX, gridBounds.minY)
        const x = Math.min(tl.x, br.x)
        const y = Math.min(tl.y, br.y)
        return {
          x: Math.round(x),
          y: Math.round(y),
          width: Math.max(1, Math.round(Math.abs(br.x - tl.x))),
          height: Math.max(1, Math.round(Math.abs(br.y - tl.y))),
        }
      }

      const boardFrameRect = (): SceneryRect => padRect(boardScreenRect(), 12)

      const memoriesAvoidRect = (): SceneryRect => {
        if (memoriesRect.width <= 0 || memoriesRect.height <= 0) {
          return { x: 0, y: 0, width: 0, height: 0 }
        }
        return padRect(memoriesRect, 8)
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

        const comp = surface.composerRect
        setComposerInset(comp ? Math.max(24, vh - comp.y + 12) : 24)

        const bp = sceneryBreakpoint(vw)
        const sideRail = isSideRailLayout(vw, vh)

        if (bp === 'desktop') {
          surface.transform.fitSubject(activeFocusBounds, {
            padding: 14,
            exclusions: surface.exclusions,
            insetLeft: Math.round(Math.max(196, Math.min(260, vw * 0.16))),
            insetRight: 248,
            insetTop: 56,
            insetBottom: 148,
          })
        } else if (sideRail) {
          // Landscape tablet: keep memories on right rail so board maximizes vertical room
          surface.transform.fitSubject(activeFocusBounds, {
            padding: 14,
            exclusions: surface.exclusions,
            insetLeft: 20,
            insetRight: 206,
            insetTop: 50,
            insetBottom: 136,
          })
        } else if (bp === 'tablet') {
          // Portrait tablet: top tools + horizontal memory strip cleanly above large board
          const memTop = vh >= 840 ? 158 : 88
          surface.transform.fitSubject(activeFocusBounds, {
            padding: 14,
            exclusions: surface.exclusions,
            insetLeft: 32,
            insetRight: 32,
            insetTop: memTop + 84,
            insetBottom: 142,
          })
        } else {
          // Phone (< 600px): top band clears expanded single tool (168px) -> compact memory strip -> caption -> dominant 8×8 board -> action bar above composer
          // Note: `exclusions` already trims the floating composer height, so `insetBottom` only reserves action bar + sibling pill room.
          const memTop = vh >= 780 ? 172 : Math.max(76, Math.round(vh * 0.12))
          surface.transform.fitSubject(activeFocusBounds, {
            padding: 8,
            exclusions: surface.exclusions,
            insetLeft: 8,
            insetRight: 8,
            insetTop: memTop + 82,
            insetBottom: 112,
          })
        }
        return true
      }

      // Frame the active subject immediately before building dependent overlays
      applyFraming(true)

      // 1. Hero 8×8 binary neuron grid via real SceneryRegionBrush
      const brush = createSceneryRegionBrush<
        HopfieldState,
        0 | 1 | -1,
        { cells: ReadonlyArray<GridCell>; value: 0 | 1 | -1 }
      >({
        surface,
        parent: brushLayer,
        construction: ctrl.construction,
        control: ctrl.control,
        context: ctrl.context,
        source: HOPFIELD_SOURCE,
        subjectId: HOPFIELD_SUBJECT_ID,
        operation: 'hopfield.paint',
        width: HOPFIELD_GRID,
        height: HOPFIELD_GRID,
        gridBounds,
        radius: 0.34,
        brushValue: 0, // 0 => tactile flip (+1 <-> -1) on every touched cell
        label: 'Hopfield 8×8 binary neuron grid',
        readCell: (st, col, row) => st.bits[row * HOPFIELD_GRID + col] ?? -1,
        toArgs: ({ cells, value }) => ({ cells, value }),
        cellFill: (val, isPreview) => {
          const p = paletteRef.current
          if (isPreview) return p.gold
          return val === 1 ? p.cellOn : p.cellOff
        },
        onCommit: (receipt) => {
          if (!receipt || receipt.outcome !== 'accepted') return
          const cur = ctrl.construction.state(HOPFIELD_SUBJECT_ID) as HopfieldState
          const cursor = brush.cursorProperty.value
          const idx = cursor.row * HOPFIELD_GRID + cursor.col
          const spin = cur.bits[idx] ?? -1
          const hi = neuronLocalField(cur.bits, cur.memories, idx)
          const aligned = spin * hi >= 0
          ctrl.context.select({
            ...ENTITY_SELECTOR,
            value: { id: `${HOPFIELD_SUBJECT_ID}:cell(${cursor.col},${cursor.row})` },
            label: `Neuron (${cursor.col}, ${cursor.row})`,
          })
          setSelectedContext({
            kind: 'cell',
            id: `cell:${cursor.col},${cursor.row}`,
            title: `Neuron (${cursor.col}, ${cursor.row}) · s = ${spin > 0 ? '+1' : '−1'}`,
            detail: aligned
              ? 'Aligned with Hebbian local field hᵢ — stabilizes current attractor.'
              : 'Frustrated against local field hᵢ — next Step will flip this spin.',
            metric: `hᵢ = ${hi >= 0 ? '+' : ''}${hi.toFixed(3)} · sᵢhᵢ = ${(spin * hi).toFixed(3)}`,
          })
        },
      })
      brushRef.current = brush

      // 2. Store Memory button placed directly beside the memory collection
      const storeBtn = createSceneryActionButton({
        surface,
        parent: instrumentsLayer,
        label:
          surface.transform.viewport.width < 600 ? 'Store' : 'Store Memory',
        accessibleName: 'Store Memory — save current 8×8 pattern as a Hopfield memory',
        emphasis: 'secondary',
        icon: 'plus',
        minHeight: controlTargetHeight(surface.transform.viewport.width),
        subjectId: HOPFIELD_SUBJECT_ID,
        onPress: onStore,
      })
      storeBtnRef.current = storeBtn

      // Forward-declared handles so avoidRects closures can reference siblings safely
      let probeHandle: SceneryProbeGateInstance<number> | null = null
      let compareHandle: SceneryCompareKeepInstance<number> | null = null
      let actionBarHandle: SceneryActionBarInstance | null = null

      const buildActionBarSpec = () => {
        const vw = surface.transform.viewport.width
        const isPhone = sceneryBreakpoint(vw) === 'phone'
        const cur = ctrl.construction.state(HOPFIELD_SUBJECT_ID) as HopfieldState
        const unsettled = hasFrustratedNeuron(cur.bits, cur.memories)
        const inspectingRetrieval = unsettled || cur.stepCount > 0

        const stepAction: SceneryActionSpec = {
          id: 'step',
          label: 'Step',
          accessibleName: 'Apply one asynchronous Hopfield retrieval step',
          emphasis: 'secondary',
          icon: 'step',
          disabled: !unsettled,
          onPress: onStep,
        }
        const perturbAction: SceneryActionSpec = {
          id: 'perturb',
          label: 'Perturb',
          accessibleName: 'Perturb cue by flipping 12 deterministic neurons',
          emphasis: 'secondary',
          icon: 'spark',
          onPress: onPerturb,
        }
        const fitAction: SceneryActionSpec = {
          id: 'fit',
          label: 'Fit View',
          accessibleName: 'Reframe the Hopfield cue board in clear space',
          emphasis: 'ghost',
          icon: 'reset',
          onPress: () => applyFraming(true),
        }

        const secondary: Array<SceneryActionSpec> = isPhone
          ? []
          : [
              ...(inspectingRetrieval ? [stepAction] : []),
              perturbAction,
            ]

        const disclosureItems: Array<SceneryActionSpec> = isPhone
          ? [stepAction, perturbAction, fitAction]
          : [...(!inspectingRetrieval ? [stepAction] : []), fitAction]

        return {
          primary: {
            id: 'retrieve',
            label: 'Retrieve',
            accessibleName: 'Retrieve nearest stored attractor',
            emphasis: 'primary' as const,
            icon: 'play' as const,
            onPress: onRetrieve,
          },
          secondary,
          undo: {
            visible: true,
            enabled: ctrl.construction.canUndo,
            label: isPhone ? '' : 'Undo',
            onUndo,
          },
          disclosure: {
            label: 'More',
            accessibleName: 'Additional cue and framing actions',
            items: disclosureItems,
          },
        }
      }

      // 3. Shared contextual action bar anchored cleanly above composer / below the 8×8 board
      const initialBarSpec = buildActionBarSpec()
      const actionBar = createSceneryActionBar({
        surface,
        parent: instrumentsLayer,
        subjectId: HOPFIELD_SUBJECT_ID,
        accessibleName: 'Hopfield cue actions',
        ...initialBarSpec,
        preferredAnchor: 'composer-above',
        subjectRect: boardFrameRect,
        avoidRects: () => {
          const boxes: Array<SceneryRect> = [boardFrameRect()]
          const memBox = memoriesAvoidRect()
          if (memBox.width > 0) boxes.push(memBox)
          if (compareHandle) boxes.push(padRect(compareHandle.boundsRect(), 6))
          return boxes
        },
      })
      actionBarHandle = actionBar
      actionBarRef.current = actionBar

      // 4. Compact-by-default Energy Probe with exclusion + obstacle avoidance
      const initialBp = sceneryBreakpoint(surface.transform.viewport.width)
      const probe = createSceneryProbeGate<number>({
        surface,
        parent: instrumentsLayer,
        instrument: ctrl.energyInstrument,
        site: () => ({
          run: { observations: ctrl.observations },
          construction: ctrl.construction,
        }),
        initialPosition:
          initialBp === 'desktop' ? { x: -3.28, y: 1.8 } : { x: 2.85, y: 3.1 },
        dragBounds: new Bounds2(-5.2, -4.4, 5.2, 4.4),
        initiallyExpanded: false,
        preferredAnchor: initialBp === 'desktop' ? 'subject-left' : 'top-end',
        avoidRects: () => {
          const boxes: Array<SceneryRect> = [boardFrameRect()]
          const memBox = memoriesAvoidRect()
          if (memBox.width > 0) boxes.push(memBox)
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
        subjectId: HOPFIELD_SUBJECT_ID,
        title: 'Outcome Compare',
        initiallyExpanded: false,
        preferredAnchor: 'top-start',
        avoidRects: () => {
          const boxes: Array<SceneryRect> = [boardFrameRect()]
          const memBox = memoriesAvoidRect()
          if (memBox.width > 0) boxes.push(memBox)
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
          const m = ctrl.overlapInstrument.latest(site)
          const s = ctrl.stepsInstrument.latest(site)
          return [e, m, s].filter((x): x is NonNullable<typeof x> => x !== undefined)
        },
      })
      compareHandle = compare
      compareRef.current = compare

      // Re-coordinate sibling overlay placement whenever Probe or Compare expands/collapses.
      // On narrow phones (< 600px), keep only one expanded tool open at a time so the board stays clear.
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

      // Track dynamic FireListeners on memory thumbnails for clean disposal
      const thumbCleanups: Array<() => void> = []

      const redrawBackdrop = () => {
        if (surface.disposed) return
        const p = paletteRef.current
        const cur = ctrl.construction.state(HOPFIELD_SUBJECT_ID) as HopfieldState
        const { width: vw, height: vh } = surface.transform.viewport
        const bp = sceneryBreakpoint(vw)
        const isPhone = bp === 'phone'
        const sideRail = isSideRailLayout(vw, vh)

        // Never shrink control trees on narrow screens — always keep scale = 1
        compare.node.setScaleMagnitude(1)
        probe.node.setScaleMagnitude(1)
        actionBar.node.setScaleMagnitude(1)
        storeBtn.node.setScaleMagnitude(1)

        // Clear old dynamic nodes cleanly
        backdropLayer.removeAllChildren()
        overlayLayer.removeAllChildren()
        for (const fn of thumbCleanups.splice(0)) fn()
        thumbsLayer.removeAllChildren()

        // A. Full-bleed architectural energy-basin backdrop in 2D overlap projection (m1, m2)
        const bgRect = new Rectangle(0, 0, vw, vh, {
          fill: p.ground,
          pickable: false,
        })
        backdropLayer.addChild(bgRect)

        // Subtle architectural coordinate hairlines across full viewport
        const gridShape = new Shape()
        const stepPx = Math.max(44, Math.round(vw / 24))
        for (let x = stepPx; x < vw; x += stepPx) {
          gridShape.moveTo(x, 0).lineTo(x, vh)
        }
        for (let y = stepPx; y < vh; y += stepPx) {
          gridShape.moveTo(0, y).lineTo(vw, y)
        }
        backdropLayer.addChild(
          new Path(gridShape, {
            stroke: p.gridLine,
            lineWidth: 1,
            pickable: false,
          }),
        )

        // Peripheral concentric attractor basin rings rendered softly behind/around the board
        const boardRect = boardScreenRect()
        const boardCx = boardRect.x + boardRect.width / 2
        const boardCy = boardRect.y + boardRect.height / 2
        const ringSpreadX = Math.max(boardRect.width * 0.64, vw * 0.32)
        const ringSpreadY = Math.max(boardRect.height * 0.56, vh * 0.28)
        const mToView = (m1: number, m2: number) => ({
          x: boardCx + m1 * ringSpreadX,
          y: boardCy - m2 * ringSpreadY,
        })

        const attractorCenters = [
          { m1: 1, m2: 0, label: 'ξ¹ (+1, 0)', color: p.accent },
          { m1: 0, m2: 1, label: 'ξ² (0, +1)', color: p.teal },
          { m1: -1, m2: 0, label: '−ξ¹ (−1, 0)', color: p.muted },
          { m1: 0, m2: -1, label: '−ξ² (0, −1)', color: p.muted },
        ]

        const axisShape = new Shape()
        const leftAx = mToView(-1.15, 0)
        const rightAx = mToView(1.15, 0)
        const botAx = mToView(0, -1.1)
        const topAx = mToView(0, 1.1)
        axisShape
          .moveTo(leftAx.x, leftAx.y)
          .lineTo(rightAx.x, rightAx.y)
          .moveTo(botAx.x, botAx.y)
          .lineTo(topAx.x, topAx.y)
        backdropLayer.addChild(
          new Path(axisShape, {
            stroke: p.isDark ? 'rgba(236,231,221,0.12)' : 'rgba(27,25,23,0.12)',
            lineWidth: 1,
            lineDash: [4, 6],
            pickable: false,
          }),
        )

        for (const att of attractorCenters) {
          const c = mToView(att.m1, att.m2)
          for (let ring = 1; ring <= 4; ring++) {
            const r = ring * Math.min(vw, vh) * 0.05
            backdropLayer.addChild(
              new Circle(r, {
                x: c.x,
                y: c.y,
                fill: null,
                stroke: att.color,
                opacity: (isPhone ? 0.16 : 0.22) - ring * 0.036,
                lineWidth: ring === 1 ? 1.5 : 1,
                pickable: false,
              }),
            )
          }
          backdropLayer.addChild(
            new Circle(4, {
              x: c.x,
              y: c.y,
              fill: att.color,
              opacity: 0.65,
              pickable: false,
            }),
          )
          if (bp === 'desktop') {
            backdropLayer.addChild(
              new Text(att.label, {
                font: `600 12px ${p.mono}`,
                fill: p.muted,
                centerX: c.x,
                top: c.y + 8,
                opacity: 0.72,
                pickable: false,
              }),
            )
          }
        }

        // Live (m1, m2) overlap trajectory polyline + current state dot
        if (cur.trajectory.length > 0) {
          const trajShape = new Shape()
          cur.trajectory.forEach((pt, idx) => {
            const v = mToView(pt.m1, pt.m2)
            if (idx === 0) trajShape.moveTo(v.x, v.y)
            else trajShape.lineTo(v.x, v.y)
          })
          backdropLayer.addChild(
            new Path(trajShape, {
              stroke: p.gold,
              lineWidth: 2.25,
              lineCap: 'round',
              lineJoin: 'round',
              opacity: 0.8,
              pickable: false,
            }),
          )
          const head = cur.trajectory[cur.trajectory.length - 1]!
          const hv = mToView(head.m1, head.m2)
          backdropLayer.addChild(
            new Circle(10, {
              x: hv.x,
              y: hv.y,
              fill: p.accentSoft,
              stroke: p.gold,
              lineWidth: 1.5,
              pickable: false,
            }),
          )
          backdropLayer.addChild(
            new Circle(4.5, {
              x: hv.x,
              y: hv.y,
              fill: p.gold,
              stroke: p.ground,
              lineWidth: 1.5,
              pickable: false,
            }),
          )
        }

        // B. Architectural frame around the 8×8 hero neuron grid
        const gx = boardRect.x
        const gy = boardRect.y
        const gw = boardRect.width
        const gh = boardRect.height

        backdropLayer.addChild(
          new Rectangle(gx - 10, gy - 10, gw + 20, gh + 20, 12, 12, {
            fill: p.surfaceAlpha,
            stroke: p.cellStroke,
            lineWidth: 1.5,
            pickable: false,
          }),
        )

        // Crisp screen-sized live telemetry line right above the 8×8 board
        const curBest = bestOverlap(cur)
        const statusLine = isPhone
          ? `max |m| = ${curBest.absOverlap.toFixed(2)}${curBest.memory ? ` (${curBest.memory.name})` : ''} · Steps ${cur.stepCount}`
          : `max |m_μ| = ${curBest.absOverlap.toFixed(2)}${curBest.memory ? ` (${curBest.memory.name})` : ''}   ·   Steps ${cur.stepCount}   ·   P = ${cur.memories.length}`
        overlayLayer.addChild(
          new Text(statusLine, {
            font: `600 12px ${p.mono}`,
            fill: p.ink,
            centerX: gx + gw / 2,
            bottom: gy - 16,
            maxWidth: Math.max(180, vw - 28),
            pickable: false,
          }),
        )

        // C. Stored-pattern memory collection + adjacent Store Memory button
        const targetH = controlTargetHeight(vw)
        storeBtn.setMinHeight(targetH)
        storeBtn.setLabel(isPhone ? 'Store' : 'Store Memory')

        if (sideRail) {
          // Desktop / landscape tablet: clean vertical memory rail directly right of board
          const railW = bp === 'desktop' ? 184 : 168
          const railX = Math.min(vw - railW - 14, gx + gw + 26)
          const railTop = Math.max(18, gy - 10)
          const thumbSize = 42
          const cellPx = thumbSize / HOPFIELD_GRID
          const cardH = 58
          const cardGap = 10

          const headerLbl = new Text(`Stored Memories (${cur.memories.length})`, {
            font: `600 12px ${p.sans}`,
            fill: p.muted,
            left: railX,
            top: railTop,
            pickable: false,
          })
          thumbsLayer.addChild(headerLbl)

          const cardsStartY = railTop + 22
          let maxCardBottom = cardsStartY
          cur.memories.forEach((mem, idx) => {
            const mVal = patternOverlap(cur.bits, mem.bits)
            const isBest = curBest.memory?.id === mem.id && curBest.absOverlap > 0.5
            const ty = cardsStartY + idx * (cardH + cardGap)

            const cardBg = new Rectangle(0, 0, railW, cardH, 10, 10, {
              fill: p.surfaceAlpha,
              stroke: isBest ? p.teal : p.cellStroke,
              lineWidth: isBest ? 2 : 1,
            })

            const miniGrid = new Node({ left: 8, top: 8, pickable: false })
            for (let row = 0; row < HOPFIELD_GRID; row++) {
              for (let col = 0; col < HOPFIELD_GRID; col++) {
                const spin = mem.bits[row * HOPFIELD_GRID + col] ?? -1
                const visualY = (HOPFIELD_GRID - 1 - row) * cellPx
                miniGrid.addChild(
                  new Rectangle(col * cellPx, visualY, cellPx - 0.35, cellPx - 0.35, {
                    fill: spin === 1 ? (isBest ? p.teal : p.accent) : p.cellOff,
                  }),
                )
              }
            }

            const nameLbl = new Text(mem.name, {
              font: `600 12px ${p.sans}`,
              fill: p.ink,
              left: 58,
              top: 12,
              maxWidth: railW - 66,
              pickable: false,
            })
            const mLbl = new Text(`m = ${mVal >= 0 ? '+' : ''}${mVal.toFixed(2)}`, {
              font: `500 12px ${p.mono}`,
              fill: isBest ? p.teal : p.muted,
              left: 58,
              top: 32,
              maxWidth: railW - 66,
              pickable: false,
            })

            const thumbNode = new Node({
              children: [cardBg, miniGrid, nameLbl, mLbl],
              x: railX,
              y: ty,
              cursor: 'pointer',
              tagName: 'button',
              accessibleName: `Load stored pattern ${mem.name} (overlap ${mVal.toFixed(2)})`,
            })

            const fireListener = new FireListener({
              tandem: Tandem.OPT_OUT,
              fire: () => {
                ctrl.context.select({
                  ...ENTITY_SELECTOR,
                  value: { id: mem.id },
                  label: mem.name,
                })
                const memEnergy = hopfieldEnergy(mem.bits, cur.memories)
                setSelectedContext({
                  kind: 'memory',
                  id: mem.id,
                  title: `${mem.name} · Stored Hebbian Attractor`,
                  detail:
                    'Loaded onto the 8×8 grid. Paint cells or press Perturb, then Retrieve to test basin recovery.',
                  metric: `Attractor E = ${memEnergy.toFixed(2)} · Prior m = ${mVal >= 0 ? '+' : ''}${mVal.toFixed(2)}`,
                })
                void ctrl.construction.dispatch('hopfield.load', {
                  target: ctrl.subjectRef,
                  args: { memoryId: mem.id },
                  entry: 'pointer',
                })
              },
            })
            thumbNode.addInputListener(fireListener)
            thumbsLayer.addChild(thumbNode)
            thumbCleanups.push(() => {
              if (thumbNode.hasInputListener(fireListener)) {
                thumbNode.removeInputListener(fireListener)
              }
              try {
                fireListener.dispose()
              } catch {
                // Ignore already disposed listener.
              }
            })
            maxCardBottom = Math.max(maxCardBottom, ty + cardH)
          })

          storeBtn.setMinWidth(railW)
          storeBtn.node.left = railX
          storeBtn.node.top = maxCardBottom + 12
          storeButtonRect = {
            x: Math.round(storeBtn.node.left),
            y: Math.round(storeBtn.node.top),
            width: Math.ceil(storeBtn.node.width),
            height: Math.ceil(storeBtn.node.height),
          }
          memoriesRect = {
            x: Math.round(railX),
            y: Math.round(railTop),
            width: Math.max(railW, storeButtonRect.width),
            height: Math.round(
              storeButtonRect.y + storeButtonRect.height - railTop,
            ),
          }
        } else {
          // Portrait tablet & phone: compact horizontal memory strip right ABOVE the 8×8 board
          storeBtn.setMinWidth(0)
          const storeW = Math.ceil(storeBtn.node.width)
          const storeH = Math.ceil(storeBtn.node.height)
          const thumbGap = isPhone ? 6 : 10
          const availableStripW = Math.max(240, vw - 28)
          const maxThumbsW = Math.max(120, availableStripW - storeW - thumbGap)
          const visibleCount = Math.min(cur.memories.length, isPhone ? 4 : 6)
          const visibleMemories = cur.memories.slice(-visibleCount)
          const cardW = Math.min(
            isPhone ? 58 : 74,
            Math.max(
              44,
              Math.floor(
                (maxThumbsW - thumbGap * Math.max(0, visibleMemories.length - 1)) /
                  Math.max(1, visibleMemories.length),
              ),
            ),
          )
          const thumbSize = Math.min(isPhone ? 34 : 42, cardW - 14)
          const cellPx = thumbSize / HOPFIELD_GRID
          const cardH = thumbSize + 30

          const thumbsTotalW =
            visibleMemories.length * cardW +
            Math.max(0, visibleMemories.length - 1) * thumbGap
          const combinedW = thumbsTotalW + thumbGap + storeW
          const startX = Math.max(14, Math.round((vw - combinedW) / 2))
          // Anchor cleanly above the board's status caption while preserving top room for expanded tool
          const stripY = Math.max(
            isPhone ? (vh >= 780 ? 172 : 76) : vh >= 840 ? 168 : 84,
            gy - 38 - cardH,
          )

          visibleMemories.forEach((mem, idx) => {
            const mVal = patternOverlap(cur.bits, mem.bits)
            const isBest = curBest.memory?.id === mem.id && curBest.absOverlap > 0.5
            const tx = startX + idx * (cardW + thumbGap)

            const cardBg = new Rectangle(0, 0, cardW, cardH, 8, 8, {
              fill: p.surfaceAlpha,
              stroke: isBest ? p.teal : p.cellStroke,
              lineWidth: isBest ? 2 : 1,
            })

            const miniGrid = new Node({
              left: Math.round((cardW - thumbSize) / 2),
              top: 6,
              pickable: false,
            })
            for (let row = 0; row < HOPFIELD_GRID; row++) {
              for (let col = 0; col < HOPFIELD_GRID; col++) {
                const spin = mem.bits[row * HOPFIELD_GRID + col] ?? -1
                const visualY = (HOPFIELD_GRID - 1 - row) * cellPx
                miniGrid.addChild(
                  new Rectangle(col * cellPx, visualY, cellPx - 0.35, cellPx - 0.35, {
                    fill: spin === 1 ? (isBest ? p.teal : p.accent) : p.cellOff,
                  }),
                )
              }
            }

            const shortName = mem.name.split(' ')[0] ?? mem.name
            const nameLbl = new Text(isPhone ? shortName : mem.name, {
              font: `600 12px ${p.sans}`,
              fill: isBest ? p.teal : p.ink,
              centerX: cardW / 2,
              top: thumbSize + 10,
              maxWidth: cardW - 6,
              pickable: false,
            })

            const thumbNode = new Node({
              children: [cardBg, miniGrid, nameLbl],
              x: tx,
              y: stripY,
              cursor: 'pointer',
              tagName: 'button',
              accessibleName: `Load stored pattern ${mem.name} (overlap ${mVal.toFixed(2)})`,
            })

            const fireListener = new FireListener({
              tandem: Tandem.OPT_OUT,
              fire: () => {
                ctrl.context.select({
                  ...ENTITY_SELECTOR,
                  value: { id: mem.id },
                  label: mem.name,
                })
                const memEnergy = hopfieldEnergy(mem.bits, cur.memories)
                setSelectedContext({
                  kind: 'memory',
                  id: mem.id,
                  title: `${mem.name} · Stored Hebbian Attractor`,
                  detail:
                    'Loaded onto the 8×8 grid. Paint cells or press Perturb, then Retrieve to test basin recovery.',
                  metric: `Attractor E = ${memEnergy.toFixed(2)} · Prior m = ${mVal >= 0 ? '+' : ''}${mVal.toFixed(2)}`,
                })
                void ctrl.construction.dispatch('hopfield.load', {
                  target: ctrl.subjectRef,
                  args: { memoryId: mem.id },
                  entry: 'pointer',
                })
              },
            })
            thumbNode.addInputListener(fireListener)
            thumbsLayer.addChild(thumbNode)
            thumbCleanups.push(() => {
              if (thumbNode.hasInputListener(fireListener)) {
                thumbNode.removeInputListener(fireListener)
              }
              try {
                fireListener.dispose()
              } catch {
                // Ignore already disposed listener.
              }
            })
          })

          storeBtn.node.left = startX + thumbsTotalW + thumbGap
          storeBtn.node.top = Math.round(stripY + (cardH - storeH) / 2)
          storeButtonRect = {
            x: Math.round(storeBtn.node.left),
            y: Math.round(storeBtn.node.top),
            width: storeW,
            height: storeH,
          }
          memoriesRect = {
            x: startX,
            y: Math.min(stripY, storeButtonRect.y),
            width: combinedW,
            height: Math.max(cardH, storeH),
          }
        }

        // Keep probe gate anchor near the working board edge when breakpoint switches
        const gatePos = probe.positionProperty.value
        if (bp === 'desktop' && gatePos.x > 0 && gatePos.y > 2.8) {
          probe.moveGateTo(-3.28, 1.8)
        } else if (bp !== 'desktop' && gatePos.x < -3.1) {
          probe.moveGateTo(2.85, 3.1)
        }

        // Re-sync overlays with freshly computed board + memory rects
        actionBar.sync()
        compare.sync()
        probe.sync()
        surface.renderNow()
      }

      redrawBackdropRef.current = redrawBackdrop

      const handleTransformOrExclusionChange = () => {
        if (applyFraming(false)) return
        syncActionBar()
        redrawBackdrop()
      }

      const unsubTransform = surface.transform.subscribe(
        handleTransformOrExclusionChange,
      )
      const unsubExclusions = surface.subscribeExclusions(
        handleTransformOrExclusionChange,
      )

      redrawBackdrop()

      // Expose read-only diagnostic metrics hook for automated framing/collision verification
      const metricsGetter = () => {
        const subjectRect = boardScreenRect()
        return {
          scene: 'scenery-hopfield',
          viewport: surface.transform.viewport,
          breakpoint: sceneryBreakpoint(surface.transform.viewport.width),
          subjectRect,
          cellWidthPx: Number((subjectRect.width / HOPFIELD_GRID).toFixed(2)),
          memoriesRect,
          storeButtonRect,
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
          scaleFactors: {
            actionBar: actionBar.node.getScaleVector().x,
            probe: probe.node.getScaleVector().x,
            compare: compare.node.getScaleVector().x,
            storeButton: storeBtn.node.getScaleVector().x,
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
        for (const fn of thumbCleanups.splice(0)) fn()
        redrawBackdropRef.current = null
        syncActionBarRef.current = null
        compare.expandedProperty.unlink(onCompareExpandChange)
        probe.expandedProperty.unlink(onProbeExpandChange)
        compare.dispose()
        probe.dispose()
        actionBar.dispose()
        storeBtn.dispose()
        brush.dispose()
        compareRef.current = null
        probeRef.current = null
        actionBarRef.current = null
        storeBtnRef.current = null
        brushRef.current = null
        surfaceRef.current = null
      }
    },
    [
      activeFocusBounds,
      ctrl,
      gridBounds,
      onPerturb,
      onRetrieve,
      onStep,
      onStore,
      onUndo,
    ],
  )

  return (
    <div
      data-story-scene="scenery-hopfield"
      data-revision={rev}
      data-energy={energy.toFixed(3)}
      data-overlap={best.absOverlap.toFixed(3)}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        background: palette.ground,
        overflow: 'hidden',
      }}
    >
      <ScenerySurface
        artifactId="art:scenery-hopfield"
        padding={14}
        backgroundColor="transparent"
        onMount={handleMount}
      />

      {/* Compact contextual annotation card shown only when a cell or memory is selected */}
      {selectedContext && (
        <div
          data-context-annotation={selectedContext.id}
          style={{
            position: 'absolute',
            left: 16,
            bottom: composerInset,
            zIndex: 10,
            maxWidth: 'min(320px, calc(100vw - 32px))',
            padding: '10px 12px',
            borderRadius: 12,
            background: palette.surfaceAlpha,
            border: `1px solid ${palette.cellStroke}`,
            backdropFilter: 'blur(12px)',
            WebkitBackdropFilter: 'blur(12px)',
            color: palette.ink,
            fontFamily: palette.sans,
            fontSize: 12,
            boxShadow: '0 8px 24px rgba(0, 0, 0, 0.16)',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              marginBottom: 4,
            }}
          >
            <strong style={{ fontSize: 12 }}>{selectedContext.title}</strong>
            <button
              type="button"
              aria-label="Dismiss selection card"
              onClick={() => setSelectedContext(null)}
              style={{
                border: 'none',
                background: 'transparent',
                color: palette.muted,
                cursor: 'pointer',
                fontSize: 14,
                lineHeight: 1,
                padding: '0 2px',
              }}
            >
              ×
            </button>
          </div>
          <div style={{ color: palette.muted, lineHeight: 1.4, marginBottom: 6 }}>
            {selectedContext.detail}
          </div>
          <div
            style={{
              fontFamily: palette.mono,
              fontSize: 12,
              color: palette.teal,
            }}
          >
            {selectedContext.metric}
          </div>
        </div>
      )}
    </div>
  )
}
