// SOURCING: lib/objects' one-hop graph read (useObjectEntry, useObjectGraph) with object-inspector's seeds and loaded page text, moved out of notes-explore so the lists beside it (./link-lists) read the same graph without importing the pane that shows them; notes-explore re-exports both.
import { parseRecordItemId } from '@/components/records/model'
import {
  useLoadedMarkdown,
  useLocalSeeds,
} from '@/components/objects/object-inspector'
import { useCollections } from '@/lib/objects/collections'
import { connectionsAt } from '@/lib/objects/connections'
import {
  useNoteConnections,
  useObjectEntry,
  useObjectGraph,
} from '@/lib/objects/graph'
import type { ObjectEntry } from '@/lib/objects/library'
import { useClassRegistry } from '@/lib/objects/register'

export type ListKind = 'related' | 'backlinks' | 'inside'

/** One object and its one-hop graph, as Info's Connections reads them. */
export function useLocalGraph(key: string) {
  const { registry } = useClassRegistry()
  const collections = useCollections(registry)
  const markdown = useLoadedMarkdown()
  const one = useObjectEntry(registry, key)
  const seeds = useLocalSeeds(one.entry, collections, registry)
  // A note is its own document id, known now: its entry needs the class
  // registry, which waits on the data model, and its links do not. A record's
  // key is no document.
  const files = useNoteConnections(parseRecordItemId(key) ? undefined : key)
  const graph = useObjectGraph({
    registry,
    seeds,
    depth: 1,
    collections: collections.collections,
    files,
    markdown,
    local: true,
  })
  return { one, graph }
}

/** The objects one hop from `key`: what links to it, what it holds, or both. */
export function connectedEntries(
  graph: Pick<ReturnType<typeof useObjectGraph>, 'entries' | 'connections'>,
  key: string,
  list: ListKind,
  /** Leave out where things came from (a run, a promotion), keeping what they are about. */
  concepts = false,
) {
  const byRef = new Map(graph.entries.map((e) => [e.ref, e]))
  const { incoming, outgoing } = connectionsAt(
    concepts
      ? graph.connections.filter((c) => c.kind !== 'provenance')
      : graph.connections,
    key,
  )
  const refs =
    list === 'backlinks'
      ? incoming.map((c) => c.from)
      : list === 'inside'
        ? outgoing.map((c) => c.to)
        : [...outgoing.map((c) => c.to), ...incoming.map((c) => c.from)]
  return [...new Set(refs)]
    .filter((ref) => ref !== key)
    .map((ref) => byRef.get(ref))
    .filter((e): e is ObjectEntry => !!e)
}
