// SOURCING: coss Origin comp-373 dropdown pattern (https://coss.com/origin/r/comp-373.json)
// composed directly over Theorem's vendored coss Menu primitives (@/components/coss/menu),
// Button (@/components/ui/button), and lucide-react ChevronDownIcon. Shared single-select
// dropdown surface for toolbars, panels, and forms across Theorem.
import { ChevronDownIcon } from 'lucide-react'
import { Fragment } from 'react'
import type { ReactNode } from 'react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/coss/menu'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export interface DropdownSelectOption<T extends string = string> {
  readonly value: T
  readonly label: ReactNode
  readonly triggerLabel?: ReactNode
  readonly shortcut?: string
  readonly disabled?: boolean
}

export interface DropdownSelectGroup<T extends string = string> {
  readonly id?: string
  readonly label?: ReactNode
  readonly options: ReadonlyArray<DropdownSelectOption<T>>
}

export interface DropdownSelectProps<T extends string = string> {
  value: T
  onValueChange: (value: T) => void
  options?: ReadonlyArray<DropdownSelectOption<T>>
  groups?: ReadonlyArray<DropdownSelectGroup<T>>
  ariaLabel?: string
  title?: string
  placeholder?: ReactNode
  triggerLabel?: ReactNode
  variant?: 'outline' | 'ghost' | 'secondary'
  size?: 'xs' | 'sm' | 'default'
  align?: 'start' | 'center' | 'end'
  side?: 'top' | 'bottom' | 'left' | 'right'
  sideOffset?: number
  disabled?: boolean
  className?: string
  contentClassName?: string
  itemClassName?: string
}

function findOption<T extends string>(
  value: T,
  options?: ReadonlyArray<DropdownSelectOption<T>>,
  groups?: ReadonlyArray<DropdownSelectGroup<T>>,
): DropdownSelectOption<T> | undefined {
  const fromFlat = options?.find((option) => option.value === value)
  if (fromFlat) return fromFlat
  if (!groups) return undefined
  for (const group of groups) {
    const match = group.options.find((option) => option.value === value)
    if (match) return match
  }
  return undefined
}

export function DropdownSelect<T extends string = string>({
  value,
  onValueChange,
  options,
  groups,
  ariaLabel,
  title,
  placeholder,
  triggerLabel,
  variant = 'outline',
  size = 'sm',
  align = 'start',
  side = 'bottom',
  sideOffset = 4,
  disabled,
  className,
  contentClassName,
  itemClassName,
}: DropdownSelectProps<T>) {
  const selected = findOption(value, options, groups)
  const resolvedTriggerLabel =
    triggerLabel ??
    selected?.triggerLabel ??
    selected?.label ??
    placeholder ??
    value

  const normalizedGroups: ReadonlyArray<DropdownSelectGroup<T>> =
    groups ?? (options ? [{ options }] : [])

  const chevronClass =
    size === 'xs'
      ? '-me-0.5 size-3.5 shrink-0 opacity-60'
      : size === 'sm'
        ? '-me-0.5 size-3.5 shrink-0 opacity-60'
        : '-me-1 size-4 shrink-0 opacity-60'

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        render={
          <Button
            type="button"
            variant={variant}
            size={size}
            aria-label={ariaLabel}
            title={title}
            data-dropdown-select-trigger=""
            data-value={value}
            className={cn(
              'min-w-0 justify-between font-medium tracking-normal',
              variant === 'outline' &&
                'border-line/80 bg-transparent text-ink hover:bg-hover hover:text-ink aria-expanded:bg-hover aria-expanded:text-ink dark:border-line/70 dark:bg-transparent dark:hover:bg-hover',
              className,
            )}
          />
        }
      >
        <span className="min-w-0 truncate">{resolvedTriggerLabel}</span>
        <ChevronDownIcon
          aria-hidden="true"
          className={chevronClass}
          strokeWidth={1.75}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        side={side}
        sideOffset={sideOffset}
        data-dropdown-select-content=""
        className={cn('min-w-36 tracking-normal', contentClassName)}
      >
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(nextValue) => {
            if (typeof nextValue === 'string') {
              onValueChange(nextValue as T)
            }
          }}
        >
          {normalizedGroups.map((group, groupIndex) => (
            <Fragment key={group.id ?? `group-${groupIndex}`}>
              {groupIndex > 0 && <DropdownMenuSeparator />}
              <DropdownMenuGroup>
                {group.label && (
                  <DropdownMenuLabel>{group.label}</DropdownMenuLabel>
                )}
                {group.options.map((option) => (
                  <DropdownMenuRadioItem
                    key={option.value}
                    value={option.value}
                    disabled={option.disabled}
                    // Base UI keeps a radio item's menu open; picking one
                    // option is all this control is for.
                    closeOnClick
                    className={cn(
                      'text-xs sm:text-xs',
                      itemClassName,
                    )}
                  >
                    <span className="flex min-w-0 items-center justify-between gap-2">
                      <span className="min-w-0 truncate">{option.label}</span>
                      {option.shortcut && (
                        <DropdownMenuShortcut>
                          {option.shortcut}
                        </DropdownMenuShortcut>
                      )}
                    </span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuGroup>
            </Fragment>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
