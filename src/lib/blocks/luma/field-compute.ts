// SOURCING: @luma.gl/core@10.0.0 & @luma.gl/engine@10.0.0 (MIT, isolated
// packages/luma-v10 closure) — WGSL WebGPU field compute engine for
// PlayCanvas Artifact Pipeline 1.0 (PAP-T03, PAP-T14, PAP-T15, PAP-T18).
//
// Invariants:
// - Allocates resident GPU buffers once and reuses them across updates.
// - Dispatches real WGSL compute shaders via luma.gl v10 `Computation`,
//   awaits explicit `readAsync()` completion, and records exact dispatch &
//   bounded typed-transfer telemetry (`queueDepth <= 1`, coalescing latest
//   completed output).
// - Never labels CPU execution as `'webgpu'`; when WebGPU is unavailable or
//   `forceWebGL2` is requested, `submittedGpuDispatches` is strictly `0` and
//   the caller chooses either explicit refusal (`'unavailable'`) or an honest
//   declared CPU fallback (`backend: 'cpu', declaredFallback: true`).
import { digestBytes } from '@theorem/runtime'
import { refuse } from '@theorem/sdk'
import { Buffer, Computation } from './v10'
import type { Device, LumaBuffer, LumaComputation } from './v10'

/**
 * WGSL compute kernel for evaluating `z = a * x + b * y + c` over an input
 * storage buffer of 2D sample coordinates `inPoints[i].xy`, writing 3D world
 * coordinates `vec4<f32>(x, y, z, 1.0)` into resident `outField`.
 */
export const LUMA_AFFINE_FIELD_WGSL = /* wgsl */ `
struct AffineFieldParams {
  count: u32,
  _pad0: u32,
  _pad1: u32,
  _pad2: u32,
  a: f32,
  b: f32,
  c: f32,
  _pad3: f32,
};

@group(0) @binding(0) var<storage, read> inPoints: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read_write> outField: array<vec4<f32>>;
@group(0) @binding(2) var<uniform> params: AffineFieldParams;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= params.count) {
    return;
  }
  let x = inPoints[i].x;
  let y = inPoints[i].y;
  let z = params.a * x + params.b * y + params.c;
  outField[i] = vec4<f32>(x, y, z, 1.0);
}
`

/**
 * WGSL compute kernel for the normative 250x100 (25,000-element) wave field
 * from `workload-v1.json`:
 *   field[i] = 0.35 * sin(0.031 * i + 2*pi*t) + 0.15 * cos(0.017 * i - pi*t)
 * Time phases `twoPiT` and `piT` are reduced modulo 2*pi on upload so f32
 * trigonometric precision stays well within 1e-4 of f64 reference at all `t`.
 */
export const LUMA_WAVE_FIELD_WGSL = /* wgsl */ `
struct WaveFieldParams {
  count: u32,
  _pad0: u32,
  _pad1: u32,
  _pad2: u32,
  twoPiT: f32,
  piT: f32,
  ampSin: f32,
  ampCos: f32,
};

@group(0) @binding(0) var<storage, read_write> outWave: array<f32>;
@group(0) @binding(1) var<uniform> params: WaveFieldParams;

const TWO_PI: f32 = 6.283185307179586;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= params.count) {
    return;
  }
  let fi = f32(i);
  let a1 = (0.031 * fi) - TWO_PI * floor((0.031 * fi) / TWO_PI) + params.twoPiT;
  let a2 = (0.017 * fi) - TWO_PI * floor((0.017 * fi) / TWO_PI) - params.piT;
  outWave[i] = params.ampSin * sin(a1) + params.ampCos * cos(a2);
}
`

export interface LumaFieldDispatchRecord {
  readonly library: '@theorem/luma'
  readonly backend: 'webgpu'
  readonly workgroups: number
  readonly kernelSha256: string
  readonly generation: number
}

export interface LumaFieldTransferRecord {
  readonly bytes: number
  readonly durationMs: number
  readonly queueDepth: number
  readonly generation: number
}

export interface LumaFieldResourceCounts {
  readonly devices: number
  readonly buffers: number
  readonly computations: number
}

export interface LumaSamplePoint2D {
  readonly id: string
  readonly x: number
  readonly y: number
}

export interface LumaEvaluatedPoint3D {
  readonly id: string
  readonly x: number
  readonly y: number
  readonly z: number
}

