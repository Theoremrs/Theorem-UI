import { describe, expect, test } from 'bun:test'
import {
  BODY_HANDLE,
  couldTake,
  inHandle,
  outHandle,
  outputKinds,
  paramHandle,
  sourceHandleOf,
  targetHandleOf,
  wireFor,
} from './connect'
import { applyEdits } from './edit'
import type { OperatorSpec, Patch } from './types'

const op = (extra: Partial<OperatorSpec>): OperatorSpec => ({
  id: 'never.seen.before',
  title: 'Thing',
  version: '1',
  inputs: [],
  outputs: [],
  effect: 'pure',
  params: { type: 'object', properties: {} },
  ...extra,
})

const PATCH: Patch = {
  id: 'p',
  nodes: [
    {
      id: 'a',
      op: 'input',
      params: {
        items: [
          'x',
          { kind: 'image/png', body: { at: 'ref', uri: 'asset:1' } },
        ],
      },
    },
    { id: 'b', op: 'input' },
    { id: 'c', op: 'never.seen.before' },
  ],
  wires: [],
}

describe('connect', () => {
  test('dropping on the node body makes a wire with an empty target port', () => {
    const wire = wireFor(
      PATCH,
      {
        source: 'a',
        sourceHandle: outHandle('out'),
        target: 'c',
        targetHandle: BODY_HANDLE,
      },
      'w1',
    )
    expect(wire).toEqual({
      id: 'w1',
      from: { node: 'a', port: 'out' },
      to: { node: 'c' },
    })
    const bare = wireFor(
      PATCH,
      { source: 'a', sourceHandle: outHandle('out'), target: 'c' },
      'w2',
    )
    expect(bare.to).toEqual({ node: 'c' })
  })

  test('a parameter socket drives that parameter by name; a port socket names the port', () => {
    expect(
      wireFor(
        PATCH,
        {
          source: 'a',
          sourceHandle: outHandle('out'),
          target: 'c',
          targetHandle: paramHandle('seed'),
        },
        'w',
      ).to,
    ).toEqual({
      node: 'c',
      port: 'seed',
    })
    expect(
      wireFor(
        PATCH,
        {
          source: 'a',
          sourceHandle: outHandle('out'),
          target: 'c',
          targetHandle: inHandle('image'),
        },
        'w',
      ).to,
    ).toEqual({
      node: 'c',
      port: 'image',
    })
  })

  test('fan-in keeps drawing order, and two wires between the same pair are both kept', () => {
    let patch = PATCH
    const draw = (source: string, id: string) => {
      const wire = wireFor(
        patch,
        {
          source,
          sourceHandle: outHandle('out'),
          target: 'c',
          targetHandle: inHandle('in'),
        },
        id,
      )
      patch = applyEdits(patch, [{ edit: 'connect', wire }])
    }
    draw('b', 'zz')
    draw('a', 'aa')
    draw('a', 'mm')
    const into = patch.wires
      .filter((wire) => wire.to.node === 'c')
      .sort(
        (x, y) => (x.order ?? 0) - (y.order ?? 0) || x.id.localeCompare(y.id),
      )
    // Ids sort the other way; order keeps them as drawn.
    expect(into.map((wire) => wire.id)).toEqual(['zz', 'aa', 'mm'])
    expect(into.filter((wire) => wire.from.node === 'a')).toHaveLength(2)
  })

  test('wires are drawn back onto ports, parameters, or the body', () => {
    const spec = op({
      inputs: [
        { name: 'image', kinds: ['image/*'], required: false, many: false },
      ],
      outputs: [{ name: 'result', kinds: [], required: false, many: false }],
      params: { type: 'object', properties: { seed: { type: 'integer' } } },
    })
    const wire = (port?: string) => ({
      id: 'w',
      from: { node: 'a' },
      to: port === undefined ? { node: 'c' } : { node: 'c', port },
    })
    expect(targetHandleOf(wire(), spec)).toBe(BODY_HANDLE)
    expect(targetHandleOf(wire('image'), spec)).toBe(inHandle('image'))
    expect(targetHandleOf(wire('seed'), spec)).toBe(paramHandle('seed'))
    expect(targetHandleOf(wire('nonsense'), spec)).toBe(BODY_HANDLE)
    expect(sourceHandleOf(wire(), spec)).toBe(outHandle('result'))
  })

  test('the palette offers operators that could take an output, read from data alone', () => {
    const kinds = outputKinds(
      PATCH,
      'a',
      'out',
      op({
        outputs: [{ name: 'out', kinds: [], required: false, many: true }],
      }),
    )
    expect(kinds.sort()).toEqual(['image/png', 'text/plain'])
    const images = op({
      inputs: [{ name: 'i', kinds: ['image/*'], required: true, many: false }],
    })
    const audio = op({
      inputs: [{ name: 'i', kinds: ['audio/*'], required: true, many: false }],
    })
    const anything = op({
      inputs: [{ name: 'i', kinds: [], required: false, many: true }],
    })
    const source = op({})
    expect(couldTake(images, kinds)).toBe(true)
    expect(couldTake(audio, kinds)).toBe(false)
    expect(couldTake(anything, ['model/gltf-binary'])).toBe(true)
    expect(couldTake(source, kinds)).toBe(false)
  })
})
