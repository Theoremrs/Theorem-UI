// SOURCING: lib/dependencies (the dependency model and its words) and the coss Badge. One list for
// every surface that shows what something relies on: a rule's action, module and grant (AUTO-03),
// an artifact's live session (ART-01). A dependency not known to be there never shows as available.
import { Badge } from '@/components/coss/badge'
import {
  DEPENDENCY_STATUS_LABEL,
  describeDependencies,
} from '@/lib/dependencies/dependency'
import type {
  Dependency,
  DependencyStatus,
} from '@/lib/dependencies/dependency'

const VARIANT: Record<
  DependencyStatus,
  'success' | 'warning' | 'error' | 'outline'
> = {
  available: 'success',
  partial: 'warning',
  unavailable: 'error',
  unknown: 'outline',
}

export function DependencyList({
  dependencies,
  label = 'Depends on',
}: {
  dependencies: readonly Dependency[]
  label?: string
}) {
  return (
    <section aria-label={label} className="flex flex-col gap-1 text-xs">
      <p className="text-ink-muted">{describeDependencies(dependencies)}</p>
      {dependencies.length > 0 && (
        <ul className="flex flex-col gap-0.5">
          {dependencies.map((one) => (
            <li
              key={one.id}
              aria-label={`${one.label}: ${DEPENDENCY_STATUS_LABEL[one.status]}`}
              className="flex flex-wrap items-center gap-1.5"
            >
              <Badge variant={VARIANT[one.status]}>
                {DEPENDENCY_STATUS_LABEL[one.status]}
              </Badge>
              <span className="text-ink">{one.label}</span>
              {one.detail && (
                <span className="text-ink-muted">{one.detail}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
