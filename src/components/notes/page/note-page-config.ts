// SOURCING: editorjs-cn/controller (`MarkSpec`, `BlockVariantSpec`) and ./code-preview (`MERMAID`); the marks
// match `blocks-registration.json`.
//
// What a note offers its person: the inline marks of its text blocks and the blocks of its insert menu.
import type { PageCapabilities } from '@theorem/automerge-editorjs'
import type { BlockVariantSpec, MarkSpec } from 'editorjs-cn/controller'
import { MERMAID } from './code-preview'

/** Every inline mark a note's text blocks support, matching `blocks-registration.json`. */
export const NOTE_MARKS: readonly MarkSpec[] = [
  {
    name: 'bold',
    label: 'Bold',
    tag: 'B',
    aliases: ['STRONG'],
    shortcut: 'Mod+B',
    icon: 'bold',
  },
  {
    name: 'italic',
    label: 'Italic',
    tag: 'I',
    aliases: ['EM'],
    shortcut: 'Mod+I',
    icon: 'italic',
  },
  {
    name: 'underline',
    label: 'Underline',
    tag: 'U',
    shortcut: 'Mod+U',
    icon: 'underline',
  },
  {
    name: 'strike',
    label: 'Strikethrough',
    tag: 'S',
    aliases: ['DEL', 'STRIKE'],
    shortcut: 'Mod+Shift+X',
    icon: 'strike',
  },
  {
    name: 'highlight',
    label: 'Highlight',
    tag: 'MARK',
    shortcut: 'Mod+Shift+H',
    icon: 'highlight',
  },
  {
    name: 'code',
    label: 'Inline code',
    tag: 'CODE',
    shortcut: 'Mod+E',
    icon: 'code',
  },
  {
    name: 'link',
    label: 'Link',
    tag: 'A',
    attributes: ['href'],
    valued: true,
    shortcut: 'Mod+K',
    icon: 'link',
  },
]

/** The block kinds a note can offer, as the page binding's tools draw them (`noteVariants`). */
export const NOTE_VARIANTS: readonly BlockVariantSpec[] = [
  {
    id: 'paragraph',
    kind: 'paragraph',
    tool: 'paragraph',
    label: 'Text',
    textBearing: true,
    keywords: ['p', 'text'],
  },
  {
    id: 'heading-1',
    icon: 'heading-1',
    kind: 'heading',
    tool: 'header',
    data: { level: 1 },
    label: 'Heading 1',
    textBearing: true,
    keywords: ['h1', 'title'],
  },
  {
    id: 'heading-2',
    icon: 'heading-2',
    kind: 'heading',
    tool: 'header',
    data: { level: 2 },
    label: 'Heading 2',
    textBearing: true,
    keywords: ['h2'],
  },
  {
    id: 'heading-3',
    icon: 'heading-3',
    kind: 'heading',
    tool: 'header',
    data: { level: 3 },
    label: 'Heading 3',
    textBearing: true,
    keywords: ['h3'],
  },
  {
    id: 'list',
    kind: 'list',
    tool: 'pageList',
    data: { style: 'unordered' },
    label: 'List',
    textBearing: true,
    keywords: ['bullet', 'ul'],
  },
  {
    id: 'numbered-list',
    icon: 'numbered-list',
    kind: 'list',
    tool: 'pageList',
    data: { style: 'ordered' },
    label: 'Numbered list',
    textBearing: true,
    keywords: ['numbered', 'ordered', 'ol'],
  },
  {
    id: 'checklist',
    kind: 'checklist',
    tool: 'pageChecklist',
    label: 'Checklist',
    textBearing: true,
    keywords: ['todo', 'task'],
  },
  {
    id: 'quote',
    kind: 'quote',
    tool: 'pageQuote',
    label: 'Quote',
    textBearing: true,
    keywords: ['blockquote'],
  },
  {
    id: 'callout',
    kind: 'callout',
    tool: 'pageCallout',
    label: 'Callout',
    textBearing: true,
    keywords: ['note', 'tip', 'warning', 'alert', 'admonition'],
  },
  {
    id: 'toggle',
    kind: 'toggle',
    tool: 'pageToggle',
    label: 'Toggle',
    textBearing: true,
    keywords: ['fold', 'collapse', 'details'],
  },
  {
    id: 'code',
    kind: 'code',
    tool: 'pageCode',
    label: 'Code',
    textBearing: true,
    keywords: ['snippet', 'fence'],
  },
  {
    id: 'math',
    kind: 'math',
    tool: 'pageMath',
    label: 'Math',
    textBearing: true,
    keywords: ['formula', 'equation', 'latex', 'katex'],
  },
  {
    id: 'diagram',
    kind: 'mermaid',
    tool: 'pageMermaid',
    label: 'Diagram',
    textBearing: true,
    keywords: ['mermaid', 'chart', 'flowchart', 'graph'],
  },
  {
    id: 'divider',
    kind: 'divider',
    tool: 'pageDivider',
    label: 'Divider',
    keywords: ['rule', 'hr', 'separator'],
  },
  {
    id: 'image',
    kind: 'image',
    tool: 'pageKind_image',
    label: 'Image',
    keywords: ['picture', 'photo', 'img'],
  },
  {
    id: 'embed',
    kind: 'embed',
    tool: 'pageKind_embed',
    label: 'Embed',
    keywords: ['link', 'url', 'video', 'youtube'],
  },
  {
    id: 'table',
    kind: 'table',
    tool: 'pageKind_table',
    label: 'Table',
    keywords: ['grid', 'rows', 'columns'],
  },
  {
    id: 'attachment',
    kind: 'attachment',
    tool: 'pageKind_attachment',
    label: 'File',
    keywords: ['attachment', 'upload', 'pdf', 'audio', 'video'],
  },
  {
    id: 'bookmark',
    kind: 'bookmark',
    tool: 'pageKind_bookmark',
    label: 'Bookmark',
    keywords: ['link', 'url', 'website', 'card'],
  },
]

/**
 * What a note offers on this server: only kinds its registration declares, since the page would refuse any
 * other. A server without the diagram kind keeps a diagram as a code block in Mermaid.
 */
export function noteVariants(
  capabilities: PageCapabilities,
): readonly BlockVariantSpec[] {
  return NOTE_VARIANTS.flatMap((variant): BlockVariantSpec[] => {
    if (capabilities.kinds.has(variant.kind)) return [variant]
    return variant.id === 'diagram'
      ? [
          {
            ...variant,
            icon: MERMAID,
            kind: 'code',
            tool: 'pageCode',
            data: { language: MERMAID },
          },
        ]
      : []
  })
}

