// SOURCING: Editorcn's `ActionContribution` (`group: 'insert'` for `/` & InsertTab, `group: 'reference'`
// for selection BubbleMenu), PageAskPopover (../ai/page-ask-popover), lib/documents/ask-store
// (`useDocumentAsks`) & lib/documents/asks (`stopAsk`), and objects/object-actions (`useOpenObject`).
import { blockView } from '@theorem/automerge-editorjs'
import { ArrowUpRight, X } from 'lucide-react'
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type {
  ActionContribution,
  ExecuteRequest,
  ExecuteResult,
  SelectionTarget,
} from 'editorjs-cn/controller'
import { useActiveProject } from '@/components/shell/projects'
import { Button } from '@/components/ui/button'
import { useDocumentAsks } from '@/lib/documents/ask-store'
import type { Ask } from '@/lib/documents/ask-store'
import { stopAsk } from '@/lib/documents/asks'
import { linkedRef } from '@/lib/documents/marks'
import type { Mark, Quote } from '@/lib/documents/marks'
import type { Excerpt } from '@/lib/documents/passage'
import type { Note } from '@/lib/theorem/notes'
import { PageAskPopover } from '../ai/page-ask-popover'
import type { PageAsking } from '../ai/page-ask-popover'
import { useNoteView } from '../note-view'
import { useNotesWorkspace } from '../notes-workspace-state'
import type { NoteEngineDocument as NotePageDocument } from '../engine/document'
import { applyEdits } from './page-ask-edits'
import {
  anchorQuote,
  askTextOf,
  markItems,
  markSummary,
  pendingEdits,
  requotedAfterEdit,
} from './page-ask-marks'
import type { EditMark } from './page-ask-marks'
import { paintAskMarks, useAskRedraw } from './page-ask-draw'
import { useBlockDecorations } from './page-decorations'

export const pageAsksKey = (documentId: string) => `note-page:${documentId}`

function quoteForRange(fullText: string, start: number, end: number): Quote {
  const s = Math.max(0, Math.min(start, fullText.length))
  const e = Math.max(s, Math.min(end, fullText.length))
  return {
    exact: fullText.slice(s, e),
    prefix: fullText.slice(Math.max(0, s - 32), s),
    suffix: fullText.slice(e, Math.min(fullText.length, e + 32)),
  }
}

function passageFromPage(
  doc: NotePageDocument,
  target: SelectionTarget | null,
): { fullText: string; quote: Quote; excerpt: Excerpt } {
  const { fullText, spans } = askTextOf(doc.session.doc)
  const offsets = new Map(spans.map((span) => [span.blockId, span] as const))

  if (target?.kind === 'range') {
    const startBlock = offsets.get(target.start.blockId)
    const endBlock = offsets.get(target.end.blockId)
    if (startBlock && endBlock) {
      const from = Math.min(
        startBlock.end,
        startBlock.start + target.start.offset,
      )
      const to = Math.min(endBlock.end, endBlock.start + target.end.offset)
      const [lo, hi] = from <= to ? [from, to] : [to, from]
      return {
        fullText,
        quote: quoteForRange(fullText, lo, hi),
        excerpt: {
          text: fullText.slice(lo, hi),
          part: 'selected passage',
          at: lo,
        },
      }
    }
  }

  const blockId =
    target?.kind === 'caret'
      ? target.at.blockId
      : target?.kind === 'block'
        ? target.blockIds[0]
        : spans[0]?.blockId
  const blockSpan = blockId ? offsets.get(blockId) : undefined
  if (blockSpan) {
    return {
      fullText,
      quote: quoteForRange(fullText, blockSpan.start, blockSpan.end),
      excerpt: {
        text: fullText.slice(blockSpan.start, blockSpan.end),
        part: 'paragraph',
        at: blockSpan.start,
      },
    }
  }
  return {
    fullText,
    quote: { exact: '', prefix: '', suffix: '' },
    excerpt: { text: '', part: 'note', at: 0 },
  }
}

