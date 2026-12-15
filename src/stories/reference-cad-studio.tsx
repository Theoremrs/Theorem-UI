// SOURCING: SSX 1.0 reference studio for the probe harness and stories only.
// Renders the in-memory reference model (`@/lib/spatial-xanadu/reference-studio-store`):
// a demo CAD scene, graph, seeds and a simulated terminal record. None of it is backed by
// a Theorem owner, so it must not be mounted in product routes. The product's 3D canvas
// view is `src/components/canvas/space-spatial-view.tsx`, over the Spaces owner.

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { KeyboardEvent, PointerEvent, WheelEvent } from 'react'
import { useTheme } from 'next-themes'
import { Button } from '@/components/ui/button'
import { CdfTwoPaneLayout } from '@/components/ui/cdf-two-pane'
import { keepClearRegions, onKeepClearChange } from '@/lib/blocks/ui/obstacles'
import {
  DARK_SPATIAL_THEME,
  LIGHT_SPATIAL_THEME,
  SpatialWebGlSceneRenderer,
  pointInsideOcclusion,
  projectScenePoint,
} from '@/lib/spatial-xanadu'
import {
  SHARED_GRID_TOGGLE_COMMAND_ID,
  useSpatialWorkspaceStore,
} from '@/lib/spatial-xanadu/reference-studio-store'
import type {
  AdaptiveGridStepResult,
  OcclusionRegion,
  PlacedCadRenderSubject,
  RendererBackendKind,
  StandardCadOrientation,
  Vec3,
  ViewportContract,
} from '@/lib/spatial-xanadu'
import type {
  SpatialPlacementRecord,
} from '@/lib/spatial-xanadu/reference-studio-store'
import { cn } from '@/lib/utils'

const useIsomorphicLayoutEffect =
  typeof window === 'undefined' ? useEffect : useLayoutEffect

const EMPTY_OCCLUSIONS: readonly OcclusionRegion[] = []

const mountedRenderers = new Map<string, SpatialWebGlSceneRenderer>()

export function getMountedSpatialRenderer(
  viewId: string,
): SpatialWebGlSceneRenderer | undefined {
  return mountedRenderers.get(viewId)
}

export type SpatialViewportProps = {
  viewId?: string
  canvasId?: string
  participantId?: string
  /** Optional explicit DPR override for deterministic multi-DPR calibration probes. */
  explicitDpr?: number
  rasterScale?: number
  showInspector?: boolean
  showHeader?: boolean
  onSwitchTo2DBoard?: () => void
  className?: string
}

