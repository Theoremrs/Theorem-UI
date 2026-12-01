// SOURCING: NoteEditor (Milkdown Crepe), page-context's meta and Related rows, ui/button, the shared context menu (context-actions) for selected text, @tanstack/react-query via useNote and the Space cache; a saved artifact through the artifact registry's ArtifactView over saved-artifact's document head, laid out as artifact-panel lays one out
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { fillsPanel } from '@/components/artifacts/artifact-registry'
import { ArtifactView } from '@/components/artifacts/artifact-renderers'
import { useDocumentArtifact } from '@/components/artifacts/saved-artifact'
import { noteSource, useComposer } from '@/components/canvas/composer-state'
import { contextMenuHandlers } from '@/components/context-actions/context-actions'
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { describeError, hasStatus } from '@/lib/theorem/client'
import type { Theorem } from '@/lib/theorem/client'
import {
  APP_KIND,
  noteKey,
  reloadNote,
  useNote,
  useNoteStatus,
} from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import { cn } from '@/lib/utils'
import { PeriodicBar } from './daily/periodic-bar'
import { useOpenPeriodic } from './daily/use-periodic'
import { NoteEditor } from './note-editor'
import { PageMeta, PageRelated } from './page-context'
import { NoteProperties } from './properties/note-properties'
import { usePageStyle } from './page-style'

const STATUS_LABEL = {
  saved: 'Saved',
  pending: 'Edited',
  saving: 'Saving…',
  conflict: 'Changed elsewhere',
  error: 'Not saved',
} as const

export function NoteStatus({ documentId }: { documentId: string }) {
  const status = useNoteStatus((s) => s.status[documentId] ?? 'saved')
  return (
    <span
      className={cn(
        'shrink-0 text-xs',
        status === 'conflict' || status === 'error'
          ? 'text-error-ink'
          : 'text-ink-faint',
      )}
    >
      {STATUS_LABEL[status]}
    </span>
  )
}

/** The placement of a note on any cached Space, for the composer's spaceContext. */
function placementOf(
  queryClient: ReturnType<typeof useQueryClient>,
  documentId: string,
) {
  for (const [, record] of queryClient.getQueriesData<Theorem.SpaceRecord>({
    queryKey: ['theorem', 'space'],
  })) {
    const placement = record?.space.placements?.find(
      (p) => p.target === 'object' && p.object.id === documentId,
    )
    if (placement) return placement.id
  }
  return undefined
}

export { noteSource }

/** The caret's viewport point, where a slash-menu request opens the composer. */
export function caretPoint() {
  const selection = window.getSelection()
  const rect = selection?.rangeCount
    ? selection.getRangeAt(0).getBoundingClientRect()
    : undefined
  return { x: rect?.left ?? 0, y: rect?.bottom ?? 0 }
}

/** The text selected inside `container`, if any. */
export function selectedTextIn(container: Element): string | undefined {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || !selection.rangeCount)
    return undefined
  const range = selection.getRangeAt(0)
  if (!container.contains(range.commonAncestorContainer)) return undefined
  return selection.toString().trim() || undefined
}

function Banner({
  note,
  readOnlyNotice,
  className,
}: {
  note: Note
  readOnlyNotice?: ReactNode
  /** Replaces the full-width strip's edges, for a note set as a page. */
  className?: string
}) {
  const queryClient = useQueryClient()
  const status = useNoteStatus((s) => s.status[note.documentId])
  const [reloading, setReloading] = useState(false)
  if (status === 'conflict')
    return (
      <div
        className={cn(
          'flex items-center gap-2 border-b border-separator bg-error-container px-4 py-2 text-xs text-error-ink',
          className,
        )}
      >
        <span className="me-auto">
          This note changed elsewhere and the edits could not be merged.
        </span>
        <Button
          variant="outline"
          size="xs"
          disabled={reloading}
          onClick={async () => {
            setReloading(true)
            await reloadNote(queryClient, note.documentId).finally(() =>
              setReloading(false),
            )
          }}
        >
          Load the latest
        </Button>
      </div>
    )
  if (!note.editable)
    return (
      <div
        className={cn(
          'flex items-center gap-2 border-b border-separator bg-frame px-4 py-2 text-xs text-ink-muted',
          className,
        )}
      >
        {readOnlyNotice ?? (
          <span>
            Read only. This document has a block structure the Markdown editor
            would flatten, or Theorem marks it read-only.
          </span>
        )}
      </div>
    )
  return null
}

/**
 * A saved artifact opened as a note: its document's head, drawn as its form
 * and worked as it is in a conversation, never as Markdown.
 */
function SavedArtifactBody({ documentId }: { documentId: string }) {
  const { artifact, error } = useDocumentArtifact(documentId)
  if (!artifact)
    return (
      <p role="status" className="p-6 text-sm text-ink-muted">
        {error ?? 'Opening…'}
      </p>
    )
  const fills = fillsPanel(artifact, 'interactive')
  return (
    <div
      className={cn(
        'min-h-0 flex-1',
        fills ? 'flex flex-col' : 'overflow-y-auto',
      )}
    >
      {error && (
        <p role="status" className="px-4 pt-2 text-xs text-ink-muted">
          {error}
        </p>
      )}
      <div
        className={cn(
          fills
            ? 'flex min-h-0 flex-1 flex-col'
            : 'mx-auto w-full max-w-(--appearance-expanded-measure) px-6 py-6',
        )}
      >
        <ArtifactView artifact={artifact} distance="interactive" latest />
      </div>
    </div>
  )
}

