import { createContext, useContext, useMemo, useState } from 'react'
import type { DragEvent, FC, PropsWithChildren } from 'react'
import { TextMessagePartProvider } from '@assistant-ui/react'
import { MarkdownText } from '../assistant-ui/elements/markdown-text'
import { connectorEnds, connectorPath } from '@/lib/blocks/annotate/paths'
import type { Box } from '@/lib/blocks/annotate/anchors'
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
  state: 'active' | 'muted' | 'left' | 'revoked'
  audience: 'whole_activity' | 'margin_only' | 'direct_only'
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

export type XanaduSurfaceContextValue = {
  enabled: boolean
  tracesByBlockId: ReadonlyMap<string, readonly BlockTraceLink[]>
  selectedBlockIds: ReadonlySet<string>
  activeTraceBlockId: string | null
  setActiveTraceBlockId: (blockId: string | null) => void
  onMoveToMargin?: (block: ResponseBlock) => void
  onToggleSelectSeed?: (block: ResponseBlock) => void
  onNavigateDestination?: (trace: BlockTraceLink) => void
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

export function useXanaduSurface(): XanaduSurfaceContextValue {
  return useContext(XanaduSurfaceContext)
}

export const XanaduSurfaceProvider: FC<
  PropsWithChildren<Omit<XanaduSurfaceContextValue, 'enabled'>>
> = ({ children, ...value }) => {
  const ctx = useMemo<XanaduSurfaceContextValue>(
    () => ({ enabled: true, ...value }),
    [value],
  )
  return (
    <XanaduSurfaceContext.Provider value={ctx}>
      {children}
    </XanaduSurfaceContext.Provider>
  )
}

export const XANADU_DRAG_MIME = 'application/x-theorem-response-block+json'
export const XANADU_TERMINAL_DRAG_MIME = 'application/x-theorem-terminal+json'

/** Pure helper computing a leader-line SVG path between two bounding boxes using `@/lib/blocks/annotate/paths`. */
export function traceConnectorSvgPath(originBox: Box, targetBox: Box): string {
  const { from, to } = connectorEnds(originBox, targetBox, 4)
  return connectorPath('leader', from, to)
}

// ── Margin panel & lineage navigation (XR-013, XR-014, X18, X19, X20) ──────

export type XanaduMarginPanelProps = {
  placements: readonly MarginPlacement[]
  activeTraceBlockId?: string | null
  focusedTracePreview?: BlockTraceLink | null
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
  onReorderPlacement?: (
    placement: MarginPlacement,
    direction: 'up' | 'down',
  ) => void
  onStartDiscussionFromSeeds?: () => void
  onNavigateLineage?: (item: LineageNavItem) => void
  onOpenAlongside?: (trace: BlockTraceLink) => void
  originBox?: Box
  destinationBox?: Box
}

export const XanaduMarginPanel: FC<XanaduMarginPanelProps> = ({
  placements,
  activeTraceBlockId,
  focusedTracePreview,
  ancestors = [],
  descendants = [],
  selectedSeedCount = 0,
  compact = false,
  onDropBlock,
  onDropTerminal,
  onUndoPlacement,
  onReorderPlacement,
  onStartDiscussionFromSeeds,
  onNavigateLineage,
  onOpenAlongside,
  originBox,
  destinationBox,
}) => {
  const [dragOver, setDragOver] = useState(false)

  const handleDragOver = (event: DragEvent<HTMLElement>) => {
    event.preventDefault()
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

  const leaderPath =
    mountedMatch && originBox && destinationBox
      ? traceConnectorSvgPath(originBox, destinationBox)
      : mountedMatch
        ? traceConnectorSvgPath(
            { x: 0, y: 24, width: 120, height: 32 },
            { x: 220, y: 24, width: 200, height: 48 },
          )
        : null

  return (
    <aside
      data-slot="xanadu-margin"
      data-layout={compact ? 'compact' : 'side'}
      data-drag-over={dragOver ? 'true' : 'false'}
      aria-label="Xanadu margin and lineage"
      onDragOver={handleDragOver}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
      className="flex flex-col gap-3 rounded-lg border border-border/60 p-3 text-sm"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">Margin</span>
        {selectedSeedCount > 0 && onStartDiscussionFromSeeds && (
          <button
            type="button"
            data-slot="xanadu-start-discussion"
            onClick={onStartDiscussionFromSeeds}
            className="rounded border px-2 py-0.5 text-xs font-medium"
          >
            Start discussion ({selectedSeedCount})
          </button>
        )}
      </div>

      {leaderPath && (
        <svg
          data-slot="xanadu-trace-leader"
          data-for-block={activeTraceBlockId ?? undefined}
          aria-hidden="true"
          width="440"
          height="80"
          className="pointer-events-none h-8 w-full overflow-visible"
        >
          <path
            d={leaderPath}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          />
        </svg>
      )}

      {!mountedMatch && focusedTracePreview && (
        <div
          data-slot="xanadu-destination-preview"
          data-destination-thread={focusedTracePreview.destinationThreadId}
          className="rounded border border-dashed p-2 text-xs"
        >
          <div className="font-medium">
            Destination: {focusedTracePreview.destinationTitle}
          </div>
          {focusedTracePreview.previewExcerpt && (
            <p className="mt-1 opacity-80">
              {focusedTracePreview.previewExcerpt}
            </p>
          )}
          {onOpenAlongside && (
            <button
              type="button"
              data-slot="xanadu-open-alongside"
              onClick={() => onOpenAlongside(focusedTracePreview)}
              className="mt-1.5 rounded border px-2 py-0.5 text-xs"
            >
              Open alongside
            </button>
          )}
        </div>
      )}

      {placements.length === 0 ? (
        <p className="text-xs opacity-60">
          Drag a settled response block or terminal here, or use Move to margin.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {placements.map((placement, idx) => (
            <li
              key={placement.placementId}
              data-slot="xanadu-margin-item"
              data-placement-id={placement.placementId}
              data-block-id={placement.blockId}
              data-block-revision={placement.revisionId}
              data-highlighted={
                activeTraceBlockId === placement.blockId ? 'true' : 'false'
              }
              className="rounded border p-2"
            >
              <TextMessagePartProvider text={placement.markdown}>
                <MarkdownText />
              </TextMessagePartProvider>
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                {onReorderPlacement && idx > 0 && (
                  <button
                    type="button"
                    aria-label="Move margin block up"
                    onClick={() => onReorderPlacement(placement, 'up')}
                    className="rounded border px-1.5 py-0.5"
                  >
                    Up
                  </button>
                )}
                {onReorderPlacement && idx < placements.length - 1 && (
                  <button
                    type="button"
                    aria-label="Move margin block down"
                    onClick={() => onReorderPlacement(placement, 'down')}
                    className="rounded border px-1.5 py-0.5"
                  >
                    Down
                  </button>
                )}
                {onUndoPlacement && (
                  <button
                    type="button"
                    data-slot="xanadu-undo-placement"
                    onClick={() => onUndoPlacement(placement)}
                    className="rounded border px-1.5 py-0.5"
                  >
                    Undo placement
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {(ancestors.length > 0 || descendants.length > 0) && (
        <nav
          data-slot="xanadu-lineage-nav"
          aria-label="Idea lineage"
          className="flex flex-col gap-2 border-t pt-2 text-xs"
        >
          {ancestors.length > 0 && (
            <div>
              <div className="font-medium opacity-70">Ancestors</div>
              <ul className="mt-1 flex flex-col gap-1">
                {ancestors.map((item) => (
                  <li key={`anc-${item.nodeKey}`}>
                    <button
                      type="button"
                      data-slot="xanadu-lineage-ancestor"
                      data-thread-id={item.threadId}
                      onClick={() => onNavigateLineage?.(item)}
                      className="underline-offset-2 hover:underline"
                    >
                      {item.title} ({item.relation}, gen {item.depth})
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {descendants.length > 0 && (
            <div>
              <div className="font-medium opacity-70">Descendants</div>
              <ul className="mt-1 flex flex-col gap-1">
                {descendants.map((item) => (
                  <li key={`desc-${item.nodeKey}`}>
                    <button
                      type="button"
                      data-slot="xanadu-lineage-descendant"
                      data-thread-id={item.threadId}
                      onClick={() => onNavigateLineage?.(item)}
                      className="underline-offset-2 hover:underline"
                    >
                      {item.title} ({item.relation}, gen {item.depth})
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

// ── Participant presence bar (M4, XR-015, X23, X27) ────────────────────────

export type XanaduParticipantBarProps = {
  participants: readonly ActiveParticipant[]
  addressedParticipantId?: string | null
  onAddressParticipant?: (participantId: string | null) => void
  onMuteParticipant?: (membershipId: string) => void
  onLeaveParticipant?: (membershipId: string) => void
}

export const XanaduParticipantBar: FC<XanaduParticipantBarProps> = ({
  participants,
  addressedParticipantId,
  onAddressParticipant,
  onMuteParticipant,
  onLeaveParticipant,
}) => {
  const familyCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const p of participants) {
      if (p.state === 'active') {
        counts.set(p.modelFamily, (counts.get(p.modelFamily) ?? 0) + 1)
      }
    }
    return Array.from(counts.entries()).sort(([a], [b]) => a.localeCompare(b))
  }, [participants])

  if (participants.length === 0) return null

  return (
    <div
      data-slot="xanadu-participants"
      aria-label="Conversation participants"
      className="flex flex-wrap items-center gap-2 text-xs"
    >
      <div
        className="flex items-center gap-1"
        data-slot="xanadu-family-summary"
      >
        {familyCounts.map(([family, count]) => (
          <span
            key={family}
            data-model-family={family}
            data-family-count={count}
            className="rounded border px-1.5 py-0.5 font-medium"
          >
            {count > 1 ? `${family} ×${count}` : family}
          </span>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {participants.map((p) => {
          const addressed = addressedParticipantId === p.participantId
          return (
            <span
              key={p.membershipId}
              data-participant-id={p.participantId}
              data-participant-state={p.state}
              className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5"
            >
              <button
                type="button"
                aria-pressed={addressed}
                disabled={p.state !== 'active'}
                onClick={() =>
                  onAddressParticipant?.(addressed ? null : p.participantId)
                }
              >
                @{p.displayName}
                {p.state !== 'active' ? ` (${p.state})` : ''}
              </button>
              {p.state === 'active' && onMuteParticipant && (
                <button
                  type="button"
                  aria-label={`Mute ${p.displayName}`}
                  onClick={() => onMuteParticipant(p.membershipId)}
                  className="opacity-70 hover:opacity-100"
                >
                  mute
                </button>
              )}
              {p.state === 'active' && onLeaveParticipant && (
                <button
                  type="button"
                  aria-label={`Remove ${p.displayName}`}
                  onClick={() => onLeaveParticipant(p.membershipId)}
                  className="opacity-70 hover:opacity-100"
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

export type ExpressiveTerminalCardProps = {
  terminal: ExpressiveTerminalView
  reducedMotion?: boolean
  onRequestHandoff?: (presenceId: string) => void
  onAcknowledgeSignal?: (presenceId: string, signalId: string) => void
  onResolveSignal?: (presenceId: string, signalId: string) => void
}

export const ExpressiveTerminalCard: FC<ExpressiveTerminalCardProps> = ({
  terminal,
  reducedMotion = false,
  onRequestHandoff,
  onAcknowledgeSignal,
  onResolveSignal,
}) => {
  const isController = terminal.activeController === terminal.currentPrincipal
  const pulse = terminal.shouldPulse && !reducedMotion

  return (
    <section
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
      className="flex flex-col gap-1.5 rounded-lg border p-2.5 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          data-slot="terminal-runtime-badge"
          data-icon={terminal.runtimeIcon}
        >
          {terminal.runtimeLabel}
        </span>
        <span className="font-mono opacity-70">{terminal.cwd}</span>
        <span data-slot="terminal-control-state">
          {isController
            ? 'Controlling input'
            : `Read-only (${terminal.activeController})`}
        </span>
      </div>

      {terminal.signalLabel && (
        <div
          role="status"
          data-slot="terminal-signal-banner"
          data-icon={terminal.signalIcon}
          className="flex flex-wrap items-center justify-between gap-2 rounded border px-2 py-1"
        >
          <span>{terminal.signalLabel}</span>
          <span className="flex items-center gap-1">
            {terminal.signalId && onAcknowledgeSignal && (
              <button
                type="button"
                onClick={() =>
                  onAcknowledgeSignal(terminal.presenceId, terminal.signalId!)
                }
                className="rounded border px-1.5 py-0.5"
              >
                Acknowledge
              </button>
            )}
            {terminal.signalId && onResolveSignal && (
              <button
                type="button"
                onClick={() =>
                  onResolveSignal(terminal.presenceId, terminal.signalId!)
                }
                className="rounded border px-1.5 py-0.5"
              >
                Resolve
              </button>
            )}
          </span>
        </div>
      )}

      {terminal.outputTail && (
        <pre className="max-h-24 overflow-auto rounded bg-muted/40 p-1.5 font-mono text-[11px]">
          {terminal.outputTail}
        </pre>
      )}

      {!isController && onRequestHandoff && (
        <div>
          <button
            type="button"
            data-slot="terminal-request-handoff"
            onClick={() => onRequestHandoff(terminal.presenceId)}
            className="rounded border px-2 py-0.5"
          >
            Request input handoff
          </button>
        </div>
      )}
    </section>
  )
}