export interface LumaAffineFieldSpec {
  readonly points?: ReadonlyArray<LumaSamplePoint2D>
  readonly width?: number
  readonly height?: number
  readonly a: number
  readonly b: number
  readonly c: number
}

export interface LumaAffineFieldResult {
  readonly status: 'completed' | 'unavailable'
  readonly backend: 'webgpu' | 'cpu' | 'none'
  readonly declaredFallback: boolean
  readonly submittedGpuDispatches: number
  readonly cpuFallbackInvocations: number
  readonly message: string
  readonly samples: Array<LumaEvaluatedPoint3D>
  readonly points: Array<[number, number, number]>
  readonly dispatch?: LumaFieldDispatchRecord
  readonly transfer?: LumaFieldTransferRecord
}

export interface LumaWaveFieldStepResult {
  readonly generation: number
  readonly simulationTime: number
  readonly values: Float32Array
  readonly bytes: number
  readonly durationMs: number
  readonly queueDepth: number
  readonly dispatch: LumaFieldDispatchRecord
}

const TWO_PI = Math.PI * 2

function resolveSamplePoints(spec: {
  readonly points?: ReadonlyArray<LumaSamplePoint2D>
  readonly width?: number
  readonly height?: number
}): Array<LumaSamplePoint2D> {
  if (spec.points && spec.points.length > 0) {
    return spec.points.map((p) => ({ id: p.id, x: p.x, y: p.y }))
  }
  const width = spec.width ?? 0
  const height = spec.height ?? 0
  const out: Array<LumaSamplePoint2D> = []
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      out.push({ id: `p_${x}_${y}`, x, y })
    }
  }
  return out
}

function encodeAffineUniforms(count: number, a: number, b: number, c: number): Uint8Array {
  const raw = new ArrayBuffer(32)
  const u32 = new Uint32Array(raw)
  const f32 = new Float32Array(raw)
  u32[0] = count
  u32[1] = 0
  u32[2] = 0
  u32[3] = 0
  f32[4] = a
  f32[5] = b
  f32[6] = c
  f32[7] = 0
  return new Uint8Array(raw)
}

function encodeWaveUniforms(
  count: number,
  t: number,
  ampSin = 0.35,
  ampCos = 0.15,
): Uint8Array {
  const raw = new ArrayBuffer(32)
  const u32 = new Uint32Array(raw)
  const f32 = new Float32Array(raw)
  u32[0] = count
  u32[1] = 0
  u32[2] = 0
  u32[3] = 0
  const twoPiT = ((TWO_PI * t) % TWO_PI + TWO_PI) % TWO_PI
  const piT = ((Math.PI * t) % TWO_PI + TWO_PI) % TWO_PI
  f32[4] = twoPiT
  f32[5] = piT
  f32[6] = ampSin
  f32[7] = ampCos
  return new Uint8Array(raw)
}

/** Exact CPU reference for the affine XYZ field (`z = a*x + b*y + c`). */
export function evaluateAffineFieldCpuReference(
  spec: LumaAffineFieldSpec,
): Array<[number, number, number]> {
  const pts = resolveSamplePoints(spec)
  return pts.map((p) => [p.x, p.y, spec.a * p.x + spec.b * p.y + spec.c])
}

/** Exact CPU reference returning `{ id, x, y, z }` samples. */
export function evaluateAffineSamplesCpuReference(
  spec: LumaAffineFieldSpec,
): Array<LumaEvaluatedPoint3D> {
  const pts = resolveSamplePoints(spec)
  return pts.map((p) => ({
    id: p.id,
    x: p.x,
    y: p.y,
    z: spec.a * p.x + spec.b * p.y + spec.c,
  }))
}

/** Exact CPU reference for the 250x100 wave field from `workload-v1.json`. */
export function evaluateWaveFieldCpuReference(
  count: number,
  t: number,
  ampSin = 0.35,
  ampCos = 0.15,
): Float32Array {
  const out = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    out[i] = ampSin * Math.sin(0.031 * i + TWO_PI * t) + ampCos * Math.cos(0.017 * i - Math.PI * t)
  }
  return out
}

/**
 * Honest execution helper when WebGPU is absent or `forceWebGL2` is requested
 * (PAP-T15). Never submits GPU dispatches and never labels CPU as `'webgpu'`.
 */
