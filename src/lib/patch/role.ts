// SOURCING: none. Which of the canvas's three faces a node wears, read from its
// operator's spec alone: something a person put in (an input), something that does
// work (a transformer), or what a transformer made (shown as its own card, see result.ts).
// Nothing here knows an operator id.
import { paramFields } from './schema'
import type { ParamField } from './schema'
import type { OperatorSpec } from './types'

export type NodeRole = 'input' | 'transformer'

/**
 * The parameter that holds what a person put on the node. Only an operator that takes
 * nothing in and does nothing but hand on its items is a holder.
 */
export function heldField(spec: OperatorSpec | undefined): string | undefined {
  if (!spec || spec.effect !== 'pure' || spec.inputs.length > 0)
    return undefined
  return paramFields(spec).find((field) => field.widget.widget === 'items')
    ?.name
}

export function nodeRole(spec: OperatorSpec | undefined): NodeRole {
  return heldField(spec) ? 'input' : 'transformer'
}

const isMultilineText = (field: ParamField) =>
  field.widget.widget === 'text' && field.widget.multiline

/** A text field that offers choices (a model list, say): worth showing up front. */
const offersChoices = (field: ParamField) =>
  field.widget.widget === 'text' &&
  Array.isArray(field.schema.examples) &&
  field.schema.examples.length > 0

/**
 * The settings a transformer shows before it is opened. The operator can name them
 * (`hints.primary`); otherwise: what it requires, its first long text field (a
 * prompt), and any field that offers choices.
 */
export function essentialFields(
  spec: OperatorSpec | undefined,
  fields: ReadonlyArray<ParamField>,
): Array<ParamField> {
  const named = spec?.hints?.primary
  if (Array.isArray(named)) {
    const wanted = new Set(
      named.filter((name): name is string => typeof name === 'string'),
    )
    return fields.filter((field) => wanted.has(field.name))
  }
  const firstLong = fields.find(isMultilineText)
  return fields.filter(
    (field) => field.required || field === firstLong || offersChoices(field),
  )
}
