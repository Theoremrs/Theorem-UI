// SOURCING: hand-roll over the shell's own pieces: @tanstack/react-router (useNavigate), components/shell/shell-state (setProjectId, immersive workbench handoff), lib/workbench/activity (inventory, arrangement and lent owners) and ResizeObserver for optional drawer composer clearance. Implements AGENT-PRESENCE-REDESIGN-BRIEF.md §§3–4 and SPEC-UNIFIED-AGENT-EXPERIENCE-1.0.md Rev 1.1 (UX-03, CP-01..04, DR-01..04, WS-01..05): work owns the area, one concise identity strip per view, on-demand work finder with scope/coverage, and full workspace uses the full content area without composer clearance.
import { useNavigate } from '@tanstack/react-router'
import { skipToken, useQuery } from '@tanstack/react-query'
import { ExportedMessageRepository } from '@assistant-ui/react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type {
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from 'react'
import { Icon } from '@/components/icons'
import { useShell } from '@/components/shell/shell-state'
import { ObservedTerminal } from '@/components/terminal/terminal-screen'
import { snapshotOf } from '@/components/terminal/terminal-transcript'
import { theorem } from '@/lib/theorem/client'
import { toHistoryMessages } from '@/lib/theorem/message-history'
import { cn } from '@/lib/utils'
import {
  effectivePlacement,
  effectiveSize,
  RIGHT_MIN_WIDTH,
  SIZE,
  useActivityView,
} from '@/lib/workbench/activity/arrangement'
import type {
  ArrangedItem,
  DrawerPlacement,
} from '@/lib/workbench/activity/arrangement'
import type {
  ActivityEntry,
  WaitingFor,
} from '@/lib/workbench/activity/projection'
import type { ActivitySource } from '@/lib/workbench/activity/sources'
import { LIST_INTERVAL_MS, useActivity } from '@/lib/workbench/activity/use-activity'
import {
  DRAWER_TRUNCATED_CIRCLE_CUT_PX,
  useTruncatedCircleClip,
} from './truncated-circle'

/** The space kept between the optional drawer and the composer it stays above. */
const GAP = 8

/** The words a row's state reads as. Every state is named in text, never by color alone (UI-01). */
export function statusText(item: ArrangedItem): string {
  const { entry, listed } = item
  if (!listed) return 'Not listed as working now'
  const catching =
    entry.observation === 'stale' || entry.observation === 'recovering'
      ? ' (catching up)'
      : ''
  const words = (() => {
    switch (entry.execution) {
      case 'waiting':
        return waitingWords[entry.waiting?.for ?? 'other']
      case 'running':
        return entry.reported ? 'Running, by its own report' : 'Working'
      case 'queued':
      case 'starting':
        return 'Starting'
      case 'paused':
        return 'Paused'
      case 'succeeded':
        return 'Finished'
      case 'failed':
        return 'Failed'
      case 'cancelled':
        return 'Stopped'
      case 'interrupted':
        return 'Interrupted'
      default:
        return entry.detail ?? 'State not reported'
    }
  })()
  return words + catching
}

const waitingWords: Record<WaitingFor, string> = {
  approval: 'Waiting for your approval',
  input: 'Waiting for your answer',
  dependency: 'Waiting on other work',
  capacity: 'Waiting for capacity',
  other: 'Waiting',
}

const sourceWord: Record<ActivityEntry['source'], string> = {
  thread: 'Thread',
  run: 'Theorem run',
  terminal: 'Terminal',
  sideChat: 'Side chat',
  delegation: 'Delegated run',
}

const COMPOSERS =
  '[data-appearance-part="sheet-frame"] [data-appearance-part="composer"]'

/**
 * Measures where the visible composer starts so the optional drawer ends above it.
 * Full workspace placement ignores this clearance (DR-03).
 */
