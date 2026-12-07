// SOURCING: lib/theorem/notes-index/search-query (the contract's operators read into parts); a plain list, as the palette lists its own rows
import { parseQuery } from '@/lib/theorem/notes-index/search-query'
import type { QueryPart } from '@/lib/theorem/notes-index/search-query'

const label = (part: QueryPart) => {
  switch (part.kind) {
    case 'or':
      return 'OR'
    case 'operator':
      return `${part.op}: ${part.value}`
    case 'property':
      return part.value === undefined
        ? `[${part.key}]`
        : `[${part.key}: ${part.value}]`
    case 'phrase':
      return `"${part.text}"`
    case 'regex':
      return `/${part.pattern}/`
    default:
      return part.text
  }
}

/** The query as its parts, above the hits; shown only when the query uses more than plain words. */
export function QueryParts({ query }: { query: string }) {
  const parts = parseQuery(query)
  if (!parts.some((part) => part.kind !== 'term')) return null
  return (
    <ul
      aria-label="Query parts"
      className="flex flex-wrap gap-1 px-3.5 pb-2 text-xs"
    >
      {parts.map((part, index) => (
        <li
          key={index}
          data-part={part.kind}
          data-negated={'negated' in part && part.negated ? '' : undefined}
          className="rounded-md bg-frame px-2 py-0.5 data-negated:line-through"
        >
          {label(part)}
        </li>
      ))}
    </ul>
  )
}
