// SOURCING: @codemirror/language (the Lezer highlight style the composer's
// code already uses, and the language list a fence word is resolved in),
// @codemirror/language-data (every language a fence may name, by alias and
// extension), @codemirror/view (the content attributes a code block states),
// @lezer/highlight (the tags that style is written in), and the palette's own
// ink/appearance colors the composer draws in today.
//
// One configuration for both composers' code blocks: the Markdown composer's
// Crepe CodeMirror feature (./composer-editor) and the Document Engine
// profile's code block (./composer-code-block) read their theme and their
// attributes from here, so a code block is highlighted and announced the same
// way whichever composer the person is typing in.
import {
  HighlightStyle,
  LanguageDescription,
  syntaxHighlighting,
} from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { Prec } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { tags } from '@lezer/highlight'

// Crepe defaults to One Dark even on light paper. Lezer tags keep syntax
// distinctions while the editor inherits the validated appearance colors.
// A single extension wrapper keeps Crepe's deep defaults from merging One
// Dark's array into it.
export const composerCodeTheme = Prec.highest([
  syntaxHighlighting(
    HighlightStyle.define([
      {
        tag: [tags.keyword, tags.modifier, tags.operatorKeyword],
        color: 'var(--redwood-ink)',
        fontWeight: '600',
      },
      {
        tag: [tags.name, tags.propertyName, tags.typeName, tags.number],
        color: 'var(--ink)',
      },
      {
        tag: [tags.string, tags.regexp, tags.bool, tags.null],
        color: 'var(--redwood-ink)',
      },
      {
        tag: [tags.comment, tags.meta],
        color: 'var(--ink-muted)',
        fontStyle: 'italic',
      },
      {
        tag: tags.invalid,
        color: 'var(--redwood-ink)',
        textDecoration: 'underline wavy',
      },
    ]),
  ),
  EditorView.theme({
    '&': { color: 'var(--ink)' },
    '.cm-content': { caretColor: 'var(--redwood-ink)' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--redwood-ink)' },
    '.cm-activeLine': {
      boxShadow: 'inset 2px 0 var(--line-control)',
      backgroundColor: 'transparent',
    },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection, .cm-searchMatch, .cm-selectionMatch, &.cm-focused .cm-matchingBracket, &.cm-focused .cm-nonmatchingBracket':
      {
        backgroundColor: 'var(--surface-selected)',
      },
  }),
])

/** What the code editable is, to a screen reader and to the keys it takes. */
export const composerCodeAttributes = EditorView.contentAttributes.of({
  'data-appearance-recipe': 'code',
  'aria-label': 'Code block',
  'aria-description':
    'Tab indents. Escape then Tab moves focus out. Alt+Down leaves the block. Control or Command+Enter sends.',
  title: 'Alt+Down to leave code · Cmd/Ctrl+Enter to send',
})

/**
 * The language support a fence word names, or null when no language answers to
 * it (a block may carry a word this build has never heard of).
 */
export function codeLanguage(word: string): LanguageDescription | null {
  if (word === '') return null
  return LanguageDescription.matchLanguageName(languages, word, true)
}

/** A fence line typed on its own: three backticks (or tildes) and a word. */
const FENCE_LINE = /^(?:`{3,}|~{3,})([\w+.#-]*)$/u

/**
 * The characters a fence word carries, one keystroke's worth.
 *
 * The fence word's vocabulary, written where the fence line reads it: a word
 * typed into a block that is already code (./composer-fence) is the same word a
 * fence line states, so `c++` is a language either way. `FENCE_LINE` above,
 * `FENCED_PASTE` below and a paste's `language-…` class all carry the same
 * characters; `composer-fence.test.ts` holds them to it.
 */
export const FENCE_WORD_CHAR = /^[\w+.#-]$/u

/**
 * The language a block's own text names when the whole block is a fence line.
 *
 * A fence line is text the draft holds (a paste of literal fences, a transcript)
 * until Enter opens it; what a person types is opened on its third backtick
 * instead (see ./composer-fence). Reading the whole line is what keeps `c++` a
 * language rather than the first line of the code.
 */
export function fenceLine(text: string): { language: string } | null {
  const match = FENCE_LINE.exec(text)
  return match === null ? null : { language: match[1] ?? '' }
}

/** A code block a paste carries, as the block's own text and its fence word. */
export interface PastedCode {
  readonly language: string
  readonly text: string
}

/** A whole paste of one fenced block; the closing fence is the end of it. */
const FENCED_PASTE =
  /^[^\S\n]*(?:`{3,}|~{3,})([\w+.#-]*)[^\S\n]*\n([\s\S]*?)\n?[ \t]*(?:`{3,}|~{3,})[ \t]*$/u

/**
 * The fence word and literal text of a `<pre><code>` paste.
 *
 * The language is stated on either element, as the copying page wrote it: a
 * `data-language` attribute (this editor's own markup), a
 * `class="language-…"` (the common one), or `lang-…`.
 */
const PRE_PASTE =
  /<pre\b([^>]*)>\s*<code\b([^>]*)>([\s\S]*?)<\/code>\s*<\/pre>/iu
const LANGUAGE_CLASS = /(?:language|lang)-([\w+.#-]+)/iu
const LANGUAGE_ATTR = /data-language\s*=\s*["']([^"']*)["']/iu

/** The fence word a semantic copy of code states, from either element. */
function preLanguage(attributes: readonly string[]): string {
  for (const attribute of attributes) {
    const stated = LANGUAGE_ATTR.exec(attribute)?.[1]?.trim()
    if (stated !== undefined && stated !== '') return stated
  }
  for (const attribute of attributes) {
    const named = LANGUAGE_CLASS.exec(attribute)?.[1]
    if (named !== undefined) return named
  }
  return ''
}

/**
 * A `<pre><code>` element's text, with its line breaks and its entities read
 * through the DOM rather than by hand.
 */
function preText(html: string): string {
  const template = document.createElement('template')
  template.innerHTML = html
  for (const br of template.content.querySelectorAll('br')) br.replaceWith('\n')
  return template.content.textContent
}

/**
 * The code block a paste is, when the paste is nothing but one.
 *
 * The plain-text flavor is read first, as the Markdown composer reads it: a
 * rich paste still carries the fences the person copied, and a semantic copy of
 * code (the browser's own `<pre><code>`) becomes the block it was copied from.
 * A paste of anything else is not this rule's business.
 */
export function pastedCode(plain: string, html: string): PastedCode | null {
  const fenced = FENCED_PASTE.exec(plain.replace(/\r\n/gu, '\n'))
  if (fenced !== null)
    return { language: fenced[1] ?? '', text: fenced[2] ?? '' }
  const element = PRE_PASTE.exec(html)
  if (element === null) return null
  return {
    language: preLanguage([element[1] ?? '', element[2] ?? '']),
    text: preText(element[3] ?? '').replace(/\n$/u, ''),
  }
}
