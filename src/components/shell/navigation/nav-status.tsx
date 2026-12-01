// SOURCING: coss collapsible (the details disclosure) over Base UI, describeError (lib/theorem/client: the service's own message and its reference), date-fns formatDistanceToNowStrict (how old a kept list is). SPEC-THEOREM-ADAPTIVE-SIDEBAR-1.0 D8: a failure is one quiet line in the module it affects, with its details and recovery behind it, never a block across the tree.
import { formatDistanceToNowStrict } from 'date-fns'
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from '@/components/coss/collapsible'
import { Icon } from '@/components/icons'
import { describeError } from '@/lib/theorem/client'

type Action = { label: string; text: string; run: () => void }

/**
 * A module's state when it is not simply showing what it has: what went
 * wrong in a few words; that what shows is an older read, and how old; the
 * service's own explanation and reference behind a disclosure; and the
 * recovery the module supports.
 */
export function NavStatus({
  title,
  error,
  readAtMs,
  onRetry,
  retrying = false,
  actions = [],
}: {
  title: string
  error?: unknown
  /** When the list still showing was read; set when it is kept after a failed refresh. */
  readAtMs?: number
  onRetry?: () => void
  retrying?: boolean
  actions?: readonly Action[]
}) {
  const detail = error === undefined ? undefined : describeError(error)
  const stale =
    readAtMs !== undefined && readAtMs > 0
      ? `Showing the list from ${formatDistanceToNowStrict(readAtMs, { addSuffix: true })}.`
      : undefined
  return (
    <Collapsible
      render={
        <div
          role="status"
          data-nav-status=""
          className="flex flex-col px-(--nav-row-pad) text-ink-muted"
        />
      }
    >
      <div className="flex min-h-(--nav-row) items-center gap-(--nav-gap)">
        <span
          aria-hidden
          className="size-1.5 shrink-0 rounded-full bg-error-ink"
        />
        <span className="min-w-0 flex-1 truncate text-ink">{title}</span>
        {onRetry && (
          <button
            type="button"
            data-nav-action=""
            disabled={retrying}
            onClick={onRetry}
            className="rounded-(--nav-radius) px-1.5 text-ink-muted outline-none hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-60"
          >
            {retrying ? 'Retrying' : 'Retry'}
          </button>
        )}
        {actions.map((action) => (
          <button
            key={action.label}
            type="button"
            data-nav-action=""
            aria-label={action.label}
            onClick={action.run}
            className="rounded-(--nav-radius) px-1.5 text-ink-muted outline-none hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
          >
            {action.text}
          </button>
        ))}
        {(detail || stale) && (
          <CollapsibleTrigger
            data-nav-action=""
            aria-label="Details"
            className="flex size-(--nav-disclosure) shrink-0 items-center justify-center rounded-(--nav-radius) outline-none hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
          >
            <Icon.ChevronRight
              aria-hidden
              className="size-3.5 transition-transform duration-(--duration-snap) ease-snap in-data-panel-open:rotate-90"
            />
          </CollapsibleTrigger>
        )}
      </div>
      {(detail || stale) && (
        <CollapsiblePanel>
          <p
            data-nav-meta=""
            className="ps-[calc(0.375rem+var(--nav-gap))] pb-1 break-words select-text"
          >
            {[stale, detail].filter(Boolean).join(' ')}
          </p>
        </CollapsiblePanel>
      )}
    </Collapsible>
  )
}
