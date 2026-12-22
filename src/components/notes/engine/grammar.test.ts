// SOURCING: the interaction grammar of TR-B10 (SPEC-THEOREM-DOCUMENT-ENGINE-2.0
// §6.6) as pure rules: a keystroke, the block's model text and the block
// registration in, one plan of session operations out. Nothing here touches the
// DOM, a session or the network, so each rule's caret placement, undo group and
// literal-entry escape is decided (and tested) without a browser.
import { describe, expect, test } from 'bun:test'
import {
  grammarFor,
  markPairsFor,
  opensReferenceMenu,
  opensSlashMenu,
  pairTakenBack,
  referencePlan,
  referenceQuery,
  slashQuery,
} from './grammar'
import type { GrammarContext, GrammarKinds } from './grammar'

/** The roster's kinds, as the grammar may ask about them (fixtures/blocks-registration.json). */
const ROSTER: GrammarKinds = {
  has: (kind) =>
    [
      'paragraph',
      'heading',
      'list',
      'checklist',
      'quote',
      'code',
      'divider',
      'image',
      'embed',
      'table',
    ].includes(kind),
  fields: (kind) =>
    ({
      paragraph: ['text'],
      heading: ['text', 'level'],
      list: ['items', 'style'],
      checklist: ['items'],
      quote: ['text'],
      code: ['text', 'language'],
      divider: [],
    })[kind] ?? [],
}

/** The marks every text-bearing kind declares (ten: the registry's own list). */
const MARKS = [
  'bold',
  'italic',
  'underline',
  'strike',
  'code',
  'link',
  'highlight',
  'mention',
  'citation',
  'reference',
]

function context(overrides: Partial<GrammarContext> = {}): GrammarContext {
  return {
    text: '',
    caret: 0,
    typed: '',
    kind: 'paragraph',
    marks: MARKS,
    kinds: ROSTER,
    ...overrides,
  }
}

/** The plan for typing `typed` into `text` with the caret at `caret`. */
function plan(
  text: string,
  typed: string,
  caret = text.length,
  overrides: Partial<GrammarContext> = {},
) {
  return grammarFor(context({ text, caret, typed, ...overrides }))
}

describe('fence: the third backtick makes a code block', () => {
  test('two backticks and a third become an empty code block, caret inside', () => {
    expect(plan('``', '`')).toEqual({
      edits: [{ at: 0, remove: 2, insert: '' }],
      kind: 'code',
      caret: 0,
    })
  })

  test('a fence typed on a line after a line break ends the text there and opens a code block after it', () => {
    expect(plan('Before\n``', '`')).toEqual({
      edits: [{ at: 6, remove: 3, insert: '' }],
      after: { kind: 'code', text: '' },
      caret: 'after',
    })
    expect(plan('a\nb\n``', '`')?.edits).toEqual([
      { at: 3, remove: 3, insert: '' },
    ])
    // Not at the end of the text, and not three on a line with other words, it is typing.
    expect(plan('Before\n``x', '`', 8)).toBeNull()
    expect(plan('Before\nsee ``', '`')).toBeNull()
  })

  test('one backtick is not the trigger', () => {
    expect(plan('`', '`')).toBeNull()
  })

  test('backticks elsewhere in the block are not the trigger', () => {
    expect(plan('a``', '`')).toBeNull()
  })

  test('a literal escape keeps the characters', () => {
    expect(plan('\\``', '`')).toBeNull()
  })

  test('inside a code block nothing triggers: its text is literal', () => {
    expect(plan('``', '`', 2, { kind: 'code', marks: [] })).toBeNull()
  })

  test('a roster whose code kind carries no code mark does not trigger', () => {
    expect(plan('``', '`', 2, { marks: ['bold', 'italic'] })).toBeNull()
  })
})

describe('divider: the third hyphen makes a rule and a usable line', () => {
  test('two hyphens and a third become a divider plus a paragraph', () => {
    expect(plan('--', '-')).toEqual({
      edits: [{ at: 0, remove: 2, insert: '' }],
      kind: 'divider',
      after: { kind: 'paragraph', text: '' },
      caret: 'after',
    })
  })

  test('a hyphen inside a word is not the trigger', () => {
    expect(plan('a--', '-')).toBeNull()
  })

  test('a roster without a divider kind does not trigger', () => {
    const kinds: GrammarKinds = { ...ROSTER, has: (kind) => kind !== 'divider' }
    expect(plan('--', '-', 2, { kinds })).toBeNull()
  })
})

