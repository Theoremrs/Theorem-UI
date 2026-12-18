// SOURCING: translated from pingdotgg/t3code@faa1e25734893046e25bd2838e74dbc9857e4075
// apps/web/src/components/chat/DiffStatLabel.tsx (MIT License, Copyright (c) 2026 T3 Tools Inc.;
// see docs/plans/theorem-code-1.0/LICENSE-T3CODE and LEDGER.md row C02).
// Re-expressed in Theorem palette tokens with non-color +/- signs and screen-reader summary.
import { memo } from 'react'
import { cn } from '@/lib/utils'

export function formatCompactDiffCount(value: number): string {
  if (value < 1000) return String(value)
  if (value < 999_500) {
    const k = value / 1000
    return `${k < 10 ? k.toFixed(1).replace(/\.0$/, '') : Math.round(k)}k`
  }
  if (value < 999_500_000) {
    const m = value / 1_000_000
    return `${m < 10 ? m.toFixed(1).replace(/\.0$/, '') : Math.round(m)}m`
  }
  const b = value / 1_000_000_000
  return `${b < 10 ? b.toFixed(1).replace(/\.0$/, '') : Math.round(b)}b`
}

export const DiffStatLabel = memo(function DiffStatLabel({
  additions,
  deletions,
  className,
  layout = 'aligned',
}: {
  additions: number
  deletions: number
  className?: string
  layout?: 'aligned' | 'inline'
}) {
  const label = `${additions} ${additions === 1 ? 'addition' : 'additions'}, ${deletions} ${deletions === 1 ? 'deletion' : 'deletions'}`
  return (
    <span
      role="group"
      aria-label={label}
      className={cn(
        layout === 'inline'
          ? 'inline-flex items-center gap-1 align-middle tabular-nums'
          : 'inline-grid grid-cols-[4ch_4ch] gap-2 text-right align-middle tabular-nums',
        className,
      )}
    >
      <span aria-hidden="true" className="font-mono text-teal-ink">
        +{formatCompactDiffCount(additions)}
      </span>
      <span aria-hidden="true" className="font-mono text-error-ink">
        -{formatCompactDiffCount(deletions)}
      </span>
    </span>
  )
})
