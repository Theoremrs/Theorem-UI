// SOURCING: none. The spec's AUTO-03 and ART-01: a provider, connector, module,
// grant or live session that something relies on is shown as a dependency with
// its own status. Only a dependency that is known to be there is `available`; a
// read that failed or has not answered is never presented as one that succeeded.

/** How far a dependency is there for the thing that needs it. */
export type DependencyStatus =
  /** Known to be there and usable. */
  | 'available'
  /** There, but something it needs is off, missing or only partly served. */
  | 'partial'
  /** Not there: disabled, unsupported, missing or refused. */
  | 'unavailable'
  /** Not known yet, or the read failed: never counted as available. */
  | 'unknown'

export type Dependency = {
  /** Stable within the list it is in. */
  id: string
  /** What it is, in words: "Module capmod:…", "Background permission". */
  label: string
  status: DependencyStatus
  /** Why it has this status, in plain words. */
  detail?: string
}

export const DEPENDENCY_STATUS_LABEL: Record<DependencyStatus, string> = {
  available: 'Available',
  partial: 'Partly available',
  unavailable: 'Unavailable',
  unknown: 'Not known',
}

const RANK: Record<DependencyStatus, number> = {
  available: 0,
  unknown: 1,
  partial: 2,
  unavailable: 3,
}

/**
 * What a set of dependencies adds up to: the worst of them. Anything unknown
 * keeps the whole from reading as available; an empty set is available.
 */
export function overallStatus(
  dependencies: readonly Dependency[],
): DependencyStatus {
  let worst: DependencyStatus = 'available'
  for (const one of dependencies)
    if (RANK[one.status] > RANK[worst]) worst = one.status
  // Something unknown beside something missing is still missing; unknown
  // alone is partial knowledge, said as such.
  return worst
}

/** A sentence for the whole set: never "ready" while any part is not known to be. */
export function describeDependencies(
  dependencies: readonly Dependency[],
): string {
  if (!dependencies.length) return 'It depends on nothing outside itself.'
  const status = overallStatus(dependencies)
  const blocked = dependencies.filter((one) => one.status !== 'available')
  if (status === 'available') return 'Everything it depends on is available.'
  const names = blocked.map((one) => one.label).join(', ')
  switch (status) {
    case 'unknown':
      return `Not yet known whether ${names} ${blocked.length === 1 ? 'is' : 'are'} available.`
    case 'partial':
      return `Partly available: ${names}.`
    default:
      return `Unavailable: ${names}.`
  }
}

/**
 * The owner's dependencies with what the client declares for itself (an
 * App's live session). The owner's entry wins where both name one id; the
 * owner's come first, in the owner's order.
 */
export function mergeDependencies(
  owner: readonly Dependency[],
  declared: readonly Dependency[],
): Dependency[] {
  const named = new Set(owner.map((one) => one.id))
  return [...owner, ...declared.filter((one) => !named.has(one.id))]
}
