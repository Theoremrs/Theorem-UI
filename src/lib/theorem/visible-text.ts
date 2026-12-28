// Shared visible-text rendering for approval surfaces: any character that draws
// as nothing, draws as a blank other than an ordinary ASCII space, or reorders
// text is spelled out as ⟨U+XXXX⟩ unless it is part of a sequence that draws
// visibly. Right-to-left and left-to-right marks (U+200E, U+200F) stay spelled
// out, and carriage returns (U+000D) stay spelled out so CRLF cannot disguise
// itself as LF.
//
// Uses only the ES2018 `u` flag (never `v`), so every browser in the app's
// build target (Chrome/Edge 111+, Firefox 114+, Safari/iOS 16.4+) parses it.

const VIRAMA = '[\u094D\u09CD\u0A4D\u0ACD\u0B4D\u0BCD\u0C4D\u0CCD\u0D4D\u0DCA]'

const JOINING_LETTER =
  '(?=\\p{L})[\\p{sc=Arabic}\\p{sc=Syriac}\\p{sc=Nko}\\p{sc=Mandaic}\\p{sc=Mongolian}\\p{sc=Adlam}\\p{sc=Hanifi_Rohingya}]'

// An assigned character that needs U+FE0F for emoji presentation, or an
// assigned extended pictograph with an optional skin-tone modifier.
// `(?!\p{Cn})` prevents unassigned Extended_Pictographic code points from
// hiding a trailing U+FE0F or U+200D.
const EMOJI_ATOM =
  '(?:(?!\\p{Cn})(?=\\p{Extended_Pictographic}|\\p{Emoji})(?!\\p{Emoji_Presentation})[^0-9#*]\\uFE0F|(?!\\p{Cn})\\p{Extended_Pictographic}\\p{Emoji_Modifier}?)'

// The three standard RGI subdivision flags (England, Scotland, Wales).
const SUBDIVISION_FLAG =
  '\\u{1F3F4}\\u{E0067}\\u{E0062}(?:\\u{E0065}\\u{E006E}\\u{E0067}|\\u{E0073}\\u{E0063}\\u{E0074}|\\u{E0077}\\u{E006C}\\u{E0073})\\u{E007F}'

// Group 1 matches sequences whose joiners, tags, or variation selectors are part
// of a visible glyph:
//   - keycaps ([0-9#*] with optional U+FE0F + U+20E3),
//   - the three standard subdivision flags,
//   - emoji atoms joined with U+200D (with U+FE0F only after assigned
//     characters that need it),
//   - U+200C between letters of a joining script,
//   - U+200D directly after a virama.
// Branch 2 matches unseen, non-ASCII space, blank, control, bidi, surrogate,
// separator, and noncharacter code points (keeping \n and \t).
const UNSEEN = new RegExp(
  `([0-9#*]\\uFE0F?\\u20E3|${SUBDIVISION_FLAG}|${EMOJI_ATOM}(?:\\u200D${EMOJI_ATOM})*|(?<=${JOINING_LETTER})\\u200C(?=${JOINING_LETTER})|(?<=${VIRAMA})\\u200D)|(?![\\n\\t])(?:(?! )\\p{Zs}|[\\p{Cc}\\p{Cf}\\p{Cs}\\p{Default_Ignorable_Code_Point}\\p{Noncharacter_Code_Point}\\p{Zl}\\p{Zp}\\u2800])`,
  'gu',
)

/** Regex flags of the internal visible-text matcher (never includes `v`). */
export const UNSEEN_FLAGS = UNSEEN.flags

/** Maximum distinct styled marks per field before later tokens render as plain text. */
export const MAX_STYLED_MARKS = 200

/** Up to 16 KB of rendered text stays in one uncut inline piece. */
export const SHORT_TEXT_LIMIT = 16_384

/** Only a single logical line longer than 64 KB is cut mid-line. */
export const LONG_LINE_LIMIT = 65_536

/** Piece size once a single logical line exceeds `LONG_LINE_LIMIT`. */
const LONG_LINE_CHUNK = 16_384

const CODE_MARK_RE = /^⟨U\+[0-9A-F]{4,6}(?: ×\d+)?⟩/

const graphemeSegmenter =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : undefined

/** Yield drawn grapheme clusters lazily using the shared segmenter. */
export function* eachGraphemeCluster(text: string): IterableIterator<string> {
  if (graphemeSegmenter) {
    for (const entry of graphemeSegmenter.segment(text)) {
      yield entry.segment
    }
    return
  }
  for (const cp of text) yield cp
}

/** Split text into drawn grapheme clusters using the shared segmenter. */
export function graphemeClusters(text: string): string[] {
  return Array.from(eachGraphemeCluster(text))
}

