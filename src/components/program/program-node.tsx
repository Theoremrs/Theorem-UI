// SOURCING: React Flow UI BaseNode and LabeledHandle, reskinned, over @xyflow/react
// NodeProps and useUpdateNodeInternals. There is one node view, driven by the
// definition and its contract (SPEC-PROGRAM-CANVAS law: no per-kind component). Kinds
// differ by silhouette and glyph, never by hue.
import { useMutation, useQuery } from '@tanstack/react-query'
import { Position, useStore, useUpdateNodeInternals } from '@xyflow/react'
import {
  Ban,
  Download,
  RedoDot,
  SlidersHorizontal,
  SplitSquareHorizontal,
} from 'lucide-react'
import { memo, useEffect, useRef, useState } from 'react'
import type { NodeProps } from '@xyflow/react'
import type { ReactNode } from 'react'
import { BaseHandle } from '@/components/base-handle'
import { VideoPlayer } from '@/components/assistant-ui/elements/media-player'
import { Button } from '@/components/ui/button'
import {
  BaseNode,
  BaseNodeContent,
  BaseNodeHeader,
  BaseNodeHeaderTitle,
} from '@/components/base-node'
import { Icon, ProgramKindMark, PortClassMark } from '@/components/icons'
import {
  DatabaseSchemaNodeBody,
  DatabaseSchemaTableCell,
  DatabaseSchemaTableRow,
} from '@/components/database-schema-node'
import { LabeledHandle } from '@/components/labeled-handle'
import { cn } from '@/lib/utils'
import {
  listTables,
  programInterior,
  programKeys,
  tableColumns,
} from '@/lib/program/api'
import {
  PORT_COLOR,
  inputHandle,
  outputHandle,
  portClass,
} from '@/lib/program/flow'
import type { ProgramFlowNode } from '@/lib/program/flow'
import type {
  FieldType,
  ProcessLiveness,
  ProgramNode,
  ProgramPort,
} from '@/lib/program/contracts'
import { assetUrl } from '@/lib/program/media-api'
import {
  assetMediaKind,
  blockedBy,
  downloadFilename,
  unsupportedMediaType,
  videoValue,
} from '@/lib/program/media-contracts'
import { videoRatio } from './source-assets'
import { useOperations } from '@/lib/program/operations'
import {
  declaredParameters,
  formatDisplayLabel,
  wiredParameters,
} from '@/lib/program/parameters'
import { AFFORDANCE_BLOCK, useProgramDoc } from '@/lib/program/store'
import { describeError } from '@/lib/theorem/client'
import { ComboControl, ParameterWidgets } from './parameter-widgets'
import { useWorkbenchUi } from './workbench-ui'

type ZoomTier = 'far' | 'normal' | 'near'

const selectZoomTier = (state: {
  transform: [number, number, number]
}): ZoomTier => {
  const zoom = state.transform[2]
  if (zoom < 0.45) return 'far'
  if (zoom < 0.82) return 'normal'
  return 'near'
}

/**
 * ComfyUI / TouchDesigner operator tile framing: crisp 1px neutral border, uniform
 * subtle geometry, zero left-hand highlight rails, and clear family badge in header.
 */
const SILHOUETTE: Record<string, string> = {
  external_endpoint: 'rounded-lg',
  source: 'rounded-lg',
  sentinel: 'rounded-lg border-dashed',
  rule: 'rounded-lg',
  stochastic: 'rounded-lg',
  verify: 'rounded-lg',
  fold: 'rounded-lg',
  human_input: 'rounded-lg',
  sink: 'rounded-lg',
  compound:
    'rounded-lg shadow-[3px_3px_0_-1px_var(--surface-raised),3px_3px_0_0_var(--line-separator)]',
  view: 'rounded-lg',
}

function operatorFamilyBadge(node: ProgramNode): { tag: string; tone: string } {
  const id = node.block_id.toLowerCase()
  if (id.includes('.spatial.')) {
    return { tag: '3D', tone: 'text-cyan-400 bg-cyan-500/10' }
  }
  if (id.includes('.media.') || id.includes('image')) {
    return { tag: 'MEDIA', tone: 'text-rose-400 bg-rose-500/10' }
  }
  if (id.includes('.artifact.') || id.includes('observable') || id.includes('openui') || id.includes('html') || id.includes('mixed')) {
    return { tag: 'ART', tone: 'text-sky-400 bg-sky-500/10' }
  }
  if (id.includes('.compute.') || id.includes('.code.') || node.kind === 'rule') {
    return { tag: 'COMP', tone: 'text-emerald-400 bg-emerald-500/10' }
  }
  if (node.kind === 'compound') {
    return { tag: 'SUB', tone: 'text-violet-400 bg-violet-500/10' }
  }
  if (node.kind === 'source') {
    return { tag: 'SRC', tone: 'text-amber-400 bg-amber-500/10' }
  }
  if (node.kind === 'verify') {
    return { tag: 'CHK', tone: 'text-cyan-400 bg-cyan-500/10' }
  }
  if (node.kind === 'view') {
    return { tag: 'VIEW', tone: 'text-sky-400 bg-sky-500/10' }
  }
  return { tag: 'OP', tone: 'text-ink-muted bg-artifact' }
}

const LIVENESS: Record<
  Exclude<ProcessLiveness, 'dormant'>,
  { label: string; className: string; ring: string }
> = {
  running: {
    label: 'Running',
    className: 'bg-primary animate-pulse',
    ring: 'ring-2 ring-primary animate-pulse',
  },
  verifying: {
    label: 'Verifying',
    className: 'bg-primary',
    ring: 'ring-2 ring-primary',
  },
  parked: {
    label: 'Waiting on you',
    className: 'bg-amber-500',
    ring: 'ring-2 ring-amber-500',
  },
  refused: {
    label: 'Refused',
    className: 'bg-destructive',
    ring: 'ring-2 ring-destructive',
  },
  failed: {
    label: 'Failed',
    className: 'bg-destructive',
    ring: 'ring-2 ring-destructive',
  },
}

const COLLAPSE_ABOVE = 6

/** Bypass passes values through, one stroke; mute stops them, crossed strokes. */
const BYPASSED_HATCH =
  'repeating-linear-gradient(45deg, transparent 0 7px, var(--line-separator) 7px 8px)'
const MUTED_HATCH = `${BYPASSED_HATCH}, repeating-linear-gradient(-45deg, transparent 0 7px, var(--line-separator) 7px 8px)`

/** What a drag in progress says about a port: Theorem's answer, or not a place to land. */
function useDragState(nodeId: string, direction: 'in' | 'out', portId: string) {
  return useProgramDoc(
    (doc) =>
      doc.dragVerdicts[`${nodeId}:${direction}:${portId}`] ??
      (Object.keys(doc.dragVerdicts).length > 0 ? 'none' : undefined),
  )
}

