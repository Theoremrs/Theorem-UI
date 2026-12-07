import { describe, expect, test } from 'bun:test'
import {
  LUMA_GRADIENT_DESCENT_WGSL,
  LUMA_POINT_TRANSFORM_WGSL,
  LUMA_TABULAR_WGSL,
  LUMA_V10_PIN,
  LumaGradientDescentEngine,
  probeLumaWebGpuReadiness,
} from './index'

describe('@theorem/luma v10.0.0 closure & honest readiness (LC-AC-02, LC-AC-15, LC-AC-16)', () => {
  test('pins exact luma.gl 10.0.0 release commit and exports real WGSL compute shaders', () => {
    expect(LUMA_V10_PIN.version).toBe('10.0.0')
    expect(LUMA_V10_PIN.commit).toBe('c003f4449f613a24f94b013016811cb5a37c863a')
    expect(LUMA_V10_PIN.license).toBe('MIT')
    expect(LUMA_GRADIENT_DESCENT_WGSL).toContain('@compute @workgroup_size(64)')
    expect(LUMA_TABULAR_WGSL).toContain('@compute @workgroup_size(64)')
    expect(LUMA_POINT_TRANSFORM_WGSL).toContain('@compute @workgroup_size(64)')
  })

  test('reports honest unavailable readiness in headless Bun without WebGPU and refuses fake CPU fallback', async () => {
    const probe = await probeLumaWebGpuReadiness()
    expect(probe.available).toBe(false)
    expect(probe.readiness).toBe('unavailable')
    await expect(
      LumaGradientDescentEngine.create({
        problem: { coefficients: [1, 4], center: [0, 0], initial: [3, 2], alpha: 0.1 },
      }),
    ).rejects.toThrow(/WebGPU compute target is unavailable/i)
  })
})
