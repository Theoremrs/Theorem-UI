// Shared visible-text rendering for approval surfaces: any character that draws
// as nothing, draws as a blank other than an ordinary space, or reorders text is
// spelled out as ⟨U+XXXX⟩ unless it is part of a sequence that draws visibly.
// Right-to-left and left-to-right marks (U+200E, U+200F) stay spelled out, and
// carriage returns (U+000D) stay spelled out so CRLF cannot disguise itself as LF.

const VIRAMA = '[\u094D\u09CD\u0A4D\u0ACD\u0B4D\u0BCD\u0C4D\u0CCD\u0D4D\u0DCA]'

const JOINING_LETTER =
  '[\\p{L}&&[\\p{sc=Arabic}\\p{sc=Syriac}\\p{sc=Nko}\\p{sc=Mandaic}\\p{sc=Mongolian}\\p{sc=Adlam}\\p{sc=Hanifi_Rohingya}]]'

// Group 1 matches sequences whose joiners, tags, or variation selectors are part
// of a visible glyph:
//   - RGI emoji sequences (keycaps, the three standard subdivision flags, ZWJ
//     emoji sequences, and U+FE0F only after characters that need it),
//   - U+200C between letters of a joining script,
//   - U+200D directly after a virama.
// Everything else matching the second branch is spelled out as ⟨U+XXXX⟩.
const UNSEEN = new RegExp(
  `(\\p{RGI_Emoji}|(?<=${JOINING_LETTER})\\u200C(?=${JOINING_LETTER})|(?<=${VIRAMA})\\u200D)|(?![\\n\\t])[\\p{Cc}\\p{Cf}\\p{Cs}\\p{Default_Ignorable_Code_Point}\\p{Noncharacter_Code_Point}\\p{Zl}\\p{Zp}[\\p{Zs}-- ]\\u2800]`,
  'gv',
)

export type VisibleTextPart = {
  kind: 'text' | 'code'
  text: string
}

/**
 * Splits untrusted text into plain text runs and spelled-out character codes so
 * surfaces can style escaped tokens apart from literal `⟨U+XXXX⟩` text.
 */
export function visibleTextSegments(text: string): VisibleTextPart[] {
  const parts: VisibleTextPart[] = []
  let cursor = 0
  for (const match of text.matchAll(UNSEEN)) {
    if (match[1]) continue
    const index = match.index
    if (index > cursor) {
      parts.push({ kind: 'text', text: text.slice(cursor, index) })
    }
    const code = match[0]
      .codePointAt(0)!
      .toString(16)
      .toUpperCase()
      .padStart(4, '0')
    parts.push({ kind: 'code', text: `⟨U+${code}⟩` })
    cursor = index + match[0].length
  }
  if (cursor < text.length) {
    parts.push({ kind: 'text', text: text.slice(cursor) })
  }
  return parts
}

/** Plain-string form of `visibleTextSegments`. */
export function visibleText(text: string): string {
  return visibleTextSegments(text)
    .map((part) => part.text)
    .join('')
}