const DRAG_ROW: Record<string, string> = {
  none: 'opacity-35',
  mismatch: 'opacity-35',
  compatible: '[&_.react-flow__handle]:scale-150',
  undetermined:
    '[&_.react-flow__handle]:scale-125 [&_.react-flow__handle]:!border-dashed',
}

function portHandle(
  port: ProgramPort,
  direction: 'in' | 'out',
  isConnected = true,
) {
  const shape = portClass(port.shape_id, Boolean(port.column_contract))
  const Glyph = PortClassMark[shape]
  const isInput = direction === 'in'
  const color = PORT_COLOR[shape]
  return {
    id: isInput ? inputHandle(port.id) : outputHandle(port.id),
    type: isInput ? ('target' as const) : ('source' as const),
    position: isInput ? Position.Left : Position.Right,
    title: formatDisplayLabel(port.id),
    icon: <Glyph className="size-3 shrink-0" style={{ color }} />,
    className: isInput
      ? 'h-full w-full justify-start gap-1.5 pl-2.5 pr-1.5 text-xs'
      : 'h-full w-full justify-end gap-1.5 pl-1.5 pr-2.5 text-xs',
    labelClassName: cn(
      'min-w-0 truncate px-0 font-sans text-xs',
      isConnected ? 'text-ink' : 'text-ink-muted',
    ),
    handleClassName:
      '!size-3 !border-2 transition-transform hover:scale-125',
    style: isConnected
      ? { background: color, borderColor: 'var(--surface-raised)' }
      : { background: 'var(--surface-raised)', borderColor: color },
  }
}

/** A wire that supplies a parameter can hand it back to the node's widget. */
function DemoteButton({
  nodeId,
  name,
  direction,
}: {
  nodeId: string
  name: string
  direction: 'in' | 'out'
}) {
  const demote = useProgramDoc((doc) => doc.demoteParameter)
  if (direction === 'out') return null
  return (
    <Button
      size="icon-xs"
      variant="ghost"
      aria-label={`Set ${name} on the node`}
      title={`Set ${name} on the node`}
      className="nodrag shrink-0 size-5 text-ink-faint hover:text-ink"
      onClick={() => demote(nodeId, name)}
    >
      <Icon.X className="size-3" />
    </Button>
  )
}

function PortRow({
  nodeId,
  port,
  direction,
  parameter,
  connected,
}: {
  nodeId: string
  port: ProgramPort
  direction: 'in' | 'out'
  parameter?: boolean
  connected?: boolean
}) {
  const drag = useDragState(nodeId, direction, port.id)
  return (
    <li
      data-slot-direction={direction}
      data-slot-connected={connected ? 'true' : undefined}
      className={cn(
        'relative flex h-6 w-full items-center',
        drag && DRAG_ROW[drag],
      )}
    >
      <LabeledHandle {...portHandle(port, direction, Boolean(connected))} />
      {parameter && (
        <DemoteButton nodeId={nodeId} name={port.id} direction={direction} />
      )}
    </li>
  )
}

/** A collapsed node keeps only the handles its wires land on, on its own edge. */
function ConnectedHandles({
  node,
  connected,
}: {
  node: ProgramNode
  connected?: Array<string>
}) {
  const ports = [
    ...node.inputs.map((port) => ({ port, direction: 'in' as const })),
    ...node.outputs.map((port) => ({ port, direction: 'out' as const })),
  ].filter(({ port, direction }) =>
    connected?.includes(`${direction}:${port.id}`),
  )
  return ports.map(({ port, direction }) => {
    const { id, type, position, style } = portHandle(port, direction)
    return (
      <BaseHandle
        key={id}
        id={id}
        type={type}
        position={position}
        style={style}
        className="!size-2.5 !border-2 !border-raised"
      />
    )
  })
}

