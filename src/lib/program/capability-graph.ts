// Typed client for Theorem's registry-derived Capability Graph read model
// (`GET /api/spaces/v1/capability-graph`, `/node/:id`, `/validate`).
// Feeds the live operator palette from the exact same server read model
// used by agent progressive discovery and optional GraphQL queries.
import type { CatalogEntry, JsonValue, ProgramPort } from './contracts'
import type { OperationAvailability, OperationDescriptor, OperationEffect } from './media-contracts'

export type CapabilityNodeRole =
  | 'executable_operation'
  | 'published_composition'
  | 'source'
  | 'output'
  | 'inspection_feedback'
  | 'authoring_aid'
  | 'runtime_renderer'

export type CapabilityAvailabilityKind =
  | 'executable'
  | 'authorable_only'
  | 'non_executing'
  | 'unavailable'

export type CapabilityGraphPort = {
  id: string
  shapeId: string
  required?: boolean
}

export type CapabilityGraphNode = {
  id: string
  title: string
  role: CapabilityNodeRole
  family: string
  summary: string
  owner: string
  executable: boolean
  availability: CapabilityAvailabilityKind | OperationAvailability
  authorized: boolean
  requiredScopes: string[]
  effect?: OperationEffect
  /** Older capability graphs used a class name instead of the operation effect. */
  effectClass?: string
  nodeKind?: string | null
  inputs: CapabilityGraphPort[]
  outputs: CapabilityGraphPort[]
  parameterSchema?: Record<string, unknown> | null
  programId?: string | null
  toolName?: string | null
}

export type CapabilityGraphEdge = {
  from: string
  to: string
  kind: 'compatible_with' | 'produces' | 'guides' | 'renders' | 'composed_of'
  fromPort?: string | null
  toPort?: string | null
  shapeId?: string | null
  adapterId?: string | null
}

export type CapabilityGraphPaletteResponse = {
  total: number
  executableCount: number
  nonExecutingCount: number
  authorableOnlyCount: number
  nodes: CapabilityGraphNode[]
  edges: CapabilityGraphEdge[]
}

export async function fetchCapabilityGraphPalette(): Promise<CapabilityGraphPaletteResponse> {
  const response = await fetch('/api/spaces/v1/capability-graph', {
    credentials: 'same-origin',
    headers: { accept: 'application/json' },
  })
  if (!response.ok) {
    throw new Error(`Capability graph unavailable (${response.status})`)
  }
  return (await response.json()) as CapabilityGraphPaletteResponse
}

/**
 * Convert an executable capability-graph node (operator or published composition)
 * into the `CatalogEntry` shape `insertNode` places onto `ProgramCanvas`.
 * Non-executing aids/renderers return `undefined` so they are never placed as
 * fake executable operators.
 */
export function capabilityNodeToCatalogEntry(
  node: CapabilityGraphNode,
): OperationDescriptor | undefined {
  if (
    !node.executable ||
    node.role === 'authoring_aid' ||
    node.role === 'runtime_renderer'
  ) {
    return undefined
  }
  const toPorts = (ports: CapabilityGraphPort[]): ProgramPort[] =>
    ports.map((port) => ({ id: port.id, shape_id: port.shapeId }))
  const kind = (node.nodeKind ??
    (node.role === 'published_composition'
      ? 'compound'
      : node.role === 'source'
        ? 'source'
        : node.role === 'output'
          ? 'sink'
          : 'rule')) as CatalogEntry['node_kind']
  return {
    id: node.id,
    effect: node.effect,
    availability: typeof node.availability === 'object' ? node.availability : undefined,
    group: node.family,
    class_name: node.title,
    source: { library: node.owner, version: '1.0.0' },
    input_shape: { kind: 'other' },
    output_shape: { kind: 'other' },
    lifecycle: 'stable',
    node_kind: kind,
    input_ports: toPorts(node.inputs),
    output_ports: toPorts(node.outputs),
    published_program_id: node.programId ?? null,
    contract: {
      id: `contract:${node.id}`,
      name: node.title,
      version: '1.0.0',
      description: node.summary,
      capabilities: [
        {
          name: node.toolName ?? node.id,
          description: node.summary,
          input_schema: (node.parameterSchema ?? { type: 'object' }) as JsonValue,
          has_side_effects:
            node.effect !== undefined
              ? node.effect !== 'none' && node.effect !== 'local'
              : node.effectClass !== 'read' &&
                node.effectClass !== 'none' &&
                node.effectClass !== 'reversible',
        },
      ],
    },
  }
}
