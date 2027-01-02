// SOURCING: lib/canvas/scoped-views (ownedCanvasStorageKey: tenant + principal, as
// patch/world.ts keys cameras). What a canvas remembers about media runs after the tab
// closes: runs still pending, and each block's recent pictures. Local storage, one key
// per owner and canvas. Never loads for another owner; every failure means "nothing".
import { ownedCanvasStorageKey } from '@/lib/canvas/scoped-views'
import type { OutputHistoryEntry } from './store'
import type { Item, JsonValue, PendingProgramRun } from './types'
import { readPendingProgramRun } from './types'

export type RunMemoryOwner = { tenantId: string; principalId: string }

export type RunMemory = {
  pending: Record<string, PendingProgramRun>
  history: Record<string, Array<OutputHistoryEntry>>
}

export const MAX_HISTORY_PER_NODE = 8

const keyOf = (owner: RunMemoryOwner, patchId: string) =>
  ownedCanvasStorageKey('theorem:patch-runs:v1', owner, patchId)

const isRef = (item: Item) => item.body.at === 'ref'

/** A picture is remembered by reference; large inline values are not stored. */
function readEntry(value: unknown): OutputHistoryEntry | undefined {
  if (!value || typeof value !== 'object') return undefined
  const entry = value as Partial<OutputHistoryEntry>
  if (
    typeof entry.id !== 'string' ||
    typeof entry.createdAt !== 'number' ||
    !Array.isArray(entry.items) ||
    entry.items.length === 0 ||
    !entry.items.every(isRef)
  )
    return undefined
  return {
    id: entry.id,
    createdAt: entry.createdAt,
    ...(typeof entry.modelId === 'string' ? { modelId: entry.modelId } : {}),
    ...(typeof entry.summary === 'string' ? { summary: entry.summary } : {}),
    items: entry.items,
  }
}

export function readRunMemory(
  owner: RunMemoryOwner | null | undefined,
  patchId: string,
  nodeIds: ReadonlySet<string>,
): RunMemory {
  const memory: RunMemory = { pending: {}, history: {} }
  if (!owner || typeof window === 'undefined') return memory
  try {
    const raw = window.localStorage.getItem(keyOf(owner, patchId))
    if (!raw) return memory
    const parsed = JSON.parse(raw) as {
      pending?: Record<string, JsonValue>
      history?: Record<string, Array<unknown>>
    }
    for (const [nodeId, entry] of Object.entries(parsed.pending ?? {})) {
      const read = nodeIds.has(nodeId)
        ? readPendingProgramRun(entry)
        : undefined
      // A grant covered a request pressed in an earlier session: it never starts spending
      // by itself on reopening. The card offers Approve and run instead.
      // Nor does it carry on to the block after it: that run would be a paid one nobody pressed
      // in this session. The finished picture is still collected; what follows is pressed.
      if (read) {
        delete read.granted
        delete read.continuationTargetId
        memory.pending[nodeId] = read
      }
    }
    for (const [nodeId, entries] of Object.entries(parsed.history ?? {})) {
      if (!nodeIds.has(nodeId) || !Array.isArray(entries)) continue
      const kept = entries
        .map(readEntry)
        .filter((entry): entry is OutputHistoryEntry => entry !== undefined)
        .slice(0, MAX_HISTORY_PER_NODE)
      if (kept.length > 0) memory.history[nodeId] = kept
    }
  } catch {
    return { pending: {}, history: {} }
  }
  return memory
}

/** Add pending runs to what a canvas already remembers, before the canvas opens. */
export function rememberPendingRuns(
  owner: RunMemoryOwner,
  patchId: string,
  entries: Record<string, PendingProgramRun>,
  nodeIds: ReadonlySet<string>,
) {
  const held = readRunMemory(owner, patchId, nodeIds)
  writeRunMemory(
    owner,
    patchId,
    { pending: { ...held.pending, ...entries }, history: held.history },
    nodeIds,
  )
}

export function writeRunMemory(
  owner: RunMemoryOwner | null | undefined,
  patchId: string,
  memory: RunMemory,
  nodeIds: ReadonlySet<string>,
) {
  if (!owner || typeof window === 'undefined') return
  const pending = Object.fromEntries(
    Object.entries(memory.pending).filter(([id]) => nodeIds.has(id)),
  )
  const history: RunMemory['history'] = {}
  for (const [nodeId, entries] of Object.entries(memory.history)) {
    if (!nodeIds.has(nodeId)) continue
    const kept = entries
      .filter((entry) => entry.items.every(isRef))
      .slice(0, MAX_HISTORY_PER_NODE)
    if (kept.length > 0) history[nodeId] = kept
  }
  const key = keyOf(owner, patchId)
  try {
    if (Object.keys(pending).length === 0 && Object.keys(history).length === 0)
      window.localStorage.removeItem(key)
    else window.localStorage.setItem(key, JSON.stringify({ pending, history }))
  } catch {
    // Quota or privacy mode: the canvas keeps working from memory.
  }
}
