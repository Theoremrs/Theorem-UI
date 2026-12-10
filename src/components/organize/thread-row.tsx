// SOURCING: coss ui sidebar and collapsible, @dnd-kit/core useDraggable (a row carries its thread to another project), Base UI ContextMenu with coss menu parts, @tanstack/react-router Link, assistant-ui (the open thread's run state), thread-tree (the thread's last reply, for unread), date-fns for a sleeping thread's wake time. A row is one session: conversation branches (edits, regenerations) stay inside the conversation, and only forked sessions nest (docs/plans/projects-sidebar-and-session-graph.md §2.2, §4.3).
import { ThreadListItemPrimitive, useAuiState } from '@assistant-ui/react'
import { ContextMenu } from '@base-ui/react/context-menu'
import { useDraggable } from '@dnd-kit/core'
import { Link, useNavigate, useParams } from '@tanstack/react-router'
import { format, isToday, isTomorrow } from 'date-fns'
import { useContext, createContext, useEffect, useRef, useState } from 'react'
import {
  OriginMark,
  ThreadListItemByRemoteId,
  TreeGuide,
  originLabel,
} from '@/components/assistant-ui/elements/thread-list.aui'
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from '@/components/coss/collapsible'
import { Input } from '@/components/coss/input'
import { Menu, MenuPopup, MenuTrigger } from '@/components/coss/menu'
import {
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from '@/components/coss/sidebar'
import { Icon } from '@/components/icons'
import { useShell } from '@/components/shell/shell-state'
import { useSeen } from '@/hooks/use-seen'
import {
  attentionLabel,
  primaryProjectId,
  projectToOpenIn,
  useThreadEdits,
  useMarkSeen,
} from '@/lib/theorem/organization'
import type {
  Later,
  OrganizedViews,
  ProjectEntry,
  ThreadEntry,
} from '@/lib/theorem/organization'
import { useStartThreadFrom, useThreadTree } from '@/lib/theorem/thread-tree'
import { useSeenThreads } from '@/lib/theorem/seen-threads'
import { cn } from '@/lib/utils'
import { appearancePair } from '@/lib/appearance-policy'
import { SessionGlyph } from './glyphs'
import { ThreadMenuItems } from './thread-menu'

/** A nested row: indented, with no guide line or tick (owner, 2026-11-24). */
export const TREE_TICK = 'relative'

/** What a dragged row carries: the thread, and the project it was listed under. */
export type RowDrag = { thread: ThreadEntry; from: string }

export type TreeContext = {
  projects: readonly ProjectEntry[]
  views: OrganizedViews
  served: boolean
  /** When the tree was last read: the clock a row measures its age against. */
  readAtMs: number
}

export const OrganizeTree = createContext<TreeContext | null>(null)

const useTree = () => {
  const tree = useContext(OrganizeTree)
  if (!tree)
    throw new Error('A thread row renders inside the organized sidebar')
  return tree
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

/**
 * The row's trailing mark, as the owner's sidebar reference draws it: a dot
 * when it needs someone, a spinner while it runs, nothing at rest. The row
 * has no hover tooltip; its marks carry their meaning as screen-reader text.
 */
function StatusMark({
  thread,
  running,
  hint,
}: {
  thread: ThreadEntry
  running: boolean
  hint?: string
}) {
  const [reason] = thread.attention.reasons
  if (reason) {
    const failed = reason.kind === 'failed'
    return (
      <span
        data-slot="thread-status-mark"
        data-status-kind={failed ? 'failed' : 'attention'}
        className="flex size-5 shrink-0 items-center justify-center"
      >
        {failed ? (
          <span
            aria-hidden
            className="border-error-ink text-error-ink flex size-3.5 items-center justify-center rounded-full border text-[9px] leading-none font-bold"
          >
            !
          </span>
        ) : (
          <span aria-hidden className="bg-attention size-2 rounded-full" />
        )}
        <span className="sr-only">
          , {failed ? 'failed' : attentionLabel(reason)}
        </span>
      </span>
    )
  }
  if (running)
    return (
      <span
        data-slot="thread-status-mark"
        data-status-kind="running"
        className="relative flex size-5 shrink-0 items-center justify-center"
      >
        <span
          aria-hidden
          className="border-ink-faint border-t-ink-muted size-3.5 animate-spin rounded-full border-[1.5px] motion-reduce:animate-none"
        />
        <span
          aria-hidden
          className="bg-ink-muted absolute size-1 rounded-full"
        />
        <span className="sr-only">, running</span>
      </span>
    )
  if (hint)
    return (
      <span
        data-slot="thread-status-hint"
        data-appearance-recipe="metadata"
        className="text-ink-muted min-w-0 max-w-20 shrink truncate"
      >
        {hint}
      </span>
    )
  return null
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

/**
 * One session where it is listed. A thread in several projects shows in each;
 * the pill glides to the one in its primary project and the others tint, so
 * every occurrence reads as open. Sessions forked from it open under it; its
 * own conversation branches never do.
 */
type ThreadRowProps = {
  thread: ThreadEntry
  /** The project this occurrence is listed under, or a quick view. */
  place: string
  childThreads?: readonly ThreadEntry[]
  /** Every thread's forks in this list, so a fork of a fork nests too. */
  childrenOf?: ReadonlyMap<string, readonly ThreadEntry[]>
  hint?: 'reason' | 'later'
  /** Shown beneath the session it was forked from, so its origin needs no mark. */
  nested?: boolean
}

/**
 * One session where it is listed, as an assistant-ui thread-list item: the
 * row takes the runtime's item for its thread once the runtime lists it.
 */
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
  childThreads = [],
  childrenOf,
  hint,
  nested = false,
  scoped,
}: ThreadRowProps & { scoped: boolean }) {
  const { projects, views, served } = useTree()
  const navigate = useNavigate()
  const { threadId: openId } = useParams({ strict: false })
  const isOpen = openId === thread.threadId
  const openHere = useAuiState((s) => s.thread.isRunning)
  // Outside its own scope the item is the open thread's.
  const itemRunning = useAuiState((s) => s.threadListItem.isRunning)
  const running =
    thread.attention.running ||
    (scoped ? itemRunning : isOpen && openHere)

  const ref = useRef<HTMLLIElement>(null)
  const seen = useSeen(ref)
  const lastVisit = useSeenThreads((state) => state.at[thread.threadId])
  // An unread badge is only possible after a visit and newer activity.
  const checkUnread =
    seen && !isOpen && lastVisit !== undefined &&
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
  // The organization index can notice a new message before this row's cached
  // branch data expires. Refresh once per changed index timestamp, irrespective
  // of any clock difference between the browser and server.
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
  const [expanded, setExpanded] = useState(true)
  const [renaming, setRenaming] = useState(false)
  const {
    setNodeRef: dragRef,
    listeners: dragListeners,
    isDragging,
  } = useDraggable({
    id: `${place}|${thread.threadId}`,
    data: { thread, from: place } satisfies RowDrag,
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
    const target = place !== 'unsorted' ? place : undefined
    shell.askProject(
      target ? { threadId: thread.threadId, projectId: target } : undefined,
    )
    shell.setProjectId(projectToOpenIn(thread, target))
  }

  // The row is the session, whichever of its conversation versions is selected.
  // A row in the active occurrence's project takes the gliding pill, the rest tint.
  const current = isOpen
  const primary = place === activeOccurrenceProject
  const [primaryReason] = thread.attention.reasons
  const supportingLine =
    primaryReason?.kind === 'failed'
      ? attentionLabel(primaryReason)
      : thread.later
        ? `Scheduled · ${wakeLabel(thread.later, views)}`
        : undefined
  const hintText = !hint
    ? undefined
    : hint === 'later' && thread.later
      ? wakeLabel(thread.later, views)
      : undefined

  const items = (
    <>
      <ThreadMenuItems
        thread={thread}
        fromPlace={place}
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
    </>
  )

  const title = thread.title || 'New chat'
  return (
    <SidebarMenuSubItem ref={ref} className={cn('group/thread', TREE_TICK)}>
      <Collapsible open={expanded} onOpenChange={setExpanded}>
        <ContextMenu.Root>
          <ContextMenu.Trigger
            render={
              scoped ? (
                <ThreadListItemPrimitive.Root
                  data-slot="aui_thread-list-item"
                  className="relative flex items-center"
                />
              ) : (
                <div className="relative flex items-center" />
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
              <div className="flex w-full min-w-0 items-center gap-0.5">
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
                  data-supporting={supportingLine ? 'true' : undefined}
                  {...appearancePair(
                    'primary',
                    current ? 'selected' : 'navigation',
                  )}
                  className={cn(
                    'min-h-(--appearance-navigation-min,2.25rem) h-auto min-w-0 flex-1 translate-x-0 py-1 pe-1.5 data-[organize-row=also]:bg-hover',
                    'relative z-[1] hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus',
                    current &&
                      'font-medium before:absolute before:inset-y-1.5 before:start-0.5 before:w-0.5 before:rounded-full before:bg-ink/70',
                    isDragging && 'opacity-40',
                  )}
                  render={
                    <Link
                      draggable={false}
                      to="/c/$threadId"
                      params={{ threadId: thread.threadId }}
                      // Opening keeps the selected conversation version and occurrence project.
                      onClick={toProject}
                    />
                  }
                >
                  <SessionGlyph
                    threadId={thread.threadId}
                    className="text-ink-muted shrink-0"
                  />
                  <span className="flex min-w-[5.5rem] flex-1 flex-col justify-center">
                    <span
                      className={cn(
                        'min-w-0 truncate',
                        unread && 'font-semibold',
                        running && 'shimmer motion-reduce:animate-none',
                      )}
                    >
                      {thread.origin && !nested && (
                        <OriginMark kind={thread.origin.kind} />
                      )}
                      {title}
                      {thread.origin && (
                        <span className="sr-only">
                          , {originLabel[thread.origin.kind]}
                        </span>
                      )}
                    </span>
                    {supportingLine && (
                      <span
                        data-slot="thread-row-supporting"
                        data-appearance-recipe="metadata"
                        className={cn(
                          'truncate',
                          primaryReason?.kind === 'failed'
                            ? 'text-error-ink'
                            : 'text-ink-muted',
                        )}
                      >
                        {supportingLine}
                      </span>
                    )}
                  </span>
                  {unread && (
                    <span className="shrink-0">
                      <Icon.Chat aria-hidden className="size-3.5" />
                      <span className="sr-only">, unread reply</span>
                    </span>
                  )}
                  <StatusMark
                    thread={thread}
                    running={running}
                    hint={hintText}
                  />
                </SidebarMenuSubButton>
                <span className="relative z-[2] flex shrink-0 items-center gap-0.5">
                  {hasChildren && (
                    <CollapsibleTrigger
                      aria-label={expanded ? 'Collapse' : 'Expand'}
                      className="group/branches text-ink-muted hover:bg-selected hover:text-ink focus-visible:outline-focus flex size-6 items-center justify-center rounded-sm outline-none focus-visible:outline-2 pointer-coarse:size-11"
                    >
                      <Icon.ChevronRight className="size-3.5 transition-transform duration-(--duration-snap) ease-snap group-data-panel-open/branches:rotate-90" />
                    </CollapsibleTrigger>
                  )}
                  <Menu>
                    <MenuTrigger
                      aria-label={`More options for ${title}`}
                      className="text-ink-muted hover:bg-selected hover:text-ink focus-visible:outline-focus data-popup-open:bg-selected flex size-6 items-center justify-center rounded-sm opacity-0 outline-none group-focus-within/thread:opacity-100 group-hover/thread:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 data-popup-open:opacity-100 pointer-coarse:size-11 pointer-coarse:opacity-100"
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
              <div key={child.threadId} className="relative ps-6">
                <TreeGuide isLast={position === childThreads.length - 1} />
                <ul>
                  <ThreadRow
                    thread={child}
                    place={place}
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
  // Having opened a failed thread is having seen the failure. Asked for once per failure.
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
