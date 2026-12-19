// SOURCING: the SDK's files client for the link routes (links, backlinks, mentions, graph), each decoded into Notes' own shapes (a backlinks row may also be a conversation that read or wrote the note, NP-AI-04); the vault's WorkspaceClient (shared with Vault) for the suggestion and decision calls and for the read-and-write-with-If-Match that turns a mention into a link; @tanstack/react-query for the reads, as lib/theorem/notes does. Notes keeps no link index of its own: Theorem's resolver owns what a link points at.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import { refreshOpenNote } from '@/lib/theorem/notes-events'
import { hasStatus, theorem } from '@/lib/theorem/client'
import { documentIdOfEntryId } from './paths'
import { WorkspaceConflictError } from '@/lib/workspace/types'
import type { LinkSuggestions, WorkspaceClient } from '@/lib/workspace/types'

const SCHEMA = 'theorem-files/1'

export type LinkKind =
  'wikilink' | 'markdown' | 'embed' | 'related' | 'property'

/** One link as the index records it, read from either end. */
export type NoteLink = {
  /** The path of the note that holds the link. */
  from: string
  /** The target as written. */
  target: string
  /** The path it resolves to; null while it resolves to nothing. */
  resolved: string | null
  kind: LinkKind
  /** The frontmatter key of a property link. */
  property?: string
  heading?: string
  block?: string
  line: number
  /** False when the target note lacks the heading or block; absent without one. */
  fragmentExists?: boolean
  /** The source line around the link; offsets are UTF-16 within `text`. */
  context?: { text: string; start: number; end: number }
  fromEntryId?: string
  resolvedEntryId?: string
  /** Set when the source is a chat thread that used the note rather than a note: `from` is then empty. */
  conversation?: ConversationBacklink
}

/** Plain text in another note that names this one. */
export type Mention = {
  path: string
  entryId: string
  title: string
  line: number
  text: string
  start: number
  end: number
  matched: 'title' | 'alias'
  value: string
}

// The wire is snake_case (contract); the SDK's camelCase is read as well, so
// either side of the SDK's regeneration decodes.
type Raw = Record<string, unknown>
const isRaw = (value: unknown): value is Raw =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const pick = (raw: Raw, snake: string, camel: string) =>
  raw[snake] ?? raw[camel]
const text = (value: unknown) => (typeof value === 'string' ? value : undefined)
const num = (value: unknown) =>
  value === undefined ? undefined : Number(value)

/** A chat thread that read or wrote this note, as a row of /backlinks (NP-AI-04). */
export type ConversationBacklink = {
  threadId: string
  title: string
  at: string | undefined
}

const decodeConversation = (raw: unknown): ConversationBacklink | undefined => {
  if (!isRaw(raw) || raw.kind !== 'conversation') return undefined
  const threadId = text(pick(raw, 'thread_id', 'threadId'))
  return threadId
    ? { threadId, title: text(raw.title) ?? 'Conversation', at: text(raw.at) }
    : undefined
}

const KINDS: ReadonlyArray<LinkKind> = [
  'wikilink',
  'markdown',
  'embed',
  'related',
  'property',
]

export function decodeLink(raw: unknown): NoteLink | undefined {
  const conversation = decodeConversation(raw)
  if (conversation)
    return {
      from: '',
      target: '',
      resolved: null,
      kind: 'related',
      line: 0,
      conversation,
    }
  if (!isRaw(raw) || typeof raw.from !== 'string') return undefined
  const kind = KINDS.find((k) => k === raw.kind) ?? 'wikilink'
  const context = pick(raw, 'context', 'context')
  const exists = pick(raw, 'fragment_exists', 'fragmentExists')
  return {
    from: raw.from,
    target: text(raw.target) ?? '',
    resolved: text(raw.resolved) ?? null,
    kind,
    property: text(raw.property),
    heading: text(raw.heading),
    block: text(raw.block),
    line: num(raw.line) ?? 0,
    fragmentExists: typeof exists === 'boolean' ? exists : undefined,
    context:
      isRaw(context) && typeof context.text === 'string'
        ? {
            text: context.text,
            start: num(context.start) ?? 0,
            end: num(context.end) ?? 0,
          }
        : undefined,
    fromEntryId: text(pick(raw, 'from_entry_id', 'fromEntryId')),
    resolvedEntryId: text(pick(raw, 'resolved_entry_id', 'resolvedEntryId')),
  }
}

/** The links of a read; a conversation that appears twice is listed once. */
const decodeLinks = (body: { links?: unknown[] }) => {
  const threads = new Set<string>()
  return (body.links ?? []).flatMap((raw) => {
    const link = decodeLink(raw)
    if (!link) return []
    if (link.conversation) {
      if (threads.has(link.conversation.threadId)) return []
      threads.add(link.conversation.threadId)
    }
    return [link]
  })
}

