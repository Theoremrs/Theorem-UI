// SOURCING: lib/dates/natural-date (chrono-node + date-fns) for `@tomorrow` and `@next friday`, lib/objects
// (the class registry's entries) and ./page-link-api (`LinkApi`, `LinkQuery`).
//
// What a typed `[[`, `((`, `@` or `#` offers: the entries one text asks for, from what the indexes answered.
// No query and no page here; ./page-suggestions asks, ./page-suggest-write writes.
import type { QueryClient } from '@tanstack/react-query'
import type { ObjectType } from '@/components/records/contract'
import {
  dayTitle,
  parseNaturalDate,
  readableDate,
} from '@/lib/dates/natural-date'
import type { ObjectClass } from '@/lib/objects/classes'
import type { ObjectEntry } from '@/lib/objects/library'
import type {
  BlockHit,
  BlockMatch,
  OutlineEntry,
} from '@/lib/theorem/notes-index/blocks'
import type {
  LinkTarget,
  NoteSettings,
} from '@/lib/theorem/notes-index/resolve'
import type { LinkApi, LinkQuery } from './page-link-api'

export type SuggestMode = 'link' | 'mention' | 'tag' | 'block'

export const modeOf = (trigger: string): SuggestMode =>
  trigger.startsWith('@')
    ? 'mention'
    : trigger.startsWith('#')
      ? 'tag'
      : trigger.startsWith('((')
        ? 'block'
        : 'link'

