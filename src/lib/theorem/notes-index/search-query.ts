// SOURCING: none. Hand-rolled: no installed package parses Obsidian's search syntax as the contract lists it (docs/plans/notes-port/contracts.md, "Search"), and the parse is for display only: Theorem's Files search evaluates the query, so this reads the same text into the parts the search pane shows.

export const OPERATORS = [
  'path',
  'file',
  'content',
  'line',
  'block',
  'section',
  'task',
  'task-todo',
  'task-done',
  'tag',
] as const

export type QueryPart =
  | { kind: 'term'; text: string; negated: boolean }
  | { kind: 'phrase'; text: string; negated: boolean }
  | { kind: 'regex'; pattern: string; negated: boolean }
  | { kind: 'operator'; op: string; value: string; negated: boolean }
  | { kind: 'property'; key: string; value?: string; negated: boolean }
  | { kind: 'or' }

/** The index of the delimiter closing the one at `start`, honouring backslashes and nested `(`. */
function closeAt(text: string, start: number, open: string, close: string) {
  let depth = 0
  for (let i = start; i < text.length; i++) {
    const char = text[i]
    if (char === '\\') i++
    else if (open !== close && char === open) depth++
    else if (char === close && (open === close ? i > start : --depth === 0))
      return i
  }
  return text.length
}

/** The end of the run of non-space characters starting at `from`. */
function wordEnd(text: string, from: number) {
  const space = /\s/.exec(text.slice(from))
  return space ? from + space.index : text.length
}

/** An operator's value: a bracketed group, a quoted phrase or a bare word. */
function operatorValue(query: string, from: number) {
  const first = query[from]
  if (first === '(') {
    const end = closeAt(query, from, '(', ')')
    return { value: query.slice(from + 1, end), next: end + 1 }
  }
  if (first === '"') {
    const end = closeAt(query, from, '"', '"')
    return { value: query.slice(from + 1, end), next: end + 1 }
  }
  const end = wordEnd(query, from)
  return { value: query.slice(from, end), next: end }
}

/**
 * A query as its parts, in order: each operator with its value, phrases,
 * regexes, `[property:value]`, terms, negations, and the ORs between them.
 */
export function parseQuery(query: string): QueryPart[] {
  const parts: QueryPart[] = []
  let at = 0
  while (at < query.length) {
    if (/\s/.test(query[at]!)) {
      at++
      continue
    }
    const negated = query[at] === '-' && !/\s/.test(query[at + 1] ?? ' ')
    if (negated) at++
    const char = query[at]!
    if (char === '"') {
      const end = closeAt(query, at, '"', '"')
      parts.push({ kind: 'phrase', text: query.slice(at + 1, end), negated })
      at = end + 1
    } else if (char === '[') {
      const end = closeAt(query, at, '[', ']')
      const [key = '', ...rest] = query.slice(at + 1, end).split(':')
      parts.push({
        kind: 'property',
        key: key.trim(),
        ...(rest.length ? { value: rest.join(':').trim() } : {}),
        negated,
      })
      at = end + 1
    } else if (char === '/') {
      const end = closeAt(query, at, '/', '/')
      parts.push({ kind: 'regex', pattern: query.slice(at + 1, end), negated })
      at = end + 1
    } else {
      const head = /^[a-z][a-z-]*(?=:)/.exec(query.slice(at))?.[0]
      if (head && (OPERATORS as readonly string[]).includes(head)) {
        const { value, next } = operatorValue(query, at + head.length + 1)
        parts.push({ kind: 'operator', op: head, value, negated })
        at = next
      } else {
        const end = wordEnd(query, at)
        const word = query.slice(at, end)
        parts.push(
          word === 'OR' && !negated
            ? { kind: 'or' }
            : { kind: 'term', text: word, negated },
        )
        at = end
      }
    }
  }
  return parts
}
