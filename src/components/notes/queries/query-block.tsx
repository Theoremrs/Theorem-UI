// SOURCING: the saved query a block points at, run by QueryView. A query block holds a reference to a saved query and never a copy of its rows (design amendment 1.2 §4). NP-QUERY-03, NP-QUERY-06
import { createContext, useContext } from 'react'
import type { EmbedRef } from '@/lib/theorem/embeds'
import { QueryView } from './query-view'

/**
 * The object a block sits in. A query in its filter that names `{ "$this":
 * true }` is bound to it: the page that holds the block provides it.
 */
export const HostObjectContext = createContext<string | undefined>(undefined)

/** A query block: the saved query it points at, run for the object it sits in. */
export function QueryBlock({ embed }: { embed: EmbedRef }) {
  const host = useContext(HostObjectContext)
  return <QueryView id={embed.id} host={host} title={embed.title} />
}
