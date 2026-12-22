// SOURCING: SPEC-THEOREM-DOCUMENT-ENGINE-2.0 §6.6 and TR-B10 -- the interaction
// grammar a person types with, as pure rules. A rule reads the block's model
// text, the caret and the effective block registration, and answers with one
// plan: text edits, a kind, attributes, a mark and a following block. The
// caller applies the plan as ONE session transaction, so a transform is one
// commit and one undo step, and no rule ever needs a whole-document read.
//
// The plan's edits carry the coordinates of the text BEFORE the keystroke and
// are applied in the order given, which is descending: deleting the closing
// delimiter first leaves the opening one's offset valid. The character that
// triggered the rule is never inserted -- it is the rule's own punctuation, not
// the person's text.
//
// Nothing is guessed: a rule only fires when the registration declares the kind
// and field it would write, so a roster that drops `divider` (or `heading`'s
// `level`) simply stops offering that transform.
//
// `@` -- the scoped object lookup -- is here as of owner decision D
// (STAGE-4-GRAPH.md): the registry declares a valued `reference` mark, so a typed
// `@` has a mark the canonical read path keeps. The trigger opens a lookup; what
// a person picks becomes one transaction (delete the typed run, insert the
// target's title, carry the target on the mark), which is one undo step like
// every other rule in this file. The lookup itself is the host's: this module
// decides when `@` means "look something up", never what is looked up.
/** A typed inline reference, carried by the page's `reference` mark. */
export interface Reference {
  readonly type: string
  readonly id: string
  readonly [key: string]: unknown
}

/** One text replacement inside the block, in the coordinates of the typed text. */
export interface TextEdit {
  /** UTF-16 offset in the text before the keystroke. */
  readonly at: number
  /** UTF-16 units removed at `at`. */
  readonly remove: number
  readonly insert: string
}

/** The character that opens the object lookup. */
export const REFERENCE_TRIGGER = '@'

/**
 * The mark a placed reference is carried by.
 *
 * The registry spells the same string (`InlineToolKind::Reference`,
 * `theorem-block-registry`); this is the grammar's own copy of one key, not a
 * roster: whether the block may carry it is read from `context.marks`.
 */
export const REFERENCE_MARK = 'reference'

/** Everything one keystroke should do, as one transaction. */
export interface GrammarPlan {
  readonly edits: readonly TextEdit[]
  /** The kind the block becomes, when the rule converts it. */
  readonly kind?: string
  /** Declared attributes to write beside the kind (`level`, `style`). */
  readonly attrs?: Readonly<Record<string, unknown>>
  /**
   * The typed character goes in first, as a step of its own, and `edits` are in the text with it in. One undo
   * then takes the transform back and leaves what was typed (`*star*`), as it was before the shortcut.
   */
  readonly insertTyped?: true
  /**
   * The closer of a typed pair, for the next keystroke: the delimiter's run goes on if its character comes
   * again, and a closer that is right-flanking only because nothing follows it (`_`, or a run that ends in
   * punctuation: `*x))*c` is not emphasis) stops being one when a word character follows. The next character
   * is not typed yet, so the caller asks {@link pairTakenBack} when it is, and takes the transform back.
   */
  readonly closer?: {
    readonly delimiter: string
    readonly wordFollowing: boolean
  }
  /** A mark to apply to the resulting text, after the edits. */
  readonly mark?: {
    readonly key: string
    readonly start: number
    readonly length: number
  }
  /**
   * A typed reference to place over the resulting text, after the edits.
   *
   * Separate from {@link GrammarPlan.mark} because a reference carries its
   * target: it is placed by `reference-place`, not by a boolean `mark`, and the
   * value is what makes it survive the canonical read path.
   */
  readonly reference?: {
    readonly start: number
    readonly length: number
    readonly target: Reference
  }
  /** A block to add directly after this one (a divider's following line). */
  readonly after?: { readonly kind: string; readonly text: string }
  /** Where the caret lands: an offset in the resulting block, or the added one. */
  readonly caret: number | 'after'
}

