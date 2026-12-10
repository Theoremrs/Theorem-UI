// SOURCING: none. Putting several inputs together into one. Everything the inputs held
// ends up in one node, in reading order, and everything that was fed by any of them is
// now fed by that one. One list of edits, so it is one undo step.
import { freshId } from './edit'
import { itemsOf } from './kinds'
import { positionOf, readingOrder } from './place'
import type { JsonValue, Node, Patch, PatchEdit } from './types'

export type Combine = {
  /** The node everything ends up in. */
  into: string
  edits: Array<PatchEdit>
}

/**
 * Edits that combine the nodes in `ids` into one. `heldOf` names the parameter a node
 * keeps its items in, or undefined when the node is not an input: such nodes are left
 * alone. Returns undefined when fewer than two inputs are named.
 */
export function combineInputs(
  patch: Patch,
  ids: ReadonlyArray<string>,
  heldOf: (node: Node) => string | undefined,
  into?: string,
): Combine | undefined {
  const picked = patch.nodes
    .map((node, index) => ({ node, at: positionOf(node, index) }))
    .filter(({ node }) => ids.includes(node.id) && heldOf(node) !== undefined)
    .sort((a, b) => readingOrder(a.at, b.at))
  if (picked.length < 2) return undefined

  const target =
    picked.find(({ node }) => node.id === into)?.node ?? picked[0]!.node
  // The node being added to keeps its place at the front; the rest follow in reading order.
  const others = picked
    .map(({ node }) => node)
    .filter((node) => node.id !== target.id)
  const gone = new Set(others.map((node) => node.id))
  const held = heldOf(target)!
  const items = [target, ...others].flatMap((node) =>
    itemsOf(node.params?.[heldOf(node)!]),
  )

  const edits: Array<PatchEdit> = [
    {
      edit: 'set_param',
      node_id: target.id,
      name: held,
      value: items as unknown as JsonValue,
    },
  ]

  // A wire the target already has to the same place is not drawn twice.
  const lands = (wire: Patch['wires'][number]) =>
    `${wire.to.node}|${wire.to.port ?? ''}|${wire.role ?? ''}`
  const already = new Set(
    patch.wires.filter((wire) => wire.from.node === target.id).map(lands),
  )
  const takenIds = new Set(patch.wires.map((wire) => wire.id))
  for (const wire of patch.wires) {
    if (!gone.has(wire.from.node)) continue
    if (gone.has(wire.to.node) || wire.to.node === target.id) continue
    if (already.has(lands(wire))) continue
    already.add(lands(wire))
    const id = freshId('w', (candidate) => takenIds.has(candidate))
    takenIds.add(id)
    edits.push({
      edit: 'connect',
      wire: {
        ...structuredClone(wire),
        id,
        from: { ...wire.from, node: target.id },
      },
    })
  }
  for (const node of others)
    edits.push({ edit: 'remove_node', node_id: node.id })
  return { into: target.id, edits }
}
