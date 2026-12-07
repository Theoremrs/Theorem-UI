// SOURCING: @theoremharness/sdk spaces client (Theorem Spaces v1), @tanstack/react-query (space server state), zustand (save status)
//
// Each project has one Space, and a canvas placed on a Space is a Space of its
// own. The canvas edits one optimistically through small edits keyed by id. Saves PUT the whole
// record against the last confirmed revision; a stale revision reloads and
// replays the unsaved edits onto the newer record, which is the rebase.
import { useQuery } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import { create } from 'zustand'
import { hasStatus, mutate, theorem } from './client'
import type { Theorem } from './client'
import { fetchBoard, isStale, postMutation } from './canvas-wire'
import type { CanvasBoard, CanvasMutation, CanvasReceipt } from './canvas-wire'

const SCHEMA = 'theorem.space/1'
const FORMAT = 1
const SAVE_DELAY_MS = 400
const REBASE_ATTEMPTS = 3
const AGENT_POLL_MS = 4000

export type Placement = Theorem.SpacePlacement
export type Connection = Theorem.SpaceConnection
/** A placed Theorem document: a note card. */
export type NotePlacement = Theorem.SpacePlacement.Object

export const isNotePlacement = (p: Placement): p is NotePlacement =>
  p.target === 'object' && p.object.kind === 'document'
/** One change to a Space, replayable onto a newer revision. */
export type SpaceEdit = (space: Theorem.Space) => Theorem.Space

export const spaceIdFor = (projectId: string) => `space:project:${projectId}`
export const spaceKey = (spaceId: string) =>
  ['theorem', 'space', spaceId] as const

/** What a Space is when Theorem has not stored it yet. */
export type SpaceSeed =
  | { kind: 'project'; spaceId: string; projectId: string; title: string }
  | { kind: 'custom'; spaceId: string; parent?: string; title: string }

export const projectSeed = (projectId: string, title: string): SpaceSeed => ({
  kind: 'project',
  spaceId: spaceIdFor(projectId),
  projectId,
  title,
})

function emptySpace(seed: SpaceSeed): Theorem.SpaceRecord {
  const common = {
    format: FORMAT,
    id: seed.spaceId,
    title: seed.title,
    placements: [],
    connections: [],
  }
  return {
    schema: SCHEMA,
    revision: 0,
    space:
      seed.kind === 'project'
        ? {
            role: 'project',
            ...common,
            project: { kind: 'project', id: seed.projectId },
          }
        : {
            role: 'custom',
            ...common,
            ...(seed.parent ? { parent: seed.parent } : {}),
          },
  }
}

async function fetchSpace(seed: SpaceSeed): Promise<Theorem.SpaceRecord> {
  try {
    return await theorem().spaces.get({ spaceId: seed.spaceId })
  } catch (error) {
    if (hasStatus(error, 404)) return emptySpace(seed)
    throw error
  }
}

export type SpaceSaveStatus = 'saved' | 'pending' | 'saving' | 'error'

export const useSpaceStatus = create<{
  status: SpaceSaveStatus
  error: unknown
  set: (status: SpaceSaveStatus, error?: unknown) => void
}>()((set) => ({
  status: 'saved',
  error: undefined,
  set: (status, error) => set({ status, error }),
}))

/** What the canvas authority last told this tab about each object and edge. */
type Ledger = {
  objects: Map<string, { placement: number; content: number }>
  edges: Map<string, number>
  /** Ids a person's tab chose, and the ones the authority minted for them. */
  minted: Map<string, string>
  loaded: boolean
}

/**
 * One mutation to send. It is built when it goes out, so ids a create has
 * since minted and the revisions the authority last reported are current.
 */
export type Send = (ledger: LedgerView) => CanvasMutation | undefined
export type LedgerView = {
  id: (id: string) => string
  placement: (id: string) => number
  content: (id: string) => number
  edge: (id: string) => number
}
/** One user action: what the screen shows now, and what the authority is told. */
export type Op = {
  edit: SpaceEdit
  sends?: Send[]
  /** A create's own id, mapped to the one the authority mints. */
  mints?: string
}

type SpaceSync = {
  seed: SpaceSeed
  /** The last record the server confirmed. */
  confirmed: Theorem.SpaceRecord
  /** Actions not yet confirmed, oldest first. */
  ops: Op[]
  ledger: Ledger
  timer?: ReturnType<typeof setTimeout>
  saving?: Promise<void>
  busy: boolean
}

const syncs = new Map<string, SpaceSync>()
const MAX_STALE_RETRIES = 3

