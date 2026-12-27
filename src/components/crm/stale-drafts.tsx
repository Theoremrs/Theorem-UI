// SOURCING: @tanstack/react-query useMutation over lib/theorem/memory markDraftSent; DocumentLink from made-links to open the saved draft; the mutation cache says which drafts were recorded as sent, so every entry that lists one agrees
import {
  useMutation,
  useMutationState,
  useQueryClient,
} from '@tanstack/react-query'
import { TheoremError } from '@theoremharness/sdk'
import { AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { markDraftSent } from '@/lib/theorem/memory'
import { describeDispatchError, formatStaleDraftAlert } from './belief-model'
import { DocumentLink } from './made-links'
import { useOnline } from './use-online'

const SENT_KEY = ['theorem', 'draft-sent'] as const

/** The drafts recorded as sent from this page, wherever that was said. */
function useSentDrafts(): ReadonlySet<string> {
  return new Set(
    useMutationState({
      filters: { mutationKey: SENT_KEY, status: 'success' },
      select: (mutation) => (mutation.state.variables as Dispatch).draftId,
    }),
  )
}

interface Dispatch {
  draftId: string
  acknowledgeStale: boolean
}

/** The refusals a person can answer by saying the message is already out. */
const OUT_OF_DATE = new Set(['draft_basis_stale', 'draft_grant_revoked'])

const isOutOfDate = (error: unknown) => {
  const body = error instanceof TheoremError ? error.body : undefined
  return OUT_OF_DATE.has(String((body as { code?: unknown } | undefined)?.code))
}

function StaleDraftRow({
  draftId,
  position,
  about,
}: {
  draftId: string
  position: number
  /** What changed, so a draft listed under two events is told apart. */
  about?: string
}) {
  const named = about ? `draft ${position}, ${about}` : `draft ${position}`
  const queryClient = useQueryClient()
  const recorded = useSentDrafts().has(draftId)
  const online = useOnline()
  const send = useMutation({
    networkMode: 'always',
    mutationKey: SENT_KEY,
    gcTime: Infinity,
    mutationFn: ({ acknowledgeStale }: Dispatch) =>
      markDraftSent(draftId, acknowledgeStale),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ['theorem', 'memory'] }),
  })
  return (
    <li className="flex flex-col items-start gap-1">
      <span className="flex flex-wrap items-center gap-2">
        <DocumentLink
          documentId={draftId}
          className="text-xs font-medium text-ink underline underline-offset-2"
        >
          {`Open draft ${position}`}
          {about && <span className="sr-only">, {about}</span>}
        </DocumentLink>
        {recorded ? (
          <span role="status" className="text-ink-muted">
            Marked as sent
          </span>
        ) : (
          <Button
            size="xs"
            variant="outline"
            disabled={send.isPending || !online}
            // Each draft's button is told apart, and says why it was refused.
            aria-label={`Mark as sent: ${named}`}
            aria-describedby={send.error ? `${draftId}:refused` : undefined}
            onClick={() => send.mutate({ draftId, acknowledgeStale: false })}
          >
            Mark as sent
          </Button>
        )}
      </span>
      {send.error && !recorded && (
        <span id={`${draftId}:refused`} role="alert" className="text-error-ink">
          {describeDispatchError(send.error)}
        </span>
      )}
      {isOutOfDate(send.error) && !recorded && (
        <span className="flex flex-col items-start gap-1">
          <span className="text-ink-muted">
            If the message is already out, this records that it went with the
            old value. Nothing is sent from here.
          </span>
          <Button
            size="xs"
            variant="outline"
            disabled={send.isPending || !online}
            aria-label={`I already sent ${named}`}
            onClick={() => send.mutate({ draftId, acknowledgeStale: true })}
          >
            I already sent it
          </Button>
        </span>
      )}
    </li>
  )
}

/** Drafts written from a belief that has since changed: open one, or say it went out. */
export function StaleDrafts({
  draftIds,
  about,
}: {
  draftIds: readonly string[]
  about?: string
}) {
  const sent = useSentDrafts()
  const alert = formatStaleDraftAlert(draftIds.filter((id) => !sent.has(id)))
  if (!draftIds.length) return null
  return (
    <div className="flex flex-col gap-1 text-xs">
      {alert && (
        <p className="flex items-center gap-1 font-medium text-ochre-ink">
          <AlertTriangle aria-hidden className="size-3.5 shrink-0" />
          {alert}
        </p>
      )}
      <ul className="flex flex-col gap-1 ps-5">
        {draftIds.map((id, index) => (
          <StaleDraftRow
            key={id}
            draftId={id}
            position={index + 1}
            about={about}
          />
        ))}
      </ul>
    </div>
  )
}
