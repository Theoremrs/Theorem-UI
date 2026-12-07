// SOURCING: @luma.gl/core@10.0.0 & @luma.gl/engine@10.0.0 — Slice D expanded
// GPU capabilities (THEOREM-LIVE-COMPUTATION 1.0, LC-AC-02, LC-D-10):
// 1. Tabular/columnar affine transformation & partial-sum reduction on WebGPU.
// 2. 3D point-cloud SE(3)/affine geometric transform & distance measurement on WebGPU.
//
// Both operations validate input shapes/emptiness explicitly, dispatch real
// WGSL compute shaders through luma.gl 10.0.0, await explicit completed GPU
// readback, preserve units/coordinate frames, and destroy all transient GPU
// resources cleanly.
import { digestBytes } from '@theorem/runtime'
import { refuse } from '@theorem/sdk'
import { Buffer, Computation } from './v10'
import type { Device } from './v10'

export const LUMA_TABULAR_WGSL = /* wgsl */ `
struct TableParams {
  count: u32,
  scale: f32,
  offset: f32,
  _pad: u32,
};

@group(0) @binding(0) var<storage, read> colIn: array<f32>;
@group(0) @binding(1) var<storage, read_write> colOut: array<f32>;
@group(0) @binding(2) var<storage, read_write> sqOut: array<f32>;
@group(0) @binding(3) var<uniform> params: TableParams;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= params.count) {
    return;
  }
  let v = colIn[i] * params.scale + params.offset;
  colOut[i] = v;
  sqOut[i] = v * v;
}
`

export const LUMA_POINT_TRANSFORM_WGSL = /* wgsl */ `
struct TransformParams {
  count: u32,
  scale: f32,
  _pad0: u32,
  _pad1: u32,
  row0: vec4<f32>,
  row1: vec4<f32>,
  row2: vec4<f32>,
  translation: vec4<f32>,
};

@group(0) @binding(0) var<storage, read> ptsIn: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read_write> ptsOut: array<vec4<f32>>;
@group(0) @binding(2) var<uniform> params: TransformParams;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= params.count) {
    return;
  }
  let p = ptsIn[i].xyz * params.scale;
  let tx = dot(params.row0.xyz, p) + params.translation.x;
  let ty = dot(params.row1.xyz, p) + params.translation.y;
  let tz = dot(params.row2.xyz, p) + params.translation.z;
  let dist = sqrt(tx * tx + ty * ty + tz * tz);
  ptsOut[i] = vec4<f32>(tx, ty, tz, dist);
}
`

export interface LumaTabularReductionInput {
  readonly columnName: string
  readonly values: ReadonlyArray<number>
  readonly unit: string
  readonly scale: number
  readonly offset: number
}

export interface LumaTabularReductionResult {
  readonly backend: 'webgpu'
  readonly engine: 'luma.gl'
  readonly columnName: string
  readonly unit: string
  readonly count: number
  readonly transformed: Array<number>
  readonly sum: number
  readonly sumOfSquares: number
  readonly mean: number
  readonly shaderSha256: string
  readonly dispatches: number
  readonly cpuFallbackInvocations: 0
}

export async function runLumaTabularReduction(
  device: Device,
  input: LumaTabularReductionInput,
): Promise<LumaTabularReductionResult> {
  if (device.type !== 'webgpu') {
    throw refuse('webgpu-unavailable', `Tabular GPU reduction requires WebGPU device; got ${device.type}.`)
  }
  if (!Array.isArray(input.values) || input.values.length === 0) {
    throw refuse('empty-column', `Column "${input.columnName}" must contain at least 1 finite value.`)
  }
  if (!input.values.every(Number.isFinite) || !Number.isFinite(input.scale) || !Number.isFinite(input.offset)) {
    throw refuse('non-finite-input', 'Tabular GPU input values, scale, and offset must be finite.')
  }

  const count = input.values.length
  const shaderSha256 = (
    await digestBytes(new TextEncoder().encode(LUMA_TABULAR_WGSL))
  ).replace(/^sha256:/, '')

  const inBuf = device.createBuffer({
    usage: Buffer.STORAGE | Buffer.COPY_DST,
    data: new Float32Array(input.values),
  })
  const outBuf = device.createBuffer({
    usage: Buffer.STORAGE | Buffer.COPY_SRC,
    byteLength: count * 4,
  })
  const sqBuf = device.createBuffer({
    usage: Buffer.STORAGE | Buffer.COPY_SRC,
    byteLength: count * 4,
  })
  const paramRaw = new ArrayBuffer(16)
  new Uint32Array(paramRaw, 0, 1)[0] = count
  new Float32Array(paramRaw, 4, 1)[0] = input.scale
  new Float32Array(paramRaw, 8, 1)[0] = input.offset
  const paramBuf = device.createBuffer({
    usage: Buffer.UNIFORM | Buffer.COPY_DST,
    data: new Uint8Array(paramRaw),
  })

  const comp = new Computation(device, {
    id: `luma-tabular:${input.columnName}`,
    source: LUMA_TABULAR_WGSL,
    bindings: { colIn: inBuf, colOut: outBuf, sqOut: sqBuf, params: paramBuf },
  })

  try {
    const encoder = device.createCommandEncoder()
    const pass = encoder.beginComputePass()
    comp.dispatch(pass, Math.max(1, Math.ceil(count / 64)), 1, 1)
    pass.end()
    device.submit(encoder.finish())

    const [rawOut, rawSq] = await Promise.all([outBuf.readAsync(), sqBuf.readAsync()])
    const transformed = Array.from(new Float32Array(rawOut.buffer, rawOut.byteOffset, count))
    const squares = Array.from(new Float32Array(rawSq.buffer, rawSq.byteOffset, count))
    const sum = transformed.reduce((acc, v) => acc + v, 0)
    const sumOfSquares = squares.reduce((acc, v) => acc + v, 0)
    return {
      backend: 'webgpu',
      engine: 'luma.gl',
      columnName: input.columnName,
      unit: input.unit,
      count,
      transformed,
      sum,
      sumOfSquares,
      mean: sum / count,
      shaderSha256,
      dispatches: 1,
      cpuFallbackInvocations: 0,
    }
  } finally {
    comp.destroy()
    inBuf.destroy()
    outBuf.destroy()
    sqBuf.destroy()
    paramBuf.destroy()
  }
}