export function runAffineFieldWithoutWebGpu(
  spec: LumaAffineFieldSpec,
  mode: 'refuse' | 'declared-cpu',
  reason = 'WebGPU compute is unavailable in forced WebGL2-only mode.',
): LumaAffineFieldResult {
  if (mode === 'refuse') {
    return {
      status: 'unavailable',
      backend: 'none',
      declaredFallback: false,
      submittedGpuDispatches: 0,
      cpuFallbackInvocations: 0,
      message: `${reason} Refusing to fake WebGPU execution; last-good state preserved.`,
      samples: [],
      points: [],
    }
  }
  const samples = evaluateAffineSamplesCpuReference(spec)
  return {
    status: 'completed',
    backend: 'cpu',
    declaredFallback: true,
    submittedGpuDispatches: 0,
    cpuFallbackInvocations: 1,
    message: `${reason} Executed declared CPU reference fallback (0 GPU compute dispatches).`,
    samples,
    points: samples.map((s) => [s.x, s.y, s.z]),
  }
}

const MAX_TELEMETRY_RECORDS = 512

function pushBounded<T>(list: Array<T>, item: T): void {
  list.push(item)
  if (list.length > MAX_TELEMETRY_RECORDS) {
    list.splice(0, list.length - MAX_TELEMETRY_RECORDS)
  }
}

/** Shared WebGPU lifecycle, generation fencing, and bounded telemetry for Luma field engines. */
class LumaComputeLifecycle {
  readonly device: Device
  readonly ownsDevice: boolean
  readonly kernelSha256: string
  readonly bufferCount: number

  generation = 0
  disposed = false
  deviceLost = false
  inFlight = false
  totalDispatches = 0
  private readonly dispatches: Array<LumaFieldDispatchRecord> = []
  private readonly transfers: Array<LumaFieldTransferRecord> = []

  constructor(given: {
    device: Device
    ownsDevice: boolean
    kernelSha256: string
    bufferCount: number
  }) {
    this.device = given.device
    this.ownsDevice = given.ownsDevice
    this.kernelSha256 = given.kernelSha256
    this.bufferCount = given.bufferCount
    void this.device.lost?.then(
      () => {
        this.deviceLost = true
      },
      () => {
        this.deviceLost = true
      },
    )
  }

  assertReady(label: string, stage: 'dispatch' | 'readback'): void {
    const suffix = stage === 'readback' ? ' during GPU readback.' : '.'
    if (this.disposed) throw refuse('disposed', `${label} is disposed${suffix}`)
    if (this.deviceLost) throw refuse('device-lost', `WebGPU device lost${suffix}`)
    if (stage === 'dispatch' && this.inFlight) {
      throw refuse('compute-busy', `${label} already has an evaluation in flight.`)
    }
  }

  recordDispatch(workgroups: number): LumaFieldDispatchRecord {
    this.generation += 1
    this.totalDispatches += 1
    const dispatch: LumaFieldDispatchRecord = {
      library: '@theorem/luma',
      backend: 'webgpu',
      workgroups,
      kernelSha256: this.kernelSha256,
      generation: this.generation,
    }
    pushBounded(this.dispatches, dispatch)
    return dispatch
  }

  recordTransfer(bytes: number, durationMs: number, queueDepth: number): LumaFieldTransferRecord {
    const transfer: LumaFieldTransferRecord = {
      bytes,
      durationMs,
      queueDepth,
      generation: this.generation,
    }
    pushBounded(this.transfers, transfer)
    return transfer
  }

  getDispatches(): ReadonlyArray<LumaFieldDispatchRecord> {
    return this.dispatches.map((d) => ({ ...d }))
  }

  getTransfers(): ReadonlyArray<LumaFieldTransferRecord> {
    return this.transfers.map((t) => ({ ...t }))
  }

  resourceCounts(): LumaFieldResourceCounts {
    if (this.disposed) return { devices: 0, buffers: 0, computations: 0 }
    return {
      devices: this.ownsDevice ? 1 : 0,
      buffers: this.bufferCount,
      computations: 1,
    }
  }

  disposeResources(comp: LumaComputation, buffers: ReadonlyArray<LumaBuffer>): boolean {
    if (this.disposed) return false
    this.disposed = true
    comp.destroy()
    for (const buf of buffers) {
      buf.destroy()
    }
    if (this.ownsDevice) {
      this.device.destroy()
    }
    this.dispatches.length = 0
    this.transfers.length = 0
    return true
  }
}

