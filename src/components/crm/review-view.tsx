// SOURCING: the CRM table frame (./table-frame, TanStack Table V9) after Twenty's record table: one row per question the server ranks by consequence, answered in the row, together when several are marked, or in the side panel; coss Menu; the ported Twenty InlineBanner and SkeletonLine; Undo in a toast (./undo-toasts); @tanstack/react-query over lib/theorem/memory
import { useOnline } from './use-online'
import { useQuery } from '@tanstack/react-query'
import {
  Box,
  ChevronDown,
  ClipboardCheck,
  CloudOff,
  MessageCircleQuestion,
  Network,
  Quote,
  Zap,
} from 'lucide-react'
import { useRef, useState } from 'react'
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from '@/components/coss/menu'
import { Button } from '@/components/ui/button'
import { listReviews } from '@/lib/theorem/memory'
import type {
  BeliefDecisionAction,
  ReviewListResponse,
  ReviewQueueItem,
} from '@/lib/theorem/memory'
import { describeDecisionError } from './belief-model'
import { EpistemicStatusBadge } from './belief-status'
import { answersFor } from './review-answers'
import {
  useCrmNavigate,
  useCrmPanelItem,
  useMemoryNavigate,
} from './navigation'
import { useDataModel } from '@/components/records/queries'
import { RequestAnswers, RequestNote } from './review-request'
import { requestCorrection } from './field-belief'
import { crmTypes, typeByName } from './model'
import {
  DecisionError,
  REVIEWS_KEY,
  clearReceipts,
  useDecide,
} from './review-decisions'
import { useKeepFocus } from '@/components/crm/focus-origin'
import { ListTable, PageHeader } from './table-frame'
import type { ListColumn } from './table-frame'
import { InlineBanner } from './twenty/inline-banner'
import { SkeletonLine } from './twenty/skeleton-line'

/** The most questions read at once; the server ranks them. */
export const REVIEW_LIMIT = 50

export interface ReviewRow extends ReviewQueueItem {
  /** Open belief nothing waits on yet: optional, with no consequence claims. */
  readonly optional?: boolean
}

/** Keeps consequential/waiting `items` first and appends deduplicated `later` beliefs as optional. */
export function mergeReviewQueue(response: ReviewListResponse): ReviewRow[] {
  const seen = new Set<string>()
  const rows: ReviewRow[] = []
  for (const item of response.items) {
    if (seen.has(item.issueKey)) continue
    seen.add(item.issueKey)
    rows.push(item)
  }
  for (const item of response.later ?? []) {
    if (seen.has(item.issueKey)) continue
    seen.add(item.issueKey)
    rows.push({ ...item, optional: true })
  }
  return rows
}

export function useReviews() {
  return useQuery({
    queryKey: REVIEWS_KEY,
    queryFn: async () =>
      mergeReviewQueue(await listReviews({ limit: REVIEW_LIMIT })),
    retry: false,
  })
}

/** What answers every marked question at once, while any is marked. */
function BatchAnswers({
  marked,
  disabled,
  onAnswer,
}: {
  marked: number
  disabled: boolean
  onAnswer: (action: 'confirm' | 'skip') => void
}) {
  if (!marked) return null
  return (
    <>
      <Button size="sm" disabled={disabled} onClick={() => onAnswer('confirm')}>
        Confirm selected ({marked})
      </Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={disabled}
        onClick={() => onAnswer('skip')}
      >
        <Zap aria-hidden />
        Skip selected
      </Button>
    </>
  )
}

function OfflineBanner() {
  return (
    <InlineBanner icon={<CloudOff />} tone="attention">
      You are offline. Showing what was read last. Answers are off until you
      reconnect.
    </InlineBanner>
  )
}

interface Answering {
  unable: boolean
  /** The question the last refusal was about. */
  refused: string | undefined
  error: unknown
  /** What that refusal was about. */
  about: ReviewRow | undefined
  onAsked: () => void
  answer: (item: ReviewRow, action: BeliefDecisionAction) => void
  openBelief: (issueKey: string) => void
  /** Takes the person to the record's field, open for editing. */
  correct: (item: ReviewRow) => void
}

