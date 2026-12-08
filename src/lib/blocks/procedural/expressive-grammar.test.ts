import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { ProceduralWorld } from './world'
import { materialSha256 } from './material-contract'
import { aggregatePoints } from './point-aggregate'
import type { PointAggregate, PointTable } from './point-aggregate'
import { computeSobel3x3, extractIsolineContour } from './field-operators'
import { grayScott, stateField } from './temporal'
import type {
  AuthoredOperatorSpec,
  ProceduralEdgeSpec,
  ProceduralNodeSpec,
  ReusableComponentPackage,
} from './types'

function node(
  id: string,
  opType: string,
  params: Record<string, unknown> = {},
): ProceduralNodeSpec {
  return { id, label: id, family: 'FIELD', opType, params }
}
function wire(
  fromNode: string,
  fromPort: string,
  toNode: string,
  toPort: string,
): ProceduralEdgeSpec {
  return {
    id: [fromNode, fromPort, toNode, toPort].join('/'),
    fromNode,
    fromPort,
    toNode,
    toPort,
  }
}

/** Deterministic simulated trajectories, declared simulated in their own table. */
const TRAJECTORY_SOURCE = `function evaluate(inputs, params, ctx) {
  let s = (ctx.seed ^ 0x9e3779b9) >>> 0
  const next = () => (s = (Math.imul(1664525, s) + 1013904223) >>> 0) / 4294967296
  const n = params.walkers * params.steps
  const x = new Float64Array(n), y = new Float64Array(n), value = new Float64Array(n)
  for (let w = 0; w < params.walkers; w++) {
    let px = next(), py = next(), heading = next() * 6.283185307179586
    for (let t = 0; t < params.steps; t++) {
      heading += (next() - 0.5) * 0.6
      px = Math.min(1, Math.max(0, px + Math.cos(heading) * 0.01))
      py = Math.min(1, Math.max(0, py + Math.sin(heading) * 0.01))
      const i = w * params.steps + t
      x[i] = px; y[i] = py; value[i] = 0.01
    }
  }
  return { table: { kind: 'table', sourceId: 'simulated:' + ctx.nodeId, revision: String(ctx.seed),
    frame: 'plane', axisUnits: 'unit', valueUnits: 'unit/step', origin: 'simulated', chunks: [{ x, y, value }] } }
}`
const trajectories: AuthoredOperatorSpec = {
  id: 'atlas.trajectories',
  opType: 'atlas.trajectories',
  family: 'DATA',
  label: 'Seeded trajectories',
  description: 'Simulated random walks.',
  contractVersion: 1,
  inputs: [],
  outputs: [{ name: 'table', kind: 'table' }],
  defaultParams: { walkers: 40, steps: 200 },
  source: TRAJECTORY_SOURCE,
  sourceSha256: materialSha256(TRAJECTORY_SOURCE),
}
const GRID = {
  width: 32,
  height: 32,
  bounds: [0, 0, 1, 1],
  reduction: 'count',
  frame: 'plane',
  axisUnits: 'unit',
}

function atlas() {
  return new ProceduralWorld({
    id: 'atlas',
    title: 'Atlas of motion',
    outputNodeId: 'shade',
    timeline: { fps: 30, duration: 4, seed: 7 },
    authoredOperators: [trajectories],
    nodes: [
      node('walks', 'atlas.trajectories'),
      node('bins', 'data.pointAggregate', GRID),
      node('contour', 'field.contour', { threshold: 4 }),
      node('sobel', 'field.sobel'),
      node('norm', 'field.normalize', { domain: [0, 40], transfer: 'log1p' }),
      node('shade', 'field.shade', { domain: [0, 1], transfer: 'linear' }),
    ],
    edges: [
      wire('walks', 'table', 'bins', 'table'),
      wire('bins', 'field', 'contour', 'field'),
      wire('bins', 'field', 'sobel', 'field'),
      wire('bins', 'field', 'norm', 'field'),
      wire('norm', 'field', 'shade', 'field'),
    ],
  })
}

