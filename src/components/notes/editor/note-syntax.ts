// SOURCING: Milkdown's composables ($remark, $node, $inputRule) with its gfm preset's own footnote nodes (footnote_reference, footnote_definition), unist-util-visit for the #tag text split, and Vault's grammar (handlers/markdown/syntax: wikilinks, `![[embeds|300]]`, Obsidian callouts). Hand-rolled: the #tag node, since no remark plugin models Obsidian's tag grammar and writes it back unescaped.
//
// What Notes reads and writes beyond Crepe's own grammar: wikilinks and
// embeds, callouts, `#tag` and `#a/b`, and footnotes. Every one is written as
// it was written, so the Markdown round trip keeps the bytes.
import { InputRule } from '@milkdown/kit/prose/inputrules'
import type { Node as ProseNode } from '@milkdown/kit/prose/model'
import type { RemarkPluginRaw } from '@milkdown/kit/transformer'
import { $inputRule, $node, $remark } from '@milkdown/kit/utils'
import type { Parent, PhrasingContent, Root } from 'mdast'
import type { Options as ToMarkdownOptions } from 'mdast-util-to-markdown'
import { visit } from 'unist-util-visit'
import {
  markdownSyntax,
  nodeViewFactoryCtx,
} from '@/components/handlers/markdown/syntax'

// ---- #tags -------------------------------------------------------------------

/**
 * A tag as Obsidian reads it: `#` after a space or the line's start, then
 * letters, digits, `_`, `-` and `/` for nesting, with at least one non-digit.
 */
const TAG =
  /(^|[^\p{L}\p{N}_/&#])#((?=[\p{L}\p{N}_/-]*[\p{L}_/-])[\p{L}\p{N}_][\p{L}\p{N}_/-]*)/gu

type TagNode = { type: 'noteTag'; value: string }

const tagToMarkdown: ToMarkdownOptions = {
  handlers: { noteTag: (node: TagNode) => `#${node.value}` },
} as unknown as ToMarkdownOptions

/** Text nodes holding `#tag` become tag nodes; links and code are left alone. */
const remarkTagsPlugin: RemarkPluginRaw<undefined> = function () {
  const data = this.data() as { toMarkdownExtensions?: Array<unknown> }
  ;(data.toMarkdownExtensions ??= []).push(tagToMarkdown)
  return (tree: Root) => {
    visit(tree, 'text', (node, index, parent: Parent | undefined) => {
      if (!parent || index === undefined || parent.type === 'link') return
      const out: PhrasingContent[] = []
      let last = 0
      for (const match of node.value.matchAll(TAG)) {
        const start = match.index + (match[1]?.length ?? 0)
        if (start > last)
          out.push({ type: 'text', value: node.value.slice(last, start) })
        out.push({ type: 'noteTag', value: match[2] } as never)
        last = start + 1 + (match[2]?.length ?? 0)
      }
      if (!out.length) return
      if (last < node.value.length)
        out.push({ type: 'text', value: node.value.slice(last) })
      parent.children.splice(index, 1, ...(out as never[]))
      return index + out.length
    })
  }
}

export const remarkNoteTags = $remark('theoremNoteTags', () => remarkTagsPlugin)

export const noteTagNode = $node('noteTag', () => ({
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  attrs: { value: { default: '' } },
  parseDOM: [
    {
      tag: 'span[data-note-tag]',
      getAttrs: (dom) => ({ value: dom.getAttribute('data-note-tag') ?? '' }),
    },
  ],
  toDOM: (node: ProseNode) => [
    'span',
    { 'data-note-tag': node.attrs.value as string, class: 'note-tag' },
    `#${node.attrs.value as string}`,
  ],
  parseMarkdown: {
    match: (node) => node.type === 'noteTag',
    runner: (state, node, type) => {
      state.addNode(type, { value: (node as unknown as TagNode).value })
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === 'noteTag',
    runner: (state, node) => {
      state.addNode('noteTag', undefined, undefined, {
        value: node.attrs.value as string,
      })
    },
  },
}))

/** Typing `#tag` and a space or Enter's space makes the node, so it is saved unescaped. */
export const noteTagInputRule = $inputRule(
  (ctx) =>
    new InputRule(
      /(^|\s)#((?=[\p{L}\p{N}_/-]*[\p{L}_/-])[\p{L}\p{N}_][\p{L}\p{N}_/-]*)\s$/u,
      (state, match, start, end) => {
        const [, lead = '', value = ''] = match
        const from = start + lead.length
        return state.tr.replaceWith(from, end, [
          noteTagNode.type(ctx).create({ value }),
          state.schema.text(' '),
        ])
      },
    ),
)

/**
 * Every Notes syntax plugin, without the React views: Vault's wikilinks,
 * embeds and callouts (the editor already holds its node view factory),
 * and tags. Footnotes are Milkdown's gfm nodes, already in Crepe.
 */
export const noteSyntax = [
  ...markdownSyntax.filter((plugin) => plugin !== nodeViewFactoryCtx),
  remarkNoteTags,
  noteTagNode,
  noteTagInputRule,
].flat()
