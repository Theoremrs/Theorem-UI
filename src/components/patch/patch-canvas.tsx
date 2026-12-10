// SOURCING: @xyflow/react (controlled nodes/edges, connection end state,
// screenToFlowPosition) mounted through the shared canvas host (SharedCanvasHost:
// scoped viewport, outline view, editor focus handoff), over the patch store.
// Wiring is never refused; every gesture becomes PatchEdits, one undo step each.
import { applyNodeChanges, useReactFlow } from '@xyflow/react'
import type {
  FinalConnectionState,
  NodeChange,
  OnConnect,
  OnConnectEnd,
  OnSelectionChangeFunc,
} from '@xyflow/react'
import { useCallback, useMemo, useRef, useState } from 'react'
import type {
  ClipboardEvent,
  DragEvent,
  KeyboardEvent,
  MouseEvent,
} from 'react'
import {
  SharedCanvasHost,
  SharedCanvasProvider,
} from '@/components/canvas-host/shared-canvas-host'
import { upload } from '@/lib/patch/assets'
import {
  outputKinds,
  sourceHandleOf,
  sourcePortOf,
  targetHandleOf,
  wireFor,
} from '@/lib/patch/connect'
import type { DrawnConnection } from '@/lib/patch/connect'
import { freshId } from '@/lib/patch/edit'
import { kindForUrl, looksLikeUrl } from '@/lib/patch/kinds'
import { PatchStoreContext, usePatch } from '@/lib/patch/store'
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
import { keyAction } from './keyboard'
import { Palette } from './palette'
import { PatchEdge } from './patch-edge'
import type { PatchFlowEdge } from './patch-edge'
import { PatchNode } from './patch-node'
import type { PatchFlowNode } from './patch-node'

/** The operator that holds whatever is dropped or pasted on the canvas. */
export const INPUT_OPERATOR = 'input'

const nodeTypes = { patch: PatchNode }
const edgeTypes = { patch: PatchEdge }

type Point = { x: number; y: number }

export function positionOf(node: Node, index: number): Point {
  const ui = node.ui
  if (
    ui &&
    typeof ui === 'object' &&
    !Array.isArray(ui) &&
    typeof ui.x === 'number' &&
    typeof ui.y === 'number'
  )
    return { x: ui.x, y: ui.y }
  return { x: 40 + (index % 4) * 300, y: 40 + Math.floor(index / 4) * 280 }
}

const uiAt = (node: Node, at: Point): JsonValue => ({
  ...(node.ui && typeof node.ui === 'object' && !Array.isArray(node.ui)
    ? node.ui
    : {}),
  x: Math.round(at.x),
  y: Math.round(at.y),
})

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