/** Opens what a note or a connection links to: a record in the workspace, a note in the note view. */
function openLinked(ref: string) {
  if (ref.startsWith('record:')) {
    useNotesWorkspace.getState().open({ kind: 'record', key: ref })
  } else {
    useNoteView.getState().open(ref)
  }
}

/** What the agent marked in one ask: a line of counts, its comments, and its edits waiting for a decision. */
function MarkNotes({
  ask,
  found,
  onApply,
  onDismiss,
}: {
  ask: Ask
  found: ReadonlySet<string>
  onApply: (ask: Ask, edits: readonly EditMark[]) => void
  onDismiss: (ask: Ask, edit: EditMark) => void
}) {
  const summary = markSummary(ask, found)
  const comments = ask.marks.filter(
    (mark): mark is Extract<Mark, { kind: 'comment' | 'connection' }> =>
      (mark.kind === 'comment' || mark.kind === 'connection') &&
      found.has(mark.markId),
  )
  const edits = pendingEdits(ask).filter((edit) => found.has(edit.markId))
  if (!summary && comments.length === 0) return null
  return (
    <div data-ask-marks={ask.id} className="flex flex-col gap-1.5">
      {summary && <p className="text-ink-faint">{summary}</p>}
      {comments.map((mark) => (
        <div
          key={mark.markId}
          data-ask-comment={mark.markId}
          className="flex items-start gap-2"
        >
          <p className="min-w-0 flex-1 whitespace-pre-wrap text-ink">
            {mark.body}
          </p>
          {mark.kind === 'connection' && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => openLinked(linkedRef(mark.object))}
            >
              Open link
              <ArrowUpRight className="size-3" aria-hidden="true" />
            </Button>
          )}
        </div>
      ))}
      {edits.map((edit) => (
        <div
          key={edit.markId}
          data-ask-edit={edit.markId}
          className="flex items-start gap-2"
        >
          <p className="min-w-0 flex-1 text-ink">
            Replace <q>{edit.quote.exact}</q> with{' '}
            {edit.replacement ? <q>{edit.replacement}</q> : 'nothing'}
          </p>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => onApply(ask, [edit])}
          >
            Apply
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => onDismiss(ask, edit)}
          >
            Dismiss
          </Button>
        </div>
      ))}
      {edits.length > 1 && (
        <div>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => onApply(ask, edits)}
          >
            Apply all {edits.length} edits
          </Button>
        </div>
      )}
    </div>
  )
}

function PageMarginCards({
  noteKey,
  asks,
  found,
  onApply,
  onDismiss,
}: {
  noteKey: string
  asks: readonly Ask[]
  found: ReadonlySet<string>
  onApply: (ask: Ask, edits: readonly EditMark[]) => void
  onDismiss: (ask: Ask, edit: EditMark) => void
}) {
  if (asks.length === 0) return null
  return (
    <aside
      aria-label="Margin notes"
      data-page-margin-notes=""
      className="mt-4 flex flex-col gap-2 border-t border-separator/60 pt-3"
    >
      {asks.map((ask) => {
        const isPerson = ask.author === 'person'
        const running = ask.status === 'queued' || ask.status === 'running'
        return (
          <article
            key={ask.id}
            data-margin-card={ask.id}
            data-margin-author={isPerson ? 'person' : 'agent'}
            className="flex flex-col gap-1.5 rounded-lg border border-separator bg-card/50 p-2.5 text-xs"
          >
            <div className="flex items-center gap-2">
              {!isPerson && (
                <span className="rounded bg-muted px-1.5 py-0.5 font-medium text-ink-muted">
                  AI
                </span>
              )}
              <span className="font-medium text-ink-muted">
                {isPerson ? 'Note' : ask.question}
              </span>
              {ask.passage.exact && (
                <span className="min-w-0 flex-1 truncate text-ink-faint italic">
                  “{ask.passage.exact}”
                </span>
              )}
              {ask.link && (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    if (ask.link!.startsWith('record:')) {
                      useNotesWorkspace
                        .getState()
                        .open({ kind: 'record', key: ask.link! })
                    } else {
                      useNoteView.getState().open(ask.link!)
                    }
                  }}
                >
                  Open link
                  <ArrowUpRight className="size-3" aria-hidden="true" />
                </Button>
              )}
              {running ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => stopAsk(noteKey, ask.id)}
                >
                  Stop
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  aria-label="Dismiss note"
                  onClick={() =>
                    useDocumentAsks.getState().dismiss(noteKey, ask.id)
                  }
                >
                  <X className="size-3.5" aria-hidden="true" />
                </Button>
              )}
            </div>
            {ask.reply && (
              <p className="whitespace-pre-wrap text-ink">{ask.reply}</p>
            )}
            {ask.error && (
              <p role="alert" className="text-error-ink">
                {ask.error}
              </p>
            )}
            <MarkNotes
              ask={ask}
              found={found}
              onApply={onApply}
              onDismiss={onDismiss}
            />
          </article>
        )
      })}
    </aside>
  )
}

