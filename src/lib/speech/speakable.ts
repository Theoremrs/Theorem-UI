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

// A reply can put thousands of characters on one line, and a pattern that
// looks ahead again from every one of them holds the page for seconds. So each
// step below reads a run of characters a fixed number of times, and the two
// helpers here stand where a single pattern could not.

/**
 * Where `pattern` next matches at or after a position, or the end of the text.
 * For questions asked only ever further on: the last answer is kept while it is
 * still ahead, so all of them together read the text once.
 */
function finder(text: string, pattern: RegExp): (from: number) => number {
  let at = -1
  return (from) => {
    if (at < from) {
      pattern.lastIndex = from
      at = pattern.exec(text)?.index ?? text.length
    }
    return at
  }
}

/**
 * The words of each `[words](address)` or `[words][name]`, without the rest.
 * `open` is what starts one, `tail` the bracket after its words, and `stop`
 * finds what ends the tail: its closing bracket, or what forbids it.
 */
function linkWords(
  text: string,
  { open, tail, stop }: { open: '![' | '['; tail: '(' | '['; stop: RegExp },
): string {
  const starts = finder(text, open === '[' ? /\[/g : /!\[/g)
  const brackets = finder(text, /\]/g)
  const stops = finder(text, stop)
  const closing = tail === '(' ? ')' : ']'
  let kept = ''
  let copied = 0
  let from = 0
  for (let end = brackets(0); end < text.length; end = brackets(from)) {
    // The words hold no `]`, so they start at the first opening since the last.
    const start = starts(from)
    const words = start + open.length
    from = end + 1
    // A link needs words; a picture's description may be empty.
    if (words > end || (words === end && open === '[')) continue
    if (text[end + 1] !== tail) continue
    const last = stops(end + 2)
    if (text[last] !== closing) continue
    kept += text.slice(copied, start) + text.slice(words, end)
    copied = from = last + 1
  }
  return kept + text.slice(copied)
}

/**
 * The words between a mark and the next one that closes it: `**so**` is `so`.
 * `openings` finds either mark, and `closings` has for each the pattern of its
 * last word's end and the mark again. A mark that nothing closes is left.
 */
function unwrap(
  text: string,
  openings: RegExp,
  closings: Record<string, RegExp>,
): string {
  const starts = finder(text, openings)
  const ends = new Map(
    Object.entries(closings).map(([mark, close]) => [
      mark,
      finder(text, close),
    ]),
  )
  let kept = ''
  let copied = 0
  let start = starts(0)
  while (start < text.length) {
    const mark = text.slice(start, start + 2)
    const words = start + 2
    // Where the closing mark begins, past at least one character of words.
    const close = /\S/.test(text[words] ?? '')
      ? ends.get(mark)!(words) + 1
      : text.length
    if (close < text.length) {
      kept += text.slice(copied, start) + text.slice(words, close)
      copied = close + 2
      start = starts(copied)
    } else start = starts(start + 1)
  }
  return kept + text.slice(copied)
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
    // Hidden marks and markup. One left open is taken to where it could have
    // closed and put back, so that is not looked for again from inside it.
    .replace(/<!--[\s\S]*?(?:(-->)|$)/g, (all, closed) => (closed ? ' ' : all))
    .replace(/<\/?[a-zA-Z][^>\n]*(>)?/g, (all, closed) => (closed ? ' ' : all))
  // An image is its description; a link is its words.
  text = linkWords(text, { open: '![', tail: '(', stop: /[)\n]/g })
  text = linkWords(text, { open: '[', tail: '(', stop: /[)\n]/g })
  text = linkWords(text, { open: '[', tail: '[', stop: /\]/g })
  text = text
    // A bare address is said to be one; the full stop after it is the sentence's.
    .replace(/https?:\/\/[^\s)>\]]*[^\s)>\].,;:!?'"]/g, 'a link')
    // Inline code is its words.
    .replace(/`([^`\n]+)`/g, '$1')
    // A table's rule goes; its bars become pauses. A rule is a line of these
    // marks alone, three dashes together somewhere in it.
    .replace(/^[ \t:|-]+$/gm, (line) => (line.includes('---') ? '' : line))
    // A run of space with no bar in it is taken whole and put back.
    .replace(/[ \t]*\|[ \t]*|[ \t]+/g, (run) =>
      run.includes('|') ? ', ' : run,
    )
    // Headings, quotes, rules, list marks.
    .replace(/^[ \t]{0,3}#{1,6}[ \t]+(.*)$/gm, (_, title: string) => {
      let end = title.length
      while (end > 0 && ' \t#'.includes(title.charAt(end - 1))) end -= 1
      return `${title.slice(0, end)}.`
    })
    .replace(/^[ \t]*>[ \t]?/gm, '')
    .replace(/^[ \t]*([-*_])([ \t]*\1){2,}[ \t]*$/gm, '')
    .replace(
      /^[ \t]*(?:[-*+]|\d{1,3}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?(.*)$/gm,
      '$1.',
    )
  // Emphasis.
  text = unwrap(text, /\*\*|__/g, { '**': /\S\*\*/g, __: /\S__/g })
  text = text
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?!\w)/g, '$1$2')
    .replace(/(^|[^\w_])_(?=\S)([^_\n]*?\S)_(?!\w)/g, '$1$2')
  text = unwrap(text, /~~/g, { '~~': /\S~~/g })
  text = text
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
