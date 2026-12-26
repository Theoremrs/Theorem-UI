// SOURCING: none. Which of the canvas's three faces a node wears, read from its
// operator's spec alone: something a person put in (an input), something that does
// work (a transformer), or what a transformer made (shown as its own card, see result.ts).
// Nothing here knows an operator id.
import { humanize, paramFields } from './schema'
import type { ParamField } from './schema'
import type { OperatorSpec, Wire } from './types'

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

export type ConnectionRoleChoice = {
  label: string
  role: string
  toPort?: string
}

export type InferredConnectionRole = {
  label: string
  roleKey: string
  portName?: string
  ambiguousRoles?: Array<ConnectionRoleChoice>
}

const matchesKindPrefix = (kinds: ReadonlyArray<string>, prefix: string) =>
  kinds.some((kind) => kind.toLowerCase().startsWith(prefix))

/** Whether an operator supports distinct source (`Original`) and multi-reference (`References`) image inputs. */
export function hasImageRolePorts(spec: OperatorSpec | undefined): boolean {
  if (!spec) return false
  const hasSource = spec.inputs.some(
    (p) => p.role === 'source' || p.name === 'image',
  )
  const hasRef = spec.inputs.some(
    (p) => p.role === 'reference' || p.name === 'references',
  )
  return hasSource && hasRef
}

/**
 * Infer the plain-language creative role an incoming wire plays on its receiving block,
 * plus alternative roles when creative intent could be disambiguated by the user.
 */
export function inferConnectionRole(args: {
  wire: Wire
  targetSpec: OperatorSpec | undefined
  sourceKinds: ReadonlyArray<string>
  imageIndexInTarget: number
}): InferredConnectionRole {
  const { wire, targetSpec, sourceKinds, imageIndexInTarget } = args
  const opId = targetSpec?.id ?? ''
  const capability =
    typeof targetSpec?.hints?.model_capability === 'string'
      ? targetSpec.hints.model_capability
      : undefined
  const isImageEdit =
    capability === 'image_edit' ||
    opId === 'edit.image' ||
    hasImageRolePorts(targetSpec)
  const isImageGenerate =
    capability === 'image_generate' || opId === 'generate.image'
  const isTextGen =
    opId === 'generate.text' ||
    (targetSpec?.outputs.some((o) =>
      o.kinds.some((k) => k.startsWith('text/')),
    ) &&
      targetSpec.inputs.some((i) =>
        i.kinds.some((k) => k.startsWith('image/')),
      ))

  const explicitPort = wire.to.port
    ? targetSpec?.inputs.find((i) => i.name === wire.to.port)
    : undefined

  // 1. Material -> Renderer
  if (
    matchesKindPrefix(sourceKinds, 'material/') ||
    wire.role === 'material' ||
    explicitPort?.role === 'material' ||
    explicitPort?.name === 'material'
  ) {
    return {
      label: 'Surface material',
      roleKey: 'material',
      portName: explicitPort?.name ?? 'material',
    }
  }

  // 2. 3D geometry / CAD -> Renderer / Combine
  if (
    matchesKindPrefix(sourceKinds, 'model/') ||
    sourceKinds.some((k) => k.toLowerCase().includes('cad'))
  ) {
    return {
      label: 'Scene geometry',
      roleKey: 'geometry',
      portName: explicitPort?.name,
    }
  }

  // 3. Audio -> Video composition
  if (matchesKindPrefix(sourceKinds, 'audio/')) {
    return {
      label: 'Audio track',
      roleKey: 'audio',
      portName: explicitPort?.name,
    }
  }

  // 4. Image connections
  if (matchesKindPrefix(sourceKinds, 'image/')) {
    if (isImageEdit) {
      const sourcePort =
        targetSpec?.inputs.find((p) => p.role === 'source')?.name ?? 'image'
      const refPort =
        targetSpec?.inputs.find((p) => p.role === 'reference')?.name ??
        'references'
      const choices: Array<ConnectionRoleChoice> = [
        { label: 'Original', role: 'source', toPort: sourcePort },
        { label: 'Reference', role: 'reference', toPort: refPort },
      ]
      const isSource =
        wire.role === 'source' ||
        (!wire.role && wire.to.port === sourcePort) ||
        (!wire.role && !wire.to.port && imageIndexInTarget === 0)
      return isSource
        ? {
            label: 'Original',
            roleKey: 'source',
            portName: sourcePort,
            ambiguousRoles: choices,
          }
        : {
            label: 'References',
            roleKey: 'reference',
            portName: refPort,
            ambiguousRoles: choices,
          }
    }
    if (isImageGenerate) {
      return {
        label: 'References',
        roleKey: 'reference',
        portName: explicitPort?.name ?? 'references',
      }
    }
    if (isTextGen) {
      return {
        label: 'Visual context',
        roleKey: 'visual_context',
        portName: explicitPort?.name ?? 'images',
      }
    }
  }

  // 5. Text connections
  if (matchesKindPrefix(sourceKinds, 'text/')) {
    if (isImageEdit) {
      return {
        label: 'Instruction',
        roleKey: 'prompt',
        portName: explicitPort?.name ?? 'prompt',
      }
    }
    if (isImageGenerate) {
      return {
        label: 'Prompt',
        roleKey: 'prompt',
        portName: explicitPort?.name ?? 'prompt',
      }
    }
    if (isTextGen) {
      return {
        label: 'Context',
        roleKey: 'context',
        portName: explicitPort?.name ?? 'prompt',
      }
    }
  }

  // 6. Explicit port or first role fallback
  if (explicitPort) {
    return {
      label: explicitPort.title || humanize(explicitPort.name),
      roleKey: explicitPort.role ?? explicitPort.name,
      portName: explicitPort.name,
    }
  }
  if (wire.role) {
    return {
      label: humanize(wire.role),
      roleKey: wire.role,
    }
  }
  return {
    label: 'Input',
    roleKey: 'input',
  }
}