type LinksBody = { links?: unknown[] }
/** The SDK's files client's reads of one note's links. */
type ReadLinks = (
  request: { schema: string; path: string },
  options?: { queryParams: Record<string, string> },
) => PromiseLike<LinksBody>

/**
 * One note's links, asked for by its document id: learning its path would mean
 * listing the vault. The SDK's request still requires `path`; until its next
 * cut the id rides as an additional query parameter. A note Files does not
 * hold (in the trash, or made a moment ago) has no links yet.
 */
async function linksOfDocument(read: ReadLinks, documentId: string) {
  try {
    const request = { schema: SCHEMA } as { schema: string; path: string }
    return decodeLinks(await read(request, { queryParams: { documentId } }))
  } catch (error) {
    if (hasStatus(error, 404)) return []
    throw error
  }
}

/** What a note links to, each with how it resolved. */
export const fetchLinks = (documentId: string) =>
  linksOfDocument((...args) => theorem().files.links(...args), documentId)

/** The notes that link to a note, each with the line around the link. */
export const fetchDocumentBacklinks = (documentId: string) =>
  linksOfDocument((...args) => theorem().files.backlinks(...args), documentId)

/** The notes that link to the file at `path`: a media object, or a day's note the calendar has listed. */
export async function fetchBacklinks(path: string) {
  return decodeLinks(await theorem().files.backlinks({ schema: SCHEMA, path }))
}

/** Plain-text mentions of the note's title or aliases elsewhere, outside links and code. */
export async function fetchMentions(path: string, limit = 50) {
  const body: { mentions?: unknown[] } = await theorem().files.mentions({
    schema: SCHEMA,
    path,
    limit,
  })
  return (body.mentions ?? []).flatMap((raw): Mention[] => {
    if (!isRaw(raw) || typeof raw.path !== 'string') return []
    const value = text(raw.value)
    if (value === undefined) return []
    return [
      {
        path: raw.path,
        entryId: text(pick(raw, 'entry_id', 'entryId')) ?? '',
        title: text(raw.title) ?? raw.path,
        line: num(raw.line) ?? 1,
        text: text(raw.text) ?? '',
        start: num(raw.start) ?? 0,
        end: num(raw.end) ?? 0,
        matched: raw.matched === 'alias' ? 'alias' : 'title',
        value,
      },
    ]
  })
}

/** Every note and the links among them, as `/graph` reports them. */
export type FilesGraph = {
  notes: Array<{ path: string; title: string; tags: string[] }>
  links: Array<{
    from: string
    to: string | null
    target: string
    kind: LinkKind
    /** The frontmatter key of a property link, where the index says it. */
    property?: string
  }>
}

export async function fetchFilesGraph(): Promise<FilesGraph> {
  const body: { notes?: unknown[]; links?: unknown[] } =
    await theorem().files.graph({ schema: SCHEMA })
  return {
    notes: (body.notes ?? []).flatMap((raw) =>
      isRaw(raw) && typeof raw.path === 'string'
        ? [
            {
              path: raw.path,
              title: text(raw.title) ?? raw.path,
              tags: Array.isArray(raw.tags)
                ? raw.tags.filter((t): t is string => typeof t === 'string')
                : [],
            },
          ]
        : [],
    ),
    links: (body.links ?? []).flatMap((raw) =>
      isRaw(raw) && typeof raw.from === 'string'
        ? [
            {
              from: raw.from,
              to: text(raw.to) ?? null,
              target: text(raw.target) ?? '',
              kind: KINDS.find((k) => k === raw.kind) ?? 'wikilink',
              property: text(raw.property),
            },
          ]
        : [],
    ),
  }
}

// Keys

export const NOTES_INDEX_KEY = ['theorem', 'notes-index'] as const
export const notesIndexKey = (
  kind: 'links' | 'backlinks' | 'mentions' | 'suggestions' | 'graph',
  /** A vault path, or the document asked about. */
  of: string | { documentId: string | undefined } | undefined,
) => [...NOTES_INDEX_KEY, kind, of] as const

/** The part of the note's index that answers once Theorem has indexed a change. */
export const invalidateNotesIndex = (client: QueryClient) =>
  client.invalidateQueries({ queryKey: NOTES_INDEX_KEY })

// Reads

const READ = { staleTime: 30_000, retry: false } as const

/** What a note links to. */
export const useLinks = (documentId: string | undefined) =>
  useQuery({
    ...READ,
    queryKey: notesIndexKey('links', { documentId }),
    enabled: !!documentId,
    queryFn: () => fetchLinks(documentId!),
  })

/** The whole vault's links, for the graph. */
export const useFilesGraph = (enabled = true) =>
  useQuery({
    ...READ,
    queryKey: notesIndexKey('graph', undefined),
    enabled,
    queryFn: fetchFilesGraph,
  })

