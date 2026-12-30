import { describe, expect, test } from 'bun:test'
import { fromElement, markEdits, settleSpaces, textEdit, toHtml } from '../src/html.ts'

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

describe('a line the browser started in a block', () => {
  // What Chromium makes of Enter in a contenteditable nobody took it in: the next line in a <div>. A
  // dictation, an autocorrect, an Android keyboard and an extension make the same markup.
  test('a <div> or <p> after text starts a line', () => {
    expect(parse('Beta line<div>Gamma line</div>').text).toBe('Beta line\nGamma line')
    expect(parse('Beta line<p>Gamma line</p>').text).toBe('Beta line\nGamma line')
    expect(parse('<div>one</div><div>two</div><div>three</div>').text).toBe('one\ntwo\nthree')
  })

  test('a <div> that holds only a <br> is an empty line, not two', () => {
    expect(parse('one<div><br></div><div>three</div>').text).toBe('one\n\nthree')
    expect(parse('one<div><br></div>').text).toBe('one\n')
    expect(parse('<div><br></div>').text).toBe('')
  })

  test('text after a <div> starts a line too, and marks inside it are kept', () => {
    expect(parse('a<div>b</div>c').text).toBe('a\nb\nc')
    const read = parse('a<div><b>bold</b></div>')
    expect(read.text).toBe('a\nbold')
    expect(read.marks).toEqual([{ name: 'bold', value: true, start: 2, end: 6 }])
  })

  test('a line break the page wrote reads back as it did', () => {
    expect(parse(toHtml('a\nb', [])).text).toBe('a\nb')
    expect(parse(toHtml('a\n', [])).text).toBe('a\n')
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

describe('a typed space becomes an ordinary one once nothing needs it to be non-breaking', () => {
  // A browser types a space it would otherwise lose as `&nbsp;`, and after a bold or italic word it keeps every
  // later space in that run non-breaking: a line of them is one word the width cannot wrap, so it breaks inside
  // a word. Only a space at an edge of a line or beside another space is kept as it is.
  const settled = (html: string) => {
    const div = document.createElement('div')
    div.innerHTML = html
    const changed = settleSpaces(div)
    return { html: div.innerHTML.replace(/\u00a0/g, '&nbsp;'), changed }
  }

  test('spaces after a mark, between words, are ordinary', () => {
    expect(settled('<b>existing</b>&nbsp;customers&nbsp;want&nbsp;more')).toEqual({
      html: '<b>existing</b> customers want more',
      changed: 3,
    })
    expect(settled('<i>a</i>&nbsp;<code>b</code>&nbsp;c').html).toBe('<i>a</i> <code>b</code> c')
  })

  test('a space before a mark, and one inside a mark, are ordinary', () => {
    expect(settled('foo&nbsp;<b>bar</b>').html).toBe('foo <b>bar</b>')
    expect(settled('<b>one&nbsp;two</b>').html).toBe('<b>one two</b>')
  })

  test('a space at the end or start of the text, at a line break, or beside another space stays as it is', () => {
    expect(settled('trailing&nbsp;')).toEqual({ html: 'trailing&nbsp;', changed: 0 })
    expect(settled('&nbsp;leading').html).toBe('&nbsp;leading')
    expect(settled('a<br>&nbsp;b').html).toBe('a<br>&nbsp;b')
    expect(settled('a&nbsp;<br>b').html).toBe('a&nbsp;<br>b')
    expect(settled('a&nbsp; b&nbsp;&nbsp;c').html).toBe('a&nbsp; b&nbsp;&nbsp;c')
    expect(settled('<b>a</b>&nbsp;').html).toBe('<b>a</b>&nbsp;')
  })

  test('each item of a list is a line of its own', () => {
    expect(settled('<li>a&nbsp;</li><li>&nbsp;b&nbsp;c</li>').html).toBe('<li>a&nbsp;</li><li>&nbsp;b c</li>')
  })

  test('what the page reads is the same before and after', () => {
    const html = '<b>existing</b>&nbsp;customers&nbsp;want&nbsp;<i>more</i>&nbsp;'
    const div = document.createElement('div')
    div.innerHTML = html
    const before = fromElement(div)
    settleSpaces(div)
    expect(fromElement(div)).toEqual(before)
  })

  test('a text with no non-breaking space is not touched', () => {
    const div = document.createElement('div')
    div.innerHTML = 'plain <b>text</b> here'
    const first = div.firstChild
    expect(settleSpaces(div)).toBe(0)
    expect(div.firstChild).toBe(first)
  })
})
