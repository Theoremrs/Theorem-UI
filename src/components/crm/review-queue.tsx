// SOURCING: SPEC §6.1 & §6.2 consequence-ordered Review Queue, inline Edit flow, batch review with real Undo revert, scope/lifecycle actions with Forget truthfulness, and open Discovery inquiry box
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Compass, RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { Badge } from '@/components/coss/badge'
import { Checkbox } from '@/components/coss/checkbox'
import { Input } from '@/components/coss/input'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import {
  decideBelief,
  listReviews,
  runDiscoveryQuery,
} from '@/lib/theorem/memory'
import type {
  BeliefDecisionAction,
  DiscoveryDependentIssue,
  DiscoveryQueryResponse,
  ReviewQueueItem,
} from '@/lib/theorem/memory'
import { FORGET_EXPLANATION, describeDecisionError } from './belief-model'
import { EpistemicStatusBadge } from './belief-inspector'

const DIRECT_ACTIONS: ReadonlyArray<{
  action: BeliefDecisionAction
  label: string
}> = [
  { action: 'confirm', label: 'Yes' },
  { action: 'had_to_use', label: 'I had to use it' },
  { action: 'dislike', label: 'I dislike it' },
  { action: 'it_depends', label: 'It depends' },
  { action: 'skip', label: 'Skip' },
]

const SCOPE_ACTIONS: ReadonlyArray<{
  action: BeliefDecisionAction
  label: string
}> = [
  { action: 'always_wrong', label: 'Always wrong' },
  { action: 'changed_on', label: 'Changed on…' },
  { action: 'only_here', label: 'Only here' },
  { action: 'stop_using', label: 'Stop using' },
  { action: 'forget', label: 'Forget' },
]

const DEPENDENT_OUTCOME_LABEL: Record<
  DiscoveryDependentIssue['outcomeWithoutScope'],
  { label: string; variant: 'error' | 'secondary' | 'warning' }
> = {
  lost_support: { label: 'Lost support', variant: 'error' },
  unchanged: { label: 'Unchanged', variant: 'secondary' },
  newly_unresolved: { label: 'Newly unresolved', variant: 'warning' },
}

/** A decision that returned a receipt, so it can be withdrawn. */
interface ReviewReceiptRecord {
  readonly receiptId: string
  readonly issueKey: string
  readonly summary: string
  /** The belief revision after the decision, which a revert is checked against. */
  readonly revision?: number
}

interface DecideOptions {
  allowPersonalization: boolean
  newValue?: string
  effectiveFrom?: string
}

type DecideHandler = (
  item: ReviewQueueItem,
  action: BeliefDecisionAction,
  opts: DecideOptions,
) => void

function ErrorLine({ error }: { error: unknown }) {
  if (!error) return null
  return (
    <p role="alert" className="text-xs text-error-ink">
      {describeDecisionError(error)}
    </p>
  )
}

function InlineEditBar({
  value,
  busy,
  onChange,
  onSave,
  onCancel,
}: {
  value: string
  busy: boolean
  onChange: (next: string) => void
  onSave: () => void
  onCancel: () => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-separator bg-raised p-2">
      <Input
        size="sm"
        aria-label="Edit belief value"
        className="min-w-44 flex-1"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <Button size="xs" disabled={busy || !value.trim()} onClick={onSave}>
        Save edit
      </Button>
      <Button size="xs" variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  )
}

function ScopeActionDrawer({
  effectiveFrom,
  showForgetNote,
  busy,
  onEffectiveFromChange,
  onAction,
}: {
  effectiveFrom: string
  showForgetNote: boolean
  busy: boolean
  onEffectiveFromChange: (v: string) => void
  onAction: (action: BeliefDecisionAction) => void
}) {
  return (
    <div className="flex flex-col gap-2 border-t border-separator pt-2">
      <Input
        size="sm"
        type="date"
        aria-label="Changed on date"
        className="w-44"
        value={effectiveFrom}
        onChange={(e) => onEffectiveFromChange(e.target.value)}
      />
      <div className="flex flex-wrap gap-1.5">
        {SCOPE_ACTIONS.map(({ action, label }) => (
          <Button
            key={action}
            size="xs"
            variant="outline"
            disabled={busy || (action === 'changed_on' && !effectiveFrom)}
            onClick={() => onAction(action)}
          >
            {label}
          </Button>
        ))}
      </div>
      {showForgetNote && (
        <p role="note" className="text-ink-muted">
          {FORGET_EXPLANATION}
        </p>
      )}
    </div>
  )
}

