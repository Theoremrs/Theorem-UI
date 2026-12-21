// SOURCING: `@theorem/automerge-editorjs`'s `CodePreview` (the page code tool's preview hook), React
// portals, as the Notes kinds are drawn (./kind-tools), CollectionBlock (with `update` writing view/pin
// settings back to the page block), QueryBlock, live inline NoteEditor for embedded documents/slices, and
// EmbedBlock / NoteExcerpt for other embed kinds.
import { blockView } from '@theorem/automerge-editorjs'
import type { CodePreview, PageSession } from '@theorem/automerge-editorjs'
import { useContext, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { EMBED_LANGUAGE, parseEmbed } from '@/lib/theorem/embeds'
import type { EmbedRef } from '@/lib/theorem/embeds'
import { useNote } from '@/lib/theorem/notes'
import { CollectionBlock } from '../blocks/collection-block'
import { useAnchors } from '../commands/anchors'
import { EmbedBlock } from '../kinds/embed-block'
import { EmbeddedNoteAncestorsContext, NoteEditor } from '../note-editor'
import { EmbedCard, NoteExcerpt } from '../note-excerpt'
import { useNoteView } from '../note-view'
import { QueryBlock } from '../queries/query-block'
import { OWN_EVENTS } from './kind-tools'
import type { PageSlice } from './page-headings'
import { writeTextDiff } from './page-text-diff'

interface EmbedSlot {
  readonly key: string
  /** React's own element in the preview's box, so the box can be cleared without it. */
  readonly element: HTMLElement
  readonly into: HTMLElement
  readonly source: string
}

/** The `theorem-embed` blocks an editor shows, for `EmbedPortals` to draw. */
export class EmbedPreviews {
  private readonly slots = new Map<HTMLElement, EmbedSlot>()
  private readonly listeners = new Set<() => void>()
  private list: readonly EmbedSlot[] = []
  private next = 0

  /** Draws a `theorem-embed` block; any other language is `other`'s. */
  preview(other: CodePreview): CodePreview {
    return (language, text, into) => {
      const held = this.slots.get(into)
      if (language !== EMBED_LANGUAGE) {
        if (held) {
          this.slots.delete(into)
          held.element.remove()
          into.classList.remove('page-code-preview--embed')
          this.publish()
        }
        other(language, text, into)
        return
      }
      if (held) this.slots.set(into, { ...held, source: text })
      else {
        const element = document.createElement('div')
        // Keys pressed in what is drawn are its own, not the block's.
        for (const type of OWN_EVENTS)
          element.addEventListener(type, (event) => event.stopPropagation())
        into.replaceChildren(element)
        into.classList.add('page-code-preview--embed')
        into.hidden = false
        this.next += 1
        this.slots.set(into, {
          key: String(this.next),
          element,
          into,
          source: text,
        })
      }
      this.publish()
    }
  }

  /**
   * Shows `source` in the block at `into` now. A setting changed in the drawn block is written to the page,
   * which draws it again only after a pause; until then the next change would start from the old source and
   * undo this one.
   */
  refresh(into: HTMLElement, source: string): void {
    const held = this.slots.get(into)
    if (!held || held.source === source) return
    this.slots.set(into, { ...held, source })
    this.publish()
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly snapshot = (): readonly EmbedSlot[] => this.list

  private publish() {
    this.list = [...this.slots.values()]
    for (const listener of this.listeners) listener()
  }
}

function sliceFromSettings(
  settings: Readonly<Record<string, unknown>> | undefined,
): PageSlice | undefined {
  const heading =
    typeof settings?.heading === 'string' && settings.heading
      ? settings.heading
      : undefined
  const headingBlockId =
    typeof settings?.headingBlockId === 'string' && settings.headingBlockId
      ? settings.headingBlockId
      : undefined
  const block =
    typeof settings?.block === 'string' && settings.block
      ? settings.block
      : undefined
  return heading || headingBlockId || block
    ? { heading, headingBlockId, block }
    : undefined
}

function EmbeddedDocumentView({
  embed,
  onUpdate,
}: {
  embed: EmbedRef
  onUpdate?: (next: EmbedRef) => void
}) {
  const ancestors = useContext(EmbeddedNoteAncestorsContext)
  const note = useNote(embed.id)
  const cyclic = ancestors.has(embed.id)
  const pinnedRevision =
    typeof embed.settings?.pinnedRevision === 'string' &&
    embed.settings.pinnedRevision
      ? embed.settings.pinnedRevision
      : undefined
  const isPinned =
    pinnedRevision !== undefined || embed.settings?.mode === 'pinned'
  const storedView =
    embed.settings?.view === 'card' || embed.settings?.view === 'wide'
      ? 'card'
      : 'embed'
  const [localView, setLocalView] = useState<'card' | 'embed'>(storedView)
  const view = isPinned ? 'card' : onUpdate ? storedView : localView
  const slice = sliceFromSettings(embed.settings)
  const title = note.data?.title ?? embed.title ?? 'Note'
  const subtitle = slice?.heading
    ? ` › ${slice.heading}`
    : slice?.block
      ? ` › ^${slice.block}`
      : ''

  const setView = (next: 'card' | 'embed') => {
    if (isPinned) return
    setLocalView(next)
    onUpdate?.({
      ...embed,
      settings: { ...embed.settings, view: next },
    })
  }

  const openTarget = () => {
    const fragment = slice?.block ? `^${slice.block}` : slice?.heading
    if (fragment) useAnchors.getState().request(embed.id, fragment)
    useNoteView.getState().open(embed.id)
  }

  if (cyclic || isPinned || view === 'card' || !note.data) {
    return (
      <div
        className="my-2 flex flex-col gap-1 rounded-lg border border-border bg-card/40 p-2"
        {...(isPinned
          ? { 'data-pinned-embed': pinnedRevision ?? 'pinned' }
          : {})}
      >
        <div className="flex items-center gap-1.5">
          <span className="min-w-0 flex-1 truncate text-xs font-medium text-ink-muted">
            {title}
            {subtitle}
          </span>
          {isPinned && (
            <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-ink-muted">
              {pinnedRevision
                ? `Pinned at revision ${pinnedRevision}`
                : 'Pinned'}
            </span>
          )}
          {!cyclic && !isPinned && note.data && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => setView('embed')}
            >
              Edit inline
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-label={`Open ${title}`}
            onClick={openTarget}
          >
            <Icon.Expand className="size-3.5" />
          </Button>
        </div>
        <div onClick={openTarget}>
          <EmbedCard
            documentId={embed.id}
            title={title}
            markdown={note.data?.markdown}
          />
        </div>
      </div>
    )
  }

  return (
    <div
      data-embedded-note={embed.id}
      className="my-2 flex flex-col gap-1.5 rounded-lg border border-border bg-card/30 p-3"
    >
      <div className="flex items-center gap-1.5 border-b border-border/60 pb-1.5">
        <Icon.Article
          className="size-3.5 shrink-0 text-ink-muted"
          aria-hidden
        />
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-ink-muted">
          {title}
          {subtitle}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => setView('card')}
        >
          Card
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-label={`Open ${title}`}
          onClick={openTarget}
        >
          <Icon.Expand className="size-3.5" />
        </Button>
      </div>
      <NoteEditor
        note={note.data}
        slice={slice}
        onBindSlice={
          onUpdate
            ? (nextSlice) => {
                if (
                  nextSlice.headingBlockId === slice?.headingBlockId &&
                  nextSlice.heading === slice?.heading
                )
                  return
                onUpdate({
                  ...embed,
                  settings: {
                    ...embed.settings,
                    ...(nextSlice.heading
                      ? { heading: nextSlice.heading }
                      : {}),
                    ...(nextSlice.headingBlockId
                      ? { headingBlockId: nextSlice.headingBlockId }
                      : {}),
                  },
                })
              }
            : undefined
        }
      />
    </div>
  )
}

function LiveEmbedView({
  source,
  onWrite,
}: {
  source: string
  onWrite?: (nextSource: string) => void
}) {
  const embed = parseEmbed(source)
  if (!embed) {
    return (
      <NoteExcerpt
        live
        markdown={`\`\`\`${EMBED_LANGUAGE}\n${source}\n\`\`\``}
      />
    )
  }
  const update = onWrite
    ? (next: EmbedRef) => onWrite(JSON.stringify(next))
    : undefined
  if (embed.kind === 'collection') {
    return (
      <div className="not-prose my-2">
        <CollectionBlock embed={embed} update={update} />
      </div>
    )
  }
  if (embed.kind === 'query') {
    return (
      <div className="not-prose my-2">
        <QueryBlock embed={embed} />
      </div>
    )
  }
  if (embed.kind === 'document') {
    return <EmbeddedDocumentView embed={embed} onUpdate={update} />
  }
  return (
    <div className="not-prose my-2">
      <EmbedBlock embed={embed} />
    </div>
  )
}

export function EmbedPortals({
  previews,
  onWriteCode,
}: {
  previews: EmbedPreviews
  onWriteCode?: (blockId: string, nextSource: string) => void
}) {
  const list = useSyncExternalStore(
    previews.subscribe,
    previews.snapshot,
    previews.snapshot,
  )
  return list.map(({ key, element, into, source }) => {
    const blockId = into.closest<HTMLElement>('.ce-block[data-id]')?.dataset.id
    return createPortal(
      <LiveEmbedView
        source={source}
        onWrite={
          onWriteCode && blockId
            ? (next) => {
                onWriteCode(blockId, next)
                previews.refresh(into, next)
              }
            : undefined
        }
      />,
      element,
      key,
    )
  })
}

/** Writes an embed block's changed source into the page: only the characters that differ, so a setting changed here does not replace a block someone else is also editing. */
export function writeEmbedSource(
  session: PageSession,
  blockId: string,
  nextSource: string,
): void {
  writeTextDiff(
    session,
    blockId,
    blockView(session.doc, blockId).text,
    nextSource,
  )
}
