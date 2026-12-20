/**
 * What a document owner tells the controller about itself.
 *
 * Two inputs, both optional and both read-only from the controller's side:
 *
 *   OwnerStatusSource      whether the owner can accept edits right now, which
 *                          revision it is at, and what just changed and why
 *   BlockCapabilityPolicy  per block: editable or not, which marks it holds,
 *                          which kinds it may become, whether it may move
 *
 * The controller never decides these itself. A document owner that hydrates
 * late, is read-only, or has failed says so here; the controller turns that
 * into honest disabled states and refusals instead of guessing.
 */
import type { EditorChange, Revision } from './types.ts'

export type OwnerPhase =
  /** Not attached yet; nothing can be read or written. */
  | 'loading'
  /** Content is visible (for example from a projection) but edits are not admissible yet. */
  | 'hydrating'
  | 'ready'
  /** Readable, never writable here (historical revision, legacy format, no permission). */
  | 'read-only'
  /** The owner could not load or lost its session; edits would be lost. */
  | 'failed'

export interface OwnerStatus {
  readonly phase: OwnerPhase
  /** Shown to the person when the phase blocks editing. */
  readonly reason?: string
  /**
   * The owner's revision token. When present it replaces the controller's
   * local counter, so targets bind to the owner's causal basis.
   */
  readonly revision?: Revision
  /** Local changes not yet acknowledged by the owner. Display only. */
  readonly pendingLocal?: number
  /**
   * The owner's own code for why it blocks editing (for example a server
   * admission code). Refusals pass it through verbatim instead of
   * `owner:<phase>`.
   */
  readonly code?: string
}

export interface OwnerStatusSource {
  status(): OwnerStatus
  /**
   * Called whenever the status or the document changes. Pass the change when
   * known, so listeners can scope their work to the blocks it touched.
   */
  subscribe(listener: (change?: EditorChange) => void): () => void
}

export interface BlockCapability {
  /**
   * The owner's kind for this block. Several kinds can share one Editor.js
   * renderer, so when this is given it, not the tool name or the rendered
   * data, decides which variant the block is.
   */
  readonly kind?: string
  /** False: no text, mark or kind actions on this block. */
  readonly editable: boolean
  /** Mark names this block's kind holds. Omitted: every mark the profile offers. */
  readonly marks?: readonly string[]
  /** Variant kinds this block may become. Omitted: any text-bearing variant. */
  readonly convertsTo?: readonly string[]
  /** False: no move or remove. Defaults to true. */
  readonly movable?: boolean
  /** Shown when `editable` or `movable` is false. */
  readonly reason?: string
}

export interface BlockRef {
  readonly id: string
  /** The Editor.js tool name the block is rendered with. */
  readonly tool: string
}

export type BlockCapabilityPolicy = (block: BlockRef) => BlockCapability

const DEFAULT_REASONS: Record<Exclude<OwnerPhase, 'ready'>, string> = {
  loading: 'The document is loading',
  hydrating: 'The document is still opening',
  'read-only': 'This document is read-only',
  failed: 'The document could not be opened for editing',
}

/** Why the owner blocks editing, or null when it accepts edits. */
export function ownerBlockReason(status: OwnerStatus): string | null {
  if (status.phase === 'ready') return null
  return status.reason ?? DEFAULT_REASONS[status.phase]
}

export const EDITABLE: BlockCapability = Object.freeze({ editable: true })

/** What a block gets when the owner cannot vouch for it. Fails closed. */
export function lockedBlock(reason: string): BlockCapability {
  return { editable: false, movable: false, reason }
}
