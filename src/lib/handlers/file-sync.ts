// SOURCING: @tanstack/react-query (a file's text and bytes as server state,
// shared by every view of the file), lodash-es debounce (saves while typing)
// and async-mutex (one write at a time, each against the hash the previous one
// returned), and zustand (whether any open view has unsaved edits). The
// conflict rule itself, a write's expectedHash and the workspace's change
// events, is the WorkspaceClient contract's.
//
// A handler's view of a file:
// - `useTextFile(file)` loads the text, saves edits with the hash they were
//   made against, and takes changes made on disk: a clean view reloads, a view
//   with unsaved edits stops and asks (`conflict`).
// - `useFileBytes(file)` and `useObjectUrl(bytes, type)` are for views that
//   hand the bytes to the platform (images, media, PDF).
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import { Mutex } from 'async-mutex'
import debounce from 'lodash-es/debounce'
import { join } from 'pathe'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { create } from 'zustand'
import { WorkspaceConflictError } from '@/lib/workspace/types'
import type {
  WorkspaceClient,
  WorkspaceEntry,
  WorkspaceEvent,
} from '@/lib/workspace/types'

/**
 * A file in a workspace, as handlers receive it; its entry, when given, says
 * whether Theorem refuses writes to it.
 */
export type FileRef = {
  client: WorkspaceClient
  path: string
  entry?: WorkspaceEntry
}

export const fileTextKey = (workspaceId: string, path: string) =>
  ['desktop', 'workspace', workspaceId, 'file', path, 'text'] as const

export const fileBytesKey = (workspaceId: string, path: string) =>
  ['desktop', 'workspace', workspaceId, 'file', path, 'bytes'] as const

/** Edits are written once typing pauses this long, and at least this often. */
const SAVE_DELAY_MS = 400
const SAVE_MAX_WAIT_MS = 2000

/** Whether `event` says the file at `path` may have new contents. */
const touches = (event: WorkspaceEvent, path: string) =>
  event.type === 'resync' ||
  ((event.type === 'changed' || event.type === 'created') &&
    event.entry.path === path)

/** Where `path` is after `from` moved to `to`, if the move took it along. */
const movedPath = (path: string, from: string, to: string) =>
  path === from
    ? to
    : path.startsWith(`${from}/`)
      ? to + path.slice(from.length)
      : undefined

type TextData = { text: string; hash: string }

type SyncState = {
  /** Edits not yet written. */
  draft: string | null
  /** The disk's hash when a conflict was found; null if the file is gone. */
  conflict: { hash: string | null } | null
  saveFailed: boolean
}

/**
 * One sync per file, shared by every view of it, so two views or two layouts
 * never hold two sets of edits. A file is its entry, so a rename keeps it; a
 * view without an entry falls back to the path. A sync no view shows stays
 * until its last write is done.
 */
const syncs = new Map<string, TextFileSync>()
const syncKey = (
  client: WorkspaceClient,
  path: string,
  entry?: WorkspaceEntry,
) => `${client.workspace.id}\u0000${entry?.id ?? path}`

function syncFor(
  client: WorkspaceClient,
  path: string,
  entry: WorkspaceEntry | undefined,
  queryClient: QueryClient,
) {
  const key = syncKey(client, path, entry)
  let sync = syncs.get(key)
  if (!sync || sync.client !== client) {
    sync = new TextFileSync(client, path, queryClient)
    syncs.set(key, sync)
  }
  return { key, sync }
}

/** Whether an open view has edits not yet written. */
export const useUnsavedFiles = create<{ unsaved: boolean }>()(() => ({
  unsaved: false,
}))

/** Told whenever any sync's state changes, or a sync comes or goes. */
const saveListeners = new Set<() => void>()

const updateUnsaved = () => {
  useUnsavedFiles.setState({
    unsaved: [...syncs.values()].some((sync) => sync.state.draft !== null),
  })
  for (const listener of saveListeners) listener()
}

/** Where a file's edits stand: being written, all written, or stopped. */
export type SaveState = 'saving' | 'saved' | 'stopped'

const saveStateOf = (sync: TextFileSync | undefined): SaveState | null => {
  if (!sync) return null
  if (sync.state.conflict || sync.state.saveFailed) return 'stopped'
  return sync.state.draft === null ? 'saved' : 'saving'
}

/**
 * The save state of the file at `entry`, as the views that edit it as text
 * share it; null while none does.
 */
export function useSaveState(
  client: WorkspaceClient,
  entry: WorkspaceEntry | undefined,
): SaveState | null {
  const snapshot = () =>
    entry ? saveStateOf(syncs.get(syncKey(client, entry.path, entry))) : null
  return useSyncExternalStore(
    (onChange) => {
      saveListeners.add(onChange)
      return () => void saveListeners.delete(onChange)
    },
    snapshot,
    snapshot,
  )
}

/** Editors that hold typing not yet handed to a file, by what they do to hand it over. */
const editors = new Set<() => void>()

