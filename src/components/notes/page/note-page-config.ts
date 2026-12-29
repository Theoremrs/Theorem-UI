// SOURCING: editorjs-cn/controller (`MarkSpec`, `BlockVariantSpec`) and ./code-preview (`MERMAID`); the marks
// match `blocks-registration.json`.
//
// What a note offers its person: the inline marks of its text blocks and the blocks of its insert menu.
import { checkNewAttrs, KIND_TOOL_PREFIX, PageEditError, toolFor } from '@theorem/automerge-editorjs'
import type { PageCapabilities } from '@theorem/automerge-editorjs'
import type { BlockVariantSpec, MarkSpec } from 'editorjs-cn/controller'
import { MERMAID } from './code-preview'
import { NOTE_KIND_TOOLS } from './kind-tools'
import type { NoteKindInsert, NoteKindToolRegistry } from './kind-tools'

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

/** Presentation for the binding's built-in block variants. Hosted tools supply their own. */
const BUILT_IN_VARIANTS: readonly BlockVariantSpec[] = [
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
]

function hostedVariant(kind: string, insert: NoteKindInsert): BlockVariantSpec {
  const { attrs, prepare: _prepare, ...presentation } = insert
  return { ...presentation, id: kind, kind, tool: `${KIND_TOOL_PREFIX}${kind}`, ...(attrs !== undefined && { data: attrs }) }
}

export const NOTE_VARIANTS: readonly BlockVariantSpec[] = [
  ...BUILT_IN_VARIANTS,
  ...Object.entries(NOTE_KIND_TOOLS).flatMap(([kind, { insert }]) =>
    insert === undefined ? [] : [hostedVariant(kind, insert)],
  ),
]

function validInsert(
  capabilities: PageCapabilities,
  variant: BlockVariantSpec,
  prepares?: readonly string[],
): boolean {
  const kind = capabilities.kinds.get(variant.kind)
  if (kind?.editable !== true || toolFor(variant.kind, capabilities.hosted) !== variant.tool) return false
  if (kind.textBearing !== (variant.textBearing === true)) return false
  const attrs = { ...variant.data }
  if (prepares?.some((name) => !kind.fields.some((field) =>
    field.name === name && (field.class === 'editable' || field.class === 'immutable'),
  ))) {
    return false
  }
  if (kind.fields.some((field) => field.required && attrs[field.name] == null && !prepares?.includes(field.name))) {
    return false
  }
  try {
    checkNewAttrs(capabilities, variant.kind, attrs)
    return true
  } catch (error) {
    if (error instanceof PageEditError) return false
    throw error
  }
}

/**
 * What the server admits and this editor can create with its mounted tools. A server without the diagram
 * kind keeps a diagram as a code block in Mermaid, provided that kind can store the language.
 */
export function noteVariants(
  capabilities: PageCapabilities,
  registry: NoteKindToolRegistry = NOTE_KIND_TOOLS,
): readonly BlockVariantSpec[] {
  const variants = BUILT_IN_VARIANTS.map((variant) =>
    variant.id === 'diagram' && !capabilities.kinds.has(variant.kind)
      ? { ...variant, icon: MERMAID, kind: 'code', tool: 'pageCode', data: { language: MERMAID } }
      : variant,
  ).filter((variant) => validInsert(capabilities, variant))
  for (const [kind, { insert }] of Object.entries(registry)) {
    if (insert === undefined || variants.some((variant) => variant.id === kind)) continue
    const variant = hostedVariant(kind, insert)
    if (validInsert(capabilities, variant, insert.prepare?.fields)) variants.push(variant)
  }
  return variants
}

