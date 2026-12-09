// SOURCING: @luma.gl/core@10.0.0, @luma.gl/engine@10.0.0, @luma.gl/graph@10.0.0
// (release commit c003f4449f613a24f94b013016811cb5a37c863a, MIT) — @theorem/luma,
// an optional sibling App library exposing qualified WebGPU compute execution,
// persistent resident GPU state buffers, explicit readback, and Slice D
// tabular/geometry GPU operations (THEOREM-LIVE-COMPUTATION 1.0, LC-AC-02, 15, 16).
//
// Invariants:
// - Never silently falls back to CPU while reporting `backend: 'webgpu'`.
// - Allocates persistent resident position-state buffer(s) ONCE before the live
//   step region; never recreates or destroys them per step.
// - Separates position-state buffers from coefficient/center/uniform buffers.
// - Awaits explicit completed GPU readback (`buffer.readAsync()`), never
//   treating command submission as completion.
// - Emits real ordered resource lifecycle and dispatch trace events.
import { digestBytes } from '@theorem/runtime'
import {
  evaluateQuadraticObjective,
  refuse,
  validateQuadraticProblem,
} from '@theorem/sdk'
import type { CapabilityReadiness, QuadraticProblem } from '@theorem/sdk'
import { Buffer, Computation, luma, webgpuAdapter } from './v10'
import type { Device } from './v10'

export { Buffer, Computation, luma, webgpuAdapter, webgl2Adapter } from './v10'
export type {
  Device,
  LumaBuffer,
  LumaBufferConstructor,
  LumaCommandEncoder,
  LumaComputation,
  LumaComputationConstructor,
  LumaComputePass,
  LumaStatic,
} from './v10'

export {
  runLumaPointCloudTransform,
  runLumaTabularReduction,
  LUMA_TABULAR_WGSL,
  LUMA_POINT_TRANSFORM_WGSL,
} from './slice-d'
export type {
  LumaPointTransformInput,
  LumaPointTransformResult,
  LumaTabularReductionInput,
  LumaTabularReductionResult,
} from './slice-d'
export {
  LUMA_AFFINE_FIELD_WGSL,
  LUMA_WAVE_FIELD_WGSL,
  LumaAffineFieldEngine,
  LumaWaveFieldEngine,
  evaluateAffineFieldCpuReference,
  evaluateAffineSamplesCpuReference,
  evaluateWaveFieldCpuReference,
  runAffineFieldWithoutWebGpu,
} from './field-compute'
export type {
  LumaAffineFieldResult,
  LumaAffineFieldSpec,
  LumaEvaluatedPoint3D,
  LumaFieldDispatchRecord,
  LumaFieldResourceCounts,
  LumaFieldTransferRecord,
  LumaSamplePoint2D,
  LumaWaveFieldStepResult,
} from './field-compute'

export const LUMA_V10_PIN = Object.freeze({
  version: '10.0.0',
  commit: 'c003f4449f613a24f94b013016811cb5a37c863a',
  license: 'MIT',
  packages: {
    '@luma.gl/core': '10.0.0',
    '@luma.gl/engine': '10.0.0',
    '@luma.gl/graph': '10.0.0',
    '@luma.gl/shaders': '10.0.0',
  },
})

/**
 * WGSL compute kernel for exact N-dimensional diagonal-quadratic gradient
 * descent: grad_i = 2 * a_i * (x_i - c_i); x_i <- x_i - alpha * grad_i.
 * Updates the resident `pos` storage buffer in-place per dispatch.
 */
export const LUMA_GRADIENT_DESCENT_WGSL = /* wgsl */ `
struct StepParams {
  count: u32,
  alpha: f32,
  _pad0: u32,
  _pad1: u32,
};

@group(0) @binding(0) var<storage, read_write> pos: array<f32>;
@group(0) @binding(1) var<storage, read> coeff: array<f32>;
@group(0) @binding(2) var<storage, read> center: array<f32>;
@group(0) @binding(3) var<uniform> params: StepParams;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= params.count) {
    return;
  }
  let grad = 2.0 * coeff[i] * (pos[i] - center[i]);
  pos[i] = pos[i] - params.alpha * grad;
}
`

