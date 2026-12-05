import { describe, expect, test } from 'bun:test'
import {
  LUMA_AFFINE_FIELD_WGSL,
  LUMA_GRADIENT_DESCENT_WGSL,
  LUMA_POINT_TRANSFORM_WGSL,
  LUMA_TABULAR_WGSL,
  LUMA_V10_PIN,
  LUMA_WAVE_FIELD_WGSL,
  LumaGradientDescentEngine,
  evaluateAffineFieldCpuReference,
  evaluateWaveFieldCpuReference,
  probeLumaWebGpuReadiness,
  runAffineFieldWithoutWebGpu,
} from './index'

describe('@theorem/luma v10.0.0 closure & honest readiness (LC-AC-02, LC-AC-15, LC-AC-16, PAP-T03/T15/T18)', () => {
  test('pins exact luma.gl 10.0.0 release commit and exports real WGSL compute shaders', () => {
    expect(LUMA_V10_PIN.version).toBe('10.0.0')
    expect(LUMA_V10_PIN.commit).toBe('c003f4449f613a24f94b013016811cb5a37c863a')
    expect(LUMA_V10_PIN.license).toBe('MIT')
    expect(LUMA_GRADIENT_DESCENT_WGSL).toContain('@compute @workgroup_size(64)')
    expect(LUMA_TABULAR_WGSL).toContain('@compute @workgroup_size(64)')
    expect(LUMA_POINT_TRANSFORM_WGSL).toContain('@compute @workgroup_size(64)')
    expect(LUMA_AFFINE_FIELD_WGSL).toContain('@compute @workgroup_size(64)')
    expect(LUMA_WAVE_FIELD_WGSL).toContain('@compute @workgroup_size(64)')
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

  test('provides exact CPU references and honest non-WebGPU refusal or declared fallback (PAP-T15)', () => {
    const affineSpec = { width: 4, height: 3, a: 0.5, b: -0.25, c: 1.5 }
    const refused = runAffineFieldWithoutWebGpu(affineSpec, 'refuse')
    expect(refused.status).toBe('unavailable')
    expect(refused.backend).toBe('none')
    expect(refused.submittedGpuDispatches).toBe(0)
    expect(refused.points).toEqual([])

    const fallback = runAffineFieldWithoutWebGpu(affineSpec, 'declared-cpu')
    expect(fallback.status).toBe('completed')
    expect(fallback.backend).toBe('cpu')
    expect(fallback.declaredFallback).toBe(true)
    expect(fallback.submittedGpuDispatches).toBe(0)
    expect(fallback.points).toEqual(evaluateAffineFieldCpuReference(affineSpec))
    expect(fallback.points[0]).toEqual([0, 0, 1.5])
    expect(fallback.points[11]).toEqual([3, 2, 0.5 * 3 - 0.25 * 2 + 1.5])

    const wave = evaluateWaveFieldCpuReference(25_000, 0.5)
    expect(wave.length).toBe(25_000)
    expect(wave.byteLength).toBe(100_000)
    expect(wave[0]).toBeCloseTo(0.35 * Math.sin(Math.PI) + 0.15 * Math.cos(-0.5 * Math.PI), 5)
  })
})
