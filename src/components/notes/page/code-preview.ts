// SOURCING: `@theorem/automerge-editorjs`'s `CodePreview` (the page code tool's preview hook), the app's
// Mermaid renderer (`renderMermaidSvg`, beautiful-mermaid loaded on first use), and the platform's
// `DOMParser` for SVG, and KaTeX (loaded on first use; its stylesheet is the note excerpt's).
//
// A diagram (a `mermaid` block, or a `code` block in that language) and a formula (a `math` block) are
// their source: the text stays the block's editable code, and what it draws is shown beside it.

import type { CodePreview } from '@theorem/automerge-editorjs'
import { renderMermaidSvg, withoutImportRules } from '@/components/assistant-ui/elements/mermaid-diagram'

export const MERMAID = 'mermaid'

const SVG_NS = 'http://www.w3.org/2000/svg'

/**
 * SVG elements taken out whole: script, embedded HTML, and animation (which can set an attribute, such as an
 * `href`, after this has checked it). An element of any other namespace (`<h:iframe>`, `<h:meta>` in XHTML) is
 * taken out before this is asked: every SVG element that fetches does so through `href` or a CSS `url()`.
 */
const DROPPED = new Set(['script', 'foreignobject', 'animate', 'set', 'animatemotion', 'animatetransform', 'discard'])

/** A CSS `url(...)` that does not point inside the diagram (`url(#arrowhead)` does). */
const OUTSIDE_URL = /url\(\s*(?!['"]?#)[^)]*\)/gi
/** CSS this cannot read for certain: an escape (`@\69mport`, `u\72l(`) or another way to fetch. */
const UNREADABLE_CSS = /\\|image-set\(|\bsrc\(/i

/**
 * `css` without `@import` (the renderer's web font, fetched from a third party on every view) and outside
 * `url()`, or null when it cannot be read for certain. Also applied to every attribute value, so an attribute
 * that would change is dropped: one holding a backslash or the text `url(` goes too, even an `aria-label`
 * (closed rather than open).
 */
function cleanCss(css: string): string | null {
  if (UNREADABLE_CSS.test(css)) return null
  // `@import` first: its quoted URL may hold `;` and `)`.
  const rest = withoutImportRules(css)
  // An `@import` the rule did not take (unquoted, odd spacing) is refused rather than half-removed.
  return /@import/i.test(rest) ? null : rest.replace(OUTSIDE_URL, 'none')
}

/**
 * SVG markup as a node, holding only what draws inside the diagram: no script, embedded HTML, animation or
 * event handler, links only to the diagram's own ids (`#...`), and CSS without `@import` or outside `url()`,
 * so a view of the diagram neither runs anything nor fetches anything. The renderer escapes the diagram's
 * text; this holds on its own should that ever fail.
 */
export function svgNode(markup: string): Element | null {
  const parsed = new DOMParser().parseFromString(markup, 'image/svg+xml')
  const root = parsed.documentElement
  if (root.namespaceURI !== SVG_NS || root.localName !== 'svg') return null
  for (const element of [root, ...root.querySelectorAll('*')]) {
    if (element.namespaceURI !== SVG_NS || DROPPED.has(element.localName.toLowerCase())) {
      element.remove()
      continue
    }
    if (element.localName === 'style') {
      const css = cleanCss(element.textContent)
      if (css === null) {
        element.remove()
        continue
      }
      element.textContent = css
    }
    for (const attribute of [...element.attributes]) {
      const name = attribute.name.toLowerCase()
      const link = name === 'href' || name.endsWith(':href')
      if (
        name.startsWith('on') ||
        (link && !attribute.value.startsWith('#')) ||
        cleanCss(attribute.value) !== attribute.value
      ) {
        element.removeAttribute(attribute.name)
      }
    }
  }
  return document.importNode(root, true)
}

/** Draws a Mermaid diagram beside a `mermaid` block; any other language shows nothing. */
export function mermaidPreview(
  render: (code: string) => Promise<string> = renderMermaidSvg,
): CodePreview {
  return sourcePreview({
    language: MERMAID,
    className: 'page-code-preview--diagram',
    failure: 'This diagram could not be drawn',
    draw: async (code) => svgNode(await render(code)),
  })
}

/** Draws a formula beside a `math` block. KaTeX escapes what it draws, and runs no command that links out. */
export function mathPreview(): CodePreview {
  return sourcePreview({
    language: 'math',
    className: 'page-code-preview--formula',
    failure: 'This formula could not be drawn',
    draw: async (source) => {
      const { default: katex } = await import('katex')
      const formula = document.createElement('div')
      katex.render(source, formula, { displayMode: true, trust: false })
      return formula
    },
  })
}

function sourcePreview({
  language: drawn,
  className,
  failure,
  draw,
}: {
  language: string
  className: string
  failure: string
  /** The drawing, or null when the source draws nothing that may be shown. */
  draw: (source: string) => Promise<Element | null>
}): CodePreview {
  // Which draw of each box is current: an older render that finishes late is dropped.
  const asks = new WeakMap<HTMLElement, number>()
  return (language, text, into) => {
    const ask = (asks.get(into) ?? 0) + 1
    asks.set(into, ask)
    if (language !== drawn || text.trim() === '') {
      into.replaceChildren()
      into.hidden = true
      return
    }
    into.hidden = false
    into.classList.add(className)
    draw(text).then(
      (node) => {
        if (asks.get(into) !== ask) return
        if (node === null) into.textContent = `${failure}.`
        else into.replaceChildren(node)
      },
      (error: unknown) => {
        if (asks.get(into) !== ask) return
        into.textContent = `${failure}: ${
          error instanceof Error ? error.message : String(error)
        }`
      },
    )
  }
}
