// SOURCING: the native block registration route (`GET /api/documents/v2/blocks`
// -> `client.documents.blocks`) as the SDK types it, i.e.
// `theorem-surface-contracts::blocks::DocumentBlocks` over
// `theorem-block-registry`'s own `BlockRegistration`. Every value here is
// DERIVED from that one effective registration; no kind, mark key, expansion or
// field name is spelled in this file.
//
// Why derivation rather than a copy: a mark key is a page contract, and a second
// hand-kept list of marks is not a harmless duplicate: a partial map silently
// disables every mark it forgot. The registry is the contract.
import type { Theorem } from '@theoremharness/sdk'

/** The wire schema every document route names (`theorem-document/2`). */
export const DOCUMENT_SCHEMA = 'theorem-document/2'

/** The attribute key carrying a checklist's per-line flags. */
export const CHECKED_ATTR = 'checked'

/** The effective block registration, as the route serves it. */
export type BlockRegistration = Theorem.DocumentBlocks
/** One kind's descriptor: everything a client needs to mount and edit it. */
export type BlockDescriptor = Theorem.BlockToolDescriptor
/** One declared data field of a kind. */
export type BlockField = Theorem.BlockField
/** One inline formatting tool, which is one mark key. */
export type BlockInlineTool = Theorem.BlockInlineTool
/** What happens to a mark when a person types at its edge. */
export type MarkExpand = BlockInlineTool['expand']

/** One mark of the document, as the registry declares it. */
export interface MarkDefinition {
  /** The mark key. */
  readonly key: string
  readonly title: string
  readonly shortcut: string | null
  /** A boolean mark is toggled; a valued mark is set. */
  readonly isValued: boolean
  readonly expand: MarkExpand
}

/** One kind's descriptor, or `undefined` when the roster does not declare it. */
export function descriptorFor(
  registration: BlockRegistration,
  kind: string,
): BlockDescriptor | undefined {
  return registration.blocks.find((block) => block.kind === kind)
}

/**
 * Every mark the registration declares, in first-declaration order.
 *
 * A mark is declared by the inline tools of the kinds that carry it; the
 * document-wide configuration is their union, exactly as `marks::text_style_map`
 * takes every declared tool rather than one kind's list. The first declaration of
 * a key wins: a key is one `InlineToolKind`, so the projection cannot hold two
 * expansions for it, and first-wins keeps the order stable across a roster
 * change.
 */
export function markDefinitions(
  registration: BlockRegistration,
): MarkDefinition[] {
  const marks = new Map<string, MarkDefinition>()
  for (const block of registration.blocks) {
    for (const tool of block.inlineTools) {
      if (marks.has(tool.markKey)) continue
      marks.set(tool.markKey, {
        key: tool.markKey,
        title: tool.title,
        shortcut: tool.shortcut,
        isValued: tool.isValued,
        expand: tool.expand,
      })
    }
  }
  return [...marks.values()]
}
