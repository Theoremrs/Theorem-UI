// SOURCING: none. `Patch::apply` from theorem-patch/src/patch.rs, in TypeScript, so
// the interface can show an edit before the host confirms it, and the inverse of each
// edit, for undo. An edit fails only for a missing or duplicate id, as in the crate.
import type { JsonValue, Patch, PatchEdit, Wire } from './types'

export class EditError extends Error {}

const clone = <T>(value: T): T => structuredClone(value)

function nodeAt(patch: Patch, id: string) {
  const node = patch.nodes.find((candidate) => candidate.id === id)
  if (!node) throw new EditError(`there is no node \`${id}\``)
  return node
}

function wireAt(patch: Patch, id: string) {
  const wire = patch.wires.find((candidate) => candidate.id === id)
  if (!wire) throw new EditError(`there is no wire \`${id}\``)
  return wire
}

/** Apply one edit in place. */
export function applyEditInPlace(patch: Patch, edit: PatchEdit): void {
  switch (edit.edit) {
    case 'add_node': {
      if (!edit.node.id) throw new EditError('a node or wire needs an id')
      if (patch.nodes.some((node) => node.id === edit.node.id))
        throw new EditError(`a node \`${edit.node.id}\` already exists`)
      patch.nodes.push(clone(edit.node))
      return
    }
    case 'remove_node': {
      nodeAt(patch, edit.node_id)
      patch.nodes = patch.nodes.filter((node) => node.id !== edit.node_id)
      patch.wires = patch.wires.filter(
        (wire) =>
          wire.from.node !== edit.node_id && wire.to.node !== edit.node_id,
      )
      return
    }
    case 'set_param': {
      const node = nodeAt(patch, edit.node_id)
      const params = { ...node.params }
      if (edit.value === null) delete params[edit.name]
      else params[edit.name] = clone(edit.value)
      node.params = params
      return
    }
    case 'set_operator':
      nodeAt(patch, edit.node_id).op = edit.op
      return
    case 'set_label': {
      const node = nodeAt(patch, edit.node_id)
      if (edit.label === null) delete node.label
      else node.label = edit.label
      return
    }
    case 'set_disabled':
      nodeAt(patch, edit.node_id).disabled = edit.disabled
      return
    case 'set_ui':
      nodeAt(patch, edit.node_id).ui = clone(edit.ui)
      return
    case 'connect': {
      if (!edit.wire.id) throw new EditError('a node or wire needs an id')
      if (patch.wires.some((wire) => wire.id === edit.wire.id))
        throw new EditError(`a wire \`${edit.wire.id}\` already exists`)
      nodeAt(patch, edit.wire.from.node)
      nodeAt(patch, edit.wire.to.node)
      patch.wires.push(clone(edit.wire))
      return
    }
    case 'disconnect': {
      wireAt(patch, edit.wire_id)
      patch.wires = patch.wires.filter((wire) => wire.id !== edit.wire_id)
      return
    }
    case 'set_wire': {
      const wire = wireAt(patch, edit.wire_id)
      if (edit.to_port !== undefined)
        wire.to = { ...wire.to, port: edit.to_port }
      if (edit.role !== undefined) {
        if (edit.role === null) delete wire.role
        else wire.role = edit.role
      }
      if (edit.order !== undefined) wire.order = edit.order
      return
    }
    case 'set_title':
      patch.title = edit.title
      return
  }
}

/** Apply several edits as one step: all of them, or none (throws). */
export function applyEdits(
  patch: Patch,
  edits: ReadonlyArray<PatchEdit>,
): Patch {
  const next = clone(patch)
  for (const edit of edits) applyEditInPlace(next, edit)
  return next
}

/** The edits that undo `edit`, read against the patch before it. */
function inverseOf(before: Patch, edit: PatchEdit): Array<PatchEdit> {
  switch (edit.edit) {
    case 'add_node':
      return [{ edit: 'remove_node', node_id: edit.node.id }]
    case 'remove_node': {
      const node = nodeAt(before, edit.node_id)
      const touching = before.wires.filter(
        (wire) =>
          wire.from.node === edit.node_id || wire.to.node === edit.node_id,
      )
      return [
        { edit: 'add_node', node: clone(node) },
        ...touching.map((wire): PatchEdit => ({
          edit: 'connect',
          wire: clone(wire),
        })),
      ]
    }
    case 'set_param': {
      const previous = nodeAt(before, edit.node_id).params?.[edit.name]
      return [
        {
          edit: 'set_param',
          node_id: edit.node_id,
          name: edit.name,
          value: previous === undefined ? null : clone(previous),
        },
      ]
    }
    case 'set_operator':
      return [
        {
          edit: 'set_operator',
          node_id: edit.node_id,
          op: nodeAt(before, edit.node_id).op,
        },
      ]
    case 'set_label':
      return [
        {
          edit: 'set_label',
          node_id: edit.node_id,
          label: nodeAt(before, edit.node_id).label ?? null,
        },
      ]
    case 'set_disabled':
      return [
        {
          edit: 'set_disabled',
          node_id: edit.node_id,
          disabled: nodeAt(before, edit.node_id).disabled ?? false,
        },
      ]
    case 'set_ui':
      return [
        {
          edit: 'set_ui',
          node_id: edit.node_id,
          ui: clone<JsonValue>(nodeAt(before, edit.node_id).ui ?? null),
        },
      ]
    case 'connect':
      return [{ edit: 'disconnect', wire_id: edit.wire.id }]
    case 'disconnect':
      return [{ edit: 'connect', wire: clone(wireAt(before, edit.wire_id)) }]
    case 'set_wire': {
      const wire: Wire = wireAt(before, edit.wire_id)
      return [
        {
          edit: 'set_wire',
          wire_id: edit.wire_id,
          ...(edit.to_port !== undefined
            ? { to_port: wire.to.port ?? '' }
            : {}),
          ...(edit.role !== undefined ? { role: wire.role ?? null } : {}),
          ...(edit.order !== undefined ? { order: wire.order ?? 0 } : {}),
        },
      ]
    }
    case 'set_title':
      return [{ edit: 'set_title', title: before.title ?? '' }]
  }
}