const newSync = (
  seed: SpaceSeed,
  confirmed: Theorem.SpaceRecord,
): SpaceSync => ({
  seed,
  confirmed,
  ops: [],
  busy: false,
  ledger: {
    objects: new Map(),
    edges: new Map(),
    minted: new Map(),
    loaded: false,
  },
})

const replay = (space: Theorem.Space, edits: readonly SpaceEdit[]) =>
  edits.reduce((next, edit) => edit(next), space)
/**
 * Puts the ids the authority minted where a tab's own ids still stand: a
 * replayed action names a card by the id it chose, and the saved Space may
 * hold it under the minted one already.
 */
function withMintedIds(
  space: Theorem.Space,
  minted: ReadonlyMap<string, string>,
) {
  if (!minted.size) return space
  const real = (id: string) => minted.get(id) ?? id
  const unique = <T extends { id: string }>(
    items: readonly T[] | undefined,
  ) => {
    const seen = new Set<string>()
    return (items ?? []).filter((item) =>
      seen.has(item.id) ? false : (seen.add(item.id), true),
    )
  }
  return {
    ...space,
    placements: unique(
      (space.placements ?? []).map((p) => ({
        ...p,
        id: real(p.id),
        ...(p.group ? { group: real(p.group) } : {}),
      })),
    ),
    groups: unique((space.groups ?? []).map((g) => ({ ...g, id: real(g.id) }))),
    connections: unique(
      (space.connections ?? []).map((c) => ({
        ...c,
        id: real(c.id),
        from: real(c.from),
        to: real(c.to),
      })),
    ),
  }
}
const replayOps = (
  space: Theorem.Space,
  ops: readonly Op[],
  minted: ReadonlyMap<string, string>,
) =>
  withMintedIds(
    replay(
      space,
      ops.map((op) => op.edit),
    ),
    minted,
  )

/** Ids a tab chose for new cards, frames and edges, as the authority knows them. */
const idListeners = new Set<(chosen: string, minted: string) => void>()
export function onMintedId(listener: (chosen: string, minted: string) => void) {
  idListeners.add(listener)
  return () => void idListeners.delete(listener)
}

function absorb(ledger: Ledger, board: CanvasBoard) {
  ledger.objects = new Map(
    board.objects.map((o) => [
      o.id,
      { placement: o.placement_revision, content: o.content.revision },
    ]),
  )
  ledger.edges = new Map((board.edges ?? []).map((e) => [e.id, e.revision]))
  ledger.loaded = true
}

async function loadBoard(sync: SpaceSync) {
  absorb(sync.ledger, await fetchBoard(sync.seed.spaceId))
}

function view(ledger: Ledger): LedgerView {
  const id = (chosen: string) => ledger.minted.get(chosen) ?? chosen
  return {
    id,
    placement: (chosen) => ledger.objects.get(id(chosen))?.placement ?? 0,
    content: (chosen) => ledger.objects.get(id(chosen))?.content ?? 0,
    edge: (chosen) => ledger.edges.get(id(chosen)) ?? 0,
  }
}

function learn(
  ledger: Ledger,
  receipt: CanvasReceipt,
  mutation: CanvasMutation,
) {
  if (receipt.object)
    ledger.objects.set(receipt.object.id, {
      placement: receipt.object.placement_revision,
      content: receipt.object.content.revision,
    })
  if (receipt.edge) ledger.edges.set(receipt.edge.id, receipt.edge.revision)
  if (mutation.op === 'delete') ledger.objects.delete(mutation.id)
  if (mutation.op === 'disconnect') ledger.edges.delete(mutation.id)
}

/** Sends one mutation; a stale refusal reads the board again and builds it anew. */
async function send(sync: SpaceSync, build: Send, mints?: string) {
  for (let attempt = 0; ; attempt++) {
    if (!sync.ledger.loaded) await loadBoard(sync)
    const mutation = build(view(sync.ledger))
    if (!mutation) return
    try {
      const receipt = await postMutation(sync.seed.spaceId, mutation)
      learn(sync.ledger, receipt, mutation)
      const minted = receipt.object?.id ?? receipt.edge?.id
      if (mutation.op === 'create' || mutation.op === 'connect') {
        if (mints && minted) {
          sync.ledger.minted.set(mints, minted)
          for (const listener of idListeners) listener(mints, minted)
        }
      }
      return
    } catch (error) {
      if (isStale(error) && attempt + 1 < MAX_STALE_RETRIES) {
        await loadBoard(sync)
        continue
      }
      throw error
    }
  }
}

