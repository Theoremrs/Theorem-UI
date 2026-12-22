import { describe, expect, test } from 'bun:test'
import { fromElement, markEdits, textEdit, toHtml } from '../src/html.ts'

const parse = (html: string) => {
  const div = document.createElement('div')
  div.innerHTML = html
  return fromElement(div)
}

describe('markup', () => {
  test('text and marks survive a round trip through Editor.js markup', () => {
    const text = 'héllo 👨‍👩‍👧‍👦 <world> & co'
    const marks = [
      { name: 'bold', value: true as const, start: 0, end: 5 },
      { name: 'link', value: 'https://x.test/?a=1&b="2"', start: 3, end: 9 },
      { name: 'mention', value: 'user:42', start: 15, end: 22 },
    ]
    const back = parse(toHtml(text, marks))
    expect(back.text).toBe(text)
    expect(back.marks).toEqual([...marks].sort((a, b) => a.name.localeCompare(b.name)))
  })

  test('browser spellings read as the page marks', () => {
    expect(parse('<strong>a</strong><em>b</em><b>c</b>&nbsp;d').marks).toEqual([
      { name: 'bold', value: true, start: 0, end: 1 },
      { name: 'bold', value: true, start: 2, end: 3 },
      { name: 'italic', value: true, start: 1, end: 2 },
    ])
    expect(parse('a&nbsp;b').text).toBe('a b')
    expect(parse('x<br>').text).toBe('x')
    expect(parse('x<br>y').text).toBe('x\ny')
  })
})

describe('spaces a browser would hide', () => {
  const html = (text: string, marks: Array<{ name: string; value: string | true; start: number; end: number }> = []) =>
    toHtml(text, marks)

  test('a space at either end of the text, beside another space or beside a line break is a non-breaking space', () => {
    expect(html('a ')).toBe('a&nbsp;')
    expect(html(' a')).toBe('&nbsp;a')
    expect(html('a  b')).toBe('a&nbsp;&nbsp;b')
    expect(html('a   b')).toBe('a&nbsp;&nbsp;&nbsp;b')
    expect(html('a \nb')).toBe('a&nbsp;<br>b')
    expect(html('a\n b')).toBe('a<br>&nbsp;b')
    expect(html(' ')).toBe('&nbsp;')
    // A space between words stays a space, and one inside a mark is judged by the whole text, not the mark.
    expect(html('a b')).toBe('a b')
    expect(html('a #t ', [{ name: 'link', value: '/notes?tag=t', start: 2, end: 4 }])).toBe(
      'a <a href="/notes?tag=t">#t</a>&nbsp;',
    )
    expect(html('x y', [{ name: 'bold', value: true, start: 1, end: 2 }])).toBe('x<b> </b>y')
  })

  test('what is read back from the markup is the text that was drawn, spaces included', () => {
    for (const text of ['a ', ' a', 'a  b', 'a \nb', 'a\n b', '  ', 'a #t b']) {
      const root = document.createElement('div')
      root.innerHTML = html(text)
      expect(fromElement(root).text).toBe(text)
    }
  })
})

describe('diffs', () => {
  test('one splice, never splitting a surrogate pair', () => {
    expect(textEdit('a👍b', 'a👎b')).toEqual({ index: 1, remove: 2, insert: '👎' })
    expect(textEdit('abc', 'abc')).toBeNull()
    expect(textEdit('abc', 'abXc')).toEqual({ index: 2, remove: 0, insert: 'X' })
  })

  test('any two texts of emoji, joiners and combining marks differ by one splice that never leaves half a pair', () => {
    // The pieces a person types: single and paired code units, a skin tone, a joined family, a combining accent.
    const pieces = ['a', 'b', ' ', '😀', '😁', '👍', '👍🏽', '👨‍👩‍👧', 'e\u0301', 'é', '\u200d', '🇨🇦', '🚀']
    let seed = 12345
    const next = (n: number) => {
      seed = (seed * 1664525 + 1013904223) % 4294967296
      return seed % n
    }
    const text = () => Array.from({ length: next(7) }, () => pieces[next(pieces.length)]!).join('')
    const lone = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/
    for (let i = 0; i < 4000; i += 1) {
      // Half the cases share a head and a tail, which is where a splice is most likely to cut a pair.
      const from = i % 2 === 0 ? text() : `${text()}${text()}`
      const points = Array.from(from)
      const cut = next(points.length + 1)
      const to = i % 2 === 0 ? text() : points.slice(0, cut).join('') + text() + points.slice(cut + next(3)).join('')
      const edit = textEdit(from, to)
      if (edit === null) {
        expect(to).toBe(from)
        continue
      }
      const applied = from.slice(0, edit.index) + edit.insert + from.slice(edit.index + edit.remove)
      expect(applied).toBe(to)
      expect(lone.test(edit.insert)).toBe(false)
      expect(lone.test(from.slice(edit.index, edit.index + edit.remove))).toBe(false)
    }
  })

  test('mark range writes are the difference only', () => {
    const from = [{ name: 'bold', value: true as const, start: 0, end: 4 }]
    const to = [
      { name: 'bold', value: true as const, start: 0, end: 2 },
      { name: 'link', value: 'u', start: 1, end: 3 },
    ]
    expect(markEdits(5, from, to)).toEqual([
      { name: 'bold', start: 2, end: 4, value: null },
      { name: 'link', start: 1, end: 3, value: 'u' },
    ])
  })
})
