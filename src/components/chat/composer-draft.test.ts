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
    expect(project('say _hi_ to a_b')).toBe('say \\_hi\\_ to a_b')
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
      const [block] = importMarkdownBlocks(`see ${written} now`)
      expect(block!.marks.filter((mark) => mark.mark === 'link')).toEqual([])
      expect(projectComposerBlock(block!).text).toBe(`see ${written} now`)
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
