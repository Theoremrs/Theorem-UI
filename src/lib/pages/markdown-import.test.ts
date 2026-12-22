// SOURCING: ./markdown-import, read against the blocks it must give: the
// composer's kinds, and for what it has no kind for, the text as written.
import { describe, expect, test } from 'bun:test'
import { importMarkdownBlocks, importMarkdownSpans } from './markdown-import'

describe('the blocks a Markdown text describes', () => {
  test('a blank text has none', () => {
    expect(importMarkdownBlocks('')).toEqual([])
    expect(importMarkdownBlocks(' \n\n')).toEqual([])
  })

  test('prose, marks and a link', () => {
    expect(
      importMarkdownBlocks('a **b** and [c](https://x.y "t") ~~d~~'),
    ).toEqual([
      {
        kind: 'paragraph',
        text: 'a b and c d',
        marks: [
          { start: 2, end: 3, mark: 'bold', value: true },
          { start: 8, end: 9, mark: 'link', value: { href: 'https://x.y', title: 't' } },
          { start: 10, end: 11, mark: 'strike', value: true },
        ],
      },
    ])
  })

  test('a link to an address the page will not open stays as it was written, not a link', () => {
    for (const written of [
      '[x](javascript:alert(1))',
      '[x](JaVaScRiPt:alert(1))',
      '[x](data:text/html,hi)',
      '[x](vbscript:run)',
      '[x](java&#10;script:alert(1))',
    ]) {
      const [block] = importMarkdownBlocks(`go ${written} now`)
      expect(block!.marks ?? []).toEqual([])
      expect(block!.text).toBe(`go ${written} now`)
    }
    const [safe] = importMarkdownBlocks('[a](mailto:a@b.co) [b](/notes/x) [c](tel:+1555)')
    expect(safe!.marks).toHaveLength(3)
  })

  test('a line break is a line break, soft or hard', () => {
    expect(importMarkdownBlocks('a\nb\\\nc')[0]!.text).toBe('a\nb\nc')
  })

  test('a list of lines, with a box, is a checklist with its flags', () => {
    expect(importMarkdownBlocks('- [x] a\n- [ ] b')).toEqual([
      {
        kind: 'checklist',
        text: 'a\nb',
        marks: [],
        attrs: { checked: [true, false] },
      },
    ])
  })

  test('what has no block is its own source, as prose', () => {
    expect(
      importMarkdownBlocks(
        '| a |\n| - |\n| 1 |\n\n<div>x</div>\n\n- a\n  - b\n\n> q\n>\n> - i',
      ),
    ).toEqual([
      { kind: 'paragraph', text: '| a |\n| - |\n| 1 |' },
      { kind: 'paragraph', text: '<div>x</div>' },
      { kind: 'paragraph', text: '- a\n  - b' },
      { kind: 'paragraph', text: '> q\n>\n> - i' },
    ])
  })

  test('inline what has no mark is its source', () => {
    expect(importMarkdownBlocks('see ![a](b.png) and <b>x</b> and [r][1]')).toEqual([
      {
        kind: 'paragraph',
        text: 'see ![a](b.png) and <b>x</b> and [r][1]',
        marks: [],
      },
    ])
  })

  test('an address written bare is text, not a link over itself', () => {
    expect(importMarkdownBlocks('go https://a.b/c_d_e now')).toEqual([
      { kind: 'paragraph', text: 'go https://a.b/c_d_e now', marks: [] },
    ])
  })

  test('front matter is a block of its own source', () => {
    expect(importMarkdownBlocks('---\ntitle: A\ntags: [x]\n---\n\nBody')).toEqual([
      { kind: 'paragraph', text: '---\ntitle: A\ntags: [x]\n---' },
      { kind: 'paragraph', text: 'Body', marks: [] },
    ])
  })

  test('each block says where it stands in the text, and a line ending is a newline in its text', () => {
    const text = 'One\r\ntwo\r\n\r\n| a |\r\n| - |\r\n'
    const spans = importMarkdownSpans(text)
    expect(spans.map((span) => text.slice(span.from, span.to))).toEqual([
      'One\r\ntwo',
      '| a |\r\n| - |',
    ])
    expect(spans.map((span) => span.spec.text)).toEqual([
      'One\ntwo',
      '| a |\n| - |',
    ])
  })
})
