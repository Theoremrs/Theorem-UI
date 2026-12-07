import type { LoroText } from 'loro-crdt/base64'
import type {
  Offset,
  OffsetSpace,
  TextDelta,
  TextLength,
  TextRange,
} from './types.ts'

/** Map the package's offset-space name onto Loro's `convertPos` names. */
const LORO_SPACE: Record<OffsetSpace, 'utf16' | 'unicode' | 'utf8'> = {
  utf16: 'utf16',
  scalar: 'unicode',
  utf8: 'utf8',
}

export function offset(index: number, space: OffsetSpace): Offset {
  return { index, space }
}

export function range(start: Offset, end: Offset): TextRange {
  return { start, end }
}

export function length(at: Offset, len: Offset): TextLength {
  return { at, length: len }
}

/**
 * True when a UTF-16 index does not split a surrogate pair. Loro refuses to
 * edit in the middle of a code point, so the session refuses the operation
 * with a named error instead of letting a WASM throw escape.
 */
export function isUtf16Boundary(text: string, index: number): boolean {
  if (index <= 0 || index >= text.length) return true
  const code = text.charCodeAt(index)
  return !(code >= 0xdc00 && code <= 0xdfff)
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff
}

/** Snap a UTF-16 index to the nearest code-point boundary (forward). */
export function snapToBoundary(text: string, index: number): number {
  let i = Math.max(0, Math.min(index, text.length))
  while (i > 0 && i < text.length && !isUtf16Boundary(text, i)) i += 1
  return i
}

/**
 * Convert an offset in an explicit coordinate space to UTF-16 using Loro's own
 * position conversion. Returns null when the offset is out of bounds.
 */
export function toUtf16(text: LoroText, at: Offset): number | null {
  if (!Number.isInteger(at.index) || at.index < 0) return null
  if (at.space === 'utf16') {
    if (at.index > text.length) return null
    if (!isUtf16Boundary(text.toString(), at.index)) return null
    return at.index
  }
  const converted = text.convertPos(at.index, LORO_SPACE[at.space], 'utf16')
  if (typeof converted !== 'number' || !Number.isInteger(converted)) return null
  if (converted > text.length) return null
  return converted
}

/** Convert a UTF-16 index into another explicit coordinate space. */
export function fromUtf16(
  text: LoroText,
  index: number,
  space: OffsetSpace,
): number | null {
  if (space === 'utf16') return index
  const converted = text.convertPos(index, 'utf16', LORO_SPACE[space])
  return typeof converted === 'number' && Number.isInteger(converted)
    ? converted
    : null
}

/** Convert a range's start/end to UTF-16, refusing mixed/unknown spaces. */
export function rangeToUtf16(
  text: LoroText,
  span: TextRange,
): { start: number; end: number } | null {
  if (span.start.space !== span.end.space) return null
  const start = toUtf16(text, span.start)
  const end = toUtf16(text, span.end)
  if (start === null || end === null) return null
  if (end < start) return null
  return { start, end }
}

/** Convert `at` + `length` to a UTF-16 [start, end) span. */
export function lengthToUtf16(
  text: LoroText,
  span: TextLength,
): { start: number; end: number } | null {
  if (span.at.space !== span.length.space) return null
  const start = toUtf16(text, span.at)
  if (start === null) return null
  if (span.length.index <= 0) return null
  const endInSpace: Offset = {
    index: span.at.index + span.length.index,
    space: span.at.space,
  }
  const end = toUtf16(text, endInSpace)
  if (end === null || end <= start) return null
  return { start, end }
}

/**
 * Minimal contiguous text change between two strings, in UTF-16 units and
 * snapped to code-point boundaries so it never splits a surrogate pair or a
 * combining sequence boundary it can observe.
 */
export function computeMinimalTextDelta(
  oldText: string,
  newText: string,
): TextDelta | null {
  if (oldText === newText) return null
  const max = Math.min(oldText.length, newText.length)
  let prefix = 0
  while (
    prefix < max &&
    oldText.charCodeAt(prefix) === newText.charCodeAt(prefix)
  )
    prefix += 1
  // Do not split a surrogate pair at the comparison boundary.
  if (
    prefix > 0 &&
    isHighSurrogate(oldText.charCodeAt(prefix - 1)) &&
    !isUtf16Boundary(oldText, prefix)
  ) {
    prefix -= 1
  }
  let suffix = 0
  while (
    suffix < max - prefix &&
    oldText.charCodeAt(oldText.length - 1 - suffix) ===
      newText.charCodeAt(newText.length - 1 - suffix)
  ) {
    suffix += 1
  }
  if (
    suffix > 0 &&
    isHighSurrogate(oldText.charCodeAt(oldText.length - suffix))
  ) {
    suffix -= 1
  }
  const deleted = oldText.length - prefix - suffix
  const inserted = newText.slice(prefix, newText.length - suffix)
  return { index: prefix, deleted, inserted }
}

/**
 * Apply a UTF-16 delta to a string. Used to rebase a captured local change onto
 * a newer remote head without replacing text the user did not touch.
 */
export function applyTextDelta(text: string, delta: TextDelta): string {
  return (
    text.slice(0, delta.index) +
    delta.inserted +
    text.slice(delta.index + delta.deleted)
  )
}