/** The notes that link to the file at `path`. */
export const useBacklinks = (path: string | undefined) =>
  useQuery({
    ...READ,
    queryKey: notesIndexKey('backlinks', path),
    enabled: !!path,
    queryFn: () => fetchBacklinks(path!),
    select: (links) => links.filter((link) => !link.conversation),
  })

/** Everything that refers to a note: the notes that link to it, and the conversations that used it. */
export const useBacklinkSources = (documentId: string | undefined) =>
  useQuery({
    ...READ,
    queryKey: notesIndexKey('backlinks', { documentId }),
    enabled: !!documentId,
    queryFn: () => fetchDocumentBacklinks(documentId!),
  })

export const useMentions = (path: string | undefined) =>
  useQuery({
    ...READ,
    queryKey: notesIndexKey('mentions', path),
    enabled: !!path,
    queryFn: () => fetchMentions(path!),
  })

export const useSuggestions = (
  client: WorkspaceClient | undefined,
  path: string | undefined,
) =>
  useQuery<LinkSuggestions>({
    ...READ,
    queryKey: notesIndexKey('suggestions', path),
    enabled: !!path && !!client?.theorem,
    queryFn: () => client!.theorem!.suggestions(path!, { limit: 10 }),
  })

/** Accept writes the link (the server rewrites the span, or records a related link); Reject keeps it from coming back. */
export function useDecideSuggestion(client: WorkspaceClient | undefined) {
  const queries = useQueryClient()
  return useMutation({
    mutationFn: ({
      candidateId,
      decision,
    }: {
      candidateId: string
      decision: 'accept' | 'reject'
    }) => client!.theorem!.decide(candidateId, decision),
    onSettled: () => invalidateNotesIndex(queries),
  })
}

// Unlinked mentions

/**
 * `markdown` with the occurrence `mention` names turned into a wikilink to
 * `name`; undefined when the line no longer holds the text (the note has
 * moved on since the mention was found). A mention that matched an alias, or
 * whose text differs from the name, keeps what was written as the display.
 */
export function linkMentionIn(
  markdown: string,
  mention: Pick<Mention, 'line' | 'start' | 'end' | 'value' | 'text'>,
  name: string,
): string | undefined {
  const lines = markdown.split('\n')
  // The line moves when another edit adds or removes lines above it; the
  // line's text, as the index saw it, finds it again.
  let at = mention.line - 1
  if (lines[at]?.slice(mention.start, mention.end) !== mention.value)
    at = lines.includes(mention.text)
      ? lines.indexOf(mention.text)
      : lines[at]?.includes(mention.value)
        ? at
        : -1
  const line = lines[at]
  if (line === undefined) return undefined
  let start = mention.start
  if (line.slice(start, mention.end) !== mention.value) {
    start = line.indexOf(mention.value)
    if (start < 0) return undefined
  }
  const link =
    mention.value === name ? `[[${name}]]` : `[[${name}|${mention.value}]]`
  lines[at] =
    line.slice(0, start) + link + line.slice(start + mention.value.length)
  return lines.join('\n')
}

/** A note's link name: its file name without the extension. */
export const linkNameOf = (path: string) =>
  path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/iu, '')

/**
 * Turns one mention into a link by rewriting its note through the Files
 * write with If-Match. A note that changed under the write is read again once
 * and the same occurrence looked for, so a concurrent edit elsewhere in the
 * note does not lose the click.
 */
export async function linkMention(
  client: WorkspaceClient,
  mention: Mention,
  targetPath: string,
) {
  const name = linkNameOf(targetPath)
  for (let attempt = 0; ; attempt++) {
    const { text: markdown, hash } = await client.readText(mention.path)
    const next = linkMentionIn(markdown, mention, name)
    if (next === undefined)
      throw new Error(`"${mention.value}" is no longer in ${mention.title}.`)
    try {
      return await client.write(mention.path, next, { expectedHash: hash })
    } catch (error) {
      if (!(error instanceof WorkspaceConflictError) || attempt > 0) throw error
    }
  }
}

export function useLinkMention(client: WorkspaceClient | undefined) {
  const queries = useQueryClient()
  return useMutation({
    mutationFn: ({
      mention,
      targetPath,
    }: {
      mention: Mention
      targetPath: string
    }) => linkMention(client!, mention, targetPath),
    // The write is this client's own, so the event loop skips it: the lists it
    // changes and the note if it is open are refreshed here.
    onSettled: async (_result, _error, { mention }) => {
      const documentId = documentIdOfEntryId(mention.entryId)
      await Promise.all([
        invalidateNotesIndex(queries),
        documentId && refreshOpenNote(queries, documentId),
      ])
    },
  })
}
