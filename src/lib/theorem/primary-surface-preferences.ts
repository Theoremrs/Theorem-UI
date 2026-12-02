// SOURCING: zustand (in-memory preference mirror synced with Theorem's
// authenticated /api/chat/v1/preferences owner via PreferencesSync in models.ts;
// never persisted to unscoped localStorage so tenant/principal switches cannot leak).
import { create } from 'zustand'
import { SURFACE_ROLES } from '@/lib/blocks/primary-surface-host'
import type {
  PrimarySurfaceOwner,
  SurfaceRole,
} from '@/lib/blocks/primary-surface-host'

/** Field name inside Theorem's `ChatPreferences.extra` (`GET/PUT /api/chat/v1/preferences`). */
export const PRIMARY_SURFACES_PREFERENCE_FIELD = 'primarySurfaces' as const

/** Bounds synced surface preferences well below ChatPreferences' 65,536-byte limit. */
export const MAX_SYNCED_SURFACES = 50
export const MAX_SYNCED_SURFACE_BYTES = 8_000

export interface PrimarySurfaceScope extends PrimarySurfaceOwner {
  readonly projectId: string
  readonly role: SurfaceRole
}

export interface SavedPrimarySurfacePreference extends PrimarySurfaceScope {
  readonly packageId: string
  readonly version: number
  readonly documentId?: string
  readonly updatedAtMs: number
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const nonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0

const isSurfaceRole = (value: unknown): value is SurfaceRole =>
  typeof value === 'string' &&
  (SURFACE_ROLES as ReadonlyArray<string>).includes(value)

/** Collision-free key for an authenticated `(tenantId, principalId)` owner. */
export function primarySurfaceOwnerKey(owner: PrimarySurfaceOwner): string {
  return `${encodeURIComponent(owner.tenantId)}:${encodeURIComponent(owner.principalId)}`
}

/** Collision-free key strictly scoping a surface selection to `(tenantId, principalId, projectId, role)`. */
export function primarySurfaceScopeKey(scope: PrimarySurfaceScope): string {
  return [
    encodeURIComponent(scope.tenantId),
    encodeURIComponent(scope.principalId),
    encodeURIComponent(scope.projectId),
    encodeURIComponent(scope.role),
  ].join(':')
}

export function samePrimarySurfaceOwner(
  a: PrimarySurfaceOwner | undefined,
  b: PrimarySurfaceOwner | undefined,
): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return a.tenantId === b.tenantId && a.principalId === b.principalId
}

/**
 * Parses and sanitizes `ChatPreferences.primarySurfaces`. Entries with invalid
 * shapes, mismatched scope keys, or a different `(tenantId, principalId)` than
 * `owner` are rejected so cross-tenant or cross-principal data is never adopted.
 */
export function readPrimarySurfacePreferences(
  raw: unknown,
  owner?: PrimarySurfaceOwner,
): Record<string, SavedPrimarySurfacePreference> {
  if (!isRecord(raw)) return {}
  const sanitized: Record<string, SavedPrimarySurfacePreference> = {}
  for (const [key, candidate] of Object.entries(raw)) {
    if (!isRecord(candidate)) continue
    const {
      tenantId,
      principalId,
      projectId,
      role,
      packageId,
      version,
      documentId,
      updatedAtMs,
    } = candidate
    if (
      !nonEmptyString(tenantId) ||
      !nonEmptyString(principalId) ||
      !nonEmptyString(projectId) ||
      !isSurfaceRole(role) ||
      !nonEmptyString(packageId) ||
      typeof version !== 'number' ||
      !Number.isInteger(version) ||
      version < 1 ||
      typeof updatedAtMs !== 'number' ||
      !Number.isFinite(updatedAtMs)
    ) {
      continue
    }
    if (documentId !== undefined && !nonEmptyString(documentId)) continue
    if (
      owner &&
      (tenantId !== owner.tenantId || principalId !== owner.principalId)
    ) {
      continue
    }
    const expectedKey = primarySurfaceScopeKey({
      tenantId,
      principalId,
      projectId,
      role,
    })
    if (key !== expectedKey) continue
    sanitized[expectedKey] = {
      tenantId,
      principalId,
      projectId,
      role,
      packageId,
      version,
      ...(documentId !== undefined && { documentId }),
      updatedAtMs,
    }
  }
  return sanitized
}