/**
 * Resident luma.gl v10 WebGPU affine XYZ field engine (PAP-T03, PAP-T15).
 * Allocates storage + uniform buffers once and reuses them across parameter edits.
 */
export class LumaAffineFieldEngine {
  readonly device: Device
  readonly samplePoints: ReadonlyArray<LumaSamplePoint2D>
  readonly count: number
  readonly kernelSha256: string

  private readonly lifecycle: LumaComputeLifecycle
  private readonly inBuf: LumaBuffer
  private readonly outBuf: LumaBuffer
  private readonly paramBuf: LumaBuffer
  private readonly comp: LumaComputation

  private latestSamples: Array<LumaEvaluatedPoint3D> = []
  private pendingSlots = 0

  private constructor(given: {
    device: Device
    ownsDevice: boolean
    samplePoints: ReadonlyArray<LumaSamplePoint2D>
    kernelSha256: string
    initial: { a: number; b: number; c: number }
  }) {
    this.device = given.device
    this.samplePoints = given.samplePoints
    this.count = given.samplePoints.length
    this.kernelSha256 = given.kernelSha256
    this.lifecycle = new LumaComputeLifecycle({
      device: given.device,
      ownsDevice: given.ownsDevice,
      kernelSha256: given.kernelSha256,
      bufferCount: 3,
    })

    const packedIn = new Float32Array(this.count * 4)
    for (let i = 0; i < this.count; i++) {
      packedIn[i * 4] = this.samplePoints[i]!.x
      packedIn[i * 4 + 1] = this.samplePoints[i]!.y
      packedIn[i * 4 + 2] = 0
      packedIn[i * 4 + 3] = 1
    }

    this.inBuf = this.device.createBuffer({
      id: `luma-affine-in:${this.count}`,
      usage: Buffer.STORAGE | Buffer.COPY_DST,
      data: packedIn,
    })
    this.outBuf = this.device.createBuffer({
      id: `luma-affine-out:${this.count}`,
      usage: Buffer.STORAGE | Buffer.COPY_SRC | Buffer.COPY_DST,
      byteLength: this.count * 16,
    })
    this.paramBuf = this.device.createBuffer({
      id: `luma-affine-params:${this.count}`,
      usage: Buffer.UNIFORM | Buffer.COPY_DST,
      data: encodeAffineUniforms(this.count, given.initial.a, given.initial.b, given.initial.c),
    })
    this.comp = new Computation(this.device, {
      id: `luma-affine-comp:${this.count}`,
      source: LUMA_AFFINE_FIELD_WGSL,
      bindings: {
        inPoints: this.inBuf,
        outField: this.outBuf,
        params: this.paramBuf,
      },
    })
  }

  static async create(given: {
    device: Device
    ownsDevice?: boolean
    points?: ReadonlyArray<LumaSamplePoint2D>
    width?: number
    height?: number
    initial?: { a: number; b: number; c: number }
  }): Promise<LumaAffineFieldEngine> {
    if (given.device.type !== 'webgpu') {
      throw refuse('webgpu-unavailable', `Affine field compute requires WebGPU; got ${given.device.type}.`)
    }
    const samplePoints = resolveSamplePoints(given)
    if (samplePoints.length === 0) {
      throw refuse('invalid-grid', 'Affine field requires at least 1 sample point.')
    }
    const kernelSha256 = (
      await digestBytes(new TextEncoder().encode(LUMA_AFFINE_FIELD_WGSL))
    ).replace(/^sha256:/, '')
    return new LumaAffineFieldEngine({
      device: given.device,
      ownsDevice: given.ownsDevice ?? false,
      samplePoints,
      kernelSha256,
      initial: given.initial ?? { a: 0, b: 0, c: 0 },
    })
  }

