// SOURCING: SSX 1.0 §3–§9 (SSX10-R01..27, SSX10-A01..13) and Modern Web Guidance.
// Projects a Theorem Space's authoritative placements (`useSpaceRecord`) into a shared 3D
// WebGL2 / WebGPU viewport backed by the real CADrs Rust/WebAssembly B-rep & camera kernel.
// - Canonical CAD feature solids come from Theorem Documents v2 (`fetchCadDocument`).
// - Pinned Xanadu chat seeds come from Theorem Documents v2 (`fetchPinnedSpatialSeed`).
// - Saved camera views & bookmarks persist per Space via `theorem().workbench` (`useSpaceSavedViews`).
// - 3D placement arrangement commits `moveCardOp` to the Spaces backend without mutating CAD geometry.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent, WheelEvent } from 'react'
import { useQueries, useQueryClient } from '@tanstack/react-query'
import { useTheme } from 'next-themes'
import { toastManager } from '@/components/coss/toast'
import { cardTarget, cardTitle } from '@/components/notes/blocks/card-target'
import { Button } from '@/components/ui/button'
import { useScopedCdfProfile } from '@/components/ui/cdf-profile-scope'
import { keepClearRegions, onKeepClearChange } from '@/lib/blocks/ui/obstacles'
import {
  dispatchCdfSurfaceCommand,
  useRegisterCdfSurfaceCommand,
} from '@/lib/cdf/surface-commands'
import {
  DARK_SPATIAL_THEME,
  LIGHT_SPATIAL_THEME,
  SpatialWebGlSceneRenderer,
  applyStandardCadView,
  createDefaultSpatialCamera,
  ensureCadrsWasm,
  fitBoundsInSafeViewport,
  getGlobalLiveRendererResourceCount,
  intersectRayPlane,
  orbitCamera,
  panCamera,
  pointInsideOcclusion,
  projectScenePoint,
  screenCssToRay,
  switchCameraProjection,
  zoomCameraFocusPreserving,
} from '@/lib/spatial-xanadu'
import type {
  AdaptiveGridStepResult,
  GpuLossInjectionMechanism,
  OcclusionRegion,
  PickObservationResult,
  PlacedCadRenderSubject,
  PlacementSlabSubject,
  RendererBackendKind,
  SpatialCameraState,
  StandardCadOrientation,
  Vec2,
  Vec3,
  ViewportContract,
} from '@/lib/spatial-xanadu'
import {
  buildDefaultCadGraphForDocuments,
  cadDocumentKey,
  createCadDocument,
  executeCadCausalGraphOnServer,
  fetchCadDocument,
  reviseCadDocumentFenced,
} from '@/lib/theorem/cad-documents'
import type { CadDocumentRecord } from '@/lib/theorem/cad-documents'
import type { Theorem } from '@/lib/theorem/client'
import { noteShape } from '@/lib/theorem/note-kinds'
import { useNote } from '@/lib/theorem/notes'
import { isNotePlacement, useSpaceRecord } from '@/lib/theorem/spaces'
import type { SpaceSeed } from '@/lib/theorem/spaces'
import {
  executePinnedSeedContinuation,
  fetchPinnedSpatialSeed,
  isCadPlacement,
  isChatSeedPlacement,
  moveSpatialPlacementOnServer,
  placeCadDocumentOnSpace,
} from '@/lib/theorem/spatial-placements'
import type { PinnedSpatialSeedPayload } from '@/lib/theorem/spatial-placements'
import {
  cameraFromBookmark,
  saveSpaceCameraBookmark,
  useSpaceSavedViews,
} from '@/lib/theorem/spatial-views'
import { cn } from '@/lib/utils'

const useIsomorphicLayoutEffect =
  typeof window === 'undefined' ? useEffect : useLayoutEffect

export const SPATIAL_TOGGLE_GRID_COMMAND_ID = 'spatial.view.toggle-grid'

/**
 * Board pixels map one-to-one onto workspace units on the XY plane, with the board's
 * downward y flipped to the scene's +Y. No physical unit is implied (SSX10-R04, R27).
 */
export const BOARD_PLANE_UNIT = 'wu'
const SLAB_DEPTH = 6

export type BoardPlacementSlab = PlacementSlabSubject & {
  placement: Theorem.SpacePlacement
}

export function boardRectToSlab(
  rect: Theorem.SpaceRect,
): Pick<PlacementSlabSubject, 'centerScene' | 'sizeScene'> {
  return {
    centerScene: [rect.x + rect.w / 2, -(rect.y + rect.h / 2), SLAB_DEPTH / 2],
    sizeScene: [Math.max(1, rect.w), Math.max(1, rect.h), SLAB_DEPTH],
  }
}

function combinedBoundsOf(
  slabs: readonly PlacementSlabSubject[],
  cadSubjects: readonly PlacedCadRenderSubject[],
) {
  if (!slabs.length && !cadSubjects.length) {
    return { min: [-200, -200, 0] as Vec3, max: [200, 200, 24] as Vec3 }
  }
  const min: Vec3 = [Infinity, Infinity, Infinity]
  const max: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (const s of slabs) {
    for (const axis of [0, 1, 2] as const) {
      min[axis] = Math.min(
        min[axis],
        s.centerScene[axis] - s.sizeScene[axis] / 2,
      )
      max[axis] = Math.max(
        max[axis],
        s.centerScene[axis] + s.sizeScene[axis] / 2,
      )
    }
  }
  for (const c of cadSubjects) {
    const [bMin, bMax] = [c.object.aabbLocal.min, c.object.aabbLocal.max]
    for (const axis of [0, 1, 2] as const) {
      min[axis] = Math.min(min[axis], c.scenePosition[axis] + bMin[axis])
      max[axis] = Math.max(max[axis], c.scenePosition[axis] + bMax[axis])
    }
  }
  return { min, max }
}

/** Default 3D workspace camera: perspective isometric home orientation (SSX10-R03, R27). */
const defaultWorkspace3DCamera = (): SpatialCameraState =>
  applyStandardCadView(
    createDefaultSpatialCamera({
      projection: 'perspective',
      nearScene: 1,
      farScene: 200_000,
    }),
    'home',
  )

