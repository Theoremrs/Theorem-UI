// SOURCING: installed Coss UI Base UI Select (`@/components/coss/select`), replacing
// raw browser `<select>` elements in appearance customization surfaces so every popup
// inherits CDF scope styling and never leaks hidden native `<option role="option">` nodes.

import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from '@/components/coss/select'
import { cn } from '@/lib/utils'

export type AppearanceSelectOption = {
  value: string
  label: string
}

export function AppearanceSelect({
  ariaLabel,
  value,
  onValueChange,
  options,
  className,
}: {
  ariaLabel: string
  value: string
  onValueChange: (value: string) => void
  options: readonly AppearanceSelectOption[]
  className?: string
}) {
  return (
    <Select
      items={options as AppearanceSelectOption[]}
      value={value}
      onValueChange={(next) => {
        if (next !== null) onValueChange(next)
      }}
    >
      <SelectTrigger
        aria-label={ariaLabel}
        data-value={value}
        size="sm"
        data-appearance-recipe="ui.label"
        className={cn(
          'w-auto min-w-28 max-w-full min-h-[max(1.875rem,var(--appearance-control-min))] text-xs',
          className,
        )}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectPopup>
        {options.map((opt) => (
          <SelectItem
            key={opt.value}
            value={opt.value}
            data-appearance-recipe="ui.label"
          >
            {opt.label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  )
}
