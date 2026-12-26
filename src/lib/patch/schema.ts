// SOURCING: none. Reads an operator's parameter JSON Schema and decides which control
// shows it on the node. One mapping for every operator: nothing here knows an id.
import type { JsonSchema, JsonValue, OperatorSpec } from './types'

export type Widget =
  | { widget: 'text'; multiline: boolean }
  | { widget: 'select'; options: Array<JsonValue> }
  | { widget: 'number'; integer: boolean; min?: number; max?: number; step?: number }
  | { widget: 'slider'; integer: boolean; min: number; max: number; step?: number }
  | { widget: 'switch' }
  | { widget: 'items' }
  | { widget: 'json' }

export type ParamField = {
  name: string
  label: string
  description?: string
  schema: JsonSchema
  widget: Widget
  required: boolean
}

function typeOf(schema: JsonSchema): string | undefined {
  const type = schema.type
  if (Array.isArray(type)) return type.find((entry) => entry !== 'null')
  return type
}

/** The control for one parameter schema. */
export function widgetFor(schema: JsonSchema): Widget {
  if (schema.format === 'items') return { widget: 'items' }
  if (Array.isArray(schema.enum) && schema.enum.length > 0)
    return { widget: 'select', options: schema.enum }
  const type = typeOf(schema)
  if (type === 'string') {
    const multiline =
      schema.format === 'multiline' ||
      schema.format === 'textarea' ||
      schema.format === 'markdown' ||
      (typeof schema.maxLength === 'number' && schema.maxLength > 120)
    return { widget: 'text', multiline }
  }
  if (type === 'number' || type === 'integer') {
    const integer = type === 'integer'
    const min = typeof schema.minimum === 'number' ? schema.minimum : undefined
    const max = typeof schema.maximum === 'number' ? schema.maximum : undefined
    const step =
      typeof schema.multipleOf === 'number' && schema.multipleOf > 0
        ? { step: schema.multipleOf }
        : {}
    if (min !== undefined && max !== undefined && max > min)
      return { widget: 'slider', integer, min, max, ...step }
    return { widget: 'number', integer, min, max, ...step }
  }
  if (type === 'boolean') return { widget: 'switch' }
  return { widget: 'json' }
}

/** Sentence case for a parameter name with no title. */
export function humanize(name: string): string {
  const words = name
    .replace(/[_\-.]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim()
  return words ? words[0]!.toUpperCase() + words.slice(1).toLowerCase() : name
}

/** Internal state parameters managed by dedicated editors, never shown as raw controls. */
const INTERNAL_PARAM_NAMES = new Set(['image_order', 'excluded_images'])

/** Every parameter on an operator, in declared order, with its control. */
export function paramFields(spec: OperatorSpec | undefined): Array<ParamField> {
  const properties = spec?.params.properties
  if (!properties || typeof properties !== 'object') return []
  const required = new Set(
    Array.isArray(spec.params.required) ? spec.params.required : [],
  )
  return Object.entries(properties)
    .filter(
      ([name, schema]) =>
        !INTERNAL_PARAM_NAMES.has(name) && schema['x-internal'] !== true,
    )
    .map(([name, schema]) => ({
      name,
      label:
        typeof schema.title === 'string' && schema.title
          ? schema.title
          : humanize(name),
      description:
        typeof schema.description === 'string' ? schema.description : undefined,
      schema,
      widget: widgetFor(schema),
      required: required.has(name),
    }))
}

/** The value a control shows: the node's own, else the schema's default. */
export function shownValue(
  field: ParamField,
  params: Record<string, JsonValue> | undefined,
): JsonValue | undefined {
  const own = params?.[field.name]
  return own === undefined ? field.schema.default : own
}