function useComposerClearance(frame: HTMLElement | null) {
  const [clearance, setClearance] = useState(GAP)
  useLayoutEffect(() => {
    if (!frame) return
    let frameId = 0
    const measure = () => {
      frameId = 0
      const box = frame.getBoundingClientRect()
      let top = box.bottom
      for (const composer of frame.querySelectorAll<HTMLElement>(COMPOSERS))
        if (composer.checkVisibility({ visibilityProperty: true }))
          top = Math.min(top, composer.getBoundingClientRect().top)
      setClearance(Math.max(GAP, Math.round(box.bottom - top + GAP)))
    }
    const schedule = () => {
      if (!frameId) frameId = requestAnimationFrame(measure)
    }
    const observer = new ResizeObserver(schedule)
    const follow = () => {
      for (const composer of frame.querySelectorAll(COMPOSERS))
        observer.observe(composer)
    }
    observer.observe(frame)
    follow()
    const mutations = new MutationObserver((records) => {
      // Ignore routine text/cursor/style edits inside the editor; ResizeObserver already
      // tracks composer height changes. Only re-scan when a composer is added/removed or
      // visibility attributes change on a composer container.
      const relevant = records.some((record) => {
        if (record.type === 'attributes') {
          const el = record.target instanceof Element ? record.target : null
          return Boolean(
            el && (el.matches(COMPOSERS) || el.querySelector(COMPOSERS)),
          )
        }
        return [...record.addedNodes, ...record.removedNodes].some(
          (node) =>
            node instanceof Element &&
            (node.matches(COMPOSERS) || Boolean(node.querySelector(COMPOSERS))),
        )
      })
      if (!relevant) return
      follow()
      schedule()
    })
    mutations.observe(frame, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['hidden', 'inert', 'aria-hidden'],
    })
    window.visualViewport?.addEventListener('resize', schedule)
    measure()
    return () => {
      observer.disconnect()
      mutations.disconnect()
      window.visualViewport?.removeEventListener('resize', schedule)
      cancelAnimationFrame(frameId)
    }
  }, [frame])
  return clearance
}

function useWidth(element: HTMLElement | null) {
  const [width, setWidth] = useState(1440)
  useLayoutEffect(() => {
    if (!element) return
    const observer = new ResizeObserver(() => setWidth(element.clientWidth))
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])
  return width
}

/** Shows the workspace in the requested placement without starting a new run. */
function revealWorkspace(full = false) {
  const shell = useShell.getState()
  if (full) {
    shell.setWorkbench('full')
    return
  }
  if (!shell.workbench || shell.workbench === 'closed')
    shell.setWorkbench(shell.lastCompanion)
}

/**
 * Opening work: the existing resource is revealed, never a new execution (CP-03).
 * A thread opens its conversation. The workbench reveals an exact terminal or side chat.
 */
function useOpenWork(projectId: string, source: ActivitySource | undefined) {
  const navigate = useNavigate()
  const [notice, setNotice] = useState<string>()
  const pending = useRef<AbortController>(undefined)
  useEffect(() => () => pending.current?.abort(), [projectId, source])
  const open = async (entry: ActivityEntry, preferFull = false) => {
    pending.current?.abort()
    const request = new AbortController()
    pending.current = request
    setNotice(undefined)
    const thread = entry.source === 'thread' ? entry.resource : entry.threadId
    if (thread) {
      const shell = useShell.getState()
      const target =
        entry.projectId && !entry.projects?.includes(projectId)
          ? entry.projectId
          : projectId
      shell.askProject({ threadId: thread, projectId: target })
      if (target !== projectId) shell.setProjectId(target)
      await navigate({
        to: '/c/$threadId',
        params: { threadId: thread },
      })
      return
    }
    const reveal =
      entry.source === 'terminal'
        ? source?.revealTerminal
        : entry.source === 'sideChat'
          ? source?.revealSideChat
          : undefined
    try {
      const shown = await reveal?.(entry.resource, request.signal)
      if (request.signal.aborted) return
      if (shown) revealWorkspace(preferFull)
      else setNotice('This work is unavailable to open in this workspace.')
    } catch {
      if (!request.signal.aborted)
        setNotice('Could not reach the owner of this work.')
    }
  }
  return { open, notice }
}

function useDrawerWorkbench(
  entry: ActivityEntry | undefined,
  listed: boolean,
  source: ActivitySource | undefined,
  setHost: ((element: HTMLDivElement | null, shown: boolean) => void) | undefined,
  attempt: number,
) {
  const ref = useRef<HTMLDivElement>(null)
  const [revealed, setRevealed] = useState<{
    source: ActivitySource
    key: string
    attempt: number
    shown: boolean
  }>()
  const terminal = entry?.source === 'terminal'
  const id = entry?.resource
  const key = entry?.key
  const outcome =
    revealed?.source === source &&
    revealed?.key === key &&
    revealed?.attempt === attempt
      ? revealed
      : undefined
  const showing = Boolean(entry && (listed || (terminal && outcome?.shown)))
  useLayoutEffect(() => {
    if (!showing || !id || !setHost) return
    setHost(ref.current, outcome?.shown === true)
    return () => setHost(null, false)
  }, [id, key, outcome?.shown, setHost, showing])
  useEffect(() => {
    if (!id || !key || !source) {
      setRevealed(undefined)
      return
    }
    if (!listed || outcome) return
    setRevealed(undefined)
    const request = new AbortController()
    const reveal = terminal ? source.revealTerminal : source.revealSideChat
    void Promise.resolve(reveal?.(id, request.signal)).then(
      (shown) => {
        if (!request.signal.aborted)
          setRevealed({ source, key, attempt, shown: Boolean(shown) })
      },
      () => {
        if (!request.signal.aborted)
          setRevealed({ source, key, attempt, shown: false })
      },
    )
    return () => request.abort()
  }, [attempt, id, key, listed, outcome, source, terminal])
  return {
    showing,
    work: showing && (
      <div
        ref={ref}
        inert={!outcome?.shown}
        className={cn('min-h-0 flex-1', !outcome?.shown && 'invisible')}
      />
    ),
    message: outcome?.shown
      ? undefined
      : outcome
        ? 'This work is unavailable in the workbench.'
        : 'Opening workbench…',
  }
}