/**
 * Filters entries strictly to `owner` and trims oldest entries first so the
 * preferences object stays safely below Theorem's 64 KiB cap.
 */
export function trimPrimarySurfacePreferences(
  entries: Readonly<Record<string, SavedPrimarySurfacePreference>>,
  owner: PrimarySurfaceOwner,
  max = MAX_SYNCED_SURFACES,
  maxBytes = MAX_SYNCED_SURFACE_BYTES,
): Record<string, SavedPrimarySurfacePreference> {
  const owned = Object.entries(entries)
    .filter(
      ([key, entry]) =>
        entry.tenantId === owner.tenantId &&
        entry.principalId === owner.principalId &&
        key === primarySurfaceScopeKey(entry),
    )
    .sort(([, a], [, b]) => b.updatedAtMs - a.updatedAtMs)
    .slice(0, max)
  let bytes = 2
  const kept: Array<[string, SavedPrimarySurfacePreference]> = []
  for (const item of owned) {
    bytes += JSON.stringify(item).length + 1
    if (bytes > maxBytes) break
    kept.push(item)
  }
  return Object.fromEntries(kept)
}

function applyDirty(
  base: Readonly<Record<string, SavedPrimarySurfacePreference>>,
  dirty: Readonly<Record<string, SavedPrimarySurfacePreference | null>>,
): Record<string, SavedPrimarySurfacePreference> {
  const merged: Record<string, SavedPrimarySurfacePreference> = { ...base }
  for (const [key, value] of Object.entries(dirty)) {
    if (value === null) delete merged[key]
    else merged[key] = value
  }
  return merged
}

export type PrimarySurfaceSyncStatus =
  | 'idle'
  | 'loading'
  | 'saving'
  | 'saved'
  | 'error'

type PrimarySurfacePreferencesState = {
  /** Currently active verified `(tenantId, principalId)` owner. */
  activeOwner: PrimarySurfaceOwner | undefined
  /** `primarySurfaceOwnerKey(owner)` once server preferences have loaded for this owner. */
  loadedOwnerKey: string | undefined
  /** Monotonic lifecycle generation bumped on every owner change or reset to fence stale async completions. */
  generation: number
  /** Effective in-memory selections for `activeOwner` only, keyed by `primarySurfaceScopeKey`. */
  entries: Readonly<Record<string, SavedPrimarySurfacePreference>>
  /** Explicit local edits awaiting authenticated PUT confirmation (`null` = cleared/rolled back). */
  dirty: Readonly<Record<string, SavedPrimarySurfacePreference | null>>
  /** Bumped on every explicit local selection/clear so in-flight writes know whether newer edits arrived. */
  dirtyVersion: number
  syncStatus: PrimarySurfaceSyncStatus
  syncError: string | undefined
  activateOwner: (owner: PrimarySurfaceOwner | undefined) => number
  hydrateFromServer: (
    owner: PrimarySurfaceOwner,
    generation: number,
    raw: unknown,
  ) => void
  setSelection: (
    scope: PrimarySurfaceScope,
    selection: { packageId: string; version: number; documentId?: string },
  ) => SavedPrimarySurfacePreference | undefined
  clearSelection: (scope: PrimarySurfaceScope) => boolean
  markSaving: (owner: PrimarySurfaceOwner, generation: number) => void
  markSaved: (
    owner: PrimarySurfaceOwner,
    generation: number,
    committedDirtyVersion: number,
    serverRaw?: unknown,
  ) => void
  markError: (
    owner: PrimarySurfaceOwner,
    generation: number,
    message: string,
  ) => void
  reset: () => void
}

const initialState = () => ({
  activeOwner: undefined as PrimarySurfaceOwner | undefined,
  loadedOwnerKey: undefined as string | undefined,
  generation: 0,
  entries: {} as Readonly<Record<string, SavedPrimarySurfacePreference>>,
  dirty: {} as Readonly<Record<string, SavedPrimarySurfacePreference | null>>,
  dirtyVersion: 0,
  syncStatus: 'idle' as PrimarySurfaceSyncStatus,
  syncError: undefined as string | undefined,
})

/**
 * Authenticated, owner-scoped primary-surface preference mirror.
 * `PreferencesSync` (`src/lib/theorem/models.ts`) reads and writes this store
 * through Theorem's `/api/chat/v1/preferences` route under `primarySurfaces`.
 */
