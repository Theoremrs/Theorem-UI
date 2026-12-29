// SOURCING: Editorcn's `ActionContribution` (`group: 'insert'` for `/` & InsertTab, `group: 'reference'`
// for selection BubbleMenu), PageAskPopover (../ai/page-ask-popover), lib/documents/ask-store
// (`useDocumentAsks`) & lib/documents/asks (`stopAsk`), and objects/object-actions (`useOpenObject`).
import * as A from '@automerge/automerge'
import { ArrowUpRight, X } from 'lucide-react'
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type {
  ActionContribution,
  EditorController,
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
import { settleNote } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import { PageAskPopover } from '../ai/page-ask-popover'
import type { PageAsking } from '../ai/page-ask-popover'
import { useNoteView } from '../note-view'
import { useNotesWorkspace } from '../notes-workspace-state'
import type { NoteEngineDocument as NotePageDocument } from '../engine/document'
import { applyEdits } from './page-ask-edits'
import { askSelection, shownAskBlock } from './page-ask-selection'
import {
  askMarkKey,
  askTextOf,
  matchesAskSnapshot,
  markSummary,
  pendingEdits,
} from './page-ask-marks'
import type { EditMark, PageAsk, PageAskSource } from './page-ask-marks'
import { paintAskMarks, useAskRedraw } from './page-ask-draw'
import { removeSlashTrigger } from './page-slash-trigger'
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
  holder: HTMLElement | null,
): {
  fullText: string
  quote: Quote
  excerpt: Excerpt
  source: PageAskSource
} | null {
  const page = doc.session.doc
  const { fullText, spans } = askTextOf(page)
  const byId = new Map(
    spans.map((span, index) => [span.blockId, { span, index }]),
  )
  let from = 0
  let to = 0
  let part = 'note'
  if (target?.kind === 'range') {
    const start = byId.get(target.start.blockId)
    const end = byId.get(target.end.blockId)
    if (!start || !end || start.index > end.index) return null
    const captured = target.blockIds ?? [target.start.blockId]
    const spanned = spans.slice(start.index, end.index + 1)
    if (
      spanned.length !== captured.length ||
      spanned.some(
        ({ blockId }, index) =>
          blockId !== captured[index] || !shownAskBlock(holder, blockId),
      )
    )
      return null
    from = start.span.start + target.start.offset
    to = end.span.start + target.end.offset
    if (from >= to || from > start.span.end || to > end.span.end) return null
    part = 'selected passage'
  } else if (target) {
    const blockId =
      target.kind === 'caret' ? target.at.blockId : target.blockIds[0]
    if (!blockId || !shownAskBlock(holder, blockId)) return null
    const match = byId.get(blockId)
    if (!match) return null
    from = match.span.start
    to = match.span.end
    part = 'paragraph'
  }
  const quote = quoteForRange(fullText, from, to)
  return {
    fullText,
    quote,
    excerpt: { text: quote.exact, part, at: from },
    source: { heads: A.getHeads(page), passage: { from, to } },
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
  ask: PageAsk
  found: ReadonlySet<string>
  onApply: (ask: PageAsk, edits: readonly EditMark[]) => void
  onDismiss: (ask: PageAsk, edit: EditMark) => void
}) {
  const summary = markSummary(ask, found)
  const comments = ask.marks.filter(
    (mark): mark is Extract<Mark, { kind: 'comment' | 'connection' }> =>
      (mark.kind === 'comment' || mark.kind === 'connection') &&
      found.has(askMarkKey(ask.id, mark.markId)),
  )
  const edits = pendingEdits(ask)
  const applicable = edits.filter((edit) =>
    found.has(askMarkKey(ask.id, edit.markId)),
  )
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
          {found.has(askMarkKey(ask.id, edit.markId)) && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => onApply(ask, [edit])}
            >
              Apply
            </Button>
          )}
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
      {applicable.length > 1 && (
        <div>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => onApply(ask, applicable)}
          >
            Apply all {applicable.length} edits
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
  asks: readonly PageAsk[]
  found: ReadonlySet<string>
  onApply: (ask: PageAsk, edits: readonly EditMark[]) => void
  onDismiss: (ask: PageAsk, edit: EditMark) => void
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

const EMPTY_ASKS: readonly PageAsk[] = []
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
  const [openAsk, setAsking] = useState<
    (PageAsking & { documentId: string; source: PageAskSource }) | null
  >(null)
  const asking = openAsk?.documentId === note.documentId ? openAsk : null
  const [found, setFound] = useState<ReadonlySet<string>>(NOTHING_FOUND)
  const [editError, setEditError] = useState<string>()

  // The passages, comments, highlights and edits to review are coloured where they are in the text.
  const drawMarks = useCallback(() => {
    const doc = documentRef.current
    const holder = holderRef.current
    if (!doc || !holder) return
    const seen = paintAskMarks(holder, doc.session, asks)
    setFound((was) =>
      was.size === seen.size && [...seen].every((id) => was.has(id))
        ? was
        : seen,
    )
  }, [asks, documentRef, holderRef])
  useBlockDecorations(holderRef, drawMarks)
  useAskRedraw(holderRef, drawMarks, asks.length > 0)

  const applyEditsOf = (ask: PageAsk, edits: readonly EditMark[]) => {
    const doc = documentRef.current
    const store = useDocumentAsks.getState()
    const all = store.asks[key] ?? EMPTY_ASKS
    const recorded: PageAsk | undefined = all.find(
      (entry) => entry.id === ask.id,
    )
    if (!doc || doc.documentId !== note.documentId || !recorded) return
    const pending = edits.filter(
      (edit) => recorded.marks.includes(edit) && !recorded.edits[edit.markId],
    )
    if (pending.length === 0) return
    setEditError(undefined)
    const outcome = applyEdits(
      recorded,
      all,
      pending,
      doc.capabilities,
      (run) => {
        const result = doc.owner.edit('apply agent edits', run)
        return result.status === 'refused' ? { refused: result.message } : {}
      },
    )
    if (outcome.refused !== undefined) {
      setEditError(outcome.refused)
      return
    }
    const statuses = { ...recorded.edits }
    for (const id of outcome.applied) statuses[id] = 'applied'
    for (const id of outcome.missing) statuses[id] = 'missing'
    useDocumentAsks.setState((state) => ({
      asks: {
        ...state.asks,
        [key]: (state.asks[key] ?? EMPTY_ASKS).map((entry) => {
          const display = outcome.display?.get(entry.id)
          if (entry.id === ask.id)
            return { ...entry, ...display, edits: statuses }
          return display ? { ...entry, ...display } : entry
        }),
      },
    }))
  }
  const dismissEdit = (ask: PageAsk, edit: EditMark) =>
    useDocumentAsks.getState().setEdit(key, ask.id, edit.markId, 'dismissed')

  const openPopover = (
    mode: 'ask' | 'note',
    request: ExecuteRequest,
    controller: Pick<
      EditorController,
      'captureSelection' | 'geometry' | 'resolveSelection'
    >,
  ): ExecuteResult => {
    const doc = documentRef.current
    if (!doc || doc.documentId !== note.documentId) {
      return {
        status: 'refused',
        reason: 'not-ready',
        message: 'The page is still opening',
      }
    }
    let target = request.target
    const trigger = request.args?.trigger as
      { start: number; end: number } | undefined
    const caretBlock =
      target?.kind === 'caret'
        ? target.at.blockId
        : target?.kind === 'range'
          ? target.start.blockId
          : null
    const ready = doc.owner.edit('remove slash trigger', (session) => {
      removeSlashTrigger(session, caretBlock, trigger)
    })
    if (ready.status === 'refused') return ready
    const stale = {
      status: 'conflict',
      reason: 'stale-target',
      message: 'Select the passage again to ask about it.',
    } as const
    if (target && trigger === undefined) {
      const resolved = controller.resolveSelection(target)
      if (resolved.status === 'refused') return stale
      target = resolved.target
    }
    const canonical =
      target?.kind === 'range'
        ? askSelection(doc.session.doc, holderRef.current, target, controller)
        : target
    if (target !== null && canonical === null) return stale
    const passage = passageFromPage(doc, canonical, holderRef.current)
    if (!passage) return stale
    const { fullText, quote, excerpt, source } = passage
    const rect =
      controller.geometry(target) ??
      holderRef.current?.getBoundingClientRect() ??
      new DOMRect(24, 24, 0, 0)
    setAsking({
      id: crypto.randomUUID(),
      mode,
      documentId: note.documentId,
      source,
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
          openRef.current('ask', request, controller),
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
          openRef.current('ask', request, controller),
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
          openRef.current('note', request, controller),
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
          ...(asking && {
            documentSource: {
              documentId: asking.documentId,
              settle: () => settleNote(asking.documentId),
              matchesSaved: (_body, snapshot) =>
                matchesAskSnapshot(asking.documentId, asking.source, snapshot),
            },
          }),
        }}
        onClose={() => setAsking(null)}
        onAsked={(id) => {
          if (!asking) return
          const change: Partial<Ask> & Pick<PageAsk, 'pageSource'> = {
            pageSource: asking.source,
          }
          useDocumentAsks.getState().patch(key, id, change)
        }}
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