export type VisibleTextPart = {
  kind: 'text' | 'code'
  text: string
}

export type VisibleTextBlock = {
  parts: VisibleTextPart[]
  /** True only when this block ends at a mid-line cut of a > 64 KB line. */
  continuesToNext: boolean
}

function formatCode(codePoint: number, count: number): string {
  const hex = codePoint.toString(16).toUpperCase().padStart(4, '0')
  return count > 1 ? `⟨U+${hex} ×${count}⟩` : `⟨U+${hex}⟩`
}

/**
 * Splits untrusted text into plain text runs and styled character-code marks.
 * Consecutive identical unseen characters coalesce into one mark (e.g.
 * `⟨U+200B ×349525⟩`). At most `maxStyledMarks` (default 200) marks get their
 * own styled `kind: 'code'` entry; later ones emit the exact same code text
 * merged into plain `'text'` runs so nothing is dropped and DOM size stays
 * bounded.
 */
export function visibleTextSegments(
  text: string,
  maxStyledMarks: number = MAX_STYLED_MARKS,
): VisibleTextPart[] {
  const parts: VisibleTextPart[] = []
  let plainChunks: string[] = []
  let cursor = 0
  let styledCount = 0

  const flushPlain = () => {
    if (plainChunks.length === 0) return
    parts.push({
      kind: 'text',
      text: plainChunks.length === 1 ? plainChunks[0]! : plainChunks.join(''),
    })
    plainChunks = []
  }

  UNSEEN.lastIndex = 0
  try {
    let match: RegExpExecArray | null
    while ((match = UNSEEN.exec(text)) !== null) {
      if (match[1]) continue
      const index = match.index
      if (index > cursor) {
        plainChunks.push(text.slice(cursor, index))
      }
      const codePoint = match[0].codePointAt(0)!
      const step = match[0].length
      let end = index + step
      let count = 1
      while (end < text.length && text.codePointAt(end) === codePoint) {
        end += step
        count += 1
      }
      UNSEEN.lastIndex = end
      const token = formatCode(codePoint, count)
      if (styledCount < maxStyledMarks) {
        flushPlain()
        parts.push({ kind: 'code', text: token })
        styledCount += 1
      } else {
        plainChunks.push(token)
      }
      cursor = end
    }
  } finally {
    UNSEEN.lastIndex = 0
  }

  if (cursor < text.length) {
    plainChunks.push(text.slice(cursor))
  }
  flushPlain()
  return parts
}

/**
 * Picks a cut offset at or just past `target` inside `text[pos..segEnd)` that
 * never splits a `⟨U+…⟩` code mark and never splits a Unicode grapheme cluster
 * (using `Intl.Segmenter.prototype.segment().containing(index)`).
 */
function safeCutIndex(
  text: string,
  pos: number,
  target: number,
  segEnd: number,
  getSegments: () => Intl.Segments | undefined,
): number {
  let idx = target

  // 1. Never cut strictly inside a `⟨U+…⟩` mark (max ~24 UTF-16 units).
  const scanBack = Math.max(pos, idx - 32)
  for (let i = idx - 1; i >= scanBack; i -= 1) {
    const ch = text[i]
    if (ch === '⟩' || ch === '\n') break
    if (ch === '⟨') {
      const m = CODE_MARK_RE.exec(text.slice(i, Math.min(segEnd, i + 32)))
      if (m && i + m[0].length > idx) {
        idx = i + m[0].length
      }
      break
    }
  }
  if (idx >= segEnd) return segEnd

  // 2. Never cut inside a grapheme cluster (surrogate pair, combining mark,
  //    ZWJ emoji, regional indicator, etc.).
  const segments = getSegments()
  if (segments) {
    const hit = segments.containing(idx)
    if (hit && hit.index < idx) {
      idx = hit.index + hit.segment.length
    }
  } else {
    const code = text.charCodeAt(idx)
    if (code >= 0xdc00 && code <= 0xdfff) {
      idx += 1
    }
  }

  return Math.min(idx, segEnd)
}

/**
 * Groups `visibleTextSegments(text)` into layout blocks using one unified path:
 * - Rendered text up to `SHORT_TEXT_LIMIT` (16 KB) stays in a single uncut block.
 * - Longer text cuts only at existing `\n` boundaries (once a block reaches
 *   16 KB), replacing that single `\n` with the block boundary so visual line
 *   breaks and `Selection.toString()` copy stay exact.
 * - Only when a single logical line exceeds `LONG_LINE_LIMIT` (64 KB) is it cut
 *   mid-line (between graphemes via `Intl.Segmenter … .containing(index)` and
 *   never inside a `⟨U+…⟩` mark), setting `continuesToNext: true` so the UI
 *   draws a dim, non-selectable `⟨line continues⟩` indicator.
 * - Spilled-over plain text past `MAX_STYLED_MARKS` follows the exact same path.
 */
