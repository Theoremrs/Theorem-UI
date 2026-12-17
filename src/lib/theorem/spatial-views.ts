// SOURCING: @theoremharness/sdk workbench client (`theorem().workbench.get/save`,
// `WORKBENCH_SCHEMA = 'theoremweb.workspace/1'`, `If-Match` revision CAS), paired with
// `@tanstack/react-query`.
//
// Authoritative per-Space saved camera views and named camera bookmarks (`SSX10-R12..13`,
// `SSX10-A03`). Live camera and selection states remain strictly view-local until an
// explicit save writes a bookmark record for that Space; transient `mountId` values are
// never stored in persisted records.

import { useQuery } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import type {
  CoordinateBasis,
  ProjectionMode,
  SpatialCameraState,
  Vec3,
} from '@/lib/spatial-xanadu/spatial-core'
import { createDefaultSpatialCamera } from '@/lib/spatial-xanadu/spatial-core'
import { WORKBENCH_SCHEMA } from '@/lib/workbench/layout/sync'
import { hasStatus, mutate, theorem } from './client'
import type { Theorem } from './client'

/** Which renderer a saved view would rather draw with. */
export type RendererBackendKind = 'webgpu' | 'webgl2' | 'cpu-2d' | 'dom-object-list'

export const SPATIAL_VIEW_BOOKMARK_SCHEMA = 'theorem.spatial-camera-bookmark/1'

export type SavedSpatialCameraBookmark = {
  schema: typeof SPATIAL_VIEW_BOOKMARK_SCHEMA
  bookmarkId: string
  name: string
  spaceId: string
  viewId: string
  basis: CoordinateBasis
  projection: ProjectionMode
  pivot: Vec3
  yawDeg: number
  pitchDeg: number
  radiusScene: number
  fovYDeg: number
  orthoHeightScene: number
  nearScene: number
  farScene: number
  showWorldGrid: boolean
  preferredBackend?: 'webgl2' | 'webgpu'
  updatedAtMs: number
}

export type SpaceSavedViewsRecord = {
  workspaceId: string
  spaceId: string
  revision: number
  defaultView: SavedSpatialCameraBookmark | null
  bookmarks: Readonly<Record<string, SavedSpatialCameraBookmark>>
}

/**
 * Host workbench workspace IDs allow ASCII letters, digits, `_`, and `-` (`<= 80` chars).
 * Deterministic encoding maps each `spaceId` to a unique workbench key without colons.
 */
export function spatialViewsWorkspaceId(spaceId: string): string {
  let hash = 2166136261
  for (let i = 0; i < spaceId.length; i++) {
    hash ^= spaceId.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  const slug = spaceId.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 52)
  const suffix = (hash >>> 0).toString(16).padStart(8, '0')
  return `spatial-views-${slug}-${suffix}`
}

export const spatialViewsKey = (spaceId: string) =>
  ['theorem', 'spatial-views', spaceId] as const

function isBookmark(value: unknown): value is SavedSpatialCameraBookmark {
  if (typeof value !== 'object' || value === null) return false
  const b = value as Partial<SavedSpatialCameraBookmark>
  return (
    b.schema === SPATIAL_VIEW_BOOKMARK_SCHEMA &&
    typeof b.bookmarkId === 'string' &&
    typeof b.spaceId === 'string' &&
    typeof b.yawDeg === 'number' &&
    typeof b.pitchDeg === 'number' &&
    typeof b.radiusScene === 'number' &&
    Array.isArray(b.pivot) &&
    b.pivot.length === 3
  )
}

export function bookmarkFromCamera(params: {
  spaceId: string
  viewId: string
  camera: SpatialCameraState
  showWorldGrid: boolean
  bookmarkId?: string
  name?: string
  preferredBackend?: RendererBackendKind
}): SavedSpatialCameraBookmark {
  return {
    schema: SPATIAL_VIEW_BOOKMARK_SCHEMA,
    bookmarkId: params.bookmarkId ?? 'default',
    name: params.name ?? 'Default 3D View',
    spaceId: params.spaceId,
    viewId: params.viewId,
    basis: params.camera.basis,
    projection: params.camera.projection,
    pivot: [params.camera.pivot[0], params.camera.pivot[1], params.camera.pivot[2]],
    yawDeg: params.camera.yawDeg,
    pitchDeg: params.camera.pitchDeg,
    radiusScene: params.camera.radiusScene,
    fovYDeg: params.camera.fovYDeg,
    orthoHeightScene: params.camera.orthoHeightScene,
    nearScene: params.camera.nearScene,
    farScene: params.camera.farScene,
    showWorldGrid: params.showWorldGrid,
    ...(params.preferredBackend === 'webgpu' || params.preferredBackend === 'webgl2'
      ? { preferredBackend: params.preferredBackend }
      : {}),
    updatedAtMs: Date.now(),
  }
}

