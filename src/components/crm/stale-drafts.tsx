// SOURCING: @tanstack/react-query useMutation over lib/theorem/memory markDraftSent; DocumentLink from made-links to open the saved draft; the mutation cache says which drafts were recorded as sent, so every entry that lists one agrees
import {
  useMutation,
  useMutationState,
  useQueryClient,
} from '@tanstack/react-query'
import { TheoremError } from '@theoremharness/sdk'
import { AlertTriangle } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { markDraftSent } from '@/lib/theorem/memory'
import type { BeliefUse } from '@/lib/theorem/memory'
import { useAskTheorem } from './ask-theorem'
import { describeDispatchError, formatStaleDraftAlert } from './belief-model'
import { DocumentLink } from './made-links'
import { recordReference } from './reference'
import { Tag } from './twenty/tag'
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
  /** The belief use row this dispatch came from, kept visible after refetch retires a stale draft into history. */
  sentFrom?: { issueKey: string; use: BeliefUse }
}

/** Draft uses recorded as sent from a belief's Used in list, so refetching `explain` keeps "Marked as sent" on screen. */
export function useSentDraftUses(issueKey?: string): readonly BeliefUse[] {
  const sent = useMutationState({
    filters: { mutationKey: SENT_KEY, status: 'success' },
    select: (mutation) => (mutation.state.variables as Dispatch).sentFrom,
  })
  if (!issueKey) return []
  const seen = new Set<string>()
  const kept: BeliefUse[] = []
  for (const item of sent) {
    if (!item || item.issueKey !== issueKey || seen.has(item.use.useId))
      continue
    seen.add(item.use.useId)
    kept.push(item.use)
  }
  return kept
}

/** The refusals a person can answer by saying the message is already out. */
const OUT_OF_DATE = new Set(['draft_basis_stale', 'draft_grant_revoked'])

const isOutOfDate = (error: unknown) => {
  const body = error instanceof TheoremError ? error.body : undefined
  return OUT_OF_DATE.has(String((body as { code?: unknown } | undefined)?.code))
}

/** The record a draft was about, where the page knows it. */
export interface DraftRecord {
  objectType: string
  recordId: string
}

function WriteAgain({ record, named }: { record: DraftRecord; named: string }) {
  const ask = useAskTheorem()
  return (
    <Button
      size="xs"
      variant="outline"
      aria-label={`Write a new draft to replace ${named}`}
      onClick={() =>
        ask(
          recordReference(
            record.objectType,
            record.recordId,
            record.objectType,
          ),
        )
      }
    >
      Write a new draft
    </Button>
  )
}

export function DraftRow({
  draftId,
  label,
  named,
  stale,
  record,
  sentFrom,
  children,
}: {
  draftId: string
  /** What the link that opens it says. */
  label: ReactNode
  /** What tells this draft apart from the others, for its buttons. */
  named: string
  /** Built on a value that has since changed, as far as the page knows. */
  stale: boolean
  record?: DraftRecord
  /** The belief use row this draft came from, retained on screen if refetch retires it into history. */
  sentFrom?: { issueKey: string; use: BeliefUse }
  children?: ReactNode
}) {
  const queryClient = useQueryClient()
  const recorded = useSentDrafts().has(draftId)
  const online = useOnline()
  const send = useMutation({
    networkMode: 'always',
    mutationKey: SENT_KEY,
    gcTime: Infinity,
    mutationFn: ({ acknowledgeStale }: Dispatch) =>
      markDraftSent(draftId, acknowledgeStale),
    onSuccess: () => {
      // Do not delay settling the mutation behind refetch: once the server
      // records the send, `explain` may retire a superseded stale draft before
      // the query invalidation finishes.
      void queryClient.invalidateQueries({ queryKey: ['theorem', 'memory'] })
    },
  })
  const outOfDate = stale || isOutOfDate(send.error)
  return (
    <span className="flex flex-col items-start gap-1">
      <span className="flex flex-wrap items-center gap-2">
        <DocumentLink
          documentId={draftId}
          className="text-xs font-medium text-ink underline underline-offset-2"
        >
          {label}
        </DocumentLink>
        {recorded ? (
          <span role="status" className="text-ink-muted">
            Marked as sent
          </span>
        ) : (
          <>
            {outOfDate && <Tag tone="ochre">Out of date</Tag>}
            {outOfDate && record && (
              <WriteAgain record={record} named={named} />
            )}
            <Button
              size="xs"
              variant="outline"
              disabled={send.isPending || !online}
              // Each draft's button is told apart, and says why it was refused.
              aria-label={
                outOfDate
                  ? `I already sent ${named}`
                  : `Mark as sent: ${named}`
              }
              aria-describedby={send.error ? `${draftId}:refused` : undefined}
              onClick={() =>
                send.mutate({
                  draftId,
                  acknowledgeStale: outOfDate,
                  sentFrom,
                })
              }
            >
              {outOfDate ? 'I already sent it' : 'Mark as sent'}
            </Button>
          </>
        )}
      </span>
      {send.error && !recorded && (
        <span id={`${draftId}:refused`} role="alert" className="text-error-ink">
          {describeDispatchError(send.error)}
        </span>
      )}
      {outOfDate && !recorded && (
        <span className="text-ink-muted">
          If the message is already out, “I already sent it” records that it went
          with the old value. Nothing is sent from here.
        </span>
      )}
      {children}
    </span>
  )
}

/** Drafts written from a belief that has since changed: open one, write it again, or say it went out. */
export function StaleDrafts({
  draftIds,
  about,
  record,
  ordinal,
}: {
  draftIds: readonly string[]
  about?: string
  /** Shown where two events list drafts that would read the same. */
  ordinal?: number
  record?: DraftRecord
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
          <li key={id}>
            <DraftRow
              draftId={id}
              stale
              record={record}
              // What changed, so a draft listed under two events is told apart.
              named={
                about ? `draft ${index + 1}, ${about}` : `draft ${index + 1}`
              }
              label={
                <>
                  {`Open draft ${index + 1}${ordinal ? ` · change ${ordinal}` : ''}`}
                  {about && <span className="sr-only">, {about}</span>}
                </>
              }
            />
          </li>
        ))}
      </ul>
    </div>
  )
}
