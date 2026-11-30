// SOURCING: date-fns formatDistanceToNowStrict (when a session last moved), lib/theorem/organization's attentionLabel (what a session waits on). Shared by every navigation module that lists sessions on two lines (SPEC-THEOREM-ADAPTIVE-SIDEBAR-1.0 D7).
import { formatDistanceToNowStrict } from 'date-fns'
import { attentionLabel, lastMoved } from '@/lib/theorem/organization'
import type { ThreadEntry } from '@/lib/theorem/organization'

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
