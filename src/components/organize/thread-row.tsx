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
  if (hint)
    return (
      <span
        data-appearance-recipe="metadata"
        className="max-w-24 shrink-0 truncate text-ink-muted group-hover/thread:invisible group-has-data-popup-open/thread:invisible"
      >
        {hint}
      </span>
    )
  if (reason)
    return (
      <span
        className="flex size-5 shrink-0 items-center justify-center group-hover/thread:invisible group-has-data-popup-open/thread:invisible"
      >
        <span aria-hidden className="size-2 rounded-full bg-attention" />
        <span className="sr-only">
          , {reason.kind === 'failed' ? 'failed' : attentionLabel(reason)}
        </span>
      </span>
    )
  if (running)
    return (
      <span
        className="flex size-5 shrink-0 items-center justify-center group-hover/thread:invisible group-has-data-popup-open/thread:invisible"
      >
        <span
          aria-hidden
          className="size-3 animate-spin rounded-full border-[1.5px] border-ink-faint border-t-ink-muted motion-reduce:animate-none"
        />
        <span className="sr-only">, running</span>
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
  const settled = useRef(false)
  const commit = () => {
    if (settled.current) return
    settled.current = true
    const next = value.trim()
    if (next && next !== title) onCommit(next)
    onDone()
  }
  return (
    <Input
      autoFocus
      size="sm"
      aria-label={label}
      value={value}
      className="h-7"
      onFocus={(event) => event.target.select()}
      onChange={(event) => setValue(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Enter') commit()
        else if (event.key === 'Escape') {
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
  /**
   * A second listing of the same place (a pinned project's threads): its drag
   * is told apart from the project's own rows, and it tints instead of taking
   * the pill.
   */
  lane?: string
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
  lane,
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
    id: `${lane ?? place}|${thread.threadId}`,
    data: { thread, from: place } satisfies RowDrag,
    disabled: renaming,
  })

  const startThread = useStartThreadFrom()
  const edits = useThreadEdits()
  const canStartFrom = !running && !startThread.isPending

  const leave = () => {
    if (isOpen) void navigate({ to: '/' })
  }
  const toProject = () =>
    useShell.getState().setProjectId(primaryProjectId(thread))

  // The row is the session, whichever of its conversation versions is selected.
  // A row in the primary project takes the gliding pill, the rest tint.
  const current = isOpen
  const primary = !lane && place === primaryProjectId(thread)
  const hintText = !hint
    ? undefined
    : hint === 'later' && thread.later
      ? wakeLabel(thread.later, views)
      : undefined

  const items = (
    <>
      <ThreadMenuItems
        thread={thread}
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
              <SidebarMenuSubButton
                ref={dragRef}
                {...dragListeners}
                data-nav-row={
                  current ? (primary ? 'primary' : 'also') : undefined
                }
                data-nav-walk=""
                aria-current={current || undefined}
                data-appearance-part="navigation-row"
                data-appearance-recipe="ui.label"
                data-appearance-radius-role="control"
                data-unread={unread || undefined}
                {...appearancePair(
                  'primary',
                  current ? 'selected' : 'navigation',
                )}
                className={cn(
                  'h-auto min-h-(--nav-row) w-full translate-x-0 [--nav-pad-end:0.25rem] data-[nav-row=also]:bg-hover sm:h-auto',
                  'relative z-[1] hover:bg-hover',
                  isDragging && 'opacity-40',
                )}
                render={
                  <Link
                    draggable={false}
                    to="/c/$threadId"
                    params={{ threadId: thread.threadId }}
                    // Opening keeps the selected conversation version.
                    onClick={toProject}
                  />
                }
              >
                <SessionGlyph
                  threadId={thread.threadId}
                  className="text-ink-muted"
                />
                <span
                  className={cn(
                    'min-w-0 flex-1 truncate',
                    unread && 'font-semibold',
                    // A reply being written shows where it is.
                    running && 'shimmer motion-reduce:animate-none',
                  )}
                >
                  {thread.origin && !nested && (
                    // Provenance, not ancestry: a continuation, or a fork
                    // whose source is not listed here.
                    <OriginMark kind={thread.origin.kind} />
                  )}
                  {title}
                  {thread.origin && (
                    <span className="sr-only">
                      , {originLabel[thread.origin.kind]}
                    </span>
                  )}
                </span>
                {unread && (
                  <span className="shrink-0">
                    <Icon.Chat aria-hidden className="size-3.5" />
                    <span className="sr-only">, unread reply</span>
                  </span>
                )}
                <StatusMark thread={thread} running={running} hint={hintText} />
              </SidebarMenuSubButton>
            )}
            {!renaming && (
              <span className="absolute inset-y-0 end-0.5 z-[2] flex items-center gap-0.5">
                {hasChildren && (
                  <CollapsibleTrigger
                    aria-label={expanded ? 'Collapse' : 'Expand'}
                    className="group/branches hidden size-5 items-center justify-center rounded-sm text-ink-muted group-hover/thread:flex hover:text-ink focus-visible:flex focus-visible:outline-2 focus-visible:outline-focus"
                  >
                    <Icon.ChevronRight className="size-3.5 transition-transform duration-(--duration-snap) ease-snap group-data-panel-open/branches:rotate-90" />
                  </CollapsibleTrigger>
                )}
                <Menu>
                  <MenuTrigger
                    aria-label={`More options for ${title}`}
                    className="flex size-5 items-center justify-center rounded-sm text-ink-muted opacity-0 outline-none group-hover/thread:opacity-100 hover:bg-selected hover:text-ink focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-focus data-popup-open:bg-selected data-popup-open:opacity-100"
                  >
                    <Icon.More className="size-3.5" />
                  </MenuTrigger>
                  <MenuPopup side="right" align="start" className="min-w-48">
                    {items}
                  </MenuPopup>
                </Menu>
              </span>
            )}
          </ContextMenu.Trigger>
          <MenuPopup
            anchor={undefined}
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
                    lane={lane}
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
