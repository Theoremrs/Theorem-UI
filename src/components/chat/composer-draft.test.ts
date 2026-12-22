// SOURCING: a real Automerge page draft over the captured effective
// registration (@/lib/pages/registry), edited through `PageSession` -- the
// same path the composer's tools take -- and read back as the provider
// projection.
//
// What these hold: the draft's text is produced from the blocks, an edit
// re-renders only the block it touched (no whole-draft rendering, no Editor.js
// save, no snapshot export), a caret's provider offset comes from typed
// positions, and a capture is the draft at one revision, with later edits in a
// later one.
import { beforeEach, describe, expect, test } from 'bun:test'
import {
  ComposerDraft,
  applyDraftOperations,
  blockAttrs,
  blockText,
  exitCodeOps,
} from './composer-draft'
import { importMarkdownBlocks } from '@/lib/pages/markdown-import'
import { capturedRegistration } from '@/lib/pages/registry/captured'
import {
  modelOffset,
  projectComposerBlock,
  projectionOffset,
} from './composer-projection'

const registration = capturedRegistration()

let draft: ComposerDraft

beforeEach(() => {
  draft = new ComposerDraft({ registration })
})

const only = () => draft.blocks()[0]!

const type = (text: string) => {
  const block = only().id
  const at = blockText(draft.session, block).length
  draft.session.insertText(block, at, text)
}

