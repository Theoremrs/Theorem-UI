// SOURCING: assistant-ui elements/reasoning-effort, pinned at
// d3378677fdbb88b735a4f837a16ad204d07b6155 (MIT). The segmented
// selection is adapted to Theorem's named provider levels. No token budget
// or progress is rendered: this catalog does not supply reasoning budgets.
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'
import { field } from './surfaces'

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
      className={cn(field, 'flex min-w-0 flex-wrap gap-0.5 rounded-lg p-[3px]', className)}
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
              'min-h-8 min-w-fit flex-1 rounded-md px-2 py-1 text-xs font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11',
              active
                ? 'bg-background text-foreground shadow-sm forced-colors:outline'
                : 'text-ink-muted hover:text-ink',
            )}
          >
            {level.label}
          </button>
        )
      })}
    </div>
  )
}
