// SOURCING: the shared saved-view contract (lib/resources/saved-view describeBlock and presentView's announcement) in the app's status-line idiom; the one notice Work and the Index show when a saved definition cannot run or draw here (DATA-02)
import type { ReactNode } from 'react'
import { describeBlock } from '@/lib/resources/saved-view'
import type { ViewCondition } from '@/lib/resources/saved-view'

/**
 * A saved view that is not run: what it holds that cannot be applied here.
 * The definition is kept; `action` is the explicit correction a surface
 * offers (editing the unsaved filters, opening the view elsewhere).
 */
export function ViewBlockedNotice({
  unsupported,
  action,
}: {
  unsupported: readonly ViewCondition[]
  action?: ReactNode
}) {
  return (
    <div
      role="status"
      aria-label="This view is not run"
      className="m-3 flex flex-col gap-2 rounded-lg border border-separator bg-raised px-3 py-2 text-sm"
    >
      <strong className="font-medium text-ink">This view is not run</strong>
      <p className="text-ink-muted">{describeBlock(unsupported)}</p>
      {action && <div className="flex gap-2">{action}</div>}
    </div>
  )
}

/** A stored layout drawn as another one, said out loud rather than silently. */
export function LayoutFallbackNotice({ text }: { text: string }) {
  return (
    <p
      role="note"
      className="border-b border-separator px-3 py-1 text-xs text-ink-muted"
    >
      {text}
    </p>
  )
}
