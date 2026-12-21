// SOURCING: ./page-ask-marks (where each mark is in the page's text), ./page-text-ranges (the DOM range of
// a stretch of a block and the CSS Custom Highlight API) and the DOM's input event.
//
// Colours the passages, comments, highlights and proposed edits of an Ask over the page, without touching
// the editor's DOM, and keeps them in place as the person types.
import type { PageDocument } from '@theorem/automerge-editorjs'
import { useEffect } from 'react'
import type { RefObject } from 'react'
import { askTextOf, piecesOf, resolveItems } from './page-ask-marks'
import type { MarkItem } from './page-ask-marks'
import { domRangeInBlock, paintHighlight } from './page-text-ranges'

const HIGHLIGHT_OF: Record<MarkItem['kind'], string> = {
  passage: 'note-ask-passage',
  comment: 'note-ask-comment',
  highlight: 'note-ask-highlight',
  edit: 'note-ask-edit',
}
/** A passage the person wrote a note on is drawn as theirs. */
const PERSON_PASSAGE = 'note-ask-passage-person'

const highlightOf = (item: MarkItem) =>
  item.kind === 'passage' && item.person
    ? PERSON_PASSAGE
    : HIGHLIGHT_OF[item.kind]

/**
 * Draws `items` over the blocks in `holder` and returns the ids of those found in the text. The page's
 * text is read once for all of them, and not at all when there is nothing to draw.
 */
export function paintAskMarks(
  holder: HTMLElement,
  page: PageDocument,
  items: readonly MarkItem[],
): ReadonlySet<string> {
  const drawn: Record<string, Range[]> = {}
  const seen = new Set<string>()
  if (items.length > 0) {
    const text = askTextOf(page)
    for (const [id, range] of resolveItems(text.fullText, items)) {
      seen.add(id)
      const item = items.find((candidate) => candidate.id === id)
      if (!item) continue
      for (const piece of piecesOf(text, range)) {
        const blockEl = holder.querySelector<HTMLElement>(
          `.ce-block[data-id="${CSS.escape(piece.blockId)}"]`,
        )
        const dom = blockEl
          ? domRangeInBlock(blockEl, piece.start, piece.end)
          : null
        if (dom) (drawn[highlightOf(item)] ??= []).push(dom)
      }
    }
  }
  for (const name of Object.values(HIGHLIGHT_OF))
    paintHighlight(name, drawn[name] ?? [])
  return seen
}

/** Draws again a moment after the person types in the page, while there is something drawn. */
export function useAskRedraw(
  holderRef: RefObject<HTMLElement | null>,
  draw: () => void,
  active: boolean,
): void {
  useEffect(() => {
    const holder = holderRef.current
    if (!holder || !active) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const onInput = () => {
      clearTimeout(timer)
      timer = setTimeout(draw, 250)
    }
    holder.addEventListener('input', onInput)
    return () => {
      clearTimeout(timer)
      holder.removeEventListener('input', onInput)
    }
  }, [active, draw, holderRef])
}
