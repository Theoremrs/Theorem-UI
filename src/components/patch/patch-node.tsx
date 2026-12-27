// SOURCING: @xyflow/react (NodeProps, Handle, NodeResizeControl, useConnection),
// lucide-react icons, and the patch store. The look is TouchDesigner's network
// (network.css): a square tile in the colour of what it carries, connectors as tabs on
// its edges, flags on it and its name under it. Every node is one container and wears
// one of two faces, chosen from its operator's spec (lib/patch/role): an input holds
// what a person put in; a transformer does work and has Run. An input holding one 3D model
// is the exception to the tile: the model stands on the ground itself (model-stand). What a transformer made is drawn beside
// it as its own tile (result-node.tsx). Nothing here knows an operator id.
import {
  Handle,
  NodeResizeControl,
  Position,
  ResizeControlVariant,
  useConnection,
  useStore as useFlowStore,
  useUpdateNodeInternals,
} from '@xyflow/react'
import type { NodeProps, Node as FlowNode } from '@xyflow/react'
import { Eye, Plus, Power, SlidersHorizontal } from 'lucide-react'
import { QueryClientContext } from '@tanstack/react-query'
import { memo, useContext, useEffect, useMemo, useState } from 'react'
import { isEditableFocusTarget } from '@/components/canvas-host/shared-canvas-host'
import { Badge } from '@/components/coss/badge'
import { assetUrl } from '@/lib/patch/assets'
import {
  BODY_HANDLE,
  inHandle,
  outHandle,
  paramHandle,
  targetHandleOf,
} from '@/lib/patch/connect'
import { itemsOf, kindLabel } from '@/lib/patch/kinds'
import { drawableModel } from '@/lib/patch/models'
import { readPart } from '@/lib/patch/part'
import {
  familyOfItems,
  familyOfKinds,
  familyOfNode,
  nodeName,
} from '@/lib/patch/look'
import type { Family } from '@/lib/patch/look'
import { uiOf, uiWith } from '@/lib/patch/place'
import { MADE_BELOW, resultItems, resultPutAway } from '@/lib/patch/result'
import {
  essentialFields,
  hasImageRolePorts,
  heldField,
} from '@/lib/patch/role'
import { humanize, paramFields, shownValue } from '@/lib/patch/schema'
import { usePatch, usePatchStore } from '@/lib/patch/store'
import type {
  Effect,
  Item,
  JsonValue,
  Node,
  OperatorSpec,
  PortSpec,
} from '@/lib/patch/types'
import { zoomTierFor } from '@/lib/patch/zoom'
import { cn } from '@/lib/utils'
import { OutputHistoryStrip } from './block-inspector'
import { useCanvasActions } from './canvas-actions'
import { CompareFace } from './compare-node'
import {
  ImageRoleEditor,
  IncomingRoleSummary,
  resolveConnectedImages,
} from './image-role-editor'
import { InputSurface } from './input-surface'
import { InvestigationFace } from './investigation-face'
import { ModelStand } from './model-stand'
import { MotifFace } from './motif-face'
import { PartStand } from './part-stand'
import { MARK_LABEL, doesWork, nodeLook, runLabel } from './node-state'
import { cancelBlockRun, useRunGoing } from './run-control'
import type { Mark } from './node-state'
import { NodeProgramApproval } from './node-program-approval'
import { ParamControl } from './param-widgets'

export type PatchFlowNode = FlowNode<{ nodeId: string; label: string }, 'patch'>

/** A connector: a tab on the tile's edge, in the colour of what it takes or gives. */
export const SOCKET = 'td-socket !z-10 transition-opacity'

const EFFECT_HINT: Record<Effect, string | undefined> = {
  pure: undefined,
  reads: 'looks things up',
  generates: 'makes something new',
  acts: 'changes things',
}

const MARK_DOT: Record<Mark, string> = {
  running: 'bg-primary animate-pulse',
  awaiting_approval: 'bg-sky-500/85',
  parked: 'bg-amber-500/85',
  interrupted: 'bg-amber-500/85',
  done: 'bg-emerald-500/85',
  stale: 'border border-ink-faint bg-transparent',
  waiting: 'bg-amber-500/85',
  failed: 'bg-destructive',
  empty: 'hidden',
}