function canShowWork(entry: ActivityEntry, projectId: string) {
  const inProject =
    !entry.projectId ||
    entry.projectId === projectId ||
    entry.projects?.includes(projectId)
  return Boolean(
    inProject && (entry.source === 'terminal' || entry.source === 'sideChat'),
  )
}

function useConversationWork(
  entry: ActivityEntry | undefined,
  enabled: boolean,
) {
  const threadId = entry?.source === 'thread' ? entry.resource : entry?.threadId
  const runId = entry?.source === 'thread' ? undefined : entry?.runId
  const thread = useQuery({
    queryKey: ['workbench', 'activity-thread', threadId],
    queryFn:
      enabled && threadId
        ? () => theorem().chat.threads.get({ threadId })
        : skipToken,
    refetchInterval: LIST_INTERVAL_MS,
  })
  if (!enabled || !entry || !threadId) return {}
  if (thread.isError || !thread.data)
    return {
      message: thread.isError
        ? 'Conversation unavailable.'
        : 'Reading conversation…',
    }
  const { messages, thread: record, liveRun } = thread.data
  const transcript = runId
    ? messages.filter((message) => message.runId === runId)
    : messages
  if (runId && transcript.length === 0)
    return { message: 'This run has no saved transcript yet.' }
  const history = ExportedMessageRepository.fromArray(
    toHistoryMessages(transcript, record),
  )
  const snapshot = snapshotOf(
    history.messages.map(({ message }) => message),
    Boolean(liveRun && (!runId || liveRun.runId === runId)),
    record.title || entry.label,
    [],
  )
  return {
    work: <ObservedTerminal title={entry.label} snapshot={snapshot.json} />,
  }
}

/** The optional drawer's resize edge: drags with pointer and steps with arrow keys. */
function ResizeEdge({
  placement,
  size,
  room,
  onSize,
}: {
  placement: DrawerPlacement
  size: number
  room: number
  onSize: (size: number) => void
}) {
  const start = useRef<{ at: number; size: number; sign: number } | null>(null)
  const bottom = placement === 'bottom'
  const rtl = (element: HTMLElement) =>
    getComputedStyle(element).direction === 'rtl'
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId)
    start.current = {
      at: bottom ? event.clientY : event.clientX,
      size,
      sign: !bottom && rtl(event.currentTarget) ? -1 : 1,
    }
  }
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!start.current) return
    const delta =
      (start.current.at - (bottom ? event.clientY : event.clientX)) *
      start.current.sign
    onSize(Math.min(room, start.current.size + delta))
  }
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const reversed = !bottom && rtl(event.currentTarget)
    const grow = bottom ? 'ArrowUp' : reversed ? 'ArrowRight' : 'ArrowLeft'
    const shrink = bottom ? 'ArrowDown' : reversed ? 'ArrowLeft' : 'ArrowRight'
    if (event.key !== grow && event.key !== shrink) return
    event.preventDefault()
    onSize(Math.min(room, size + (event.key === grow ? 24 : -24)))
  }
  return (
    <div
      role="separator"
      tabIndex={0}
      data-activity-chrome=""
      aria-label="Resize agent activity"
      aria-orientation={bottom ? 'horizontal' : 'vertical'}
      aria-valuemin={SIZE[placement].min}
      aria-valuemax={Math.round(room)}
      aria-valuenow={Math.round(size)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => (start.current = null)}
      onPointerCancel={() => (start.current = null)}
      onKeyDown={onKeyDown}
      className={cn(
        'absolute z-20 outline-focus focus-visible:outline-2',
        bottom
          ? 'inset-x-0 top-0 h-2 -translate-y-1 cursor-row-resize'
          : 'inset-y-0 start-0 w-2 -translate-x-1 rtl:translate-x-1 cursor-col-resize',
      )}
    />
  )
}

/** Work worth a glance while the optional drawer is closed: working or waiting now. */
const active = (item: ArrangedItem) =>
  item.listed &&
  ['running', 'waiting', 'starting', 'queued'].includes(item.entry.execution)

const dotClass = (item: ArrangedItem) => {
  if (!item.listed) return 'bg-term-muted'
  switch (item.entry.execution) {
    case 'running':
    case 'starting':
    case 'queued':
      return 'bg-term-sage'
    case 'waiting':
      return 'bg-term-gold'
    case 'failed':
    case 'interrupted':
      return 'bg-term-error'
    default:
      return 'bg-term-muted'
  }
}

