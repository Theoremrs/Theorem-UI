import { describe, expect, test } from 'bun:test'
import { LoroDoc } from 'loro-crdt/base64'
import {
  applyTextDelta,
  computeMinimalTextDelta,
  isUtf16Boundary,
  offset,
  snapToBoundary,
} from '../src/index.ts'

describe('coordinate conversion', () => {
  test('detects code point boundaries in UTF-16', () => {
    const text = 'a\u{1F600}b'
    expect(isUtf16Boundary(text, 0)).toBe(true)
    expect(isUtf16Boundary(text, 1)).toBe(true)
    expect(isUtf16Boundary(text, 2)).toBe(false)
    expect(isUtf16Boundary(text, 3)).toBe(true)
    expect(isUtf16Boundary(text, text.length)).toBe(true)
  })

  test('snaps offsets forward to a valid boundary', () => {
    const text = 'a\u{1F600}b'
    expect(snapToBoundary(text, 2)).toBe(3)
    expect(snapToBoundary(text, 99)).toBe(text.length)
    expect(snapToBoundary(text, 0)).toBe(0)
  })

  test('computes minimal deltas that never split a surrogate pair', () => {
    expect(computeMinimalTextDelta('alpha', 'alpha')).toBeNull()
    expect(computeMinimalTextDelta('alpha', 'alpha!')).toEqual({
      index: 5,
      deleted: 0,
      inserted: '!',
    })
    expect(computeMinimalTextDelta('alpha!', 'alpha')).toEqual({
      index: 5,
      deleted: 1,
      inserted: '',
    })
    expect(computeMinimalTextDelta('hello world', 'hello brave world')).toEqual(
      {
        index: 6,
        deleted: 0,
        inserted: 'brave ',
      },
    )

    // Replacing an emoji with text must replace whole code points, not halves.
    const delta = computeMinimalTextDelta('a\u{1F600}b', 'a\u{1F60A}b')
    expect(delta).toEqual({ index: 1, deleted: 2, inserted: '\u{1F60A}' })
  })

  test('applies a delta back onto a string', () => {
    expect(
      applyTextDelta('hello', { index: 5, deleted: 0, inserted: '!' }),
    ).toBe('hello!')
    expect(
      applyTextDelta('hello!', { index: 5, deleted: 1, inserted: '' }),
    ).toBe('hello')
    expect(
      applyTextDelta('a\u{1F600}b', {
        index: 1,
        deleted: 2,
        inserted: '\u{1F60A}',
      }),
    ).toBe('a\u{1F60A}b')
  })

  test('keeps CJK and combining sequences intact across a real text container', () => {
    const doc = new LoroDoc()
    doc.setPeerId('1')
    const text = doc.getText('t')
    text.insert(0, '\u4E2D\u6587 \u0065\u0301')
    const sessionText = text.toString()
    expect(sessionText.length).toBe(5)
    // The combining acute accent is its own UTF-16 unit; removing it separately
    // keeps the base letter intact.
    const delta = computeMinimalTextDelta(sessionText, '\u4E2D\u6587 \u0065')
    expect(delta).toEqual({ index: 4, deleted: 1, inserted: '' })
    expect(
      applyTextDelta(
        sessionText,
        delta ?? { index: 0, deleted: 0, inserted: '' },
      ),
    ).toBe('\u4E2D\u6587 \u0065')
  })

  test('offset helpers carry their coordinate space', () => {
    expect(offset(3, 'utf8')).toEqual({ index: 3, space: 'utf8' })
  })
})
