// SOURCING: ./markdown-import, read against the blocks it must give: the
// composer's kinds, and for what it has no kind for, the text as written.
import { describe, expect, test } from 'bun:test'
import { pageCapabilities } from '@theorem/automerge-editorjs'
import registrationJson from '../../../src/lib/pages/registry/blocks-registration.json'
import { importMarkdownBlocks, importMarkdownSpans, withDeclaredMarks } from './markdown-import'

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

describe('the blocks a draft is made of', () => {
  const only = (text: string) => importMarkdownBlocks(text)[0]!
  const marksOf = (text: string) => (only(text).marks ?? []).map(({ mark, start, end }) => [mark, start, end])

  test('a heading has its level and its marks, and an empty one is an empty heading', () => {
    expect(only('### Three **b**')).toMatchObject({ kind: 'heading', text: 'Three b', attrs: { level: 3 } })
    expect(marksOf('### Three **b**')).toEqual([['bold', 6, 7]])
    expect(only('#')).toMatchObject({ kind: 'heading', text: '', attrs: { level: 1 } })
  })

  test('a fence keeps its language and its text, and one with more on its info line is kept as written', () => {
    expect(only('```ts\nlet a = 1\n```')).toEqual({ kind: 'code', text: 'let a = 1', attrs: { language: 'ts' } })
    expect(only('```\nplain\n```')).toEqual({ kind: 'code', text: 'plain' })
    expect(only('```ts title="x"\nlet a\n```')).toEqual({ kind: 'paragraph', text: '```ts title="x"\nlet a\n```' })
    expect(only('```\r\na\r\nb\r\n```').text).toBe('a\nb')
  })

  test('a quote is a line a paragraph, with their marks; one holding more than paragraphs is kept as written', () => {
    expect(importMarkdownBlocks('> one **a**\n>\n> two')).toEqual([
      { kind: 'quote', text: 'one a\ntwo', marks: [{ start: 4, end: 5, mark: 'bold', value: true }] },
    ])
    expect(only('> ```\n> x\n> ```').kind).toBe('paragraph')
    expect(only('> a\n>\n> # b').kind).toBe('paragraph')
  })

  test('a rule is a divider and a blank text is nothing', () => {
    expect(importMarkdownBlocks('***')).toEqual([{ kind: 'divider', text: '' }])
    expect(importMarkdownBlocks('a\n\n---\n\nb').map((block) => block.kind)).toEqual(['paragraph', 'divider', 'paragraph'])
    expect(importMarkdownSpans('')).toEqual([])
    expect(importMarkdownSpans(' \n\t\n')).toEqual([])
  })

  test('a list of lines is one block with each line\'s marks in place; empty items are empty lines', () => {
    const [list] = importMarkdownBlocks('- one\n- **two**\n-\n- *three*')
    expect(list).toMatchObject({ kind: 'list', text: 'one\ntwo\n\nthree' })
    expect(list!.marks).toEqual([
      { start: 4, end: 7, mark: 'bold', value: true },
      { start: 9, end: 14, mark: 'italic', value: true },
    ])
    expect(only('1. a\n2. b')).toMatchObject({ kind: 'list', text: 'a\nb', attrs: { style: 'ordered' } })
    expect(only('- a\n- b')).not.toHaveProperty('attrs')
    // A numbered list that does not begin at one, an item of two paragraphs, or a nested list is kept as written.
    expect(only('3. a\n4. b').kind).toBe('paragraph')
    expect(only('- a\n\n  b').kind).toBe('paragraph')
  })

  test('boxes: any one makes a checklist, with the flag of each line', () => {
    expect(only('- [ ] a\n- b\n- [x] c')).toMatchObject({ kind: 'checklist', text: 'a\nb\nc', attrs: { checked: [false, false, true] } })
    expect(only('1. [x] a').kind).toBe('list')
  })

  test('inline marks: bold, italic, strike, code, and nested ones, each over its own words', () => {
    expect(marksOf('a **b _c_ d** ~~e~~ `f`')).toEqual([
      ['italic', 4, 5],
      ['bold', 2, 7],
      ['strike', 8, 9],
      ['code', 10, 11],
    ])
    expect(only('a\\*b\\*').text).toBe('a*b*')
    expect(only('a \\q').text).toBe('a \\q')
    expect(only('x &amp; y &lt;').text).toBe('x &amp; y &lt;')
    expect(only('one\r\ntwo').text).toBe('one\ntwo')
  })

  test('a link with a title keeps it, and an empty link has no words to mark', () => {
    expect(only('[a](https://x.y "t")').marks).toEqual([
      { start: 0, end: 1, mark: 'link', value: { href: 'https://x.y', title: 't' } },
    ])
    expect(only('[a](https://x.y)').marks).toEqual([{ start: 0, end: 1, mark: 'link', value: { href: 'https://x.y' } }])
    expect(only('[](https://x.y)').marks ?? []).toEqual([])
    expect(only('<https://x.y>').text).toBe('https://x.y')
  })

  test('a block says where it stands, and positions run to the end of its source', () => {
    const text = 'a\n\n- b\n- c\n\n```\nd\n```'
    expect(importMarkdownSpans(text).map((span) => text.slice(span.from, span.to))).toEqual(['a', '- b\n- c', '```\nd\n```'])
  })

  test('only the marks a kind declares are kept, and an unknown kind keeps none', () => {
    const capabilities = pageCapabilities(registrationJson)
    const specs = importMarkdownBlocks('**a** `b`\n\n```js\nx\n```')
    const [paragraph, code] = withDeclaredMarks(specs, capabilities)
    expect(paragraph!.marks!.map((mark) => mark.mark)).toEqual(['bold', 'code'])
    expect(code!.marks).toEqual([])
    const [odd] = withDeclaredMarks([{ kind: 'no-such-kind', text: 'x', marks: [{ start: 0, end: 1, mark: 'bold', value: true }] }], capabilities)
    expect(odd!.marks).toEqual([])
    const [bare] = withDeclaredMarks([{ kind: 'paragraph', text: 'x' }], capabilities)
    expect(bare!.marks).toEqual([])
  })
})
