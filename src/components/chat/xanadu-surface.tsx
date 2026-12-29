import { createContext, useContext, useMemo, useState } from 'react'
import type { DragEvent, FC, PropsWithChildren } from 'react'
import { TextMessagePartProvider } from '@assistant-ui/react'
import { MarkdownText } from '../assistant-ui/elements/markdown-text'
import type { Box } from '@/lib/blocks/annotate/anchors'
import type { Point } from '@/lib/blocks/annotate/paths'
import type {
  EnvironmentObservationKind,
  EpistemicWarrant,
  ExecutableHypothesisRecord,
  ExperimentRunRecord,
  ObservationStratum,
  QuantitativeEvidenceEnvelope,
  ResourceLocationRecord,
  SelectionSnapshotRecord,
} from '@/lib/theorem/xanadu'
import type { ResponseBlock } from './response-blocks'

/**
 * Xanadu 1.0 mounted UI projections (M2, M4, M5).
 *
 * All durable truth lives in the RustyRed graph owners (`/api/xanadu/v1`,
 * `/api/chat/v1`). This layer projects:
 * - Margin placements, grayscale origin traces, drag & keyboard move,
 *   placement-only undo, SVG leader lines (reusing `@/lib/blocks/annotate/paths`),
 *   destination previews, and multi-parent seed selection (XR-013, XR-014).
 * - Active participant roster with same-family counts and direct addressing (XR-015).
 * - Expressive terminal presence with orthogonal runtime truth vs agent signals,
 *   accessible non-color labels, reduced-motion respect, and explicit input handoff (XR-024..026).
 */

export type MarginPlacement = {
  placementId: string
  blockId: string
  revisionId: string
  sourceThreadId: string
  sourceMessageId: string
  destinationThreadId: string
  destinationTitle: string
  markdown: string
  kind: ResponseBlock['kind']
  ordinal: number
  revision: number
  resourceLocation?: ResourceLocationRecord
  selectionSnapshot?: SelectionSnapshotRecord
  linkedInstrument?: ResourceLocationRecord
}

export type XanaduObservationItem = {
  observationId: string
  kind: EnvironmentObservationKind
  summary: string
  state?: Record<string, unknown>
  stratum?: ObservationStratum
  warrant?: EpistemicWarrant
  evidence?: QuantitativeEvidenceEnvelope
  instrumentObjectId?: string
  source: ResourceLocationRecord
  createdAtMs: number
}

export type BlockTraceLink = {
  placementId: string
  destinationThreadId: string
  destinationTitle: string
  blockId: string
  revisionId: string
  mountedInMargin: boolean
  previewExcerpt?: string
}

export type LineageNavItem = {
  nodeKey: string
  threadId: string
  title: string
  blockId?: string
  revisionId?: string
  relation: string
  depth: number
}

export type ActiveParticipant = {
  membershipId: string
  participantId: string
  displayName: string
  modelFamily: string
  modelId: string
  state: 'active' | 'muted' | 'paused' | 'left' | 'revoked'
  audience: 'whole_activity' | 'margin_only' | 'direct_only'
  /** The one margin note a margin_only participant can see. */
  placementId?: string
}

export type ActiveExecutionLaneView = {
  laneId: string
  participantId: string
  displayName: string
  modelId: string
  state: 'running' | 'paused' | 'settled' | 'cancelled' | 'failed'
}

export type ExpressiveTerminalView = {
  presenceId: string
  sessionId: string
  ptyId: string
  cwd: string
  surface: 'main_thread' | 'margin' | 'discussion' | 'workspace'
  activeController: string
  currentPrincipal: string
  runtimeLabel: string
  runtimeIcon: string
  signalLabel?: string
  signalIcon?: string
  signalId?: string
  tone:
    | 'neutral'
    | 'discovery'
    | 'usage_limit'
    | 'warning'
    | 'critical'
    | 'completed'
  persistentAttention: boolean
  shouldPulse: boolean
  accessibleLabel: string
  outputTail: string
}

export type SideThreadView = { threadId: string; title: string }

export type DraggingBlockState = {
  block: ResponseBlock
  clientX: number
  clientY: number
  overDropZone: boolean
}

export type XanaduSurfaceContextValue = {
  enabled: boolean
  tracesByBlockId: ReadonlyMap<string, readonly BlockTraceLink[]>
  selectedBlockIds: ReadonlySet<string>
  activeTraceBlockId: string | null
  setActiveTraceBlockId: (blockId: string | null) => void
  isDraggingBlock?: boolean
  setIsDraggingBlock?: (dragging: boolean) => void
  draggingBlock?: DraggingBlockState | null
  onStartPointerDrag?: (
    block: ResponseBlock,
    startX: number,
    startY: number,
  ) => void
  onMoveToMargin?: (block: ResponseBlock) => void
  onPlaceInSpatial?: (block: ResponseBlock) => void
  onToggleSelectSeed?: (block: ResponseBlock) => void
  onNavigateDestination?: (trace: BlockTraceLink) => void
  /** Display names by participant id, so an item can say who may see it. */
  participantNames?: ReadonlyMap<string, string>
}

const INERT_CONTEXT: XanaduSurfaceContextValue = {
  enabled: false,
  tracesByBlockId: new Map(),
  selectedBlockIds: new Set(),
  activeTraceBlockId: null,
  setActiveTraceBlockId: () => {},
}

const XanaduSurfaceContext =
  createContext<XanaduSurfaceContextValue>(INERT_CONTEXT)

/** A nested transcript has its own thread and cannot act on its parent's blocks. */
export const IndependentTranscript: FC<PropsWithChildren> = ({ children }) => (
  <XanaduSurfaceContext.Provider value={INERT_CONTEXT}>
    {children}
  </XanaduSurfaceContext.Provider>
)

export function useXanaduSurface(): XanaduSurfaceContextValue {
  return useContext(XanaduSurfaceContext)
}

export const XanaduSurfaceProvider: FC<
  PropsWithChildren<Omit<XanaduSurfaceContextValue, 'enabled'>>
> = ({
  children,
  tracesByBlockId,
  selectedBlockIds,
  activeTraceBlockId,
  setActiveTraceBlockId,
  isDraggingBlock,
  setIsDraggingBlock,
  draggingBlock,
  onStartPointerDrag,
  onMoveToMargin,
  onPlaceInSpatial,
  onToggleSelectSeed,
  onNavigateDestination,
  participantNames,
}) => {
  const ctx = useMemo<XanaduSurfaceContextValue>(
    () => ({
      enabled: true,
      tracesByBlockId,
      selectedBlockIds,
      activeTraceBlockId,
      setActiveTraceBlockId,
      isDraggingBlock,
      setIsDraggingBlock,
      draggingBlock,
      onStartPointerDrag,
      onMoveToMargin,
      onPlaceInSpatial,
      onToggleSelectSeed,
      onNavigateDestination,
      participantNames,
    }),
    [
      tracesByBlockId,
      selectedBlockIds,
      activeTraceBlockId,
      setActiveTraceBlockId,
      isDraggingBlock,
      setIsDraggingBlock,
      draggingBlock,
      onStartPointerDrag,
      onMoveToMargin,
      onPlaceInSpatial,
      onToggleSelectSeed,
      onNavigateDestination,
      participantNames,
    ],
  )
  return (
    <XanaduSurfaceContext.Provider value={ctx}>
      {children}
    </XanaduSurfaceContext.Provider>
  )
}

