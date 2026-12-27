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

// A character that needs U+FE0F for emoji presentation, or an extended
// pictograph with an optional skin-tone modifier.
const EMOJI_ATOM =
  '(?:(?=\\p{Extended_Pictographic}|\\p{Emoji})(?!\\p{Emoji_Presentation})[^0-9#*]\\uFE0F|\\p{Extended_Pictographic}\\p{Emoji_Modifier}?)'

// The three standard RGI subdivision flags (England, Scotland, Wales).
const SUBDIVISION_FLAG =
  '\\u{1F3F4}\\u{E0067}\\u{E0062}(?:\\u{E0065}\\u{E006E}\\u{E0067}|\\u{E0073}\\u{E0063}\\u{E0074}|\\u{E0077}\\u{E006C}\\u{E0073})\\u{E007F}'

// Group 1 matches sequences whose joiners, tags, or variation selectors are part
// of a visible glyph:
//   - keycaps ([0-9#*] with optional U+FE0F + U+20E3),
//   - the three standard subdivision flags,
//   - emoji atoms joined with U+200D (with U+FE0F only after characters that
//     need it),
//   - U+200C between letters of a joining script,
//   - U+200D directly after a virama.
// Branch 2 matches unseen, non-ASCII space, blank, control, bidi, surrogate,
// separator, and noncharacter code points (keeping \n and \t).
export const UNSEEN = new RegExp(
  `([0-9#*]\\uFE0F?\\u20E3|${SUBDIVISION_FLAG}|${EMOJI_ATOM}(?:\\u200D${EMOJI_ATOM})*|(?<=${JOINING_LETTER})\\u200C(?=${JOINING_LETTER})|(?<=${VIRAMA})\\u200D)|(?![\\n\\t])(?:(?! )\\p{Zs}|[\\p{Cc}\\p{Cf}\\p{Cs}\\p{Default_Ignorable_Code_Point}\\p{Noncharacter_Code_Point}\\p{Zl}\\p{Zp}\\u2800])`,
  'gu',
)

/** Maximum distinct styled marks per field before later tokens render as plain text. */
export const MAX_STYLED_MARKS = 200

export type VisibleTextPart = {
  kind: 'text' | 'code'
  text: string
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

/** Plain-string form of `visibleTextSegments`. */
export function visibleText(text: string): string {
  return visibleTextSegments(text)
    .map((part) => part.text)
    .join('')
}
