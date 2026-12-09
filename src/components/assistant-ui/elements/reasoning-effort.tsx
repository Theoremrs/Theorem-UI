// SOURCING: assistant-ui elements/reasoning-effort, pinned at
// d3378677fdbb88b735a4f837a16ad204d07b6155 (MIT). Adapted to a docked
// T3-style list of Theorem's named provider levels. No token budget
// or progress is rendered: this catalog does not supply reasoning budgets.
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'
import { Icon } from '@/components/icons'

export interface EffortLevel {
  key: string
  label: string
}

export function ReasoningEffort({
  levels,
  selectedKey,
  onSelect,
  className,
  ...props
}: Omit<ComponentProps<'div'>, 'children' | 'onSelect'> & {
  levels: readonly EffortLevel[]
  selectedKey?: string | undefined
  onSelect: (key: string) => void
}) {
  return (
    <div
      {...props}
      role="group"
      aria-label="Available reasoning effort levels"
      data-slot="reasoning-effort"
      className={cn('flex min-w-0 flex-col gap-0.5', className)}
    >
      {levels.map((level) => {
        const active = level.key === selectedKey
        return (
          <button
            key={level.key}
            type="button"
            aria-pressed={active}
            data-effort-level={level.key}
            onClick={() => onSelect(level.key)}
            className={cn(
              'flex min-h-9 w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-start text-sm outline-none transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11',
              active
                ? 'text-ink font-medium forced-colors:outline'
                : 'text-ink-muted hover:text-ink',
            )}
          >
            <span>{level.label}</span>
            {active && <Icon.Check aria-hidden className="size-3.5 shrink-0" />}
          </button>
        )
      })}
    </div>
  )
}
