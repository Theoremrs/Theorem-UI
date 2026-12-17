import { describe, expect, test } from 'bun:test'
import { applyEdits, diffEdits, invertEdits } from './edit'
import type { Patch } from './types'

const BEFORE: Patch = {
  id: 'p',
  title: 'Poster',
  nodes: [
    { id: 'idea', op: 'input', params: { items: ['a fox'] }, ui: { x: 40, y: 40 } },
    { id: 'line', op: 'text.template', params: { template: 'Draw {{in}}', tone: 'plain' } },
    { id: 'old', op: 'merge', label: 'Old' },
  ],
  wires: [
    { id: 'w1', from: { node: 'idea' }, to: { node: 'line' } },
    { id: 'w2', from: { node: 'line' }, to: { node: 'old' } },
    { id: 'w3', from: { node: 'idea' }, to: { node: 'old' } },
  ],
}

/** What an assistant might leave: a node gone, one added, settings and wiring changed. */
const AFTER: Patch = {
  id: 'p',
  title: 'Poster, second pass',
  nodes: [
    { id: 'idea', op: 'input', params: { items: ['a fox'] }, ui: { x: 40, y: 80 } },
    {
      id: 'line',
      op: 'text.upper',
      label: 'Shout',
      disabled: true,
      params: { template: 'Paint {{in}}', size: 2 },
    },
    { id: 'all', op: 'merge', ui: { x: 760, y: 40 } },
  ],
  wires: [
    // Same id, another end: it was rewired.
    { id: 'w1', from: { node: 'idea' }, to: { node: 'all' } },
    { id: 'w4', from: { node: 'line' }, to: { node: 'all' } },
  ],
}

const byId = <T extends { id: string }>(list: Array<T>) =>
  [...list].sort((a, b) => a.id.localeCompare(b.id))
/** A canvas with its nodes and wires in id order. "Not off" and no word either way are
 * the same node: the host only writes `disabled` when it is true. */
const shape = (patch: Patch) => ({
  title: patch.title,
  nodes: byId(patch.nodes).map(({ disabled, ...node }) =>
    disabled ? { ...node, disabled } : node,
  ),
  wires: byId(patch.wires),
})

describe('diffEdits', () => {
  test('the edits between two canvases turn the first into the second', () => {
    const edits = diffEdits(BEFORE, AFTER)
    expect(shape(applyEdits(BEFORE, edits))).toEqual(shape(AFTER))
    // A wire on a node that is leaving goes with the node: it is not taken off twice.
    expect(edits.filter((edit) => edit.edit === 'disconnect')).toEqual([
      { edit: 'disconnect', wire_id: 'w1' },
    ])
    expect(edits).toContainEqual({ edit: 'remove_node', node_id: 'old' })
    // A setting that is gone is cleared, one that is new is set.
    expect(edits).toContainEqual({
      edit: 'set_param',
      node_id: 'line',
      name: 'tone',
      value: null,
    })
    expect(edits).toContainEqual({
      edit: 'set_param',
      node_id: 'line',
      name: 'size',
      value: 2,
    })
  })

  test('undoing those edits gives the first canvas back', () => {
    const edits = diffEdits(BEFORE, AFTER)
    const undone = applyEdits(
      applyEdits(BEFORE, edits),
      invertEdits(BEFORE, edits),
    )
    expect(shape(undone)).toEqual(shape(BEFORE))
  })

  test('two canvases that are the same need no edits, whatever order their fields are in', () => {
    const reordered: Patch = {
      ...BEFORE,
      nodes: BEFORE.nodes.map((node) =>
        node.id === 'idea'
          ? { ui: { y: 40, x: 40 }, params: node.params, op: node.op, id: node.id }
          : node,
      ),
    }
    expect(diffEdits(BEFORE, reordered)).toEqual([])
    // The same comparison does see a real change.
    expect(
      diffEdits(BEFORE, { ...BEFORE, title: 'Renamed' }),
    ).toEqual([{ edit: 'set_title', title: 'Renamed' }])
  })
})
