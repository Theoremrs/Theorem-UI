// SOURCING: Vault's wiki-suggest (the trigger reducer, the store, the list at the caret and chooseSuggestion), @tanstack/react-query for the Files search, tags and settings, lib/objects useEveryObject and useClassRegistry for the objects an `@` offers (the same list the Ask composer and Library read), lib/dates/natural-date (chrono-node, date-fns) for `@next friday`, note-views' tag node for `#`.
//
// What typing `[[`, `@` and `#` in a note offers: notes and objects from the
// Files index, a day from natural language, a class to narrow to with
// `@Person/`, and the vault's tags. Choosing writes the same link node `[[`
// writes, or a tag node.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import { useDeferredValue, useMemo } from 'react'
import type { Trigger } from 'prosemirror-autocomplete'
import { useStore } from 'zustand'
import {
  SuggestList,
  WIKILINK_TRIGGERS,
  insertLink,
  parseQuery,
} from '@/components/handlers/markdown/wiki-suggest'
import type {
  Query,
  WikiSuggestStore,
  WikiSuggestion,
} from '@/components/handlers/markdown/wiki-suggest'
import { notesExtension } from '@/lib/objects/classes'
import type { ObjectClass } from '@/lib/objects/classes'
import type { ObjectEntry } from '@/lib/objects/library'
import { useClassRegistry } from '@/lib/objects/register'
import { fetchNote, noteKey } from '@/lib/theorem/notes'
import { useEveryObject } from '@/lib/objects/scoped'
import {
  dayTitle,
  parseNaturalDate,
  readableDate,
} from '@/lib/dates/natural-date'
import type {
  LinkTarget,
  NoteSettings,
} from '@/lib/theorem/notes-index/resolve'
import type { BlockHit, OutlineEntry } from '@/lib/theorem/notes-index/blocks'
import { linkQuery } from '../blocks/link-query'
import type { LinkQuery } from '../blocks/link-query'
import { classLinkView, insertLinkAs } from '../blocks/link-view'
import { lookUp } from './follow-link'
import { useNoteLinks } from './link-api'
import type { LinkApi } from './link-api'
import { noteTagNode } from './note-syntax'

