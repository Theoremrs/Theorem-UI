// SOURCING: lib/workspace's own tree (useWorkspaceTree, which events keep current in react-query) read as the map between a Notes document id, its vault path and its Files entry id; the vault's WorkspaceClient (workspaceClient, shared with Vault so both ride one event loop). Nothing is stored or fetched here that the tree does not already hold.
import { createContext, useContext, useMemo } from 'react'
import { isTheoremWorkspace } from '@/lib/workspace/theorem-client'
import type { WorkspaceClient, WorkspaceEntry } from '@/lib/workspace/types'
import {
  useWorkspaces,
  useWorkspaceTree,
  workspaceClient,
} from '@/lib/workspace/workspaces'

/** One Notes document as the Files index knows it. */
export type NotePath = {
  documentId: string
  /** `<folder>/<title>.md`. */
  path: string
  /** `doc:<documentId>`. */
  entryId: string
}

export type PathIndex = {
  byDocument: ReadonlyMap<string, NotePath>
  byPath: ReadonlyMap<string, NotePath>
  byEntry: ReadonlyMap<string, NotePath>
}

const ENTRY_PREFIX = 'doc:'

/** A Files entry id as a document id (`doc:abc` is `abc`); anything else has none. */
export const documentIdOfEntryId = (entryId: string) =>
  entryId.startsWith(ENTRY_PREFIX)
    ? entryId.slice(ENTRY_PREFIX.length)
    : undefined

export const entryIdOfDocument = (documentId: string) =>
  documentId.startsWith(ENTRY_PREFIX)
    ? documentId
    : `${ENTRY_PREFIX}${documentId}`

/** The Markdown documents among `entries`, mapped three ways. */
export function buildPathIndex(
  entries: ReadonlyArray<WorkspaceEntry>,
): PathIndex {
  const byDocument = new Map<string, NotePath>()
  const byPath = new Map<string, NotePath>()
  const byEntry = new Map<string, NotePath>()
  for (const entry of entries) {
    if (entry.kind !== 'file' || !entry.path.toLowerCase().endsWith('.md'))
      continue
    const documentId =
      entry.theorem?.documentId ?? documentIdOfEntryId(entry.id)
    if (!documentId) continue
    const note: NotePath = { documentId, path: entry.path, entryId: entry.id }
    byDocument.set(documentId, note)
    byPath.set(entry.path, note)
    byEntry.set(entry.id, note)
  }
  return { byDocument, byPath, byEntry }
}

/** A vault client to use in place of the signed-in person's own; tests provide a fake. */
export const NotesVaultContext = createContext<WorkspaceClient | undefined>(
  undefined,
)

/** The person's Theorem vault client, once it is known to exist. */
export function useNotesVault(): WorkspaceClient | undefined {
  const provided = useContext(NotesVaultContext)
  const { workspaces } = useWorkspaces()
  const summary = workspaces.find(isTheoremWorkspace)
  return useMemo(
    () => provided ?? (summary ? workspaceClient(summary) : undefined),
    // The summary is the same vault while its id is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [provided, summary?.id],
  )
}

/** The vault's paths as a view reads them. */
export type NotePaths = PathIndex & {
  /** The listing has been read and nothing has put it out of date. Until then a note it does not name may still be filed somewhere. */
  current: boolean
  /** Why the listing could not be read. */
  error: Error | null
}

const EMPTY: PathIndex = {
  byDocument: new Map(),
  byPath: new Map(),
  byEntry: new Map(),
}

/**
 * The document id / path / entry id map, from the vault's tree. The tree is
 * patched by every Files event, so a note created, renamed or deleted in
 * another tab shows here without a reload.
 */
export function useNotePaths(client: WorkspaceClient | undefined): NotePaths {
  // The tree hook needs a client; a stand-in that never resolves keeps the
  // hook order whether or not the vault is known yet.
  const tree = useWorkspaceTree(client ?? NO_VAULT)
  const entries = client ? tree.data : undefined
  const index = useMemo(
    () => (entries ? buildPathIndex(entries) : EMPTY),
    [entries],
  )
  const current = entries !== undefined && !tree.isStale
  const { error } = tree
  return useMemo(() => ({ ...index, current, error }), [index, current, error])
}

const NO_VAULT = {
  workspace: {
    id: 'theorem:none',
    name: '',
    path: '',
    trusted: false,
    policy: 'ConnectedLive',
  },
  tree: () => new Promise<WorkspaceEntry[]>(() => {}),
  subscribe: () => () => {},
} as unknown as WorkspaceClient
