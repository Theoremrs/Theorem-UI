// SOURCING: Twenty's record side panel as ./side-panel draws it for the Index: the value, its state and one sentence, label and value rows (the ported Twenty DetailsRow), then Why, History and Used in as sections that open in place (coss Collapsible); ./belief-menu; the ported InlineBanner and SkeletonLine; @tanstack/react-query over lib/theorem/memory
import { useOnline } from './use-online'
import { useQuery } from '@tanstack/react-query'
import {
  Box,
  ChevronRight,
  CloudOff,
  Gauge,
  History,
  Layers,
  User,
} from 'lucide-react'
import { useState } from 'react'
import type { ReactNode } from 'react'
import {
  Collapsible,
  CollapsiblePanel,
  CollapsiblePrimitive,
} from '@/components/coss/collapsible'
import { Input } from '@/components/coss/input'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import { explainTarget, queryBeliefs } from '@/lib/theorem/memory'
import type {
  BeliefAssessmentView,
  BeliefHistoryParams,
} from '@/lib/theorem/memory'
import { useGenerativeModelsMode } from '@/lib/theorem/memory-session'
import { BeliefMenu } from './belief-menu'
import {
  describeCutoff,
  formatConfidenceDisplay,
  formatDay,
  sourceSentence,
} from './belief-model'
import { DateRows, HistoryPanel, UsesPanel, WhyPanel } from './belief-sections'
import { EpistemicStatusBadge } from './belief-status'
import { RecordLink } from './context-manifest-part'
import { ReviewAnswer } from './review-decisions'
import { UndoToasts } from './undo-toasts'
import { useReviews } from './review-view'
import { SidePanel } from './side-panel'
import { DetailsRow } from './twenty/details-row'
import { InlineBanner } from './twenty/inline-banner'
import { SkeletonLine } from './twenty/skeleton-line'
import { Tag } from './twenty/tag'

/** A field key or predicate in words: `due_on` is "Due on". */
export const predicateWords = (predicate: string) => {
  const spaced = predicate.replaceAll('_', ' ')
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

/** The whole of the chosen day is known "as of" it, and nothing after. */
const cutoffFor = (day: string): BeliefHistoryParams =>
  day
    ? { validOn: day, knownAt: new Date(`${day}T23:59:59`).toISOString() }
    : {}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Collapsible className="border-t border-separator">
      <CollapsiblePrimitive.Trigger className="group flex w-full items-center gap-1.5 px-4 py-2.5 text-[13px] font-medium text-ink outline-none hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus">
        <ChevronRight
          aria-hidden
          className="size-3.5 text-ink-muted group-data-panel-open:rotate-90"
        />
        {title}
      </CollapsiblePrimitive.Trigger>
      <CollapsiblePanel>
        <div className="flex flex-col gap-3 px-4 pt-1 pb-4">{children}</div>
      </CollapsiblePanel>
    </Collapsible>
  )
}

function Strength({ assessment }: { assessment: BeliefAssessmentView }) {
  const conf = formatConfidenceDisplay(assessment)
  return conf.calibrated ? (
    <span className="tabular-nums">
      Calibrated estimate: {conf.percentLabel} · Predicts: {conf.predicts} ·
      Coverage: {conf.sampleCoverage} samples · Calibrated {conf.calibratedAt} (
      {conf.modelVersion})
    </span>
  ) : (
    <span>
      {conf.level}, {conf.independentSources} independent{' '}
      {conf.independentSources === 1 ? 'source' : 'sources'},{' '}
      {conf.counterexamples} counterexamples
    </span>
  )
}