/**
 * An editor says how to hand over what it holds, so a page that is going away takes it. Returns the way to
 * stop saying it.
 */
export function onFlushTextFiles(flush: () => void): () => void {
  editors.add(flush)
  return () => void editors.delete(flush)
}

/**
 * Hands over what editors still hold and starts every scheduled write now, for a page that is going away
 * (the window closing, the app quitting).
 */
export function flushTextFiles() {
  for (const flush of editors) flush()
  for (const sync of syncs.values()) sync.save.flush()
}

/** The edits to one file, and what its views do about changes on disk. */
class TextFileSync {
  state: SyncState = { draft: null, conflict: null, saveFailed: false }
  /** How many views show this sync. */
  views = 0
  private readonly listeners = new Set<() => void>()
  private readonly mutex = new Mutex()
  /** Hashes this sync wrote, so their change events are not taken as news. */
  private readonly written = new Set<string>()
  readonly save = debounce(() => void this.write(), SAVE_DELAY_MS, {
    maxWait: SAVE_MAX_WAIT_MS,
  })

  constructor(
    readonly client: WorkspaceClient,
    /** Where the file is now; its views say when it moves. */
    public path: string,
    private readonly queryClient: QueryClient,
  ) {}

  get queryKey() {
    return fileTextKey(this.client.workspace.id, this.path)
  }

  /**
   * Counts a view under `key`. The function it returns uncounts it; the last
   * view out writes what waits and lets the sync go.
   */
  attach(key: string) {
    this.views++
    syncs.set(key, this)
    updateUnsaved()
    return () => {
      if (--this.views > 0) return
      this.save.cancel()
      void this.write().finally(() => {
        if (this.views > 0) return
        if (syncs.get(key) === this) syncs.delete(key)
        updateUnsaved()
      })
    }
  }

  /**
   * The file was renamed or moved: its text is the same, now under `path`.
   * Running it again for the same path changes nothing. The rename event says
   * so first, so a change at the new path that follows it is not missed; the
   * view says so again as it renders, and each view reads the path.
   */
  moveTo(path: string) {
    if (path === this.path) return
    const data = this.current()
    this.path = path
    if (data) this.queryClient.setQueryData<TextData>(this.queryKey, data)
  }

  private current() {
    return this.queryClient.getQueryData<TextData>(this.queryKey)
  }