/** Every node's frame: silhouette, header, state and the collapse that hides its body. */
function NodeFrame({
  id,
  data,
  selected,
  extent,
  zoomTier,
  onFocusCapture,
  onBlurCapture,
  children,
}: {
  id: string
  data: ProgramFlowNode['data']
  selected?: boolean
  /** Anything that changes which handles exist, so xyflow measures them again. */
  extent: string
  zoomTier: ZoomTier
  onFocusCapture?: () => void
  onBlurCapture?: (event: React.FocusEvent<HTMLDivElement>) => void
  children: ReactNode
}) {
  const {
    node,
    liveness,
    lint,
    pinned,
    stale,
    connected,
    undetermined,
    refused,
    unknown,
    ghost,
    proposed,
    collapsed,
  } = data
  const updateInternals = useUpdateNodeInternals()
  const setCollapsed = useProgramDoc((doc) => doc.setCollapsed)
  const openInspector = useWorkbenchUi((s) => s.openInspector)
  const setHoveredNodeId = useWorkbenchUi((s) => s.setHoveredNodeId)
  const outcome = useProgramDoc((doc) => doc.outcomes[id])
  const nodeProgress = useProgramDoc((doc) =>
    doc.runProgress?.nodeId === id ? doc.runProgress : null,
  )
  const Mark = ProgramKindMark[node.kind]
  const family = operatorFamilyBadge(node)
  const state = liveness === 'dormant' ? undefined : LIVENESS[liveness]
  const blocked = blockedBy(useOperations().get(node.block_id))
  const isExecuting = liveness === 'running' || liveness === 'verifying'
  const farCollapsed = zoomTier === 'far' || collapsed
  // Only when the handles move: React Flow measures a new node itself.
  const mounted = useRef(false)
  useEffect(() => {
    if (mounted.current) updateInternals(id)
    mounted.current = true
  }, [id, farCollapsed, extent, updateInternals])
  return (
    <BaseNode
      onFocusCapture={onFocusCapture}
      onBlurCapture={onBlurCapture}
      onMouseEnter={() => setHoveredNodeId(id)}
      onMouseLeave={() => {
        if (useWorkbenchUi.getState().hoveredNodeId === id) {
          setHoveredNodeId(undefined)
        }
      }}
      className={cn(
        'w-64 border border-separator bg-raised text-ink shadow-xs transition-colors hover:border-ink-faint/60 hover:ring-0',
        SILHOUETTE[node.kind],
        (node.bypassed || node.muted) && 'opacity-65',
        (undetermined || unknown || ghost) && 'border-dashed',
        ghost && 'opacity-50',
        (refused || unknown || proposed === 'removed') && 'border-destructive ring-2 ring-destructive/40',
        proposed === 'changed' && 'border-primary',
        isExecuting && !selected && 'border-primary ring-2 ring-primary/50',
        selected && 'border-focus ring-2 ring-focus/70',
      )}
      data-kind={node.kind}
      data-family={family.tag}
      data-zoom-tier={zoomTier}
      data-liveness={liveness}
      data-executing={isExecuting ? 'true' : undefined}
      data-mode={node.muted ? 'muted' : node.bypassed ? 'bypassed' : 'active'}
      data-undetermined={undetermined || undefined}
      data-ghost={ghost || undefined}
      data-collapsed={farCollapsed || undefined}
    >
      {(node.bypassed || node.muted) && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-[inherit]"
          style={{ backgroundImage: node.muted ? MUTED_HATCH : BYPASSED_HATCH }}
        />
      )}
      <BaseNodeHeader className="-mb-0 h-9 justify-start gap-1.5 bg-raised/90 px-2.5 py-0">
        {!ghost && zoomTier !== 'far' && (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={collapsed ? `Expand ${id}` : `Collapse ${id}`}
            aria-expanded={!collapsed}
            className="nodrag -ml-1 size-5 text-ink-muted"
            onClick={() => setCollapsed(id, !collapsed)}
          >
            {collapsed ? (
              <Icon.ChevronRight className="size-3" />
            ) : (
              <Icon.ChevronDown className="size-3" />
            )}
          </Button>
        )}
        <span
          className={cn(
            'grid size-5 shrink-0 place-items-center rounded bg-artifact text-ink-muted',
            state?.ring,
            !state && stale && 'text-amber-500',
            !state && !stale && outcome === 'cached' && 'text-emerald-400',
            !state && !stale && outcome === 'done' && 'text-emerald-400',
          )}
        >
          <Mark className="size-3.5" />
        </span>
        <BaseNodeHeaderTitle className="min-w-0 truncate text-xs font-medium tracking-tight text-ink">
          {node.contract?.name || id}
        </BaseNodeHeaderTitle>
        {node.muted && (
          <span
            className="inline-flex shrink-0 items-center gap-0.5 rounded bg-ink/10 px-1.5 py-0.5 font-sans text-[10px] font-medium text-ink-muted"
            title="Muted: stops downstream execution"
          >
            <Ban aria-hidden="true" className="size-2.5" />
            Muted
          </span>
        )}
        {!node.muted && node.bypassed && (
          <span
            className="inline-flex shrink-0 items-center gap-0.5 rounded bg-violet-500/15 px-1.5 py-0.5 font-sans text-[10px] font-medium text-violet-400"
            title="Bypassed: passes upstream values through"
          >
            <RedoDot aria-hidden="true" className="size-2.5" />
            Bypassed
          </span>
        )}
        {stale && !state && !node.muted && !node.bypassed && (
          <button
            type="button"
            data-slot="node-stale-badge"
            className="nodrag inline-flex shrink-0 items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 font-sans text-[10px] font-medium text-amber-500 hover:bg-amber-500/25"
            title="Previous result: inputs changed since last run — Run to update"
            onClick={() => openInspector(id)}
          >
            <span className="size-1.5 rounded-full bg-amber-500" />
            Previous
          </button>
        )}
        {pinned && (
          <Icon.Pin
            className={cn('size-3 shrink-0', stale && 'text-amber-500')}
            aria-label={stale ? 'Pinned output is stale' : 'Output pinned'}
          />
        )}
        {lint && (
          <span
            className={cn(
              'size-2 shrink-0 rounded-full',
              lint === 'error' ? 'bg-destructive' : 'bg-amber-500',
            )}
            title={`Lint ${lint}`}
          />
        )}
        {outcome && !stale && zoomTier !== 'far' && !node.muted && !node.bypassed && (
          <button
            type="button"
            data-slot="node-current-badge"
            className="nodrag inline-flex items-center gap-1 rounded bg-emerald-500/12 px-1.5 py-0.5 font-sans text-[10px] font-medium text-emerald-500 hover:bg-emerald-500/20"
            title="Current output — click to inspect"
            onClick={() => openInspector(id)}
          >
            <span className="size-1.5 rounded-full bg-emerald-500" />
            {formatDisplayLabel(outcome)}
          </button>
        )}
        <span
          className={cn(
            'shrink-0 rounded px-1.5 py-0.5 font-sans text-[10px] font-medium tracking-wide',
            family.tone,
          )}
        >
          {family.tag}
        </span>
        {!ghost && zoomTier !== 'far' && (
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={`Inspect ${node.contract?.name || id}`}
            title="Inspect operator"
            className="nodrag -mr-1 size-5 text-ink-muted hover:text-ink"
            onClick={(event) => {
              event.stopPropagation()
              openInspector(id)
            }}
          >
            <SlidersHorizontal className="size-3" />
          </Button>
        )}
      </BaseNodeHeader>
      {/* Live execution progress strip directly under the header */}
      {isExecuting &&
        (() => {
          const determinate = Boolean(
            nodeProgress &&
              Number.isFinite(nodeProgress.total) &&
              nodeProgress.total > 0,
          )
          const done =
            determinate && nodeProgress
              ? Math.max(0, Math.min(nodeProgress.done, nodeProgress.total))
              : undefined
          const progressName = `${node.contract?.name || id} progress`
          if (nodeProgress) {
            const valueText =
              nodeProgress.note ??
              (determinate && done !== undefined
                ? `${done} of ${nodeProgress.total}`
                : 'Running')
            return (
              <div
                data-slot="node-progress-bar"
                className="flex flex-col gap-1 border-t border-separator/60 bg-primary/5 px-2.5 py-1.5"
              >
                <progress
                  aria-label={progressName}
                  aria-valuetext={valueText}
                  value={done}
                  max={determinate ? nodeProgress.total : undefined}
                  className="block h-1.5 w-full overflow-hidden rounded-full accent-primary motion-reduce:animate-none"
                />
                {(nodeProgress.note || (determinate && done !== undefined)) && (
                  <p className="flex items-center justify-between gap-2 font-sans text-[11px] text-ink-muted tabular-nums">
                    <span className="min-w-0 truncate text-ink">
                      {nodeProgress.note ?? `${done} of ${nodeProgress.total}`}
                    </span>
                    {determinate && done !== undefined && (
                      <span className="shrink-0">
                        {Math.round((done / nodeProgress.total) * 100)}%
                      </span>
                    )}
                  </p>
                )}
              </div>
            )
          }
          return (
            <div
              data-slot="node-progress-bar"
              className="relative h-1 w-full overflow-hidden bg-primary/15"
            >
              <progress
                aria-label={`Executing ${node.contract?.name || id}`}
                className="block h-full w-full overflow-hidden accent-primary motion-reduce:animate-none"
              />
            </div>
          )
        })()}
      {state && (
        <p className="flex items-center gap-1.5 px-3 pb-1 text-[11px] text-ink-muted">
          <span className={cn('size-1.5 rounded-full', state.className)} />
          {state.label}
        </p>
      )}
      {ghost && (
        <p className="px-3 pb-1 text-[11px] text-ink-muted">Advisory</p>
      )}
      {unknown && (
        <p
          role="alert"
          className="px-3 pb-1 text-[11px] break-all text-destructive"
        >
          No catalog entry for {node.block_id}
        </p>
      )}
      {blocked && !unknown && (
        <p
          role="alert"
          className="px-3 pb-1 text-[11px] break-words text-destructive"
          title={blocked.reason}
        >
          {blocked.label}: {blocked.reason}
        </p>
      )}
      {farCollapsed ? (
        <>
          <ConnectedHandles node={node} connected={connected} />
          {zoomTier === 'far' && !collapsed && (
            <NodeOutputPreview nodeId={id} compact />
          )}
        </>
      ) : (
        children
      )}
    </BaseNode>
  )
}

