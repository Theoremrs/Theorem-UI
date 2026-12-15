import { describe, expect, test } from 'bun:test'

import {
  checkOffset,
  fingerprint,
  isGraphemeBoundary,
  utf16ToUtf8,
  utf8ToUtf16,
} from '../src/controller/coordinates.ts'

describe('coordinates', () => {
  const samples = [
    'plain',
    'naïve café',
    '日本語のテキスト',
    'a👍b',
    'éx',
    '👨‍👩‍👧 family',
    'مرحبا بالعالم',
    '🇺🇸 flag',
  ]

  test('UTF-16 and UTF-8 offsets round-trip at every grapheme boundary', () => {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    for (const text of samples) {
      const boundaries = [...segmenter.segment(text)]
        .map((s) => s.index)
        .concat(text.length)
      for (const offset of boundaries) {
        const bytes = utf16ToUtf8(text, offset)
        expect(bytes).toBe(
          new TextEncoder().encode(text.slice(0, offset)).length,
        )
        expect(utf8ToUtf16(text, bytes)).toBe(offset)
        expect(checkOffset(text, offset).ok).toBe(true)
      }
    }
  })

  test('offsets inside a surrogate pair, a combining sequence or a ZWJ emoji are refused', () => {
    expect(() => utf16ToUtf8('a👍b', 2)).toThrow(RangeError)
    expect(() => utf8ToUtf16('a👍b', 2)).toThrow(RangeError)
    expect(isGraphemeBoundary('éx', 1)).toBe(false)
    expect(isGraphemeBoundary('👨‍👩‍👧 family', 2)).toBe(false)
    expect(checkOffset('abc', 4)).toMatchObject({ ok: false })
    expect(checkOffset('abc', 1.5)).toMatchObject({ ok: false })
  })

  test('fingerprints distinguish edits and are stable', () => {
    expect(fingerprint('Hello')).toBe(fingerprint('Hello'))
    expect(fingerprint('Hello')).not.toBe(fingerprint('Hellp'))
  })
})