/** What the grammar may ask the effective registration about a kind. */
export interface GrammarKinds {
  readonly has: (kind: string) => boolean
  /** The data fields the kind declares, by name. */
  readonly fields: (kind: string) => readonly string[]
}

/** One keystroke, the block it lands in, and the roster it is read against. */
export interface GrammarContext {
  /** The block's model text before the keystroke (UTF-16). */
  readonly text: string
  /** Caret offset in that text, UTF-16. */
  readonly caret: number
  /** The character the keystroke would insert. */
  readonly typed: string
  /** The block's canonical kind. */
  readonly kind: string
  /** The mark keys this kind declares (`descriptor.inlineTools`). */
  readonly marks: readonly string[]
  readonly kinds: GrammarKinds
  /** The end of a non-collapsed selection: a replacement is not a trigger. */
  readonly selectionEnd?: number
  /** True while an IME composition owns the block's text. */
  readonly composing?: boolean
  /** True when a shortcut modifier was held. */
  readonly modified?: boolean
  /** The ranges of the text that are literal (a code mark's): a delimiter inside one opens and closes nothing. */
  readonly literal?: ReadonlyArray<readonly [number, number]>
  /** The ranges any mark covers: a marker is the characters that were typed, not text a mark made. */
  readonly marked?: ReadonlyArray<readonly [number, number]>
}

/**
 * The delimiters a mark can be typed with.
 *
 * This is the grammar's own vocabulary, not the roster's: the roster says which
 * marks exist (and `underline`, `link`, `mention` and `citation` are placed by a
 * tool rather than typed), while which characters close a run is a typing
 * convention. A mark the table does not know is simply not typed -- it is still
 * applied by the toolbar.
 */
export const MARK_PAIRS: Readonly<Record<string, readonly string[]>> = {
  bold: ['**', '__'],
  italic: ['*', '_'],
  strike: ['~~'],
  code: ['`'],
  highlight: ['=='],
}

/**
 * The `[delimiter, markKey]` pairs this block can be typed with, longest
 * delimiter first so `**` is read before `*`.
 */
export function markPairsFor(
  marks: readonly string[],
): Array<[string, string]> {
  const pairs: Array<[string, string]> = []
  for (const mark of marks) {
    for (const delimiter of MARK_PAIRS[mark] ?? [])
      pairs.push([delimiter, mark])
  }
  return pairs.sort((a, b) => b[0].length - a[0].length)
}

/** A marker a rule writes at the start of a block, and what it makes. */
interface Marker {
  readonly pattern: RegExp
  readonly kind: string
  /** The attribute the kind takes the marker's meaning in, when it declares one. */
  readonly attr?: {
    readonly field: string
    readonly of: (m: RegExpMatchArray) => unknown
  }
}

const MARKERS: readonly Marker[] = [
  {
    pattern: /^(#{1,6})$/,
    kind: 'heading',
    attr: {
      field: 'level',
      of: (match) => (match[1] ?? '').length,
    },
  },
  {
    pattern: /^[-*+]$/,
    kind: 'list',
    attr: { field: 'style', of: () => 'bullet' },
  },
  {
    pattern: /^\d{1,3}[.)]$/,
    kind: 'list',
    attr: { field: 'style', of: () => 'ordered' },
  },
  { pattern: /^\[(?: |x|X)?\]$/, kind: 'checklist' },
  { pattern: /^>$/, kind: 'quote' },
]

/** Whether the marker was typed as a literal, with a backslash in front. */
const escaped = (text: string) => text.startsWith('\\')

/** A kind whose text is literal: it declares no inline tool, so no mark or
 * marker is typed inside it (a code block's backticks stay backticks). */
const isLiteral = (context: GrammarContext) => context.marks.length === 0

/** The attribute a converted kind takes, when it declares the field. */
function attrFor(
  marker: Marker,
  match: RegExpMatchArray,
  kinds: GrammarKinds,
): Record<string, unknown> | undefined {
  if (marker.attr === undefined) return undefined
  if (!kinds.fields(marker.kind).includes(marker.attr.field)) return undefined
  return { [marker.attr.field]: marker.attr.of(match) }
}

