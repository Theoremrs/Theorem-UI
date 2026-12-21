// SOURCING: the Markdown handler's splitFrontmatter (where properties end) for the head; the rest is this file's own, since none found for it. reveal.js's own Markdown plugin splits on a separator regex and renders through marked, but it keeps no source offsets, and an edit made on a slide has to land back in the note at the slide's own place. The scan is small: it follows fenced code (so a `## ` or `---` inside a fence splits nothing) and frontmatter.

import { splitFrontmatter } from '@/components/handlers/markdown/frontmatter'

/** One slide: its Markdown, and where that Markdown sits in the note. */
export type Slide = {
  markdown: string
  /** The slide's first heading, if its text opens with one. */
  heading?: string
  /** A page's slide: the id of its first block, which keeps it the same slide as the slides around it change. */
  anchor?: string
  /** `note.slice(from, to)` is `markdown`, so an edit replaces exactly that. */
  from: number
  to: number
}

const FENCE = /^\s{0,3}(`{3,}|~{3,})/
const DIVIDER = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/
const H2 = /^## /

/**
 * A note as slides: split before every H2 and at every divider (`---`, `***`,
 * `___`). What comes before the first H2 is the first slide. Frontmatter is
 * not a slide, and a slide with nothing in it is dropped.
 */
export function splitSlides(note: string): Slide[] {
  const slides: Slide[] = []
  // The properties above the first line are not a slide.
  const { head, body } = splitFrontmatter(note)
  const lines = body.split('\n')
  let offset = head.length
  let from = offset
  let fence: string | undefined

  const push = (start: number, end: number) => {
    const raw = note.slice(start, end)
    const text = raw.trimEnd()
    if (!text.trim()) return
    const lead = raw.length - raw.trimStart().length
    const first = raw.trimStart().split('\n', 1)[0] ?? ''
    slides.push({
      markdown: text.slice(lead),
      heading: /^#{1,6} /.test(first)
        ? first.replace(/^#+ /, '').trim()
        : undefined,
      from: start + lead,
      to: start + text.length,
    })
  }

  for (const line of lines) {
    const lineEnd = offset + line.length + 1
    const marker = FENCE.exec(line)?.[1]
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length)
        fence = undefined
    } else if (marker) {
      fence = marker
    } else if (DIVIDER.test(line)) {
      push(from, offset)
      from = lineEnd
    } else if (H2.test(line)) {
      push(from, offset)
      from = offset
    }
    offset = lineEnd
  }
  push(from, note.length)
  return slides
}

/** The note with slide `index`'s Markdown replaced by `markdown`. */
export function replaceSlide(note: string, index: number, markdown: string) {
  const slide = splitSlides(note)[index]
  return slide
    ? note.slice(0, slide.from) + markdown + note.slice(slide.to)
    : note
}