export type MountedSpatialViewHandle = {
  mountId: string
  viewId: string
  spaceId: string | undefined
  ownerRevision: string
  getFrameId: () => string
  getBackend: () => RendererBackendKind
  getCamera: () => SpatialCameraState
  getViewport: () => ViewportContract
  getSceneLayoutMode: () => 'board-plane' | 'model-origin'
  getLastCameraMatrices: () => {
    projectionMatrix: number[]
    viewMatrix: number[]
  }
  getSelection: () => {
    placementId: string | undefined
    objectId: string | undefined
    subentitySelector: string | undefined
    selectedRevision: string | undefined
  }
  setCamera: (next: SpatialCameraState) => void
  orbitBy: (deltaYawDeg: number, deltaPitchDeg: number) => void
  setSceneLayoutMode: (mode: 'board-plane' | 'model-origin') => void
  selectPlacement: (placementId: string | undefined) => void
  renderExplicitFrame: (params?: {
    camera?: SpatialCameraState
    viewportCss?: [number, number, number, number]
    dpr?: number
  }) => {
    frameId: string
    projectionMatrix: number[]
    viewMatrix: number[]
  } | null
  pickCadAtScreenCss: (
    screenCss: Vec2,
    overrideViewport?: ViewportContract,
    overrideCamera?: SpatialCameraState,
  ) => PickObservationResult
  saveBookmark: (bookmarkId?: string, name?: string) => Promise<void>
  switchBackend: (target: 'webgl2' | 'webgpu') => Promise<boolean>
  injectGpuLoss: () => GpuLossInjectionMechanism | null
  restoreGpu: () => boolean
  scheduleJob: (jobId: string, delayMs?: number) => Promise<string | null>
  cancelPendingJobs: () => void
  getUnsettledJobIds: () => string[]
}

const mountedSpatialViews = new Map<string, MountedSpatialViewHandle>()

function syncWindowSpatialViews() {
  if (typeof window === 'undefined') return
  const api = {
    list: () => [...mountedSpatialViews.keys()],
    get: (viewId?: string) => {
      if (viewId) return mountedSpatialViews.get(viewId) ?? null
      const first = mountedSpatialViews.values().next()
      return first.done ? null : first.value
    },
    getGlobalLiveResourceCount: () => getGlobalLiveRendererResourceCount(),
  }
  ;(
    window as unknown as { __theoremSpatialViews?: typeof api }
  ).__theoremSpatialViews = api
}

function PlacementLabel({
  placement,
  cadRecord,
  seedPayload,
}: {
  placement: Theorem.SpacePlacement
  cadRecord?: CadDocumentRecord
  seedPayload?: PinnedSpatialSeedPayload
}) {
  const note = useNote(
    isNotePlacement(placement) ? cardTarget(placement.object.id).documentId : '',
    isNotePlacement(placement),
  )
  if (cadRecord) return <>{placement.label ?? cadRecord.title}</>
  if (seedPayload) {
    return (
      <>
        {placement.label ??
          `Seed ${seedPayload.blockId} (${seedPayload.pinnedRevision.slice(0, 12)})`}
      </>
    )
  }
  if (placement.label) return <>{placement.label}</>
  if (isNotePlacement(placement)) {
    if (note.isPending) return <>Loading…</>
    const markdown = note.data?.markdown
    const { slice } = cardTarget(placement.object.id)
    const title = markdown ? noteShape(markdown).title : undefined
    return <>{cardTitle(title, slice) ?? 'Untitled note'}</>
  }
  if (placement.target === 'space') return <>Canvas</>
  if (placement.target === 'note') return <>{placement.text.split('\n')[0]}</>
  if (placement.target === 'ink') return <>Ink</>
  return <>{(placement as Theorem.SpacePlacement.Object).object.kind}</>
}

