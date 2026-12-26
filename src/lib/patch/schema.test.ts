import { describe, expect, test } from 'bun:test'
import { humanize, paramFields, shownValue, widgetFor } from './schema'
import type { OperatorSpec } from './types'

describe('schema to widget', () => {
  test('strings become text, multiline when the schema says so', () => {
    expect(widgetFor({ type: 'string' })).toEqual({
      widget: 'text',
      multiline: false,
    })
    expect(widgetFor({ type: 'string', format: 'multiline' })).toEqual({
      widget: 'text',
      multiline: true,
    })
    expect(widgetFor({ type: 'string', maxLength: 4000 })).toEqual({
      widget: 'text',
      multiline: true,
    })
  })

  test('an enum becomes a select whatever its type', () => {
    expect(widgetFor({ type: 'string', enum: ['warm', 'cool'] })).toEqual({
      widget: 'select',
      options: ['warm', 'cool'],
    })
    expect(widgetFor({ type: 'integer', enum: [1, 2, 4] })).toEqual({
      widget: 'select',
      options: [1, 2, 4],
    })
  })

  test('numbers with both bounds become a slider, otherwise a number field', () => {
    expect(widgetFor({ type: 'integer', minimum: 64, maximum: 512 })).toEqual({
      widget: 'slider',
      integer: true,
      min: 64,
      max: 512,
    })
    expect(widgetFor({ type: 'number', minimum: 0 })).toEqual({
      widget: 'number',
      integer: false,
      min: 0,
      max: undefined,
    })
    expect(widgetFor({ type: ['number', 'null'] })).toMatchObject({
      widget: 'number',
    })
  })

  test('booleans become a switch, the items format becomes the tray, anything else JSON', () => {
    expect(widgetFor({ type: 'boolean' })).toEqual({ widget: 'switch' })
    expect(widgetFor({ type: 'array', format: 'items' })).toEqual({
      widget: 'items',
    })
    expect(widgetFor({ type: 'array', items: { type: 'string' } })).toEqual({
      widget: 'json',
    })
    expect(widgetFor({ type: 'object' })).toEqual({ widget: 'json' })
    expect(widgetFor({})).toEqual({ widget: 'json' })
  })

  test('fields keep declared order, titles, defaults and required', () => {
    const spec = {
      id: 'someone.elses.op',
      title: 'X',
      version: '1',
      inputs: [],
      outputs: [],
      effect: 'pure',
      params: {
        type: 'object',
        required: ['seed_value'],
        properties: {
          seed_value: { type: 'integer' },
          style: {
            type: 'string',
            title: 'Look',
            default: 'warm',
            enum: ['warm', 'cool'],
          },
        },
      },
    } satisfies OperatorSpec
    const fields = paramFields(spec)
    expect(
      fields.map((field) => [
        field.name,
        field.label,
        field.widget.widget,
        field.required,
      ]),
    ).toEqual([
      ['seed_value', 'Seed value', 'number', true],
      ['style', 'Look', 'select', false],
    ])
    expect(shownValue(fields[1]!, {})).toBe('warm')
    expect(shownValue(fields[1]!, { style: 'cool' })).toBe('cool')
    expect(paramFields(undefined)).toEqual([])
    expect(humanize('maxEdgeLength')).toBe('Max edge length')
  })

  test('hides internal image_order, excluded_images, and x-internal parameters', () => {
    const spec = {
      id: 'edit.image',
      title: 'Change an image',
      version: '1',
      inputs: [],
      outputs: [],
      effect: 'generates',
      params: {
        type: 'object',
        properties: {
          prompt: { type: 'string', format: 'multiline', title: 'What to change' },
          image_order: { type: 'array', items: { type: 'string' } },
          excluded_images: { type: 'array', items: { type: 'string' } },
          secret_flag: { type: 'string', 'x-internal': true },
          mode: { type: 'string', enum: ['combined', 'batch'], default: 'combined' },
        },
      },
    } satisfies OperatorSpec
    expect(paramFields(spec).map((f) => f.name)).toEqual(['prompt', 'mode'])
  })
})
