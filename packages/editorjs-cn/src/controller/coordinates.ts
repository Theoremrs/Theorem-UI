/**
 * Explicit coordinate conversions (spec §3.2).
 *
 * The DOM and the controller boundary count UTF-16 code units. Owners may count
 * something else (the Automerge page substrate counts UTF-8 bytes), so an
 * adapter converts at its seam with these helpers and refuses offsets that do
 * not land on a boundary instead of rounding them somewhere plausible.
 */

export type OffsetCheck =
  { readonly ok: true } | { readonly ok: false; readonly reason: string }

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff
const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff

/** A UTF-16 offset that does not split a surrogate pair. */
export function isUtf16Boundary(text: string, offset: number): boolean {
  if (!Number.isInteger(offset) || offset < 0 || offset > text.length) {
    return false
  }
  if (offset === 0 || offset === text.length) return true
  return !(
    isHighSurrogate(text.charCodeAt(offset - 1)) &&
    isLowSurrogate(text.charCodeAt(offset))
  )
}

let segmenter: Intl.Segmenter | null | undefined

function graphemeSegmenter(): Intl.Segmenter | null {
  if (segmenter === undefined) {
    segmenter =
      typeof Intl !== 'undefined' && 'Segmenter' in Intl
        ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
        : null
  }
  return segmenter
}

/**
 * A UTF-16 offset between two user-perceived characters.
 *
 * Emoji sequences, flags and combining marks are single graphemes: a caret or
 * mark boundary inside one is refused. Without `Intl.Segmenter` this falls back
 * to the surrogate-pair check.
 */
export function isGraphemeBoundary(text: string, offset: number): boolean {
  if (!isUtf16Boundary(text, offset)) return false
  if (offset === 0 || offset === text.length) return true
  const segments = graphemeSegmenter()
  if (segments === null) return true
  for (const { index } of segments.segment(text)) {
    if (index === offset) return true
    if (index > offset) return false
  }
  return false
}

export function checkOffset(text: string, offset: number): OffsetCheck {
  if (!Number.isInteger(offset)) {
    return { ok: false, reason: `offset ${offset} is not an integer` }
  }
  if (offset < 0 || offset > text.length) {
    return {
      ok: false,
      reason: `offset ${offset} is outside 0..${text.length}`,
    }
  }
  if (!isGraphemeBoundary(text, offset)) {
    return {
      ok: false,
      reason: `offset ${offset} splits a character`,
    }
  }
  return { ok: true }
}

function utf8Length(codePoint: number): number {
  if (codePoint < 0x80) return 1
  if (codePoint < 0x800) return 2
  if (codePoint < 0x10000) return 3
  return 4
}

/** UTF-16 code-unit offset to UTF-8 byte offset. Throws on a split surrogate. */
export function utf16ToUtf8(text: string, offset: number): number {
  if (!isUtf16Boundary(text, offset)) {
    throw new RangeError(`UTF-16 offset ${offset} is not a boundary`)
  }
  let bytes = 0
  let index = 0
  while (index < offset) {
    const codePoint = text.codePointAt(index)!
    bytes += utf8Length(codePoint)
    index += codePoint > 0xffff ? 2 : 1
  }
  return bytes
}

/** UTF-8 byte offset to UTF-16 code-unit offset. Throws inside a character. */
export function utf8ToUtf16(text: string, byteOffset: number): number {
  if (!Number.isInteger(byteOffset) || byteOffset < 0) {
    throw new RangeError(`UTF-8 offset ${byteOffset} is invalid`)
  }
  let bytes = 0
  let index = 0
  while (bytes < byteOffset) {
    if (index >= text.length) {
      throw new RangeError(`UTF-8 offset ${byteOffset} is past the end`)
    }
    const codePoint = text.codePointAt(index)!
    bytes += utf8Length(codePoint)
    index += codePoint > 0xffff ? 2 : 1
  }
  if (bytes !== byteOffset) {
    throw new RangeError(`UTF-8 offset ${byteOffset} splits a character`)
  }
  return index
}

/**
 * A short, stable fingerprint of block text (FNV-1a over code units).
 *
 * Used as a target's `basis`: equal fingerprints mean the anchors still measure
 * the same text. It is not a security hash.
 */
export function fingerprint(text: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return `${text.length}:${(hash >>> 0).toString(36)}`
}
