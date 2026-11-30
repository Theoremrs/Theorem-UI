// SOURCING: none — the Structure view's model over ./language's symbols answer: the provider's items kept as sent, a label that says whether they are a language provider's or parser inference and whether they cover one language only, and a per-document request generation so an older outline never replaces a newer one. The editor-side tree is a view of this model.
import type { Completion } from '../environment/result'
import type {
  DocumentRequest,
  StructureItem,
  StructureResult,
} from './language'

export type StructureState =
  | {
      type: 'ready'
      resourceId: string
      revision: number
      items: StructureItem[]
      label: StructureLabel
    }
  /** The provider answered for a revision the document has since left, or a newer request replaced this one; the items are not shown as current. */
  | { type: 'stale'; resourceId: string; answeredAt?: number; current: number }
  | {
      type: 'unavailable'
      resourceId: string
      code: string
      reason: string
    }

export interface StructureLabel {
  /** Shown beside the outline: where the items came from. */
  text: string
  source: StructureResult['source']
  /** A language-specific analysis (`rust`) is scoped to that language; general provider data has none. */
  scope?: string
  partial: boolean
}

export function labelOf(result: StructureResult): StructureLabel {
  const who = result.provider ? ` (${result.provider})` : ''
  const kind =
    result.source === 'semantic'
      ? `Provider symbols${who}`
      : `Syntax only${who}, not compiler analysis`
  const scoped = result.scope ? ` — ${result.scope}-only analysis` : ''
  const partial = result.partial ? ' — partial, still indexing' : ''
  return {
    text: `${kind}${scoped}${partial}`,
    source: result.source,
    ...(result.scope ? { scope: result.scope } : {}),
    partial: result.partial,
  }
}

/** The items in display order with their depth, children after their parent. */
export function flatten(
  items: readonly StructureItem[],
  depth = 0,
): { item: StructureItem; depth: number }[] {
  return items.flatMap((item) => [
    { item, depth },
    ...flatten(item.children, depth + 1),
  ])
}

export interface StructureSource {
  symbols: (request: DocumentRequest) => Promise<Completion<StructureResult>>
}

export interface Structure {
  /** The outline of the document as of `request.revision`. Resolves with the state this call leaves; an answer that is no longer the latest request's, or whose revision the document has left, is `stale`. */
  load: (
    request: DocumentRequest,
    /** The document's current revision when the answer arrives. */
    current: () => number,
  ) => Promise<StructureState>
}

export function createStructure(source: StructureSource): Structure {
  const latest = new Map<string, number>()
  return {
    async load(request, current) {
      const { resourceId } = request
      const mine = (latest.get(resourceId) ?? 0) + 1
      latest.set(resourceId, mine)
      const done = await source.symbols(request)
      if (done.outcome !== 'accepted') {
        return {
          type: 'unavailable',
          resourceId,
          code: done.outcome === 'refused' ? done.code : done.outcome,
          reason: done.reason,
        }
      }
      const revision = done.value.revision ?? request.revision
      if (latest.get(resourceId) !== mine || revision !== current()) {
        return {
          type: 'stale',
          resourceId,
          ...(done.value.revision !== undefined
            ? { answeredAt: done.value.revision }
            : {}),
          current: current(),
        }
      }
      return {
        type: 'ready',
        resourceId,
        revision,
        items: done.value.items,
        label: labelOf(done.value),
      }
    },
  }
}
