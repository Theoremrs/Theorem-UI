// SOURCING: @xyflow/react (the canvas, TouchDesigner architectural grid Background,
// ComfyUI bottom-right MiniMap, Controls, connection lifecycle) over SharedCanvasHost.
// Connection law stays with Theorem: verdicts come from validate_edge, and only
// `compatible` shows as a valid drop.
import {
  Background,
  BackgroundVariant,
  ConnectionLineType,
  ControlButton,
  Controls,
  MiniMap,
  Panel,
  useNodesInitialized,
  useReactFlow,
  useStore,
  useStoreApi,
} from '@xyflow/react'
import { Map as MapIcon, X } from 'lucide-react'
import { SharedCanvasHost } from '@/components/canvas-host/shared-canvas-host'
import '@xyflow/react/dist/style.css'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import type { ReactNode } from 'react'
import { useTheme } from 'next-themes'
import type {
  Connection,
  Edge,
  EdgeChange,
  EdgeTypes,
  FinalConnectionState,
  FitViewOptions,
  HandleType,
  NodeChange,
  NodeTypes,
  OnBeforeDelete,
  OnConnectEnd,
  OnConnectStartParams,
  OnNodeDrag,
} from '@xyflow/react'
import { Icon } from '@/components/icons'
import { linkBlock, useBlockPickers } from '@/components/notes/kinds/pickers'
import type { PickedBlock } from '@/components/notes/kinds/pickers'
import { useFloatingComposerInset } from '@/components/shell/composer-float'
import { useScopedCanvasViews } from '@/lib/canvas/scoped-views'
import { freeSpot } from '@/lib/free-spot'
import type { EdgeVerdict } from '@/lib/program/api'
import { validateEdge } from '@/lib/program/api'
import {
  ghostFlow,
  insertWaypoint,
  portOfHandle,
  relayoutProgram,
  toCanvasNodes,
  toFlowEdges,
} from '@/lib/program/flow'
import type { CanvasFlowNode, ProgramNodeData } from '@/lib/program/flow'
import {
  insertImageNode,
  spliceExisting,
  useProgramDoc,
} from '@/lib/program/store'
import { createTrackerClient } from '@/lib/tracker/api'
import { describeError } from '@/lib/theorem/client'
import {
  ConnectionToasts,
  describeMismatch,
  handleElement,
  refuseAt,
} from './connection-toast'
import { DeleteConfirm, useDeleteConfirm } from './delete-confirm'
import { Palette, usePalette } from './palette'
import { GroupNodeView, NoteNodeView, usePlaceNote } from './program-annotations'
import { ProgramEdgeView } from './program-edge'
import { ProgramNodeView, SchemaNodeView } from './program-node'
import { ProposalReview } from './proposal-review'
import { SelectionBar } from './selection-bar'
import { StartPanel } from './start-panel'
import { useWorkbenchUi } from './workbench-ui'

const nodeTypes: NodeTypes = {
  program: ProgramNodeView,
  schema: SchemaNodeView,
  note: NoteNodeView,
  programGroup: GroupNodeView,
}
const edgeTypes: EdgeTypes = { program: ProgramEdgeView }

/** Frames the program above the floating composer and workbench dock, at no more than full size. */
const FRAME = {
  padding: { top: '56px', right: '40px', bottom: '156px', left: '40px' },
  maxZoom: 1,
} satisfies FitViewOptions

const pairKey = (connection: {
  source: string | null
  sourceHandle?: string | null
  target: string | null
  targetHandle?: string | null
}) =>
  `${connection.source}/${portOfHandle(connection.sourceHandle)}>${connection.target}/${portOfHandle(connection.targetHandle)}`

const edgeFor = (connection: Connection) => ({
  id: `${connection.source}-${connection.target}-${crypto.randomUUID().slice(0, 8)}`,
  from_node: connection.source,
  from_port: portOfHandle(connection.sourceHandle),
  to_node: connection.target,
  to_port: portOfHandle(connection.targetHandle),
})

const BLOCK_SIZES: Record<
  PickedBlock['shape'],
  { width: number; height: number }
> = {
  image: { width: 340, height: 260 },
  video: { width: 380, height: 240 },
  audio: { width: 360, height: 132 },
  pdf: { width: 400, height: 420 },
  file: { width: 320, height: 112 },
  link: { width: 280, height: 96 },
  object: { width: 420, height: 320 },
}

function isEditableFocusTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return Boolean(
    target.closest(
      'input, textarea, select, [contenteditable="true"], [contenteditable=""], .cm-editor, .milkdown, [role="textbox"]',
    ),
  )
}