function Canvas({ store, title }: { store: PatchStore; title: string }) {
  const flow = useReactFlow<PatchFlowNode, PatchFlowEdge>()
  const wrapper = useRef<HTMLElement | null>(null)
  const patch = usePatch((state) => state.view?.patch)
  const patchId = usePatch((state) => state.patchId)
  const catalog = usePatch((state) => state.catalog)
  const error = usePatch((state) => state.error)
  // What only the canvas knows about a node: selection, measured size, a drag in progress.
  const [overlay, setOverlay] = useState<
    Record<string, Partial<PatchFlowNode>>
  >({})
  const [selectedEdges, setSelectedEdges] = useState<Set<string>>(new Set())
  const [palette, setPalette] = useState<PaletteState>()
  const connected = useRef(false)
  const pointer = useRef<Point>({ x: 120, y: 120 })

  const specFor = useCallback(
    (op: string) => store.getState().specFor(op),
    [store],
  )

  const nodes = useMemo<Array<PatchFlowNode>>(
    () =>
      (patch?.nodes ?? []).map((node, index) => {
        const extra = overlay[node.id]
        return {
          ...extra,
          id: node.id,
          type: 'patch',
          // A node being dragged follows the pointer; otherwise the patch says where it is.
          position:
            extra?.dragging && extra.position
              ? extra.position
              : positionOf(node, index),
          data: {
            nodeId: node.id,
            label: node.label || specFor(node.op)?.title || node.op,
          },
        }
      }),
    [patch, overlay, specFor],
  )

  const edges = useMemo<Array<PatchFlowEdge>>(
    () =>
      (patch?.wires ?? []).map((wire) => {
        const from = patch?.nodes.find((node) => node.id === wire.from.node)
        const to = patch?.nodes.find((node) => node.id === wire.to.node)
        return {
          id: wire.id,
          type: 'patch',
          source: wire.from.node,
          target: wire.to.node,
          sourceHandle: sourceHandleOf(
            wire,
            from ? specFor(from.op) : undefined,
          ),
          targetHandle: targetHandleOf(wire, to ? specFor(to.op) : undefined),
          selected: selectedEdges.has(wire.id),
          data: { wireId: wire.id, targetId: wire.to.node },
        }
      }),
    [patch, specFor, selectedEdges],
  )

  const edit = useCallback(
    (edits: Array<PatchEdit>) => store.getState().edit(edits),
    [store],
  )

  const onNodesChange = useCallback(
    (changes: Array<NodeChange<PatchFlowNode>>) => {
      // Removal goes through the keyboard handler, as one undoable edit.
      const next = applyNodeChanges(
        changes.filter((change) => change.type !== 'remove'),
        nodes,
      )
      setOverlay(
        Object.fromEntries(
          next.map((node) => [
            node.id,
            {
              selected: node.selected,
              dragging: node.dragging,
              measured: node.measured,
              position: node.position,
            },
          ]),
        ),
      )
    },
    [nodes],
  )

  const onNodeDragStop = useCallback(
    (_: unknown, __: PatchFlowNode, dragged: Array<PatchFlowNode>) => {
      const current = store.getState().view?.patch
      if (!current) return
      const edits: Array<PatchEdit> = []
      for (const moved of dragged) {
        const node = current.nodes.find(
          (candidate) => candidate.id === moved.id,
        )
        if (!node) continue
        const before = positionOf(node, current.nodes.indexOf(node))
        if (
          Math.round(before.x) === Math.round(moved.position.x) &&
          Math.round(before.y) === Math.round(moved.position.y)
        )
          continue
        edits.push({
          edit: 'set_ui',
          node_id: node.id,
          ui: uiAt(node, moved.position),
        })
      }
      edit(edits)
    },
    [edit, store],
  )

  const connect = useCallback(
    (drawn: DrawnConnection) => {
      const current = store.getState().view?.patch
      if (!current) return
      const id = freshId('w', (candidate) =>
        current.wires.some((wire) => wire.id === candidate),
      )
      edit([{ edit: 'connect', wire: wireFor(current, drawn, id) }])
    },
    [edit, store],
  )

  const onConnect: OnConnect = useCallback(
    (connection) => {
      connected.current = true
      connect(connection)
    },
    [connect],
  )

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
      const fromId = state.fromNode.id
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
      const bounds = wrapper.current?.getBoundingClientRect()
      const flowPoint = flow.screenToFlowPosition({
        x: point.clientX,
        y: point.clientY,
      })
      const at = {
        x: point.clientX - (bounds?.left ?? 0),
        y: point.clientY - (bounds?.top ?? 0),
      }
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
    [connect, flow, specFor, store],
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
      if (place.from)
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
      edit(edits)
      setPalette(undefined)
    },
    [edit, store],
  )

  const openPaletteAt = useCallback(
    (clientX: number, clientY: number) => {
      const bounds = wrapper.current?.getBoundingClientRect()
      setPalette({
        at: {
          x: clientX - (bounds?.left ?? 0),
          y: clientY - (bounds?.top ?? 0),
        },
        flow: flow.screenToFlowPosition({ x: clientX, y: clientY }),
      })
    },
    [flow],
  )

  const selectedIds = useCallback(
    () => nodes.filter((node) => node.selected).map((node) => node.id),
    [nodes],
  )

  const addHeld = useCallback(
    (items: Array<Item>, at: Point) => {
      const current = store.getState().view?.patch
      if (!current || items.length === 0) return
      const id = freshId('n', (candidate) =>
        current.nodes.some((node) => node.id === candidate),
      )
      edit([
        {
          edit: 'add_node',
          node: {
            id,
            op: INPUT_OPERATOR,
            params: { items: items as unknown as JsonValue },
            ui: { x: Math.round(at.x), y: Math.round(at.y) },
          },
        },
      ])
    },
    [edit, store],
  )

  const addFilesAt = useCallback(
    async (files: Array<File>, at: Point) => {
      const items: Array<Item> = []
      for (const file of files) {
        try {
          items.push(await upload(file))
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

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      const action = keyAction(event.nativeEvent)
      if (!action) return
      const state = store.getState()
      const current = state.view?.patch
      if (!current) return
      const chosen = selectedIds()
      switch (action) {
        case 'delete': {
          const edits: Array<PatchEdit> = [
            ...[...selectedEdges]
              .filter((wireId) =>
                current.wires.some(
                  (wire) =>
                    wire.id === wireId &&
                    !chosen.includes(wire.from.node) &&
                    !chosen.includes(wire.to.node),
                ),
              )
              .map((wireId): PatchEdit => ({
                edit: 'disconnect',
                wire_id: wireId,
              })),
            ...chosen.map((nodeId): PatchEdit => ({
              edit: 'remove_node',
              node_id: nodeId,
            })),
          ]
          if (edits.length === 0) return
          event.preventDefault()
          setSelectedEdges(new Set())
          edit(edits)
          return
        }
        case 'run': {
          // Inside a field, the node holding it is the one to run.
          const inField = (event.target as HTMLElement)
            .closest('[data-node-id]')
            ?.getAttribute('data-node-id')
          const targets = inField ? [inField] : chosen
          if (targets.length === 0) return
          event.preventDefault()
          for (const nodeId of targets) void state.run(nodeId)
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
          if (chosen.length === 0) return
          event.preventDefault()
          const picked = current.nodes.filter((node) =>
            chosen.includes(node.id),
          )
          const inner = current.wires.filter(
            (wire) =>
              chosen.includes(wire.from.node) && chosen.includes(wire.to.node),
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
          if (chosen.length === 0) return
          clipboard = {
            nodes: structuredClone(
              current.nodes.filter((node) => chosen.includes(node.id)),
            ),
            wires: structuredClone(
              current.wires.filter(
                (wire) =>
                  chosen.includes(wire.from.node) &&
                  chosen.includes(wire.to.node),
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
      }
    },
    [edit, openPaletteAt, selectedEdges, selectedIds, store],
  )

  const onPaste = useCallback(
    (event: ClipboardEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement
      if (target.closest('input, textarea, [contenteditable="true"]')) return
      const center = flow.screenToFlowPosition(pointer.current)
      const files = [...event.clipboardData.files]
      if (files.length) {
        event.preventDefault()
        void addFilesAt(files, center)
        return
      }
      const text = event.clipboardData.getData('text/plain')
      if (text.trim()) {
        event.preventDefault()
        addHeld(
          [
            looksLikeUrl(text)
              ? {
                  kind: kindForUrl(text.trim()),
                  body: { at: 'ref', uri: text.trim() },
                }
              : { kind: 'text/plain', body: { at: 'inline', value: text } },
          ],
          center,
        )
        return
      }
      const current = store.getState().view?.patch
      if (clipboard && current) {
        event.preventDefault()
        edit(copyNodes(current, clipboard, { x: 60, y: 60 }))
      }
    },
    [addFilesAt, addHeld, edit, flow, store],
  )

  const onDrop = useCallback(
    (event: DragEvent<HTMLElement>) => {
      const files = [...event.dataTransfer.files]
      const text =
        event.dataTransfer.getData('text/uri-list') ||
        event.dataTransfer.getData('text/plain')
      if (files.length === 0 && !text) return
      event.preventDefault()
      const at = flow.screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      })
      if (files.length) void addFilesAt(files, at)
      else
        addHeld(
          [
            looksLikeUrl(text)
              ? {
                  kind: kindForUrl(text.trim()),
                  body: { at: 'ref', uri: text.trim() },
                }
              : { kind: 'text/plain', body: { at: 'inline', value: text } },
          ],
          at,
        )
    },
    [addFilesAt, addHeld, flow],
  )

  const onSelectionChange: OnSelectionChangeFunc<PatchFlowNode, PatchFlowEdge> =
    useCallback(({ edges: chosen }) => {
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

  if (!patch || !patchId) return null

  return (
    <div
      className="relative h-full w-full"
      onPaste={onPaste}
      onPointerMove={(event) => {
        pointer.current = { x: event.clientX, y: event.clientY }
      }}
    >
      <SharedCanvasHost<PatchFlowNode, PatchFlowEdge>
        canvasId={`patch:${patchId}`}
        canvasViewId={`patch-view:${patchId}`}
        title={title}
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onNodeDragStop={onNodeDragStop}
        onConnect={onConnect}
        onConnectEnd={onConnectEnd}
        isValidConnection={() => true}
        onBeforeDelete={async () => false}
        onSelectionChange={onSelectionChange}
        onDoubleClick={(event: MouseEvent<HTMLDivElement>) => {
          if (
            (event.target as HTMLElement).classList.contains('react-flow__pane')
          )
            openPaletteAt(event.clientX, event.clientY)
        }}
        onPaneClick={() => setPalette(undefined)}
        onKeyDown={onKeyDown}
        onDragOver={(event) => {
          if (
            event.dataTransfer.types.includes('Files') ||
            event.dataTransfer.types.includes('text/plain')
          )
            event.preventDefault()
        }}
        onDrop={onDrop}
        showHeader={false}
        wrapperRef={wrapper}
        fitViewOptions={{ padding: 0.2, maxZoom: 1 }}
        afterFlow={
          <>
            {palette && (
              <Palette
                operators={catalog}
                at={palette.at}
                takes={palette.takes}
                onPick={(spec) => addNode(spec, palette)}
                onClose={() => setPalette(undefined)}
              />
            )}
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
                <p className="rounded-md bg-raised/80 px-3 py-2 text-sm text-ink-muted">
                  Drop or paste anything here, or double-click to add a node
                </p>
              </div>
            )}
          </>
        }
      />
    </div>
  )
}

/** A canvas over one store. The store is the caller's: it decides the transport. */
export function PatchCanvas({
  store,
  title,
}: {
  store: PatchStore
  title?: string
}) {
  const viewTitle = useStore(
    store,
    (state) => state.view?.patch.title || 'Untitled canvas',
  )
  return (
    <PatchStoreContext.Provider value={store}>
      <SharedCanvasProvider>
        <Canvas store={store} title={title ?? viewTitle} />
      </SharedCanvasProvider>
    </PatchStoreContext.Provider>
  )
}