/** Yes on the row, every other answer in its menu. */
function Answers({
  item,
  unable,
  refused,
  answer,
  openBelief,
  correct,
}: Answering & { item: ReviewRow }) {
  const asked = item.request
  if (asked)
    return (
      <RequestAnswers
        item={item}
        unable={unable}
        describedBy={
          refused === item.issueKey ? `${item.issueKey}:refused` : undefined
        }
        answer={(said) =>
          answer(item, said === 'skip' ? 'skip' : asked.answer.action)
        }
      />
    )
  return (
    <span className="flex items-center gap-1">
      <Button
        size="xs"
        variant="outline"
        disabled={unable}
        aria-label={`Yes: ${item.prompt}`}
        aria-describedby={
          refused === item.issueKey ? `${item.issueKey}:refused` : undefined
        }
        onClick={() => answer(item, 'confirm')}
      >
        Yes
      </Button>
      <Menu>
        <MenuTrigger
          render={
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={`Other answers to ${item.prompt}`}
            >
              <ChevronDown aria-hidden />
            </Button>
          }
        />
        <MenuPopup align="end">
          {answersFor(item).map(([action, label]) => (
            <MenuItem
              key={action}
              disabled={unable}
              onClick={() =>
                action === 'correct' ? correct(item) : answer(item, action)
              }
            >
              {label}
            </MenuItem>
          ))}
          <MenuSeparator />
          <MenuItem onClick={() => openBelief(item.issueKey)}>
            More choices…
          </MenuItem>
        </MenuPopup>
      </Menu>
    </span>
  )
}

function reviewColumns(acts: Answering): ListColumn<ReviewRow>[] {
  return [
    {
      key: 'question',
      label: 'Question',
      icon: MessageCircleQuestion,
      width: 220,
      text: (item) => item.prompt,
      sort: (item) => item.prompt,
      cell: (item) => (
        <span className="flex min-w-0 flex-col items-start gap-1">
          <button
            type="button"
            onClick={() => acts.openBelief(item.issueKey)}
            className="max-w-full rounded-sm text-start break-words whitespace-normal font-medium text-ink outline-none hover:underline focus-visible:outline-2 focus-visible:outline-focus"
          >
            {item.prompt}
          </button>
          {item.request && <RequestNote request={item.request} />}
          {acts.refused === item.issueKey && (
            <DecisionError
              id={`${item.issueKey}:refused`}
              error={acts.error}
              // A request has no value to choose between.
              about={acts.about?.request ? undefined : acts.about}
              onDone={acts.onAsked}
            />
          )}
        </span>
      ),
    },
    {
      key: 'guess',
      narrow: 'line',
      label: 'Current guess',
      icon: Box,
      width: 190,
      text: (item) => item.currentAssessment.displayValue,
      sort: (item) => item.currentAssessment.displayValue,
      cell: (item) => (
        <span className="flex items-center gap-1.5">
          <span className="min-w-0 break-words whitespace-normal">
            {item.currentAssessment.displayValue}
          </span>
          <EpistemicStatusBadge badge={item.currentAssessment.epistemicBadge} />
        </span>
      ),
    },
    {
      key: 'basis',
      narrow: 'line',
      label: 'Based on',
      icon: Quote,
      width: 190,
      text: (item) =>
        [item.evidenceSummary, item.whyNow].filter(Boolean).join(' '),
      cell: (item) => (
        <span className="block break-words whitespace-normal text-ink-muted">
          {item.evidenceSummary}
        </span>
      ),
    },
    {
      key: 'affects',
      narrow: 'line',
      label: 'Affects',
      icon: Network,
      width: 180,
      sort: (item) =>
        item.optional || item.affectedDecisionsCount === undefined
          ? -1
          : item.affectedDecisionsCount,
      cell: (item) => {
        if (
          item.optional ||
          (item.affectedDecisionsCount === undefined && !item.whyNow)
        ) {
          return (
            <span className="block break-words whitespace-normal text-ink-muted">
              Optional · Nothing waiting
            </span>
          )
        }
        const count = item.affectedDecisionsCount
        return (
          <span className="block break-words whitespace-normal text-ink-muted">
            {count !== undefined && (
              <span className="tabular-nums">
                {count} {count === 1 ? 'decision' : 'decisions'}
              </span>
            )}
            {count !== undefined && item.whyNow ? ' · ' : ''}
            {item.whyNow}
          </span>
        )
      },
    },
    {
      key: 'answer',
      label: 'Answer',
      icon: ClipboardCheck,
      width: 104,
      pinned: true,
      cell: (item) => <Answers item={item} {...acts} />,
    },
  ]
}

