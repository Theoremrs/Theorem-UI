// SOURCING: none; JSON Canvas 1.0's file card with a subpath (`file` and `#heading`), carried in the placement's object id because the Space contract has no subpath field.
//
// What a canvas card shows of a note: all of it, or the heading's section or
// block its `#subpath` names.
import type { Slice } from '@/lib/theorem/notes-index/blocks'

export type CardTarget = { documentId: string; slice?: Slice }

/** `doc` is a whole note; `doc#Heading` and `doc#^id` are a section and a block of it. */
export function cardTarget(ref: string): CardTarget {
  const hash = ref.indexOf('#')
  if (hash < 0) return { documentId: ref }
  const documentId = ref.slice(0, hash)
  const raw = ref.slice(hash + 1)
  const fragment = (() => {
    try {
      return decodeURIComponent(raw)
    } catch {
      return raw
    }
  })()
  if (!fragment) return { documentId }
  return fragment.startsWith('^')
    ? { documentId, slice: { block: fragment.slice(1) } }
    : { documentId, slice: { heading: fragment } }
}

/** The object id a placement of `target` carries. */
export const cardRef = ({ documentId, slice }: CardTarget) =>
  slice?.block
    ? `${documentId}#^${slice.block}`
    : slice?.heading
      ? `${documentId}#${encodeURIComponent(slice.heading)}`
      : documentId

/** `Title › Heading` for a card that shows part of a note. */
export const cardTitle = (title: string | undefined, slice?: Slice) =>
  title && slice ? `${title} › ${slice.heading ?? `^${slice.block}`}` : title
