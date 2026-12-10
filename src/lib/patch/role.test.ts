import { describe, expect, test } from 'bun:test'
import { essentialFields, heldField, nodeRole } from './role'
import { paramFields } from './schema'
import type { OperatorSpec } from './types'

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