/** Edge to edge, taking the silhouette's own bottom corners: an inset panel's square
 * corners poke through a large curve, and its handles sit inside the card. */
const PANEL =
  'gap-y-0 border-t border-separator bg-artifact px-0 py-1 [border-bottom-left-radius:inherit] [border-bottom-right-radius:inherit]'

const allPorts = (node: ProgramNode) => {
  const isMediaSource =
    node.block_id === 'theorem.media.image_input' ||
    node.block_id === 'theorem.media.photo_references'
  const inputs = isMediaSource
    ? node.inputs.filter((port) => port.id !== 'in')
    : node.inputs
  return [
    ...inputs.map((port) => ({ port, direction: 'in' as const })),
    ...node.outputs.map((port) => ({ port, direction: 'out' as const })),
  ]
}

export const ProgramNodeView = memo(function ProgramNodeView({
  id,
  data,
  selected,
}: NodeProps<ProgramFlowNode>) {
  const { node, connected, unknown } = data
  const [expanded, setExpanded] = useState(false)
  const [focusedInside, setFocusedInside] = useState(false)
  const rawZoomTier = useStore(selectZoomTier)
  // Protect active inline editing from zoom LOD transitions (CW-08).
  const zoomTier: ZoomTier = focusedInside ? 'near' : rawZoomTier
  const ports = allPorts(node)
  const wired = wiredParameters(node, (name) =>
    Boolean(connected?.includes(`in:${name}`)),
  )
  // The rows an edge lands on always show: a handle has to exist to carry it.
  const shown =
    expanded || unknown || ports.length <= COLLAPSE_ABOVE
      ? ports
      : ports.filter(({ port, direction }) =>
          connected?.includes(`${direction}:${port.id}`),
        )
  const hiddenCount = ports.length - shown.length
  const shownInputs = shown.filter(({ direction }) => direction === 'in')
  const shownOutputs = shown.filter(({ direction }) => direction === 'out')
  return (
    <NodeFrame
      id={id}
      data={data}
      selected={selected}
      zoomTier={zoomTier}
      onFocusCapture={() => setFocusedInside(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setFocusedInside(false)
        }
      }}
      extent={shown
        .map(({ port, direction }) => `${direction}:${port.id}`)
        .join()}
    >
      <BaseNodeContent className={PANEL}>
        {/* ComfyUI two-column slot layout: inputs flush left, outputs flush right */}
        {shown.length > 0 ? (
          <div
            data-part="node-slots"
            className="flex min-w-0 items-start justify-between gap-2 py-0.5"
          >
            {shownInputs.length > 0 && (
              <ul className="flex min-w-0 flex-1 flex-col">
                {shownInputs.map(({ port }) => (
                  <PortRow
                    key={`in:${port.id}`}
                    nodeId={id}
                    port={port}
                    direction="in"
                    parameter={wired.has(port.id)}
                    connected={connected?.includes(`in:${port.id}`)}
                  />
                ))}
              </ul>
            )}
            {shownOutputs.length > 0 && (
              <ul className="ml-auto flex min-w-0 flex-1 flex-col items-end">
                {shownOutputs.map(({ port }) => (
                  <PortRow
                    key={`out:${port.id}`}
                    nodeId={id}
                    port={port}
                    direction="out"
                    connected={connected?.includes(`out:${port.id}`)}
                  />
                ))}
              </ul>
            )}
          </div>
        ) : null}
        {hiddenCount > 0 && (
          <Button
            variant="ghost"
            size="xs"
            className="nodrag h-6 w-full justify-start gap-2 rounded-none px-3 font-normal text-ink-muted"
            onClick={() => setExpanded(true)}
          >
            <Icon.Expand className="size-3" />
            {hiddenCount} more ports
          </Button>
        )}
        {ports.length === 0 && (
          <p
            className="truncate px-3 text-xs leading-7 text-ink-muted"
            title={node.block_id}
          >
            {node.block_id}
          </p>
        )}
        <ChosenAffordance node={node} />
        {/* Viewer-first TouchDesigner ordering: live output stage sits above parameters */}
        {node.block_id !== 'theorem.media.image_input' && (
          <NodeOutputPreview nodeId={id} stale={data.stale} />
        )}
        {zoomTier !== 'far' && (
          <ParameterWidgets
            node={node}
            connected={connected}
            exclude={
              node.block_id === 'theorem.artifact.compose_mixed'
                ? undefined
                : ['artifact_id', 'artifactId']
            }
          />
        )}
      </BaseNodeContent>
    </NodeFrame>
  )
})

function ViewOutputButton({ nodeId }: { nodeId: string }) {
  const requestSplitOutput = useWorkbenchUi((s) => s.requestSplitOutput)
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation()
        requestSplitOutput(nodeId)
      }}
      className="nodrag inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-sans text-[10px] font-medium text-ink-muted transition-colors hover:bg-hover hover:text-ink"
      title="Open live output in Split view"
    >
      <SplitSquareHorizontal className="size-2.5" />
      View output
    </button>
  )
}

/**
 * ComfyUI Save-Image / TouchDesigner live operator viewer: renders persisted
 * durable image thumbnails, mini computed sparkline bars, or published
 * Observable/OpenUI/HTML/Mixed artifact readouts right inside the node tile.
 */
