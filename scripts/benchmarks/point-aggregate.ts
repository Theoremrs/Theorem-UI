import { cpus } from 'node:os'
import {
  aggregatePoints,
  shadeField,
  type PointChunk,
  type PointTable,
} from '../../src/lib/blocks/procedural/point-aggregate'

const iterations = 11
function times(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b)
  return {
    p50Ms: sorted[Math.ceil(samples.length * 0.5) - 1],
    p95Ms: sorted[Math.ceil(samples.length * 0.95) - 1],
  }
}
function seededTable(n: number): PointTable {
  let seed = 103031
  const next = () =>
    (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 2 ** 32
  const chunks: PointChunk[] = []
  for (let offset = 0; offset < n; offset += 8192) {
    const size = Math.min(8192, n - offset)
    chunks.push({
      x: Float64Array.from({ length: size }, next),
      y: Float64Array.from({ length: size }, next),
      value: Float64Array.from({ length: size }, () => next() * 2 - 1),
    })
  }
  return {
    kind: 'table',
    sourceId: 'seed-103031',
    revision: '1',
    origin: 'simulated',
    axisUnits: 'unit',
    frame: 'plane',
    valueUnits: 'amplitude',
    chunks,
  }
}
const workloads = []
for (const rows of [10000, 100000, 1000000]) {
  const table = seededTable(rows)
  for (const side of [256, 1024]) {
    const aggregation: number[] = [],
      shading: number[] = []
    for (let i = -1; i < iterations; i++) {
      const start = performance.now()
      const field = aggregatePoints(
        table,
        {
          width: side,
          height: side,
          bounds: [0, 0, 1, 1],
          reduction: 'mean',
          frame: 'plane',
          axisUnits: 'unit',
        },
        'aggregate',
      )
      const midpoint = performance.now()
      const image = shadeField(field, { domain: [-1, 1], transfer: 'linear' })
      const end = performance.now()
      if (
        field.ledger.accepted !== rows ||
        image.rgba.length !== side * side * 4
      )
        throw new Error('invalid benchmark output')
      if (i >= 0) {
        aggregation.push(midpoint - start)
        shading.push(end - midpoint)
      }
    }
    workloads.push({
      rows,
      side,
      aggregate: times(aggregation),
      shade: times(shading),
      sourceBufferBytes: rows * 24,
      aggregateBufferBytes: side * side * 20,
      shadeOutputBytes: side * side * 4,
      shadeScratchBytes: side * side * 8,
      cumulativeProcessMaxRssBytes: process.resourceUsage().maxRSS * 1024,
      transferBytes: 0,
    })
  }
}
console.log(
  JSON.stringify(
    {
      backend: 'CPU',
      cpu: cpus()[0]?.model,
      arch: process.arch,
      platform: process.platform,
      bun: Bun.version,
      iterations,
      warmup: 1,
      seed: 103031,
      frameMs: null,
      frameReason:
        'Evaluator baseline. No mounted presentation or GPU transfer in this workload.',
      aggregationIncludes:
        'column traversal, grid reduction, SHA-256 buffer digests',
      workloads,
    },
    null,
    2,
  ),
)
