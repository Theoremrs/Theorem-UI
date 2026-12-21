// SOURCING: none; pure decisions over `PageSlice` (./page-headings).
//
// Which editor a slice asks for, and whether the one that is mounted already is it. Both are functions of
// the props alone: nothing here is written while a component renders.
import type { PageSlice } from './page-headings'

/** The part of a note a slice names, as a key: the editor is mounted again when it changes. */
export function sliceIdentity(slice: PageSlice | undefined): string {
  if (slice === undefined) return 'whole'
  if (slice.block !== undefined) return `block:${slice.block.replace(/^\^/, '')}`
  if (slice.slideBlock !== undefined) return `slideBlock:${slice.slideBlock}`
  if (slice.slide !== undefined) return `slide:${slice.slide}`
  const locked = slice.lockSectionRootHeading === true ? ':locked' : ''
  return slice.headingBlockId !== undefined
    ? `section:${slice.headingBlockId}${locked}`
    : `name:${slice.heading ?? ''}${locked}`
}

/** The section an editor is mounted on: its root heading's block, the name it was asked for, whether held by name. */
export interface MountedSection {
  readonly rootId: string
  readonly name: string
  readonly locked: boolean
}

/**
 * Whether the editor mounted on `mounted` already shows `slice`. A section asked for by name and then bound
 * to its heading block (`{ heading }` to `{ heading, headingBlockId }`), or one whose heading was renamed,
 * is the same section: remounting would take the caret from the person typing in it.
 */
export function staysMounted(mounted: MountedSection | null, slice: PageSlice | undefined): boolean {
  if (mounted === null || slice === undefined) return false
  if (slice.block !== undefined || slice.slide !== undefined || slice.slideBlock !== undefined) return false
  if (mounted.locked !== (slice.lockSectionRootHeading === true)) return false
  return slice.headingBlockId !== undefined
    ? slice.headingBlockId === mounted.rootId
    : (slice.heading ?? '') === mounted.name
}
