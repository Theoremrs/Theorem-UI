// Multi-canvas lifecycle and per-mounted-view scoped state (SPEC-THEOREM-PROGRAMMABLE-CANVAS-1.0
// C-01, C-04, C-06, C-10, C-11; CAN-008, CAN-044, AC-23, AC-26).
//
// Common host code never implies a singleton canvas or shared global view state:
// every mounted canvas host binds an explicit (canvasId, canvasViewId) pair.
import { TheoremError } from '@theoremharness/sdk'
import { create } from 'zustand'
import { bootstrap, isCurrentBootstrap, mutate, subscribeSessionOwner } from '@/lib/theorem/client'

export type CanvasViewport = {
  x: number
  y: number
  zoom: number
}

export type CanvasLod = 'compact' | 'summary' | 'interactive'

export type ScopedCanvasViewState = {
  viewId: string
  canvasId: string
  viewport: CanvasViewport
  /** A restored viewport or the result of a completed pan, zoom, or fit. */
  hasViewport: boolean
  selection: string[]
  focusedNodeId: string | null
  /** Node currently hosting an active text/code editor so graph shortcuts yield to it (C-02). */
  activeEditorNodeId: string | null
  /** Accessible list/tree outline toggle (C-05). */
  outlineMode: boolean
  /** Semantic zoom level derived from viewport.zoom (C-03). */
  lod: CanvasLod
}

export type ReferenceCopyMode = 'shared_references' | 'remapped_references'

export type SavedCanvasSummary = {
  id: string
  title: string
  revision: number
  archived: boolean
  role?: string
  parent?: string
  projectId?: string
  duplicatedFrom?: {
    source_space: string
    source_revision: number
    mode: ReferenceCopyMode
  }
}

export const savedCanvasesKey = (includeArchived = false) =>
  ['theorem', 'spaces', 'list', includeArchived ? 'all' : 'active'] as const

export function lodForZoom(zoom: number): CanvasLod {
  if (zoom < 0.45) return 'compact'
  if (zoom < 0.8) return 'summary'
  return 'interactive'
}

const DEFAULT_VIEWPORT: CanvasViewport = { x: 0, y: 0, zoom: 1 }

type ViewportOwner = { tenantId: string; principalId: string }

export function ownedCanvasStorageKey(
  prefix: string,
  owner: ViewportOwner,
  ...viewParts: string[]
): string {
  return [prefix, owner.tenantId, owner.principalId, ...viewParts]
    .map((part, index) => index === 0 ? part : encodeURIComponent(part))
    .join(':')
}

function storageKey(owner: ViewportOwner, canvasId: string, viewId: string): string {
  return ownedCanvasStorageKey('theorem:canvas-view:v2', owner, canvasId, viewId)
}

export function readPersistedViewport(
  canvasId: string,
  viewId: string,
  owner: ViewportOwner | null | undefined,
): CanvasViewport | undefined {
  if (!owner || typeof window === 'undefined') return undefined
  try {
    const raw = window.localStorage.getItem(storageKey(owner, canvasId, viewId))
    if (!raw) return undefined
    const parsed = JSON.parse(raw) as Partial<CanvasViewport>
    if (
      typeof parsed.x === 'number' &&
      Number.isFinite(parsed.x) &&
      typeof parsed.y === 'number' &&
      Number.isFinite(parsed.y) &&
      typeof parsed.zoom === 'number' &&
      Number.isFinite(parsed.zoom) &&
      parsed.zoom > 0
    ) {
      return { x: parsed.x, y: parsed.y, zoom: parsed.zoom }
    }
  } catch {
    // Unavailable or corrupted storage falls back cleanly without failing mount.
  }
  return undefined
}

export function savePersistedViewport(
  owner: ViewportOwner | null | undefined,
  canvasId: string,
  viewId: string,
  viewport: CanvasViewport,
): void {
  if (!owner || typeof window === 'undefined') return
  try {
    window.localStorage.setItem(storageKey(owner, canvasId, viewId), JSON.stringify(viewport))
  } catch {
    // Storage quota or private browsing errors stay non-fatal.
  }
}

type ScopedCanvasViewStore = {
  // A document has one authenticated viewport owner. A new epoch drops all mounted views.
  owner: ViewportOwner | null | undefined
  epoch: number
  views: Record<string, ScopedCanvasViewState>
  openView: (viewId: string, canvasId: string, initialViewport?: CanvasViewport) => ScopedCanvasViewState
  closeView: (viewId: string, epoch?: number) => void
  setViewport: (viewId: string, viewport: CanvasViewport, epoch?: number) => void
  setSelection: (viewId: string, nodeIds: string[]) => void
  setFocusedNode: (viewId: string, nodeId: string | null) => void
  setActiveEditorNode: (viewId: string, nodeId: string | null) => void
  setOutlineMode: (viewId: string, enabled: boolean) => void
  viewsForCanvas: (canvasId: string) => ScopedCanvasViewState[]
  reset: () => void
}