export function SpaceSpatialView({
  seed,
  onSwitchTo2DBoard,
}: {
  seed: SpaceSeed
  onSwitchTo2DBoard: () => void
}) {
  const queryClient = useQueryClient()
  const cdfProfile = useScopedCdfProfile()
  const record = useSpaceRecord(seed)
  const space = record.data?.space
  const ownerRevision = String(space?.revision ?? 0)
  const savedViews = useSpaceSavedViews(space?.id)

  const { resolvedTheme } = useTheme()
  const theme = resolvedTheme === 'dark' ? DARK_SPATIAL_THEME : LIGHT_SPATIAL_THEME

  const mountIdRef = useRef('')
  if (!mountIdRef.current) {
    mountIdRef.current = `mount:${crypto.randomUUID()}`
  }
  const stageRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const toolbarRef = useRef<HTMLDivElement | null>(null)
  const rendererRef = useRef<SpatialWebGlSceneRenderer | null>(null)
  const frameIdRef = useRef('')
  const lastMatricesRef = useRef<{
    projectionMatrix: number[]
    viewMatrix: number[]
  }>({
    projectionMatrix: [],
    viewMatrix: [],
  })
  const initializedSpaceIdRef = useRef<string | null>(null)
  const gestureRef = useRef<{
    pointerId: number
    mode: 'orbit' | 'pan' | 'move-placement'
    lastX: number
    lastY: number
    movedPx: number
    dragPlacementId?: string
    initialRect?: Theorem.SpaceRect
    dragAnchorPlane?: Vec3
  } | null>(null)

  const [, setWasmReady] = useState(false)
  const [camera, setCamera] = useState<SpatialCameraState>(
    defaultWorkspace3DCamera,
  )
  const [showGrid, setShowGrid] = useState(true)
  const [interactionMode, setInteractionMode] = useState<'orbit' | 'move'>(
    'orbit',
  )
  const [sceneLayoutMode, setSceneLayoutMode] = useState<
    'board-plane' | 'model-origin'
  >('board-plane')
  const [selectedId, setSelectedId] = useState<string | undefined>()
  const [selectedSubentity, setSelectedSubentity] = useState<{
    objectId: string
    selector: string
    revision: string
    cameraGeneration: number
    mountId: string
  } | null>(null)
  const [presentationRotations, setPresentationRotations] = useState<
    Record<string, number>
  >({})
  const [dragPreviewRect, setDragPreviewRect] = useState<{
    placementId: string
    rect: Theorem.SpaceRect
  } | null>(null)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [backend, setBackend] = useState<RendererBackendKind>('webgl2')
  const [stage, setStage] = useState<[number, number, number, number]>([
    0, 0, 800, 600,
  ])
  const [occlusions, setOcclusions] = useState<readonly OcclusionRegion[]>([])
  const [gridStep, setGridStep] = useState<AdaptiveGridStepResult | null>(null)

  useEffect(() => {
    let active = true
    void ensureCadrsWasm().then(() => {
      if (active) setWasmReady(true)
    })
    return () => {
      active = false
    }
  }, [])

  // Register shared semantic command for `CDF12-A06` (`graph` surface) & keyboard 'G'.
  useRegisterCdfSurfaceCommand({
    surfaceKey: 'graph',
    commandId: SPATIAL_TOGGLE_GRID_COMMAND_ID,
    shortcut: 'g',
    toggleValue: showGrid,
    onSetToggle: setShowGrid,
  })

  const placements = space?.placements ?? []
  const cadPlacements = useMemo(
    () => placements.filter(isCadPlacement),
    [placements],
  )
  const seedPlacements = useMemo(
    () => placements.filter(isChatSeedPlacement),
    [placements],
  )

  const cadQueries = useQueries({
    queries: cadPlacements.map((p) => ({
      queryKey: cadDocumentKey(p.object.id),
      queryFn: () => fetchCadDocument(p.object.id),
      staleTime: 15_000,
    })),
  })
  const seedQueries = useQueries({
    queries: seedPlacements.map((p) => ({
      queryKey: ['theorem', 'spatial-seed', p.object.id] as const,
      queryFn: () => fetchPinnedSpatialSeed(p.object.id),
      staleTime: 30_000,
    })),
  })

  const cadRecordsByDocId = useMemo(() => {
    const map = new Map<string, CadDocumentRecord>()
    for (const q of cadQueries) {
      if (q.data) map.set(q.data.documentId, q.data)
    }
    return map
  }, [cadQueries])

  const seedPayloadsByDocId = useMemo(() => {
    const map = new Map<string, PinnedSpatialSeedPayload>()
    for (const q of seedQueries) {
      if (q.data?.seedDocumentId) map.set(q.data.seedDocumentId, q.data)
    }
    return map
  }, [seedQueries])

  const viewId = `view:space:${space?.id ?? seed.spaceId}`
  const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1
  const viewport: ViewportContract = useMemo(
    () => ({ viewportCss: stage, dpr, viewId, frameId: frameIdRef.current }),
    [stage, dpr, viewId],
  )

  const effectiveRectOf = (placement: Theorem.SpacePlacement): Theorem.SpaceRect =>
    dragPreviewRect?.placementId === placement.id
      ? dragPreviewRect.rect
      : placement.rect

  const cadSubjects: PlacedCadRenderSubject[] = useMemo(() => {
    const list: PlacedCadRenderSubject[] = []
    for (const p of cadPlacements) {
      const rec = cadRecordsByDocId.get(p.object.id)
      if (!rec) continue
      const rect = effectiveRectOf(p)
      const slabCenter = boardRectToSlab(rect).centerScene
      const tx = rec.cadObject.objectTransform[12] ?? 0
      const ty = rec.cadObject.objectTransform[13] ?? 0
      const tz = rec.cadObject.objectTransform[14] ?? 0
      const scenePosition: Vec3 =
        sceneLayoutMode === 'model-origin'
          ? [tx, ty, tz]
          : [slabCenter[0] + tx, slabCenter[1] + ty, tz]
      list.push({
        placementId: p.id,
        object: rec.cadObject,
        scenePosition,
        presentationRotationDeg: presentationRotations[p.id] ?? 0,
        selected: p.id === selectedId,
        tintRole:
          rec.graphRole === 'output'
            ? 'output'
            : rec.graphRole === 'transformation'
              ? 'secondary'
              : 'primary',
      })
    }
    return list
  }, [
    cadPlacements,
    cadRecordsByDocId,
    dragPreviewRect,
    sceneLayoutMode,
    presentationRotations,
    selectedId,
  ])

  const nonCadSlabs: BoardPlacementSlab[] = useMemo(
    () =>
      placements
        .filter((p) => !isCadPlacement(p))
        .map((placement) => ({
          placement,
          placementId: placement.id,
          ownerRevision,
          selected: placement.id === selectedId,
          tintRole:
            placement.target === 'space' || isChatSeedPlacement(placement)
              ? 'secondary'
              : 'primary',
          ...boardRectToSlab(effectiveRectOf(placement)),
        })),
    [placements, ownerRevision, selectedId, dragPreviewRect],
  )

  // All interactive placements in stable Space order (used for labels, connections, keyboard cycling, and fallback list).
  const allItemCenters = useMemo(() => {
    const map = new Map<string, Vec3>()
    for (const s of nonCadSlabs) {
      map.set(s.placementId, s.centerScene)
    }
    for (const c of cadSubjects) {
      const midZ =
        (c.object.aabbLocal.min[2] + c.object.aabbLocal.max[2]) * 0.5
      map.set(c.placementId, [
        c.scenePosition[0],
        c.scenePosition[1],
        c.scenePosition[2] + midZ,
      ])
    }
    return map
  }, [nonCadSlabs, cadSubjects])

  // Mount and dispose the renderer with this view (SSX10-R21, R26).
  useIsomorphicLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const mountId = `mount:${crypto.randomUUID()}`
    mountIdRef.current = mountId
    const renderer = new SpatialWebGlSceneRenderer({
      mountId,
      canvas,
      onContextLost: () => setBackend('dom-object-list'),
      onContextRestored: () => setBackend(renderer.getBackend()),
      onBackendChanged: (next) => setBackend(next),
    })
    rendererRef.current = renderer
    setBackend(renderer.getBackend())
    return () => {
      rendererRef.current = null
      renderer.dispose()
    }
  }, [])

  // Measure stage bounds and shell occlusion regions (composer, sidebar, toolbar) (SSX10-R19, SSX10-A09).
  useIsomorphicLayoutEffect(() => {
    const measure = () => {
      const el = stageRef.current
      if (!el) return
      const r = el.getBoundingClientRect()
      const next: [number, number, number, number] = [
        r.left,
        r.top,
        Math.max(1, r.width),
        Math.max(1, r.height),
      ]
      setStage((prev) =>
        prev.every((v, i) => Math.abs(v - next[i]!) < 0.25) ? prev : next,
      )
      const regions: OcclusionRegion[] = []
      const push = (
        node: Element | null,
        id: string,
        role: OcclusionRegion['role'],
      ) => {
        const box = node?.getBoundingClientRect()
        if (box && box.width > 0 && box.height > 0) {
          regions.push({
            id,
            role,
            boundsCss: [box.left, box.top, box.width, box.height],
          })
        }
      }
      push(
        document.querySelector('[data-appearance-part="composer"]'),
        'composer',
        'composer',
      )
      push(
        document.querySelector('[data-cdf-surface="navigation-sidebar"]'),
        'sidebar',
        'sidebar',
      )
      push(toolbarRef.current, 'toolbar', 'toolbar')
      keepClearRegions().forEach((node, i) =>
        push(node, `keep-clear-${i}`, 'composer'),
      )
      setOcclusions(regions)
    }
    measure()
    const ro =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(measure)
    if (stageRef.current) ro?.observe(stageRef.current)
    window.addEventListener('resize', measure)
    const off = onKeepClearChange(measure)
    return () => {
      ro?.disconnect()
      window.removeEventListener('resize', measure)
      off()
    }
  }, [])

  // Restore saved per-Space camera bookmark on load if present; otherwise frame bounds once (SSX10-R13, SSX10-A03).
  useEffect(() => {
    if (!space || stage[2] <= 1 || savedViews.isPending) return
    if (initializedSpaceIdRef.current === space.id) return
    // Wait briefly if CAD placements exist and are still loading so initial Fit frames them too.
    if (
      cadPlacements.length > 0 &&
      cadQueries.some((q) => q.isPending) &&
      !savedViews.data?.defaultView
    ) {
      return
    }
    initializedSpaceIdRef.current = space.id
    const saved = savedViews.data?.defaultView
    if (saved) {
      setCamera((prev) => cameraFromBookmark(saved, prev.generation + 1))
      setShowGrid(saved.showWorldGrid)
      if (
        saved.preferredBackend === 'webgpu' &&
        rendererRef.current &&
        rendererRef.current.getBackend() !== 'webgpu'
      ) {
        void rendererRef.current.initWebGpu()
      }
    } else {
      setCamera((c) =>
        fitBoundsInSafeViewport(
          combinedBoundsOf(nonCadSlabs, cadSubjects),
          c,
          viewport,
          occlusions,
        ),
      )
    }
  }, [
    space,
    stage,
    savedViews.isPending,
    savedViews.data,
    cadPlacements.length,
    cadQueries,
    nonCadSlabs,
    cadSubjects,
    viewport,
    occlusions,
  ])

  useIsomorphicLayoutEffect(() => {
    const renderer = rendererRef.current
    if (!renderer) return
    renderer.syncSubjects(cadSubjects, theme)
    renderer.syncPlacementSlabs(nonCadSlabs, theme)
    const frame = renderer.renderFrame({
      cameraState: camera,
      viewport,
      showWorldGrid: showGrid,
      declaredSceneUnit: BOARD_PLANE_UNIT,
    })
    frameIdRef.current = frame.frameId
    lastMatricesRef.current = {
      projectionMatrix: Array.from(
        frame.activeCamera.projectionMatrix.elements,
      ),
      viewMatrix: Array.from(frame.activeCamera.matrixWorldInverse.elements),
    }
    stageRef.current?.setAttribute('data-spatial-frame-id', frame.frameId)
    setGridStep((prev) =>
      prev?.minorStepScene === frame.gridStep.minorStepScene &&
      prev.unitLabel === frame.gridStep.unitLabel
        ? prev
        : frame.gridStep,
    )
  }, [cadSubjects, nonCadSlabs, theme, camera, viewport, showGrid, backend])

  const selectedPlacement = useMemo(
    () => placements.find((p) => p.id === selectedId),
    [placements, selectedId],
  )
  const selectedCadRecord =
    selectedPlacement && isCadPlacement(selectedPlacement)
      ? cadRecordsByDocId.get(selectedPlacement.object.id)
      : undefined
  const selectedSeedPayload =
    selectedPlacement && isChatSeedPlacement(selectedPlacement)
      ? seedPayloadsByDocId.get(selectedPlacement.object.id)
      : undefined

  // Expose live semantic view observation & command handle for acceptance and agent control (SSX10-R22).
  const liveStateRef = useRef({
    space,
    ownerRevision,
    camera,
    viewport,
    showGrid,
    backend,
    sceneLayoutMode,
    selectedId,
    selectedPlacement,
    selectedCadRecord,
    selectedSubentity,
    cadSubjects,
    nonCadSlabs,
    theme,
  })
  liveStateRef.current = {
    space,
    ownerRevision,
    camera,
    viewport,
    showGrid,
    backend,
    sceneLayoutMode,
    selectedId,
    selectedPlacement,
    selectedCadRecord,
    selectedSubentity,
    cadSubjects,
    nonCadSlabs,
    theme,
  }

  useEffect(() => {
    const handle: MountedSpatialViewHandle = {
      mountId: mountIdRef.current,
      viewId,
      spaceId: liveStateRef.current.space?.id,
      ownerRevision: liveStateRef.current.ownerRevision,
      getFrameId: () => frameIdRef.current,
      getBackend: () => liveStateRef.current.backend,
      getCamera: () => liveStateRef.current.camera,
      getViewport: () => liveStateRef.current.viewport,
      getSceneLayoutMode: () => liveStateRef.current.sceneLayoutMode,
      getLastCameraMatrices: () => lastMatricesRef.current,
      getSelection: () => {
        const s = liveStateRef.current
        const objectId =
          s.selectedCadRecord?.documentId ??
          (s.selectedPlacement && 'object' in s.selectedPlacement
            ? s.selectedPlacement.object.id
            : s.selectedPlacement?.id)
        return {
          placementId: s.selectedId,
          objectId,
          subentitySelector: s.selectedSubentity?.selector,
          selectedRevision:
            s.selectedSubentity?.revision ??
            s.selectedCadRecord?.cadObject.revision,
        }
      },
      setCamera: (next) => {
        initializedSpaceIdRef.current =
          liveStateRef.current.space?.id ?? '__manual__'
        setCamera((prev) => ({
          ...next,
          generation: Math.max(prev.generation + 1, next.generation),
        }))
      },
      orbitBy: (dYaw, dPitch) => {
        initializedSpaceIdRef.current =
          liveStateRef.current.space?.id ?? '__manual__'
        setCamera((prev) => orbitCamera(prev, dYaw, dPitch))
      },
      setSceneLayoutMode: (mode) => setSceneLayoutMode(mode),
      selectPlacement: (pid) => setSelectedId(pid),
      renderExplicitFrame: (params) => {
        const renderer = rendererRef.current
        if (!renderer) return null
        const s = liveStateRef.current
        const cam = params?.camera ?? s.camera
        const vp: ViewportContract = {
          viewportCss: params?.viewportCss ?? s.viewport.viewportCss,
          dpr: params?.dpr ?? s.viewport.dpr,
          viewId,
          frameId: frameIdRef.current,
        }
        renderer.syncSubjects(s.cadSubjects, s.theme)
        renderer.syncPlacementSlabs(s.nonCadSlabs, s.theme)
        const frame = renderer.renderFrame({
          cameraState: cam,
          viewport: vp,
          showWorldGrid: s.showGrid,
          declaredSceneUnit: BOARD_PLANE_UNIT,
        })
        frameIdRef.current = frame.frameId
        const matrices = {
          projectionMatrix: Array.from(
            frame.activeCamera.projectionMatrix.elements,
          ),
          viewMatrix: Array.from(frame.activeCamera.matrixWorldInverse.elements),
        }
        lastMatricesRef.current = matrices
        return {
          frameId: frame.frameId,
          ...matrices,
        }
      },
      pickCadAtScreenCss: (screenCss, overrideViewport, overrideCamera) => {
        const renderer = rendererRef.current
        const s = liveStateRef.current
        if (!renderer) {
          return {
            pickedObjectId: null,
            pickedSubentitySelector: null,
            pickFrameId: '',
            pickedRevision: null,
            hitScenePoint: null,
          }
        }
        return renderer.pickAtScreenCss(
          screenCss,
          overrideCamera ?? s.camera,
          overrideViewport ?? s.viewport,
        )
      },
      saveBookmark: async (bookmarkId, name) => {
        const s = liveStateRef.current
        if (!s.space) return
        await saveSpaceCameraBookmark({
          spaceId: s.space.id,
          viewId,
          camera: s.camera,
          showWorldGrid: s.showGrid,
          bookmarkId,
          name,
          preferredBackend: s.backend,
          queryClient,
        })
      },
      switchBackend: async (target) => {
        const renderer = rendererRef.current
        if (!renderer) return false
        if (target === 'webgpu') {
          return renderer.initWebGpu()
        }
        return renderer.restoreWebGlContextLoss()
      },
      injectGpuLoss: () => rendererRef.current?.injectRealGpuLoss() ?? null,
      restoreGpu: () =>
        rendererRef.current?.restoreWebGlContextLoss() ?? false,
      scheduleJob: (jobId, delayMs = 250) => {
        const renderer = rendererRef.current
        if (!renderer) return Promise.resolve(null)
        return renderer.scheduleCancellableJob(
          jobId,
          (isCancelled) =>
            new Promise<string>((resolve) => {
              setTimeout(() => {
                resolve(isCancelled() ? 'cancelled' : jobId)
              }, delayMs)
            }),
        )
      },
      cancelPendingJobs: () => rendererRef.current?.cancelPendingJobs(),
      getUnsettledJobIds: () =>
        rendererRef.current?.getUnsettledJobIds() ?? [],
    }
    mountedSpatialViews.set(viewId, handle)
    syncWindowSpatialViews()
    return () => {
      if (mountedSpatialViews.get(viewId) === handle) {
        mountedSpatialViews.delete(viewId)
      }
      syncWindowSpatialViews()
    }
  }, [viewId, space?.id, ownerRevision, queryClient])

  const gpuActive = backend === 'webgl2' || backend === 'webgpu'

  const labels = useMemo(
    () =>
      placements.map((placement) => {
        const cadRec = isCadPlacement(placement)
          ? cadRecordsByDocId.get(placement.object.id)
          : undefined
        const seedRec = isChatSeedPlacement(placement)
          ? seedPayloadsByDocId.get(placement.object.id)
          : undefined
        const cadSubject = cadSubjects.find(
          (s) => s.placementId === placement.id,
        )
        let top: Vec3
        if (cadSubject) {
          top = [
            cadSubject.scenePosition[0],
            cadSubject.scenePosition[1],
            cadSubject.scenePosition[2] + cadSubject.object.aabbLocal.max[2] + 4,
          ]
        } else {
          const slab = boardRectToSlab(effectiveRectOf(placement))
          top = [
            slab.centerScene[0],
            slab.centerScene[1] + slab.sizeScene[1] / 2,
            SLAB_DEPTH,
          ]
        }
        const p = projectScenePoint(top, camera, viewport)
        return {
          placement,
          cadRec,
          seedRec,
          selected: placement.id === selectedId,
          x: p.screenCss[0] - stage[0],
          y: p.screenCss[1] - stage[1],
          visible: p.inFrustum,
        }
      }),
    [
      placements,
      cadRecordsByDocId,
      seedPayloadsByDocId,
      cadSubjects,
      dragPreviewRect,
      selectedId,
      camera,
      viewport,
      stage,
    ],
  )

  const projectedCenters = useMemo(() => {
    const map = new Map<string, { x: number; y: number }>()
    for (const [pid, center] of allItemCenters.entries()) {
      const p = projectScenePoint(center, camera, viewport)
      map.set(pid, {
        x: p.screenCss[0] - stage[0],
        y: p.screenCss[1] - stage[1],
      })
    }
    return map
  }, [allItemCenters, camera, viewport, stage])

  const fit = () => {
    const targetSlabs = selectedId
      ? nonCadSlabs.filter((s) => s.placementId === selectedId)
      : nonCadSlabs
    const targetCad = selectedId
      ? cadSubjects.filter((s) => s.placementId === selectedId)
      : cadSubjects
    setCamera((c) =>
      fitBoundsInSafeViewport(
        combinedBoundsOf(targetSlabs, targetCad),
        c,
        viewport,
        occlusions,
      ),
    )
  }

  const toggleProjection = () =>
    setCamera((c) =>
      switchCameraProjection(
        c,
        c.projection === 'perspective' ? 'orthographic' : 'perspective',
      ),
    )

  const pickPlacementAtScreen = (
    screenCss: Vec2,
  ): {
    placementId: string | undefined
    cadHit: PickObservationResult | null
  } => {
    const renderer = rendererRef.current
    if (!renderer) return { placementId: undefined, cadHit: null }

    const cadHit = renderer.pickAtScreenCss(screenCss, camera, viewport)
    if (
      cadHit.pickedObjectId &&
      cadHit.pickFrameId === frameIdRef.current
    ) {
      const matched = cadPlacements.find(
        (p) => p.object.id === cadHit.pickedObjectId,
      )
      const loaded = cadRecordsByDocId.get(cadHit.pickedObjectId)
      if (
        matched &&
        (!loaded || cadHit.pickedRevision === loaded.cadObject.revision)
      ) {
        return { placementId: matched.id, cadHit }
      }
    }

    const slabHit = renderer.pickPlacementSlabAtScreenCss(
      screenCss,
      camera,
      viewport,
    )
    if (
      slabHit.placementId &&
      slabHit.pickFrameId === frameIdRef.current &&
      (slabHit.ownerRevision === null || slabHit.ownerRevision === ownerRevision)
    ) {
      return { placementId: slabHit.placementId, cadHit: null }
    }
    return { placementId: undefined, cadHit: null }
  }

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (
      (event.target as HTMLElement).closest('[data-spatial-interactive-ui]') ||
      pointInsideOcclusion([event.clientX, event.clientY], occlusions)
    ) {
      return
    }

    const wantsMove =
      (interactionMode === 'move' || event.altKey) &&
      sceneLayoutMode === 'board-plane'
    if (wantsMove) {
      const picked = pickPlacementAtScreen([event.clientX, event.clientY])
      const targetId = picked.placementId ?? selectedId
      const targetPlacement = placements.find((p) => p.id === targetId)
      const planeHit = intersectRayPlane(
        screenCssToRay([event.clientX, event.clientY], camera, viewport),
        [0, 0, 0],
        [0, 0, 1],
      )
      if (targetPlacement && planeHit) {
        setSelectedId(targetPlacement.id)
        gestureRef.current = {
          pointerId: event.pointerId,
          mode: 'move-placement',
          lastX: event.clientX,
          lastY: event.clientY,
          movedPx: 0,
          dragPlacementId: targetPlacement.id,
          initialRect: { ...targetPlacement.rect },
          dragAnchorPlane: planeHit.point,
        }
        event.currentTarget.setPointerCapture(event.pointerId)
        return
      }
    }

    gestureRef.current = {
      pointerId: event.pointerId,
      mode: event.shiftKey || event.button === 1 ? 'pan' : 'orbit',
      lastX: event.clientX,
      lastY: event.clientY,
      movedPx: 0,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current
    if (!g || g.pointerId !== event.pointerId) return
    const dx = event.clientX - g.lastX
    const dy = event.clientY - g.lastY
    g.lastX = event.clientX
    g.lastY = event.clientY
    g.movedPx += Math.hypot(dx, dy)

    if (
      g.mode === 'move-placement' &&
      g.dragPlacementId &&
      g.initialRect &&
      g.dragAnchorPlane
    ) {
      const planeHit = intersectRayPlane(
        screenCssToRay([event.clientX, event.clientY], camera, viewport),
        [0, 0, 0],
        [0, 0, 1],
      )
      if (planeHit) {
        const deltaSceneX = planeHit.point[0] - g.dragAnchorPlane[0]
        const deltaSceneY = planeHit.point[1] - g.dragAnchorPlane[1]
        // Scene +Y corresponds to board -y (`boardRectToSlab`).
        setDragPreviewRect({
          placementId: g.dragPlacementId,
          rect: {
            x: Math.round(g.initialRect.x + deltaSceneX),
            y: Math.round(g.initialRect.y - deltaSceneY),
            w: g.initialRect.w,
            h: g.initialRect.h,
          },
        })
      }
      return
    }

    setCamera((c) =>
      g.mode === 'orbit'
        ? orbitCamera(c, -dx * 0.45, dy * 0.35)
        : panCamera(c, dx, dy, viewport),
    )
  }

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current
    if (!g || g.pointerId !== event.pointerId) return
    gestureRef.current = null
    try {
      event.currentTarget.releasePointerCapture(event.pointerId)
    } catch {
      // Already released.
    }

    if (g.mode === 'move-placement' && g.dragPlacementId) {
      const committed = dragPreviewRect
      setDragPreviewRect(null)
      if (
        committed &&
        committed.placementId === g.dragPlacementId &&
        g.movedPx >= 2
      ) {
        void moveSpatialPlacementOnServer({
          queryClient,
          seed,
          placementId: committed.placementId,
          rect: committed.rect,
        })
      }
      return
    }

    if (g.movedPx >= 4 || !rendererRef.current) return
    const { placementId, cadHit } = pickPlacementAtScreen([
      event.clientX,
      event.clientY,
    ])
    setSelectedId(placementId)
    if (
      cadHit?.pickedObjectId &&
      cadHit.pickedSubentitySelector &&
      cadHit.pickedRevision
    ) {
      setSelectedSubentity({
        objectId: cadHit.pickedObjectId,
        selector: cadHit.pickedSubentitySelector,
        revision: cadHit.pickedRevision,
        cameraGeneration: camera.generation,
        mountId: mountIdRef.current,
      })
    } else {
      setSelectedSubentity(null)
    }
  }

  const onWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (pointInsideOcclusion([event.clientX, event.clientY], occlusions)) return
    event.preventDefault()
    const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12
    setCamera((c) =>
      zoomCameraFocusPreserving(
        c,
        factor,
        [event.clientX, event.clientY],
        viewport,
      ),
    )
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      (event.target as HTMLElement).closest(
        'input, textarea, select, [contenteditable]',
      )
    ) {
      return
    }
    if (event.key === 'Escape') {
      const g = gestureRef.current
      gestureRef.current = null
      setDragPreviewRect(null)
      if (g) stageRef.current?.releasePointerCapture?.(g.pointerId)
      else {
        setSelectedId(undefined)
        setSelectedSubentity(null)
      }
    } else if (
      (event.key === 'g' || event.key === 'G') &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey
    ) {
      event.preventDefault()
      dispatchCdfSurfaceCommand(SPATIAL_TOGGLE_GRID_COMMAND_ID, 'keyboard')
    } else if (
      (event.key === 'p' || event.key === 'P') &&
      !event.metaKey &&
      !event.ctrlKey
    ) {
      event.preventDefault()
      toggleProjection()
    } else if (
      (event.key === 'f' || event.key === 'F') &&
      !event.metaKey &&
      !event.ctrlKey
    ) {
      event.preventDefault()
      fit()
    } else if (
      (event.metaKey || event.ctrlKey) &&
      selectedPlacement &&
      ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)
    ) {
      event.preventDefault()
      const step = event.shiftKey ? 80 : 20
      const dx =
        event.key === 'ArrowRight'
          ? step
          : event.key === 'ArrowLeft'
            ? -step
            : 0
      const dy =
        event.key === 'ArrowDown'
          ? step
          : event.key === 'ArrowUp'
            ? -step
            : 0
      void moveSpatialPlacementOnServer({
        queryClient,
        seed,
        placementId: selectedPlacement.id,
        rect: {
          ...selectedPlacement.rect,
          x: selectedPlacement.rect.x + dx,
          y: selectedPlacement.rect.y + dy,
        },
      })
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!placements.length) return
      const i = placements.findIndex((p) => p.id === selectedId)
      const step = event.key === 'ArrowDown' ? 1 : -1
      const next = placements[(i + step + placements.length) % placements.length]!
      setSelectedId(next.id)
      setSelectedSubentity(null)
    }
  }

  const handleSaveViewBookmark = async () => {
    if (!space) return
    setBusyAction('save-view')
    try {
      await saveSpaceCameraBookmark({
        spaceId: space.id,
        viewId,
        camera,
        showWorldGrid: showGrid,
        preferredBackend: backend,
        queryClient,
      })
      toastManager.add({
        title: 'Saved 3D camera view',
        description: `Stored camera bookmark for ${space.title || 'this canvas'}.`,
      })
    } finally {
      setBusyAction(null)
    }
  }

  const handleCreateCadPart = async () => {
    setBusyAction('new-cad')
    try {
      const created = await createCadDocument({
        title: `Flange Bracket ${cadPlacements.length + 1}`,
        solidKind: 'flange-bracket',
        declaredUnit: 'mm',
        queryClient,
      })
      const placed = await placeCadDocumentOnSpace({
        queryClient,
        seed,
        cadDocumentId: created.documentId,
        label: created.title,
      })
      setSelectedId(placed.placementId)
    } finally {
      setBusyAction(null)
    }
  }

  const handleFencedWidthIncrement = async () => {
    if (!selectedCadRecord) return
    setBusyAction('edit-cad')
    try {
      const outcome = await reviseCadDocumentFenced({
        documentId: selectedCadRecord.documentId,
        expectedRevision:
          selectedSubentity?.objectId === selectedCadRecord.documentId
            ? selectedSubentity.revision
            : selectedCadRecord.cadObject.revision,
        subentitySelector:
          selectedSubentity?.objectId === selectedCadRecord.documentId
            ? selectedSubentity.selector
            : undefined,
        activeSurfaceInstanceIds: new Set([mountIdRef.current]),
        selectionSurfaceInstanceId: selectedSubentity?.mountId,
        parameterPatch: {
          width: Number(
            (selectedCadRecord.cadObject.parameters.width + 1).toFixed(3),
          ),
        },
        queryClient,
      })
      if (outcome.outcome === 'rejected') {
        toastManager.add({
          title: 'CAD edit refused by revision fence',
          description: outcome.message,
        })
      } else {
        setSelectedSubentity((prev) =>
          prev && prev.objectId === outcome.record.documentId
            ? { ...prev, revision: outcome.newRevision }
            : prev,
        )
      }
    } finally {
      setBusyAction(null)
    }
  }

  const handleExplicitRunGraph = async () => {
    if (!space || !selectedCadRecord) return
    setBusyAction('run-graph')
    try {
      const inputIds = cadPlacements.map((p) => p.object.id)
      const graph = buildDefaultCadGraphForDocuments({
        graphId: `graph:${space.id}`,
        inputDocIds: inputIds.length ? inputIds : [selectedCadRecord.documentId],
      })
      const result = await executeCadCausalGraphOnServer({
        spaceId: space.id,
        graph,
        queryClient,
      })
      toastManager.add({
        title: 'Executed CAD graph',
        description: `Recorded run ${result.runId.slice(0, 18)}…`,
      })
    } finally {
      setBusyAction(null)
    }
  }

  const handleContinueFromSeed = async () => {
    if (!selectedSeedPayload?.seedDocumentId) return
    setBusyAction('continue-seed')
    try {
      const projectId = seed.kind === 'project' ? seed.projectId : 'default'
      const res = await executePinnedSeedContinuation({
        seedDocumentIds: [selectedSeedPayload.seedDocumentId],
        projectId,
        title: `Continuation from ${selectedSeedPayload.blockId}`,
      })
      toastManager.add({
        title: 'Started continuation from pinned seed',
        description: `Run ${res.runId.slice(0, 18)}… pinned to ${selectedSeedPayload.pinnedRevision.slice(0, 12)}.`,
      })
    } finally {
      setBusyAction(null)
    }
  }

  const handleToggleBackend = async () => {
    const renderer = rendererRef.current
    if (!renderer) return
    if (backend === 'webgpu') {
      renderer.restoreWebGlContextLoss()
      setBackend(renderer.getBackend())
    } else {
      const ok = await renderer.initWebGpu()
      if (!ok) {
        toastManager.add({
          title: 'WebGPU unavailable on this browser adapter',
          description: 'Continuing with WebGL2 spatial renderer.',
        })
      }
    }
  }

  const connections = space?.connections ?? []

  return (
    <div
      ref={stageRef}
      role="region"
      aria-label={`${space?.title ?? 'Canvas'} in 3D`}
      tabIndex={0}
      data-cdf-surface="spaces-spatial-surface"
      data-cdf-role-surface="graph"
      data-cdf-role="surface"
      data-cdf-profile={cdfProfile.profileId}
      data-spatial-stage=""
      data-spatial-view-id={viewId}
      data-spatial-mount-id={mountIdRef.current}
      data-spatial-backend={backend}
      data-spatial-layout-mode={sceneLayoutMode}
      data-spatial-owner="spaces"
      data-spatial-owner-revision={ownerRevision}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onWheel={onWheel}
      className="relative h-full min-h-0 w-full select-none overflow-clip bg-background outline-none focus-visible:ring-2 focus-visible:ring-focus"
      style={{ touchAction: 'none' }}
    >
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className={cn('block h-full w-full', !gpuActive && 'invisible')}
      />

      {gpuActive && (
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full"
        >
          {connections.map((c) => {
            const a = projectedCenters.get(c.from)
            const b = projectedCenters.get(c.to)
            if (!a || !b) return null
            return (
              <line
                key={c.id}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke="var(--ink-faint)"
                strokeWidth={1.4}
                strokeDasharray="6 4"
              />
            )
          })}
        </svg>
      )}

      {gpuActive &&
        labels.map(({ placement, cadRec, seedRec, selected, x, y, visible }) =>
          visible ? (
            <button
              key={placement.id}
              type="button"
              data-spatial-interactive-ui=""
              data-placement-id={placement.id}
              data-object-id={
                'object' in placement ? placement.object.id : placement.id
              }
              aria-pressed={selected}
              onClick={() => setSelectedId(placement.id)}
              style={{
                left: `${x}px`,
                top: `${y}px`,
                transform: 'translate(-50%, -100%)',
              }}
              className={cn(
                'absolute z-10 max-w-60 truncate rounded px-1.5 py-0.5 text-xs focus-visible:outline-2 focus-visible:outline-focus',
                selected
                  ? 'bg-selected font-medium text-ink ring-1 ring-focus'
                  : 'text-ink-muted hover:bg-hover/80',
              )}
            >
              <PlacementLabel
                placement={placement}
                cadRecord={cadRec}
                seedPayload={seedRec}
              />
            </button>
          ) : null,
        )}

      {!gpuActive && (
        <div
          data-spatial-interactive-ui=""
          data-spatial-fallback={backend}
          className="absolute inset-0 z-20 flex flex-col gap-3 overflow-auto bg-background px-6 pt-14 pb-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p
              role="status"
              data-spatial-fallback-readable=""
              className="text-sm text-ink-muted"
            >
              The 3D renderer stopped. This canvas, its CAD solids, and its
              placements are unchanged.
            </p>
            <Button
              size="sm"
              variant="outline"
              onClick={() => rendererRef.current?.restoreWebGlContextLoss()}
            >
              Restore 3D
            </Button>
          </div>
          <ul
            aria-label="Placements"
            data-spatial-fallback-list=""
            className="flex flex-col gap-1.5"
          >
            {placements.map((placement) => {
              const cadRec = isCadPlacement(placement)
                ? cadRecordsByDocId.get(placement.object.id)
                : undefined
              const seedRec = isChatSeedPlacement(placement)
                ? seedPayloadsByDocId.get(placement.object.id)
                : undefined
              const selected = placement.id === selectedId
              const objectId =
                'object' in placement ? placement.object.id : placement.id
              return (
                <li key={placement.id}>
                  <button
                    type="button"
                    data-fallback-placement-id={placement.id}
                    data-fallback-object-id={objectId}
                    aria-pressed={selected}
                    onClick={() => setSelectedId(placement.id)}
                    className={cn(
                      'w-full rounded-md border px-3 py-2 text-start text-sm focus-visible:outline-2 focus-visible:outline-focus',
                      selected
                        ? 'border-focus bg-selected text-ink'
                        : 'border-separator bg-raised text-ink hover:bg-hover',
                    )}
                  >
                    <PlacementLabel
                      placement={placement}
                      cadRecord={cadRec}
                      seedPayload={seedRec}
                    />
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      <div
        ref={toolbarRef}
        data-spatial-interactive-ui=""
        className="pointer-events-none absolute top-3 right-3 left-3 z-20 flex flex-wrap items-center justify-between gap-2"
      >
        <div className="pointer-events-auto flex flex-wrap items-center gap-1 rounded-lg border border-separator bg-raised/90 px-1.5 py-1 shadow-sm">
          <span
            data-cdf-role="body"
            data-cdf-profile={cdfProfile.profileId}
            data-appearance-recipe="prose"
            className="px-1.5 text-ink"
          >
            {space?.title ?? 'Canvas'}
          </span>
          <Button
            size="xs"
            variant="ghost"
            aria-label={
              camera.projection === 'orthographic'
                ? 'Switch to perspective'
                : 'Switch to orthographic'
            }
            onClick={toggleProjection}
          >
            {camera.projection === 'orthographic' ? 'Ortho' : 'Persp'}
          </Button>
          {(['home', 'front', 'side', 'top'] as StandardCadOrientation[]).map(
            (preset) => (
              <Button
                key={preset}
                size="xs"
                variant="ghost"
                onClick={() =>
                  setCamera((c) => applyStandardCadView(c, preset))
                }
              >
                {preset.charAt(0).toUpperCase() + preset.slice(1)}
              </Button>
            ),
          )}
          <Button
            size="xs"
            variant="ghost"
            aria-label="Fit to view"
            onClick={fit}
          >
            Fit
          </Button>
          <Button
            size="xs"
            variant="ghost"
            data-cdf-role="focus-indicator"
            data-cdf-profile={cdfProfile.profileId}
            aria-pressed={showGrid}
            aria-label="Grid"
            onClick={() =>
              dispatchCdfSurfaceCommand(SPATIAL_TOGGLE_GRID_COMMAND_ID, 'ui')
            }
          >
            {gridStep
              ? `Grid ${gridStep.minorStepScene} ${gridStep.unitLabel}`
              : 'Grid'}
          </Button>
          <Button
            size="xs"
            variant="ghost"
            aria-pressed={interactionMode === 'move'}
            aria-label="Toggle 3D placement move mode"
            onClick={() =>
              setInteractionMode((m) => (m === 'orbit' ? 'move' : 'orbit'))
            }
          >
            {interactionMode === 'move' ? 'Move' : 'Orbit'}
          </Button>
          <Button
            size="xs"
            variant="ghost"
            aria-pressed={sceneLayoutMode === 'model-origin'}
            aria-label="Toggle CAD model-origin coordinates"
            onClick={() =>
              setSceneLayoutMode((m) =>
                m === 'board-plane' ? 'model-origin' : 'board-plane',
              )
            }
          >
            {sceneLayoutMode === 'model-origin' ? 'Origin' : 'Board'}
          </Button>
          <Button
            size="xs"
            variant="ghost"
            disabled={!space || busyAction === 'save-view'}
            onClick={() => void handleSaveViewBookmark()}
          >
            Save view
          </Button>
          {savedViews.data?.defaultView && (
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                const b = savedViews.data?.defaultView
                if (b) {
                  setCamera((prev) =>
                    cameraFromBookmark(b, prev.generation + 1),
                  )
                  setShowGrid(b.showWorldGrid)
                }
              }}
            >
              Saved
            </Button>
          )}
          <Button
            size="xs"
            variant="ghost"
            disabled={busyAction === 'new-cad'}
            onClick={() => void handleCreateCadPart()}
          >
            New CAD part
          </Button>
          <Button
            size="xs"
            variant="ghost"
            aria-label="Switch GPU backend"
            onClick={() => void handleToggleBackend()}
          >
            {backend === 'webgpu' ? 'WebGPU' : 'WebGL2'}
          </Button>
        </div>
        <Button
          className="pointer-events-auto"
          size="xs"
          variant="outline"
          data-cdf-role="primary-action"
          data-cdf-profile={cdfProfile.profileId}
          onClick={onSwitchTo2DBoard}
        >
          2D board
        </Button>
      </div>

      {(selectedCadRecord || selectedSeedPayload) && (
        <div
          data-spatial-interactive-ui=""
          data-spatial-selection-inspector=""
          className="pointer-events-auto absolute bottom-4 left-3 z-20 flex max-w-xl flex-wrap items-center gap-2 rounded-lg border border-separator bg-raised/95 px-3 py-2 text-xs text-ink shadow-sm"
        >
          {selectedCadRecord && (
            <>
              <span className="font-medium">{selectedCadRecord.title}</span>
              <span className="text-ink-muted">
                {selectedCadRecord.cadObject.parameters.width}×
                {selectedCadRecord.cadObject.parameters.depth}×
                {selectedCadRecord.cadObject.parameters.height}{' '}
                {selectedCadRecord.cadObject.declaredUnit} ·{' '}
                {Math.round(selectedCadRecord.cadObject.analyticalVolume)}{' '}
                {selectedCadRecord.cadObject.declaredUnit}³
              </span>
              {selectedSubentity?.objectId === selectedCadRecord.documentId && (
                <span className="rounded bg-selected px-1.5 py-0.5 font-mono text-ink">
                  {selectedSubentity.selector}
                </span>
              )}
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  if (!selectedPlacement) return
                  setPresentationRotations((prev) => ({
                    ...prev,
                    [selectedPlacement.id]:
                      ((prev[selectedPlacement.id] ?? 0) + 15) % 360,
                  }))
                }}
              >
                Turn +15°
              </Button>
              <Button
                size="xs"
                variant="ghost"
                disabled={busyAction === 'edit-cad'}
                onClick={() => void handleFencedWidthIncrement()}
              >
                Width +1
              </Button>
              <Button
                size="xs"
                variant="outline"
                disabled={busyAction === 'run-graph'}
                onClick={() => void handleExplicitRunGraph()}
              >
                Run graph
              </Button>
            </>
          )}
          {selectedSeedPayload && (
            <>
              <span className="font-medium">
                Pinned seed {selectedSeedPayload.blockId}
              </span>
              <span className="font-mono text-ink-muted">
                {selectedSeedPayload.pinnedRevision.slice(0, 14)}
              </span>
              <Button
                size="xs"
                variant="outline"
                disabled={busyAction === 'continue-seed'}
                onClick={() => void handleContinueFromSeed()}
              >
                Continue from seed
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  )
}