export const XANADU_DRAG_MIME = 'application/x-theorem-response-block+json'
export const XANADU_TERMINAL_DRAG_MIME = 'application/x-theorem-terminal+json'

/**
 * Strip internal namespace prefixes (`agent:`, `human:`, `peer:`, `user:`) from
 * principal identifiers when a human-authored display name was not supplied, so
 * resting chrome never leaks raw principal slugs (`CALIBRATION.md` Invariant #2).
 */
export function humanizePrincipalLabel(value: string): string {
  const trimmed = value.trim()
  return trimmed.replace(/^(?:agent|human|peer|user):/i, '') || trimmed
}

/**
 * Format a provider/router model identifier to its concise leaf model name
 * (e.g. `openrouter/deepseek/deepseek-v4-flash-0731` -> `deepseek-v4-flash-0731`).
 */
export function conciseModelLabel(modelId: string): string {
  const trimmed = modelId.trim()
  const leaf = trimmed.split('/').pop()
  return leaf && leaf.length > 0 ? leaf : trimmed
}

/**
 * Pure helper computing a smooth curvilinear SVG highlight line between two
 * points. When origin and target sit nearly level, blends in a shallow arch so
 * the connector stays curvilinear instead of collapsing to a flat straight bar.
 */
export function curvilinearTracePath(from: Point, to: Point): string {
  const [x1, y1] = from
  const [x2, y2] = to
  const dx = x2 - x1
  const dy = y2 - y1
  const round = (v: number) => Math.round(v * 10) / 10
  const levelFactor = Math.max(0, 1 - Math.abs(dy) / 36)
  const arch = levelFactor * Math.min(26, Math.max(14, Math.abs(dx) * 0.13))
  if (arch > 0.5) {
    const c1x = x1 + dx * 0.38
    const c2x = x2 - dx * 0.38
    return `M${round(x1)},${round(y1)}C${round(c1x)},${round(y1 - arch)} ${round(c2x)},${round(y2 - arch)} ${round(x2)},${round(y2)}`
  }
  const mx = (x1 + x2) / 2
  return `M${round(x1)},${round(y1)}C${round(mx)},${round(y1)} ${round(mx)},${round(y2)} ${round(x2)},${round(y2)}`
}

/** Pure helper computing a curvilinear SVG connector path between two bounding boxes. */
export function traceConnectorSvgPath(originBox: Box, targetBox: Box): string {
  const from: Point = [
    originBox.x + originBox.width + 10,
    originBox.y + originBox.height / 2,
  ]
  const to: Point = [
    targetBox.x - 10,
    targetBox.y + Math.min(20, targetBox.height / 2),
  ]
  return curvilinearTracePath(from, to)
}

// ── Margin panel & lineage navigation (XR-013, XR-014, X18, X19, X20) ──────

export type XanaduMarginPanelProps = {
  placements: readonly MarginPlacement[]
  observations?: readonly XanaduObservationItem[]
  hypotheses?: readonly ExecutableHypothesisRecord[]
  experiments?: readonly ExperimentRunRecord[]
  sideThread?: SideThreadView | null
  isDraggingBlock?: boolean
  pointerDragOver?: boolean
  activeTraceBlockId?: string | null
  focusedTracePreview?: BlockTraceLink | null
  focusedTracePreviews?: readonly BlockTraceLink[]
  ancestors?: readonly LineageNavItem[]
  descendants?: readonly LineageNavItem[]
  selectedSeedCount?: number
  compact?: boolean
  onDropBlock?: (payload: {
    blockId: string
    revisionId: string
    messageId: string
  }) => void
  onDropTerminal?: (presenceId: string) => void
  onUndoPlacement?: (placement: MarginPlacement) => void
  onContinuePlacement?: (placement: MarginPlacement) => void
  onOpenPlacementInSplit?: (placement: MarginPlacement) => void
  /** Invite a participant who can see only this margin note. */
  onInviteToPlacement?: (placement: MarginPlacement) => void
  /** Open the recipient control scoped to this margin note. */
  onAddressPlacement?: (placement: MarginPlacement) => void
  onExplorePlacement?: (placement: MarginPlacement) => void
  onOpenLinkedInstrument?: (objectId: string, placement?: MarginPlacement) => void
  onReintroducePlacement?: (placement: MarginPlacement) => void
  onCiteObservation?: (observation: XanaduObservationItem) => void
  onOpenSource?: (placement: MarginPlacement) => void
  discussion?: React.ReactNode
  commentsForPlacement?: (placement: MarginPlacement) => React.ReactNode
  onOpenSideThreadInSplit?: (threadId: string) => void
  onPromoteSideThread?: (threadId: string) => void
  onCloseSideThread?: () => void
  onReorderPlacement?: (
    placement: MarginPlacement,
    direction: 'up' | 'down',
  ) => void
  onStartDiscussionFromSeeds?: () => void
  onNavigateLineage?: (item: LineageNavItem) => void
  onOpenAlongside?: (trace: BlockTraceLink) => void
  onHoverBlockId?: (blockId: string | null) => void
  originBox?: Box
  destinationBox?: Box
}

function linkedInstrumentObjectId(
  location?: ResourceLocationRecord,
): string | undefined {
  if (!location || location.resource.kind !== 'graph-object') return undefined
  const objectId = location.resource.objectId
  return typeof objectId === 'string' && objectId.length > 0
    ? objectId
    : undefined
}

/** Keep the attribution when a citation leaves the observation's badge. */
export function appReportLabel(
  obs: Pick<XanaduObservationItem, 'kind' | 'warrant'>,
) {
  if (obs.warrant !== 'app_reported') return undefined
  return obs.kind === 'finding_preserved'
    ? 'App-reported finding'
    : 'App-reported observation'
}

export function formatEpistemicWarrant(
  warrant?: EpistemicWarrant,
): string | undefined {
  switch (warrant) {
    case 'authoritative_execution':
      return 'Verified run'
    case 'deterministic_program':
      return 'Deterministic program'
    case 'owner_committed_state':
      return 'Committed state'
    case 'app_reported':
      return 'App-reported'
    case 'human_asserted':
      return 'Human note'
    case 'model_interpretation':
      return 'Model interpretation'
    default:
      return undefined
  }
}

function formatHypothesisStatus(
  status: ExecutableHypothesisRecord['status'],
): string {
  switch (status) {
    case 'proposed':
      return 'proposed'
    case 'supported':
      return 'supported'
    case 'challenged':
      return 'challenged'
    case 'refined':
      return 'refined'
    case 'retracted':
      return 'retracted'
  }
}