export function SpatialViewport({
  viewId = 'view:studio-main',
  canvasId = 'canvas:studio-main',
  participantId = 'human',
  explicitDpr,
  rasterScale = 1,
  showInspector = true,
  showHeader = true,
  onSwitchTo2DBoard,
  className,
}: SpatialViewportProps) {
  const { resolvedTheme } = useTheme()
  const [domDark, setDomDark] = useState<boolean>(() =>
    typeof document !== 'undefined'
      ? document.documentElement.classList.contains('dark')
      : false,
  )
  useEffect(() => {
    if (typeof document === 'undefined') return
    const root = document.documentElement
    const sync = () => setDomDark(root.classList.contains('dark'))
    sync()
    const mo = new MutationObserver(sync)
    mo.observe(root, { attributes: true, attributeFilter: ['class'] })
    return () => mo.disconnect()
  }, [])
  const isDark = domDark || resolvedTheme === 'dark'
  const paletteTheme = isDark ? DARK_SPATIAL_THEME : LIGHT_SPATIAL_THEME

  const rootRef = useRef<HTMLDivElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const canvasElRef = useRef<HTMLCanvasElement | null>(null)
  const toolbarRef = useRef<HTMLDivElement | null>(null)
  const rendererRef = useRef<SpatialWebGlSceneRenderer | null>(null)

  const viewState = useSpatialWorkspaceStore((s) => s.views[viewId])
  const canvasRecord = useSpatialWorkspaceStore(
    (s) => s.canvases[viewState?.canvasId ?? canvasId],
  )
  const allCanvases = useSpatialWorkspaceStore((s) => s.canvases)
  const placementsMap = useSpatialWorkspaceStore((s) => s.placements)
  const cadObjects = useSpatialWorkspaceStore((s) => s.cadObjects)
  const graph = useSpatialWorkspaceStore((s) => s.graph)
  const settledSeeds = useSpatialWorkspaceStore((s) => s.settledSeeds)
  const discussions = useSpatialWorkspaceStore((s) => s.discussions)
  const occlusions = useSpatialWorkspaceStore(
    (s) => s.occlusionsByView[viewId] ?? EMPTY_OCCLUSIONS,
  )

  const [mountId, setMountId] = useState<string>('')
  const [backend, setBackend] = useState<RendererBackendKind>('webgl2')
  const [stageBoundsCss, setStageBoundsCss] = useState<
    [number, number, number, number]
  >([0, 0, 800, 600])
  const lastFrameIdRef = useRef<string>('')
  const [gridStep, setGridStep] = useState<AdaptiveGridStepResult | null>(null)
  const [pendingPortFrom, setPendingPortFrom] = useState<{
    nodeId: string
    portId: string
  } | null>(null)
  const [wireFeedback, setWireFeedback] = useState<string | null>(null)
  const [activeCanvasId, setActiveCanvasId] = useState(canvasId)

  const gestureRef = useRef<{
    pointerId: number
    mode: 'orbit' | 'pan' | 'placement-drag'
    lastX: number
    lastY: number
    movedPx: number
    placementId?: string
  } | null>(null)

  // Mount & lifecycle registration (SSX10-R21, R26)
  useIsomorphicLayoutEffect(() => {
    const store = useSpatialWorkspaceStore.getState()
    const id = store.registerViewMount(viewId, activeCanvasId, participantId)
    setMountId(id)

    const canvasEl = canvasElRef.current
    if (!canvasEl) {
      return () => {
        store.unregisterViewMount(viewId, id)
      }
    }

    const renderer = new SpatialWebGlSceneRenderer({
      mountId: id,
      canvas: canvasEl,
      onContextLost: () => setBackend('dom-object-list'),
      onContextRestored: () => setBackend('webgl2'),
    })
    rendererRef.current = renderer
    mountedRenderers.set(viewId, renderer)
    setBackend(renderer.getBackend())

    return () => {
      mountedRenderers.delete(viewId)
      rendererRef.current = null
      renderer.dispose()
      store.unregisterViewMount(viewId, id)
    }
  }, [viewId, activeCanvasId, participantId])

  // Background rendering suspension via contentvisibilityautostatechange + IntersectionObserver fallback
  useEffect(() => {
    const host = rootRef.current
    if (!host) return
    const onCvChange = (event: Event) => {
      const skipped = Boolean((event as Event & { skipped?: boolean }).skipped)
      rendererRef.current?.setSuspended(skipped)
    }
    host.addEventListener('contentvisibilityautostatechange', onCvChange)

    let io: IntersectionObserver | undefined
    if (
      typeof IntersectionObserver !== 'undefined' &&
      !('contentVisibility' in document.documentElement.style)
    ) {
      io = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            rendererRef.current?.setSuspended(!entry.isIntersecting)
          }
        },
        { rootMargin: '120px' },
      )
      io.observe(host)
    }
    return () => {
      host.removeEventListener('contentvisibilityautostatechange', onCvChange)
      io?.disconnect()
    }
  }, [])

  // Measure stage logical CSS bounds and shell occlusion regions (composer, sidebar, toolbar)
  const measureStageAndOcclusions = useCallback(() => {
    const stage = stageRef.current
    if (!stage) return
    const r = stage.getBoundingClientRect()
    const nextBounds: [number, number, number, number] = [
      r.left,
      r.top,
      Math.max(1, r.width),
      Math.max(1, r.height),
    ]
    setStageBoundsCss((prev) =>
      prev.every((v, i) => Math.abs(v - (nextBounds[i] ?? 0)) < 0.25)
        ? prev
        : nextBounds,
    )

    const regions: OcclusionRegion[] = []
    const pushEl = (
      el: Element | null,
      id: string,
      role: OcclusionRegion['role'],
    ) => {
      if (!el) return
      const box = el.getBoundingClientRect()
      if (box.width > 0 && box.height > 0) {
        regions.push({
          id,
          role,
          boundsCss: [box.left, box.top, box.width, box.height],
        })
      }
    }

    pushEl(
      document.querySelector('[data-appearance-part="composer"]'),
      'shell-composer',
      'composer',
    )
    pushEl(toolbarRef.current, 'spatial-toolbar', 'toolbar')
    for (const obs of keepClearRegions()) {
      pushEl(obs, `keep-clear-${regions.length}`, 'composer')
    }
    useSpatialWorkspaceStore.getState().setViewOcclusions(viewId, regions)
  }, [viewId])

  useIsomorphicLayoutEffect(() => {
    measureStageAndOcclusions()
    const stage = stageRef.current
    if (!stage) return
    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(measureStageAndOcclusions)
        : undefined
    ro?.observe(stage)
    window.addEventListener('resize', measureStageAndOcclusions)
    const unsubObstacles = onKeepClearChange(measureStageAndOcclusions)
    return () => {
      ro?.disconnect()
      window.removeEventListener('resize', measureStageAndOcclusions)
      unsubObstacles()
    }
  }, [measureStageAndOcclusions])

  const placements = useMemo(() => {
    const ids = canvasRecord?.placementIds ?? []
    return ids
      .map((id) => placementsMap[id])
      .filter((p): p is SpatialPlacementRecord => Boolean(p))
  }, [canvasRecord, placementsMap])

  const cadSubjects: PlacedCadRenderSubject[] = useMemo(() => {
    if (!viewState) return []
    const list: PlacedCadRenderSubject[] = []
    for (const p of placements) {
      const obj = cadObjects[p.objectId]
      if (!obj) continue
      list.push({
        placementId: p.placementId,
        object: obj,
        scenePosition: p.scenePosition,
        presentationRotationDeg: viewState.presentationRotationDeg[p.objectId] ?? 0,
        selected: viewState.selectedObjectIds.includes(p.objectId),
        tintRole:
          p.graphNodeId === 'input2'
            ? 'secondary'
            : p.graphNodeId === 'output1'
              ? 'output'
              : 'primary',
      })
    }
    return list
  }, [placements, cadObjects, viewState])

  const dpr =
    explicitDpr ??
    (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1)

  const viewportContract: ViewportContract = useMemo(
    () => ({
      viewportCss: stageBoundsCss,
      dpr,
      rasterScale,
      viewId,
      frameId: lastFrameIdRef.current || `frame:${mountId}:init`,
    }),
    [stageBoundsCss, dpr, rasterScale, viewId, mountId],
  )

  // Synchronize CAD meshes and render WebGL2 frame whenever scene or camera updates
  useIsomorphicLayoutEffect(() => {
    const renderer = rendererRef.current
    if (!renderer || !viewState) return
    renderer.syncSubjects(cadSubjects, paletteTheme)
    const rendered = renderer.renderFrame({
      cameraState: viewState.camera,
      viewport: viewportContract,
      showWorldGrid: viewState.showWorldGrid,
      declaredSceneUnit: canvasRecord?.declaredSceneUnit ?? 'mm',
    })
    lastFrameIdRef.current = rendered.frameId
    if (stageRef.current) {
      stageRef.current.setAttribute('data-spatial-frame-id', rendered.frameId)
    }
    setGridStep((prev) =>
      prev &&
      prev.minorStepScene === rendered.gridStep.minorStepScene &&
      prev.majorStepScene === rendered.gridStep.majorStepScene &&
      prev.unitLabel === rendered.gridStep.unitLabel
        ? prev
        : rendered.gridStep,
    )
  }, [
    cadSubjects,
    paletteTheme,
    viewState,
    viewportContract,
    canvasRecord?.declaredSceneUnit,
    backend,
  ])

  // Escape cancels any active gesture and releases pointer capture (SSX10-R06)
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape' && gestureRef.current) {
        const active = gestureRef.current
        gestureRef.current = null
        try {
          stageRef.current?.releasePointerCapture(active.pointerId)
        } catch {
          // ignore if already released
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // Project subjects, ports, wires, and world-anchored discussions into stage-local CSS coordinates
  const projectedOverlay = useMemo(() => {
    if (!viewState) {
      return {
        subjectProjections: [],
        portProjections: new Map<
          string,
          { localX: number; localY: number; occluded: boolean }
        >(),
        discussionPins: [],
      }
    }
    const [ox, oy] = stageBoundsCss
    const subjectProjections: Array<{
      placement: SpatialPlacementRecord
      localX: number
      localY: number
      inFrustum: boolean
      selected: boolean
      revision: string | null
    }> = []
    const portProjections = new Map<
      string,
      { localX: number; localY: number; occluded: boolean }
    >()

    for (const p of placements) {
      const cad = cadObjects[p.objectId]
      const labelAnchorScene: Vec3 = cad
        ? [
            p.scenePosition[0],
            p.scenePosition[1] - (cad.aabbLocal.max[1] + 1.8),
            p.scenePosition[2],
          ]
        : p.scenePosition
      const proj = projectScenePoint(
        labelAnchorScene,
        viewState.camera,
        viewportContract,
      )
      subjectProjections.push({
        placement: p,
        localX: proj.screenCss[0] - ox,
        localY: proj.screenCss[1] - oy,
        inFrustum: proj.inFrustum,
        selected: viewState.selectedObjectIds.includes(p.objectId),
        revision: p.pinnedRevision ?? cad?.revision ?? null,
      })

      const gNode = p.graphNodeId ? graph.nodes[p.graphNodeId] : undefined
      if (gNode) {
        for (const port of gNode.ports) {
          const portWorld: Vec3 = [
            p.scenePosition[0] + port.localAnchorOffset[0],
            p.scenePosition[1] + port.localAnchorOffset[1],
            p.scenePosition[2] + port.localAnchorOffset[2],
          ]
          const portProj = projectScenePoint(
            portWorld,
            viewState.camera,
            viewportContract,
          )
          const centerProj = projectScenePoint(
            p.scenePosition,
            viewState.camera,
            viewportContract,
          )
          const occluded =
            !portProj.inFrustum ||
            portProj.cameraDistanceScene > centerProj.cameraDistanceScene + 4.5
          portProjections.set(`${gNode.nodeId}:${port.portId}`, {
            localX: portProj.screenCss[0] - ox,
            localY: portProj.screenCss[1] - oy,
            occluded,
          })
        }
      }
    }

    const discussionPins = Object.values(discussions).map((disc) => {
      const proj = projectScenePoint(
        disc.worldAnchorScene,
        viewState.camera,
        viewportContract,
      )
      return {
        discussion: disc,
        localX: proj.screenCss[0] - ox,
        localY: proj.screenCss[1] - oy,
        inFrustum: proj.inFrustum,
      }
    })

    return { subjectProjections, portProjections, discussionPins }
  }, [
    viewState,
    stageBoundsCss,
    placements,
    cadObjects,
    graph.nodes,
    discussions,
    viewportContract,
  ])

  const handleStagePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    // Respect shell & toolbar occlusion regions: never hijack gestures over overlays (SSX10-R19)
    if (
      (event.target as HTMLElement).closest('[data-spatial-interactive-ui]') ||
      pointInsideOcclusion([event.clientX, event.clientY], occlusions)
    ) {
      return
    }
    const mode = event.shiftKey || event.button === 1 ? 'pan' : 'orbit'
    gestureRef.current = {
      pointerId: event.pointerId,
      mode,
      lastX: event.clientX,
      lastY: event.clientY,
      movedPx: 0,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const handleStagePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const active = gestureRef.current
    if (!active || active.pointerId !== event.pointerId) return
    const dx = event.clientX - active.lastX
    const dy = event.clientY - active.lastY
    active.lastX = event.clientX
    active.lastY = event.clientY
    active.movedPx += Math.hypot(dx, dy)

    const store = useSpatialWorkspaceStore.getState()
    if (active.mode === 'orbit') {
      store.orbitViewCamera(viewId, -dx * 0.45, dy * 0.35, 'human-pointer')
    } else if (active.mode === 'pan') {
      store.panViewCamera(viewId, dx, dy, viewportContract, 'human-pointer')
    } else if (active.mode === 'placement-drag' && active.placementId) {
      store.movePlacement(
        active.placementId,
        [dx, dy],
        [dx * 0.08, -dy * 0.08, 0],
        'human-pointer',
      )
    }
  }

  const handleStagePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const active = gestureRef.current
    if (!active || active.pointerId !== event.pointerId) return
    gestureRef.current = null
    try {
      event.currentTarget.releasePointerCapture(event.pointerId)
    } catch {
      // ignore
    }

    // Short click (< 4px drag): perform fenced 3D subentity ray pick!
    if (active.movedPx < 4 && viewState && rendererRef.current) {
      const hit = rendererRef.current.pickAtScreenCss(
        [event.clientX, event.clientY],
        viewState.camera,
        viewportContract,
      )
      useSpatialWorkspaceStore
        .getState()
        .selectSubjectInView(
          viewId,
          hit.pickedObjectId,
          hit.pickedSubentitySelector ?? undefined,
          'human-pointer',
        )
    }
  }

  const handleStageWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (pointInsideOcclusion([event.clientX, event.clientY], occlusions)) return
    event.preventDefault()
    const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12
    useSpatialWorkspaceStore
      .getState()
      .zoomViewCamera(
        viewId,
        factor,
        [event.clientX, event.clientY],
        viewportContract,
        'human-pointer',
      )
  }

  const handleRootKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      event.target instanceof HTMLInputElement ||
      event.target instanceof HTMLTextAreaElement ||
      (event.target as HTMLElement).isContentEditable
    ) {
      return
    }
    const store = useSpatialWorkspaceStore.getState()
    if (event.key === 'g' || event.key === 'G') {
      event.preventDefault()
      store.toggleViewGrid(viewId, 'human-keyboard')
      return
    }
    if (event.key === 'p' || event.key === 'P') {
      event.preventDefault()
      const next =
        viewState?.camera.projection === 'perspective'
          ? 'orthographic'
          : 'perspective'
      store.setViewProjection(viewId, next, 'human-keyboard')
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const selectable = placements.map((p) => p.objectId)
      if (selectable.length === 0) return
      const curr = viewState?.selectedObjectIds[0]
      const idx = curr ? selectable.indexOf(curr) : -1
      const step = event.key === 'ArrowDown' ? 1 : -1
      const nextIdx =
        (idx + step + selectable.length) % selectable.length
      const nextObjId = selectable[nextIdx]
      if (nextObjId) {
        store.selectSubjectInView(
          viewId,
          nextObjId,
          undefined,
          'human-keyboard',
        )
      }
    }
  }

  const handlePortClick = (nodeId: string, portId: string) => {
    if (!pendingPortFrom) {
      setPendingPortFrom({ nodeId, portId })
      setWireFeedback(`Select destination port from ${nodeId}.${portId}…`)
      return
    }
    if (
      pendingPortFrom.nodeId === nodeId &&
      pendingPortFrom.portId === portId
    ) {
      setPendingPortFrom(null)
      setWireFeedback(null)
      return
    }
    const res = useSpatialWorkspaceStore.getState().connectGraphPorts({
      fromNodeId: pendingPortFrom.nodeId,
      fromPortId: pendingPortFrom.portId,
      toNodeId: nodeId,
      toPortId: portId,
    })
    setPendingPortFrom(null)
    if (res.ok) {
      setWireFeedback(`Connected ${pendingPortFrom.nodeId} → ${nodeId}.`)
    } else {
      setWireFeedback(`Refused (${res.code}): ${res.explanation}`)
    }
  }

  const selectedObjectId = viewState?.selectedObjectIds[0] ?? null
  const selectedCad = selectedObjectId ? cadObjects[selectedObjectId] : undefined

  const stageElement = (
    <div
      ref={stageRef}
      role="region"
      aria-label="Spatial 3D CAD and Xanadu Workspace"
      tabIndex={0}
      data-spatial-stage=""
      data-spatial-view-id={viewId}
      data-spatial-mount-id={mountId}
      data-spatial-backend={backend}
      data-spatial-frame-id={lastFrameIdRef.current}
      data-spatial-grid-shown={viewState?.showWorldGrid ? 'true' : 'false'}
      data-cdf-role="surface"
      onKeyDown={handleRootKeyDown}
      onPointerDown={handleStagePointerDown}
      onPointerMove={handleStagePointerMove}
      onPointerUp={handleStagePointerUp}
      onWheel={handleStageWheel}
      className="relative h-full min-h-[420px] w-full select-none overflow-clip bg-background outline-none focus-visible:ring-2 focus-visible:ring-focus"
      style={{ touchAction: 'none' }}
    >
      {/* Shared WebGL2 3D Scene Canvas */}
      <canvas
        ref={canvasElRef}
        aria-label="3D spatial scene with adaptive world grid and frameless CAD models"
        className={cn(
          'block h-full w-full',
          backend !== 'webgl2' && 'invisible',
        )}
      />

      {/* Typed Relation Wires SVG Layer (computational solid, discourse dashed, citation dotted) */}
      {backend === 'webgl2' && (
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full"
        >
          {graph.wires.map((wire) => {
            if (!viewState?.visibleRelationLayers[wire.kind]) return null
            const from = projectedOverlay.portProjections.get(
              `${wire.fromNodeId}:${wire.fromPortId}`,
            )
            const to = projectedOverlay.portProjections.get(
              `${wire.toNodeId}:${wire.toPortId}`,
            )
            if (!from || !to) return null
            const dx = Math.max(36, Math.abs(to.localX - from.localX) * 0.45)
            const d = `M ${from.localX} ${from.localY} C ${from.localX + dx} ${from.localY}, ${to.localX - dx} ${to.localY}, ${to.localX} ${to.localY}`
            const dash =
              wire.kind === 'discourse'
                ? '6 4'
                : wire.kind === 'citation'
                  ? '2 4'
                  : undefined
            return (
              <path
                key={wire.wireId}
                d={d}
                fill="none"
                stroke="var(--ink-muted)"
                strokeWidth={wire.kind === 'computational' ? 1.75 : 1.4}
                strokeDasharray={dash}
                opacity={from.occluded || to.occluded ? 0.45 : 0.9}
              />
            )
          })}
        </svg>
      )}

      {/* Screen-aligned Frameless CAD Labels, Transformation Pill (`Merge [RUN]`), and Pinned Xanadu Seeds */}
      {backend === 'webgl2' &&
        projectedOverlay.subjectProjections.map(
          ({ placement, localX, localY, inFrustum, selected, revision }) => {
            if (!inFrustum) return null
            const gNode = placement.graphNodeId
              ? graph.nodes[placement.graphNodeId]
              : undefined

            if (gNode && gNode.role === 'transformation') {
              return (
                <div
                  key={placement.placementId}
                  data-spatial-interactive-ui=""
                  data-placement-id={placement.placementId}
                  style={{
                    left: `${localX}px`,
                    top: `${localY}px`,
                    transform: 'translate(-50%, -50%)',
                  }}
                  className="absolute z-10 flex min-w-44 flex-col gap-1"
                >
                  <div className="flex items-center justify-between gap-3 rounded-md border border-control bg-raised/95 px-2.5 py-1 shadow-sm">
                    <span
                      data-appearance-recipe="ui.section"
                      className="text-xs font-medium text-ink"
                    >
                      {gNode.label}
                    </span>
                    <Button
                      size="xs"
                      data-cdf-role="primary-action"
                      aria-label={`Run ${gNode.label} transformation`}
                      onClick={() =>
                        useSpatialWorkspaceStore
                          .getState()
                          .runGraphExplicitly('human-pointer')
                      }
                    >
                      RUN
                    </Button>
                  </div>
                  <div className="flex items-center justify-between px-1 text-[11px] text-ink-muted">
                    <span>{gNode.nodeId}</span>
                    {gNode.lastComputedSummary && (
                      <span data-appearance-recipe="metadata">
                        {`${gNode.lastComputedSummary.totalVolume.toFixed(1)} mm³`}
                      </span>
                    )}
                  </div>
                </div>
              )
            }

            if (placement.subjectKind === 'xanadu-seed') {
              return (
                <div
                  key={placement.placementId}
                  data-spatial-interactive-ui=""
                  data-placement-id={placement.placementId}
                  style={{
                    left: `${localX}px`,
                    top: `${localY}px`,
                    transform: 'translate(-50%, -50%)',
                  }}
                  className="absolute z-10 max-w-64 rounded-lg border border-separator bg-raised/95 px-3 py-2 text-xs shadow-sm"
                >
                  <div className="flex items-center gap-1.5 text-[11px] text-ink-muted">
                    <span className="font-medium text-link">
                      {placement.followPolicy === 'pinned'
                        ? 'Pinned seed'
                        : 'Live follow'}
                    </span>
                    {revision && (
                      <code className="truncate font-mono text-[10px]">
                        {revision.slice(0, 18)}
                      </code>
                    )}
                  </div>
                  <p data-cdf-role="body" className="mt-1 text-ink">
                    {placement.label}
                  </p>
                </div>
              )
            }

            // Frameless CAD presentation: quiet screen-aligned label without enclosing card!
            return (
              <button
                key={placement.placementId}
                type="button"
                data-spatial-interactive-ui=""
                data-placement-id={placement.placementId}
                style={{
                  left: `${localX}px`,
                  top: `${localY}px`,
                  transform: 'translate(-50%, 0)',
                }}
                onClick={() =>
                  useSpatialWorkspaceStore
                    .getState()
                    .selectSubjectInView(
                      viewId,
                      placement.objectId,
                      undefined,
                      'human-pointer',
                    )
                }
                className={cn(
                  'absolute z-10 min-h-6 rounded px-1.5 py-0.5 font-mono text-xs transition-colors focus-visible:outline-2 focus-visible:outline-focus',
                  selected
                    ? 'bg-selected font-medium text-ink ring-1 ring-focus'
                    : 'text-link hover:bg-hover/80',
                )}
              >
                {placement.label}
              </button>
            )
          },
        )}

      {/* Projected Typed Graph Ports (>= 24x24 / 44x44 coarse hit target, occlusion-aware) */}
      {backend === 'webgl2' &&
        Object.values(graph.nodes).flatMap((node) =>
          node.ports.map((port) => {
            const proj = projectedOverlay.portProjections.get(
              `${node.nodeId}:${port.portId}`,
            )
            if (!proj) return null
            const isActiveFrom =
              pendingPortFrom?.nodeId === node.nodeId &&
              pendingPortFrom.portId === port.portId
            return (
              <button
                key={`${node.nodeId}:${port.portId}`}
                type="button"
                data-spatial-interactive-ui=""
                data-spatial-port={`${node.nodeId}:${port.portId}`}
                aria-label={`${node.label} ${port.direction === 'in' ? 'input' : 'output'} port ${port.label} (${port.dataType})${proj.occluded ? ', behind geometry' : ''}`}
                style={{
                  left: `${proj.localX}px`,
                  top: `${proj.localY}px`,
                  transform: 'translate(-50%, -50%)',
                }}
                onClick={() => handlePortClick(node.nodeId, port.portId)}
                className={cn(
                  'absolute z-10 flex min-h-6 min-w-6 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-focus',
                  isActiveFrom && 'ring-2 ring-focus',
                )}
              >
                <span
                  className={cn(
                    'block h-2.5 w-1.5 rounded-[2px] border',
                    proj.occluded
                      ? 'border-dashed border-ink-muted bg-transparent'
                      : 'border-control bg-ink-muted',
                    isActiveFrom && 'bg-focus',
                  )}
                />
              </button>
            )
          }),
        )}

      {/* World-anchored Xanadu Multi-Parent Discussion Markers */}
      {backend === 'webgl2' &&
        projectedOverlay.discussionPins.map(
          ({ discussion, localX, localY, inFrustum }) =>
            inFrustum ? (
              <div
                key={discussion.discussionId}
                data-spatial-interactive-ui=""
                style={{
                  left: `${localX}px`,
                  top: `${localY}px`,
                  transform: 'translate(-50%, -100%)',
                }}
                className="absolute z-10 rounded-md border border-control bg-raised/95 px-2.5 py-1.5 text-xs shadow-sm"
              >
                <span className="font-medium text-ink">{discussion.title}</span>
                <span className="ms-2 text-[11px] text-ink-muted">
                  {`${discussion.seedRefs.length} pinned seed(s) · ${discussion.participantLanes.length} lanes`}
                </span>
              </div>
            ) : null,
        )}

      {/* Honest Accessible Fallback when WebGL2 is unavailable or GPU context is lost (SSX10-R24, R26, A06) */}
      {backend !== 'webgl2' && (
        <div
          role="alert"
          data-spatial-interactive-ui=""
          data-spatial-fallback={backend}
          className="absolute inset-0 z-20 flex flex-col gap-3 overflow-auto bg-background p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-separator pb-3">
            <div>
              <h2
                data-appearance-recipe="ui.section"
                className="font-medium text-ink"
              >
                3D GPU renderer unavailable ({backend})
              </h2>
              <p
                data-spatial-fallback-readable=""
                data-cdf-role="body"
                className="text-sm text-ink-muted"
              >
                Canonical CAD geometry, revisions, graph structure, and your
                unsent composer draft are intact. Select subjects and run
                operations below, or restore the WebGL2 scene.
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => rendererRef.current?.restoreWebGlContextLoss()}
            >
              Restore 3D renderer
            </Button>
          </div>
          <ul
            role="list"
            aria-label="Placed workspace subjects"
            className="flex flex-col gap-2"
          >
            {placements.map((p) => {
              const cad = cadObjects[p.objectId]
              const isSelected = viewState?.selectedObjectIds.includes(
                p.objectId,
              )
              return (
                <li key={p.placementId}>
                  <button
                    type="button"
                    data-fallback-subject={p.objectId}
                    aria-pressed={isSelected}
                    onClick={() =>
                      useSpatialWorkspaceStore
                        .getState()
                        .selectSubjectInView(
                          viewId,
                          p.objectId,
                          undefined,
                          'human-keyboard',
                        )
                    }
                    className={cn(
                      'flex w-full items-center justify-between rounded-md border px-3 py-2 text-start text-sm focus-visible:outline-2 focus-visible:outline-focus',
                      isSelected
                        ? 'border-focus bg-selected text-ink'
                        : 'border-separator bg-raised text-ink hover:bg-hover',
                    )}
                  >
                    <span className="font-medium">
                      {p.label} ({p.objectId})
                    </span>
                    <span
                      data-appearance-recipe="metadata"
                      className="text-xs text-ink-muted"
                    >
                      {cad
                        ? `width ${cad.parameters.width}${cad.declaredUnit} · ${cad.revision.slice(0, 18)}`
                        : p.subjectKind}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {/* Compact Contextual Camera & Grid HUD (avoids bottom composer occlusion) */}
      <div
        ref={toolbarRef}
        data-spatial-toolbar=""
        data-spatial-interactive-ui=""
        className="absolute top-3 left-3 right-3 z-20 flex flex-wrap items-center justify-between gap-2 pointer-events-none"
      >
        <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 rounded-lg border border-separator bg-raised/90 px-2 py-1 shadow-sm backdrop-blur-md">
          {showHeader && (
            <select
              aria-label="Active spatial canvas"
              value={activeCanvasId}
              onChange={(e) => setActiveCanvasId(e.currentTarget.value)}
              className="min-h-6 rounded bg-transparent px-1.5 text-xs font-medium text-ink focus-visible:outline-2 focus-visible:outline-focus"
            >
              {Object.values(allCanvases).map((c) => (
                <option key={c.canvasId} value={c.canvasId}>
                  {c.title}
                </option>
              ))}
            </select>
          )}
          <Button
            size="xs"
            variant="ghost"
            aria-label="Toggle perspective or orthographic projection"
            onClick={() =>
              useSpatialWorkspaceStore
                .getState()
                .setViewProjection(
                  viewId,
                  viewState?.camera.projection === 'perspective'
                    ? 'orthographic'
                    : 'perspective',
                  'human-pointer',
                )
            }
          >
            {viewState?.camera.projection === 'orthographic'
              ? 'Ortho'
              : 'Persp'}
          </Button>
          {(['home', 'front', 'side', 'top'] as StandardCadOrientation[]).map(
            (preset) => (
              <Button
                key={preset}
                size="xs"
                variant="ghost"
                onClick={() =>
                  useSpatialWorkspaceStore
                    .getState()
                    .setViewStandardOrientation(viewId, preset, 'human-pointer')
                }
              >
                {preset.charAt(0).toUpperCase() + preset.slice(1)}
              </Button>
            ),
          )}
          <Button
            size="xs"
            variant="ghost"
            aria-label="Fit visible subjects in unoccluded workspace"
            onClick={() =>
              useSpatialWorkspaceStore
                .getState()
                .fitViewToSubjects(viewId, viewportContract, false)
            }
          >
            Fit
          </Button>
          <Button
            size="xs"
            variant="ghost"
            data-cdf-role="focus-indicator"
            aria-pressed={viewState?.showWorldGrid ?? true}
            aria-label="Toggle adaptive world grid (G)"
            onClick={() =>
              useSpatialWorkspaceStore
                .getState()
                .toggleViewGrid(viewId, 'human-pointer')
            }
          >
            {gridStep
              ? `Grid ${gridStep.minorStepScene} ${gridStep.unitLabel}`
              : 'Grid'}
          </Button>
        </div>

        <div className="pointer-events-auto flex items-center gap-1.5">
          {wireFeedback && (
            <span
              role="status"
              className="rounded-md border border-separator bg-raised/95 px-2.5 py-1 text-xs text-ink"
            >
              {wireFeedback}
            </span>
          )}
          {onSwitchTo2DBoard && (
            <Button size="xs" variant="outline" onClick={onSwitchTo2DBoard}>
              2D Board
            </Button>
          )}
        </div>
      </div>

      {/* Non-color Axis & Unit Origin Cue (top-right under toolbar, clear of bottom composer) */}
      {backend === 'webgl2' && viewState?.showWorldGrid && (
        <div
          aria-label="Scene coordinate basis and axes"
          className="pointer-events-none absolute top-14 right-3 z-10 rounded-md border border-separator bg-raised/85 px-2 py-1 font-mono text-[11px] text-ink-muted"
        >
          <span>Z-up · +X(R) +Y(G) +Z(B)</span>
        </div>
      )}
    </div>
  )

  const inspectorElement = (
    <div
      data-spatial-inspector=""
      className="flex h-full flex-col gap-3 border-s border-separator bg-raised p-3 text-xs"
    >
      <div className="flex items-center justify-between">
        <h2
          data-appearance-recipe="ui.section"
          className="font-medium text-ink"
        >
          Spatial & CAD Inspector
        </h2>
        <span data-appearance-recipe="metadata" className="text-ink-muted">
          {`Runs: ${graph.executionIds.length}`}
        </span>
      </div>

      {selectedCad ? (
        <div className="flex flex-col gap-2 rounded-md border border-separator p-2.5">
          <div className="font-medium text-ink">{selectedCad.name}</div>
          <div className="font-mono text-[11px] text-ink-muted">
            {selectedCad.revision.slice(0, 26)}
          </div>
          {viewState?.selectedSubentity && (
            <div className="rounded bg-selected px-2 py-1 font-mono text-[11px] text-ink">
              Subanchor: {viewState.selectedSubentity.selector}
            </div>
          )}
          <label
            htmlFor={`cad-width-${viewId}`}
            className="flex items-center justify-between gap-2 text-ink"
          >
            <span>Width ({selectedCad.declaredUnit})</span>
            <input
              id={`cad-width-${viewId}`}
              type="number"
              step="0.5"
              min="2"
              max="60"
              value={selectedCad.parameters.width}
              onChange={(e) => {
                const val = Number.parseFloat(e.currentTarget.value)
                if (Number.isFinite(val) && val > 0) {
                  useSpatialWorkspaceStore.getState().editCadParameterFenced({
                    objectId: selectedCad.objectId,
                    expectedRevision: selectedCad.revision,
                    viewId,
                    patch: { width: val },
                    actor: 'human-keyboard',
                  })
                }
              }}
              className="w-20 rounded border border-control bg-background px-2 py-1 text-end font-mono text-ink"
            />
          </label>
          <div className="flex flex-wrap gap-1.5 pt-1">
            <Button
              size="xs"
              variant="outline"
              onClick={() =>
                useSpatialWorkspaceStore
                  .getState()
                  .rotatePresentationLocal(viewId, selectedCad.objectId, 30)
              }
            >
              Turntable +30° (view only)
            </Button>
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                const seed = useSpatialWorkspaceStore
                  .getState()
                  .captureSettledSeedFromChat({
                    objectId: selectedCad.objectId,
                    subanchorSelector:
                      viewState?.selectedSubentity?.selector,
                    followPolicy: 'pinned',
                  })
                useSpatialWorkspaceStore
                  .getState()
                  .startContinuationFromPinnedSeeds({
                    seedIds: [seed.seedId],
                    title: `Discuss ${selectedCad.name}`,
                  })
              }}
            >
              Pin & start Xanadu discussion
            </Button>
          </div>
        </div>
      ) : (
        <p data-cdf-role="body" className="text-ink-muted">
          Click a 3D CAD body (or press ArrowUp / ArrowDown) to inspect its
          persistent face subentities, edit canonical dimensions, or pin a
          settled Xanadu seed.
        </p>
      )}

      {/* Accessible keyboard subject & port list */}
      <div className="flex flex-col gap-1.5">
        <h3 className="font-medium text-ink-muted">Subjects in canvas</h3>
        {placements.map((p) => (
          <button
            key={p.placementId}
            type="button"
            onClick={() =>
              useSpatialWorkspaceStore
                .getState()
                .selectSubjectInView(
                  viewId,
                  p.objectId,
                  undefined,
                  'human-keyboard',
                )
            }
            className={cn(
              'flex min-h-6 items-center justify-between rounded px-2 py-1 text-start focus-visible:outline-2 focus-visible:outline-focus',
              viewState?.selectedObjectIds.includes(p.objectId)
                ? 'bg-selected font-medium text-ink'
                : 'text-ink-muted hover:bg-hover hover:text-ink',
            )}
          >
            <span>{p.label}</span>
            <span className="font-mono text-[10px]">{p.subjectKind}</span>
          </button>
        ))}
      </div>

      {Object.keys(settledSeeds).length > 0 && (
        <div className="flex flex-col gap-1 border-t border-separator pt-2">
          <h3 className="font-medium text-ink-muted">
            Pinned Xanadu seeds ({Object.keys(settledSeeds).length})
          </h3>
          {Object.values(settledSeeds)
            .slice(-3)
            .map((seed) => (
              <div
                key={seed.seedId}
                className="rounded border border-separator bg-background px-2 py-1"
              >
                <div className="truncate font-medium text-ink">
                  {seed.excerpt}
                </div>
                <div className="font-mono text-[10px] text-ink-muted">
                  {seed.revision.slice(0, 22)} · {SHARED_GRID_TOGGLE_COMMAND_ID.slice(0, 7)}
                </div>
              </div>
            ))}
        </div>
      )}
    </div>
  )

  return (
    <div
      ref={rootRef}
      data-spatial-viewport-root=""
      className={cn('h-full min-h-0 w-full', className)}
    >
      {showInspector ? (
        <CdfTwoPaneLayout
          className="h-full"
          mainClassName="h-full"
          inspectorClassName="h-full"
          inspectorOpenInOverlay={false}
          inspectorAriaLabel="Spatial and CAD Inspector"
          main={stageElement}
          inspector={inspectorElement}
        />
      ) : (
        stageElement
      )}
    </div>
  )
}
