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

export type SideThreadMessage = {
  id: string
  role: 'user' | 'assistant'
  text: string
}

export type SideThreadView = {
  threadId: string
  title: string
  messages: readonly SideThreadMessage[]
  isRunning?: boolean
  sending?: boolean
}

export type DraggingBlockState = {
  block: ResponseBlock
  clientX: number
  clientY: number
  overDropZone: boolean
}

/** A sent user message, whole, as an expansion seed. */
export type ExpandableMessage = {
  messageId: string
  /** What the drag ghost shows; never sent, as Theorem reads the text itself. */
  excerpt: string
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
  onToggleSelectSeed?: (block: ResponseBlock) => void
  onNavigateDestination?: (trace: BlockTraceLink) => void
  /** Deliberate "Expand into new branch" of a settled block: one expansion. */
  onExpandBlock?: (block: ResponseBlock) => void
  /** The same action on a persisted user message. */
  onExpandMessage?: (message: ExpandableMessage) => void
  /** Pointer drag of a persisted user message; only "Expand here" takes it. */
  onStartMessagePointerDrag?: (
    message: ExpandableMessage,
    startX: number,
    startY: number,
  ) => void
  /** User messages Theorem has stored; only these can seed an expansion. */
  persistedMessageIds?: ReadonlySet<string>
  /**
   * The same stored user messages in thread order. A message sent in this
   * session keeps the runtime's local id until the history is read again; its
   * position on the branch names its stored message, as the runtime's own
   * edit alignment does (lib/theorem/runtime alignWithDurableBranch).
   */
  persistedUserMessageOrder?: ReadonlyArray<string>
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
  onToggleSelectSeed,
  onNavigateDestination,
  onExpandBlock,
  onExpandMessage,
  onStartMessagePointerDrag,
  persistedMessageIds,
  persistedUserMessageOrder,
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
      onToggleSelectSeed,
      onNavigateDestination,
      onExpandBlock,
      onExpandMessage,
      onStartMessagePointerDrag,
      persistedMessageIds,
      persistedUserMessageOrder,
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
      onToggleSelectSeed,
      onNavigateDestination,
      onExpandBlock,
      onExpandMessage,
      onStartMessagePointerDrag,
      persistedMessageIds,
      persistedUserMessageOrder,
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

/** Pure helper computing a curved SVG connector path between two bounding boxes using `@/lib/blocks/annotate/paths`. */
export function traceConnectorSvgPath(originBox: Box, targetBox: Box): string {
  const { from, to } = connectorEnds(originBox, targetBox, 4)
  return connectorPath('curve', from, to)
}

// ── Margin panel & lineage navigation (XR-013, XR-014, X18, X19, X20) ──────

export type XanaduMarginPanelProps = {
  placements: readonly MarginPlacement[]
  sideThread?: SideThreadView | null
  isDraggingBlock?: boolean
  pointerDragOver?: boolean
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
  onContinuePlacement?: (placement: MarginPlacement) => void
  onSendSideMessage?: (text: string) => void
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

export const XanaduMarginPanel: FC<XanaduMarginPanelProps> = ({
  placements,
  sideThread = null,
  isDraggingBlock = false,
  pointerDragOver = false,
  activeTraceBlockId,
  focusedTracePreview,
  ancestors = [],
  descendants = [],
  selectedSeedCount = 0,
  compact = false,
  onDropBlock,
  onDropTerminal,
  onUndoPlacement,
  onContinuePlacement,
  onSendSideMessage,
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
  const [draft, setDraft] = useState('')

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

  const submitSideDraft = () => {
    const trimmed = draft.trim()
    if (!trimmed || !onSendSideMessage || sideThread?.sending) return
    setDraft('')
    onSendSideMessage(trimmed)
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
          ? 'flex min-h-[240px] flex-col gap-5 rounded-xl border border-dashed border-[#b89b6a]/80 bg-[#b89b6a]/[0.08] px-3 py-3 text-sm transition-colors'
          : isDraggingBlock
            ? 'flex min-h-[240px] flex-col gap-5 rounded-xl border border-dashed border-[#b89b6a]/45 px-3 py-3 text-sm transition-colors'
            : 'flex flex-col gap-5 text-sm'
      }
    >
      {isDraggingBlock && (
        <p
          data-slot="xanadu-drop-hint"
          className={
            isDropActive
              ? 'rounded-lg bg-[#b89b6a]/15 px-3 py-2 text-center text-xs font-medium text-[#e0c48e]'
              : 'rounded-lg px-3 py-2 text-center text-xs text-ink-muted'
          }
        >
          {isDropActive
            ? sideThread
              ? 'Release to add to this thread'
              : 'Release to start a thread here'
            : sideThread
              ? 'Drop here to add to this thread'
              : 'Drop here to pull into a new thread'}
        </p>
      )}

      {selectedSeedCount > 0 && onStartDiscussionFromSeeds && (
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            data-slot="xanadu-start-discussion"
            onClick={onStartDiscussionFromSeeds}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#d4b67f] transition-opacity hover:opacity-100"
          >
            <span>Combine {selectedSeedCount} into thread</span>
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
          <span className="truncate font-medium text-ink">
            {sideThread.title}
          </span>
          <span className="flex shrink-0 items-center gap-3">
            {onPromoteSideThread && (
              <button
                type="button"
                data-slot="xanadu-promote-side-thread"
                onClick={() => onPromoteSideThread(sideThread.threadId)}
                className="inline-flex items-center gap-1 transition-colors hover:text-ink"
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
                className="transition-colors hover:text-ink"
              >
                ×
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
          className="pointer-events-none -my-2 h-7 w-full overflow-visible text-[#b89b6a]"
        >
          <path
            d={leaderPath}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <circle cx="220" cy="24" r="3.5" fill="currentColor" />
        </svg>
      )}

      {!mountedMatch && focusedTracePreview && (
        <div
          data-slot="xanadu-destination-preview"
          data-destination-thread={focusedTracePreview.destinationThreadId}
          className="rounded-xl border border-[#b89b6a]/70 bg-white/[0.02] px-4 py-3.5 text-sm"
        >
          <div className="text-xs text-ink-muted">Derived conversation</div>
          <div className="mt-1 font-medium text-ink">
            {focusedTracePreview.destinationTitle}
          </div>
          {focusedTracePreview.previewExcerpt && (
            <>
              <hr className="my-2.5 border-white/10" />
              <p className="text-[0.875rem] leading-relaxed text-ink/90">
                {focusedTracePreview.previewExcerpt}
              </p>
            </>
          )}
          {onOpenAlongside && (
            <button
              type="button"
              data-slot="xanadu-open-alongside"
              onClick={() => onOpenAlongside(focusedTracePreview)}
              className="mt-3 flex w-full items-center justify-between text-xs text-ink-muted transition-colors hover:text-ink"
            >
              <span>Open alongside</span>
              <span aria-hidden="true">↗</span>
            </button>
          )}
        </div>
      )}

      {placements.length > 0 && (
        <ul className="flex flex-col gap-5">
          {placements.map((placement, idx) => {
            const highlighted = activeTraceBlockId === placement.blockId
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
                <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-ink-muted">
                  {!sideThread && onContinuePlacement && (
                    <button
                      type="button"
                      data-slot="xanadu-continue-placement"
                      onClick={() => onContinuePlacement(placement)}
                      className="inline-flex items-center gap-1 text-ink-muted transition-colors hover:text-[#d4b67f]"
                    >
                      <span>Continue thread</span>
                      <span aria-hidden="true">↗</span>
                    </button>
                  )}
                  {onUndoPlacement && (
                    <button
                      type="button"
                      data-slot="xanadu-undo-placement"
                      aria-label="Undo placement"
                      onClick={() => onUndoPlacement(placement)}
                      className="opacity-0 transition-opacity hover:text-ink group-hover/margin:opacity-100 group-focus-within/margin:opacity-100"
                    >
                      Undo
                    </button>
                  )}
                  {onReorderPlacement && idx > 0 && (
                    <button
                      type="button"
                      aria-label="Move passage up"
                      onClick={() => onReorderPlacement(placement, 'up')}
                      className="opacity-0 transition-opacity hover:text-ink group-hover/margin:opacity-100 group-focus-within/margin:opacity-100"
                    >
                      ↑
                    </button>
                  )}
                  {onReorderPlacement && idx < placements.length - 1 && (
                    <button
                      type="button"
                      aria-label="Move passage down"
                      onClick={() => onReorderPlacement(placement, 'down')}
                      className="opacity-0 transition-opacity hover:text-ink group-hover/margin:opacity-100 group-focus-within/margin:opacity-100"
                    >
                      ↓
                    </button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {sideThread && sideThread.messages.length > 0 && (
        <div
          data-slot="xanadu-side-thread-messages"
          className="flex flex-col gap-4 border-t border-white/10 pt-4"
        >
          {sideThread.messages.map((msg) => (
            <div
              key={msg.id}
              data-role={msg.role}
              className={
                msg.role === 'user'
                  ? 'text-[0.875rem] leading-relaxed text-ink-muted'
                  : 'text-[0.9375rem] leading-relaxed text-ink/90'
              }
            >
              {msg.role === 'user' ? (
                <p>{msg.text}</p>
              ) : (
                <TextMessagePartProvider text={msg.text}>
                  <MarkdownText />
                </TextMessagePartProvider>
              )}
            </div>
          ))}
        </div>
      )}

      {sideThread?.isRunning && (
        <p className="text-xs text-ink-muted">Developing…</p>
      )}

      {sideThread && onSendSideMessage && (
        <form
          data-slot="xanadu-side-thread-composer"
          onSubmit={(event) => {
            event.preventDefault()
            submitSideDraft()
          }}
          className="border-t border-white/10 pt-3"
        >
          <textarea
            rows={2}
            value={draft}
            aria-label="Continue this thread"
            placeholder="Continue this thread…"
            disabled={sideThread.sending}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === 'Enter' &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault()
                submitSideDraft()
              }
            }}
            className="w-full resize-none bg-transparent text-sm leading-relaxed text-ink placeholder:text-ink-muted/60 focus:outline-none"
          />
          {draft.trim().length > 0 && (
            <div className="mt-1 flex justify-end">
              <button
                type="submit"
                disabled={sideThread.sending}
                className="text-xs font-medium text-[#d4b67f] transition-opacity hover:opacity-100 disabled:opacity-40"
              >
                Send ↵
              </button>
            </div>
          )}
        </form>
      )}

      {(ancestors.length > 0 || descendants.length > 0) && (
        <nav
          data-slot="xanadu-lineage-nav"
          aria-label="Idea lineage"
          className="flex flex-col gap-2.5 border-t border-white/10 pt-3 text-xs"
        >
          {ancestors.length > 0 && (
            <div>
              <div className="text-ink-muted">From</div>
              <ul className="mt-1 flex flex-col gap-1">
                {ancestors.map((item) => (
                  <li key={`anc-${item.nodeKey}`}>
                    <button
                      type="button"
                      data-slot="xanadu-lineage-ancestor"
                      data-thread-id={item.threadId}
                      onClick={() => onNavigateLineage?.(item)}
                      className="text-left text-ink/80 underline-offset-2 transition-colors hover:text-ink hover:underline"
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
              <div className="text-ink-muted">Developed into</div>
              <ul className="mt-1 flex flex-col gap-1">
                {descendants.map((item) => (
                  <li key={`desc-${item.nodeKey}`}>
                    <button
                      type="button"
                      data-slot="xanadu-lineage-descendant"
                      data-thread-id={item.threadId}
                      onClick={() => onNavigateLineage?.(item)}
                      className="text-left text-ink/80 underline-offset-2 transition-colors hover:text-ink hover:underline"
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
      className="flex flex-wrap items-center gap-3 text-xs text-ink-muted"
    >
      <div
        className="flex items-center gap-1.5"
        data-slot="xanadu-family-summary"
      >
        {familyCounts.map(([family, count]) => (
          <span
            key={family}
            data-model-family={family}
            data-family-count={count}
            className="font-medium text-ink/80"
          >
            {count > 1 ? `${family} ×${count}` : family}
          </span>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        {participants.map((p) => {
          const addressed = addressedParticipantId === p.participantId
          return (
            <span
              key={p.membershipId}
              data-participant-id={p.participantId}
              data-participant-state={p.state}
              className="group/participant inline-flex items-center gap-1.5"
            >
              <button
                type="button"
                aria-pressed={addressed}
                disabled={p.state !== 'active'}
                onClick={() =>
                  onAddressParticipant?.(addressed ? null : p.participantId)
                }
                className={
                  addressed
                    ? 'font-medium text-[#d4b67f]'
                    : 'transition-colors hover:text-ink'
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
                  className="hidden hover:text-ink group-hover/participant:inline group-focus-within/participant:inline"
                >
                  mute
                </button>
              )}
              {p.state === 'active' && onLeaveParticipant && (
                <button
                  type="button"
                  aria-label={`Remove ${p.displayName}`}
                  onClick={() => onLeaveParticipant(p.membershipId)}
                  className="hidden hover:text-ink group-hover/participant:inline group-focus-within/participant:inline"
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