describe('EPG-A03/A05/A06 aggregate as a first-class numeric material', () => {
  test('A03 contour and Sobel consume the numeric aggregate with no colour stage and match direct oracles', () => {
    const w = atlas()
    const frame = w.evaluateAt(0)
    expect(frame.traces.filter((t) => t.error)).toEqual([])
    const field = frame.nodeOutputs.get('bins')!.field as PointAggregate
    const table = frame.nodeOutputs.get('walks')!.table as PointTable
    expect(field.ledger).toMatchObject({
      origin: 'simulated',
      units: 'records',
      accepted: 8000,
      filtered: 0,
      sampled: false,
    })
    // Independent count oracle over the same rows (closed upper edge).
    const oracle = new Array<number>(32 * 32).fill(0)
    const c = table.chunks[0]!
    for (let i = 0; i < c.x.length; i++)
      oracle[
        Math.min(31, Math.floor(c.y[i]! * 32)) * 32 +
          Math.min(31, Math.floor(c.x[i]! * 32))
      ]! += 1
    expect([...field.counts]).toEqual(oracle)
    expect(frame.nodeOutputs.get('contour')!.contour).toEqual(
      extractIsolineContour(32, 32, oracle, 4),
    )
    expect(frame.nodeOutputs.get('sobel')!.gradients).toEqual(
      computeSobel3x3(32, 32, oracle),
    )
    w.dispose()
  })

  test('A05 palette edit keeps the aggregate resource; zoom recomputes from records', () => {
    const w = atlas()
    w.evaluateAt(0)
    const bins = w.getNodeResourceId('bins')
    const contour = w.getNodeResourceId('contour')
    const count = w.getNodeEvaluationCount('bins')
    w.setNodeParams('shade', { high: [255, 120, 0] })
    w.evaluateAt(0)
    expect(w.getNodeResourceId('bins')).toBe(bins)
    expect(w.getNodeResourceId('contour')).toBe(contour)
    expect(w.getNodeEvaluationCount('bins')).toBe(count)
    w.setNodeParams('bins', {
      bounds: [0.25, 0.25, 0.75, 0.75],
      width: 64,
      height: 64,
    })
    const zoomed = w.evaluateAt(0)
    expect(w.getNodeResourceId('bins')).not.toBe(bins!)
    const field = zoomed.nodeOutputs.get('bins')!.field as PointAggregate
    expect(field.width).toBe(64)
    const table = zoomed.nodeOutputs.get('walks')!.table as PointTable
    const c = table.chunks[0]!
    let inside = 0
    for (let i = 0; i < c.x.length; i++)
      if (
        c.x[i]! >= 0.25 &&
        c.x[i]! <= 0.75 &&
        c.y[i]! >= 0.25 &&
        c.y[i]! <= 0.75
      )
        inside++
    expect(field.ledger.accepted).toBe(inside)
    w.dispose()
  })

  test('A06 output size depends on the grid, not record count: no per-record scene objects', () => {
    const sizes = [1_000, 100_000].map((rows) => {
      const w = atlas()
      w.setNodeParams('walks', { walkers: rows / 100, steps: 100 })
      const frame = w.evaluateAt(0)
      const field = frame.nodeOutputs.get('bins')!.field as PointAggregate
      const image = frame.nodeOutputs.get('shade')!.image as {
        rgba: Uint8ClampedArray
      }
      // Every value downstream of the source table: no array or geometry list may grow per record.
      let objects = 0
      let largest = 0
      for (const [id, outputs] of frame.nodeOutputs) {
        if (id === 'walks') continue
        for (const value of Object.values(outputs)) {
          const geometry = value as {
            kind?: string
            meshes?: unknown[]
            curves?: unknown[]
            points?: unknown[]
          }
          if (geometry.kind === 'geometry')
            objects +=
              (geometry.meshes?.length ?? 0) +
              (geometry.curves?.length ?? 0) +
              (geometry.points?.length ?? 0)
          if (Array.isArray(value)) largest = Math.max(largest, value.length)
        }
      }
      const scene = frame.renderScene?.geometry
      objects +=
        (scene?.meshes.length ?? 0) +
        (scene?.curves.length ?? 0) +
        (scene?.points.length ?? 0)
      expect(largest).toBeLessThan(rows)
      const out = {
        accepted: field.ledger.accepted,
        cells: field.values.length,
        bytes: image.rgba.length,
        objects,
        traces: frame.traces.length,
      }
      w.dispose()
      return out
    })
    expect(sizes[0]!.accepted).toBe(1_000)
    expect(sizes[1]!.accepted).toBe(100_000)
    expect(sizes[1]!.cells).toBe(sizes[0]!.cells)
    expect(sizes[1]!.bytes).toBe(sizes[0]!.bytes)
    expect(sizes[1]!.objects).toBe(sizes[0]!.objects)
    expect(sizes[1]!.traces).toBe(sizes[0]!.traces)
  })
})

