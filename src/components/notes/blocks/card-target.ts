// SOURCING: none; JSON Canvas 1.0's file card with a subpath (`file` and `#heading`), carried in the placement's object id because the Space contract has no subpath field.
//
// What a canvas card shows of a note: all of it, or the heading's section or
// block its `#subpath` names. Once a heading section resolves to a heading block id,
// `doc#Heading^headingBlockId` binds that exact block id (`encodeURIComponent('^')` is `%5E`,
// so a literal `^` after an encoded heading unambiguously names the heading's block id).
import type { Slice } from '@/lib/theorem/notes-index/blocks'

export type CardTarget = { documentId: string; slice?: Slice }

const safeDecode = (raw: string): string => {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

/** `doc` is a whole note; `doc#Heading`, `doc#Heading^headingId`, and `doc#^id` are a section and a block of it. */
export function cardTarget(ref: string): CardTarget {
  const hash = ref.indexOf('#')
  if (hash < 0) return { documentId: ref }
  const documentId = ref.slice(0, hash)
  const raw = ref.slice(hash + 1)
  if (!raw) return { documentId }
  // A section held by its heading block alone (`doc##id`): `#` in a name is always encoded, so this is only that.
  if (raw.startsWith('#')) {
    const headingBlockId = safeDecode(raw.slice(1)).trim()
    return headingBlockId ? { documentId, slice: { headingBlockId } } : { documentId }
  }
  const decodedAll = safeDecode(raw)
  if (!decodedAll) return { documentId }
  if (raw.startsWith('^') || decodedAll.startsWith('^')) {
    const block = (raw.startsWith('^') ? safeDecode(raw.slice(1)) : decodedAll.slice(1)).trim()
    return block ? { documentId, slice: { block } } : { documentId }
  }
  const caret = raw.lastIndexOf('^')
  if (caret >= 0) {
    const heading = safeDecode(raw.slice(0, caret))
    const headingBlockId = safeDecode(raw.slice(caret + 1)).trim()
    if (headingBlockId) {
      return {
        documentId,
        slice: {
          ...(heading ? { heading } : {}),
          headingBlockId,
        },
      }
    }
  }
  return { documentId, slice: { heading: decodedAll } }
}

/** The object id a placement of `target` carries. */
export const cardRef = ({ documentId, slice }: CardTarget) =>
  slice?.block
    ? `${documentId}#^${slice.block}`
    : slice?.headingBlockId
      ? slice.heading
        ? `${documentId}#${encodeURIComponent(slice.heading)}^${encodeURIComponent(slice.headingBlockId)}`
        : `${documentId}##${encodeURIComponent(slice.headingBlockId)}`
      : slice?.heading
        ? `${documentId}#${encodeURIComponent(slice.heading)}`
        : documentId

/** `Title › Heading` for a card that shows part of a note. */
export const cardTitle = (title: string | undefined, slice?: Slice) =>
  title && slice
    ? `${title} › ${slice.heading ?? (slice.headingBlockId ? `#${slice.headingBlockId}` : `^${slice.block}`)}`
    : title
