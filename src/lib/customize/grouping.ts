// SOURCING: host-drawn grouping contract (customize-contract.md §1). A bundle
// that ships no page of its own supplies `groupChanges(projection, settings)`;
// the host validates what it returns and draws it in the real Review.
import type { CustomizeArtifactBundle } from './contracts'

export const MAX_GROUPS = 500
export const MAX_GROUP_LABEL = 200
export const UNGROUPED_LABEL = 'Not grouped'

export interface ReviewGroup {
  readonly id: string
  readonly label: string
  readonly paths: readonly string[]
}

export type GroupingOutcome =
  | { readonly ok: true; readonly groups: readonly ReviewGroup[] }
  | { readonly ok: false; readonly error: string }

/** A bundle with its own `index.html` renders in a frame; one without is host-drawn. */
export function isHostDrawn(
  bundle: Pick<CustomizeArtifactBundle, 'files'>,
): boolean {
  return !bundle.files['index.html']?.trim()
}

/** Checks a grouping function's output against the paths of its projection. */
export function validateGroups(
  value: unknown,
  paths: ReadonlySet<string>,
): GroupingOutcome {
  const refuse = (error: string) => ({ ok: false, error }) as const
  const raw = (value as { groups?: unknown } | null)?.groups
  if (!Array.isArray(raw)) {
    return refuse('Grouping must return { groups: [...] }.')
  }
  if (raw.length > MAX_GROUPS) {
    return refuse(`Grouping returned more than ${MAX_GROUPS} groups.`)
  }
  const groups: ReviewGroup[] = []
  for (const [index, entry] of raw.entries()) {
    const group = entry as { id?: unknown; label?: unknown; files?: unknown }
    const label = group?.label
    if (typeof label !== 'string' || !label || label.length > MAX_GROUP_LABEL) {
      return refuse(
        `Group ${index} needs a non-empty label of at most ${MAX_GROUP_LABEL} characters.`,
      )
    }
    if (!Array.isArray(group.files)) {
      return refuse(`Group "${label}" needs a files array.`)
    }
    const members = new Set<string>()
    for (const file of group.files as unknown[]) {
      const path =
        typeof file === 'string'
          ? file
          : (file as { path?: unknown } | null)?.path
      if (typeof path !== 'string' || !paths.has(path)) {
        return refuse(
          `Group "${label}" names a file that is not in this review: ${String(path)}`,
        )
      }
      members.add(path)
    }
    groups.push({
      id:
        typeof group.id === 'string' && group.id ? group.id : `group-${index}`,
      label,
      paths: [...members],
    })
  }
  return { ok: true, groups }
}
