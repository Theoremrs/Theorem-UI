import { buildPresentParameters } from '@assistant-ui/generative-ui/react'
import type { GenerativeUILibrary } from '@assistant-ui/generative-ui/react'

/**
 * Computes the compacted (< 8 KB) model-facing JSON schema for `ui.present`
 * from a GenerativeUILibrary. Kept in its own module so tests verify
 * `present-schema.ts` stays in exact sync with `styledGenerativeUILibrary`
 * without pulling generative-ui renderers onto initial chat startup.
 *
 * The model-facing schema, compacted to the server's 8 KB cap: the full
 * buildPresentParameters repeats every component's properties for nested
 * children (~39 KB). Here the vocabulary and each prop's shape are kept,
 * per-component guidance is a short hint on `_type`, and children recurse
 * as plain objects the renderer validates against the same vocabulary.
 */
export function computePresentSchema(
  library: GenerativeUILibrary,
): Record<string, unknown> {
  const full = buildPresentParameters(library) as {
    properties: Record<string, unknown>
  }
  const strip = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(strip)
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {}
      for (const [key, entry] of Object.entries(value)) {
        if (key === 'description' || key === 'title' || key === 'default')
          continue
        out[key] = strip(entry)
      }
      // An enum already names its values and an object's keys are always
      // strings: neither says anything the rest of the schema does not.
      if (Array.isArray(out.enum)) delete out.type
      if (JSON.stringify(out.propertyNames) === '{"type":"string"}')
        delete out.propertyNames
      // A prop several components declare repeats their schemas in one
      // anyOf; the same branch twice accepts nothing more.
      if (Array.isArray(out.anyOf)) {
        const branches = [
          ...new Map(
            out.anyOf.map((branch) => [JSON.stringify(branch), branch]),
          ).values(),
        ]
        const only = Object.keys(out).length === 1
        if (only && branches.some((branch) => JSON.stringify(branch) === '{}'))
          return {}
        if (only && branches.length === 1) return branches[0]
        out.anyOf = branches
      }
      return out
    }
    return value
  }
  const typeProp = full.properties._type as { enum: string[] }
  const hints = typeProp.enum
    .map((name) => {
      const description = library[name]?.description ?? ''
      return `${name}: ${(description.split('.')[0] ?? '').slice(0, 26)}`
    })
    .join(';')
  const properties = strip(full.properties) as Record<string, unknown>
  properties._type = {
    type: 'string',
    enum: typeProp.enum,
    description: hints,
  }
  properties.children = {
    anyOf: [
      { type: 'string' },
      { type: 'array', items: { type: 'object' } },
      { type: 'object' },
    ],
  }
  properties.a2ui = {
    type: 'array',
    items: { type: 'object' },
    description:
      'Each {"version":"v0.9", createSurface|updateComponents|updateDataModel}; components [{"id","component":"Type",...props}]',
  }
  return {
    type: 'object',
    properties,
    additionalProperties: true,
  }
}
