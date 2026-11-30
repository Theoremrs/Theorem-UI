// SOURCING: none; the shapes of Obsidian's `[[Note#`, `[[Note#^`, `[[##` and `[[^^` link searches, read from the text typed after `[[`.
//
// What typed text after `[[` asks for: a note, a heading or block of one note,
// or a heading or block anywhere in the vault.

export type LinkQuery =
  | { kind: 'note'; search: string }
  /** `[[Note#text`; an empty note means the note being edited. */
  | { kind: 'heading'; note: string; search: string }
  /** `[[Note#^text`. */
  | { kind: 'block'; note: string; search: string }
  /** `[[##text`: headings of every note. */
  | { kind: 'all-headings'; search: string }
  /** `[[^^text`: blocks of every note. */
  | { kind: 'all-blocks'; search: string }

export function linkQuery(text: string): LinkQuery {
  const bar = text.indexOf('|')
  const typed = bar === -1 ? text : text.slice(0, bar)
  if (typed.startsWith('##'))
    return { kind: 'all-headings', search: typed.slice(2).trim() }
  if (typed.startsWith('^^'))
    return { kind: 'all-blocks', search: typed.slice(2).trim() }
  const hash = typed.indexOf('#')
  if (hash === -1) return { kind: 'note', search: typed.trim() }
  const note = typed.slice(0, hash).trim()
  const fragment = typed.slice(hash + 1)
  return fragment.startsWith('^')
    ? { kind: 'block', note, search: fragment.slice(1).trim() }
    : { kind: 'heading', note, search: fragment.trim() }
}
