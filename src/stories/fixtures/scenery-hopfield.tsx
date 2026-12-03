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
  createSceneryCompareKeep,
  createSceneryProbeGate,
  createSceneryRegionBrush,
} from '@theorem/scenery'
import type {
  GridCell,
  SceneryCompareKeepInstance,
  SceneryProbeGateInstance,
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
    name: 'Hopfield Energy E',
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

  const surfaceRef = useRef<ScenerySurfaceHandle | null>(null)
  const brushRef = useRef<SceneryRegionBrushInstance<0 | 1 | -1> | null>(null)
  const probeRef = useRef<SceneryProbeGateInstance<number> | null>(null)
  const compareRef = useRef<SceneryCompareKeepInstance<number> | null>(null)
  const redrawBackdropRef = useRef<(() => void) | null>(null)

  const state = ctrl.construction.state(HOPFIELD_SUBJECT_ID) as HopfieldState
  const energy = useMemo(
    () => hopfieldEnergy(state.bits, state.memories),
    [state.bits, state.memories],
  )
  const best = useMemo(() => bestOverlap(state), [state])
  const canUndo = ctrl.construction.canUndo

  // Subscribe to canonical Construction changes to sample observations & sync instruments
  useEffect(() => {
    const unsub = ctrl.construction.subscribe(() => {
      setRev((r) => r + 1)
      void ctrl.sampleCurrent().then(() => {
        probeRef.current?.sync()
        compareRef.current?.sync()
        redrawBackdropRef.current?.()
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

  const domainBounds = useMemo(() => new Bounds2(-8.2, -5.8, 8.2, 5.8), [])
  const gridBounds = useMemo(() => new Bounds2(-2.9, -2.2, 2.9, 3.6), [])

  const handleMount = useCallback(
    (surface: ScenerySurfaceHandle) => {
      surfaceRef.current = surface

      const backdropLayer = new Node({ pickable: false })
      const thumbsLayer = new Node()
      const overlayLayer = new Node({ pickable: false })
      const brushLayer = new Node()
      const instrumentsLayer = new Node()

      surface.root.addChild(backdropLayer)
      surface.root.addChild(brushLayer)
      surface.root.addChild(thumbsLayer)
      surface.root.addChild(overlayLayer)
      surface.root.addChild(instrumentsLayer)

      // 1. Hero 8×8 binary neuron grid via real SceneryRegionBrush
      const brush = createSceneryRegionBrush<HopfieldState, 0 | 1 | -1, { cells: ReadonlyArray<GridCell>; value: 0 | 1 | -1 }>({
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

      // 2. Live SceneryProbeGate for Energy E = -1/2 s^T W s
      const probe = createSceneryProbeGate<number>({
        surface,
        parent: instrumentsLayer,
        instrument: ctrl.energyInstrument,
        site: () => ({
          run: { observations: ctrl.observations },
          construction: ctrl.construction,
        }),
        initialPosition: { x: 3.45, y: 1.8 },
        dragBounds: new Bounds2(-7.2, -4.6, 5.2, 4.4),
        gateHalfHeight: 36,
        accent: paletteRef.current.teal,
      })
      probeRef.current = probe

      // 3. Live SceneryCompareKeep for keeping retrieved outcomes vs perturbed cues
      const compare = createSceneryCompareKeep<number>({
        surface,
        parent: instrumentsLayer,
        subjectId: HOPFIELD_SUBJECT_ID,
        title: 'Outcome Compare',
        position: { x: 18, y: 18 },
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
      compareRef.current = compare

      // Track dynamic FireListeners on memory thumbnails for clean disposal
      const thumbCleanups: Array<() => void> = []

      const redrawBackdrop = () => {
        if (surface.disposed) return
        const p = paletteRef.current
        const cur = ctrl.construction.state(HOPFIELD_SUBJECT_ID) as HopfieldState
        const { width: vw, height: vh } = surface.transform.viewport

        // Responsive positioning for SceneryCompareKeep & SceneryProbeGate
        const isCompact = vw < 700
        const isNarrow = vw < 480
        compare.node.setScaleMagnitude(isNarrow ? 0.78 : isCompact ? 0.88 : 1)
        compare.node.setTranslation(14, isNarrow ? 58 : 16)
        probe.node.setScaleMagnitude(isNarrow ? 0.78 : isCompact ? 0.88 : 1)
        if (isNarrow) {
          probe.moveGateTo(-2.8, -3.5)
        }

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

        // Concentric attractor basin rings projected across the whole stage
        // Map (m1, m2) ∈ [-1.2, 1.2]^2 to full-bleed stage coordinates
        const mToView = (m1: number, m2: number) => ({
          x: vw * (0.5 + m1 * 0.36),
          y: vh * (0.46 - m2 * 0.32),
        })

        const attractorCenters = [
          { m1: 1, m2: 0, label: 'ξ¹ (+1, 0)', color: p.accent },
          { m1: 0, m2: 1, label: 'ξ² (0, +1)', color: p.teal },
          { m1: -1, m2: 0, label: '−ξ¹ (−1, 0)', color: p.muted },
          { m1: 0, m2: -1, label: '−ξ² (0, −1)', color: p.muted },
        ]

        // Axes for (m1, m2) overlap space
        const axisShape = new Shape()
        const leftAx = mToView(-1.18, 0)
        const rightAx = mToView(1.18, 0)
        const botAx = mToView(0, -1.12)
        const topAx = mToView(0, 1.12)
        axisShape
          .moveTo(leftAx.x, leftAx.y)
          .lineTo(rightAx.x, rightAx.y)
          .moveTo(botAx.x, botAx.y)
          .lineTo(topAx.x, topAx.y)
        backdropLayer.addChild(
          new Path(axisShape, {
            stroke: p.isDark ? 'rgba(236,231,221,0.14)' : 'rgba(27,25,23,0.13)',
            lineWidth: 1,
            lineDash: [4, 6],
            pickable: false,
          }),
        )

        // Attractor contour rings around (1,0), (0,1), (-1,0), (0,-1)
        for (const att of attractorCenters) {
          const c = mToView(att.m1, att.m2)
          for (let ring = 1; ring <= 4; ring++) {
            const r = ring * Math.min(vw, vh) * 0.052
            backdropLayer.addChild(
              new Circle(r, {
                x: c.x,
                y: c.y,
                fill: null,
                stroke: att.color,
                opacity: 0.24 - ring * 0.045,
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
              opacity: 0.72,
              pickable: false,
            }),
          )
          if (!isNarrow) {
            backdropLayer.addChild(
              new Text(att.label, {
                font: `600 10px ${p.mono}`,
                fill: p.muted,
                centerX: c.x,
                top: c.y + 8,
                opacity: 0.78,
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
              opacity: 0.85,
              pickable: false,
            }),
          )
          const head = cur.trajectory[cur.trajectory.length - 1]!
          const hv = mToView(head.m1, head.m2)
          backdropLayer.addChild(
            new Circle(11, {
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
          backdropLayer.addChild(
            new Text(`(m₁=${head.m1.toFixed(2)}, m₂=${head.m2.toFixed(2)})`, {
              font: `600 10px ${p.mono}`,
              fill: p.gold,
              left: hv.x + 14,
              centerY: hv.y,
              pickable: false,
            }),
          )
        }

        // B. Architectural frame around the 8×8 hero neuron grid
        const tl = surface.transform.modelToViewXY(gridBounds.minX, gridBounds.maxY)
        const br = surface.transform.modelToViewXY(gridBounds.maxX, gridBounds.minY)
        const gx = Math.min(tl.x, br.x)
        const gy = Math.min(tl.y, br.y)
        const gw = Math.abs(br.x - tl.x)
        const gh = Math.abs(br.y - tl.y)

        backdropLayer.addChild(
          new Rectangle(gx - 10, gy - 10, gw + 20, gh + 20, 12, 12, {
            fill: p.surfaceAlpha,
            stroke: p.cellStroke,
            lineWidth: 1.5,
            pickable: false,
          }),
        )

        // Subtle live telemetry bar right above the 8×8 grid frame
        const curE = hopfieldEnergy(cur.bits, cur.memories)
        const curBest = bestOverlap(cur)
        const statusLine = `E = ${curE.toFixed(2)}   ·   max |m_μ| = ${curBest.absOverlap.toFixed(2)}${curBest.memory ? ` (${curBest.memory.name})` : ''}   ·   Steps ${cur.stepCount}   ·   P = ${cur.memories.length}`
        overlayLayer.addChild(
          new Text(statusLine, {
            font: `600 ${isNarrow ? 10 : 11}px ${p.mono}`,
            fill: p.ink,
            centerX: gx + gw / 2,
            bottom: gy - 16,
            pickable: false,
          }),
        )

        // C. Floating in-canvas stored-pattern thumbnails (rendered directly in Scenery!)
        const thumbSize = isNarrow ? 36 : 44
        const cellPx = thumbSize / HOPFIELD_GRID
        const thumbGap = isNarrow ? 10 : 14
        const totalThumbsW =
          cur.memories.length * (thumbSize + 18) +
          Math.max(0, cur.memories.length - 1) * thumbGap
        const startX = gx + gw / 2 - totalThumbsW / 2
        const thumbY = gy + gh + 24

        cur.memories.forEach((mem, idx) => {
          const mVal = patternOverlap(cur.bits, mem.bits)
          const isBest = curBest.memory?.id === mem.id && curBest.absOverlap > 0.5
          const cardW = thumbSize + 18
          const cardH = thumbSize + 36
          const tx = startX + idx * (cardW + thumbGap)

          const cardBg = new Rectangle(0, 0, cardW, cardH, 8, 8, {
            fill: p.surfaceAlpha,
            stroke: isBest ? p.teal : p.cellStroke,
            lineWidth: isBest ? 2 : 1,
          })

          const miniGrid = new Node({ left: 9, top: 8, pickable: false })
          for (let row = 0; row < HOPFIELD_GRID; row++) {
            for (let col = 0; col < HOPFIELD_GRID; col++) {
              const spin = mem.bits[row * HOPFIELD_GRID + col] ?? -1
              const visualY = (HOPFIELD_GRID - 1 - row) * cellPx
              miniGrid.addChild(
                new Rectangle(col * cellPx, visualY, cellPx - 0.4, cellPx - 0.4, {
                  fill: spin === 1 ? (isBest ? p.teal : p.accent) : p.cellOff,
                }),
              )
            }
          }

          const nameLbl = new Text(mem.name, {
            font: `600 9.5px ${p.sans}`,
            fill: p.ink,
            centerX: cardW / 2,
            top: thumbSize + 12,
            pickable: false,
          })
          const mLbl = new Text(`m=${mVal >= 0 ? '+' : ''}${mVal.toFixed(2)}`, {
            font: `500 9px ${p.mono}`,
            fill: isBest ? p.teal : p.muted,
            centerX: cardW / 2,
            top: thumbSize + 24,
            pickable: false,
          })

          const thumbNode = new Node({
            children: [cardBg, miniGrid, nameLbl, mLbl],
            x: tx,
            y: thumbY,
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
                  'Loaded onto the 8×8 grid. Click Perturb to test basin of attraction recovery.',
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

        surface.renderNow()
      }

      redrawBackdropRef.current = redrawBackdrop
      const unsubTransform = surface.transform.subscribe(redrawBackdrop)
      redrawBackdrop()

      return () => {
        unsubTransform()
        for (const fn of thumbCleanups.splice(0)) fn()
        redrawBackdropRef.current = null
        compare.dispose()
        probe.dispose()
        brush.dispose()
        compareRef.current = null
        probeRef.current = null
        brushRef.current = null
        surfaceRef.current = null
      }
    },
    [ctrl, gridBounds],
  )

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

  const pillStyle: React.CSSProperties = {
    border: `1px solid ${palette.cellStroke}`,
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
        domainBounds={domainBounds}
        padding={24}
        backgroundColor="transparent"
        onMount={handleMount}
      />

      {/* Discrete crisp pill actions in the top-right safe corner (ZERO sliders) */}
      <div
        data-scenery-actions="hopfield"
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
        <button type="button" style={pillStyle} onClick={onPerturb}>
          Perturb
        </button>
        <button type="button" style={pillStyle} onClick={onStep}>
          Step
        </button>
        <button
          type="button"
          style={{
            ...pillStyle,
            background: palette.accent,
            color: '#fffdf9',
            borderColor: palette.accent,
          }}
          onClick={onRetrieve}
        >
          Retrieve
        </button>
        <button type="button" style={pillStyle} onClick={onStore}>
          Store Memory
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

      {/* Compact contextual annotation card shown only when a cell or memory is selected */}
      {selectedContext && (
        <div
          data-context-annotation={selectedContext.id}
          style={{
            position: 'absolute',
            left: 16,
            bottom: 112,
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
              fontSize: 11,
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
