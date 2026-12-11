// Floating, collapsible live assistant reply surface for Spaces mode.
// Because the shared bottom Composer floats over `/spaces` while the full Chat
// `<Thread>` stays mounted behind it, sending a message from Spaces needs an
// immediate, visible reply & error surface right above the WorkbenchDock.
import { useAuiState } from '@assistant-ui/react'
import { useNavigate } from '@tanstack/react-router'
import { ChevronDown, ExternalLink, MessageSquare, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Icon } from '@/components/icons'
import { useFloatingComposerInset } from '@/components/shell/composer-float'
import { useShell } from '@/components/shell/shell-state'
import {
  resolveMessageTarget,
  useSpacesAssistantScope,
} from '@/lib/canvas/assistant-scope'
import type { SpacesTurnTarget } from '@/lib/canvas/assistant-scope'
import { useProgramDoc } from '@/lib/program/store'
import { cn } from '@/lib/utils'

function extractMessageText(content: readonly unknown[]): {
  text: string
  tools: string[]
} {
  const chunks: string[] = []
  const tools: string[] = []
  for (const part of content) {
    if (!part || typeof part !== 'object') continue
    const record = part as Record<string, unknown>
    if (record.type === 'text' && typeof record.text === 'string' && record.text.trim()) {
      chunks.push(record.text)
    } else if (record.type === 'tool-call' && typeof record.toolName === 'string') {
      tools.push(record.toolName)
    }
  }
  return { text: chunks.join('\n\n'), tools }
}

function extractMessageError(status: unknown): string | null {
  if (!status || typeof status !== 'object') return null
  const record = status as Record<string, unknown>
  if (record.type !== 'incomplete' || record.reason !== 'error') return null
  const err = record.error
  if (typeof err === 'string' && err.trim()) return err
  if (err && typeof err === 'object' && typeof (err as { message?: unknown }).message === 'string') {
    return (err as { message: string }).message
  }
  return 'The assistant could not complete this request.'
}

