// SOURCING: none — pure derivations over what the register, Documents and collections already hold (relation fields, membership, links written in pages, shared runs), and the reading of a graph link's confidence and provenance as a connection kind; the graph's own links are read by graph.ts, so nothing here stores or fetches a relationship
import { recordItemId } from '@/components/records/model'
import type { NoteLink } from '@/lib/theorem/notes-index/links'
import { documentIdOfEntryId } from '@/lib/theorem/notes-index/paths'
import { classOfRef } from './classes'
import type { ClassRegistry } from './classes'
import type { CollectionEntry } from './collections'
import type { ObjectEntry, ObjectRef } from './library'

/**
 * One relationship between two objects. Explicit ones were declared (a
 * relation field, a collection's membership, a link written in a page);
 * provenance ones say where an object came from; inferred ones are the
 * register's guesses, below full confidence. A name in a page's text is not
 * a connection until the person links it (Explore's Unlinked mentions).
 */
export type Connection = {
  id: string
  from: ObjectRef
  to: ObjectRef
  label: string
  kind: 'explicit' | 'provenance' | 'inferred'
  confidence?: number
  /** The frontmatter key of a property link; a graph names the edge by it. */
  property?: string
}

// Edges

// A document id is `note:<digest>`; a link carries it as written or encoded
// (`/notes/note%3A…`, as project-context writes one).
const NOTE_LINK = /\/notes\/((?:[A-Za-z0-9_:-]|%[0-9A-Fa-f]{2})+)/g

/** The documents a page's text links to, by id, in the order written. */
export function noteLinks(text: string): string[] {
  const out: string[] = []
  for (const match of text.matchAll(NOTE_LINK)) {
    let id: string
    try {
      id = decodeURIComponent(match[1]!).replace(/:+$/u, '')
    } catch {
      continue
    }
    if (id.length >= 6) out.push(id)
  }
  return out
}

/**
 * The connections among `entries`: relation fields, collection membership,
 * links between pages, shared runs and promotions. Links written as wikilinks,
 * embeds and properties come from the Files index (filesConnections).
 */
export function connectionsOf({
  entries,
  registry,
  collections,
  markdown = new Map(),
  fields = true,
}: {
  entries: ObjectEntry[]
  registry: ClassRegistry
  collections: CollectionEntry[]
  /** Page text by document id, for the pages already read. */
  markdown?: ReadonlyMap<string, string>
  /** Derive relation fields from records' values; off where the graph's own links are read. */
  fields?: boolean
}): Connection[] {
  const present = new Set(entries.map((entry) => entry.ref))
  const out = new Map<string, Connection>()
  const add = (connection: Omit<Connection, 'id'>) => {
    if (connection.from === connection.to) return
    if (!present.has(connection.from) || !present.has(connection.to)) return
    const id = `${connection.kind}:${connection.label}:${connection.from}>${connection.to}`
    if (!out.has(id)) out.set(id, { ...connection, id })
  }

  // Declared relation fields, typed and directed by the class that declares them.
  for (const entry of entries) {
    if (!entry.record || !fields) continue
    for (const field of entry.cls.type.fields) {
      if (field.field_type.kind !== 'relation') continue
      const target = classOfRef(
        registry,
        field.field_type.target_object_type_id,
      )
      if (!target) continue
      const value = entry.record.values[field.key]
      const ids = [
        ...(entry.record.relations[field.key] ?? []),
        ...(Array.isArray(value) ? value : value ? [value] : []),
      ].filter((id): id is string => typeof id === 'string')
      for (const id of ids)
        add({
          from: entry.ref,
          to: target.native ? id : recordItemId(target.type, id),
          label: field.label,
          kind: 'explicit',
        })
    }
  }

  // A collection contains its members.
  for (const collection of collections) {
    const ref = registry.collection
      ? recordItemId(registry.collection.type, collection.id)
      : undefined
    if (!ref) continue
    for (const member of collection.members)
      add({ from: ref, to: member, label: 'Contains', kind: 'explicit' })
  }

  for (const entry of entries) {
    if (!entry.documentId) continue
    const text = markdown.get(entry.documentId)
    if (!text) continue
    // A link written in the page is explicit.
    for (const id of noteLinks(text))
      add({
        from: entry.ref,
        to: id,
        label: 'Links to',
        kind: 'explicit',
      })
  }

  // Objects made in the same run share where they came from.
  const byRun = new Map<string, ObjectRef[]>()
  for (const entry of entries)
    for (const run of entry.runs ?? [])
      byRun.set(run, [...(byRun.get(run) ?? []), entry.ref])
  for (const refs of byRun.values())
    for (let i = 1; i < refs.length; i++)
      add({
        from: refs[0]!,
        to: refs[i]!,
        label: 'Made in the same run',
        kind: 'provenance',
      })
  for (const entry of entries)
    if (entry.promotedTo)
      add({
        from: entry.ref,
        to: entry.promotedTo,
        label: 'Promoted to',
        kind: 'provenance',
      })

  return [...out.values()]
}

/** The connections that touch `ref`, split by direction. */
export function connectionsAt(connections: Connection[], ref: ObjectRef) {
  return {
    outgoing: connections.filter((c) => c.from === ref),
    incoming: connections.filter((c) => c.to === ref),
  }
}

