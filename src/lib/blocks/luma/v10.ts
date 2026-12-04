// SOURCING: isolated luma.gl 10.0.0 closure (packages/luma-v10).
// Host Vite/Bun builds resolve `@theorem/luma-v10-closure` to
// `packages/luma-v10/dist/luma-v10.mjs` (exact 10.0.0, zero overlap with host
// `@luma.gl/*@9.3.6`). Generated Apps receive an equivalent `v10.ts` importing
// `@luma.gl/core@10.0.0`, `@luma.gl/core/webgpu`, `@luma.gl/engine@10.0.0`, and
// `@luma.gl/graph@10.0.0` via `app-library-sources.ts` and `app-libraries.ts`.
export {
  luma,
  Buffer,
  Device,
  Shader,
  ComputePipeline,
  CommandEncoder,
  webgpuAdapter,
  webgl2Adapter,
  Computation,
  GPUGraph,
  CompiledGPUGraph,
  PreparedGPUGraphExecution,
  GPUCommandGraph,
  gpuGraph,
  GPUGraphReduction,
  GPUGraphGroupAggregation,
  validateGPUGraph,
  inspectGPUGraphCompilation,
  GPUGraphState,
  GPUCopyOperation,
  GPUExpressionOperation,
  GPUVector,
  GPUData,
  CPUData,
  CPUVector,
  makeGPUVectorFromCPUVector,
  makeCPUVectorFromGPUVector,
} from '@theorem/luma-v10-closure'