function ReviewActionButtons({
  editing,
  showMore,
  busy,
  onDirectAction,
  onToggleEdit,
  onToggleMore,
}: {
  editing: boolean
  showMore: boolean
  busy: boolean
  onDirectAction: (action: BeliefDecisionAction) => void
  onToggleEdit: () => void
  onToggleMore: () => void
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {DIRECT_ACTIONS.map(({ action, label }) => (
        <Button
          key={action}
          size="xs"
          variant={action === 'confirm' ? 'default' : 'outline'}
          disabled={busy}
          onClick={() => onDirectAction(action)}
        >
          {label}
        </Button>
      ))}
      <Button
        size="xs"
        variant={editing ? 'default' : 'outline'}
        disabled={busy}
        onClick={onToggleEdit}
      >
        Edit
      </Button>
      <Button size="xs" variant="ghost" onClick={onToggleMore}>
        {showMore ? 'Hide scope options' : 'Scope & forget…'}
      </Button>
    </div>
  )
}

function ReviewCard({
  item,
  selected,
  onToggleSelect,
  onDecide,
  busy,
}: {
  item: ReviewQueueItem
  selected: boolean
  onToggleSelect: () => void
  onDecide: DecideHandler
  busy: boolean
}) {
  const [allowPersonalization, setAllowPersonalization] = useState(false)
  const [editing, setEditing] = useState(false)
  const [editValue, setEditValue] = useState(item.currentAssessment.displayValue)
  const [showMore, setShowMore] = useState(false)
  const [effectiveFrom, setEffectiveFrom] = useState('')
  const [showForgetNote, setShowForgetNote] = useState(false)

  const handleScopeAction = (action: BeliefDecisionAction) => {
    if (action === 'forget') setShowForgetNote(true)
    onDecide(item, action, {
      allowPersonalization,
      ...(action === 'changed_on' ? { effectiveFrom } : {}),
    })
  }

  return (
    <article className="flex flex-col gap-2.5 rounded-lg border border-separator bg-background p-3.5 text-xs">
      <div className="flex items-start gap-2">
        <Checkbox
          aria-label={`Select ${item.prompt}`}
          checked={selected}
          onCheckedChange={onToggleSelect}
        />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-sm font-medium text-ink">{item.prompt}</h4>
            <EpistemicStatusBadge badge={item.currentAssessment.epistemicBadge} />
          </div>
          <p className="text-ink-muted">{item.evidenceSummary}</p>
          <p className="text-[11px] text-ink-faint">
            Why now: {item.whyNow} · Affects {item.affectedDecisionsCount}{' '}
            {item.affectedDecisionsCount === 1 ? 'decision' : 'decisions'}
          </p>
        </div>
      </div>

      <ReviewActionButtons
        editing={editing}
        showMore={showMore}
        busy={busy}
        onDirectAction={(action) =>
          onDecide(item, action, { allowPersonalization })
        }
        onToggleEdit={() => setEditing((prev) => !prev)}
        onToggleMore={() => setShowMore((prev) => !prev)}
      />

      {editing && (
        <InlineEditBar
          value={editValue}
          busy={busy}
          onChange={setEditValue}
          onSave={() => {
            setEditing(false)
            onDecide(item, 'edit', {
              allowPersonalization,
              newValue: editValue.trim(),
            })
          }}
          onCancel={() => setEditing(false)}
        />
      )}

      <label className="flex items-center gap-2 text-ink">
        <Checkbox
          checked={allowPersonalization}
          onCheckedChange={(v) => setAllowPersonalization(v === true)}
        />
        Use my answer when suggesting in future turns
      </label>

      {showMore && (
        <ScopeActionDrawer
          effectiveFrom={effectiveFrom}
          showForgetNote={showForgetNote}
          busy={busy}
          onEffectiveFromChange={setEffectiveFrom}
          onAction={handleScopeAction}
        />
      )}
    </article>
  )
}

const DISCOVERY_KIND_LABEL: Record<DiscoveryQueryResponse['kind'], string> = {
  direct_evidence: 'Direct evidence',
  conjecture: 'Conjecture',
  abstain: 'Not enough evidence',
  comparison: 'Comparison',
  dependency_audit: 'What depends on this',
}