export const useScopedCanvasViews = create<ScopedCanvasViewStore>((set, get) => ({
  owner: undefined,
  epoch: 0,
  views: {},

  openView: (viewId, canvasId, initialViewport) => {
    const existing = get().views[viewId]
    if (existing && existing.canvasId === canvasId) {
      return existing
    }
    const savedViewport = initialViewport ?? readPersistedViewport(canvasId, viewId, get().owner)
    const viewport = savedViewport ?? DEFAULT_VIEWPORT
    const created: ScopedCanvasViewState = {
      viewId,
      canvasId,
      viewport,
      hasViewport: savedViewport !== undefined,
      selection: [],
      focusedNodeId: null,
      activeEditorNodeId: null,
      outlineMode: false,
      lod: lodForZoom(viewport.zoom),
    }
    set((state) => ({ views: { ...state.views, [viewId]: created } }))
    return created
  },

  closeView: (viewId, epoch) => {
    // Closing a view releases only transient mounted state; saved canvas composition and runs remain intact (C-10/C-11).
    set((state) => {
      if ((epoch !== undefined && epoch !== state.epoch) || !(viewId in state.views)) return state
      const next = { ...state.views }
      delete next[viewId]
      return { views: next }
    })
  },

  setViewport: (viewId, viewport, epoch) => {
    set((state) => {
      const current = state.views[viewId]
      if (!current || (epoch !== undefined && epoch !== state.epoch)) return state
      savePersistedViewport(state.owner, current.canvasId, viewId, viewport)
      return {
        views: {
          ...state.views,
          [viewId]: {
            ...current,
            viewport,
            hasViewport: true,
            lod: lodForZoom(viewport.zoom),
          },
        },
      }
    })
  },

  setSelection: (viewId, nodeIds) => {
    set((state) => {
      const current = state.views[viewId]
      if (!current) return state
      return {
        views: {
          ...state.views,
          [viewId]: { ...current, selection: [...new Set(nodeIds)] },
        },
      }
    })
  },

  setFocusedNode: (viewId, nodeId) => {
    set((state) => {
      const current = state.views[viewId]
      if (!current) return state
      return {
        views: {
          ...state.views,
          [viewId]: { ...current, focusedNodeId: nodeId },
        },
      }
    })
  },

  setActiveEditorNode: (viewId, nodeId) => {
    set((state) => {
      const current = state.views[viewId]
      if (!current) return state
      return {
        views: {
          ...state.views,
          [viewId]: { ...current, activeEditorNodeId: nodeId },
        },
      }
    })
  },

  setOutlineMode: (viewId, enabled) => {
    set((state) => {
      const current = state.views[viewId]
      if (!current) return state
      return {
        views: {
          ...state.views,
          [viewId]: { ...current, outlineMode: enabled },
        },
      }
    })
  },

  viewsForCanvas: (canvasId) =>
    Object.values(get().views).filter((view) => view.canvasId === canvasId),

  reset: () => set({ views: {} }),
}))

let observingPageLifecycle = false
let pendingOwner: Promise<void> | undefined

function refreshCanvasViewportOwner(freshAfterReturn = false): Promise<void> {
  // A lifecycle return can follow a cookie change while a prior request is still in flight.
  // Ordinary mounts share a request, but a return must supersede it in the bootstrap client.
  if (!freshAfterReturn && pendingOwner) return pendingOwner
  const promise = bootstrap(true).then(
    () => undefined,
    () => undefined,
  ).finally(() => {
    if (pendingOwner === promise) pendingOwner = undefined
  })
  pendingOwner = promise
  return promise
}

export function startCanvasViewportOwner(): Promise<void> {
  if (!observingPageLifecycle) {
    observingPageLifecycle = true
    subscribeSessionOwner((owner, _unverified, issue) => {
      if (issue === 'pagehide') return invalidateCanvasViewportOwner()
      useScopedCanvasViews.setState((state) => {
        if (state.owner === owner ||
            (state.owner && owner &&
             state.owner.tenantId === owner.tenantId &&
             state.owner.principalId === owner.principalId)) return state
        return { owner, epoch: state.epoch + 1, views: {} }
      })
    })
    window.addEventListener('pageshow', (event) => {
      if (event.persisted) void refreshCanvasViewportOwner(true)
    })
    window.addEventListener('focus', () => {
      if (document.visibilityState !== 'hidden') void refreshCanvasViewportOwner(true)
    })
  }
  return useScopedCanvasViews.getState().owner
    ? Promise.resolve()
    : refreshCanvasViewportOwner()
}

export function invalidateCanvasViewportOwner(): void {
  pendingOwner = undefined
  useScopedCanvasViews.setState(({ epoch }) => ({
    owner: undefined,
    epoch: epoch + 1,
    views: {},
  }))
}

/**
 * Native HTTP lifecycle client over `/api/spaces/v1` for creating, listing,
 * renaming, archiving, restoring, and duplicating independent canvases (C-10).
 */