describe('EPG-A15/R04 graph components through the existing component owner', () => {
  const request = {
    id: 'density-relief',
    version: '1.0.0',
    label: 'Density relief',
    nodeIds: ['norm', 'shade'],
    inputs: { density: { node: 'norm', port: 'field' } },
    outputs: { image: { node: 'shade', port: 'image' } },
    parameters: {
      ceiling: { node: 'norm', port: 'domain' },
      ink: { node: 'shade', port: 'high' },
    },
  }

  test('extract, install in a structurally different world, configure instances independently, round-trip', async () => {
    const a = atlas()
    a.evaluateAt(0)
    const pkg = a.extractGraphComponent(request)
    expect(pkg.operator.language).toBe('theorem.procedural-graph/1')
    expect(pkg.digest).toMatch(/^sha256:[a-f0-9]{64}$/)
    expect(a.listReusableComponents().map((c) => c.id)).toContain(pkg.id)
    const expected = a.getLatestEvaluation().nodeOutputs.get('shade')!
      .image as { rgba: Uint8ClampedArray }

    // A Living-instrument style world: Gray-Scott field feeding two component instances.
    const b = new ProceduralWorld({
      id: 'instrument',
      title: 'Living instrument',
      outputNodeId: 'warm',
      timeline: { fps: 10, duration: 8, seed: 3, continuous: true },
      nodes: [
        node('u', 'state.fieldDelay', {
          initial: { width: 16, height: 16, fill: 1 },
        }),
        node('v', 'state.fieldDelay', {
          initial: {
            width: 16,
            height: 16,
            fill: 0,
            patch: { x: 6, y: 6, w: 4, h: 4, value: 0.5 },
          },
        }),
        node('rd', 'field.grayScott'),
      ],
      edges: [
        wire('u', 'value', 'rd', 'u'),
        wire('v', 'value', 'rd', 'v'),
        wire('rd', 'u', 'u', 'next'),
        wire('rd', 'v', 'v', 'next'),
      ],
    })
    b.installReusableComponent(structuredClone(pkg))
    b.addNode(
      node('warm', pkg.operator.opType, {
        ceiling: [0, 0.5],
        ink: [255, 90, 20],
      }),
    )
    b.addNode(
      node('cool', pkg.operator.opType, {
        ceiling: [0, 0.25],
        ink: [20, 90, 255],
      }),
    )
    b.connect(wire('rd', 'v', 'warm', 'density'))
    b.connect(wire('rd', 'v', 'cool', 'density'))
    for (let i = 0; i < 5; i++) b.advanceTick()
    const frame = b.getLatestEvaluation()
    expect(frame.traces.filter((t) => t.error)).toEqual([])
    const warm = frame.nodeOutputs.get('warm')!.image as {
      rgba: Uint8ClampedArray
      width: number
    }
    const cool = frame.nodeOutputs.get('cool')!.image as {
      rgba: Uint8ClampedArray
    }
    expect(warm.width).toBe(16)
    expect([...warm.rgba]).not.toEqual([...cool.rgba])

    // The component evaluated in its source world reproduces the primitive graph exactly.
    a.installReusableComponent(structuredClone(pkg))
    a.addNode(node('reuse', pkg.operator.opType))
    a.connect(wire('bins', 'field', 'reuse', 'density'))
    const reuse = a.evaluateAt(0).nodeOutputs.get('reuse')!.image as {
      rgba: Uint8ClampedArray
    }
    expect([...reuse.rgba]).toEqual([...expected.rgba])

    // Fresh-process reopen of canonical v2 keeps both instances, the state and the next value.
    const saved = await b.exportPackageV2()
    const next = b.advanceTick().stateDigest
    const dir = mkdtempSync(join(tmpdir(), 'epg-component-'))
    try {
      const path = join(dir, 'pkg.json')
      writeFileSync(path, JSON.stringify(saved))
      const reopened = Bun.spawnSync(
        [
          process.execPath,
          '-e',
          `
        import { ProceduralWorld } from './src/lib/blocks/procedural/world.ts'
        const w = ProceduralWorld.fromPackage(await Bun.file(process.argv.at(-1)).json())
        console.log(w.advanceTick().stateDigest)
      `,
          path,
        ],
        { cwd: process.cwd() },
      )
      expect(reopened.stderr.toString()).toBe('')
      expect(reopened.stdout.toString().trim()).toBe(next)
    } finally {
      rmSync(dir, { recursive: true })
    }
    a.dispose()
    b.dispose()
  })

  test('A02 tampered, mismatched or out-of-contract components refuse without changing revision', () => {
    const a = atlas()
    a.evaluateAt(0)
    const pkg = a.extractGraphComponent(request)
    const b = atlas()
    const revision = b.revision
    const tampered =
      (patch: (p: ReusableComponentPackage) => ReusableComponentPackage) =>
      () =>
        b.installReusableComponent(patch(structuredClone(pkg)))
    expect(
      tampered((p) => ({ ...p, digest: 'sha256:' + '0'.repeat(64) })),
    ).toThrow(/mismatch/)
    expect(
      tampered((p) => ({
        ...p,
        operator: {
          ...p.operator,
          source: p.operator.source.replace('"log1p"', '"linear"'),
        },
      })),
    ).toThrow()
    expect(
      tampered((p) => {
        const source = p.operator.source.replace(
          '"field.normalize"',
          '"field.dither"',
        )
        const operator = {
          ...p.operator,
          source,
          sourceSha256: materialSha256(source),
        }
        const { digest: _d, ...rest } = { ...p, operator }
        return {
          ...rest,
          digest: 'sha256:' + materialSha256(JSON.stringify(rest)),
        }
      }),
    ).toThrow()
    expect(b.revision).toBe(revision)
    expect(() =>
      a.extractGraphComponent({
        ...request,
        nodeIds: ['walks', 'bins'],
        inputs: {},
        outputs: { field: { node: 'bins', port: 'field' } },
        parameters: {},
      }),
    ).toThrow(/incompatible-component-step/)
    expect(() =>
      a.extractGraphComponent({
        ...request,
        outputs: { image: { node: 'shade', port: 'nope' } },
      }),
    ).toThrow(/unknown-component-port/)
    expect(() => a.extractGraphComponent({ ...request, inputs: {} })).toThrow(
      /unbound-component-input/,
    )
    b.installReusableComponent(structuredClone(pkg))
    expect(() =>
      b.addNode(node('bad', pkg.operator.opType, { notAParam: 1 })),
    ).toThrow(/unknown-component-parameter/)
    a.dispose()
    b.dispose()
  })
})

