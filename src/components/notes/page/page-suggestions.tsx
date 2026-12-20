// SOURCING: Editorcn's InsertMenu (editorjs-cn/react) for live `[[`, `((`, `@` and `#` inline triggers,
// Theorem's Files & Objects indexes (./page-link-api, lib/objects useEveryObject & useClassRegistry), and
// lib/dates/natural-date (chrono-node + date-fns) for `@tomorrow` and `@next friday`.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import { blockView } from '@theorem/automerge-editorjs'
import type {
  PageCapabilities,
  PageSession,
} from '@theorem/automerge-editorjs'
import { useCallback, useDeferredValue, useMemo, useState } from 'react'
import type { CaretTarget, ExecuteResult } from 'editorjs-cn/controller'
import { InsertMenu } from 'editorjs-cn/react'
import type { InsertMenuItem, InsertTriggerRange } from 'editorjs-cn/react'
import { parseWikiTarget } from '#/server/desktop/workspace/markdown'
import type { ObjectType } from '@/components/records/contract'
import { openSearch } from '@/components/workspace/search-dialog'
import {
  dayTitle,
  parseNaturalDate,
  readableDate,
} from '@/lib/dates/natural-date'
import type { ObjectClass } from '@/lib/objects/classes'
import type { ObjectEntry } from '@/lib/objects/library'
import { useClassRegistry } from '@/lib/objects/register'
import { useEveryObject } from '@/lib/objects/scoped'
import { newBlockId } from '@/lib/pages/markdown-blocks'
import { EMBED_LANGUAGE } from '@/lib/theorem/embeds'
import { fetchNote, noteKey } from '@/lib/theorem/notes'
import type {
  BlockHit,
  BlockMatch,
  OutlineEntry,
} from '@/lib/theorem/notes-index/blocks'
import type {
  LinkTarget,
  NoteSettings,
} from '@/lib/theorem/notes-index/resolve'
import { useNotesWorkspace } from '../notes-workspace-state'
import {
  classLinkView,
  linkBlockRef,
  linkQuery,
  lookUp,
  noteHrefForDocument,
  noteHrefForRecord,
  noteHrefForTag,
  noteHrefForTarget,
  parseLinkAlias,
  useNoteLinks,
} from './page-link-api'
import type { LinkApi, LinkQuery, LinkView } from './page-link-api'

export type SuggestMode = 'link' | 'mention' | 'tag' | 'block'

export const modeOf = (trigger: string): SuggestMode =>
  trigger.startsWith('@')
    ? 'mention'
    : trigger.startsWith('#')
      ? 'tag'
      : trigger.startsWith('((')
        ? 'block'
        : 'link'

export const typedText = (query: { trigger: string; text: string }) =>
  modeOf(query.trigger) === 'tag'
    ? query.trigger.slice(1) + query.text
    : query.text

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
  kind:
    | 'note'
    | 'fragment'
    | 'date'
    | 'object'
    | 'create-object'
    | 'tag'
  documentId?: string
  fragment?: string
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

/**
 * Locates the exact UTF-16 span `[from, to)` of the typed trigger + query inside the canonical block text,
 * accounting for list/checklist `<li>` newlines and any trailing closing brackets (`]]` or `))`).
 */
