import type { TheoremContextReference } from '@theoremharness/sdk'
import type { AppProblem } from '../blocks/app-source'
import type { AppSelection } from '../blocks/sandbox/protocol'
import { namesView } from '../blocks/sandbox/view-selection'
import type { AppSnapshot } from './apps'

export const APP_PENDING_CONTEXT_MESSAGE =
  'Save the App changes before asking about them. If saving failed, choose Retry save, then select the content again.'

export type AppSelectionContext = {
  selection: AppSelection
  source: string
  revision: AppSnapshot['revision']
  /** The open view it was made in (running-apps.ts), for an operation meant for that view. */
  viewId?: string
}

export function captureAppSelection(
  source: string,
  snapshot: AppSnapshot | null,
  selection: AppSelection,
  viewId?: string,
): AppSelectionContext | undefined {
  if (!snapshot || snapshot.pendingState || snapshot.html !== source)
    return undefined
  return {
    source,
    revision: snapshot.revision,
    selection,
    ...(viewId && { viewId }),
  }
}

export function selectionForSource(
  snapshot: AppSnapshot,
  selected?: AppSelectionContext,
) {
  return selected?.source === snapshot.html && says(selected.selection)
    ? selected
    : undefined
}

/**
 * Whether a selection names anything: text, a row, a field, an entity, a
 * notebook cell, a place in the source, or what a view the DOM cannot see
 * named by ids or state. A label on its own names nothing.
 */
export const says = (selection: AppSelection) =>
  Boolean(
    selection.text ||
    selection.rowId ||
    selection.field ||
    selection.entityId ||
    selection.cellId ||
    selection.source ||
    namesView(selection),
  )

/**
 * A precise position in a notebook revision, as theorem-surface-contracts'
 * ArtifactLocator names one. The backend resolves an explicit locator
 * strictly and refuses the turn when it names nothing in the revision.
 */
type NotebookCellLocator = { kind: 'notebook_cell'; cellId: string }

/** The most a reference may be, in bytes; the backend refuses the turn over a larger one. */
export const MAX_REFERENCE_BYTES = 8192

const sizeOf = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value)).length

/** The reference to one App revision, with the selection made in it. */
function revisionReference(
  app: { documentId: string; title: string },
  position: number | string | bigint,
  selection: (AppSelection & { locator?: NotebookCellLocator }) | undefined,
  label: string,
  viewId?: string,
): TheoremContextReference {
  const named =
    selection?.entityLabel ||
    selection?.text.slice(0, 60) ||
    (selection?.cellId && `cell ${selection.cellId}`) ||
    // `Table.tsx:21:13` is named by its file and line.
    selection?.source?.replace(/:\d+$/, '') ||
    (selection?.ids?.length ? `${selection.ids.length} selected` : undefined)
  const naming = (excerpt?: Record<string, unknown>): TheoremContextReference => ({
    label: named ? `${label}: ${named}` : label,
    location: {
      resource: {
        kind: 'graph-object',
        objectId: app.documentId,
        objectType: 'theorem.app',
      },
      revision: String(position),
    },
    excerpt: excerpt && JSON.stringify(excerpt),
  })
  if (!selection) return naming()
  const view = viewId && { view: { viewId } }
  // A selection of more records than a reference holds says how many are left
  // out, so what was chosen is not mistaken for all that was chosen.
  let ids = selection.ids
  const said = () => {
    const omitted = (selection.ids?.length ?? 0) - (ids?.length ?? 0)
    return naming({
      selection: { ...selection, ...(ids && { ids }) },
      ...(omitted > 0 && { idsOmitted: omitted }),
      ...view,
    })
  }
  let reference = said()
  while (ids?.length && sizeOf(reference) > MAX_REFERENCE_BYTES) {
    ids = ids.slice(0, Math.floor(ids.length / 2))
    reference = said()
  }
  if (sizeOf(reference) > MAX_REFERENCE_BYTES)
    throw new Error(
      'This selection is too large to ask about. Select less of it and ask again.',
    )
  return reference
}

/**
 * A reference to a revision a message pinned, as shown outside its live
 * document. It names that revision, so the next turn reads what the person
 * saw rather than whatever the App holds now.
 */
export function pinnedAppReference(
  app: {
    documentId: string
    title: string
    position: number | string | bigint
  },
  selection?: AppSelection,
  viewId?: string,
): TheoremContextReference {
  return revisionReference(
    app,
    app.position,
    selection && says(selection) ? selection : undefined,
    `${app.title} (revision ${String(app.position)})`,
    viewId,
  )
}

export function appContextReference(
  snapshot: AppSnapshot,
  selected?: AppSelectionContext,
): TheoremContextReference {
  if (snapshot.pendingState) throw new Error(APP_PENDING_CONTEXT_MESSAGE)
  const context = selectionForSource(snapshot, selected)
  return revisionReference(
    snapshot,
    (context?.revision ?? snapshot.revision).position,
    context?.selection,
    snapshot.title,
    context?.viewId,
  )
}

/**
 * A reference to one revision of a notebook artifact, with the cell, plotted
 * point or entity selected in it, so the next turn reads what the person
 * pointed at in the revision they saw. A notebook is an App document, so the
 * reference is the App's. The backend derives an entity or row locator from
 * the selection itself; a bare cell gets an explicit `notebook_cell` locator,
 * but only for a cell this revision is known to have (`cellIds`), since the
 * backend refuses the turn over one it does not.
 */
export function notebookReference(
  notebook: {
    documentId: string
    position: number | string | bigint
    title: string
    cellIds: ReadonlyArray<string>
  },
  selection?: AppSelection,
  viewId?: string,
): TheoremContextReference {
  const selected = selection && says(selection) ? selection : undefined
  const cell =
    selected?.cellId &&
    !selected.entityId &&
    !selected.rowId &&
    notebook.cellIds.includes(selected.cellId)
      ? selected.cellId
      : undefined
  return revisionReference(
    notebook,
    notebook.position,
    cell
      ? { ...selected!, locator: { kind: 'notebook_cell', cellId: cell } }
      : selected,
    notebook.title,
    viewId,
  )
}

/** The room a repair's problems may take: a reference is refused past 8192 bytes. */
const MAX_REPAIR_BYTES = 6000
const MAX_PROBLEM_MESSAGE = 400

/**
 * "Ask to fix": the App revision that has problems, with what they are and
 * where, so the next turn repairs that revision's source. As many problems as
 * fit are sent, and the number left out.
 */
export function appRepairReference(
  snapshot: AppSnapshot,
  problems: ReadonlyArray<AppProblem>,
): TheoremContextReference {
  if (snapshot.pendingState) throw new Error(APP_PENDING_CONTEXT_MESSAGE)
  const sent: Array<AppProblem> = []
  let bytes = 0
  for (const problem of problems) {
    const clipped = {
      ...problem,
      message: problem.message.slice(0, MAX_PROBLEM_MESSAGE),
    }
    bytes += new TextEncoder().encode(JSON.stringify(clipped)).length + 1
    if (bytes > MAX_REPAIR_BYTES) break
    sent.push(clipped)
  }
  const omitted = problems.length - sent.length
  return {
    label: `${snapshot.title}: fix ${problems.length === 1 ? '1 problem' : `${problems.length} problems`}`,
    location: {
      resource: {
        kind: 'graph-object',
        objectId: snapshot.documentId,
        objectType: 'theorem.app',
      },
      revision: String(snapshot.revision.position),
    },
    excerpt: JSON.stringify({
      repair: { problems: sent, ...(omitted > 0 && { omitted }) },
    }),
  }
}
