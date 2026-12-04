// SOURCING: none — the shape of a running artifact's saves
// (artifact-runtime-revisions.ts), drawn wherever a view shows them.
//
// AR-11: saving the content, checkpointing the runtime and saving how it is
// viewed are three receipts, and one never stands in for another. One markup,
// so a runtime's status row and an App's menu say the same thing the same way.
import { cn } from '@/lib/utils'
import type { Receipt } from './artifact-runtime-revisions'

/** What is saved of a running artifact: its three separate receipts. */
export function SavedReceipts({
  receipts,
  id,
  className,
}: {
  receipts: ReadonlyArray<Receipt>
  /** For the control that shows and hides them. */
  id?: string
  className?: string
}) {
  return (
    <dl
      id={id}
      data-slot="saved-receipts"
      className={cn(
        'grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg border border-separator bg-raised p-2 text-xs',
        className,
      )}
    >
      {receipts.map((receipt) => (
        <div
          key={receipt.label}
          data-receipt={receipt.state}
          className="contents"
        >
          <dt className="font-medium text-ink">{receipt.label}</dt>
          <dd className="text-ink-muted">{receipt.text}</dd>
        </div>
      ))}
    </dl>
  )
}
