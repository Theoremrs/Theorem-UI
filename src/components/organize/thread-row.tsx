// SOURCING: coss ui sidebar and collapsible, @dnd-kit/core useDraggable (a row carries its thread to another project), Base UI ContextMenu with coss menu parts, @tanstack/react-router Link, assistant-ui (the open thread's run state), thread-tree (the thread's last reply, for unread), date-fns for a sleeping thread's wake time, and T3 Code's composable 3-band row architecture (thread-row-bands.tsx, SPEC-THEOREM-UI-SEMANTIC-DESIGN-1.1 N-03..N-06).
import { ThreadListItemPrimitive, useAuiState } from '@assistant-ui/react'
import { ContextMenu } from '@base-ui/react/context-menu'
import { useDraggable } from '@dnd-kit/core'
import { Link, useNavigate, useParams } from '@tanstack/react-router'
import { format, isToday, isTomorrow } from 'date-fns'
import { useContext, createContext, useEffect, useRef, useState } from 'react'
import {
  ThreadListItemByRemoteId,
  TreeGuide,
} from '@/components/assistant-ui/elements/thread-list.aui'
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from '@/components/coss/collapsible'
import { Input } from '@/components/coss/input'
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from '@/components/coss/menu'
import {
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from '@/components/coss/sidebar'
import { Icon } from '@/components/icons'
import { useTenant } from '@/components/shell/projects'
import { useShell } from '@/components/shell/shell-state'
import { useSeen } from '@/hooks/use-seen'
import {
  primaryProjectId,
  projectToOpenIn,
  useThreadEdits,
  useMarkSeen,
} from '@/lib/theorem/organization'
import type {
  Glyph,
  Later,
  OrganizedViews,
  ProjectEntry,
  ThreadEntry,
} from '@/lib/theorem/organization'
import {
  DEFAULT_SESSION_TYPE,
  isPinned,
  useSessionType,
  useSidebarPrefs,
} from '@/lib/theorem/sidebar-prefs'
import {
  agentModelRef,
  agentVendor,
  catalogModelForAgent,
  contextPercent,
  formatContextTokens,
  machineName,
  programName,
} from '@/lib/theorem/thread-agent'
import { useModelCatalog } from '@/lib/theorem/models'
import { formatRelativeThreadAge } from '@/lib/theorem/thread-row-layout'
import { useStartThreadFrom, useThreadTree } from '@/lib/theorem/thread-tree'
import { useSeenThreads } from '@/lib/theorem/seen-threads'
import { cn } from '@/lib/utils'
import { appearancePair } from '@/lib/appearance-policy'
import { ComposableThreadRowContent } from './thread-row-bands'
import type { ThreadRowStatusInfo } from './thread-row-bands'
import {
  ThreadHoverCardTrigger,
  shortCatalogModelLabel,
} from './thread-hover-card'
import type { ThreadHoverCardData } from './thread-hover-card'
import { ThreadMenuItems } from './thread-menu'

/** A nested row: indented, with no guide line or tick (owner, 2026-11-24). */
export const TREE_TICK = 'relative'

/** What a dragged row carries: the thread, and the project it was listed under. */
export type RowDrag = { thread: ThreadEntry; from: string }

/** Views that list a thread apart from the project it is in. */
const OUTSIDE: ReadonlySet<string> = new Set(['pinned', 'settled', 'all'])

export type TreeContext = {
  projects: readonly ProjectEntry[]
  views: OrganizedViews
  served: boolean
  /** When the tree was last read: the clock a row measures its age against. */
  readAtMs: number
  /** True while any thread or project drag is active in the sidebar, suppressing hover popups. */
  draggingAny?: boolean
  /** Opens the "Sidebar thread rows" customization dialog from a row or header menu. */
  onCustomizeRows?: () => void
}

export const OrganizeTree = createContext<TreeContext | null>(null)

const useTree = () => {
  const tree = useContext(OrganizeTree)
  if (!tree)
    throw new Error('A thread row renders inside the organized sidebar')
  return tree
}

const GLYPH_LABELS: Partial<Record<Glyph, string>> = {
  code: 'Code',
  layout: 'Layout',
  stack: 'Architecture',
  graph: 'Graph',
  doc: 'Docs',
  data: 'Data',
  image: 'Design',
  terminal: 'Terminal',
  bug: 'Bugfix',
  research: 'Research',
  map: 'Atlas',
  todo: 'Tasks',
}

const wakeLabel = (later: Later, views: OrganizedViews) => {
  if (later.condition.kind === 'thread') {
    const title = views.byId.get(later.condition.threadId)?.title
    return title ? `after ${title}` : 'after a run'
  }
  const at = new Date(later.condition.atMs)
  if (isToday(at)) return format(at, 'p')
  if (isTomorrow(at)) return 'tomorrow'
  return format(at, 'MMM d')
}

export function RenameField({
  title,
  label = 'Rename thread',
  onDone,
  onCommit,
}: {
  title: string
  label?: string
  onDone: () => void
  onCommit: (title: string) => void
}) {
  const [value, setValue] = useState(title)
  const inputRef = useRef<HTMLInputElement>(null)
  const settled = useRef(false)
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    })
    return () => cancelAnimationFrame(frame)
  }, [])
  const commit = () => {
    if (settled.current) return
    settled.current = true
    const next = value.trim()
    if (next && next !== title) onCommit(next)
    onDone()
  }
  return (
    <Input
      ref={inputRef}
      autoFocus
      size="sm"
      aria-label={label}
      value={value}
      className="min-h-(--appearance-navigation-min,2.25rem) w-full"
      onFocus={(event) => event.target.select()}
      onChange={(event) => setValue(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)
          return
        if (event.key === 'Enter') {
          event.preventDefault()
          commit()
        } else if (event.key === 'Escape') {
          event.preventDefault()
          settled.current = true
          onDone()
        }
      }}
    />
  )
}

