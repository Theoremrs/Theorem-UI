// SOURCING: bun:test over viewCsv with plain entries (papaparse reads the file back)
import { expect, test } from 'bun:test'
import Papa from 'papaparse'
import type { ObjectClass } from '@/lib/objects/classes'
import type { ObjectEntry } from '@/lib/objects/library'
import { viewCsv } from './csv'
import type { ViewField } from './query'

const cls = { id: 'book', label: 'Book' } as ObjectClass
const entry = (name: string, values: Record<string, unknown>): ObjectEntry => ({
  ref: name,
  cls,
  title: name,
  record: { id: name, values, relations: {} },
  origin: 'unknown',
})
const columns: ViewField[] = [
  { key: 'title', label: 'Title', kind: 'text', virtual: true },
  { key: 'rating', label: 'Rating', kind: 'number' },
  { key: 'tags', label: 'Tags', kind: 'multi' },
  { key: 'author', label: 'Author', kind: 'relation' },
]

test('NP-IO-04: one row per result, one column per visible property', () => {
  const csv = viewCsv(
    [
      entry('Dune', { rating: 5, tags: ['sf', 'classic'], author: ['p1'] }),
      entry('=HYPERLINK("x")', { rating: 2 }),
    ],
    columns,
    (_field, id) => (id === 'p1' ? 'Frank Herbert' : id),
  )
  const read = Papa.parse<string[]>(csv, { skipEmptyLines: true }).data
  expect(read[0]).toEqual(['Title', 'Rating', 'Tags', 'Author'])
  expect(read).toHaveLength(3)
  expect(read[1]).toEqual(['Dune', '5', 'sf, classic', 'Frank Herbert'])
  // A formula in record text is written as text.
  expect(read[2]![0]).toBe('\'=HYPERLINK("x")')
})
