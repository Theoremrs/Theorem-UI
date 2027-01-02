// SOURCING: SPEC §1 starting choices table — the first card of the Sources onboarding and of the records' first run
import { CheckCircle2, Code2, FolderInput, Sparkles } from 'lucide-react'
import {
  RadioGroupPrimitive,
  RadioPrimitive,
} from '@/components/coss/radio-group'
import type { StartingPreset } from '@/lib/theorem/memory'
import { cn } from '@/lib/utils'
import { STARTING_CHOICES } from './model'

const CHOICE_ICON = {
  coding_history: Code2,
  full_history: FolderInput,
  start_fresh: Sparkles,
} as const

const CHOICE =
  'flex flex-col gap-1 rounded-md px-2 py-2 text-start transition-colors outline-none focus-visible:outline-2 focus-visible:outline-focus'

function ChoiceBody({
  choice,
  active,
}: {
  choice: (typeof STARTING_CHOICES)[number]
  active: boolean
}) {
  const IconMark = CHOICE_ICON[choice.preset]
  return (
    <>
      <span className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-sm font-medium text-ink">
          <IconMark aria-hidden className="size-4 text-ink-muted" />
          {choice.title}
        </span>
        {active && (
          <CheckCircle2 aria-hidden className="size-4 shrink-0 text-ink" />
        )}
      </span>
      {/* Only the choice made says what it covers. */}
      {active && (
        <span className="flex flex-col text-xs leading-5 text-ink-muted">
          <span>
            <span className="font-medium text-ink">Permits: </span>
            {choice.permits}
          </span>
          <span>
            <span className="font-medium text-ink">Leaves out: </span>
            {choice.leavesOut}
          </span>
        </span>
      )}
    </>
  )
}

const LABEL = 'Choose how to bring information in'

export function StartingChoices({
  selected,
  onSelect,
}: {
  /** Absent where picking one leaves the page, so none is current. */
  selected?: StartingPreset
  onSelect: (preset: StartingPreset) => void
}) {
  // Where picking leaves the page, arrowing through must not: plain buttons.
  if (!selected)
    return (
      <div role="group" aria-label={LABEL} className="flex flex-col gap-1">
        {STARTING_CHOICES.map((choice) => (
          <button
            key={choice.preset}
            type="button"
            onClick={() => onSelect(choice.preset)}
            className={cn(CHOICE, 'hover:bg-hover')}
          >
            <ChoiceBody choice={choice} active={false} />
          </button>
        ))}
      </div>
    )
  return (
    <RadioGroupPrimitive
      aria-label={LABEL}
      value={selected}
      onValueChange={(next) => onSelect(next as StartingPreset)}
      className="flex flex-col gap-1"
    >
      {STARTING_CHOICES.map((choice) => {
        const active = selected === choice.preset
        return (
          <RadioPrimitive.Root
            key={choice.preset}
            value={choice.preset}
            nativeButton
            render={<button type="button" />}
            className={cn(CHOICE, active ? 'bg-selected' : 'hover:bg-hover')}
          >
            <ChoiceBody choice={choice} active={active} />
          </RadioPrimitive.Root>
        )
      })}
    </RadioGroupPrimitive>
  )
}
