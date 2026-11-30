// SOURCING: the SDK's files().tags and files().search (the search hits read through the contract's block-hit shape, which the vendored SDK's FilesSearchHit predates), theoremJson (the tag rewrite route, which the SDK has no client for yet), the SDK's files().graph (each note's tags, for related tags) and @tanstack/react-query. A `/` in a tag nests it (D8). Contract: "Search" and "Tags" in docs/plans/notes-port/contracts.md.
import { useQuery } from '@tanstack/react-query'
import { mutate, theorem } from '../client'
import { theoremJson } from '../passthrough'

const BASE = '/api/files/v1'
const SCHEMA = 'theorem-files/1'

/** A tag without its `#`. */
export const bareTag = (tag: string) => tag.replace(/^#/, '')

export type TagCount = { tag: string; count: number }

/** One tag in the tree: its own notes, and all those under it. */
export type TagNode = {
  /** The full nested name, `research/ml`. */
  tag: string
  /** The last segment. */
  name: string
  /** Notes tagged exactly this. */
  own: number
  /** Notes tagged this or any tag under it. */
  total: number
  children: TagNode[]
}

/**
 * Nests tags by `/`: `research/ml` sits under `research`, which exists as a
 * node even when no note is tagged plain `research`. A parent's total is its
 * own count plus its children's, which can count a note twice when it carries
 * both, as Obsidian's tag pane does.
 */
export function tagTree(counts: readonly TagCount[]): TagNode[] {
  const roots: TagNode[] = []
  const byTag = new Map<string, TagNode>()
  const node = (tag: string): TagNode => {
    let found = byTag.get(tag)
    if (found) return found
    const at = tag.lastIndexOf('/')
    found = {
      tag,
      name: at < 0 ? tag : tag.slice(at + 1),
      own: 0,
      total: 0,
      children: [],
    }
    byTag.set(tag, found)
    ;(at < 0 ? roots : node(tag.slice(0, at)).children).push(found)
    return found
  }
  for (const { tag, count } of counts) node(bareTag(tag)).own += count
  const sum = (n: TagNode): number => {
    n.children.sort((a, b) => a.name.localeCompare(b.name))
    n.total = n.own + n.children.reduce((all, c) => all + sum(c), 0)
    return n.total
  }
  roots.forEach(sum)
  return roots.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
}

export const tagsKey = ['theorem', 'notes-index', 'tags'] as const

export async function fetchTags(): Promise<TagCount[]> {
  const wire = await theorem().files.tags({ schema: SCHEMA })
  return wire.tags.map((t) => ({ tag: bareTag(t.tag), count: Number(t.count) }))
}

export const useTags = () =>
  useQuery({ queryKey: tagsKey, queryFn: fetchTags, staleTime: 10_000 })

/** A block that carries the tag, with the line and heading it sits under. */
export type TaggedBlock = {
  blockId?: string
  line: number
  heading?: string
  text: string
}
export type TaggedNote = {
  path: string
  title: string
  entryId?: string
  blocks: TaggedBlock[]
}

type WireHit = {
  path: string
  title: string
  entry_id?: string
  entryId?: string
  blocks?: {
    block_id?: string
    blockId?: string
    line: number
    heading?: string
    text: string
  }[]
}

/** Every note that carries `tag` (nested tags included, as `tag:` searches them) and the blocks that do. */
export async function fetchTagged(tag: string): Promise<TaggedNote[]> {
  const wire = await theorem().files.search({
    schema: SCHEMA,
    limit: 200,
    query: `tag:#${bareTag(tag)}`,
  })
  // The SDK's FilesSearchHit lacks entry_id and blocks, which the contract's
  // block hits carry; the server sends them regardless of the type.
  return (wire.hits as WireHit[]).map((hit) => ({
    path: hit.path,
    title: hit.title,
    entryId: hit.entry_id ?? hit.entryId,
    blocks: (hit.blocks ?? []).map((b) => ({
      blockId: b.block_id ?? b.blockId,
      line: b.line,
      heading: b.heading,
      text: b.text,
    })),
  }))
}

export const useTagged = (tag: string) =>
  useQuery({
    queryKey: [...tagsKey, 'page', tag],
    queryFn: () => fetchTagged(tag),
  })

/** Tags that appear on the same notes as `tag`, most shared first. */
export function relatedTags(
  notes: readonly { path: string; tags: readonly string[] }[],
  tag: string,
): TagCount[] {
  const bare = bareTag(tag)
  const under = (t: string) => t === bare || t.startsWith(`${bare}/`)
  const shared = new Map<string, number>()
  for (const note of notes) {
    const tags = note.tags.map(bareTag)
    if (!tags.some(under)) continue
    for (const other of new Set(tags))
      if (!under(other)) shared.set(other, (shared.get(other) ?? 0) + 1)
  }
  return [...shared]
    .map(([name, count]) => ({ tag: name, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
}

export const useRelatedTags = (tag: string) =>
  useQuery({
    queryKey: [...tagsKey, 'related', tag],
    queryFn: async () =>
      relatedTags((await theorem().files.graph({ schema: SCHEMA })).notes, tag),
  })

export type TagOp = 'rename' | 'merge' | 'delete'
export type TagRewrite = { op: TagOp; from: string; to?: string }
export type TagPlan = {
  planId: string
  changes: { path: string; before: string; after: string }[]
}
export type TagReceipt = { applied: number; undoPlanId: string }

type WireRewrite = {
  plan_id: string
  changes?: TagPlan['changes']
  applied?: number
  undo_plan_id?: string
}

const rewrite = (
  change: TagRewrite,
  extra: { dry_run: boolean; plan_id?: string; undo?: boolean },
) =>
  mutate((headers) =>
    theoremJson<WireRewrite>(`${BASE}/tags/rewrites`, {
      method: 'POST',
      headers,
      body: {
        schema: SCHEMA,
        op: change.op,
        from: `#${bareTag(change.from)}`,
        ...(change.to && { to: `#${bareTag(change.to)}` }),
        ...extra,
      },
    }),
  )

/** The notes a rename, merge or delete of a tag would change. Nothing is written. */
export async function planTagRewrite(change: TagRewrite): Promise<TagPlan> {
  const wire = await rewrite(change, { dry_run: true })
  return { planId: wire.plan_id, changes: wire.changes ?? [] }
}

/** Applies a plan as one authored revision per note; nested tags move with a renamed parent. */
export async function applyTagRewrite(
  change: TagRewrite,
  planId: string,
): Promise<TagReceipt> {
  const wire = await rewrite(change, { dry_run: false, plan_id: planId })
  return { applied: wire.applied ?? 0, undoPlanId: wire.undo_plan_id ?? '' }
}

/** Puts every note back by applying the inverse plan the apply returned. */
export const undoTagRewrite = (change: TagRewrite, undoPlanId: string) =>
  rewrite(change, { dry_run: false, plan_id: undoPlanId, undo: true })

/** The tags one note carries, by its vault path, as the graph holds them. */
export const useNoteTags = (path: string | undefined) =>
  useQuery({
    queryKey: [...tagsKey, 'of', path],
    enabled: Boolean(path),
    queryFn: async () => {
      const { notes } = await theorem().files.graph({ schema: SCHEMA })
      return (notes.find((n) => n.path === path)?.tags ?? []).map(bareTag)
    },
  })
