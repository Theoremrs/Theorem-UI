/**
 * Real-hardware Chrome WebGPU verification for:
 *  - Slice D: tabular GPU reduction & 3D point-cloud GPU transform (unfamiliar sizes + refusal)
 *  - Resident GPU state isolation, explicit state migration, and 10-cycle disposal soak
 *  - Hardware interactive latency profile (1280x800 DPR 1, 10,000 2D points across 3 views)
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const __dirname = dirname(fileURLToPath(import.meta.url))
const WORKTREE_ROOT = resolve(__dirname, '../..')
const BASE_URL = process.env.LC_BASE_URL ?? 'http://127.0.0.1:3491'
const OUT_PATH = resolve(
  WORKTREE_ROOT,
  'docs/plans/evidence/live-computation-1.0/slice-d-and-perf.json',
)

async function main() {
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--enable-unsafe-webgpu', '--use-angle=metal'],
  })
  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 1,
    })
    const page = await context.newPage()
    await page.goto(`${BASE_URL}/story/live-computation-workbench`, {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    })
    await page.waitForFunction(() => Boolean(window.__THEOREM_LIVE_COMPUTE__), { timeout: 25000 })

    const results = await page.evaluate(async () => {
      const api = window.__THEOREM_LIVE_COMPUTE__
      const {
        createLumaWebGpuDevice,
        LumaGradientDescentEngine,
        runLumaTabularReduction,
        runLumaPointCloudTransform,
      } = api.luma

      const device = await createLumaWebGpuDevice('slice-d-perf-device')
      const deviceInfo = {
        type: device.type,
        vendor: device.info?.vendor ?? '',
        architecture: device.info?.architecture ?? '',
        fallback: Boolean(device.info?.fallback),
      }

      // 1. Slice D Tabular GPU Reduction (unfamiliar sizes + refusal)
      const tabularCases = []
      for (const n of [7, 257, 4096]) {
        const values = Array.from({ length: n }, (_, i) => Math.sin(i * 0.37) * 15 + 20)
        const scale = 1.25
        const offset = -3.5
        const t0 = performance.now()
        const out = await runLumaTabularReduction(device, {
          columnName: `series-${n}`,
          values,
          unit: 'kPa',
          scale,
          offset,
        })
        const elapsedMs = performance.now() - t0
        const expectedSum = values.reduce((acc, v) => acc + (v * scale + offset), 0)
        const expectedMean = expectedSum / n
        const sumError = Math.abs(out.sum - expectedSum)
        const meanError = Math.abs(out.mean - expectedMean)
        tabularCases.push({
          n,
          unit: out.unit,
          sumError,
          meanError,
          relativeSumError: sumError / Math.max(1, Math.abs(expectedSum)),
          elapsedMs: Number(elapsedMs.toFixed(2)),
          pass: out.unit === 'kPa' && sumError / Math.max(1, Math.abs(expectedSum)) < 1e-4,
        })
      }

      let tabularEmptyRefused = false
      try {
        await runLumaTabularReduction(device, {
          columnName: 'empty',
          values: [],
          unit: 'kPa',
        })
      } catch {
        tabularEmptyRefused = true
      }

      // 2. Slice D 3D Point-Cloud GPU Transform (unfamiliar sizes + refusal)
      const pointCloudCases = []
      const theta = 0.65
      const rot = [
        [Math.cos(theta), -Math.sin(theta), 0],
        [Math.sin(theta), Math.cos(theta), 0],
        [0, 0, 1],
      ]
      const scale = 1.5
      const translation = [12, -4.5, 8.25]
      for (const n of [5, 1000]) {
        const points = Array.from({ length: n }, (_, i) => [
          Math.cos(i * 0.13) * 10,
          Math.sin(i * 0.29) * 8,
          ((i % 19) - 9) * 0.75,
        ])
        const t0 = performance.now()
        const out = await runLumaPointCloudTransform(device, {
          points,
          unit: 'mm',
          coordinateFrame: 'specimen-frame',
          rotation3x3: rot,
          scale,
          translation,
        })
        const elapsedMs = performance.now() - t0
        let maxPointErr = 0
        let cx = 0
        let cy = 0
        let cz = 0
        for (let i = 0; i < n; i++) {
          const [px, py, pz] = points[i]
          const ex = (rot[0][0] * px + rot[0][1] * py + rot[0][2] * pz) * scale + translation[0]
          const ey = (rot[1][0] * px + rot[1][1] * py + rot[1][2] * pz) * scale + translation[1]
          const ez = (rot[2][0] * px + rot[2][1] * py + rot[2][2] * pz) * scale + translation[2]
          cx += ex
          cy += ey
          cz += ez
          const [gx, gy, gz] = out.transformed[i]
          maxPointErr = Math.max(maxPointErr, Math.hypot(gx - ex, gy - ey, gz - ez))
        }
        const centroidErr = Math.hypot(
          out.centroid[0] - cx / n,
          out.centroid[1] - cy / n,
          out.centroid[2] - cz / n,
        )
        pointCloudCases.push({
          n,
          unit: out.unit,
          coordinateFrame: out.coordinateFrame,
          maxPointErr,
          centroidErr,
          elapsedMs: Number(elapsedMs.toFixed(2)),
          pass:
            out.unit === 'mm' &&
            out.coordinateFrame === 'specimen-frame' &&
            maxPointErr < 1e-3 &&
            centroidErr < 1e-3,
        })
      }

      let pointCloudEmptyRefused = false
      try {
        await runLumaPointCloudTransform(device, {
          points: [],
          unit: 'mm',
          coordinateFrame: 'world',
        })
      } catch {
        pointCloudEmptyRefused = true
      }

      // 3. Two independent GPU states sharing one device (zero aliasing) + explicit state migration
      const stateA = await LumaGradientDescentEngine.create({
        device,
        problem: { name: 'iso-a', coefficients: [1, 4], center: [0, 0], initial: [3, 2], alpha: 0.1 },
        instanceTag: 'iso-a',
      })
      const stateB = await LumaGradientDescentEngine.create({
        device,
        problem: { name: 'iso-b', coefficients: [2, 3], center: [1, -1], initial: [-2, 4], alpha: 0.05 },
        instanceTag: 'iso-b',
      })
      const bBefore = await stateB.readPosition()
      await stateA.step(3)
      const bAfterA = await stateB.readPosition()
      const isolatedNoAliasing =
        Math.hypot(bBefore[0] - bAfterA[0], bBefore[1] - bAfterA[1]) < 1e-6 &&
        stateB.inspectGpu().step === 0

      const migrated = await stateA.migrateStateToSuccessor()
      const aPos = await stateA.readPosition()
      const mPosBefore = await migrated.readPosition()
      const mPosAfter = await migrated.step(1)
      const aPosAfter = await stateA.step(1)
      const migrationPreserved =
        Math.hypot(aPos[0] - mPosBefore[0], aPos[1] - mPosBefore[1]) < 1e-5 &&
        Math.hypot(aPosAfter.position[0] - mPosAfter.position[0], aPosAfter.position[1] - mPosAfter.position[1]) < 1e-5
      stateA.dispose()
      stateB.dispose()
      migrated.dispose()

      // 4. 10 open/step/dispose cycles — verify zero leaked GPU resources
      let soakMaxActiveAfterDispose = 0
      for (let cycle = 0; cycle < 10; cycle++) {
        const eng = await LumaGradientDescentEngine.create({
          device,
          problem: { name: `soak-${cycle}`, coefficients: [1, 3], center: [0, 0], initial: [2, 1], alpha: 0.1 },
          instanceTag: `soak-${cycle}`,
        })
        await eng.step(2)
        eng.dispose()
        const trace = eng.inspectGpu()
        const created = trace.resourceEvents.filter((e) => e.type === 'create').length
        const destroyed = trace.resourceEvents.filter((e) => e.type === 'destroy').length
        soakMaxActiveAfterDispose = Math.max(soakMaxActiveAfterDispose, created - destroyed)
      }

      // 5. Interactive workload latency profile: 1280x800 DPR 1, 10,000 2D points across 3 views
      const host = document.createElement('div')
      host.style.cssText = 'position:fixed;inset:0;z-index:9999;display:grid;grid-template-columns:repeat(3,1fr);gap:8px;padding:8px;background:#09090b;'
      const canvases = []
      const ctxs = []
      for (let v = 0; v < 3; v++) {
        const c = document.createElement('canvas')
        c.width = 416
        c.height = 784
        host.appendChild(c)
        canvases.push(c)
        ctxs.push(c.getContext('2d'))
      }
      document.body.appendChild(host)

      const N = 10000
      const xs = new Float32Array(N)
      const ys = new Float32Array(N)
      for (let i = 0; i < N; i++) {
        xs[i] = (Math.sin(i * 12.9898) * 43758.5453) % 1
        ys[i] = (Math.cos(i * 78.233) * 43758.5453) % 1
      }
      const perfEng = await LumaGradientDescentEngine.create({
        device,
        problem: { name: 'perf', coefficients: [1, 4], center: [0, 0], initial: [3, 2], alpha: 0.1 },
        instanceTag: 'perf-10k',
      })
      const frameLatenciesMs = []
      const gpuStepMs = []
      for (let iter = 0; iter < 20; iter++) {
        const tStart = performance.now()
        const g0 = performance.now()
        const out = await perfEng.step(1)
        gpuStepMs.push(performance.now() - g0)
        const shiftX = (out.position[0] ?? 0) * 15
        const shiftY = (out.position[1] ?? 0) * 15
        for (let v = 0; v < 3; v++) {
          const ctx = ctxs[v]
          ctx.fillStyle = '#111827'
          ctx.fillRect(0, 0, 416, 784)
          ctx.fillStyle = v === 0 ? '#f97316' : v === 1 ? '#38bdf8' : '#34d399'
          for (let i = 0; i < N; i++) {
            const px = 208 + xs[i] * 180 + shiftX * (v === 2 ? -1 : 1)
            const py = 392 + ys[i] * 300 + shiftY
            ctx.fillRect(px, py, 1.5, 1.5)
          }
        }
        await new Promise((r) => requestAnimationFrame(() => r()))
        frameLatenciesMs.push(performance.now() - tStart)
      }
      perfEng.dispose()
      host.remove()
      device.destroy()

      const sorted = [...frameLatenciesMs].sort((a, b) => a - b)
      const p50 = sorted[Math.floor(sorted.length * 0.5)]
      const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]
      const max = sorted[sorted.length - 1]
      const gpuAvg = gpuStepMs.reduce((a, b) => a + b, 0) / gpuStepMs.length

      return {
        deviceInfo,
        sliceD: {
          tabularCases,
          tabularEmptyRefused,
          pointCloudCases,
          pointCloudEmptyRefused,
          allPassed:
            tabularCases.every((c) => c.pass) &&
            tabularEmptyRefused &&
            pointCloudCases.every((c) => c.pass) &&
            pointCloudEmptyRefused,
        },
        gpuLifecycle: {
          isolatedNoAliasing,
          migrationPreserved,
          soakCycles: 10,
          soakMaxActiveAfterDispose,
          allPassed: isolatedNoAliasing && migrationPreserved && soakMaxActiveAfterDispose === 0,
        },
        workloadProfile: {
          viewport: '1280x800',
          dpr: 1,
          points2d: N,
          views: 3,
          iterations: frameLatenciesMs.length,
          gpuComputeAvgMs: Number(gpuAvg.toFixed(2)),
          p50Ms: Number(p50.toFixed(2)),
          p95Ms: Number(p95.toFixed(2)),
          maxMs: Number(max.toFixed(2)),
          within100msTarget: p95 <= 100,
        },
      }
    })

    await mkdir(dirname(OUT_PATH), { recursive: true })
    await writeFile(
      OUT_PATH,
      JSON.stringify({ recordedAt: new Date().toISOString(), ...results }, null, 2) + '\n',
    )
    console.log(JSON.stringify(results, null, 2))
    if (!results.sliceD.allPassed || !results.gpuLifecycle.allPassed) {
      process.exitCode = 1
    }
  } finally {
    await browser.close()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
