// SOURCING: @prosemirror-adapter/react (wikilinks, tags and embeds as React node views through Milkdown's $view, as handlers/markdown/views.tsx does for folders), @tanstack/react-query (each link's resolution), Vault's callout view and wikilink styles (.theorem-wikilink), the chrome menu's look for the candidates picker, handlers/pdf (PdfAtPage) and file-sync's useFileBytes for an embedded file.
//
// Notes' links are anchors (`a.note-link`) so the navigation lane's peek and
// open-target behaviour attach to them as to any link. A link resolves through
// the Files index from the note it is written in; clicking follows it, and
// clicking an unresolved one makes its note.
import { $view } from '@milkdown/kit/utils'
import { useNodeViewContext } from '@prosemirror-adapter/react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { parseWikiTarget } from '#/server/desktop/workspace/markdown'
import { calloutView } from '@/components/handlers/markdown/views'
import {
  nodeViewFactoryCtx,
  wikiEmbedNode,
  wikiLinkNode,
} from '@/components/handlers/markdown/syntax'
import type { WikiAttrs } from '@/components/handlers/markdown/syntax'
import { menuItem, useChromeMenuGlass } from '@/components/shell/chrome-menu'
import { linkState } from '@/lib/theorem/notes-index/resolve'
import type { LinkCandidate } from '@/lib/theorem/notes-index/resolve'
import { ViewSwitch, inlineToBlock } from '../blocks/link-view'
import type { LinkTarget, LinkView } from '../blocks/link-view'
import { followLink, lookUp, openCandidate } from './follow-link'
import { useNoteLinks } from './link-api'
import { noteTagNode } from './note-syntax'
import { EmbedBody } from './note-embed'

/** Every link's resolution is cached under this key, by source note and target. */
export const noteLinkKey = ['theorem', 'note-link'] as const

function CandidatePicker({
  candidates,
  anchor,
  onPick,
  onClose,
}: {
  candidates: LinkCandidate[]
  anchor: DOMRect
  onPick: (candidate: LinkCandidate) => void
  onClose: () => void
}) {
  const { attach, className } = useChromeMenuGlass()
  return createPortal(
    <div
      ref={attach}
      role="listbox"
      aria-label="Which note"
      data-slot="note-link-candidates"
      className={`fixed z-50 max-h-72 w-72 overflow-y-auto ${className}`}
      style={{ left: anchor.left, top: anchor.bottom + 4 }}
      onMouseDown={(event) => event.preventDefault()}
      onKeyDown={(event) => event.key === 'Escape' && onClose()}
    >
      {candidates.map((candidate) => (
        <div
          key={candidate.path}
          role="option"
          aria-selected={false}
          tabIndex={0}
          className={menuItem}
          onClick={() => onPick(candidate)}
          onKeyDown={(event) => event.key === 'Enter' && onPick(candidate)}
        >
          <span className="min-w-0 flex-1 truncate">{candidate.title}</span>
          <span className="max-w-[60%] shrink-0 truncate text-xs text-ink-faint">
            {candidate.path}
          </span>
        </div>
      ))}
    </div>,
    document.body,
  )
}

