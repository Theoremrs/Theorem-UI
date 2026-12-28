// SOURCING: the CADrs WebAssembly module's `cadrs_sketch_edit_json` (spatial/src/sketch.rs):
// cadrs's sketch model, its edits, its constraint solver, inference, hit-testing and dimension
// layouts. This module names what goes to it and comes back, and writes a new drawn sketch into
// a part: the sketch beside the script, and the lines of script that draw it and extrude it.
import { ensureCadrsWasm } from '@/lib/spatial-xanadu/cadrs-wasm'
import * as wasm from '@/spatial-wasm/theorem_spatial_cadrs'
import { runRequest } from './part'
import type { Part, PartSketch } from './part'
import type { JsonValue } from './types'

export type V2 = { x: number; y: number }
/** A point, curve, dimension or constraint key, as cadrs writes it. */
export type SketchKey = JsonValue

export type SketchStatus = 'under' | 'full' | 'over'

export type SketchView = {
  sketch: JsonValue
  points: Array<{ id: SketchKey; pos: V2; status: SketchStatus }>
  curves: Array<{
    id: SketchKey
    kind: 'line' | 'circle' | 'arc' | 'ellipse' | 'spline'
    path: Array<V2>
    points: Array<SketchKey>
    construction: boolean
    status: SketchStatus
  }>
  dimensions: Array<{
    id: SketchKey
    value: number
    quantity: 'length' | 'angle' | 'count'
    expr: string | null
    driven: boolean
    lines: Array<[V2, V2]>
    arcs: Array<Array<V2>>
    arrows: Array<[V2, V2]>
    label: V2
  }>
  constraints: Array<{ id: SketchKey; kind: string; at: V2 }>
  regions: Array<Array<V2>>
  dof: number
  snapped: V2 | null
  hit: { kind: 'point' | 'curve'; id: SketchKey } | { kind: 'origin' } | null
  problem: string | null
}

/** One of cadrs's sketch edits, as it serializes them (`{"type": "add_polyline", …}`). */
export type SketchOp = { type: string } & Record<string, JsonValue>

export type SketchEdit = {
  sketch?: JsonValue
  ops?: Array<SketchOp>
  drag?: { points: Array<[SketchKey, V2]> } | { rim: [SketchKey, V2] }
  dimension?: { points: Array<SketchKey>; curves: Array<SketchKey>; origin: boolean; cursor: V2 }
  setValue?: [SketchKey, string]
  pxPerMm?: number
  snap?: [V2, V2 | null]
  hit?: V2
}

/** A key's identity, for comparing and as a React key. */
export const keyOf = (key: SketchKey) => JSON.stringify(key)

let loaded = false
/** Loads the kernel for sketch editing on the page; true once it can be called. */
export async function loadSketching(): Promise<boolean> {
  if (!loaded) loaded = await ensureCadrsWasm()
  return loaded
}

/** One edit of a drawn sketch, solved, with the part's parameters for its formulas. */
export function editSketch(part: Part, edit: SketchEdit): SketchView {
  const { parameters } = runRequest(part)
  const raw = wasm.cadrs_sketch_edit_json(JSON.stringify({ ...edit, parameters }))
  return JSON.parse(raw) as SketchView
}

/** A sketch with nothing in it, as cadrs writes one. */
export const EMPTY_SKETCH: JsonValue = {
  points: [{ value: null, version: 0 }],
  curves: [{ value: null, version: 0 }],
  dimensions: [{ value: null, version: 0 }],
  constraints: [{ value: null, version: 0 }],
}

const AXIS = 1e-9

/**
 * The horizontal and vertical constraints for lines just drawn along an axis, as the line
 * tool infers them: drawn snapped to horizontal, a line stays horizontal.
 */
export function axisConstraints(before: SketchView | undefined, after: SketchView): SketchOp | undefined {
  const old = new Set((before?.curves ?? []).map((c) => keyOf(c.id)))
  const constraints: Array<JsonValue> = []
  for (const curve of after.curves) {
    if (curve.kind !== 'line' || old.has(keyOf(curve.id))) continue
    const [a, b] = [curve.path[0]!, curve.path[curve.path.length - 1]!]
    const line = { Line: { Curve: curve.id } }
    if (Math.abs(a.y - b.y) < AXIS) constraints.push({ Horizontal: line })
    else if (Math.abs(a.x - b.x) < AXIS) constraints.push({ Vertical: line })
  }
  return constraints.length ? { type: 'add_constraint', constraints } : undefined
}

const SKETCH_NAME = /^sketch(\d+)$/

/** A name no sketch, feature or variable of the part has: sketch1, sketch2, … */
export function freshSketchName(part: Part): string {
  let n = 1
  for (const s of part.sketches ?? []) {
    const m = SKETCH_NAME.exec(s.name)
    if (m) n = Math.max(n, Number(m[1]) + 1)
  }
  while (new RegExp(`\\bsketch${n}\\b`).test(part.script)) n++
  return `sketch${n}`
}

/** The lines of script that draw a sketch on the ground plane and extrude its regions. */
export function sketchBlock(name: string, depth = '10 * millimeter'): string {
  const n = name.replace(/^sketch/, '')
  return [
    `  var ${name} = newSketchOnPlane(context, makeId("${name}"), { "sketchPlane" : plane(vector(0, 0, 0) * meter, vector(0, 0, 1), vector(1, 0, 0)) });`,
    `  for (var c in definition.sketches.${name}) {`,
    `    if (c.kind == "line") skLineSegment(${name}, c.id, { "start" : c.start, "end" : c.end });`,
    `    if (c.kind == "circle") skCircle(${name}, c.id, { "center" : c.center, "radius" : c.radius });`,
    `    if (c.kind == "arc") skArc(${name}, c.id, { "start" : c.start, "mid" : c.mid, "end" : c.end });`,
    `  }`,
    `  skSolve(${name});`,
    `  if (size(definition.sketches.${name}) > 0) {`,
    `    opExtrude(context, makeId("extrude${n}"), { "entities" : qSketchRegion(makeId("${name}")), "direction" : vector(0, 0, 1), "endDepth" : ${depth} });`,
    `  }`,
  ].join('\n')
}

/**
 * The part with a new, empty sketch: kept beside the script, and drawn and extruded by lines
 * added at the end of the script's function.
 */
export function withNewSketch(part: Part, name = freshSketchName(part)): Part {
  const close = part.script.lastIndexOf('}')
  const block = sketchBlock(name)
  // A part started empty has no script yet: the sketch begins one.
  const script =
    close < 0
      ? `function(context is Context, definition) {\n${block}\n}`
      : `${part.script.slice(0, close).replace(/\s*$/, '')}\n${block}\n${part.script.slice(close)}`
  const empty: PartSketch = { name, sketch: EMPTY_SKETCH }
  return { ...part, script, sketches: [...(part.sketches ?? []), empty] }
}

/** The part with one drawn sketch replaced. */
export function withSketch(part: Part, name: string, sketch: JsonValue): Part {
  return {
    ...part,
    sketches: (part.sketches ?? []).map((s) => (s.name === name ? { name, sketch } : s)),
  }
}
