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
import { axisConstraints, editSketch, withNewSketch, withSketch } from './part-sketch'
import { featureNames, literalText, readFeaturesWith, withEntry } from './part-features'
import { faceKey, solidWith } from './part-compute'
import { resolveFaceWith } from './part-resolve'
import type { PartSolid } from './part-compute'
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

  test('names every face, and finds each again by its name after a parameter changes', () => {
    const before = solidWith(wasm.cadrs_run_featurescript_json, BLOCK).bodies[0]!
    const after = solidWith(wasm.cadrs_run_featurescript_json, partWithValue(BLOCK, 'width', 60))
      .bodies[0]!
    expect(new Set(before.faces.map((f) => f.name)).size).toBe(6)
    expect(before.faces.map((f) => f.describe)).toContain('block / end cap')
    for (const face of before.faces) {
      const found = resolveFaceWith(wasm.cadrs_resolve_face_json, face, after)
      expect(found.match).toBe('exact')
      expect(after.faces[found.index!]!.describe).toBe(face.describe)
    }
    const gone = resolveFaceWith(
      wasm.cadrs_resolve_face_json,
      { name: before.faces[0]!.name.replace(/"op":"[^"]+"/, '"op":"00000000-0000-0000-0000-000000000001"'), center: [500, 500, 500] },
      after,
    )
    expect(gone).toEqual({ index: null, match: 'lost' })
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

  test('knows which parameters make each face, so a face picked names them', () => {
    const solid = solidWith(wasm.cadrs_run_featurescript_json, PIPE_FLANGE)
    const ownersOf = (found: (s: PartSolid['bodies'][number]['faces'][number]) => boolean) =>
      solid.bodies.flatMap((body, b) =>
        body.faces.filter(found).map((face) => solid.owners[faceKey(b, face.index)] ?? []),
      )
    const round = (radius: number) => (f: { radius?: number | null }) =>
      Math.abs((f.radius ?? 0) - radius) < 1e-6
    const flatAt = (z: number) => (f: { normal: unknown; center: number[] }) =>
      f.normal !== null && Math.abs(f.center[2]! - z) < 1e-6
    expect(ownersOf(round(60))).toEqual([['diameter']])
    expect(ownersOf(round(17))).toEqual([['bore']])
    expect(ownersOf(round(28))).toEqual([['hub']])
    // A bolt hole is made by its size and by how many there are, not by what places it.
    const holes = ownersOf(round(5.5))
    expect(holes).toHaveLength(6)
    for (const owners of holes) expect(owners).toEqual(['bolts', 'boltHole'])
    expect(ownersOf(flatAt(12))).toEqual([['thickness']])
    expect(ownersOf(flatAt(30))).toEqual([['thickness', 'hubHeight']])
    // The face it stands on answers to nothing.
    expect(ownersOf(flatAt(0))).toEqual([[]])
  })

  test('says where a script went wrong, for whoever wrote it to fix', () => {
    const broken: Part = { script: 'function(context is Context, definition) {\n  nope(context);\n}', parameters: [] }
    const solid = solidWith(wasm.cadrs_run_featurescript_json, broken)
    expect(solid.problem?.line).toBe(2)
    expect(solid.bodies).toHaveLength(0)
    expect(solid.handles).toHaveLength(0)
  })

  test("reads a script's features, and an entry set in its form is built", () => {
    const { features, problem } = readFeaturesWith(
      wasm.cadrs_read_features_json,
      PIPE_FLANGE.script,
    )
    expect(problem).toBeNull()
    expect(featureNames(features)).toEqual(['Sketch 1', 'Revolve 1', 'Cylinder 1', 'Boolean 1'])
    expect(features[0]!.sketch.map((s) => s.op)).toEqual(['skLineSegment'])
    const cylinder = features[2]!
    expect(cylinder.repeated).toBe(true)
    expect(cylinder.entries.find((e) => e.key === 'radius')?.reads).toEqual(['boltHole'])
    const angle = features[1]!.entries.find((e) => e.key === 'angleForward')!
    expect(angle.literal).toEqual({ value: 360, unit: 'degree' })
    expect(PIPE_FLANGE.script.slice(angle.start, angle.end)).toBe('360 * degree')

    const whole = solidWith(wasm.cadrs_run_featurescript_json, PIPE_FLANGE)
    const half = solidWith(wasm.cadrs_run_featurescript_json, {
      ...PIPE_FLANGE,
      script: withEntry(PIPE_FLANGE.script, angle, literalText(180, 'degree')),
    })
    expect(half.problem).toBeNull()
    const volume = (s: PartSolid) => s.bodies.reduce((sum, b) => sum + b.volume, 0)
    // Half a turn: half the flange, less the bolt holes that fall in the half not made.
    expect(volume(half)).toBeLessThan(volume(whole) * 0.6)
    expect(volume(half)).toBeGreaterThan(volume(whole) * 0.4)
  })

  test('a sketch drawn for a part is solved, extruded, and driven by a parameter', () => {
    const empty: Part = {
      script: 'function(context is Context, definition) {\n}',
      parameters: [{ name: 'width', kind: 'length', value: 40 }],
    }
    const started = withNewSketch(empty)
    expect(started.sketches?.map((s) => s.name)).toEqual(['sketch1'])
    // Nothing drawn yet: the part runs and makes nothing.
    expect(solidWith(wasm.cadrs_run_featurescript_json, started).problem).toBeNull()

    const drawn = editSketch(started, {
      sketch: started.sketches![0]!.sketch,
      ops: [{
        type: 'add_polyline',
        points: [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 20 }, { x: 0, y: 20 }],
        closed: true,
        construction: false,
      }],
      pxPerMm: 4,
    })
    expect(drawn.problem).toBeNull()
    const squared = editSketch(started, {
      sketch: drawn.sketch,
      ops: [axisConstraints(undefined, drawn)!],
      pxPerMm: 4,
    })
    expect(squared.constraints.map((c) => c.kind).sort()).toEqual([
      'horizontal', 'horizontal', 'vertical', 'vertical',
    ])
    const bottom = drawn.curves.find((c) => c.path.every((p) => Math.abs(p.y) < 1e-9))!
    const dimensioned = editSketch(started, {
      sketch: squared.sketch,
      dimension: { points: [], curves: [bottom.id], origin: false, cursor: { x: 15, y: -6 } },
      pxPerMm: 4,
    })
    const bound = editSketch(started, {
      sketch: dimensioned.sketch,
      setValue: [dimensioned.dimensions[0]!.id, '#width'],
      pxPerMm: 4,
    })
    expect(bound.problem).toBeNull()
    expect(bound.dimensions[0]!.expr).toBe('#width')

    const part = withSketch(started, 'sketch1', bound.sketch)
    const volume = (p: Part) =>
      solidWith(wasm.cadrs_run_featurescript_json, p).bodies.reduce((sum, b) => sum + b.volume, 0)
    expect(volume(part)).toBeGreaterThan(0)
    // Twice the width, twice the volume: the parameter drives the sketch's dimension.
    expect(volume(partWithValue(part, 'width', 80)) / volume(part)).toBeCloseTo(2, 4)
  })
})
