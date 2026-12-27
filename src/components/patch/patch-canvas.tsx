// SOURCING: @xyflow/react (controlled nodes/edges, connection end state,
// screenToFlowPosition) mounted through the shared canvas host (SharedCanvasHost:
// scoped viewport, outline view, editor focus handoff), over the patch store.
// Three things are drawn: inputs, transformers, and what transformers made (a tile beside each transformer,
// lib/patch/result). Wiring is never refused; every gesture becomes PatchEdits, one
// undo step each. The look is a TouchDesigner network's (network.css).
import { useReactFlow } from '@xyflow/react'
import type {
  FinalConnectionState,
  NodeChange,
  OnConnect,
  OnConnectEnd,
  OnNodeDrag,
  OnSelectionChangeFunc,
} from '@xyflow/react'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react'
import type {
  ClipboardEvent,
  DragEvent,
  KeyboardEvent,
  MouseEvent,
  Ref,
} from 'react'
import {
  SharedCanvasHost,
  SharedCanvasProvider,
} from '@/components/canvas-host/shared-canvas-host'
import {
  readPersistedViewport,
  useScopedCanvasViews,
} from '@/lib/canvas/scoped-views'
import { useScopedCdfProfile } from '@/components/ui/cdf-profile-scope'
import { upload } from '@/lib/patch/assets'
import { isCadFile, newPartItem, partItemFrom } from '@/lib/patch/part-item'
import { combineInputs } from '@/lib/patch/combine'
import {
  outHandle,
  outputKinds,
  sourceHandleOf,
  sourcePortOf,
  targetHandleOf,
  wireFor,
} from '@/lib/patch/connect'
import type { DrawnConnection } from '@/lib/patch/connect'
import { freshId } from '@/lib/patch/edit'
import { announceSelection } from '@/lib/patch/open-canvas'
import { clearBelow, positionOf, uiAt, uiOf } from '@/lib/patch/place'
import type { Point } from '@/lib/patch/place'
import {
  MADE_BELOW,
  RESULT_IN,
  RESULT_IN_TOP,
  freeResultOffset,
  keptResultOffset,
  ownerOfResult,
  resultIdFor,
  resultIsUnder,
  resultItems,
  resultPutAway,
  uiPuttingResultAway,
  uiShowingResult,
  uiWithResultOffset,
  wiringNodeOf,
} from '@/lib/patch/result'
import type { Box } from '@/lib/patch/result'
import { heldField } from '@/lib/patch/role'
import { PatchStoreContext, usePatch } from '@/lib/patch/store'
import { anyBlockVisible, computeFocusedViewport } from '@/lib/patch/zoom'
import type { PatchStore } from '@/lib/patch/store'
import type {
  Item,
  JsonValue,
  Node,
  OperatorSpec,
  Patch,
  PatchEdit,
  Wire,
} from '@/lib/patch/types'
import { useStore } from 'zustand'
import { BlockInspector } from './block-inspector'
import { CanvasActionsContext, askFocus, askOpen } from './canvas-actions'
import type { CanvasActions } from './canvas-actions'
import { keyAction } from './keyboard'
import { doesWork } from './node-state'
import { Palette } from './palette'
import { PatchEdge } from './patch-edge'
import type { PatchFlowEdge } from './patch-edge'
import { PatchNode } from './patch-node'
import { ProgramRunFollowers } from './program-run-follower'
import { hasRunGoing } from './run-control'
import type { PatchFlowNode } from './patch-node'
import { ResultNode } from './result-node'
import type { ResultFlowNode } from './result-node'
import { SelectionToolbar } from './selection-toolbar'
import { itemForText } from './use-item-intake'
import './network.css'
import { CanvasGround, WorldViewContext } from './ground-grid'
import { WorldViewControls, WireDraftLine } from './world-controls'
import { useWorldGestures } from './world-gestures'
import type { WireFrom } from './world-gestures'

export { positionOf } from '@/lib/patch/place'

/** The operator that holds whatever is dropped, pasted or typed on the canvas. */
export const INPUT_OPERATOR = 'input'

const nodeTypes = { patch: PatchNode, result: ResultNode }

// The ground a TouchDesigner network is laid on: a fine ruling and a heavier one over
// it, drawn under the whole sheet where the shell offers it (ground-grid.tsx).
const NETWORK_GRID = <CanvasGround />
const edgeTypes = { patch: PatchEdge }

type CanvasFlowNode = PatchFlowNode | ResultFlowNode

const INPUT_WIDTH = 256
const STEP_WIDTH = 256
// Sizes used until the browser has measured a node.
const NODE_HEIGHT = 96
const AFTER_GAP = 128
const CARD_SIZE = { w: 256, h: 160 }
const FIT = { padding: 0.2, maxZoom: 1 }
const COMBINE_TARGET = 'patch-combine-target'

/** Copies of nodes and the wires between them, with fresh ids, moved by `offset`. */
export function copyNodes(
  patch: Patch,
  source: { nodes: Array<Node>; wires: Array<Wire> },
  offset: Point,
): Array<PatchEdit> {
  const taken = new Set([
    ...patch.nodes.map((node) => node.id),
    ...patch.wires.map((wire) => wire.id),
  ])
  const fresh = (prefix: string) => {
    const id = freshId(prefix, (candidate) => taken.has(candidate))
    taken.add(id)
    return id
  }
  const ids = new Map(source.nodes.map((node) => [node.id, fresh('n')]))
  const edits: Array<PatchEdit> = source.nodes.map((node, index) => {
    const at = positionOf(node, index)
    return {
      edit: 'add_node',
      node: {
        ...structuredClone(node),
        id: ids.get(node.id)!,
        ui: uiAt(node, { x: at.x + offset.x, y: at.y + offset.y }),
      },
    }
  })
  for (const wire of source.wires) {
    const from = ids.get(wire.from.node)
    const to = ids.get(wire.to.node)
    if (!from || !to) continue
    edits.push({
      edit: 'connect',
      wire: {
        ...structuredClone(wire),
        id: fresh('w'),
        from: { ...wire.from, node: from },
        to: { ...wire.to, node: to },
      },
    })
  }
  return edits
}

let clipboard: { nodes: Array<Node>; wires: Array<Wire> } | undefined

type PaletteState = {
  /** Screen position inside the canvas, for drawing. */
  at: Point
  /** Canvas position for the new node. */
  flow: Point
  takes?: Array<string>
  /** A wire waiting for the new node at one end. */
  from?: DrawnConnection
  into?: { node: string; handle: string }
}

/** What only the canvas knows about a drawn node. */
type Overlay = {
  selected?: boolean
  dragging?: boolean
  resizing?: boolean
  measured?: { width?: number; height?: number }
  position?: Point
  width?: number
}

