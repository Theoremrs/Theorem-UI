// SOURCING: the interaction grammar of TR-B10 (SPEC-THEOREM-DOCUMENT-ENGINE-2.0
// §6.6) as pure rules: a keystroke, the block's model text and the block
// registration in, one plan of session operations out. Nothing here touches the
// DOM, a session or the network, so each rule's caret placement, undo group and
// literal-entry escape is decided (and tested) without a browser.
import { describe, expect, test } from 'bun:test'
import { grammarFor, markPairsFor, opensSlashMenu, slashQuery } from './grammar'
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

/** The nine marks every text-bearing kind declares. */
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
      edits: [
        { at: 6, remove: 1, insert: '' },
        { at: 0, remove: 2, insert: '' },
      ],
      mark: { key: 'bold', start: 0, length: 4 },
      caret: 4,
    })
  })

  test('a pair inside a line keeps the text around it', () => {
    const result = plan('a **bold*', '*')
    expect(result?.mark).toEqual({ key: 'bold', start: 2, length: 4 })
    expect(result?.caret).toBe(6)
    expect(result?.edits).toEqual([
      { at: 8, remove: 1, insert: '' },
      { at: 2, remove: 2, insert: '' },
    ])
  })

  test('a single backtick pair marks the run code', () => {
    expect(plan('`code', '`')).toEqual({
      edits: [{ at: 0, remove: 1, insert: '' }],
      mark: { key: 'code', start: 0, length: 4 },
      caret: 4,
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