/** `@Person/Ada` names the class Person and searches Ada; undefined without a class. */
export function narrowTo(classes: readonly ObjectClass[], text: string) {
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

export type Fragments = {
  query: LinkQuery
  outline?: { documentId?: string; entries: OutlineEntry[] }
  found?: BlockHit[]
}

export type PageSuggestion = {
  key: string
  label: string
  detail?: string
  value: string
  alias?: string
  kind: 'note' | 'fragment' | 'date' | 'object' | 'create-object' | 'tag'
  documentId?: string
  fragment?: string
  headingBlockId?: string
  entryRef?: { path?: string; entryId?: string }
  blockMatch?: BlockMatch
  objectRef?: string
  createType?: ObjectType
  run?: () => Promise<void> | void
}

type SuggestionInputs = {
  mode: SuggestMode
  text: string
  hits?: LinkTarget[]
  objects?: ObjectEntry[]
  tags?: Array<{ tag: string; count: number }>
  settings?: NoteSettings
  narrowed?: { cls: ObjectClass; rest: string }
  now?: Date
  timeZone?: string
  fragments?: Fragments
  queryClient?: QueryClient
  api: Pick<LinkApi, 'createObject'> &
    Partial<Pick<LinkApi, 'referenceBlock' | 'documentIdOf'>>
}

const clip = (text: string) =>
  text.length > 72 ? `${text.slice(0, 71).trimEnd()}…` : text

export function fragmentItems({
  fragments,
}: Pick<SuggestionInputs, 'fragments'>): PageSuggestion[] {
  if (!fragments) return []
  const { query, outline, found = [] } = fragments
  const wants = query.search.toLowerCase()
  const matches = (candidate: string) => candidate.toLowerCase().includes(wants)
  switch (query.kind) {
    case 'heading':
      return (outline?.entries ?? [])
        .filter((e) => e.level && matches(e.text))
        .map((entry) => ({
          kind: 'fragment' as const,
          key: `heading:${entry.blockId}`,
          label: entry.text,
          detail: `H${entry.level}`,
          value: `${query.note}#${entry.text}`,
          documentId: outline?.documentId,
          fragment: entry.text,
          headingBlockId: entry.blockId,
        }))
    case 'block':
      return (outline?.entries ?? [])
        .filter((e) => !e.level && e.text.trim() && matches(e.text))
        .map((entry) => ({
          kind: 'fragment' as const,
          key: `block:${entry.blockId}`,
          label: clip(entry.text),
          detail: `^${entry.blockId}`,
          value: `${query.note}#^${entry.blockId}`,
          documentId: outline?.documentId,
          fragment: `^${entry.blockId}`,
          blockMatch: { id: entry.blockId, text: entry.text },
        }))
    case 'all-headings':
      return found.map((hit, index) => ({
        kind: 'fragment' as const,
        key: `all-heading:${hit.path}:${hit.line}:${index}`,
        label: hit.heading || clip(hit.text),
        detail: hit.title,
        value: `${hit.title}#${hit.heading || hit.text}`,
        fragment: hit.heading || hit.text,
        headingBlockId: hit.blockId,
        entryRef: { path: hit.path, entryId: hit.entryId },
      }))
    default:
      return found.map((hit, index) => ({
        kind: 'fragment' as const,
        key: `all-block:${hit.path}:${hit.line}:${index}`,
        label: clip(hit.text),
        detail: hit.title,
        value: `${hit.title}#^${hit.blockId ?? ''}`,
        fragment: hit.blockId ? `^${hit.blockId}` : undefined,
        entryRef: { path: hit.path, entryId: hit.entryId },
        blockMatch: { id: hit.blockId, text: hit.text },
      }))
  }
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
}: SuggestionInputs): PageSuggestion[] {
  if (mode === 'block' || (fragments && fragments.query.kind !== 'note')) {
    return api.referenceBlock && api.documentIdOf
      ? fragmentItems({ fragments })
      : []
  }
  if (mode === 'tag') {
    const typed = text.trim()
    if (!/^[\p{L}_][\p{L}\p{N}_/-]*$/u.test(typed)) return []
    const found = tags
      .filter((t) => t.tag.toLowerCase().includes(typed.toLowerCase()))
      .map((t) => ({
        kind: 'tag' as const,
        key: `tag:${t.tag}`,
        label: `#${t.tag}`,
        detail: String(t.count),
        value: t.tag,
      }))
    const exact = tags.some((t) => t.tag.toLowerCase() === typed.toLowerCase())
    return typed && !exact
      ? [
          ...found,
          {
            kind: 'tag' as const,
            key: `tag:new:${typed}`,
            label: `#${typed}`,
            value: typed,
          },
        ]
      : found
  }

  const titles = new Map<string, number>()
  for (const hit of hits)
    titles.set(hit.title, (titles.get(hit.title) ?? 0) + 1)
  const notes: PageSuggestion[] = hits.map((hit) => {
    const value =
      (titles.get(hit.title) ?? 0) > 1
        ? hit.path.replace(/\.md$/, '')
        : hit.title
    const alias = hit.matched === 'alias' ? hit.alias : undefined
    return {
      kind: 'note',
      key: hit.path,
      label: alias ? `${alias} \u2192 ${hit.title}` : hit.title,
      detail: hit.folder,
      value,
      ...(alias ? { alias } : {}),
      entryRef: { path: hit.path, entryId: hit.entryId },
    }
  })
  if (mode === 'link') return notes

  const out: PageSuggestion[] = []
  const search = narrowed ? narrowed.rest : text.trim()
  const parsed =
    search && !narrowed
      ? parseNaturalDate(search, { now, timeZone })
      : undefined
  if (parsed) {
    const value = dayTitle(parsed.instant, settings?.dayFormat, timeZone)
    out.push({
      kind: 'date',
      key: `date:${value}`,
      label: readableDate(parsed, timeZone),
      detail: value,
      value,
    })
  }
  const objectItems: PageSuggestion[] = objects
    .filter((entry) =>
      narrowed ? entry.cls.id === narrowed.cls.id : !entry.cls.native,
    )
    .map((entry) => ({
      kind: 'object',
      key: entry.ref,
      label: entry.title,
      detail: entry.cls.label,
      value: entry.title,
      objectRef: entry.ref,
      documentId: entry.documentId,
    }))
  out.push(...(narrowed ? objectItems : [...notes, ...objectItems]))
  if (narrowed && !narrowed.cls.native && narrowed.rest) {
    const { cls, rest } = narrowed
    out.push({
      kind: 'create-object',
      key: `create:${cls.id}:${rest}`,
      label: `Create "${rest}" as ${cls.label}`,
      value: rest,
      createType: cls.type,
      run: () => api.createObject(cls.type, rest),
    })
  }
  return out
}