const EMPTY_ASKS: readonly Ask[] = []
const NOTHING_FOUND: ReadonlySet<string> = new Set()

export function usePageAsks({
  note,
  holderRef,
  documentRef,
  projectIdOverride,
}: {
  note: Note
  holderRef: RefObject<HTMLDivElement | null>
  documentRef: RefObject<NotePageDocument | null>
  projectIdOverride?: string
}) {
  const { project } = useActiveProject()
  const projectId = projectIdOverride ?? project?.projectId
  const key = pageAsksKey(note.documentId)
  const asks = useDocumentAsks((s) => s.asks[key] ?? EMPTY_ASKS)
  const [asking, setAsking] = useState<PageAsking | null>(null)
  const [found, setFound] = useState<ReadonlySet<string>>(NOTHING_FOUND)
  const [editError, setEditError] = useState<string>()

  // The passages, comments, highlights and edits to review are coloured where they are in the text.
  const drawMarks = useCallback(() => {
    const doc = documentRef.current
    const holder = holderRef.current
    if (!doc || !holder) return
    const seen = paintAskMarks(holder, doc.session.doc, markItems(asks))
    setFound((was) =>
      was.size === seen.size && [...seen].every((id) => was.has(id))
        ? was
        : seen,
    )
  }, [asks, documentRef, holderRef])
  useBlockDecorations(holderRef, drawMarks)
  useAskRedraw(holderRef, drawMarks, asks.length > 0)

  const applyEditsOf = (ask: Ask, edits: readonly EditMark[]) => {
    const doc = documentRef.current
    if (!doc) return
    setEditError(undefined)
    const text = askTextOf(doc.session.doc)
    const near = anchorQuote(
      text.fullText,
      ask.quotes?.[ask.id] ?? ask.passage,
    )?.from
    const outcome = applyEdits(
      text,
      edits,
      doc.capabilities,
      (run) => {
        const result = doc.owner.edit('apply agent edits', run)
        return result.status === 'refused' ? { refused: result.message } : {}
      },
      near,
    )
    if (outcome.refused !== undefined) {
      setEditError(outcome.refused)
      return
    }
    const store = useDocumentAsks.getState()
    for (const id of outcome.applied) store.setEdit(key, ask.id, id, 'applied')
    for (const id of outcome.missing) store.setEdit(key, ask.id, id, 'missing')
    for (const edit of edits.filter((e) =>
      outcome.applied.includes(e.markId),
    )) {
      const quotes = requotedAfterEdit(ask, edit.quote.exact, edit.replacement)
      if (quotes) store.patch(key, ask.id, { quotes })
    }
  }
  const dismissEdit = (ask: Ask, edit: EditMark) =>
    useDocumentAsks.getState().setEdit(key, ask.id, edit.markId, 'dismissed')

  const openPopover = (
    mode: 'ask' | 'note',
    request: ExecuteRequest,
    controllerGeometry: (t: SelectionTarget | null) => DOMRect | null,
  ): ExecuteResult => {
    const doc = documentRef.current
    if (!doc) {
      return {
        status: 'refused',
        reason: 'not-ready',
        message: 'The page is still opening',
      }
    }
    const target = request.target ?? null
    const trigger = request.args?.trigger as
      { start: number; end: number } | undefined
    const caretBlock =
      target?.kind === 'caret'
        ? target.at.blockId
        : target?.kind === 'range'
          ? target.start.blockId
          : null
    if (caretBlock && trigger && trigger.end > trigger.start) {
      doc.owner.edit('remove slash trigger', (session) => {
        const current = blockView(session.doc, caretBlock).text
        const s = Math.max(0, Math.min(trigger.start, current.length))
        const e = Math.max(s, Math.min(trigger.end, current.length))
        if (e > s && current.slice(s, e).includes('/')) {
          session.deleteText(caretBlock, s, e - s)
        }
      })
    }
    const { fullText, quote, excerpt } = passageFromPage(doc, target)
    const rect =
      controllerGeometry(target) ??
      holderRef.current?.getBoundingClientRect() ??
      new DOMRect(24, 24, 0, 0)
    setAsking({
      id: crypto.randomUUID(),
      mode,
      quote,
      excerpt,
      text: fullText,
      at: { x: rect.left || 24, y: (rect.bottom || 24) + 4 },
    })
    return {
      status: 'accepted',
      revision: doc.owner.owner.status().revision ?? '0',
      selection: target,
    }
  }

  const openRef = useRef(openPopover)
  useLayoutEffect(() => {
    openRef.current = openPopover
  })
  const projectRef = useRef(projectId)
  useLayoutEffect(() => {
    projectRef.current = projectId
  })

  const contributions = useMemo<readonly ActionContribution[]>(
    () => [
      {
        describe: (_target, { state }) => {
          const hasProj = Boolean(projectRef.current)
          return {
            id: 'insert:ask',
            label: 'Ask Theorem',
            group: 'insert',
            kind: 'command',
            effect: 'reference',
            applicability: 'any',
            icon: 'ask',
            keywords: ['ai', 'ask', 'explain', 'critique', 'rewrite'],
            enabled: state.editable && hasProj,
            ...(!state.editable
              ? { disabledReason: state.readOnlyReason ?? 'Read-only' }
              : !hasProj
                ? { disabledReason: 'Pick a project to ask Theorem' }
                : {}),
          }
        },
        run: async (request, { controller }) =>
          openRef.current('ask', request, (t) => controller.geometry(t)),
      },
      {
        describe: (target, { state }) => {
          if (target?.kind !== 'range') return null
          const hasProj = Boolean(projectRef.current)
          return {
            id: 'reference:ask',
            label: 'Ask Theorem',
            group: 'reference',
            kind: 'command',
            effect: 'reference',
            applicability: 'range',
            icon: 'ask',
            enabled: state.editable && hasProj,
            ...(!hasProj
              ? { disabledReason: 'Pick a project to ask Theorem' }
              : {}),
          }
        },
        run: async (request, { controller }) =>
          openRef.current('ask', request, (t) => controller.geometry(t)),
      },
      {
        describe: (target, { state }) => {
          if (target?.kind !== 'range') return null
          return {
            id: 'reference:margin-note',
            label: 'Add note',
            group: 'reference',
            kind: 'command',
            effect: 'reference',
            applicability: 'range',
            icon: 'margin-note',
            enabled: state.editable,
            ...(state.editable
              ? {}
              : { disabledReason: state.readOnlyReason ?? 'Read-only' }),
          }
        },
        run: async (request, { controller }) =>
          openRef.current('note', request, (t) => controller.geometry(t)),
      },
    ],
    [],
  )

  const element = (
    <>
      <PageAskPopover
        asking={asking}
        file={{
          key,
          projectId,
          workspaceId: '',
          path: note.title || note.documentId,
          title: note.title || 'Note',
          documentSource: {
            documentId: note.documentId,
            matchesSaved: () => true,
          },
        }}
        onClose={() => setAsking(null)}
      />
      <PageMarginCards
        noteKey={key}
        asks={asks}
        found={found}
        onApply={applyEditsOf}
        onDismiss={dismissEdit}
      />
      {editError !== undefined && (
        <p role="alert" className="text-xs text-error-ink">
          {editError}
        </p>
      )}
    </>
  )

  return { contributions, element }
}