/** `[[` as Vault has it, `((` for a block, `@` after a space or the line's start, `#` once a letter follows it. */
export const NOTE_TRIGGERS: Array<Trigger> = [
  ...WIKILINK_TRIGGERS,
  { name: 'block', trigger: '((' },
  { name: 'mention', trigger: '@' },
  { name: 'tag', trigger: /(?:^|[^\p{L}\p{N}_/#&])(#[\p{L}_])$/u },
]

export type SuggestMode = 'link' | 'mention' | 'tag' | 'block'

export const modeOf = (trigger: string): SuggestMode =>
  trigger.startsWith('@')
    ? 'mention'
    : trigger.startsWith('#')
      ? 'tag'
      : trigger.startsWith('((')
        ? 'block'
        : 'link'

/** What was typed, without the trigger. A tag's trigger carries its first letter. */
export const typedText = (query: Pick<Query, 'trigger' | 'text'>) =>
  modeOf(query.trigger) === 'tag'
    ? query.trigger.slice(1) + query.text
    : query.text

/** `@Person/Ada` names the class Person and searches Ada; undefined without a class. */
export function narrowTo(classes: ObjectClass[], text: string) {
  const slash = text.indexOf('/')
  if (slash < 1) return undefined
  const name = text.slice(0, slash).trim().toLowerCase()
  const cls = classes.find((c) =>
    [c.label, c.plural, c.type.name_singular].some(
      (n) => n.toLowerCase() === name,
    ),
  )
  return cls && { cls, rest: text.slice(slash + 1).trim() }
}

type Inputs = {
  mode: SuggestMode
  text: string
  hits?: LinkTarget[]
  objects?: ObjectEntry[]
  tags?: Array<{ tag: string; count: number }>
  settings?: NoteSettings
  /** The class `@Class/` narrowed to. */
  narrowed?: { cls: ObjectClass; rest: string }
  now?: Date
  timeZone?: string
  /** What `[[Note#`, `[[##`, `[[^^` and `((` found. */
  fragments?: Fragments
  queryClient?: QueryClient
  api: Pick<LinkApi, 'createObject'> &
    Partial<Pick<LinkApi, 'referenceBlock' | 'documentIdOf'>>
}

/** The headings and blocks one typed text asks for. */
export type Fragments = {
  query: LinkQuery
  /** The note `[[Note#` is in: its document and what it holds. */
  outline?: { documentId?: string; entries: OutlineEntry[] }
  /** Headings or blocks found anywhere. */
  found?: BlockHit[]
}

const clip = (text: string) =>
  text.length > 72 ? `${text.slice(0, 71).trimEnd()}…` : text

/**
 * The headings and blocks to offer. A heading is linked by its text, a block
 * by the id it is given when it is chosen: choosing writes `^id` into the
 * block, then the link.
 */
export function fragmentItems({
  fragments,
  queryClient,
  api,
}: Pick<Inputs, 'fragments' | 'queryClient'> & {
  api: Pick<LinkApi, 'referenceBlock' | 'documentIdOf'>
}): WikiSuggestion[] {
  if (!fragments) return []
  const { query, outline, found = [] } = fragments
  const wants = query.search.toLowerCase()
  const matches = (candidate: string) => candidate.toLowerCase().includes(wants)
  const reference = (
    documentId: string | undefined,
    note: string,
    entry: { id?: string; text: string },
  ) =>
    documentId
      ? (at: Query) =>
          void api
            .referenceBlock(queryClient, documentId, entry)
            .then((id) => insertLink(at, `${note}#^${id}`, null))
      : undefined
  switch (query.kind) {
    case 'heading':
      return (outline?.entries ?? [])
        .filter((e) => e.level && matches(e.text))
        .map((entry) => ({
          key: `heading:${entry.blockId}`,
          label: entry.text,
          detail: `H${entry.level}`,
          value: `${query.note}#${entry.text}`,
        }))
    case 'block':
      return (outline?.entries ?? [])
        .filter((e) => !e.level && e.text.trim() && matches(e.text))
        .map((entry) => ({
          key: `block:${entry.blockId}`,
          label: clip(entry.text),
          detail: `^${entry.blockId}`,
          value: `${query.note}#^${entry.blockId}`,
          run: reference(outline?.documentId, query.note, {
            id: entry.blockId,
            text: entry.text,
          }),
        }))
    case 'all-headings':
      return found.map((hit, index) => ({
        key: `all-heading:${hit.path}:${hit.line}:${index}`,
        label: hit.heading || clip(hit.text),
        detail: hit.title,
        value: `${hit.title}#${hit.heading || hit.text}`,
      }))
    default:
      return found.map((hit, index) => ({
        key: `all-block:${hit.path}:${hit.line}:${index}`,
        label: clip(hit.text),
        detail: hit.title,
        value: `${hit.title}#^${hit.blockId ?? ''}`,
        run: (at: Query) =>
          void api
            .documentIdOf({ path: hit.path, entryId: hit.entryId })
            .then((documentId) =>
              reference(documentId, hit.title, {
                id: hit.blockId,
                text: hit.text,
              })?.(at),
            ),
      }))
  }
}

function insertTag(query: Query, value: string) {
  const { view, range } = query
  const type = view.state.schema.nodes[noteTagNode.id]
  if (!type) return
  view.dispatch(
    view.state.tr.replaceWith(range.from, range.to, type.create({ value })),
  )
  view.focus()
}

/** The entries one typed text asks for, best first. */
export function suggestionItems({
  mode,
  text,
  hits = [],
  objects = [],
  tags = [],
  settings,
  narrowed,
  now,
  timeZone,
  api,
  fragments,
  queryClient,
}: Inputs): WikiSuggestion[] {
  if (mode === 'block' || (fragments && fragments.query.kind !== 'note')) {
    const { referenceBlock, documentIdOf } = api
    return referenceBlock && documentIdOf
      ? fragmentItems({
          fragments,
          queryClient,
          api: { referenceBlock, documentIdOf },
        })
      : []
  }
  if (mode === 'tag') {
    const typed = text.trim()
    const found = tags
      .filter((t) => t.tag.toLowerCase().includes(typed.toLowerCase()))
      .map((t) => ({
        key: `tag:${t.tag}`,
        label: `#${t.tag}`,
        detail: String(t.count),
        value: t.tag,
        run: (query: Query) => insertTag(query, t.tag),
      }))
    const exact = tags.some((t) => t.tag.toLowerCase() === typed.toLowerCase())
    return typed && !exact
      ? [
          ...found,
          {
            key: `tag:new:${typed}`,
            label: `#${typed}`,
            value: typed,
            run: (query) => insertTag(query, typed),
          },
        ]
      : found
  }

  const titles = new Map<string, number>()
  for (const hit of hits)
    titles.set(hit.title, (titles.get(hit.title) ?? 0) + 1)
  const notes: WikiSuggestion[] = hits.map((hit) => {
    // Two notes with one title are told apart by their path, as Obsidian does.
    const value =
      (titles.get(hit.title) ?? 0) > 1
        ? hit.path.replace(/\.md$/, '')
        : hit.title
    const alias = hit.matched === 'alias' ? hit.alias : undefined
    return {
      key: hit.path,
      // A note found by an alias shows it, and links under it: [[Robert Smith|Bob]].
      label: alias ? `${alias} \u2192 ${hit.title}` : hit.title,
      detail: hit.folder,
      value,
      ...(alias && { run: (query: Query) => insertLink(query, value, alias) }),
    }
  })
  if (mode === 'link') return notes

  const out: WikiSuggestion[] = []
  const search = narrowed ? narrowed.rest : text.trim()
  const parsed =
    search && !narrowed
      ? parseNaturalDate(search, { now, timeZone })
      : undefined
  if (parsed) {
    const value = dayTitle(parsed.instant, settings?.dayFormat, timeZone)
    out.push({
      key: `date:${value}`,
      label: readableDate(parsed, timeZone),
      detail: value,
      value,
    })
  }
  const objectItems = objects
    .filter((entry) =>
      narrowed ? entry.cls.id === narrowed.cls.id : !entry.cls.native,
    )
    .map((entry) => ({
      key: entry.ref,
      label: entry.title,
      detail: entry.cls.label,
      value: entry.title,
    }))
  out.push(...(narrowed ? objectItems : [...notes, ...objectItems]))
  if (narrowed && !narrowed.cls.native && narrowed.rest) {
    const { cls, rest } = narrowed
    out.push({
      key: `create:${cls.id}:${rest}`,
      label: `Create "${rest}" as ${cls.label}`,
      value: rest,
      run: (query) =>
        void api
          .createObject(cls.type, rest)
          .then(() => insertLink(query, rest, null)),
    })
  }
  return out
}

/**
 * Writes the note a person chose in the view its class starts its links in:
 * a line when the class says so, or the class names none.
 */
async function startLink(
  item: WikiSuggestion,
  at: Query,
  classes: readonly ObjectClass[],
  queryClient: QueryClient,
  api: LinkApi,
  source: string | undefined,
) {
  const { alias } = parseQuery(at.text)
  const found = await lookUp(api, source, item.value)
  const documentId = found?.documentId
  if (!documentId) return insertLink(at, item.value, alias)
  const note = await queryClient.ensureQueryData({
    queryKey: noteKey(documentId),
    queryFn: () => fetchNote(documentId),
  })
  const view = classLinkView(classes, note.markdown) ?? 'inline'
  if (view === 'inline') return insertLink(at, item.value, alias)
  insertLinkAs(at, item.value, { documentId, title: note.title }, view)
}

/** The open `[[`, `@` or `#` list of one note's editor. */
export function LinkSuggest({ store }: { store: WikiSuggestStore }) {
  const { api, documentId: source } = useNoteLinks()
  const queryClient = useQueryClient()
  const query = useStore(store, (s) => s.query)
  const mode = query ? modeOf(query.trigger) : undefined
  const text = useDeferredValue(query ? typedText(query) : '')
  const { registry } = useClassRegistry()
  const narrowed = useMemo(
    () => (mode === 'mention' ? narrowTo(registry.workspace, text) : undefined),
    [mode, registry, text],
  )
  const search = narrowed ? narrowed.rest : text.trim()
  const asked = useMemo(
    () => (mode === 'link' ? linkQuery(text) : undefined),
    [mode, text],
  )
  const fragment = asked && asked.kind !== 'note' ? asked : undefined

  // The headings and blocks of the note a `[[Note#` names, or of this one.
  const outline = useQuery({
    queryKey: ['theorem', 'note-suggest', 'outline', source, fragment],
    queryFn: async () => {
      if (fragment?.kind !== 'heading' && fragment?.kind !== 'block') return
      const documentId = fragment.note
        ? (await lookUp(api, source, fragment.note))?.documentId
        : source
      return {
        documentId,
        entries: documentId ? await api.outline(documentId) : [],
      }
    },
    enabled: fragment?.kind === 'heading' || fragment?.kind === 'block',
    staleTime: 10_000,
  })
  // Headings and blocks of every note: `[[##`, `[[^^` and `((`.
  const everywhere = mode === 'block' ? 'block' : fragment?.kind
  const found = useQuery({
    queryKey: ['theorem', 'note-suggest', 'everywhere', everywhere, search],
    queryFn: () =>
      api.searchBlocks(
        mode === 'block' ? text.trim() : (fragment?.search ?? ''),
        everywhere === 'all-headings' ? 'heading' : 'block',
      ),
    enabled:
      mode === 'block' ||
      fragment?.kind === 'all-headings' ||
      fragment?.kind === 'all-blocks',
    staleTime: 10_000,
  })
  const fragments = useMemo<Fragments | undefined>(
    () =>
      mode === 'block'
        ? {
            query: { kind: 'all-blocks', search: text.trim() },
            found: found.data,
          }
        : fragment && {
            query: fragment,
            outline: outline.data,
            found: found.data,
          },
    [mode, text, fragment, outline.data, found.data],
  )

  const hits = useQuery({
    queryKey: ['theorem', 'note-suggest', 'search', search],
    queryFn: () => api.search(search),
    enabled: (mode === 'link' || mode === 'mention') && !narrowed && !fragment,
    staleTime: 10_000,
  })
  const objects = useEveryObject(
    registry,
    search,
    'updated',
    mode === 'mention',
  )
  const tags = useQuery({
    queryKey: ['theorem', 'note-suggest', 'tags'],
    queryFn: api.tags,
    enabled: mode === 'tag',
    staleTime: 30_000,
  })
  const settings = useQuery({
    queryKey: ['theorem', 'note-settings'],
    queryFn: api.settings,
    enabled: mode === 'mention',
    staleTime: 60_000,
  })

  const items = useMemo(
    () =>
      mode
        ? suggestionItems({
            mode,
            text,
            hits: hits.data,
            objects: objects.entries,
            tags: tags.data,
            settings: settings.data,
            narrowed,
            api,
            fragments,
            queryClient,
          })
        : [],
    [
      mode,
      text,
      hits.data,
      objects.entries,
      tags.data,
      settings.data,
      narrowed,
      api,
      fragments,
      queryClient,
    ],
  )
  // A class can start its links as cards; only then is a chosen note looked up first.
  const startsAsBlock = useMemo(
    () =>
      registry.workspace.some((c) => {
        const view = notesExtension(c.type).linkView
        return !!view && view !== 'inline'
      }),
    [registry],
  )
  const listed = useMemo(
    () =>
      mode === 'link' && !fragment && startsAsBlock
        ? items.map((item): WikiSuggestion => ({
            ...item,
            run:
              item.run ??
              ((at) =>
                void startLink(
                  item,
                  at,
                  registry.workspace,
                  queryClient,
                  api,
                  source,
                )),
          }))
        : items,
    [mode, fragment, startsAsBlock, items, registry, queryClient, api, source],
  )
  if (!query || !mode) return null
  return (
    <SuggestList
      store={store}
      items={listed}
      empty=""
      label={
        mode === 'tag'
          ? 'Tags'
          : mode === 'mention'
            ? 'Mention'
            : mode === 'block'
              ? 'Link to a block'
              : fragment
                ? 'Link to a heading or block'
                : 'Link to a note'
      }
    />
  )
}
