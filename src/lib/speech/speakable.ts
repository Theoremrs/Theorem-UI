// SOURCING: what a screen reader skips and what a person reading aloud skips: marks that are for the eye (Markdown's emphasis, headings, rules, table bars), and things nobody reads out (code, an address). Updated for CDF 1.3 (C13-11) to describe Mermaid diagrams structurally instead of calling them "A block of code." Complete queued replies use `./projection`'s `buildSpokenProjection` without truncating at 4,000 characters.

import { describeMermaidDiagram } from './mermaid-describe'
import type { CodeSpeechPolicy, DiagramSpeechPolicy } from './projection'

/** Legacy single-shot spoken cap; queued narration uses `buildSpokenProjection` without truncation. */
export const SPOKEN_LIMIT = 4_000

export interface SpeakableOptions {
  /** Maximum characters to return. Defaults to `SPOKEN_LIMIT` for legacy callers; pass `Infinity` for unbounded text. */
  maxChars?: number
  diagramPolicy?: DiagramSpeechPolicy
  codePolicy?: CodeSpeechPolicy
}

/**
 * A reply as it would be read aloud: its words, without the marks that are
 * only for the eye. Mermaid blocks are described structurally; code blocks
 * are named and not read; a link is its words; a list item is a sentence.
 */
export function speakable(
  markdown: string,
  options?: SpeakableOptions,
): string {
  const diagramPolicy = options?.diagramPolicy ?? 'explain'
  const codePolicy = options?.codePolicy ?? 'summarize'
  const maxChars = options?.maxChars ?? SPOKEN_LIMIT

  let text = markdown
    // Fenced code blocks: Mermaid diagrams are structurally explained (or skipped);
    // other fenced code is named (or read if codePolicy === 'read').
    .replace(
      /(^|\n)(```|~~~)([^\n]*)\n([\s\S]*?)(\n\2[^\n]*|$)/g,
      (_match, lead: string, _fence: string, info: string, body: string) => {
        const lang = info.trim().split(/\s+/)[0]?.toLowerCase() ?? ''
        if (lang === 'mermaid') {
          if (diagramPolicy === 'skip') return `${lead}`
          const described = describeMermaidDiagram(body).spokenText.trim()
          return described ? `${lead}${described}\n` : `${lead}`
        }
        if (codePolicy === 'read') {
          return `${lead}${body.trim()}\n`
        }
        return `${lead}A block of code.\n`
      },
    )
    // Hidden marks and markup.
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/?[a-zA-Z][^>\n]*>/g, ' ')
    // An image is its description; a link is its words.
    .replace(/!\[([^\]]*)\]\([^)\n]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)\n]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')
    // A bare address is said to be one; the full stop after it is the sentence's.
    .replace(/https?:\/\/[^\s)>\]]*[^\s)>\].,;:!?'"]/g, 'a link')
    // Inline code is its words.
    .replace(/`([^`\n]+)`/g, '$1')
    // A table's rule goes; its bars become pauses.
    .replace(/^[ \t]*\|?[ \t:|-]*-{3,}[ \t:|-]*$/gm, '')
    .replace(/[ \t]*\|[ \t]*/g, ', ')
    // Headings, quotes, rules, list marks.
    .replace(/^[ \t]{0,3}#{1,6}[ \t]+(.*?)[ \t#]*$/gm, '$1.')
    .replace(/^[ \t]*>[ \t]?/gm, '')
    .replace(/^[ \t]*([-*_])([ \t]*\1){2,}[ \t]*$/gm, '')
    .replace(
      /^[ \t]*(?:[-*+]|\d{1,3}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?(.*)$/gm,
      '$1.',
    )
    // Emphasis.
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '$2')
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?!\w)/g, '$1$2')
    .replace(/(^|[^\w_])_(?=\S)([^_\n]*?\S)_(?!\w)/g, '$1$2')
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '$1')
    // What the replacements left doubled.
    .replace(/^[ \t]*,[ \t]*/gm, '')
    .replace(/,[ \t]*$/gm, '')
    .replace(/([.!?:;,])[ \t]*\.(?=\s|$)/g, '$1')
    .replace(/[ \t]+/g, ' ')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim()

  if (Number.isFinite(maxChars) && text.length > maxChars) {
    const cut = text.slice(0, maxChars)
    const end = Math.max(
      cut.lastIndexOf('. '),
      cut.lastIndexOf('.\n'),
      cut.lastIndexOf('? '),
      cut.lastIndexOf('! '),
    )
    text = end > maxChars / 2 ? cut.slice(0, end + 1) : cut
  }
  return text
}