function NodeOutputPreview({
  nodeId,
  compact = false,
  stale = false,
}: {
  nodeId: string
  compact?: boolean
  stale?: boolean
}) {
  const outputRef = useProgramDoc(
    (doc) => doc.receipt?.inspections[nodeId]?.outputs,
  )
  const runId = useProgramDoc((doc) => doc.receipt?.run_id)
  const raw =
    outputRef && 'value' in outputRef && outputRef.value && typeof outputRef.value === 'object'
      ? (outputRef.value as Record<string, unknown>)
      : undefined
  if (!raw) return null

  // 1a. Spatial passes preview (Fuse 3D Rig / Render Deterministic Spatial Passes)
  const spatialPasses = Array.isArray(raw.passes)
    ? (raw.passes as Array<Record<string, unknown>>).filter(
        (pass) => typeof pass.assetId === 'string' && typeof pass.kind === 'string',
      )
    : []
  if (spatialPasses.length > 0) {
    return (
      <SpatialPassNodePreview
        nodeId={nodeId}
        raw={raw}
        passes={spatialPasses}
        compact={compact}
      />
    )
  }

  // 1b. Video asset preview (poster + play controls, matching download extension)
  const video = videoValue(raw)
  if (video) {
    const videoSrc =
      typeof raw.contentUrl === 'string'
        ? raw.contentUrl
        : assetUrl(video.assetId)
    const posterSrc = video.posterAssetId
      ? assetUrl(video.posterAssetId)
      : undefined
    const filename = downloadFilename(nodeId, video.mediaType)
    return (
      <div
        data-slot="node-output-preview"
        data-stale={stale ? 'true' : undefined}
        className="border-t border-separator/80 px-2.5 py-2"
      >
        {stale && !compact && (
          <div
            data-slot="node-output-stale-banner"
            className="mb-1.5 flex items-center justify-between gap-1.5 rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1 font-sans text-[10px] font-medium text-amber-600 dark:text-amber-300"
          >
            <span>Previous result · Inputs changed</span>
            {runId && (
              <span className="shrink-0 opacity-80 tabular-nums">
                #{runId.slice(-6)}
              </span>
            )}
          </div>
        )}
        <div
          className={cn(
            'group/preview relative overflow-hidden rounded border bg-sheet',
            stale ? 'border-amber-500/40' : 'border-separator/70',
          )}
        >
          {compact ? (
            <video
              src={videoSrc}
              poster={posterSrc}
              muted
              playsInline
              preload="metadata"
              aria-label={video.assetId}
              className="max-h-24 w-full object-contain"
            />
          ) : (
            <VideoPlayer
              src={videoSrc}
              poster={posterSrc}
              title={nodeId}
              durationMs={
                video.durationS !== undefined ? video.durationS * 1000 : undefined
              }
              ratio={videoRatio(video.width, video.height)}
              className="nodrag"
            />
          )}
          {!compact && (
            <div className="nodrag invisible absolute top-1.5 right-1.5 flex items-center gap-1 group-focus-within/preview:visible group-hover/preview:visible">
              <a
                href={videoSrc}
                download={filename}
                onClick={(event) => event.stopPropagation()}
                aria-label={`Download ${nodeId} video`}
                title="Download video"
                className="inline-flex size-6 items-center justify-center rounded-md border border-separator bg-raised/92 text-ink shadow-sm backdrop-blur-xs transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
              >
                <Download className="size-3" />
              </a>
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation()
                  useWorkbenchUi.getState().requestSplitOutput(nodeId)
                }}
                aria-label={`View ${nodeId} in Split output`}
                title="Open live output in Split view"
                className="inline-flex size-6 items-center justify-center rounded-md border border-separator bg-raised/92 text-ink shadow-sm backdrop-blur-xs transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
              >
                <SplitSquareHorizontal className="size-3" />
              </button>
            </div>
          )}
        </div>
        {!compact && (
          <div className="mt-1 flex items-center justify-between gap-1 font-sans text-[11px] text-ink-muted tabular-nums">
            <span className="truncate" title={video.assetId}>
              {video.width && video.height
                ? `${video.width} × ${video.height}`
                : video.mediaType}
              {video.fps !== undefined ? ` · ${video.fps} fps` : ''}
            </span>
            <ViewOutputButton nodeId={nodeId} />
          </div>
        )}
      </div>
    )
  }

  // 1c. Unsupported asset mediaType: refuse by name, never hand to <img>
  const unknownMediaType = unsupportedMediaType(raw)
  if (unknownMediaType) {
    return (
      <div
        data-slot="node-output-preview"
        className="border-t border-separator/80 px-2.5 py-2"
      >
        <p role="alert" className="font-sans text-[11px] text-destructive">
          Unsupported media type: {unknownMediaType}
        </p>
      </div>
    )
  }

  // 1d. Direct durable image asset preview (image_transform / image_generate / image_edit / condition_image)
  const directContentUrl =
    typeof raw.contentUrl === 'string'
      ? raw.contentUrl
      : typeof raw.previewContentUrl === 'string'
        ? raw.previewContentUrl
        : undefined
  const directAssetId = typeof raw.assetId === 'string' ? raw.assetId : undefined
  if (directContentUrl) {
    const origin =
      typeof raw.originAssetId === 'string' ? raw.originAssetId : undefined
    const widthPx = typeof raw.width === 'number' ? raw.width : undefined
    const heightPx = typeof raw.height === 'number' ? raw.height : undefined
    const receipt =
      raw.receipt && typeof raw.receipt === 'object'
        ? (raw.receipt as Record<string, unknown>)
        : undefined
    const controlConsumed =
      typeof raw.controlConsumed === 'boolean'
        ? raw.controlConsumed
        : typeof receipt?.controlConsumed === 'boolean'
          ? receipt.controlConsumed
          : undefined
    const effectiveMode =
      receipt?.effectiveMode && typeof receipt.effectiveMode === 'object'
        ? String((receipt.effectiveMode as Record<string, unknown>).mode ?? '')
        : undefined
    const obsCount = Array.isArray(raw.observationIds)
      ? raw.observationIds.length
      : undefined
    const vertexCount =
      typeof raw.vertexCount === 'number' ? raw.vertexCount : undefined
    const modelId =
      typeof raw.modelId === 'string' &&
      raw.modelId.trim() &&
      raw.modelId !== 'user:upload' &&
      raw.modelId !== 'theorem:image-transform'
        ? raw.modelId.trim()
        : undefined
    return (
      <div
        data-slot="node-output-preview"
        data-stale={stale ? 'true' : undefined}
        className="border-t border-separator/80 px-2.5 py-2"
      >
        {stale && !compact && (
          <div
            data-slot="node-output-stale-banner"
            className="mb-1.5 flex items-center justify-between gap-1.5 rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1 font-sans text-[10px] font-medium text-amber-600 dark:text-amber-300"
          >
            <span>Previous result · Inputs changed</span>
            {runId && (
              <span className="shrink-0 opacity-80 tabular-nums">
                #{runId.slice(-6)}
              </span>
            )}
          </div>
        )}
        <div
          className={cn(
            'group/preview relative overflow-hidden rounded border bg-sheet',
            stale ? 'border-amber-500/40' : 'border-separator/70',
          )}
        >
          <img
            src={`${directContentUrl}?variant=preview&maxEdge=1024`}
            alt={directAssetId ?? nodeId}
            loading="lazy"
            className={compact ? 'max-h-24 w-full object-contain' : 'max-h-48 w-full object-contain'}
          />
          {/* ComfyUI ImagePreview-style resolution pill & hover/focus quick actions */}
          {!compact && widthPx && heightPx ? (
            <span className="pointer-events-none absolute bottom-1.5 left-1.5 rounded bg-raised/88 px-1.5 py-0.5 font-sans text-[10px] font-medium text-ink shadow-xs backdrop-blur-xs tabular-nums">
              {widthPx} × {heightPx}
            </span>
          ) : null}
          {!compact && (
            <div className="nodrag invisible absolute top-1.5 right-1.5 flex items-center gap-1 group-focus-within/preview:visible group-hover/preview:visible">
              <a
                href={directContentUrl}
                download={downloadFilename(
                  nodeId,
                  typeof raw.mediaType === 'string'
                    ? raw.mediaType
                    : 'image/png',
                )}
                onClick={(event) => event.stopPropagation()}
                aria-label={`Download ${nodeId} original image`}
                title="Download original image"
                className="inline-flex size-6 items-center justify-center rounded-md border border-separator bg-raised/92 text-ink shadow-sm backdrop-blur-xs transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
              >
                <Download className="size-3" />
              </a>
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation()
                  useWorkbenchUi.getState().requestSplitOutput(nodeId)
                }}
                aria-label={`View ${nodeId} in Split output`}
                title="Open live output in Split view"
                className="inline-flex size-6 items-center justify-center rounded-md border border-separator bg-raised/92 text-ink shadow-sm backdrop-blur-xs transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
              >
                <SplitSquareHorizontal className="size-3" />
              </button>
            </div>
          )}
        </div>
        {!compact && controlConsumed !== undefined ? (
          <p className="mt-1 flex items-center justify-between gap-2 font-sans text-[11px]">
            <span
              className={
                controlConsumed
                  ? 'rounded bg-emerald-500/12 px-1.5 py-0.5 font-medium text-emerald-400'
                  : 'rounded bg-amber-500/12 px-1.5 py-0.5 font-medium text-amber-400'
              }
            >
              {controlConsumed ? '3D control active' : 'Control off'}
            </span>
            {effectiveMode ? (
              <span className="truncate text-ink-muted">
                {formatDisplayLabel(effectiveMode)}
              </span>
            ) : null}
          </p>
        ) : null}
        {!compact && (
          <div className="mt-1 flex items-center justify-between gap-1 font-sans text-[11px] text-ink-muted tabular-nums">
            <span className="truncate" title={modelId ?? directAssetId}>
              {widthPx && heightPx
                ? `${widthPx} × ${heightPx}`
                : obsCount !== undefined
                  ? `${obsCount} view${obsCount === 1 ? '' : 's'}${vertexCount ? ` · ${vertexCount.toLocaleString()} verts` : ''}`
                  : modelId
                    ? modelId.split('/').pop()
                    : origin
                      ? 'Derived image'
                      : 'Saved image'}
            </span>
            <ViewOutputButton nodeId={nodeId} />
          </div>
        )}
      </div>
    )
  }

  // 2. MixedEditableArtifact preview (shows first bound media slot thumbnail + revision)
  const mixedArt =
    raw.artifact && typeof raw.artifact === 'object'
      ? (raw.artifact as Record<string, unknown>)
      : undefined
  if (mixedArt && typeof mixedArt.artifactId === 'string') {
    const slots =
      mixedArt.mediaSlots && typeof mixedArt.mediaSlots === 'object'
        ? Object.values(
            mixedArt.mediaSlots as Record<string, Record<string, unknown>>,
          )
        : []
    const firstSlot = slots[0]
    const slotAssetId =
      typeof firstSlot?.assetId === 'string' ? firstSlot.assetId : undefined
    const slotMediaType =
      typeof firstSlot?.mediaType === 'string' ? firstSlot.mediaType : undefined
    const slotKind = assetMediaKind(slotMediaType)
    const slotPosterId =
      typeof firstSlot?.posterAssetId === 'string'
        ? firstSlot.posterAssetId
        : undefined
    const slotSrc =
      typeof firstSlot?.contentUrl === 'string'
        ? firstSlot.contentUrl
        : slotAssetId
          ? `/api/media/v1/assets/${encodeURIComponent(slotAssetId)}`
          : undefined
    const rev =
      typeof mixedArt.revision === 'number' ? mixedArt.revision : undefined
    const feedbackCount = Array.isArray(mixedArt.feedback)
      ? mixedArt.feedback.length
      : 0
    return (
      <div
        data-slot="node-output-preview"
        className="border-t border-separator/80 px-2.5 py-2"
      >
        {slotSrc ? (
          <div className="mb-1.5 overflow-hidden rounded border border-separator/70 bg-sheet">
            {slotKind === 'video' ? (
              <video
                src={slotSrc}
                poster={slotPosterId ? assetUrl(slotPosterId) : undefined}
                controls={!compact}
                muted={compact}
                playsInline
                preload="metadata"
                aria-label={String(mixedArt.title ?? mixedArt.artifactId)}
                className={
                  compact
                    ? 'max-h-20 w-full object-cover'
                    : 'nodrag max-h-32 w-full object-contain'
                }
              />
            ) : slotKind === 'unsupported' ? (
              <p
                role="alert"
                className="p-2 font-sans text-[11px] text-destructive"
              >
                Unsupported media type: {slotMediaType}
              </p>
            ) : (
              <img
                src={slotSrc}
                alt={String(mixedArt.title ?? mixedArt.artifactId)}
                className={
                  compact
                    ? 'max-h-20 w-full object-cover'
                    : 'max-h-32 w-full object-cover'
                }
              />
            )}
          </div>
        ) : null}
        {!compact && (
          <div className="flex items-center justify-between gap-2 text-[10px] text-ink-muted">
            <span className="truncate font-medium text-ink">
              {String(mixedArt.title ?? mixedArt.artifactId)}
            </span>
            <ViewOutputButton nodeId={nodeId} />
          </div>
        )}
        {!compact && (
          <p className="mt-0.5 font-sans text-[10px] text-ink-faint tabular-nums">
            Rev {rev ?? 1}
            {feedbackCount > 0 ? ` · ${feedbackCount} feedback` : ''}
          </p>
        )}
      </div>
    )
  }

  // 3. Published Observable / OpenUI / HTML App artifact preview
  if (typeof raw.form === 'string' && typeof raw.artifactId === 'string') {
    const boundAssetId =
      typeof raw.boundAssetId === 'string' && raw.boundAssetId.trim()
        ? raw.boundAssetId.trim()
        : undefined
    return (
      <div
        data-slot="node-output-preview"
        className="border-t border-separator/80 bg-sheet/60 px-2.5 py-2 text-[10px]"
      >
        {boundAssetId && (
          <div className="mb-1.5 overflow-hidden rounded border border-separator/70 bg-sheet">
            <img
              src={`/api/media/v1/assets/${encodeURIComponent(boundAssetId)}?variant=preview&maxEdge=1024`}
              alt={String(raw.title ?? raw.artifactId)}
              loading="lazy"
              className={compact ? 'max-h-20 w-full object-contain' : 'max-h-40 w-full object-contain'}
            />
          </div>
        )}
        <div className="flex items-center justify-between gap-2">
          <span className="rounded bg-sky-500/12 px-1.5 py-0.5 font-sans font-medium text-sky-400">
            {formatDisplayLabel(raw.form)}
          </span>
          {!compact && <ViewOutputButton nodeId={nodeId} />}
        </div>
        {!compact && (
          <p className="mt-1 flex items-center justify-between gap-2">
            <span className="truncate font-medium text-ink">
              {String(raw.title ?? raw.artifactId)}
            </span>
            <span className="shrink-0 font-sans text-ink-faint tabular-nums">
              Rev {typeof raw.revision === 'number' ? raw.revision : 1}
            </span>
          </p>
        )}
      </div>
    )
  }

  // 4. Deterministic Compute Metrics mini sparkline viewer (TouchDesigner CHOP style)
  if (Array.isArray(raw.series) && raw.series.length > 0) {
    const items = raw.series as Array<Record<string, unknown>>
    const nums = items
      .map((item) => (typeof item.value === 'number' ? item.value : 0))
      .slice(0, 8)
    const maxVal = Math.max(...nums, 1)
    return (
      <div
        data-slot="node-output-preview"
        className="border-t border-separator/80 bg-sheet/60 px-2.5 py-2"
      >
        <div className="flex h-9 items-end gap-1" aria-label="Computed metrics preview">
          {nums.map((val, idx) => (
            <span
              key={idx}
              className="flex-1 rounded-t-xs bg-emerald-400/75"
              style={{ height: `${Math.max(15, Math.round((val / maxVal) * 100))}%` }}
            />
          ))}
        </div>
        {!compact && (
          <div className="mt-1 flex items-center justify-between font-sans text-[11px] text-ink-muted tabular-nums">
            <span>
              Count {typeof raw.count === 'number' ? raw.count : nums.length}
              {typeof raw.mean === 'number' ? ` · Mean ${raw.mean.toFixed(1)}` : ''}
            </span>
            <ViewOutputButton nodeId={nodeId} />
          </div>
        )}
      </div>
    )
  }

  return null
}

