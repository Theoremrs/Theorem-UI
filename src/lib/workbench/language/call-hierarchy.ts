// SOURCING: none — native call/type hierarchy client routed directly to theorem-ide-host's `navigation.hierarchy` operation (replaces Theia `theorem-call-hierarchy.ts`, IDE-034).
import { theoremJson } from '@/lib/theorem/passthrough'
import { accepted, failure, refused } from '../environment/result'
import type { Completion } from '../environment/result'

export type HierarchyKind = 'call' | 'type'
export type HierarchyDirection =
  'incoming' | 'outgoing' | 'supertypes' | 'subtypes'

export interface HierarchyNode {
  name: string
  detail?: string
  kind?: string | number
  uri: string
  range?: {
    start: { line: number; character: number }
    end: { line: number; character: number }
  }
  children: HierarchyNode[]
}

export interface HierarchyResponse {
  kind: HierarchyKind
  direction: HierarchyDirection
  nodes: HierarchyNode[]
  reason?: string
}

export interface HierarchyDeps {
  workspaceId: string
  csrfToken: () => string | Promise<string>
  offers?: (operation: string) => Promise<boolean>
  invoke?: <T>(
    path: string,
    body: Record<string, unknown>,
    requestId: string,
  ) => Promise<T>
  /**
   * Told of a failed request, so a refusal that names a folder can raise its question.
   * Use only with transports that bypass `Environment`'s fetch wrapper (such as the default
   * `theoremJson`); combining `environment.request` with `folderTrust.noteRefusal` would report
   * the same refusal twice.
   */
  onRefusal?: (error: unknown) => void
}

export interface CallHierarchyPort {
  query: (
    params: {
      resource_id: string
      line: number
      character: number
      kind?: HierarchyKind
      direction?: HierarchyDirection
    },
    requestId?: string,
  ) => Promise<Completion<HierarchyResponse>>
}

function normalizeNode(raw: unknown): HierarchyNode | null {
  if (!raw || typeof raw !== 'object') return null
  const rec = raw as Record<string, unknown>
  const name = typeof rec.name === 'string' ? rec.name : ''
  const uri = typeof rec.uri === 'string' ? rec.uri : ''
  if (!name && !uri) return null
  const children = Array.isArray(rec.children)
    ? rec.children
        .map(normalizeNode)
        .filter((n): n is HierarchyNode => n !== null)
    : []
  return {
    name,
    detail: typeof rec.detail === 'string' ? rec.detail : undefined,
    kind:
      typeof rec.kind === 'string' || typeof rec.kind === 'number'
        ? rec.kind
        : undefined,
    uri,
    range:
      rec.range && typeof rec.range === 'object'
        ? (rec.range as HierarchyNode['range'])
        : undefined,
    children,
  }
}

export function createCallHierarchyPort(
  deps: HierarchyDeps,
): CallHierarchyPort {
  const offers = deps.offers ?? (async () => true)
  const invoke =
    deps.invoke ??
    (async <T>(
      path: string,
      body: Record<string, unknown>,
      requestId: string,
    ) =>
      theoremJson<T>(path, {
        method: 'POST',
        body,
        headers: {
          'X-CSRF-Token': await deps.csrfToken(),
          'Idempotency-Key': requestId,
        },
      }))

  return {
    async query(params, requestId = crypto.randomUUID()) {
      const answers = { workspaceId: deps.workspaceId, requestId }
      if (!(await offers('navigation.hierarchy'))) {
        return refused(
          answers,
          'navigation_hierarchy_unavailable',
          'The workspace host does not advertise navigation.hierarchy.',
        )
      }
      const kind: HierarchyKind = params.kind ?? 'call'
      const direction: HierarchyDirection = params.direction ?? 'incoming'
      try {
        const path = `/api/environment/v1/workspaces/${encodeURIComponent(deps.workspaceId)}/operations/navigation.hierarchy`
        const raw = await invoke<Record<string, unknown>>(
          path,
          {
            resource_id: params.resource_id,
            position: { line: params.line, character: params.character },
            kind,
            direction,
          },
          requestId,
        )
        const nodes = Array.isArray(raw.nodes)
          ? raw.nodes
              .map(normalizeNode)
              .filter((n): n is HierarchyNode => n !== null)
          : []
        return accepted(answers, {
          kind,
          direction,
          nodes,
          reason: typeof raw.reason === 'string' ? raw.reason : undefined,
        })
      } catch (error) {
        deps.onRefusal?.(error)
        return failure(answers, error, true)
      }
    },
  }
}