export function cameraFromBookmark(
  bookmark: SavedSpatialCameraBookmark,
  generation = 1,
): SpatialCameraState {
  return createDefaultSpatialCamera({
    basis: bookmark.basis,
    projection: bookmark.projection,
    pivot: [bookmark.pivot[0], bookmark.pivot[1], bookmark.pivot[2]],
    yawDeg: bookmark.yawDeg,
    pitchDeg: bookmark.pitchDeg,
    radiusScene: bookmark.radiusScene,
    fovYDeg: bookmark.fovYDeg,
    orthoHeightScene: bookmark.orthoHeightScene,
    nearScene: bookmark.nearScene,
    farScene: bookmark.farScene,
    generation,
  })
}

function parseWorkbenchViewsRecord(
  spaceId: string,
  workspaceId: string,
  record: Theorem.WorkbenchRecord | null,
): SpaceSavedViewsRecord {
  if (!record) {
    return {
      workspaceId,
      spaceId,
      revision: 0,
      defaultView: null,
      bookmarks: {},
    }
  }
  const defaultView = isBookmark(record.current) ? record.current : null
  const bookmarks: Record<string, SavedSpatialCameraBookmark> = {}
  for (const [key, val] of Object.entries(record.namedLayouts ?? {})) {
    if (isBookmark(val)) {
      bookmarks[key] = val
    }
  }
  return {
    workspaceId,
    spaceId,
    revision: record.revision,
    defaultView,
    bookmarks,
  }
}

export async function fetchSpaceSavedViews(
  spaceId: string,
): Promise<SpaceSavedViewsRecord> {
  const workspaceId = spatialViewsWorkspaceId(spaceId)
  try {
    const record = await theorem().workbench.get({ workspaceId })
    return parseWorkbenchViewsRecord(spaceId, workspaceId, record)
  } catch (error) {
    if (hasStatus(error, 404)) {
      return parseWorkbenchViewsRecord(spaceId, workspaceId, null)
    }
    throw error
  }
}

export function useSpaceSavedViews(spaceId: string | undefined) {
  return useQuery({
    queryKey: spatialViewsKey(spaceId ?? ''),
    queryFn: () => fetchSpaceSavedViews(spaceId!),
    enabled: Boolean(spaceId),
    staleTime: 30_000,
  })
}

export async function saveSpaceCameraBookmark(params: {
  spaceId: string
  viewId: string
  camera: SpatialCameraState
  showWorldGrid: boolean
  bookmarkId?: string
  name?: string
  setAsDefault?: boolean
  preferredBackend?: RendererBackendKind
  queryClient?: QueryClient
}): Promise<{
  saved: SavedSpatialCameraBookmark
  record: SpaceSavedViewsRecord
}> {
  const workspaceId = spatialViewsWorkspaceId(params.spaceId)
  const bookmarkId = params.bookmarkId ?? 'default'
  const setAsDefault = params.setAsDefault ?? bookmarkId === 'default'
  const bookmark = bookmarkFromCamera({
    spaceId: params.spaceId,
    viewId: params.viewId,
    camera: params.camera,
    showWorldGrid: params.showWorldGrid,
    bookmarkId,
    name: params.name ?? (bookmarkId === 'default' ? 'Saved 3D View' : bookmarkId),
    preferredBackend: params.preferredBackend,
  })

  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await fetchSpaceSavedViews(params.spaceId)
    const nextDefault = setAsDefault ? bookmark : current.defaultView
    const nextBookmarks: Record<string, SavedSpatialCameraBookmark> = {
      ...current.bookmarks,
      [bookmarkId]: bookmark,
    }
    try {
      const savedWire = await mutate((headers) =>
        theorem().workbench.save({
          ...headers,
          'If-Match': String(current.revision),
          workspaceIdPath: workspaceId,
          body: {
            workspaceId,
            revision: current.revision,
            schema: WORKBENCH_SCHEMA,
            current: nextDefault,
            namedLayouts: nextBookmarks,
          },
        }),
      )
      const parsed = parseWorkbenchViewsRecord(
        params.spaceId,
        workspaceId,
        savedWire,
      )
      params.queryClient?.setQueryData(spatialViewsKey(params.spaceId), parsed)
      return { saved: bookmark, record: parsed }
    } catch (error) {
      if (hasStatus(error, 409, 412) && attempt < 2) {
        continue
      }
      throw error
    }
  }
  throw new Error(`Could not save camera bookmark for Space ${params.spaceId}`)
}