export interface GpuResourceEvent {
  readonly type: 'create' | 'destroy'
  readonly id: string
  readonly role: 'state-position' | 'coefficients' | 'center' | 'uniforms' | 'computation'
  readonly sequence: number
}

export interface GpuDispatchRecord {
  readonly sequence: number
  readonly step: number
  readonly stateBufferIds: ReadonlyArray<string>
  readonly workgroups: readonly [number, number, number]
}

export interface GpuReadbackRecord {
  readonly step: number
  readonly sequence: number
  readonly values: Array<number>
  readonly objective: number
}

export interface LumaDeviceIdentity {
  readonly type: string
  readonly vendor: string
  readonly architecture: string
  readonly description: string
  readonly fallback: boolean
  readonly shadingLanguage: string
}

export interface LumaGpuTrace {
  readonly backend: 'webgpu'
  readonly engine: 'luma.gl'
  readonly lumaVersion: string
  readonly deviceInfo: LumaDeviceIdentity
  readonly shaderSource: string
  readonly shaderSha256: string
  readonly stateBufferIds: ReadonlyArray<string>
  readonly dispatches: ReadonlyArray<GpuDispatchRecord>
  readonly resourceEvents: ReadonlyArray<GpuResourceEvent>
  readonly readbacks: ReadonlyArray<GpuReadbackRecord>
  readonly step: number
  readonly cpuFallbackInvocations: number
}

export interface LumaWebGpuReadiness {
  readonly readiness: CapabilityReadiness
  readonly available: boolean
  readonly reason?: string
  readonly deviceInfo?: LumaDeviceIdentity
}

/** Honest WebGPU target readiness probe (LC-AC-02, LC-AC-15). Never fakes GPU availability. */
export async function probeLumaWebGpuReadiness(): Promise<LumaWebGpuReadiness> {
  if (typeof navigator === 'undefined' || !('gpu' in navigator) || !navigator.gpu) {
    return {
      readiness: 'unavailable',
      available: false,
      reason: 'navigator.gpu is not available in this runtime/browser context.',
    }
  }
  try {
    const adapter = await navigator.gpu.requestAdapter()
    if (!adapter) {
      return {
        readiness: 'unavailable',
        available: false,
        reason: 'navigator.gpu.requestAdapter() returned null (no WebGPU adapter available).',
      }
    }
    const info = adapter.info as
      | { vendor?: string; architecture?: string; description?: string; isFallbackAdapter?: boolean }
      | undefined
    return {
      readiness: 'executable',
      available: true,
      deviceInfo: {
        type: 'webgpu',
        vendor: info?.vendor ?? 'unknown',
        architecture: info?.architecture ?? 'unknown',
        description: info?.description ?? '',
        fallback: Boolean(info?.isFallbackAdapter),
        shadingLanguage: 'wgsl',
      },
    }
  } catch (error) {
    return {
      readiness: 'unavailable',
      available: false,
      reason: error instanceof Error ? error.message : String(error),
    }
  }
}

/** Acquires a real luma.gl v10 WebGPU device, or refuses cleanly if unavailable. */
export async function createLumaWebGpuDevice(id = 'theorem-luma-v10-webgpu'): Promise<Device> {
  const probe = await probeLumaWebGpuReadiness()
  if (!probe.available) {
    throw refuse(
      'webgpu-unavailable',
      `WebGPU compute target is unavailable: ${probe.reason ?? 'no adapter'}. CPU fallback is never labelled WebGPU.`,
    )
  }
  const device = await luma.createDevice({
    id,
    type: 'webgpu',
    adapters: [webgpuAdapter],
  })
  if (device.type !== 'webgpu') {
    device.destroy()
    throw refuse(
      'webgpu-unavailable',
      `Expected WebGPU device from luma.gl v10; received "${device.type}".`,
    )
  }
  return device
}

function encodeParamsBuffer(count: number, alpha: number): Uint8Array {
  const ab = new ArrayBuffer(16)
  new Uint32Array(ab, 0, 1)[0] = count
  new Float32Array(ab, 4, 1)[0] = alpha
  return new Uint8Array(ab)
}

