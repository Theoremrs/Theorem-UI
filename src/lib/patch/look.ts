// SOURCING: none. How a node is coloured and named on the canvas, in the manner of
// TouchDesigner's network: a node wears the colour of what it carries (there, purple
// for pictures, green for channels, pink for text and tables, blue for geometry), and
// its name is written under it. Both are read from the kinds on ports and items, which
// are open strings, so a kind nobody has seen yet still gets a colour and a name.
import type { Item, Node, OperatorSpec, Outputs, Patch } from './types'

export type Family = 'text' | 'picture' | 'sound' | 'shape' | 'data' | 'any'

const head = (kind: string) => kind.trim().split('/')[0]?.toLowerCase() ?? ''

/** The colour family of one kind or kind pattern. */
export function familyOfKind(kind: string): Family {
  switch (head(kind)) {
    case 'text':
      return 'text'
    case 'image':
    case 'video':
      return 'picture'
    case 'audio':
      return 'sound'
    case 'model':
      return 'shape'
    case '':
    case '*':
      return 'any'
    default:
      return 'data'
  }
}

/** One family when every kind agrees; otherwise the neutral one. No kinds means anything. */
export function familyOfKinds(kinds: ReadonlyArray<string>): Family {
  const found = new Set(kinds.map(familyOfKind))
  if (found.size !== 1) return 'any'
  return [...found][0]!
}

export const familyOfItems = (items: ReadonlyArray<Item>): Family =>
  familyOfKinds(items.map((item) => item.kind))

/** What a kind of node says it gives, before it has made anything. */
export const familyOfSpec = (spec: OperatorSpec | undefined): Family =>
  familyOfKinds(spec?.outputs[0]?.kinds ?? [])

/**
 * A node's family: what it made if it has made something, else what its kind says it
 * gives. A node that passes anything along takes the colour of what went through it.
 */
export function familyOfNode(
  spec: OperatorSpec | undefined,
  outputs: Outputs | undefined,
): Family {
  const made = Object.values(outputs ?? {}).flat()
  const fromMade = made.length > 0 ? familyOfItems(made) : 'any'
  return fromMade === 'any' ? familyOfSpec(spec) : fromMade
}

const slug = (title: string) =>
  title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '')

/**
 * The name written under a node. A name the person gave is kept as it is. Otherwise it
 * is the kind's title run together with a count, as TouchDesigner names a new node
 * (`noise1`, `noise2`): the count is the node's place among the nodes of its kind.
 */
export function nodeName(
  patch: Pick<Patch, 'nodes'>,
  node: Node,
  title: string,
): string {
  if (node.label?.trim()) return node.label.trim()
  const base = slug(title) || 'node'
  let place = 0
  for (const other of patch.nodes) {
    if (other.op === node.op) place += 1
    if (other.id === node.id) break
  }
  return `${base}${Math.max(place, 1)}`
}
