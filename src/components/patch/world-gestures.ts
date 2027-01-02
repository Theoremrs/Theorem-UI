import { useScopedCanvasViews } from '@/lib/canvas/scoped-views'
// SOURCING: @xyflow/react (useReactFlow for the viewport and nodes, the same position
// changes and drag-stop call React Flow makes itself), native pointer and wheel events,
// and lib/patch/world for the camera and the ray to the ground. React Flow measures its
// gestures in screen pixels against its own untransformed box; once the canvas is
// tilted those numbers no longer land where the person points, and it offers no hook to
// map them. So a tilted canvas turns React Flow's own dragging, wiring, panning and
// zooming off and does them here, through the ground under the pointer, handing the
// results to the same callbacks the plan view uses. No library tilts a React Flow
// canvas; this is the app's own.
//
// The mapping is the same in both views, so the intent of a drag never depends on the
// view (SSX10-R06): the secondary button orbits (from the plan view it tilts the canvas
// up), the primary button on empty ground pans, on a tile moves it, and from a
// connector draws a wire; the wheel zooms about the pointer. Escape ends a gesture
// where it began. A view never runs anything.
import { dispatchCdfSurfaceCommand, useRegisterCdfSurfaceCommand } from '@/lib/cdf/surface-commands'
import { useReactFlow } from '@xyflow/react'
import type { Node as FlowNode, NodeChange } from '@xyflow/react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { isEditableFocusTarget } from '@/components/canvas-host/shared-canvas-host'
import {
  FRONT,
  HOME,
  PLAN,
  SIDE,
  cameraOf,
  cssMatrix,
  cssMatrixText,
  groundUnder,
  isPlan,
  orbit,
  useWorldCamera,
  useWorldCameras,
  worldFrame,
} from '@/lib/patch/world'
import type { WorldCamera } from '@/lib/patch/world'

type Point = { x: number; y: number }

/** A wire being drawn from a connector of a tilted canvas. */
export type WireFrom = {
  nodeId: string
  handleId: string | null
  type: 'source' | 'target'
}

/** The preview of a wire being drawn, in the surface's own pixels. */
export type WireDraft = { from: Point; to: Point }

const MOVED = 3

function findFlowBox(wrapper: RefObject<HTMLElement | null>) {
  return wrapper.current?.querySelector<HTMLElement>('.react-flow') ?? null
}

