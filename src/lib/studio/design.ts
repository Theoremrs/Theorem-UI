// SOURCING: OP Studio's document (`PenDocument`, jian-ops-schema at the pin in
// vendor/op-studio/PIN.json), read and written as JSON. The editor owns the format and
// this app reads a part of it, so every key not named here is kept exactly as it
// was. zod checks only what the walks below stand on.
import { z } from 'zod'

export interface Layer {
  type: string
  id: string
  name?: string | null
  children?: Array<Layer> | null
  [key: string]: unknown
}

export interface Design {
  version: string
  children: Array<Layer>
  variables?: Record<string, { type: string; value: unknown }> | null
  [key: string]: unknown
}

const layer: z.ZodType<Layer> = z.lazy(() =>
  z.looseObject({
    type: z.string().min(1),
    id: z.string().min(1),
    children: z.array(layer).nullish(),
  }),
)

const design = z.looseObject({
  version: z.string(),
  children: z.array(layer),
  pages: z.array(z.looseObject({ children: z.array(layer) })).nullish(),
})

export const DESIGN_MEDIA_TYPE = 'application/vnd.openpencil+json'
/** The most a design's source may be; a blob holds 5 MiB. */
export const MAX_DESIGN_BYTES = 4 * 1024 * 1024

/** Reads a `.op` source, or says what is wrong with it. */
export function readDesign(text: string): Design {
  if (new TextEncoder().encode(text).length > MAX_DESIGN_BYTES)
    throw new Error('This design is larger than an interface holds.')
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new Error('This design is not a .op document.')
  }
  if (!design.safeParse(value).success)
    throw new Error('This design is not a .op document.')
  // The document as it was written, not zod's copy: its keys stay in their order.
  const written = value as Design
  const seen = new Set<string>()
  for (const { layer: one } of layers(written)) {
    if (seen.has(one.id))
      throw new Error(`Two layers of this design share the id "${one.id}".`)
    seen.add(one.id)
  }
  return written
}

export const designText = (value: Design) => JSON.stringify(value)

/** The layers at the top of each page, in order. */
export function* roots(value: Design): Generator<Layer> {
  yield* value.children
  for (const page of (value.pages as Array<{ children: Array<Layer> }> | null) ??
    [])
    yield* page.children
}

export interface Placed {
  layer: Layer
  parent?: Layer
  /** The ids above it, outermost first. */
  path: Array<string>
}

/** Every layer, a parent before its children. */
export function* layers(value: Design): Generator<Placed> {
  const walk = function* (
    list: Iterable<Layer>,
    parent: Layer | undefined,
    path: Array<string>,
  ): Generator<Placed> {
    for (const one of list) {
      yield { layer: one, parent, path }
      yield* walk(one.children ?? [], one, [...path, one.id])
    }
  }
  yield* walk(roots(value), undefined, [])
}

export const findLayer = (value: Design, id: string): Placed | undefined => {
  for (const placed of layers(value)) if (placed.layer.id === id) return placed
  return undefined
}

/** `value` with each top list, and every list under it, put through `change`. */
function mapLists(
  value: Design,
  change: (list: Array<Layer>, parent?: Layer) => Array<Layer>,
): Design {
  const inside = (list: Array<Layer>, parent?: Layer): Array<Layer> =>
    change(list, parent).map((one) =>
      one.children ? { ...one, children: inside(one.children, one) } : one,
    )
  return {
    ...value,
    children: inside(value.children),
    ...(Array.isArray(value.pages) && {
      pages: (value.pages as Array<{ children: Array<Layer> }>).map((page) => ({
        ...page,
        children: inside(page.children),
      })),
    }),
  }
}

/** Sets a layer's own properties. A layer that is not there is refused, never guessed. */
export function editLayer(
  value: Design,
  id: string,
  patch: Record<string, unknown>,
): Design {
  if (!findLayer(value, id)) throw new Error(`The design has no layer "${id}".`)
  return mapLists(value, (list) =>
    list.map((one) =>
      one.id === id
        ? { ...one, ...patch, id: one.id, type: one.type }
        : one,
    ),
  )
}

/** Moves a layer among its siblings: `by` places later, or earlier when negative. */
export function shiftLayer(value: Design, id: string, by: number): Design {
  return mapLists(value, (list) => {
    const at = list.findIndex((one) => one.id === id)
    if (at < 0) return list
    const to = Math.max(0, Math.min(list.length - 1, at + by))
    const next = list.toSpliced(at, 1)
    next.splice(to, 0, list[at]!)
    return next
  })
}

export const removeLayers = (value: Design, ids: ReadonlySet<string>): Design =>
  mapLists(value, (list) => list.filter((one) => !ids.has(one.id)))

/** Puts `added` at the end of `parentId`. */
export function appendLayers(
  value: Design,
  parentId: string,
  added: Array<Layer>,
): Design {
  const held = findLayer(value, parentId)
  if (!held) throw new Error(`The design has no layer "${parentId}".`)
  return editLayer(value, parentId, {
    children: [...(held.layer.children ?? []), ...added],
  })
}

/** A text layer's words, whether it is one run or several. */
export function textOf(one: Layer): string {
  const { content } = one
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((run) =>
      typeof run === 'object' && run !== null && 'text' in run
        ? String(run.text)
        : '',
    )
    .join('')
}