describe('EPG-R17/R22 Gray-Scott feedback field', () => {
  test('uniform u=1, v=0 is a fixed point and a perturbed state matches an independent stencil oracle', () => {
    const p = { feed: 0.055, kill: 0.062, du: 1, dv: 0.5, dt: 1, steps: 1 }
    const fixed = grayScott(
      stateField({ width: 8, height: 8, fill: 1 }),
      stateField({ width: 8, height: 8, fill: 0 }),
      p,
      'rd',
    )
    expect(fixed.u.values.every((x) => x === 1)).toBe(true)
    expect(fixed.v.values.every((x) => x === 0)).toBe(true)
    const u = stateField({
      width: 5,
      height: 4,
      fill: 1,
      patch: { x: 1, y: 1, w: 2, h: 2, value: 0.5 },
    })
    const v = stateField({
      width: 5,
      height: 4,
      fill: 0,
      patch: { x: 2, y: 1, w: 2, h: 2, value: 0.25 },
    })
    const out = grayScott(u, v, p, 'rd')
    // Oracle: written against explicit neighbour lists, not the shared loop.
    const at = (f: readonly number[], x: number, y: number) =>
      f[((y + 4) % 4) * 5 + ((x + 5) % 5)]!
    const lap = (f: readonly number[], x: number, y: number) =>
      -at(f, x, y) +
      0.2 *
        (at(f, x - 1, y) +
          at(f, x + 1, y) +
          at(f, x, y - 1) +
          at(f, x, y + 1)) +
      0.05 *
        (at(f, x - 1, y - 1) +
          at(f, x + 1, y - 1) +
          at(f, x - 1, y + 1) +
          at(f, x + 1, y + 1))
    for (let y = 0; y < 4; y++)
      for (let x = 0; x < 5; x++) {
        const a = at(u.values, x, y),
          b = at(v.values, x, y)
        expect(out.u.values[y * 5 + x]!).toBeCloseTo(
          a + lap(u.values, x, y) - a * b * b + 0.055 * (1 - a),
          12,
        )
        expect(out.v.values[y * 5 + x]!).toBeCloseTo(
          b + 0.5 * lap(v.values, x, y) + a * b * b - 0.117 * b,
          12,
        )
      }
  })

  test('field delays refuse budget, shape and unstable parameters before admission', () => {
    const make =
      (params: Record<string, unknown>, rd: Record<string, unknown> = {}) =>
      () =>
        new ProceduralWorld({
          id: 'x',
          title: 'x',
          outputNodeId: 'rd',
          timeline: { fps: 10, duration: 1, seed: 1 },
          nodes: [
            node('u', 'state.fieldDelay', params),
            node('v', 'state.fieldDelay', params),
            node('rd', 'field.grayScott', rd),
          ],
          edges: [
            wire('u', 'value', 'rd', 'u'),
            wire('v', 'value', 'rd', 'v'),
            wire('rd', 'u', 'u', 'next'),
            wire('rd', 'v', 'v', 'next'),
          ],
        })
    expect(make({ initial: { width: 65, height: 64, fill: 0 } })).toThrow(
      /budget/,
    )
    expect(
      make({ initial: { width: 64, height: 64, fill: 0 }, ticks: 16 }),
    ).toThrow(/budget/)
    expect(make({ initial: { width: 4, height: 4, fill: NaN } })).toThrow()
    expect(
      make({ initial: { kind: 'field', width: 4, height: 4, values: [1] } }),
    ).toThrow(/shape/)
    expect(
      make({ initial: { width: 4, height: 4, fill: 1 } }, { du: 2 }),
    ).toThrow(/Unstable/)
    expect(make({ initial: { width: 4, height: 4, fill: 1 } })).not.toThrow()
  })
})

