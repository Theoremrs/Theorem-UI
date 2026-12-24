// SOURCING: none: what counts as a view naming its own selection
// (`theorem.select`). The page's bridge and the reference a question carries
// both hold to this one reading of it.

/** What a view named of its own selection: the records chosen and the view's state. */
export interface NamedSelection {
  ids?: ReadonlyArray<string>
  state?: Readonly<Record<string, unknown>>
}

export const MAX_SELECTION_IDS = 200
export const MAX_SELECTION_ID = 200
/** The most bytes a view's selection state may be, as JSON, so a reference to it stays small. */
export const MAX_SELECTION_STATE = 4096

const bytes = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value)).length

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Why `ids` and `state` cannot be a selection, or undefined when they can.
 * An id is never shortened: a shortened id names another record.
 */
export function selectionProblem({
  ids,
  state,
}: NamedSelection): string | undefined {
  if (ids !== undefined) {
    if (!Array.isArray(ids) || ids.length > MAX_SELECTION_IDS)
      return `A selection names at most ${MAX_SELECTION_IDS} ids, as a list.`
    if (ids.some((id) => typeof id !== 'string' || !id.trim()))
      return 'A selection has an id that is empty or is not text.'
    if (ids.some((id) => id.length > MAX_SELECTION_ID))
      return `A selection's id is at most ${MAX_SELECTION_ID} characters.`
  }
  if (state !== undefined) {
    if (!isRecord(state)) return "A selection's state is an object."
    if (bytes(state) > MAX_SELECTION_STATE)
      return `A view's state is at most ${MAX_SELECTION_STATE} bytes.`
  }
  return undefined
}

/** Whether `ids` or `state` name something: a usable id, or state with a value in it. */
export function namesView(selection: NamedSelection): boolean {
  if (selectionProblem(selection)) return false
  return (
    Boolean(selection.ids?.length) ||
    Object.values(selection.state ?? {}).some((value) => value !== undefined)
  )
}