  private set(patch: Partial<SyncState>) {
    this.state = { ...this.state, ...patch }
    for (const listener of this.listeners) listener()
    updateUnsaved()
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  getSnapshot = () => this.state

  edit(text: string) {
    this.set({ draft: text })
    if (!this.state.conflict) this.save()
  }

  /**
   * Writes the draft against the hash it was made from, or against
   * `expectedHash` when the person chose to overwrite.
   */
  write(expectedHash?: string | null) {
    return this.mutex.runExclusive(async () => {
      const text = this.state.draft
      if (text === null) return
      if (this.state.conflict && expectedHash === undefined) return
      try {
        const { hash, merged } = await this.client.write(this.path, text, {
          expectedHash:
            expectedHash === undefined ? this.current()?.hash : expectedHash,
        })
        this.written.add(hash)
        if (merged) {
          // The store merged this write with a change made since, so it holds
          // more than `text`: show what it holds. The draft stays until that
          // is read, so a failed read leaves the edits and a retry.
          const stored = await this.client.readText(this.path)
          this.queryClient.setQueryData<TextData>(this.queryKey, stored)
          // Typing while the write was out was on the text before the merge.
          const typed = this.state.draft !== text
          this.set({
            draft: typed ? this.state.draft : null,
            conflict: typed ? { hash } : null,
            saveFailed: false,
          })
          return
        }
        this.queryClient.setQueryData<TextData>(this.queryKey, { text, hash })
        this.set({
          conflict: null,
          saveFailed: false,
          // Typing may have gone on while the write was out.
          draft: this.state.draft === text ? null : this.state.draft,
        })
      } catch (error) {
        if (error instanceof WorkspaceConflictError)
          this.set({ conflict: { hash: error.currentHash } })
        else this.set({ saveFailed: true })
      }
    })
  }

  onEvent = async (event: WorkspaceEvent) => {
    // Before any await, so the events after it are read at the new path.
    if (event.type === 'renamed') {
      const moved = movedPath(this.path, event.from, event.to)
      if (moved) this.moveTo(moved)
      return
    }
    if (!touches(event, this.path)) return
    // Our own write's event can overtake the write's reply.
    await this.mutex.waitForUnlock()
    const hash = event.type === 'changed' ? event.hash : null
    if (hash && (this.written.has(hash) || hash === this.current()?.hash))
      return
    if (this.state.draft === null) {
      void this.queryClient.invalidateQueries({
        queryKey: this.queryKey,
        exact: true,
      })
      return
    }
    if (event.type === 'resync') return
    this.save.cancel()
    this.set({ conflict: { hash } })
  }

  async resolve(side: 'mine' | 'disk') {
    this.save.cancel()
    if (side === 'mine') {
      await this.write(this.state.conflict?.hash ?? null)
      return
    }
    this.set({ draft: null, conflict: null, saveFailed: false })
    await this.queryClient.invalidateQueries({
      queryKey: this.queryKey,
      exact: true,
    })
  }
}

export interface TextFile {
  /** The text to show: unsaved edits, else the file on disk. */
  text: string | undefined
  /** The sha256 of the file as last read or written here; undefined until it is read. */
  hash: string | undefined
  isPending: boolean
  isError: boolean
  /** Holds a NUL byte, as git decides; such a file is not shown as text. */
  isBinary: boolean
  /** Theorem refuses writes to it (a plan, an agent's document). */
  readOnly: boolean
  /** Edits not yet written. */
  dirty: boolean
  /**
   * The file changed on disk while this view had unsaved edits. Saving stops
   * until `resolve` picks a side.
   */
  conflict: boolean
  /** The last write failed for a reason other than a conflict. */
  saveFailed: boolean
  /** Replaces the text; written after a pause. Ignored when read-only. */
  setText: (text: string) => void
  /** Keep this view's edits (overwrite the disk) or take the disk's. */
  resolve: (side: 'mine' | 'disk') => Promise<void>
  /** Writes pending edits now. */
  flush: () => Promise<void>
}

export function useTextFile({ client, path, entry }: FileRef): TextFile {
  const queryClient = useQueryClient()
  const { key, sync } = syncFor(client, path, entry, queryClient)
  // The view's path is where the workspace's tree has the file now.
  sync.moveTo(path)
  const state = useSyncExternalStore(
    sync.subscribe,
    sync.getSnapshot,
    sync.getSnapshot,
  )
  const query = useQuery({
    queryKey: sync.queryKey,
    queryFn: (): Promise<TextData> => client.readText(sync.path),
    staleTime: Infinity,
    retry: false,
  })

  useEffect(
    () => client.subscribe((event) => void sync.onEvent(event)),
    [client, sync],
  )
  // Edits still waiting when the last view closes are written then; edits
  // held by a conflict are dropped with it.
  useEffect(() => sync.attach(key), [key, sync])

  const text = state.draft ?? query.data?.text
  const readOnly = entry?.theorem?.readOnly ?? false
  return {
    text,
    hash: query.data?.hash,
    isPending: query.isPending,
    isError: query.isError,
    isBinary: query.data?.text.includes('\u0000') ?? false,
    readOnly,
    dirty: state.draft !== null,
    conflict: state.conflict !== null,
    saveFailed: state.saveFailed,
    setText: (next) => {
      if (!readOnly && next !== text) sync.edit(next)
    },
    resolve: (side) => sync.resolve(side),
    flush: async () => {
      sync.save.cancel()
      await sync.write()
    },
  }
}

/** The file's bytes, refetched when it changes. */
export function useFileBytes({ client, path }: FileRef) {
  const queryClient = useQueryClient()
  const workspaceId = client.workspace.id
  useEffect(
    () =>
      client.subscribe((event) => {
        if (touches(event, path))
          void queryClient.invalidateQueries({
            queryKey: fileBytesKey(workspaceId, path),
            exact: true,
          })
      }),
    [client, path, queryClient, workspaceId],
  )
  return useQuery({
    queryKey: fileBytesKey(workspaceId, path),
    queryFn: () => client.read(path),
    staleTime: Infinity,
    retry: false,
  })
}

/** A `blob:` URL for `bytes`, revoked when the bytes change or the view goes. */
export function useObjectUrl(
  bytes: Uint8Array | undefined,
  type: string | null,
): string | undefined {
  const [entry, setEntry] = useState<{ bytes: Uint8Array; url: string }>()
  useEffect(() => {
    // The URL is a browser resource whose lifetime has to straddle commit, so
    // allocating and revoking it both belong to the effect.
    if (!bytes) return
    const url = URL.createObjectURL(
      new Blob([bytes as Uint8Array<ArrayBuffer>], { type: type ?? '' }),
    )
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setEntry({ bytes, url })
    return () => URL.revokeObjectURL(url)
  }, [bytes, type])
  return entry && entry.bytes === bytes ? entry.url : undefined
}

/**
 * Writes a new file in `folder` as `name`, or as `name 1`, `name 2` and so on
 * when that is taken, the way Obsidian names copies. Returns the path written.
 */
export async function writeNewFile(
  client: WorkspaceClient,
  folder: string,
  name: string,
  data: Uint8Array | string,
): Promise<string> {
  const dot = name.lastIndexOf('.')
  const stem = dot > 0 ? name.slice(0, dot) : name
  const ext = dot > 0 ? name.slice(dot) : ''
  for (let n = 0; ; n++) {
    const path = join(folder, n ? `${stem} ${n}${ext}` : name)
    try {
      await client.write(path, data, { expectedHash: null })
      return path
    } catch (error) {
      if (!(error instanceof WorkspaceConflictError)) throw error
    }
  }
}
