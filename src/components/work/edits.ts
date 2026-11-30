// SOURCING: none — pure logic over the work contract: what a quick edit offers for a field, what the chosen items already hold, the patch a choice means, and how a choice over several items becomes Work's bulk selections (lib/views/selection's ViewSelection onto the SDK's WorkBulkSelection) and reads back
import { TheoremError } from '@theoremharness/sdk'
import type { ViewSelection } from '@/lib/views/selection'
import { PRIORITIES, PRIORITY_LABEL } from './grouping'
import type {
  WorkBulkAnswer,
  WorkBulkPatch,
  WorkBulkSelection,
  WorkFacets,
  WorkItem,
  WorkItemPatch,
  WorkPriority,
} from './contract'

/** The fields a quick edit changes, in the order the menus list them. */
export type EditField =
  | 'status'
  | 'priority'
  | 'assignee'
  | 'label'
  | 'project'
  | 'milestone'

export const EDIT_LABEL: Record<EditField, string> = {
  status: 'Status',
  priority: 'Priority',
  assignee: 'Assignee',
  label: 'Labels',
  project: 'Project',
  milestone: 'Milestone',
}

/** Assignees and labels hold several values; the rest hold one. */
export const isMultiple = (field: EditField) =>
  field === 'assignee' || field === 'label'

export const canClear = (field: EditField) =>
  field === 'project' || field === 'milestone'

export type Option = { value: string; label: string }

/** What a field offers to pick from. A milestone is offered within the project, when there is one. */
export function optionsFor(
  field: EditField,
  facets: WorkFacets | undefined,
  projectId?: string,
): Option[] {
  switch (field) {
    case 'status':
      return (facets?.statuses ?? []).map((s) => ({ value: s.id, label: s.name }))
    case 'priority':
      return PRIORITIES.map((p) => ({
        value: String(p),
        label: PRIORITY_LABEL[p],
      }))
    case 'assignee':
      return (facets?.assignees ?? []).map((a) => ({
        value: a.id,
        label: a.name ?? a.login ?? a.id,
      }))
    case 'label':
      return (facets?.labels ?? []).map((l) => ({ value: l.id, label: l.name }))
    case 'project':
      return (facets?.projects ?? []).map((p) => ({
        value: p.id,
        label: p.name,
      }))
    case 'milestone':
      return (facets?.milestones ?? [])
        .filter((m) => !projectId || m.projectId === projectId)
        .map((m) => ({ value: m.id, label: m.name }))
  }
}

/** The values one item holds for a field. */
export function heldBy(item: WorkItem, field: EditField): string[] {
  switch (field) {
    case 'status':
      return [item.status.id]
    case 'priority':
      return [String(item.priority)]
    case 'assignee':
      return item.assignees.map((a) => a.id)
    case 'label':
      return item.labels.map((l) => l.id)
    case 'project':
      return item.projectId ? [item.projectId] : []
    case 'milestone':
      return item.milestoneId ? [item.milestoneId] : []
  }
}

/** The values every one of `items` holds, which a picker shows as chosen. */
export function sharedBy(items: WorkItem[], field: EditField): string[] {
  const [first, ...rest] = items
  if (!first) return []
  return heldBy(first, field).filter((value) =>
    rest.every((item) => heldBy(item, field).includes(value)),
  )
}

/**
 * The patch for choosing `value` on one item. A single-valued field takes it
 * (`null` clears a project or milestone); a multi-valued one adds it, or
 * removes it when `add` is false.
 */
export function patchFor(
  field: EditField,
  item: WorkItem,
  value: string | null,
  add = true,
): WorkItemPatch | undefined {
  switch (field) {
    case 'status':
      return value ? { statusId: value } : undefined
    case 'priority':
      return value === null ? undefined : { priority: Number(value) as WorkPriority }
    case 'project':
      return { projectId: value }
    case 'milestone':
      return { milestoneId: value }
    case 'assignee':
    case 'label': {
      if (!value) return undefined
      const held = heldBy(item, field)
      const next = add
        ? held.includes(value)
          ? held
          : [...held, value]
        : held.filter((v) => v !== value)
      return field === 'assignee' ? { assignees: next } : { labels: next }
    }
  }
}

