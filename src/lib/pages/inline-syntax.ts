// SOURCING: Obsidian's inline syntax as the editor reads it as it is typed (`[[Note]]`, `[[Note|alias]]`,
// `![[Note]]`, `#tag`) and the addresses the Notes page opens (`/notes?target=`, `/notes?tag=`).
//
// What those spellings are as a link in a page, in one place: the suggestion menus write them as a person
// types, the Markdown import writes them as a person pastes a note, and both give the same text and the
// same address. A target that names no note yet is written as an address that finds or makes the note when
// it is followed, which is what typing does until the lookup says which note it is.

/** The address of a note named by words: followed, it finds that note or makes it. */
export function noteHrefForTarget(targetValue: string): string {
  return `/notes?target=${encodeURIComponent(targetValue)}`
}

/** The address of the notes carrying a tag. */
export function noteHrefForTag(tag: string): string {
  return `/notes?tag=${encodeURIComponent(tag)}`
}

/** Splits `Target|Alias` into its target and optional display alias. */
export function parseLinkAlias(text: string): {
  target: string
  alias: string | null
} {
  const bar = text.indexOf('|')
  if (bar === -1) return { target: text.trim(), alias: null }
  const alias = text.slice(bar + 1).trim()
  return { target: text.slice(0, bar).trim(), alias: alias || null }
}

/** A tag as Obsidian reads it: letters, digits, `_`, `-` and `/` for nesting, with at least one non-digit. */
export const TAG_TEXT =
  /^(?=[\p{L}\p{N}_/-]*[\p{L}_/-])[\p{L}\p{N}_][\p{L}\p{N}_/-]*$/u

/** What is shown and where it goes. */
export interface InlineLink {
  readonly display: string
  readonly href: string
}

/** The link `[[target|alias]]` makes: the alias or the target as text, the note as the address. */
export function noteLink(target: string, alias: string | null = null): InlineLink {
  return { display: alias ?? target, href: noteHrefForTarget(target) }
}

/** The link `#tag` makes. */
export function tagLink(tag: string): InlineLink {
  return { display: `#${tag}`, href: noteHrefForTag(tag) }
}

/**
 * `[[...]]` and `![[...]]` (inside no bracket or line end), or a `#tag` that starts a word: after a space, the
 * start, or an opening bracket or a comma or semicolon, so `C#sharp` and an address's `#fragment` are not tags.
 */
const SYNTAX = /(!?)\[\[([^[\]\n]+)\]\]|(?<![^\s([{,;])#([\p{L}\p{N}_/-]+)/gu

/**
 * `text` as plain pieces and links, in order. A backslash before the first bracket or hash is an escape the
 * writer made, so `raw` (the text as written, when it differs from `text`) names the places it was used.
 */
export function splitInlineSyntax(text: string): Array<string | InlineLink> {
  const pieces: Array<string | InlineLink> = []
  let from = 0
  for (const found of text.matchAll(SYNTAX)) {
    const [whole, , inner, tag] = found
    const link = inner !== undefined ? wikiLink(inner) : tagFrom(tag)
    if (link === undefined) continue
    if (found.index > from) pieces.push(text.slice(from, found.index))
    pieces.push(link)
    from = found.index + whole.length
  }
  if (from < text.length) pieces.push(text.slice(from))
  return pieces
}

/** A size after the bar (`![[pic.png|300]]`, `|300x200`): Obsidian's, for a file shown at that width. */
const SIZE = /^\d+(?:x\d+)?$/

/** A file name, not a note's: it ends in a dot and an extension that is not `.md`. */
const FILE_NAME = /\.(?!md$)[a-z0-9]{2,5}$/i

/**
 * The link `[[inner]]` makes, or none. A file embedded or linked by name (`![[pic.png|300]]`,
 * `[[paper.pdf#page=3]]`) is not a note, and the page has no width or page to give it, so it stays as written.
 */
function wikiLink(inner: string): InlineLink | undefined {
  const { target, alias } = parseLinkAlias(inner)
  if (target === '') return undefined
  if (alias !== null && SIZE.test(alias)) return undefined
  if (FILE_NAME.test(target.replace(/#.*$/, ''))) return undefined
  return noteLink(target, alias)
}

function tagFrom(tag: string | undefined): InlineLink | undefined {
  return tag !== undefined && TAG_TEXT.test(tag) ? tagLink(tag) : undefined
}