function Flow({
  extras,
  children,
}: {
  extras: Record<string, Partial<ProgramNodeData>>
  children?: ReactNode
}) {
  const { resolvedTheme } = useTheme()
  const program = useProgramDoc((doc) => doc.program)!
  const programNodeId = useProgramDoc((doc) => doc.nodeId)
  const positions = useProgramDoc((doc) => doc.positions)
  const liveness = useProgramDoc((doc) => doc.liveness)
  const layout = useProgramDoc((doc) => doc.layout)
  const selection = useProgramDoc((doc) => doc.selection)
  const sizes = useProgramDoc((doc) => doc.sizes)
  const proposal = useProgramDoc((doc) => doc.proposal)
  const proposalPlaces = useProgramDoc((doc) => doc.proposalPlaces)
  const flow = useReactFlow()
  const storeApi = useStoreApi()
  const composerInset = useFloatingComposerInset(14)
  const minimapOpen = useWorkbenchUi((s) => s.minimapOpen)
  const toggleMinimap = useWorkbenchUi((s) => s.toggleMinimap)
  const setMinimapOpen = useWorkbenchUi((s) => s.setMinimapOpen)
  const pendingBlockPick = useWorkbenchUi((s) => s.pendingBlockPick)
  const clearBlockPick = useWorkbenchUi((s) => s.clearBlockPick)
  const wrapperRef = useRef<HTMLElement>(null)
  const pendingPickAtRef = useRef<{ x: number; y: number } | undefined>(undefined)
  const mediaClient = useMemo(() => createTrackerClient(), [])

  const freeSpotFor = useCallback(
    (size: { width: number; height: number }, at?: { x: number; y: number }) => {
      if (at) return at
      const pane = storeApi.getState().domNode?.getBoundingClientRect()
      const defaultCenter = pane
        ? flow.screenToFlowPosition({
            x: pane.left + pane.width / 2,
            y: pane.top + pane.height / 2,
          })
        : { x: 120, y: 120 }
      const existing = flow.getNodes().map((n) => ({
        ...n.position,
        width: n.measured?.width ?? 256,
        height: n.measured?.height ?? 140,
      }))
      return freeSpot(
        {
          x: defaultCenter.x - size.width / 2,
          y: defaultCenter.y - size.height / 2,
        },
        existing,
        size,
      )
    },
    [flow, storeApi],
  )

  const uploadImageAsNode = useCallback(
    async (file: File, at?: { x: number; y: number }) => {
      try {
        const uploaded = await mediaClient.uploadMediaAsset(file, {
          filename: file.name,
        })
        const spot = freeSpotFor({ width: 280, height: 260 }, at)
        insertImageNode(uploaded.asset.assetId, spot)
      } catch (err) {
        refuseAt(null, describeError(err))
      }
    },
    [mediaClient, freeSpotFor],
  )

  // A picked document, link or file is a new page note, written first so the canvas points at a real one.
  const notePlacer = usePlaceNote((error) => refuseAt(null, describeError(error)))
  const placePickedBlock = useCallback(
    (picked: PickedBlock, at?: { x: number; y: number }) => {
      const targetAt = at ?? pendingPickAtRef.current
      pendingPickAtRef.current = undefined
      // Images placed onto a canvas become first-class connectable `Image` nodes
      // with an Asset output handle (never dead unconnectable document cards).
      if (picked.shape === 'image') {
        const assetMatch = picked.markdown.match(
          /\/api\/media\/v1\/assets\/([^)\s"'`]+)/,
        )
        if (assetMatch?.[1]) {
          const assetId = decodeURIComponent(assetMatch[1])
          const spot = freeSpotFor({ width: 280, height: 260 }, targetAt)
          insertImageNode(assetId, spot)
          return
        }
        // Promote `/api/chat/v1/uploads/{uploadId}/content` picker uploads into durable media assets.
        const uploadMatch = picked.markdown.match(
          /\/api\/chat\/v1\/uploads\/([^/)\s"'`]+)\/content/,
        )
        if (uploadMatch?.[1]) {
          const uploadId = decodeURIComponent(uploadMatch[1])
          const spot = freeSpotFor({ width: 280, height: 260 }, targetAt)
          void fetch(
            `/api/chat/v1/uploads/${encodeURIComponent(uploadId)}/content`,
            { credentials: 'include' },
          )
            .then(async (res) => {
              if (!res.ok) throw new Error(`Upload read failed (${res.status})`)
              const blob = await res.blob()
              const file = new File([blob], picked.title || 'image.png', {
                type: blob.type || 'image/png',
              })
              const uploaded = await mediaClient.uploadMediaAsset(file, {
                filename: file.name,
              })
              insertImageNode(uploaded.asset.assetId, spot)
            })
            .catch((err: unknown) => refuseAt(null, describeError(err)))
          return
        }
      }
      const size = (BLOCK_SIZES as Partial<Record<string, { width: number; height: number }>>)[picked.shape] ?? { width: 340, height: 240 }
      const spot = freeSpotFor(size, targetAt)
      void notePlacer.place(picked.markdown, {
        x: spot.x,
        y: spot.y,
        width: size.width,
        height: size.height,
      })
    },
    [freeSpotFor, notePlacer],
  )

  const pickers = useBlockPickers<{ x: number; y: number }>({
    onPicked: placePickedBlock,
  })

  // Handle Object / Document / Artifact / Media picker requests triggered from Palette or StartPanel.
  const seenPickNonce = useRef(0)
  useEffect(() => {
    if (!pendingBlockPick || pendingBlockPick.nonce === seenPickNonce.current) {
      return
    }
    seenPickNonce.current = pendingBlockPick.nonce
    pendingPickAtRef.current = pendingBlockPick.at
    pickers.request(pendingBlockPick.request)
    clearBlockPick()
  }, [pendingBlockPick, pickers, clearBlockPick])

  // Paste files, URLs, or text directly onto the unified canvas when not typing inside an editor.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target
      if (isEditableFocusTarget(target)) return
      if (
        target instanceof Element &&
        target !== document.body &&
        !wrapperRef.current?.contains(target)
      ) {
        return
      }
      const data = event.clipboardData
      const files = [...(data?.files ?? [])]
      const text = data?.getData('text/plain').trim()
      if (files.length) {
        const imageFiles = files.filter(
          (f) =>
            f.type.startsWith('image/') ||
            /\.(png|jpe?g|webp|gif|avif|bmp|svg|ico|tiff?|heic|heif)$/i.test(
              f.name,
            ),
        )
        const otherFiles = files.filter((f) => !imageFiles.includes(f))
        imageFiles.forEach((file) => void uploadImageAsNode(file))
        if (otherFiles.length) void pickers.uploadFiles(otherFiles)
      } else if (text && /^https?:\/\/\S+$/i.test(text)) {
        placePickedBlock(linkBlock(text))
      } else if (text) {
        placePickedBlock({
          title: 'Note',
          markdown: text,
          shape: 'file',
        })
      } else {
        return
      }
      event.preventDefault()
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [pickers, placePickedBlock, uploadImageAsNode])
  // The fitView prop resolves on the first node measured, which frames that one node.
  const measured = useNodesInitialized()
  const width = useStore((state) => state.width)
  const canvasId = programNodeId ?? `program:${program.name}`
  const canvasViewId = `program-view:${canvasId}`
  const savedViewport = useScopedCanvasViews.getState().views[canvasViewId]?.viewport
  const framedAt = useRef(0)
  const moved = useRef(savedViewport !== undefined)
  useEffect(() => {
    if (!measured || moved.current || framedAt.current === width) return
    framedAt.current = width
    void flow.fitView(FRAME)
  }, [measured, width, flow])
  const openPalette = usePalette((palette) => palette.openAt)

  const openCenteredPalette = useCallback(() => {
    const pane = storeApi.getState().domNode?.getBoundingClientRect()
    const screen = pane
      ? { x: pane.left + pane.width / 2, y: pane.top + pane.height / 2 }
      : { x: window.innerWidth / 2, y: window.innerHeight / 2 }
    openPalette(flow.screenToFlowPosition(screen), screen)
  }, [flow, openPalette, storeApi])

  // Keyboard shortcuts strictly yielding to editable controls, composer, and menus.
  // Mirrors ComfyUI muscle memory: Tab / Shift+A (add), B (bypass), M (mute),
  // Mod+D (duplicate), Mod+Enter (run), I (inspector), Alt+M (minimap).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isEditableFocusTarget(event.target)) return

      const target = event.target instanceof Element ? event.target : null
      if (
        target?.closest(
          '[role="dialog"], [role="menu"], [role="listbox"], [cmdk-root]',
        )
      ) {
        return
      }

      const mod = event.metaKey || event.ctrlKey

      // Mod+Enter -> Run canvas (ComfyUI universal run shortcut)
      if (mod && event.key === 'Enter') {
        const doc = useProgramDoc.getState()
        if (doc.program && doc.program.nodes.length > 0) {
          event.preventDefault()
          useWorkbenchUi.getState().requestRun()
        }
        return
      }

      // Mod+D -> Duplicate selected nodes
      if (mod && (event.key === 'd' || event.key === 'D')) {
        const doc = useProgramDoc.getState()
        const selectedNodeIds = doc.selection.filter((id) =>
          doc.program?.nodes.some((n) => n.id === id),
        )
        if (selectedNodeIds.length > 0) {
          event.preventDefault()
          doc.duplicateNodes(selectedNodeIds)
        }
        return
      }

      // Alt+M -> Toggle MiniMap (ComfyUI)
      if (event.altKey && !mod && (event.key === 'm' || event.key === 'M')) {
        event.preventDefault()
        useWorkbenchUi.getState().toggleMinimap()
        return
      }

      // B / Mod+B -> Toggle Bypass on selected nodes (ComfyUI)
      if (!event.altKey && (event.key === 'b' || event.key === 'B')) {
        const doc = useProgramDoc.getState()
        const selectedNodes =
          doc.program?.nodes.filter((n) => doc.selection.includes(n.id)) ?? []
        if (selectedNodes.length > 0) {
          event.preventDefault()
          const next = !selectedNodes.every((n) => n.bypassed)
          for (const n of selectedNodes) doc.patchNode(n.id, { bypassed: next })
        }
        return
      }

      // M / Mod+M -> Toggle Mute on selected nodes (ComfyUI)
      if (!event.altKey && (event.key === 'm' || event.key === 'M')) {
        const doc = useProgramDoc.getState()
        const selectedNodes =
          doc.program?.nodes.filter((n) => doc.selection.includes(n.id)) ?? []
        if (selectedNodes.length > 0) {
          event.preventDefault()
          const next = !selectedNodes.every((n) => n.muted)
          for (const n of selectedNodes) doc.patchNode(n.id, { muted: next })
        }
        return
      }

      if (mod || event.altKey) return

      // TouchDesigner Tab menu when focus rests directly on the canvas pane/node.
      if (
        event.key === 'Tab' &&
        !event.shiftKey &&
        target?.closest('.react-flow__pane, .react-flow__node, .react-flow') &&
        !target.closest('button, a, [role="toolbar"]')
      ) {
        event.preventDefault()
        openCenteredPalette()
        return
      }

      // Shift+A (ComfyUI / Blender style) opens operator browser anywhere on canvas.
      if (event.key === 'A' && event.shiftKey) {
        event.preventDefault()
        openCenteredPalette()
        return
      }

      // 'i' toggles contextual inspector.
      if (event.key === 'i' || event.key === 'I') {
        event.preventDefault()
        useWorkbenchUi.getState().toggleInspector()
        return
      }

      // Escape closes unpinned inspector or clears selection.
      if (event.key === 'Escape') {
        const ui = useWorkbenchUi.getState()
        if (ui.inspectorOpen && !ui.inspectorPinned) {
          ui.closeInspector()
        } else {
          useProgramDoc.getState().select(undefined)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [openCenteredPalette])

  const ghost = useMemo(
    () => (proposal ? ghostFlow(proposal, proposalPlaces) : undefined),
    [proposal, proposalPlaces],
  )
  // xyflow measures nodes and hands the sizes back; a controlled node carries them.
  const nodes = useMemo(
    () =>
      [
        ...toCanvasNodes(program, layout, positions, liveness, extras),
        ...(ghost?.nodes ?? []),
      ].map((node) => ({
        ...node,
        selected: selection.includes(node.id),
        ...(sizes[node.id] ? { measured: sizes[node.id] } : {}),
      })),
    [program, layout, positions, liveness, extras, selection, sizes, ghost],
  )
  const edges = useMemo(
    () => [
      ...toFlowEdges(program, liveness).map((edge) =>
        proposal?.diff?.edge_ids_only_in_left.includes(edge.id)
          ? { ...edge, data: { ...edge.data, undetermined: true } }
          : edge,
      ),
      ...(ghost?.edges ?? []),
    ],
    [program, liveness, ghost, proposal],
  )

  const onNodesChange = useCallback(
    (changes: Array<NodeChange<CanvasFlowNode>>) => {
      const doc = useProgramDoc.getState()
      let picked: Set<string> | undefined
      for (const change of changes) {
        if (change.type === 'position' && change.position) {
          doc.place(change.id, change.position.x, change.position.y)
        }
        if (change.type === 'dimensions' && change.dimensions) {
          doc.measure(change.id, change.dimensions)
          if (change.setAttributes) {
            if (doc.layout.groups?.some((group) => group.id === change.id)) {
              doc.patchGroup(change.id, change.dimensions)
            } else {
              doc.patchNote(change.id, change.dimensions)
            }
          }
        }
        if (change.type === 'remove') {
          if (doc.layout.notes?.some((note) => note.id === change.id)) {
            doc.removeNote(change.id)
          } else {
            doc.removeNode(change.id)
          }
        }
        if (change.type === 'select') {
          picked ??= new Set(doc.selection)
          if (change.selected) picked.add(change.id)
          else picked.delete(change.id)
        }
      }
      if (picked) doc.setSelection([...picked])
    },
    [],
  )
  const onEdgesChange = useCallback((changes: Array<EdgeChange>) => {
    const removed = changes.flatMap((change) =>
      change.type === 'remove' ? [change.id] : [],
    )
    if (removed.length) useProgramDoc.getState().removeEdges(removed)
  }, [])

  // Theorem answers for every port the drag could land on when it starts, and the rows
  // show the answers while the drag is under way.
  const verdicts = useRef(new Map<string, EdgeVerdict>())
  const dragFrom = useRef<OnConnectStartParams | undefined>(undefined)
  const askAbout = useCallback(
    (nodeId: string, handleId: string | null, fromOutput: boolean) => {
      const doc = useProgramDoc.getState().program
      if (!doc) return
      verdicts.current.clear()
      const origin = doc.nodes.find((node) => node.id === nodeId)
      const port = portOfHandle(handleId)
      const mine = (fromOutput ? origin?.outputs : origin?.inputs)?.find(
        (candidate) => candidate.id === port,
      )
      if (!mine) return
      for (const node of doc.nodes) {
        if (node.id === nodeId) continue
        for (const other of fromOutput ? node.inputs : node.outputs) {
          const key = fromOutput
            ? pairKey({
                source: nodeId,
                sourceHandle: handleId,
                target: node.id,
                targetHandle: `in:${other.id}`,
              })
            : pairKey({
                source: node.id,
                sourceHandle: `out:${other.id}`,
                target: nodeId,
                targetHandle: handleId,
              })
          const targetDir = fromOutput ? 'in' : 'out'
          void (
            fromOutput ? validateEdge(mine, other) : validateEdge(other, mine)
          )
            .then((verdict) => {
              verdicts.current.set(key, verdict)
              useProgramDoc
                .getState()
                .setDragVerdict(`${node.id}:${targetDir}:${other.id}`, verdict.status)
            })
            .catch(() => {
              // Ignore transient validation failure during pointer drag.
            })
        }
      }
    },
    [],
  )
  const onConnectStart = useCallback(
    (_: unknown, params: OnConnectStartParams) => {
      dragFrom.current = params
      if (params.nodeId) {
        askAbout(params.nodeId, params.handleId, params.handleType === 'source')
      }
    },
    [askAbout],
  )
  const isValidConnection = useCallback(
    (connection: Edge | Connection) =>
      verdicts.current.get(pairKey(connection))?.status === 'compatible',
    [],
  )
  const onConnect = useCallback((connection: Connection) => {
    const verdict = verdicts.current.get(pairKey(connection))
    if (!verdict || !connection.source || !connection.target) return
    useProgramDoc.getState().addEdge(edgeFor(connection), verdict)
  }, [])
  const refuseConnection = useCallback(
    (connection: Connection, landed: Element | null) => {
      const verdict = verdicts.current.get(pairKey(connection))
      if (verdict?.status === 'mismatch') {
        refuseAt(landed, describeMismatch(verdict))
      }
      return verdict
    },
    [],
  )
  // A quick drag can land before Theorem has answered for that port, so it asks and waits.
  const settleConnection = useCallback(
    async (connection: Connection, landed: Element | null) => {
      const doc = useProgramDoc.getState().program
      const output = doc?.nodes
        .find((node) => node.id === connection.source)
        ?.outputs.find(
          (port) => port.id === portOfHandle(connection.sourceHandle),
        )
      const input = doc?.nodes
        .find((node) => node.id === connection.target)
        ?.inputs.find(
          (port) => port.id === portOfHandle(connection.targetHandle),
        )
      const key = pairKey(connection)
      const known = verdicts.current.get(key)
      if (!known && (!output || !input)) return
      const verdict = known ?? (await validateEdge(output!, input!))
      verdicts.current.set(key, verdict)
      if (verdict.status === 'mismatch') {
        refuseAt(landed, describeMismatch(verdict))
      } else {
        onConnect(connection)
      }
    },
    [onConnect],
  )

  // Releasing on the empty canvas asks what can go next; releasing on a port that
  // Theorem could not type yet still connects, drawn dashed as undetermined.
  const onConnectEnd = useCallback<OnConnectEnd>(
    (event, state) => {
      const origin = dragFrom.current
      dragFrom.current = undefined
      useProgramDoc.getState().clearDragVerdicts()
      const point = 'changedTouches' in event ? event.changedTouches[0] : event
      if (!origin?.nodeId || !point) return
      if (!state.isValid && state.toHandle && state.toNode) {
        const landed = handleElement(state.toNode.id, state.toHandle.id)
        const connection: Connection =
          origin.handleType === 'source'
            ? {
                source: origin.nodeId,
                sourceHandle: origin.handleId,
                target: state.toNode.id,
                targetHandle: state.toHandle.id ?? null,
              }
            : {
                source: state.toNode.id,
                sourceHandle: state.toHandle.id ?? null,
                target: origin.nodeId,
                targetHandle: origin.handleId,
              }
        void settleConnection(connection, landed)
        return
      }
      if (state.toNode || state.isValid) return
      const doc = useProgramDoc.getState().program
      const node = doc?.nodes.find(
        (candidate) => candidate.id === origin.nodeId,
      )
      const portId = portOfHandle(origin.handleId)
      const anchor = flow.screenToFlowPosition({
        x: point.clientX,
        y: point.clientY,
      })
      const screen = { x: point.clientX, y: point.clientY }
      if (origin.handleType === 'source') {
        const port = node?.outputs.find((candidate) => candidate.id === portId)
        if (port)
          openPalette(anchor, screen, { from: { node: origin.nodeId, port } })
      } else {
        const port = node?.inputs.find((candidate) => candidate.id === portId)
        if (port)
          openPalette(anchor, screen, { to: { node: origin.nodeId, port } })
      }
    },
    [flow, openPalette, settleConnection],
  )

  // Moving an end of a wire: the other end stays, and Theorem answers for it the same way.
  const onReconnectStart = useCallback(
    (_: unknown, edge: Edge, fixed: HandleType) => {
      if (fixed === 'source') {
        askAbout(edge.source, edge.sourceHandle ?? null, true)
      } else {
        askAbout(edge.target, edge.targetHandle ?? null, false)
      }
    },
    [askAbout],
  )
  const moveWire = useCallback((old: Edge, connection: Connection) => {
    const verdict = verdicts.current.get(pairKey(connection))
    if (!verdict || !connection.source || !connection.target) return
    useProgramDoc.getState().reconnectEdge(old.id, edgeFor(connection), verdict)
  }, [])
  const onReconnectEnd = useCallback(
    (_: unknown, old: Edge, fixed: HandleType, state: FinalConnectionState) => {
      useProgramDoc.getState().clearDragVerdicts()
      if (state.isValid || !state.toHandle || !state.toNode) return
      const connection: Connection =
        fixed === 'source'
          ? {
              source: old.source,
              sourceHandle: old.sourceHandle ?? null,
              target: state.toNode.id,
              targetHandle: state.toHandle.id ?? null,
            }
          : {
              source: state.toNode.id,
              sourceHandle: state.toHandle.id ?? null,
              target: old.target,
              targetHandle: old.targetHandle ?? null,
            }
      const verdict = refuseConnection(
        connection,
        handleElement(state.toNode.id, state.toHandle.id),
      )
      if (verdict?.status === 'undetermined') moveWire(old, connection)
    },
    [moveWire, refuseConnection],
  )

  // A deletion that leaves a node without an input it was being fed asks first.
  const onBeforeDelete = useCallback<OnBeforeDelete<CanvasFlowNode>>(
    async ({ nodes: going, edges: cut }) => {
      const gone = new Set(going.map((node) => node.id))
      const severed = new Set(cut.map((edge) => edge.id))
      const edgesNow = useProgramDoc.getState().program?.edges ?? []
      const orphaned = edgesNow.filter(
        (edge) =>
          severed.has(edge.id) &&
          !gone.has(edge.to_node) &&
          !edgesNow.some(
            (other) =>
              !severed.has(other.id) &&
              other.to_node === edge.to_node &&
              other.to_port === edge.to_port,
          ),
      )
      if (orphaned.length === 0) return true
      return useDeleteConfirm
        .getState()
        .ask(orphaned.map((edge) => `${edge.to_node} / ${edge.to_port}`))
    },
    [],
  )

  const onNodeDragStart = useCallback<OnNodeDrag<CanvasFlowNode>>(() => {
    useProgramDoc.getState().beginMoveTransaction()
  }, [])

  // Dropping a free node on a wire puts it on that wire, all or nothing.
  const onNodeDragStop = useCallback<OnNodeDrag<CanvasFlowNode>>(
    (event, node) => {
      useProgramDoc.getState().commitMoveTransaction()
      const point = 'changedTouches' in event ? event.changedTouches[0] : event
      if (!point) return
      const wire = document
        .elementsFromPoint(point.clientX, point.clientY)
        .map((element) => element.closest('.react-flow__edge'))
        .find(Boolean)
      const edgeId = wire?.getAttribute('data-id')
      if (!edgeId) return
      void spliceExisting(node.id, edgeId)
        .then(({ refused }) => {
          if (refused) {
            refuseAt(
              document.querySelector(
                `.react-flow__node[data-id="${CSS.escape(node.id)}"]`,
              ),
              describeMismatch(refused),
            )
          }
        })
        .catch((error: unknown) => refuseAt(null, describeError(error)))
    },
    [],
  )

  // Lift corner Controls and ComfyUI MiniMap above the live floating composer + dock.
  const cornerBottomPx = composerInset.visible
    ? Math.round(composerInset.bottomPx + 64)
    : 68

  return (
    <SharedCanvasHost<CanvasFlowNode, Edge>
      canvasId={canvasId}
      canvasViewId={canvasViewId}
      title={program.name}
      showHeader={false}
      showFloatingOutlineToggle={false}
      wrapperRef={wrapperRef}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
      }}
      onDrop={(event) => {
        const files = [...event.dataTransfer.files]
        if (!files.length) return
        event.preventDefault()
        const at = flow.screenToFlowPosition({
          x: event.clientX,
          y: event.clientY,
        })
        files.forEach((file, index) => {
          const pos = { x: at.x + index * 36, y: at.y + index * 36 }
          if (
            file.type.startsWith('image/') ||
            /\.(png|jpe?g|webp|gif|avif|bmp|svg|ico|tiff?|heic|heif)$/i.test(
              file.name,
            )
          ) {
            void uploadImageAsNode(file, pos)
          } else {
            void pickers.uploadFiles([file], pos)
          }
        })
      }}
      afterFlow={pickers.element}
      onMoveStart={(event) => {
        if (event) moved.current = true
      }}
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      colorMode={resolvedTheme === 'dark' ? 'dark' : 'light'}
      connectionLineType={ConnectionLineType.Bezier}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      onConnect={onConnect}
      onConnectStart={onConnectStart}
      onConnectEnd={onConnectEnd}
      onReconnect={moveWire}
      onReconnectStart={onReconnectStart}
      onReconnectEnd={onReconnectEnd}
      onBeforeDelete={onBeforeDelete}
      onNodeDragStart={onNodeDragStart}
      onNodeDragStop={onNodeDragStop}
      zoomOnDoubleClick={false}
      onDoubleClick={(event) => {
        if (!(event.target as Element).classList.contains('react-flow__pane')) {
          return
        }
        openPalette(
          flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }),
          { x: event.clientX, y: event.clientY },
        )
      }}
      isValidConnection={isValidConnection}
      onPaneClick={() => {
        useProgramDoc.getState().select(undefined)
        const ui = useWorkbenchUi.getState()
        if (ui.inspectorOpen && !ui.inspectorPinned) {
          ui.closeInspector()
        }
      }}
      onEdgeDoubleClick={(event, edge) => {
        const doc = useProgramDoc.getState()
        const from = flow.getInternalNode(edge.source)
        const to = flow.getInternalNode(edge.target)
        if (!from || !to) return
        doc.setRoute(
          edge.id,
          insertWaypoint(
            doc.layout.reroutes?.[edge.id] ?? [],
            from.internals.positionAbsolute,
            to.internals.positionAbsolute,
            flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }),
          ),
        )
      }}
      onPaneContextMenu={(event) => {
        event.preventDefault()
        openPalette(
          flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }),
          { x: event.clientX, y: event.clientY },
        )
      }}
      fitView={false}
      minZoom={0.12}
      maxZoom={2}
      background={
        <Background
          variant={BackgroundVariant.Lines}
          gap={28}
          lineWidth={0.75}
          color="color-mix(in oklab, var(--line-separator) 42%, transparent)"
        />
      }
      controls={
        <Controls
          position="bottom-left"
          fitViewOptions={FRAME}
          showInteractive={false}
          style={{ marginBottom: `${cornerBottomPx}px` }}
          className="!rounded-lg !border !border-separator !bg-raised/90 !shadow-sm backdrop-blur-md"
        >
          <ControlButton
            aria-label="Arrange layout"
            title="Arrange layout"
            onClick={() => {
              const doc = useProgramDoc.getState()
              void relayoutProgram(program, doc.layout).then((placed) => {
                useProgramDoc
                  .getState()
                  .applyLayout(placed.positions, placed.groups)
                requestAnimationFrame(() => void flow.fitView(FRAME))
              })
            }}
          >
            <Icon.Organize />
          </ControlButton>
          <ControlButton
            aria-label={minimapOpen ? 'Hide minimap' : 'Show minimap'}
            aria-pressed={minimapOpen}
            title={minimapOpen ? 'Hide minimap (Alt+M)' : 'Show minimap (Alt+M)'}
            onClick={toggleMinimap}
          >
            <MapIcon className="size-3.5" />
          </ControlButton>
        </Controls>
      }
    >
      {/* ComfyUI-inspired toggleable bottom-right spatial MiniMap with live state & family colors */}
      {(program.nodes.length > 0 || (layout.notes?.length ?? 0) > 0) &&
        minimapOpen && (
        <Panel
          position="bottom-right"
          data-slot="workbench-minimap"
          style={{ marginBottom: `${cornerBottomPx}px` }}
          className="overflow-hidden rounded-xl border border-separator bg-raised/92 shadow-md backdrop-blur-md max-md:hidden"
        >
          <div className="flex h-6 items-center justify-between border-b border-separator/80 px-2 text-[10px] font-medium text-ink-muted">
            <span>Map</span>
            <button
              type="button"
              aria-label="Close minimap"
              title="Hide minimap (Alt+M)"
              onClick={() => setMinimapOpen(false)}
              className="rounded p-0.5 text-ink-faint hover:bg-hover hover:text-ink"
            >
              <X className="size-3" />
            </button>
          </div>
          <MiniMap
            pannable
            zoomable
            position="bottom-right"
            className="!static !m-0 !h-28 !w-44 !rounded-none !border-0 !bg-transparent !shadow-none"
            maskColor="color-mix(in oklab, var(--surface-sheet) 65%, transparent)"
            nodeColor={(node) => {
              if (node.selected) return 'var(--color-primary)'
              if (node.type === 'note') return '#94a3b8'
              const data = node.data as Partial<ProgramNodeData> | undefined
              const progNode = data?.node
              if (!progNode) return 'var(--ink-faint)'
              if (data.liveness === 'running' || data.liveness === 'verifying')
                return 'var(--color-primary)'
              if (data.liveness === 'failed' || data.liveness === 'refused' || data.refused)
                return 'var(--color-destructive)'
              if (progNode.muted || progNode.bypassed)
                return 'color-mix(in oklab, var(--ink-faint) 40%, transparent)'
              const id = progNode.block_id.toLowerCase()
              if (id.includes('.spatial.')) return '#22d3ee'
              if (id.includes('.media.') || id.includes('image')) return '#fb7185'
              if (id.includes('.artifact.')) return '#38bdf8'
              if (id.includes('.compute.') || id.includes('.code.')) return '#34d399'
              return 'var(--ink-muted)'
            }}
          />
        </Panel>
      )}
      {program.nodes.length === 0 && (layout.notes?.length ?? 0) === 0 && (
        <StartPanel
          message="Start your canvas"
          action="Add to canvas"
          replacing={programNodeId}
          onAction={openCenteredPalette}
        />
      )}
      {children}
      <SelectionBar belowHeader={Boolean(children)} />
      <ProposalReview />
      <Palette />
      <ConnectionToasts />
      <DeleteConfirm />
    </SharedCanvasHost>
  )
}

export function ProgramCanvas({
  extras,
  children,
}: {
  extras: Record<string, Partial<ProgramNodeData>>
  /** The editor's own toolbar, laid over the canvas in its top panel. */
  children?: ReactNode
}) {
  // OpenProgram already owns the single <SharedCanvasProvider>; do NOT wrap a
  // second provider here or WorkbenchDock / SelectionBar read an empty store.
  return <Flow extras={extras}>{children}</Flow>
}
