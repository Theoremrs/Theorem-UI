// SOURCING: the block registry (notes/blocks/registry: a block is a contribution and the theorem-embed fence its stored form), ItemPicker (notes/note-picker, the pickers' own list-in-a-dialog), the saved views (lib/objects/views) as the list of queries, and zustand for the one picker a block's insertion opens. A query block holds a reference to a saved query and never a copy of its rows (design amendment 1.2 §4). NP-QUERY-03, NP-QUERY-06
import { createContext, useContext } from 'react'
import { create } from 'zustand'
import { Icon } from '@/components/icons'
import { ItemPicker } from '@/components/notes/note-picker'
import { newBlockId, registerBlock } from '@/components/notes/blocks/registry'
import type { BlockContribution } from '@/components/notes/blocks/registry'
import type { NoteTools } from '@/components/notes/note-tools'
import { useSavedViews } from '@/lib/objects/views'
import type { SavedView } from '@/lib/objects/views'
import { embedFence } from '@/lib/theorem/embeds'
import type { EmbedRef } from '@/lib/theorem/embeds'
import { QueryView } from './query-view'

export const QUERY_EMBED = 'query'

/**
 * The object a block sits in. A query in its filter that names `{ "$this":
 * true }` is bound to it: the page that holds the block provides it.
 */
export const HostObjectContext = createContext<string | undefined>(undefined)

/** A query block: the saved query it points at, run for the object it sits in. */
export function QueryBlock({ embed }: { embed: EmbedRef }) {
  const host = useContext(HostObjectContext)
  return <QueryView id={embed.id} host={host} title={embed.title} />
}

/** The markdown of a query block for `view`, as the editor takes it. */
export const queryBlockMarkdown = (view: Pick<SavedView, 'id' | 'title'>) =>
  embedFence({
    kind: QUERY_EMBED,
    id: view.id,
    title: view.title,
    block: newBlockId(),
    v: 1,
  })

type Picker = { tools: NoteTools | undefined }
const usePicker = create<Picker>(() => ({ tools: undefined }))

export const QUERY_BLOCK: BlockContribution = {
  id: 'theorem.query',
  label: 'Query',
  icon: Icon.Table,
  group: 'collections',
  kinds: ['page'],
  version: 1,
  keywords: ['query', 'saved query', 'view', 'filter', 'database'],
  effects: ['reads-objects'],
  embed: { kind: QUERY_EMBED, render: QueryBlock },
  insert: (tools) => usePicker.setState({ tools }),
}

/** Installs the query block; the return uninstalls it. */
export const registerQueryBlock = () => registerBlock(QUERY_BLOCK)

/**
 * The picker a query block's insertion opens. Mounted once by the note
 * editor's host, beside the other pickers.
 */
export function QueryPickerHost() {
  const tools = usePicker((s) => s.tools)
  const views = useSavedViews()
  const close = () => usePicker.setState({ tools: undefined })
  return (
    <ItemPicker<SavedView>
      open={!!tools}
      onOpenChange={(open) => !open && close()}
      title="Insert a query"
      placeholder="Search queries"
      items={views.data ?? []}
      itemKey={(v) => v.id}
      itemLabel={(v) => v.title}
      ItemIcon={Icon.Table}
      empty={views.isPending ? 'Loading…' : 'No saved queries.'}
      onPick={(view) => tools?.insertMarkdown(queryBlockMarkdown(view))}
    />
  )
}
