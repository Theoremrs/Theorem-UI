export interface LumaDeviceInfo {
  type: string
  vendor?: string
  renderer?: string
  gpu?: string
  gpuType?: string
  gpuBackend?: string
  gpuArchitecture?: string
  shadingLanguage?: string
  fallback?: boolean
  [key: string]: unknown
}

export declare class Buffer {
  static readonly UNIFORM: number
  static readonly STORAGE: number
  static readonly COPY_SRC: number
  static readonly COPY_DST: number
  static readonly MAP_READ: number
  static readonly MAP_WRITE: number
  readonly id: string
  readonly byteLength: number
  write(data: ArrayBufferView, byteOffset?: number): void
  readAsync(byteOffset?: number, byteLength?: number): Promise<Uint8Array>
  destroy(): void
}

export declare class Shader {
  readonly id: string
  destroy(): void
}

export declare class ComputePipeline {
  readonly id: string
  destroy(): void
}

export interface ComputePass {
  end(): void
}

export declare class CommandEncoder {
  beginComputePass(props?: Record<string, unknown>): ComputePass
  finish(): unknown
  destroy(): void
}

export declare class Device {
  readonly id: string
  readonly type: string
  readonly info: LumaDeviceInfo
  readonly lost: Promise<{ reason: string; message: string }>
  createBuffer(props: {
    id?: string
    usage?: number
    byteLength?: number
    data?: ArrayBufferView
  }): Buffer
  createCommandEncoder(props?: Record<string, unknown>): CommandEncoder
  submit(commandBuffer?: unknown): void
  destroy(): void
}

export declare class Computation {
  readonly id: string
  constructor(
    device: Device,
    props: {
      id?: string
      source: string
      bindings?: Record<string, Buffer>
      shaderLayout?: Record<string, unknown>
    },
  )
  setBindings(bindings: Record<string, Buffer>): void
  dispatch(computePass: ComputePass, x: number, y?: number, z?: number): void
  destroy(): void
}

export declare const luma: {
  createDevice(props: {
    id?: string
    type?: 'webgpu' | 'webgl' | 'best-available'
    adapters?: Array<unknown>
    createCanvasContext?: boolean | Record<string, unknown>
  }): Promise<Device>
  registerAdapters(adapters: Array<unknown>): void
}
export declare const webgpuAdapter: unknown
export declare const webgl2Adapter: unknown
export declare const GPUGraph: unknown
export declare const CompiledGPUGraph: unknown
export declare const PreparedGPUGraphExecution: unknown
export declare const GPUCommandGraph: unknown
export declare const gpuGraph: unknown
export declare const GPUGraphReduction: unknown
export declare const GPUGraphGroupAggregation: unknown
export declare const validateGPUGraph: unknown
export declare const inspectGPUGraphCompilation: unknown
export declare const GPUGraphState: unknown
export declare const GPUCopyOperation: unknown
export declare const GPUExpressionOperation: unknown
export declare const GPUVector: unknown
export declare const GPUData: unknown
export declare const CPUData: unknown
export declare const CPUVector: unknown
export declare const makeGPUVectorFromCPUVector: unknown
export declare const makeCPUVectorFromGPUVector: unknown