export function findTypedSpan(
  blockText: string,
  range: InsertTriggerRange,
  trigger: string,
  closeSequence?: string,
): { from: number; to: number; isEmbed: boolean; query: string } {
  const isEmbed =
    trigger === '[[' &&
    range.triggerStart > 0 &&
    range.before[range.triggerStart - 1] === '!'
  const query = range.before.slice(range.triggerStart + trigger.length)
  const token = `${isEmbed ? '!' : ''}${trigger}${query}`
  const expectedStart = isEmbed ? Math.max(0, range.start - 1) : range.start

  let bestFrom = -1
  let bestDistance = Number.POSITIVE_INFINITY
  if (token.length > 0) {
    let idx = blockText.indexOf(token)
    while (idx !== -1) {
      const distance = Math.abs(idx - expectedStart)
      if (distance < bestDistance) {
        bestDistance = distance
        bestFrom = idx
      }
      idx = blockText.indexOf(token, idx + 1)
    }
  }

  const from =
    bestFrom >= 0
      ? bestFrom
      : Math.max(0, Math.min(expectedStart, blockText.length))
  let to =
    bestFrom >= 0
      ? bestFrom + token.length
      : Math.max(from, Math.min(range.end, blockText.length))
  if (
    closeSequence !== undefined &&
    blockText.slice(to, to + closeSequence.length) === closeSequence
  ) {
    to += closeSequence.length
  }
  return { from, to, isEmbed, query }
}

function blockAllowsReferenceMark(
  capabilities: PageCapabilities | undefined,
  kind: string,
): boolean {
  if (capabilities === undefined) return true
  return (
    capabilities.kinds
      .get(kind)
      ?.marks.some((mark) => mark.key === 'reference') ?? false
  )
}

function recordReferenceTarget(
  objectRef: string | undefined,
): Record<string, unknown> | undefined {
  if (!objectRef) return undefined
  const colon = objectRef.indexOf(':')
  if (colon > 0 && colon < objectRef.length - 1) {
    return {
      type: 'record',
      id: objectRef.slice(colon + 1),
      class: objectRef.slice(0, colon),
    }
  }
  return { type: 'record', id: objectRef }
}