type ThreadRowProps = {
  thread: ThreadEntry
  /** The project this occurrence is listed under, or a quick view (`pinned`, `unsorted`, `settled`, `all`). */
  place: string
  /** T3 row variant: `card` for 3-band top-level/pinned cards; `folder` for sub-rows under a project header. */
  variant?: 'card' | 'folder'
  /** Optional pin order controls when rendered in the Pinned section. */
  pinOrder?: { index: number; count: number }
  /** Marks older settled rows with calmer resting contrast. */
  settled?: boolean
  childThreads?: readonly ThreadEntry[]
  /** Every thread's forks in this list, so a fork of a fork nests too. */
  childrenOf?: ReadonlyMap<string, readonly ThreadEntry[]>
  hint?: 'reason' | 'later'
  /** Shown beneath the session it was forked from, so its origin needs no mark. */
  nested?: boolean
}

export function ThreadRow(props: ThreadRowProps) {
  return (
    <ThreadListItemByRemoteId remoteId={props.thread.threadId}>
      {(scoped) => <Row {...props} scoped={scoped} />}
    </ThreadListItemByRemoteId>
  )
}

function Row({
  thread,
  place,
  variant = 'folder',
  pinOrder,
  settled = false,
  childThreads = [],
  childrenOf,
  nested = false,
  scoped,
}: ThreadRowProps & { scoped: boolean }) {
  const {
    projects,
    views,
    served,
    readAtMs,
    draggingAny,
    onCustomizeRows,
  } = useTree()
  const tenant = useTenant()
  const rowLayout = useSidebarPrefs((s) => s.rowLayout)
  const titleWeight = useSidebarPrefs((s) => s.titleWeight)
  const contextThresholds = useSidebarPrefs((s) => s.contextThresholds)
  const machineLabels = useSidebarPrefs((s) => s.machineLabels)
  const pins = useSidebarPrefs((s) => s.pins)
  const movePin = useSidebarPrefs((s) => s.movePin)
  const expanded = useSidebarPrefs(
    (s) => s.expandedThreads[thread.threadId] ?? true,
  )
  const setExpandedThread = useSidebarPrefs((s) => s.setExpandedThread)
  const sessionType = useSessionType(thread.threadId)
  const { data: modelCatalog } = useModelCatalog()
  const isThreadPinned = isPinned(pins, {
    kind: 'thread',
    id: thread.threadId,
  })

  const navigate = useNavigate()
  const { threadId: openId } = useParams({ strict: false })
  const isOpen = openId === thread.threadId
  const openHere = useAuiState((s) => s.thread.isRunning)
  const itemRunning = useAuiState((s) => s.threadListItem.isRunning)
  const running =
    thread.attention.running || (scoped ? itemRunning : isOpen && openHere)

  const ref = useRef<HTMLLIElement>(null)
  const seen = useSeen(ref)
  const lastVisit = useSeenThreads((state) => state.at[thread.threadId])
  const checkUnread =
    seen &&
    !isOpen &&
    lastVisit !== undefined &&
    (thread.lastMessageAtMs === undefined || thread.lastMessageAtMs > lastVisit)
  const {
    data: tree,
    dataUpdatedAt,
    refetch,
  } = useThreadTree(thread.threadId, checkUnread)
  const unread =
    !isOpen &&
    lastVisit !== undefined &&
    tree?.lastReplyAtMs !== undefined &&
    tree.lastReplyAtMs > lastVisit

  const observedLastMessageAt = useRef(thread.lastMessageAtMs)
  useEffect(() => {
    if (
      !checkUnread ||
      dataUpdatedAt === 0 ||
      observedLastMessageAt.current === thread.lastMessageAtMs
    )
      return
    observedLastMessageAt.current = thread.lastMessageAtMs
    void refetch()
  }, [checkUnread, dataUpdatedAt, thread.lastMessageAtMs, refetch])

  const hasChildren = childThreads.length > 0
  const setExpanded = (next: boolean) => setExpandedThread(thread.threadId, next)
  const [renaming, setRenaming] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [contextMenuOpen, setContextMenuOpen] = useState(false)
  const dragFrom = OUTSIDE.has(place)
    ? (thread.memberships[0]?.projectId ?? 'unsorted')
    : place
  const {
    setNodeRef: dragRef,
    listeners: dragListeners,
    isDragging,
  } = useDraggable({
    id: `${place}|${thread.threadId}`,
    data: { thread, from: dragFrom } satisfies RowDrag,
    disabled: renaming,
  })

  const startThread = useStartThreadFrom()
  const edits = useThreadEdits()
  const canStartFrom = !running && !startThread.isPending

  const askedProject = useShell((s) => s.askedProject)
  const activeOccurrenceProject = projectToOpenIn(
    thread,
    askedProject?.threadId === thread.threadId
      ? askedProject.projectId
      : undefined,
  )

  const leave = () => {
    if (isOpen) void navigate({ to: '/' })
  }
  const toProject = () => {
    const shell = useShell.getState()
    const target =
      place !== 'unsorted' && !OUTSIDE.has(place)
        ? place
        : thread.memberships[0]?.projectId
    shell.askProject(
      target ? { threadId: thread.threadId, projectId: target } : undefined,
    )
    shell.setProjectId(projectToOpenIn(thread, target))
  }

  const current = isOpen
  const primary =
    place === 'pinned' || place === 'all'
      ? true
      : place === activeOccurrenceProject ||
        (place === 'unsorted' && thread.memberships.length === 0)

  const ageLabel =
    readAtMs > 0
      ? formatRelativeThreadAge(
          thread.lastMessageAtMs ?? thread.updatedAtMs ?? thread.createdAtMs,
          readAtMs,
        )
      : null

  const [primaryReason] = thread.attention.reasons
  let status: ThreadRowStatusInfo | null = null
  if (primaryReason?.kind === 'failed') {
    status = { kind: 'failed', label: 'Failed' }
  } else if (primaryReason?.kind === 'approval') {
    status = { kind: 'approval', label: 'Approval' }
  } else if (
    primaryReason?.kind === 'review' ||
    primaryReason?.kind === 'pending_turn'
  ) {
    status = {
      kind: 'input',
      label: primaryReason.kind === 'review' ? 'Input' : 'Waiting',
    }
  } else if (running) {
    const runAge =
      readAtMs > 0
        ? formatRelativeThreadAge(
            thread.lastMessageAtMs ?? thread.updatedAtMs ?? thread.createdAtMs,
            readAtMs,
          )
        : null
    status = {
      kind: 'working',
      label: runAge && runAge !== 'now' ? `Working ${runAge}` : 'Working',
    }
  } else if (unread) {
    status = { kind: 'done', label: 'Done' }
  } else if (thread.later) {
    status = { kind: 'scheduled', label: wakeLabel(thread.later, views) }
  } else if (thread.lastRunOutcome === 'failed') {
    status = { kind: 'failed', label: 'Failed' }
  }

  const primaryProjId = primaryProjectId(thread)
  const primaryProject = projects.find(
    (p) => p.projectId === primaryProjId && !p.isInbox,
  )

  const branchLabel =
    sessionType.id !== DEFAULT_SESSION_TYPE
      ? sessionType.label
      : thread.glyph
        ? GLYPH_LABELS[thread.glyph]
        : undefined

  const outputsLabel =
    primaryReason?.kind === 'review'
      ? primaryReason.optionCount > 1
        ? `Review · ${primaryReason.optionCount}`
        : 'Review'
      : thread.outputCount && thread.outputCount > 0
        ? `Outputs · ${thread.outputCount}`
        : undefined

  const subagentsLabel =
    thread.later?.condition.kind === 'thread'
      ? wakeLabel(thread.later, views)
      : undefined

  const { agent } = thread
  const catalogEntry = catalogModelForAgent(agent, modelCatalog)
  const resolvedVendor = agentVendor(agent, catalogEntry)
  const modelRef = agentModelRef(agent, catalogEntry)
  const resolvedWindow = agent?.context?.window ?? catalogEntry?.contextLength
  const resolvedContextPercent = contextPercent(agent, resolvedWindow)
  const resolvedContextTokens = agent?.context?.tokens
  const resolvedContextText = formatContextTokens(
    agent?.context,
    resolvedWindow,
  )
  const hoverContextLabel =
    resolvedContextPercent !== undefined && resolvedContextText
      ? `${resolvedContextPercent}% (${resolvedContextText})`
      : resolvedContextPercent !== undefined
        ? `${resolvedContextPercent}%`
        : resolvedContextText
  const resolvedProgramLabel = agent?.runtime
    ? programName(agent.runtime)
    : undefined
  const resolvedMachineLabel = agent?.machine
    ? machineName(agent.machine, machineLabels)
    : undefined

  const originSourceTitle = thread.origin?.threadId
    ? views.byId.get(thread.origin.threadId)?.title
    : undefined
  const originText = thread.origin
    ? thread.origin.kind === 'forked'
      ? originSourceTitle
        ? `Forked from ${originSourceTitle}`
        : 'Forked session'
      : originSourceTitle
        ? `Continued from ${originSourceTitle}`
        : 'Continued session'
    : undefined

  let statusDetail: string | undefined
  if (primaryReason?.kind === 'review') {
    statusDetail =
      primaryReason.optionCount > 1
        ? `Waiting for input · ${primaryReason.title} (${primaryReason.optionCount} options)`
        : `Waiting for input · ${primaryReason.title}`
  } else if (primaryReason?.kind === 'approval') {
    statusDetail = `Approval needed · ${primaryReason.toolName}`
  } else if (primaryReason?.kind === 'failed') {
    statusDetail = 'Run failed'
  } else if (thread.later) {
    statusDetail = `Scheduled · ${wakeLabel(thread.later, views)}`
  } else {
    statusDetail = status?.label
  }

  const items = (
    <>
      {pinOrder && (
        <>
          <MenuItem
            disabled={pinOrder.index === 0}
            onClick={() => movePin(pinOrder.index, pinOrder.index - 1)}
          >
            <Icon.ArrowUp className="size-4" />
            Move up in Pinned
          </MenuItem>
          <MenuItem
            disabled={pinOrder.index === pinOrder.count - 1}
            onClick={() => movePin(pinOrder.index, pinOrder.index + 1)}
          >
            <Icon.ArrowDown className="size-4" />
            Move down in Pinned
          </MenuItem>
          <MenuSeparator />
        </>
      )}
      <ThreadMenuItems
        thread={thread}
        fromPlace={dragFrom}
        projects={projects}
        running={views.running}
        served={served}
        canStartFrom={canStartFrom}
        onFork={() =>
          startThread.mutate({ kind: 'forked', threadId: thread.threadId })
        }
        onContinue={() =>
          startThread.mutate({ kind: 'continued', threadId: thread.threadId })
        }
        onRename={() => setRenaming(true)}
        onArchive={() => {
          edits.archive.mutate(thread.threadId)
          leave()
        }}
        onDelete={() => {
          edits.remove.mutate(thread.threadId)
          leave()
        }}
      />
      {onCustomizeRows && (
        <>
          <MenuSeparator />
          <MenuItem onClick={onCustomizeRows}>
            <Icon.Settings className="size-4" />
            Customize thread rows…
          </MenuItem>
        </>
      )}
    </>
  )

  const title = thread.title || 'New chat'
  const hoverPayload: ThreadHoverCardData = {
    threadId: thread.threadId,
    title,
    projectId: primaryProject?.projectId,
    projectTitle: primaryProject?.title,
    projectOutputCount: primaryProject?.outputCount,
    workspaceLabel: tenant ?? undefined,
    topicLabel: branchLabel,
    originText,
    modelRef,
    modelLabel: catalogEntry?.name,
    effortLabel: agent?.effort,
    contextLabel: hoverContextLabel,
    programLabel: resolvedProgramLabel,
    machineLabel: resolvedMachineLabel,
    machineKind: agent?.machine?.kind,
    status,
    statusDetail,
    summaryText: thread.summary?.text,
  }
  return (
    <SidebarMenuSubItem
      ref={ref}
      data-actions-open={menuOpen || undefined}
      className={cn('group/thread', TREE_TICK)}
    >
      <Collapsible open={expanded} onOpenChange={setExpanded}>
        <ContextMenu.Root
          open={contextMenuOpen}
          onOpenChange={setContextMenuOpen}
        >
          <ContextMenu.Trigger
            render={
              scoped ? (
                <ThreadListItemPrimitive.Root
                  data-slot="aui_thread-list-item"
                  className="relative flex w-full min-w-0 items-center"
                />
              ) : (
                <div className="relative flex w-full min-w-0 items-center" />
              )
            }
          >
            {renaming ? (
              <RenameField
                title={thread.title}
                onDone={() => setRenaming(false)}
                onCommit={(next) =>
                  edits.rename.mutate({
                    threadId: thread.threadId,
                    title: next,
                  })
                }
              />
            ) : (
              <div className="relative flex w-full min-w-0 items-center">
                <ThreadHoverCardTrigger
                  payload={hoverPayload}
                  disabled={
                    isDragging ||
                    Boolean(draggingAny) ||
                    menuOpen ||
                    contextMenuOpen
                  }
                  render={
                    <SidebarMenuSubButton
                      ref={dragRef}
                      {...dragListeners}
                      data-organize-row={
                        current ? (primary ? 'primary' : 'also') : undefined
                      }
                      aria-current={current || undefined}
                      data-appearance-part="navigation-row"
                      data-appearance-recipe="ui.label"
                      data-appearance-radius-role="control"
                      data-unread={unread || undefined}
                      data-row-card={variant === 'card' ? 'true' : undefined}
                      {...appearancePair(
                        'primary',
                        current ? 'selected' : 'navigation',
                      )}
                      className={cn(
                        'min-h-(--appearance-navigation-min,2.25rem) h-auto w-full min-w-0 translate-x-0 font-normal data-[organize-row=also]:bg-hover',
                        nested
                          ? 'ps-6 pe-2 py-(--sidebar-row-py,2px)'
                          : 'ps-1 pe-2 py-(--sidebar-row-py,2px)',
                        'relative z-[1] hover:bg-hover group-hover/thread:bg-hover group-data-[actions-open]/thread:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus',
                        current &&
                          'bg-selected group-hover/thread:bg-selected ring-separator/60 ring-1 ring-inset',
                        isDragging && 'opacity-40',
                      )}
                      render={
                        <Link
                          draggable={false}
                          to="/c/$threadId"
                          params={{ threadId: thread.threadId }}
                          onClick={toProject}
                        />
                      }
                    />
                  }
                >
                  <ComposableThreadRowContent
                    variant={variant}
                    layout={rowLayout}
                    titleWeight={titleWeight}
                    contextThresholds={contextThresholds}
                    machineLabels={machineLabels}
                    data={{
                      title,
                      projectName: primaryProject?.title,
                      environmentLabel: tenant ?? undefined,
                      originKind: thread.origin?.kind,
                      showOriginMark: !nested,
                      branchLabel,
                      outputsLabel,
                      subagentsLabel,
                      providerVendor: resolvedVendor,
                      modelLabel:
                        modelRef &&
                        shortCatalogModelLabel(modelRef, catalogEntry?.name),
                      effortLabel: agent?.effort,
                      contextPercent: resolvedContextPercent,
                      contextTokens: resolvedContextTokens,
                      contextWindow: resolvedWindow,
                      programLabel: resolvedProgramLabel,
                      machine: agent?.machine,
                      summary: thread.summary?.text,
                      status,
                      ageLabel,
                      pinned:
                        isThreadPinned &&
                        (place === 'pinned' || place === 'all'),
                      unread,
                      isActive: current,
                      isReceded: settled,
                    }}
                  />
                </ThreadHoverCardTrigger>
                <span
                  data-slot="thread-row-actions"
                  className={cn(
                    'pointer-events-none absolute top-1.5 end-1.5 z-[2] flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity',
                    'group-hover/thread:pointer-events-auto group-hover/thread:opacity-100',
                    'has-[:focus-visible]:pointer-events-auto has-[:focus-visible]:opacity-100',
                    hasChildren && 'pointer-events-auto',
                    menuOpen && 'pointer-events-auto opacity-100',
                    'pointer-coarse:pointer-events-auto pointer-coarse:opacity-100',
                  )}
                >
                  {hasChildren && (
                    <CollapsibleTrigger
                      aria-label={expanded ? 'Collapse' : 'Expand'}
                      className="group/branches text-ink-muted hover:bg-selected hover:text-ink focus-visible:outline-focus bg-hover/85 flex size-6 items-center justify-center rounded-sm backdrop-blur-xs outline-none focus-visible:outline-2 pointer-coarse:size-11"
                    >
                      <Icon.ChevronRight className="size-3.5 transition-transform duration-(--duration-snap) ease-snap group-data-panel-open/branches:rotate-90" />
                    </CollapsibleTrigger>
                  )}
                  <Menu open={menuOpen} onOpenChange={setMenuOpen}>
                    <MenuTrigger
                      aria-label={`More options for ${title}`}
                      className="text-ink-muted hover:bg-selected hover:text-ink focus-visible:outline-focus data-popup-open:bg-selected bg-hover/85 flex size-6 items-center justify-center rounded-sm backdrop-blur-xs outline-none focus-visible:outline-2 pointer-coarse:size-11"
                    >
                      <Icon.More className="size-3.5" />
                    </MenuTrigger>
                    <MenuPopup
                      side="right"
                      align="start"
                      className="min-w-48"
                    >
                      {items}
                    </MenuPopup>
                  </Menu>
                </span>
              </div>
            )}
          </ContextMenu.Trigger>
          <MenuPopup
            anchor={undefined}
            finalFocus={renaming ? false : undefined}
            className="min-w-48"
            side="bottom"
            align="start"
          >
            {items}
          </MenuPopup>
        </ContextMenu.Root>
        {hasChildren && (
          <CollapsiblePanel className="duration-(--duration-glide) ease-glide data-ending-style:duration-(--duration-exit) data-ending-style:ease-exit">
            {childThreads.map((child, position) => (
              <div key={child.threadId} className="relative">
                <span className="pointer-events-none absolute inset-y-0 start-3 z-[2]">
                  <TreeGuide isLast={position === childThreads.length - 1} />
                </span>
                <ul>
                  <ThreadRow
                    thread={child}
                    place={place}
                    variant="folder"
                    childThreads={childrenOf?.get(child.threadId)}
                    childrenOf={childrenOf}
                    nested
                  />
                </ul>
              </div>
            ))}
          </CollapsiblePanel>
        )}
      </Collapsible>
    </SidebarMenuSubItem>
  )
}

/** Keeps a thread's project open when that thread becomes the open one. Chats outside every project are always listed. */
export function useRevealOpenThread(views: OrganizedViews) {
  const { threadId } = useParams({ strict: false })
  const thread = threadId ? views.byId.get(threadId) : undefined
  const primary = thread && primaryProjectId(thread)
  const failedAt = thread?.attention.reasons.find(
    (reason) => reason.kind === 'failed',
  )?.atMs
  const { mutate: markSeen } = useMarkSeen()
  useEffect(() => {
    if (threadId && failedAt) markSeen(threadId)
  }, [threadId, failedAt, markSeen])
  const filed = (thread?.memberships.length ?? 0) > 0
  useEffect(() => {
    if (primary && filed)
      useShell.getState().setOrganizeOpen(`project:${primary}`, true)
  }, [threadId, primary, filed])
}
