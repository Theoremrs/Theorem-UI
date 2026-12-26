// SOURCING: @tanstack/react-query useMutation over lib/theorem/memory markDraftSent; DocumentLink from made-links to open the saved draft
import { useMutation } from '@tanstack/react-query'
import { AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { markDraftSent } from '@/lib/theorem/memory'
import { describeDispatchError, formatStaleDraftAlert } from './belief-model'
import { DocumentLink } from './made-links'

function StaleDraftRow({ draftId, position }: { draftId: string; position: number }) {
  const sent = useMutation({ mutationFn: () => markDraftSent(draftId) })
  return (
    <li className="flex flex-wrap items-center gap-2">
      <DocumentLink
        documentId={draftId}
        className="text-xs font-medium text-ink underline underline-offset-2"
      >
        {`Open draft ${position}`}
      </DocumentLink>
      {sent.isSuccess ? (
        <span role="status" className="text-ink-muted">
          Marked as sent
        </span>
      ) : (
        <Button
          size="xs"
          variant="outline"
          disabled={sent.isPending}
          onClick={() => sent.mutate()}
        >
          Mark as sent
        </Button>
      )}
      {sent.error && (
        <span role="alert" className="text-error-ink">
          {describeDispatchError(sent.error)}
        </span>
      )}
    </li>
  )
}

/** Drafts written from a belief that has since changed: open one, or say it went out. */
export function StaleDrafts({ draftIds }: { draftIds: readonly string[] }) {
  const alert = formatStaleDraftAlert(draftIds)
  if (!alert) return null
  return (
    <div className="flex flex-col gap-1 text-xs">
      <p className="flex items-center gap-1 font-medium text-ochre-ink">
        <AlertTriangle aria-hidden className="size-3.5 shrink-0" />
        {alert}
      </p>
      <ul className="flex flex-col gap-1 ps-5">
        {draftIds.map((id, index) => (
          <StaleDraftRow key={id} draftId={id} position={index + 1} />
        ))}
      </ul>
    </div>
  )
}
