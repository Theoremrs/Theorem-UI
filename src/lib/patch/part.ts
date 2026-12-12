// SOURCING: none. A part is an item whose body is a FeatureScript program and the
// parameters it reads; the program is run by `cadrs_featurescript` on cadrs's B-rep kernel
// (spatial/src/featurescript.rs, through lib/patch/part-run). Anyone can write one: the
// agent through the patch tool's input items, a person by editing the parameters, the
// script, or both. Nothing here lists shapes.
import { widgetFor } from './schema'
import type { ParamField } from './schema'
import type { Item, JsonObject, JsonSchema, JsonValue } from './types'

/** The kind of a part item: an inline `{ script, parameters }`, or a bare script. */
export const PART_KIND = 'model/x-featurescript'

export type PartParameterKind = 'length' | 'angle' | 'number' | 'count' | 'boolean'

/** One value the script reads as `definition.<name>`. Lengths are millimetres, angles degrees. */
export type PartParameter = {
  name: string
  label?: string
  kind: PartParameterKind
  value: number | boolean
  min?: number
  max?: number
  /** The step a person moves it by; lengths default to 0.5 mm, angles to 1 degree. */
  step?: number
}

/**
 * A sketch a person drew for the part: cadrs's own sketch, constraints and dimensions with
 * it, kept as cadrs writes it. The script reads its curves as `definition.sketches.<name>`.
 */
export type PartSketch = { name: string; sketch: JsonValue }

/**
 * The part as the CADrs app last saved it, when a person opened it there: the app's own
 * document, whose first Part Studio imports what the script makes and goes on from there with
 * the features they added (cadrs-app/bridge), and that document's parts.
 */
export type PartCadrs = {
  /** The document as the app stores it (`document.ron`). */
  document: string
  /** The files it imports, by the names the app stores them under (`<hash>.<ext>`), base64. */
  blobs: Array<{ name: string; data: string }>
  /** Its parts, one STEP file, base64: absent when it had none. */
  step?: string
  /** Why it has no parts, as the app's rebuild said. */
  problem?: string
  /** `scriptKey` of the run whose output the document imports. */
  base: string
}

export type Part = {
  script: string
  parameters: Array<PartParameter>
  sketches?: Array<PartSketch>
  cadrs?: PartCadrs
}

const KINDS = new Set<PartParameterKind>(['length', 'angle', 'number', 'count', 'boolean'])

export const isPartKind = (kind: string) =>
  kind.trim().toLowerCase() === PART_KIND

function readParameter(value: JsonValue): PartParameter | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const name = value.name
  if (typeof name !== 'string' || !name) return undefined
  const raw = value.value
  const kind: PartParameterKind =
    typeof value.kind === 'string' && KINDS.has(value.kind as PartParameterKind)
      ? (value.kind as PartParameterKind)
      : typeof raw === 'boolean'
        ? 'boolean'
        : 'number'
  const parameter: PartParameter = {
    name,
    kind,
    value:
      kind === 'boolean' ? raw === true : typeof raw === 'number' ? raw : 0,
  }
  if (typeof value.label === 'string' && value.label) parameter.label = value.label
  if (typeof value.min === 'number') parameter.min = value.min
  if (typeof value.max === 'number') parameter.max = value.max
  if (typeof value.step === 'number' && value.step > 0) parameter.step = value.step
  return parameter
}

function readCadrs(value: JsonValue | undefined): PartCadrs | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const { document, blobs, step, problem, base } = value
  if (typeof document !== 'string' || typeof base !== 'string') return undefined
  const cadrs: PartCadrs = {
    document,
    blobs: Array.isArray(blobs)
      ? blobs.flatMap((blob) =>
          blob && typeof blob === 'object' && !Array.isArray(blob) &&
          typeof blob.name === 'string' && typeof blob.data === 'string'
            ? [{ name: blob.name, data: blob.data }]
            : [],
        )
      : [],
    base,
  }
  if (typeof step === 'string' && step) cadrs.step = step
  if (typeof problem === 'string' && problem) cadrs.problem = problem
  return cadrs
}

/** The part an item holds, or undefined when it holds none. */
export function readPart(item: Item): Part | undefined {
  if (!isPartKind(item.kind) || item.body.at !== 'inline') return undefined
  const value = item.body.value
  if (typeof value === 'string') return { script: value, parameters: [] }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  if (typeof value.script !== 'string') return undefined
  const parameters = Array.isArray(value.parameters)
    ? value.parameters.flatMap((entry) => readParameter(entry) ?? [])
    : []
  const sketches = Array.isArray(value.sketches)
    ? value.sketches.flatMap((entry) =>
        entry && typeof entry === 'object' && !Array.isArray(entry) &&
        typeof entry.name === 'string' && entry.sketch && typeof entry.sketch === 'object'
          ? [{ name: entry.name, sketch: entry.sketch }]
          : [],
      )
    : []
  const cadrs = readCadrs(value.cadrs)
  return {
    script: value.script,
    parameters,
    ...(sketches.length ? { sketches } : {}),
    ...(cadrs ? { cadrs } : {}),
  }
}

