// Multi-canvas lifecycle switcher & actions (SPEC-THEOREM-PROGRAMMABLE-CANVAS-1.0
// C-10 / CAN-005 / AC-22).
//
// Manages many independent saved canvases over `/api/spaces/v1`: create, switch,
// rename, duplicate (explicitly distinguishing shared-reference vs copied-resource
// semantics), archive, and restore. Uses native `<dialog>` and `role="toolbar"`.
import { useEffect, useId, useRef, useState } from 'react'
import {
  createSavedCanvas,
  listSavedCanvases,
  mutateCanvasLifecycle,
  type SavedCanvasSummary,
} from '@/lib/canvas/scoped-views'

export type MultiCanvasBarProps = {
  currentSpaceId: string
  currentTitle: string
  currentRevision?: number
  onSelectCanvas: (spaceId: string) => void
  onError?: (message: string) => void
  fetchImpl?: typeof fetch
  csrfToken?: string
}

function openDialogSafe(dialog: HTMLDialogElement | null) {
  if (!dialog) return
  if (typeof dialog.showModal === 'function') {
    if (!dialog.open) dialog.showModal()
  } else {
    dialog.setAttribute('open', '')
  }
}

function closeDialogSafe(dialog: HTMLDialogElement | null) {
  if (!dialog) return
  if (typeof dialog.close === 'function' && dialog.open) {
    dialog.close()
  } else {
    dialog.removeAttribute('open')
  }
}

