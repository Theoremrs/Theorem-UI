// SOURCING: date-fns formatDistanceToNowStrict (when a session last moved), lib/theorem/organization's attentionLabel (what a session waits on) and Theorem's unread, lib/theorem/seen-threads and thread-tree for a Theorem that keeps no looks, hooks/use-seen. Shared by every navigation module that lists sessions (SPEC-THEOREM-ADAPTIVE-SIDEBAR-1.0 D7).
import { formatDistanceToNowStrict } from 'date-fns'
import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { Icon } from '@/components/icons'
import { useSeen } from '@/hooks/use-seen'
import { attentionLabel, lastMoved } from '@/lib/theorem/organization'
import type { ThreadEntry } from '@/lib/theorem/organization'
import { useSeenThreads } from '@/lib/theorem/seen-threads'
import { useThreadTree } from '@/lib/theorem/thread-tree'

/**
 * Whether a session has a reply its owner has not looked at. Selection, this
 * and attention are separate facts: a selected row can be unread while
 * another app covers its conversation, and only the conversation being on
 * screen hides the mark. Theorem's word decides where it serves looks; a
 * Theorem that keeps none falls back to when this browser last showed the
 * thread, checked against its newest reply once the row scrolls into reach.
 */
export function useUnread(
  thread: ThreadEntry,
  served: boolean,
  row: RefObject<Element | null>,
) {
  const onScreen = useSeenThreads((state) => state.showing === thread.threadId)
  const lastVisit = useSeenThreads((state) => state.at[thread.threadId])
  const reached = useSeen(row)
  // Theorem's word decides when it serves unread; an older organization route
  // or fixture that omits `unread` falls back to the browser's saved visit.
  const serverUnread = served && thread.unread !== undefined
  // An unread mark is only possible after a visit and newer activity.
  const check =
    !serverUnread &&
    reached &&
    !onScreen &&
    lastVisit !== undefined &&
    (thread.lastMessageAtMs === undefined || thread.lastMessageAtMs > lastVisit)
  const { data: tree, dataUpdatedAt, refetch } = useThreadTree(
    thread.threadId,
    check,
  )
  // The organization index can notice a new message before this row's cached
  // branch data expires. Refresh once per changed index timestamp, irrespective
  // of any clock difference between the browser and server.
  const observed = useRef(thread.lastMessageAtMs)
  useEffect(() => {
    if (!check || dataUpdatedAt === 0 || observed.current === thread.lastMessageAtMs)
      return
    observed.current = thread.lastMessageAtMs
    void refetch()
  }, [check, dataUpdatedAt, thread.lastMessageAtMs, refetch])
  if (onScreen) return false
  if (serverUnread) return Boolean(thread.unread)
  return (
    lastVisit !== undefined &&
    tree?.lastReplyAtMs !== undefined &&
    tree.lastReplyAtMs > lastVisit
  )
}

/** The mark beside an unread session's title; its words are for screen readers. */
export function UnreadMark() {
  return (
    <span data-unread-mark="" className="shrink-0">
      <Icon.Chat aria-hidden className="size-3.5" />
      <span className="sr-only">, unread reply</span>
    </span>
  )
}

/** The second line of a session row: what it waits on, that it is working, or when it last moved. */
export function SessionStatus({
  thread,
  running,
}: {
  thread: ThreadEntry
  running: boolean
}) {
  const [reason] = thread.attention.reasons
  if (reason)
    return (
      <span className="flex items-center gap-1.5 text-attention-ink">
        <span
          aria-hidden
          className="size-1.5 shrink-0 rounded-full bg-attention"
        />
        {attentionLabel(reason)}
      </span>
    )
  if (running)
    return (
      <span className="flex items-center gap-1.5">
        <span
          aria-hidden
          className="size-1.5 shrink-0 animate-pulse rounded-full bg-teal motion-reduce:animate-none dark:bg-teal-ink"
        />
        Working
      </span>
    )
  return (
    <>{formatDistanceToNowStrict(lastMoved(thread), { addSuffix: true })}</>
  )
}
