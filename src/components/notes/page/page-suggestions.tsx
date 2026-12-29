// SOURCING: Editorcn's InsertMenu (editorjs-cn/react) for live `[[`, `((`, `@` and `#` inline triggers,
// Theorem's Files & Objects indexes (./page-link-api, lib/objects useEveryObject & useClassRegistry),
// ./page-suggest-items (what a typed text offers) and ./page-suggest-write (what a pick writes).
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { fromElement, fromItems } from '@theorem/automerge-editorjs'
import type { PageCapabilities, PageSession } from '@theorem/automerge-editorjs'
import { useCallback, useDeferredValue, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CaretTarget, EditorController, ExecuteResult } from 'editorjs-cn/controller'
import { InsertMenu, useEditorcn } from 'editorjs-cn/react'
import type { InsertMenuItem, InsertTriggerRange } from 'editorjs-cn/react'
import { useClassRegistry } from '@/lib/objects/register'
import { useEveryObject } from '@/lib/objects/scoped'
import { TAG_TEXT, parseLinkAlias } from '@/lib/pages/inline-syntax'
import { linkQuery, lookUp, useNoteLinks } from './page-link-api'
import { narrowTo, suggestionItems } from './page-suggest-items'
import type { PageSuggestion } from './page-suggest-items'
import { PageBlockRefs } from './page-block-refs'
import { commitSuggestion, planSelection } from './page-suggest-write'
import type { TypedQuery } from './page-suggest-write'

export { findTypedSpan } from './page-suggest-write'
export {
  fragmentItems,
  modeOf,
  narrowTo,
  suggestionItems,
} from './page-suggest-items'
export type {
  Fragments,
  PageSuggestion,
  SuggestMode,
} from './page-suggest-items'
export { openNativeReferenceMark, openSpecialNoteHref } from './page-link-open'

/** `text` less the closing sequence it ends with, when it does: a query typed through `]]`. */
const withoutClose = (text: string, closeSequence: string | undefined) =>
  closeSequence !== undefined && text.endsWith(closeSequence)
    ? text.slice(0, -closeSequence.length)
    : text