export function StateMark({ mark }: { mark: Mark }) {
  if (mark === 'empty') return null
  return (
    <span
      data-mark={mark}
      title={MARK_LABEL[mark]}
      className="inline-flex shrink-0 items-center"
    >
      <span
        aria-hidden="true"
        className={cn('td-light', MARK_DOT[mark])}
      />
      <span className="sr-only">{MARK_LABEL[mark]}</span>
    </span>
  )
}

/** The small "what next" button on a node's edge: add a transformer fed by this node. */
export function AddAfter({ nodeId }: { nodeId: string }) {
  const actions = useCanvasActions()
  if (!actions) return null
  return (
    <button
      type="button"
      aria-label="Do something with this"
      title="Do something with this"
      onClick={() => actions.addAfter(nodeId)}
      className="nodrag absolute -end-3 -bottom-3 z-10 hidden size-8 items-center justify-center rounded-md border border-separator bg-raised text-ink-muted group-hover/node:flex hover:border-focus hover:text-ink focus-visible:flex"
    >
      <Plus aria-hidden="true" className="size-3" />
    </button>
  )
}

// Sockets stand centred on a node's edge, each a full pointer target from the next.
const SOCKET_STEP = 24
/** Universal input anchor on the top-left shoulder, kept clear of explicit port sockets. */
export const UNIVERSAL_HANDLE_TOP = 16
/** First explicit input port Y coordinate, well below UNIVERSAL_HANDLE_TOP so handles never overlap. */
export const IN_SOCKET_START = 38
export const inputSocketTop = (index: number) =>
  IN_SOCKET_START + index * SOCKET_STEP
/** A block's body: two lines of text with room around them. */
const BODY_MIN = 64
/** How tall a block's body is: taller when a side has more sockets than fit. */
const bodyHeight = (ins: number, outs: number) =>
  Math.max(
    BODY_MIN,
    ins > 0 ? IN_SOCKET_START + (ins - 1) * SOCKET_STEP + 16 : BODY_MIN,
    outs * SOCKET_STEP + 16,
  )

/**
 * A node's sockets along one edge. Their names stay out of the way: they show while a
 * wire is being drawn, when the node is opened, or under the pointer.
 */
export function EdgeSockets({
  side,
  ports,
  idFor,
  named,
  quiet,
  band,
  offsetForUniversal = false,
}: {
  side: 'in' | 'out'
  ports: ReadonlyArray<PortSpec>
  idFor: (port: string) => string
  /** Show the names now. */
  named: boolean
  /** Hide a socket that has nothing to say until the pointer is over the node. */
  quiet?: (port: PortSpec) => boolean
  /**
   * The height of the part of the edge the sockets centre on (a block's body).
   * Without it they centre on the whole edge.
   */
  band?: number
  /** Space input sockets below the universal drop anchor so handles never collide vertically. */
  offsetForUniversal?: boolean
}) {
  return (
    <>
      {ports.map((port, index) => (
        <div
          key={port.name}
          data-family={familyOfKinds(port.kinds)}
          className={cn(
            'absolute h-0 w-0',
            side === 'in' ? 'start-0' : 'end-0',
          )}
          style={{
            top:
              side === 'in' && offsetForUniversal
                ? `${inputSocketTop(index)}px`
                : `calc(${band === undefined ? '50%' : `${band / 2}px`} + ${
                    (index - (ports.length - 1) / 2) * SOCKET_STEP
                  }px)`,
          }}
        >
          <Handle
            type={side === 'in' ? 'target' : 'source'}
            id={idFor(port.name)}
            position={side === 'in' ? Position.Left : Position.Right}
            title={port.description || port.title || humanize(port.name)}
            className={cn(
              SOCKET,
              quiet?.(port) && 'opacity-0 group-hover/node:opacity-100',
            )}
          />
          <span
            data-slot="socket-name"
            className={cn(
              'pointer-events-none absolute top-0 -translate-y-1/2 rounded-sm bg-raised/95 px-1 text-[10.5px] leading-4 tabular-nums whitespace-nowrap text-ink-muted transition-opacity',
              side === 'in' ? 'end-2.5' : 'start-2.5',
              named ? 'opacity-100' : 'opacity-0',
            )}
          >
            {port.title || humanize(port.name)}
          </span>
        </div>
      ))}
    </>
  )
}

