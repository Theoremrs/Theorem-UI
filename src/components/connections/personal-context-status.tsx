// SOURCING: ui/button; one quiet line over the settings box, derived only from
// what the server reported and what is unsaved here.
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export type PanelId = 'selection' | 'review' | 'history'

type Summary = {
  tone: 'ready' | 'pending' | 'quiet'
  title: string
  detail: string
  next?: { panel: PanelId; label: string }
}

export function summarize({
  saved,
  dirty,
  selectedCount,
  conflictCount,
  conflictsUnknown = false,
}: {
  saved: boolean
  dirty: boolean
  selectedCount: number
  conflictCount: number
  /** The list of held edits could not be read, which is not the same as none. */
  conflictsUnknown?: boolean
}): Summary {
  if (conflictCount)
    return {
      tone: 'pending',
      title: `${conflictCount} ${conflictCount === 1 ? 'edit is' : 'edits are'} held for review`,
      detail: 'Held edits have not changed your notes.',
      next: { panel: 'review', label: 'Review conflicts' },
    }
  if (dirty)
    return {
      tone: 'pending',
      title: 'Selection not saved',
      detail: 'Save it to preview these choices.',
      next: { panel: 'selection', label: 'Show selection' },
    }
  if (conflictsUnknown)
    return {
      tone: 'pending',
      title: 'Held edits could not be checked',
      detail: 'Open Review changes to try again.',
      next: { panel: 'review', label: 'Show review' },
    }
  if (!saved || !selectedCount)
    return {
      tone: 'quiet',
      title: 'Nothing is selected',
      detail: 'Nothing is included until you choose it.',
      next: { panel: 'selection', label: 'Choose context' },
    }
  return {
    tone: 'ready',
    title: 'Selection saved',
    detail: 'Preview it, or write it to a folder.',
  }
}

const TONES: Record<Summary['tone'], string> = {
  ready: 'bg-success',
  pending: 'bg-warning',
  quiet: 'border border-ink-muted',
}

export function StatusLine({
  summary,
  onShow,
}: {
  summary: Summary
  onShow: (panel: PanelId) => void
}) {
  const { next } = summary
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3">
      <span
        aria-hidden="true"
        data-tone={summary.tone}
        className={cn('size-2 shrink-0 rounded-full', TONES[summary.tone])}
      />
      <div role="status" className="min-w-0 flex-1 basis-56">
        <p className="font-medium wrap-break-word">{summary.title}</p>
        <p className="text-sm text-ink-muted">{summary.detail}</p>
      </div>
      {next && (
        <Button size="sm" variant="outline" onClick={() => onShow(next.panel)}>
          {next.label}
        </Button>
      )}
    </div>
  )
}
