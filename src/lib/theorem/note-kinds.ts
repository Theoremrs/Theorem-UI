// SOURCING: unified + remark-parse + remark-gfm + remark-math (the same Markdown grammar NoteExcerpt reads), mdast-util-to-string for a label's words, lib/theorem/embeds. A note stays Markdown: the block editor already models text, checklists, tables, code, math and images as blocks, so a kind here is a starter for those blocks, and a typed canvas node is a note whose body is one block.
import type { Heading, RootContent } from 'mdast'
import { toString } from 'mdast-util-to-string'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import mime from 'mime'
import { EMBED_LANGUAGE, embedFence, parseEmbed } from './embeds'
import type { EmbedRef } from './embeds'
import { quoteHolder } from './note-holders'

/** The kinds a note starts as without picking anything first. */
export type NoteKind =
  | 'note'
  | 'text'
  | 'checklist'
  | 'table'
  | 'code'
  | 'json'
  | 'math'
  | 'diagram'
  | 'data'

const FENCE = '```'

const BLOCKS: Record<NoteKind, string> = {
  note: '',
  text: '',
  checklist: '- [ ] First thing\n- [ ] Second thing\n',
  table: '| Column | Column |\n| --- | --- |\n|  |  |\n',
  code: `${FENCE}ts\n\n${FENCE}\n`,
  json: `${FENCE}json\n{\n  "key": "value"\n}\n${FENCE}\n`,
  math: '$$\ne^{i\\pi} + 1 = 0\n$$\n',
  diagram: `${FENCE}mermaid\nflowchart LR\n  A[Start] --> B[Next]\n${FENCE}\n`,
  data: `${FENCE}csv\nname,value\nfirst,1\nsecond,2\n${FENCE}\n`,
}

export const KIND_LABEL: Record<NoteKind, string> = {
  note: 'Note',
  text: 'Text',
  checklist: 'Checklist',
  table: 'Table',
  code: 'Code',
  json: 'JSON',
  math: 'Math',
  diagram: 'Diagram',
  data: 'Data',
}

/** The bare block a kind inserts into a note that already exists. */
export const blockFor = (kind: NoteKind) => BLOCKS[kind]

/** A whole new note of this kind. A text card has no heading, so nothing labels it. */
export function starterFor(kind: NoteKind): string {
  if (kind === 'text') return ''
  const title = kind === 'note' ? 'Untitled note' : KIND_LABEL[kind]
  return `# ${title}\n\n${BLOCKS[kind]}`
}

/** A new note holding one block, under the title that names it on the canvas. */
export const noteHolding = (title: string, block: string) =>
  `# ${title}\n\n${block}`

export const fileBlock = (ref: EmbedRef) => embedFence(ref)

export const imageBlock = (url: string, alt: string) =>
  `![${alt.replace(/[[\]]/g, '')}](${url})\n`

export type FileShape = 'image' | 'audio' | 'video' | 'pdf' | 'file'

/** Which viewer a type gets. */
export function fileShape(type: string | undefined): FileShape {
  if (!type) return 'file'
  if (type.startsWith('image/')) return 'image'
  if (type.startsWith('audio/')) return 'audio'
  if (type.startsWith('video/')) return 'video'
  if (type === 'application/pdf') return 'pdf'
  return 'file'
}

/** A note's body when the canvas can show it as one typed thing. */
export type NoteBody =
  | { type: 'text' }
  | { type: 'embed'; embed: EmbedRef }
  | { type: 'image'; url: string; alt: string }
  | { type: 'diagram'; code: string }

export type NoteShape = {
  /** The first heading, when the note opens with one. */
  title?: string
  /** The Markdown under that heading. */
  markdown: string
  body: NoteBody
}

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMath)

const headingText = (heading: Heading) =>
  heading.children
    .map((child) => ('value' in child ? child.value : ''))
    .join('')
    .trim()

function bodyOf(node: RootContent): NoteBody {
  if (node.type === 'code') {
    const { lang, value } = node
    if (lang === 'mermaid') return { type: 'diagram', code: value }
    const embed = lang === EMBED_LANGUAGE ? parseEmbed(value) : undefined
    if (embed) return { type: 'embed', embed }
  }
  if (node.type === 'paragraph') {
    const { children } = node
    const only = children.length === 1 ? children[0] : undefined
    if (only?.type === 'image') {
      const { url, alt } = only
      return { type: 'image', url, alt: alt ?? '' }
    }
    // A file or a bookmark, as the server writes one: a link titled with its kind.
    if (only?.type === 'link') {
      const { url: id } = only
      const title = toString(only) || undefined
      if (only.title === 'attachment')
        return {
          type: 'embed',
          embed: {
            kind: 'file',
            id,
            title,
            mime: mime.getType(title ?? '') ?? undefined,
          },
        }
      if (only.title === 'bookmark')
        return { type: 'embed', embed: { kind: 'link', id, title } }
    }
  }
  return { type: 'text' }
}

/** What a note is listed by: its first words, or the name of the first thing it holds. */
export function noteLabel(markdown: string): string | undefined {
  for (const node of parser.parse(markdown).children) {
    const held = bodyOf(node)
    if (held.type === 'embed') return held.embed.title ?? held.embed.id
    if (held.type === 'image' && held.alt) return held.alt
    if (node.type === 'code' || node.type === 'html' || held.type !== 'text')
      continue
    if (node.type === 'heading' || node.type === 'paragraph') {
      // The words as read, not as written: no escapes, entities or emphasis marks.
      const line = node.children
        .map((child) => (child.type === 'break' ? '\n' : toString(child)))
        .join('')
        .split('\n')[0]
        ?.trim()
      if (line) return line
      continue
    }
    if (node.type === 'blockquote') {
      // A callout or a toggle is listed by its words, not by the marker they are written under.
      const holder = quoteHolder(node)
      const words = holder?.text
        .map((child) => toString(child))
        .join('')
        .trim()
      if (words) return words.split('\n')[0]
      if (holder) continue
    }
    const start = node.position?.start.offset ?? 0
    const end = node.position?.end.offset ?? markdown.length
    const line = markdown
      .slice(start, end)
      .split('\n')[0]
      ?.replace(/^#{1,6}\s+/, '')
      .trim()
    if (line) return line
  }
  return undefined
}

/** What a note is on a canvas: its title, and what its body shows. */
export function noteShape(markdown: string): NoteShape {
  const { children } = parser.parse(markdown)
  const first = children[0]
  const heading = first?.type === 'heading' ? first : undefined
  const blocks = heading ? children.slice(1) : children
  const end = heading?.position?.end.offset ?? 0
  const body =
    blocks.length === 1 && blocks[0]
      ? bodyOf(blocks[0])
      : { type: 'text' as const }
  return {
    ...(heading ? { title: headingText(heading) } : {}),
    markdown: markdown.slice(end).replace(/^\s*\n/, ''),
    body,
  }
}