export function MultiCanvasBar({
  currentSpaceId,
  currentTitle,
  currentRevision,
  onSelectCanvas,
  onError,
  fetchImpl,
  csrfToken,
}: MultiCanvasBarProps) {
  const [canvases, setCanvases] = useState<SavedCanvasSummary[]>([])
  const [includeArchived, setIncludeArchived] = useState(false)
  const [busy, setBusy] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [duplicateTitle, setDuplicateTitle] = useState('')
  const [duplicateMode, setDuplicateMode] = useState<'shared_references' | 'remapped_references'>(
    'shared_references',
  )
  const [statusMessage, setStatusMessage] = useState<string | null>(null)

  const createDialogRef = useRef<HTMLDialogElement>(null)
  const duplicateDialogRef = useRef<HTMLDialogElement>(null)
  const createHeadingId = useId()
  const duplicateHeadingId = useId()

  const activeCanvas = canvases.find((c) => c.id === currentSpaceId)
  const isArchived = activeCanvas?.archived ?? false

  async function refreshList(showArchived = includeArchived) {
    try {
      const items = await listSavedCanvases({
        includeArchived: showArchived,
        fetchImpl,
      })
      setCanvases(items)
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Unable to load canvases')
    }
  }

  useEffect(() => {
    void refreshList(includeArchived)
  }, [includeArchived, currentSpaceId])

  async function handleCreateSubmit(event: React.FormEvent) {
    event.preventDefault()
    const trimmed = newTitle.trim()
    if (!trimmed) return
    setBusy(true)
    try {
      const created = await createSavedCanvas({
        title: trimmed,
        csrfToken,
        fetchImpl,
      })
      setCanvases((prev) => [...prev, created])
      setNewTitle('')
      closeDialogSafe(createDialogRef.current)
      setStatusMessage(`Created canvas "${created.title}".`)
      onSelectCanvas(created.id)
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Failed to create canvas')
    } finally {
      setBusy(false)
    }
  }

  async function handleDuplicateSubmit(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    try {
      const duplicated = await mutateCanvasLifecycle({
        spaceId: currentSpaceId,
        action: 'duplicate',
        revision: currentRevision ?? activeCanvas?.revision,
        body: {
          title: duplicateTitle.trim() || `${currentTitle} (Copy)`,
          mode: duplicateMode,
        },
        csrfToken,
        fetchImpl,
      })
      setCanvases((prev) => [...prev, duplicated])
      closeDialogSafe(duplicateDialogRef.current)
      setStatusMessage(
        duplicateMode === 'shared_references'
          ? `Duplicated "${currentTitle}" with shared resource references.`
          : `Duplicated "${currentTitle}" with copied resources.`,
      )
      onSelectCanvas(duplicated.id)
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Failed to duplicate canvas')
    } finally {
      setBusy(false)
    }
  }

  async function handleArchiveToggle() {
    setBusy(true)
    const action = isArchived ? 'restore' : 'archive'
    try {
      const updated = await mutateCanvasLifecycle({
        spaceId: currentSpaceId,
        action,
        revision: currentRevision ?? activeCanvas?.revision,
        csrfToken,
        fetchImpl,
      })
      setCanvases((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item)),
      )
      setStatusMessage(
        action === 'archive'
          ? `Archived canvas "${updated.title}".`
          : `Restored canvas "${updated.title}".`,
      )
    } catch (err) {
      onError?.(err instanceof Error ? err.message : `Failed to ${action} canvas`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      role="toolbar"
      aria-label="Canvas switcher and lifecycle"
      data-slot="multi-canvas-bar"
      className="flex items-center gap-1.5 rounded-md border bg-raised/90 px-2 py-1 text-xs shadow-xs backdrop-blur-xs"
    >
      <label className="sr-only" htmlFor="multi-canvas-select">
        Switch canvas
      </label>
      <select
        id="multi-canvas-select"
        aria-label="Switch canvas"
        value={currentSpaceId}
        disabled={busy}
        onChange={(event) => onSelectCanvas(event.target.value)}
        className="max-w-[180px] rounded bg-muted/70 px-1.5 py-0.5 text-xs"
      >
        {canvases.some((c) => c.id === currentSpaceId) ? null : (
          <option value={currentSpaceId}>{currentTitle}</option>
        )}
        {canvases.map((canvas) => (
          <option key={canvas.id} value={canvas.id}>
            {canvas.archived ? `${canvas.title} (Archived)` : canvas.title}
          </option>
        ))}
      </select>

      <button
        type="button"
        disabled={busy}
        onClick={() => openDialogSafe(createDialogRef.current)}
        className="shrink-0 whitespace-nowrap rounded px-2 py-0.5 font-medium hover:bg-muted"
      >
        New canvas
      </button>

      <button
        type="button"
        disabled={busy}
        onClick={() => {
          setDuplicateTitle(`${currentTitle} (Copy)`)
          openDialogSafe(duplicateDialogRef.current)
        }}
        className="shrink-0 whitespace-nowrap rounded px-2 py-0.5 hover:bg-muted"
      >
        Duplicate
      </button>

      <button
        type="button"
        disabled={busy}
        onClick={() => void handleArchiveToggle()}
        className="shrink-0 whitespace-nowrap rounded px-2 py-0.5 hover:bg-muted"
      >
        {isArchived ? 'Restore' : 'Archive'}
      </button>

      <label className="flex shrink-0 items-center gap-1 pl-1 whitespace-nowrap text-[11px] opacity-80">
        <input
          type="checkbox"
          checked={includeArchived}
          onChange={(event) => setIncludeArchived(event.target.checked)}
        />
        <span>Archived</span>
      </label>

      {statusMessage ? (
        <span role="status" aria-live="polite" className="sr-only">
          {statusMessage}
        </span>
      ) : null}

      <dialog
        ref={createDialogRef}
        aria-labelledby={createHeadingId}
        className="rounded-lg border border-separator bg-raised p-4 text-ink shadow-lg"
      >
        <form onSubmit={(e) => void handleCreateSubmit(e)} className="space-y-3 text-xs">
          <h3 id={createHeadingId} className="text-sm font-semibold">
            Create independent canvas
          </h3>
          <label className="block space-y-1">
            <span>Canvas title</span>
            <input
              type="text"
              required
              value={newTitle}
              onChange={(event) => setNewTitle(event.target.value)}
              placeholder="e.g. Architecture Exploration"
              className="w-full rounded border px-2 py-1"
            />
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => closeDialogSafe(createDialogRef.current)}
              className="rounded border px-2.5 py-1"
            >
              Cancel
            </button>
            <button type="submit" disabled={busy} className="rounded border px-2.5 py-1 font-medium">
              Create
            </button>
          </div>
        </form>
      </dialog>

      <dialog
        ref={duplicateDialogRef}
        aria-labelledby={duplicateHeadingId}
        className="rounded-lg border border-separator bg-raised p-4 text-ink shadow-lg"
      >
        <form onSubmit={(e) => void handleDuplicateSubmit(e)} className="space-y-3 text-xs">
          <h3 id={duplicateHeadingId} className="text-sm font-semibold">
            Duplicate canvas
          </h3>
          <label className="block space-y-1">
            <span>New title</span>
            <input
              type="text"
              required
              value={duplicateTitle}
              onChange={(event) => setDuplicateTitle(event.target.value)}
              className="w-full rounded border px-2 py-1"
            />
          </label>
          <fieldset className="space-y-1.5 rounded border p-2">
            <legend className="px-1 font-medium">Resource duplication semantics</legend>
            <label className="flex items-center gap-1.5">
              <input
                type="radio"
                name="duplicate-mode"
                value="shared_references"
                checked={duplicateMode === 'shared_references'}
                onChange={() => setDuplicateMode('shared_references')}
              />
              <span>Share underlying resource references (independent layout)</span>
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="radio"
                name="duplicate-mode"
                value="remapped_references"
                checked={duplicateMode === 'remapped_references'}
                onChange={() => setDuplicateMode('remapped_references')}
              />
              <span>Copy resources into new standalone items</span>
            </label>
          </fieldset>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => closeDialogSafe(duplicateDialogRef.current)}
              className="rounded border px-2.5 py-1"
            >
              Cancel
            </button>
            <button type="submit" disabled={busy} className="rounded border px-2.5 py-1 font-medium">
              Duplicate
            </button>
          </div>
        </form>
      </dialog>
    </div>
  )
}
