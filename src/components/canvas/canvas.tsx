// SOURCING: @xyflow/react (infinite canvas: pan, zoom, minimap, controls, box select, connect, resize, parentId subflows for groups, getIntersectingNodes for dropping into one), Theorem Spaces via spaces.ts, notes via notes.ts
//
// The canvas is a view of one Space. React Flow keeps the live node state while
// a card is dragged or resized; each finished gesture becomes a Space edit, and
// the Space cache rebuilds the nodes. Rects in a Space are always canvas
// positions; only React Flow's nodes are relative to their group.
import {
  Background,
  BackgroundVariant,
  ConnectionMode,
  Controls,
  MarkerType,
  MiniMap,
  Panel,
  applyEdgeChanges,
  applyNodeChanges,
  useReactFlow,
} from '@xyflow/react'
import {
  SharedCanvasHost,
  SharedCanvasProvider,
} from '@/components/canvas-host/shared-canvas-host'
import type {
  Edge,
  EdgeChange,
  Node,
  NodeChange,
  OnConnect,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { useQueryClient } from '@tanstack/react-query'
import { useTheme } from 'next-themes'
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { MouseEvent as ReactMouseEvent } from 'react'
import { Download, MoreHorizontal, Upload, Workflow } from 'lucide-react'
import { Input } from '@/components/coss/input'
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from '@/components/coss/menu'
import { Icon } from '@/components/icons'
import { BLOCK_CONTROLS } from '@/components/notes/kinds/embed-block'
import type { FocusPoint } from '@/components/notes/page/page-focus'
import { linkBlock, useBlockPickers } from '@/components/notes/kinds/pickers'
import type { PickedBlock } from '@/components/notes/kinds/pickers'
import { cardTarget } from '@/components/notes/blocks/card-target'
import { useAnchors } from '@/components/notes/commands/anchors'
import { useNoteView } from '@/components/notes/note-view'
import { useContextMenu } from '@/components/context-actions/context-actions'
import type { ContextTarget } from '@/components/context-actions/context-actions'
import { selectedTextIn } from '@/components/notes/note-panel'
import { ComputeMachinePopover } from '@/components/program/compute-machine-popover'
import { useNewCanvas } from '@/components/patch/patch-surface'
import { useFloatingComposerInset } from '@/components/shell/composer-float'
import { noteSource, useComposer } from './composer-state'
import { useActiveProject } from '@/components/shell/projects'
import { freeSpot } from '@/lib/free-spot'
import { Button } from '@/components/ui/button'
import type { CanvasSource } from '@/lib/theorem/canvas-agent'
import type { Theorem } from '@/lib/theorem/client'
import { describeError } from '@/lib/theorem/client'
import { noteHolding, starterFor } from '@/lib/theorem/note-kinds'
import { createNote, importNote, noteKey, primeNote } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import {
  connectOp,
  createFrameOp,
  disconnectOp,
  editFrameOp,
  labelEdgeOp,
  moveCardOp,
  moveFrameOp,
  placeCardOp,
  removeCardsOp,
  removeFramesOp,
  resizeFrameOp,
  restyleEdgeOp,
} from '@/lib/theorem/canvas-ops'
import {
  createChildSpace,
  editSpace,
  isNotePlacement,
  onMintedId,
  projectSeed,
  renameSpace,
  setPlacementGroup,
  settleSpace,
  spaceKey,
  useSpaceRecord,
  useSpaceStatus,
  userAuthorship,
} from '@/lib/theorem/spaces'
import type { SpaceSeed } from '@/lib/theorem/spaces'
import { colorOf } from './canvas-colors'
import { useCanvasView } from './canvas-view'
import { EdgeEditor } from './edge-editor'
import { FrameEditor, FrameList } from './frame-editor'
import {
  downloadJsonCanvas,
  installJsonCanvasActions,
  pickAndImportJsonCanvas,
} from './json-canvas-actions'
import { ExportToFolder } from './export-to-folder'
import { GroupNodeView } from './group-node'
import type { GroupNode } from './group-node'
import { NoteKindBar } from './note-kind-bar'
import type { BarAction } from './note-kind-bar'
import { NoteNodeView } from './note-node'
import type { NoteNode } from './note-node'
import { FALLBACK_CANVAS_TITLE, SpaceNodeView } from './space-node'
import type { SpaceNode } from './space-node'
import { EDIT_ZOOM } from './zoom'
import { editsInCard } from './card-edit'

/** A note's editor inside a card (notes/page/note-page-editor): what is pressed there is its own. */
const NOTE_EDITOR = '[data-note-page]'

// Board actions in the right-click menu, as Notes installs Export as Markdown.
installJsonCanvasActions()

type CanvasNode = NoteNode | SpaceNode | GroupNode
type Point = { x: number; y: number }
type Size = { w: number; h: number }

const nodeTypes = {
  note: NoteNodeView,
  space: SpaceNodeView,
  // Not "group": React Flow's stylesheet paints that type's box.
  frame: GroupNodeView,
}

const SIZES = {
  note: { w: 360, h: 280 },
  text: { w: 260, h: 120 },
  block: { w: 360, h: 240 },
  image: { w: 320, h: 240 },
  video: { w: 372, h: 208 },
  audio: { w: 372, h: 120 },
  pdf: { w: 372, h: 372 },
  file: { w: 300, h: 72 },
  link: { w: 240, h: 56 },
  object: { w: 300, h: 72 },
  canvas: { w: 280, h: 240 },
  group: { w: 480, h: 320 },
} satisfies Record<string, Size>

const GROUP_PADDING = 32
/** A group's own row, then the row a card's title takes above the card. */
const GROUP_HEADER = 60
/** Between new cards: a group can frame the lower one and still clear the upper. */
const NEW_CARD_GAP = GROUP_HEADER + 24

function nodesFrom(
  space: Theorem.Space,
  onBindNoteTarget?: (placementId: string, nextRef: string) => void,
): CanvasNode[] {
  const groups = space.groups ?? []
  const frames = new Map(groups.map((group) => [group.id, group]))
  return [
    // React Flow wants a group before what it holds.
    ...groups.map((group): GroupNode => ({
      id: group.id,
      type: 'frame',
      position: { x: group.rect.x, y: group.rect.y },
      width: group.rect.w,
      height: group.rect.h,
      data: { spaceId: space.id, group },
    })),
    ...(space.placements ?? []).flatMap((placement): CanvasNode[] => {
      const { x, y, w, h } = placement.rect
      const frame = placement.group ? frames.get(placement.group) : undefined
      const base = {
        id: placement.id,
        position: frame
          ? { x: x - frame.rect.x, y: y - frame.rect.y }
          : { x, y },
        width: w,
        height: h,
        ...(frame ? { parentId: frame.id } : {}),
      }
      if (isNotePlacement(placement))
        return [
          {
            ...base,
            type: 'note',
            data: {
              documentId: placement.object.id,
              spaceId: space.id,
              ...(onBindNoteTarget !== undefined
                ? {
                    onBindTarget: (nextRef: string) =>
                      onBindNoteTarget(placement.id, nextRef),
                  }
                : {}),
            },
          },
        ]
      if (placement.target === 'space')
        return [
          {
            ...base,
            type: 'space',
            data: { spaceId: placement.space, label: placement.label },
          },
        ]
      return []
    }),
  ]
}

const arrow = (color: string | undefined) => ({
  type: MarkerType.ArrowClosed,
  width: 11,
  height: 11,
  color: colorOf(color) ?? 'var(--ink-faint)',
})

// JSON Canvas draws an arrow at an edge's target unless it says otherwise.
function toEdge(connection: Theorem.SpaceConnection): Edge {
  const stroke = colorOf(connection.color)
  return {
    id: connection.id,
    source: connection.from,
    target: connection.to,
    sourceHandle: connection.from_side,
    targetHandle: connection.to_side,
    label: connection.label,
    style: stroke ? { stroke } : undefined,
    labelStyle: stroke ? { fill: stroke } : undefined,
    markerEnd:
      connection.to_end !== 'none' ? arrow(connection.color) : undefined,
    markerStart:
      connection.from_end === 'arrow' ? arrow(connection.color) : undefined,
  }
}

const SIDES = new Set<string>(['top', 'right', 'bottom', 'left'])
const side = (handle: string | null | undefined) =>
  handle && SIDES.has(handle) ? (handle as Theorem.SpaceSide) : undefined

function SaveState({ spaceId }: { spaceId: string }) {
  const queryClient = useQueryClient()
  const { status, error } = useSpaceStatus()
  if (status === 'error')
    return (
      <span className="flex items-center gap-2 text-xs text-error-ink">
        Layout not saved: {describeError(error)}
        <Button
          variant="outline"
          size="xs"
          onClick={() => void settleSpace(queryClient, spaceId)}
        >
          Retry
        </Button>
      </span>
    )
  return (
    <span className="text-xs text-ink-faint">
      {status === 'saved' ? 'Layout saved' : 'Saving layout…'}
    </span>
  )
}

/** The way down from the project's canvas. The canvas on screen renames here. */
function Breadcrumb({
  rootTitle,
  title,
  onRename,
}: {
  rootTitle: string
  title: string
  onRename: (title: string) => void
}) {
  const trail = useCanvasView((s) => s.trail)
  const backTo = useCanvasView((s) => s.backTo)
  const [text, setText] = useState(title)
  const [shown, setShown] = useState(title)
  if (shown !== title) {
    setShown(title)
    setText(title)
  }
  const crumb =
    'max-w-48 truncate rounded-md px-1.5 py-0.5 text-sm text-ink-muted hover:bg-hover hover:text-ink'
  return (
    <nav aria-label="Canvas" className="flex min-w-0 items-center gap-0.5">
      {trail.length ? (
        <button type="button" className={crumb} onClick={() => backTo(-1)}>
          {rootTitle}
        </button>
      ) : (
        <span className="truncate px-1.5 py-0.5 text-sm text-ink">
          {rootTitle}
        </span>
      )}
      {trail.map((item, index) => (
        <Fragment key={item.spaceId}>
          <Icon.ChevronRight
            aria-hidden
            className="size-3.5 shrink-0 text-ink-faint"
          />
          {index < trail.length - 1 ? (
            <button
              type="button"
              className={crumb}
              onClick={() => backTo(index)}
            >
              {item.title}
            </button>
          ) : (
            <Input
              unstyled
              aria-label="Canvas title"
              className="w-40 [&_input]:px-1.5 [&_input]:py-0.5 [&_input]:text-sm [&_input]:text-ink"
              value={text}
              onChange={(event) => setText(event.target.value)}
              onBlur={() => {
                const next = text.trim()
                if (next && next !== title) onRename(next)
                else setText(title)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur()
              }}
            />
          )}
        </Fragment>
      ))}
    </nav>
  )
}

function Surface({
  seed,
  rootTitle,
  projectId,
}: {
  seed: SpaceSeed
  rootTitle: string
  projectId: string
}) {
  const queryClient = useQueryClient()
  const flow = useReactFlow<CanvasNode, Edge>()
  const { resolvedTheme } = useTheme()
  const composerInset = useFloatingComposerInset(14)
  // A canvas started from a board opens on the creative engine, in the board's Space.
  const startCanvas = useNewCanvas()
  const { spaceId } = seed
  const record = useSpaceRecord(seed)
  const space = record.data?.space
  const openComposer = useComposer((s) => s.open)
  const editing = useCanvasView((s) => s.editing)
  const arriving = useCanvasView((s) => s.arriving)
  const wrapper = useRef<HTMLElement>(null)
  const [problem, setProblem] = useState<string>()
  const notice = useCanvasView((s) => s.notice)
  useEffect(() => {
    useCanvasView.setState({ spaceId, title: space?.title })
    return () =>
      useCanvasView.setState({ spaceId: undefined, title: undefined })
  }, [spaceId, space?.title])

  const placements = useMemo(
    () => (space?.placements ?? []).filter(isNotePlacement),
    [space],
  )
  // The Space has no selection, so the canvas keeps which edges are selected.
  const [selectedEdges, setSelectedEdges] = useState<ReadonlySet<string>>(
    () => new Set(),
  )
  // The authority mints each new card's and edge's id; the ones this tab chose
  // are kept, so a card keeps its selection and its caret across the swap.
  const [minted] = useState(() => new Map<string, string>())
  useEffect(
    () =>
      onMintedId((chosen, real) => {
        minted.set(real, chosen)
        const view = useCanvasView.getState()
        useCanvasView.setState({
          arriving: view.arriving === chosen ? real : view.arriving,
          editing: view.editing === chosen ? real : view.editing,
        })
        setSelectedEdges((now) =>
          now.has(chosen)
            ? new Set([...now].map((e) => (e === chosen ? real : e)))
            : now,
        )
      }),
    [],
  )
  const edges = useMemo(
    () =>
      (space?.connections ?? []).map((c) => ({
        ...toEdge(c),
        selected: selectedEdges.has(c.id),
      })),
    [space, selectedEdges],
  )

  const selectedConnection =
    selectedEdges.size === 1
      ? space?.connections?.find((c) => selectedEdges.has(c.id))
      : undefined

  // React Flow owns the nodes between Space edits: selection, drags, resizes.
  // A Space edit rebuilds them during render, keeping the selection and any
  // gesture still under way, whose own edit comes when it ends.
  const [nodes, setNodes] = useState<CanvasNode[]>([])
  const [shownSpace, setShownSpace] = useState<Theorem.Space>()
  if (space && shownSpace !== space) {
    setShownSpace(space)
    const current = new Map(nodes.map((node) => [node.id, node]))
    const arrived = space.placements?.some((p) => p.id === arriving)
      ? arriving
      : undefined
    setNodes(
      nodesFrom(space, (placementId, nextRef) => {
        editSpace(queryClient, spaceId, (currentSpace) => ({
          ...currentSpace,
          placements: (currentSpace.placements ?? []).map((p) =>
            p.id === placementId && isNotePlacement(p)
              ? { ...p, object: { ...p.object, id: nextRef } }
              : p,
          ),
        }))
      }).map((node): CanvasNode => {
        const now =
          current.get(node.id) ?? current.get(minted.get(node.id) ?? '')
        const selected = arrived ? node.id === arrived : !!now?.selected
        return now?.dragging || now?.resizing
          ? {
              ...node,
              selected,
              position: now.position,
              width: now.width,
              height: now.height,
              dragging: now.dragging,
              resizing: now.resizing,
            }
          : { ...node, selected }
      }),
    )
  }

  const selectedFrames = new Set(
    nodes.filter((n) => n.type === 'frame' && n.selected).map((n) => n.id),
  )
  const selectedGroup =
    !selectedConnection && selectedFrames.size === 1
      ? space?.groups?.find((g) => selectedFrames.has(g.id))
      : undefined

  // Typing ends when the card stops being selected. A card still on its way
  // in is selected as soon as it lands.
  useEffect(() => {
    if (
      editing &&
      editing !== arriving &&
      !nodes.some((node) => node.id === editing && node.selected)
    )
      useCanvasView.setState({ editing: undefined })
  }, [editing, arriving, nodes])

  // The Spaces panel focuses a card: select it alone and bring it into view
  // at a zoom where it is editable.
  useEffect(() => {
    useCanvasView.setState({
      canvas: {
        focus: (placementId) => {
          setNodes((current) =>
            current.map((n) =>
              n.selected === (n.id === placementId)
                ? n
                : { ...n, selected: n.id === placementId },
            ),
          )
          void flow.fitView({
            nodes: [{ id: placementId }],
            duration: 300,
            padding: 0.3,
            minZoom: EDIT_ZOOM,
            maxZoom: 1,
          })
        },
      },
    })
    return () => useCanvasView.setState({ canvas: undefined })
  }, [flow])

  const edit = (spaceEdit: Parameters<typeof editSpace>[2]) =>
    editSpace(queryClient, spaceId, spaceEdit)

  /** The frame list's choice: select the frame alone and bring it into view. */
  const jumpToFrame = (group: Theorem.SpaceGroup) => {
    setNodes((current) =>
      current.map((n) =>
        n.selected === (n.id === group.id)
          ? n
          : { ...n, selected: n.id === group.id },
      ),
    )
    setSelectedEdges(new Set())
    void flow.fitView({
      nodes: [{ id: group.id }],
      duration: 300,
      padding: 0.2,
      maxZoom: 1,
    })
  }

  /** A finished gesture, as a Space edit. */
  const finishGesture = (
    id: string,
    gesture: 'drag' | 'resize',
    position: Point | undefined,
    size: { width: number; height: number } | undefined,
  ) => {
    const node = flow.getNode(id)
    if (!node) return
    const at = position ?? node.position
    const width = size?.width ?? node.width ?? node.measured?.width
    const height = size?.height ?? node.height ?? node.measured?.height
    if (!width || !height) return
    if (node.type === 'frame') {
      const rect = { ...at, w: width, h: height }
      edit(gesture === 'drag' ? moveFrameOp(id, rect) : resizeFrameOp(id, rect))
      return
    }
    const frame = node.parentId
      ? flow.getInternalNode(node.parentId)?.internals.positionAbsolute
      : undefined
    const x = at.x + (frame?.x ?? 0)
    const y = at.y + (frame?.y ?? 0)
    edit(moveCardOp(id, { x, y, w: width, h: height }))
    if (gesture !== 'drag') return
    // Where a card's middle lands decides which group it is in.
    const into = flow
      .getIntersectingNodes({
        x: x + width / 2,
        y: y + height / 2,
        width: 1,
        height: 1,
      })
      .find((other) => other.type === 'frame')
    if (into?.id !== node.parentId) edit(setPlacementGroup(id, into?.id))
  }

  const onNodesChange = (changes: NodeChange<CanvasNode>[]) => {
    setNodes((current) => applyNodeChanges(changes, current))
    const removedGroups = new Set<string>()
    const removed = new Set<string>()
    for (const change of changes) {
      if (change.type === 'remove')
        (nodes.find((n) => n.id === change.id)?.type === 'frame'
          ? removedGroups
          : removed
        ).add(change.id)
      if (change.type === 'position' && change.dragging === false)
        finishGesture(change.id, 'drag', change.position, undefined)
      if (change.type === 'dimensions' && change.resizing === false)
        finishGesture(change.id, 'resize', undefined, change.dimensions)
    }
    // Deleting a card removes its placement; the note itself stays in Theorem.
    if (removed.size) edit(removeCardsOp(removed))
    if (removedGroups.size) edit(removeFramesOp(removedGroups))
  }

  const onEdgesChange = (changes: EdgeChange[]) => {
    if (changes.some((c) => c.type === 'select'))
      setSelectedEdges(
        new Set(
          applyEdgeChanges(changes, edges).flatMap((e) =>
            e.selected ? [e.id] : [],
          ),
        ),
      )
    const removed = new Set(
      changes.flatMap((c) => (c.type === 'remove' ? [c.id] : [])),
    )
    if (removed.size) edit(disconnectOp(removed))
  }

  const onConnect: OnConnect = ({
    source,
    target,
    sourceHandle,
    targetHandle,
  }) => {
    if (source === target) return
    edit(
      connectOp({
        id: `c:${crypto.randomUUID()}`,
        from: source,
        to: target,
        from_side: side(sourceHandle),
        to_side: side(targetHandle),
        to_end: 'arrow',
      }),
    )
  }

  /** Where a new card goes: the viewport's center, or the nearest open place below it. */
  const openSpot = ({ w, h }: Size): Point => {
    const bounds = wrapper.current?.getBoundingClientRect()
    const center = flow.screenToFlowPosition({
      x: (bounds?.left ?? 0) + (bounds?.width ?? 0) / 2,
      y: (bounds?.top ?? 0) + (bounds?.height ?? 0) / 2,
    })
    const taken = flow.getNodes().map((node) => ({
      ...(flow.getInternalNode(node.id)?.internals.positionAbsolute ??
        node.position),
      width: node.measured?.width ?? node.width ?? 0,
      height: node.measured?.height ?? node.height ?? 0,
    }))
    const spot = freeSpot(
      { x: center.x - w / 2, y: center.y - h / 2 },
      taken,
      { width: w, height: h },
      NEW_CARD_GAP,
    )
    // Past the fold the card would arrive unseen, so the view follows it.
    const fold = flow.screenToFlowPosition({ x: 0, y: bounds?.bottom ?? 0 }).y
    if (spot.y + h > fold)
      void flow.setCenter(spot.x + w / 2, spot.y + h / 2, {
        zoom: flow.getZoom(),
        duration: 240,
      })
    return spot
  }

  const place = (documentId: string, at: Point, size: Size, type = false) => {
    const id = `p:${crypto.randomUUID()}`
    useCanvasView.setState({ arriving: id, editing: type ? id : undefined, editAt: undefined })
    edit(
      placeCardOp({
        target: 'object',
        id,
        rect: { ...at, ...size },
        authorship: userAuthorship,
        object: { kind: 'document', id: documentId },
      }),
    )
  }

  /** A new note on the canvas; `type` puts the caret in it. */
  const placeNote = async (
    markdown: string,
    at: Point,
    size: Size,
    type = false,
  ) => {
    setProblem(undefined)
    try {
      const note = await (markdown === '' ? createNote() : importNote(markdown))
      primeNote(queryClient, note)
      place(note.documentId, at, size, type)
    } catch (error) {
      setProblem(describeError(error))
    }
  }

  const placePicked = async (picked: PickedBlock, at?: Point) => {
    const size = picked.documentId ? SIZES.note : SIZES[picked.shape]
    const point = at ?? openSpot(size)
    if (picked.documentId) place(picked.documentId, point, size)
    // A link card reads as its own title, so it gets none above it.
    else if (picked.shape === 'link')
      await placeNote(picked.markdown, point, size)
    else
      await placeNote(noteHolding(picked.title, picked.markdown), point, size)
  }

  const pickers = useBlockPickers<Point>({ onPicked: placePicked })

  const newCanvas = async () => {
    setProblem(undefined)
    try {
      const child = await createChildSpace(
        queryClient,
        spaceId,
        FALLBACK_CANVAS_TITLE,
      )
      const id = `p:${crypto.randomUUID()}`
      useCanvasView.setState({ arriving: id })
      edit(
        placeCardOp({
          target: 'space',
          id,
          rect: { ...openSpot(SIZES.canvas), ...SIZES.canvas },
          authorship: userAuthorship,
          space: child,
          label: FALLBACK_CANVAS_TITLE,
        }),
      )
    } catch (error) {
      setProblem(describeError(error))
    }
  }

  /** Frames what is selected, or starts an empty group mid-screen. */
  const newGroup = () => {
    const id = `g:${crypto.randomUUID()}`
    const members = nodes.filter((n) => n.selected && n.type !== 'frame')
    if (!members.length) {
      edit(
        createFrameOp({
          id,
          rect: { ...openSpot(SIZES.group), ...SIZES.group },
        }),
      )
      return
    }
    const box = flow.getNodesBounds(members.map((n) => n.id))
    edit(
      createFrameOp({
        id,
        rect: {
          x: box.x - GROUP_PADDING,
          y: box.y - GROUP_HEADER,
          w: box.width + GROUP_PADDING * 2,
          h: box.height + GROUP_HEADER + GROUP_PADDING,
        },
      }),
    )
    for (const member of members) edit(setPlacementGroup(member.id, id))
  }

  const onBarAction = (action: BarAction) => {
    if (action.type === 'request') pickers.request(action.request)
    if (action.type === 'canvas') void newCanvas()
    if (action.type === 'group') newGroup()
    if (action.type === 'text')
      void placeNote('', openSpot(SIZES.text), SIZES.text, true)
    if (action.type === 'kind') {
      const size = action.kind === 'note' ? SIZES.note : SIZES.block
      // A diagram shows what it draws; its source opens with the note.
      const type = action.kind !== 'diagram'
      void placeNote(starterFor(action.kind), openSpot(size), size, type)
    }
  }

  // Pasting on the canvas adds what was copied, unless something else takes it.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target
      if (
        target instanceof Element &&
        target !== document.body &&
        (!wrapper.current?.contains(target) ||
          target.closest('input, textarea, [contenteditable="true"]'))
      )
        return
      const data = event.clipboardData
      const files = [...(data?.files ?? [])]
      const text = data?.getData('text/plain').trim()
      if (files.length) void pickers.uploadFiles(files)
      else if (text && /^https?:\/\/\S+$/i.test(text))
        void placePicked(linkBlock(text))
      else if (text) void placeNote(text, openSpot(SIZES.text), SIZES.text)
      else return
      event.preventDefault()
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  })

  /** A composer source for each card, from the shared note cache. */
  const sourcesFor = (ids: readonly string[], quote?: string): CanvasSource[] =>
    ids.flatMap((id) => {
      const placement = placements.find((p) => p.id === id)
      const note =
        placement &&
        queryClient.getQueryData<Note>(noteKey(placement.object.id))
      return note ? [noteSource(note, id, quote)] : []
    })

  const selectedIds = () => nodes.filter((n) => n.selected).map((n) => n.id)

  /** The shared context menu (context-actions), on what was right-clicked. */
  const openMenu = (
    anchor: { x: number; y: number },
    target: Omit<ContextTarget, 'origin' | 'records'>,
  ) => {
    const active = document.activeElement
    useContextMenu.getState().open({
      anchor,
      target: { origin: 'canvas', records: [], ...target },
      restore: active instanceof HTMLElement ? active : null,
    })
  }

  const onNodeContextMenu = (event: ReactMouseEvent, node: Node) => {
    const element = (event.target as Element).closest('.react-flow__node')
    const quote = element ? selectedTextIn(element) : undefined
    // In the editor without a selection, the browser's own menu stays.
    if (!quote && (event.target as Element).closest(NOTE_EDITOR)) return
    event.preventDefault()
    const selection = selectedIds()
    openMenu(
      { x: event.clientX, y: event.clientY },
      {
        sources: quote
          ? sourcesFor([node.id], quote)
          : sourcesFor(selection.includes(node.id) ? selection : [node.id]),
        quote,
      },
    )
  }

  const onPaneContextMenu = (event: ReactMouseEvent | MouseEvent) => {
    event.preventDefault()
    openMenu(
      { x: event.clientX, y: event.clientY },
      {
        sources: [],
        at: flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }),
      },
    )
  }

  const onSelectionContextMenu = (event: ReactMouseEvent) => {
    event.preventDefault()
    openMenu(
      { x: event.clientX, y: event.clientY },
      { sources: sourcesFor(selectedIds()) },
    )
  }

  /**
   * Into a card: a canvas opens, a note the person may edit takes the caret (an image, embed or diagram
   * card too), and anything else (or anything too small on screen to type in) opens in the note panel.
   */
  const activate = (id: string, at?: FocusPoint) => {
    const placement = space?.placements?.find((p) => p.id === id)
    if (placement?.target === 'space') {
      const inner = queryClient.getQueryData<Theorem.SpaceRecord>(
        spaceKey(placement.space),
      )
      useCanvasView.getState().enter({
        spaceId: placement.space,
        title: inner?.space.title ?? placement.label ?? FALLBACK_CANVAS_TITLE,
      })
      return
    }
    if (!placement || !isNotePlacement(placement)) return
    const { documentId, slice } = cardTarget(placement.object.id)
    const note = queryClient.getQueryData<Note>(noteKey(documentId))
    // Any note the person may edit is edited in its card: an image, an embed or a diagram too, which show
    // as themselves at rest and as the page that holds them while edited.
    if (editsInCard(note, flow.getZoom()))
      useCanvasView.setState({ editing: id, editAt: at })
    else {
      const fragment = slice?.block ? `^${slice.block}` : slice?.heading
      if (fragment) useAnchors.getState().request(documentId, fragment)
      useNoteView.getState().open(documentId)
    }
  }

  const stopTyping = () => {
    const id = useCanvasView.getState().editing
    if (!id) return
    useCanvasView.setState({ editing: undefined })
    // The editor is going away; the card keeps the keyboard.
    wrapper.current
      ?.querySelector<HTMLElement>(
        `.react-flow__node[data-id="${CSS.escape(id)}"]`,
      )
      ?.focus()
  }

  /** Enter goes into the selected card; Cmd/Ctrl+Enter asks about the selection. */
  const onKeyDown = (event: React.KeyboardEvent) => {
    const target = event.target as Element
    // The context-menu key and Shift+F10 on the selected cards, at their corner.
    if (
      (event.key === 'ContextMenu' ||
        (event.shiftKey && event.key === 'F10')) &&
      !target.closest(`${NOTE_EDITOR}, input, textarea`)
    ) {
      const ids = selectedIds()
      if (!ids.length) return
      event.preventDefault()
      const box = flow.getNodesBounds(ids)
      openMenu(flow.flowToScreenPosition({ x: box.x + box.width, y: box.y }), {
        sources: sourcesFor(ids),
      })
      return
    }
    if (event.key === 'Escape' && editing) {
      // The note editor's own menus take their Escape first.
      if (!event.defaultPrevented) stopTyping()
      return
    }
    if (
      event.key !== 'Enter' ||
      target.closest(`${NOTE_EDITOR}, input, textarea`)
    )
      return
    const ids = selectedIds()
    if (!ids.length) return
    if (event.metaKey || event.ctrlKey) {
      event.preventDefault()
      const box = flow.getNodesBounds(ids)
      const corner = flow.flowToScreenPosition({
        x: box.x + box.width,
        y: box.y,
      })
      openComposer({ anchor: corner, sources: sourcesFor(ids) })
    } else if (ids.length === 1 && ids[0] && !target.closest('button, a')) {
      event.preventDefault()
      activate(ids[0])
    }
  }

  if (record.isPending)
    return <p className="p-6 text-sm text-ink-muted">Loading the canvas…</p>
  if (record.isError || !space)
    return (
      <p className="p-6 text-sm text-ink-muted">
        The canvas could not load: {describeError(record.error)}
      </p>
    )

  const canvasViewId = `space:${spaceId}`
  const bottomDockMarginPx = composerInset.visible
    ? Math.round(composerInset.bottomPx + 12)
    : 12
  const cornerBottomPx = composerInset.visible
    ? Math.round(composerInset.bottomPx + 64)
    : 68

  return (
    <SharedCanvasHost<CanvasNode, Edge>
      canvasId={spaceId}
      canvasViewId={canvasViewId}
      title={space.title}
      showHeader={false}
      wrapperRef={wrapper}
      onKeyDown={onKeyDown}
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
        files.forEach(
          (file, index) =>
            void pickers.uploadFiles([file], {
              x: at.x + index * 32,
              y: at.y + index * 32,
            }),
        )
      }}
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      onConnect={onConnect}
      // Deleting a group is taking the frame away, not what it holds.
      onBeforeDelete={async ({ nodes: going, edges: lines }) => {
        const frames = new Set(
          going.filter((n) => n.type === 'frame').map((n) => n.id),
        )
        const kept = going.filter(
          (n) => n.selected || !n.parentId || !frames.has(n.parentId),
        )
        const ids = new Set(kept.map((n) => n.id))
        return {
          nodes: kept,
          edges: lines.filter(
            (line) =>
              line.selected || ids.has(line.source) || ids.has(line.target),
          ),
        }
      }}
      onNodeDoubleClick={(event, node) => {
        // Inside the editor a double-click selects a word, and a viewer's
        // controls keep theirs.
        if (
          (event.target as Element).closest(
            `${NOTE_EDITOR}, [${BLOCK_CONTROLS}]`,
          )
        )
          return
        // The caret goes where the card was double-clicked.
        activate(node.id, { x: event.clientX, y: event.clientY })
      }}
      onPaneClick={stopTyping}
      onNodeContextMenu={onNodeContextMenu}
      onPaneContextMenu={onPaneContextMenu}
      onSelectionContextMenu={onSelectionContextMenu}
      onDoubleClick={(event) => {
        if (!(event.target as Element).classList.contains('react-flow__pane'))
          return
        void placeNote(
          '',
          flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }),
          SIZES.text,
          true,
        )
      }}
      connectionMode={ConnectionMode.Loose}
      zoomOnDoubleClick={false}
      onlyRenderVisibleElements
      minZoom={0.1}
      maxZoom={2}
      fitViewOptions={{ maxZoom: 1, padding: 0.2 }}
      colorMode={resolvedTheme === 'dark' ? 'dark' : 'light'}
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
          showInteractive={false}
          style={{ marginBottom: `${cornerBottomPx}px` }}
          className="!rounded-lg !border !border-separator !bg-raised/90 !shadow-sm backdrop-blur-md"
        />
      }
      afterFlow={pickers.element}
    >
      <MiniMap
        pannable
        zoomable
        style={{ marginBottom: `${cornerBottomPx}px` }}
        className="!h-28 !w-44 !rounded-lg !border !border-separator !bg-raised/90 !shadow-md backdrop-blur-md max-md:hidden"
        maskColor="color-mix(in oklab, var(--surface-sheet) 65%, transparent)"
      />
      <Panel
        position="top-left"
        className="flex items-center gap-1 rounded-lg border border-separator/75 bg-raised/88 px-2 py-1 shadow-xs backdrop-blur-md"
      >
        <Breadcrumb
          rootTitle={rootTitle}
          title={space.title}
          onRename={(title) => {
            edit(renameSpace(title))
            useCanvasView.getState().renameCrumb(spaceId, title)
          }}
        />
        <Menu>
          <MenuTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="Board actions"
                title="Board actions"
                className="size-6 text-ink-muted hover:text-ink"
              />
            }
          >
            <MoreHorizontal className="size-3.5" />
          </MenuTrigger>
          <MenuPopup side="bottom" align="start" sideOffset={6}>
            <MenuItem onClick={() => startCanvas.mutate({ projectId })}>
              <Workflow className="size-3.5" />
              New canvas
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              onClick={() =>
                downloadJsonCanvas(spaceId, space.title).catch((e) =>
                  useCanvasView.setState({ notice: describeError(e) }),
                )
              }
            >
              <Download className="size-3.5" />
              Export as JSON Canvas
            </MenuItem>
            <MenuItem
              onClick={() =>
                pickAndImportJsonCanvas((message) =>
                  useCanvasView.setState({ notice: message }),
                )
              }
            >
              <Upload className="size-3.5" />
              Import JSON Canvas
            </MenuItem>
          </MenuPopup>
        </Menu>
        <ExportToFolder title={space.title} space={space} />
      </Panel>
      {selectedConnection && (
        <Panel position="top-center">
          <EdgeEditor
            connection={selectedConnection}
            onStyle={(next) => edit(restyleEdgeOp(next))}
            onLabel={(label) => edit(labelEdgeOp(selectedConnection, label))}
            onDisconnect={() =>
              edit(disconnectOp(new Set([selectedConnection.id])))
            }
          />
        </Panel>
      )}
      {selectedGroup && (
        <Panel position="top-center">
          <FrameEditor
            group={selectedGroup}
            onChange={(next) => edit(editFrameOp(next))}
          />
        </Panel>
      )}
      {!!space.groups?.length && (
        <Panel position="center-left">
          <FrameList
            groups={space.groups}
            selected={selectedFrames}
            onJump={jumpToFrame}
          />
        </Panel>
      )}
      <Panel
        position="top-right"
        className="flex flex-col items-end gap-1 text-xs"
      >
        <div className="flex items-center gap-2">
          <SaveState spaceId={spaceId} />
          <ComputeMachinePopover variant="pill" />
        </div>
        {pickers.uploading && (
          <span className="text-ink-muted">
            Uploading {pickers.uploading}…
          </span>
        )}
        {(pickers.error ?? problem ?? notice) && (
          <span className="text-error-ink">
            {pickers.error ?? problem ?? notice}
          </span>
        )}
      </Panel>
      <Panel
        position="bottom-center"
        style={{ marginBottom: `${bottomDockMarginPx}px` }}
        className="flex flex-col items-center gap-2 transition-[margin-bottom] duration-150 ease-out motion-reduce:transition-none"
      >
        {!nodes.length && (
          <p className="rounded-lg border border-separator/70 bg-raised/85 px-3 py-1.5 text-xs text-ink-muted backdrop-blur-md">
            Double-click for a note, drop files here, or start a computational
            canvas to run artifacts &amp; GPU workflows.
          </p>
        )}
        <div className="flex items-center gap-1.5">
          <NoteKindBar onAction={onBarAction} />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={startCanvas.isPending}
            onClick={() => startCanvas.mutate({ projectId })}
            className="h-11 gap-1.5 rounded-xl border-separator bg-raised px-3 text-xs font-medium text-ink shadow-md hover:bg-hover"
            title="Start a new canvas in this space"
          >
            <Workflow aria-hidden="true" className="size-4 text-ink-muted" />
            New canvas
          </Button>
        </div>
      </Panel>
    </SharedCanvasHost>
  )
}