/**
 * Choosing a multi-valued option on several items: if every item has it the
 * choice removes it from all, else it adds it to all. One item toggles.
 */
export const addsOnToggle = (
  items: WorkItem[],
  field: EditField,
  value: string,
) => !sharedBy(items, field).includes(value)

// Bulk

/** One bulk request: a patch and the items it applies to. */
export type BulkGroup = { patch: WorkBulkPatch; items: WorkItem[] }

/**
 * A choice over several items as bulk requests. A bulk edit makes one change
 * to its whole selection, so the items whose patch is the same share one: a
 * single-valued field is always one request; adding or removing a label or
 * an assignee gives each distinct resulting set its own.
 */
export function bulkGroups(
  items: WorkItem[],
  field: EditField,
  value: string | null,
): BulkGroup[] {
  const add = value ? addsOnToggle(items, field, value) : true
  const groups = new Map<string, BulkGroup>()
  for (const item of items) {
    const patch = patchFor(field, item, value, add)
    if (!patch) continue
    const key = JSON.stringify(patch)
    const group = groups.get(key)
    if (group) group.items.push(item)
    else groups.set(key, { patch, items: [item] })
  }
  return [...groups.values()]
}

/**
 * A selection as Work's bulk route takes it. Picked ids are exactly those
 * items, each at the revision `revisionOf` read, so an item that moved on is
 * refused rather than overwritten. Every match of a saved view is the view
 * at its revision, with the count the person confirmed as `expectedCount`.
 */
export function bulkSelectionOf(
  selection: ViewSelection,
  revisionOf: (itemId: string) => string | undefined = () => undefined,
): { selection: WorkBulkSelection; expectedCount?: number } {
  if (selection.kind === 'ids')
    return {
      selection: {
        kind: 'items',
        items: selection.ids.map((id) => {
          const revision = revisionOf(id)
          return revision ? { id, revision } : { id }
        }),
      },
    }
  return {
    selection: {
      kind: 'view',
      viewId: selection.viewId,
      viewRevision: String(selection.revision),
    },
    ...(selection.total !== undefined && { expectedCount: selection.total }),
  }
}

/** Work's refusal of a view or filter selection that no longer matches the confirmed count. */
export const SELECTION_CHANGED = 'work_bulk_selection_changed'

/**
 * What a refused bulk edit says. A selection that changed since it was
 * confirmed changed nothing, and the person is asked to look again; anything
 * else is the refusal as it came.
 */
export function bulkRefusal(error: unknown): unknown {
  if (!(error instanceof TheoremError) || error.statusCode !== 409) return error
  const body = error.body as { code?: unknown; detail?: unknown } | undefined
  if (body?.code !== SELECTION_CHANGED) return error
  const detail =
    typeof body.detail === 'string' && body.detail.trim()
      ? ` (${body.detail.trim()})`
      : ''
  return new Error(
    `Nothing was changed: the selection no longer matches the number of items you confirmed${detail}. Check it and apply again.`,
  )
}

const itemCount = (count: number) => `${count} ${count === 1 ? 'item' : 'items'}`

/** What a bulk edit that ran left undone, in one sentence; nothing when every item changed. */
export function bulkShortfall(answer: WorkBulkAnswer): string | undefined {
  const failed = answer.results.filter((one) => one.outcome === 'failed')
  if (!failed.length) return undefined
  const reasons = [
    ...new Set(failed.map((one) => one.detail ?? one.code).filter(Boolean)),
  ]
  return `${itemCount(failed.length)} of ${Number(answer.matched)} not changed${reasons.length ? `: ${reasons.join('; ')}` : ''}.`
}
