// SOURCING: isolated luma.gl 10.0.0 closure (packages/luma-v10).
// Host Vite/Bun builds resolve `@theorem/luma-v10-closure` to
// `packages/luma-v10/dist/luma-v10.mjs` (exact 10.0.0, zero overlap with host
// `@luma.gl/*@9.3.6`). Generated Apps receive the exact same pinned
// `luma-v10.mjs` closure offline via `app-library-sources.ts`.
import * as LumaV10 from '@theorem/luma-v10-closure'

export interface LumaBuffer {
  readonly id: string
  write(data: ArrayBufferView | ArrayBuffer, byteOffset?: number): void
  readAsync(sourceByteOffset?: number, byteLength?: number): Promise<Uint8Array>
  destroy(): void
}

export interface LumaBufferConstructor {
  readonly STORAGE: number
  readonly UNIFORM: number
  readonly COPY_SRC: number
  readonly COPY_DST: number
}

export interface LumaComputePass {
  end(): void
}

export interface LumaCommandEncoder {
  beginComputePass(props?: Record<string, unknown>): LumaComputePass
  finish(props?: Record<string, unknown>): unknown
}

export interface Device {
  readonly id: string
  readonly type: string
  readonly info: Record<string, unknown>
  readonly lost?: Promise<unknown>
  createBuffer(props: {
    id?: string
    usage?: number
    data?: ArrayBufferView | ArrayBuffer
    byteLength?: number
  }): LumaBuffer
  createCommandEncoder(props?: Record<string, unknown>): LumaCommandEncoder
  submit(commandBuffer?: unknown): void
  destroy(): void
}

export interface LumaComputation {
  readonly id: string
  dispatch(pass: LumaComputePass, x?: number, y?: number, z?: number): void
  destroy(): void
}

export interface LumaComputationConstructor {
  new (
    device: Device,
    props: {
      id?: string
      source: string
      bindings?: Record<string, unknown>
      entryPoint?: string
    },
  ): LumaComputation
}

export interface LumaStatic {
  createDevice(props: {
    id?: string
    type?: string
    adapters?: ReadonlyArray<unknown>
    [key: string]: unknown
  }): Promise<Device>
}

export const luma: LumaStatic = LumaV10.luma as unknown as LumaStatic
export const Buffer: LumaBufferConstructor = LumaV10.Buffer as unknown as LumaBufferConstructor
export type Buffer = LumaBuffer
export const Computation: LumaComputationConstructor =
  LumaV10.Computation as unknown as LumaComputationConstructor
export type Computation = LumaComputation
export const webgpuAdapter: unknown = LumaV10.webgpuAdapter
export const webgl2Adapter: unknown = LumaV10.webgl2Adapter
