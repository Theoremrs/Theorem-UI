// SOURCING: Vault's wiki-suggest (the trigger reducer, the store, the list at the caret and chooseSuggestion), @tanstack/react-query for the Files search, tags and settings, lib/objects useEveryObject and useClassRegistry for the objects an `@` offers (the same list the Ask composer and Library read), lib/dates/natural-date (chrono-node, date-fns) for `@next friday`, note-views' tag node for `#`.
//
// What typing `[[`, `@` and `#` in a note offers: notes and objects from the
// Files index, a day from natural language, a class to narrow to with
// `@Person/`, and the vault's tags. Choosing writes the same link node `[[`
// writes, or a tag node.
import { useQuery } from '@tanstack/react-query'
import { useDeferredValue, useMemo } from 'react'
import type { Trigger } from 'prosemirror-autocomplete'
import { useStore } from 'zustand'
import {
  SuggestList,
  WIKILINK_TRIGGERS,
  insertLink,
} from '@/components/handlers/markdown/wiki-suggest'
import type {
  Query,
  WikiSuggestStore,
  WikiSuggestion,
} from '@/components/handlers/markdown/wiki-suggest'
import type { ObjectClass } from '@/lib/objects/classes'
import type { ObjectEntry } from '@/lib/objects/library'
import { useClassRegistry } from '@/lib/objects/register'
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
import { useNoteLinks } from './link-api'
import type { LinkApi } from './link-api'
import { noteTagNode } from './note-syntax'

/** `[[` as Vault has it, `@` after a space or the line's start, `#` once a letter follows it. */
export const NOTE_TRIGGERS: Array<Trigger> = [
  ...WIKILINK_TRIGGERS,
  { name: 'mention', trigger: '@' },
  { name: 'tag', trigger: /(?:^|[^\p{L}\p{N}_/#&])(#[\p{L}_])$/u },
]

export type SuggestMode = 'link' | 'mention' | 'tag'

export const modeOf = (trigger: string): SuggestMode =>
  trigger.startsWith('@') ? 'mention' : trigger.startsWith('#') ? 'tag' : 'link'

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
  api: Pick<LinkApi, 'createObject'>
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
}: Inputs): WikiSuggestion[] {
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

/** The open `[[`, `@` or `#` list of one note's editor. */
export function LinkSuggest({ store }: { store: WikiSuggestStore }) {
  const { api } = useNoteLinks()
  const query = useStore(store, (s) => s.query)
  const mode = query ? modeOf(query.trigger) : undefined
  const text = useDeferredValue(query ? typedText(query) : '')
  const { registry } = useClassRegistry()
  const narrowed = useMemo(
    () => (mode === 'mention' ? narrowTo(registry.workspace, text) : undefined),
    [mode, registry, text],
  )
  const search = narrowed ? narrowed.rest : text.trim()

  const hits = useQuery({
    queryKey: ['theorem', 'note-suggest', 'search', search],
    queryFn: () => api.search(search),
    enabled: !!mode && mode !== 'tag' && !narrowed,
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
    ],
  )
  if (!query || !mode) return null
  return (
    <SuggestList
      store={store}
      items={items}
      empty=""
      label={
        mode === 'tag'
          ? 'Tags'
          : mode === 'mention'
            ? 'Mention'
            : 'Link to a note'
      }
    />
  )
}
