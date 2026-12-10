import { describe, expect, test } from 'bun:test'
import { combineInputs } from './combine'
import { applyEdits, invertEdits } from './edit'
import type { Node, Patch } from './types'

const heldOf = (node: Node) => (node.op === 'input' ? 'items' : undefined)

const PATCH: Patch = {
  id: 'c',
  nodes: [
    { id: 'low', op: 'input', params: { items: ['third'] }, ui: { x: 0, y: 400 } },
    { id: 'top', op: 'input', params: { items: ['first'] }, ui: { x: 0, y: 0 } },
    {
      id: 'mid',
      op: 'input',
      params: {
        items: [
          { kind: 'image/png', body: { at: 'ref', uri: 'asset:sha256:aa' } },
        ],
      },
      ui: { x: 0, y: 200 },
    },
    { id: 'step', op: 'zz.work', ui: { x: 400, y: 0 } },
    { id: 'other', op: 'zz.work', ui: { x: 400, y: 300 } },
  ],
  wires: [
    { id: 'w1', from: { node: 'top', port: 'out' }, to: { node: 'step' } },
    { id: 'w2', from: { node: 'mid', port: 'out' }, to: { node: 'step' } },
    {
      id: 'w3',
      from: { node: 'low' },
      to: { node: 'step', port: 'style' },
      role: 'reference',
      order: 4,
    },
    { id: 'w4', from: { node: 'low' }, to: { node: 'other' } },
  ],
}

describe('combining inputs', () => {
  test('everything ends up in the first one in reading order, in reading order', () => {
    const combined = combineInputs(PATCH, ['low', 'mid', 'top'], heldOf)!
    expect(combined.into).toBe('top')
    const after = applyEdits(PATCH, combined.edits)
    expect(after.nodes.map((node) => node.id).sort()).toEqual([
      'other',
      'step',
      'top',
    ])
    expect(after.nodes.find((node) => node.id === 'top')!.params!.items).toEqual(
      [
        { kind: 'text/plain', body: { at: 'inline', value: 'first' } },
        { kind: 'image/png', body: { at: 'ref', uri: 'asset:sha256:aa' } },
        { kind: 'text/plain', body: { at: 'inline', value: 'third' } },
      ],
    )
  })

  test('what any of them fed is fed by the one left, once per place, keeping how it was wired', () => {
    const after = applyEdits(
      PATCH,
      combineInputs(PATCH, ['low', 'mid', 'top'], heldOf)!.edits,
    )
    const lands = after.wires.map((wire) => ({
      from: wire.from.node,
      to: wire.to.node,
      port: wire.to.port ?? '',
      role: wire.role ?? '',
      order: wire.order,
    }))
    expect(lands).toEqual([
      // `top` and `mid` both fed `step` the same way: one wire, not two.
      { from: 'top', to: 'step', port: '', role: '', order: undefined },
      // A different way into the same step is a different wire, and is kept.
      { from: 'top', to: 'step', port: 'style', role: 'reference', order: 4 },
      { from: 'top', to: 'other', port: '', role: '', order: undefined },
    ])
  })

  test('adding one input to a named other keeps that one and its place', () => {
    const combined = combineInputs(PATCH, ['top', 'low'], heldOf, 'low')!
    expect(combined.into).toBe('low')
    const after = applyEdits(PATCH, combined.edits)
    const kept = after.nodes.find((node) => node.id === 'low')!
    expect(kept.ui).toEqual({ x: 0, y: 400 })
    expect(kept.params!.items).toEqual([
      { kind: 'text/plain', body: { at: 'inline', value: 'third' } },
      { kind: 'text/plain', body: { at: 'inline', value: 'first' } },
    ])
    expect(after.nodes.some((node) => node.id === 'top')).toBe(false)
  })

  test('it is one step to undo', () => {
    const edits = combineInputs(PATCH, ['low', 'mid', 'top'], heldOf)!.edits
    const after = applyEdits(PATCH, edits)
    const back = applyEdits(after, invertEdits(PATCH, edits))
    const byId = <T extends { id: string }>(list: Array<T>) =>
      [...list].sort((a, b) => a.id.localeCompare(b.id))
    expect(byId(back.nodes)).toEqual(byId(PATCH.nodes))
    expect(byId(back.wires)).toEqual(byId(PATCH.wires))
  })

  test('steps are left alone, and one input is nothing to combine', () => {
    expect(combineInputs(PATCH, ['top', 'step'], heldOf)).toBeUndefined()
    expect(combineInputs(PATCH, ['top'], heldOf)).toBeUndefined()
    expect(combineInputs(PATCH, [], heldOf)).toBeUndefined()
  })
})