export interface LumaPointTransformInput {
  readonly points: ReadonlyArray<readonly [number, number, number]>
  readonly unit: string
  readonly coordinateFrame: string
  readonly rotation3x3: readonly [
    readonly [number, number, number],
    readonly [number, number, number],
    readonly [number, number, number],
  ]
  readonly scale: number
  readonly translation: readonly [number, number, number]
}

export interface LumaPointTransformResult {
  readonly backend: 'webgpu'
  readonly engine: 'luma.gl'
  readonly unit: string
  readonly coordinateFrame: string
  readonly count: number
  readonly transformed: Array<[number, number, number]>
  readonly distancesToOrigin: Array<number>
  readonly centroid: [number, number, number]
  readonly shaderSha256: string
  readonly dispatches: number
  readonly cpuFallbackInvocations: 0
}

export async function runLumaPointCloudTransform(
  device: Device,
  input: LumaPointTransformInput,
): Promise<LumaPointTransformResult> {
  if (device.type !== 'webgpu') {
    throw refuse('webgpu-unavailable', `Point-cloud GPU transform requires WebGPU device; got ${device.type}.`)
  }
  if (!Array.isArray(input.points) || input.points.length === 0) {
    throw refuse('empty-point-cloud', 'Point cloud must contain at least 1 3D point.')
  }
  for (const p of input.points) {
    if (!Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite)) {
      throw refuse('invalid-point-shape', 'Each point must be a finite [x, y, z] triple.')
    }
  }

  const count = input.points.length
  const shaderSha256 = (
    await digestBytes(new TextEncoder().encode(LUMA_POINT_TRANSFORM_WGSL))
  ).replace(/^sha256:/, '')

  const packed = new Float32Array(count * 4)
  for (let i = 0; i < count; i++) {
    const p = input.points[i]!
    packed[i * 4] = p[0]
    packed[i * 4 + 1] = p[1]
    packed[i * 4 + 2] = p[2]
    packed[i * 4 + 3] = 1
  }

  const inBuf = device.createBuffer({
    usage: Buffer.STORAGE | Buffer.COPY_DST,
    data: packed,
  })
  const outBuf = device.createBuffer({
    usage: Buffer.STORAGE | Buffer.COPY_SRC,
    byteLength: count * 16,
  })

  // 80 bytes: u32 count, f32 scale, u32 pad0, u32 pad1, vec4 row0, vec4 row1, vec4 row2, vec4 trans
  const paramRaw = new ArrayBuffer(80)
  new Uint32Array(paramRaw, 0, 1)[0] = count
  const floats = new Float32Array(paramRaw)
  floats[1] = input.scale
  floats[4] = input.rotation3x3[0][0]
  floats[5] = input.rotation3x3[0][1]
  floats[6] = input.rotation3x3[0][2]
  floats[8] = input.rotation3x3[1][0]
  floats[9] = input.rotation3x3[1][1]
  floats[10] = input.rotation3x3[1][2]
  floats[12] = input.rotation3x3[2][0]
  floats[13] = input.rotation3x3[2][1]
  floats[14] = input.rotation3x3[2][2]
  floats[16] = input.translation[0]
  floats[17] = input.translation[1]
  floats[18] = input.translation[2]
  const paramBuf = device.createBuffer({
    usage: Buffer.UNIFORM | Buffer.COPY_DST,
    data: new Uint8Array(paramRaw),
  })

  const comp = new Computation(device, {
    id: 'luma-point-cloud-transform',
    source: LUMA_POINT_TRANSFORM_WGSL,
    bindings: { ptsIn: inBuf, ptsOut: outBuf, params: paramBuf },
  })

  try {
    const encoder = device.createCommandEncoder()
    const pass = encoder.beginComputePass()
    comp.dispatch(pass, Math.max(1, Math.ceil(count / 64)), 1, 1)
    pass.end()
    device.submit(encoder.finish())

    const rawOut = await outBuf.readAsync()
    const outFloats = new Float32Array(rawOut.buffer, rawOut.byteOffset, count * 4)
    const transformed: Array<[number, number, number]> = []
    const distancesToOrigin: Array<number> = []
    let cx = 0
    let cy = 0
    let cz = 0
    for (let i = 0; i < count; i++) {
      const x = outFloats[i * 4]!
      const y = outFloats[i * 4 + 1]!
      const z = outFloats[i * 4 + 2]!
      const d = outFloats[i * 4 + 3]!
      transformed.push([x, y, z])
      distancesToOrigin.push(d)
      cx += x
      cy += y
      cz += z
    }
    return {
      backend: 'webgpu',
      engine: 'luma.gl',
      unit: input.unit,
      coordinateFrame: input.coordinateFrame,
      count,
      transformed,
      distancesToOrigin,
      centroid: [cx / count, cy / count, cz / count],
      shaderSha256,
      dispatches: 1,
      cpuFallbackInvocations: 0,
    }
  } finally {
    comp.destroy()
    inBuf.destroy()
    outBuf.destroy()
    paramBuf.destroy()
  }
}