/** What a canvas can be asked to do from outside it. */
export type PatchCanvasHandle = {
  /** Open the block creation palette in the middle of the canvas. */
  openNodeList: () => void
  /** Switch between the canvas and the same things as a plain list. */
  toggleOutline: () => void
  /** Focus and select a specific block on the canvas. */
  focusNode: (nodeId: string) => void
  /** Open the fixed-screen-size inspector for a specific block. */
  openInspector: (nodeId: string) => void
}

function Canvas({
  store,
  title,
  handle: canvasHandle,
}: {
  store: PatchStore
  title: string
  handle?: Ref<PatchCanvasHandle>
}) {
  const flow = useReactFlow<CanvasFlowNode, PatchFlowEdge>()
  const wrapper = useRef<HTMLElement | null>(null)
  const cdfProfile = useScopedCdfProfile()
  const surface = useRef<HTMLDivElement | null>(null)
  const patch = usePatch((state) => state.view?.patch)
  const status = usePatch((state) => state.view?.status)
  const patchId = usePatch((state) => state.patchId)
  const viewId = patchId ? `patch-view:${patchId}` : undefined
  // The canvas as a ground in a world (lib/patch/world): its camera, and the gestures a
  // tilted canvas does itself. They hand their results to the handlers below.
  const worldHandlers = useRef<{
    nodesChange?: (changes: Array<NodeChange<CanvasFlowNode>>) => void
    dragStop?: OnNodeDrag<CanvasFlowNode>
    wireDrop?: (from: WireFrom, at: Point) => void
  }>({})
  const world = useWorldGestures<CanvasFlowNode>({
    viewId,
    surface,
    wrapper,
    onNodesChange: useCallback(
      (changes: Array<NodeChange<CanvasFlowNode>>) =>
        worldHandlers.current.nodesChange?.(changes),
      [],
    ),
    onNodeDragStop: useCallback(
      (
        event: Parameters<OnNodeDrag<CanvasFlowNode>>[0],
        node: CanvasFlowNode,
        nodes: Array<CanvasFlowNode>,
      ) => worldHandlers.current.dragStop?.(event, node, nodes),
      [],
    ),
    onWireDrop: useCallback(
      (from: WireFrom, at: Point) => worldHandlers.current.wireDrop?.(from, at),
      [],
    ),
  })
  const toFlow = world.toFlow
  const catalog = usePatch((state) => state.catalog)
  const error = usePatch((state) => state.error)
  const [overlay, setOverlay] = useState<Record<string, Overlay>>({})
  const [selectedEdges, setSelectedEdges] = useState<Set<string>>(new Set())
  const [palette, setPalette] = useState<PaletteState>()
  const [combineTarget, setCombineTarget] = useState<string>()
  const [inspectorOpen, setInspectorOpen] = useState(false)
  const connected = useRef(false)
  const pointer = useRef<Point>({ x: 120, y: 120 })

  const specFor = useCallback(
    (op: string) => store.getState().specFor(op),
    [store],
  )
  const heldOf = useCallback(
    (node: Node) => heldField(specFor(node.op)),
    [specFor],
  )

  const nodes = useMemo<Array<CanvasFlowNode>>(() => {
    const drawn: Array<CanvasFlowNode> = []
    // Where everything sits, so a card nobody has placed can find a free spot.
    const boxes: Array<Box> = []
    const cards: Array<{ node: Node; at: Point; box: Box }> = []
    ;(patch?.nodes ?? []).forEach((node, index) => {
      const extra = overlay[node.id]
      const spec = specFor(node.op)
      const isInput = heldField(spec) !== undefined
      const settled = positionOf(node, index)
      // A node being dragged follows the pointer; otherwise the patch says where it is.
      const position =
        extra?.dragging && extra.position ? extra.position : settled
      const kept = uiOf(node).w
      const width = isInput
        ? extra?.resizing && extra.width
          ? extra.width
          : typeof kept === 'number'
            ? kept
            : INPUT_WIDTH
        : undefined
      drawn.push({
        id: node.id,
        type: 'patch',
        position,
        selected: extra?.selected,
        dragging: extra?.dragging,
        measured: extra?.measured,
        ...(width === undefined ? {} : { width }),
        ...(node.id === combineTarget ? { className: COMBINE_TARGET } : {}),
        data: {
          nodeId: node.id,
          label: node.label || spec?.title || node.op,
        },
      })
      const box: Box = {
        ...settled,
        w: extra?.measured?.width ?? width ?? STEP_WIDTH,
        h: extra?.measured?.height ?? NODE_HEIGHT,
      }
      boxes.push(box)
      if (
        patch &&
        !isInput &&
        node.op !== 'compare' &&
        doesWork(spec, patch, node.id) &&
        resultItems(status?.[node.id]) &&
        !resultPutAway(node)
      )
        cards.push({ node, at: position, box })
    })
    const sizeOf = (id: string) => {
      const measured = overlay[id]?.measured
      return {
        w: measured?.width ?? CARD_SIZE.w,
        h: measured?.height ?? CARD_SIZE.h,
      }
    }
    // Cards a person placed are in the way of the ones still finding a place.
    const offsets = new Map<string, Point>()
    for (const { node, box } of cards) {
      const kept = keptResultOffset(node)
      if (!kept) continue
      offsets.set(node.id, kept)
      boxes.push({
        x: box.x + kept.x,
        y: box.y + kept.y,
        ...sizeOf(resultIdFor(node.id)),
      })
    }
    for (const { node, box } of cards) {
      if (offsets.has(node.id)) continue
      const size = sizeOf(resultIdFor(node.id))
      const offset = freeResultOffset(
        box,
        size,
        boxes.filter((other) => other !== box),
      )
      offsets.set(node.id, offset)
      boxes.push({ x: box.x + offset.x, y: box.y + offset.y, ...size })
    }
    for (const { node, at, box } of cards) {
      const id = resultIdFor(node.id)
      const card = overlay[id]
      const offset = offsets.get(node.id)!
      drawn.push({
        id,
        type: 'result',
        position:
          card?.dragging && card.position
            ? card.position
            : { x: at.x + offset.x, y: at.y + offset.y },
        selected: card?.selected,
        dragging: card?.dragging,
        measured: card?.measured,
        data: {
          ownerId: node.id,
          ownerWidth: box.w,
          // Read out in the list view of the canvas.
          label: `Made by ${node.label || specFor(node.op)?.title || node.op}`,
        },
      })
    }
    return drawn
  }, [patch, status, overlay, specFor, combineTarget])

  // A canvas nobody has looked at yet opens with everything in sight. It waits until
  // every node has been measured, so the fit is to the real picture and not to a guess.
  const viewportOwner = useScopedCanvasViews((state) => state.owner)
  const opening = useRef<{ id: string; pending: boolean }>(undefined)
  const allMeasured =
    nodes.length > 0 && nodes.every((node) => node.measured?.width)
  const hasNodes = (patch?.nodes.length ?? 0) > 0
  useEffect(() => {
    if (!patchId) return
    if (opening.current?.id !== patchId)
      opening.current = {
        id: patchId,
        pending:
          hasNodes &&
          !readPersistedViewport(`patch:${patchId}`, `patch-view:${patchId}`, viewportOwner),
      }
    if (!opening.current.pending || !allMeasured) return
    opening.current.pending = false
    void flow.fitView(FIT)
  }, [patchId, hasNodes, allMeasured, flow, viewportOwner])

  // A pane that resizes (a side panel opening, a breakpoint) keeps the person's zoom and
  // position. Only when no block is in view any more is the whole graph brought back.
  useEffect(() => {
    const host = wrapper.current
    if (!host || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      const drawn = flow.getNodes()
      const pane = host.getBoundingClientRect()
      if (drawn.length === 0 || !pane.width || !pane.height) return
      const blocks = drawn.map((node) => ({
        x: node.position.x,
        y: node.position.y,
        width: node.measured?.width ?? node.width ?? 0,
        height: node.measured?.height ?? node.height ?? 0,
      }))
      if (!anyBlockVisible(blocks, flow.getViewport(), pane))
        void flow.fitView({ padding: 0.22, duration: 0 })
    })
    observer.observe(host)
    return () => observer.disconnect()
  }, [flow])

  const edges = useMemo<Array<PatchFlowEdge>>(() => {
    const cards = new Set(
      nodes.filter((node) => node.type === 'result').map((node) => node.id),
    )
    const drawn: Array<PatchFlowEdge> = (patch?.wires ?? []).map((wire) => {
      const from = patch?.nodes.find((node) => node.id === wire.from.node)
      const to = patch?.nodes.find((node) => node.id === wire.to.node)
      const card = resultIdFor(wire.from.node)
      return {
        id: wire.id,
        type: 'patch',
        // Once a transformer has made something, what it feeds is fed from the result.
        source: cards.has(card) ? card : wire.from.node,
        target: wire.to.node,
        sourceHandle: sourceHandleOf(wire, from ? specFor(from.op) : undefined),
        targetHandle: targetHandleOf(wire, to ? specFor(to.op) : undefined),
        selected: selectedEdges.has(wire.id),
        data: { wireId: wire.id, targetId: wire.to.node },
      }
    })
    for (const card of cards) {
      const ownerId = ownerOfResult(card)!
      const owner = patch?.nodes.find((node) => node.id === ownerId)
      const port = owner ? specFor(owner.op)?.outputs[0]?.name : undefined
      const drawnCard = nodes.find((node) => node.id === card)
      const drawnOwner = nodes.find((node) => node.id === ownerId)
      // A card under its transformer hangs from the transformer's lower edge.
      const under =
        drawnCard?.type === 'result' &&
        drawnOwner !== undefined &&
        resultIsUnder(
          {
            x: drawnCard.position.x - drawnOwner.position.x,
            y: drawnCard.position.y - drawnOwner.position.y,
          },
          drawnCard.data.ownerWidth,
        )
      drawn.push({
        id: `made~${ownerId}`,
        type: 'patch',
        source: ownerId,
        target: card,
        sourceHandle: under ? MADE_BELOW : outHandle(port ?? 'out'),
        targetHandle: under ? RESULT_IN_TOP : RESULT_IN,
        selectable: false,
        focusable: false,
        deletable: false,
        data: { wireId: '', targetId: '' },
      })
    }
    return drawn
  }, [patch, nodes, specFor, selectedEdges])

  const edit = useCallback(
    (edits: Array<PatchEdit>) => store.getState().edit(edits),
    [store],
  )

  const onNodesChange = useCallback(
    (changes: Array<NodeChange<CanvasFlowNode>>) => {
      // Changes are folded into what is already known rather than rebuilt from the
      // drawn nodes: two batches can arrive between renders (sizes, as nodes are first
      // measured), and the second must not undo the first. Removal goes through the
      // keyboard handler, as one undoable edit.
      setOverlay((previous) => {
        const next = { ...previous }
        for (const change of changes) {
          if (change.type === 'select')
            next[change.id] = { ...next[change.id], selected: change.selected }
          else if (change.type === 'position')
            next[change.id] = {
              ...next[change.id],
              dragging: change.dragging,
              ...(change.position ? { position: change.position } : {}),
            }
          else if (change.type === 'dimensions')
            next[change.id] = {
              ...next[change.id],
              ...(change.resizing === undefined
                ? {}
                : { resizing: change.resizing }),
              ...(change.dimensions
                ? {
                    measured: change.dimensions,
                    ...(change.setAttributes === true ||
                    change.setAttributes === 'width'
                      ? { width: change.dimensions.width }
                      : {}),
                  }
                : {}),
            }
        }
        return next
      })
    },
    [],
  )

  /** The input under the pointer that a dragged input would be added to. */
  const inputUnder = useCallback(
    (event: { clientX: number; clientY: number }, draggedId: string) => {
      const current = store.getState().view?.patch
      if (!current) return undefined
      const dragged = current.nodes.find((node) => node.id === draggedId)
      if (!dragged || !heldOf(dragged)) return undefined
      // happy-dom has no hit testing; a browser always does.
      const under =
        typeof document.elementsFromPoint === 'function'
          ? document.elementsFromPoint(event.clientX, event.clientY)
          : []
      for (const element of under) {
        const id = element.closest('.react-flow__node')?.getAttribute('data-id')
        if (!id || id === draggedId) continue
        const node = current.nodes.find((candidate) => candidate.id === id)
        return node && heldOf(node) ? id : undefined
      }
      return undefined
    },
    [heldOf, store],
  )

  const onNodeDrag: OnNodeDrag<CanvasFlowNode> = useCallback(
    (event, node, dragged) => {
      const target =
        dragged.length === 1 && 'clientX' in event
          ? inputUnder(event, node.id)
          : undefined
      setCombineTarget((previous) => (previous === target ? previous : target))
    },
    [inputUnder],
  )

  const onNodeDragStop: OnNodeDrag<CanvasFlowNode> = useCallback(
    (event, node, dragged) => {
      setCombineTarget(undefined)
      const current = store.getState().view?.patch
      if (!current) return
      // One input let go over another: add it to that one.
      const target =
        dragged.length === 1 && 'clientX' in event
          ? inputUnder(event, node.id)
          : undefined
      if (target) {
        const combined = combineInputs(
          current,
          [target, node.id],
          heldOf,
          target,
        )
        if (combined) return edit(combined.edits)
      }
      // Several things moved at once can change one node's `ui` twice (the node and
      // its result card), so collect per node before making edits.
      const next = new Map<string, JsonValue>()
      const withPending = (found: Node): Node =>
        next.has(found.id) ? { ...found, ui: next.get(found.id) } : found
      const movedTo = new Map(dragged.map((moved) => [moved.id, moved.position]))
      for (const moved of dragged) {
        if (ownerOfResult(moved.id)) continue
        const found = current.nodes.find((candidate) => candidate.id === moved.id)
        if (!found) continue
        const before = positionOf(found, current.nodes.indexOf(found))
        if (
          Math.round(before.x) === Math.round(moved.position.x) &&
          Math.round(before.y) === Math.round(moved.position.y)
        )
          continue
        next.set(found.id, uiAt(withPending(found), moved.position))
      }
      for (const moved of dragged) {
        const ownerId = ownerOfResult(moved.id)
        if (!ownerId) continue
        const owner = current.nodes.find((candidate) => candidate.id === ownerId)
        if (!owner) continue
        const ownerAt =
          movedTo.get(ownerId) ??
          positionOf(owner, current.nodes.indexOf(owner))
        const offset = {
          x: Math.round(moved.position.x - ownerAt.x),
          y: Math.round(moved.position.y - ownerAt.y),
        }
        const before = keptResultOffset(owner)
        if (before && before.x === offset.x && before.y === offset.y) continue
        next.set(ownerId, uiWithResultOffset(withPending(owner), offset))
      }
      edit(
        [...next].map(([nodeId, ui]): PatchEdit => ({
          edit: 'set_ui',
          node_id: nodeId,
          ui,
        })),
      )
    },
    [edit, heldOf, inputUnder, store],
  )

  const connect = useCallback(
    (drawn: DrawnConnection) => {
      const current = store.getState().view?.patch
      if (!current) return
      // A result card stands for its transformer; nothing can be wired into a result.
      if (ownerOfResult(drawn.target)) return
      const source = wiringNodeOf(drawn.source)
      if (source === drawn.target) return
      // An input holds what a person put in it; it takes nothing from a wire.
      const target = current.nodes.find((node) => node.id === drawn.target)
      if (!target || heldOf(target)) return
      const id = freshId('w', (candidate) =>
        current.wires.some((wire) => wire.id === candidate),
      )
      edit([
        { edit: 'connect', wire: wireFor(current, { ...drawn, source }, id) },
      ])
    },
    [edit, heldOf, store],
  )

  const onConnect: OnConnect = useCallback(
    (connection) => {
      connected.current = true
      connect(connection)
    },
    [connect],
  )

  /** Where to draw the node list so it stays inside the canvas. */
  const placeList = useCallback((clientX: number, clientY: number): Point => {
    const bounds = wrapper.current?.getBoundingClientRect()
    const within = (value: number, room: number) =>
      Math.max(8, Math.min(value, Math.max(8, room)))
    return {
      x: within(clientX - (bounds?.left ?? 0), (bounds?.width ?? 0) - 300),
      y: within(clientY - (bounds?.top ?? 0), (bounds?.height ?? 0) - 380),
    }
  }, [])

  const onConnectEnd: OnConnectEnd = useCallback(
    (event, state: FinalConnectionState) => {
      const made = connected.current
      connected.current = false
      if (made || state.isValid || !state.fromNode) return
      const point = 'changedTouches' in event ? event.changedTouches[0]! : event
      const under = document.elementFromPoint(point.clientX, point.clientY)
      const onNode = under
        ?.closest('.react-flow__node')
        ?.getAttribute('data-id')
      const fromId = wiringNodeOf(state.fromNode.id)
      const fromHandle = state.fromHandle
      const current = store.getState().view?.patch
      if (!current) return
      const fromOutput = fromHandle.type !== 'target'
      if (onNode) {
        // Dropped on a node as a whole: let the node sort it out.
        if (fromOutput)
          connect({
            source: fromId,
            sourceHandle: fromHandle.id,
            target: onNode,
          })
        else
          connect({
            source: onNode,
            target: fromId,
            targetHandle: fromHandle.id,
          })
        return
      }
      const flowPoint = toFlow({
        x: point.clientX,
        y: point.clientY,
      })
      const at = placeList(point.clientX, point.clientY)
      if (fromOutput) {
        const from = current.nodes.find((node) => node.id === fromId)
        const takes = outputKinds(
          current,
          fromId,
          sourcePortOf(fromHandle.id),
          from ? specFor(from.op) : undefined,
        )
        setPalette({
          at,
          flow: flowPoint,
          takes,
          from: { source: fromId, sourceHandle: fromHandle.id, target: '' },
        })
      } else {
        setPalette({
          at,
          flow: flowPoint,
          into: { node: fromId, handle: fromHandle.id ?? '' },
        })
      }
    },
    [connect, placeList, specFor, store, toFlow],
  )

  /** A wire drawn on a tilted canvas, let go: as React Flow would end it. */
  const wireDrop = useCallback(
    (from: WireFrom, at: Point) => {
      const handle = document
        .elementsFromPoint(at.x, at.y)
        .map((element) => element.closest<HTMLElement>('.react-flow__handle'))
        .find((found): found is HTMLElement => Boolean(found))
      const nodeId = handle?.getAttribute('data-nodeid')
      if (handle && nodeId && nodeId !== from.nodeId) {
        const handleId = handle.getAttribute('data-handleid')
        const intoTarget = handle.classList.contains('target')
        if (from.type === 'source' && intoTarget)
          return connect({
            source: from.nodeId,
            sourceHandle: from.handleId,
            target: nodeId,
            targetHandle: handleId,
          })
        if (from.type === 'target' && !intoTarget)
          return connect({
            source: nodeId,
            sourceHandle: handleId,
            target: from.nodeId,
            targetHandle: from.handleId,
          })
      }
      onConnectEnd(
        new globalThis.MouseEvent('mouseup', { clientX: at.x, clientY: at.y }),
        {
          isValid: false,
          fromNode: { id: from.nodeId },
          fromHandle: { id: from.handleId, type: from.type },
        } as unknown as FinalConnectionState,
      )
    },
    [connect, onConnectEnd],
  )

  const addNode = useCallback(
    (spec: OperatorSpec, place: PaletteState) => {
      const current = store.getState().view?.patch
      if (!current) return
      const id = freshId('n', (candidate) =>
        current.nodes.some((node) => node.id === candidate),
      )
      const node: Node = {
        id,
        op: spec.id,
        ui: { x: Math.round(place.flow.x), y: Math.round(place.flow.y) },
      }
      const edits: Array<PatchEdit> = [{ edit: 'add_node', node }]
      const withNode = { ...current, nodes: [...current.nodes, node] }
      const wireId = freshId('w', (candidate) =>
        current.wires.some((wire) => wire.id === candidate),
      )
      // An input takes nothing from a wire, so a wire waiting for it is dropped.
      if (place.from && !heldField(spec))
        edits.push({
          edit: 'connect',
          wire: wireFor(withNode, { ...place.from, target: id }, wireId),
        })
      if (place.into)
        edits.push({
          edit: 'connect',
          wire: wireFor(
            withNode,
            {
              source: id,
              target: place.into.node,
              targetHandle: place.into.handle,
            },
            wireId,
          ),
        })
      if (heldField(spec)) askFocus(id)
      edit(edits)
      setPalette(undefined)
    },
    [edit, store],
  )

  const addHeld = useCallback(
    (items: Array<Item>, at: Point, options: { focus?: boolean; open?: boolean } = {}) => {
      const current = store.getState().view?.patch
      if (!current || (items.length === 0 && !options.focus)) return
      const id = freshId('n', (candidate) =>
        current.nodes.some((node) => node.id === candidate),
      )
      if (options.focus) askFocus(id)
      if (options.open) askOpen(id)
      edit([
        {
          edit: 'add_node',
          node: {
            id,
            op: INPUT_OPERATOR,
            ...(items.length
              ? { params: { items: items as unknown as JsonValue } }
              : {}),
            ui: { x: Math.round(at.x), y: Math.round(at.y) },
          },
        },
      ])
    },
    [edit, store],
  )

  // An object made from nothing: an input holding an empty part, opened on its features.
  const partStarts = (place: PaletteState) => {
    const input = catalog.find((spec) => spec.id === INPUT_OPERATOR)
    if (!input) return []
    return [
      {
        key: 'part',
        title: 'New object',
        spec: input,
        onPick: () => {
          addHeld([newPartItem()], place.flow, { open: true })
          setPalette(undefined)
        },
      },
    ]
  }

  const openPaletteAt = useCallback(
    (clientX: number, clientY: number) => {
      setPalette({
        at: placeList(clientX, clientY),
        flow: toFlow({ x: clientX, y: clientY }),
      })
    },
    [placeList, toFlow],
  )

  const focusSeqRef = useRef(0)

  const focusNodeById = useCallback(
    (nodeId: string) => {
      const seq = ++focusSeqRef.current
      const views = useScopedCanvasViews.getState()
      if (viewId) {
        if (views.views[viewId]?.outlineMode) {
          views.setOutlineMode(viewId, false)
        }
        views.setSelection(viewId, [nodeId])
        views.setFocusedNode(viewId, nodeId)
      }
      setOverlay((previous) => {
        const next: Record<string, Overlay> = {}
        for (const [id, known] of Object.entries(previous))
          next[id] = known.selected ? { ...known, selected: false } : known
        next[nodeId] = { ...next[nodeId], selected: true }
        return next
      })
      announceSelection(store, [nodeId])

      const alignViewport = (minZoom: number) => {
        const target = flow.getNode(nodeId)
        if (!target) return
        const rect = wrapper.current?.getBoundingClientRect()
        const winW = typeof window !== 'undefined' ? window.innerWidth : 1440
        const winH = typeof window !== 'undefined' ? window.innerHeight : 900
        const paneLeft = rect?.left ?? 0
        const paneTop = rect?.top ?? 0
        const rawW = rect && rect.width > 0 ? rect.width : winW
        const rawH = rect && rect.height > 0 ? rect.height : winH
        const paneWidth = Math.min(rawW, winW)
        const paneHeight = Math.min(rawH, winH)
        const visibleLeftInPane = Math.max(0, -paneLeft)
        const visibleRightInPane = Math.min(rawW, winW - paneLeft)
        const visibleWidth = Math.max(
          120,
          Math.min(paneWidth, visibleRightInPane - visibleLeftInPane),
        )
        const visibleTopInPane = Math.max(0, -paneTop)
        const visibleBottomInPane = Math.min(rawH, winH - paneTop)
        const visibleHeight = Math.max(
          120,
          Math.min(paneHeight, visibleBottomInPane - visibleTopInPane),
        )

        const toolbarEl = wrapper.current?.querySelector<HTMLElement>(
          '[data-slot="selection-toolbar"]',
        )
        const toolbarRect = toolbarEl?.getBoundingClientRect()
        const visiblePaneTopScreen = Math.max(0, paneTop)
        const measuredToolbarClearance =
          toolbarRect && toolbarRect.height > 0
            ? Math.ceil(toolbarRect.bottom - visiblePaneTopScreen) + 12
            : visibleWidth < 640
              ? 204
              : 52
        const topInset = Math.min(
          Math.floor(visibleHeight * 0.45),
          Math.max(52, measuredToolbarClearance),
        )

        const domEl = wrapper.current?.querySelector<HTMLElement>(
          `.react-flow__node[data-id="${CSS.escape(nodeId)}"]`,
        )
        const measuredW =
          domEl && domEl.offsetWidth > 0
            ? domEl.offsetWidth
            : (target.measured?.width ?? STEP_WIDTH)
        const measuredH =
          domEl && domEl.offsetHeight > 0
            ? domEl.offsetHeight
            : (target.measured?.height ?? NODE_HEIGHT)

        const nextViewport = computeFocusedViewport({
          nodePos: target.position,
          nodeSize: { width: measuredW, height: measuredH },
          paneRect: {
            left: paneLeft,
            top: paneTop,
            width: rawW,
            height: rawH,
          },
          viewportSize: { width: winW, height: winH },
          minZoom,
          topInset,
          bottomInset: 12,
        })
        void flow.setViewport(nextViewport, { duration: 0 })
        if (viewId) views.setViewport(viewId, nextViewport)
      }

      // Immediately jump into working zoom (>= 0.78) so expanded faces mount without delay.
      alignViewport(0.78)
      // Two-stage post-expansion alignment once expanded node dimensions are measured.
      requestAnimationFrame(() => {
        if (focusSeqRef.current !== seq) return
        alignViewport(0.75)
        requestAnimationFrame(() => {
          if (focusSeqRef.current !== seq) return
          alignViewport(0.75)
        })
      })
    },
    [flow, store, viewId],
  )

  const openInspectorById = useCallback(
    (nodeId: string) => {
      const views = useScopedCanvasViews.getState()
      if (viewId) {
        views.setSelection(viewId, [nodeId])
        views.setFocusedNode(viewId, nodeId)
      }
      setOverlay((previous) => {
        const next: Record<string, Overlay> = {}
        for (const [id, known] of Object.entries(previous))
          next[id] = known.selected ? { ...known, selected: false } : known
        next[nodeId] = { ...next[nodeId], selected: true }
        return next
      })
      announceSelection(store, [nodeId])
      setInspectorOpen(true)
    },
    [store, viewId],
  )

  useImperativeHandle(
    canvasHandle,
    () => ({
      openNodeList: () => {
        const bounds = wrapper.current?.getBoundingClientRect()
        const clientX = (bounds?.left ?? 0) + (bounds?.width ?? 600) / 2 - 144
        const clientY = (bounds?.top ?? 0) + (bounds?.height ?? 400) / 3
        // No pointer says where the node goes, so it goes where nothing is.
        const taken = flow.getNodes().map((drawn) => ({
          ...drawn.position,
          w: drawn.measured?.width ?? STEP_WIDTH,
          h: drawn.measured?.height ?? NODE_HEIGHT,
        }))
        setPalette({
          at: placeList(clientX, clientY),
          flow: clearBelow(
            toFlow({ x: clientX, y: clientY }),
            { w: STEP_WIDTH, h: NODE_HEIGHT },
            taken,
          ),
        })
      },
      toggleOutline: () => {
        const views = useScopedCanvasViews.getState()
        if (!viewId) return
        views.setOutlineMode(viewId, !views.views[viewId]?.outlineMode)
      },
      focusNode: focusNodeById,
      openInspector: openInspectorById,
    }),
    [flow, focusNodeById, openInspectorById, placeList, toFlow, viewId],
  )

  const addFilesAt = useCallback(
    async (files: Array<File>, at: Point) => {
      const items: Array<Item> = []
      for (const file of files) {
        try {
          // A CAD file becomes a part: CADrs's Part Studio imports it, and it is edited as one.
          items.push(isCadFile(file.name) ? await partItemFrom(file) : await upload(file))
        } catch (failure) {
          store.setState({
            error:
              failure instanceof Error
                ? failure.message
                : `Could not add ${file.name}`,
          })
        }
      }
      addHeld(items, at)
    },
    [addHeld, store],
  )

  /** Selected nodes of the canvas itself, and the transformers whose result card is selected. */
  const selection = useCallback(() => {
    const chosen = nodes.filter((node) => node.selected).map((node) => node.id)
    return {
      nodes: chosen.filter((id) => !ownerOfResult(id)),
      results: chosen.flatMap((id) => ownerOfResult(id) ?? []),
    }
  }, [nodes])

  // What is selected, for the chat box that sends from this canvas. A selected result
  // card speaks for the transformer that made it.
  useEffect(() => {
    const chosen = selection()
    announceSelection(store, [...new Set([...chosen.nodes, ...chosen.results])])
  }, [selection, store])

  const combinable = useMemo(() => {
    const chosen = nodes
      .filter((node) => node.selected && node.type === 'patch')
      .map((node) => node.id)
    return (patch?.nodes ?? [])
      .filter((node) => chosen.includes(node.id) && heldOf(node))
      .map((node) => node.id)
  }, [nodes, patch, heldOf])

  const actions = useMemo<CanvasActions>(
    () => ({
      addAfter: (nodeId) => {
        const current = store.getState().view?.patch
        const from = current?.nodes.find((node) => node.id === nodeId)
        if (!current || !from) return
        // Continue from the result card when the transformer has one on show.
        const anchor =
          wrapper.current?.querySelector(
            `.react-flow__node[data-id="${CSS.escape(resultIdFor(nodeId))}"]`,
          ) ??
          wrapper.current?.querySelector(
            `.react-flow__node[data-id="${CSS.escape(nodeId)}"]`,
          )
        const rect = anchor?.getBoundingClientRect()
        const edge = { x: rect?.right ?? 0, y: rect?.top ?? 0 }
        // Far enough along, in canvas units, that the new transformer's socket names fit in
        // the space between and do not sit on top of what it follows.
        const beside = toFlow(edge)
        setPalette({
          at: placeList(edge.x + 16, edge.y),
          flow: { x: beside.x + AFTER_GAP, y: beside.y },
          takes: outputKinds(current, nodeId, '', specFor(from.op)),
          from: { source: nodeId, target: '' },
        })
      },
      keep: (nodeId, items) => {
        const card = nodes.find((node) => node.id === resultIdFor(nodeId))
        const base = card ?? nodes.find((node) => node.id === nodeId)
        if (!base) return
        addHeld(structuredClone([...items]), {
          x: base.position.x,
          y: base.position.y + (base.measured?.height ?? 200) + 24,
        })
      },
      putResultAway: (nodeId) => {
        const state = store.getState()
        const node = state.view?.patch.nodes.find(
          (candidate) => candidate.id === nodeId,
        )
        if (!node) return
        // What the canvas knew about the card (that it was selected) goes with it.
        setOverlay(({ [resultIdFor(nodeId)]: _gone, ...rest }) => rest)
        edit([
          {
            edit: 'set_ui',
            node_id: nodeId,
            ui: uiPuttingResultAway(node),
          },
        ])
      },
      select: (nodeId) =>
        setOverlay((previous) => {
          const next: Record<string, Overlay> = {}
          for (const [id, known] of Object.entries(previous))
            next[id] = known.selected ? { ...known, selected: false } : known
          next[nodeId] = { ...next[nodeId], selected: true }
          return next
        }),
      showResult: (nodeId) => {
        const node = store
          .getState()
          .view?.patch.nodes.find((candidate) => candidate.id === nodeId)
        if (!node) return
        edit([{ edit: 'set_ui', node_id: nodeId, ui: uiShowingResult(node) }])
      },
      runAfter: (nodeId) => {
        const state = store.getState()
        const fed = new Set(
          (state.view?.patch.wires ?? [])
            .filter((wire) => wire.from.node === nodeId)
            .map((wire) => wire.to.node),
        )
        for (const next of fed)
          if (!hasRunGoing(state, next)) void state.run(next)
      },
      focusNode: focusNodeById,
      openInspector: openInspectorById,
    }),
    [
      addHeld,
      edit,
      focusNodeById,
      nodes,
      openInspectorById,
      placeList,
      specFor,
      store,
      toFlow,
    ],
  )

  const viewKey = world.viewKey
  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      if (viewKey(event)) return
      const action = keyAction(event.nativeEvent)
      if (!action) return
      const state = store.getState()
      const current = state.view?.patch
      if (!current) return
      const chosen = selection()
      switch (action) {
        case 'delete': {
          const edits: Array<PatchEdit> = [
            ...[...selectedEdges]
              .filter((wireId) =>
                current.wires.some(
                  (wire) =>
                    wire.id === wireId &&
                    !chosen.nodes.includes(wire.from.node) &&
                    !chosen.nodes.includes(wire.to.node),
                ),
              )
              .map((wireId): PatchEdit => ({
                edit: 'disconnect',
                wire_id: wireId,
              })),
            // Deleting a result card puts that result away; the transformer stays.
            ...chosen.results
              .filter((ownerId) => !chosen.nodes.includes(ownerId))
              .flatMap((ownerId): Array<PatchEdit> => {
                const owner = current.nodes.find((node) => node.id === ownerId)
                return owner
                  ? [
                      {
                        edit: 'set_ui',
                        node_id: ownerId,
                        ui: uiPuttingResultAway(owner),
                      },
                    ]
                  : []
              }),
            ...chosen.nodes.map((nodeId): PatchEdit => ({
              edit: 'remove_node',
              node_id: nodeId,
            })),
          ]
          if (edits.length === 0) return
          event.preventDefault()
          setSelectedEdges(new Set())
          edit(edits)
          // The node that had the keyboard is gone; keep the keyboard on the canvas so
          // the next key (undo, most likely) still means something.
          surface.current?.focus()
          return
        }
        case 'run': {
          // Inside a field, the node holding it is the one to run.
          const inField = (event.target as HTMLElement)
            .closest('[data-node-id]')
            ?.getAttribute('data-node-id')
          const targets = inField
            ? [inField]
            : [...chosen.nodes, ...chosen.results]
          if (targets.length === 0) return
          event.preventDefault()
          // Typing that has not been set down yet is set down first.
          if (document.activeElement instanceof HTMLElement && inField)
            document.activeElement.blur()
          for (const nodeId of targets) {
            const node = current.nodes.find(
              (candidate) => candidate.id === nodeId,
            )
            // An input does nothing itself: send it on to what it feeds.
            if (node && heldOf(node)) actions.runAfter(nodeId)
            else if (!hasRunGoing(state, nodeId)) void state.run(nodeId)
          }
          return
        }
        case 'undo':
          event.preventDefault()
          state.undo()
          return
        case 'redo':
          event.preventDefault()
          state.redo()
          return
        case 'duplicate': {
          if (chosen.nodes.length === 0) return
          event.preventDefault()
          const picked = current.nodes.filter((node) =>
            chosen.nodes.includes(node.id),
          )
          const inner = current.wires.filter(
            (wire) =>
              chosen.nodes.includes(wire.from.node) &&
              chosen.nodes.includes(wire.to.node),
          )
          edit(
            copyNodes(
              current,
              { nodes: picked, wires: inner },
              { x: 40, y: 40 },
            ),
          )
          return
        }
        case 'copy': {
          if (chosen.nodes.length === 0) return
          clipboard = {
            nodes: structuredClone(
              current.nodes.filter((node) => chosen.nodes.includes(node.id)),
            ),
            wires: structuredClone(
              current.wires.filter(
                (wire) =>
                  chosen.nodes.includes(wire.from.node) &&
                  chosen.nodes.includes(wire.to.node),
              ),
            ),
          }
          return
        }
        case 'paste':
          // Handled by the paste event, which also carries files and text.
          return
        case 'palette':
          event.preventDefault()
          openPaletteAt(pointer.current.x, pointer.current.y)
          return
        case 'bypass': {
          if (chosen.nodes.length === 0) return
          event.preventDefault()
          const picked = current.nodes.filter((node) =>
            chosen.nodes.includes(node.id),
          )
          const allOff = picked.every((node) => node.disabled === true)
          edit(
            picked.map((node): PatchEdit => ({
              edit: 'set_disabled',
              node_id: node.id,
              disabled: !allOff,
            })),
          )
          return
        }
      }
    },
    [
      actions,
      edit,
      heldOf,
      openPaletteAt,
      selectedEdges,
      selection,
      store,
      viewKey,
    ],
  )

  const onPaste = useCallback(
    (event: ClipboardEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement
      if (target.closest('input, textarea, [contenteditable="true"]')) return
      const center = toFlow(pointer.current)
      const files = [...event.clipboardData.files]
      if (files.length) {
        event.preventDefault()
        void addFilesAt(files, center)
        return
      }
      const pasted = itemForText(event.clipboardData.getData('text/plain'))
      if (pasted) {
        event.preventDefault()
        addHeld([pasted], center)
        return
      }
      const current = store.getState().view?.patch
      if (clipboard && current) {
        event.preventDefault()
        edit(copyNodes(current, clipboard, { x: 60, y: 60 }))
      }
    },
    [addFilesAt, addHeld, edit, store, toFlow],
  )

  const onDrop = useCallback(
    (event: DragEvent<HTMLElement>) => {
      const files = [...event.dataTransfer.files]
      const text =
        event.dataTransfer.getData('text/uri-list') ||
        event.dataTransfer.getData('text/plain')
      if (files.length === 0 && !text) return
      event.preventDefault()
      const at = toFlow({
        x: event.clientX,
        y: event.clientY,
      })
      if (files.length) return void addFilesAt(files, at)
      const dropped = itemForText(text)
      if (dropped) addHeld([dropped], at)
    },
    [addFilesAt, addHeld, toFlow],
  )

  const onSelectionChange: OnSelectionChangeFunc<
    CanvasFlowNode,
    PatchFlowEdge
  > = useCallback(({ edges: chosen }) => {
    setSelectedEdges((previous) => {
      const next = new Set(chosen.map((edge) => edge.id))
      if (
        next.size === previous.size &&
        [...next].every((id) => previous.has(id))
      )
        return previous
      return next
    })
  }, [])

  useLayoutEffect(() => {
    worldHandlers.current = { nodesChange: onNodesChange, dragStop: onNodeDragStop, wireDrop }
  }, [onNodesChange, onNodeDragStop, wireDrop])

  if (!patch || !patchId) return null

  return (
    <CanvasActionsContext.Provider value={actions}>
      <WorldViewContext.Provider value={viewId}>
      <div
        ref={surface}
        data-cdf-role-surface="graph"
        data-cdf-role="surface"
        data-cdf-profile={cdfProfile.profileId}
        data-cdf-profile-revision={cdfProfile.profileRevision}
        // Focusable so that a click on empty canvas, or deleting the node that had the
        // keyboard, leaves the keyboard with the canvas.
        tabIndex={-1}
        className="relative h-full w-full outline-none"
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        onPointerMove={(event) => {
          pointer.current = { x: event.clientX, y: event.clientY }
        }}
      >
        <SharedCanvasHost<CanvasFlowNode, PatchFlowEdge>
          canvasId={`patch:${patchId}`}
          canvasViewId={`patch-view:${patchId}`}
          title={title}
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onNodeDrag={onNodeDrag}
          onNodeDragStop={onNodeDragStop}
          onConnect={onConnect}
          onConnectEnd={onConnectEnd}
          isValidConnection={() => true}
          onBeforeDelete={async () => false}
          onSelectionChange={onSelectionChange}
          onDoubleClick={(event: MouseEvent<HTMLDivElement>) => {
            // Double-click empty canvas (including tilted 3D ground past .react-flow__pane)
            // opens the capability creation palette at that point.
            const target = event.target as HTMLElement
            if (
              target.classList.contains('react-flow__pane') ||
              target.classList.contains('react-flow')
            )
              openPaletteAt(event.clientX, event.clientY)
          }}
          onPaneClick={() => setPalette(undefined)}
          onDragOver={(event) => {
            if (
              event.dataTransfer.types.includes('Files') ||
              event.dataTransfer.types.includes('text/plain')
            )
              event.preventDefault()
          }}
          onDrop={onDrop}
          showHeader={false}
          {...world.flowProps}
          className="patch-network"
          background={NETWORK_GRID}
          // The surface offers the list view itself, out of the way of the canvas.
          showFloatingOutlineToggle={false}
          wrapperRef={wrapper}
          fitView={false}
          fitViewOptions={FIT}
          afterFlow={
            <>
              {palette && (
                <Palette
                  operators={catalog}
                  at={palette.at}
                  takes={palette.takes}
                  starts={partStarts(palette)}
                  onPick={(spec) => addNode(spec, palette)}
                  onClose={() => setPalette(undefined)}
                />
              )}
              {(() => {
                const chosen = selection()
                const selectedNodeIds = [
                  ...new Set([...chosen.nodes, ...chosen.results]),
                ]
                if (selectedNodeIds.length === 0) return null
                const singleId =
                  selectedNodeIds.length === 1 ? selectedNodeIds[0] : undefined
                return (
                  <>
                    <SelectionToolbar
                      selectedIds={selectedNodeIds}
                      inspectorOpen={inspectorOpen && Boolean(singleId)}
                      onToggleInspector={() => setInspectorOpen((prev) => !prev)}
                      onDuplicate={() => {
                        const current = store.getState().view?.patch
                        if (!current) return
                        const picked = current.nodes.filter((node) =>
                          selectedNodeIds.includes(node.id),
                        )
                        const inner = current.wires.filter(
                          (wire) =>
                            selectedNodeIds.includes(wire.from.node) &&
                            selectedNodeIds.includes(wire.to.node),
                        )
                        edit(
                          copyNodes(
                            current,
                            { nodes: picked, wires: inner },
                            { x: 40, y: 40 },
                          ),
                        )
                      }}
                      onBranchOutput={() => {
                        if (!singleId) return
                        const out = resultItems(status?.[singleId])
                        const items = out ? Object.values(out).flat() : []
                        if (items.length > 0) actions.keep(singleId, items)
                      }}
                      onCombineOrCompare={() => {
                        const current = store.getState().view?.patch
                        if (!current) return
                        if (combinable.length > 1) {
                          const combined = combineInputs(
                            current,
                            combinable,
                            heldOf,
                          )
                          if (combined) return edit(combined.edits)
                        }
                        if (selectedNodeIds.length >= 2) {
                          const takenNodes = new Set(
                            current.nodes.map((n) => n.id),
                          )
                          const takenWires = new Set(
                            current.wires.map((w) => w.id),
                          )
                          const cmpId = freshId('n', (c) => takenNodes.has(c))
                          const anchors = current.nodes.filter((n) =>
                            selectedNodeIds.includes(n.id),
                          )
                          const maxX = Math.max(
                            ...anchors.map((n, i) => positionOf(n, i).x),
                          )
                          const avgY =
                            anchors.reduce(
                              (sum, n, i) => sum + positionOf(n, i).y,
                              0,
                            ) / anchors.length
                          const wireEdits: Array<PatchEdit> = anchors.map(
                            (n, idx) => {
                              const wId = freshId('w', (c) => takenWires.has(c))
                              takenWires.add(wId)
                              return {
                                edit: 'connect',
                                wire: {
                                  id: wId,
                                  from: { node: n.id },
                                  to: { node: cmpId, port: 'items' },
                                  order: idx,
                                },
                              }
                            },
                          )
                          edit([
                            {
                              edit: 'add_node',
                              node: {
                                id: cmpId,
                                op: 'compare',
                                params: { selected: 0, view: 'slider' },
                                ui: {
                                  x: Math.round(maxX + 340),
                                  y: Math.round(avgY),
                                },
                              },
                            },
                            ...wireEdits,
                          ])
                        }
                      }}
                    />
                    {inspectorOpen && singleId && (
                      <BlockInspector
                        nodeId={singleId}
                        onClose={() => setInspectorOpen(false)}
                      />
                    )}
                  </>
                )
              })()}
              {error && (
                <div
                  role="status"
                  className="absolute bottom-3 left-1/2 z-40 flex max-w-md -translate-x-1/2 items-center gap-2 rounded-md border border-separator bg-raised/95 px-3 py-1.5 text-xs text-ink shadow-md"
                >
                  <span className="min-w-0 flex-1">{error}</span>
                  <button
                    type="button"
                    onClick={() => store.getState().clearError()}
                    className="shrink-0 rounded px-1 text-ink-muted hover:bg-hover hover:text-ink"
                  >
                    Dismiss
                  </button>
                </div>
              )}
              {patch.nodes.length === 0 && !palette && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <p className="max-w-xs rounded-md bg-raised/80 px-3 py-2 text-center text-sm text-ink-muted">
                    Double-click to add a block, or drop or paste media. Then
                    drag a wire from any block to continue.
                  </p>
                </div>
              )}
            </>
          }
        >
          <WorldViewControls camera={world.camera} onView={world.showView} />
        </SharedCanvasHost>
        {world.draft && <WireDraftLine draft={world.draft} />}
      </div>
      </WorldViewContext.Provider>
    </CanvasActionsContext.Provider>
  )
}

/** A canvas over one store. The store is the caller's: it decides the transport. */
export function PatchCanvas({
  store,
  title,
  handle,
}: {
  store: PatchStore
  title?: string
  handle?: Ref<PatchCanvasHandle>
}) {
  const viewTitle = useStore(
    store,
    (state) => state.view?.patch.title || 'Untitled canvas',
  )
  return (
    <PatchStoreContext.Provider value={store}>
      <ProgramRunFollowers />
      <SharedCanvasProvider>
        <Canvas store={store} title={title ?? viewTitle} handle={handle} />
      </SharedCanvasProvider>
    </PatchStoreContext.Provider>
  )
}