describe('heading: a run of hashes and a space', () => {
  test('one hash and a space make a level 1 heading', () => {
    expect(plan('#', ' ')).toEqual({
      edits: [{ at: 0, remove: 1, insert: '' }],
      kind: 'heading',
      attrs: { level: 1 },
      caret: 0,
    })
  })

  test('three hashes make a level 3 heading', () => {
    expect(plan('###', ' ')?.attrs).toEqual({ level: 3 })
  })

  test('seven hashes are past the last level and stay text', () => {
    expect(plan('#######', ' ')).toBeNull()
  })

  test('a hash with anything after it is not the trigger', () => {
    expect(plan('#x', ' ')).toBeNull()
  })

  test('a hash mid-line is not the trigger', () => {
    expect(plan('a #', ' ')).toBeNull()
  })

  test('an escaped hash stays literal', () => {
    expect(plan('\\#', ' ')).toBeNull()
  })

  test('a level the roster does not declare is not written', () => {
    const kinds: GrammarKinds = {
      ...ROSTER,
      fields: (kind) => (kind === 'heading' ? ['text'] : ROSTER.fields(kind)),
    }
    expect(plan('##', ' ', 2, { kinds })?.attrs).toBeUndefined()
  })
})

describe('list and checklist markers', () => {
  test('a hyphen and a space make a bullet list', () => {
    expect(plan('-', ' ')).toEqual({
      edits: [{ at: 0, remove: 1, insert: '' }],
      kind: 'list',
      attrs: { style: 'bullet' },
      caret: 0,
    })
  })

  test('an asterisk and a space make a bullet list too', () => {
    expect(plan('*', ' ')?.kind).toBe('list')
  })

  test('a number and a period make an ordered list', () => {
    expect(plan('1.', ' ')).toEqual({
      edits: [{ at: 0, remove: 2, insert: '' }],
      kind: 'list',
      attrs: { style: 'ordered' },
      caret: 0,
    })
  })

  test('an empty pair of brackets makes a checklist', () => {
    expect(plan('[]', ' ')?.kind).toBe('checklist')
    expect(plan('[ ]', ' ')?.kind).toBe('checklist')
  })

  test('a marker is characters that were typed: text a mark made is not one', () => {
    expect(plan('#', ' ')?.kind).toBe('heading')
    expect(plan('#', ' ', 1, { marked: [[0, 1]] })).toBeNull()
    expect(plan('-', ' ', 1, { marked: [[0, 1]] })).toBeNull()
  })

  test('a marker with text after it is not the trigger', () => {
    expect(plan('-x', ' ')).toBeNull()
  })

  test('a greater-than and a space make a quote', () => {
    expect(plan('>', ' ')?.kind).toBe('quote')
  })

  test('a list style the roster does not declare is not written', () => {
    const kinds: GrammarKinds = {
      ...ROSTER,
      fields: (kind) => (kind === 'list' ? ['items'] : ROSTER.fields(kind)),
    }
    expect(plan('-', ' ', 1, { kinds })?.attrs).toBeUndefined()
  })
})

