import { describe, expect, test } from 'bun:test'
import {
  essentialFields,
  heldField,
  inferConnectionRole,
  nodeRole,
} from './role'
import { paramFields } from './schema'
import type { OperatorSpec, Wire } from './types'

const spec = (extra: Partial<OperatorSpec> = {}): OperatorSpec => ({
  id: 'zz.never-seen',
  title: 'Never seen',
  version: '1',
  inputs: [],
  outputs: [{ name: 'out', kinds: [], required: false, many: true }],
  effect: 'pure',
  params: { type: 'object', properties: {} },
  ...extra,
})

const holding = {
  type: 'object',
  properties: { stuff: { type: 'array', format: 'items' } },
}

describe('which face a node wears', () => {
  test('an operator that only holds items is an input, whatever it is called', () => {
    const holder = spec({ params: holding })
    expect(heldField(holder)).toBe('stuff')
    expect(nodeRole(holder)).toBe('input')
  })

  test('anything that takes something in or does work is a transformer', () => {
    const port = { name: 'in', kinds: [], required: false, many: true }
    expect(nodeRole(spec({ params: holding, inputs: [port] }))).toBe('transformer')
    expect(nodeRole(spec({ params: holding, effect: 'generates' }))).toBe(
      'transformer',
    )
    expect(nodeRole(spec())).toBe('transformer')
    expect(nodeRole(undefined)).toBe('transformer')
  })
})

describe('what a transformer shows before it is opened', () => {
  const tool = spec({
    effect: 'generates',
    params: {
      type: 'object',
      required: ['subject'],
      properties: {
        subject: { type: 'string' },
        prompt: { type: 'string', format: 'multiline' },
        notes: { type: 'string', format: 'multiline' },
        model: { type: 'string', examples: ['a/one', 'b/two'] },
        seed: { type: 'integer' },
        crisp: { type: 'boolean' },
      },
    },
  })

  test('what it requires, its first long text, and fields that offer choices', () => {
    const names = essentialFields(tool, paramFields(tool)).map(
      (field) => field.name,
    )
    expect(names).toEqual(['subject', 'prompt', 'model'])
  })

  test('an operator can name them itself', () => {
    const named = { ...tool, hints: { primary: ['seed', 'missing'] } }
    expect(
      essentialFields(named, paramFields(named)).map((field) => field.name),
    ).toEqual(['seed'])
  })

  test('an operator with nothing to ask shows nothing', () => {
    const quiet = spec({
      params: { type: 'object', properties: { depth: { type: 'integer' } } },
    })
    expect(essentialFields(quiet, paramFields(quiet))).toEqual([])
  })
})

describe('MG-P1-02: inferConnectionRole', () => {
  const editImageSpec = spec({
    id: 'edit.image',
    title: 'Edit image',
    effect: 'generates',
    hints: { model_capability: 'image_edit' },
    inputs: [
      { name: 'image', title: 'Original', kinds: ['image/*'], required: true, many: false, role: 'source' },
      { name: 'prompt', title: 'Instruction', kinds: ['text/*'], required: false, many: false, role: 'prompt' },
      { name: 'references', title: 'References', kinds: ['image/*'], required: false, many: true, role: 'reference' },
    ],
  })
  const generateImageSpec = spec({
    id: 'generate.image',
    title: 'Generate image',
    effect: 'generates',
    hints: { model_capability: 'image_generate' },
    inputs: [
      { name: 'prompt', title: 'Prompt', kinds: ['text/*'], required: false, many: false, role: 'prompt' },
      { name: 'references', title: 'References', kinds: ['image/*'], required: false, many: true, role: 'reference' },
    ],
  })
  const generateTextSpec = spec({
    id: 'generate.text',
    title: 'Write',
    effect: 'generates',
    inputs: [
      { name: 'prompt', title: 'Prompt', kinds: ['text/*'], required: false, many: false },
      { name: 'images', title: 'Images', kinds: ['image/*'], required: false, many: true },
    ],
  })
  const renderSpec = spec({
    id: 'scene.render',
    title: 'Render scene',
    inputs: [
      { name: 'geometry', kinds: ['model/*'], required: true, many: true },
      { name: 'material', kinds: ['material/*'], required: false, many: false, role: 'material' },
    ],
  })
  const videoSpec = spec({
    id: 'video.compose',
    title: 'Compose video',
    inputs: [
      { name: 'audio', kinds: ['audio/*'], required: false, many: false },
    ],
  })

  const wire = (extra: Partial<Wire> = {}): Wire => ({
    id: 'w1',
    from: { node: 'src' },
    to: { node: 'dst' },
    ...extra,
  })

  test('infers creative roles across image, text, 3D, material, and audio flows', () => {
    expect(
      inferConnectionRole({
        wire: wire(),
        targetSpec: generateImageSpec,
        sourceKinds: ['text/plain'],
        imageIndexInTarget: 0,
      }).label,
    ).toBe('Prompt')

    expect(
      inferConnectionRole({
        wire: wire(),
        targetSpec: editImageSpec,
        sourceKinds: ['text/plain'],
        imageIndexInTarget: 0,
      }).label,
    ).toBe('Instruction')

    const firstImg = inferConnectionRole({
      wire: wire(),
      targetSpec: editImageSpec,
      sourceKinds: ['image/png'],
      imageIndexInTarget: 0,
    })
    expect(firstImg.label).toBe('Original')
    expect(firstImg.ambiguousRoles?.map((r) => r.label)).toEqual([
      'Original',
      'Reference',
    ])

    const secondImg = inferConnectionRole({
      wire: wire(),
      targetSpec: editImageSpec,
      sourceKinds: ['image/jpeg'],
      imageIndexInTarget: 1,
    })
    expect(secondImg.label).toBe('References')

    expect(
      inferConnectionRole({
        wire: wire(),
        targetSpec: generateTextSpec,
        sourceKinds: ['image/png'],
        imageIndexInTarget: 0,
      }).label,
    ).toBe('Visual context')

    expect(
      inferConnectionRole({
        wire: wire(),
        targetSpec: generateTextSpec,
        sourceKinds: ['text/markdown'],
        imageIndexInTarget: 0,
      }).label,
    ).toBe('Context')

    expect(
      inferConnectionRole({
        wire: wire(),
        targetSpec: renderSpec,
        sourceKinds: ['model/gltf-binary'],
        imageIndexInTarget: 0,
      }).label,
    ).toBe('Scene geometry')

    expect(
      inferConnectionRole({
        wire: wire({ to: { node: 'dst', port: 'material' } }),
        targetSpec: renderSpec,
        sourceKinds: ['material/pbr'],
        imageIndexInTarget: 0,
      }).label,
    ).toBe('Surface material')

    expect(
      inferConnectionRole({
        wire: wire(),
        targetSpec: videoSpec,
        sourceKinds: ['audio/mpeg'],
        imageIndexInTarget: 0,
      }).label,
    ).toBe('Audio track')
  })
})
