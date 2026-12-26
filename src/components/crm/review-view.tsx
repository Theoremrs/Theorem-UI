// SOURCING: the CRM table frame (./table-frame) after Twenty's record table: one row per question the server ranks by consequence, answered in the row or in the side panel; @tanstack/react-query over lib/theorem/memory; lucide-react marks
import { useQuery } from '@tanstack/react-query'
import {
  CircleDot,
  ClipboardCheck,
  Clock,
  MessageCircleQuestion,
  Network,
  Quote,
  Zap,
} from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { listReviews } from '@/lib/theorem/memory'
import type { ReviewQueueItem } from '@/lib/theorem/memory'
import { describeDecisionError } from './belief-model'
import { EpistemicStatusBadge } from './belief-inspector'
import { useCrmPanelItem, useMemoryNavigate } from './navigation'
import {
  DecisionError,
  REVIEWS_KEY,
  UndoBar,
  clearReceipts,
  useDecide,
} from './review-decisions'
import { ListTable, PageHeader } from './table-frame'
import type { ListColumn } from './table-frame'

/** The most questions read at once; the server ranks them. */
export const REVIEW_LIMIT = 50

export function useReviews() {
  return useQuery({
    queryKey: REVIEWS_KEY,
    queryFn: async () => (await listReviews({ limit: REVIEW_LIMIT })).items,
    retry: false,
  })
}

export function ReviewView() {
  const reviews = useReviews()
  const decide = useDecide()
  const { openBelief } = useMemoryNavigate()
  const openId = useCrmPanelItem('belief:')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const items = reviews.data ?? []

  const columns: ListColumn<ReviewQueueItem>[] = [
    {
      key: 'question',
      label: 'Question',
      icon: MessageCircleQuestion,
      width: 300,
      text: (item) => item.prompt,
      sort: (item) => item.prompt,
      cell: (item) => (
        <button
          type="button"
          onClick={() => openBelief(item.issueKey)}
          className="max-w-full truncate rounded-sm text-start font-medium text-ink outline-none hover:underline focus-visible:outline-2 focus-visible:outline-focus"
        >
          {item.prompt}
        </button>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      icon: CircleDot,
      width: 140,
      text: (item) => item.currentAssessment.epistemicBadge,
      cell: (item) => (
        <EpistemicStatusBadge badge={item.currentAssessment.epistemicBadge} />
      ),
    },
    {
      key: 'answer',
      label: 'Answer',
      icon: ClipboardCheck,
      width: 170,
      cell: (item) => (
        <span className="flex items-center gap-1">
          <Button
            size="xs"
            variant="outline"
            disabled={decide.isPending}
            onClick={() => {
              clearReceipts()
              decide.mutate({
                item,
                action: 'confirm',
                allowPersonalization: false,
              })
            }}
          >
            Yes
          </Button>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => openBelief(item.issueKey)}
          >
            Other answer
          </Button>
        </span>
      ),
    },
    {
      key: 'evidence',
      label: 'Evidence',
      icon: Quote,
      width: 220,
      text: (item) => item.evidenceSummary,
      cell: (item) => (
        <span className="block truncate text-ink-muted">
          {item.evidenceSummary}
        </span>
      ),
    },
    {
      key: 'why',
      label: 'Why now',
      icon: Clock,
      width: 180,
      text: (item) => item.whyNow,
      cell: (item) => (
        <span className="block truncate text-ink-muted">{item.whyNow}</span>
      ),
    },
    {
      key: 'affects',
      label: 'Affects',
      icon: Network,
      width: 110,
      sort: (item) => item.affectedDecisionsCount,
      cell: (item) => (
        <span className="text-ink-muted tabular-nums">
          {item.affectedDecisionsCount}{' '}
          {item.affectedDecisionsCount === 1 ? 'decision' : 'decisions'}
        </span>
      ),
    },
  ]

  const batch = async (action: 'confirm' | 'skip') => {
    clearReceipts()
    for (const item of items.filter((i) => selected.has(i.issueKey))) {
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

  return (
    <section
      aria-label="Review queue"
      className="flex h-full min-w-0 flex-col bg-background"
    >
      <PageHeader icon={<ClipboardCheck aria-hidden />} title="Review">
        {selected.size > 0 && (
          <>
            <Button
              size="sm"
              disabled={decide.isPending}
              onClick={() => void batch('confirm')}
            >
              Confirm selected ({selected.size})
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={decide.isPending}
              onClick={() => void batch('skip')}
            >
              <Zap aria-hidden />
              Skip selected
            </Button>
          </>
        )}
      </PageHeader>
      <UndoBar />
      {decide.error && (
        <div className="shrink-0 border-b border-separator px-3 py-1.5">
          <DecisionError error={decide.error} />
        </div>
      )}
      {reviews.isPending ? (
        <p role="status" className="px-3 py-3 text-[13px] text-ink-muted">
          Loading review queue…
        </p>
      ) : reviews.error ? (
        <p role="alert" className="px-3 py-3 text-[13px] text-error-ink">
          Could not load the review queue: {describeDecisionError(reviews.error)}
        </p>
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
          empty={
            <p className="px-3 py-3 text-ink-muted">
              Quiet day — no high-consequence assumptions need review right now.
            </p>
          }
        />
      )}
    </section>
  )
}
