// SOURCING: Twenty UI's DetailsRow (packages/twenty-ui/src/components/data-display/DetailsRow, MIT), ported: a label of a set width (at most 40% of the row) with an optional start icon, the value beside it wrapping as it needs, an optional action at the end, 24 px line, 4 px gaps; re-expressed with Tailwind classes over Theorem's tokens. Base UI's useRender is replaced by a plain div inside the caller's dl.
//
// Ported from twenty-ui at commit f0215aa82385773aac1f1de9bf6d0565d2572192.
// Copyright (c) 2023-present Twenty.com, PBC. MIT License; the full text is
// in ./LICENSE-twenty.md.
import type { ReactNode } from 'react'

export function DetailsRow({
  label,
  children,
  startIcon,
  action,
}: {
  label: string
  children: ReactNode
  startIcon?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="flex min-w-0 items-start gap-1 text-[13px] leading-6 text-ink">
      <dt className="flex w-28 max-w-[40%] min-w-0 shrink-0 items-start gap-1 text-ink-muted">
        {startIcon && (
          <span
            aria-hidden
            className="flex min-h-6 shrink-0 items-center [&>svg]:size-3.5"
          >
            {startIcon}
          </span>
        )}
        <span className="min-w-0 wrap-anywhere">{label}</span>
      </dt>
      <dd className="m-0 flex min-w-0 flex-1 items-start gap-1">
        <div className="flex min-h-6 min-w-0 flex-1 flex-wrap items-center gap-1 wrap-anywhere">
          {children}
        </div>
        {action && (
          <div className="flex min-h-6 shrink-0 items-center gap-1">
            {action}
          </div>
        )}
      </dd>
    </div>
  )
}
