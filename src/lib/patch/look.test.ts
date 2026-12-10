import { describe, expect, test } from 'bun:test'
import {
  familyOfItems,
  familyOfKind,
  familyOfKinds,
  familyOfNode,
  familyOfSpec,
  nodeName,
} from './look'
import type { Item, Node, OperatorSpec } from './types'

const item = (kind: string): Item => ({
  kind,
  body: { at: 'inline', value: 'x' },
})

const spec = (kinds: Array<string>): OperatorSpec => ({
  id: 'k',
  title: 'K',
  version: '1',
  inputs: [],
  outputs: [{ name: 'out', kinds, required: false, many: true }],
  params: {},
  effect: 'pure',
})

describe('the colour a node wears', () => {
  test('follows the kind, and a kind nobody listed is data', () => {
    expect(familyOfKind('text/plain')).toBe('text')
    expect(familyOfKind('text/markdown')).toBe('text')
    expect(familyOfKind('image/png')).toBe('picture')
    expect(familyOfKind('video/mp4')).toBe('picture')
    expect(familyOfKind('audio/wav')).toBe('sound')
    expect(familyOfKind('model/gltf-binary')).toBe('shape')
    expect(familyOfKind('application/json')).toBe('data')
    expect(familyOfKind('application/x-something-new')).toBe('data')
    expect(familyOfKind('*/*')).toBe('any')
    expect(familyOfKind('*')).toBe('any')
  })

  test('is neutral when a port takes several families or anything', () => {
    expect(familyOfKinds(['image/png', 'image/jpeg'])).toBe('picture')
    expect(familyOfKinds(['image/*', 'video/*'])).toBe('picture')
    expect(familyOfKinds(['image/png', 'text/plain'])).toBe('any')
    expect(familyOfKinds([])).toBe('any')
    expect(familyOfItems([item('audio/wav'), item('audio/mpeg')])).toBe('sound')
  })

  test('is what the node made, over what its kind says it gives', () => {
    const anything = spec([])
    expect(familyOfSpec(anything)).toBe('any')
    expect(familyOfNode(anything, undefined)).toBe('any')
    // A node that passes anything along takes the colour of what went through it.
    expect(familyOfNode(anything, { out: [item('text/plain')] })).toBe('text')
    // Mixed results say nothing, so the kind's own answer stands.
    expect(
      familyOfNode(spec(['image/*']), {
        out: [item('image/png'), item('text/plain')],
      }),
    ).toBe('picture')
    expect(familyOfNode(spec(['image/*']), { out: [] })).toBe('picture')
    expect(familyOfNode(undefined, undefined)).toBe('any')
  })
})

describe('the name under a node', () => {
  const nodes: Array<Node> = [
    { id: 'a', op: 'merge' },
    { id: 'b', op: 'text.template' },
    { id: 'c', op: 'merge' },
    { id: 'd', op: 'merge', label: '  Everything  ' },
  ]
  const patch = { nodes }

  test('counts a node among the nodes of its kind', () => {
    expect(nodeName(patch, nodes[0]!, 'Merge')).toBe('merge1')
    expect(nodeName(patch, nodes[2]!, 'Merge')).toBe('merge2')
    expect(nodeName(patch, nodes[1]!, 'Text template')).toBe('texttemplate1')
  })

  test('keeps a name the person gave', () => {
    expect(nodeName(patch, nodes[3]!, 'Merge')).toBe('Everything')
  })

  test('still names a node whose title has no plain letters', () => {
    expect(nodeName(patch, nodes[1]!, '合并')).toBe('node1')
  })
})