describe('formatting pairs', () => {
  test('a closing ** marks the run bold and drops the delimiters', () => {
    expect(plan('**bold*', '*')).toEqual({
      // The edits are in the text with the typed closer in (`**bold**`).
      edits: [
        { at: 6, remove: 2, insert: '' },
        { at: 0, remove: 2, insert: '' },
      ],
      insertTyped: true,
      closer: { delimiter: '**', wordFollowing: false },
      mark: { key: 'bold', start: 0, length: 4 },
      caret: 4,
    })
  })

  test('a pair inside a line keeps the text around it', () => {
    const result = plan('a **bold*', '*')
    expect(result?.mark).toEqual({ key: 'bold', start: 2, length: 4 })
    expect(result?.caret).toBe(6)
    expect(result?.edits).toEqual([
      { at: 8, remove: 2, insert: '' },
      { at: 2, remove: 2, insert: '' },
    ])
  })

  test('a single backtick pair marks the run code', () => {
    expect(plan('`code', '`')).toEqual({
      edits: [
        { at: 5, remove: 1, insert: '' },
        { at: 0, remove: 1, insert: '' },
      ],
      insertTyped: true,
      mark: { key: 'code', start: 0, length: 4 },
      caret: 4,
    })
  })

  test('a pair that Markdown does not read as emphasis stays the text that was typed', () => {
    // `_` opens and closes nothing inside a word, so identifiers are not italic.
    expect(plan('snake_case', '_')).toBeNull()
    expect(plan('use snake_case', '_')).toBeNull()
    expect(plan('my_var', '_')).toBeNull()
    expect(plan('foo__bar_', '_')).toBeNull()
    expect(plan('foo__bar', '_')).toBeNull()
    // A delimiter beside a space does not open or close: arithmetic and lists of stars stay text.
    expect(plan('2 * 3 ', '*')).toBeNull()
    expect(plan('* a', '*')).toBeNull()
    expect(plan('*a ', '*')).toBeNull()
    expect(plan('~~ a~', '~')).toBeNull()
    expect(plan('~~a ~', '~')).toBeNull()
    expect(plan('~~a~', '~')?.mark?.key).toBe('strike')
    expect(plan('`a ', '`')).toBeNull()
    // The same delimiters at the edge of a word or after punctuation are emphasis.
    expect(plan('_x', '_')?.mark).toEqual({
      key: 'italic',
      start: 0,
      length: 1,
    })
    expect(plan('see _x', '_')?.mark).toEqual({
      key: 'italic',
      start: 4,
      length: 1,
    })
    expect(plan('(_x', '_')?.mark).toEqual({
      key: 'italic',
      start: 1,
      length: 1,
    })
    expect(plan('*star', '*')?.mark).toEqual({
      key: 'italic',
      start: 0,
      length: 4,
    })
    // `*` may stand inside a word, as CommonMark says.
    expect(plan('a*b', '*')?.mark).toEqual({
      key: 'italic',
      start: 1,
      length: 1,
    })
    expect(plan('__init_', '_')?.mark).toEqual({
      key: 'bold',
      start: 0,
      length: 4,
    })
  })

  test('a closer that is one only because nothing follows it is taken back when the next character says so', () => {
    // `_` and a run that ends in punctuation: whether Markdown reads them as closing depends on the next character.
    const underscore = plan('_x', '_')!
    expect(pairTakenBack(underscore, 'y')).toBe(true)
    expect(pairTakenBack(underscore, '7')).toBe(true)
    expect(pairTakenBack(underscore, '_')).toBe(true)
    expect(pairTakenBack(underscore, ' ')).toBe(false)
    expect(pairTakenBack(underscore, '.')).toBe(false)
    const punctuated = plan('*x))', '*')!
    expect(pairTakenBack(punctuated, 'c')).toBe(true)
    expect(pairTakenBack(punctuated, '*')).toBe(true)
    expect(pairTakenBack(punctuated, ' ')).toBe(false)
    // A run that ends in a word character is a pair whatever word follows; only its own delimiter goes on.
    const word = plan('*x', '*')!
    expect(pairTakenBack(word, 'c')).toBe(false)
    expect(pairTakenBack(word, '*')).toBe(true)
    const bold = plan('**x*', '*')!
    expect(pairTakenBack(bold, '*')).toBe(true)
    expect(pairTakenBack(bold, 'c')).toBe(false)
    // A code span has no flanking: nothing takes it back.
    const code = plan('`(x)', '`')!
    expect(pairTakenBack(code, 'c')).toBe(false)
    expect(pairTakenBack(code, '`')).toBe(false)
    expect(plan('**x)', '*')).toBeNull()
    expect(plan('`(x)', '`')?.mark).toEqual({
      key: 'code',
      start: 0,
      length: 3,
    })
  })

  test('a delimiter inside a code span is its characters, and opens and closes nothing', () => {
    // `)_-` is code: the `_` in it is not the opener of the italic that the next `_` would close.
    const text = 'c )_-#(('
    expect(plan(text, '_')?.mark?.key).toBe('italic')
    expect(plan(text, '_', text.length, { literal: [[2, 5]] })).toBeNull()
    expect(plan('c )_- a _b', '_', 10, { literal: [[2, 5]] })?.mark).toEqual({
      key: 'italic',
      start: 8,
      length: 1,
    })
  })

  test('emphasis typed inside a backtick that is not closed yet waits, because the backtick may make it code', () => {
    expect(plan('a `b *c', '*')?.mark).toBeUndefined()
    expect(plan('a `b _c d_', '_', 10)).toBeNull()
    // Closed, the backtick is behind it.
    expect(plan('a `b` *c', '*')?.mark?.key).toBe('italic')
    // And the code pair itself still closes.
    expect(plan('a `b *c', '`')?.mark?.key).toBe('code')
  })

  test('a closer after a backslash is an escaped character, not a closer', () => {
    expect(plan('*b\\', '*')).toBeNull()
    expect(plan('**b\\*', '*')).toBeNull()
    // Two backslashes are one backslash, and the closer after them is a closer.
    expect(plan('*b\\\\', '*')?.mark).toEqual({
      key: 'italic',
      start: 0,
      length: 3,
    })
  })

  test('a mark the roster does not declare is not applied', () => {
    expect(plan('**bold*', '*', 7, { marks: ['italic'] })).toBeNull()
  })

  test('an empty pair marks nothing', () => {
    expect(plan('**', '*')).toBeNull()
  })

  test('an escaped opener stays literal', () => {
    expect(plan('\\**bold*', '*')).toBeNull()
  })

  test('literal text kinds get no marks', () => {
    expect(plan('**bold*', '*', 7, { kind: 'code', marks: [] })).toBeNull()
  })

  test('a mark pair is not typed in a kind that declares no such mark', () => {
    expect(markPairsFor(['bold'])).toEqual([
      ['**', 'bold'],
      ['__', 'bold'],
    ])
  })
})