describe('EPG-A20 negative controls: each defeated mechanism is detected', () => {
  test('a corrupted aggregate disagrees with the independent oracle', () => {
    const table: PointTable = {
      kind: 'table',
      sourceId: 's',
      revision: '1',
      frame: 'plane',
      axisUnits: 'm',
      valueUnits: 'K',
      origin: 'observed',
      chunks: [{ x: [0, 1, 1.5], y: [0, 0, 1.5], value: [1, 2, 3] }],
    }
    const good = aggregatePoints(
      table,
      {
        width: 2,
        height: 2,
        bounds: [0, 0, 2, 2],
        reduction: 'sum',
        frame: 'plane',
        axisUnits: 'm',
      },
      'b',
    )
    const oracle = [1, 2, 0, 3]
    expect([...good.sums]).toEqual(oracle)
    const corrupted = Float64Array.from(good.sums)
    corrupted[1] = corrupted[1]! + 1e-9
    expect([...corrupted]).not.toEqual(oracle)
  })

  test('bypassing a delay boundary is refused, and removing the delay makes the loop an instantaneous cycle', () => {
    const nodes = [
      node('d', 'state.delay'),
      node('x', 'signal.affine', { gain: 0.5, offset: 1 }),
    ]
    const edges = [
      wire('d', 'value', 'x', 'value'),
      wire('x', 'value', 'd', 'next'),
    ]
    const w = new ProceduralWorld({
      id: 'r',
      title: 'r',
      outputNodeId: 'x',
      nodes,
      edges,
      timeline: { fps: 8, duration: 4, seed: 1 },
    })
    expect(() => w.setNodeBypass('d', true)).toThrow(/bypass/)
    expect(
      () =>
        new ProceduralWorld({
          id: 'r',
          title: 'r',
          outputNodeId: 'x',
          timeline: { fps: 8, duration: 4, seed: 1 },
          nodes: [node('d', 'signal.affine'), nodes[1]!],
          edges: [
            wire('d', 'value', 'x', 'value'),
            wire('x', 'value', 'd', 'value'),
          ],
        }),
    ).toThrow(/cycle/)
    w.dispose()
  })

  test('a dropped accepted event changes the replayed state digest', () => {
    const build = () =>
      new ProceduralWorld({
        id: 'e',
        title: 'e',
        outputNodeId: 'd',
        timeline: { fps: 8, duration: 4, seed: 1, continuous: true },
        nodes: [
          node('i', 'event.input'),
          node('val', 'event.value'),
          node('d', 'state.delay'),
          node('sum', 'signal.affine'),
        ],
        edges: [
          wire('i', 'events', 'val', 'events'),
          wire('d', 'value', 'sum', 'value'),
          wire('val', 'value', 'sum', 'offset'),
          wire('sum', 'value', 'd', 'next'),
        ],
      })
    const kept = build(),
      dropped = build()
    kept.acceptTemporalInput(
      { id: 'tap', tick: 2, value: 5, nodeId: 'i' },
      kept.revision,
    )
    const a = kept.seekTick(4),
      b = dropped.seekTick(4)
    expect(a.nodeOutputs.get('d')!.value).toBe(5)
    expect(b.nodeOutputs.get('d')!.value).toBe(0)
    expect(a.stateDigest).not.toBe(b.stateDigest)
    kept.dispose()
    dropped.dispose()
  })

  test('an authored source that does not match its digest refuses at installation', () => {
    const w = atlas()
    expect(() =>
      w.installAuthoredOperator({
        ...trajectories,
        opType: 'atlas.fake',
        id: 'atlas.fake',
        source: TRAJECTORY_SOURCE + '\n// changed',
      }),
    ).toThrow(/digest/)
    w.dispose()
  })

  test('an authored source installed without a digest carries the sha256 of its bytes', () => {
    // A span names exactly what computed a pick, so the source an agent
    // writes without a digest gets one from its own bytes (EPG-A14).
    const w = atlas()
    const source = TRAJECTORY_SOURCE + '\n// unhashed'
    const { sourceSha256: _given, ...unhashed } = trajectories
    w.installAuthoredOperator({ ...unhashed, opType: 'atlas.unhashed', id: 'atlas.unhashed', source })
    const installed = w.listAuthoredOperators().find((op) => op.opType === 'atlas.unhashed')
    expect(installed?.sourceSha256).toBe(materialSha256(source))
    expect(installed?.sourceSha256).not.toBe(materialSha256(TRAJECTORY_SOURCE))
    w.dispose()
  })
})