/**
 * The name under a tile, as TouchDesigner writes it, and beside it what the node is
 * doing when that is worth saying. Double-click the name (or press Enter on it) to give
 * the node a name of your own; clear it to go back to the one it was given.
 */
export function NameUnder({
  node,
  title,
  mark,
  inside = false,
  interactive = true,
}: {
  node: Node
  /** The kind's title, which the given name is made from. */
  title: string
  mark?: Mark
  /** Written in the node's own text, under its title, instead of under the tile. */
  inside?: boolean
  /** Disable inline rename button when zoomed out to distant/overview tiers. */
  interactive?: boolean
}) {
  const store = usePatchStore()
  const patch = usePatch((state) => state.view?.patch)
  const [renaming, setRenaming] = useState(false)
  if (!patch) return null
  const name = nodeName(patch, node, title)
  const commit = (typed: string) => {
    setRenaming(false)
    const label = typed.trim()
    if (label === (node.label ?? '')) return
    store
      .getState()
      .edit([{ edit: 'set_label', node_id: node.id, label: label || null }])
  }
  // A skipped transformer does nothing, so that is the thing to say about it.
  const saying = node.disabled
    ? 'skipped'
    : mark && mark !== 'done' && mark !== 'empty'
      ? MARK_LABEL[mark].toLowerCase()
      : undefined
  return (
    <div
      data-slot="node-name"
      data-inside={inside || undefined}
      className="td-under"
    >
      {renaming ? (
        <input
          autoFocus
          aria-label="Name"
          defaultValue={node.label ?? ''}
          placeholder={name}
          className="td-name-field nodrag nopan"
          onFocus={(event) => event.currentTarget.select()}
          onBlur={(event) => commit(event.currentTarget.value)}
          onKeyDown={(event) => {
            // The canvas has its own keys; while a name is typed they are the field's.
            event.stopPropagation()
            // Enter that confirms a composed character is not the end of the name.
            if (event.nativeEvent.isComposing || event.keyCode === 229) return
            if (event.key === 'Enter') event.currentTarget.blur()
            else if (event.key === 'Escape') {
              event.currentTarget.value = node.label ?? ''
              event.currentTarget.blur()
            }
          }}
        />
      ) : interactive ? (
        <button
          type="button"
          title="Double-click to rename"
          className="td-name nodrag inline-flex min-h-9 items-center py-1"
          onDoubleClick={(event) => {
            event.stopPropagation()
            setRenaming(true)
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== 'F2') return
            event.preventDefault()
            event.stopPropagation()
            setRenaming(true)
          }}
        >
          {name}
        </button>
      ) : (
        <span className="td-name">{name}</span>
      )}
      {saying && (
        <span
          className="td-state"
          data-mark={node.disabled ? 'skipped' : mark}
          aria-hidden="true"
        >
          {saying}
        </span>
      )}
    </div>
  )
}

/** The flag that skips a block: what reaches it goes straight on to what it feeds. */
function SkipFlag({ node }: { node: Node }) {
  const store = usePatchStore()
  const off = node.disabled === true
  return (
    <button
      type="button"
      aria-label="Skip this block"
      aria-pressed={off}
      title={
        off
          ? 'Skipped: what reaches this block goes straight on. Click to use it again.'
          : 'Skip this block'
      }
      onClick={() =>
        store
          .getState()
          .edit([{ edit: 'set_disabled', node_id: node.id, disabled: !off }])
      }
      className="td-flag td-quiet nodrag"
    >
      <Power aria-hidden="true" className="size-3.5" />
    </button>
  )
}

/** Keep wires anchored when a node's sockets move without the node changing size. */
function useSocketsMoved(nodeId: string, signature: string) {
  const update = useUpdateNodeInternals()
  useEffect(() => {
    update(nodeId)
  }, [update, nodeId, signature])
}