/** Translate the menu's DOM offset using the same text readers that write the page, including list lines. */
function queryAtCaret(
  controller: EditorController,
  caret: CaretTarget,
  range: InsertTriggerRange,
  trigger: string,
  closeSequence: string | undefined,
): TypedQuery | null {
  const root = controller.root
  const document = root?.ownerDocument
  const selection = document?.getSelection()
  const node = selection?.focusNode
  if (!root || !document || !selection?.isCollapsed || !node) return null
  const element = node instanceof Element ? node : node.parentElement
  const editable = element?.closest('[contenteditable="true"]')
  const block = editable?.closest<HTMLElement>('.ce-block')
  if (!editable || !block || !root.contains(block) || block.dataset.id !== caret.at.blockId) return null
  const current = controller.captureSelection()
  if (
    current?.kind !== 'caret' || current.documentId !== caret.documentId ||
    current.at.blockId !== caret.at.blockId || current.at.offset !== caret.at.offset
  ) return null
  const prefix = document.createRange()
  prefix.selectNodeContents(editable)
  prefix.setEnd(node, selection.focusOffset)
  const contents = prefix.cloneContents()
  const list = editable.matches('ol, ul')
  const text = list ? fromItems(contents, false).text : fromElement(contents).text
  return {
    blockId: caret.at.blockId,
    range,
    caret: text.length - (caret.at.offset - range.end),
    trigger,
    closeSequence,
  }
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
  const { controller, announce } = useEditorcn()
  const mounted = useRef<EditorController | null>(null)
  useLayoutEffect(() => {
    mounted.current = controller
    return () => {
      mounted.current = null
    }
  }, [controller])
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
    // Keyed by the note asked about, not by what is typed after it: the typed part filters what is held.
    queryKey: [
      'theorem',
      'note-suggest',
      'outline',
      source,
      linkFragment?.kind,
      linkFragment && 'note' in linkFragment ? linkFragment.note : undefined,
    ],
    queryFn: async () => {
      if (linkFragment?.kind !== 'heading' && linkFragment?.kind !== 'block')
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

  const everywhereKind = blockText !== null ? 'all-blocks' : linkFragment?.kind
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
    queryFn: () =>
      api.search(askedLink?.kind === 'note' ? askedLink.search : ''),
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
      closeSequence: string | undefined,
      live?: () => { caret: CaretTarget; range: InsertTriggerRange } | null,
    ) => {
      const at = queryAtCaret(controller, caret, range, trigger, closeSequence)
      if (at === null) {
        announce('The typed reference changed. Pick the suggestion again.')
        return
      }
      const typedQuery = withoutClose(
        range.before.slice(range.triggerStart + trigger.length),
        closeSequence,
      )
      const isEmbed =
        trigger === '[[' &&
        range.triggerStart > 0 &&
        range.before[range.triggerStart - 1] === '!'
      const stillMounted = () => mounted.current === controller && controller.root?.isConnected === true
      const result = await commitSuggestion(
        edit,
        capabilities,
        at,
        () => planSelection(
          item,
          { api, queryClient, classes: registry.workspace, source, trigger, typedQuery },
          isEmbed,
        ),
        stillMounted,
        () => {
          const current = live?.()
          return current ? queryAtCaret(controller, current.caret, current.range, trigger, closeSequence) : null
        },
      )
      if (stillMounted() && (result.status === 'conflict' || result.status === 'refused')) {
        announce(result.message)
      }
    },
    [announce, api, capabilities, controller, edit, queryClient, registry.workspace, source],
  )

  /** `[[Note]]` typed through its closing brackets becomes a link (an embed after `!`), resolved or not. */
  const completeLink = useCallback(
    async (typed: {
      query: string
      caret: CaretTarget
      range: InsertTriggerRange
    }) => {
      const { target } = parseLinkAlias(typed.query)
      if (!target.trim()) return
      const item: PageSuggestion = {
        kind: 'note',
        key: `typed:${target}`,
        label: target,
        value: target.trim(),
      }
      await commitSelection(item, typed.caret, typed.range, '[[', ']]')
    },
    [commitSelection],
  )

  /** `#tag` followed by a space becomes a tag link; the space stays. */
  const completeTag = useCallback(
    async (typed: {
      query: string
      caret: CaretTarget
      range: InsertTriggerRange
    }) => {
      if (!TAG_TEXT.test(typed.query)) return
      const { range } = typed
      const item: PageSuggestion = {
        kind: 'tag',
        key: `typed:${typed.query}`,
        label: `#${typed.query}`,
        value: typed.query,
      }
      const withoutSpace = {
        ...range,
        before: range.before.slice(0, -1),
        end: range.end - 1,
      }
      await commitSelection(item, typed.caret, withoutSpace, '#', undefined)
    },
    [commitSelection],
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
        onSelect: (caret, range, live) =>
          commitSelection(item, caret, range, trigger, closeSequence, live),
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
        !suggestions.some((s) => s.value.toLowerCase() === target.toLowerCase())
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
    [
      api,
      foundBlocks.data,
      linkHits.data,
      outlineQuery.data,
      queryClient,
      toMenuItems,
    ],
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
      <PageBlockRefs source={source} />
      <InsertMenu
        trigger="[["
        requiresMark="link"
        onComplete={completeLink}
        allowSpaces
        closeSequence="]]"
        maxQuery={80}
        label={linkFragment ? 'Link to a heading or block' : 'Link to a note'}
        emptyLabel="No matching notes"
        items={linkMenuItems}
        onQueryChange={useCallback((q: string | null) => setLinkText(q), [])}
      />
      <InsertMenu
        trigger="(("
        requiresMark="link"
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
        requiresMark="link"
        allowSpaces
        maxQuery={64}
        label="Mention"
        emptyLabel="No matches"
        items={mentionMenuItems}
        onQueryChange={useCallback((q: string | null) => setMentionText(q), [])}
      />
      <InsertMenu
        trigger="#"
        requiresMark="link"
        onComplete={completeTag}
        hideWhenEmpty
        maxQuery={48}
        label="Tags"
        items={tagMenuItems}
        onQueryChange={useCallback((q: string | null) => setTagText(q), [])}
      />
    </>
  )
}
