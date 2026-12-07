// SOURCING: unified + remark-parse + remark-gfm (the footnote grammar Crepe's gfm preset reads), mdast-util-to-string for a definition's words, unist-util-visit; React's useMemo for the hook.
//
// The footnotes of a note, for Info to list. A selector over the Markdown, so
// it needs no editor: Info reads the note's text the way the editor wrote it.
import { toString } from 'mdast-util-to-string'
import { useMemo } from 'react'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { visit } from 'unist-util-visit'

export type NoteFootnote = {
  /** The label as written: `1` in `[^1]`. */
  label: string
  /** The footnote's words. */
  text: string
  /** How many times the note cites it. */
  references: number
}

const parser = unified().use(remarkParse).use(remarkGfm)

/** Footnotes in the order they are defined; a definition nothing cites has 0 references. */
export function listFootnotes(markdown: string): NoteFootnote[] {
  const tree = parser.parse(markdown)
  const cited = new Map<string, number>()
  const found: NoteFootnote[] = []
  visit(tree, (node) => {
    if (node.type === 'footnoteReference')
      cited.set(node.identifier, (cited.get(node.identifier) ?? 0) + 1)
    else if (node.type === 'footnoteDefinition')
      found.push({
        label: node.label ?? node.identifier,
        text: toString(node).trim(),
        references: 0,
      })
  })
  return found.map((note) => ({
    ...note,
    references:
      cited.get(note.label.toLowerCase()) ?? cited.get(note.label) ?? 0,
  }))
}

/** The footnotes of `markdown`, read again only when it changes. */
export const useFootnotes = (markdown: string) =>
  useMemo(() => listFootnotes(markdown), [markdown])