function partValue(part: Part): JsonObject {
  return {
    script: part.script,
    parameters: part.parameters.map((p) => {
      const out: JsonObject = { name: p.name, kind: p.kind, value: p.value }
      if (p.label !== undefined) out.label = p.label
      if (p.min !== undefined) out.min = p.min
      if (p.max !== undefined) out.max = p.max
      if (p.step !== undefined) out.step = p.step
      return out
    }),
    ...(part.sketches?.length
      ? { sketches: part.sketches.map(({ name, sketch }) => ({ name, sketch })) }
      : {}),
    ...(part.cadrs
      ? {
          cadrs: {
            document: part.cadrs.document,
            blobs: part.cadrs.blobs.map(({ name, data }) => ({ name, data })),
            ...(part.cadrs.step ? { step: part.cadrs.step } : {}),
            ...(part.cadrs.problem ? { problem: part.cadrs.problem } : {}),
            base: part.cadrs.base,
          },
        }
      : {}),
  }
}

/** The item with its part replaced, keeping its kind and meta. */
export function withPart(item: Item, part: Part): Item {
  return { ...item, body: { at: 'inline', value: partValue(part) } }
}

/** The part with one parameter set, held to its bounds. */
export function partWithValue(
  part: Part,
  name: string,
  value: number | boolean,
): Part {
  return {
    ...part,
    parameters: part.parameters.map((p) => {
      if (p.name !== name) return p
      if (typeof value === 'boolean' || p.kind === 'boolean')
        return { ...p, value: value === true }
      const step = stepOf(p)
      let next = step ? Math.round(value / step) * step : value
      // Undo the float noise of the multiply, so 0.1 steps read as 0.3 and not 0.30000000000000004.
      if (step) next = Number(next.toFixed(12))
      if (p.min !== undefined) next = Math.max(p.min, next)
      if (p.max !== undefined) next = Math.min(p.max, next)
      return { ...p, value: next }
    }),
  }
}

/** The step a parameter moves by, if it has one. */
export function stepOf(p: PartParameter): number | undefined {
  if (p.step) return p.step
  if (p.kind === 'count') return 1
  if (p.kind === 'length') return 0.5
  if (p.kind === 'angle') return 1
  return undefined
}

export const unitOf = (p: PartParameter) =>
  p.kind === 'length' ? 'mm' : p.kind === 'angle' ? '°' : undefined

/** What a parameter is called on the node. */
export function parameterLabel(p: PartParameter): string {
  const words = p.label ?? humanName(p.name)
  const unit = unitOf(p)
  return unit ? `${words} (${unit})` : words
}

export function humanName(name: string): string {
  const words = name
    .replace(/[_\-.]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim()
  return words ? words[0]!.toUpperCase() + words.slice(1).toLowerCase() : name
}

/** The node's controls for a part's parameters: the same controls an operator's get. */
export function partFields(part: Part): Array<ParamField> {
  return part.parameters.map((p) => {
    const schema: JsonSchema =
      p.kind === 'boolean'
        ? { type: 'boolean' }
        : { type: p.kind === 'count' ? 'integer' : 'number' }
    if (p.min !== undefined) schema.minimum = p.min
    if (p.max !== undefined) schema.maximum = p.max
    const step = stepOf(p)
    if (step && p.kind !== 'count') schema.multipleOf = step
    return {
      name: p.name,
      label: parameterLabel(p),
      schema,
      widget: widgetFor(schema),
      required: true,
    }
  })
}

/** What the runner is asked: lengths in mm and angles in degrees, as stored. */
export function runRequest(part: Part) {
  return {
    script: part.script,
    parameters: part.parameters.map(({ name, kind, value }) => ({
      name,
      kind,
      value,
    })),
    ...(part.sketches?.length ? { sketches: part.sketches } : {}),
  }
}

/** FNV-1a, twice over, for a short key: identity, not security. */
function fingerprint(text: string): string {
  let a = 0x811c9dc5
  let b = 0x01000193
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193) >>> 0
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0
  }
  return `${a.toString(36)}${b.toString(36)}:${text.length}`
}

/** A stable name for what the part's script makes: its script, parameters and sketches. */
export function scriptKey(part: Part): string {
  return `part:${fingerprint(JSON.stringify(runRequest(part)))}`
}

/** A stable name for a part as it is now, for caching its solid. */
export function partKey(part: Part): string {
  const scripted = scriptKey(part)
  if (!part.cadrs) return scripted
  const { document, step, problem, base } = part.cadrs
  return `${scripted}|cadrs:${fingerprint(`${base}\n${document}\n${step ?? problem ?? ''}`)}`
}