function readDeviceIdentity(device: Device): LumaDeviceIdentity {
  const info = device.info as unknown as Record<string, unknown>
  return {
    type: String(device.type),
    vendor: String(info.vendor ?? info.gpu ?? 'unknown'),
    architecture: String(info.gpuArchitecture ?? info.architecture ?? 'unknown'),
    description: String(info.renderer ?? info.description ?? ''),
    fallback: Boolean(info.fallback ?? false),
    shadingLanguage: String(info.shadingLanguage ?? 'wgsl'),
  }
}

/**
 * Real luma.gl 10.0.0 WebGPU gradient-descent compute engine (LC-AC-02).
 *
 * Maintains a persistent resident GPU storage buffer for `position` across all
 * steps, records exact resource creation/destruction and dispatch sequences,
 * and reads back completed GPU bytes after each requested step.
 */
export class LumaGradientDescentEngine {
  readonly device: Device
  private readonly ownsDevice: boolean
  readonly problem: QuadraticProblem
  readonly shaderSource = LUMA_GRADIENT_DESCENT_WGSL
  readonly shaderSha256: string
  readonly deviceInfo: LumaDeviceIdentity

  private readonly stateBufferId: string
  private readonly coeffBufferId: string
  private readonly centerBufferId: string
  private readonly paramsBufferId: string

  private posBuffer: Buffer
  private coeffBuffer: Buffer
  private centerBuffer: Buffer
  private paramsBuffer: Buffer
  private computation: Computation

  private seq = 0
  private currentStep = 0
  private currentAlpha: number
  private lastPosition: Array<number>
  private disposed = false
  private deviceLost = false

  private readonly resourceEvents: Array<GpuResourceEvent> = []
  private readonly dispatches: Array<GpuDispatchRecord> = []
  private readonly readbacks: Array<GpuReadbackRecord> = []

  private constructor(given: {
    device: Device
    ownsDevice: boolean
    problem: QuadraticProblem
    shaderSha256: string
    instanceTag: string
  }) {
    this.device = given.device
    this.ownsDevice = given.ownsDevice
    this.problem = {
      ...given.problem,
      coefficients: [...given.problem.coefficients],
      center: [...given.problem.center],
      initial: [...given.problem.initial],
    }
    this.shaderSha256 = given.shaderSha256
    this.deviceInfo = readDeviceIdentity(given.device)
    this.currentAlpha = given.problem.alpha
    this.lastPosition = [...given.problem.initial]

    const tag = given.instanceTag
    this.stateBufferId = `gpu-state-pos:${tag}`
    this.coeffBufferId = `gpu-coeff:${tag}`
    this.centerBufferId = `gpu-center:${tag}`
    this.paramsBufferId = `gpu-params:${tag}`

    // Allocate resident GPU buffers ONCE before the live step region
    this.posBuffer = this.device.createBuffer({
      id: this.stateBufferId,
      usage: Buffer.STORAGE | Buffer.COPY_SRC | Buffer.COPY_DST,
      data: new Float32Array(this.problem.initial),
    })
    this.resourceEvents.push({
      type: 'create',
      id: this.stateBufferId,
      role: 'state-position',
      sequence: ++this.seq,
    })

    this.coeffBuffer = this.device.createBuffer({
      id: this.coeffBufferId,
      usage: Buffer.STORAGE | Buffer.COPY_DST,
      data: new Float32Array(this.problem.coefficients),
    })
    this.resourceEvents.push({
      type: 'create',
      id: this.coeffBufferId,
      role: 'coefficients',
      sequence: ++this.seq,
    })

    this.centerBuffer = this.device.createBuffer({
      id: this.centerBufferId,
      usage: Buffer.STORAGE | Buffer.COPY_DST,
      data: new Float32Array(this.problem.center),
    })
    this.resourceEvents.push({
      type: 'create',
      id: this.centerBufferId,
      role: 'center',
      sequence: ++this.seq,
    })

    this.paramsBuffer = this.device.createBuffer({
      id: this.paramsBufferId,
      usage: Buffer.UNIFORM | Buffer.COPY_DST,
      data: encodeParamsBuffer(this.problem.coefficients.length, this.currentAlpha),
    })
    this.resourceEvents.push({
      type: 'create',
      id: this.paramsBufferId,
      role: 'uniforms',
      sequence: ++this.seq,
    })

    this.computation = new Computation(this.device, {
      id: `luma-gd-comp:${tag}`,
      source: this.shaderSource,
      bindings: {
        pos: this.posBuffer,
        coeff: this.coeffBuffer,
        center: this.centerBuffer,
        params: this.paramsBuffer,
      },
    })
    this.resourceEvents.push({
      type: 'create',
      id: `luma-gd-comp:${tag}`,
      role: 'computation',
      sequence: ++this.seq,
    })

    // Monitor actual WebGPU device loss when supported
    void this.device.lost?.then(() => {
      this.deviceLost = true
    })
  }