export function SpacesAssistantPanel() {
  const navigate = useNavigate()
  const messages = useAuiState((s) => s.thread.messages)
  const isRunning = useAuiState((s) => s.thread.isRunning)
  const threadId = useAuiState((s) => s.threadListItem.remoteId)
  const threadTitle = useAuiState((s) => s.threadListItem.title)
  const openCanvasId = useProgramDoc((doc) => doc.nodeId)
  const turnTargets = useSpacesAssistantScope((s) => s.turnTargets)
  const latestByThread = useSpacesAssistantScope((s) => s.latestByThread)
  const pendingTarget = useSpacesAssistantScope((s) => s.pendingTarget)
  const composerInset = useFloatingComposerInset(14)

  // Remember how many messages already existed when entering Spaces so prior
  // unrelated chat history does not pop open uninvited.
  const [baseline, setBaseline] = useState(() => ({
    threadId,
    count: messages.length,
  }))
  const [open, setOpen] = useState(false)
  const [dismissedCount, setDismissedCount] = useState(-1)
  const [dockClearancePx, setDockClearancePx] = useState<number | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (threadId !== baseline.threadId) {
      // If a brand-new thread just initialized from a Spaces prompt (undefined -> id),
      // keep count at 0 so both the user prompt and assistant reply stay visible.
      const nextCount =
        !baseline.threadId && threadId
          ? 0
          : isRunning
            ? Math.max(0, messages.length - 1)
            : messages.length
      setBaseline({ threadId, count: nextCount })
    }
  }, [threadId, baseline.threadId, messages.length, isRunning])

  // Measure the live WorkbenchDock container (including any diagnostic pill) so
  // the assistant panel always sits cleanly above it without overlapping.
  useEffect(() => {
    const measure = () => {
      const dock = document.querySelector<HTMLElement>(
        '[data-slot="workbench-dock-container"]',
      )
      if (!dock) {
        setDockClearancePx(null)
        return
      }
      const rect = dock.getBoundingClientRect()
      if (rect.height > 0) {
        setDockClearancePx(Math.max(0, Math.round(window.innerHeight - rect.top + 10)))
      }
    }
    measure()
    const raf = requestAnimationFrame(measure)
    const timer = setTimeout(measure, 120)
    const observer =
      typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    const dock = document.querySelector<HTMLElement>(
      '[data-slot="workbench-dock-container"]',
    )
    if (dock) observer?.observe(dock)
    const mutations =
      typeof MutationObserver === 'undefined'
        ? undefined
        : new MutationObserver(measure)
    if (dock) mutations?.observe(dock, { childList: true, subtree: true, attributes: true })
    window.addEventListener('resize', measure)
    return () => {
      cancelAnimationFrame(raf)
      clearTimeout(timer)
      observer?.disconnect()
      mutations?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [open, openCanvasId, composerInset.bottomPx])

  const sessionMessages = messages.slice(
    Math.min(baseline.count, messages.length),
  )
  const hasSessionActivity = sessionMessages.length > 0 || isRunning

  // Automatically expand when a new message is sent or a turn begins running.
  useEffect(() => {
    if (isRunning) {
      setOpen(true)
      return
    }
    if (
      sessionMessages.length > 0 &&
      messages.length !== dismissedCount
    ) {
      setOpen(true)
    }
  }, [isRunning, sessionMessages.length, messages.length, dismissedCount])

  // Auto-scroll to latest streamed chunk while expanded.
  useEffect(() => {
    if (!open || !scrollRef.current) return
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight
  }, [open, sessionMessages, isRunning])

  if (!hasSessionActivity) return null

  const dockBottomPx =
    dockClearancePx ??
    (composerInset.visible ? Math.round(composerInset.bottomPx + 76) : 88)

  const openFullChat = () => {
    const targetThreadId = threadId ?? useShell.getState().chatThreadId
    if (targetThreadId) {
      void navigate({
        to: '/c/$threadId',
        params: { threadId: targetThreadId },
      })
    } else {
      void navigate({ to: '/' })
    }
  }

  if (!open) {
    return (
      <div
        data-slot="spaces-assistant-pill"
        style={{ bottom: `${dockBottomPx}px` }}
        className="pointer-events-auto absolute right-4 z-30"
      >
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-full border border-separator bg-raised/95 px-3 py-1.5 text-xs font-medium text-ink shadow-md backdrop-blur-md transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
        >
          <Sparkles
            aria-hidden="true"
            className={cn(
              'size-3.5 text-primary',
              isRunning && 'animate-pulse',
            )}
          />
          <span>
            {isRunning
              ? 'Assistant working…'
              : `Assistant (${sessionMessages.length})`}
          </span>
        </button>
      </div>
    )
  }

  const activeThreadTarget =
    (threadId ? latestByThread[threadId] : undefined) ?? pendingTarget
  const isFromOtherCanvas = Boolean(
    activeThreadTarget?.mode === 'canvas' &&
      activeThreadTarget.canvasNodeId &&
      openCanvasId &&
      activeThreadTarget.canvasNodeId !== openCanvasId,
  )

  const openTargetCanvas = (canvasNodeId: string) => {
    void navigate({
      to: '/spaces',
      search: (prev) => ({
        ...(prev as Record<string, unknown>),
        program: canvasNodeId,
      }),
    })
  }

  return (
    <section
      aria-label="Spaces assistant replies"
      data-slot="spaces-assistant-panel"
      data-origin-canvas-id={activeThreadTarget?.canvasNodeId ?? ''}
      data-origin-mismatch={isFromOtherCanvas ? 'true' : undefined}
      style={{ bottom: `${dockBottomPx}px` }}
      className="pointer-events-auto absolute left-1/2 z-30 flex w-[min(620px,calc(100%-32px))] -translate-x-1/2 flex-col overflow-hidden rounded-2xl border border-separator/90 bg-raised/96 text-ink shadow-xl backdrop-blur-md"
    >
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-separator/80 px-3.5 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <MessageSquare aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
          <span className="truncate text-xs font-semibold text-ink">
            Theorem Assistant
          </span>
          {threadTitle && (
            <span className="hidden truncate text-[11px] text-ink-faint sm:inline">
              · {threadTitle}
            </span>
          )}
          {isRunning && (
            <span className="shrink-0 text-[11px] text-ink-muted">Thinking…</span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={openFullChat}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-ink-muted transition-colors hover:bg-hover hover:text-ink"
          >
            <span>Open in Chat</span>
            <ExternalLink aria-hidden="true" className="size-3" />
          </button>
          <button
            type="button"
            aria-label="Minimize assistant panel"
            title="Minimize"
            onClick={() => {
              setDismissedCount(messages.length)
              setOpen(false)
            }}
            className="inline-flex size-6 items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-hover hover:text-ink"
          >
            <ChevronDown aria-hidden="true" className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label="Clear assistant panel"
            title="Hide replies"
            onClick={() => {
              setBaseline({ threadId, count: messages.length })
              setDismissedCount(messages.length)
              setOpen(false)
            }}
            className="inline-flex size-6 items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-hover hover:text-ink"
          >
            <Icon.Close aria-hidden="true" className="size-3.5" />
          </button>
        </div>
      </header>

      {isFromOtherCanvas && activeThreadTarget?.canvasNodeId && (
        <div
          data-slot="spaces-assistant-origin-banner"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-500/25 bg-amber-500/10 px-3.5 py-1.5 text-[11px] text-amber-600 dark:text-amber-300"
        >
          <span className="truncate">
            This activity started on{' '}
            <strong className="font-semibold">
              {activeThreadTarget.canvasName ?? 'another canvas'}
            </strong>{' '}
            (not the canvas currently open).
          </span>
          <button
            type="button"
            onClick={() => openTargetCanvas(activeThreadTarget.canvasNodeId!)}
            className="shrink-0 rounded-md border border-amber-500/35 bg-raised/90 px-2 py-0.5 text-[11px] font-medium text-ink transition-colors hover:bg-hover"
          >
            Return to {activeThreadTarget.canvasName ?? 'canvas'}
          </button>
        </div>
      )}

      <div
        ref={scrollRef}
        className="max-h-[36dvh] space-y-2.5 overflow-y-auto px-3.5 py-3 text-xs leading-relaxed [overscroll-behavior:contain]"
      >
        {(() => {
          let userCountBefore = messages
            .slice(0, Math.min(baseline.count, messages.length))
            .filter((m) => m.role === 'user').length
          let lastTarget: SpacesTurnTarget | undefined
          return sessionMessages.map((msg) => {
            const { text, tools } = extractMessageText(
              Array.isArray(msg.content) ? msg.content : [],
            )
            const errorText = extractMessageError(
              'status' in msg ? msg.status : undefined,
            )
            const isUser = msg.role === 'user'
            const turnIdx = isUser ? userCountBefore++ : Math.max(0, userCountBefore - 1)
            const resolvedTarget = isUser
              ? resolveMessageTarget(
                  { turnTargets, latestByThread, pendingTarget },
                  threadId,
                  msg.id,
                  turnIdx,
                )
              : (lastTarget ??
                  resolveMessageTarget(
                    { turnTargets, latestByThread, pendingTarget },
                    threadId,
                    msg.id,
                    turnIdx,
                  ))
            if (isUser && resolvedTarget) lastTarget = resolvedTarget
            const targetMismatch = Boolean(
              resolvedTarget?.mode === 'canvas' &&
                resolvedTarget.canvasNodeId &&
                openCanvasId &&
                resolvedTarget.canvasNodeId !== openCanvasId,
            )

            return (
              <div
                key={msg.id}
                data-role={msg.role}
                data-target-canvas-id={resolvedTarget?.canvasNodeId ?? ''}
                className={cn(
                  'flex flex-col gap-1',
                  isUser ? 'items-end' : 'items-start',
                )}
              >
                {resolvedTarget && (
                  <div className="flex items-center gap-1.5 px-1 text-[10px] text-ink-faint">
                    <span>
                      {resolvedTarget.mode === 'canvas' && resolvedTarget.canvasName
                        ? `${isUser ? 'Sent for' : 'Reply for'} ${resolvedTarget.canvasName}${
                            resolvedTarget.selectedNodeLabel
                              ? ` · ${resolvedTarget.selectedNodeLabel}`
                              : ''
                          }`
                        : 'General chat'}
                    </span>
                    {targetMismatch && resolvedTarget.canvasNodeId && (
                      <button
                        type="button"
                        onClick={() => openTargetCanvas(resolvedTarget.canvasNodeId!)}
                        className="font-medium text-amber-600 underline hover:text-amber-500 dark:text-amber-300"
                      >
                        Open
                      </button>
                    )}
                  </div>
                )}
                <div
                  className={cn(
                    'max-w-[92%] rounded-xl px-3 py-2 whitespace-pre-wrap break-words',
                    isUser
                      ? 'bg-selected/85 text-ink'
                      : 'border border-separator/70 bg-sheet/85 text-ink',
                  )}
                >
                  {text ? (
                    <span>{text}</span>
                  ) : !isUser && isRunning && !errorText ? (
                    <span className="text-ink-muted">
                      {tools.length > 0
                        ? `Using ${tools[tools.length - 1]}…`
                        : 'Working on your request…'}
                    </span>
                  ) : !isUser && tools.length > 0 && !errorText ? (
                    <span className="text-ink-muted">
                      Completed via {tools.join(', ')}.
                    </span>
                  ) : null}

                  {errorText && (
                    <p role="alert" className="mt-1 text-destructive">
                      {errorText}
                    </p>
                  )}
                </div>
              </div>
            )
          })
        })()}
      </div>
    </section>
  )
}