/** The value, its state, where it came from, and its rows. */
function Value({ assessment }: { assessment: BeliefAssessmentView }) {
  const ref = assessment.crmFieldRef
  if (assessment.epistemicBadge === 'withheld')
    return (
      <div className="flex flex-col items-start gap-2 px-4 pt-4 pb-3">
        <EpistemicStatusBadge badge="withheld" />
        <p className="text-[13px] text-ink-muted">
          Kept out by your current privacy or scope permissions.
        </p>
      </div>
    )
  return (
    <div className="flex flex-col gap-2 px-4 pt-4 pb-3">
      <h2 className="text-lg font-medium text-ink">
        {assessment.displayValue}
      </h2>
      <div className="flex flex-wrap items-center gap-1.5">
        <EpistemicStatusBadge badge={assessment.epistemicBadge} />
        {assessment.dates.reconstructedAt && (
          <Tag variant="outline">Reconstructed</Tag>
        )}
        {ref?.stale && (
          <Tag tone="ochre">
            Out of date since {formatDay(assessment.dates.lastChangedAt)}
          </Tag>
        )}
      </div>
      <p className="text-[13px] text-ink-muted">{sourceSentence(assessment)}</p>
      <dl className="flex flex-col">
        {ref && (
          <DetailsRow label="About" startIcon={<User />}>
            <RecordLink
              type={undefined}
              typeName={ref.objectType}
              recordId={ref.recordId}
            >
              {`Open ${ref.objectType.toLowerCase()}`}
            </RecordLink>
          </DetailsRow>
        )}
        <DetailsRow label="Scope" startIcon={<Layers />}>
          {assessment.scope}
        </DetailsRow>
        {assessment.dates.validFrom && (
          <DetailsRow label="Applies since" startIcon={<Box />}>
            {formatDay(assessment.dates.validFrom)}
          </DetailsRow>
        )}
        <DetailsRow label="Changed" startIcon={<History />}>
          {formatDay(assessment.dates.lastChangedAt)}
        </DetailsRow>
        <DetailsRow label="Evidence" startIcon={<Gauge />}>
          <Strength assessment={assessment} />
        </DetailsRow>
      </dl>
    </div>
  )
}

function AwaitingProcessor() {
  const disabled = useGenerativeModelsMode((s) => s.disabled)
  const pending = useGenerativeModelsMode((s) => s.pending)
  if (!disabled || !pending.length) return null
  return (
    <p className="px-4 pb-2 text-xs text-ochre-ink">
      Awaiting processor (models disabled): {pending.join(' · ')}
    </p>
  )
}

/** The belief as it stood at the end of the chosen day. */
function useAsOf(
  issueKey: string,
  day: string,
  now: BeliefAssessmentView | undefined,
) {
  const ref = now?.crmFieldRef
  const cutoff = cutoffFor(day)
  const then = useQuery({
    queryKey: ['theorem', 'memory', 'as-of', issueKey, day],
    queryFn: () =>
      queryBeliefs({
        ...(ref
          ? { recordId: ref.recordId, field: ref.field }
          : { subject: now!.subjectId, predicate: now!.predicate }),
        ...cutoff,
      }),
    enabled: Boolean(day && now),
    retry: false,
  })
  return { then, cutoff }
}

/** The belief as it stands, or as it stood on the chosen day. */
function usePanelBelief(issueKey: string, day: string) {
  const explained = useQuery({
    queryKey: ['theorem', 'memory', 'explain', issueKey],
    queryFn: () => explainTarget(issueKey),
    retry: false,
  })
  const reviews = useReviews()
  const question = reviews.data?.find((item) => item.issueKey === issueKey)
  // The question carries the belief too, for when the explanation is not here yet.
  const now = explained.data?.issueKey
    ? explained.data
    : question?.currentAssessment
  const { then, cutoff } = useAsOf(issueKey, day, now)
  const read = day
    ? // A day's answer is never replaced by today's.
      {
        shown: then.data?.beliefs[0],
        error: then.error,
        loading: then.isPending,
      }
    : {
        shown: now,
        error: explained.error,
        loading: !now && explained.isPending,
      }
  return { now, question, cutoff, ...read }
}

type PanelBelief = ReturnType<typeof usePanelBelief>

