// SOURCING: SPEC §1 starting choices table — reusable in Settings -> Sources and CRM first-run onboarding
import { CheckCircle2, Code2, FolderInput, Sparkles } from 'lucide-react'
import type { StartingPreset } from '@/lib/theorem/memory'
import { cn } from '@/lib/utils'
import { STARTING_CHOICES } from './model'

const CHOICE_ICON = {
  coding_history: Code2,
  full_history: FolderInput,
  start_fresh: Sparkles,
} as const

export function StartingChoices({
  selected,
  onSelect,
}: {
  /** Absent where picking one leaves the page, so none is current. */
  selected?: StartingPreset
  onSelect: (preset: StartingPreset) => void
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Choose how to bring information in"
      className="grid gap-2.5 sm:grid-cols-3"
    >
      {STARTING_CHOICES.map((choice) => {
        const IconMark = CHOICE_ICON[choice.preset]
        const active = selected === choice.preset
        return (
          <button
            key={choice.preset}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onSelect(choice.preset)}
            className={cn(
              'flex flex-col gap-2 rounded-lg border p-3 text-start transition-colors outline-none focus-visible:outline-2 focus-visible:outline-focus',
              active
                ? 'border-focus bg-raised'
                : 'border-separator bg-background hover:bg-hover',
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-sm font-medium text-ink">
                <IconMark aria-hidden className="size-4 text-ink-muted" />
                {choice.title}
              </span>
              {active && (
                <CheckCircle2
                  aria-hidden
                  className="size-4 shrink-0 text-ink"
                />
              )}
            </div>
            <p className="text-xs leading-5 text-ink-muted">
              <span className="font-medium text-ink">Permits: </span>
              {choice.permits}
            </p>
            <p className="text-xs leading-5 text-ink-muted">
              <span className="font-medium text-ink">Leaves out: </span>
              {choice.leavesOut}
            </p>
          </button>
        )
      })}
    </div>
  )
}