export function useWorldGestures<TNode extends FlowNode>({
  viewId,
  surface,
  wrapper,
  onNodesChange,
  onNodeDragStop,
  onWireDrop,
}: {
  viewId: string | undefined
  /** The element the canvas's gestures arrive at. */
  surface: RefObject<HTMLElement | null>
  /** The canvas host's section, which carries the tilt for its renderer. */
  wrapper: RefObject<HTMLElement | null>
  onNodesChange: (changes: Array<NodeChange<TNode>>) => void
  onNodeDragStop: (event: MouseEvent, node: TNode, nodes: Array<TNode>) => void
  /** A wire let go at a screen point: onto a connector, a tile or empty ground. */
  onWireDrop: (from: WireFrom, client: Point) => void
}) {
  const flow = useReactFlow<TNode>()
  const camera = useWorldCamera(viewId)
  const epoch = useScopedCanvasViews((state) => state.epoch)
  const tilted = !isPlan(camera)
  const [draft, setDraft] = useState<WireDraft | undefined>()
  const live = useRef({ camera, tilted })
  useLayoutEffect(() => {
    live.current = { camera, tilted }
  }, [camera, tilted])

  const setCamera = useCallback(
    (next: WorldCamera) => {
      if (viewId) useWorldCameras.getState().set(viewId, next, epoch)
    },
    [viewId, epoch],
  )

  /** The React Flow box: the renderer inside it is what tilts. */
  const flowBox = useCallback(() => findFlowBox(wrapper), [wrapper])

  /** The canvas point under a screen point, through the camera. */
  const toFlow = useCallback(
    (client: Point): Point => {
      const box = flowBox()
      const current = live.current
      if (!box || !current.tilted) return flow.screenToFlowPosition(client)
      const rect = box.getBoundingClientRect()
      const frame = worldFrame(current.camera, {
        width: box.clientWidth,
        height: box.clientHeight,
      })
      const ground = groundUnder(frame, {
        x: client.x - rect.left,
        y: client.y - rect.top,
      })
      const { x, y, zoom } = flow.getViewport()
      if (!ground) return flow.screenToFlowPosition(client)
      return { x: (ground.x - x) / zoom, y: (ground.y - y) / zoom }
    },
    [flow, flowBox],
  )

  // The tilt itself: one matrix for the renderer box, kept with the box's size.
  useEffect(() => {
    const section = wrapper.current
    const box = flowBox()
    if (!section || !box) return
    const apply = () => {
      if (!tilted) {
        section.removeAttribute('data-world')
        section.style.removeProperty('--world-matrix')
        return
      }
      const frame = worldFrame(camera, {
        width: box.clientWidth,
        height: box.clientHeight,
      })
      section.setAttribute('data-world', 'tilted')
      section.style.setProperty('--world-matrix', cssMatrixText(cssMatrix(frame)))
    }
    apply()
    const sizes = new ResizeObserver(apply)
    sizes.observe(box)
    return () => sizes.disconnect()
  }, [camera, flowBox, tilted, wrapper])

  useEffect(() => {
    const element = surface.current
    if (!element || !viewId) return
    let gesture:
      | {
          kind: 'orbit'
          start: Point
          camera: WorldCamera
          moved: boolean
          pointer: number
        }
      | { kind: 'pan'; start: Point; grip: Point; moved: boolean; pointer: number }
      | {
          kind: 'drag'
          start: Point
          grip: Point
          node: TNode
          nodes: Array<{ node: TNode; at: Point }>
          moved: boolean
          pointer: number
        }
      | { kind: 'wire'; start: Point; from: WireFrom; origin: Point; pointer: number }
      | undefined

    const local = (event: { clientX: number; clientY: number }): Point => {
      const rect = element.getBoundingClientRect()
      return { x: event.clientX - rect.left, y: event.clientY - rect.top }
    }
    const client = (event: { clientX: number; clientY: number }): Point => ({
      x: event.clientX,
      y: event.clientY,
    })

    /** The button a gesture is held with: the secondary one orbits. */
    const held = (kind: NonNullable<typeof gesture>['kind']) => (kind === 'orbit' ? 2 : 1)

    const onPointerDown = (event: PointerEvent) => {
      // A gesture whose button is no longer down ended out of earshot; this press is new.
      if (gesture && (event.buttons & held(gesture.kind)) === 0) finish(event, false)
      if (gesture) return
      const target = event.target as HTMLElement | null
      if (!target || isEditableFocusTarget(target)) return
      // Panels and controls over the canvas keep their clicks.
      if (target.closest('.react-flow__panel, .react-flow__controls')) return
      if (event.button === 2) {
        gesture = {
          kind: 'orbit',
          start: client(event),
          camera: cameraOf(viewId),
          moved: false,
          pointer: event.pointerId,
        }
        return
      }
      if (event.button !== 0 || !live.current.tilted) return
      const handle = target.closest<HTMLElement>('.react-flow__handle')
      if (handle) {
        const nodeId = handle.getAttribute('data-nodeid')
        if (!nodeId) return
        event.preventDefault()
        event.stopPropagation()
        const rect = handle.getBoundingClientRect()
        const surfaceRect = element.getBoundingClientRect()
        gesture = {
          kind: 'wire',
          start: client(event),
          from: {
            nodeId,
            handleId: handle.getAttribute('data-handleid'),
            type: handle.classList.contains('target') ? 'target' : 'source',
          },
          origin: {
            x: rect.left + rect.width / 2 - surfaceRect.left,
            y: rect.top + rect.height / 2 - surfaceRect.top,
          },
          pointer: event.pointerId,
        }
        element.setPointerCapture(event.pointerId)
        return
      }
      const nodeElement = target.closest<HTMLElement>('.react-flow__node')
      if (nodeElement) {
        // A control inside a tile keeps its own press.
        if (target.closest('button, a, select, .nodrag, [role="slider"]')) return
        const id = nodeElement.getAttribute('data-id')
        const node = id ? flow.getNode(id) : undefined
        if (!node) return
        const moving = node.selected
          ? flow.getNodes().filter((candidate) => candidate.selected)
          : [node]
        gesture = {
          kind: 'drag',
          start: client(event),
          grip: toFlow(client(event)),
          node,
          nodes: moving.map((moved) => ({ node: moved, at: moved.position })),
          moved: false,
          pointer: event.pointerId,
        }
        return
      }
      // The ground runs past the tilted canvas box: pressing it there pans too.
      if (
        target.closest('.react-flow__pane') ||
        target.classList.contains('react-flow')
      ) {
        gesture = {
          kind: 'pan',
          start: client(event),
          grip: toFlow(client(event)),
          moved: false,
          pointer: event.pointerId,
        }
      }
    }

    const onPointerMove = (event: PointerEvent) => {
      if (!gesture || event.pointerId !== gesture.pointer) return
      // The button came up where this surface never heard it (a menu, another window):
      // the gesture ends there rather than following a pointer nobody is holding.
      if ((event.buttons & held(gesture.kind)) === 0) {
        finish(event, false)
        return
      }
      const dx = event.clientX - gesture.start.x
      const dy = event.clientY - gesture.start.y
      const far = Math.hypot(dx, dy) >= MOVED
      switch (gesture.kind) {
        case 'orbit': {
          if (!gesture.moved && !far) return
          if (!gesture.moved) element.setPointerCapture(event.pointerId)
          gesture.moved = true
          setCamera(orbit(gesture.camera, dx, dy))
          return
        }
        case 'pan': {
          if (!gesture.moved && !far) return
          if (!gesture.moved) element.setPointerCapture(event.pointerId)
          gesture.moved = true
          // Keep the canvas point first pressed under the pointer.
          const box = flowBox()
          if (!box) return
          const rect = box.getBoundingClientRect()
          const frame = worldFrame(live.current.camera, {
            width: box.clientWidth,
            height: box.clientHeight,
          })
          const ground = groundUnder(frame, {
            x: event.clientX - rect.left,
            y: event.clientY - rect.top,
          })
          if (!ground) return
          const { zoom } = flow.getViewport()
          void flow.setViewport({
            x: ground.x - gesture.grip.x * zoom,
            y: ground.y - gesture.grip.y * zoom,
            zoom,
          })
          return
        }
        case 'drag': {
          if (!gesture.moved && !far) return
          if (!gesture.moved) element.setPointerCapture(event.pointerId)
          gesture.moved = true
          const now = toFlow(client(event))
          const shift = { x: now.x - gesture.grip.x, y: now.y - gesture.grip.y }
          onNodesChange(
            gesture.nodes.map(({ node, at }) => ({
              type: 'position',
              id: node.id,
              position: { x: at.x + shift.x, y: at.y + shift.y },
              dragging: true,
            })),
          )
          return
        }
        case 'wire': {
          setDraft({ from: gesture.origin, to: local(event) })
          return
        }
      }
    }

    const finish = (event: PointerEvent, cancelled: boolean) => {
      if (!gesture || event.pointerId !== gesture.pointer) return
      const ended = gesture
      gesture = undefined
      if (element.hasPointerCapture(event.pointerId))
        element.releasePointerCapture(event.pointerId)
      switch (ended.kind) {
        case 'orbit':
          if (ended.moved && cancelled) setCamera(ended.camera)
          return
        case 'pan':
          return
        case 'drag': {
          if (!ended.moved) return
          if (cancelled) {
            onNodesChange(
              ended.nodes.map(({ node, at }) => ({
                type: 'position',
                id: node.id,
                position: at,
                dragging: false,
              })),
            )
            return
          }
          const now = toFlow(client(event))
          const shift = { x: now.x - ended.grip.x, y: now.y - ended.grip.y }
          const moved = ended.nodes.map(({ node, at }) => ({
            ...node,
            position: { x: at.x + shift.x, y: at.y + shift.y },
          }))
          onNodesChange(
            moved.map((node) => ({
              type: 'position',
              id: node.id,
              position: node.position,
              dragging: false,
            })),
          )
          const main = moved.find((node) => node.id === ended.node.id) ?? moved[0]!
          onNodeDragStop(event, main, moved)
          return
        }
        case 'wire':
          setDraft(undefined)
          if (!cancelled) onWireDrop(ended.from, client(event))
          return
      }
    }

    const onPointerUp = (event: PointerEvent) => finish(event, false)
    const onPointerCancel = (event: PointerEvent) => finish(event, true)
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !gesture) return
      event.preventDefault()
      event.stopPropagation()
      finish(
        new PointerEvent('pointercancel', {
          pointerId: gesture.pointer,
          clientX: gesture.start.x,
          clientY: gesture.start.y,
        }),
        true,
      )
    }
    // The secondary button orbits, so the browser's menu never opens over the canvas.
    // On macOS it opens as the button goes down, before any drag could start, and then
    // the button's release never arrives. Text fields keep it, for copy and paste.
    const onContextMenu = (event: MouseEvent) => {
      if (isEditableFocusTarget(event.target)) return
      event.preventDefault()
    }
    const onBlur = () => {
      if (!gesture) return
      finish(
        new PointerEvent('pointercancel', {
          pointerId: gesture.pointer,
          clientX: gesture.start.x,
          clientY: gesture.start.y,
        }),
        true,
      )
    }
    const onWheel = (event: WheelEvent) => {
      if (!live.current.tilted) return
      const target = event.target as HTMLElement | null
      if (target?.closest('.react-flow__panel, .nowheel')) return
      const box = flowBox()
      if (!box) return
      event.preventDefault()
      const rect = box.getBoundingClientRect()
      const frame = worldFrame(live.current.camera, {
        width: box.clientWidth,
        height: box.clientHeight,
      })
      const ground =
        groundUnder(frame, {
          x: event.clientX - rect.left,
          y: event.clientY - rect.top,
        }) ?? { x: box.clientWidth / 2, y: box.clientHeight / 2 }
      const { x, y, zoom } = flow.getViewport()
      const at = { x: (ground.x - x) / zoom, y: (ground.y - y) / zoom }
      const step = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY
      const factor = Math.exp(-step * (event.ctrlKey ? 0.01 : 0.002))
      const next = Math.min(4, Math.max(0.05, zoom * factor))
      void flow.setViewport({
        x: ground.x - at.x * next,
        y: ground.y - at.y * next,
        zoom: next,
      })
    }

    element.addEventListener('pointerdown', onPointerDown, true)
    element.addEventListener('pointermove', onPointerMove)
    element.addEventListener('pointerup', onPointerUp)
    element.addEventListener('pointercancel', onPointerCancel)
    element.addEventListener('contextmenu', onContextMenu, true)
    element.addEventListener('wheel', onWheel, { passive: false, capture: true })
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('blur', onBlur)
      element.removeEventListener('pointerdown', onPointerDown, true)
      element.removeEventListener('pointermove', onPointerMove)
      element.removeEventListener('pointerup', onPointerUp)
      element.removeEventListener('pointercancel', onPointerCancel)
      element.removeEventListener('contextmenu', onContextMenu, true)
      element.removeEventListener('wheel', onWheel, true)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [
    flow,
    flowBox,
    onNodeDragStop,
    onNodesChange,
    onWireDrop,
    setCamera,
    surface,
    toFlow,
    viewId,
  ])

  /** A named view, or a key press that asks for one. */
  const showView = useCallback(
    (name: 'plan' | 'home' | 'front' | 'side' | 'projection') => {
      const now = viewId ? cameraOf(viewId) : PLAN
      switch (name) {
        case 'plan':
          return setCamera(PLAN)
        case 'home':
          return setCamera({ ...HOME, projection: now.projection })
        case 'front':
          return setCamera(FRONT)
        case 'side':
          return setCamera(SIDE)
        case 'projection':
          return setCamera({
            ...now,
            projection:
              now.projection === 'perspective' ? 'orthographic' : 'perspective',
          })
      }
    },
    [setCamera, viewId],
  )

  // Keep the shortcut scoped to the focused canvas. Agent commands and
  // the view controls use this same camera, including after a remount.
  const projectionCommand = `graph.toggle-projection:${viewId}`
  useRegisterCdfSurfaceCommand({
    surfaceKey: 'graph',
    commandId: projectionCommand,
    shortcut: 'Alt+P',
    bindShortcut: false,
    scopeRef: surface,
    enabled: Boolean(viewId),
    isAvailable: () => (surface.current?.offsetParent ?? null) !== null,
    toggleValue: camera.projection === 'orthographic',
    getToggleValue: () => !!viewId && cameraOf(viewId).projection === 'orthographic',
    onSetToggle: (parallel) => {
      if (viewId && (cameraOf(viewId).projection === 'orthographic') !== parallel)
        showView('projection')
    },
  })

  /** The views on the keyboard: Option with a letter, Option with an arrow to orbit. */
  const viewKey = useCallback(
    (event: {
      altKey: boolean
      metaKey: boolean
      ctrlKey: boolean
      code: string
      target: EventTarget | null
      preventDefault: () => void
    }): boolean => {
      if (!event.altKey || event.metaKey || event.ctrlKey) return false
      if (isEditableFocusTarget(event.target)) return false
      if (event.code === 'KeyP') {
        if (!dispatchCdfSurfaceCommand(projectionCommand, 'keyboard').ok) return false
        event.preventDefault()
        return true
      }
      const named = {
        KeyT: 'plan',
        KeyH: 'home',
        KeyF: 'front',
        KeyS: 'side',
      } as const
      const view = Object.hasOwn(named, event.code) ? named[event.code as keyof typeof named] : undefined
      if (view) {
        event.preventDefault()
        showView(view)
        return true
      }
      const turn = {
        ArrowLeft: [-50, 0],
        ArrowRight: [50, 0],
        ArrowUp: [0, -50],
        ArrowDown: [0, 50],
      } as const
      const by = Object.hasOwn(turn, event.code) ? turn[event.code as keyof typeof turn] : undefined
      if (by && viewId) {
        event.preventDefault()
        setCamera(orbit(cameraOf(viewId), by[0], by[1]))
        return true
      }
      return false
    },
    [projectionCommand, setCamera, showView, viewId],
  )

  return {
    camera,
    tilted,
    toFlow,
    draft,
    showView,
    viewKey,
    /**
     * React Flow's own gestures, off while the canvas is tilted. The plan view names
     * them on again: React Flow skips a prop that becomes undefined, so leaving them
     * out kept the tilted view's `false` and a wire could not be drawn after a tilt.
     */
    flowProps: tilted
      ? {
          panOnDrag: false,
          zoomOnScroll: false,
          zoomOnPinch: false,
          zoomOnDoubleClick: false,
          nodesDraggable: false,
          nodesConnectable: false,
          selectionKeyCode: null,
        }
      : {
          panOnDrag: true,
          zoomOnScroll: true,
          zoomOnPinch: true,
          zoomOnDoubleClick: false,
          nodesDraggable: true,
          nodesConnectable: true,
        },
  }
}