function PanelNotices({
  day,
  cutoff,
  error,
  onNow,
}: {
  day: string
  cutoff: BeliefHistoryParams
  error: unknown
  onNow: () => void
}) {
  const online = useOnline()
  return (
    <div className="flex flex-col gap-2 px-4 pt-3 empty:hidden">
      {!online && (
        <InlineBanner icon={<CloudOff />} tone="attention">
          You are offline. Showing what was read last.
        </InlineBanner>
      )}
      {day && (
        <InlineBanner
          icon={<History />}
          action={
            <Button size="xs" variant="outline" onClick={onNow}>
              Back to now
            </Button>
          }
        >
          {describeCutoff(cutoff.validOn!, cutoff.knownAt!)}
        </InlineBanner>
      )}
      {Boolean(error) && (
        <InlineBanner tone="error">
          Could not load this belief: {describeError(error)}
        </InlineBanner>
      )}
    </div>
  )
}

/** The value, or why there is none to show yet. */
function Shown({ belief, day }: { belief: PanelBelief; day: string }) {
  const { shown, loading, error } = belief
  if (shown) return <Value assessment={shown} />
  if (loading)
    return (
      <div className="px-4 py-4">
        <SkeletonLine label="Loading belief" />
      </div>
    )
  if (!day || error) return null
  return (
    <div role="status" className="flex flex-col items-start gap-2 px-4 py-4">
      <EpistemicStatusBadge badge="unknown" />
      <p className="text-[13px] text-ink">
        Unknown on {formatDay(day)}: no belief existed yet.
      </p>
    </div>
  )
}

function OpenQuestion({ item }: { item: PanelBelief['question'] }) {
  if (!item) return null
  return (
    <div className="flex flex-col gap-2 border-t border-separator px-4 py-3">
      <p className="text-[13px] font-medium text-ink">{item.prompt}</p>
      <p className="text-xs text-ink-muted">
        {item.evidenceSummary} · Why now: {item.whyNow}
      </p>
      <ReviewAnswer key={item.currentAssessment.revision} item={item} />
    </div>
  )
}

function Sections({
  issueKey,
  belief,
  day,
  onDay,
}: {
  issueKey: string
  belief: PanelBelief
  day: string
  onDay: (day: string) => void
}) {
  const { shown, cutoff } = belief
  return (
    <>
      <Section title="Why">
        {shown ? (
          <WhyPanel assessment={shown} />
        ) : (
          <p className="text-xs text-ink-muted">Nothing to rest on then.</p>
        )}
      </Section>
      <Section title="History">
        <label className="flex items-center gap-2 text-xs text-ink-muted">
          As of
          <Input
            size="sm"
            type="date"
            aria-label="As of"
            className="w-40"
            value={day}
            onChange={(e) => onDay(e.target.value)}
          />
        </label>
        {shown && <DateRows assessment={shown} />}
        <HistoryPanel issueKey={issueKey} cutoff={cutoff} />
      </Section>
      <Section title="Used in">
        <UsesPanel uses={shown?.uses ?? []} />
      </Section>
    </>
  )
}

export function BeliefPanel({
  issueKey,
  onClose,
  className,
}: {
  issueKey: string
  onClose: () => void
  className?: string
}) {
  const [day, setDay] = useState('')
  const belief = usePanelBelief(issueKey, day)
  const { now, question, cutoff, error } = belief
  const kind = now ? predicateWords(now.predicate) : 'Belief'
  // A past day is read only: nothing is answered or changed from it.
  const present = !day
  return (
    <SidePanel
      kind={kind}
      label={`Belief: ${kind}`}
      onClose={onClose}
      className={className}
      actions={now && present && <BeliefMenu assessment={now} />}
    >
      <PanelNotices
        day={day}
        cutoff={cutoff}
        error={error}
        onNow={() => setDay('')}
      />
      <Shown belief={belief} day={day} />
      <AwaitingProcessor />
      <OpenQuestion item={present ? question : undefined} />
      <UndoToasts />
      {now && (
        <Sections
          issueKey={issueKey}
          belief={belief}
          day={day}
          onDay={setDay}
        />
      )}
    </SidePanel>
  )
}
