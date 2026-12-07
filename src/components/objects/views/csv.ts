// SOURCING: papaparse's unparse (one row per result, escapeFormulae so a spreadsheet never runs record text), and crm/export-csv's downloadCsv for handing the file over; NP-IO-04
import Papa from 'papaparse'
import type { ObjectEntry } from '@/lib/objects/library'
import { valueOf } from './query'
import type { ViewField } from './query'

export { downloadCsv } from '@/components/crm/export-csv'

const text = (value: unknown): string =>
  value === null || value === undefined
    ? ''
    : Array.isArray(value)
      ? value.map(text).join(', ')
      : typeof value === 'object'
        ? JSON.stringify(value)
        : String(value)

/**
 * A view as CSV: a header of its visible properties, then one row per object
 * the view shows, in the order shown. The title always leads. A related
 * object is named when `nameOf` can say it, else its id stands.
 */
export function viewCsv(
  entries: readonly ObjectEntry[],
  columns: readonly ViewField[],
  nameOf?: (field: string, id: string) => string,
) {
  const shown = columns.filter((c) => c.key !== 'title')
  return Papa.unparse(
    {
      fields: ['Title', ...shown.map((c) => c.label)],
      data: entries.map((entry) => [
        entry.title,
        ...shown.map((column) => {
          const value = valueOf(entry, column.key)
          return column.kind === 'relation' && nameOf
            ? [value]
                .flat()
                .filter((id) => id != null)
                .map((id) => nameOf(column.key, String(id)))
                .join(', ')
            : text(value)
        }),
      ]),
    },
    { escapeFormulae: true, newline: '\n' },
  )
}