function DependentIssuesList({
  issues,
}: {
  issues: readonly DiscoveryDependentIssue[] | undefined
}) {
  if (!issues?.length) return null
  return (
    <div className="flex flex-col gap-1 border-t border-separator pt-2">
      <p className="font-medium text-ink">Dependent conclusions</p>
      <ul className="flex flex-col gap-1">
        {issues.map((dep) => {
          const meta = DEPENDENT_OUTCOME_LABEL[dep.outcomeWithoutScope]
          return (
            <li
              key={dep.issueKey}
              className="flex flex-wrap items-center gap-2 text-ink-muted"
            >
              <span className="font-medium text-ink">{dep.predicate}</span>
              <Badge variant={meta.variant} size="sm">
                {meta.label}
              </Badge>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function DiscoveryResultView({ result }: { result: DiscoveryQueryResponse }) {
  return (
    <div className="flex flex-col gap-2 rounded-md border border-separator bg-background p-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline" size="sm">
          {DISCOVERY_KIND_LABEL[result.kind]}
        </Badge>
        {result.coveredInterval && (
          <span className="text-ink-muted tabular-nums">
            Covered: {result.coveredInterval.start} –{' '}
            {result.coveredInterval.end}
          </span>
        )}
      </div>
      <p className="text-[13px] leading-5 text-ink">{result.answer}</p>
      {result.missingContexts.length > 0 && (
        <p className="text-ink-muted">
          Missing contexts: {result.missingContexts.join(', ')}
        </p>
      )}
      {result.citations.length > 0 && (
        <ul className="flex flex-col gap-1 border-s-2 border-separator ps-2 text-ink-muted">
          {result.citations.map((c) => (
            <li key={c.evidenceId}>
              “{c.quote}”{c.occurredAt ? ` (${c.occurredAt})` : ''}
            </li>
          ))}
        </ul>
      )}
      {result.counterexamples.length > 0 && (
        <div className="text-ink-muted">
          <span className="font-medium text-ink">Counterexamples: </span>
          {result.counterexamples.join(' · ')}
        </div>
      )}
      {result.rivalExplanations.length > 0 && (
        <p className="text-ink-muted">
          Rival explanations: {result.rivalExplanations.join(' · ')}
        </p>
      )}
      {result.suggestedExperiment && (
        <p className="text-ink">
          Reversible experiment: {result.suggestedExperiment}
        </p>
      )}
      <DependentIssuesList issues={result.dependentIssues} />
    </div>
  )
}

function DiscoveryBox({ projectId }: { projectId?: string }) {
  const [question, setQuestion] = useState('')
  const [temporary, setTemporary] = useState(true)
  const [result, setResult] = useState<DiscoveryQueryResponse | null>(null)
  const queryMut = useMutation({
    mutationFn: () =>
      runDiscoveryQuery({
        question: question.trim(),
        projectId,
        temporaryExploration: temporary,
      }),
    onSuccess: setResult,
  })
  return (
    <section
      aria-label="Open discovery inquiry"
      className="flex flex-col gap-2.5 rounded-lg border border-separator bg-raised p-3.5 text-xs"
    >
      <h3 className="flex items-center gap-1.5 text-sm font-medium text-ink">
        <Compass aria-hidden className="size-4 text-ink-muted" />
        Ask about your history (Discovery)
      </h3>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (question.trim()) queryMut.mutate()
        }}
      >
        <Input
          size="sm"
          placeholder="e.g. Which assumptions about me depend on one project?"
          aria-label="Discovery question"
          className="min-w-56 flex-1"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
        />
        <Button
          size="sm"
          type="submit"
          disabled={!question.trim() || queryMut.isPending}
        >
          {queryMut.isPending ? 'Checking…' : 'Ask'}
        </Button>
      </form>
      <label className="flex items-center gap-2 text-ink-muted">
        <Checkbox
          checked={temporary}
          onCheckedChange={(v) => setTemporary(v === true)}
        />
        Keep this exploration temporary (do not store insight automatically)
      </label>
      {result && <DiscoveryResultView result={result} />}
      {queryMut.error && (
        <p role="alert" className="text-error-ink">
          {describeError(queryMut.error)}
        </p>
      )}
    </section>
  )
}

function ReviewItemsList({
  isPending,
  error,
  items,
  selected,
  busy,
  onToggle,
  onDecide,
}: {
  isPending: boolean
  error: unknown
  items: readonly ReviewQueueItem[]
  selected: ReadonlySet<string>
  busy: boolean
  onToggle: (issueKey: string) => void
  onDecide: DecideHandler
}) {
  if (isPending) {
    return <p className="text-xs text-ink-muted">Loading review queue…</p>
  }
  if (error) {
    return (
      <p role="alert" className="text-xs text-error-ink">
        Could not load the review queue: {describeDecisionError(error)}
      </p>
    )
  }
  if (!items.length) {
    return (
      <p className="text-xs text-ink-muted">
        Quiet day — no high-consequence assumptions need review right now.
      </p>
    )
  }
  return (
    <>
      {items.map((item) => (
        <ReviewCard
          key={item.issueKey}
          item={item}
          selected={selected.has(item.issueKey)}
          onToggleSelect={() => onToggle(item.issueKey)}
          onDecide={onDecide}
          busy={busy}
        />
      ))}
    </>
  )
}

function UndoReceiptsBar({
  receipts,
  undoing,
  onUndo,
  onDismiss,
}: {
  receipts: readonly ReviewReceiptRecord[]
  undoing: boolean
  onUndo: () => void
  onDismiss: () => void
}) {
  if (!receipts.length) return null
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-separator bg-raised px-3 py-2 text-xs text-ink"
    >
      <span>
        Recorded {receipts.length}{' '}
        {receipts.length === 1 ? 'decision' : 'decisions'}:{' '}
        {receipts.map((r) => r.summary).join('; ')}
      </span>
      <div className="flex items-center gap-1.5">
        <Button size="xs" variant="outline" disabled={undoing} onClick={onUndo}>
          <RotateCcw aria-hidden className="size-3" />
          {undoing ? 'Undoing…' : 'Undo'}
        </Button>
        <Button size="xs" variant="ghost" onClick={onDismiss}>
          Dismiss
        </Button>
      </div>
    </div>
  )
}

/** Deciding on review items and withdrawing those decisions, with the receipts that make that possible. */
function useReviewDecisions() {
  const queryClient = useQueryClient()
  const [receipts, setReceipts] = useState<ReviewReceiptRecord[]>([])

  const refreshReviews = () =>
    queryClient.invalidateQueries({ queryKey: ['theorem', 'memory', 'reviews'] })

  const decideMut = useMutation({
    mutationFn: ({
      item,
      action,
      allowPersonalization,
      newValue,
      effectiveFrom,
    }: DecideOptions & {
      item: ReviewQueueItem
      action: BeliefDecisionAction
    }) =>
      decideBelief(item.issueKey, {
        action,
        allowPersonalization,
        newValue,
        effectiveFrom,
        expectedRevision: item.currentAssessment.revision,
        ...(action === 'changed_on' ? { effectiveMode: 'rescheduled' } : {}),
      }),
    onSuccess: (res) => {
      setReceipts((prev) => [
        ...prev,
        {
          receiptId: res.receipt.receiptId,
          issueKey: res.receipt.issueKey,
          summary: res.receipt.summary,
          revision: res.assessment?.revision,
        },
      ])
      void refreshReviews()
    },
  })

  const undoMut = useMutation({
    mutationFn: async (toUndo: readonly ReviewReceiptRecord[]) => {
      for (const rec of [...toUndo].reverse()) {
        await decideBelief(rec.issueKey, {
          action: 'revert',
          revertsReceiptId: rec.receiptId,
          expectedRevision: rec.revision,
        })
        setReceipts((prev) => prev.filter((r) => r.receiptId !== rec.receiptId))
      }
    },
    onSettled: () => void refreshReviews(),
  })

  return { receipts, setReceipts, decideMut, undoMut }
}

export function ReviewQueue({
  projectId,
  contextTask,
}: {
  projectId?: string
  contextTask?: string
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const { receipts, setReceipts, decideMut, undoMut } = useReviewDecisions()

  const reviewsQuery = useQuery({
    queryKey: ['theorem', 'memory', 'reviews', projectId, contextTask],
    queryFn: () => listReviews({ projectId, contextTask, limit: 10 }),
    retry: false,
  })
  const items = reviewsQuery.data?.items ?? []

  const batchDecide = async (action: 'confirm' | 'skip') => {
    setReceipts([])
    for (const item of items.filter((i) => selected.has(i.issueKey))) {
      try {
        await decideMut.mutateAsync({
          item,
          action,
          allowPersonalization: false,
        })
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

  const toggle = (issueKey: string) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(issueKey)) next.delete(issueKey)
      else next.add(issueKey)
      return next
    })

  return (
    <div className="flex flex-col gap-4">
      <section aria-label="Review queue" className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-medium text-ink">
            Review assumptions (ordered by consequence)
          </h3>
          {selected.size > 0 && (
            <div className="flex items-center gap-1.5">
              <Button
                size="xs"
                disabled={decideMut.isPending}
                onClick={() => void batchDecide('confirm')}
              >
                Confirm selected ({selected.size})
              </Button>
              <Button
                size="xs"
                variant="outline"
                disabled={decideMut.isPending}
                onClick={() => void batchDecide('skip')}
              >
                Skip selected
              </Button>
            </div>
          )}
        </div>

        <UndoReceiptsBar
          receipts={receipts}
          undoing={undoMut.isPending}
          onUndo={() => undoMut.mutate(receipts)}
          onDismiss={() => setReceipts([])}
        />

        <ErrorLine error={decideMut.error ?? undoMut.error} />

        <ReviewItemsList
          isPending={reviewsQuery.isPending}
          error={reviewsQuery.error}
          items={items}
          selected={selected}
          busy={decideMut.isPending || undoMut.isPending}
          onToggle={toggle}
          onDecide={(item, action, opts) => {
            setReceipts([])
            decideMut.mutate({ item, action, ...opts })
          }}
        />
      </section>

      <DiscoveryBox projectId={projectId} />
    </div>
  )
}
