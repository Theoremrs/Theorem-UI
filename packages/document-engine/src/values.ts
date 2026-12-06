// SOURCING: theorem-doc-session's storage helpers for a block attribute --
// `attr_str` (lib.rs:497-508), `attr_value` (blocks.rs:422-447), `checked_flags`
// (blocks.rs:465-475), `set_checked` (blocks.rs:514-538), `rows_field`
// (blocks.rs:477-512) and `items_value` (blocks.rs:556-580).
//
// A block's attributes are stored as scalars: a string, an integer, a double or a
// boolean, read back as text by `attr_str`. Two of the roster's field types are
// encoded into that scalar form -- a `rows` grid as its JSON text, a checklist's
// flags as a JSON array of booleans -- and both encodings are the document's, not
// a client's, so they live here rather than at a call site.
import type { BlockField } from './registry.ts'

/** What a data field holds, as the registry declares it. */
export type FieldType = BlockField['value']

/**
 * One stored attribute as text, the way `attr_str` reads it.
 *
 * `undefined` for a value that is not a scalar: a nested Loro container (a list
 * or a map an older writer created) is not an attribute any canonical reader
 * sees, so it is not one this adapter reports either.
 */
export function scalarText(raw: unknown): string | undefined {
  if (typeof raw === 'string') return raw
  if (typeof raw === 'number' || typeof raw === 'bigint') return String(raw)
  if (typeof raw === 'boolean') return raw ? 'true' : 'false'
  return undefined
}

/**
 * One stored attribute as the field's declared type, the way `attr_value` reads
 * it.
 *
 * Every fallback is the canonical one: an integer that does not parse stays the
 * text it was, a boolean that is neither `true` nor `false` stays text, and a
 * grid that is not a JSON array stays its own text rather than becoming nothing.
 */
export function typedAttribute(raw: unknown, type: FieldType): unknown {
  const text = scalarText(raw)
  if (text === undefined) return undefined
  switch (type) {
    case 'integer': {
      if (!/^-?\d+$/.test(text)) return text
      const value = Number(text)
      return Number.isSafeInteger(value) ? value : text
    }
    case 'boolean':
      if (text === 'true') return true
      if (text === 'false') return false
      return text
    case 'rows': {
      try {
        const parsed: unknown = JSON.parse(text)
        return Array.isArray(parsed) ? parsed : text
      } catch {
        return text
      }
    }
    default:
      return text
  }
}

/**
 * One typed attribute back into the scalar form the document stores.
 *
 * The inverse of {@link typedAttribute} for the types that have one. A grid has
 * to go back as its JSON text: the canonical read path takes the field's text and
 * parses it, so a grid stored as a nested Loro array would read as no grid at
 * all.
 */
export function storedAttribute(value: unknown, type: FieldType): unknown {
  if (value === undefined || value === null) return undefined
  switch (type) {
    case 'rows':
      return typeof value === 'string' ? value : JSON.stringify(value)
    case 'integer':
      return typeof value === 'number' ? value : (scalarText(value) ?? value)
    case 'boolean':
      return typeof value === 'boolean' ? value : (scalarText(value) ?? value)
    default:
      return typeof value === 'string' ? value : (scalarText(value) ?? value)
  }
}

/**
 * A checklist's per-line flags, the way `checked_flags` reads them.
 *
 * Absent or unparsable text means every line is unchecked, which is also how the
 * document stores an all-false list: it does not store it at all.
 */
export function checkedFlags(raw: unknown): boolean[] {
  const text = scalarText(raw)
  if (text === undefined) return []
  try {
    const parsed: unknown = JSON.parse(text)
    return Array.isArray(parsed) ? parsed.map((flag) => flag === true) : []
  } catch {
    return []
  }
}

/**
 * A checklist's flags in their stored form, or `null` for the empty answer.
 *
 * All-false is stored as absent (`set_checked`), so a list toggled back down to
 * nothing leaves the document identical to one that was never toggled.
 */
export function encodeChecked(flags: readonly boolean[]): string | null {
  if (!flags.some((flag) => flag)) return null
  return JSON.stringify(flags.map((flag) => flag === true))
}

/**
 * A table's grid, the way `rows_field` reads it: an array of rows of cell text.
 *
 * A cell that is not a string comes back as its JSON rendering, so a number in a
 * grid reads as the number rather than as nothing.
 */
export function rowsGrid(raw: unknown): string[][] {
  const text = scalarText(raw)
  if (text === undefined) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  return parsed.map((row) =>
    Array.isArray(row)
      ? row.map((cell) =>
          typeof cell === 'string' ? cell : JSON.stringify(cell),
        )
      : [],
  )
}

/** The lines of a block's text, the way `items_value` splits them. */
export function textLines(text: string): string[] {
  return text === '' ? [] : text.split('\n')
}

/**
 * A block's prose as the items a list-shaped kind carries.
 *
 * A plain list is Editor.js's bare-string form; a checklist carries each line
 * with the flag stored beside it, defaulting to unchecked for a line the flag
 * list does not reach.
 */
export function itemsValue(
  text: string,
  flags: readonly boolean[],
  kind: string,
): unknown[] {
  const lines = textLines(text)
  if (kind !== CHECKLIST_KIND) return lines.map((line): unknown => line)
  return lines.map((line, index) => ({
    text: line,
    checked: flags[index] === true,
  }))
}

/** The one kind whose items carry a checked flag. */
export const CHECKLIST_KIND = 'checklist'