/** A wikilink or `@` mention: the same node, drawn as an anchor. */
export function NoteLink({
  value,
  alias,
  selected,
  onView,
}: {
  value: string
  alias: string | null
  selected?: boolean
  /** Shows this link as a card, a wide card or the note instead of a line. */
  onView?: (view: LinkView, target: LinkTarget) => void
}) {
  const { documentId: source, api } = useNoteLinks()
  const queryClient = useQueryClient()
  const { target, heading, block } = parseWikiTarget(value)
  const found = useQuery({
    queryKey: [...noteLinkKey, source ?? '', target],
    queryFn: () => lookUp(api, source, value),
    enabled: !!target,
    staleTime: 30_000,
  })
  const [picking, setPicking] = useState<{
    candidates: LinkCandidate[]
    anchor: DOMRect
  }>()
  // A link to a heading or block the note no longer has is as unresolved as a missing note.
  const state = found.data && linkState(found.data.resolution)
  const resolved = target
    ? state === 'true' && found.data?.resolution.fragment?.exists === false
      ? 'false'
      : state
    : 'true'
  const documentId = target ? found.data?.documentId : source
  const fragment = block ? `^${block}` : heading
  const entryId = found.data?.resolution.entryId

  return (
    <>
      <a
        className="note-link theorem-wikilink"
        data-note-link={value}
        data-entry-id={entryId}
        data-resolved={resolved}
        data-unresolved={resolved === 'false' || undefined}
        data-selected={selected || undefined}
        href={
          documentId
            ? `/notes/${documentId}${fragment ? `#${fragment}` : ''}`
            : undefined
        }
        onClick={(event) => {
          // The navigation lane's modifiers act before a plain follow.
          if (event.metaKey || event.ctrlKey || event.shiftKey) return
          event.preventDefault()
          const anchor = event.currentTarget.getBoundingClientRect()
          void followLink(api, source, value).then((followed) => {
            if (followed.kind === 'ambiguous')
              setPicking({ candidates: followed.candidates, anchor })
            if (followed.kind === 'created') {
              // The link resolves now, without the source being edited.
              queryClient.setQueryData([...noteLinkKey, source ?? '', target], {
                resolution: {
                  path: target,
                  entryId: `doc:${followed.documentId}`,
                  candidates: [],
                },
                documentId: followed.documentId,
              })
            }
          })
        }}
      >
        {alias ?? value}
      </a>
      {selected && onView && documentId && (
        <ViewSwitch
          value="inline"
          onChange={(view) =>
            onView(view, { documentId, title: target, heading, block })
          }
        />
      )}
      {picking && (
        <CandidatePicker
          candidates={picking.candidates}
          anchor={picking.anchor}
          onClose={() => setPicking(undefined)}
          onPick={(candidate) => {
            setPicking(undefined)
            void openCandidate(api, candidate)
          }}
        />
      )}
    </>
  )
}

function WikiLinkView() {
  const { node, selected, view, getPos } = useNodeViewContext()
  const { value, alias } = node.attrs as WikiAttrs
  return (
    <NoteLink
      value={value}
      alias={alias}
      selected={selected}
      onView={
        view.editable
          ? (next, target) => {
              const pos = getPos()
              if (pos !== undefined) inlineToBlock(view, pos, target, next)
            }
          : undefined
      }
    />
  )
}

function WikiEmbedView() {
  const { node, selected, setAttrs } = useNodeViewContext()
  const { value, alias } = node.attrs as WikiAttrs
  return (
    <EmbedBody
      value={value}
      alias={alias}
      selected={selected}
      onResize={(width) => setAttrs({ alias: String(width) })}
    />
  )
}

function TagView() {
  const { node, selected } = useNodeViewContext()
  const value = node.attrs.value as string
  return (
    <span
      className="note-tag"
      data-note-tag={value}
      data-selected={selected || undefined}
    >
      #{value}
    </span>
  )
}

const factory = (ctx: Parameters<Parameters<typeof $view>[1]>[0]) => {
  const create = ctx.get(nodeViewFactoryCtx.key)
  if (!create) throw new Error('The editor sets nodeViewFactoryCtx.')
  return create
}

/** Notes' node views: links, embeds, tags and Vault's callouts. */
export const noteViews = [
  $view(wikiLinkNode, (ctx) =>
    factory(ctx)({ component: WikiLinkView, as: 'span' }),
  ),
  $view(wikiEmbedNode, (ctx) =>
    factory(ctx)({
      component: WikiEmbedView,
      as: 'span',
      stopEvent: (event) =>
        event.target instanceof Element &&
        event.target.closest('.note-embed-body') !== null,
    }),
  ),
  $view(noteTagNode, (ctx) => factory(ctx)({ component: TagView, as: 'span' })),
  calloutView,
]
