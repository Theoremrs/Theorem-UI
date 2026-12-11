// SOURCING: SSX 1.0 §3 and §9 (SSX10-R03..05, R10, R13, R19, R24, R27). Projects the
// Spaces owner's existing placements (lib/theorem/spaces useSpaceRecord) onto the scene's
// XY plane through the shared camera math (lib/spatial-xanadu spatial-core) and WebGL
// renderer. It owns no subject state: placements, labels and connections come from the
// Space record and the notes query; camera, projection and selection are local to this
// view (SSX10-R13). Arranging placements stays on the 2D board, which commits through
// the Spaces owner.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent, WheelEvent } from 'react'
import { useTheme } from 'next-themes'
import { Button } from '@/components/ui/button'
import { cardTarget, cardTitle } from '@/components/notes/blocks/card-target'
import type { Theorem } from '@/lib/theorem/client'
import { keepClearRegions, onKeepClearChange } from '@/lib/blocks/ui/obstacles'
import {
  DARK_SPATIAL_THEME,
  LIGHT_SPATIAL_THEME,
  SpatialWebGlSceneRenderer,
  applyStandardCadView,
  createDefaultSpatialCamera,
  fitBoundsInSafeViewport,
  orbitCamera,
  panCamera,
  pointInsideOcclusion,
  projectScenePoint,
  switchCameraProjection,
  zoomCameraFocusPreserving,
} from '@/lib/spatial-xanadu'
import type {
  AdaptiveGridStepResult,
  OcclusionRegion,
  PlacementSlabSubject,
  RendererBackendKind,
  SpatialCameraState,
  StandardCadOrientation,
  Vec3,
  ViewportContract,
} from '@/lib/spatial-xanadu'
import { noteShape } from '@/lib/theorem/note-kinds'
import { useNote } from '@/lib/theorem/notes'
import { isNotePlacement, useSpaceRecord } from '@/lib/theorem/spaces'
import type { SpaceSeed } from '@/lib/theorem/spaces'
import { cn } from '@/lib/utils'

const useIsomorphicLayoutEffect =
  typeof window === 'undefined' ? useEffect : useLayoutEffect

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

function boundsOf(slabs: readonly PlacementSlabSubject[]) {
  if (!slabs.length) return { min: [-200, -200, 0] as Vec3, max: [200, 200, 0] as Vec3 }
  const min: Vec3 = [Infinity, Infinity, 0]
  const max: Vec3 = [-Infinity, -Infinity, SLAB_DEPTH]
  for (const s of slabs) {
    for (const axis of [0, 1] as const) {
      min[axis] = Math.min(min[axis], s.centerScene[axis] - s.sizeScene[axis] / 2)
      max[axis] = Math.max(max[axis], s.centerScene[axis] + s.sizeScene[axis] / 2)
    }
  }
  return { min, max }
}

/** The flat board's camera, made explicit: orthographic, looking straight down (SSX10-R27). */
const boardCamera = (): SpatialCameraState =>
  applyStandardCadView(
    createDefaultSpatialCamera({
      projection: 'orthographic',
      nearScene: 2,
      farScene: 200_000,
    }),
    'top',
  )

function PlacementLabel({ placement }: { placement: Theorem.SpacePlacement }) {
  const note = useNote(
    isNotePlacement(placement) ? cardTarget(placement.object.id).documentId : '',
    isNotePlacement(placement),
  )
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
  // An object placement the notes owner does not hold, named by its kind.
  return <>{(placement as Theorem.SpacePlacement.Object).object.kind}</>
}