/** A note at full size, for the dock panel and the phone overlay. */
export function NotePanel({
  documentId,
  onClose,
  actions,
  readOnlyNotice,
  chrome = 'header',
  className,
  toolsKey,
}: {
  documentId: string
  /**
   * `header`: its own bar with the title, status and actions, for the dock
   * panel and the phone. `page`: no bar, the note set as a page with wide
   * margins, under the pills of a notes workspace pane.
   */
  chrome?: 'header' | 'page'
  onClose?: () => void
  /** Controls in the header, before Close: Notes mode's Trash and Restore. */
  actions?: ReactNode
  /** Replaces the read-only notice, for a note the person can still make editable. */
  readOnlyNotice?: ReactNode
  className?: string
  /** The workspace pane this note is in; that pane's toolbox acts in it. */
  toolsKey?: string
}) {
  const queryClient = useQueryClient()
  const note = useNote(documentId)
  const openComposer = useComposer((s) => s.open)
  const page = chrome === 'page'
  const openPeriodic = useOpenPeriodic()
  const style = usePageStyle(documentId)

  const ask = (anchor: { x: number; y: number }, quote?: string) => {
    // The editor flushes immediately before Ask, ahead of React's next render.
    const current = queryClient.getQueryData<Note>(noteKey(documentId))
    if (!current) return
    openComposer({
      anchor,
      sources: [
        noteSource(current, placementOf(queryClient, documentId), quote),
      ],
    })
  }

  // Selected text is the page's target; without a selection (or on a
  // collection's record, which names its own) the browser's own menu stays.
  const pageMenu = contextMenuHandlers((element) => {
    const container = element.closest('[data-note-scroll]')
    const quote = container ? selectedTextIn(container) : undefined
    const current = queryClient.getQueryData<Note>(noteKey(documentId))
    if (!quote || !current) return undefined
    return {
      origin: 'page',
      sources: [
        noteSource(current, placementOf(queryClient, documentId), quote),
      ],
      records: [],
      quote,
      toolsKey,
    }
  })

  return (
    <div
      className={cn(
        'flex h-full flex-col',
        page ? 'bg-transparent' : 'bg-artifact',
        className,
      )}
    >
      {!page && (
        <header className="flex h-10 shrink-0 items-center gap-2 border-b border-separator px-4">
          <Icon.Article className="size-4 shrink-0 text-ink-faint" />
          <h2 className="min-w-0 flex-1 truncate text-sm font-medium">
            {note.data?.title ?? 'Note'}
          </h2>
          <NoteStatus documentId={documentId} />
          {actions}
          {onClose && (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Close"
              onClick={onClose}
            >
              <Icon.Close />
            </Button>
          )}
        </header>
      )}
      {note.isPending ? (
        <p className="p-6 text-sm text-ink-muted">Loading note…</p>
      ) : note.isError ? (
        // A note Theorem does not have is unavailable; one it could not read
        // says why and can be asked for again.
        hasStatus(note.error, 404, 410) ? (
          <p className="p-6 text-sm text-ink-muted">
            This note is unavailable.
          </p>
        ) : (
          <p className="flex flex-wrap items-baseline gap-x-3 p-6 text-sm text-ink-muted">
            This note could not be read. {describeError(note.error, 'document')}
            <Button
              variant="link"
              size="sm"
              onClick={() => void note.refetch()}
            >
              Try again
            </Button>
          </p>
        )
      ) : note.data.documentKind === APP_KIND ? (
        <SavedArtifactBody documentId={documentId} />
      ) : (
        <>
          {!page && <Banner note={note.data} readOnlyNotice={readOnlyNotice} />}
          <div
            className={cn(
              'min-h-0 flex-1 overflow-y-auto',
              page && '[container-type:inline-size]',
            )}
            data-note-scroll=""
            data-page-width={page ? style.width : undefined}
            data-text-size={page ? style.size : undefined}
            {...pageMenu}
          >
            {page && (
              <Banner
                note={note.data}
                readOnlyNotice={readOnlyNotice}
                className="mx-[clamp(20px,8cqi,72px)] mt-2 rounded-lg border"
              />
            )}
            {page && (
              <PeriodicBar
                title={note.data.title}
                open={(period, date) => void openPeriodic(period, date)}
              />
            )}
            {page && <PageMeta documentId={documentId} />}
            {page && <NoteProperties documentId={documentId} />}
            <NoteEditor
              note={note.data}
              onAsk={() => ask(caretPoint())}
              toolsKey={toolsKey}
              margin={page && toolsKey ? { shown: style.margin } : undefined}
              className={
                page ? 'note-page pt-6' : 'mx-auto max-w-3xl px-2 py-4'
              }
            />
            {page && <PageRelated documentId={documentId} />}
          </div>
        </>
      )}
    </div>
  )
}
