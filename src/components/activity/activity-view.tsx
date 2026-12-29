// SOURCING: hand-roll over the shell's own pieces: @tanstack/react-router (useNavigate, the thread route the command palette opens), components/shell/shell-state (setProjectId, the workbench placement a reveal shows), lib/workbench/activity (inventory, arrangement and the workspace's lent owners) and the platform's ResizeObserver to keep the view above the composer. No library models a non-modal activity drawer that must leave the composer uncovered (DR-01), so this is a plain region rather than a Base UI Drawer, which would trap focus and dim the page.
import { useNavigate } from '@tanstack/react-router'
import { skipToken, useQuery } from '@tanstack/react-query'
import { ExportedMessageRepository } from '@assistant-ui/react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type {
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from 'react'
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
import { NativeActivityDrawer } from './native-activity-drawer'
import { DRAWER_TRUNCATED_CIRCLE_CUT_PX, useTruncatedCircleClip } from './truncated-circle'

/** The space kept between the view and the composer it stays above. */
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

// Rex's status protocol says what a blocked program waits on (approval, an
// answer, a sign-in); the text says which, so no symbol has to.
const waitingWords: Record<WaitingFor, string> = {
  approval: 'Waiting for your approval',
  input: 'Waiting for your answer',
  dependency: 'Waiting on other work',
  capacity: 'Waiting for capacity',
  other: 'Waiting',
}

/** Which quiet mark a row carries. The status text always says the same. */
const COMPOSERS =
  '[data-appearance-part="sheet-frame"] [data-appearance-part="composer"], [data-composer-float] [data-appearance-part="composer"]'

/**
 * Measures where the visible composer starts, so the view ends above it however tall it grows.
 * Panels kept mounted while hidden have composers too, and a Compare pane can show its own: every
 * visible one counts, and the highest decides. A composer in its writing view fills the page, so
 * there is no room above it to keep: it is reported as `writing`, and its toolbar is cleared.
 */