function InputFace({
  node,
  spec,
  held,
  selected,
}: {
  node: Node
  spec: OperatorSpec
  held: string
  selected: boolean
}) {
  const store = usePatchStore()
  const actions = useCanvasActions()
  const open = uiOf(node).open === true
  const rawZoomTier = useFlowStore((state) => zoomTierFor(state.transform[2]))
  const zoomTier = open ? 'focused' : rawZoomTier
  // An input is its content. Anything else it can be told is behind the settings mark.
  const others = useMemo(
    () => paramFields(spec).filter((field) => field.name !== held),
    [spec, held],
  )
  const setParam = (name: string, value: JsonValue) =>
    store
      .getState()
      .edit([{ edit: 'set_param', node_id: node.id, name, value }])
  const items = itemsOf(node.params?.[held])
  // Nothing in it yet means someone is about to type.
  const family: Family = items.length > 0 ? familyOfItems(items) : 'text'
  // One 3D model, and nothing else: it stands on the ground with no tile around it.
  const only = items.length === 1 ? items[0] : undefined
  // A part (a script that makes a solid) stands the same way, its parameters under it.
  const part = only ? readPart(only) : undefined
  const model = only && !part ? drawableModel(only) : undefined
  const bare = Boolean(model || part)
  return (
    <div
      data-slot="patch-node"
      data-node-id={node.id}
      data-face="input"
      data-bare={bare ? '' : undefined}
      data-family={family}
      data-zoom-tier={zoomTier}
      data-selected={selected || undefined}
      className={cn(
        bare ? 'td-bare' : 'td-tile',
        'group/node w-full min-w-48',
        // Another input held over this one: letting go adds it here.
        'in-[.patch-combine-target]:border-focus in-[.patch-combine-target]:ring-2 in-[.patch-combine-target]:ring-focus/40',
      )}
    >
      {/* An input takes nothing from a wire; this only keeps an old wire into it drawn. */}
      <Handle
        type="target"
        id={BODY_HANDLE}
        position={Position.Left}
        isConnectable={false}
        className={cn(SOCKET, '!top-4 pointer-events-none opacity-0')}
      />
      <NodeResizeControl
        variant={ResizeControlVariant.Line}
        position="right"
        minWidth={192}
        maxWidth={960}
        className="!z-[1] !w-2 !border-0 !bg-transparent"
        onResizeEnd={(_, size) =>
          store.getState().edit([
            {
              edit: 'set_ui',
              node_id: node.id,
              ui: uiWith(node, { w: Math.round(size.width) }),
            },
          ])
        }
      />
      {only && part ? (
        <PartStand
          node={node}
          item={only}
          part={part}
          items={items}
          selected={selected}
          onChange={(next) => setParam(held, next)}
        />
      ) : only && model ? (
        <ModelStand
          node={node}
          item={only}
          model={model}
          items={items}
          onChange={(next) => setParam(held, next)}
        />
      ) : (
        <InputSurface
          nodeId={node.id}
          items={items}
          zoomTier={zoomTier}
          onChange={(next) => setParam(held, next)}
          onAddAfter={actions ? () => actions.addAfter(node.id) : undefined}
          onLeave={actions ? () => actions.select(node.id) : undefined}
          onDiscard={() =>
            store.getState().edit([{ edit: 'remove_node', node_id: node.id }])
          }
        />
      )}
      {others.length > 0 && (
        <SettingsMark
          node={node}
          open={open}
          className={cn(
            'td-quiet absolute top-1.5',
            bare ? 'start-1' : 'end-1',
          )}
        />
      )}
      {open && others.length > 0 && (
        <div className="td-part flex flex-col gap-2 px-3 py-2.5">
          {others.map((field) => (
            <ParamControl
              key={field.name}
              field={field}
              value={shownValue(field, node.params)}
              onChange={(value) => setParam(field.name, value)}
            />
          ))}
        </div>
      )}
      <EdgeSockets
        side="out"
        ports={spec.outputs.slice(0, 1)}
        idFor={outHandle}
        named={false}
      />
      <AddAfter nodeId={node.id} />
      <NameUnder
        node={node}
        title={spec.title}
        interactive={zoomTier === 'working' || zoomTier === 'focused'}
      />
    </div>
  )
}