  /** Evaluates `(x, y, a*x + b*y + c)` on WebGPU and returns typed XYZ points + transfer receipt. */
  async evaluate(params: { a: number; b: number; c: number }): Promise<LumaAffineFieldResult> {
    this.lifecycle.assertReady('LumaAffineFieldEngine', 'dispatch')
    if (!Number.isFinite(params.a) || !Number.isFinite(params.b) || !Number.isFinite(params.c)) {
      throw refuse('non-finite-input', 'Affine coefficients a, b, c must be finite.')
    }

    this.lifecycle.inFlight = true
    const t0 = performance.now()
    try {
      this.paramBuf.write(encodeAffineUniforms(this.count, params.a, params.b, params.c))
      const workgroups = Math.max(1, Math.ceil(this.count / 64))
      const encoder = this.device.createCommandEncoder()
      const pass = encoder.beginComputePass()
      this.comp.dispatch(pass, workgroups, 1, 1)
      pass.end()
      this.device.submit(encoder.finish())

      const dispatch = this.lifecycle.recordDispatch(workgroups)
      const raw = await this.outBuf.readAsync()
      this.lifecycle.assertReady('LumaAffineFieldEngine', 'readback')

      const floats = new Float32Array(raw.buffer, raw.byteOffset, this.count * 4)
      const samples: Array<LumaEvaluatedPoint3D> = new Array(this.count)
      const points: Array<[number, number, number]> = new Array(this.count)
      for (let i = 0; i < this.count; i++) {
        const x = floats[i * 4]!
        const y = floats[i * 4 + 1]!
        const z = floats[i * 4 + 2]!
        samples[i] = { id: this.samplePoints[i]!.id, x, y, z }
        points[i] = [x, y, z]
      }
      // Bounded latest-completed-value transport queue (capacity 1, coalescing)
      this.latestSamples = samples
      this.pendingSlots = 1
      const durationMs = Math.max(0, performance.now() - t0)
      const transfer = this.lifecycle.recordTransfer(this.count * 16, durationMs, this.pendingSlots)

      return {
        status: 'completed',
        backend: 'webgpu',
        declaredFallback: false,
        submittedGpuDispatches: this.lifecycle.totalDispatches,
        cpuFallbackInvocations: 0,
        message: 'WebGPU compute completed via @theorem/luma.',
        samples: samples.map((s) => ({ ...s })),
        points,
        dispatch,
        transfer,
      }
    } finally {
      this.lifecycle.inFlight = false
    }
  }

  /** Consumes the coalesced latest-completed samples, resetting queueDepth to 0. */
  consumeLatest(): Array<LumaEvaluatedPoint3D> {
    this.pendingSlots = 0
    return this.latestSamples.map((s) => ({ ...s }))
  }

  getDispatches(): ReadonlyArray<LumaFieldDispatchRecord> {
    return this.lifecycle.getDispatches()
  }

  getTransfers(): ReadonlyArray<LumaFieldTransferRecord> {
    return this.lifecycle.getTransfers()
  }

  resourceCounts(): LumaFieldResourceCounts {
    return this.lifecycle.resourceCounts()
  }

  dispose(): void {
    if (this.lifecycle.disposeResources(this.comp, [this.inBuf, this.outBuf, this.paramBuf])) {
      this.latestSamples = []
      this.pendingSlots = 0
    }
  }
}

/**
 * Resident luma.gl v10 WebGPU wave-field compute engine for `workload-v1.json`
 * (250x100 = 25,000 Float32 values = 100,000 bytes/update, bounded queueDepth <= 1).
 */
export class LumaWaveFieldEngine {
  readonly device: Device
  readonly count: number
  readonly kernelSha256: string

  private readonly lifecycle: LumaComputeLifecycle
  private readonly outBuf: LumaBuffer
  private readonly paramBuf: LumaBuffer
  private readonly comp: LumaComputation

  private latestValues: Float32Array
  private latestGeneration = 0
  private queueDepth = 0

  private constructor(given: {
    device: Device
    ownsDevice: boolean
    count: number
    kernelSha256: string
  }) {
    this.device = given.device
    this.count = given.count
    this.kernelSha256 = given.kernelSha256
    this.latestValues = new Float32Array(given.count)
    this.lifecycle = new LumaComputeLifecycle({
      device: given.device,
      ownsDevice: given.ownsDevice,
      kernelSha256: given.kernelSha256,
      bufferCount: 2,
    })

    this.outBuf = this.device.createBuffer({
      id: `luma-wave-out:${this.count}`,
      usage: Buffer.STORAGE | Buffer.COPY_SRC | Buffer.COPY_DST,
      byteLength: this.count * 4,
    })
    this.paramBuf = this.device.createBuffer({
      id: `luma-wave-params:${this.count}`,
      usage: Buffer.UNIFORM | Buffer.COPY_DST,
      data: encodeWaveUniforms(this.count, 0),
    })
    this.comp = new Computation(this.device, {
      id: `luma-wave-comp:${this.count}`,
      source: LUMA_WAVE_FIELD_WGSL,
      bindings: {
        outWave: this.outBuf,
        params: this.paramBuf,
      },
    })
  }