/** Edits that undo `edits` applied to `before`, in the order to apply them. */
export function invertEdits(
  before: Patch,
  edits: ReadonlyArray<PatchEdit>,
): Array<PatchEdit> {
  const steps: Array<Array<PatchEdit>> = []
  const current = clone(before)
  for (const edit of edits) {
    steps.push(inverseOf(current, edit))
    applyEditInPlace(current, edit)
  }
  return steps.reverse().flat()
}

const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789'

/** A short id unlikely to collide within one canvas. */
export function freshId(
  prefix: string,
  taken?: (id: string) => boolean,
): string {
  for (;;) {
    let id = `${prefix}_`
    for (let i = 0; i < 6; i += 1)
      id += alphabet[Math.floor(Math.random() * alphabet.length)]
    if (!taken?.(id)) return id
  }
}

function alike(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const left = Object.entries(a).filter(([, value]) => value !== undefined)
  const right = Object.entries(b).filter(([, value]) => value !== undefined)
  return (
    left.length === right.length &&
    left.every(([key, value]) =>
      alike(value, (b as Record<string, unknown>)[key]),
    )
  )
}

/**
 * The edits that turn `from` into `to`. A change that arrived whole from somewhere else
 * (the assistant's) becomes edits this way, so it can be undone like a person's own.
 * Applying them to `from` gives `to`'s nodes, wires and name; nodes and wires that are
 * new come last, in `to`'s order.
 */
export function diffEdits(from: Patch, to: Patch): Array<PatchEdit> {
  const edits: Array<PatchEdit> = []
  const before = new Map(from.nodes.map((node) => [node.id, node]))
  const after = new Map(to.nodes.map((node) => [node.id, node]))
  const wiresBefore = new Map(from.wires.map((wire) => [wire.id, wire]))
  const wiresAfter = new Map(to.wires.map((wire) => [wire.id, wire]))
  const gone = from.nodes.filter((node) => !after.has(node.id))
  const leaving = new Set(gone.map((node) => node.id))

  // A wire that is gone or goes somewhere else now comes off first. One on a node that
  // is leaving goes with its node.
  for (const wire of from.wires) {
    if (alike(wiresAfter.get(wire.id), wire)) continue
    if (leaving.has(wire.from.node) || leaving.has(wire.to.node)) continue
    edits.push({ edit: 'disconnect', wire_id: wire.id })
  }
  for (const node of gone) edits.push({ edit: 'remove_node', node_id: node.id })

  for (const node of to.nodes) {
    const was = before.get(node.id)
    if (!was) {
      edits.push({ edit: 'add_node', node: clone(node) })
      continue
    }
    const node_id = node.id
    if (was.op !== node.op)
      edits.push({ edit: 'set_operator', node_id, op: node.op })
    if ((was.label ?? null) !== (node.label ?? null))
      edits.push({ edit: 'set_label', node_id, label: node.label ?? null })
    if ((was.disabled ?? false) !== (node.disabled ?? false))
      edits.push({
        edit: 'set_disabled',
        node_id,
        disabled: node.disabled ?? false,
      })
    if (!alike(was.ui ?? null, node.ui ?? null))
      edits.push({ edit: 'set_ui', node_id, ui: clone(node.ui ?? null) })
    const names = new Set([
      ...Object.keys(was.params ?? {}),
      ...Object.keys(node.params ?? {}),
    ])
    for (const name of names) {
      const value = node.params?.[name]
      if (alike(was.params?.[name], value)) continue
      edits.push({
        edit: 'set_param',
        node_id,
        name,
        value: value === undefined ? null : clone(value),
      })
    }
  }

  for (const wire of to.wires) {
    if (alike(wiresBefore.get(wire.id), wire)) continue
    edits.push({ edit: 'connect', wire: clone(wire) })
  }
  if ((from.title ?? '') !== (to.title ?? ''))
    edits.push({ edit: 'set_title', title: to.title ?? '' })
  return edits
}