function SpatialPassNodePreview({
  nodeId,
  raw,
  passes,
  compact = false,
}: {
  nodeId: string
  raw: Record<string, unknown>
  passes: Array<Record<string, unknown>>
  compact?: boolean
}) {
  const defaultKind =
    passes.find((p) => p.kind === 'depth')?.kind ?? passes[0]?.kind ?? 'depth'
  const [activeKind, setActiveKind] = useState(String(defaultKind))
  const current =
    passes.find((p) => String(p.kind) === activeKind) ?? passes[0]!
  const passAssetId = String(current.assetId)
  const passUrl =
    typeof current.contentUrl === 'string'
      ? current.contentUrl
      : `/api/media/v1/assets/${encodeURIComponent(passAssetId)}`
  const gltfId =
    typeof raw.gltfAssetId === 'string' ? raw.gltfAssetId : undefined
  return (
    <div
      data-slot="node-output-preview"
      className="nodrag border-t border-separator/80 px-2.5 py-2"
    >
      <div className="overflow-hidden rounded border border-separator/70 bg-sheet">
        <img
          src={passUrl}
          alt={`${nodeId} ${String(current.kind)} pass`}
          loading="lazy"
          className={compact ? 'max-h-24 w-full object-contain' : 'max-h-36 w-full object-contain'}
        />
      </div>
      {!compact && passes.length > 1 ? (
        <div className="mt-1.5 flex flex-wrap gap-1" role="group" aria-label="Spatial pass channels">
          {passes.slice(0, 6).map((pass) => {
            const kind = String(pass.kind)
            const active = kind === String(current.kind)
            return (
              <button
                key={String(pass.passId ?? kind)}
                type="button"
                aria-pressed={active}
                onClick={() => setActiveKind(kind)}
                className={
                  active
                    ? 'rounded bg-cyan-500/15 px-1.5 py-0.5 font-sans text-[10px] font-medium text-cyan-300'
                    : 'rounded bg-sheet px-1.5 py-0.5 font-sans text-[10px] text-ink-muted hover:text-ink'
                }
              >
                {formatDisplayLabel(kind)}
              </button>
            )
          })}
        </div>
      ) : null}
      {!compact && (
        <div className="mt-1 flex items-center justify-between gap-2 font-sans text-[11px] text-ink-muted tabular-nums">
          <span className="truncate">
            {passes.length} pass{passes.length === 1 ? '' : 'es'}
            {gltfId ? ' · glTF' : ''}
          </span>
          <ViewOutputButton nodeId={nodeId} />
        </div>
      )}
    </div>
  )
}