/** The rule for a marker at the start of the block (`#`, `-`, `1.`, `[ ]`, `>`). */
function markerPlan(context: GrammarContext): GrammarPlan | null {
  if (context.typed !== ' ') return null
  if (context.caret !== context.text.length) return null
  if (escaped(context.text)) return null
  // `*#*` is an italic `#`, not a marker typed at the start of the block.
  if (context.marked?.some(([from, to]) => to > from)) return null
  for (const marker of MARKERS) {
    const match = marker.pattern.exec(context.text)
    if (match === null) continue
    if (!context.kinds.has(marker.kind)) return null
    const attrs = attrFor(marker, match, context.kinds)
    return {
      edits: [{ at: 0, remove: context.text.length, insert: '' }],
      kind: marker.kind,
      ...(attrs === undefined ? {} : { attrs }),
      caret: 0,
    }
  }
  return null
}

/**
 * The rule for three backticks: a code block, the caret inside it. On the first line it makes the block a
 * code block; on a line after a line break (Shift+Enter) it ends the text there and opens a code block after
 * it, so a fence typed under a sentence is a fence and not half of one that is sent as it is.
 */
function fencePlan(context: GrammarContext): GrammarPlan | null {
  if (context.typed !== '`') return null
  if (context.caret !== context.text.length) return null
  const lineStart = context.text.lastIndexOf('\n') + 1
  if (context.text.slice(lineStart) !== '``') return null
  if (!context.marks.includes('code')) return null
  if (!context.kinds.has('code')) return null
  if (lineStart === 0)
    return { edits: [{ at: 0, remove: 2, insert: '' }], kind: 'code', caret: 0 }
  return {
    edits: [{ at: lineStart - 1, remove: 3, insert: '' }],
    after: { kind: 'code', text: '' },
    caret: 'after',
  }
}

/** The rule for three hyphens: a divider and a line to keep writing on. */
function dividerPlan(context: GrammarContext): GrammarPlan | null {
  if (context.typed !== '-') return null
  if (context.text !== '--' || context.caret !== 2) return null
  if (!context.kinds.has('divider')) return null
  if (!context.kinds.has('paragraph')) return null
  return {
    edits: [{ at: 0, remove: 2, insert: '' }],
    kind: 'divider',
    after: { kind: 'paragraph', text: '' },
    caret: 'after',
  }
}

const isSpace = (char: string | undefined) =>
  char === undefined || /\s/u.test(char)
const isPunctuation = (char: string | undefined) =>
  char !== undefined && /[\p{P}\p{S}]/u.test(char)

/**
 * Whether a run of `delimiter` between `before` and `after` can open emphasis, as CommonMark reads it: the
 * character after it is not a space, and not punctuation unless the one before is a space or punctuation
 * (left-flanking); and for `_` it may not stand inside a word, so `snake_case` opens nothing.
 */
function canOpen(
  delimiter: string,
  before: string | undefined,
  after: string | undefined,
): boolean {
  // A code span has no flanking rule: only the spaces at its edges, which Markdown strips.
  if (delimiter === '`') return !isSpace(after)
  const left =
    !isSpace(after) &&
    (!isPunctuation(after) || isSpace(before) || isPunctuation(before))
  if (!left) return false
  if (delimiter[0] !== '_') return true
  const right =
    !isSpace(before) &&
    (!isPunctuation(before) || isSpace(after) || isPunctuation(after))
  return !right || isPunctuation(before)
}

/** Whether a run of `delimiter` can close emphasis: the mirror of {@link canOpen}. */
function canClose(
  delimiter: string,
  before: string | undefined,
  after: string | undefined,
): boolean {
  if (delimiter === '`') return !isSpace(before)
  const right =
    !isSpace(before) &&
    (!isPunctuation(before) || isSpace(after) || isPunctuation(after))
  if (!right) return false
  if (delimiter[0] !== '_') return true
  const left =
    !isSpace(after) &&
    (!isPunctuation(after) || isSpace(before) || isPunctuation(before))
  return !left || isPunctuation(after)
}