export const usePrimarySurfacePreferences =
  create<PrimarySurfacePreferencesState>()((set, get) => ({
    ...initialState(),
    activateOwner(owner) {
      const current = get()
      if (samePrimarySurfaceOwner(current.activeOwner, owner)) {
        return current.generation
      }
      const nextGeneration = current.generation + 1
      set({
        activeOwner: owner ? { ...owner } : undefined,
        loadedOwnerKey: undefined,
        generation: nextGeneration,
        entries: {},
        dirty: {},
        dirtyVersion: 0,
        syncStatus: owner ? 'loading' : 'idle',
        syncError: undefined,
      })
      return nextGeneration
    },
    hydrateFromServer(owner, generation, raw) {
      const current = get()
      if (
        !samePrimarySurfaceOwner(current.activeOwner, owner) ||
        current.generation !== generation
      ) {
        return
      }
      const serverEntries = readPrimarySurfacePreferences(raw, owner)
      const entries =
        Object.keys(current.dirty).length > 0
          ? applyDirty(serverEntries, current.dirty)
          : serverEntries
      set({
        loadedOwnerKey: primarySurfaceOwnerKey(owner),
        entries,
        syncStatus:
          Object.keys(current.dirty).length > 0 ? 'saving' : 'saved',
        syncError: undefined,
      })
    },
    setSelection(scope, selection) {
      const current = get()
      if (!samePrimarySurfaceOwner(current.activeOwner, scope)) return undefined
      const key = primarySurfaceScopeKey(scope)
      const record: SavedPrimarySurfacePreference = {
        tenantId: scope.tenantId,
        principalId: scope.principalId,
        projectId: scope.projectId,
        role: scope.role,
        packageId: selection.packageId,
        version: selection.version,
        ...(selection.documentId !== undefined && {
          documentId: selection.documentId,
        }),
        updatedAtMs: Date.now(),
      }
      set({
        entries: { ...current.entries, [key]: record },
        dirty: { ...current.dirty, [key]: record },
        dirtyVersion: current.dirtyVersion + 1,
        syncError: undefined,
      })
      return record
    },
    clearSelection(scope) {
      const current = get()
      if (!samePrimarySurfaceOwner(current.activeOwner, scope)) return false
      const key = primarySurfaceScopeKey(scope)
      const { [key]: _removed, ...rest } = current.entries
      set({
        entries: rest,
        dirty: { ...current.dirty, [key]: null },
        dirtyVersion: current.dirtyVersion + 1,
        syncError: undefined,
      })
      return true
    },
    markSaving(owner, generation) {
      const current = get()
      if (
        !samePrimarySurfaceOwner(current.activeOwner, owner) ||
        current.generation !== generation
      ) {
        return
      }
      set({ syncStatus: 'saving', syncError: undefined })
    },
    markSaved(owner, generation, committedDirtyVersion, serverRaw) {
      const current = get()
      if (
        !samePrimarySurfaceOwner(current.activeOwner, owner) ||
        current.generation !== generation
      ) {
        return
      }
      const serverEntries =
        serverRaw !== undefined
          ? readPrimarySurfacePreferences(serverRaw, owner)
          : current.entries
      const stillDirty = current.dirtyVersion !== committedDirtyVersion
      set({
        loadedOwnerKey: primarySurfaceOwnerKey(owner),
        entries: stillDirty
          ? applyDirty(serverEntries, current.dirty)
          : serverEntries,
        dirty: stillDirty ? current.dirty : {},
        syncStatus: stillDirty ? 'saving' : 'saved',
        syncError: undefined,
      })
    },
    markError(owner, generation, message) {
      const current = get()
      if (
        !samePrimarySurfaceOwner(current.activeOwner, owner) ||
        current.generation !== generation
      ) {
        return
      }
      set({ syncStatus: 'error', syncError: message })
    },
    reset() {
      const nextGeneration = get().generation + 1
      set({ ...initialState(), generation: nextGeneration })
    },
  }))

/** Reads the active owner's saved preference for `(tenantId, principalId, projectId, role)`, or undefined. */
export function selectPrimarySurfacePreference(
  state: Pick<PrimarySurfacePreferencesState, 'activeOwner' | 'entries'>,
  scope: PrimarySurfaceScope | undefined,
): SavedPrimarySurfacePreference | undefined {
  if (!scope || !samePrimarySurfaceOwner(state.activeOwner, scope)) {
    return undefined
  }
  return state.entries[primarySurfaceScopeKey(scope)]
}
