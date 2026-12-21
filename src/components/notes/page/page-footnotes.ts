// SOURCING: @theorem/automerge-editorjs (`blockView`, `outline`), the Editorcn controller's captured caret
// (`captureSelection`, `focus`) and the DOM's click event.
//
// Footnotes on a page are plain text, as they are in the Markdown they came from: a `[^1]` in a paragraph,
// and a block that begins `[^1]: the note`. No block kind is added for them; what a page can do is jump from
// the mark to its note and back, with Cmd or Ctrl and a click on either.
import { blockView, outline } from '@theorem/automerge-editorjs'
import type { PageDocument } from '@theorem/automerge-editorjs'
import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import type { EditorJsController } from 'editorjs-cn/controller'

const REFERENCE = /\[\^([^\]\s]+)\]/g
const DEFINITION = /^\[\^([^\]\s]+)\]:/

/** The footnote the caret is on: a `[^id]` in the text, or the `[^id]:` a note begins with. */
export function footnoteAt(
  text: string,
  offset: number,
): { id: string; role: 'reference' | 'definition' } | undefined {
  const definition = DEFINITION.exec(text)
  if (definition && offset <= definition[0].length) {
    return { id: definition[1]!, role: 'definition' }
  }
  for (const match of text.matchAll(REFERENCE)) {
    const start = match.index
    if (offset >= start && offset <= start + match[0].length) {
      return { id: match[1]!, role: 'reference' }
    }
  }
  return undefined
}

type Place = { blockId: string; offset: number }

/** Where the footnote `id` is written: its note first, and the blocks that refer to it, in reading order. */
export function footnotePlaces(
  page: PageDocument,
  id: string,
): {
  definition?: { blockId: string; offset: number }
  references: Array<{ blockId: string; start: number; offset: number }>
} {
  let definition: { blockId: string; offset: number } | undefined
  const references: Array<{ blockId: string; start: number; offset: number }> =
    []
  for (const [blockId] of outline(page).ordered) {
    const text = blockView(page, blockId).text
    const defined = DEFINITION.exec(text)
    if (defined?.[1] === id)
      definition ??= { blockId, offset: defined[0].length }
    for (const match of text.matchAll(REFERENCE)) {
      if (match[1] === id && !(defined && match.index === 0)) {
        references.push({
          blockId,
          start: match.index,
          offset: match.index + match[0].length,
        })
      }
    }
  }
  return { definition, references }
}

/**
 * Where a jump from the footnote the caret is on goes: a reference to its note; a note back to where it
 * was jumped from if that still refers to it, else to its first reference. Nothing when there is nowhere.
 */
export function jumpTarget(
  page: PageDocument,
  at: Place,
  cameFrom: Place | undefined,
): Place | undefined {
  if (!page.blocks[at.blockId]) return undefined
  const found = footnoteAt(blockView(page, at.blockId).text, at.offset)
  if (!found) return undefined
  const places = footnotePlaces(page, found.id)
  if (found.role === 'reference') return places.definition
  const origin = places.references.find(
    (place) =>
      place.blockId === cameFrom?.blockId &&
      cameFrom.offset >= place.start &&
      cameFrom.offset <= place.offset,
  )
  const back = origin ?? places.references[0]
  return back && { blockId: back.blockId, offset: back.offset }
}

/** Cmd or Ctrl and a click on a footnote mark or its note jumps to the other, revealing it if folded. */
export function useFootnoteJumps({
  holderRef,
  controller,
  page,
  reveal,
}: {
  holderRef: RefObject<HTMLElement | null>
  controller: EditorJsController | undefined
  page: () => PageDocument | null
  reveal: (blockId: string) => void
}): void {
  const cameFrom = useRef<{ blockId: string; offset: number } | undefined>(
    undefined,
  )
  useEffect(() => {
    const holder = holderRef.current
    if (!holder || !controller) return
    const onClick = (event: MouseEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return
      const selection = controller.captureSelection()
      const doc = page()
      if (selection?.kind !== 'caret' || !doc) return
      const target = jumpTarget(doc, selection.at, cameFrom.current)
      if (!target) return
      event.preventDefault()
      cameFrom.current = selection.at
      reveal(target.blockId)
      controller.focus({ ...selection, at: target })
      holder
        .querySelector<HTMLElement>(
          `.ce-block[data-id="${CSS.escape(target.blockId)}"]`,
        )
        ?.scrollIntoView({ block: 'center' })
    }
    holder.addEventListener('click', onClick)
    return () => holder.removeEventListener('click', onClick)
  }, [controller, holderRef, page, reveal])
}
