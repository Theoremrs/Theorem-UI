// SOURCING: the platform's own <select> and <input type="date"> (labelled, keyboard and screen-reader complete, and nothing to mount in a test), dressed with the app's input tokens as ui/input is; the pickers of the filter builder and the view options. NP-QUERY-01, NP-QUERY-07
import type { ReactNode, SelectHTMLAttributes } from 'react'
import { cn } from '@/lib/utils'

const field =
  'h-8 min-w-0 rounded-md border border-separator bg-transparent px-2 text-sm text-ink outline-hidden focus-visible:outline-2 focus-visible:outline-focus'

export function Pick({
  label,
  value,
  onChange,
  children,
  className,
  ...rest
}: {
  label: string
  value: string
  onChange: (value: string) => void
  children: ReactNode
} & Omit<
  SelectHTMLAttributes<HTMLSelectElement>,
  'value' | 'onChange' | 'aria-label'
>) {
  return (
    <select
      {...rest}
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className={cn(field, className)}
    >
      {children}
    </select>
  )
}

export const textField = field
