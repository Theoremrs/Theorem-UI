// Shared effective block contribution catalog (SPEC-THEOREM-PROGRAMMABLE-CANVAS-1.0
// B-03, B-04, B-05, B-07, B-09; CAN-005, CAN-006, CAN-043).
//
// Projects existing document-block contributions, the canonical DE2 server
// block roster, and optional executable capability bindings into one effective
// discovery catalog without flattening their separate authorities.

export type ContributionHost =
  | 'document'
  | 'canvas'
  | 'inspector'
  | 'preview'
  | 'app'

export type ReuseMode =
  | 'link-here'
  | 'new-instance'
  | 'fork'
  | 'update-version'

export type ExecutionAvailability =
  | { state: 'content_only' }
  | { state: 'runnable'; capabilityId: string; revision: string; environment: string }
  | { state: 'inspectable_only'; capabilityId: string; reason: string }
  | { state: 'unavailable'; capabilityId: string; reason: string }

export type OptionalExecutionBinding = {
  capabilityId: string
  revision: string
  operationKind: 'query' | 'mutation' | 'action' | 'program' | 'app_operation'
  hasSideEffects: boolean
}

export type EffectiveContribution = {
  /** Stable UI contribution id (e.g. `theorem.text`, `theorem.metric-view`). */
  id: string
  /** Canonical DE2 block kind when backed by a document block (`paragraph`, `heading`, ...). */
  canonicalKind?: string
  title: string
  version: number
  hosts: readonly ContributionHost[]
  /** True for ordinary document content (paragraphs, headings, lists, quotes). Never promoted to domain objects. */
  isDocumentContent: boolean
  /** Present ONLY when this contribution binds an explicitly executable capability/operation. */
  executionBinding?: OptionalExecutionBinding
  availability: ExecutionAvailability
  /** True when the block kind is unknown to the local registry and preserved inert for inspection (B-07). */
  unknown?: boolean
}

export type ServerBlockRosterEntry = {
  kind: string
  stable_id: string
  class: 'authored' | 'projection'
  surface: 'doc' | 'canvas' | 'both'
  title: string
  text_bearing?: boolean
}

export type UiBlockContributionSummary = {
  id: string
  kind?: string
  label: string
  version: number
  hosts?: readonly ContributionHost[]
  executionBinding?: OptionalExecutionBinding
}

export type CapabilityAvailabilityEntry = {
  capabilityId: string
  revision: string
  runnable: boolean
  environment: string
  unavailableReason?: string
}

const DOCUMENT_CONTENT_KINDS = new Set([
  'paragraph',
  'heading',
  'list',
  'checklist',
  'quote',
  'code',
  'divider',
  'table',
])

function hostsForSurface(surface: ServerBlockRosterEntry['surface']): ContributionHost[] {
  switch (surface) {
    case 'doc':
      return ['document', 'preview']
    case 'canvas':
      return ['canvas', 'inspector', 'preview']
    case 'both':
      return ['document', 'canvas', 'inspector', 'preview', 'app']
  }
}

export function resolveAvailability(
  binding: OptionalExecutionBinding | undefined,
  capabilities: ReadonlyMap<string, CapabilityAvailabilityEntry>,
): ExecutionAvailability {
  if (!binding) {
    // Ordinary content and display blocks need no executable BlockContract (B-05 / CAN-014).
    return { state: 'content_only' }
  }
  const entry = capabilities.get(binding.capabilityId)
  if (!entry) {
    return {
      state: 'unavailable',
      capabilityId: binding.capabilityId,
      reason: `Execution adapter for ${binding.capabilityId} is not installed in this environment`,
    }
  }
  if (!entry.runnable) {
    return {
      state: 'unavailable',
      capabilityId: binding.capabilityId,
      reason: entry.unavailableReason ?? `Capability ${binding.capabilityId} is unavailable`,
    }
  }
  return {
    state: 'runnable',
    capabilityId: entry.capabilityId,
    revision: entry.revision,
    environment: entry.environment,
  }
}

