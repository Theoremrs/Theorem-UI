// SOURCING: ComposerDraft over the captured registration (./composer-draft),
// reading text in (the import boundary) and out (the projection). A thread
// switch, a restored draft and an edit of an earlier message all do this.
//
// What these hold: text the composer sent, read back into the draft and sent
// again, is the text it was. Nothing is dropped; what changes is only what
// Markdown writes in more than one way (a closed fence, a bullet), and each
// such change is named here with the exact text it gives.
import { describe, expect, test } from 'bun:test'
import { ComposerDraft } from './composer-draft'
import { capturedRegistration } from './composer-registration'

const registration = capturedRegistration()
const through = (text: string) => new ComposerDraft({ registration, text }).text

/** Text the draft gives back exactly. */
const kept: Record<string, string> = {
  plain: 'hello world',
  twoParagraphs: 'a\n\nb',
  lineBreak: 'line1\nline2',
  fence: '```ts\nconst a = 1\n\n\nconst b = 2\n```',
  longFence: '````md\n```ts\nx\n```\n````',
  quote: '> a\n> b',
  list: '- a\n- b',
  nestedList: '- a\n  - b\n- c',
  numbered: '1. a\n2. b',
  checklist: '- [x] done\n- [ ] open',
  table: '| a | b |\n| - | - |\n| 1 | 2 |',
  html: '<div>x</div>',
  image: '![a](b.png)',
  link: '[t](https://x.y)',
  bareLink: 'see https://example.com/a_b_c?x=1&y=2',
  referenceLink: '[a][1]\n\n[1]: https://x.y',
  footnote: 'a[^1]\n\n[^1]: note',
  heading: '# h\n\ntext',
  rule: 'a\n\n---\n\nb',
  entity: 'a &amp; b &lt; c',
  dollars: 'cost $5 and $6',
  underscores: 'snake_case_name',
  stars: '2 * 3 * 4',
  path: 'C:\\temp\\x',
  emoji: 'hi 👋🏽 there',
  tab: 'a\tb',
  wikilink: '[[Note]]',
  directive: 'use :tool[recall] now',
  mention: ':record[Noor]{name=person:noor} hi',
  escapedStar: 'keep \\*this\\* as typed',
  bold: 'some **bold** and *em* and ~~gone~~ and `code`',
  codeWithPunctuation: 'run `a_b*c` now',
}

/** Text that has more than one way to be written, and the one the draft writes. */
const written: Record<string, [string, string]> = {
  blankRun: ['a\n\n\nb', 'a\n\nb'],
  trailingNewline: ['a\n', 'a'],
  trailingBlankLine: ['a\n\n', 'a'],
  leadingBlankLines: ['\n\na', 'a'],
  hardBreak: ['line1\\\nline2', 'line1\nline2'],
  unclosedFence: ['```ts\nconst a = 1', '```ts\nconst a = 1\n```'],
  tildeFence: ['~~~\nx\n~~~', '```\nx\n```'],
  parenthesisNumbers: ['1) a\n2) b', '1. a\n2. b'],
  indentedCode: ['    indented', '```\nindented\n```'],
  // The page holds a link's address, not its title.
  linkTitle: ['[t](https://x.y "why")', '[t](https://x.y)'],
  starBullets: ['* a\n* b', '- a\n- b'],
}

describe('text the composer sent, read back and sent again', () => {
  for (const [name, text] of Object.entries(kept))
    test(name, () => {
      expect(through(text)).toBe(text)
    })
  for (const [name, [text, expected]] of Object.entries(written))
    test(`${name} is written as ${JSON.stringify(expected)}`, () => {
      expect(through(text)).toBe(expected)
      // And it stays that: a second reading changes nothing.
      expect(through(expected)).toBe(expected)
    })
})