  static async create(given: {
    problem: QuadraticProblem
    device?: Device
    instanceTag?: string
  }): Promise<LumaGradientDescentEngine> {
    validateQuadraticProblem(given.problem)
    const ownsDevice = !given.device
    const device = given.device ?? (await createLumaWebGpuDevice())
    const shaderDigest = await digestBytes(new TextEncoder().encode(LUMA_GRADIENT_DESCENT_WGSL))
    const shaderSha256 = shaderDigest.replace(/^sha256:/, '')
    const instanceTag =
      given.instanceTag ?? `gd-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    return new LumaGradientDescentEngine({
      device,
      ownsDevice,
      problem: given.problem,
      shaderSha256,
      instanceTag,
    })
  }

  get stepCount(): number {
    return this.currentStep
  }

  get alpha(): number {
    return this.currentAlpha
  }

  get isDeviceLost(): boolean {
    return this.deviceLost
  }

  /**
   * Dispatches `count` real WGSL compute passes on the resident `posBuffer`,
   * submits the command buffer, and awaits explicit GPU readback completion.
   */
  async step(count = 1): Promise<{
    step: number
    position: Array<number>
    objective: number
  }> {
    if (this.disposed) throw refuse('disposed', 'LumaGradientDescentEngine has been disposed.')
    if (this.deviceLost) throw refuse('device-lost', 'WebGPU device was lost; explicit rehydration is required.')
    if (!Number.isInteger(count) || count < 1 || count > 10_000) {
      throw refuse('invalid-step-count', `Step count must be an integer in [1, 10000]; got ${count}.`)
    }

    const workgroupsX = Math.max(1, Math.ceil(this.problem.coefficients.length / 64))
    const encoder = this.device.createCommandEncoder()
    for (let s = 0; s < count; s++) {
      this.currentStep += 1
      const pass = encoder.beginComputePass()
      this.computation.dispatch(pass, workgroupsX, 1, 1)
      pass.end()
      this.dispatches.push({
        sequence: ++this.seq,
        step: this.currentStep,
        stateBufferIds: [this.stateBufferId],
        workgroups: [workgroupsX, 1, 1],
      })
    }
    this.device.submit(encoder.finish())

    // Explicit completed readback (submission alone is NEVER treated as completion)
    const raw = await this.posBuffer.readAsync()
    const values = Array.from(
      new Float32Array(raw.buffer, raw.byteOffset, this.problem.coefficients.length),
    )
    const objective = evaluateQuadraticObjective(
      this.problem.coefficients,
      this.problem.center,
      values,
    )
    this.lastPosition = values
    this.readbacks.push({
      step: this.currentStep,
      sequence: ++this.seq,
      values: [...values],
      objective,
    })
    return { step: this.currentStep, position: [...values], objective }
  }

  /** Explicit upload of new alpha parameter into the uniform buffer (no buffer reallocation). */
  setAlpha(alpha: number): void {
    if (this.disposed) throw refuse('disposed', 'Engine is disposed.')
    if (!Number.isFinite(alpha) || alpha < 0) {
      throw refuse('invalid-alpha', `Alpha must be finite >= 0; got ${alpha}.`)
    }
    this.currentAlpha = alpha
    this.paramsBuffer.write(encodeParamsBuffer(this.problem.coefficients.length, alpha))
  }

  /** Explicit reset to caller-supplied or initial position without reallocating resident buffers. */
  async reset(newPosition?: ReadonlyArray<number>): Promise<{
    step: number
    position: Array<number>
    objective: number
  }> {
    if (this.disposed) throw refuse('disposed', 'Engine is disposed.')
    const target = newPosition ?? this.problem.initial
    if (target.length !== this.problem.coefficients.length || !target.every(Number.isFinite)) {
      throw refuse('invalid-reset', 'Reset position must match dimension with finite numbers.')
    }
    this.posBuffer.write(new Float32Array(target))
    this.currentStep = 0
    const raw = await this.posBuffer.readAsync()
    const values = Array.from(
      new Float32Array(raw.buffer, raw.byteOffset, this.problem.coefficients.length),
    )
    const objective = evaluateQuadraticObjective(
      this.problem.coefficients,
      this.problem.center,
      values,
    )
    this.lastPosition = values
    return { step: 0, position: [...values], objective }
  }

  /**
   * Explicit state migration into a fresh successor engine instance (LC-D-04 /
   * GPUGraphState rule: never silently reuse old program wrappers across rebuilds).
   */
  async migrateStateToSuccessor(nextProblem?: Partial<QuadraticProblem>): Promise<LumaGradientDescentEngine> {
    const raw = await this.posBuffer.readAsync()
    const currentPos = Array.from(
      new Float32Array(raw.buffer, raw.byteOffset, this.problem.coefficients.length),
    )
    const successor = await LumaGradientDescentEngine.create({
      device: this.device,
      problem: {
        coefficients: nextProblem?.coefficients ?? this.problem.coefficients,
        center: nextProblem?.center ?? this.problem.center,
        initial: currentPos,
        alpha: nextProblem?.alpha ?? this.currentAlpha,
      },
    })
    successor.currentStep = this.currentStep
    return successor
  }

  /** Read current position directly from GPU resident storage. */
  async readPosition(): Promise<Array<number>> {
    if (this.disposed) return [...this.lastPosition]
    const raw = await this.posBuffer.readAsync()
    const values = Array.from(
      new Float32Array(raw.buffer, raw.byteOffset, this.problem.coefficients.length),
    )
    this.lastPosition = values
    return [...values]
  }

  /** Returns the complete instrumented GPU trace required by LC-AC-02 / LC-P-02. */
  inspectGpu(): LumaGpuTrace {
    return {
      backend: 'webgpu',
      engine: 'luma.gl',
      lumaVersion: LUMA_V10_PIN.version,
      deviceInfo: { ...this.deviceInfo },
      shaderSource: this.shaderSource,
      shaderSha256: this.shaderSha256,
      stateBufferIds: [this.stateBufferId],
      dispatches: this.dispatches.map((d) => ({ ...d, stateBufferIds: [...d.stateBufferIds] })),
      resourceEvents: this.resourceEvents.map((e) => ({ ...e })),
      readbacks: this.readbacks.map((r) => ({ ...r, values: [...r.values] })),
      step: this.currentStep,
      cpuFallbackInvocations: 0,
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.computation.destroy()
    this.resourceEvents.push({
      type: 'destroy',
      id: this.computation.id,
      role: 'computation',
      sequence: ++this.seq,
    })
    this.posBuffer.destroy()
    this.resourceEvents.push({
      type: 'destroy',
      id: this.stateBufferId,
      role: 'state-position',
      sequence: ++this.seq,
    })
    this.coeffBuffer.destroy()
    this.resourceEvents.push({
      type: 'destroy',
      id: this.coeffBufferId,
      role: 'coefficients',
      sequence: ++this.seq,
    })
    this.centerBuffer.destroy()
    this.resourceEvents.push({
      type: 'destroy',
      id: this.centerBufferId,
      role: 'center',
      sequence: ++this.seq,
    })
    this.paramsBuffer.destroy()
    this.resourceEvents.push({
      type: 'destroy',
      id: this.paramsBufferId,
      role: 'uniforms',
      sequence: ++this.seq,
    })
    if (this.ownsDevice) {
      this.device.destroy()
    }
  }
}
