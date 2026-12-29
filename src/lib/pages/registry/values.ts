// SOURCING: theorem-doc-session's storage helpers for a block attribute --
// `attr_str` (lib.rs:497-508) and `checked_flags` (blocks.rs:465-475).
//
// A block's attributes are stored as scalars: a string, an integer, a double or a
// boolean, read back as text by `attr_str`. A checklist's flags are a JSON array
// of booleans in one such text attribute; the encoding is the document's, not a
// client's, so it lives here rather than at a call site.

/**
 * One stored attribute as text, the way `attr_str` reads it.
 *
 * `undefined` for a value that is not a scalar: a nested object is not an attribute any canonical reader sees, so it is not one
 * this helper reports either.
 */
export function scalarText(raw: unknown): string | undefined {
  if (typeof raw === 'string') return raw
  if (typeof raw === 'number' || typeof raw === 'bigint') return String(raw)
  if (typeof raw === 'boolean') return raw ? 'true' : 'false'
  return undefined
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

/** The lines of a block's text, the way `items_value` splits them. */
export function textLines(text: string): string[] {
  return text === '' ? [] : text.split('\n')
}
