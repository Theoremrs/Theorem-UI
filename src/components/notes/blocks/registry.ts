// SOURCING: zustand (the installed blocks, so a block installed later shows everywhere at once), the note's tools (note-tools.ts: the editor's own commands, pickers and Markdown insertion) and the theorem-embed fence (lib/theorem/embeds) as a typed block's stored form. Design amendment 1.2 §3: one effective registry supplies the shelf, the slash menu, the context menu, drops and programmatic insertion; after Craft web's Insert shelf (Mobbin fe902442-73f0-4633-bbd6-84b521fe9b9d). No library models Theorem's block contract, so the registry is the app's own; the editor stays Milkdown's.
import type { ComponentType } from 'react'
import { create } from 'zustand'
import type {
  ContributionHost,
  OptionalExecutionBinding,
} from '@/lib/canvas/effective-catalog'
import type { EmbedRef } from '@/lib/theorem/embeds'
import { useNoteTools } from '../note-tools'
import type { NoteTools } from '../note-tools'

/** Where a block can go: a Theorem page, or a Markdown file kept byte for byte. */
export type DocumentKind = 'page' | 'markdown'

/** The shelf's sections, in order. */
export const BLOCK_GROUPS = [
  { id: 'writing', label: 'Writing' },
  { id: 'collections', label: 'Live collections' },
  { id: 'visuals', label: 'Visuals & computation' },
  { id: 'extensions', label: 'Installed extensions' },
] as const

export type BlockGroup = (typeof BLOCK_GROUPS)[number]['id']

/** What running a block's insertion can reach, said beside it. */
export type BlockEffect = 'reads-objects' | 'runs-code' | 'uploads' | 'network'

/** A typed block's renderer: its stored reference, and a way to change its settings. */
export type BlockRenderer = ComponentType<{
  embed: EmbedRef
  /** Writes new settings into the block itself; never the objects it shows. */
  update?: (next: EmbedRef) => void
}>

/**
 * A canonical block kind: the `kind` the block registration serves (`paragraph`,
 * `heading`, `table`, ...), which is also the stored block's type discriminator.
 *
 * A plain string, not a union. The roster is the one authority on which kinds
 * exist and it is served natively (`GET /api/documents/v2/blocks`, DE2 X2b), so
 * a union here would be a second, older list of them -- and every new kind would
 * need an editor release.
 */
export type CanonicalBlockKind = string

export type BlockContribution = {
  /** Stable for the life of the block type; insertion, drops and the agent name it. */
  id: string
  /**
   * The canonical block this contribution puts in the document, when it puts one
   * there.
   *
   * Two vocabularies on purpose: `id` names a UI registration (`theorem.text`)
   * and `kind` names a document contract (`paragraph`). This field is the join
   * key between them, so a contribution and the effective registration's
   * `blocks[].kind` can be matched without either side learning the other's
   * spelling. Absent where no canonical block sits behind the contribution: an
   * editor-only block (a diagram fence, an equation) or a view the record layer
   * places rather than a kind the roster declares.
   */
  kind?: CanonicalBlockKind
  label: string
  icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' }>
  group: BlockGroup
  kinds: readonly DocumentKind[]
  /** The version of the payload it writes, stored in the block. */
  version: number
  keywords?: readonly string[]
  effects?: readonly BlockEffect[]
  /** Surfaces where this contribution can be discovered/rendered (B-04). */
  hosts?: readonly ContributionHost[]
  /** Present ONLY when this block binds an explicitly executable capability/operation (B-05). */
  executionBinding?: OptionalExecutionBinding
  /**
   * For a block stored as a theorem-embed fence: the fence's kind, and what
   * draws it. A fence whose kind no installed block draws keeps its source
   * and shows as a plain card.
   */
  embed?: { kind: string; render: BlockRenderer }
  /** Whether the editor at hand supports it; an unsupported block is not offered. */
  available?: (tools: NoteTools) => boolean
  /** Puts the block at the editor's cursor, through the editor's own commands. */
  insert: (tools: NoteTools) => void
}

type Registry = { blocks: ReadonlyMap<string, BlockContribution> }

export const useBlockRegistry = create<Registry>(() => ({ blocks: new Map() }))

/** Installs a block; the return uninstalls it. Installing an id again replaces it. */
export function registerBlock(block: BlockContribution) {
  useBlockRegistry.setState((s) => {
    const blocks = new Map(s.blocks)
    blocks.set(block.id, block)
    return { blocks }
  })
  return () =>
    useBlockRegistry.setState((s) => {
      if (s.blocks.get(block.id) !== block) return s
      const blocks = new Map(s.blocks)
      blocks.delete(block.id)
      return { blocks }
    })
}

/** The blocks a document of `kind` can take, in the shelf's order. */
export function blocksFor(
  blocks: ReadonlyMap<string, BlockContribution>,
  kind: DocumentKind,
  tools?: NoteTools,
) {
  const order = BLOCK_GROUPS.map((g) => g.id)
  return [...blocks.values()]
    .filter((b) => b.kinds.includes(kind))
    .filter((b) => !tools || !b.available || b.available(tools))
    .sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group))
}

/** The block that draws a fence of `kind`, when one is installed. */
export function rendererFor(kind: string) {
  for (const block of useBlockRegistry.getState().blocks.values())
    if (block.embed?.kind === kind) return block.embed.render
  return undefined
}

/**
 * Inserts block `id` into the editor behind `key` (a workspace pane), at its
 * cursor. Returns false when there is no such block or editor; nothing is
 * written then.
 */
export function insertBlock(key: string, id: string, tools?: NoteTools) {
  const block = useBlockRegistry.getState().blocks.get(id)
  const target = tools ?? useNoteTools.getState().tools[key]
  if (!block || !target) return false
  if (block.available && !block.available(target)) return false
  block.insert(target)
  return true
}

/** The data a drag from the shelf carries: the block's id, nothing else. */
export const BLOCK_DRAG_TYPE = 'application/x-theorem-block'

/** A new block identity, written into a typed block when it is made. */
export const newBlockId = () => `blk_${crypto.randomUUID()}`