/** What an Affordance node runs, on its face, so the graph reads without opening each node. */
function ChosenAffordance({ node }: { node: ProgramNode }) {
  if (
    node.block_id !== AFFORDANCE_BLOCK ||
    node.kind !== 'stochastic' ||
    node.affordance_id === AFFORDANCE_BLOCK
  )
    return null
  return (
    <p
      className="truncate border-t border-separator px-3 text-xs leading-7 text-ink-muted"
      title={node.affordance_id}
    >
      {node.affordance_id}
    </p>
  )
}

const COLUMNS_SHOWN = 6

const typeLabel = (type: FieldType, nullable: boolean) =>
  `${type.kind}${nullable ? '?' : ''}`

/** One line of the table under a tabular port: what it carries, or that nobody knows yet. */
function ColumnRows({ port }: { port: ProgramPort }) {
  const [expanded, setExpanded] = useState(false)
  const set = port.column_contract?.columns
  if (!set || set.kind === 'undetermined') {
    return (
      <DatabaseSchemaTableRow>
        <DatabaseSchemaTableCell
          colSpan={2}
          className="h-6 p-0 pl-8 text-ink-faint"
        >
          Columns undetermined
        </DatabaseSchemaTableCell>
      </DatabaseSchemaTableRow>
    )
  }
  if (set.columns.length === 0) {
    return (
      <DatabaseSchemaTableRow>
        <DatabaseSchemaTableCell
          colSpan={2}
          className="h-6 p-0 pl-8 text-ink-faint"
        >
          No columns
        </DatabaseSchemaTableCell>
      </DatabaseSchemaTableRow>
    )
  }
  const shown = expanded ? set.columns : set.columns.slice(0, COLUMNS_SHOWN)
  const hidden = set.columns.length - shown.length
  return (
    <>
      {shown.map((column) => (
        <DatabaseSchemaTableRow key={column.name}>
          <DatabaseSchemaTableCell
            title={column.name}
            className="h-6 truncate p-0 pl-8 text-ink"
          >
            {column.name}
          </DatabaseSchemaTableCell>
          <DatabaseSchemaTableCell className="h-6 truncate p-0 pr-3 text-right text-ink-faint">
            {typeLabel(column.data_type, column.nullable)}
          </DatabaseSchemaTableCell>
        </DatabaseSchemaTableRow>
      ))}
      {hidden > 0 && (
        <DatabaseSchemaTableRow>
          <DatabaseSchemaTableCell colSpan={2} className="h-6 p-0">
            <Button
              variant="ghost"
              size="xs"
              className="nodrag w-full justify-start gap-2 rounded-none pl-8 font-normal text-ink-muted"
              onClick={() => setExpanded(true)}
            >
              <Icon.Expand className="size-3" />
              {hidden} more columns
            </Button>
          </DatabaseSchemaTableCell>
        </DatabaseSchemaTableRow>
      )}
    </>
  )
}

