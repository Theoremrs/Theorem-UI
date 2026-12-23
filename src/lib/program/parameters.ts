// SOURCING: hand-written over the JSON Schema a block contract already carries in
// `capabilities[].input_schema`: nothing upstream maps that schema onto these four
// controls and the port-shape extension.
import type { ProgramNode } from './contracts'

export type Parameter = {
  name: string
  title: string
  control:
    | 'code'
    | 'combo'
    | 'image_upload'
    | 'json'
    | 'media_assets'
    | 'number'
    | 'text'
    | 'textarea'
    | 'toggle'
  /** The language a code parameter is written in. */
  language?: string
  options: Array<string>
  defaultValue: unknown
  minimum?: number
  maximum?: number
  step?: number
  /** The shape an input port takes when this parameter arrives on one. */
  portShape?: string
}

type Declaration = {
  type?: string
  title?: string
  enum?: Array<unknown>
  default?: unknown
  minimum?: number
  maximum?: number
  step?: number
  'x-port-shape'?: string
  'x-control'?: string
  'x-language'?: string
}

const controlOf = (
  name: string,
  declaration: Declaration,
): Parameter['control'] | undefined => {
  const asked = declaration['x-control']
  if (
    asked === 'code' ||
    asked === 'json' ||
    asked === 'textarea' ||
    asked === 'media_assets' ||
    asked === 'image_upload'
  )
    return asked
  // A control this build does not know falls back to what the type says, never to nothing.
  if (declaration.enum) return 'combo'
  if (declaration.type === 'number' || declaration.type === 'integer')
    return 'number'
  if (declaration.type === 'boolean') return 'toggle'
  if (declaration.type === 'string') {
    if (name === 'prompt' || name === 'edit_prompt') return 'textarea'
    return 'text'
  }
  return undefined
}

/** Code and JSON take an editor's room, so they live in the inspector, not on the node. */
export const isLongParameter = (parameter: Parameter) =>
  parameter.control === 'code' || parameter.control === 'json'

const LABEL_ACRONYMS: Record<string, string> = {
  id: 'ID',
  ids: 'IDs',
  html: 'HTML',
  url: 'URL',
  urls: 'URLs',
  json: 'JSON',
  svg: 'SVG',
  api: 'API',
  cfg: 'CFG',
  '3d': '3D',
  mhr: 'MHR',
  sam: 'SAM',
  gltf: 'glTF',
  ui: 'UI',
  openui: 'OpenUI',
  ai: 'AI',
  gpu: 'GPU',
  http: 'HTTP',
  mm: 'mm',
  deg: 'deg',
  px: 'px',
}

/**
 * Normalizes snake_case, kebab-case, camelCase, or lowercase labels into
 * sentence-cased UI copy while preserving already human-authored titles.
 */
export function formatDisplayLabel(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  // Preserve already human-formatted titles that start with a capital letter
  // and contain no raw identifier separators.
  if (
    /^[A-Z0-9]/.test(trimmed) &&
    !trimmed.includes('_') &&
    (trimmed.includes(' ') || !/[a-z][A-Z]/.test(trimmed))
  ) {
    return trimmed
  }
  const tokens = trimmed
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
  return tokens
    .map((token, index) => {
      const lower = token.toLowerCase()
      const acronym = LABEL_ACRONYMS[lower]
      if (acronym) return acronym
      if (index === 0) return lower.charAt(0).toUpperCase() + lower.slice(1)
      return lower
    })
    .join(' ')
}

/** What the node's contract lets a person set, in the order it declares them. */
export function declaredParameters(
  node: Pick<ProgramNode, 'contract'>,
): Array<Parameter> {
  return node.contract.capabilities.flatMap((capability) => {
    const schema = capability.input_schema as {
      properties?: Record<string, Declaration>
    } | null
    return Object.entries(schema?.properties ?? {}).flatMap(
      ([name, declaration]) => {
        const control = controlOf(name, declaration)
        if (!control) return []
        return [
          {
            name,
            title: formatDisplayLabel(declaration.title ?? name),
            control,
            language: declaration['x-language'],
            options: (declaration.enum ?? []).map(String),
            defaultValue: declaration.default,
            minimum: declaration.minimum,
            maximum: declaration.maximum,
            step: declaration.step,
            portShape: declaration['x-port-shape'],
          },
        ]
      },
    )
  })
}

/**
 * The parameters whose widget steps aside for a port: a wire feeds it and the node holds
 * no value of its own. Theorem reads the node's own value before the wire's, so a value
 * that is there is what runs and stays on screen, and an unwired port feeds nothing.
 */
export function wiredParameters(
  node: ProgramNode,
  wired: (name: string) => boolean,
): Set<string> {
  return new Set(
    declaredParameters(node)
      .map((parameter) => parameter.name)
      .filter((name) => {
        const own = node.parameters?.[name]
        return (
          (own === undefined || own === '') &&
          node.inputs.some((port) => port.id === name) &&
          wired(name)
        )
      }),
  )
}