  static async create(given: {
    device: Device
    ownsDevice?: boolean
    count?: number
  }): Promise<LumaWaveFieldEngine> {
    if (given.device.type !== 'webgpu') {
      throw refuse('webgpu-unavailable', `Wave field compute requires WebGPU; got ${given.device.type}.`)
    }
    const count = given.count ?? 25_000
    if (!Number.isInteger(count) || count < 1) {
      throw refuse('invalid-count', 'Wave field count must be a positive integer.')
    }
    const kernelSha256 = (
      await digestBytes(new TextEncoder().encode(LUMA_WAVE_FIELD_WGSL))
    ).replace(/^sha256:/, '')
    return new LumaWaveFieldEngine({
      device: given.device,
      ownsDevice: given.ownsDevice ?? false,
      count,
      kernelSha256,
    })
  }

  get currentGeneration(): number {
    return this.latestGeneration
  }

  get currentQueueDepth(): number {
    return this.queueDepth
  }

  get isInFlight(): boolean {
    return this.lifecycle.inFlight
  }

  /**
   * Dispatches one wave-field evaluation at `simulationTime`, awaits explicit
   * GPU readback into the coalesced latest-completed Float32Array slot, and
   * returns an isolated typed snapshot + measured transfer metrics.
   */
  async evaluate(
    simulationTime: number,
    ampSin = 0.35,
    ampCos = 0.15,
  ): Promise<LumaWaveFieldStepResult> {
    this.lifecycle.assertReady('LumaWaveFieldEngine', 'dispatch')
    if (!Number.isFinite(simulationTime) || !Number.isFinite(ampSin) || !Number.isFinite(ampCos)) {
      throw refuse('non-finite-input', 'Wave field simulationTime and amplitudes must be finite.')
    }

    this.lifecycle.inFlight = true
    const t0 = performance.now()
    try {
      this.paramBuf.write(encodeWaveUniforms(this.count, simulationTime, ampSin, ampCos))
      const workgroups = Math.max(1, Math.ceil(this.count / 64))
      const encoder = this.device.createCommandEncoder()
      const pass = encoder.beginComputePass()
      this.comp.dispatch(pass, workgroups, 1, 1)
      pass.end()
      this.device.submit(encoder.finish())

      const dispatch = this.lifecycle.recordDispatch(workgroups)
      const raw = await this.outBuf.readAsync()
      this.lifecycle.assertReady('LumaWaveFieldEngine', 'readback')

      const view = new Float32Array(raw.buffer, raw.byteOffset, this.count)
      this.latestValues.set(view)
      this.latestGeneration = dispatch.generation
      this.queueDepth = 1
      const durationMs = Math.max(0, performance.now() - t0)
      const bytes = this.count * 4
      this.lifecycle.recordTransfer(bytes, durationMs, this.queueDepth)

      return {
        generation: dispatch.generation,
        simulationTime,
        values: Float32Array.from(this.latestValues),
        bytes,
        durationMs,
        queueDepth: this.queueDepth,
        dispatch,
      }
    } finally {
      this.lifecycle.inFlight = false
    }
  }

  /** Consumes an isolated copy of the coalesced latest wave field buffer and clears `queueDepth` to 0. */
  consumeLatest(): { values: Float32Array; generation: number } {
    this.queueDepth = 0
    return { values: Float32Array.from(this.latestValues), generation: this.latestGeneration }
  }

  getDispatches(): ReadonlyArray<LumaFieldDispatchRecord> {
    return this.lifecycle.getDispatches()
  }

  getTransfers(): ReadonlyArray<LumaFieldTransferRecord> {
    return this.lifecycle.getTransfers()
  }

  resourceCounts(): LumaFieldResourceCounts {
    return this.lifecycle.resourceCounts()
  }

  dispose(): void {
    if (this.lifecycle.disposeResources(this.comp, [this.outBuf, this.paramBuf])) {
      this.queueDepth = 0
    }
  }
}