function useComposerClearance(frame: HTMLElement | null) {
  const [clearance, setClearance] = useState(GAP)
  const [writing, setWriting] = useState(false)
  useLayoutEffect(() => {
    if (!frame) return
    let frameId = 0
    const measure = () => {
      frameId = 0
      const box = frame.getBoundingClientRect()
      let top = box.bottom
      let full = false
      for (const composer of document.querySelectorAll<HTMLElement>(COMPOSERS))
        if (composer.checkVisibility({ visibilityProperty: true })) {
          // Of a page of writing, only the toolbar pinned at its foot is kept clear.
          const page = composer.closest('[data-writing-view="full"]')
          if (page) full = true
          const edge =
            page?.querySelector('.appearance-composer-toolbar') ?? composer
          top = Math.min(top, edge.getBoundingClientRect().top)
        }
      setWriting(full)
      setClearance(Math.max(GAP, Math.round(box.bottom - top + GAP)))
    }
    const schedule = () => {
      if (!frameId) frameId = requestAnimationFrame(measure)
    }
    const observer = new ResizeObserver(schedule)
    const follow = () => {
      for (const composer of document.querySelectorAll(COMPOSERS))
        observer.observe(composer)
    }
    observer.observe(frame)
    follow()
    // Composers mount and remount as the route changes, and panels show and hide by attribute:
    // follow both.
    const mutations = new MutationObserver((records) => {
      // Typing in a composer mutates its editor constantly; only a composer appearing,
      // leaving or changing visibility moves the edge. ResizeObserver follows its height.
      const relevant = records.some((record) => {
        if (record.type === 'attributes') {
          const el = record.target instanceof Element ? record.target : null
          return Boolean(el && (el.matches(COMPOSERS) || el.querySelector(COMPOSERS)))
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
      attributeFilter: [
        'hidden',
        'inert',
        'style',
        'class',
        'aria-hidden',
        'data-writing-view',
      ],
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
  return { clearance, writing }
}

function useWidth(element: HTMLElement | null) {
  const [width, setWidth] = useState(1440)
  useLayoutEffect(() => {
    if (!element) return
    const observer = new ResizeObserver(() => setWidth(element.clientWidth))
    // The observer reports the first size as soon as it observes.
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])
  return width
}

/** Shows the workspace beside the conversation if it is closed. Starts nothing. */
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
 * Opening work: the existing resource is revealed, never a new execution (CP-03). A thread opens
 * its conversation. The workbench reveals an exact terminal or side chat.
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
      // A thread filed in the project shown now opens there; only one from elsewhere moves the
      // shell. The chat route opens a thread in the project asked for, so say which.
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
      if (!request.signal.aborted) setNotice('Could not reach the owner of this work.')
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
  // A terminal already held by the workbench can still report its ending
  // after the listing drops it. An unlisted row cannot start a new reveal.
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

function useConversationWork(entry: ActivityEntry | undefined, enabled: boolean) {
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
      message: thread.isError ? 'Conversation unavailable.' : 'Reading conversation…',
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
  return { work: <ObservedTerminal title={entry.label} snapshot={snapshot.json} /> }
}

/** The drawer's resize edge: a separator that drags, and steps with the arrow keys. */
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
  // A side drawer sits at the inline end, so its edge faces the start: leftwards in a
  // left-to-right layout, rightwards in a right-to-left one.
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
        'absolute z-10 outline-focus focus-visible:outline-2',
        bottom
          ? 'inset-x-0 top-0 h-2 -translate-y-1 cursor-row-resize'
          : 'inset-y-0 start-0 w-2 -translate-x-1 rtl:translate-x-1 cursor-col-resize',
      )}
    />
  )
}

/** Work worth a glance while the drawer is closed: what is working or waiting now. */
const active = (item: ArrangedItem) =>
  item.listed &&
  ['running', 'waiting', 'starting', 'queued'].includes(item.entry.execution)

/**
 * The compact preview: a quiet count above the composer, with a disclosure that lists the work
 * inline. A row's header selects it, double-click opens it in the drawer, and Open work reveals it.
 * Nothing here takes focus when work starts or ends (CP-04).
 */
function ActivityCompact({
  items,
  clearance,
  writing,
  labelFor,
  notice,
}: {
  items: ArrangedItem[]
  notice?: string
  clearance: number
  /** The writing view covers the page: the preview waits until it closes. */
  writing: boolean
  labelFor: (entry: ActivityEntry) => string | undefined
}) {
  const view = useActivityView()
  // While focus is inside the preview, the row holding it and the preview itself stay, so work
  // that finishes never takes focus away (CP-04). The counts still follow the owners.
  const [focus, setFocus] = useState<{ within: boolean; row?: string }>({
    within: false,
  })
  const live = items.filter(active)
  const shown = items.filter(
    (item) => active(item) || item.entry.key === focus.row,
  )
  const visible = (shown.length > 0 && !writing) || focus.within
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
      style={{ bottom: Math.max(clearance, 28) }}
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
      // Wide enough for both counts: the canvas clips a summary that does not fit.
      className="absolute end-7 z-30 w-72 max-w-[calc(100%-3.5rem)] text-term-ink [filter:var(--filter-terminal-lift)]"
    >
      <div
        ref={surfaceRef}
        data-truncated-circle=""
        style={clipPath ? { clipPath } : undefined}
        className={cn('overflow-hidden bg-term-canvas', !clipPath && 'rounded-[10px]')}
      >
      <NativeActivityDrawer
        items={shown}
        selected={shown.find((item) => item.entry.key === view.selected)}
        selectedIndex={shown.findIndex((item) => item.entry.key === view.selected)}
        labelFor={labelFor}
        statusFor={statusText}
        loading={false}
        expanded={false}
        sideAllowed={false}
        right={false}
        allWork={false}
        gaps={[]}
        notice={notice}
        compactSummary={summary}
        work={null}
        onAction={(action, key, doubled) => {
          if (action === 'show-all') view.openView()
          else if (key && (action === 'open' || (action === 'select' && doubled)))
            view.openView({ select: key })
          else if (key && action === 'select') view.select(key)
        }}
      />
      </div>
    </section>
  )
}

/**
 * Agent activity: the drawer and, expanded, the full agent workspace. The same arrangement,
 * selection and run keys show in both; expanding and restoring keep the saved placement and size.
 * It overlays the sheet without reflowing it. The drawer ends above the composer (DR-01); the full
 * workspace fills the content area (DR-03). The selected work owns the area; the work finder
 * shows when asked for or when nothing is selected (DR-02).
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
  const { clearance, writing } = useComposerClearance(frame)
  const width = useWidth(frame)
  const region = useRef<HTMLElement>(null)
  const [revealAttempt, setRevealAttempt] = useState(0)
  const { open: revealWork, notice } = useOpenWork(projectId, source)
  const openWork = (entry: ActivityEntry, preferFull = false) => {
    if (!workbenchHost || !canShowWork(entry, projectId))
      return revealWork(entry, preferFull)
    if (arranged?.items[entry.key]?.listed === false) return
    // Expanding live workspace work hands it to the full Workbench.
    if (preferFull) {
      view.close()
      return revealWork(entry, true)
    }
    if (view.selected === entry.key)
      setRevealAttempt((attempt) => attempt + 1)
    view.select(entry.key)
  }
  // Commands that open the view are offered only while a view like this one is mounted.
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

  // The work finder is asked for. Opening onto selected work shows that work; opening with
  // nothing selected shows the finder, which is then the drawer's only content (DR-02).
  const [finderOpen, setFinderOpen] = useState(false)
  const [openedOpen, setOpenedOpen] = useState(view.open)
  if (view.open !== openedOpen) {
    setOpenedOpen(view.open)
    if (view.open) setFinderOpen(!view.selected)
  }

  // Opening moves focus into the view's chrome once, never into a terminal or the composer.
  const wasOpen = useRef(false)
  useEffect(() => {
    if (view.open && !wasOpen.current) {
      const target =
        region.current?.querySelector<HTMLElement>(
          '[aria-pressed="true"][data-activity-row]',
        ) ??
        // Opened onto work there is no row: the header's first control, not the resize edge.
        region.current?.querySelector<HTMLElement>(
          'header [data-activity-chrome]:not(:disabled)',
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
  const showFinder = finderOpen || !selected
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
  const conversation = useConversationWork(entry, view.open && !showWorkbench && !preview)
  const work = showWorkbench ? workbench.work : preview || conversation.work
  const workMessage = showWorkbench ? workbench.message : conversation.message
  const placement = view.expanded
    ? 'full'
    : effectivePlacement(view.placement, width)
  const { ref: rightSurfaceRef, clipPath: rightClipPath } = useTruncatedCircleClip(
    view.open && placement === 'right',
    DRAWER_TRUNCATED_CIRCLE_CUT_PX,
  )
  if (!view.open)
    return (
      <ActivityCompact
        items={items}
        clearance={clearance}
        writing={writing}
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

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    // Escape belongs to the view only when its own chrome holds focus (DR-04).
    const target = event.target as HTMLElement
    if (!target.closest('[data-activity-chrome]')) return
    event.preventDefault()
    if (view.expanded) view.setExpanded(false)
    else view.close()
  }

  return (
    <section
      ref={region}
      role="region"
      aria-label="Agent activity"
      data-appearance-part="activity"
      data-terminal-drawer={showWorkbench ? '' : undefined}
      data-activity-placement={placement}
      onKeyDown={onKeyDown}
      style={{
        // The optional drawer ends above the composer, which stays in use beside it (DR-01).
        // The full workspace fills the content area and reserves no composer room (DR-03).
        bottom: placement === 'full' ? 'var(--sheet-inset)' : clearance,
        ...(placement === 'bottom' ? { height: size } : {}),
        ...(placement === 'right' ? { width: size } : {}),
      }}
      className={cn(
        // Activity opens above an already visible terminal drawer. A lifted shadow, not an
        // outline, sets it off the sheet.
        'absolute z-40 flex flex-col text-term-ink',
        placement !== 'right' && 'overflow-hidden bg-term-canvas shadow-(--shadow-terminal-lift)',
        placement === 'bottom' && 'inset-x-(--sheet-inset) rounded-xl',
        placement === 'right' && 'top-(--sheet-inset) end-(--sheet-inset)',
        placement === 'full' && 'top-(--sheet-inset) inset-x-(--sheet-inset) rounded-lg',
      )}
    >
      {/* A clip-path cuts off a shadow, so the right drawer's shadow sits on an unclipped
          layer behind its truncated-circle surface. */}
      {placement === 'right' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-[14px] bg-term-canvas shadow-(--shadow-terminal-lift)"
        />
      )}
      {placement !== 'full' && (
        <ResizeEdge
          placement={placement}
          size={size}
          room={room}
          onSize={(next) => view.setSize(placement, next)}
        />
      )}
      <div
        ref={rightSurfaceRef}
        data-truncated-circle={placement === 'right' ? '' : undefined}
        style={placement === 'right' && rightClipPath ? { clipPath: rightClipPath } : undefined}
        className={cn(
          'relative flex min-h-0 flex-1 flex-col',
          placement === 'right' && 'overflow-hidden bg-term-canvas',
          placement === 'right' && !rightClipPath && 'rounded-xl',
        )}
      >
      <NativeActivityDrawer
        items={items}
        selected={selected}
        selectedIndex={selectedIndex}
        labelFor={labelFor}
        statusFor={statusText}
        loading={!arranged}
        expanded={view.expanded}
        identity={identity}
        sideAllowed={width >= RIGHT_MIN_WIDTH}
        right={placement === 'right'}
        allWork={view.scope === 'all'}
        gaps={completeness.gaps}
        notice={notice}
        workMessage={workMessage}
        finder={showFinder}
        onAction={(action, key, doubled) => {
          switch (action) {
            case 'finder': if (selected) setFinderOpen(!finderOpen); return
            case 'done': setFinderOpen(false); return
            case 'profile': return identity?.open()
            case 'close': return view.close()
            case 'expand':
              // Expanding live workspace work hands it to the full Workbench.
              if (!view.expanded && entry && workbenchHost && canShowWork(entry, projectId))
                return void openWork(entry, true)
              return view.setExpanded(!view.expanded)
            case 'placement': return view.setPlacement(placement === 'right' ? 'bottom' : 'right')
            case 'project': return view.setScope('project')
            case 'all': return view.setScope('all')
            case 'select': {
              if (!key) return
              const target = arranged?.items[key]?.entry
              if (doubled && target) void openWork(target)
              else view.select(key)
              return
            }
            case 'open': {
              const target = key ? arranged?.items[key]?.entry : undefined
              if (target) {
                view.select(target.key)
                void openWork(target)
              }
              return
            }
            case 'open-selected': if (entry) void openWork(entry); return
            case 'remove': if (entry) view.remove(entry.key); return
            case 'up': if (entry) view.move(entry.key, -1); return
            case 'down': if (entry) view.move(entry.key, 1); return
          }
        }}
        work={work}
      />
      </div>
    </section>
  )
}
