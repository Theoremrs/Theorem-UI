// SOURCING: @assistant-ui/react (useAuiState for the message in scope), components/icons (the workflow-branch mark), components/chat/xanadu-surface (the workspace's expansion handlers and drag MIME) and lib/theorem/xanadu-expansion (pending expansions as the journal lists them)
import { useState } from 'react'
import type { DragEvent, FC, Ref } from 'react'
import { useAuiState } from '@assistant-ui/react'
import { Icon } from '@/components/icons'
import type { PendingExpansion } from '@/lib/theorem/xanadu-expansion'
import { useXanaduSurface, XANADU_DRAG_MIME } from './xanadu-surface'

/**
 * Xanadu expansion affordances (C1, D5). Each is one deliberate action that
 * requests one elaboration: a drop on "Expand here", or "Expand into new
 * branch" from the keyboard or a tap. Moving a block stays layout only, and
 * nothing here generates from hover, drag start or scrolling.
 */

/** The drop target, shown only while a settled block or a sent message is dragged. */
export const XanaduExpandTarget: FC<{
  ref?: Ref<HTMLDivElement>
  /** A pointer drag is over the target. */
  pointerOver: boolean
  /** A native drag of a settled block dropped here. */
  onDropBlock: (payload: {
    blockId: string
    revisionId: string
    messageId: string
  }) => void
}> = ({ ref, pointerOver, onDropBlock }) => {
  const [dragOver, setDragOver] = useState(false)
  const active = pointerOver || dragOver
  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    event.stopPropagation()
    setDragOver(false)
    const raw = event.dataTransfer.getData(XANADU_DRAG_MIME)
    if (!raw) return
    try {
      const parsed = JSON.parse(raw) as {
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
      // A malformed drop payload is ignored.
    }
  }
  return (
    <div
      ref={ref}
      role="group"
      aria-label="Expand here"
      data-slot="xanadu-expand-target"
      data-drag-over={active ? 'true' : 'false'}
      onDragOver={(event) => {
        event.preventDefault()
        event.stopPropagation()
        event.dataTransfer.dropEffect = 'copy'
        setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
      className={
        active
          ? 'absolute top-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2.5 rounded-2xl border border-[#b89b6a]/80 bg-[#b89b6a]/[0.14] px-5 py-3 text-center backdrop-blur-[2px] transition-colors'
          : 'absolute top-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2.5 rounded-2xl border border-dashed border-[#b89b6a]/50 bg-sheet/80 px-5 py-3 text-center backdrop-blur-[2px] transition-colors'
      }
    >
      <Icon.Fork className="size-4 text-[#d4b67f]" />
      <span className="flex flex-col items-start">
        <span className="text-xs font-medium text-ink">Expand here</span>
        <span className="text-[11px] text-ink-muted">
          {active
            ? 'Release to elaborate in a new branch'
            : 'Drop to elaborate in a new branch'}
        </span>
      </span>
    </div>
  )
}

export type ExpansionStatusView =
  | { phase: 'requesting' }
  | { phase: 'running'; runId: string }
  | { phase: 'cancelled' }
  | { phase: 'refused'; message: string }
  | { phase: 'error'; message: string }

const seedLabel = (pending: PendingExpansion) =>
  pending.seed.kind === 'chat_message' ? 'your message' : 'a reply passage'

/** Named expansion states: pending (resumable), refused, running, cancelled. */
export const XanaduExpansionStatus: FC<{
  status: ExpansionStatusView | null
  pending: readonly PendingExpansion[]
  onResume: (operationId: string) => void
  onDiscard: (operationId: string) => void
  onCancelRun?: () => void
  onDismiss: () => void
}> = ({ status, pending, onResume, onDiscard, onCancelRun, onDismiss }) => {
  if (!status && pending.length === 0) return null
  return (
    <section
      data-slot="xanadu-expansion-status"
      aria-label="Expansions"
      aria-live="polite"
      className="flex flex-col gap-2 text-xs text-ink-muted"
    >
      {status?.phase === 'requesting' && (
        <p data-expansion-state="requesting">Expanding into a new branch…</p>
      )}
      {status?.phase === 'running' && (
        <div
          data-expansion-state="running"
          className="flex items-center justify-between gap-2"
        >
          <span>Expanding in a new branch</span>
          {onCancelRun && (
            <button
              type="button"
              data-slot="xanadu-expansion-cancel"
              onClick={onCancelRun}
              className="transition-colors hover:text-ink"
            >
              Stop
            </button>
          )}
        </div>
      )}
      {(status?.phase === 'cancelled' ||
        status?.phase === 'refused' ||
        status?.phase === 'error') && (
        <div
          data-expansion-state={status.phase}
          className="flex items-start justify-between gap-2"
        >
          <span className={status.phase === 'cancelled' ? '' : 'text-ink/85'}>
            {status.phase === 'cancelled'
              ? 'Expansion stopped.'
              : status.phase === 'refused'
                ? `Not expanded. ${status.message}`
                : status.message}
          </span>
          <button
            type="button"
            aria-label="Dismiss"
            data-slot="xanadu-expansion-dismiss"
            onClick={onDismiss}
            className="shrink-0 transition-colors hover:text-ink"
          >
            ×
          </button>
        </div>
      )}
      {pending.map((item) => (
        <div
          key={item.operationId}
          data-slot="xanadu-expansion-pending"
          data-operation-id={item.operationId}
          data-expansion-state="pending"
          className="flex items-center justify-between gap-2"
        >
          <span>
            Expansion of {seedLabel(item)} is pending: Theorem has not confirmed
            its branch.
          </span>
          <span className="flex shrink-0 items-center gap-3">
            <button
              type="button"
              data-slot="xanadu-expansion-resume"
              onClick={() => onResume(item.operationId)}
              className="font-medium text-[#d4b67f] transition-opacity hover:opacity-100"
            >
              Resume
            </button>
            <button
              type="button"
              data-slot="xanadu-expansion-discard"
              onClick={() => onDiscard(item.operationId)}
              className="transition-colors hover:text-ink"
            >
              Dismiss
            </button>
          </span>
        </div>
      ))}
    </section>
  )
}

/**
 * "Expand into new branch" on a sent user message, whole, once Theorem has
 * stored it: an optimistic or unsent message has no id Theorem can resolve.
 * The button is the keyboard and touch path; the grip drags the message to
 * "Expand here".
 */
export const UserMessageExpand: FC = () => {
  const xanadu = useXanaduSurface()
  const localId = useAuiState((s) => s.message.id)
  // Which user turn this is on the branch shown, for a message whose stored
  // id the runtime has not read back yet.
  const turn = useAuiState((s) =>
    s.thread.messages
      .filter((message) => message.role === 'user')
      .findIndex((message) => message.id === s.message.id),
  )
  const messageId = xanadu.persistedMessageIds?.has(localId)
    ? localId
    : (xanadu.persistedUserMessageOrder?.[turn] ?? localId)
  const excerpt = useAuiState((s) =>
    s.message.parts
      .map((part) => (part.type === 'text' ? part.text : ''))
      .join(' ')
      .trim(),
  )
  if (!xanadu.onExpandMessage || !xanadu.persistedMessageIds?.has(messageId))
    return null
  const message = { messageId, excerpt }
  return (
    <div
      data-slot="xanadu-user-message-expand"
      className="flex flex-col items-center gap-0.5 pt-1"
    >
      {xanadu.onStartMessagePointerDrag && (
        <div
          aria-hidden="true"
          data-drag-handle="user-message"
          title="Drag onto “Expand here” to elaborate in a new branch"
          onPointerDown={(event) => {
            if (event.button !== 0) return
            event.preventDefault()
            xanadu.onStartMessagePointerDrag?.(
              message,
              event.clientX,
              event.clientY,
            )
          }}
          className="flex h-5 w-6 cursor-grab touch-none items-center justify-center rounded text-ink-muted opacity-0 transition-opacity select-none group-hover/user-message:opacity-70 active:cursor-grabbing pointer-coarse:opacity-60"
        >
          <svg
            width="10"
            height="10"
            viewBox="0 0 10 10"
            fill="currentColor"
            aria-hidden="true"
          >
            <circle cx="2.5" cy="2.5" r="1.25" />
            <circle cx="7.5" cy="2.5" r="1.25" />
            <circle cx="2.5" cy="7.5" r="1.25" />
            <circle cx="7.5" cy="7.5" r="1.25" />
          </svg>
        </div>
      )}
      <button
        type="button"
        data-slot="xanadu-expand-message"
        aria-label="Expand into new branch"
        title="Expand into new branch"
        onClick={() => xanadu.onExpandMessage?.(message)}
        className="flex size-6 items-center justify-center rounded text-ink-muted opacity-0 transition-opacity group-hover/user-message:opacity-80 hover:bg-white/[0.06] hover:text-ink focus-visible:opacity-100 pointer-coarse:size-11 pointer-coarse:opacity-70"
      >
        <Icon.Fork className="size-3.5" />
      </button>
    </div>
  )
}
