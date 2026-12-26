// SOURCING: the record property row (./record-fields): a quiet mark saying where a value came from, in the words of the belief badges (./belief-model EPISTEMIC_BADGE_META); lucide-react marks
import { Info } from 'lucide-react'
import type { EpistemicBadge } from '@/lib/theorem/memory'
import { cn } from '@/lib/utils'
import { EPISTEMIC_BADGE_META } from './belief-model'

export function BeliefMark({
  label,
  badge,
  onOpen,
  className,
}: {
  /** The field's label. */
  label: string
  badge: EpistemicBadge
  onOpen: () => void
  className?: string
}) {
  const words = EPISTEMIC_BADGE_META[badge].label
  return (
    <button
      type="button"
      aria-label={`Where ${label} came from: ${words}`}
      onClick={(event) => {
        event.stopPropagation()
        onOpen()
      }}
      className={cn(
        'flex shrink-0 items-center gap-1 rounded-sm px-1 text-[11px] text-ink-muted outline-none hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus',
        className,
      )}
    >
      <Info aria-hidden className="size-3" />
      <span aria-hidden className="max-w-24 truncate">
        {words}
      </span>
    </button>
  )
}
