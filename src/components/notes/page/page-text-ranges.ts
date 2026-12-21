// SOURCING: the DOM Range API over Editor.js's contenteditable blocks and the CSS Custom Highlight API
// (`CSS.highlights` + `Highlight`, Modern Web Guidance `highlight-text-ranges`), which colours ranges of text
// without changing the editor's DOM.
//
// Where a stretch of a block's text is on the screen, shared by what draws over the page: the find bar's
// matches and the marks an Ask leaves.

/** The DOM range for canonical text offsets `[startOffset, endOffset]` of a block, or null when it is not drawn. */
export function domRangeInBlock(
  blockEl: HTMLElement,
  startOffset: number,
  endOffset: number,
): Range | null {
  const input =
    blockEl.querySelector<HTMLElement>(
      '[contenteditable]:not([data-page-aside], [data-page-aside] *)',
    ) ?? blockEl
  // Map canonical block text offsets (which include `\n` between `<li>` items and `<br>`) to DOM text nodes.
  const segments: Array<{ node: Text; from: number; to: number }> = []
  let pos = 0

  const listItems = input.querySelectorAll(':scope > li')
  const walkContainer = (root: Node) => {
    const walk = (node: Node) => {
      if (node.nodeType === 3) {
        const t = node as Text
        const len = t.data.length
        if (len > 0) {
          segments.push({ node: t, from: pos, to: pos + len })
          pos += len
        }
        return
      }
      if (node.nodeType !== 1) return
      const el = node as HTMLElement
      if (
        el.getAttribute('contenteditable') === 'false' ||
        el.hasAttribute('data-page-aside')
      )
        return
      if (el.tagName === 'BR') {
        if (el.nextSibling !== null || el.parentNode !== root) pos += 1
        return
      }
      el.childNodes.forEach(walk)
    }
    root.childNodes.forEach(walk)
  }

  if (listItems.length > 0) {
    listItems.forEach((li, index) => {
      if (index > 0) pos += 1
      walkContainer(li)
    })
  } else {
    walkContainer(input)
  }

  const startSeg = segments.find(
    (s) => startOffset >= s.from && startOffset <= s.to,
  )
  const endSeg = segments.find((s) => endOffset >= s.from && endOffset <= s.to)
  if (!startSeg || !endSeg) return null

  const range = document.createRange()
  range.setStart(startSeg.node, startOffset - startSeg.from)
  range.setEnd(endSeg.node, endOffset - endSeg.from)
  return range
}

type Highlights = {
  set: (name: string, highlight: unknown) => void
  delete: (name: string) => void
}

const highlightRegistry = (): Highlights | null =>
  typeof CSS === 'undefined' ||
  !('highlights' in CSS) ||
  typeof globalThis.Highlight === 'undefined'
    ? null
    : (CSS as unknown as { highlights: Highlights }).highlights

/** Colours `ranges` under the highlight `name` (styled with `::highlight(name)`); none clears it. */
export function paintHighlight(name: string, ranges: readonly Range[]): void {
  const registry = highlightRegistry()
  if (!registry) return
  if (ranges.length === 0) registry.delete(name)
  else registry.set(name, new globalThis.Highlight(...ranges))
}