describe('the provider projection', () => {
  test('a paragraph is its text, and nothing else', () => {
    expect(
      projectComposerBlock({
        kind: 'paragraph',
        text: 'Hello there',
        marks: [],
        attrs: {},
      }).text,
    ).toBe('Hello there')
  })

  test('a mark is its delimiters around the run it covers', () => {
    const projected = projectComposerBlock({
      kind: 'paragraph',
      text: 'a bold move',
      marks: [{ start: 2, end: 6, mark: 'bold', value: null }],
      attrs: {},
    })
    expect(projected.text).toBe('a **bold** move')
  })

  test('a heading, a list, a checklist, a quote, a divider and a fence', () => {
    const heading = projectComposerBlock({
      kind: 'heading',
      text: 'Release notes',
      marks: [],
      attrs: { level: 2 },
    })
    expect(heading.text).toBe('## Release notes')
    const list = projectComposerBlock({
      kind: 'list',
      text: 'one\ntwo',
      marks: [],
      attrs: {},
    })
    expect(list.text).toBe('- one\n- two')
    const ordered = projectComposerBlock({
      kind: 'list',
      text: 'one\ntwo',
      marks: [],
      attrs: { style: 'ordered' },
    })
    expect(ordered.text).toBe('1. one\n2. two')
    const checklist = projectComposerBlock({
      kind: 'checklist',
      text: 'done\ntodo',
      marks: [],
      attrs: { checked: JSON.stringify([true, false]) },
    })
    expect(checklist.text).toBe('- [x] done\n- [ ] todo')
    const quote = projectComposerBlock({
      kind: 'quote',
      text: 'as said',
      marks: [],
      attrs: {},
    })
    expect(quote.text).toBe('> as said')
    expect(
      projectComposerBlock({ kind: 'divider', text: '', marks: [], attrs: {} })
        .text,
    ).toBe('---')
    const code = projectComposerBlock({
      kind: 'code',
      text: 'const a = 1\nconst b = 2',
      marks: [],
      attrs: { language: 'ts' },
    })
    expect(code.text).toBe('```ts\nconst a = 1\nconst b = 2\n```')
  })

  const project = (text: string, marks: never[] = []) =>
    projectComposerBlock({ kind: 'paragraph', text, marks, attrs: {} }).text

  test('typed punctuation goes out as typed when Markdown reads it as the same text', () => {
    expect(project('2 * 3 is 6, a_b stays a_b')).toBe(
      '2 * 3 is 6, a_b stays a_b',
    )
    expect(
      project(
        'run snake_case_fn on C:\\temp with 2*3 and arr[0] and ~/x and a_b',
      ),
    ).toBe('run snake_case_fn on C:\\temp with 2*3 and arr[0] and ~/x and a_b')
    expect(project('see https://example.com/a_b_c?x=1')).toBe(
      'see https://example.com/a_b_c?x=1',
    )
  })

  test('typed punctuation Markdown would read as formatting is escaped, and only that', () => {
    expect(project('keep *this* and snake_case_fn')).toBe(
      'keep \\*this\\* and snake_case_fn',
    )
    expect(project('say _hi_ to a_b')).toBe('say _hi_ to a_b')
    expect(project('a [link](https://x.y) typed')).toBe(
      'a \\[link](https://x.y) typed',
    )
    expect(project('call `fn` and ~~gone~~')).toBe(
      'call \\`fn\\` and \\~\\~gone\\~\\~',
    )
    // A backslash before punctuation would be an escape; before a letter it is a backslash.
    expect(project('C:\\temp and \\* star')).toBe('C:\\temp and \\\\* star')
  })

  test('a mark keeps its spaces outside its delimiters, where Markdown can read it', () => {
    const marked = (text: string, mark: string, start: number, end: number) =>
      projectComposerBlock({
        kind: 'paragraph',
        text,
        marks: [{ start, end, mark, value: true }],
        attrs: {},
      })
    // A closing `**` after a space is not a closing: it would reach the model as two literal pairs.
    expect(marked('hello ', 'bold', 0, 6).text).toBe('**hello** ')
    expect(marked(' hello', 'italic', 0, 6).text).toBe(' *hello*')
    expect(marked('a  b  c', 'strike', 1, 6).text).toBe('a  ~~b~~  c')
    // Nothing but space has nothing to mark.
    expect(marked('a   b', 'bold', 1, 4).text).toBe('a   b')
    // The marks are the same ones, and the caret map still counts every character.
    const tight = marked('hello world', 'bold', 0, 6)
    expect(tight.text).toBe('**hello** world')
    expect(projectionOffset(tight, 5)).toBe(9)
    expect(projectionOffset(tight, 6)).toBe(10)
  })

  test('a line break the person typed is a line break', () => {
    expect(project('cd app\nbun test')).toBe('cd app\nbun test')
    expect(project('- one\n- two')).toBe('- one\n- two')
  })

  test('code is written as it is, whatever it holds', () => {
    const projected = projectComposerBlock({
      kind: 'paragraph',
      text: 'run a_b*c now',
      marks: [{ start: 4, end: 9, mark: 'code', value: true }],
      attrs: {},
    })
    expect(projected.text).toBe('run `a_b*c` now')
    const ticks = projectComposerBlock({
      kind: 'paragraph',
      text: 'a`b',
      marks: [{ start: 0, end: 3, mark: 'code', value: true }],
      attrs: {},
    })
    expect(ticks.text).toBe('``a`b``')
  })

  test('a directive is written as it is, brackets and all', () => {
    const text = ':record[Release notes]{name=person:1} says hi'
    expect(
      projectComposerBlock({ kind: 'paragraph', text, marks: [], attrs: {} })
        .text,
    ).toBe(text)
  })

  test('a link is written around the text it covers, once', () => {
    const projected = projectComposerBlock({
      kind: 'paragraph',
      text: 'see the docs',
      marks: [
        {
          start: 4,
          end: 12,
          mark: 'link',
          value: { href: 'https://example.com' },
        },
      ],
      attrs: {},
    })
    expect(projected.text).toBe('see [the docs](https://example.com)')
  })

  test('a style inside a link stays inside it, and the link is written once', () => {
    // One link over the whole of "a bold word", split by the bold run: the
    // mask must not become two links side by side, and must not lose its
    // address or its title.
    const projected = projectComposerBlock({
      kind: 'paragraph',
      text: 'a bold word',
      marks: [
        {
          start: 0,
          end: 11,
          mark: 'link',
          value: { href: 'https://example.com/docs', title: 'The docs' },
        },
        { start: 2, end: 6, mark: 'bold', value: true },
        { start: 7, end: 9, mark: 'italic', value: true },
      ],
      attrs: {},
    })
    expect(projected.text).toBe(
      '[a **bold** *wo*rd](https://example.com/docs "The docs")',
    )
  })

  test('neighbouring runs of one address are one link, not two', () => {
    const projected = projectComposerBlock({
      kind: 'paragraph',
      text: 'two words',
      marks: [
        { start: 0, end: 3, mark: 'link', value: { href: 'https://x.test' } },
        { start: 3, end: 9, mark: 'link', value: { href: 'https://x.test' } },
      ],
      attrs: {},
    })
    expect(projected.text).toBe('[two words](https://x.test)')
  })

  test('an address a destination cannot carry is escaped', () => {
    const projected = projectComposerBlock({
      kind: 'paragraph',
      text: 'odd',
      marks: [{ start: 0, end: 3, mark: 'link', value: { href: 'a b(c)' } }],
      attrs: {},
    })
    expect(projected.text).toBe('[odd](a%20b%28c%29)')
  })

  test('a link to a script, or to a scheme the page does not open, is written as its words', () => {
    // A link mark can come from a page other people or agents wrote; what the model receives and what a
    // file holds must not carry an address that runs. Every spelling a browser reads as the scheme is out.
    for (const href of [
      'javascript:alert(1)',
      'JaVaScRiPt:alert(1)',
      ' java\nscript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
    ]) {
      const projected = projectComposerBlock({
        kind: 'paragraph',
        text: 'a bad link here',
        marks: [{ start: 2, end: 10, mark: 'link', value: { href } }],
        attrs: {},
      })
      expect(projected.text).toBe('a bad link here')
    }
    // A good one next to it is still written.
    expect(
      projectComposerBlock({
        kind: 'paragraph',
        text: 'a bad link and a good one',
        marks: [
          { start: 2, end: 10, mark: 'link', value: 'javascript:alert(1)' },
          { start: 17, end: 25, mark: 'link', value: 'https://example.com/ok' },
        ],
        attrs: {},
      }).text,
    ).toBe('a bad link and a [good one](https://example.com/ok)')
  })

  test('a pasted link to a script stays the words that were pasted, and is sent as typed', () => {
    for (const written of [
      '[run](javascript:alert(1))',
      '[data](data:text/html,x)',
      '[vb](vbscript:x)',
    ]) {
      const [spec] = importMarkdownBlocks(`see ${written} now`)
      const marks = spec!.marks ?? []
      expect(marks.filter((mark) => mark.mark === 'link')).toEqual([])
      expect(
        projectComposerBlock({
          kind: 'paragraph',
          text: spec!.text,
          marks,
          attrs: {},
        }).text,
      ).toBe(`see ${written} now`)
    }
  })

  test('a code span keeps its own edge backticks apart from the ones that close it', () => {
    const code = (text: string) =>
      projectComposerBlock({
        kind: 'paragraph',
        text,
        marks: [{ start: 0, end: text.length, mark: 'code', value: true }],
        attrs: {},
      }).text
    expect(code('xy')).toBe('`xy`')
    expect(code('x`')).toBe('`` x` ``')
    expect(code('`x')).toBe('`` `x ``')
  })

  test('a mark is written on the lines it covers and on no other', () => {
    const quote = (start: number, end: number, kind = 'quote') =>
      projectComposerBlock({
        kind,
        text: 'ab\ncd',
        marks: [{ start, end, mark: 'bold', value: true }],
        attrs: {},
      }).text
    expect(quote(3, 5)).toBe('> ab\n> **cd**')
    expect(quote(0, 2)).toBe('> **ab**\n> cd')
    // The line break itself is covered by neither line.
    expect(quote(2, 3)).toBe('> ab\n> cd')
    expect(quote(0, 5)).toBe('> **ab**\n> **cd**')
    expect(quote(0, 5, 'list')).toBe('- **ab**\n- **cd**')
  })

  test('runs of one mark that touch are read back as one, so nothing is escaped that need not be', () => {
    const run = (
      text: string,
      marks: Array<[number, number, string, unknown]>,
    ) =>
      projectComposerBlock({
        kind: 'paragraph',
        text,
        marks: marks.map(([start, end, mark, value]) => ({
          start,
          end,
          mark,
          value,
        })),
        attrs: {},
      }).text
    expect(
      run('ab*', [
        [0, 1, 'bold', true],
        [1, 2, 'bold', true],
      ]),
    ).toBe('**ab***')
    expect(
      run('abc*d*', [
        [0, 2, 'bold', true],
        [1, 3, 'bold', true],
      ]),
    ).toBe('**abc**\\*d\\*')
    // The same address is one link; another address is another link.
    expect(
      run('ab*c*', [
        [0, 1, 'link', 'https://a.test'],
        [1, 2, 'link', 'https://a.test'],
      ]),
    ).toBe('[ab](https://a.test)\\*c\\*')
    expect(
      run('ab*c*', [
        [0, 1, 'link', 'https://a.test'],
        [1, 2, 'link', 'https://b.test'],
      ]),
    ).toBe('[a](https://a.test)[b](https://b.test)\\*c\\*')
    expect(
      run('ab*c*', [
        [0, 1, 'bold', true],
        [1, 2, 'italic', true],
      ]),
    ).toBe('**a***b*\\*c\\*')
  })

  test('only the characters that would be read as Markdown are escaped, and a directive keeps its own brackets', () => {
    const typed = (text: string) =>
      projectComposerBlock({ kind: 'paragraph', text, marks: [], attrs: {} })
        .text
    // A directive that starts the text or follows a space is the app's own, and is written as it is.
    expect(typed(':tool[recall] a_b_ *x*')).toBe(':tool[recall] a_b_ \\*x\\*')
    expect(typed('see :tool[recall] *x*')).toBe('see :tool[recall] \\*x\\*')
    // Inside a word, or followed by an address, it is text that looks like syntax.
    expect(typed('x:tool[recall] a_b_ *x*')).toBe('x:tool[recall] a_b_ \\*x\\*')
    expect(typed('see :tool[recall](x) *x*')).toBe(
      'see :tool\\[recall](x) \\*x\\*',
    )
    expect(typed('*a* and *b*')).toBe('\\*a\\* and \\*b\\*')
    expect(typed('snake_case_word and _x_')).toBe('snake_case_word and _x_')
    expect(typed('a [b] c [d](e) f')).toBe('a \\[b] c \\[d](e) f')
    expect(typed('a [b]( c')).toBe('a [b]( c')
    // A backslash is doubled where it would escape what follows it, and left alone before a space.
    expect(typed('a \\* b \\ c \\')).toBe('a \\\\* b \\ c \\\\')
    expect(typed('a *b* \\')).toBe('a \\*b\\* \\\\')
  })

  test('a heading is its level in hashes, bounded, and carries its marks', () => {
    const heading = (level: unknown, text = 't', marks: object[] = []) =>
      projectComposerBlock({
        kind: 'heading',
        text,
        marks: marks as never,
        attrs: { level },
      }).text
    expect(heading(3)).toBe('### t')
    expect(heading(2.7)).toBe('## t')
    expect(heading(0)).toBe('# t')
    expect(heading(-4)).toBe('# t')
    expect(heading(9)).toBe('###### t')
    expect(heading('x')).toBe('# t')
    expect(heading(undefined)).toBe('# t')
    const bold = (start: number, end: number) => [
      { start, end, mark: 'bold', value: true },
    ]
    expect(heading(2, 'ab cd', bold(0, 2))).toBe('## **ab** cd')
    expect(heading(2, 'ab cd', bold(3, 5))).toBe('## ab **cd**')
  })

  test('a mark that reaches over spaces, or past the text, or covers nothing, is written over its words only', () => {
    const marked = (text: string, mark: string, start: number, end: number) =>
      projectComposerBlock({
        kind: 'paragraph',
        text,
        marks: [{ start, end, mark, value: true }],
        attrs: {},
      }).text
    expect(marked('  ab ', 'bold', 0, 5)).toBe('  **ab** ')
    expect(marked(' \t ab', 'italic', 0, 5)).toBe(' \t *ab*')
    expect(marked('snake_case *x*', 'bold', 5, 5)).toBe('snake_case \\*x\\*')
    expect(marked('snake_case *x*', 'bold', 0, 10)).toBe(
      '**snake_case** \\*x\\*',
    )
    // Two marks that stand apart leave the words between them as they are, and nothing is escaped that need not be.
    expect(
      projectComposerBlock({
        kind: 'paragraph',
        text: 'snake_case *x*',
        marks: [
          { start: 0, end: 4, mark: 'bold', value: true },
          { start: 6, end: 10, mark: 'bold', value: true },
        ],
        attrs: {},
      }).text,
    ).toBe('**snak**e_**case** \\*x\\*')
    // The same mark stated twice, or one link twice over, is written once.
    expect(
      projectComposerBlock({
        kind: 'paragraph',
        text: 'snake_case *x*',
        marks: [
          { start: 0, end: 10, mark: 'bold', value: true },
          { start: 0, end: 10, mark: 'bold', value: true },
        ],
        attrs: {},
      }).text,
    ).toBe('**snake_case** \\*x\\*')
    expect(
      projectComposerBlock({
        kind: 'paragraph',
        text: 'snake_case *x*',
        marks: [
          { start: 0, end: 10, mark: 'link', value: 'https://a.test' },
          { start: 3, end: 6, mark: 'link', value: 'https://a.test' },
        ],
        attrs: {},
      }).text,
    ).toBe('[snake_case](https://a.test) \\*x\\*')
  })

  test('links in runs that touch, overlap or stand apart are written as the links they are, and nothing is escaped that need not be', () => {
    const link = (...runs: Array<[number, number, string]>) =>
      projectComposerBlock({
        kind: 'paragraph',
        text: 'snake_case *x*',
        marks: runs.map(([start, end, mark]) => ({
          start,
          end,
          mark: mark === 'bold' ? 'bold' : 'link',
          value: mark === 'bold' ? true : mark,
        })),
        attrs: {},
      }).text
    const a = 'https://a.test'
    const b = 'https://b.test'
    expect(link([0, 2, a], [2, 4, a])).toBe(`[snak](${a})e_case \\*x\\*`)
    expect(link([2, 4, a], [0, 2, a])).toBe(`[snak](${a})e_case \\*x\\*`)
    expect(link([0, 2, a], [1, 4, a])).toBe(`[snak](${a})e_case \\*x\\*`)
    expect(link([0, 2, a], [2, 5, a], [5, 6, a])).toBe(
      `[snake_](${a})case \\*x\\*`,
    )
    expect(link([0, 4, a], [4, 6, a])).toBe(`[snake_](${a})case \\*x\\*`)
    expect(link([0, 2, a], [2, 4, b])).toBe(
      `[sn](${a})[ak](${b})e_case \\*x\\*`,
    )
    expect(link([0, 1, a], [2, 4, a])).toBe(
      `[s](${a})n[ak](${a})e_case \\*x\\*`,
    )
    expect(link([0, 2, a], [2, 4, 'bold'])).toBe(
      `[sn](${a})**ak**e_case \\*x\\*`,
    )
  })

  test('marks nest and are not closed and opened again where another begins inside them', () => {
    const marked = (text: string, ...runs: Array<[number, number, string]>) =>
      projectComposerBlock({
        kind: 'paragraph',
        text,
        marks: runs.map(([start, end, mark]) => ({
          start,
          end,
          mark,
          value: mark === 'link' ? 'https://a.test' : true,
        })),
        attrs: {},
      }).text
    // One bold word with an italic one inside it is one bold run: `**a*b*c**`.
    expect(marked('abc', [0, 3, 'bold'], [1, 2, 'italic'])).toBe('**a*b*c**')
    expect(marked('a b c d', [0, 7, 'italic'], [2, 3, 'code'])).toBe(
      '*a `b` c d*',
    )
    // Code is the innermost mark: what it holds is literal, so another mark is written around it.
    expect(marked('abc', [0, 3, 'highlight'], [1, 2, 'code'])).toBe('==a`b`c==')
    expect(marked('abc', [0, 3, 'bold'], [0, 3, 'italic'])).toBe('***abc***')
    // A mark inside a link does not run across the link's edge: it is closed and opened again there.
    expect(marked('abcdefgh', [0, 5, 'link'], [3, 8, 'bold'])).toBe(
      '[abc**de**](https://a.test)**fgh**',
    )
    // What a person typed (`*#y (0]#`#`*`): an italic run with a code span at its end.
    expect(marked('b(#y (0]##', [2, 10, 'italic'], [9, 10, 'code'])).toBe(
      'b(*#y (0]#`#`*',
    )
  })

  test('a kind the profile does not offer is written as its words, and a line that would start another block stands as typed', () => {
    const kind = (name: string, text: string, marks: object[] = []) =>
      projectComposerBlock({
        kind: name,
        text,
        marks: marks as never,
        attrs: {},
      }).text
    expect(kind('callout', 'a_b_ *x*')).toBe('a_b_ \\*x\\*')
    expect(kind('mystery', 'a_b_ *x*')).toBe('a_b_ \\*x\\*')
    expect(
      kind('toggle', 'a_b_ *x*', [
        { start: 0, end: 1, mark: 'bold', value: true },
      ]),
    ).toBe('**a**_b_ \\*x\\*')
    // A second line that Markdown would read as a list is the person's own line, not a reason to escape the first.
    expect(kind('paragraph', 'a\n* b *c*')).toBe('a\n* b *c*')
    expect(kind('paragraph', 'a\n\n* b')).toBe('a\n\n* b')
    expect(kind('quote', 'a *b*\n- c _d_')).toBe('> a *b*\n> - c _d_')
    expect(kind('code', '*x*\n_y_')).toBe('```\n*x*\n_y_\n```')
  })

  test('a caret in a code block, an empty block or a marked word is placed in its projection and read back', () => {
    const code = projectComposerBlock({
      kind: 'code',
      text: 'ab\ncd',
      marks: [],
      attrs: { language: 'ts' },
    })
    expect(code.text).toBe('```ts\nab\ncd\n```')
    expect(
      [0, 2, 3, 5].map((offset) => projectionOffset(code, offset)),
    ).toEqual([6, 8, 9, 11])
    expect(
      [6, 8, 9, 11, 14].map((offset) => modelOffset(code, offset)),
    ).toEqual([0, 2, 3, 5, 5])
    const empty = projectComposerBlock({
      kind: 'paragraph',
      text: '',
      marks: [],
      attrs: {},
    })
    expect(projectionOffset(empty, 0)).toBe(0)
    expect(modelOffset(empty, 0)).toBe(0)
    const start = projectComposerBlock({
      kind: 'paragraph',
      text: 'ab cd',
      marks: [{ start: 0, end: 2, mark: 'bold', value: true }],
      attrs: {},
    })
    expect(start.text).toBe('**ab** cd')
    expect(
      [0, 1, 2, 3, 5].map((offset) => projectionOffset(start, offset)),
    ).toEqual([2, 3, 6, 7, 9])
    expect(
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((offset) =>
        modelOffset(start, offset),
      ),
    ).toEqual([0, 0, 0, 1, 2, 2, 2, 3, 4, 5])
    const end = projectComposerBlock({
      kind: 'paragraph',
      text: 'x ab',
      marks: [{ start: 2, end: 4, mark: 'bold', value: true }],
      attrs: {},
    })
    expect(end.text).toBe('x **ab**')
    expect(
      [0, 1, 2, 3, 4].map((offset) => projectionOffset(end, offset)),
    ).toEqual([0, 1, 4, 5, 6])
    expect(
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((offset) => modelOffset(end, offset)),
    ).toEqual([0, 1, 2, 2, 2, 3, 4, 4, 4, 4])
  })

  test('a draft that ends in a space is written as the text it is, with no escape for the space', () => {
    const typed = (text: string) =>
      projectComposerBlock({ kind: 'paragraph', text, marks: [], attrs: {} })
        .text
    expect(typed('use snake_case_name and my_var_2 and ')).toBe(
      'use snake_case_name and my_var_2 and ',
    )
    expect(typed('a *b* ')).toBe('a \\*b\\* ')
    expect(typed('snake_case   ')).toBe('snake_case   ')
  })

  test('a mark over a character that would make its delimiters another block is written with that character escaped', () => {
    const star = projectComposerBlock({
      kind: 'paragraph',
      text: '*',
      marks: [{ start: 0, end: 1, mark: 'italic', value: true }],
      attrs: {},
    })
    expect(star.text).toBe('*\\**')
    expect(
      projectComposerBlock({
        kind: 'paragraph',
        text: '-',
        marks: [{ start: 0, end: 1, mark: 'bold', value: true }],
        attrs: {},
      }).text,
    ).toBe('**-**')
  })

  test('an underscore is never syntax in the composer: what is sent has the ones that were typed', () => {
    const typed = (text: string, marks: object[] = []) =>
      projectComposerBlock({
        kind: 'paragraph',
        text,
        marks: marks as never,
        attrs: {},
      }).text
    for (const text of [
      '__init__.py',
      '__main__',
      '_private_',
      '_x_ and __y__',
      'say _hi_ to a_b_c _ and *z*',
      '\\_x',
    ])
      expect(typed(text).replaceAll('\\', '').replace(/\*/gu, '')).toBe(
        text.replaceAll('\\', '').replace(/\*/gu, ''),
      )
    expect(typed('__init__.py')).toBe('__init__.py')
    expect(typed('_private_ and *z*')).toBe('_private_ and \\*z\\*')
    // Inside a mark, a link and a list: written as the characters they are.
    expect(
      typed('__init__', [{ start: 0, end: 8, mark: 'bold', value: true }]),
    ).toBe('**__init__**')
    expect(
      typed('_a b c_', [{ start: 3, end: 4, mark: 'bold', value: true }]),
    ).toBe('_a **b** c_')
    expect(
      typed('__init__.py', [
        { start: 0, end: 8, mark: 'link', value: 'https://a.test/x_y_' },
      ]),
    ).toBe('[__init__](https://a.test/x_y_).py')
    expect(
      projectComposerBlock({
        kind: 'list',
        text: '__init__\n_x_',
        marks: [],
        attrs: {},
      }).text,
    ).toBe('- __init__\n- _x_')
  })

  test('a text read back keeps its underscores as characters, so edit and send again is exact', () => {
    for (const text of [
      '__init__.py',
      '_private_ and __x__',
      '**__init__**',
      '_a **b** c_',
      '[__init__](https://a.test/x_y_).py',
      '- __init__\n- _x_',
      '> _quoted_',
    ]) {
      expect(new ComposerDraft({ registration, text }).text).toBe(text)
    }
  })

  test('a link with no target keeps its words and no syntax', () => {
    for (const value of [null, true, {}, { href: '  ' }, '']) {
      const projected = projectComposerBlock({
        kind: 'paragraph',
        text: 'bare',
        marks: [{ start: 0, end: 4, mark: 'link', value }],
        attrs: {},
      })
      expect(projected.text).toBe('bare')
    }
  })

  test('a written link reads back as the same link', () => {
    const text = 'the [docs **page**](https://example.com/docs "The docs") end'
    const [spec] = importMarkdownBlocks(text)
    expect(spec!.text).toBe('the docs page end')
    expect(spec!.marks).toEqual([
      { start: 9, end: 13, mark: 'bold', value: true },
      {
        start: 4,
        end: 13,
        mark: 'link',
        value: { href: 'https://example.com/docs', title: 'The docs' },
      },
    ])
    // The words, the address and the title survive the round trip.
    expect(
      projectComposerBlock({
        kind: 'paragraph',
        text: spec!.text,
        marks: spec!.marks!,
        attrs: {},
      }).text,
    ).toBe('the [docs **page**](https://example.com/docs "The docs") end')
  })

  test('a caret is read through the map, not guessed from serialized text', () => {
    const projected = projectComposerBlock({
      kind: 'paragraph',
      text: 'a bold move',
      marks: [{ start: 2, end: 6, mark: 'bold', value: null }],
      attrs: {},
    })
    expect(projected.text).toBe('a **bold** move')
    // Before the bold word, inside it, at its end (after the closing `**`), and
    // at the end of the block.
    expect(projectionOffset(projected, 0)).toBe(0)
    expect(projectionOffset(projected, 2)).toBe(4)
    expect(projectionOffset(projected, 5)).toBe(7)
    expect(projectionOffset(projected, 6)).toBe(10)
    expect(projectionOffset(projected, 11)).toBe(15)
    // And back: an offset in the provider's text names a character in the model.
    expect(modelOffset(projected, 4)).toBe(2)
    expect(modelOffset(projected, 7)).toBe(5)
    expect(modelOffset(projected, 16)).toBe(11)
  })
})