function SettingsMark({
  node,
  open,
  className,
}: {
  node: Node
  open: boolean
  className?: string
}) {
  const store = usePatchStore()
  return (
    <button
      type="button"
      aria-label="Settings"
      aria-expanded={open}
      title={open ? 'Hide settings' : 'Show settings'}
      onClick={() =>
        // How a node is shown is not something to undo.
        store.getState().edit(
          [
            {
              edit: 'set_ui',
              node_id: node.id,
              ui: uiWith(node, { open: open ? null : true }),
            },
          ],
          { record: false },
        )
      }
      className={cn('td-flag nodrag', className)}
    >
      <SlidersHorizontal aria-hidden="true" className="size-3.5" />
    </button>
  )
}

function StepFace({
  node,
  spec,
  selected,
}: {
  node: Node
  spec: OperatorSpec | undefined
  selected: boolean
}) {
  const nodeId = node.id
  const store = usePatchStore()
  const patch = usePatch((state) => state.view?.patch)
  const status = usePatch((state) => state.view?.status[nodeId])
  const allStatus = usePatch((state) => state.view?.status)
  const lastRun = usePatch((state) => state.lastRun[nodeId])
  const pendingProgram = usePatch((state) => state.pendingPrograms[nodeId])
  const running = usePatch((state) => nodeId in state.running)
  const runGoing = useRunGoing(nodeId, spec?.effect)
  const queryClient = useContext(QueryClientContext)
  const diagnostics = usePatch((state) => state.view?.diagnostics)
  const wiring = useConnection((connection) => connection.inProgress)
  const wiringFromNode = useConnection((connection) => connection.fromNode?.id)
  const actions = useCanvasActions()
  const open = uiOf(node).open === true
  const rawZoomTier = useFlowStore((state) => zoomTierFor(state.transform[2]))
  const [focusLocked, setFocusLocked] = useState(false)
  const zoomTier = open
    ? 'focused'
    : focusLocked && (rawZoomTier === 'distant' || rawZoomTier === 'overview')
      ? 'working'
      : rawZoomTier
  const isCompare = spec?.id === 'compare'
  const isInvestigation =
    spec?.id === 'spatial.investigate' ||
    spec?.id === 'tool:inquiry_next_observation' ||
    spec?.hints?.face === 'investigation'
  const isMotif =
    spec?.id === 'spatial.motif' ||
    spec?.id === 'tool:motif_derive' ||
    spec?.id === 'tool:motif_evaluate' ||
    spec?.hints?.face === 'motif'

  const fields = useMemo(() => paramFields(spec), [spec])
  const essential = useMemo(() => essentialFields(spec, fields), [spec, fields])
  const wiredInto = useMemo(() => {
    const handles = new Set<string>()
    for (const wire of patch?.wires ?? [])
      if (wire.to.node === nodeId) handles.add(targetHandleOf(wire, spec))
    return handles
  }, [patch?.wires, nodeId, spec])
  const resolvedImages = useMemo(() => {
    if (!patch || !spec) {
      return {
        active: [],
        excluded: [],
        wireIds: new Set<string>(),
        distinctActiveAssetCount: 0,
      }
    }
    const showEditor =
      hasImageRolePorts(spec) ||
      spec.id === 'generate.image' ||
      spec.hints?.model_capability === 'image_generate'
    if (!showEditor) {
      return {
        active: [],
        excluded: [],
        wireIds: new Set<string>(),
        distinctActiveAssetCount: 0,
      }
    }
    return resolveConnectedImages({
      patch,
      status: allStatus,
      node,
      spec,
      specFor: (op) => store.getState().specFor(op),
    })
  }, [patch, allStatus, node, spec, store])
  const connectedImageWireIds = resolvedImages.wireIds
  const totalConnectedImages = resolvedImages.active.length
  const totalConnectedWithExcluded =
    resolvedImages.active.length + resolvedImages.excluded.length
  const modelImageCount =
    node.params?.mode === 'batch'
      ? Math.min(1, resolvedImages.distinctActiveAssetCount)
      : resolvedImages.distinctActiveAssetCount
  // Hide raw `mode` select when ImageRoleEditor renders the rich SegmentedControl.
  const hideModeWidget =
    hasImageRolePorts(spec) &&
    (totalConnectedImages >= 2 || totalConnectedWithExcluded >= 2)
  // Closed, a block shows what it needs to be used; a setting driven by a wire stays
  // in view so the wire has somewhere to land.
  const shown = (
    open || zoomTier === 'focused'
      ? fields
      : fields.filter(
          (field) =>
            essential.includes(field) || wiredInto.has(paramHandle(field.name)),
        )
  ).filter(
    (field) =>
      !(hideModeWidget && field.name === 'mode') &&
      !(isCompare && (field.name === 'selected' || field.name === 'view')),
  )
  useSocketsMoved(
    nodeId,
    `${open}:${zoomTier}:${shown.map((field) => field.name).join()}`,
  )

  if (!patch) return null
  // The title says what kind of transformer this is; the name under it says which one.
  const title = spec?.title || node.op
  const titleOf = (id: string) => {
    const other = patch.nodes.find((candidate) => candidate.id === id)
    if (!other) return id
    return other.label || store.getState().specFor(other.op)?.title || other.op
  }
  const look = spec
    ? nodeLook({
        nodeId,
        patch,
        status,
        lastRun,
        pendingProgram,
        running,
        titleOf,
      })
    : {
        mark: 'failed' as const,
        message: 'This block is not available here',
        outputs: undefined,
      }
  const action = runLabel(spec, status)
  const works = doesWork(spec, patch, nodeId)
  const about = [spec?.summary, spec ? EFFECT_HINT[spec.effect] : undefined]
    .filter(Boolean)
    .join(' · ')
  const notes = (diagnostics ?? []).filter(
    (found) =>
      found.node_id === nodeId &&
      !found.wire_id &&
      (found.level === 'warning' || found.level === 'problem') &&
      found.code !== 'unknown_operator',
  )
  const conversions = lastRun?.conversions ?? []
  const inputs = spec?.inputs ?? []
  const outputs = spec?.outputs ?? []
  const family = familyOfNode(spec, look.outputs)
  const body = bodyHeight(inputs.length, outputs.length)
  const isDropTarget =
    wiring && inputs.length > 0 && wiringFromNode !== nodeId
  const previewThumbUrl = (() => {
    const outItems: Array<Item> = Object.values(look.outputs ?? {}).flat()
    const firstImg = outItems.find((item) =>
      item.kind.toLowerCase().startsWith('image/'),
    )
    if (firstImg) {
      const contentUrl = firstImg.meta?.contentUrl
      if (typeof contentUrl === 'string' && contentUrl) return contentUrl
      if (firstImg.body.at === 'ref')
        return assetUrl(firstImg.body.uri, { preview: 256 })
    }
    return resolvedImages.active[0]?.thumbnailUrl
  })()
  const activeModelName =
    typeof node.params?.model === 'string' && node.params.model
      ? node.params.model.split('/').at(-1)
      : undefined

  const setParam = (name: string, value: JsonValue) =>
    store.getState().edit([{ edit: 'set_param', node_id: nodeId, name, value }])

  return (
    <div
      data-slot="patch-node"
      data-node-id={nodeId}
      data-face="transformer"
      data-op={node.op}
      data-family={family}
      data-zoom-tier={zoomTier}
      data-selected={selected || undefined}
      data-drop-target={isDropTarget || undefined}
      data-off={node.disabled || undefined}
      onFocusCapture={(event) => {
        if (isEditableFocusTarget(event.target)) setFocusLocked(true)
      }}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          setFocusLocked(false)
      }}
      className="td-tile group/node"
    >
      {/* Universal block connection anchor: dropping anywhere on the block lands here. */}
      <Handle
        type="target"
        id={BODY_HANDLE}
        position={Position.Left}
        title="Connect input to this block"
        style={{ top: UNIVERSAL_HANDLE_TOP }}
        className={cn(
          SOCKET,
          inputs.length === 0 &&
            !wiredInto.has(BODY_HANDLE) &&
            'pointer-events-none opacity-0',
        )}
      />
      {/* The body: what this is and which one, then its flags, then Run, set in from
          the edge so it is not mistaken for the socket there. */}
      <div className="td-body" style={{ minHeight: body }}>
        <div className="td-text">
          <StateMark
            mark={
              isCompare &&
              (look.mark === 'stale' ||
                look.mark === 'empty' ||
                look.mark === 'running')
                ? 'done'
                : look.mark
            }
          />
          <span className="td-title" title={about || undefined}>
            {title}
          </span>
          <NameUnder
            node={node}
            title={title}
            mark={
              isCompare &&
              (look.mark === 'stale' ||
                look.mark === 'empty' ||
                look.mark === 'running')
                ? 'done'
                : look.mark
            }
            inside
            interactive={zoomTier === 'working' || zoomTier === 'focused'}
          />
        </div>
        <div className="td-flags">
          {actions && works && !isCompare && resultPutAway(node) && resultItems(status) && (
            // Only while the card is away: the way to get it back.
            <button
              type="button"
              aria-label="Show what this made"
              title="Show what this made"
              onClick={() => actions.showResult(nodeId)}
              className="td-flag nodrag"
            >
              <Eye aria-hidden="true" className="size-3.5" />
            </button>
          )}
          {spec && <SkipFlag node={node} />}
          {(fields.length > 0 || isInvestigation || isMotif || isCompare) && (
            <SettingsMark node={node} open={open} className="td-quiet" />
          )}
        </div>
        {(zoomTier === 'working' || zoomTier === 'focused') &&
          works &&
          !isCompare &&
          (runGoing ? (
            <button
              type="button"
              onClick={() =>
                void cancelBlockRun(store, nodeId, queryClient)
              }
              data-running=""
              className="td-run nodrag"
            >
              {running ? 'Stop' : 'Cancel'}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void store.getState().run(nodeId, action.force)}
              className="td-run nodrag"
            >
              {action.label}
            </button>
          ))}
      </div>
      {/* A result card under this transformer hangs from here. */}
      <Handle
        type="source"
        id={MADE_BELOW}
        position={Position.Bottom}
        isConnectable={false}
        className={cn(SOCKET, '!left-6 pointer-events-none opacity-0')}
      />

      {!spec && (
        // A transformer that is not available still keeps its wires drawn.
        <Handle
          type="source"
          id={outHandle('out')}
          position={Position.Right}
          className={cn(SOCKET, 'opacity-0')}
        />
      )}

      {(zoomTier === 'distant' || zoomTier === 'overview') &&
        (look.mark === 'awaiting_approval' ||
          look.mark === 'parked' ||
          look.mark === 'interrupted' ||
          look.mark === 'failed') && (
          // Far out a dot is not enough: say what this block is waiting for.
          <div className="td-part px-3 py-1.5">
            <Badge
              data-slot="attention-label"
              variant={look.mark === 'failed' ? 'error' : 'warning'}
              className={zoomTier === 'distant' ? 'text-base' : undefined}
            >
              {MARK_LABEL[look.mark]}
            </Badge>
          </div>
        )}

      {zoomTier === 'distant' && previewThumbUrl && (
        <div className="td-part p-1.5">
          <img
            src={previewThumbUrl}
            alt={title}
            className="h-16 w-full rounded-sm object-cover"
          />
        </div>
      )}

      {zoomTier === 'overview' && (
        <div className="td-part flex flex-col gap-1.5 px-3 py-2 text-[11px] text-ink-muted">
          {previewThumbUrl && (
            <img
              src={previewThumbUrl}
              alt={title}
              className="h-24 w-full rounded-sm object-cover"
            />
          )}
          <div className="flex flex-wrap items-center gap-1">
            {activeModelName && (
              <Badge size="sm" variant="secondary" className="text-[10px]">
                {activeModelName}
              </Badge>
            )}
            {totalConnectedImages > 0 && (
              <span className="tabular-nums">
                {hasImageRolePorts(spec)
                  ? `1 original · ${Math.max(0, totalConnectedImages - 1)} refs`
                  : `${totalConnectedImages} ${totalConnectedImages === 1 ? 'image' : 'images'}`}
              </span>
            )}
          </div>
        </div>
      )}

      {spec && isCompare && (
        <CompareFace node={node} spec={spec} zoomTier={zoomTier} />
      )}

      {spec && isInvestigation && (
        <InvestigationFace node={node} spec={spec} zoomTier={zoomTier} />
      )}

      {spec && isMotif && (
        <MotifFace node={node} spec={spec} zoomTier={zoomTier} />
      )}

      {(zoomTier === 'working' || zoomTier === 'focused') &&
        pendingProgram && (
          <NodeProgramApproval patchNodeId={nodeId} pending={pendingProgram} />
        )}

      {(zoomTier === 'working' || zoomTier === 'focused') && open && about && (
        <p className="td-part px-4 py-2 text-[11px] leading-snug text-ink-faint">
          {about}
        </p>
      )}

      {(zoomTier === 'working' || zoomTier === 'focused') && shown.length > 0 && (
        <div className="td-part flex flex-col gap-2 py-2.5">
          {shown.map((field) => {
            const driven = wiredInto.has(paramHandle(field.name))
            return (
              <div key={field.name} className="relative px-4">
                <Handle
                  type="target"
                  id={paramHandle(field.name)}
                  position={Position.Left}
                  title={`Set ${field.label} from a wire`}
                  className={cn(
                    SOCKET,
                    '!top-2.5',
                    !driven &&
                      !wiring &&
                      (open
                        ? 'opacity-0 group-hover/node:opacity-100'
                        : 'pointer-events-none opacity-0'),
                  )}
                />
                {driven ? (
                  <span className="flex items-center justify-between text-[11px] text-ink-muted">
                    <span>{field.label}</span>
                    <span className="td-value">from a wire</span>
                  </span>
                ) : (
                  <ParamControl
                    field={field}
                    value={shownValue(field, node.params)}
                    bare={!open}
                    spec={spec}
                    params={node.params}
                    connectedImageCount={modelImageCount}
                    onChange={(value) => setParam(field.name, value)}
                    onSetParam={setParam}
                  />
                )}
              </div>
            )
          })}
        </div>
      )}

      {(zoomTier === 'working' || zoomTier === 'focused') &&
        spec &&
        !isCompare &&
        totalConnectedWithExcluded > 0 && (
          <ImageRoleEditor node={node} spec={spec} />
        )}

      {(zoomTier === 'working' || zoomTier === 'focused') &&
        spec &&
        !isCompare && (
          <IncomingRoleSummary
            node={node}
            spec={spec}
            excludeWireIds={connectedImageWireIds}
          />
        )}

      {zoomTier === 'focused' && (
        <div className="td-part px-3 py-2 empty:hidden">
          <OutputHistoryStrip nodeId={nodeId} compact />
        </div>
      )}

      {((!pendingProgram && look.message) ||
        notes.length > 0 ||
        conversions.length > 0) && (
        <div className="td-part flex flex-col gap-0.5 px-4 py-2 text-[11px] leading-snug">
          {!pendingProgram && look.message && (
            <p
              role={look.mark === 'failed' ? 'alert' : undefined}
              className={
                look.mark === 'failed' ? 'text-destructive' : 'text-ink-muted'
              }
            >
              {look.message}
            </p>
          )}
          {notes.map((found, index) => (
            <p key={index} className="text-ink-faint">
              {found.message}
            </p>
          ))}
          {conversions.map((conversion, index) => (
            <p key={`c${index}`} className="text-ink-faint">
              Turned {kindLabel(conversion.from)} into{' '}
              {kindLabel(conversion.to)}
            </p>
          ))}
        </div>
      )}

      <EdgeSockets
        side="in"
        ports={inputs}
        idFor={inHandle}
        named={wiring}
        offsetForUniversal
        quiet={(port) =>
          !wiring && !open && !wiredInto.has(inHandle(port.name))
        }
        band={body}
      />
      <EdgeSockets
        side="out"
        ports={outputs}
        idFor={outHandle}
        named={wiring && outputs.length > 1}
        band={body}
      />
      {outputs.length > 0 && <AddAfter nodeId={nodeId} />}
    </div>
  )
}

function PatchNodeView({ data, selected }: NodeProps<PatchFlowNode>) {
  const { nodeId } = data
  const node = usePatch((state) =>
    state.view?.patch.nodes.find((candidate) => candidate.id === nodeId),
  )
  const spec = usePatch((state) => (node ? state.specFor(node.op) : undefined))
  if (!node) return null
  const held = heldField(spec)
  return spec && held ? (
    <InputFace node={node} spec={spec} held={held} selected={selected} />
  ) : (
    <StepFace node={node} spec={spec} selected={selected} />
  )
}

export const PatchNode = memo(PatchNodeView)
