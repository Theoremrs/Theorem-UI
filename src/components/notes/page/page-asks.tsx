// SOURCING: Editorcn's `ActionContribution` (`group: 'insert'` for `/` & InsertTab, `group: 'reference'`
// for selection BubbleMenu), PageAskPopover (../ai/page-ask-popover), lib/documents/ask-store
// (`useDocumentAsks`) & lib/documents/asks (`stopAsk`), and objects/object-actions (`useOpenObject`).
import { blockView, outline } from '@theorem/automerge-editorjs'
import { ArrowUpRight, X } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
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
import type { Quote } from '@/lib/documents/marks'
import type { Excerpt } from '@/lib/documents/passage'
import type { Note } from '@/lib/theorem/notes'
import { PageAskPopover } from '../ai/page-ask-popover'
import type { PageAsking } from '../ai/page-ask-popover'
import { useNoteView } from '../note-view'
import { useNotesWorkspace } from '../notes-workspace-state'
import type { NoteEngineDocument as NotePageDocument } from '../engine/document'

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
  const blocks = outline(doc.session.doc).ordered.map(([id]) => ({
    id,
    view: blockView(doc.session.doc, id),
  }))

  let fullText = ''
  const offsets = new Map<string, { start: number; end: number; line: number }>()
  let line = 1
  blocks.forEach(({ id, view }, index) => {
    if (index > 0) {
      fullText += '\n\n'
      line += 2
    }
    const start = fullText.length
    fullText += view.text
    const end = fullText.length
    offsets.set(id, { start, end, line })
    line += view.text.split('\n').length - 1
  })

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
      const passage = fullText.slice(lo, hi)
      return {
        fullText,
        quote: quoteForRange(fullText, lo, hi),
        excerpt: {
          text: passage,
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
        : blocks[0]?.id
  const blockSpan = blockId ? offsets.get(blockId) : undefined
  if (blockSpan) {
    const passage = fullText.slice(blockSpan.start, blockSpan.end)
    return {
      fullText,
      quote: quoteForRange(fullText, blockSpan.start, blockSpan.end),
      excerpt: {
        text: passage,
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

function PageMarginCards({
  noteKey,
  asks,
}: {
  noteKey: string
  asks: readonly Ask[]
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
          </article>
        )
      })}
    </aside>
  )
}

const EMPTY_ASKS: readonly Ask[] = []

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
      | { start: number; end: number }
      | undefined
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
      <PageMarginCards noteKey={key} asks={asks} />
    </>
  )

  return { contributions, element }
}