function SchemaPortRow({
  nodeId,
  port,
  direction,
  parameter,
}: {
  nodeId: string
  port: ProgramPort
  direction: 'in' | 'out'
  parameter?: boolean
}) {
  const drag = useDragState(nodeId, direction, port.id)
  const tabular =
    portClass(port.shape_id, Boolean(port.column_contract)) === 'table'
  return (
    <>
      <DatabaseSchemaTableRow className={cn(drag && DRAG_ROW[drag])}>
        <DatabaseSchemaTableCell colSpan={2} className="relative h-7 p-0">
          <LabeledHandle {...portHandle(port, direction)} />
          {parameter && (
            <DemoteButton
              nodeId={nodeId}
              name={port.id}
              direction={direction}
            />
          )}
        </DatabaseSchemaTableCell>
      </DatabaseSchemaTableRow>
      {tabular && <ColumnRows port={port} />}
    </>
  )
}

/** The table a tenant-graph source reads; choosing it sets the columns its port carries. */
function TablePicker({ node }: { node: ProgramNode & { kind: 'source' } }) {
  const patchNode = useProgramDoc((doc) => doc.patchNode)
  const tables = useQuery({
    queryKey: programKeys.tables(),
    queryFn: listTables,
  })
  const choose = useMutation({
    mutationFn: async (label: string) => ({
      label,
      contract: await tableColumns(label),
    }),
    onSuccess: ({ label, contract }) =>
      patchNode(node.id, {
        selector: { ...node.selector, label },
        outputs: node.outputs.map((port) => ({
          ...port,
          column_contract: contract,
        })),
      }),
  })
  return (
    <DatabaseSchemaTableRow>
      <DatabaseSchemaTableCell className="nodrag h-8 w-16 p-0 pl-3 text-ink-muted">
        Table
      </DatabaseSchemaTableCell>
      <DatabaseSchemaTableCell className="nodrag h-8 p-0 pr-3">
        <ComboControl
          label="Table"
          value={node.selector.label || undefined}
          options={(tables.data ?? []).map((table) => table.label)}
          onChange={(label) => choose.mutate(label)}
        />
        {(tables.error ?? choose.error) && (
          <p role="alert" className="pt-1 text-[11px] text-destructive">
            {describeError(tables.error ?? choose.error)}
          </p>
        )}
      </DatabaseSchemaTableCell>
    </DatabaseSchemaTableRow>
  )
}

/** A compound's rows are the nodes it stacks, in the program it pinned. */
function StackRows({ nodeId }: { nodeId: string }) {
  const programId = useProgramDoc((doc) => doc.contentId)
  // A node placed a moment ago is not on the saved program until the autosave lands.
  const saved = useProgramDoc(
    (doc) => doc.savedDefinition === doc.definitionRevision,
  )
  const interior = useQuery({
    enabled: Boolean(programId) && saved,
    queryKey: programKeys.interior(programId ?? '', nodeId),
    queryFn: () => programInterior(programId!, nodeId),
    retry: false,
  })
  if (interior.error) {
    return (
      <DatabaseSchemaTableRow>
        <DatabaseSchemaTableCell
          colSpan={2}
          role="alert"
          className="p-0 px-3 py-1 whitespace-normal break-all text-destructive"
        >
          {describeError(interior.error)}
        </DatabaseSchemaTableCell>
      </DatabaseSchemaTableRow>
    )
  }
  return interior.data?.program.nodes.map((inner) => {
    const Mark = ProgramKindMark[inner.kind]
    return (
      <DatabaseSchemaTableRow key={inner.id}>
        <DatabaseSchemaTableCell
          title={inner.id}
          className="h-6 truncate border-t border-separator p-0 pl-3 text-ink"
        >
          <span className="flex min-w-0 items-center gap-2">
            <Mark className="size-3 shrink-0 text-ink-muted" />
            <span className="min-w-0 truncate">{inner.id}</span>
          </span>
        </DatabaseSchemaTableCell>
        <DatabaseSchemaTableCell className="h-6 truncate border-t border-separator p-0 pr-3 text-right text-ink-faint">
          {formatDisplayLabel(inner.kind)}
        </DatabaseSchemaTableCell>
      </DatabaseSchemaTableRow>
    )
  })
}

/**
 * The same node frame with a table for a body, for anything whose rows are data: the
 * columns a port carries, the table a source reads, the nodes a compound stacks. It
 * reads only the definition, so the one-renderer law still holds.
 */
export const SchemaNodeView = memo(function SchemaNodeView({
  id,
  data,
  selected,
}: NodeProps<ProgramFlowNode>) {
  const { node, connected } = data
  const [focusedInside, setFocusedInside] = useState(false)
  const rawZoomTier = useStore(selectZoomTier)
  const zoomTier: ZoomTier = focusedInside ? 'near' : rawZoomTier
  const ports = allPorts(node)
  const parameters = declaredParameters(node)
  const wired = wiredParameters(node, (name) =>
    Boolean(connected?.includes(`in:${name}`)),
  )
  // An upload block takes its image from the person, not from a table of this tenant.
  const uploads = parameters.some(
    (entry) => entry.control === 'image_upload' || entry.control === 'media_assets',
  )
  return (
    <NodeFrame
      id={id}
      data={data}
      selected={selected}
      zoomTier={zoomTier}
      onFocusCapture={() => setFocusedInside(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setFocusedInside(false)
        }
      }}
      extent={ports
        .map(({ port, direction }) => `${direction}:${port.id}`)
        .join()}
    >
      <DatabaseSchemaNodeBody className={PANEL}>
        {!uploads &&
          node.kind === 'source' &&
          node.selector.plane === 'tenant_graph' && <TablePicker node={node} />}
        {ports.map(({ port, direction }) => (
          <SchemaPortRow
            key={`${direction}:${port.id}`}
            nodeId={id}
            port={port}
            direction={direction}
            parameter={wired.has(port.id)}
          />
        ))}
        {node.kind === 'compound' && <StackRows nodeId={id} />}
      </DatabaseSchemaNodeBody>
      <ChosenAffordance node={node} />
      {(zoomTier === 'near' || (uploads && zoomTier === 'normal')) && (
        <ParameterWidgets node={node} connected={connected} />
      )}
    </NodeFrame>
  )
})
