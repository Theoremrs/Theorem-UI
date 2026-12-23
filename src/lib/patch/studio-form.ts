// SOURCING: none. What the dossier shows of a CADrs feature, read from the feature as
// studio/ gives it (lib/patch/studio): its numbers as CADrs's dialog lists them, its
// choices and what is picked on the solid (studio/src/formats.rs), and its switches from its
// JSON. Nothing here is made for one feature. And what a press on the solid picks for a
// parameter: a face, the edge nearest the press, or the part.
import { humanName } from './part'
import { edgeRef, faceRef } from './studio'
import type { StudioBody, StudioFeature, StudioHint, StudioStep } from './studio'
import type { JsonValue } from './types'

type Vec3 = [number, number, number]

export type StudioSwitch = { path: Array<StudioStep>; label: string; value: boolean }
export type StudioChoice = Extract<StudioHint, { type: 'choice' }>
export type StudioPick = Extract<StudioHint, { type: 'pick' }>

const samePath = (a: Array<StudioStep>, b: Array<StudioStep>) =>
  a.length === b.length && a.every((step, i) => step === b[i])

const under = (path: Array<StudioStep>, base: Array<StudioStep>) =>
  path.length >= base.length && base.every((step, i) => step === path[i])

/** What a parameter is called: its field's name in words, after the variant it sits in. */
export function pathLabel(path: Array<StudioStep>): string {
  const fields = path.filter((step): step is string => typeof step === 'string')
  const last = fields[fields.length - 1]
  return last ? humanName(last) : ''
}

/** The yes-or-no parameters of a feature, from its JSON, outside what is picked. */
export function switchesOf(feature: StudioFeature): Array<StudioSwitch> {
  const picks = feature.hints.filter((h) => h.type === 'pick').map((h) => h.path)
  const out: Array<StudioSwitch> = []
  const walk = (value: JsonValue, path: Array<StudioStep>) => {
    if (picks.some((p) => under(path, p))) return
    if (typeof value === 'boolean') {
      out.push({ path, label: pathLabel(path), value })
      return
    }
    if (Array.isArray(value)) return
    if (value && typeof value === 'object')
      for (const [key, inner] of Object.entries(value)) walk(inner, [...path, key])
  }
  walk(feature.params, [])
  return out
}

export const choicesOf = (feature: StudioFeature): Array<StudioChoice> =>
  feature.hints.filter((h): h is StudioChoice => h.type === 'choice')

export const picksOf = (feature: StudioFeature): Array<StudioPick> =>
  feature.hints.filter((h): h is StudioPick => h.type === 'pick')

/** The value at `path` in a feature's parameters. */
export function valueAt(feature: StudioFeature, path: Array<StudioStep>): JsonValue | undefined {
  let here: JsonValue | undefined = feature.params
  for (const step of path) {
    if (here === null || typeof here !== 'object') return undefined
    here = Array.isArray(here) ? here[step as number] : here[step as string]
  }
  return here
}

/** How many things a pick parameter holds now. */
export function pickedCount(feature: StudioFeature, pick: StudioPick): number {
  const value = valueAt(feature, pick.path)
  if (Array.isArray(value)) return value.length
  return value === null || value === undefined ? 0 : 1
}

export const findPick = (feature: StudioFeature, path: Array<StudioStep>) =>
  picksOf(feature).find((p) => samePath(p.path, path))

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

/** The point of segment `a`–`b` nearest `p`. */
function nearestOn(a: Vec3, b: Vec3, p: Vec3): Vec3 {
  const ab = sub(b, a)
  const length = dot(ab, ab)
  const t = length > 0 ? Math.min(1, Math.max(0, dot(sub(p, a), ab) / length)) : 0
  return [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t]
}

/** The edge of a body nearest a point on it, and the point of the edge nearest it. */
export function nearestEdge(
  body: StudioBody,
  point: Vec3,
): { index: number; distance: number; at: Vec3 } | undefined {
  let best: { index: number; distance: number; at: Vec3 } | undefined
  body.edgeList.forEach((edge, index) => {
    const p = edge.points
    for (let i = 0; i + 5 < p.length; i += 3) {
      const at = nearestOn([p[i]!, p[i + 1]!, p[i + 2]!], [p[i + 3]!, p[i + 4]!, p[i + 5]!], point)
      const d = Math.hypot(...sub(at, point))
      if (!best || d < best.distance) best = { index, distance: d, at }
    }
  })
  return best
}

/** A press closer to an edge than this share of the part's size picks the edge, not the face. */
const EDGE_REACH = 0.05

/**
 * What a press at `point` on face `face` of `body` picks for a parameter that takes `takes`:
 * the JSON text the feature holds it as, or nothing when it takes none of what is there.
 */
export function pickedRef(
  body: StudioBody,
  face: number,
  point: Vec3,
  takes: StudioPick['takes'],
): string | undefined {
  const wrap = (what: 'face' | 'edge' | 'part', text: string) => {
    const take = takes.find((t) => t.what === what)
    if (!take) return undefined
    return take.wrap ? `{${JSON.stringify(take.wrap)}:${text}}` : text
  }
  const span = Math.hypot(...sub(body.max as Vec3, body.min as Vec3)) || 1
  const edge = takes.some((t) => t.what === 'edge') ? nearestEdge(body, point) : undefined
  const faceTaken = takes.some((t) => t.what === 'face')
  if (edge && (!faceTaken || edge.distance <= EDGE_REACH * span))
    return wrap('edge', edgeRef(body, edge.index, edge.at))
  if (faceTaken && body.faces[face]) return wrap('face', faceRef(body, face, point))
  if (takes.some((t) => t.what === 'part')) return wrap('part', body.part)
  return undefined
}

/** What a choice's option is called. */
export const optionLabel = (option: string) =>
  humanName(option.replace(/([a-z])([A-Z])/g, '$1 $2'))

/** A number typed in a field, written as CADrs reads it. */
export function numberText(value: number, quantity: 'length' | 'angle' | 'count'): string {
  const n = Number(value.toFixed(6))
  return quantity === 'length' ? `${n} mm` : quantity === 'angle' ? `${n} deg` : String(Math.round(n))
}
