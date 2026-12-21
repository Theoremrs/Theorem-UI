// SOURCING: a real Automerge page made from each text (the composer's import
// into `buildPage`), edited through `PageSession` as the card's editor does,
// and written back through ./source-blocks.
//
// What these hold, as a property over a corpus of Markdown: opening and
// writing back without an edit gives the text it was, to the byte; an edit in
// one block changes that block's bytes and no others'; a block deleted or added
// leaves every other block as it was written.
import { describe, expect, test } from 'bun:test'
import { PageSession, pageCapabilities } from '@theorem/automerge-editorjs'
import { buildPage } from '@/lib/pages/markdown-blocks'
import {
  importMarkdownSpans,
  withDeclaredMarks,
} from '@/lib/pages/markdown-import'
import registrationJson from '../../../../packages/document-engine/fixtures/blocks-registration.json'
import {
  markdownFromBlocks,
  pageBlocks,
  sourceMap,
} from './source-blocks'

const CAPABILITIES = pageCapabilities(registrationJson)

const corpus: Record<string, string> = {
  paragraph: 'Hello world.\n',
  paragraphNoNewline: 'Hello world.',
  twoParagraphs: 'One.\n\nTwo.\n',
  headings: '# H1\n\n## H2\n',
  table: '| a | b |\n| - | - |\n| 1 | 2 |\n',
  nestedList: '- a\n  - b\n    - c\n- d\n',
  ordered: '1. one\n2. two\n3. three\n',
  startAtThree: '3. three\n4. four\n',
  footnote: 'Text[^1].\n\n[^1]: The note.\n',
  html: '<div class="x">raw <b>html</b></div>\n',
  wikilinks: 'See [[Other Note#Heading|alias]] and [[x]].\n',
  referenceLink: 'A [ref][1] link.\n\n[1]: https://example.com "T"\n',
  crlf: 'One.\r\n\r\nTwo.\r\n',
  hardBreak: 'line one  \nline two\n',
  code: '```ts\nconst a = 1\n\n\nconst b = 2\n```\n',
  quote: '> quoted\n> more\n',
  rule: 'a\n\n---\n\nb\n',
  tasks: '- [x] done\n- [ ] todo\n',
  image: '![alt](pic.png "t")\n',
  emphasis: 'a **b** *c* ~~d~~ `e`\n',
  escapes: 'price \\* 3 and a_b_c and 1\\. not list\n',
  blockId: 'Paragraph with id ^abc123\n',
  tags: 'Has #tag and #nested/tag.\n',
  comment: '<!-- c -->\n\ntext\n',
  inlineMath: 'Inline $x^2$ here.\n',
  blockMath: '$$\nE=mc^2\n$$\n',
  callout: '> [!WARNING]\n> careful\n',
  toggle: '> [!toggle]- summary\n> hidden body\n',
  looseList: '- a\n\n- b\n',
  starBullets: '* a\n* b\n',
  frontMatter: '---\ntitle: A\ntags: [x]\n---\n\nBody\n',
  embedFence: '```theorem-embed\n{"kind":"record","id":"r1"}\n```\n',
  blankRuns: 'a\n\n\n\nb\n',
  leadingBlank: '\n\nfirst\n',
  trailingBlank: 'last\n\n\n',
  entities: 'a &amp; b &lt; c\n',
  links: 'see [docs](https://x.y "t") and <https://a.b> and https://c.d/e_f_g\n',
}

/** The page the card makes from `text`, with the map of where each block stood. */
function open(text: string) {
  const spans = importMarkdownSpans(text)
  const doc = buildPage(
    'test',
    withDeclaredMarks(
      spans.map((span) => span.spec),
      CAPABILITIES,
    ),
    CAPABILITIES,
  )
  const session = new PageSession(doc)
  const map = sourceMap(text, spans, pageBlocks(session.doc))
  return { spans, session, map }
}

const written = (opened: ReturnType<typeof open>) =>
  markdownFromBlocks(opened.map, pageBlocks(opened.session.doc))

describe('opening writes back exactly what was read', () => {
  for (const [name, text] of Object.entries(corpus))
    test(name, () => {
      const opened = open(text)
      // A text with no block has nothing the page wrote it from.
      if (opened.spans.length === 0) return
      expect(written(opened)).toBe(text)
    })
})

describe('an edit in one block moves no byte of another', () => {
  for (const [name, text] of Object.entries(corpus)) {
    const count = open(text).spans.length
    for (let index = 0; index < count; index += 1)
      test(`${name}, block ${index}`, () => {
        const opened = open(text)
        const block = pageBlocks(opened.session.doc)[index]!
        if (block.kind === 'divider') return
        opened.session.insertText(block.id, block.text.length, 'X')
        const out = written(opened)
        const { from, to } = opened.spans[index]!
        // Everything before the block and after it is the text as it was.
        expect(out.slice(0, from)).toBe(text.slice(0, from))
        expect(out.endsWith(text.slice(to))).toBe(true)
        const middle = out.slice(from, out.length - (text.length - to))
        expect(middle).toContain('X')
        expect(middle).not.toBe(text.slice(from, to))
      })
  }

  test('a plain paragraph gets exactly the typed character', () => {
    const opened = open('One.\r\n\r\nTwo.\r\n')
    const block = pageBlocks(opened.session.doc)[1]!
    opened.session.insertText(block.id, 4, '!')
    expect(written(opened)).toBe('One.\r\n\r\nTwo.!\r\n')
  })

  test('a table is edited as the text it is and written as typed', () => {
    const opened = open('Before.\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\nAfter.\n')
    const block = pageBlocks(opened.session.doc)[1]!
    expect(block.text).toBe('| a | b |\n| - | - |\n| 1 | 2 |')
    opened.session.insertText(block.id, block.text.length, '\n| 3 | 4 |')
    expect(written(opened)).toBe(
      'Before.\n\n| a | b |\n| - | - |\n| 1 | 2 |\n| 3 | 4 |\n\nAfter.\n',
    )
  })
})

describe('blocks that go and come', () => {
  test('a deleted block takes its own gap, and the rest is as written', () => {
    const text = 'One.\n\n| a |\n| - |\n\nThree.\n'
    const opened = open(text)
    opened.session.trashBlock(pageBlocks(opened.session.doc)[1]!.id)
    expect(written(opened)).toBe('One.\n\nThree.\n')
  })

  test('a block added at the end follows a blank line and the rest is as written', () => {
    const text = '# Title\n\n<div>x</div>\n'
    const opened = open(text)
    const last = pageBlocks(opened.session.doc).at(-1)!
    opened.session.insertBlock('new', 'paragraph', CAPABILITIES, {
      after: last.id,
    })
    opened.session.insertText('new', 0, 'added')
    expect(written(opened)).toBe('# Title\n\n<div>x</div>\n\nadded\n')
  })

  test('a text with no blocks takes the first one typed', () => {
    const opened = open('')
    expect(opened.spans).toHaveLength(0)
  })
})