function formatCompactRecord(
  values: Record<string, unknown>,
  units?: Record<string, string>,
): string {
  return Object.entries(values)
    .slice(0, 4)
    .map(([k, v]) => {
      const unit = units?.[k] ? ` ${units[k]}` : ''
      const formatted =
        typeof v === 'number'
          ? Number.isInteger(v)
            ? String(v)
            : v.toFixed(2)
          : String(v)
      return `${k}=${formatted}${unit}`
    })
    .join(', ')
}

export function ExperimentResults({
  experiments,
}: {
  experiments: readonly ExperimentRunRecord[]
}) {
  return (
    <div className="mt-2 overflow-x-auto">
      <table className="w-full border-collapse text-left text-[0.6875rem]">
        <thead>
          <tr className="border-b border-separator text-ink-muted">
            <th className="py-1 pe-2 font-medium">Run</th>
            <th className="py-1 pe-2 font-medium">Inputs</th>
            <th className="py-1 font-medium">Outputs</th>
          </tr>
        </thead>
        <tbody>
          {experiments.map((exp) => (
            <tr
              key={exp.experimentId}
              data-experiment-id={exp.experimentId}
              className="border-b border-separator/50 align-top text-ink/90"
            >
              <td className="py-1 pe-2 font-medium">
                <div>{exp.label || exp.executorKind || 'Trial'}</div>
                {exp.warrant && (
                  <span>{formatEpistemicWarrant(exp.warrant)}</span>
                )}
                {exp.constraintViolated && (
                  <div className="text-ochre-ink">
                    Violation: {exp.constraintViolated}
                  </div>
                )}
              </td>
              <td className="py-1 pe-2 font-mono text-ink-muted">
                {formatCompactRecord(exp.inputs, exp.units)}
              </td>
              <td className="py-1 font-mono text-ink">
                {formatCompactRecord(exp.outputs, exp.units)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function formatObservationKind(kind: EnvironmentObservationKind): string {
  switch (kind) {
    case 'finding_preserved':
      return 'Finding'
    case 'parameter_change':
      return 'Parameter'
    case 'constraint_violation':
      return 'Constraint'
    case 'instrument_linked':
      return 'Instrument'
    case 'peer_evidence':
      return 'Peer note'
    case 'selection':
      return 'Selection'
  }
}

function stateEntries(
  state?: Record<string, unknown>,
): Array<[string, string]> {
  if (!state) return []
  const out: Array<[string, string]> = []
  for (const [key, value] of Object.entries(state)) {
    if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    ) {
      out.push([key, String(value)])
      if (out.length >= 4) break
    }
  }
  return out
}

export const XanaduMarginPanel: FC<XanaduMarginPanelProps> = ({
  placements,
  observations = [],
  hypotheses = [],
  experiments = [],
  sideThread = null,
  isDraggingBlock = false,
  pointerDragOver = false,
  activeTraceBlockId,
  focusedTracePreview,
  focusedTracePreviews,
  ancestors = [],
  descendants = [],
  selectedSeedCount = 0,
  compact = false,
  onDropBlock,
  onDropTerminal,
  onUndoPlacement,
  onContinuePlacement,
  onOpenPlacementInSplit,
  onInviteToPlacement,
  onAddressPlacement,
  onExplorePlacement,
  onOpenLinkedInstrument,
  onReintroducePlacement,
  onCiteObservation,
  onOpenSource,
  discussion,
  commentsForPlacement,
  onOpenSideThreadInSplit,
  onPromoteSideThread,
  onCloseSideThread,
  onReorderPlacement,
  onStartDiscussionFromSeeds,
  onNavigateLineage,
  onOpenAlongside,
  onHoverBlockId,
  originBox,
  destinationBox,
}) => {
  const [dragOver, setDragOver] = useState(false)

  const handleDragOver = (event: DragEvent<HTMLElement>) => {
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    setDragOver(true)
  }

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault()
    setDragOver(false)
    const blockRaw = event.dataTransfer.getData(XANADU_DRAG_MIME)
    if (blockRaw && onDropBlock) {
      try {
        const parsed = JSON.parse(blockRaw) as {
          blockId?: string
          revisionId?: string
          messageId?: string
        }
        if (parsed.blockId && parsed.revisionId && parsed.messageId) {
          onDropBlock({
            blockId: parsed.blockId,
            revisionId: parsed.revisionId,
            messageId: parsed.messageId,
          })
        }
      } catch {
        // Malformed drop payload is ignored safely.
      }
      return
    }
    const termRaw = event.dataTransfer.getData(XANADU_TERMINAL_DRAG_MIME)
    if (termRaw && onDropTerminal) {
      onDropTerminal(termRaw)
    }
  }

  const mountedMatch = activeTraceBlockId
    ? placements.find((p) => p.blockId === activeTraceBlockId)
    : undefined

  // Inline SVG leader is only rendered when explicit geometry is supplied
  // (e.g. standalone stories/tests); the live workspace draws the real
  // cross-column curved SVG overlay from actual DOM rects.
  const leaderPath =
    mountedMatch && originBox && destinationBox
      ? traceConnectorSvgPath(originBox, destinationBox)
      : null

  const isDropActive = dragOver || pointerDragOver
  const activePreviews =
    focusedTracePreviews && focusedTracePreviews.length > 0
      ? focusedTracePreviews
      : focusedTracePreview
        ? [focusedTracePreview]
        : []

  return (
    <aside
      data-slot="xanadu-margin"
      data-layout={compact ? 'compact' : 'side'}
      data-drag-over={isDropActive ? 'true' : 'false'}
      data-dragging-block={isDraggingBlock ? 'true' : 'false'}
      aria-label="Adjacent thread and lineage"
      onDragOver={handleDragOver}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
      className={
        isDropActive
          ? 'flex min-h-[240px] flex-col gap-5 rounded-xl border border-dashed border-ochre/75 bg-ochre-container/25 px-3 py-3 text-sm transition-colors'
          : isDraggingBlock
            ? 'flex min-h-[240px] flex-col gap-5 rounded-xl border border-dashed border-ochre/45 px-3 py-3 text-sm transition-colors'
            : 'flex flex-col gap-5 text-sm'
      }
    >
      {isDraggingBlock && (
        <p
          data-slot="xanadu-drop-hint"
          data-appearance-recipe="ui.label"
          className={
            isDropActive
              ? 'rounded-lg bg-ochre-container/35 px-3 py-2 text-center text-xs font-medium text-ochre-ink'
              : 'rounded-lg px-3 py-2 text-center text-xs text-ink-muted'
          }
        >
          {isDropActive
            ? sideThread
              ? 'Release to add to this thread'
              : 'Release to place in margin'
            : sideThread
              ? 'Drop here to add to this thread'
              : 'Drop here to place in margin'}
        </p>
      )}

      {selectedSeedCount > 0 && onStartDiscussionFromSeeds && (
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            data-slot="xanadu-start-discussion"
            data-appearance-recipe="ui.label"
            onClick={onStartDiscussionFromSeeds}
            className="inline-flex min-h-6 min-w-6 items-center gap-1.5 rounded px-1.5 py-1 text-xs font-medium text-ochre-ink transition-colors hover:bg-surface-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
          >
            <span>
              {selectedSeedCount === 1
                ? 'Start side discussion'
                : `Combine ${selectedSeedCount} into thread`}
            </span>
            <span aria-hidden="true">↗</span>
          </button>
        </div>
      )}

      {sideThread && (
        <div
          data-slot="xanadu-side-thread-header"
          data-thread-id={sideThread.threadId}
          className="flex items-center justify-between gap-2 text-xs text-ink-muted"
        >
          <span
            data-appearance-recipe="ui.section"
            className="truncate font-medium text-ink"
          >
            {sideThread.title}
          </span>
          <span className="flex shrink-0 items-center gap-2">
            {onOpenSideThreadInSplit && (
              <button
                type="button"
                data-action="open-discussion-split"
                data-appearance-recipe="ui.label"
                onClick={() => onOpenSideThreadInSplit(sideThread.threadId)}
                className="inline-flex min-h-6 min-w-6 items-center gap-1 rounded px-1.5 py-0.5 text-ochre-ink transition-colors hover:bg-surface-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
              >
                <span>Open in split</span>
              </button>
            )}
            {onPromoteSideThread && (
              <button
                type="button"
                data-slot="xanadu-promote-side-thread"
                data-appearance-recipe="ui.label"
                onClick={() => onPromoteSideThread(sideThread.threadId)}
                className="inline-flex min-h-6 min-w-6 items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
              >
                <span>Open</span>
                <span aria-hidden="true">↗</span>
              </button>
            )}
            {onCloseSideThread && (
              <button
                type="button"
                aria-label="Close adjacent thread"
                data-slot="xanadu-close-side-thread"
                onClick={onCloseSideThread}
                className="inline-flex min-h-6 min-w-6 items-center justify-center rounded px-1.5 py-0.5 transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
              >
                <span aria-hidden="true">×</span>
              </button>
            )}
          </span>
        </div>
      )}

      {leaderPath && (
        <svg
          data-slot="xanadu-trace-leader"
          data-for-block={activeTraceBlockId ?? undefined}
          aria-hidden="true"
          width="440"
          height="56"
          className="pointer-events-none -my-2 h-7 w-full overflow-visible text-ochre"
        >
          <path
            d={leaderPath}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeOpacity="0.9"
            strokeLinecap="round"
            style={{
              filter:
                'drop-shadow(0 0 3px color-mix(in oklab, currentColor 45%, transparent))',
            }}
          />
          <circle cx="220" cy="24" r="3" fill="currentColor" />
        </svg>
      )}

      {placements.length > 0 && (
        <ul className="flex flex-col gap-5">
          {placements.map((placement, idx) => {
            const highlighted = activeTraceBlockId === placement.blockId
            const linkedInstrumentId = linkedInstrumentObjectId(
              placement.linkedInstrument,
            )
            const snapshotChips = stateEntries(
              placement.selectionSnapshot?.state,
            )
            return (
              <li
                key={placement.placementId}
                data-slot="xanadu-margin-item"
                data-placement-id={placement.placementId}
                data-block-id={placement.blockId}
                data-block-revision={placement.revisionId}
                data-highlighted={highlighted ? 'true' : 'false'}
                onMouseEnter={() => onHoverBlockId?.(placement.blockId)}
                onMouseLeave={() => {
                  if (activeTraceBlockId === placement.blockId) {
                    onHoverBlockId?.(null)
                  }
                }}
                onFocus={() => onHoverBlockId?.(placement.blockId)}
                onBlur={() => {
                  if (activeTraceBlockId === placement.blockId) {
                    onHoverBlockId?.(null)
                  }
                }}
                className={
                  highlighted
                    ? 'group/margin text-[0.9375rem] leading-relaxed text-ink transition-colors'
                    : 'group/margin text-[0.9375rem] leading-relaxed text-ink/85 transition-colors hover:text-ink'
                }
              >
                <TextMessagePartProvider text={placement.markdown}>
                  <MarkdownText />
                </TextMessagePartProvider>
                {snapshotChips.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1.5 text-[0.6875rem] text-ink-muted">
                    {snapshotChips.map(([key, val]) => (
                      <span
                        key={key}
                        className="rounded bg-surface-raised/70 px-1.5 py-0.5 font-mono"
                      >
                        {key}: {val}
                      </span>
                    ))}
                  </div>
                )}
                <div
                  data-slot="xanadu-action-row"
                  className="mt-1.5 items-center gap-x-2 gap-y-1 text-xs text-ink-muted"
                >
                  {!sideThread && onContinuePlacement && (
                    <button
                      type="button"
                      data-slot="xanadu-continue-placement"
                      data-appearance-recipe="metadata"
                      onClick={() => onContinuePlacement(placement)}
                      className="inline-flex min-h-6 min-w-6 items-center gap-1 rounded px-1 py-0.5 text-ink-muted transition-colors hover:bg-surface-hover hover:text-ochre-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                    >
                      <span>Continue thread</span>
                      <span aria-hidden="true">↗</span>
                    </button>
                  )}
                  {!sideThread && onOpenPlacementInSplit && (
                    <button
                      type="button"
                      data-action="open-discussion-split"
                      data-appearance-recipe="metadata"
                      onClick={() => onOpenPlacementInSplit(placement)}
                      className="inline-flex min-h-6 min-w-6 items-center rounded px-1 py-0.5 text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                    >
                      Open in split
                    </button>
                  )}
                  {!sideThread && onInviteToPlacement && (
                    <button
                      type="button"
                      data-action="invite-to-placement"
                      data-appearance-recipe="metadata"
                      aria-label="Invite a participant to this note"
                      onClick={() => onInviteToPlacement(placement)}
                      className="inline-flex min-h-6 min-w-6 items-center rounded px-1 py-0.5 text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                    >
                      Invite
                    </button>
                  )}
                  {!sideThread && onAddressPlacement && (
                    <button
                      type="button"
                      data-action="address-placement"
                      data-appearance-recipe="metadata"
                      aria-label="Ask a participant about this note"
                      onClick={() => onAddressPlacement(placement)}
                      className="inline-flex min-h-6 min-w-6 items-center rounded px-1 py-0.5 text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                    >
                      Ask
                    </button>
                  )}
                  {onExplorePlacement && (
                    <button
                      type="button"
                      data-action="explore-interactively"
                      data-appearance-recipe="metadata"
                      onClick={() => onExplorePlacement(placement)}
                      className="inline-flex min-h-6 min-w-6 items-center rounded px-1 py-0.5 text-ink-muted transition-colors hover:bg-surface-hover hover:text-ochre-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                    >
                      Explore interactively
                    </button>
                  )}
                  {linkedInstrumentId && onOpenLinkedInstrument && (
                    <button
                      type="button"
                      data-action="open-linked-instrument"
                      data-instrument-id={linkedInstrumentId}
                      data-appearance-recipe="metadata"
                      onClick={() =>
                        onOpenLinkedInstrument(linkedInstrumentId, placement)
                      }
                      className="inline-flex min-h-6 min-w-6 items-center rounded bg-ochre-container/30 px-1.5 py-0.5 font-medium text-ochre-ink transition-colors hover:bg-ochre-container/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                    >
                      Open instrument
                    </button>
                  )}
                  {onReintroducePlacement && (
                    <button
                      type="button"
                      data-slot="xanadu-reintroduce-placement"
                      data-appearance-recipe="metadata"
                      onClick={() => onReintroducePlacement(placement)}
                      className="inline-flex min-h-6 min-w-6 items-center rounded px-1 py-0.5 text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                    >
                      Cite in reply
                    </button>
                  )}
                  {onOpenSource && (
                    <button
                      type="button"
                      data-appearance-recipe="metadata"
                      onClick={() => onOpenSource(placement)}
                      className="inline-flex min-h-6 min-w-6 items-center rounded px-1 py-0.5 text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                    >
                      View source
                    </button>
                  )}
                  {onUndoPlacement && (
                    <button
                      type="button"
                      data-slot="xanadu-undo-placement"
                      data-appearance-recipe="metadata"
                      aria-label="Undo placement"
                      onClick={() => onUndoPlacement(placement)}
                      className="inline-flex min-h-6 min-w-6 items-center justify-center rounded px-1 py-0.5 transition-opacity hover:bg-surface-hover hover:text-ink focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus group-focus-within/margin:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/margin:opacity-100 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                    >
                      Undo
                    </button>
                  )}
                  {onReorderPlacement && idx > 0 && (
                    <button
                      type="button"
                      aria-label="Move passage up"
                      onClick={() => onReorderPlacement(placement, 'up')}
                      className="inline-flex min-h-6 min-w-6 items-center justify-center rounded px-1 py-0.5 transition-opacity hover:bg-surface-hover hover:text-ink focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus group-focus-within/margin:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/margin:opacity-100 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                    >
                      <span aria-hidden="true">↑</span>
                    </button>
                  )}
                  {onReorderPlacement && idx < placements.length - 1 && (
                    <button
                      type="button"
                      aria-label="Move passage down"
                      onClick={() => onReorderPlacement(placement, 'down')}
                      className="inline-flex min-h-6 min-w-6 items-center justify-center rounded px-1 py-0.5 transition-opacity hover:bg-surface-hover hover:text-ink focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus group-focus-within/margin:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/margin:opacity-100 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                    >
                      <span aria-hidden="true">↓</span>
                    </button>
                  )}
                </div>
                {commentsForPlacement?.(placement)}
              </li>
            )
          })}
        </ul>
      )}

      {!mountedMatch && activePreviews.length > 0 && (
        <div className="flex flex-col gap-3">
          {activePreviews.map((preview) => (
            <div key={preview.placementId} className="flex flex-col gap-1.5">
              <article
                data-slot="xanadu-destination-preview"
                data-destination-thread={preview.destinationThreadId}
                className="px-3.5 py-3 text-sm"
              >
                <div
                  data-appearance-recipe="source.title"
                  className="font-medium text-ink"
                >
                  {preview.destinationTitle}
                </div>
                {preview.previewExcerpt && (
                  <p
                    data-slot="xanadu-destination-excerpt"
                    data-appearance-recipe="source.description"
                    className="mt-1.5 line-clamp-3 text-[0.8125rem] leading-relaxed text-ink-muted"
                  >
                    {preview.previewExcerpt}
                  </p>
                )}
              </article>
              <div
                data-slot="xanadu-action-row"
                className="items-center gap-2.5 px-1 text-xs text-ink-muted"
              >
                {onOpenAlongside && (
                  <button
                    type="button"
                    data-slot="xanadu-open-alongside"
                    data-appearance-recipe="ui.label"
                    onClick={() => onOpenAlongside(preview)}
                    className="inline-flex min-h-6 min-w-6 items-center gap-1 rounded px-1.5 py-0.5 text-ochre-ink transition-colors hover:bg-surface-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                  >
                    <span>Open alongside</span>
                    <span aria-hidden="true">↗</span>
                  </button>
                )}
                {onPromoteSideThread && (
                  <button
                    type="button"
                    data-slot="xanadu-open-destination-thread"
                    data-appearance-recipe="ui.label"
                    onClick={() =>
                      onPromoteSideThread(preview.destinationThreadId)
                    }
                    className="inline-flex min-h-6 min-w-6 items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                  >
                    <span>Open thread</span>
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {discussion && (
        <div
          className={
            placements.length > 0
              ? 'border-t border-separator pt-4'
              : undefined
          }
        >
          {discussion}
        </div>
      )}

      {hypotheses.length > 0 && (
        <section
          data-slot="xanadu-hypotheses"
          aria-label="Executable hypotheses"
          className="flex flex-col gap-2.5 border-t border-separator pt-3 text-xs"
        >
          <div
            data-appearance-recipe="ui.section"
            className="font-medium text-ink-muted"
          >
            Hypotheses ({hypotheses.length})
          </div>
          <ul className="flex flex-col gap-2.5">
            {hypotheses.map((hyp) => {
              const instrumentsCount = hyp.instrumentLocations?.length ?? 0
              const supportingCount = hyp.supportingFindingIds?.length ?? 0
              const challengingCount = hyp.challengingFindingIds?.length ?? 0
              const refiningCount = hyp.refiningFindingIds?.length ?? 0
              const statusTone =
                hyp.status === 'supported'
                  ? 'bg-surface-raised text-ink'
                  : hyp.status === 'challenged'
                    ? 'bg-ochre-container/40 text-ochre-ink'
                    : hyp.status === 'refined'
                      ? 'bg-surface-raised text-ochre-ink'
                      : 'bg-surface-raised/70 text-ink-muted'
              return (
                <li
                  key={hyp.hypothesisId}
                  data-hypothesis-id={hyp.hypothesisId}
                  data-hypothesis-status={hyp.status}
                  className="flex flex-col gap-1 text-ink/90"
                >
                  <div className="flex flex-wrap items-center gap-1.5 text-[0.6875rem]">
                    <span
                      className={`rounded px-1.5 py-0.5 font-medium ${statusTone}`}
                    >
                      {formatHypothesisStatus(hyp.status)}
                    </span>
                    {instrumentsCount > 0 && (
                      <span className="text-ink-muted">
                        {instrumentsCount}{' '}
                        {instrumentsCount === 1 ? 'instrument' : 'instruments'}
                      </span>
                    )}
                    {supportingCount > 0 && (
                      <span className="text-ink-muted">
                        {supportingCount} supporting
                      </span>
                    )}
                    {challengingCount > 0 && (
                      <span className="text-ochre-ink">
                        {challengingCount} challenging
                      </span>
                    )}
                    {refiningCount > 0 && (
                      <span className="text-ink-muted">
                        {refiningCount} refining
                      </span>
                    )}
                  </div>
                  <p className="text-[0.8125rem] leading-relaxed text-ink">
                    {hyp.claim}
                  </p>
                  {hyp.assumptions && hyp.assumptions.length > 0 && (
                    <p className="text-[0.6875rem] text-ink-muted">
                      Assumptions: {hyp.assumptions.join('; ')}
                    </p>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {experiments.length > 0 && (
        <details
          data-slot="xanadu-experiments"
          className="border-t border-separator pt-3 text-xs"
        >
          <summary
            data-appearance-recipe="ui.section"
            className="cursor-pointer font-medium text-ink-muted transition-colors hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
          >
            Experiments ({experiments.length})
          </summary>
          <ExperimentResults experiments={experiments} />
        </details>
      )}

      {observations.length > 0 && (
        <details
          open={observations.some((obs) => obs.kind === 'finding_preserved')}
          data-slot="xanadu-observations"
          className="border-t border-separator pt-3 text-xs"
        >
          <summary
            data-appearance-recipe="ui.section"
            className="cursor-pointer text-ink-muted transition-colors hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
          >
            Findings & observations ({observations.length})
          </summary>
          <ul className="mt-2.5 flex flex-col gap-3">
            {[...observations]
              .sort((a, b) => {
                const aFinding = a.kind === 'finding_preserved' ? 0 : 1
                const bFinding = b.kind === 'finding_preserved' ? 0 : 1
                if (aFinding !== bFinding) return aFinding - bFinding
                return b.createdAtMs - a.createdAtMs
              })
              .map((obs) => {
                const chips = stateEntries(
                  obs.state ?? obs.evidence?.inputSnapshot,
                )
                const warrantLabel = formatEpistemicWarrant(obs.warrant)
                const units = obs.evidence?.units
                return (
                  <li
                    key={obs.observationId}
                    data-slot="xanadu-observation-item"
                    data-observation-id={obs.observationId}
                    data-observation-kind={obs.kind}
                    data-observation-stratum={obs.stratum}
                    data-epistemic-warrant={obs.warrant}
                    className="flex flex-col gap-1 text-ink/90"
                  >
                    <div className="flex flex-wrap items-center gap-1.5 text-[0.6875rem] text-ink-muted">
                      <span
                        className={
                          obs.kind === 'finding_preserved'
                            ? 'font-medium text-ochre-ink'
                            : 'font-medium text-ink-muted'
                        }
                      >
                        {formatObservationKind(obs.kind)}
                      </span>
                      {warrantLabel && (
                        <span
                          data-slot="xanadu-warrant-badge"
                          data-warrant={obs.warrant}
                          className="rounded bg-surface-raised/80 px-1.5 py-0.5 text-[0.625rem] font-medium text-ink-muted"
                        >
                          {warrantLabel}
                        </span>
                      )}
                      {obs.evidence?.hypothesisEvaluation && (
                        <span className="rounded bg-ochre-container/30 px-1.5 py-0.5 text-[0.625rem] font-medium text-ochre-ink">
                          {obs.evidence.hypothesisEvaluation.stance} hypothesis
                        </span>
                      )}
                    </div>
                    <p className="text-[0.8125rem] leading-relaxed text-ink">
                      {obs.summary}
                    </p>
                    {chips.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 text-[0.6875rem] text-ink-muted">
                        {chips.map(([key, val]) => (
                          <span
                            key={key}
                            className="rounded bg-surface-raised/70 px-1.5 py-0.5 font-mono"
                          >
                            {key}: {val}
                            {units?.[key] ? ` ${units[key]}` : ''}
                          </span>
                        ))}
                      </div>
                    )}
                    {obs.evidence?.assumptions &&
                      obs.evidence.assumptions.length > 0 && (
                        <p className="text-[0.6875rem] text-ink-muted">
                          Assumptions: {obs.evidence.assumptions.join('; ')}
                        </p>
                      )}
                    <div
                      data-slot="xanadu-action-row"
                      className="mt-0.5 items-center gap-2 text-xs text-ink-muted"
                    >
                      {onCiteObservation && (
                        <button
                          type="button"
                          data-action="cite-observation"
                          data-appearance-recipe="metadata"
                          onClick={() => onCiteObservation(obs)}
                          className="inline-flex min-h-6 min-w-6 items-center rounded px-1 py-0.5 transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                        >
                          Cite in reply
                        </button>
                      )}
                      {obs.instrumentObjectId && onOpenLinkedInstrument && (
                        <button
                          type="button"
                          data-action="open-observation-instrument"
                          data-instrument-id={obs.instrumentObjectId}
                          data-appearance-recipe="metadata"
                          onClick={() =>
                            onOpenLinkedInstrument(obs.instrumentObjectId!)
                          }
                          className="inline-flex min-h-6 min-w-6 items-center rounded px-1 py-0.5 text-ochre-ink transition-colors hover:bg-surface-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                        >
                          Open instrument
                        </button>
                      )}
                    </div>
                  </li>
                )
              })}
          </ul>
        </details>
      )}

      {(ancestors.length > 0 || descendants.length > 0) && (
        <nav
          data-slot="xanadu-lineage-nav"
          aria-label="Idea lineage"
          className="flex flex-col gap-2.5 border-t border-separator pt-3 text-xs"
        >
          {ancestors.length > 0 && (
            <div>
              <div
                data-appearance-recipe="ui.section"
                className="text-ink-muted"
              >
                From
              </div>
              <ul className="mt-1 flex flex-col gap-1">
                {ancestors.map((item) => (
                  <li key={`anc-${item.nodeKey}`}>
                    <button
                      type="button"
                      data-slot="xanadu-lineage-ancestor"
                      data-thread-id={item.threadId}
                      onClick={() => onNavigateLineage?.(item)}
                      className="inline-flex min-h-6 min-w-6 items-center rounded px-1 py-0.5 text-start text-ink/85 underline-offset-2 transition-colors hover:text-ink hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                    >
                      {item.title}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {descendants.length > 0 && (
            <div>
              <div
                data-appearance-recipe="ui.section"
                className="text-ink-muted"
              >
                Developed into
              </div>
              <ul className="mt-1 flex flex-col gap-1">
                {descendants.map((item) => (
                  <li key={`desc-${item.nodeKey}`}>
                    <button
                      type="button"
                      data-slot="xanadu-lineage-descendant"
                      data-thread-id={item.threadId}
                      onClick={() => onNavigateLineage?.(item)}
                      className="inline-flex min-h-6 min-w-6 items-center rounded px-1 py-0.5 text-start text-ink/85 underline-offset-2 transition-colors hover:text-ink hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                    >
                      {item.title}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </nav>
      )}
    </aside>
  )
}

export const XanaduSideThreadPanel = XanaduMarginPanel

// ── Participant presence bar (M4, XR-015, X23, X25, X27) ────────────────────

export type XanaduParticipantBarProps = {
  participants: readonly ActiveParticipant[]
  runningLanes?: readonly ActiveExecutionLaneView[]
  /** Participants chosen as recipients; each chip is a toggle. */
  selectedParticipantIds?: readonly string[]
  onToggleParticipant?: (participantId: string) => void
  /** Most recipients one request may name; further chips are disabled with a reason. */
  maxSelected?: number
  /**
   * The margin note the recipient control is scoped to, if any. A participant
   * invited to one note is addressable only on that note, never elsewhere.
   */
  scopePlacementId?: string | null
  onMuteParticipant?: (membershipId: string) => void
  /** Makes a muted participant active again; offered only on a muted chip. */
  onUnmuteParticipant?: (membershipId: string) => void
  onLeaveParticipant?: (membershipId: string) => void
  onCancelLane?: (laneId: string) => void
  /** A control beside each chip that inspects the participant (its own popover). */
  renderInspect?: (participant: ActiveParticipant) => React.ReactNode
}

export const XanaduParticipantBar: FC<XanaduParticipantBarProps> = ({
  participants,
  runningLanes = [],
  selectedParticipantIds = [],
  onToggleParticipant,
  maxSelected,
  scopePlacementId = null,
  onMuteParticipant,
  onUnmuteParticipant,
  onLeaveParticipant,
  onCancelLane,
  renderInspect,
}) => {
  const visibleParticipants = useMemo(
    () =>
      participants.filter(
        (p) =>
          p.state === 'active' ||
          p.state === 'muted' ||
          p.state === 'paused' ||
          runningLanes.some(
            (l) => l.participantId === p.participantId && l.state === 'running',
          ),
      ),
    [participants, runningLanes],
  )

  const familyCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const p of visibleParticipants) {
      if (p.state === 'active') {
        counts.set(p.modelFamily, (counts.get(p.modelFamily) ?? 0) + 1)
      }
    }
    return Array.from(counts.entries()).sort(([a], [b]) => a.localeCompare(b))
  }, [visibleParticipants])

  if (visibleParticipants.length === 0 && runningLanes.length === 0) return null

  return (
    <div
      data-slot="xanadu-participants"
      aria-label="Conversation participants"
      className="flex flex-wrap items-center gap-3 text-xs text-ink-muted"
    >
      {familyCounts.length > 0 && (
        <div
          className="flex items-center gap-1.5"
          data-slot="xanadu-family-summary"
          data-appearance-recipe="metadata"
        >
          {familyCounts.map(([family, count]) => (
            <span
              key={family}
              data-model-family={family}
              data-family-count={count}
              className="font-medium text-ink/85"
            >
              {count > 1 ? `${family} ×${count}` : family}
            </span>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {visibleParticipants.map((p) => {
          const addressed = selectedParticipantIds.includes(p.participantId)
          const capped =
            !addressed &&
            maxSelected !== undefined &&
            selectedParticipantIds.length >= maxSelected
          const outOfScope =
            p.audience === 'margin_only' && p.placementId !== scopePlacementId
          const activeLane = runningLanes.find(
            (l) => l.participantId === p.participantId && l.state === 'running',
          )
          return (
            <span
              key={p.membershipId}
              data-participant-id={p.participantId}
              data-participant-state={p.state}
              data-lane-running={activeLane ? 'true' : undefined}
              className="group/participant inline-flex items-center gap-1.5"
            >
              <button
                type="button"
                aria-pressed={addressed}
                disabled={
                  p.state !== 'active' ||
                  !onToggleParticipant ||
                  capped ||
                  outOfScope
                }
                title={
                  capped
                    ? `You can ask at most ${maxSelected} participants at once.`
                    : outOfScope
                      ? 'Only reachable from its margin note.'
                      : undefined
                }
                onClick={() => onToggleParticipant?.(p.participantId)}
                className={
                  addressed
                    ? 'inline-flex min-h-6 min-w-6 items-center rounded px-1.5 py-0.5 font-medium text-ochre-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11'
                    : 'inline-flex min-h-6 min-w-6 items-center rounded px-1.5 py-0.5 transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:text-ink-muted disabled:opacity-100 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11'
                }
              >
                @{humanizePrincipalLabel(p.displayName)}
                {p.state !== 'active' ? ` (${p.state})` : ''}
              </button>
              {renderInspect?.(p)}
              {activeLane && (
                <span
                  data-slot="xanadu-active-lane"
                  data-lane-id={activeLane.laneId}
                  data-appearance-recipe="metadata"
                  className="inline-flex items-center gap-1 text-ochre-ink"
                >
                  <span>working</span>
                  {onCancelLane && (
                    <button
                      type="button"
                      data-slot="xanadu-cancel-lane"
                      aria-label={`Stop ${p.displayName}`}
                      onClick={() => onCancelLane(activeLane.laneId)}
                      className="inline-flex min-h-6 min-w-6 items-center justify-center rounded px-1.5 py-0.5 text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                    >
                      Stop
                    </button>
                  )}
                </span>
              )}
              {p.state === 'active' && onMuteParticipant && (
                <button
                  type="button"
                  aria-label={`Mute ${p.displayName}`}
                  onClick={() => onMuteParticipant(p.membershipId)}
                  className="inline-flex min-h-6 min-w-6 items-center justify-center rounded px-1.5 py-0.5 transition-opacity hover:bg-surface-hover hover:text-ink focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus group-focus-within/participant:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/participant:opacity-100 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                >
                  mute
                </button>
              )}
              {p.state === 'muted' && onUnmuteParticipant && (
                <button
                  type="button"
                  aria-label={`Unmute ${p.displayName}`}
                  onClick={() => onUnmuteParticipant(p.membershipId)}
                  className="inline-flex min-h-6 min-w-6 items-center justify-center rounded px-1.5 py-0.5 transition-opacity hover:bg-surface-hover hover:text-ink focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus group-focus-within/participant:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/participant:opacity-100 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                >
                  unmute
                </button>
              )}
              {(p.state === 'active' || p.state === 'muted') &&
                onLeaveParticipant && (
                <button
                  type="button"
                  aria-label={`Remove ${p.displayName}`}
                  onClick={() => onLeaveParticipant(p.membershipId)}
                  className="inline-flex min-h-6 min-w-6 items-center justify-center rounded px-1.5 py-0.5 transition-opacity hover:bg-surface-hover hover:text-ink focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus group-focus-within/participant:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/participant:opacity-100 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                >
                  leave
                </button>
              )}
            </span>
          )
        })}
      </div>
    </div>
  )
}

// ── Expressive terminal presence card (M5, XR-024..026, X34, X35, X47) ─────

function TerminalToneSvg({
  tone,
  runtimeIcon,
}: {
  tone: ExpressiveTerminalView['tone']
  runtimeIcon: string
}) {
  if (tone === 'completed' || runtimeIcon === 'check') {
    return (
      <svg
        width="11"
        height="11"
        viewBox="0 0 12 12"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M2.5 6.5L5 9L9.5 3.5" />
      </svg>
    )
  }
  if (tone === 'critical' || tone === 'warning' || tone === 'usage_limit') {
    return (
      <svg
        width="11"
        height="11"
        viewBox="0 0 12 12"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M6 2L10.5 10H1.5L6 2Z" />
      </svg>
    )
  }
  return (
    <svg
      width="9"
      height="9"
      viewBox="0 0 10 10"
      fill="currentColor"
      aria-hidden="true"
    >
      <circle cx="5" cy="5" r="3.5" />
    </svg>
  )
}

export type ExpressiveTerminalCardProps = {
  terminal: ExpressiveTerminalView
  reducedMotion?: boolean
  canRelocateToDiscussion?: boolean
  onRelocateSurface?: (
    presenceId: string,
    destination: 'main_thread' | 'margin' | 'discussion' | 'workspace',
  ) => void
  onRequestHandoff?: (presenceId: string) => void
  onAcknowledgeSignal?: (presenceId: string, signalId: string) => void
  onResolveSignal?: (presenceId: string, signalId: string) => void
}

export const ExpressiveTerminalCard: FC<ExpressiveTerminalCardProps> = ({
  terminal,
  reducedMotion = false,
  canRelocateToDiscussion = false,
  onRelocateSurface,
  onRequestHandoff,
  onAcknowledgeSignal,
  onResolveSignal,
}) => {
  const isController = terminal.activeController === terminal.currentPrincipal
  const pulse = terminal.shouldPulse && !reducedMotion
  const controllerLabel = humanizePrincipalLabel(terminal.activeController)

  return (
    <article
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData(
          XANADU_TERMINAL_DRAG_MIME,
          terminal.presenceId,
        )
        event.dataTransfer.effectAllowed = 'move'
      }}
      data-slot="expressive-terminal"
      data-session-id={terminal.sessionId}
      data-pty-id={terminal.ptyId}
      data-surface={terminal.surface}
      data-signal-tone={terminal.tone}
      data-persistent-attention={
        terminal.persistentAttention ? 'true' : 'false'
      }
      data-pulse={pulse ? 'true' : 'false'}
      aria-label={terminal.accessibleLabel}
      className="flex flex-col gap-2 px-3.5 py-3 text-xs"
    >
      <div className="flex flex-col gap-0.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span
            data-slot="terminal-runtime-badge"
            data-appearance-recipe="ui.label"
            data-icon={terminal.runtimeIcon}
            className="inline-flex items-center gap-1.5 font-medium text-ink"
          >
            <TerminalToneSvg
              tone={terminal.tone}
              runtimeIcon={terminal.runtimeIcon}
            />
            <span>{terminal.runtimeLabel}</span>
          </span>
          <span
            data-slot="terminal-control-state"
            data-appearance-recipe="metadata"
            className="text-ink-muted"
          >
            {isController
              ? 'Controlling input'
              : `Read-only · ${controllerLabel}`}
          </span>
        </div>
        {terminal.cwd && (
          <span
            data-appearance-recipe="code"
            className="min-w-0 truncate font-mono text-xs text-ink-muted"
          >
            {terminal.cwd}
          </span>
        )}
      </div>

      {terminal.signalLabel && (
        <div
          role="status"
          data-slot="terminal-signal-banner"
          data-icon={terminal.signalIcon}
          className="flex flex-wrap items-center justify-between gap-2 text-ink"
        >
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <svg
              width="9"
              height="9"
              viewBox="0 0 10 10"
              fill="currentColor"
              aria-hidden="true"
              className="shrink-0 text-ochre-ink"
            >
              <path d="M5 0.5L9.5 5L5 9.5L0.5 5L5 0.5Z" />
            </svg>
            <span>{terminal.signalLabel}</span>
          </span>
          <span className="flex items-center gap-1.5">
            {terminal.signalId && onAcknowledgeSignal && (
              <button
                type="button"
                data-appearance-recipe="ui.label"
                onClick={() =>
                  onAcknowledgeSignal(terminal.presenceId, terminal.signalId!)
                }
                className="inline-flex min-h-6 min-w-6 items-center justify-center rounded bg-surface-hover/65 px-2 py-0.5 text-ink transition-colors hover:bg-surface-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
              >
                Acknowledge
              </button>
            )}
            {terminal.signalId && onResolveSignal && (
              <button
                type="button"
                data-appearance-recipe="ui.label"
                onClick={() =>
                  onResolveSignal(terminal.presenceId, terminal.signalId!)
                }
                className="inline-flex min-h-6 min-w-6 items-center justify-center rounded bg-surface-hover/65 px-2 py-0.5 text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
              >
                Resolve
              </button>
            )}
          </span>
        </div>
      )}

      {terminal.outputTail && (
        <pre
          data-slot="terminal-output-tail"
          data-appearance-recipe="code"
          tabIndex={0}
          role="region"
          aria-label="Terminal recent output"
          className="max-h-24 overflow-auto px-2.5 py-2 font-mono text-xs text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        >
          <code>{terminal.outputTail}</code>
        </pre>
      )}

      {(!isController && onRequestHandoff) || onRelocateSurface ? (
        <div
          data-slot="xanadu-action-row"
          className="items-center gap-1.5 pt-0.5 text-ink-muted"
        >
          {!isController && onRequestHandoff && (
            <button
              type="button"
              data-slot="terminal-request-handoff"
              data-appearance-recipe="ui.label"
              onClick={() => onRequestHandoff(terminal.presenceId)}
              className="inline-flex min-h-6 min-w-6 items-center justify-center rounded bg-surface-hover/65 px-2 py-0.5 text-ochre-ink transition-colors hover:bg-surface-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
            >
              Request input handoff
            </button>
          )}
          {onRelocateSurface && terminal.surface !== 'margin' && (
            <button
              type="button"
              data-slot="terminal-relocate-margin"
              data-appearance-recipe="ui.label"
              onClick={() => onRelocateSurface(terminal.presenceId, 'margin')}
              className="inline-flex min-h-6 min-w-6 items-center justify-center rounded px-1.5 py-0.5 transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
            >
              Move to margin
            </button>
          )}
          {onRelocateSurface && terminal.surface !== 'main_thread' && (
            <button
              type="button"
              data-slot="terminal-relocate-main"
              data-appearance-recipe="ui.label"
              onClick={() =>
                onRelocateSurface(terminal.presenceId, 'main_thread')
              }
              className="inline-flex min-h-6 min-w-6 items-center justify-center rounded px-1.5 py-0.5 transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
            >
              Move to main
            </button>
          )}
          {onRelocateSurface &&
            canRelocateToDiscussion &&
            terminal.surface !== 'discussion' && (
              <button
                type="button"
                data-slot="terminal-relocate-discussion"
                data-appearance-recipe="ui.label"
                onClick={() =>
                  onRelocateSurface(terminal.presenceId, 'discussion')
                }
                className="inline-flex min-h-6 min-w-6 items-center justify-center rounded px-1.5 py-0.5 transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
              >
                Move to side thread
              </button>
            )}
          {onRelocateSurface && terminal.surface !== 'workspace' && (
            <button
              type="button"
              data-slot="terminal-relocate-workspace"
              data-appearance-recipe="ui.label"
              onClick={() =>
                onRelocateSurface(terminal.presenceId, 'workspace')
              }
              className="inline-flex min-h-6 min-w-6 items-center justify-center rounded px-1.5 py-0.5 transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
            >
              Open in workspace
            </button>
          )}
        </div>
      ) : null}
    </article>
  )
}