describe('the draft', () => {
  test('starts as one empty paragraph and says so', () => {
    expect(draft.blocks()).toHaveLength(1)
    expect(draft.blocks()[0]!.kind).toBe('paragraph')
    expect(draft.text).toBe('')
    expect(draft.isEmpty).toBe(true)
  })

  test('typing is a text operation and the text follows it', () => {
    type('Hello')
    expect(draft.text).toBe('Hello')
    expect(draft.isEmpty).toBe(false)
    expect(draft.currentRevision).toBeGreaterThan(0)
  })

  test('an edit renders the block it touched, and no other', () => {
    draft.reset('First\n\nSecond')
    expect(draft.text).toBe('First\n\nSecond')
    const before = draft.projections
    draft.session.insertText(draft.blocks()[1]!.id, 6, '!')
    expect(draft.text).toBe('First\n\nSecond!')
    // The untouched first block is not rendered into its projection again.
    expect(draft.projections - before).toBe(1)
  })

  describe('what a caret move and a keystroke cost', () => {
    const long = Array.from({ length: 120 }, (_, n) => `para_${n} with *star*`)

    test('a caret move renders nothing', () => {
      draft.reset(long.join('\n\n'))
      const blocks = draft.blocks()
      expect(draft.text.length).toBeGreaterThan(0)
      const before = draft.projections
      for (const block of blocks) {
        draft.offsetOf(block.id, 0)
        draft.offsetOf(block.id, 4)
      }
      draft.positionOf(draft.text.length >> 1)
      expect(draft.projections - before).toBe(0)
    })

    test('a keystroke renders the one block it was typed in, in a long draft', () => {
      draft.reset(long.join('\n\n'))
      const block = draft.blocks()[60]!.id
      expect(draft.text.length).toBeGreaterThan(0)
      const before = draft.projections
      draft.session.insertText(block, 5, 'x')
      expect(draft.text).toContain('\n\npara_x60 with *star*\n\n')
      // Markup characters make the block read its own Markdown back to check
      // what it may send as typed; that is still the one block, once.
      expect(draft.projections - before).toBe(1)
    })

    test('text with nothing to escape is not read back at all', () => {
      draft.reset('plain words')
      const block = only().id
      const before = draft.projections
      draft.session.insertText(block, 5, 'x')
      expect(draft.text).toBe('plainx words')
      expect(draft.projections - before).toBe(1)
    })
  })

  test('the caret offset is a typed position', () => {
    draft.reset('**bold** tail')
    const block = draft.blocks()[0]!.id
    expect(blockText(draft.session, block)).toBe('bold tail')
    expect(draft.text).toBe('**bold** tail')
    // Inside the bold word, the caret sits inside its delimiters.
    expect(draft.offsetOf(block, 0)).toBe(2)
    expect(draft.offsetOf(block, 3)).toBe(5)
    // At the end of it, after the delimiters that close it: the place the next
    // character is typed.
    expect(draft.offsetOf(block, 4)).toBe(8)
  })

  test('a capture is the draft at one revision; later edits are another', () => {
    draft.reset('One')
    const first = draft.capture()
    expect(first.text).toBe('One')
    type(' more')
    const second = draft.capture()
    expect(first.text).toBe('One')
    expect(second.text).toBe('One more')
    expect(second.revision).toBeGreaterThan(first.revision)
  })

  test('a pick’s provider offset becomes a typed position', () => {
    draft.reset('ask :record[Release]{name=person:1}')
    const found = draft.positionOf(4)
    expect(found).not.toBeNull()
    expect(found!.at).toBe(4)
    const end = draft.positionOf(draft.text.length)
    expect(end!.at).toBe(blockText(draft.session, end!.block).length)
  })

  test('inserting a control’s text keeps the space rule', () => {
    draft.reset('hello')
    draft.insert(':skill[Plan]')
    expect(draft.text).toBe('hello :skill[Plan]')
    draft.reset('hello ')
    draft.insert(':skill[Plan]')
    expect(draft.text).toBe('hello :skill[Plan]')
  })

  test('the draft imports the shapes a message has', () => {
    const specs = importMarkdownBlocks(
      '## Title\n\nSome **bold** and `code`.\n\n- one\n- two\n\n```ts\nconst a = 1\n```\n\n---',
    )
    expect(specs.map((spec) => spec.kind)).toEqual([
      'heading',
      'paragraph',
      'list',
      'code',
      'divider',
    ])
    expect(specs[1]!.marks?.map((mark) => mark.mark)).toEqual(['bold', 'code'])
    expect(specs[3]!.attrs).toEqual({ language: 'ts' })
  })

  test('a reopened draft is the same draft', () => {
    const text = '## Title\n\nSome **bold** and `code`.\n\n- one\n- two'
    draft.reset(text)
    expect(draft.text).toBe(text)
    const reopened = new ComposerDraft({ registration, text: draft.text })
    expect(reopened.text).toBe(text)
    expect(reopened.blocks().map((block) => block.kind)).toEqual([
      'heading',
      'paragraph',
      'list',
    ])
  })

  test('an empty draft after a reset is one empty paragraph again', () => {
    draft.reset('Gone')
    draft.reset('')
    expect(draft.blocks()).toHaveLength(1)
    expect(draft.text).toBe('')
    expect(draft.isEmpty).toBe(true)
  })

  test('a pasted code block replaces the empty line it lands on', () => {
    const block = only().id
    const created = draft.insertCodeBlock({
      at: block,
      language: 'ts',
      text: '  a / b',
    })
    // The line the paste landed on is the code block: no empty paragraph is
    // left above it, and the fence word arrives with the text.
    expect(created).toBe(block)
    expect(draft.blocks()).toHaveLength(1)
    expect(draft.blocks()[0]!.kind).toBe('code')
    expect(blockAttrs(draft.session, created).language).toBe('ts')
    expect(draft.text).toBe('```ts\n  a / b\n```')
  })

  test('a pasted code block goes after a line that holds something', () => {
    type('Written')
    const block = only().id
    const created = draft.insertCodeBlock({
      at: block,
      language: '',
      text: 'made',
    })
    expect(created).not.toBe(block)
    expect(draft.blocks().map((part) => part.kind)).toEqual([
      'paragraph',
      'code',
    ])
    expect(draft.text).toBe('Written\n\n```\nmade\n```')
  })

  test('a subscription hears each authored revision', () => {
    const seen: number[] = []
    const stop = draft.subscribe((revision) => seen.push(revision))
    type('a')
    type('b')
    stop()
    type('c')
    expect(seen).toHaveLength(2)
    expect(seen[1]).toBeGreaterThan(seen[0]!)
  })
})

// Leaving a code block is the inverse of the fence that made it: the block the
// caret is in becomes prose where it stands, and the fence word it stated goes
// with the kind.
describe('a code block left for prose', () => {
  test('is the same block, with no fence word of its own', () => {
    // A reopened draft holding a line and an empty code block with its word.
    draft.reset('Before\n\n```ts\n```')
    const [above, block] = draft.blocks().map((part) => part.id)
    if (above === undefined || block === undefined) throw new Error('no draft')
    let changes = 0
    const stop = draft.subscribe(() => {
      changes += 1
    })
    applyDraftOperations(
      draft.session,
      draft.capabilities,
      exitCodeOps(block),
      'draft:code-exit',
    )
    stop()
    // One batch, and the block is where it was: the sibling above it keeps its
    // text, and the block keeps its place after it.
    expect(changes).toBe(1)
    expect(draft.blocks()).toEqual([
      { id: above, kind: 'paragraph', text: 'Before' },
      { id: block, kind: 'paragraph', text: '' },
    ])
  })
})
