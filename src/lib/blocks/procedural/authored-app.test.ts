// SOURCING: bun:test over the existing App type check (app-check.ts), tsrs and
// the generated declarations (test/blocks/check-library.ts).
import { expect, test } from 'bun:test'
import { tsc } from '@tsrs/wasm'
import { checkLibraryFromDisk } from '../../../../test/blocks/check-library'
import { typescriptApp } from '../../../../test/blocks/typescript-app'
import { checkAppSources } from '../app-check'
import { appSourcesOf } from '../app-source'

const library = checkLibraryFromDisk()
const check = (files: Record<string, string>) =>
  checkAppSources(appSourcesOf(typescriptApp(files))!, tsc, library)

const MAIN = `import {
  ProceduralWorld, aggregatePoints, inspectPointBin, shadeField, projectVisiblePaths, serializeVisibleSvg,
  grayScott, stateField, type PointTable, type ComponentExtraction,
} from '@theorem/procedural'

await window.theorem.ready
const table: PointTable = { kind: 'table', sourceId: 'sim', revision: '1', frame: 'plane', axisUnits: 'unit',
  valueUnits: 'unit', origin: 'simulated', chunks: [{ x: new Float64Array([0.1, 0.9]), y: new Float64Array([0.2, 0.8]) }] }
const field = aggregatePoints(table, { width: 8, height: 8, bounds: [0, 0, 1, 1], reduction: 'count', frame: 'plane', axisUnits: 'unit' }, 'bins')
const bin = inspectPointBin(field, 0, 1)
const image = shadeField(field, { domain: [0, 2], transfer: 'log1p' })
const step = grayScott(stateField({ width: 4, height: 4, fill: 1 }), stateField({ width: 4, height: 4, fill: 0 }),
  { feed: 0.055, kill: 0.062, du: 1, dv: 0.5, dt: 1, steps: 1 }, 'rd')
const world = new ProceduralWorld({ id: 'w', title: 'w', outputNodeId: 'd', timeline: { fps: 8, duration: 1, seed: 1 },
  nodes: [{ id: 'd', label: 'd', family: 'TIMING', opType: 'state.delay', params: {} }],
  edges: [{ id: 'e', fromNode: 'd', fromPort: 'value', toNode: 'd', toPort: 'next' }] })
const tick: number | null = world.currentTick
world.advanceTick()
const request: ComponentExtraction = { id: 'c', version: '1', label: 'c', nodeIds: ['d'], inputs: {}, outputs: {} }
console.log(bin.count, image.rgba.length, step.mean, tick, request.id, typeof projectVisiblePaths, typeof serializeVisibleSvg)
`

test('EPG-R01 an authored App type-checks against the generated @theorem/procedural grammar', async () => {
  const result = await check({ 'main.tsx': MAIN })
  expect(result.problems).toEqual([])
  const misuse = await check({
    'main.tsx': MAIN.replace("reduction: 'count'", "reduction: 'median'"),
  })
  expect(misuse.problems.length).toBeGreaterThan(0)
})