/** The marked questions, and answering each of them in turn. */
function useBatch(
  items: readonly ReviewQueueItem[],
  decide: ReturnType<typeof useDecide>,
) {
  const [selected, setSelected] = useState<Set<string>>(new Set())
  // A question answered elsewhere is no longer among the marked.
  const marked = items.filter(
    (item) => selected.has(item.issueKey) && !item.request,
  )
  const batch = async (action: 'confirm' | 'skip') => {
    clearReceipts()
    for (const item of marked) {
      try {
        await decide.mutateAsync({ item, action, allowPersonalization: false })
      } catch {
        return // the mutation's error is shown; what is left stays selected
      }
      setSelected((prev) => {
        const next = new Set(prev)
        next.delete(item.issueKey)
        return next
      })
    }
  }
  return { selected, setSelected, marked, batch }
}

/** A record's value is corrected in the record; one without, in the panel. */
function useCorrectInRecord(openBelief: (issueKey: string) => void) {
  const types = crmTypes(useDataModel().data)
  const { openRecord } = useCrmNavigate()
  return (item: ReviewQueueItem) => {
    const ref = item.currentAssessment.crmFieldRef
    const type = typeByName(types, ref?.objectType)
    if (!ref || !type) return openBelief(item.issueKey)
    requestCorrection(ref.recordId, ref.field)
    openRecord(type, ref.recordId)
  }
}

export function ReviewView() {
  const section = useRef<HTMLElement>(null)
  useKeepFocus(section)
  const reviews = useReviews()
  const decide = useDecide()
  const online = useOnline()
  const { openBelief } = useMemoryNavigate()
  const openId = useCrmPanelItem('belief:')
  const items = reviews.data ?? []
  const { selected, setSelected, marked, batch } = useBatch(items, decide)

  const unable = decide.isPending || !online
  // The question a refusal was about, so it is said on that row.
  const refused = decide.error ? decide.variables?.item.issueKey : undefined

  const answer = (item: ReviewQueueItem, action: BeliefDecisionAction) => {
    clearReceipts()
    decide.mutate({ item, action, allowPersonalization: false })
  }

  const correct = useCorrectInRecord(openBelief)

  const columns = reviewColumns({
    unable,
    refused,
    error: decide.error,
    about: decide.variables?.item as ReviewQueueItem | undefined,
    onAsked: decide.reset,
    answer,
    openBelief,
    correct,
  })

  return (
    <section
      ref={section}
      aria-label="Review queue"
      className="flex h-full min-w-0 flex-col bg-background"
    >
      <PageHeader icon={<ClipboardCheck aria-hidden />} title="Review">
        <BatchAnswers
          marked={marked.length}
          disabled={unable}
          onAnswer={(action) => void batch(action)}
        />
      </PageHeader>
      <div className="flex shrink-0 flex-col gap-1 px-3 py-1 empty:hidden">
        {!online && <OfflineBanner />}
      </div>
      {reviews.isPending ? (
        <div className="px-3 py-3">
          <SkeletonLine label="Loading review queue" />
        </div>
      ) : reviews.error ? (
        <div className="px-3 py-3">
          <InlineBanner
            tone="error"
            action={
              <Button
                data-retry
                size="xs"
                variant="outline"
                onClick={() => void reviews.refetch()}
              >
                Try again
              </Button>
            }
          >
            Could not load the review queue:{' '}
            {describeDecisionError(reviews.error)}
          </InlineBanner>
        </div>
      ) : (
        <ListTable
          label="questions"
          rows={items}
          rowId={(item) => item.issueKey}
          rowLabel={(item) => item.prompt}
          columns={columns}
          openId={openId}
          onOpen={(item) => openBelief(item.issueKey)}
          selected={selected}
          onSelectedChange={setSelected}
          selectable={(item) => !item.request}
          empty={
            <p className="px-3 py-3 text-ink-muted">
              Nothing needs your answer right now.
            </p>
          }
        />
      )}
    </section>
  )
}
