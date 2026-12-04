declare module '@theorem/cables-runtime-closure' {
  export interface CablesPort {
    name: string
    type: number
    direction: number
    value: unknown
    links: Array<CablesLink>
    onChange: (() => void) | null
    onTriggered: (() => void) | null
    get(): unknown
    set(value: unknown): void
    setValue(value: unknown): void
    trigger(): void
    isLinked(): boolean
    removeLinks(): void
  }

  export interface CablesLink {
    id: string
    portIn: CablesPort
    portOut: CablesPort
    remove(): void
  }

  export class Op {
    readonly id: string
    readonly objName: string
    opId: string
    readonly patch: Patch
    readonly portsIn: Array<CablesPort>
    readonly portsOut: Array<CablesPort>
    name: string
    uiAttribs: Record<string, unknown>
    constructor(patch: Patch, objName: string, id?: string | null)
    inFloat(name: string, defaultValue?: number): CablesPort
    inInt(name: string, defaultValue?: number): CablesPort
    inString(name: string, defaultValue?: string): CablesPort
    inBool(name: string, defaultValue?: boolean): CablesPort
    inArray(name: string, defaultValue?: Array<unknown>): CablesPort
    inObject(name: string, defaultValue?: Record<string, unknown> | null): CablesPort
    inTrigger(name: string): CablesPort
    inTriggerButton(name: string): CablesPort
    outNumber(name: string, defaultValue?: number): CablesPort
    outString(name: string, defaultValue?: string): CablesPort
    outBoolNum(name: string, defaultValue?: boolean): CablesPort
    outArray(name: string, defaultValue?: Array<unknown>): CablesPort
    outObject(name: string, defaultValue?: Record<string, unknown> | null): CablesPort
    outTrigger(name: string): CablesPort
    getPortByName(name: string): CablesPort | null
    getPort(name: string): CablesPort | null
    setUiError(id: string, message: string | null, level?: number): void
    setEnabled(enabled: boolean): void
    onDelete: (() => void) | null
  }

  export interface SerializedCablesPatch {
    name?: string
    ops: Array<{
      id: string
      opId?: string
      objName?: string
      portsIn?: Array<{
        name: string
        value?: unknown
        links?: Array<{ portIn: string; portOut: string; objIn: string; objOut: string }>
      }>
      portsOut?: Array<{
        name: string
        links?: Array<{ portIn: string; portOut: string; objIn: string; objOut: string }>
      }>
      uiAttribs?: Record<string, unknown>
      [key: string]: unknown
    }>
    [key: string]: unknown
  }

  export class Patch {
    readonly ops: Array<Op>
    readonly config: Record<string, unknown>
    constructor(config?: Record<string, unknown>)
    addOp(
      opIdentifier: string,
      uiAttribs?: Record<string, unknown>,
      id?: string | null,
      fromDeserialize?: boolean,
      opName?: string | null,
      opAttribs?: Record<string, unknown>,
    ): Op | null
    deleteOp(opId: string): void
    getOpById(id: string): Op | null
    getOpsByObjName(objName: string): Array<Op>
    link(op1: Op, port1Name: string, op2: Op, port2Name: string): CablesLink | null
    serialize(options?: { asObject?: boolean }): SerializedCablesPatch | string
    deSerialize(
      obj: SerializedCablesPatch | string,
      options?: { genIds?: boolean; createRef?: boolean },
    ): void
    setVariable(name: string, value: unknown): void
    getVar(
      name: string,
    ):
      | {
          getValue(): unknown
          setValue(v: unknown): void
          on(ev: string, fn: (v: unknown) => void): string
          off(id: string): void
        }
      | undefined
    pause(): void
    resume(): void
    isPlaying(): boolean
    dispose(): void
    on(eventName: string, cb: (...args: Array<unknown>) => void): string
    off(listenerParam: unknown): void
  }

  export interface CablesGlobal {
    OPS: Record<
      string,
      { objName: string; f: new (patch: Patch, objName: string, id?: string | null, opId?: string) => Op }
    >
    Patch: typeof Patch
    Op: typeof Op
    CONSTANTS: Record<string, unknown>
    EMBED: Record<string, unknown>
    [key: string]: unknown
  }

  export const CABLES: CablesGlobal
  export default CABLES
}

declare module '@theorem/luma-v10-closure' {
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

  export class Buffer {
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

  export class Shader {
    readonly id: string
    destroy(): void
  }

  export class ComputePipeline {
    readonly id: string
    destroy(): void
  }

  export interface ComputePass {
    end(): void
  }

  export class CommandEncoder {
    beginComputePass(props?: Record<string, unknown>): ComputePass
    finish(): unknown
    destroy(): void
  }

  export class Device {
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

  export class Computation {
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

  export const luma: {
    createDevice(props: {
      id?: string
      type?: 'webgpu' | 'webgl' | 'best-available'
      adapters?: Array<unknown>
      createCanvasContext?: boolean | Record<string, unknown>
    }): Promise<Device>
    registerAdapters(adapters: Array<unknown>): void
  }
  export const webgpuAdapter: unknown
  export const webgl2Adapter: unknown
  export const GPUGraph: unknown
  export const CompiledGPUGraph: unknown
  export const PreparedGPUGraphExecution: unknown
  export const GPUCommandGraph: unknown
  export const gpuGraph: unknown
  export const GPUGraphReduction: unknown
  export const GPUGraphGroupAggregation: unknown
  export const validateGPUGraph: unknown
  export const inspectGPUGraphCompilation: unknown
  export const GPUGraphState: unknown
  export const GPUCopyOperation: unknown
  export const GPUExpressionOperation: unknown
  export const GPUVector: unknown
  export const GPUData: unknown
  export const CPUData: unknown
  export const CPUVector: unknown
  export const makeGPUVectorFromCPUVector: unknown
  export const makeCPUVectorFromGPUVector: unknown
}