/**
 * Project the UI contribution registry, canonical server block roster, and
 * runtime capability availability into one effective discovery catalog.
 * Joining uses canonical `kind`, never equating UI ids with block kinds (B-01).
 */
export function buildEffectiveCatalog(params: {
  uiContributions: readonly UiBlockContributionSummary[]
  serverRoster: readonly ServerBlockRosterEntry[]
  capabilities?: ReadonlyMap<string, CapabilityAvailabilityEntry>
}): EffectiveContribution[] {
  const capabilities = params.capabilities ?? new Map<string, CapabilityAvailabilityEntry>()
  const rosterByKind = new Map(params.serverRoster.map((entry) => [entry.kind, entry]))
  const matchedKinds = new Set<string>()
  const catalog: EffectiveContribution[] = []

  for (const ui of params.uiContributions) {
    const server = ui.kind ? rosterByKind.get(ui.kind) : undefined
    if (ui.kind && server) matchedKinds.add(ui.kind)
    const hosts = ui.hosts ?? (server ? hostsForSurface(server.surface) : ['document', 'canvas', 'preview'])
    const isDocumentContent = Boolean(
      ui.kind && DOCUMENT_CONTENT_KINDS.has(ui.kind) && !ui.executionBinding,
    )
    catalog.push({
      id: ui.id,
      canonicalKind: ui.kind,
      title: ui.label,
      version: ui.version,
      hosts,
      isDocumentContent,
      executionBinding: ui.executionBinding,
      availability: resolveAvailability(ui.executionBinding, capabilities),
    })
  }

  for (const server of params.serverRoster) {
    if (matchedKinds.has(server.kind)) continue
    catalog.push({
      id: `roster.${server.stable_id}`,
      canonicalKind: server.kind,
      title: server.title,
      version: 1,
      hosts: hostsForSurface(server.surface),
      isDocumentContent:
        server.class === 'authored' && DOCUMENT_CONTENT_KINDS.has(server.kind),
      availability: { state: 'content_only' },
    })
  }

  return catalog
}

/**
 * Represent an unregistered/unknown block type without losing its source or
 * fabricating an executable fallback (B-07).
 */
export function preserveUnknownBlock(input: {
  blockId: string
  kind: string
  rawPayload: Record<string, unknown>
}): {
  contribution: EffectiveContribution
  preservedSource: { blockId: string; kind: string; rawPayload: Record<string, unknown> }
} {
  return {
    contribution: {
      id: `unknown.${input.kind}`,
      canonicalKind: input.kind,
      title: `Unknown block (${input.kind})`,
      version: 0,
      hosts: ['document', 'canvas', 'inspector', 'preview'],
      isDocumentContent: true,
      availability: {
        state: 'unavailable',
        capabilityId: input.kind,
        reason: `Block type "${input.kind}" is not registered locally; preserved read-only for inspection`,
      },
      unknown: true,
    },
    preservedSource: {
      blockId: input.blockId,
      kind: input.kind,
      rawPayload: structuredClone(input.rawPayload),
    },
  }
}

export type DocumentBlockReuseDescriptor = {
  mode: ReuseMode
  sourceDocumentId: string
  sourceBlockId: string
  /** Always false for paragraphs/headings: linking or transcluding never promotes content to a domain object (B-01/B-09). */
  promotesToDomainObject: false
  createsExecutableDescriptor: false
  /** Removing the resulting placement removes only the placement, never the source document block (B-03). */
  removingPlacementDeletesSource: false
}

/**
 * Default drag/drop reuse of an Editor.js document block into a canvas or app (B-03, B-09, AC-24).
 */
export function createLinkedDocumentBlockReference(params: {
  documentId: string
  blockId: string
  mode?: ReuseMode
}): DocumentBlockReuseDescriptor {
  return {
    mode: params.mode ?? 'link-here',
    sourceDocumentId: params.documentId,
    sourceBlockId: params.blockId,
    promotesToDomainObject: false,
    createsExecutableDescriptor: false,
    removingPlacementDeletesSource: false,
  }
}