/** Saves the whole record, for what the canvas authority has no mutation for. */
async function saveWhole(sync: SpaceSync, ops: readonly Op[]) {
  const { spaceId } = sync.seed
  for (let attempt = 0; ; attempt++) {
    const { confirmed } = sync
    try {
      sync.confirmed = await mutate((headers) =>
        theorem().spaces.save({
          ...headers,
          spaceId,
          'If-Match': String(confirmed.revision),
          body: {
            ...confirmed,
            space: replayOps(confirmed.space, ops, sync.ledger.minted),
          },
        }),
      )
      // The authority's revisions moved with the save.
      sync.ledger.loaded = false
      return
    } catch (error) {
      if (hasStatus(error, 409, 412) && attempt + 1 < REBASE_ATTEMPTS) {
        sync.confirmed = await fetchSpace(sync.seed)
        continue
      }
      throw error
    }
  }
}

async function flush(queryClient: QueryClient, spaceId: string) {
  const sync = syncs.get(spaceId)
  if (!sync || !sync.ops.length) return
  sync.busy = true
  useSpaceStatus.getState().set('saving')
  try {
    while (sync.ops.length) {
      const [first] = sync.ops
      // A Space nobody has saved has no board yet: its first write is whole.
      if (sync.confirmed.revision === 0 || !first?.sends) {
        const next = sync.ops.findIndex((op) => op.sends)
        const batch =
          sync.confirmed.revision === 0 || next < 0
            ? sync.ops.slice()
            : sync.ops.slice(0, next)
        await saveWhole(sync, batch)
        sync.ops.splice(0, batch.length)
        continue
      }
      for (const build of first.sends) await send(sync, build, first.mints)
      sync.ops.shift()
    }
  } catch (error) {
    // Keep what is left so the next change retries it.
    sync.busy = false
    useSpaceStatus.getState().set('error', error)
    return
  }
  sync.busy = false
  // Settled: the server's record is the truth again, with the agent's edits.
  sync.confirmed = await fetchSpace(sync.seed).catch(() => sync.confirmed)
  queryClient.setQueryData<Theorem.SpaceRecord>(spaceKey(spaceId), {
    ...sync.confirmed,
    space: replayOps(sync.confirmed.space, sync.ops, sync.ledger.minted),
  })
  useSpaceStatus.getState().set(sync.ops.length ? 'pending' : 'saved')
}

/** Apply a user action to the cached Space now and schedule its save. */
export function editSpace(
  queryClient: QueryClient,
  spaceId: string,
  action: SpaceEdit | Op,
) {
  const sync = syncs.get(spaceId)
  if (!sync) return
  const op = typeof action === 'function' ? { edit: action } : action
  queryClient.setQueryData<Theorem.SpaceRecord>(
    spaceKey(spaceId),
    (record) => record && { ...record, space: op.edit(record.space) },
  )
  sync.ops.push(op)
  useSpaceStatus.getState().set('pending')
  clearTimeout(sync.timer)
  sync.timer = setTimeout(() => {
    sync.saving = (sync.saving ?? Promise.resolve()).then(() =>
      flush(queryClient, spaceId),
    )
  }, SAVE_DELAY_MS)
}

/** Resolves once every scheduled edit has been saved or has failed. */
export async function settleSpace(queryClient: QueryClient, spaceId: string) {
  const sync = syncs.get(spaceId)
  if (!sync) return
  clearTimeout(sync.timer)
  sync.saving = (sync.saving ?? Promise.resolve()).then(() =>
    flush(queryClient, spaceId),
  )
  await sync.saving
}

const spaceQuery = (seed: SpaceSeed) => {
  const { spaceId } = seed
  return {
    queryKey: spaceKey(spaceId),
    queryFn: async () => {
      const confirmed = await fetchSpace(seed)
      const sync = syncs.get(spaceId)
      if (sync) {
        sync.confirmed = confirmed
        return {
          ...confirmed,
          space: replayOps(confirmed.space, sync.ops, sync.ledger.minted),
        }
      }
      syncs.set(spaceId, newSync(seed, confirmed))
      return confirmed
    },
    // The canvas edits this entry optimistically; a refetch replays pending edits.
    staleTime: 30_000,
    // The agent edits the same board: its changes arrive while nothing is unsaved.
    refetchInterval: () =>
      syncs.get(spaceId)?.busy ? (false as const) : AGENT_POLL_MS,
  }
}

/** Reads a Space into the cache and starts keeping it in step with the authority. */
export const loadSpace = (queryClient: QueryClient, seed: SpaceSeed) =>
  queryClient.fetchQuery(spaceQuery(seed))

export const useSpaceRecord = (seed: SpaceSeed) => useQuery(spaceQuery(seed))

export const useSpace = (projectId: string, title: string) =>
  useSpaceRecord(projectSeed(projectId, title))