// The register's own edges on a record

export type GraphLink = {
  id: string
  from: string
  to: string
  type: string
  direction: 'in' | 'out'
  confidence?: number
  provenance: unknown[]
}

/**
 * Links Theorem writes when it derives one object from another (a page's
 * memory document, a document's revisions): where something came from, never
 * what it is about.
 */
const DERIVATION = /^(DERIVED_|HAS_REVISION$)/

/** A graph link read as a connection: below full confidence it is inferred; carrying provenance, or a derivation, it is provenance. */
export const linkKind = (link: GraphLink): Connection['kind'] =>
  link.confidence !== undefined && link.confidence < 1
    ? 'inferred'
    : link.provenance.length || DERIVATION.test(link.type)
      ? 'provenance'
      : 'explicit'

/** A link type no field declares, in words: `DERIVED_AS_MEMORY_DOCUMENT` reads "Derived as memory document". */
export const linkLabel = (type: string) => {
  const words = type
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\s-]+/g, ' ')
    .trim()
    .toLowerCase()
  return words ? words[0]!.toUpperCase() + words.slice(1) : type
}

/**
 * The graph's links between objects as connections. A document's revisions are
 * its history, not objects it relates to, so they are left to History. Theorem
 * writes some links again on every save; one connection stands for each end,
 * type and end, at its strongest confidence.
 */
export function graphConnections(
  links: GraphLink[],
  refOf: (nodeId: string) => string,
  labelOf: (from: string, type: string) => string | undefined,
): Connection[] {
  const out = new Map<string, Connection>()
  for (const link of links) {
    if (link.type === 'HAS_REVISION') continue
    const from = refOf(link.from)
    const to = refOf(link.to)
    const key = `${from}\u0000${link.type}\u0000${to}`
    const held = out.get(key)
    if (held && (held.confidence ?? 1) >= (link.confidence ?? 1)) continue
    out.set(key, {
      id: `graph:${link.id}`,
      from,
      to,
      label: labelOf(from, link.type) ?? linkLabel(link.type),
      kind: linkKind(link),
      confidence: link.confidence,
    })
  }
  return [...out.values()]
}

// The Files link index

/** A link between two notes as the Files index reports it. */
export type FileLinkEdge = {
  from: string
  to: string | null
  kind: 'wikilink' | 'markdown' | 'embed' | 'related' | 'property'
  /** The frontmatter key of a property link. */
  property?: string
}

/** A link between two documents, by their ids. */
type NoteEdge = FileLinkEdge & { to: string }

const FILE_LINK_LABEL: Record<FileLinkEdge['kind'], string> = {
  wikilink: 'Links to',
  markdown: 'Links to',
  embed: 'Embeds',
  related: 'Related',
  property: 'Property',
}

/** The word a Files link is drawn with: a property link by its property's name. */
export const fileLinkLabel = (link: Pick<FileLinkEdge, 'kind' | 'property'>) =>
  (link.kind === 'property' && link.property) || FILE_LINK_LABEL[link.kind]

/**
 * The Files index's links as connections between objects. `refOf` names the
 * object a vault path is (a note's document id); links that end nowhere, or
 * at a file that is no object, draw nothing. A link written twice with the
 * same label is one connection.
 */
export function filesConnections(
  links: ReadonlyArray<FileLinkEdge>,
  refOf: (path: string) => ObjectRef | undefined,
): Connection[] {
  const out = new Map<string, Connection>()
  for (const link of links) {
    if (link.to === null) continue
    const from = refOf(link.from)
    const to = refOf(link.to)
    if (!from || !to || from === to) continue
    const label = fileLinkLabel(link)
    const id = `files:${label}:${from}>${to}`
    if (!out.has(id))
      out.set(id, {
        id,
        from,
        to,
        label,
        kind: 'explicit',
        ...(link.kind === 'property' && link.property && { property: label }),
      })
  }
  return [...out.values()]
}

/**
 * One note's links as edges between document ids, from the two reads that
 * hold them: what it links to, and what links to it. As the whole graph draws
 * them: each neighbour once each way, by the first link written, and an
 * accepted suggestion, which both reads report, once and only where no written
 * link joins the two. An end that is no document, and a conversation, has no
 * edge.
 */
export function noteEdges(
  links: ReadonlyArray<NoteLink>,
  backlinks: ReadonlyArray<NoteLink>,
): NoteEdge[] {
  const ends = [...links, ...backlinks].flatMap((link): NoteEdge[] => {
    const from = documentIdOfEntryId(link.fromEntryId ?? '')
    const to = documentIdOfEntryId(link.resolvedEntryId ?? '')
    return from && to
      ? [{ from, to, kind: link.kind, property: link.property }]
      : []
  })
  const out = new Map<string, NoteEdge>()
  const key = (from: string, to: string) => `${from}\u0000${to}`
  for (const edge of [
    ...ends.filter((end) => end.kind !== 'related'),
    ...ends.filter((end) => end.kind === 'related'),
  ]) {
    const drawn =
      out.has(key(edge.from, edge.to)) ||
      (edge.kind === 'related' && out.has(key(edge.to, edge.from)))
    if (!drawn) out.set(key(edge.from, edge.to), edge)
  }
  return [...out.values()]
}
