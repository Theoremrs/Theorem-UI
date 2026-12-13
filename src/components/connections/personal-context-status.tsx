// SOURCING: ui/button; one quiet line over the settings box, derived only from
// what the native owner and the last operation here reported.
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { isUnserved, statusOf } from './personal-context-api'
import type { Github } from './personal-context-remote'

export type PanelId = 'selection' | 'review' | 'history' | 'sync'

type Summary = {
  tone: 'ready' | 'pending' | 'attention' | 'quiet'
  title: string
  detail: string
  next?: { panel: PanelId; label: string }
}

const sync = (label: string) => ({ panel: 'sync' as const, label })

export function summarize({
  saved,
  dirty,
  selectedCount,
  conflictCount,
  remote: { status, action, pulled },
}: {
  saved: boolean
  dirty: boolean
  selectedCount: number
  conflictCount: number
  remote: Github
}): Summary {
  const failed = action.error ? statusOf(action.error) : undefined
  if (action.error && failed === 403)
    return {
      tone: 'attention',
      title: 'Paused: GitHub access could not be verified',
      detail: 'Nothing was published. Your local folder still works.',
      next: sync('See details'),
    }
  if (action.error)
    return {
      tone: 'attention',
      title:
        failed === 409 || failed === 412
          ? 'Needs review'
          : 'The last GitHub step did not finish',
      detail: 'Your selection and notes are unchanged.',
      next: sync('See details'),
    }
  if (conflictCount)
    return {
      tone: 'pending',
      title: `${conflictCount} ${conflictCount === 1 ? 'edit is' : 'edits are'} held for review`,
      detail: 'Held edits have not changed your notes.',
      next: { panel: 'review', label: 'Review conflicts' },
    }
  if (pulled?.status === 'needs_review')
    return {
      tone: 'pending',
      title: 'Changes on GitHub need review',
      detail: 'Nothing from GitHub has been applied.',
      next: sync('Review changes'),
    }
  const remoteStatus = status.data?.status
  if (remoteStatus === 'needs_review')
    return {
      tone: 'pending',
      title: 'Sync is paused: your selection changed',
      detail: 'Preview the destination again before anything more is sent.',
      next: sync('Preview again'),
    }
  if (dirty)
    return {
      tone: 'pending',
      title: 'Selection not saved',
      detail: 'Save it to preview or publish these choices.',
      next: { panel: 'selection', label: 'Show selection' },
    }
  if (!saved || !selectedCount)
    return {
      tone: 'quiet',
      title: 'Nothing is selected',
      detail: 'Nothing is shared until you choose it.',
      next: { panel: 'selection', label: 'Choose context' },
    }
  if (remoteStatus === 'pending_remote_sync')
    return {
      tone: 'pending',
      title: 'Waiting to finish publishing',
      detail: 'Theorem will check the repository before it sends again.',
      next: sync('Finish publishing'),
    }
  if (status.error && !isUnserved(status.error))
    return {
      tone: 'attention',
      title: 'Sync status is unavailable',
      detail: 'Your selection is saved.',
      next: sync('See details'),
    }
  if (status.isLoading)
    return {
      tone: 'quiet',
      title: 'Checking status…',
      detail: 'Your selection is saved.',
    }
  const connected = status.data?.destination
  return connected
    ? {
        tone: 'ready',
        title: `Connected to ${connected.fullName}`,
        detail: 'No publication is waiting to finish.',
      }
    : {
        tone: 'ready',
        title: 'Ready, local only',
        detail: 'Your selection is saved. Nothing is sent to GitHub.',
      }
}

const TONES: Record<Summary['tone'], string> = {
  ready: 'bg-success',
  pending: 'bg-warning',
  attention: 'bg-destructive',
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