const chromeButton =
  'inline-flex min-h-7 min-w-7 cursor-pointer items-center justify-center gap-1 rounded-md px-2 text-xs text-term-ink transition-colors hover:bg-term-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus disabled:cursor-default disabled:opacity-45 motion-reduce:transition-none'

/**
 * Optional quiet background-work shortcut above the composer.
 * Never replaces inline terminals or forces a list-first flow (BRIEF §3, CP-04).
 * Nothing here takes focus when work starts or ends.
 */
function ActivityCompact({
  items,
  clearance,
  labelFor,
  notice,
}: {
  items: ArrangedItem[]
  notice?: string
  clearance: number
  labelFor: (entry: ActivityEntry) => string | undefined
}) {
  const view = useActivityView()
  const [expandedList, setExpandedList] = useState(false)
  const [focus, setFocus] = useState<{ within: boolean; row?: string }>({
    within: false,
  })
  const live = items.filter(active)
  const shown = items.filter(
    (item) => active(item) || item.entry.key === focus.row,
  )
  const visible = shown.length > 0 || focus.within
  const { ref: surfaceRef, clipPath } = useTruncatedCircleClip(visible)
  if (!visible) return null
  const waiting = live.filter((i) => i.entry.execution === 'waiting').length
  const working = live.length - waiting
  const summary =
    [
      working ? `${working} working` : '',
      waiting ? `${waiting} waiting` : '',
    ]
      .filter(Boolean)
      .join(', ') || 'Nothing working now'

  return (
    <section
      aria-label="Agent activity preview"
      data-appearance-part="activity-compact"
      data-terminal-type=""
      data-design-id="activity-compact"
      style={{ bottom: clearance }}
      onFocus={(event) => {
        const row = event.target
          .closest('[data-activity-item]')
          ?.getAttribute('data-activity-item')
        setFocus({ within: true, ...(row ? { row } : {}) })
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          setFocus({ within: false })
      }}
      className="absolute end-(--sheet-inset) z-30 w-72 max-w-[calc(100%-2*var(--sheet-inset))] [filter:var(--filter-terminal-lift)]"
    >
      <div
        ref={surfaceRef}
        data-truncated-circle=""
        style={clipPath ? { clipPath } : undefined}
        className={cn(
          'overflow-hidden bg-term-canvas text-term-ink',
          !clipPath && 'rounded-[10px]',
        )}
      >
        <div className="flex min-h-8 items-center justify-between gap-1 px-2.5 py-1">
          <button
            type="button"
            data-activity-chrome=""
            aria-expanded={expandedList}
            aria-label={summary}
            onClick={() => setExpandedList((open) => !open)}
            className="inline-flex min-h-7 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-left text-xs text-term-ink transition-colors hover:bg-term-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none"
          >
            <span
              aria-hidden="true"
              className={cn(
                'size-2 shrink-0 rounded-full',
                waiting > 0 ? 'bg-term-gold' : working > 0 ? 'bg-term-sage' : 'bg-term-muted',
              )}
            />
            <span className="truncate font-medium text-term-bright">
              {summary}
            </span>
          </button>
          <button
            type="button"
            data-activity-chrome=""
            data-activity-return=""
            aria-label="Show all"
            onClick={() => view.openView()}
            className={chromeButton}
          >
            <span>Show all</span>
          </button>
        </div>
        {expandedList && (
          <nav
            aria-label="Active work"
            className="flex max-h-56 flex-col gap-0.5 overflow-y-auto border-t border-term-line/40 bg-term px-2 py-1.5"
        >
          {shown.map((item) => {
            const { entry } = item
            const isSelected = view.selected === entry.key
            const projectLabel = labelFor(entry)
            const status = statusText(item)
            return (
              <div
                key={entry.key}
                data-activity-item={entry.key}
                className={cn(
                  'flex items-center gap-1 rounded-md px-1.5 py-1',
                  isSelected && 'bg-term-raised',
                )}
              >
                <button
                  type="button"
                  data-activity-chrome=""
                  data-activity-row={entry.key}
                  aria-pressed={isSelected}
                  onClick={() => view.select(entry.key)}
                  onDoubleClick={() => view.openView({ select: entry.key })}
                  className="flex min-h-7 min-w-0 flex-1 cursor-pointer flex-col justify-center rounded-sm text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
                >
                  <span className="flex items-center gap-1.5 truncate text-xs font-medium text-term-bright">
                    <span
                      aria-hidden="true"
                      className={cn('size-1.5 shrink-0 rounded-full', dotClass(item))}
                    />
                    <span className="truncate">{entry.label}</span>
                  </span>
                  <span className="truncate pl-3 text-[11px] text-term-muted">
                    {status}
                    {projectLabel ? ` · ${projectLabel}` : ''}
                  </span>
                </button>
                <button
                  type="button"
                  data-activity-chrome=""
                  aria-label={`Open work: ${entry.label}`}
                  onClick={() => view.openView({ select: entry.key })}
                  className={chromeButton}
                >
                  <Icon.Expand className="size-3" />
                </button>
              </div>
            )
          })}
          {notice && (
            <p role="status" className="px-1.5 pt-1 text-xs text-term-gold">
              {notice}
            </p>
          )}
        </nav>
      )}
      </div>
    </section>
  )
}