export function SpaceSpatialView({
  seed,
  onSwitchTo2DBoard,
}: {
  seed: SpaceSeed
  onSwitchTo2DBoard: () => void
}) {
  const record = useSpaceRecord(seed)
  const space = record.data?.space
  const ownerRevision = String(space?.revision ?? 0)

  const { resolvedTheme } = useTheme()
  const theme = resolvedTheme === 'dark' ? DARK_SPATIAL_THEME : LIGHT_SPATIAL_THEME

  const stageRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const toolbarRef = useRef<HTMLDivElement | null>(null)
  const rendererRef = useRef<SpatialWebGlSceneRenderer | null>(null)
  const frameIdRef = useRef('')
  const fittedRef = useRef(false)
  const gestureRef = useRef<{
    pointerId: number
    mode: 'orbit' | 'pan'
    lastX: number
    lastY: number
    movedPx: number
  } | null>(null)

  const [camera, setCamera] = useState<SpatialCameraState>(boardCamera)
  const [showGrid, setShowGrid] = useState(true)
  const [selectedId, setSelectedId] = useState<string | undefined>()
  const [backend, setBackend] = useState<RendererBackendKind>('webgl2')
  const [stage, setStage] = useState<[number, number, number, number]>([0, 0, 800, 600])
  const [occlusions, setOcclusions] = useState<readonly OcclusionRegion[]>([])
  const [gridStep, setGridStep] = useState<AdaptiveGridStepResult | null>(null)

  const viewId = `view:space:${space?.id ?? 'pending'}`
  const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1
  const viewport: ViewportContract = useMemo(
    () => ({ viewportCss: stage, dpr, viewId, frameId: frameIdRef.current }),
    [stage, dpr, viewId],
  )

  const slabs: BoardPlacementSlab[] = useMemo(
    () =>
      (space?.placements ?? []).map((placement) => ({
        placement,
        placementId: placement.id,
        ownerRevision,
        selected: placement.id === selectedId,
        tintRole: placement.target === 'space' ? 'secondary' : 'primary',
        ...boardRectToSlab(placement.rect),
      })),
    [space?.placements, ownerRevision, selectedId],
  )

  // Mount and dispose the renderer with this view (SSX10-R21, R26).
  useIsomorphicLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const renderer = new SpatialWebGlSceneRenderer({
      mountId: `mount:${crypto.randomUUID()}`,
      canvas,
      onContextLost: () => setBackend('dom-object-list'),
      onContextRestored: () => setBackend('webgl2'),
    })
    rendererRef.current = renderer
    setBackend(renderer.getBackend())
    return () => {
      rendererRef.current = null
      renderer.dispose()
    }
  }, [])

  // Stage bounds and shell occlusion regions, so gestures and Fit avoid the composer (SSX10-R19).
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
      const push = (node: Element | null, id: string, role: OcclusionRegion['role']) => {
        const box = node?.getBoundingClientRect()
        if (box && box.width > 0 && box.height > 0)
          regions.push({ id, role, boundsCss: [box.left, box.top, box.width, box.height] })
      }
      push(document.querySelector('[data-appearance-part="composer"]'), 'composer', 'composer')
      push(toolbarRef.current, 'toolbar', 'toolbar')
      keepClearRegions().forEach((node, i) => push(node, `keep-clear-${i}`, 'composer'))
      setOcclusions(regions)
    }
    measure()
    const ro = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    if (stageRef.current) ro?.observe(stageRef.current)
    window.addEventListener('resize', measure)
    const off = onKeepClearChange(measure)
    return () => {
      ro?.disconnect()
      window.removeEventListener('resize', measure)
      off()
    }
  }, [])

  // Frame the board once, the first time its placements and the stage are known.
  useEffect(() => {
    if (fittedRef.current || !space || stage[2] <= 1) return
    fittedRef.current = true
    setCamera((c) => fitBoundsInSafeViewport(boundsOf(slabs), c, viewport, occlusions))
  }, [space, slabs, stage, viewport, occlusions])

  useIsomorphicLayoutEffect(() => {
    const renderer = rendererRef.current
    if (!renderer) return
    renderer.syncPlacementSlabs(slabs, theme)
    const frame = renderer.renderFrame({
      cameraState: camera,
      viewport,
      showWorldGrid: showGrid,
      declaredSceneUnit: BOARD_PLANE_UNIT,
    })
    frameIdRef.current = frame.frameId
    stageRef.current?.setAttribute('data-spatial-frame-id', frame.frameId)
    setGridStep((prev) =>
      prev?.minorStepScene === frame.gridStep.minorStepScene &&
      prev.unitLabel === frame.gridStep.unitLabel
        ? prev
        : frame.gridStep,
    )
  }, [slabs, theme, camera, viewport, showGrid, backend])

  const labels = useMemo(
    () =>
      slabs.map((slab) => {
        const top: Vec3 = [
          slab.centerScene[0],
          slab.centerScene[1] + slab.sizeScene[1] / 2,
          SLAB_DEPTH,
        ]
        const p = projectScenePoint(top, camera, viewport)
        return {
          slab,
          x: p.screenCss[0] - stage[0],
          y: p.screenCss[1] - stage[1],
          visible: p.inFrustum,
        }
      }),
    [slabs, camera, viewport, stage],
  )
  const centers = useMemo(() => {
    const map = new Map<string, { x: number; y: number }>()
    for (const slab of slabs) {
      const p = projectScenePoint(slab.centerScene, camera, viewport)
      map.set(slab.placementId, { x: p.screenCss[0] - stage[0], y: p.screenCss[1] - stage[1] })
    }
    return map
  }, [slabs, camera, viewport, stage])

  const fit = () =>
    setCamera((c) =>
      fitBoundsInSafeViewport(
        boundsOf(selectedId ? slabs.filter((s) => s.placementId === selectedId) : slabs),
        c,
        viewport,
        occlusions,
      ),
    )
  const toggleProjection = () =>
    setCamera((c) =>
      switchCameraProjection(c, c.projection === 'perspective' ? 'orthographic' : 'perspective'),
    )

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (
      (event.target as HTMLElement).closest('[data-spatial-interactive-ui]') ||
      pointInsideOcclusion([event.clientX, event.clientY], occlusions)
    )
      return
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
    setCamera((c) =>
      g.mode === 'orbit' ? orbitCamera(c, -dx * 0.45, dy * 0.35) : panCamera(c, dx, dy, viewport),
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
    if (g.movedPx >= 4 || !rendererRef.current) return
    const hit = rendererRef.current.pickPlacementSlabAtScreenCss(
      [event.clientX, event.clientY],
      camera,
      viewport,
    )
    // A pick from an earlier frame or owner revision is dropped, not applied (SSX10-R10).
    if (hit.pickFrameId !== frameIdRef.current) return
    if (hit.ownerRevision !== null && hit.ownerRevision !== ownerRevision) return
    setSelectedId(hit.placementId ?? undefined)
  }
  const onWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (pointInsideOcclusion([event.clientX, event.clientY], occlusions)) return
    event.preventDefault()
    const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12
    setCamera((c) => zoomCameraFocusPreserving(c, factor, [event.clientX, event.clientY], viewport))
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('input, textarea, select, [contenteditable]')) return
    if (event.key === 'Escape') {
      const g = gestureRef.current
      gestureRef.current = null
      if (g) stageRef.current?.releasePointerCapture?.(g.pointerId)
      else setSelectedId(undefined)
    } else if (event.key === 'g' || event.key === 'G') {
      event.preventDefault()
      setShowGrid((v) => !v)
    } else if (event.key === 'p' || event.key === 'P') {
      event.preventDefault()
      toggleProjection()
    } else if (event.key === 'f' || event.key === 'F') {
      event.preventDefault()
      fit()
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!slabs.length) return
      const i = slabs.findIndex((s) => s.placementId === selectedId)
      const step = event.key === 'ArrowDown' ? 1 : -1
      setSelectedId(slabs[(i + step + slabs.length) % slabs.length]!.placementId)
    }
  }

  const connections = space?.connections ?? []

  return (
    <div
      ref={stageRef}
      role="region"
      aria-label={`${space?.title ?? 'Canvas'} in 3D`}
      tabIndex={0}
      data-spatial-stage=""
      data-spatial-view-id={viewId}
      data-spatial-backend={backend}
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
        className={cn('block h-full w-full', backend !== 'webgl2' && 'invisible')}
      />

      {backend === 'webgl2' && (
        <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full">
          {connections.map((c) => {
            const a = centers.get(c.from)
            const b = centers.get(c.to)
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

      {backend === 'webgl2' &&
        labels.map(({ slab, x, y, visible }) =>
          visible ? (
            <button
              key={slab.placementId}
              type="button"
              data-spatial-interactive-ui=""
              data-placement-id={slab.placementId}
              aria-pressed={slab.selected}
              onClick={() => setSelectedId(slab.placementId)}
              style={{ left: `${x}px`, top: `${y}px`, transform: 'translate(-50%, -100%)' }}
              className={cn(
                'absolute z-10 max-w-56 truncate rounded px-1.5 py-0.5 text-xs focus-visible:outline-2 focus-visible:outline-focus',
                slab.selected ? 'bg-selected font-medium text-ink ring-1 ring-focus' : 'text-ink-muted hover:bg-hover/80',
              )}
            >
              <PlacementLabel placement={slab.placement} />
            </button>
          ) : null,
        )}

      {backend !== 'webgl2' && (
        <div
          data-spatial-interactive-ui=""
          data-spatial-fallback={backend}
          className="absolute inset-0 z-20 flex flex-col gap-3 overflow-auto bg-background p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status" className="text-sm text-ink-muted">
              The 3D renderer stopped. This canvas and its layout are unchanged.
            </p>
            <Button
              size="sm"
              variant="outline"
              onClick={() => rendererRef.current?.restoreWebGlContextLoss()}
            >
              Restore 3D
            </Button>
          </div>
          <ul aria-label="Placements" className="flex flex-col gap-1.5">
            {slabs.map((slab) => (
              <li key={slab.placementId}>
                <button
                  type="button"
                  aria-pressed={slab.selected}
                  onClick={() => setSelectedId(slab.placementId)}
                  className={cn(
                    'w-full rounded-md border px-3 py-2 text-start text-sm focus-visible:outline-2 focus-visible:outline-focus',
                    slab.selected ? 'border-focus bg-selected text-ink' : 'border-separator bg-raised text-ink hover:bg-hover',
                  )}
                >
                  <PlacementLabel placement={slab.placement} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div
        ref={toolbarRef}
        data-spatial-interactive-ui=""
        className="pointer-events-none absolute top-3 right-3 left-3 z-20 flex flex-wrap items-center justify-between gap-2"
      >
        <div className="pointer-events-auto flex flex-wrap items-center gap-1 rounded-lg border border-separator bg-raised/90 px-1.5 py-1 shadow-sm">
          <Button
            size="xs"
            variant="ghost"
            aria-label={camera.projection === 'orthographic' ? 'Switch to perspective' : 'Switch to orthographic'}
            onClick={toggleProjection}
          >
            {camera.projection === 'orthographic' ? 'Ortho' : 'Persp'}
          </Button>
          {(['home', 'front', 'side', 'top'] as StandardCadOrientation[]).map((preset) => (
            <Button
              key={preset}
              size="xs"
              variant="ghost"
              onClick={() => setCamera((c) => applyStandardCadView(c, preset))}
            >
              {preset.charAt(0).toUpperCase() + preset.slice(1)}
            </Button>
          ))}
          <Button size="xs" variant="ghost" aria-label="Fit to view" onClick={fit}>
            Fit
          </Button>
          <Button
            size="xs"
            variant="ghost"
            aria-pressed={showGrid}
            aria-label="Grid"
            onClick={() => setShowGrid((v) => !v)}
          >
            {gridStep ? `Grid ${gridStep.minorStepScene} ${gridStep.unitLabel}` : 'Grid'}
          </Button>
        </div>
        <Button
          className="pointer-events-auto"
          size="xs"
          variant="outline"
          onClick={onSwitchTo2DBoard}
        >
          2D board
        </Button>
      </div>
    </div>
  )
}