/**
 * The rule for a typed pair (`**bold**`): the delimiters leave the text and the
 * run between them takes the mark.
 *
 * Only a pair that closes at the caret is read, which is what a person types:
 * the run is between the last opening delimiter and the character just typed.
 * And only a pair that Markdown reads as emphasis: the opener must be able to
 * open and the closer to close by CommonMark's flanking rules, so `2 * 3 * 4`
 * and `snake_case_name` stay the text that was typed and what is sent says
 * what was typed.
 */
function pairPlan(context: GrammarContext): GrammarPlan | null {
  if (context.caret !== context.text.length) return null
  const text = context.text
  // What delimiters are looked for in: the text with a code mark's characters blanked.
  const scan = [...text]
    .map((char, index) =>
      context.literal?.some(([from, to]) => index >= from && index < to)
        ? ' '
        : char,
    )
    .join('')
  // A backtick that is not closed yet may close later, and then what is inside it is code, not emphasis.
  const codeOpen = (scan.match(/`/gu)?.length ?? 0) % 2 === 1
  for (const [delimiter, mark] of markPairsFor(context.marks)) {
    const length = delimiter.length
    if (context.typed !== delimiter[length - 1]) continue
    if (codeOpen && delimiter !== '`') continue
    // The closer is the typed character plus whatever of the delimiter's tail
    // is already in the text.
    const closerStart = text.length - (length - 1)
    if (closerStart < 0) continue
    if (length > 1 && !scan.endsWith(delimiter.slice(0, length - 1))) continue
    // A backslash before the closer makes it a character, not a closer (`*b\*`).
    if (/(?<!\\)(?:\\\\)*\\$/u.test(text.slice(0, closerStart))) continue
    const opener = scan.lastIndexOf(delimiter, closerStart - 1)
    if (opener < 0) continue
    // An escaped opener is a literal, not a mark.
    if (opener > 0 && text[opener - 1] === '\\') continue
    // A shorter delimiter inside a longer run is part of that run: the second
    // `*` of a `**` is not the opener of an italic run, so typing `**bold**`
    // never turns into an italic halfway through.
    if (length === 1 && opener > 0 && scan[opener - 1] === delimiter) continue
    const contentStart = opener + length
    const run = text.slice(contentStart, closerStart)
    if (run.length === 0) continue
    if (scan.slice(contentStart, closerStart).includes(delimiter)) continue
    if (!canOpen(delimiter, text[opener - 1], run[0])) continue
    if (!canClose(delimiter, run.at(-1), undefined)) continue
    return {
      // In the text with the typed closer in, closer first so the opener's offset stays valid.
      edits: [
        { at: closerStart, remove: text.length + 1 - closerStart, insert: '' },
        { at: opener, remove: length, insert: '' },
      ],
      insertTyped: true,
      ...(delimiter === '`'
        ? {}
        : {
            closer: {
              delimiter,
              wordFollowing: delimiter[0] === '_' || isPunctuation(run.at(-1)),
            },
          }),
      mark: { key: mark, start: opener, length: run.length },
      caret: opener + run.length,
    }
  }
  return null
}

/** Whether `next`, typed right after a pair, means that what closed was not a closer after all. */
export function pairTakenBack(plan: GrammarPlan, next: string): boolean {
  if (plan.closer === undefined) return false
  return (
    next === plan.closer.delimiter[0] ||
    (plan.closer.wordFollowing && /^[\p{L}\p{N}]$/u.test(next))
  )
}

/** The plan for one keystroke, or null when the keystroke is ordinary typing. */
export function grammarFor(context: GrammarContext): GrammarPlan | null {
  if (context.composing === true) return null
  if (context.modified === true) return null
  if (
    context.selectionEnd !== undefined &&
    context.selectionEnd !== context.caret
  )
    return null
  if (context.typed.length !== 1) return null
  if (isLiteral(context)) return null
  return (
    fencePlan(context) ??
    dividerPlan(context) ??
    markerPlan(context) ??
    pairPlan(context)
  )
}

/** Whether a keystroke opens the block menu: a slash on a line of its own. */
export function opensSlashMenu(context: GrammarContext): boolean {
  if (context.composing === true) return false
  if (context.typed !== '/') return false
  if (context.caret !== context.text.length) return false
  return context.text.trim().length === 0
}

/**
 * The menu's query: the text typed after the slash the caret sits in.
 *
 * Read from the block's own text, so filtering costs no serialization.
 */
export function slashQuery(
  text: string,
  caret: number,
): { readonly start: number; readonly query: string } | null {
  const before = text.slice(0, Math.max(0, Math.min(caret, text.length)))
  const start = before.lastIndexOf('/')
  if (start < 0) return null
  const query = before.slice(start + 1)
  if (/\s/.test(query)) return null
  return { start, query }
}

/**
 * Whether a typed `@` opens the object lookup.
 *
 * The Notes surface's own trigger rule (the Markdown editor's
 * `NOTE_TRIGGERS`): `@` starts a lookup at the start of a word. `hello@example.com`
 * is an address, so the character before the trigger decides; `\@` is a literal
 * at-sign.
 */
export function opensReferenceMenu(context: GrammarContext): boolean {
  if (context.composing === true) return false
  if (context.modified === true) return false
  if (context.typed !== REFERENCE_TRIGGER) return false
  if (
    context.selectionEnd !== undefined &&
    context.selectionEnd !== context.caret
  )
    return false
  // A kind that declares no reference mark cannot carry one (code, a divider).
  if (!context.marks.includes(REFERENCE_MARK)) return false
  return opensWord(context.text, context.caret)
}

/**
 * Whether `index` in `text` is where a trigger starts a word.
 *
 * The line's start, or after anything that is not a letter or a digit: a space,
 * an opening bracket, a dash. A letter or digit before it is the middle of a
 * word -- an address, an identifier -- and a backslash escapes it.
 */
function opensWord(text: string, index: number): boolean {
  const before = index > 0 ? text[index - 1] : undefined
  if (before === undefined) return true
  if (before === '\\') return false
  return !/[\p{L}\p{N}]/u.test(before)
}

/**
 * The lookup's query: the text typed after the `@` the caret sits in.
 *
 * Read from the block's own text. A space ends the query, and so does a `@`
 * that continues a word -- the same rule that decided it was a trigger.
 */
export function referenceQuery(
  text: string,
  caret: number,
): { readonly start: number; readonly query: string } | null {
  const before = text.slice(0, Math.max(0, Math.min(caret, text.length)))
  const start = before.lastIndexOf(REFERENCE_TRIGGER)
  if (start < 0) return null
  if (!opensWord(before, start)) return null
  const query = before.slice(start + 1)
  if (/\s/.test(query)) return null
  return { start, query }
}

/** What a person picked from the lookup: the text to write, and what it means. */
export interface ReferenceChoice {
  /** The text the reference covers (an object's title). */
  readonly label: string
  /** The node the reference names. */
  readonly target: Reference
}

/**
 * The plan for picking an object from the `@` lookup.
 *
 * One transaction, like every rule here: the typed `@query` run leaves the text,
 * the chosen object's title takes its place, and the target rides the mark over
 * that title. The caller applies the plan as one session transaction, so the
 * edit and the reference are one commit and one undo step -- a reference that
 * could be undone without its text (or the other way round) would leave a
 * mark over prose that no longer says what it names.
 */
export function referencePlan(
  text: string,
  caret: number,
  choice: ReferenceChoice,
): GrammarPlan | null {
  const found = referenceQuery(text, caret)
  if (found === null) return null
  const label = choice.label.trim()
  if (label.length === 0) return null
  return {
    edits: [{ at: found.start, remove: caret - found.start, insert: label }],
    reference: {
      start: found.start,
      length: label.length,
      target: choice.target,
    },
    caret: found.start + label.length,
  }
}