/**
 * A new canvas inside another. It is stored at once, so its title exists
 * wherever it is shown, whatever happens to the placement that points at it.
 */
export async function createChildSpace(
  queryClient: QueryClient,
  parent: string,
  title: string,
) {
  const seed: SpaceSeed = {
    kind: 'custom',
    spaceId: `space:canvas:${crypto.randomUUID()}`,
    parent,
    title,
  }
  const confirmed = await mutate((headers) =>
    theorem().spaces.save({
      ...headers,
      spaceId: seed.spaceId,
      'If-Match': '0',
      body: emptySpace(seed),
    }),
  )
  syncs.set(seed.spaceId, newSync(seed, confirmed))
  queryClient.setQueryData(spaceKey(seed.spaceId), confirmed)
  return seed.spaceId
}

// Edits, each keyed by id so a replay onto a newer revision lands on the same object.

export const upsertPlacement =
  (placement: Placement): SpaceEdit =>
  (space) => ({
    ...space,
    placements: [
      ...(space.placements ?? []).filter((p) => p.id !== placement.id),
      placement,
    ],
  })

export const movePlacement =
  (id: string, rect: Theorem.SpaceRect): SpaceEdit =>
  (space) => ({
    ...space,
    placements: (space.placements ?? []).map((p) =>
      p.id === id ? { ...p, rect } : p,
    ),
  })

/** Removes placements and every connection that touches them. */
export const removePlacements =
  (ids: ReadonlySet<string>): SpaceEdit =>
  (space) => ({
    ...space,
    placements: (space.placements ?? []).filter((p) => !ids.has(p.id)),
    connections: (space.connections ?? []).filter(
      (c) => !ids.has(c.from) && !ids.has(c.to),
    ),
  })

export const upsertConnection =
  (connection: Connection): SpaceEdit =>
  (space) => {
    const ids = new Set((space.placements ?? []).map((p) => p.id))
    // A replay onto a revision that dropped an endpoint drops the connection too.
    if (!ids.has(connection.from) || !ids.has(connection.to)) return space
    return {
      ...space,
      connections: [
        ...(space.connections ?? []).filter((c) => c.id !== connection.id),
        connection,
      ],
    }
  }

export const removeConnections =
  (ids: ReadonlySet<string>): SpaceEdit =>
  (space) => ({
    ...space,
    connections: (space.connections ?? []).filter((c) => !ids.has(c.id)),
  })

/** Placements keep their position on the canvas, so a group's move carries them along. */
export const moveGroup =
  (id: string, rect: Theorem.SpaceRect): SpaceEdit =>
  (space) => {
    const group = space.groups?.find((g) => g.id === id)
    if (!group) return space
    const dx = rect.x - group.rect.x
    const dy = rect.y - group.rect.y
    return {
      ...space,
      groups: space.groups?.map((g) => (g.id === id ? { ...g, rect } : g)),
      placements: (space.placements ?? []).map((p) =>
        p.group === id
          ? { ...p, rect: { ...p.rect, x: p.rect.x + dx, y: p.rect.y + dy } }
          : p,
      ),
    }
  }

/** Resizing a group leaves what is in it where it is. */
export const resizeGroup =
  (id: string, rect: Theorem.SpaceRect): SpaceEdit =>
  (space) => ({
    ...space,
    groups: space.groups?.map((g) => (g.id === id ? { ...g, rect } : g)),
  })

export const upsertGroup =
  (group: Theorem.SpaceGroup): SpaceEdit =>
  (space) => ({
    ...space,
    groups: [...(space.groups ?? []).filter((g) => g.id !== group.id), group],
  })

/** Removes groups; what they held stays on the canvas. */
export const removeGroups =
  (ids: ReadonlySet<string>): SpaceEdit =>
  (space) => ({
    ...space,
    groups: (space.groups ?? []).filter((g) => !ids.has(g.id)),
    placements: (space.placements ?? []).map((p) => {
      if (!p.group || !ids.has(p.group)) return p
      const { group: _group, ...rest } = p
      return rest
    }),
  })

export const setPlacementGroup =
  (id: string, group: string | undefined): SpaceEdit =>
  (space) => ({
    ...space,
    placements: (space.placements ?? []).map((p) => {
      if (p.id !== id) return p
      const { group: _group, ...rest } = p
      return group ? { ...rest, group } : rest
    }),
  })

export const renameSpace =
  (title: string): SpaceEdit =>
  (space) => ({ ...space, title })

export const userAuthorship: Theorem.PlacementAuthorship = {
  placed_by: { actor: 'user' },
  arranged: false,
}