/**
 * On-demand contextual Work Finder popover/sheet. Houses scope tabs, work inventory,
 * manual ordering/removal, and coverage disclosure ONLY when requested — never as a
 * permanent enclosing Activity dashboard (BRIEF §4 rules 1, 5, 6; DR-02; WS-01).
 */
function WorkFinderPanel({
  items,
  selected,
  selectedIndex,
  labelFor,
  loading,
  allWork,
  gaps,
  notice,
  identity,
  onSelect,
  onOpen,
  onScope,
  onMove,
  onRemove,
  onCloseFinder,
}: {
  items: ArrangedItem[]
  selected: ArrangedItem | undefined
  selectedIndex: number
  labelFor: (entry: ActivityEntry) => string | undefined
  loading: boolean
  allWork: boolean
  gaps: string[]
  notice?: string
  identity?: { name: string; label: string; open: () => void }
  onSelect: (key: string) => void
  onOpen: (entry: ActivityEntry) => void
  onScope: (scope: 'project' | 'all') => void
  onMove: (key: string, by: -1 | 1) => void
  onRemove: (key: string) => void
  onCloseFinder?: () => void
}) {
  const [gapsOpen, setGapsOpen] = useState(false)

  return (
    <div
      data-slot="work-finder"
      data-activity-chrome=""
      data-design-id="work-finder"
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-term text-term-ink"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-term-line px-3 py-1.5">
        <div role="group" aria-label="Scope" className="flex items-center gap-1">
          <button
            type="button"
            data-activity-chrome=""
            aria-pressed={!allWork}
            onClick={() => onScope('project')}
            className={cn(
              chromeButton,
              !allWork && 'bg-term-raised font-medium text-term-bright',
            )}
          >
            This project
          </button>
          <button
            type="button"
            data-activity-chrome=""
            aria-pressed={allWork}
            onClick={() => onScope('all')}
            className={cn(
              chromeButton,
              allWork && 'bg-term-raised font-medium text-term-bright',
            )}
          >
            All work
          </button>
        </div>

        <div className="flex items-center gap-1">
          {identity && (
            <button
              type="button"
              data-activity-chrome=""
              aria-label={identity.label}
              onClick={identity.open}
              className={chromeButton}
            >
              {identity.name}
            </button>
          )}
          {selected && (
            <>
              <button
                type="button"
                data-activity-chrome=""
                aria-label="Move up"
                disabled={selectedIndex <= 0}
                onClick={() => onMove(selected.entry.key, -1)}
                className={chromeButton}
              >
                <Icon.ArrowUp className="size-3.5" />
              </button>
              <button
                type="button"
                data-activity-chrome=""
                aria-label="Move down"
                disabled={selectedIndex >= items.length - 1}
                onClick={() => onMove(selected.entry.key, 1)}
                className={chromeButton}
              >
                <Icon.ArrowDown className="size-3.5" />
              </button>
              <button
                type="button"
                data-activity-chrome=""
                aria-label="Remove from view"
                onClick={() => onRemove(selected.entry.key)}
                className={chromeButton}
              >
                Remove
              </button>
            </>
          )}
          {onCloseFinder && (
            <button
              type="button"
              data-activity-chrome=""
              aria-label="Close work finder"
              onClick={onCloseFinder}
              className={chromeButton}
            >
              Done
            </button>
          )}
        </div>
      </div>

      <nav
        aria-label="Work"
        className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-2"
      >
        {items.length === 0 ? (
          <p className="px-2 py-4 text-xs text-term-muted">
            {loading ? 'Reading work…' : 'Nothing working here now.'}
          </p>
        ) : (
          items.map((item) => {
            const { entry } = item
            const isSelected = selected?.entry.key === entry.key
            const projectLabel = labelFor(entry)
            const status = statusText(item)
            return (
              <div
                key={entry.key}
                data-activity-item={entry.key}
                className={cn(
                  'flex items-center gap-2 rounded-md border px-2 py-1.5 transition-colors motion-reduce:transition-none',
                  isSelected
                    ? 'border-term-sage bg-term-raised'
                    : 'border-transparent hover:bg-term-raised/60',
                )}
              >
                <button
                  type="button"
                  data-activity-chrome=""
                  data-activity-row={entry.key}
                  aria-pressed={isSelected}
                  onClick={() => onSelect(entry.key)}
                  onDoubleClick={() => onOpen(entry)}
                  className="flex min-h-7 min-w-0 flex-1 cursor-pointer flex-col justify-center rounded-sm text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
                >
                  <span className="flex items-center gap-2 truncate text-xs font-medium text-term-bright">
                    <span
                      aria-hidden="true"
                      className={cn('size-2 shrink-0 rounded-full', dotClass(item))}
                    />
                    <span className="truncate">{entry.label}</span>
                  </span>
                  <span className="truncate pl-4 text-[11px] text-term-muted">
                    {status} · {sourceWord[entry.source]}
                    {projectLabel ? ` · ${projectLabel}` : ''}
                  </span>
                </button>
                <button
                  type="button"
                  data-activity-chrome=""
                  aria-label={`Open work: ${entry.label}`}
                  onClick={() => {
                    onSelect(entry.key)
                    onOpen(entry)
                  }}
                  className={chromeButton}
                >
                  Open work
                </button>
              </div>
            )
          })
        )}
      </nav>

      {(notice || gaps.length > 0) && (
        <footer className="border-t border-term-line px-3 py-1.5">
          {notice && (
            <p role="status" className="mb-1 text-xs text-term-gold">
              {notice}
            </p>
          )}
          {gaps.length > 0 && (
            <div>
              <button
                type="button"
                data-activity-chrome=""
                aria-expanded={gapsOpen}
                onClick={() => setGapsOpen((open) => !open)}
                className="inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-md px-1 text-xs text-term-muted transition-colors hover:text-term-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus motion-reduce:transition-none"
              >
                <span aria-hidden="true">{gapsOpen ? '▾' : '▸'}</span>
                <span>What this view cannot see</span>
              </button>
              {gapsOpen && (
                <ul className="mt-1 space-y-0.5 pl-4 text-xs text-term-muted">
                  {gaps.map((gap) => (
                    <li key={gap}>{gap}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </footer>
      )}
    </div>
  )
}

/**
 * Optional work drawer and full-workspace fallback view.
 *
 * Work owns the area (BRIEF §4): shows the selected work directly with one concise
 * identity bar. Scope tabs, work index, ordering, and coverage live in an on-demand
 * Work Finder rather than a permanent enclosing Activity manager.
 *
 * The optional drawer (bottom/right) preserves composer clearance (DR-01).
 * The full workspace fills the frame without composer clearance (DR-03).
 */
export function ActivityView({
  projectId,
  frame,
  identity,
  workbenchHost,
  workbenchPreview,
}: {
  projectId: string
  frame: HTMLElement | null
  identity?: { name: string; label: string; open: () => void }
  workbenchHost?: (element: HTMLDivElement | null, shown: boolean) => void
  workbenchPreview?: (entry: ActivityEntry) => ReactNode
}) {
  const view = useActivityView()
  const { arranged, completeness, projects, source } = useActivity(projectId)
  const clearance = useComposerClearance(frame)
  const width = useWidth(frame)
  const region = useRef<HTMLElement>(null)
  const [revealAttempt, setRevealAttempt] = useState(0)
  // Work owns the area when opened onto a specific item; the Work Finder opens
  // automatically only when nothing is selected yet, or on explicit request.
  const [finderOpen, setFinderOpen] = useState(() => !view.selected)
  const { open: revealWork, notice } = useOpenWork(projectId, source)
  const openWork = (entry: ActivityEntry, preferFull = false) => {
    if (!workbenchHost || !canShowWork(entry, projectId))
      return revealWork(entry, preferFull)
    if (arranged?.items[entry.key]?.listed === false) return
    if (preferFull) {
      view.close()
      return revealWork(entry, true)
    }
    if (view.selected === entry.key)
      setRevealAttempt((attempt) => attempt + 1)
    view.select(entry.key)
    setFinderOpen(false)
  }

  const host = useActivityView((s) => s.host)
  useEffect(() => host(), [host])
  const [frameHeight, setFrameHeight] = useState(800)
  useLayoutEffect(() => {
    if (!frame) return
    const observer = new ResizeObserver(() =>
      setFrameHeight(frame.clientHeight),
    )
    observer.observe(frame)
    return () => observer.disconnect()
  }, [frame])

  // Opening moves focus into the view's chrome once, never into a terminal or composer.
  const wasOpen = useRef(false)
  useEffect(() => {
    if (view.open && !wasOpen.current) {
      setFinderOpen(!useActivityView.getState().selected)
      const target =
        region.current?.querySelector<HTMLElement>(
          '[aria-pressed="true"][data-activity-row]',
        ) ??
        region.current?.querySelector<HTMLElement>(
          'button[data-activity-chrome]',
        ) ??
        region.current?.querySelector<HTMLElement>('[data-activity-chrome]')
      target?.focus({ preventScroll: true })
    }
    wasOpen.current = view.open
  }, [view.open])

  const titles = new Map(projects.map((p) => [p.projectId, p.title]))
  const labelFor = (entry: ActivityEntry) =>
    view.scope === 'all' && entry.projectId && entry.projectId !== projectId
      ? (titles.get(entry.projectId) ?? 'another project')
      : undefined
  const items = (arranged?.order ?? []).flatMap((key) => {
    const item = arranged?.items[key]
    return item ? [item] : []
  })
  const selectedIndex = items.findIndex((i) => i.entry.key === view.selected)
  const selected = selectedIndex >= 0 ? items[selectedIndex] : undefined
  const entry = selected?.entry
  const workspaceEntry =
    view.open &&
    entry &&
    workbenchHost &&
    canShowWork(entry, projectId)
      ? entry
      : undefined
  const workbench = useDrawerWorkbench(
    workspaceEntry,
    selected?.listed === true,
    source,
    workbenchHost,
    revealAttempt,
  )
  const showWorkbench = workbench.showing
  const preview =
    view.open && !showWorkbench && entry ? workbenchPreview?.(entry) : undefined
  const conversation = useConversationWork(
    entry,
    view.open && !showWorkbench && !preview,
  )
  const work = showWorkbench ? workbench.work : preview || conversation.work
  const workMessage = showWorkbench ? workbench.message : conversation.message

  const placement = view.expanded
    ? 'full'
    : effectivePlacement(view.placement, width)
  const rightClipped = view.open && placement === 'right'
  const { ref: rightSurfaceRef, clipPath: rightClipPath } =
    useTruncatedCircleClip(rightClipped, DRAWER_TRUNCATED_CIRCLE_CUT_PX)

  if (!view.open)
    return (
      <ActivityCompact
        items={items}
        clearance={clearance}
        labelFor={labelFor}
        notice={notice}
      />
    )

  const room =
    placement === 'bottom'
      ? frameHeight - clearance - GAP
      : placement === 'right'
        ? width - 320
        : 0
  const size =
    placement === 'full'
      ? 0
      : effectiveSize(placement, view.size[placement], room)
  const showFinder = finderOpen || !selected
  const sideAllowed = width >= RIGHT_MIN_WIDTH

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    // Escape belongs to the view only when its own chrome holds focus (DR-04).
    const target = event.target as HTMLElement
    if (!target.closest('[data-activity-chrome]')) return
    event.preventDefault()
    if (view.expanded) view.setExpanded(false)
    else view.close()
  }

  const handleExpand = () => {
    // Expanding a live workspace session hands off directly to the immersive Workbench.
    if (!view.expanded && entry && workbenchHost && canShowWork(entry, projectId)) {
      void openWork(entry, true)
      return
    }
    view.setExpanded(!view.expanded)
  }

  const projectBadge = entry ? labelFor(entry) : undefined

  return (
    <section
      ref={region}
      role="region"
      aria-label="Agent activity"
      data-appearance-part="activity"
      data-terminal-type=""
      data-terminal-drawer={showWorkbench ? '' : undefined}
      data-activity-placement={placement}
      data-selected-work={entry?.key}
      data-design-id={
        placement === 'full' ? 'activity-workspace' : 'activity-drawer'
      }
      onKeyDown={onKeyDown}
      style={{
        // Full workspace fills the area without conversation composer clearance (DR-03).
        // Optional drawer stays above the composer so conversation remains usable (DR-01).
        bottom: placement === 'full' ? 'var(--sheet-inset)' : clearance,
        ...(placement === 'bottom' ? { height: size } : {}),
        ...(placement === 'right' ? { width: size } : {}),
      }}
      className={cn(
        'absolute z-40 flex flex-col text-term-ink',
        placement !== 'right' &&
          'overflow-hidden bg-term-canvas shadow-(--shadow-terminal-lift)',
        placement === 'bottom' && 'inset-x-(--sheet-inset) rounded-xl',
        placement === 'right' && 'top-(--sheet-inset) end-(--sheet-inset)',
        placement === 'full' &&
          'top-(--sheet-inset) inset-x-(--sheet-inset) rounded-lg',
      )}
    >
      {placement === 'right' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 [filter:var(--filter-terminal-lift)]"
        >
          <div
            style={rightClipPath ? { clipPath: rightClipPath } : undefined}
            className={cn(
              'h-full w-full bg-term-canvas',
              !rightClipPath && 'rounded-xl',
            )}
          />
        </div>
      )}
      <div
        ref={rightSurfaceRef}
        data-truncated-circle={placement === 'right' ? '' : undefined}
        style={
          placement === 'right' && rightClipPath
            ? { clipPath: rightClipPath }
            : undefined
        }
        className={cn(
          'relative flex min-h-0 flex-1 flex-col',
          placement === 'right' && 'overflow-hidden bg-term-canvas',
          placement === 'right' && !rightClipPath && 'rounded-xl',
        )}
      >
      {placement !== 'full' && (
        <ResizeEdge
          placement={placement}
          size={size}
          room={room}
          onSize={(next) => view.setSize(placement, next)}
        />
      )}

      {/* One concise identity & local control bar — no double header or repeated title stack. */}
      <header
        data-activity-chrome=""
        data-design-id="activity-header"
        className="flex min-h-9 shrink-0 items-center justify-between gap-2 border-b border-term-line/45 bg-term px-2.5"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {selected && entry ? (
            <>
              <span
                aria-hidden="true"
                className={cn('size-2 shrink-0 rounded-full', dotClass(selected))}
              />
              <span className="truncate text-xs font-semibold text-term-bright">
                {entry.label}
              </span>
              <span className="shrink-0 text-xs text-term-muted">
                {statusText(selected)}
              </span>
              {projectBadge && (
                <span className="shrink-0 rounded bg-term-raised px-1.5 py-0.5 text-[11px] text-term-muted">
                  {projectBadge}
                </span>
              )}
            </>
          ) : (
            <span className="truncate text-xs font-medium text-term-bright">
              {items.length > 0 ? 'Select work' : 'Work'}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {entry && !showFinder && (
            <button
              type="button"
              data-activity-chrome=""
              aria-label="Open work"
              onClick={() => void openWork(entry)}
              className={chromeButton}
            >
              Open
            </button>
          )}
          <button
            type="button"
            data-activity-chrome=""
            aria-expanded={showFinder}
            aria-label={showFinder ? 'Hide work finder' : 'Find work'}
            onClick={() => setFinderOpen((open) => !open)}
            className={cn(
              chromeButton,
              showFinder && 'bg-term-raised text-term-bright',
            )}
          >
            <span>Find work</span>
            {items.length > 0 && (
              <span className="text-[11px] text-term-muted">{items.length}</span>
            )}
          </button>
          {placement !== 'full' && (
            <button
              type="button"
              data-activity-chrome=""
              aria-label={
                placement === 'right'
                  ? 'Show at the bottom'
                  : sideAllowed
                    ? 'Show on the right'
                    : 'Too narrow to show on the right'
              }
              disabled={placement !== 'right' && !sideAllowed}
              onClick={() =>
                view.setPlacement(placement === 'right' ? 'bottom' : 'right')
              }
              className={chromeButton}
            >
              {placement === 'right' ? 'Bottom' : 'Right'}
            </button>
          )}
          <button
            type="button"
            data-activity-chrome=""
            aria-label={
              view.expanded ? 'Restore drawer' : 'Expand to full workspace'
            }
            onClick={handleExpand}
            className={chromeButton}
          >
            <Icon.Expand className="size-3.5" />
            <span className="hidden sm:inline">
              {view.expanded ? 'Restore' : 'Expand'}
            </span>
          </button>
          <button
            type="button"
            data-activity-chrome=""
            aria-label="Close agent activity"
            onClick={() => view.close()}
            className={chromeButton}
          >
            <Icon.Close className="size-3.5" />
          </button>
        </div>
      </header>

      {notice && !showFinder && (
        <p
          role="status"
          className="border-b border-term-line bg-term px-3 py-1 text-xs text-term-gold"
        >
          {notice}
        </p>
      )}

      {/* Work owns the area; the optional Work Finder overlays only when requested. */}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {selected ? (
          <div
            aria-label="Selected work"
            className="flex min-h-0 flex-1 flex-col overflow-hidden"
          >
            {work ? (
              work
            ) : (
              <p
                role="status"
                className="p-3 text-xs text-term-muted"
              >
                {workMessage ?? 'Nothing to display for this work yet.'}
              </p>
            )}
          </div>
        ) : null}

        {showFinder && (
          <div
            className={cn(
              'flex min-h-0 flex-col overflow-hidden',
              selected
                ? 'absolute inset-y-0 right-0 z-10 w-80 max-w-full border-l border-term-line bg-term shadow-xl'
                : 'min-h-0 flex-1',
            )}
          >
            <WorkFinderPanel
              items={items}
              selected={selected}
              selectedIndex={selectedIndex}
              labelFor={labelFor}
              loading={!arranged}
              allWork={view.scope === 'all'}
              gaps={completeness.gaps}
              notice={notice}
              identity={identity}
              onSelect={(key) => {
                view.select(key)
              }}
              onOpen={(target) => {
                void openWork(target)
              }}
              onScope={(scope) => view.setScope(scope)}
              onMove={(key, by) => view.move(key, by)}
              onRemove={(key) => view.remove(key)}
              onCloseFinder={selected ? () => setFinderOpen(false) : undefined}
            />
          </div>
        )}
      </div>
      </div>
    </section>
  )
}