export async function listSavedCanvases(
  options: { includeArchived?: boolean; fetchImpl?: typeof fetch } = {},
): Promise<SavedCanvasSummary[]> {
  const fetcher = options.fetchImpl ?? fetch
  const qs = options.includeArchived ? '?includeArchived=true' : ''
  const res = await fetcher(`/api/spaces/v1${qs}`, { credentials: 'include' })
  if (!res.ok) throw new Error(`Failed to list canvases (${res.status})`)
  const body = (await res.json()) as {
    spaces: Array<{
      revision: number
      space: {
        id: string
        title: string
        role?: string
        parent?: string
        project?: { kind: string; id: string }
        archived?: boolean
        duplicated_from?: SavedCanvasSummary['duplicatedFrom']
      }
    }>
  }
  return body.spaces.map((entry) => ({
    id: entry.space.id,
    title: entry.space.title,
    revision: entry.revision,
    archived: Boolean(entry.space.archived),
    role: entry.space.role,
    parent: entry.space.parent,
    projectId: entry.space.project?.id,
    duplicatedFrom: entry.space.duplicated_from,
  }))
}

async function dispatchCanvasMutation<T>(
  options: { fetchImpl?: typeof fetch; csrfToken?: string; authority?: SavedCanvasAuthority },
  run: (headers: Headers) => Promise<T>,
): Promise<T> {
  if (options.fetchImpl || options.csrfToken) {
    const headers = new Headers({ 'Idempotency-Key': crypto.randomUUID() })
    if (options.csrfToken) headers.set('X-CSRF-Token', options.csrfToken)
    return run(headers)
  }

  const authority = await (options.authority ?? captureSavedCanvasMutation())
  if (!authority?.isCurrent()) {
    throw new Error('The canvas request is no longer current.')
  }

  // A paused write keeps the original owner epoch, and uses the currently
  // verified proof at dispatch. A same-owner refresh can rotate credentials.
  const session = await bootstrap()
  return mutate((headers) => run(new Headers(headers)), {
    owner: session,
    isCurrent: authority.isCurrent,
  }, session)
}

export function captureSavedCanvasMutation() {
  void startCanvasViewportOwner()
  const previous = useScopedCanvasViews.getState()
  // Resolve to a continuity check only. TanStack retains mutation variables;
  // neither the bootstrap value nor part of its credential belongs there.
  return bootstrap().then((session) => {
    const { owner, epoch } = useScopedCanvasViews.getState()
    if (!isCurrentBootstrap(session) || !owner ||
        (previous.owner && epoch !== previous.epoch)) return undefined
    return { isCurrent: () => useScopedCanvasViews.getState().epoch === epoch }
  }, () => undefined)
}

type SavedCanvasAuthority = ReturnType<typeof captureSavedCanvasMutation>

export async function createSavedCanvas(params: {
  title: string
  spaceId?: string
  parent?: string
  csrfToken?: string
  fetchImpl?: typeof fetch
}): Promise<SavedCanvasSummary> {
  const fetcher = params.fetchImpl ?? fetch
  const body = JSON.stringify({
    title: params.title,
    ...(params.spaceId ? { spaceId: params.spaceId } : {}),
    ...(params.parent ? { parent: params.parent } : {}),
  })
  return dispatchCanvasMutation(params, async (headers) => {
    headers.set('Content-Type', 'application/json')
    const res = await fetcher('/api/spaces/v1', {
      method: 'POST',
      credentials: 'include',
      headers,
      body,
    })
    if (!res.ok) throw new TheoremError({
      message: `Failed to create canvas (${res.status})`,
      statusCode: res.status,
    })
    const record = (await res.json()) as {
      revision: number
      space: {
        id: string
        title: string
        role?: string
        parent?: string
        project?: { kind: string; id: string }
        archived?: boolean
      }
    }
    return {
      id: record.space.id,
      title: record.space.title,
      revision: record.revision,
      archived: Boolean(record.space.archived),
      role: record.space.role,
      parent: record.space.parent,
      projectId: record.space.project?.id,
    }
  })
}

export async function mutateCanvasLifecycle(params: {
  spaceId: string
  action: 'rename' | 'archive' | 'restore' | 'duplicate'
  revision?: number
  body?: Record<string, unknown>
  csrfToken?: string
  fetchImpl?: typeof fetch
  authority?: SavedCanvasAuthority
}): Promise<SavedCanvasSummary> {
  const fetcher = params.fetchImpl ?? fetch
  const { action, revision } = params
  const path = `/api/spaces/v1/${encodeURIComponent(params.spaceId)}/${action}`
  const body = JSON.stringify(params.body ?? {})
  return dispatchCanvasMutation(params, async (headers) => {
    headers.set('Content-Type', 'application/json')
    if (revision !== undefined) headers.set('If-Match', `"${revision}"`)
    const res = await fetcher(path, {
      method: 'POST',
      credentials: 'include',
      headers,
      body,
    })
    if (!res.ok) throw new TheoremError({
      message: `Canvas ${action} failed (${res.status})`,
      statusCode: res.status,
    })
    const record = (await res.json()) as {
      revision: number
      space: {
        id: string
        title: string
        archived?: boolean
        duplicated_from?: SavedCanvasSummary['duplicatedFrom']
      }
    }
    return {
      id: record.space.id,
      title: record.space.title,
      revision: record.revision,
      archived: Boolean(record.space.archived),
      duplicatedFrom: record.space.duplicated_from,
    }
  })
}