function documentReferenceTarget(
  docId: string,
  fragment?: string,
): Record<string, unknown> {
  const cleaned = fragment?.replace(/^#/, '')
  if (cleaned?.startsWith('^') && cleaned.length > 1) {
    return { type: 'document', id: docId, block: cleaned.slice(1) }
  }
  if (cleaned && cleaned.length > 0) {
    return { type: 'document', id: docId, heading: cleaned }
  }
  return { type: 'document', id: docId }
}

function writeInlineLink(
  edit: (label: string, run: (session: PageSession) => void) => ExecuteResult,
  capabilities: PageCapabilities | undefined,
  blockId: string,
  range: InsertTriggerRange,
  trigger: string,
  closeSequence: string | undefined,
  display: string,
  href: string,
  reference?: Record<string, unknown>,
) {
  edit('insert link', (session) => {
    const current = blockView(session.doc, blockId)
    const { from, to } = findTypedSpan(
      current.text,
      range,
      trigger,
      closeSequence,
    )
    if (to > from) session.deleteText(blockId, from, to - from)
    if (display.length > 0) {
      session.insertText(blockId, from, display)
      session.setMark(
        blockId,
        from,
        from + display.length,
        'link',
        href,
        'none',
      )
      if (
        reference !== undefined &&
        blockAllowsReferenceMark(capabilities, current.kind)
      ) {
        session.setMark(
          blockId,
          from,
          from + display.length,
          'reference',
          JSON.stringify(reference),
          'none',
        )
      }
    }
  })
}

function writeNoteEmbed(
  edit: (label: string, run: (session: PageSession) => void) => ExecuteResult,
  blockId: string,
  range: InsertTriggerRange,
  trigger: string,
  closeSequence: string | undefined,
  embedJson: string,
) {
  const embedId = newBlockId()
  edit('insert note embed', (session) => {
    const current = blockView(session.doc, blockId)
    const { from, to } = findTypedSpan(
      current.text,
      range,
      trigger,
      closeSequence,
    )
    const remaining = `${current.text.slice(0, from)}${current.text.slice(to)}`
    if (remaining.trim() === '') {
      session.createBlock(
        embedId,
        {
          kind: 'code',
          text: embedJson,
          attrs: { language: EMBED_LANGUAGE },
        },
        current.parent,
        { at: 'after', block: blockId },
      )
      session.trashBlock(blockId)
    } else {
      if (to > from) session.deleteText(blockId, from, to - from)
      session.createBlock(
        embedId,
        {
          kind: 'code',
          text: embedJson,
          attrs: { language: EMBED_LANGUAGE },
        },
        current.parent,
        { at: 'after', block: blockId },
      )
    }
  })
}

export function PageSuggestions({
  source,
  edit,
  capabilities,
}: {
  source: string
  edit: (label: string, run: (session: PageSession) => void) => ExecuteResult
  capabilities?: PageCapabilities
}) {
  const { api } = useNoteLinks()
  const queryClient = useQueryClient()
  const { registry } = useClassRegistry()

  const [linkText, setLinkText] = useState<string | null>(null)
  const [blockText, setBlockText] = useState<string | null>(null)
  const [mentionText, setMentionText] = useState<string | null>(null)
  const [tagText, setTagText] = useState<string | null>(null)

  const deferredLink = useDeferredValue(linkText ?? '')
  const deferredBlock = useDeferredValue(blockText ?? '')
  const deferredMention = useDeferredValue(mentionText ?? '')
  const deferredTag = useDeferredValue(tagText ?? '')

  const narrowed = useMemo(
    () =>
      mentionText !== null
        ? narrowTo(registry.workspace, deferredMention)
        : undefined,
    [mentionText, registry.workspace, deferredMention],
  )
  const mentionSearch = narrowed ? narrowed.rest : deferredMention.trim()

  const askedLink = useMemo(
    () => (linkText !== null ? linkQuery(deferredLink) : undefined),
    [linkText, deferredLink],
  )
  const linkFragment =
    askedLink && askedLink.kind !== 'note' ? askedLink : undefined

  const outlineQuery = useQuery({
    queryKey: ['theorem', 'note-suggest', 'outline', source, linkFragment],
    queryFn: async () => {
      if (
        linkFragment?.kind !== 'heading' &&
        linkFragment?.kind !== 'block'
      )
        return undefined
      const documentId = linkFragment.note
        ? (await lookUp(api, source, linkFragment.note))?.documentId
        : source
      return {
        documentId,
        entries: documentId ? await api.outline(documentId) : [],
      }
    },
    enabled:
      linkText !== null &&
      (linkFragment?.kind === 'heading' || linkFragment?.kind === 'block'),
    staleTime: 10_000,
  })

  const everywhereKind =
    blockText !== null ? 'all-blocks' : linkFragment?.kind
  const everywhereSearch =
    blockText !== null ? deferredBlock.trim() : (linkFragment?.search ?? '')

  const foundBlocks = useQuery({
    queryKey: [
      'theorem',
      'note-suggest',
      'everywhere',
      everywhereKind,
      everywhereSearch,
    ],
    queryFn: () =>
      api.searchBlocks(
        everywhereSearch,
        everywhereKind === 'all-headings' ? 'heading' : 'block',
      ),
    enabled:
      blockText !== null ||
      linkFragment?.kind === 'all-headings' ||
      linkFragment?.kind === 'all-blocks',
    staleTime: 10_000,
  })

  const linkHits = useQuery({
    queryKey: [
      'theorem',
      'note-suggest',
      'search',
      askedLink?.kind === 'note' ? askedLink.search : '',
    ],
    queryFn: () => api.search(askedLink?.kind === 'note' ? askedLink.search : ''),
    enabled: linkText !== null && askedLink?.kind === 'note',
    staleTime: 10_000,
  })

  const mentionNoteHits = useQuery({
    queryKey: ['theorem', 'note-suggest', 'search', mentionSearch],
    queryFn: () => api.search(mentionSearch),
    enabled: mentionText !== null && !narrowed,
    staleTime: 10_000,
  })

  const objects = useEveryObject(
    registry,
    mentionSearch,
    'updated',
    mentionText !== null,
  )

  const tags = useQuery({
    queryKey: ['theorem', 'note-suggest', 'tags'],
    queryFn: api.tags,
    enabled: tagText !== null && deferredTag.trim().length > 0,
    staleTime: 30_000,
  })

  const settings = useQuery({
    queryKey: ['theorem', 'note-settings'],
    queryFn: api.settings,
    enabled: mentionText !== null,
    staleTime: 60_000,
  })

  const commitSelection = useCallback(
    async (
      item: PageSuggestion,
      caret: CaretTarget,
      range: InsertTriggerRange,
      trigger: string,
      closeSequence?: string,
    ) => {
      const blockId = caret.at.blockId
      const typedQuery = range.before.slice(range.triggerStart + trigger.length)
      const { alias: explicitAlias } =
        trigger === '[[' ? parseLinkAlias(typedQuery) : { alias: null }
      const isEmbed =
        trigger === '[[' &&
        range.triggerStart > 0 &&
        range.before[range.triggerStart - 1] === '!'

      if (item.kind === 'tag') {
        writeInlineLink(
          edit,
          capabilities,
          blockId,
          range,
          trigger,
          closeSequence,
          `#${item.value}`,
          noteHrefForTag(item.value),
        )
        return
      }

      if (item.kind === 'create-object' && item.createType !== undefined) {
        await api.createObject(item.createType, item.value)
        writeInlineLink(
          edit,
          capabilities,
          blockId,
          range,
          trigger,
          closeSequence,
          item.value,
          noteHrefForTarget(item.value),
        )
        return
      }

      if (item.kind === 'object') {
        const href = item.documentId
          ? noteHrefForDocument(item.documentId)
          : noteHrefForRecord(item.objectRef ?? item.value)
        const reference = item.documentId
          ? documentReferenceTarget(item.documentId)
          : recordReferenceTarget(item.objectRef)
        writeInlineLink(
          edit,
          capabilities,
          blockId,
          range,
          trigger,
          closeSequence,
          item.value,
          href,
          reference,
        )
        return
      }

      if (item.kind === 'fragment') {
        let docId = item.documentId
        if (!docId && item.entryRef?.path) {
          docId = await api.documentIdOf({
            path: item.entryRef.path,
            entryId: item.entryRef.entryId,
          })
        }
        let fragment = item.fragment
        if (docId && item.blockMatch) {
          try {
            const refId = await api.referenceBlock(
              queryClient,
              docId,
              item.blockMatch,
            )
            fragment = `^${refId}`
          } catch {
            // Keep existing blockId fragment if already present.
          }
        }
        const parsed = parseWikiTarget(item.value)
        if (isEmbed && docId) {
          const embedRef = linkBlockRef(
            {
              documentId: docId,
              title: parsed.target || item.detail || 'Note',
              ...(fragment && !fragment.startsWith('^')
                ? { heading: fragment }
                : {}),
              ...(fragment?.startsWith('^')
                ? { block: fragment.slice(1) }
                : {}),
            },
            'embed',
          )
          writeNoteEmbed(
            edit,
            blockId,
            range,
            trigger,
            closeSequence,
            JSON.stringify(embedRef),
          )
          return
        }
        const display =
          explicitAlias ??
          item.alias ??
          (trigger === '((' ? item.label : item.value)
        const href = docId
          ? noteHrefForDocument(docId, fragment)
          : noteHrefForTarget(item.value)
        const reference = docId
          ? documentReferenceTarget(docId, fragment)
          : undefined
        writeInlineLink(
          edit,
          capabilities,
          blockId,
          range,
          trigger,
          closeSequence,
          display,
          href,
          reference,
        )
        return
      }

      // `note` or `date`: look up target documentId and check class default linkView when `[[` or `![[`.
      let docId = item.documentId
      if (!docId && item.entryRef?.path) {
        docId = await api.documentIdOf({
          path: item.entryRef.path,
          entryId: item.entryRef.entryId,
        })
      }
      if (!docId) {
        const found = await lookUp(api, source, item.value)
        docId = found?.documentId
      }

      if (docId && (isEmbed || trigger === '[[')) {
        let preferredView: LinkView = isEmbed ? 'embed' : 'inline'
        let noteTitle = item.value
        if (!isEmbed) {
          try {
            const targetNote = await queryClient.ensureQueryData({
              queryKey: noteKey(docId),
              queryFn: () => fetchNote(docId),
            })
            noteTitle = targetNote.title || item.value
            preferredView =
              classLinkView(registry.workspace, targetNote.markdown) ?? 'inline'
          } catch {
            preferredView = 'inline'
          }
        }
        if (preferredView !== 'inline') {
          const embedRef = linkBlockRef(
            { documentId: docId, title: noteTitle },
            preferredView,
          )
          writeNoteEmbed(
            edit,
            blockId,
            range,
            trigger,
            closeSequence,
            JSON.stringify(embedRef),
          )
          return
        }
      }

      const display = explicitAlias ?? item.alias ?? item.value
      const href = docId
        ? noteHrefForDocument(docId)
        : noteHrefForTarget(item.value)
      const reference = docId ? documentReferenceTarget(docId) : undefined
      writeInlineLink(
        edit,
        capabilities,
        blockId,
        range,
        trigger,
        closeSequence,
        display,
        href,
        reference,
      )
    },
    [api, capabilities, edit, queryClient, registry.workspace, source],
  )

  const toMenuItems = useCallback(
    (
      list: readonly PageSuggestion[],
      trigger: string,
      closeSequence?: string,
    ): InsertMenuItem[] =>
      list.map((item) => ({
        id: item.key,
        label: item.label,
        detail: item.detail,
        prefiltered: true,
        onSelect: (caret, range) =>
          commitSelection(item, caret, range, trigger, closeSequence),
      })),
    [commitSelection],
  )

  const linkMenuItems = useCallback(
    (query: string): readonly InsertMenuItem[] => {
      const asked = linkQuery(query)
      const frag = asked.kind !== 'note' ? asked : undefined
      const suggestions = suggestionItems({
        mode: 'link',
        text: query,
        hits: linkHits.data,
        api,
        fragments: frag
          ? {
              query: frag,
              outline: outlineQuery.data,
              found: foundBlocks.data,
            }
          : undefined,
        queryClient,
      })
      const { target } = parseLinkAlias(query)
      if (
        asked.kind === 'note' &&
        target.length > 0 &&
        !suggestions.some(
          (s) => s.value.toLowerCase() === target.toLowerCase(),
        )
      ) {
        return toMenuItems(
          [
            ...suggestions,
            {
              kind: 'note',
              key: `new-note:${target}`,
              label: target,
              detail: 'New note',
              value: target,
            },
          ],
          '[[',
          ']]',
        )
      }
      return toMenuItems(suggestions, '[[', ']]')
    },
    [api, foundBlocks.data, linkHits.data, outlineQuery.data, queryClient, toMenuItems],
  )

  const blockMenuItems = useCallback(
    (query: string): readonly InsertMenuItem[] =>
      toMenuItems(
        suggestionItems({
          mode: 'block',
          text: query,
          api,
          fragments: {
            query: { kind: 'all-blocks', search: query.trim() },
            found: foundBlocks.data,
          },
          queryClient,
        }),
        '((',
        '))',
      ),
    [api, foundBlocks.data, queryClient, toMenuItems],
  )

  const mentionMenuItems = useCallback(
    (query: string): readonly InsertMenuItem[] =>
      toMenuItems(
        suggestionItems({
          mode: 'mention',
          text: query,
          hits: mentionNoteHits.data,
          objects: objects.entries,
          settings: settings.data,
          narrowed: narrowTo(registry.workspace, query),
          api,
          queryClient,
        }),
        '@',
      ),
    [
      api,
      mentionNoteHits.data,
      objects.entries,
      queryClient,
      registry.workspace,
      settings.data,
      toMenuItems,
    ],
  )

  const tagMenuItems = useCallback(
    (query: string): readonly InsertMenuItem[] =>
      toMenuItems(
        suggestionItems({
          mode: 'tag',
          text: query,
          tags: tags.data,
          api,
        }),
        '#',
      ),
    [api, tags.data, toMenuItems],
  )

  return (
    <>
      <InsertMenu
        trigger="[["
        allowSpaces
        closeSequence="]]"
        maxQuery={80}
        label={
          linkFragment ? 'Link to a heading or block' : 'Link to a note'
        }
        emptyLabel="No matching notes"
        items={linkMenuItems}
        onQueryChange={useCallback((q: string | null) => setLinkText(q), [])}
      />
      <InsertMenu
        trigger="(("
        allowSpaces
        closeSequence="))"
        maxQuery={80}
        label="Link to a block"
        emptyLabel="No matching blocks"
        items={blockMenuItems}
        onQueryChange={useCallback((q: string | null) => setBlockText(q), [])}
      />
      <InsertMenu
        trigger="@"
        allowSpaces
        maxQuery={64}
        label="Mention"
        emptyLabel="No matches"
        items={mentionMenuItems}
        onQueryChange={useCallback((q: string | null) => setMentionText(q), [])}
      />
      <InsertMenu
        trigger="#"
        hideWhenEmpty
        maxQuery={48}
        label="Tags"
        items={tagMenuItems}
        onQueryChange={useCallback((q: string | null) => setTagText(q), [])}
      />
    </>
  )
}

/** Handles clicks on internal `/notes?...` links (unresolved targets, records, tags) and standalone `/notes/<id>` links. */
export function openSpecialNoteHref(
  href: string,
  beside: boolean,
):
  | { kind: 'target'; target: string }
  | { kind: 'handled' }
  | { kind: 'document'; documentId: string; fragment?: string }
  | null {
  if (href.startsWith('/notes?')) {
    const url = new URL(href, 'http://notes.invalid')
    const record = url.searchParams.get('record')
    if (record) {
      useNotesWorkspace
        .getState()
        .open({ kind: 'record', key: record }, { beside })
      return { kind: 'handled' }
    }
    const tag = url.searchParams.get('tag')
    if (tag) {
      openSearch(`tag:#${tag}`)
      return { kind: 'handled' }
    }
    const target = url.searchParams.get('target')
    if (target) return { kind: 'target', target }
    return null
  }
  if (href.startsWith('/notes/')) {
    const url = new URL(href, 'http://notes.invalid')
    const rawId = url.pathname.slice('/notes/'.length)
    if (!rawId || rawId.includes('/')) return null
    const documentId = decodeURIComponent(rawId)
    const fragment = url.hash ? decodeURIComponent(url.hash.slice(1)) : undefined
    return { kind: 'document', documentId, fragment: fragment || undefined }
  }
  return null
}

/** Handles clicks on standalone `<span data-mark="reference" data-value="...">` marks without an enclosing `<a>`. */
export function openNativeReferenceMark(
  rawValue: string,
  beside: boolean,
):
  | { kind: 'handled' }
  | { kind: 'document'; documentId: string; fragment?: string }
  | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawValue)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const record = parsed as Record<string, unknown>
  const type = typeof record.type === 'string' ? record.type : undefined
  const id = typeof record.id === 'string' ? record.id : undefined
  if (!type || !id) return null
  if (type === 'document') {
    const block =
      typeof record.block === 'string' && record.block
        ? `^${record.block}`
        : undefined
    const heading =
      !block && typeof record.heading === 'string' && record.heading
        ? record.heading
        : undefined
    return {
      kind: 'document',
      documentId: id,
      fragment: block ?? heading,
    }
  }
  if (type === 'record') {
    const cls =
      typeof record.class === 'string' && record.class
        ? record.class
        : undefined
    const key = cls ? `${cls}:${id}` : id
    useNotesWorkspace.getState().open({ kind: 'record', key }, { beside })
    return { kind: 'handled' }
  }
  return null
}
