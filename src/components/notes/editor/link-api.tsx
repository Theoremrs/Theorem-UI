// SOURCING: React context (the API the node views and suggestion list read), lib/theorem/notes-index/resolve (the Files index), components/records/api createRecord (the record create verb, create_one) and model titleField, note-view (opening a note). A context rather than module imports so a test, or another host of the editor, supplies its own.
//
// What the editor's links, mentions and embeds need from Theorem, and the
// note they are written in.
import { createContext, use, useMemo } from 'react'
import { createRecord } from '@/components/records/api'
import type { ObjectType } from '@/components/records/contract'
import { titleField } from '@/components/records/model'
import { useNoteView } from '../note-view'
import { isTheoremWorkspace } from '@/lib/workspace/theorem-client'
import { useWorkspaces, workspaceClient } from '@/lib/workspace/workspaces'
import type { WorkspaceClient } from '@/lib/workspace/types'
import { fetchBacklinks } from '@/lib/theorem/notes-index/links'
import type { NoteLink } from '@/lib/theorem/notes-index/links'
import {
  fetchOutline,
  referenceBlock,
  searchBlocks,
} from '@/lib/theorem/notes-index/blocks'
import type { BlockMatch } from '@/lib/theorem/notes-index/blocks'
import type { QueryClient } from '@tanstack/react-query'
import {
  createNoteForLink,
  documentIdOf,
  listTags,
  noteSettings,
  resolveLink,
  searchLinkTargets,
  vaultPathOf,
} from '@/lib/theorem/notes-index/resolve'

/** The Theorem vault's client, once there is one: where embedded files are read. */
function useVault(): WorkspaceClient | undefined {
  const vault = useWorkspaces().workspaces.find(isTheoremWorkspace)
  return useMemo(() => vault && workspaceClient(vault), [vault])
}

export type LinkApi = {
  /** A hook: the vault's client, for the files a note embeds. */
  useVault: () => WorkspaceClient | undefined
  resolve: typeof resolveLink
  vaultPathOf: typeof vaultPathOf
  documentIdOf: typeof documentIdOf
  /** Makes the note an unresolved link names; its document id. */
  createNote: typeof createNoteForLink
  open: (documentId: string) => void
  search: typeof searchLinkTargets
  tags: typeof listTags
  settings: typeof noteSettings
  /** The headings and blocks of a note, as `[[Note#` lists them. */
  outline: typeof fetchOutline
  /** Headings (`[[##`) or blocks (`((` and `[[^^`) anywhere in the vault. */
  searchBlocks: typeof searchBlocks
  /** Gives a block the id a link to it names; the id. */
  referenceBlock: (
    queryClient: QueryClient | undefined,
    documentId: string,
    match: BlockMatch,
  ) => Promise<string>
  /** The links to a note, by the vault path it has. */
  backlinks: (documentId: string) => Promise<NoteLink[]>
  /** Makes a record of `type` titled `title`, through the record create verb. */
  createObject: (type: ObjectType, title: string) => Promise<void>
}

export const theoremLinkApi: LinkApi = {
  useVault,
  resolve: resolveLink,
  vaultPathOf,
  documentIdOf,
  createNote: createNoteForLink,
  open: (documentId) => useNoteView.getState().open(documentId),
  search: searchLinkTargets,
  tags: listTags,
  settings: noteSettings,
  outline: fetchOutline,
  searchBlocks,
  referenceBlock,
  backlinks: async (documentId) => {
    const path = await vaultPathOf(documentId)
    return path ? fetchBacklinks(path) : []
  },
  createObject: async (type, title) => {
    await createRecord(type.object_type_id, { [titleField(type)]: title })
  },
}

type NoteLinks = {
  /** The Documents v2 note being edited: the source of every link in it. */
  documentId?: string
  api: LinkApi
}

export const NoteLinksContext = createContext<NoteLinks>({
  api: theoremLinkApi,
})

export const useNoteLinks = () => use(NoteLinksContext)