export function visibleTextBlocks(
  text: string,
  maxStyledMarks: number = MAX_STYLED_MARKS,
): VisibleTextBlock[] {
  const parts = visibleTextSegments(text, maxStyledMarks)
  if (parts.length === 0) return []

  let totalLength = 0
  for (const part of parts) {
    totalLength += part.text.length
  }
  if (totalLength <= SHORT_TEXT_LIMIT) {
    return [{ parts, continuesToNext: false }]
  }

  const blocks: VisibleTextBlock[] = []
  let currentBlock: VisibleTextPart[] = []
  let currentBlockLen = 0
  let currentLineLen = 0

  const flushBlock = (continuesToNext: boolean) => {
    blocks.push({ parts: currentBlock, continuesToNext })
    currentBlock = []
    currentBlockLen = 0
    currentLineLen = 0
  }

  for (let partIndex = 0; partIndex < parts.length; partIndex += 1) {
    const part = parts[partIndex]!
    if (part.kind === 'code') {
      if (
        currentLineLen > 0 &&
        currentLineLen + part.text.length > LONG_LINE_LIMIT
      ) {
        flushBlock(true)
      }
      currentBlock.push(part)
      currentBlockLen += part.text.length
      currentLineLen += part.text.length
      continue
    }

    const s = part.text
    let segmentsCache: Intl.Segments | undefined
    const getSegments = () => {
      if (!segmentsCache && graphemeSegmenter) {
        segmentsCache = graphemeSegmenter.segment(s)
      }
      return segmentsCache
    }

    let sliceStart = 0
    let pos = 0

    while (pos < s.length) {
      const nl = s.indexOf('\n', pos)
      const segEnd = nl === -1 ? s.length : nl

      // Only cut mid-line when this single logical line exceeds 64 KB.
      if (currentLineLen + (segEnd - pos) > LONG_LINE_LIMIT) {
        while (currentLineLen + (segEnd - pos) > LONG_LINE_CHUNK) {
          const target = pos + Math.max(1, LONG_LINE_CHUNK - currentLineLen)
          const cut = safeCutIndex(s, pos, target, segEnd, getSegments)
          if (cut >= segEnd) break
          if (cut > sliceStart) {
            currentBlock.push({ kind: 'text', text: s.slice(sliceStart, cut) })
          }
          flushBlock(true)
          pos = cut
          sliceStart = cut
        }
      }

      const remainingSegLen = segEnd - pos
      currentBlockLen += remainingSegLen
      currentLineLen += remainingSegLen

      if (nl === -1) {
        pos = s.length
      } else {
        const hasMore = nl + 1 < s.length || partIndex + 1 < parts.length
        // Require `currentLineLen > 0` so a cut never leaves a trailing `\n` at
        // the end of a block (which Blink collapses during Selection.toString).
        if (
          hasMore &&
          currentBlockLen >= SHORT_TEXT_LIMIT &&
          currentLineLen > 0
        ) {
          if (nl > sliceStart) {
            currentBlock.push({ kind: 'text', text: s.slice(sliceStart, nl) })
          }
          flushBlock(false)
          pos = nl + 1
          sliceStart = nl + 1
        } else {
          currentBlockLen += 1
          currentLineLen = 0
          pos = nl + 1
        }
      }
    }

    if (sliceStart < s.length) {
      currentBlock.push({
        kind: 'text',
        text: sliceStart === 0 ? s : s.slice(sliceStart),
      })
    }
  }

  if (currentBlock.length > 0) {
    flushBlock(false)
  }
  return blocks
}

/** Plain-string form of `visibleTextSegments`. */
export function visibleText(text: string): string {
  return visibleTextSegments(text)
    .map((part) => part.text)
    .join('')
}

/** The server gives a word this long, with no space, a place to wrap. */
const WRAP_AFTER = 40

/**
 * An approval summary without the server's own wrap points: a zero-width space
 * after exactly 40 characters with no space, and not before a space or line
 * break. The card wraps long words itself, so they would only read as
 * characters hidden in the request. Any other zero-width space stays, to be
 * spelled out. For the summary only; the server puts wrap points nowhere else.
 */
export function withoutWrapPoints(text: string): string {
  if (!text.includes('\u200B')) return text
  const characters = Array.from(text)
  let word = 0
  return characters
    .filter((character, index) => {
      const next = characters[index + 1]
      if (
        character === '\u200B' &&
        word === WRAP_AFTER &&
        next !== undefined &&
        next !== ' ' &&
        next !== '\n'
      ) {
        word = 0
        return false
      }
      word = character === ' ' || character === '\n' ? 0 : word + 1
      return true
    })
    .join('')
}