/** Spaces mode: the active project's canvas, or an independent spatial canvas inside it. */
export function Canvas({ requestedSpaceId }: { requestedSpaceId?: string }) {
  const { project, isPending } = useActiveProject()
  const crumb = useCanvasView((s) => s.trail.at(-1))
  const setProject = useCanvasView((s) => s.setProject)
  const switchTo = useCanvasView((s) => s.switchTo)
  const backTo = useCanvasView((s) => s.backTo)
  const projectId = project?.projectId
  useLayoutEffect(() => {
    if (projectId) setProject(projectId)
  }, [projectId, setProject])

  useEffect(() => {
    if (!project) return
    const rootSeed = projectSeed(project.projectId, project.title)
    if (!requestedSpaceId || requestedSpaceId === rootSeed.spaceId) {
      if (useCanvasView.getState().trail.length > 0 && requestedSpaceId === rootSeed.spaceId) {
        backTo(-1)
      }
      return
    }
    const current = useCanvasView.getState().trail.at(-1)
    if (current?.spaceId !== requestedSpaceId) {
      switchTo({ spaceId: requestedSpaceId, title: requestedSpaceId })
    }
  }, [project, requestedSpaceId, switchTo, backTo])

  if (!project)
    return (
      <p className="p-6 text-sm text-ink-muted">
        {isPending ? 'Loading the space…' : 'No space to show.'}
      </p>
    )
  const seed: SpaceSeed = crumb
    ? { kind: 'custom', ...crumb }
    : projectSeed(project.projectId, project.title)
  return (
    <SharedCanvasProvider key={seed.spaceId}>
      <Surface
        seed={seed}
        rootTitle={project.title}
        projectId={project.projectId}
      />
    </SharedCanvasProvider>
  )
}
