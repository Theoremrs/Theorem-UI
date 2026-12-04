import type { BlockId, PresentationId } from './types.ts'

export interface IdentityOptions {
  /**
   * Prefix for derived presentation ids. Presentation ids are derived from the
   * durable id, so they are stable and reversible across reopen and never a
   * fresh random value per mount (spec §6.3).
   */
  readonly presentationPrefix?: string
}

/**
 * Stable reversible mapping between canonical durable block ids and Editor.js
 * presentation ids.
 *
 * Durable → presentation is a pure derivation (prefix + durable id).
 * Presentation → durable uses the reverse derivation when it applies, and an
 * explicit record for blocks Editor.js created on its own (paste, Enter key).
 * Array index, block text and random ids are never identity.
 */
export class IdentityMap {
  private readonly prefix: string
  private readonly byPresentation = new Map<PresentationId, BlockId>()
  private readonly byDurable = new Map<BlockId, PresentationId>()

  constructor(options: IdentityOptions = {}) {
    this.prefix = options.presentationPrefix ?? 'ejs-'
  }

  /** Derived presentation id for a durable id. Pure, stable, reversible. */
  presentationIdFor(durableId: BlockId): PresentationId {
    return `${this.prefix}${durableId}`
  }

  /** Reverse of the derivation alone (ignores adoption records). */
  durableIdOfDerived(presentationId: PresentationId): BlockId | null {
    if (!presentationId.startsWith(this.prefix)) return null
    const id = presentationId.slice(this.prefix.length)
    return id.length > 0 ? id : null
  }

  /** Record a durable ↔ presentation pair (idempotent, first binding wins). */
  bind(presentationId: PresentationId, durableId: BlockId): void {
    const existing = this.byPresentation.get(presentationId)
    if (existing !== undefined && existing !== durableId) {
      throw new Error(
        `presentation id ${presentationId} is already bound to durable id ${existing}; refusing to rebind to ${durableId}`,
      )
    }
    const existingPresentation = this.byDurable.get(durableId)
    if (
      existingPresentation !== undefined &&
      existingPresentation !== presentationId
    ) {
      throw new Error(
        `durable id ${durableId} is already bound to presentation id ${existingPresentation}; refusing to rebind to ${presentationId}`,
      )
    }
    this.byPresentation.set(presentationId, durableId)
    this.byDurable.set(durableId, presentationId)
  }

  durableOf(presentationId: PresentationId): BlockId | null {
    return (
      this.byPresentation.get(presentationId) ??
      this.durableIdOfDerived(presentationId)
    )
  }

  presentationOf(durableId: BlockId): PresentationId | null {
    return this.byDurable.get(durableId) ?? null
  }

  forget(presentationId: PresentationId): BlockId | null {
    const durableId = this.byPresentation.get(presentationId)
    if (durableId === undefined) return null
    this.byPresentation.delete(presentationId)
    if (this.byDurable.get(durableId) === presentationId)
      this.byDurable.delete(durableId)
    return durableId
  }

  clear(): void {
    this.byPresentation.clear()
    this.byDurable.clear()
  }

  get size(): number {
    return this.byPresentation.size
  }

  entries(): [PresentationId, BlockId][] {
    return [...this.byPresentation.entries()]
  }
}
