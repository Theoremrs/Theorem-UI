// SOURCING: hand-rolled and small: the object graph's own filters (tags, orphans) and its hand-off to the cosmos.gl view's GraphModel (lib/vault/graph-model, which the vault graph already draws). No library models "notes with these tags among these objects".
import type { Connection } from '@/lib/objects/connections'
import type { FilesGraph } from '@/lib/theorem/notes-index/links'
import type { NotePath } from '@/lib/theorem/notes-index/paths'
import type { GraphModel, GraphNode } from '@/lib/vault/graph-model'

/** A tag drawn as a node, joined to the objects that carry it. */
export type TagNode = { id: string; name: string; refs: string[] }

export const TAG_PREFIX = 'tag:'

const bare = (tag: string) => tag.replace(/^#/u, '')

/** The tags of each note, by its object ref, from the Files graph's notes. */
export function tagsByRef(
  graph: Pick<FilesGraph, 'notes'> | undefined,
  byPath: ReadonlyMap<string, Pick<NotePath, 'documentId'>>,
) {
  const out = new Map<string, string[]>()
  for (const note of graph?.notes ?? []) {
    const id = byPath.get(note.path)?.documentId
    if (id && note.tags.length) out.set(id, note.tags.map(bare))
  }
  return out
}

/** One node per tag (capitalised alike is one tag, as in Obsidian), over the objects shown. */
export function tagNodes(
  refs: Iterable<string>,
  tags: ReadonlyMap<string, string[]>,
): TagNode[] {
  const byName = new Map<string, TagNode>()
  for (const ref of refs)
    for (const tag of tags.get(ref) ?? []) {
      const id = `${TAG_PREFIX}${tag.toLowerCase()}`
      const node = byName.get(id) ?? { id, name: tag, refs: [] }
      if (!node.refs.includes(ref)) node.refs.push(ref)
      byName.set(id, node)
    }
  return [...byName.values()]
}

/** `entries` without those no connection touches; `keep` stays (the object a graph is around). */
export function dropOrphans<T extends { ref: string }>(
  entries: T[],
  edges: ReadonlyArray<Pick<Connection, 'from' | 'to'>>,
  keep?: string,
) {
  const joined = new Set(edges.flatMap((c) => [c.from, c.to]))
  return entries.filter((e) => e.ref === keep || joined.has(e.ref))
}

/** The graph as the cosmos.gl view takes it, for a vault too large to lay out in the DOM. */
export function cosmosModel(
  entries: ReadonlyArray<{ ref: string; title: string }>,
  edges: ReadonlyArray<Pick<Connection, 'from' | 'to'>>,
  tags: ReadonlyArray<TagNode>,
): GraphModel {
  const index = new Map<string, number>()
  const nodes: GraphNode[] = []
  for (const e of entries) {
    index.set(e.ref, nodes.length)
    nodes.push({ id: e.ref, kind: 'note', label: e.title, degree: 0 })
  }
  for (const t of tags) {
    index.set(t.id, nodes.length)
    nodes.push({
      id: t.id,
      kind: 'tag',
      label: `#${t.name}`,
      target: t.name,
      degree: 0,
    })
  }
  const seen = new Set<string>()
  const links: Array<[number, number]> = []
  const join = (a: string, b: string) => {
    const i = index.get(a)
    const j = index.get(b)
    if (i === undefined || j === undefined || i === j) return
    const pair: [number, number] = i < j ? [i, j] : [j, i]
    const key = pair.join(':')
    if (seen.has(key)) return
    seen.add(key)
    links.push(pair)
    nodes[i]!.degree++
    nodes[j]!.degree++
  }
  for (const c of edges) join(c.from, c.to)
  for (const t of tags) for (const ref of t.refs) join(t.id, ref)
  return { nodes, links }
}
