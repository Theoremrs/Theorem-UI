// SOURCING: native Theorem editable source pane over the Workbench Documents
// authority (src/lib/workbench/documents/documents.ts — SPEC-THEOREM-CODE-1.0
// CODE-06, D05, AC-08, AC-10). Never round-trips source bytes through Editor.js
// or Markdown; preserves Unicode, CRLF, and missing trailing newlines verbatim.
import {
  AlertTriangle,
  MessageSquarePlus,
  Redo2,
  RotateCcw,
  Save,
  Undo2,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DocumentHandle, Documents } from '@/lib/workbench/documents/documents'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import {
  buildReviewFeedbackItem,
  snapshotDigest
  
} from './review-comments'
import type {ReviewFeedbackItem} from './review-comments';

export interface EditorTarget {
  readonly workspaceId: string
  readonly path: string
  readonly startLine?: number
  readonly endLine?: number
  /** When set, opens an immutable/historical snapshot read-only with disclosure. */
  readonly historical?: {
    readonly revisionLabel: string
    readonly text: string
  }
}

interface UndoSnapshot {
  readonly past: readonly string[]
  readonly present: string
  readonly future: readonly string[]
}

function nextOperationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `code-edit-${crypto.randomUUID()}`
  }
  return `code-edit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

/**
 * Computes the minimal single UTF-16 replacement edit turning `before` into
 * `after` so existing CRDT / document-authority transforms keep surrounding
 * unchanged regions intact.
 */
export function computeMinimalUtf16Edit(before: string, after: string) {
  let start = 0
  const maxPrefix = Math.min(before.length, after.length)
  while (start < maxPrefix && before.charCodeAt(start) === after.charCodeAt(start)) {
    start += 1
  }
  let beforeEnd = before.length
  let afterEnd = after.length
  while (
    beforeEnd > start &&
    afterEnd > start &&
    before.charCodeAt(beforeEnd - 1) === after.charCodeAt(afterEnd - 1)
  ) {
    beforeEnd -= 1
    afterEnd -= 1
  }
  return {
    start,
    end: beforeEnd,
    insert: after.slice(start, afterEnd),
  }
}

export function CodeEditorPane({
  documents,
  target,
  draftKey,
  onDirtyChange,
  onSaved,
  onAttachFeedback,
  onEditCurrentWorkingCopy,
  onManualEdit,
}: {
  documents: Documents | undefined
  target: EditorTarget | undefined
  draftKey: string
  onDirtyChange?: (dirty: boolean, path?: string) => void
  onSaved?: (path: string, revision: string | number) => void
  onAttachFeedback?: (item: ReviewFeedbackItem) => void
  onEditCurrentWorkingCopy?: (path: string, line?: number) => void
  onManualEdit?: () => void
}) {
  const [handle, setHandle] = useState<DocumentHandle | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [conflict, setConflict] = useState<{
    reason: string
    operationId?: string
  } | null>(null)
  const [saving, setSaving] = useState(false)
  const [savedRevision, setSavedRevision] = useState<string | number | undefined>()
  const [history, setHistory] = useState<UndoSnapshot>({
    past: [],
    present: '',
    future: [],
  })
  const [baselineText, setBaselineText] = useState('')
  const [selectionRange, setSelectionRange] = useState<{
    startLine: number
    endLine: number
  } | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const requestSeq = useRef(0)

  const isHistorical = Boolean(target?.historical)
  const displayedText = isHistorical ? target!.historical!.text : history.present
  const effectiveSelectionRange =
    selectionRange ??
    (target?.startLine !== undefined
      ? {
          startLine: target.startLine,
          endLine: target.endLine ?? target.startLine,
        }
      : null)
  const readOnlyReason = isHistorical
    ? `Historical snapshot (${target?.historical?.revisionLabel}) is read-only.`
    : handle?.state.readOnly?.reason
  const readOnly = Boolean(readOnlyReason)
  const dirty = !isHistorical && history.present !== baselineText

  useEffect(() => {
    onDirtyChange?.(dirty, target?.path)
  }, [dirty, target?.path, onDirtyChange])

  // Open target in the native Documents owner (or show historical snapshot read-only).
  useEffect(() => {
    if (!target || target.historical || !documents) {
      let cancelled = false
      queueMicrotask(() => {
        if (cancelled) return
        setHandle(null)
        setLoading(false)
        setConflict(null)
        setSelectionRange(null)
        if (!target) {
          setError(null)
          setHistory({ past: [], present: '', future: [] })
          setBaselineText('')
        } else if (target.historical) {
          setError(null)
          setSavedRevision(undefined)
        } else {
          setError('Workspace document authority is unavailable.')
        }
      })
      return () => {
        cancelled = true
      }
    }

    const seq = (requestSeq.current += 1)
    let closed = false
    let openedHandle: DocumentHandle | null = null
    let unsubscribe: (() => void) | undefined

    queueMicrotask(() => {
      if (closed || requestSeq.current !== seq) return
      setLoading(true)
      setError(null)
      setConflict(null)
      setSelectionRange(null)
    })

    void documents
      .open({
        requestId: `code-open-${seq}`,
        path: target.path,
      })
      .then((result) => {
        if (closed || requestSeq.current !== seq) {
          if (result.outcome === 'accepted') {
            void result.value.close({ requestId: `code-close-stale-${seq}` })
          }
          return
        }
        setLoading(false)
        if (result.outcome !== 'accepted') {
          setHandle(null)
          setError(result.reason)
          return
        }
        openedHandle = result.value
        setHandle(openedHandle)
        const initialText = openedHandle.state.text
        setBaselineText(initialText)
        setHistory({ past: [], present: initialText, future: [] })
        setSavedRevision(openedHandle.state.savedRevision?.value)
        unsubscribe = openedHandle.on((event) => {
          if (closed || !openedHandle) return
          if (event.kind === 'saved') {
            setSavedRevision(event.revision.value)
          } else if (event.kind === 'conflict') {
            setConflict({
              reason: event.diskDeleted
                ? 'The file was deleted on disk while you had edits open.'
                : 'The file changed on disk; reconcile before saving.',
            })
          } else if (event.kind === 'resync') {
            setBaselineText(event.text)
            setHistory((current) =>
              current.present === baselineText
                ? { past: [], present: event.text, future: [] }
                : current,
            )
          } else if (event.kind === 'retired') {
            setError('This file was removed or replaced in the workspace.')
          }
        })
      })

    return () => {
      closed = true
      unsubscribe?.()
      if (openedHandle) {
        void openedHandle.close({ requestId: `code-close-${seq}` })
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documents, target?.workspaceId, target?.path, target?.historical?.revisionLabel])

  const updateText = useCallback(
    (nextText: string) => {
      if (readOnly) return
      onManualEdit?.()
      setHistory((current) => {
        if (current.present === nextText) return current
        return {
          past: [...current.past.slice(-99), current.present],
          present: nextText,
          future: [],
        }
      })
    },
    [readOnly, onManualEdit],
  )

  const undo = useCallback(() => {
    setHistory((current) => {
      if (current.past.length === 0) return current
      const previous = current.past.at(-1)!
      return {
        past: current.past.slice(0, -1),
        present: previous,
        future: [current.present, ...current.future],
      }
    })
  }, [])

  const redo = useCallback(() => {
    setHistory((current) => {
      if (current.future.length === 0) return current
      const next = current.future[0]!
      return {
        past: [...current.past, current.present],
        present: next,
        future: current.future.slice(1),
      }
    })
  }, [])

  const save = useCallback(async () => {
    if (!handle || !target || readOnly || saving) return
    setSaving(true)
    setError(null)
    setConflict(null)
    try {
      const currentAuthorityText = handle.state.text
      if (history.present !== currentAuthorityText) {
        const opId = nextOperationId()
        const change = computeMinimalUtf16Edit(
          currentAuthorityText,
          history.present,
        )
        const edited = await handle.edit({
          requestId: `code-edit-req-${opId}`,
          operationId: opId,
          baseRevision: handle.state.revision,
          edits: [change],
        })
        if (edited.outcome !== 'accepted') {
          if (edited.outcome === 'refused' && edited.code === 'conflict') {
            setConflict({
              reason: edited.reason,
              operationId: 'operationId' in edited ? edited.operationId : undefined,
            })
          } else {
            // Keep unsaved changes intact on any refusal (CODE-06).
            setError(edited.reason)
          }
          return
        }
      }
      const saved = await handle.save({
        requestId: `code-save-${Date.now()}`,
      })
      if (saved.outcome !== 'accepted') {
        if (saved.outcome === 'refused' && saved.code === 'conflict') {
          setConflict({ reason: saved.reason })
        } else {
          setError(saved.reason)
        }
        return
      }
      setBaselineText(history.present)
      setSavedRevision(saved.value.revision.value)
      onSaved?.(target.path, saved.value.revision.value)
    } finally {
      setSaving(false)
    }
  }, [handle, target, readOnly, saving, history.present, onSaved])

  const reconcile = useCallback(
    async (keep: 'disk' | 'authority') => {
      if (!handle) return
      if (conflict?.operationId) {
        handle.settle(conflict.operationId)
      }
      const result = await handle.reconcile({
        requestId: `code-reconcile-${Date.now()}`,
        keep,
      })
      if (result.outcome !== 'accepted') {
        setError(result.reason)
        return
      }
      setConflict(null)
      setBaselineText(result.value.text)
      if (keep === 'disk') {
        setHistory({ past: [], present: result.value.text, future: [] })
      }
    },
    [handle, conflict],
  )

  const lines = useMemo(() => displayedText.split('\n'), [displayedText])

  const captureSelectionFromTextarea = () => {
    const el = textareaRef.current
    if (!el) return
    const beforeStart = displayedText.slice(0, el.selectionStart)
    const beforeEnd = displayedText.slice(0, el.selectionEnd)
    const startLine = beforeStart.split('\n').length
    const endLine = Math.max(startLine, beforeEnd.split('\n').length)
    setSelectionRange({ startLine, endLine })
  }

  const attachCurrentSelection = () => {
    if (!target || !onAttachFeedback) return
    const startLine = effectiveSelectionRange?.startLine ?? target.startLine ?? 1
    const endLine = effectiveSelectionRange?.endLine ?? target.endLine ?? startLine
    const excerpt = lines.slice(startLine - 1, endLine).join('\n')
    const item = buildReviewFeedbackItem({
      draftKey,
      source: {
        kind: 'file',
        workspaceId: target.workspaceId,
        revision: target.historical
          ? target.historical.revisionLabel
          : savedRevision !== undefined
            ? `rev:${savedRevision}`
            : undefined,
      },
      filePath: target.path,
      startLine,
      endLine,
      side: 'file',
      text: '',
      excerpt,
      snapshotHash: snapshotDigest(displayedText),
    })
    onAttachFeedback(item)
  }

  if (!target) {
    return (
      <div
        data-slot="code-editor-empty"
        className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-xs text-ink-muted"
      >
        <p>Select a file or choose “Edit file” from Review to edit source directly.</p>
      </div>
    )
  }

  return (
    <div
      data-slot="code-editor-pane"
      data-editor-path={target.path}
      data-editor-readonly={readOnly ? 'true' : 'false'}
      data-editor-dirty={dirty ? 'true' : 'false'}
      className="flex h-full min-h-0 flex-col bg-sheet tracking-normal"
    >
      <div className="flex h-8 shrink-0 items-center gap-1 border-b border-separator px-2 text-xs tracking-normal">
        <span className="min-w-0 flex-1 truncate font-mono text-ink" title={target.path}>
          {target.path}
        </span>
        {dirty && (
          <span
            data-slot="unsaved-badge"
            className="rounded border border-attention/50 bg-ochre-container px-1.5 py-0.5 text-[11px] text-ochre-ink"
          >
            Unsaved buffer
          </span>
        )}
        {isHistorical && (
          <span className="rounded border border-separator bg-raised px-1.5 py-0.5 text-[11px] text-ink-muted">
            Read-only · {target.historical?.revisionLabel}
          </span>
        )}
        {!readOnly && (
          <>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={history.past.length === 0}
              aria-label="Undo edit"
              onClick={undo}
            >
              <Undo2 aria-hidden="true" className="size-3.5" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={history.future.length === 0}
              aria-label="Redo edit"
              onClick={redo}
            >
              <Redo2 aria-hidden="true" className="size-3.5" />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={!dirty || saving}
              onClick={() => void save()}
            >
              <Save aria-hidden="true" className="size-3.5" />
              {saving ? 'Saving…' : 'Save'}
            </Button>
          </>
        )}
        {isHistorical && onEditCurrentWorkingCopy && (
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() =>
              onEditCurrentWorkingCopy(
                target.path,
                effectiveSelectionRange?.startLine ?? target.startLine,
              )
            }
          >
            Edit current working copy
          </Button>
        )}
        {onAttachFeedback && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={attachCurrentSelection}
          >
            <MessageSquarePlus aria-hidden="true" className="size-3.5" />
            Add to chat
          </Button>
        )}
      </div>

      {readOnlyReason && (
        <div
          role="note"
          className="flex items-center justify-between gap-2 border-b border-separator bg-raised px-3 py-1.5 text-xs text-ink-muted"
        >
          <span>
            {readOnlyReason}
            {isHistorical
              ? ' Editing the current working copy targets the live checkout, which may differ from this snapshot.'
              : ''}
          </span>
        </div>
      )}

      {conflict && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 border-b border-separator bg-error-container px-3 py-1.5 text-xs text-error-ink"
        >
          <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1">{conflict.reason}</span>
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => void reconcile('disk')}
          >
            <RotateCcw aria-hidden="true" className="size-3" />
            Reload from disk
          </Button>
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => void reconcile('authority')}
          >
            Keep my edits &amp; retry
          </Button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="border-b border-separator bg-error-container px-3 py-1.5 text-xs text-error-ink"
        >
          {error}
        </div>
      )}

      {loading ? (
        <div role="status" className="p-4 text-xs text-ink-muted">
          Opening {target.path}…
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 overflow-auto overscroll-contain font-mono text-xs leading-5 tracking-normal">
          <div
            aria-hidden="true"
            className="select-none border-r border-separator bg-raised/50 px-2 py-2 text-right text-ink-faint tabular-nums"
          >
            {lines.map((_, index) => {
              const lineNumber = index + 1
              const inRange =
                effectiveSelectionRange !== null &&
                lineNumber >= effectiveSelectionRange.startLine &&
                lineNumber <= effectiveSelectionRange.endLine
              return (
                <div
                  key={lineNumber}
                  className={cn(
                    'min-w-[3ch]',
                    inRange && 'font-semibold text-ink',
                  )}
                >
                  {lineNumber}
                </div>
              )
            })}
          </div>
          <textarea
            ref={textareaRef}
            aria-label={`Source editor for ${target.path}`}
            readOnly={readOnly}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            value={displayedText}
            onChange={(event) => updateText(event.target.value)}
            onSelect={captureSelectionFromTextarea}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
                event.preventDefault()
                void save()
              } else if (
                (event.metaKey || event.ctrlKey) &&
                event.key.toLowerCase() === 'z'
              ) {
                if (readOnly) return
                event.preventDefault()
                if (event.shiftKey) redo()
                else undo()
              }
            }}
            className="min-h-full min-w-0 flex-1 resize-none bg-transparent p-2 font-mono text-xs leading-5 whitespace-pre text-ink outline-none"
          />
        </div>
      )}
    </div>
  )
}
