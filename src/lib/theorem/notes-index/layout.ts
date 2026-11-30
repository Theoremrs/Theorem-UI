// SOURCING: theoremJson (the Documents v2 layouts routes through the SDK passthrough, as lib/theorem/notes-layout reads and writes the sidebar's), mutate (CSRF and an idempotency key), client hasStatus (a stale write is a 409 or 412). Contract: "Documents v2 additions", `GET` and `PUT /layouts/workspace`, in docs/plans/notes-port/contracts.md. NP-NAV-05, NP-NAV-06
import { hasStatus, mutate } from '../client'
import { theoremJson } from '../passthrough'

const SCHEMA = 'theorem-document/2'
const PATH = '/api/documents/v2/layouts/workspace'
const STALE_TRIES = 3

/** One named arrangement: Dockview's JSON, and each pane's view state by pane id. */
export type NamedLayout = {
  dockview: unknown
  views: Record<string, Record<string, unknown>>
}

/** An item opened, newest first; `entry_id` is `doc:<document id>` for a note. */
export type OpenedEntry = { entry_id: string; at: string }

/** A bookmark: a note, a heading or block in one, or a search. Kept under `preferences.bookmarks`. */
export type Bookmark = {
  id: string
  kind: 'note' | 'heading' | 'block' | 'search'
  title: string
  documentId?: string
  /** The heading's text. */
  heading?: string
  blockId?: string
  query?: string
}

/** The one document per person. */
export type WorkspaceDoc = {
  revision: number
  active: string
  layouts: Record<string, NamedLayout>
  preferences: Record<string, unknown>
  history: OpenedEntry[]
}

export const DEFAULT_LAYOUT = 'default'

/** What a person who never saved one has. */
export const EMPTY_WORKSPACE: WorkspaceDoc = {
  revision: 0,
  active: DEFAULT_LAYOUT,
  layouts: {},
  preferences: {},
  history: [],
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

export function parseWorkspace(wire: unknown): WorkspaceDoc {
  if (!isObject(wire)) return EMPTY_WORKSPACE
  return {
    revision: Number(wire.revision ?? 0),
    active: typeof wire.active === 'string' ? wire.active : DEFAULT_LAYOUT,
    layouts: isObject(wire.layouts)
      ? (wire.layouts as Record<string, NamedLayout>)
      : {},
    preferences: isObject(wire.preferences) ? wire.preferences : {},
    history: Array.isArray(wire.history)
      ? (wire.history as OpenedEntry[]).filter(
          (e) => typeof e.entry_id === 'string',
        )
      : [],
  }
}

export const readWorkspace = async () =>
  parseWorkspace(await theoremJson(`${PATH}?schema=${SCHEMA}`))

export const putWorkspace = (doc: WorkspaceDoc, revision: number) =>
  mutate(async (headers) =>
    parseWorkspace(
      await theoremJson(PATH, {
        method: 'PUT',
        headers: { ...headers, 'If-Match': String(revision) },
        body: {
          schema: SCHEMA,
          idempotencyKey: headers['Idempotency-Key'],
          active: doc.active,
          layouts: doc.layouts,
          preferences: doc.preferences,
          history: doc.history,
        },
      }),
    ),
  )

export type WorkspaceChange = (doc: WorkspaceDoc) => WorkspaceDoc

const isStale = (error: unknown) => hasStatus(error, 409, 412)

/**
 * Makes `change` over `base` and writes it. When another device saved first,
 * reads what it saved, makes the same change over that, and tries again, up
 * to three tries: a change is an edit, not a whole document.
 */
export async function saveWorkspace(
  change: WorkspaceChange,
  base: WorkspaceDoc,
  io: {
    put: typeof putWorkspace
    read: typeof readWorkspace
  } = { put: putWorkspace, read: readWorkspace },
): Promise<WorkspaceDoc> {
  let current = base
  for (let tries = 1; ; tries += 1) {
    try {
      return await io.put(change(current), current.revision)
    } catch (error) {
      if (!isStale(error) || tries >= STALE_TRIES) throw error
      current = await io.read()
    }
  }
}

/** The most items kept in the open history. */
export const HISTORY_LIMIT = 100

/** `entryId` opened now: first in the list, once. */
export const withOpened = (
  doc: WorkspaceDoc,
  entryId: string,
  at = new Date().toISOString(),
): WorkspaceDoc => ({
  ...doc,
  history: [
    { entry_id: entryId, at },
    ...doc.history.filter((e) => e.entry_id !== entryId),
  ].slice(0, HISTORY_LIMIT),
})

/** `layout` kept under `name`, which becomes the active one. */
export const withLayout = (
  doc: WorkspaceDoc,
  name: string,
  layout: NamedLayout,
): WorkspaceDoc => ({
  ...doc,
  active: name,
  layouts: { ...doc.layouts, [name]: layout },
})

/** The bookmarks a person has, in the order they made them. */
export const bookmarksOf = (doc: WorkspaceDoc): Bookmark[] =>
  Array.isArray(doc.preferences.bookmarks)
    ? (doc.preferences.bookmarks as Bookmark[])
    : []

export const withBookmarks = (
  doc: WorkspaceDoc,
  bookmarks: Bookmark[],
): WorkspaceDoc => ({
  ...doc,
  preferences: { ...doc.preferences, bookmarks },
})
