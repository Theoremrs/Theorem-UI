// SOURCING: the native block registration route (`GET /api/documents/v2/blocks`
// -> `client.documents.blocks`, DE2 X2b) as the SDK types it, i.e.
// `theorem-surface-contracts::blocks::DocumentBlocks` over
// `theorem-block-registry`'s own `BlockRegistration`. Every value here is
// DERIVED from that one effective registration; no kind, mark key, expansion or
// field name is spelled in this file.
//
// Why derivation rather than a copy: Loro binds a mark key to one expansion for
// the life of a document, and `configTextStyle` REPLACES the configuration, so a
// second hand-kept list of marks is not a harmless duplicate -- a partial map
// silently disables every mark it forgot (STAGE-2-B2-ADAPTER.md). The registry
// is the document contract; this module is the only place it becomes Loro
// configuration.
import type { Theorem } from '@theoremharness/sdk'
import type { MarkConfiguration } from '@theorem/loro-editorjs'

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
/** The argument `LoroDoc.configTextStyle` takes. */
export type TextStyleConfig = Record<string, { readonly expand: MarkExpand }>

/** One mark of the document, as the registry declares it. */
export interface MarkDefinition {
  /** The Loro mark key. */
  readonly key: string
  readonly title: string
  readonly shortcut: string | null
  /** A boolean mark is toggled; a valued mark is set. */
  readonly isValued: boolean
  readonly expand: MarkExpand
}

/**
 * The registry's kinds, in roster order.
 *
 * Roster order is declaration order, which is the order a client draws; nothing
 * here sorts or filters it.
 */
export function blockKinds(registration: BlockRegistration): string[] {
  return registration.blocks.map((block) => block.kind)
}

/** One kind's descriptor, or `undefined` when the roster does not declare it. */
export function descriptorFor(
  registration: BlockRegistration,
  kind: string,
): BlockDescriptor | undefined {
  return registration.blocks.find((block) => block.kind === kind)
}

/** One kind's declared data fields, in declaration order. */
export function fieldsFor(
  registration: BlockRegistration,
  kind: string,
): readonly BlockField[] {
  return descriptorFor(registration, kind)?.dataSchema.fields ?? []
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

/** The mark keys the registration declares, in first-declaration order. */
export function markKeys(registration: BlockRegistration): string[] {
  return markDefinitions(registration).map((mark) => mark.key)
}

/**
 * The document's Peritext configuration: every declared mark and its expansion.
 *
 * Complete by construction -- it is the union of the registration's inline tools,
 * so a mark the registration declares is a mark this map configures.
 *
 * `referenceKey` is deliberately absent. The canonical registry declares THREE
 * valued string marks (link, mention, citation) and no `reference` key, so there
 * is no document mark a reference payload could be written under; B1's generic
 * object-valued `reference` default would write a mark the canonical read path
 * drops (STAGE-2-B2-ADAPTER.md, "Reference marks (decision D)"). Until the
 * registry declares that mark, `reference-place` is refused by Loro rather than
 * silently stored under an undeclared key.
 */
export function markConfiguration(
  registration: BlockRegistration,
): MarkConfiguration {
  return { styles: textStyle(registration) }
}

/**
 * The `LoroDoc.configTextStyle` argument, fresh on each call.
 *
 * Fresh because the call takes a mutable map, and every document must get its
 * own copy of the same configuration.
 */
export function textStyle(registration: BlockRegistration): TextStyleConfig {
  const styles: TextStyleConfig = {}
  for (const mark of markDefinitions(registration)) {
    styles[mark.key] = { expand: mark.expand }
  }
  return styles
}

/**
 * Every attribute key a block may carry, as the registration declares it.
 *
 * The union over kinds, because a schema-level allowlist is what the binding
 * checks a write against; per-kind strictness is the kind's own data schema, and
 * a value written to a field the kind does not declare is simply not read back
 * by the projection.
 *
 * `checked` is included although no kind declares it: the canonical engine keeps
 * a checklist's per-line flags in one attribute beside the text they belong to
 * (`blocks::checked_flags`), so it is a document-contract key rather than a
 * roster field.
 */
export function attributeKeys(registration: BlockRegistration): string[] {
  const keys = new Set<string>([CHECKED_ATTR])
  for (const block of registration.blocks) {
    for (const field of block.dataSchema.fields) keys.add(field.name)
  }
  return [...keys]
}

/** The `+`/`/` shelf rows, in roster order. */
export function toolboxRows(
  registration: BlockRegistration,
): Theorem.BlockToolboxRow[] {
  return [...registration.toolbox]
}

/** Every declared keystroke and the kind it inserts. */
export function shortcutTargets(
  registration: BlockRegistration,
): Theorem.BlockShortcut[] {
  return [...registration.shortcuts]
}
