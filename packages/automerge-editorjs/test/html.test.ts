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

describe('diffs', () => {
  test('one splice, never splitting a surrogate pair', () => {
    expect(textEdit('a👍b', 'a👎b')).toEqual({ index: 1, remove: 2, insert: '👎' })
    expect(textEdit('abc', 'abc')).toBeNull()
    expect(textEdit('abc', 'abXc')).toEqual({ index: 2, remove: 0, insert: 'X' })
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
