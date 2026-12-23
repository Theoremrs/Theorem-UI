// SOURCING: the CADrs WebAssembly module's `cadrs_read_features_json` (spatial/src/features.rs),
// which reads a part's script with cadrs's own FeatureScript parser. This module names the
// features it finds and writes an edited entry back into the script.
//
// A feature is one modelling call in the script (`opExtrude`, `fCylinder`, a sketch), with
// the entries of the map it is given. Its form is those entries: nothing here is made for
// one feature, so a feature the agent writes that nobody has seen gets a form too.

export type FeatureLiteral = { value: number; unit: string | null }

export type FeatureEntry = {
  key: string
  /** The value as the script writes it. */
  text: string
  /** Where `text` is in the script (string indices). */
  start: number
  end: number
  /** The parameters it reads, directly or through a `var`. */
  reads: Array<string>
  literal: FeatureLiteral | null
  flag: boolean | null
}

export type Feature = {
  op: string
  /** The id it is given, as written: `"bolt" ~ i`. */
  id: string
  line: number
  start: number
  end: number
  /** Made in a loop, so possibly more than once. */
  repeated: boolean
  entries: Array<FeatureEntry>
  /** A sketch's entities. */
  sketch: Array<Feature>
}

export type FeatureList = { features: Array<Feature>; problem: string | null }

export type FeatureReader = (script: string) => string

export function readFeaturesWith(read: FeatureReader, script: string): FeatureList {
  return JSON.parse(read(script)) as FeatureList
}

const words = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/^./, (c) => c.toUpperCase())

/** `opRevolve` reads Revolve, `fCylinder` Cylinder, `newSketchOnPlane` Sketch. */
export function featureKind(op: string): string {
  if (op.startsWith('newSketch')) return 'Sketch'
  const bare = op.replace(/^(op|f|sk)(?=[A-Z])/, '')
  return words(bare)
}

/** Each feature's name the way a CAD tree numbers them: Sketch 1, Revolve 1, Cylinder 2. */
export function featureNames(features: Array<Feature>): Array<string> {
  const counts = new Map<string, number>()
  return features.map((feature) => {
    const kind = featureKind(feature.op)
    const n = (counts.get(kind) ?? 0) + 1
    counts.set(kind, n)
    return `${kind} ${n}`
  })
}

/** An entry's key, read as words: `angleForward` reads Angle forward. */
export function entryLabel(key: string): string {
  const spaced = words(key)
  return spaced.charAt(0) + spaced.slice(1).toLowerCase()
}

const UNIT_MARKS: Record<string, string> = {
  millimeter: 'mm',
  centimeter: 'cm',
  meter: 'm',
  meters: 'm',
  inch: 'in',
  foot: 'ft',
  yard: 'yd',
  degree: '°',
  radian: 'rad',
}

export const unitMark = (unit: string | null) => (unit ? (UNIT_MARKS[unit] ?? unit) : undefined)

/** A number and its unit, the way the script writes one. */
export function literalText(value: number, unit: string | null): string {
  const number = Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6)))
  return unit ? `${number} * ${unit}` : number
}

/** The script with one entry's value replaced. */
export function withEntry(script: string, entry: FeatureEntry, text: string): string {
  return script.slice(0, entry.start) + text + script.slice(entry.end)
}