describe('the slash menu', () => {
  test('a slash on an empty block opens the menu', () => {
    expect(opensSlashMenu(context({ typed: '/' }))).toBe(true)
  })

  test('a slash after text does not', () => {
    expect(opensSlashMenu(context({ text: 'a', caret: 1, typed: '/' }))).toBe(
      false,
    )
  })

  test('the query is what was typed after the slash', () => {
    expect(slashQuery('/head', 5)).toEqual({ start: 0, query: 'head' })
    expect(slashQuery('', 0)).toBeNull()
    expect(slashQuery('plain', 5)).toBeNull()
  })
})

describe('the grammar stays out of the way', () => {
  test('nothing triggers while an IME composition is open', () => {
    expect(plan('##', ' ', 2, { composing: true })).toBeNull()
  })

  test('nothing triggers in a kind that declares no text', () => {
    expect(plan('##', ' ', 2, { kind: 'divider', marks: [] })).toBeNull()
  })

  test('a modifier key is not a trigger', () => {
    expect(plan('##', ' ', 2, { modified: true })).toBeNull()
  })

  test('a selection replaces text instead of triggering', () => {
    expect(plan('##', ' ', 1, { selectionEnd: 2 })).toBeNull()
  })

  test('ordinary typing produces no plan', () => {
    expect(plan('hello', 'o')).toBeNull()
  })
})

describe('`@`: the scoped object lookup', () => {
  test('an at-sign at a word’s start opens the lookup', () => {
    expect(opensReferenceMenu(context({ typed: '@' }))).toBe(true)
    expect(
      opensReferenceMenu(context({ text: 'see ', caret: 4, typed: '@' })),
    ).toBe(true)
    // A bracketed or quoted start is still the start of a word.
    expect(
      opensReferenceMenu(context({ text: '(', caret: 1, typed: '@' })),
    ).toBe(true)
  })

  test('an at-sign inside a word is an address, not a lookup', () => {
    expect(
      opensReferenceMenu(context({ text: 'ada', caret: 3, typed: '@' })),
    ).toBe(false)
  })

  test('an escaped at-sign stays the character a person typed', () => {
    expect(
      opensReferenceMenu(context({ text: '\\', caret: 1, typed: '@' })),
    ).toBe(false)
  })

  test('a kind that declares no reference mark gets no lookup', () => {
    expect(
      opensReferenceMenu(
        context({ typed: '@', kind: 'code', marks: ['bold', 'italic'] }),
      ),
    ).toBe(false)
  })

  test('nothing opens while an IME composition runs, or under a modifier', () => {
    expect(opensReferenceMenu(context({ typed: '@', composing: true }))).toBe(
      false,
    )
    expect(opensReferenceMenu(context({ typed: '@', modified: true }))).toBe(
      false,
    )
  })

  test('a selection replaces text instead of opening the lookup', () => {
    expect(
      opensReferenceMenu(context({ typed: '@', caret: 2, selectionEnd: 4 })),
    ).toBe(false)
  })

  test('the query is what was typed after the at-sign', () => {
    expect(referenceQuery('@th', 3)).toEqual({ start: 0, query: 'th' })
    expect(referenceQuery('see @no', 7)).toEqual({ start: 4, query: 'no' })
    expect(referenceQuery('@', 1)).toEqual({ start: 0, query: '' })
    // A `@` that continues a word is not a query the way it was not a trigger.
    expect(referenceQuery('ada@theorem', 11)).toBeNull()
    expect(referenceQuery('\\@th', 4)).toBeNull()
    // A space ends the run, so a sentence after it is prose.
    expect(referenceQuery('@Theorem now', 12)).toBeNull()
    expect(referenceQuery('plain', 5)).toBeNull()
  })

  test('a pick replaces the typed run and carries the target, in one plan', () => {
    const target = { type: 'document', id: 'doc-1' }
    expect(referencePlan('see @th', 7, { label: 'Theorem', target })).toEqual({
      // The typed `@th` leaves the text; the title takes its place.
      edits: [{ at: 4, remove: 3, insert: 'Theorem' }],
      reference: { start: 4, length: 7, target },
      caret: 11,
    })
  })

  test('a pick with no run to replace, or no title, places nothing', () => {
    const target = { type: 'document', id: 'doc-1' }
    expect(
      referencePlan('no trigger', 10, { label: 'Theorem', target }),
    ).toBeNull()
    expect(referencePlan('@th', 3, { label: '   ', target })).toBeNull()
  })
})
