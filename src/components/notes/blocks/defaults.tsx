// SOURCING: the block registry (./registry) filled with what the note editor already does: Milkdown commands and Crepe's image block through the note's tools, the theorem-embed pickers (kinds/pickers), the starter fences of lib/theorem/note-kinds, lucide-react and the app's icons. Each default is a contribution like any other; nothing reads them by name.
import { Columns3, LayoutGrid, Sigma, Type } from 'lucide-react'
import askIcon from '@/assets/icons/rail/noun-chat-52762.svg?raw'
import { Icon } from '@/components/icons'
import { blockFor } from '@/lib/theorem/note-kinds'
import { cn } from '@/lib/utils'
import { CollectionBlock } from './collection-block'
import { registerBlock } from './registry'
import type { BlockContribution } from './registry'

/** The conversation glyph, from the same file the slash menu draws. */
function ConversationIcon({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn('inline-flex [&_svg]:fill-current', className)}
      // The rail's own SVG, the one the slash menu has always shown.
      dangerouslySetInnerHTML={{ __html: askIcon }}
    />
  )
}

const collection = (
  view: 'table' | 'kanban' | 'gallery',
  label: string,
  icon: BlockContribution['icon'],
): BlockContribution => ({
  id: `theorem.collection.${view}`,
  label,
  icon,
  group: 'collections',
  kinds: ['page'],
  version: 1,
  keywords: ['collection', 'database', 'view', view],
  effects: ['reads-objects'],
  embed: { kind: 'collection', render: CollectionBlock },
  insert: (tools) => tools.request(`collection:${view}`),
})

// The canonical kinds each default names are the blocks the document engine
// stores (blocks/registry: `kind`). A default with no `kind` is one no roster
// kind sits behind -- an editor-only fence (diagram, equation, JSON, data), a
// page or media embed, or a collection view the record layer places -- so it
// joins nothing and is offered on its own authority.
export const DEFAULT_BLOCKS: readonly BlockContribution[] = [
  {
    id: 'theorem.text',
    kind: 'paragraph',
    label: 'Text',
    icon: Type,
    group: 'writing',
    kinds: ['page', 'markdown'],
    version: 1,
    keywords: ['paragraph'],
    insert: (tools) => tools.openLine(),
  },
  {
    id: 'theorem.page',
    label: 'Page',
    icon: Icon.Article,
    group: 'writing',
    kinds: ['page'],
    version: 1,
    keywords: ['note', 'embed', 'page link'],
    insert: (tools) => tools.request('note'),
  },
  {
    id: 'theorem.link',
    label: 'Link',
    icon: Icon.Web,
    group: 'writing',
    kinds: ['page'],
    version: 1,
    keywords: ['url', 'bookmark', 'web'],
    effects: ['network'],
    insert: (tools) => tools.request('link'),
  },
  {
    id: 'theorem.image',
    kind: 'image',
    label: 'Image',
    icon: Icon.Image,
    group: 'writing',
    kinds: ['page', 'markdown'],
    version: 1,
    keywords: ['picture', 'photo'],
    effects: ['uploads'],
    insert: (tools) => tools.insertImageBlock(),
  },
  {
    id: 'theorem.file',
    label: 'File, audio, video or PDF',
    icon: Icon.Video,
    group: 'writing',
    kinds: ['page'],
    version: 1,
    keywords: ['upload', 'media', 'pdf', 'audio', 'video'],
    effects: ['uploads'],
    insert: (tools) => tools.request('media'),
  },
  {
    id: 'theorem.code',
    kind: 'code',
    label: 'Code',
    icon: Icon.Code,
    group: 'writing',
    kinds: ['page', 'markdown'],
    version: 1,
    keywords: ['snippet', 'fence'],
    insert: (tools) => tools.insertMarkdown(blockFor('code')),
  },
  {
    id: 'theorem.equation',
    label: 'Equation',
    icon: Sigma,
    group: 'writing',
    kinds: ['page', 'markdown'],
    version: 1,
    keywords: ['math', 'latex', 'formula'],
    insert: (tools) => tools.insertMarkdown(blockFor('math')),
  },
  {
    id: 'theorem.table',
    kind: 'table',
    label: 'Table',
    icon: Icon.Table,
    group: 'writing',
    kinds: ['page', 'markdown'],
    version: 1,
    keywords: ['grid', 'rows'],
    insert: (tools) => tools.insertTable(),
  },
  collection('table', 'Collection table', Icon.Table),
  collection('kanban', 'Kanban board', Columns3),
  collection('gallery', 'Gallery', LayoutGrid),
  {
    id: 'theorem.mermaid',
    label: 'Diagram',
    icon: Icon.Diagram,
    group: 'visuals',
    kinds: ['page', 'markdown'],
    version: 1,
    keywords: ['mermaid', 'flowchart', 'chart'],
    insert: (tools) => tools.insertMarkdown(blockFor('diagram')),
  },
  {
    id: 'theorem.data',
    label: 'Data',
    icon: Icon.Table,
    group: 'visuals',
    kinds: ['page', 'markdown'],
    version: 1,
    keywords: ['csv', 'rows'],
    insert: (tools) => tools.insertMarkdown(blockFor('data')),
  },
  {
    id: 'theorem.json',
    label: 'JSON',
    icon: Icon.Json,
    group: 'visuals',
    kinds: ['page', 'markdown'],
    version: 1,
    keywords: ['object', 'structured'],
    insert: (tools) => tools.insertMarkdown(blockFor('json')),
  },
  {
    id: 'theorem.artifact',
    label: 'App or artifact',
    icon: Icon.Artifact,
    group: 'visuals',
    kinds: ['page'],
    version: 1,
    keywords: ['working artifact', 'notebook', 'app', 'observable', 'marimo'],
    effects: ['runs-code'],
    insert: (tools) => tools.request('artifact'),
  },
  {
    id: 'theorem.thread',
    kind: 'thread',
    label: 'Conversation',
    icon: ConversationIcon,
    group: 'visuals',
    kinds: ['page'],
    version: 1,
    keywords: ['chat', 'thread'],
    insert: (tools) => tools.request('thread'),
  },
]

let installed = false

/** Installs the defaults once; a later install of the same id replaces one. */
export function installDefaultBlocks() {
  if (installed) return
  installed = true
  for (const block of DEFAULT_BLOCKS) registerBlock(block)
}
