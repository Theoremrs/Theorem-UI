import { beforeAll, describe, expect, test } from 'bun:test'
import { ensureCadrsWasm } from '@/lib/spatial-xanadu/cadrs-wasm'
import * as wasm from '@/spatial-wasm/theorem_spatial_cadrs'
import {
  PART_KIND,
  partFields,
  partKey,
  partWithValue,
  readPart,
  withPart,
} from './part'
import type { Part } from './part'
import { outlineOf, solidWith } from './part-compute'
import type { Item } from './types'
import { PIPE_FLANGE } from '@/stories/patch-canvas-story'

/** A block whose width, depth and height are a person's to set. */
const BLOCK: Part = {
  script: `function(context is Context, definition) {
    fCuboid(context, makeId("block"), {
      "corner1" : vector(0, 0, 0) * meter,
      "corner2" : vector(definition.width, definition.depth, definition.height)
    });
  }`,
  parameters: [
    { name: 'width', kind: 'length', value: 40 },
    { name: 'depth', label: 'Depth', kind: 'length', value: 20, min: 5 },
    { name: 'height', kind: 'length', value: 10 },
  ],
}

const item = (value: Item['body']): Item => ({ kind: PART_KIND, body: value })

describe('a part item', () => {
  test('is read from the kind and either body the agent may write', () => {
    const full = readPart(withPart(item({ at: 'inline', value: '' }), BLOCK))
    expect(full?.parameters.map((p) => p.name)).toEqual(['width', 'depth', 'height'])
    expect(readPart(item({ at: 'inline', value: 'function(context is Context, definition) {}' }))?.parameters).toEqual([])
    expect(readPart({ kind: 'text/plain', body: { at: 'inline', value: 'x' } })).toBeUndefined()
    expect(readPart(item({ at: 'ref', uri: 'x' }))).toBeUndefined()
  })

  test('holds a value to its bounds and gives each parameter a control', () => {
    expect(partWithValue(BLOCK, 'depth', 1).parameters[1]!.value).toBe(5)
    // A slider or a drag lands on the step: half millimetres unless the part says otherwise.
    expect(partWithValue(BLOCK, 'width', 20.9962517261787).parameters[0]!.value).toBe(21)
    expect(partWithValue(BLOCK, 'width', 20.3).parameters[0]!.value).toBe(20.5)
    const fine: Part = { ...BLOCK, parameters: [{ ...BLOCK.parameters[0]!, step: 0.1 }] }
    expect(partWithValue(fine, 'width', 20.2999).parameters[0]!.value).toBe(20.3)
    const fields = partFields(BLOCK)
    expect(fields.map((f) => f.label)).toEqual(['Width (mm)', 'Depth (mm)', 'Height (mm)'])
    expect(fields[0]!.widget).toEqual({ widget: 'number', integer: false, step: 0.5 })
    expect(partKey(BLOCK)).not.toBe(partKey(partWithValue(BLOCK, 'width', 41)))
  })
})

describe('a part on the kernel', () => {
  beforeAll(async () => {
    expect(await ensureCadrsWasm()).toBe(true)
  })

  test('makes the solid its parameters ask for', () => {
    const solid = solidWith(wasm.cadrs_run_featurescript_json, BLOCK)
    expect(solid.problem).toBeNull()
    expect(solid.bodies).toHaveLength(1)
    expect(solid.bodies[0]!.volume).toBeCloseTo(8000, 4)
    expect(solid.bodies[0]!.faces).toHaveLength(6)
  })

  test('finds the face each length moves, with how fast it moves', () => {
    const { handles } = solidWith(wasm.cadrs_run_featurescript_json, BLOCK)
    const width = handles.find((h) => h.name === 'width')!
    expect(width.dir).toEqual([1, 0, 0])
    expect(width.at[0]).toBeCloseTo(40, 6)
    expect(width.rate).toBeCloseTo(1, 6)
    const height = handles.find((h) => h.name === 'height')!
    expect(height.dir).toEqual([0, 0, 1])
    expect(handles.map((h) => h.name).sort()).toEqual(['depth', 'height', 'width'])
  })

  test('finds the round faces a diameter grows, and puts a handle on each', () => {
    const solid = solidWith(wasm.cadrs_run_featurescript_json, PIPE_FLANGE)
    expect(solid.problem).toBeNull()
    const by = Object.fromEntries(solid.handles.map((h) => [h.name, h]))
    // Diameters grow a radius at half their rate, outward from the axis.
    for (const name of ['diameter', 'hub', 'bore']) {
      expect(by[name]?.rate).toBeCloseTo(0.5, 6)
      expect(Math.abs(by[name]!.dir[2])).toBeLessThan(1e-9)
    }
    expect(Math.hypot(by.diameter!.at[0], by.diameter!.at[1])).toBeCloseTo(60, 6)
    expect(Math.hypot(by.bore!.at[0], by.bore!.at[1])).toBeCloseTo(17, 6)
    // A bolt hole grows about its own axis, off the flange's.
    expect(by.boltHole?.rate).toBeCloseTo(0.5, 6)
    // Heights move flat faces, one for one.
    expect(by.thickness?.dir).toEqual([0, 0, 1])
    expect(by.hubHeight?.rate).toBeCloseTo(1, 6)
  })

  test('says where a script went wrong, for whoever wrote it to fix', () => {
    const broken: Part = { script: 'function(context is Context, definition) {\n  nope(context);\n}', parameters: [] }
    const solid = solidWith(wasm.cadrs_run_featurescript_json, broken)
    expect(solid.problem?.line).toBe(2)
    expect(solid.bodies).toHaveLength(0)
    expect(solid.handles).toHaveLength(0)
  })
})

describe('a part outline', () => {
  test('keeps to the solid: a round part is bounded by its rim, never its box corners', () => {
    const solid = solidWith(wasm.cadrs_run_featurescript_json, PIPE_FLANGE)
    const points = outlineOf(solid.bodies)
    expect(points.length).toBeGreaterThan(12)
    // Every point lies on the flange: none farther out than its 60 mm rim.
    for (const [x, y] of points) expect(Math.hypot(x, y)).toBeLessThanOrEqual(60 + 1e-3)
    // And the rim is reached on every side.
    expect(Math.max(...points.map(([x]) => x))).toBeCloseTo(60, 0)
    expect(Math.min(...points.map(([, y]) => y))).toBeCloseTo(-60, 0)
  })
})
